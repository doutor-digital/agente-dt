/**
 * O nó `validar`: cada regra com o caso que ela pega e o que ela NÃO pode pegar (falso positivo é paciente sem resposta boa).
 * Textos sintéticos, sem dado de paciente.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Annotation, END, MemorySaver, START, StateGraph, messagesStateReducer } from '@langchain/langgraph';
import { AIMessage, HumanMessage, RemoveMessage, type BaseMessage } from '@langchain/core/messages';

import { instrucaoDeCorrecao, validarResposta, valoresEm, type EntradaDaValidacao } from './validar-resposta.js';
import { decidirDaValidacao, comInstrucaoNoFim } from './validar-antes-de-enviar.js';
import { AgentState } from './state.js';
import { SystemMessage } from '@langchain/core/messages';

const PROMPT =
  'Consulta de avaliação: R$ 350 no dia, ou R$ 250 com pagamento antecipado. Sinal de R$ 50. Endereço: Rua das Palmeiras, 120, Centro. ' +
  'Mapa: https://maps.app.goo.gl/AbC123xyz';

const base = (texto: string, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao => ({
  texto,
  fatos: null,
  resultadosDeFerramentas: [],
  falasDeFora: ['Oi, quero marcar'],
  prompt: PROMPT,
  unidade: { clinicAddress: 'Rua das Palmeiras, 120, Centro', clinicMapUrl: 'https://maps.app.goo.gl/AbC123xyz', sinal: { sinal: 50, comSinal: 250, noDia: 350, restoNoDia: 200 }, conveniosAceitos: null },
  ...extra,
});
const motivos = (e: EntradaDaValidacao) => validarResposta(e).map((a) => a.motivo);

test('marcação sem consulta: afirma «marcada» sem ferramenta nem consulta no cartão → barra', () => {
  assert.ok(motivos(base('Pronto, sua consulta está marcada para quinta às 10h30! Qualquer dúvida me chama.')).includes('marcacao-sem-crm'));
});

test('marcação COM fato do estado (marcouNoCrm) não barra; oferta e pergunta também não', () => {
  const fatos = { traceId: 't', marcouNoCrm: { via: 'agendar_consulta' as const, idSchedule: 9, data: '2026-12-03', hora: '10:30' }, horariosOferecidos: ['2026-12-03 10:30'] };
  assert.deepEqual(motivos(base('Pronto, sua consulta está marcada para quinta às 10h30! Posso ajudar em mais algo?', { fatos })), []);
  assert.ok(!motivos(base('Quer que eu deixe reservado para quinta às 10h30?', { fatos: null, resultadosDeFerramentas: ['Horários CONFIRMADOS com a clínica em quinta-feira (2026-12-03): 10:30, 14:00.'] })).includes('marcacao-sem-crm'));
});

test('horário que a agenda não devolveu → barra; horário da lista, do paciente ou funcionamento → não', () => {
  const agenda = ['Horários CONFIRMADOS com a clínica em quinta-feira, 3 de dezembro (2026-12-03): 08:00, 10:30.'];
  assert.ok(motivos(base('Tenho quinta às 16h ou 17h. Qual prefere?', { resultadosDeFerramentas: agenda })).includes('horario-fora-da-consulta'));
  assert.ok(!motivos(base('Tenho quinta às 8h ou 10h30. Qual prefere?', { resultadosDeFerramentas: agenda })).includes('horario-fora-da-consulta'));
  assert.ok(!motivos(base('Combinado, quinta às 15h então! Posso confirmar?', { falasDeFora: ['pode ser quinta 15h?'] })).includes('horario-fora-da-consulta'));
  assert.ok(!motivos(base('A clínica atende das 8h às 18h, de segunda a sexta. Qual dia fica melhor?')).includes('horario-fora-da-consulta'));
  assert.ok(!motivos(base('Entendi! Nossa equipe volta a falar com você amanhã às 8h, tá bem?')).includes('horario-fora-da-consulta'), 'retorno da equipe não é vaga');
  assert.ok(!motivos(base('Pra quarta os horários confirmados vão só até 15:30, não temos às 18h. Fico com as 14h?', { falasDeFora: ['pode ser 14h?'] })).includes('horario-fora-da-consulta'), 'negar um horário não é oferecê-lo');
  assert.ok(!motivos(base('De segunda a sexta, 8h às 18h. Qual dia fica melhor?')).includes('horario-fora-da-consulta'), 'horário de funcionamento sem «das»');
  assert.ok(!motivos(base('A avaliação dura cerca de 40 minutos. Qual dia fica melhor para você?')).includes('horario-fora-da-consulta'));
});

test('sem próximo passo: o mesmo juiz da trava «sem pergunta final», só REGISTRA (não barra) até a etapa existir; paciente que se despediu não conta', () => {
  assert.ok(motivos(base('A avaliação custa a partir de R$ 250 e é feita pelo fisioterapeuta responsável da clínica.')).includes('sem-proximo-passo'));
  assert.equal(validarResposta(base('A avaliação custa a partir de R$ 250 e é feita pelo fisioterapeuta responsável da clínica.')).find((a) => a.motivo === 'sem-proximo-passo')!.barra, false);
  assert.ok(!motivos(base('A avaliação custa R$ 250 com o sinal. Qual dia fica melhor para você?')).includes('sem-proximo-passo'));
  assert.ok(!motivos(base('A avaliação custa a partir de R$ 250 e é feita pelo fisioterapeuta.', { pacienteEncerrou: true })).includes('sem-proximo-passo'));
  assert.ok(!motivos(base('Já avisei nossa equipe com prioridade, ela continua seu atendimento por aqui.', { pausouNoTurno: true })).includes('sem-proximo-passo'), 'passou à equipe: sem pergunta de venda');
});

test('preço: valor fora das fontes barra (o sinal R$ 250 de Araguaína); valores das fontes e derivados passam', () => {
  assert.ok(motivos(base('A consulta fica R$ 290. Qual dia fica melhor?')).includes('preco-divergente'));
  assert.ok(!motivos(base('A consulta fica R$ 250 com o sinal de R$ 50 agora + R$ 200 no dia. Qual dia fica melhor?')).includes('preco-divergente'));
  assert.ok(!motivos(base('No dia são R$ 350. Qual dia fica melhor?')).includes('preco-divergente'));
  assert.ok(motivos(base('O sinal é de R$ 250 para garantir a vaga. Posso gerar o Pix?')).includes('preco-divergente'), 'sinal com o valor da consulta');
  assert.ok(!motivos(base('O sinal é de R$ 50 para garantir a vaga. Posso gerar o Pix?')).includes('preco-divergente'));
  assert.ok(!motivos(base('Você disse R$ 100 de exame, certo? Qual dia fica melhor?', { falasDeFora: ['o exame custou R$ 100'] })).includes('preco-divergente'));
  assert.ok(!motivos(base('Com 15 copos fica R$ 29,90 cada = R$ 299, total R$ 599. Fechamos assim?')).includes('preco-divergente'), 'conta derivada das fontes');
  assert.deepEqual(valoresEm('R$ 1.250,50 e R$350 e R$ 50'), [1250.5, 350, 50]);
});

test('endereço e mapa: o cadastrado passa; rua/link inventado barra', () => {
  assert.ok(!motivos(base('Ficamos na Rua das Palmeiras, 120. Mapa: https://maps.app.goo.gl/AbC123xyz Qual dia fica melhor?')).includes('endereco-divergente'));
  assert.ok(motivos(base('Ficamos na Avenida Brasil, 500. Qual dia fica melhor?')).includes('endereco-divergente'));
  assert.ok(motivos(base('O mapa: https://maps.app.goo.gl/OutroLinkQualquer Qual dia fica melhor?')).includes('endereco-divergente'));
  assert.ok(!motivos(base('Fica na Rua das Palmeiras 120, ao lado do banco. Qual dia fica melhor?')).includes('endereco-divergente'), 'sem vírgula também bate');
  assert.ok(!motivos(base('Em qual rua você mora? Pergunto para ver a distância.')).includes('endereco-divergente'));
  assert.ok(!motivos(base('Pode ser a Rua das Flores, 10 mesmo? Qual dia fica melhor?', { falasDeFora: ['moro na rua das flores, 10'] })).includes('endereco-divergente'));
});

test('convênio: só registra (não barra) enquanto a unidade não tem lista', () => {
  const a = validarResposta(base('Sim, atendemos pelo convênio Unimed! Qual dia fica melhor?'));
  const c = a.find((x) => x.motivo === 'convenio-sem-lista');
  assert.ok(c);
  assert.equal(c!.barra, false);
  assert.equal(validarResposta(base('Aqui o atendimento é particular, sem convênio. Qual dia fica melhor?')).some((x) => x.motivo === 'convenio-sem-lista'), false);
  // com lista: afirmar o que não está nela barra; o que está passa
  const com = (t: string) => validarResposta(base(t, { unidade: { ...base('').unidade, conveniosAceitos: ['Unimed'] } })).find((x) => x.motivo === 'convenio-sem-lista');
  assert.equal(com('Atendemos pelo convênio Amil. Qual dia fica melhor?')?.barra, true);
  assert.equal(com('Atendemos pelo convênio Unimed. Qual dia fica melhor?'), undefined);
});

test('seco registra e NÃO volta; ligado volta UMA vez; desligado nem olha', () => {
  const achados = validarResposta(base('A consulta fica R$ 290.'));
  assert.ok(achados.some((a) => a.barra));
  const seco = decidirDaValidacao('seco', achados, 0);
  assert.equal(seco.voltar, false);
  assert.match(seco.passos[0].title, /^🧪 validar teria barrado: preco-divergente/);
  const ligado = decidirDaValidacao('ligado', achados, 0);
  assert.equal(ligado.voltar, true);
  const segunda = decidirDaValidacao('ligado', achados, 1);
  assert.equal(segunda.voltar, false, 'no máximo 1 volta');
  assert.match(segunda.passos[0].title, /já voltou uma vez/);
  assert.match(instrucaoDeCorrecao(achados), /R\$ 290/);
});

test('instrução entra no FIM do prompt (blocos da Anthropic ganham um bloco sem cache_control; texto simples ganha uma linha)', () => {
  const blocos = new SystemMessage({ content: [{ type: 'text', text: 'A', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'B' }] } as never);
  const r = comInstrucaoNoFim(blocos, 'CORRIJA');
  const c = r.content as Array<{ text: string; cache_control?: unknown }>;
  assert.equal(c.length, 3);
  assert.equal(c[0].text, 'A');
  assert.ok(c[0].cache_control, 'o começo (cacheado) não muda');
  assert.equal(c[2].text, 'CORRIJA');
  assert.equal(c[2].cache_control, undefined);
  assert.match(String(comInstrucaoNoFim(new SystemMessage('base'), 'CORRIJA').content), /^base\n\nCORRIJA$/);
});

// ── o roteamento do nó, com o estado REAL: agent → validar → (agent | END) ────────────────────────────────────────────────
function montar(estado: 'desligado' | 'seco' | 'ligado', respostas: string[]) {
  const ctx = { voltou: false, voltas: 0, instrucao: null as string | null, instrucoesVistas: [] as Array<string | null> };
  let i = 0;
  return {
    ctx,
    g: new StateGraph(AgentState)
      .addNode('agent', async () => {
        ctx.instrucoesVistas.push(ctx.instrucao);
        ctx.instrucao = null;
        const t = respostas[Math.min(i++, respostas.length - 1)];
        return { messages: [new AIMessage(t)], decision: t };
      })
      .addNode('validar', async (s) => {
        ctx.voltou = false;
        const achados = validarResposta(base(s.decision ?? ''));
        if (achados.length === 0) return {};
        const d = decidirDaValidacao(estado, achados, ctx.voltas);
        if (!d.voltar) return {};
        ctx.voltas++;
        ctx.voltou = true;
        ctx.instrucao = instrucaoDeCorrecao(achados);
        const ultima = s.messages.at(-1);
        return { messages: ultima?.id ? [new RemoveMessage({ id: ultima.id })] : [], flowVersion: 2 };
      })
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', () => (estado === 'desligado' ? END : 'validar'), { validar: 'validar', [END]: END })
      .addConditionalEdges('validar', () => (ctx.voltou ? 'agent' : END), { agent: 'agent', [END]: END })
      .compile({ checkpointer: new MemorySaver() }),
  };
}
const RUIM = 'A consulta fica R$ 290.';
const BOA = 'A consulta fica R$ 250 com o sinal. Qual dia fica melhor?';
const cfg = (t: string) => ({ configurable: { thread_id: t } });

test('ligado: a resposta ruim volta ao agente com a instrução, a reprovada SAI do histórico e só a corrigida fica', async () => {
  const { g, ctx } = montar('ligado', [RUIM, BOA]);
  const r = await g.invoke({ leadId: 1, traceId: 't', messages: [new HumanMessage('qual o valor?')] }, cfg('l1'));
  assert.equal(r.decision, BOA);
  assert.deepEqual(r.messages.map((m) => String(m.content)), ['qual o valor?', BOA]);
  assert.equal(ctx.instrucoesVistas.length, 2);
  assert.match(String(ctx.instrucoesVistas[1]), /R\$ 290/);
  assert.equal(r.flowVersion, 2);
});

test('ligado: se a segunda também é barrada, sai (no máximo 1 volta)', async () => {
  const { g, ctx } = montar('ligado', [RUIM, RUIM]);
  const r = await g.invoke({ leadId: 1, traceId: 't', messages: [new HumanMessage('qual o valor?')] }, cfg('l2'));
  assert.equal(ctx.voltas, 1);
  assert.equal(r.decision, RUIM);
});

test('seco: não volta; desligado: o agente roda uma vez e o nó nem entra', async () => {
  const seco = montar('seco', [RUIM, BOA]);
  assert.equal((await seco.g.invoke({ leadId: 1, traceId: 't', messages: [new HumanMessage('x')] }, cfg('s1'))).decision, RUIM);
  assert.equal(seco.ctx.instrucoesVistas.length, 1);
  const des = montar('desligado', [RUIM, BOA]);
  assert.equal((await des.g.invoke({ leadId: 1, traceId: 't', messages: [new HumanMessage('x')] }, cfg('d1'))).decision, RUIM);
  assert.equal(des.ctx.voltas, 0);
});

test('nó que devolve {} (resposta sem achado) é aceito pelo LangGraph', async () => {
  const { g } = montar('ligado', [BOA]);
  const r = await g.invoke({ leadId: 1, traceId: 't', messages: [new HumanMessage('x')] }, cfg('v1'));
  assert.equal(r.decision, BOA);
});
