/**
 * A trava do horário na Sofia do CRM (`chatwoot-trava-horario`): a MESMA `travaDoHorario` do Kommo sobre a resposta pronta do laço do CRM.
 *
 * O que está provado aqui (nomes e telefones são inventados; nenhum dado de paciente):
 *  - um teste por MOTIVO da trava, no caminho do CRM: horário que passou, consulta vencida, sem consulta, «manhã ou tarde?» — em «só no papel»
 *    (a resposta sai igual e a linha do papel traz o código, os horários e se houve consulta) e ligado (reconsulta ou corte em código);
 *  - chave desligada = o laço nem recebe o gancho (idêntico a antes), fora do piloto sempre desligado;
 *  - a reconsulta é UMA por turno (o laço não gira para sempre), nunca gasta a última volta, e a trava que falha deixa a resposta sair.
 * O laço de verdade (`rodarTesteDaSofia`) precisa de banco e de modelo: `lacoDeMentira` repete o que ele faz com `passoDaRespostaPronta`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { carimboDaConsulta, travaDoHorario } from '../agent/horario-oferecido.js';
import { AUTOMACOES } from './automacoes.js';
import {
  codigoDaTrava,
  criarTravaDoHorario,
  estadoDaTravaDoHorario,
  ID_TRAVA_HORARIO,
  passoDaRespostaPronta,
  UNIDADES_DA_TRAVA,
  type RegistroDaTrava,
  type TravaDaResposta,
} from './chatwoot-trava-horario.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import type { Estado } from './automacoes-estado.js';

const CONVERSA = 4321;
// quarta-feira, 09/12/2026, 10:00 em Belém (UTC−3)
const AGORA = new Date('2026-12-09T13:00:00Z');
const AGORA_LOCAL = '2026-12-09T10:00';

const unidade = (over: Record<string, unknown> = {}): Unit =>
  ({ id: 'u-parau', slug: 'doutor-hernia-parauapebas', name: 'Doutor Hérnia Parauapebas', spineEnabled: true, spineToken: 'tok', ...over }) as unknown as Unit;

const FALAS_NORMAIS = [{ role: 'user' as const, content: 'quero marcar uma consulta' }];

/** o que `consultar_horarios` devolve (com o carimbo da hora em que foi consultada) */
const resultadoDaAgenda = (quando: string, dia = 'quinta-feira, 10/12/2026 (2026-12-10)', horas = '08:00, 09:30, 15:00') =>
  `Horários CONFIRMADOS com a clínica em ${dia}: ${horas}. Ofereça no máximo 2 ou 3 deles. ${carimboDaConsulta(quando)}`;

/** o turno: a fala do paciente, e (se `consulta`) a chamada a consultar_horarios com o resultado, e por fim a resposta pronta do modelo */
function historicoDoTurno(resposta: string, consulta?: { quando: string; resultado?: string }, antes: BaseMessage[] = []): BaseMessage[] {
  const h: BaseMessage[] = [...antes, new HumanMessage('quero marcar uma consulta')];
  if (consulta) {
    h.push(new AIMessage({ content: '', tool_calls: [{ id: 'c1', name: 'consultar_horarios', args: { data: '2026-12-10' }, type: 'tool_call' }] }));
    h.push(new ToolMessage({ tool_call_id: 'c1', content: consulta.resultado ?? resultadoDaAgenda(consulta.quando) }));
  }
  h.push(new AIMessage(resposta));
  return h;
}

interface Linha {
  unidade: string;
  automacao: string;
  leadId: number;
  acao: string;
  alvo: string;
  valor: any;
  motivo: string | null | undefined;
}
function trava(estado: Estado, extras: { unit?: Unit; falas?: Array<{ role: 'user' | 'assistant'; content: string }> } = {}) {
  const linhas: Linha[] = [];
  const simular: RegistroDaTrava = (u, automacao, s) => void linhas.push({ unidade: u.slug, automacao, leadId: s.leadId, acao: s.acao, alvo: s.alvo, valor: s.valor, motivo: s.motivo });
  const t = criarTravaDoHorario({ unit: extras.unit ?? unidade(), conversa: CONVERSA, falas: extras.falas ?? FALAS_NORMAIS, estado, agora: () => AGORA, simular });
  assert.ok(t, `a trava existe em «${estado}»`);
  return { t: t as TravaDaResposta, linhas };
}

/** repete o laço do `rodarTesteDaSofia`: o modelo responde, a trava vê a resposta pronta, uma chamada reprovada volta como ferramenta */
function lacoDeMentira(t: TravaDaResposta | undefined, historico: BaseMessage[], respostasSeguintes: string[], agendaDaReconsulta: string, voltasRestantes = 5, idDoResultado?: string) {
  const chamadas: string[] = [];
  let texto = (historico[historico.length - 1] as AIMessage).content as string;
  let seguintes = [...respostasSeguintes];
  for (let guarda = 0; guarda < 10; guarda++) {
    const passo = passoDaRespostaPronta(t, historico, texto, voltasRestantes);
    if ('texto' in passo) return { texto: passo.texto, historico, chamadas };
    for (const c of passo.chamadas) {
      chamadas.push(`${c.name}:${JSON.stringify(c.args)}`);
      historico.push(new ToolMessage({ tool_call_id: idDoResultado ?? c.id ?? '', content: agendaDaReconsulta }));
    }
    texto = seguintes.shift() ?? '';
    historico.push(new AIMessage(texto));
    voltasRestantes--;
  }
  throw new Error('o laço de mentira girou sem fim');
}

// ── o catálogo e o estado ────────────────────────────────────────────────────────────────────────────

test('catálogo: nasce DESLIGADA, só no papel antes de ligar, só em Parauapebas', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_TRAVA_HORARIO);
  assert.ok(a, 'a automação está no catálogo');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.deepEqual(a.soNasUnidades, ['doutor-hernia-parauapebas']);
  assert.deepEqual(UNIDADES_DA_TRAVA, ['doutor-hernia-parauapebas']);
  assert.equal(a.chave, 'CHATWOOT_TRAVA_HORARIO_SLUGS');
});

test('estado: sem chave = desligado; na lista = ligado; FORA do piloto é sempre desligado, mesmo na lista', () => {
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-parauapebas', {}), 'desligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-parauapebas', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-parauapebas' }), 'ligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-salto', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-salto,doutor-hernia-parauapebas' }), 'desligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-araguaina', { CHATWOOT_TRAVA_HORARIO_SLUGS: '*' }), 'desligado');
});

// ── chave desligada = idêntico a hoje ────────────────────────────────────────────────────────────────

test('desligada: não há trava (o laço nem recebe o gancho) — mesmo com a resposta cheia de horário que passou', () => {
  const t = criarTravaDoHorario({ unit: unidade(), conversa: CONVERSA, falas: FALAS_NORMAIS, estado: 'desligado', agora: () => AGORA });
  assert.equal(t, null);
  // e o passo do laço sem trava devolve a resposta como veio, sem tocar no histórico
  const h = historicoDoTurno('Tenho hoje às 8h ou às 9h. Qual fica melhor?');
  const antes = h.length;
  assert.deepEqual(passoDaRespostaPronta(undefined, h, 'Tenho hoje às 8h ou às 9h. Qual fica melhor?', 5), { texto: 'Tenho hoje às 8h ou às 9h. Qual fica melhor?' });
  assert.equal(h.length, antes);
});

test('sem agenda conectada na unidade, ou paciente que agradeceu/encerrou: a trava nem entra (como no Kommo)', () => {
  assert.equal(criarTravaDoHorario({ unit: unidade({ spineEnabled: false }), conversa: CONVERSA, falas: FALAS_NORMAIS, estado: 'ligado', agora: () => AGORA }), null);
  assert.equal(criarTravaDoHorario({ unit: unidade({ spineToken: null }), conversa: CONVERSA, falas: FALAS_NORMAIS, estado: 'seco', agora: () => AGORA }), null);
  const agradeceu = [{ role: 'assistant' as const, content: 'Sua consulta está marcada para amanhã às 9h.' }, { role: 'user' as const, content: 'Obrigado!' }];
  assert.equal(criarTravaDoHorario({ unit: unidade(), conversa: CONVERSA, falas: agradeceu, estado: 'ligado', agora: () => AGORA }), null);
});

// ── um teste por motivo da trava, no caminho do CRM ─────────────────────────────────────────────────

test('os quatro códigos vêm da trava de verdade (se a frase do motivo mudar lá, este teste quebra)', () => {
  const passou = travaDoHorario({ texto: 'Tenho hoje às 8h ou às 9h. Qual fica melhor?', agoraLocal: AGORA_LOCAL, consultas: [], ferramentas: [], jaReconsultou: false });
  const vencida = travaDoHorario({
    texto: 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?',
    agoraLocal: AGORA_LOCAL,
    consultas: [{ noTurno: false, em: '2026-12-09T05:00', confirmados: true }],
    ferramentas: [],
    jaReconsultou: false,
  });
  const sem = travaDoHorario({ texto: 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?', agoraLocal: AGORA_LOCAL, consultas: [], ferramentas: [], jaReconsultou: false });
  const turno = travaDoHorario({ texto: 'Prefere de manhã ou à tarde?', agoraLocal: AGORA_LOCAL, consultas: [], ferramentas: [], jaReconsultou: false });
  assert.equal(codigoDaTrava(passou!.motivo), 'horario-passado');
  assert.equal(codigoDaTrava(vencida!.motivo), 'consulta-vencida');
  assert.equal(codigoDaTrava(sem!.motivo), 'sem-consulta');
  assert.equal(codigoDaTrava(turno!.motivo), 'manha-ou-tarde');
  assert.equal(codigoDaTrava('qualquer outra coisa'), 'outro');
});

test('HORÁRIO QUE PASSOU — só no papel: a resposta sai igual e a linha traz código, horários e a consulta do turno', () => {
  const resposta = 'Tenho hoje às 8h ou às 15h. Qual fica melhor pra você?';
  const { t, linhas } = trava('seco');
  const h = historicoDoTurno(resposta, { quando: '2026-12-09T09:58' });
  const r = lacoDeMentira(t, h, [], '');
  assert.equal(r.texto, resposta, 'a resposta sai como veio');
  assert.deepEqual(r.chamadas, []);
  assert.equal(linhas.length, 1);
  const l = linhas[0];
  assert.deepEqual([l.unidade, l.automacao, l.leadId, l.acao], ['doutor-hernia-parauapebas', ID_TRAVA_HORARIO, leadDaConversaChatwoot(CONVERSA), 'pularia']);
  assert.equal(l.alvo, `horario-passado@${AGORA_LOCAL}`);
  assert.deepEqual(l.valor, { codigo: 'horario-passado', faria: 'cortar_passado', horarios: ['2026-12-09T08:00', '2026-12-09T15:00'], consultouNoTurno: true, consultasNoTurno: 1, repeteOfertaAnterior: false });
  assert.match(l.motivo ?? '', /ofereceu horário que já passou \(09\/12 08:00; agora 09\/12 10:00\)/);
});

test('HORÁRIO QUE PASSOU — ligado, agenda já consultada no turno: o 8h sai e dá lugar aos horários da consulta', () => {
  const { t, linhas } = trava('ligado');
  const h = historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor pra você?', { quando: '2026-12-09T09:58' });
  const r = lacoDeMentira(t, h, [], '');
  assert.ok(!/hoje/.test(r.texto), r.texto);
  assert.match(r.texto, /Tenho quinta-feira, 10\/12, às 8h ou às 15h\./);
  assert.deepEqual(r.chamadas, []);
  assert.equal(linhas.length, 0, 'ligado não escreve no papel');
});

test('HORÁRIO QUE PASSOU — ligado, sem consulta no turno: reconsulta a agenda a partir de hoje (UMA vez) e a resposta nova sai', () => {
  const { t } = trava('ligado');
  const h = historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor pra você?');
  const r = lacoDeMentira(t, h, ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.deepEqual(r.chamadas, ['consultar_horarios:{"data":"2026-12-09"}']);
  assert.equal(r.texto, 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?');
  // a resposta reprovada saiu do histórico: o modelo não a vê como dele
  assert.ok(!r.historico.some((m) => m.getType() === 'ai' && m.content === 'Tenho hoje às 8h ou às 15h. Qual fica melhor pra você?'));
});

test('CONSULTA VENCIDA — só no papel anota; ligado reconsulta a partir do dia oferecido', () => {
  // um resultado de agenda de 05:00 (5 h antes, mais que os 180 min de validade) ainda no histórico
  const velha = [new HumanMessage('oi'), new AIMessage({ content: '', tool_calls: [{ id: 'v1', name: 'consultar_horarios', args: {}, type: 'tool_call' }] }), new ToolMessage({ tool_call_id: 'v1', content: resultadoDaAgenda('2026-12-09T05:00') }), new AIMessage('Tenho horários.')];
  const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';
  const seco = trava('seco');
  const rs = lacoDeMentira(seco.t, historicoDoTurno(resposta, undefined, velha), [], '');
  assert.equal(rs.texto, resposta);
  assert.equal(seco.linhas.length, 1);
  assert.equal(seco.linhas[0].alvo, `consulta-vencida@${AGORA_LOCAL}`);
  assert.equal(seco.linhas[0].valor.consultouNoTurno, false);
  assert.match(seco.linhas[0].motivo ?? '', /consulta à agenda de 09\/12 05:00/);

  const ligado = trava('ligado');
  const rl = lacoDeMentira(ligado.t, historicoDoTurno(resposta, undefined, velha), ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.deepEqual(rl.chamadas, ['consultar_horarios:{"data":"2026-12-10"}']);
  assert.match(rl.texto, /15h/);
});

test('SEM CONSULTA — só no papel: anota que NÃO houve consulta no turno; ligado reconsulta e a resposta nova sai', () => {
  const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';
  const seco = trava('seco');
  const rs = lacoDeMentira(seco.t, historicoDoTurno(resposta), [], '');
  assert.equal(rs.texto, resposta);
  assert.equal(seco.linhas.length, 1);
  assert.equal(seco.linhas[0].alvo, `sem-consulta@${AGORA_LOCAL}`);
  assert.deepEqual(seco.linhas[0].valor, { codigo: 'sem-consulta', faria: 'reconsultar', horarios: ['2026-12-10T08:00', '2026-12-10T09:30'], consultouNoTurno: false, consultasNoTurno: 0, repeteOfertaAnterior: false });

  const ligado = trava('ligado');
  const rl = lacoDeMentira(ligado.t, historicoDoTurno(resposta), ['Tenho quinta-feira, 10/12, às 8h30 ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00', undefined, '08:30, 15:00'));
  assert.deepEqual(rl.chamadas, ['consultar_horarios:{"data":"2026-12-10"}']);
  assert.match(rl.texto, /8h30/);
});

test('SEM CONSULTA num horário que a própria Sofia já tinha oferecido antes (o paciente escolheu): a confirmação NÃO é trocada por reoferta', () => {
  const falas = [
    { role: 'user' as const, content: 'quero marcar' },
    { role: 'assistant' as const, content: 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?' },
    { role: 'user' as const, content: 'pode ser 8h' },
  ];
  const confirmacao = 'Pode ser quinta 10/12 às 8h? Me confirma seu nome completo pra eu marcar.';
  const ligado = trava('ligado', { falas });
  const rl = lacoDeMentira(ligado.t, historicoDoTurno(confirmacao), [], '');
  assert.equal(rl.texto, confirmacao);
  assert.deepEqual(rl.chamadas, [], 'nenhuma reconsulta: ela confirma o que o paciente escolheu');
  // em «só no papel» a linha registra que a trava DEIXARIA PASSAR (a medição não conta isto como corte)
  const seco = trava('seco', { falas });
  lacoDeMentira(seco.t, historicoDoTurno(confirmacao), [], '');
  assert.equal(seco.linhas.length, 1);
  assert.equal(seco.linhas[0].alvo, `sem-consulta@${AGORA_LOCAL}`);
  assert.equal(seco.linhas[0].valor.faria, 'deixar-passar');
  assert.equal(seco.linhas[0].valor.repeteOfertaAnterior, true);
  // horário que ela NUNCA ofereceu continua sendo «sem consulta» e reconsulta
  const outro = trava('ligado', { falas });
  const ro = lacoDeMentira(outro.t, historicoDoTurno('Tenho sexta-feira, 11/12, às 9h30 ou às 14h. Qual fica melhor?'), ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.deepEqual(ro.chamadas, ['consultar_horarios:{"data":"2026-12-11"}']);
  // um horário repetido E um novo na mesma resposta: o novo nunca foi consultado, então reconsulta
  const misto = trava('ligado', { falas });
  const rm = lacoDeMentira(misto.t, historicoDoTurno('Pode ser quinta 10/12 às 8h, ou prefere sexta 11/12 às 9h30?'), ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(rm.chamadas.length, 1);
  // e a repetição de um horário que já PASSOU não ganha a tolerância (não é «sem consulta»)
  const antigo = trava('ligado', { falas: [{ role: 'assistant' as const, content: 'Tenho hoje às 8h ou às 15h. Qual fica melhor?' }, { role: 'user' as const, content: 'quero marcar' }] });
  const rp = lacoDeMentira(antigo.t, historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor?'), ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(rp.chamadas.length, 1);
});

test('MANHÃ OU TARDE — só no papel anota; ligado sem consulta reconsulta a partir de amanhã', () => {
  const resposta = 'Perfeito! Você prefere vir pela manhã ou à tarde?';
  const seco = trava('seco');
  const rs = lacoDeMentira(seco.t, historicoDoTurno(resposta), [], '');
  assert.equal(rs.texto, resposta);
  assert.equal(seco.linhas[0].alvo, `manha-ou-tarde@${AGORA_LOCAL}`);
  assert.deepEqual(seco.linhas[0].valor.horarios, []);

  const ligado = trava('ligado');
  const rl = lacoDeMentira(ligado.t, historicoDoTurno(resposta), ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.deepEqual(rl.chamadas, ['consultar_horarios:{"data":"2026-12-10"}']);
});

test('MANHÃ OU TARDE — ligado, agenda já consultada no turno com horários: a pergunta dá lugar a dois horários (corte em código, nenhuma chamada a mais)', () => {
  const { t, linhas } = trava('ligado');
  const h = historicoDoTurno('Perfeito! Você prefere vir pela manhã ou à tarde?', { quando: '2026-12-09T09:59' });
  const r = lacoDeMentira(t, h, [], '');
  assert.deepEqual(r.chamadas, []);
  assert.ok(!/manhã ou/i.test(r.texto), r.texto);
  assert.match(r.texto, /Tenho quinta-feira, 10\/12, às 8h ou às 15h\./);
  assert.equal(linhas.length, 0);
  // e em «só no papel» a mesma situação só anota
  const seco = trava('seco');
  const rs = lacoDeMentira(seco.t, historicoDoTurno('Perfeito! Você prefere vir pela manhã ou à tarde?', { quando: '2026-12-09T09:59' }), [], '');
  assert.match(rs.texto, /manhã ou à tarde/);
  assert.equal(seco.linhas[0].valor.faria, 'refazer_turno');
});

// ── os limites ────────────────────────────────────────────────────────────────────────────────────────

test('a reconsulta é UMA por turno: se a resposta nova volta com horário que passou, o corte em código fecha (não gira)', () => {
  const { t } = trava('ligado');
  const h = historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor?');
  const r = lacoDeMentira(t, h, ['Então hoje às 8h ou às 15h? Qual prefere?'], resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(r.chamadas.length, 1, 'uma só consulta à agenda');
  assert.ok(!/hoje/.test(r.texto), r.texto);
});

test('defesa: mesmo que o resultado da reconsulta não case com a chamada no histórico, a reconsulta é UMA só (o laço não gira)', () => {
  const { t } = trava('ligado');
  const h = historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor?');
  const r = lacoDeMentira(t, h, ['Então hoje às 8h ou às 15h?'], resultadoDaAgenda('2026-12-09T10:00'), 5, 'id-que-nao-casa');
  assert.equal(r.chamadas.length, 1, 'uma só consulta à agenda');
  assert.ok(!/hoje/.test(r.texto), r.texto);
});

test('sem voltas sobrando no laço, não reconsulta: horário que passou sai em código; sem consulta a resposta passa', () => {
  const { t } = trava('ligado');
  const passado = lacoDeMentira(t, historicoDoTurno('Tenho hoje às 8h ou às 15h. Qual fica melhor?'), [], '', 1);
  assert.deepEqual(passado.chamadas, []);
  assert.ok(!/hoje/.test(passado.texto), passado.texto);
  const sem = trava('ligado');
  const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';
  const rs = lacoDeMentira(sem.t, historicoDoTurno(resposta), [], '', 1);
  assert.deepEqual(rs.chamadas, []);
  assert.equal(rs.texto, resposta);
});

test('resposta sem horário e sem pergunta de turno passa intacta, nos dois modos, sem linha no papel', () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { t, linhas } = trava(estado);
    const r = lacoDeMentira(t, historicoDoTurno('Entendi! Me conta há quanto tempo sente essa dor?'), [], '');
    assert.equal(r.texto, 'Entendi! Me conta há quanto tempo sente essa dor?');
    assert.deepEqual(r.chamadas, []);
    assert.equal(linhas.length, 0);
  }
});

test('consulta feita neste turno com a lista de agora e a resposta usando-a: passa (nenhum corte à toa)', () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { t, linhas } = trava(estado);
    const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?';
    const r = lacoDeMentira(t, historicoDoTurno(resposta, { quando: '2026-12-09T09:59' }), [], '');
    assert.equal(r.texto, resposta);
    assert.equal(linhas.length, 0);
  }
});

test('a trava que falha NUNCA derruba a resposta: a resposta sai como veio', () => {
  const t = criarTravaDoHorario({
    unit: unidade(),
    conversa: CONVERSA,
    falas: FALAS_NORMAIS,
    estado: 'seco',
    agora: () => AGORA,
    simular: () => {
      throw new Error('banco fora do ar');
    },
  })!;
  const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';
  const r = lacoDeMentira(t, historicoDoTurno(resposta), [], '');
  assert.equal(r.texto, resposta);
});

test('a linha do papel não carrega a fala do paciente nem a resposta da Sofia: só código, horários e contagem', () => {
  const { t, linhas } = trava('seco');
  lacoDeMentira(t, historicoDoTurno('Maria, tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?'), [], '');
  const tudo = JSON.stringify(linhas);
  assert.ok(!/Maria|quero marcar|Qual fica melhor/.test(tudo), tudo);
});

test('o laço do CRM chama a trava (a fiação em playground.controller.ts)', () => {
  const fonte = readFileSync(new URL('../controllers/playground.controller.ts', import.meta.url), 'utf8');
  assert.match(fonte, /passoDaRespostaPronta\(opts\.travaDaResposta, history, textoDe\(ai\.content\), MAX_ITERS - 1 - i\)/);
  assert.match(fonte, /toolCalls = passo\.chamadas/);
  const sofia = readFileSync(new URL('./chatwoot-sofia.ts', import.meta.url), 'utf8');
  assert.match(sofia, /\.\.\.\(trava \? \{ travaDaResposta: trava \} : \{\}\)/);
  assert.match(sofia, /estado: p\.continuacao \? 'desligado'/);
});
