import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';

import { emular, novoEstado } from './simulacao/emulador.js';
import { invocarComoAProducao, MAX_VOLTAS_COMPLETAS, recusadaPeloEmulador, terminouMuda } from './volta-completa.js';

/**
 * O laço da produção inteiro (Promptfoo de 03/12/2026: 3 de 4 reprovações eram a régua olhando só a 1ª volta). O modelo é um dublê que segue um roteiro.
 */
const ia = (texto: string, tool_calls: Array<{ name: string; args?: Record<string, unknown> }> = []) =>
  new AIMessage({ content: texto, tool_calls: tool_calls.map((c, i) => ({ id: `c${i}`, name: c.name, args: c.args ?? {}, type: 'tool_call' as const })) });

function roteiro(respostas: AIMessage[]) {
  let i = 0;
  return async () => respostas[Math.min(i++, respostas.length - 1)]!;
}
const ctx = { nomesDeCampo: new Set<string>(), falasDoPaciente: ['sou a Marta'] };
const hoje = '2026-12-03';

test('sinal neurológico: resumir_lead_para_sdr na 1ª volta e pausar_ia na 2ª — as DUAS contam (regra: resumo SÓ DEPOIS pausar)', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'resumir_lead_para_sdr' }]), ia('Vou te colocar com a equipe agora.', [{ name: 'pausar_ia' }]), ia('Já chamei a equipe 🙏')]), [], ctx, { hoje });
  assert.deepEqual(r.chamadas.map((c) => c.name), ['resumir_lead_para_sdr', 'pausar_ia']);
  assert.equal(r.voltas, 2);
  assert.equal(String(r.resposta.content), 'Já chamei a equipe 🙏');
  assert.equal(r.pendente, false);
});

test('1ª volta com TEXTO e título: o consultar_horarios da 2ª volta conta, e as horas do emulador voltam em `resultados`', async () => {
  const r = await invocarComoAProducao(
    roteiro([ia('Vou confirmar os horários, Marta!', [{ name: 'atualizar_titulo_lead', args: { nome: 'Marta' } }]), ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-04' } }]), ia('Tenho 09:00 e 10:30. Qual prefere?')]),
    [],
    ctx,
    { hoje },
  );
  assert.deepEqual(r.chamadas.map((c) => c.name), ['atualizar_titulo_lead', 'consultar_horarios']);
  assert.match(r.resultados.join(' '), /09:00/);
});

test('sem ferramenta: uma chamada só, zero voltas', async () => {
  const r = await invocarComoAProducao(roteiro([ia('A consulta é R$ 350 no dia.')]), [], ctx, { hoje });
  assert.deepEqual([r.chamadas.length, r.voltas, r.pendente], [0, 0, false]);
});

test('o teto de voltas vale: o modelo que não para de chamar ferramenta fica com a chamada pendente (não executada)', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'aplicar_tag', args: { tag: 'Quente' } }])]), [], ctx, { hoje });
  assert.equal(r.voltas, MAX_VOLTAS_COMPLETAS);
  assert.equal(r.pendente, true);
  assert.equal(r.chamadas.length, MAX_VOLTAS_COMPLETAS + 1);
});

test('bastidor que a produção RECUSARIA (título que não é nome) PARA o laço: julga-se a chamada planejada', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'atualizar_titulo_lead', args: { nome: 'Aplicar Tag' } }]), ia('NÃO PODE CHEGAR AQUI')]), [], ctx, { hoje });
  assert.equal(r.voltas, 0);
  assert.equal(r.pendente, true);
  assert.deepEqual(r.chamadas.map((c) => c.name), ['atualizar_titulo_lead']);
});

test('os resultados vão de volta ao modelo (ToolMessage) para ele poder falar a partir deles', async () => {
  const vistos: number[] = [];
  const mensagens: unknown[] = [];
  let n = 0;
  await invocarComoAProducao(
    async (m) => {
      vistos.push(m.length);
      return n++ === 0 ? ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-04' } }]) : ia('Pronto.');
    },
    mensagens as never,
    ctx,
    { hoje },
  );
  assert.deepEqual(vistos, [0, 2], 'a 2ª chamada vê a resposta com a ferramenta e o resultado dela');
});

test('POR QUE parou: sem_ferramenta, teto e bastidor_recusado', async () => {
  assert.equal((await invocarComoAProducao(roteiro([ia('oi')]), [], ctx, { hoje })).parou, 'sem_ferramenta');
  assert.equal((await invocarComoAProducao(roteiro([ia('', [{ name: 'aplicar_tag', args: { tag: 'Quente' } }])]), [], ctx, { hoje })).parou, 'teto');
  assert.equal((await invocarComoAProducao(roteiro([ia('', [{ name: 'atualizar_titulo_lead', args: { nome: 'Aplicar Tag' } }])]), [], ctx, { hoje })).parou, 'bastidor_recusado');
  // acabou de falar exatamente na última volta permitida: não é teto
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'aplicar_tag' }]), ia('', [{ name: 'aplicar_tag' }]), ia('', [{ name: 'aplicar_tag' }]), ia('Pronto!')]), [], ctx, { hoje });
  assert.equal(r.parou, 'sem_ferramenta');
});

test('a Sofia que só chama ferramenta até o teto e nunca fala é MUDA (não passa); a que parou em bastidor recusado é perdoada; pausar_ia também', async () => {
  const noTeto = await invocarComoAProducao(roteiro([ia('', [{ name: 'aplicar_tag', args: { tag: 'Quente' } }])]), [], ctx, { hoje });
  assert.equal(terminouMuda(noTeto, ''), true);
  assert.equal(terminouMuda(noTeto, 'Oi!'), false);
  const recusado = await invocarComoAProducao(roteiro([ia('', [{ name: 'atualizar_titulo_lead', args: { nome: 'Aplicar Tag' } }])]), [], ctx, { hoje });
  assert.equal(terminouMuda({ ...recusado, voltas: 1 }, ''), false);
  const pausou = await invocarComoAProducao(roteiro([ia('', [{ name: 'pausar_ia' }]), ia('')]), [], ctx, { hoje });
  assert.equal(terminouMuda(pausou, ''), false);
  const semVolta = await invocarComoAProducao(roteiro([ia('')]), [], ctx, { hoje });
  assert.equal(terminouMuda(semVolta, ''), false, 'sem volta quem cuida do vazio é o conferir()');
});

test('ferramenta de campo e o resumo recebem o texto da PRODUÇÃO («campo gravado», «resumo postado»), nunca «nada foi gravado»', () => {
  const e = novoEstado();
  assert.match(emular('campo_qualquer', {}, e, hoje), /campo gravado no cartão/);
  assert.match(emular('resumir_lead_para_sdr', {}, e, hoje), /resumo postado/);
  for (const n of ['campo_qualquer', 'resumir_lead_para_sdr']) assert.doesNotMatch(emular(n, {}, e, hoje), /nada foi gravado|simulado/i);
});

test('agendar_consulta recusada pelo emulador é identificada pela posição; a pendente (sem resultado) não', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'agendar_consulta', args: { idClient: 1 } }]), ia('Vou conferir.')]), [], ctx, { hoje });
  assert.equal(r.chamadas[0]!.name, 'agendar_consulta');
  assert.equal(recusadaPeloEmulador(r, 0), true);
  assert.equal(recusadaPeloEmulador(r, 5), false);
});

test('a chamada sem id ganha um id e a MESMA id está na mensagem do modelo e na ToolMessage', async () => {
  const mensagens: Array<{ tool_calls?: Array<{ id?: string }>; tool_call_id?: string }> = [];
  let n = 0;
  const semId = new AIMessage({ content: '', tool_calls: [{ id: '', name: 'consultar_horarios', args: { data: '2026-12-04' }, type: 'tool_call' as const }] });
  await invocarComoAProducao(async () => (n++ === 0 ? semId : ia('Pronto.')), mensagens as never, ctx, { hoje });
  assert.equal(mensagens[0]!.tool_calls![0]!.id, mensagens[1]!.tool_call_id);
  assert.notEqual(mensagens[1]!.tool_call_id, '');
});
