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
import { aplicarConfigs, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { carimboDaConsulta, travaDoHorario } from '../agent/horario-oferecido.js';
import { rodarLacoDoModelo } from '../agent/laco-do-modelo.js';
import { AUTOMACOES } from './automacoes.js';
import {
  codigoDaTrava,
  criarTravaDoHorario,
  estadoDaTravaDoHorario,
  ID_TRAVA_HORARIO,
  fatosDaTolerancia,
  passoDaRespostaPronta,
  ultimaSaidaDaConversa,
  UNIDADES_DA_TRAVA,
  type UltimaSaida,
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
function trava(estado: Estado, extras: { unit?: Unit; falas?: Array<{ role: 'user' | 'assistant'; content: string }>; ultimaSaida?: UltimaSaida | null } = {}) {
  const linhas: Linha[] = [];
  const simular: RegistroDaTrava = (u, automacao, s) => void linhas.push({ unidade: u.slug, automacao, leadId: s.leadId, acao: s.acao, alvo: s.alvo, valor: s.valor, motivo: s.motivo });
  const t = criarTravaDoHorario({ unit: extras.unit ?? unidade(), conversa: CONVERSA, falas: extras.falas ?? FALAS_NORMAIS, ultimaSaida: extras.ultimaSaida, estado, agora: () => AGORA, simular });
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

test('catálogo: nasce DESLIGADA, só no papel antes de ligar, só em Parauapebas e nas 7 que saíram do Kommo', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_TRAVA_HORARIO);
  assert.ok(a, 'a automação está no catálogo');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.deepEqual(a.soNasUnidades, ['doutor-hernia-parauapebas', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-balsas', 'doutor-hernia-araguaina', 'doutor-hernia-rioverde', 'doutor-hernia-acailandia', 'doutor-hernia-canaa']);
  assert.deepEqual(UNIDADES_DA_TRAVA, a.soNasUnidades, 'o código e a tela dizem as mesmas unidades');
  assert.equal(a.chave, 'CHATWOOT_TRAVA_HORARIO_SLUGS');
});

test('estado: sem chave = desligado; na lista = ligado; FORA do piloto é sempre desligado, mesmo na lista', () => {
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-parauapebas', {}), 'desligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-parauapebas', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-parauapebas' }), 'ligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-salto', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-salto,doutor-hernia-parauapebas' }), 'desligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-recife', { CHATWOOT_TRAVA_HORARIO_SLUGS: '*' }), 'desligado');
  // as 7 que saíram do Kommo em dezembro: valem como Parauapebas (sem chave = desligado; na lista = ligado)
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-araguaina', {}), 'desligado');
  assert.equal(estadoDaTravaDoHorario('doutor-hernia-araguaina', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-araguaina' }), 'ligado');
});

test('estado em produção: nas 7 de conta própria, sem chave, nasce em «só no papel» (anota, não muda a resposta); Parauapebas segue desligada', () => {
  const ARAGUAINA: ConfigChatwootUnidade = { ...SEMENTE_PARAUAPEBAS, slug: 'doutor-hernia-araguaina', contaId: 13, subdominio: null, prefixoModelos: 'araguaina_', kapsoPhoneNumberId: null, wabaId: null, envSufixo: 'ARAGUAINA', caixas: [{ id: 15, tipo: 'cloud' }] };
  aplicarConfigs([SEMENTE_PARAUAPEBAS, ARAGUAINA]);
  try {
    assert.equal(estadoDaTravaDoHorario('doutor-hernia-araguaina', {}), 'seco');
    assert.equal(estadoDaTravaDoHorario('doutor-hernia-araguaina', { CHATWOOT_TRAVA_HORARIO_SLUGS: 'doutor-hernia-araguaina' }), 'ligado');
    assert.equal(estadoDaTravaDoHorario('doutor-hernia-parauapebas', {}), 'desligado');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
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
  assert.deepEqual(l.valor, { codigo: 'horario-passado', faria: 'cortar_passado', horarios: ['2026-12-09T08:00', '2026-12-09T15:00'], consultouNoTurno: true, consultasNoTurno: 1, ultimaSaida: 'nenhuma', idadeUltimaSaidaMin: null, repeteUltimaOferta: false, dentroDoPrazo: false, tolerada: false });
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
  assert.deepEqual(seco.linhas[0].valor, { codigo: 'sem-consulta', faria: 'reconsultar', horarios: ['2026-12-10T08:00', '2026-12-10T09:30'], consultouNoTurno: false, consultasNoTurno: 0, ultimaSaida: 'nenhuma', idadeUltimaSaidaMin: null, repeteUltimaOferta: false, dentroDoPrazo: false, tolerada: false });

  const ligado = trava('ligado');
  const rl = lacoDeMentira(ligado.t, historicoDoTurno(resposta), ['Tenho quinta-feira, 10/12, às 8h30 ou às 15h. Qual fica melhor?'], resultadoDaAgenda('2026-12-09T10:00', undefined, '08:30, 15:00'));
  assert.deepEqual(rl.chamadas, ['consultar_horarios:{"data":"2026-12-10"}']);
  assert.match(rl.texto, /8h30/);
});

// ── a tolerância estreita do «sem consulta» (a confirmação do horário que a Sofia acabou de oferecer) ─────────────────

const min = (m: number) => AGORA.getTime() - m * 60_000;
const OFERTA_10_12 = 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor pra você?';
const CONFIRMA_10_12 = 'Pode ser quinta 10/12 às 8h? Me confirma seu nome completo pra eu marcar.';
const TROCA = ['Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?'];

/** a resposta sai como veio e nenhuma reconsulta é pedida? */
function passa(t: TravaDaResposta, resposta: string) {
  const r = lacoDeMentira(t, historicoDoTurno(resposta), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
  return r.chamadas.length === 0 && r.texto === resposta;
}

test('CONTROLE: confirmação do horário que a Sofia ofereceu há 20 min continua passando (ligado) e a linha do papel diz por quê', () => {
  const ultimaSaida = { deSofia: true, texto: OFERTA_10_12, emMs: min(20) };
  assert.equal(passa(trava('ligado', { ultimaSaida }).t, CONFIRMA_10_12), true);
  const seco = trava('seco', { ultimaSaida });
  lacoDeMentira(seco.t, historicoDoTurno(CONFIRMA_10_12), [], '');
  assert.equal(seco.linhas.length, 1);
  assert.equal(seco.linhas[0].alvo, `sem-consulta@${AGORA_LOCAL}`);
  assert.equal(seco.linhas[0].valor.faria, 'deixar-passar');
  assert.deepEqual(
    [seco.linhas[0].valor.ultimaSaida, seco.linhas[0].valor.idadeUltimaSaidaMin, seco.linhas[0].valor.repeteUltimaOferta, seco.linhas[0].valor.dentroDoPrazo, seco.linhas[0].valor.tolerada],
    ['sofia', 20, true, true, true],
  );
  // «só no papel» registra os mesmos fatos para a repetição ANTIGA, com tolerada=false: é isso que separa uma da outra na consulta
  const antiga = trava('seco', { ultimaSaida: { deSofia: true, texto: 'Tenho quinta-feira, 10/12, às 8h ou às 15h.', emMs: min(24 * 60) } });
  lacoDeMentira(antiga.t, historicoDoTurno(CONFIRMA_10_12), [], '');
  assert.deepEqual([antiga.linhas[0].valor.faria, antiga.linhas[0].valor.idadeUltimaSaidaMin, antiga.linhas[0].valor.dentroDoPrazo, antiga.linhas[0].valor.tolerada], ['reconsultar', 1440, false, false]);
});

test('FUGA 1: horário com data oferecido ONTEM e repetido hoje NÃO passa: reconsulta', () => {
  const t = trava('ligado', { ultimaSaida: { deSofia: true, texto: 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?', emMs: min(24 * 60) } }).t;
  const r = lacoDeMentira(t, historicoDoTurno(CONFIRMA_10_12), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
  assert.deepEqual(r.chamadas, ['consultar_horarios:{"data":"2026-12-10"}']);
});

test('FUGA 2: «amanhã às 8h» dito dias atrás NÃO é o amanhã de hoje: reconsulta (o dia vem da data em que a fala saiu)', () => {
  const dias = trava('ligado', { ultimaSaida: { deSofia: true, texto: 'Tenho amanhã às 8h ou às 15h. Qual fica melhor?', emMs: min(3 * 24 * 60) } }).t;
  const r = lacoDeMentira(dias, historicoDoTurno('Pode ser amanhã às 8h? Me confirma seu nome completo.'), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(r.chamadas.length, 1);
  // o mesmo «amanhã» dito HÁ POUCO, no mesmo dia, é o mesmo amanhã: passa
  assert.equal(passa(trava('ligado', { ultimaSaida: { deSofia: true, texto: 'Tenho amanhã às 8h ou às 15h. Qual fica melhor?', emMs: min(20) } }).t, 'Pode ser amanhã às 8h? Me confirma seu nome completo.'), true);
  // isolando o cálculo do dia (sem o prazo): dito às 23:50 de 08/12, «amanhã» era 09/12; às 00:10 de 09/12 «amanhã» é 10/12 — não repete
  const meiaNoite = new Date('2026-12-09T03:10:00Z'); // 00:10 em Belém
  const f = fatosDaTolerancia({
    ultimaSaida: { deSofia: true, texto: 'Tenho amanhã às 8h ou às 15h.', emMs: Date.parse('2026-12-09T02:50:00Z') },
    ofertas: [{ data: '2026-12-10', hora: '08:00' }],
    agora: meiaNoite,
    agoraLocal: '2026-12-09T00:10',
    fuso: 'America/Belem',
  });
  assert.equal(f.repeteUltimaOferta, false, 'o dia da fala é o de quando ela saiu, não o de hoje');
  assert.equal(f.dentroDoPrazo, false);
});

test('FUGA 3: «sexta» dita semana passada vira a sexta que vem e NÃO passa: reconsulta; «sexta» dita numa sexta não tem dia conhecido', () => {
  const t = trava('ligado', { ultimaSaida: { deSofia: true, texto: 'Tenho sexta às 8h ou às 15h. Qual fica melhor?', emMs: min(7 * 24 * 60) } }).t;
  const r = lacoDeMentira(t, historicoDoTurno('Pode ser sexta às 8h? Me confirma seu nome completo.'), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(r.chamadas.length, 1);
  // dita numa SEXTA (04/12), sem data: o dia fica desconhecido e nunca é tolerado, nem dentro do prazo
  const sexta = Date.parse('2026-12-04T13:00:00Z');
  const f = fatosDaTolerancia({ ultimaSaida: { deSofia: true, texto: 'Prefere a sexta às 8h ou às 15h?', emMs: sexta }, ofertas: [{ data: null, hora: '08:00' }], agora: new Date(sexta + 600_000), agoraLocal: '2026-12-04T10:10', fuso: 'America/Belem' });
  assert.equal(f.repeteUltimaOferta, false);
});

test('NÃO é da Sofia (equipe, lembrete, modelo da régua, celular) ou NÃO existe saída: a mesma confirmação, dentro do prazo, reconsulta', () => {
  const dela = { texto: OFERTA_10_12, emMs: min(20) };
  for (const ultimaSaida of [{ deSofia: false, ...dela }, null, undefined]) {
    const t = trava('ligado', { ultimaSaida }).t;
    const r = lacoDeMentira(t, historicoDoTurno(CONFIRMA_10_12), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
    assert.equal(r.chamadas.length, 1, JSON.stringify(ultimaSaida ?? null));
  }
});

test('o horário só em fala do PACIENTE não conta como oferta: sem saída da clínica, repetir o que ele disse reconsulta', () => {
  const falas = [{ role: 'user' as const, content: 'quero quinta 10/12 às 8h' }];
  const t = trava('ligado', { falas }).t;
  const r = lacoDeMentira(t, historicoDoTurno(CONFIRMA_10_12), TROCA, resultadoDaAgenda('2026-12-09T10:00'));
  assert.equal(r.chamadas.length, 1);
});

test('horário repetido E um novo na mesma resposta: o novo nunca foi oferecido, reconsulta; horário que passou e «manhã ou tarde?» nunca têm a tolerância', () => {
  const ultimaSaida = { deSofia: true, texto: OFERTA_10_12, emMs: min(20) };
  const misto = trava('ligado', { ultimaSaida });
  assert.equal(lacoDeMentira(misto.t, historicoDoTurno('Pode ser quinta 10/12 às 8h, ou prefere sexta 11/12 às 9h30?'), TROCA, resultadoDaAgenda('2026-12-09T10:00')).chamadas.length, 1);
  const passado = trava('ligado', { ultimaSaida: { deSofia: true, texto: 'Tenho hoje às 8h ou às 15h. Qual fica melhor?', emMs: min(20) } });
  assert.equal(lacoDeMentira(passado.t, historicoDoTurno('Pode ser hoje às 8h?'), TROCA, resultadoDaAgenda('2026-12-09T10:00')).chamadas.length, 1);
  const turno = trava('ligado', { ultimaSaida });
  assert.equal(lacoDeMentira(turno.t, historicoDoTurno('Você prefere vir pela manhã ou à tarde?'), TROCA, resultadoDaAgenda('2026-12-09T10:00')).chamadas.length, 1);
});

test('ultimaSaidaDaConversa: a última mensagem PÚBLICA que saiu; o robô Sofia ou o conector com dd_sofia são «da Sofia»; o resto é «de outro»', () => {
  const m = (o: Record<string, unknown>) => ({ message_type: 1, private: false, content: 'x', created_at: 1_800_000_000, sender: { type: 'user', id: 5 }, content_attributes: {}, ...o });
  assert.deepEqual(ultimaSaidaDaConversa([m({ content: 'oi', sender: { type: 'agent_bot', id: 9 } })]), { deSofia: true, texto: 'oi', emMs: 1_800_000_000_000 });
  assert.equal(ultimaSaidaDaConversa([m({ content_attributes: { dd_sofia: true }, sender: { type: 'user', id: 2 } })])!.deSofia, true);
  assert.equal(ultimaSaidaDaConversa([m({ sender: { type: 'user', id: 5 } })])!.deSofia, false, 'equipe');
  assert.equal(ultimaSaidaDaConversa([m({ sender: { type: 'user', id: 2 } })])!.deSofia, false, 'conector SEM a marca (régua, histórico antigo)');
  assert.equal(ultimaSaidaDaConversa([m({ message_type: 3, content_attributes: { dd_sofia: true } })])!.deSofia, false, 'modelo aprovado');
  assert.equal(ultimaSaidaDaConversa([m({ sender: undefined, content_attributes: { external_echo: true } })])!.deSofia, false, 'eco do celular');
  // notas privadas, o paciente e a mensagem de espera não são «saída»: vale a anterior
  const sofia = m({ content: 'da sofia', sender: { type: 'agent_bot', id: 9 }, created_at: 1_800_000_000 });
  const depois = [m({ private: true, content: '🤖 nota' }), m({ message_type: 0, content: 'paciente' }), m({ content: 'espera', sender: { type: 'agent_bot', id: 9 }, content_attributes: { demora_espera: true } })];
  assert.equal(ultimaSaidaDaConversa([sofia, ...depois])!.texto, 'da sofia');
  // a equipe falou DEPOIS da Sofia: a última saída é a da equipe
  assert.equal(ultimaSaidaDaConversa([sofia, m({ content: 'da equipe', created_at: 1_800_000_100 })])!.deSofia, false);
  // sem data válida não dá para datar: null; sem saída nenhuma: null
  assert.equal(ultimaSaidaDaConversa([m({ created_at: undefined })]), null);
  assert.equal(ultimaSaidaDaConversa([m({ created_at: 0 })]), null, 'created_at zero não é data');
  assert.equal(ultimaSaidaDaConversa([m({ message_type: 0 })]), null);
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

test('borda das voltas: com 2 voltas sobrando reconsulta; com 1 não', () => {
  const resposta = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';
  const com2 = lacoDeMentira(trava('ligado').t, historicoDoTurno(resposta), TROCA, resultadoDaAgenda('2026-12-09T10:00'), 2);
  assert.equal(com2.chamadas.length, 1);
  const com1 = lacoDeMentira(trava('ligado').t, historicoDoTurno(resposta), TROCA, resultadoDaAgenda('2026-12-09T10:00'), 1);
  assert.equal(com1.chamadas.length, 0);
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

// ── o laço de VERDADE (`rodarLacoDoModelo`, o mesmo que o `rodarTesteDaSofia` usa), com modelo e ferramentas de mentira ──────────────

/** um modelo que responde na ordem: texto puro, ou {chamar} = pede uma ferramenta */
function modelo(roteiro: Array<string | { chamar: string; args: Record<string, unknown> }>) {
  const fila = [...roteiro];
  const vistas: BaseMessage[][] = [];
  return {
    vistas,
    invocar: async (h: BaseMessage[]) => {
      vistas.push([...h]);
      const r = fila.shift();
      if (r === undefined) throw new Error('o modelo de mentira ficou sem resposta');
      if (typeof r === 'string') return new AIMessage(r);
      return new AIMessage({ content: '', tool_calls: [{ id: `m${vistas.length}`, name: r.chamar, args: r.args, type: 'tool_call' }] });
    },
  };
}
function agenda(resultado: string) {
  const chamadas: Array<Record<string, unknown>> = [];
  return { chamadas, tool: { name: 'consultar_horarios', invoke: async (a: Record<string, unknown>) => (chamadas.push(a), resultado) } };
}
async function laco(m: ReturnType<typeof modelo>, tools: Array<{ name: string }>, trava: TravaDaResposta | undefined, maxVoltas = 8) {
  const historico: BaseMessage[] = [new HumanMessage('quero marcar uma consulta')];
  const respostas: string[] = [];
  const voltas: number[] = [];
  const r = await rodarLacoDoModelo({ historico, tools, maxVoltas, invocar: m.invocar, travaDaResposta: trava, aoResposta: (t) => respostas.push(t), aoVoltaDoModelo: (_ai, v) => voltas.push(v) });
  return { ...r, historico, respostas, voltas };
}
const AGENDA_AGORA = resultadoDaAgenda('2026-12-09T10:00');
const SEM_CONSULTA = 'Tenho quinta-feira, 10/12, às 8h ou às 9h30. Qual fica melhor?';

test('LAÇO REAL, sem trava: a resposta sai como veio, em uma volta (idêntico a antes)', async () => {
  const m = modelo(['Tenho hoje às 8h ou às 15h. Qual fica melhor?']);
  const r = await laco(m, [], undefined);
  assert.equal(r.resposta, 'Tenho hoje às 8h ou às 15h. Qual fica melhor?');
  assert.deepEqual([r.voltas, r.respostas.length], [[0], 1]);
});

test('LAÇO REAL, ligada: «sem consulta» vira UMA chamada a consultar_horarios, o modelo reescreve e a resposta nova sai', async () => {
  const a = agenda(AGENDA_AGORA);
  const m = modelo([SEM_CONSULTA, 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?']);
  const r = await laco(m, [a.tool], trava('ligado').t);
  assert.deepEqual(a.chamadas, [{ data: '2026-12-10' }], 'a agenda foi consultada uma vez, a partir do dia oferecido');
  assert.equal(r.resposta, 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?');
  assert.equal(r.voltas.length, 2);
  // o 2º pedido ao modelo já traz o resultado da agenda e NÃO traz a resposta reprovada como se fosse dele
  const segundo = m.vistas[1];
  assert.ok(segundo.some((x) => x.getType() === 'tool' && String(x.content).includes('Horários CONFIRMADOS')));
  assert.ok(!segundo.some((x) => x.getType() === 'ai' && x.content === SEM_CONSULTA));
});

test('LAÇO REAL, só no papel: a resposta sai como veio, a agenda NÃO é consultada e a linha é gravada', async () => {
  const a = agenda(AGENDA_AGORA);
  const seco = trava('seco');
  const r = await laco(modelo([SEM_CONSULTA]), [a.tool], seco.t);
  assert.equal(r.resposta, SEM_CONSULTA);
  assert.deepEqual(a.chamadas, []);
  assert.equal(seco.linhas.length, 1);
});

test('LAÇO REAL, ligada: o modelo consulta a agenda e ainda assim cita horário que passou → o corte em código sai, sem nova consulta', async () => {
  const a = agenda(AGENDA_AGORA);
  const m = modelo([{ chamar: 'consultar_horarios', args: { data: '2026-12-09' } }, 'Tenho hoje às 8h ou às 15h. Qual fica melhor?']);
  const r = await laco(m, [a.tool], trava('ligado').t);
  assert.equal(a.chamadas.length, 1, 'só a consulta do próprio modelo');
  assert.ok(!/hoje/.test(r.resposta), r.resposta);
  assert.match(r.resposta, /Tenho quinta-feira, 10\/12, às 8h ou às 15h\./);
  assert.deepEqual(r.respostas, [r.resposta], 'o que sai é o texto cortado');
});

test('LAÇO REAL: o limite de voltas conta certo — com 2 voltas não reconsulta (a resposta sai), com 3 reconsulta e fecha', async () => {
  const sem = await laco(modelo([SEM_CONSULTA]), [agenda(AGENDA_AGORA).tool], trava('ligado').t, 2);
  assert.equal(sem.resposta, SEM_CONSULTA);
  assert.equal(sem.voltas.length, 1);
  const a = agenda(AGENDA_AGORA);
  const com = await laco(modelo([SEM_CONSULTA, 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?']), [a.tool], trava('ligado').t, 3);
  assert.equal(a.chamadas.length, 1);
  assert.equal(com.voltas.length, 2);
  assert.match(com.resposta, /8h ou às 15h/);
});

test('LAÇO REAL: ferramenta que não existe ou que lança vira ERRO para o modelo (não derruba); sem resposta no limite = resposta vazia', async () => {
  const lanca = { name: 'consultar_horarios', invoke: async () => Promise.reject(new Error('franquia fora')) };
  const m = modelo([{ chamar: 'nao_existe', args: {} }, { chamar: 'consultar_horarios', args: {} }, 'Vou verificar e já retorno.']);
  const r = await laco(m, [lanca], undefined);
  const erros = r.historico.filter((x) => x.getType() === 'tool').map((x) => String(x.content));
  assert.match(erros[0], /ERRO: tool nao_existe não existe/);
  assert.match(erros[1], /ERRO: a ferramenta consultar_horarios falhou \(Error: franquia fora\)/);
  assert.equal(r.resposta, 'Vou verificar e já retorno.');
  const preso = await laco(modelo([{ chamar: 'consultar_horarios', args: {} }, { chamar: 'consultar_horarios', args: {} }]), [agenda('ok').tool], undefined, 2);
  assert.equal(preso.resposta, '');
  assert.equal(preso.voltas.length, 2);
});

test('o rodarTesteDaSofia entrega ao laço a trava que recebeu (fiação; só confere o texto-fonte)', () => {
  const fonte = readFileSync(new URL('../controllers/playground.controller.ts', import.meta.url), 'utf8');
  assert.match(fonte, /rodarLacoDoModelo\(\{[\s\S]*travaDaResposta: opts\.travaDaResposta/);
});
