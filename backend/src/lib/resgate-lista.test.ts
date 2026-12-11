/**
 * A parte pura da lista de resgate: montagem, mapa de unidades (slug do Caixa), linha do RH e o relógio das 07:00.
 * Tudo com dados FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPINE_STATUS } from '../services/spine.service.js';
import {
  HORA_DA_CARGA, JANELA_SEM_REPETIR_DIAS, chaveDaJanela, MAXIMO_PADRAO, ORIGENS, TAMANHO_MAXIMO_DO_CORPO, agValido, agoraNoFuso, bloqueiosRetirados, decidirDaFranquia, diaEHoraDeBrasilia, horaDaCarga, linhaDoRh, mapaDeUnidades, montarLista, motivoSeguro, nomeParaExibir, refDaCarga, telefoneDaLista, totaisDoSeco,
  type AgendamentoDaPessoa, type Candidato, type Origem,
} from './resgate-lista.js';

const HOJE = '2026-12-02';
/** 02/12/2026 07:00 em Brasília */
const AGORA = new Date('2026-12-02T10:00:00Z');
const cand = (k: string, origem: Origem, o: Partial<Candidato> = {}): Candidato => ({ k, origem, nome: `Fulano ${k}`, telefone: null, dt: '2026-11-20', ...o });
const montar = (candidatos: Candidato[], o: Partial<Parameters<typeof montarLista>[0]> = {}) => montarLista({ hoje: HOJE, agora: AGORA, candidatos, ...o });

/** Um agendamento da pessoa na franquia (dados fictícios). */
const ag = (idSchedule: number, idStatus: number, dia: string, hora: string, categoria = 'Avaliação'): AgendamentoDaPessoa => ({ idSchedule, idStatus, categoria, ag: `${dia}T${hora}` });
const S = SPINE_STATUS;
/** FALTOU: o cartão em NÃO COMPARECEU e a franquia confirma a falta de 20/11 às 09:00. */
const faltou = (k: string, o: Partial<Candidato> = {}, extra: AgendamentoDaPessoa[] = []): Candidato => cand(k, 'nao-compareceu', { agenda: [ag(1, S.NAO_COMPARECEU, '2026-11-20', '09:00'), ...extra], ...o });
/** CONF: o cartão AGENDADO e a franquia mostra a consulta de amanhã às 14:30. */
const conf = (k: string, o: Partial<Candidato> = {}, extra: AgendamentoDaPessoa[] = []): Candidato => cand(k, 'confirmar', { agenda: [ag(10, S.AGENDADO, '2026-12-03', '14:30'), ...extra], ...o });

test('o formato novo: só `leads`; cada um com k, g, n, t, dt (dia da LISTA), ag, df, a — sem q, sem d e sem u (a rotina não os inventa)', () => {
  const { corpo } = montar([cand('1001', 'lead-semana', { telefone: '(63) 99999-0001', dt: '2026-12-01' }), faltou('1002', { telefone: '63 98888-0002' }), conf('1003', { telefone: '63 97777-0003' })]);
  assert.deepEqual(Object.keys(corpo), ['leads']);
  const por = (k: string) => corpo.leads.find((l) => l.k === k)!;
  assert.deepEqual(Object.keys(por('1001')).sort(), ['a', 'dt', 'g', 'k', 'n', 't']); // A/B: sem ag nem df
  assert.deepEqual(Object.keys(por('1002')).sort(), ['a', 'ag', 'df', 'dt', 'g', 'k', 'n', 't']); // FALTOU: ag e df
  assert.deepEqual(Object.keys(por('1003')).sort(), ['a', 'ag', 'dt', 'g', 'k', 'n', 't']); // CONF: ag, sem df
  assert.equal(por('1001').t, '5563999990001');
  assert.equal(por('1001').g, 'B');
  assert.equal(por('1001').dt, HOJE); // dt é o dia da lista, não o do fato (01/12)
  assert.deepEqual([por('1002').g, por('1002').ag, por('1002').df], ['FALTOU', '2026-11-20T09:00', '2026-11-20']);
  assert.deepEqual([por('1003').g, por('1003').ag], ['CONF', '2026-12-03T14:30']);
  for (const l of corpo.leads) assert.ok(!('d' in l) && !('u' in l) && !('q' in l) && l.g !== 'C');
});

test('sem telefone o campo t nem existe (a origem não tinha); com telefone vai só dígitos com 55', () => {
  const { corpo, contagens } = montar([cand('1', 'lead-semana'), cand('2', 'lead-semana', { telefone: '63 98888-7777' })]);
  assert.equal(corpo.leads.find((l) => l.k === '1')!.t, undefined);
  assert.equal(corpo.leads.find((l) => l.k === '2')!.t, '5563988887777');
  assert.equal(contagens.comTelefone, 1);
  assert.equal(contagens.semTelefone, 1);
});

test('telefoneDaLista: 10/11 dígitos ganham 55; 12/13 com 55 ficam; o resto não é telefone BR', () => {
  assert.equal(telefoneDaLista('99999-0001'), null); // 9 dígitos
  assert.equal(telefoneDaLista('(63) 99999-0001'), '5563999990001');
  assert.equal(telefoneDaLista('+55 63 3333-4444'), '556333334444');
  assert.equal(telefoneDaLista('+1 415 555 0100'), null);
  assert.equal(telefoneDaLista(null), null);
  assert.equal(telefoneDaLista('(011) 99999-0001'), '5511999990001'); // zero de tronco
  assert.equal(telefoneDaLista('+55 (063) 99999-0001'), '5563999990001');
  assert.equal(telefoneDaLista('sem'), null);
});

test('ordem: CONF (mais cedo primeiro), fechou-nao-iniciou, perdido, faltou, avaliou, semana; dentro da origem o fato mais recente primeiro', () => {
  const { corpo } = montar([
    cand('5', 'lead-semana'), cand('4', 'avaliou-nao-fechou'), faltou('3', { dt: '2026-11-10' }), faltou('6', { dt: '2026-11-28' }),
    cand('2', 'lead-perdido'), cand('crm:9', 'fechou-nao-iniciou'),
    conf('8', {}, []), conf('7', { agenda: [ag(11, S.CONFIRMADO, '2026-12-02', '16:00')] }),
  ]);
  assert.deepEqual(corpo.leads.map((l) => l.k), ['7', '8', 'crm:9', '2', '6', '3', '4', '5']);
  assert.deepEqual(corpo.leads.map((l) => l.g), ['CONF', 'CONF', 'A', 'A', 'FALTOU', 'FALTOU', 'B', 'B']);
});

test('a mesma pessoa (mesmo id, ou mesmo telefone) entra uma vez, na origem de maior prioridade', () => {
  const { corpo, contagens } = montar([
    cand('10', 'lead-semana', { telefone: '63 99999-0001' }),
    cand('crm:77', 'fechou-nao-iniciou', { telefone: '(63) 9 9999-0001' }), // outro id, MESMO telefone: é a mesma pessoa
    faltou('10', { telefone: '63 99999-0001' }), // o mesmo id em outra origem
    cand('11', 'lead-semana', { telefone: '63 98888-0002' }),
  ]);
  assert.deepEqual(corpo.leads.map((l) => l.k), ['crm:77', '11']);
  assert.equal(contagens.repetidos, 2);
  assert.equal(contagens.auditoria.repetidos, 0);
});

test('mesmo telefone com NOME DIFERENTE é outra pessoa (mãe e filho no mesmo número): as duas ficam, e a lista conta o compartilhamento', () => {
  const { corpo, contagens } = montar([
    cand('21', 'lead-perdido', { nome: 'Marta Teste', telefone: '63 99999-0021' }),
    faltou('22', { nome: 'Pedro Teste', telefone: '(63) 99999-0021' }),
    cand('crm:23', 'fechou-nao-iniciou', { nome: 'IA-Marta Teste', telefone: '+5563999990021' }), // a Marta de novo, vinda da franquia (prefixo IA-)
  ]);
  assert.deepEqual(corpo.leads.map((l) => l.k), ['crm:23', '22']); // a Marta uma vez (a da franquia, de maior prioridade) e o Pedro
  assert.equal(contagens.repetidos, 1);
  assert.equal(contagens.telefoneCompartilhado, 1);
});

test('telefones parecidos só nos 8 últimos dígitos mas com DDD diferente são pessoas diferentes', () => {
  const { corpo } = montar([cand('31', 'lead-semana', { nome: 'Ana Teste', telefone: '63 99999-0031' }), cand('32', 'lead-semana', { nome: 'Ana Teste', telefone: '94 99999-0031' })]);
  assert.equal(corpo.leads.length, 2);
});

test('o teto corta o fim (menor prioridade) e conta quantos ficaram de fora; o CONF tem teto à parte', () => {
  const candidatos = Array.from({ length: 12 }, (_, i) => cand(String(2000 + i), i < 3 ? 'lead-perdido' : 'lead-semana'));
  const { corpo, contagens } = montar(candidatos, { maximo: 5 });
  assert.equal(corpo.leads.length, 5);
  assert.equal(contagens.cortados, 7);
  assert.equal(contagens.porOrigem['lead-perdido'], 3);
  assert.equal(contagens.porOrigem['lead-semana'], 2);
  assert.equal(MAXIMO_PADRAO, 150);
  // 3 CONF + 12 de resgate com teto 5/2: o resgate não rouba a vaga do CONF, nem o contrário
  const mistos = montar([...candidatos, conf('3001'), conf('3002'), conf('3003')], { maximo: 5, maximoConf: 2 });
  assert.deepEqual([mistos.contagens.porGrupo.CONF, mistos.contagens.total], [2, 7]);
});

test('um corpo grande demais é cortado pelo fim, em BYTES, nunca enviado inteiro', () => {
  const nomeGrande = 'Ç'.repeat(900); // 2 bytes cada em UTF-8
  const candidatos = Array.from({ length: 200 }, (_, i) => cand(String(3000 + i), 'lead-semana', { nome: nomeGrande }));
  const { corpo, contagens } = montar(candidatos, { maximo: 300 });
  assert.ok(Buffer.byteLength(JSON.stringify(corpo), 'utf8') <= TAMANHO_MAXIMO_DO_CORPO);
  assert.equal(contagens.bytes, Buffer.byteLength(JSON.stringify(corpo), 'utf8'));
  assert.ok(contagens.cortados > 0);
  assert.equal(contagens.total, corpo.leads.length);
});

test('SEM CASAR POR NOME: chave de origem que não é id do Kommo nem crm:<id> derruba a montagem', () => {
  for (const ruim of ['Maria Silva', 'C1070', 'T1069', 'L12', 'crm:', 'crm:abc', '', '12 34']) {
    assert.throws(() => montar([cand(ruim, 'lead-semana')]), /chave de origem inválida/, `k=${JSON.stringify(ruim)}`);
  }
});

test('data inválida no candidato derruba a montagem', () => {
  assert.throws(() => montar([cand('1', 'lead-semana', { dt: '20/11/2026' })]), /data inválida/);
});

test('lista vazia ainda gera o corpo (a rotina rodou, não há ninguém)', () => {
  const { corpo, contagens } = montar([]);
  assert.deepEqual(corpo.leads, []);
  assert.equal(contagens.total, 0);
});

test('cada origem tem grupo e texto de ação; nenhuma produz C (a Suzanne não definiu o que é C)', () => {
  for (const [o, v] of Object.entries(ORIGENS)) assert.ok(v.acao.length > 10 && ['CONF', 'A', 'B', 'FALTOU'].includes(v.g), o);
});

// ── as 7 regras da Suzanne ────────────────────────────────────────────────────────────────────

test('REGRA 1 — a franquia é a fonte: a data e a hora vêm da agenda dela, não do cartão (o dt do cartão só ordena)', () => {
  const { corpo } = montar([conf('1', { dt: '2026-12-02', agenda: [ag(10, S.CONFIRMADO, '2026-12-03', '08:15')] })]);
  assert.equal(corpo.leads[0]!.ag, '2026-12-03T08:15');
  // sem agenda da franquia (sem idClient, franquia fora) não há de onde tirar `ag`: não vai
  const { corpo: c2, contagens } = montar([conf('2', { agenda: undefined }), faltou('3', { agenda: [] })]);
  assert.equal(c2.leads.length, 0);
  assert.equal(contagens.descartes['sem-ag'], 2);
});

test('REGRA 2 — CONF traz só a PRÓXIMA consulta futura da pessoa (nunca a 2ª, nunca sessão, nunca a que já passou)', () => {
  const { corpo, contagens } = montar([
    conf('1', { agenda: [ag(1, S.AGENDADO, '2026-12-10', '10:00'), ag(2, S.CONFIRMADO, '2026-12-03', '09:00'), ag(3, S.ATENDIDO, '2026-11-30', '09:00'), ag(4, S.AGENDADO, '2026-12-02', '06:00')] }),
    conf('2', { agenda: [ag(5, S.AGENDADO, '2026-12-03', '07:00', 'Sessão'), ag(6, S.AGENDADO, '2026-12-02', '15:00', 'Retorno')] }), // a sessão não é consulta; o retorno de hoje à tarde é
  ]);
  assert.deepEqual(corpo.leads.map((l) => [l.k, l.ag]), [['2', '2026-12-02T15:00'], ['1', '2026-12-03T09:00']]);
  assert.equal(contagens.auditoria.confPassada, 0);
});

test('REGRA 2 — consulta que já passou hoje (06:00 de hoje, são 07:00) e cancelada/desmarcada não é CONF', () => {
  const { corpo, contagens } = montar([
    conf('1', { agenda: [ag(1, S.AGENDADO, '2026-12-02', '06:00')] }), // já passou
    conf('2', { agenda: [ag(2, S.DESMARCADO, '2026-12-03', '09:00')] }), // desmarcada
    conf('3', { agenda: [ag(3, S.NAO_COMPARECEU, '2026-12-03', '09:00')] }), // status que não é de pé
  ]);
  assert.equal(corpo.leads.length, 0);
  assert.equal(contagens.descartes['sem-ag'], 3);
});

test('REGRA 2 — CONF só olha os próximos dias da janela; consulta mais longe é de outro dia', () => {
  const longe = conf('1', { agenda: [ag(1, S.AGENDADO, '2026-12-20', '10:00')] });
  assert.equal(montar([longe]).contagens.descartes['conf-fora-da-janela'], 1);
  assert.equal(montar([longe], { confDias: 30 }).corpo.leads.length, 1);
  assert.equal(montar([conf('2', { agenda: [ag(2, S.AGENDADO, '2027-06-01', '10:00')] })], { confDias: 30 }).contagens.descartes['ag-longe'], 1); // a mais de 120 dias
});

test('REGRA 3 — remarcação NUNCA gera FALTOU da consulta antiga (para depois)', () => {
  // desmarcou a de 20/11 (e a franquia deixou a falta registrada) e marcou outra para 05/12
  const { corpo, contagens } = montar([faltou('1', {}, [ag(2, S.AGENDADO, '2026-12-05', '10:00')])]);
  assert.equal(corpo.leads.length, 0);
  assert.equal(contagens.descartes.voltou, 1);
});

test('REGRA 3 — remarcação PARA ANTES também não: outra consulta atendida ou marcada pouco antes da falta tira a pessoa do FALTOU', () => {
  // a de 20/11 ficou como «não compareceu», mas a pessoa remarcou para 18/11 e foi atendida
  const { corpo, contagens } = montar([faltou('1', {}, [ag(2, S.ATENDIDO, '2026-11-18', '10:00')])]); // mesma categoria (avaliação)
  assert.equal(corpo.leads.length, 0);
  assert.equal(contagens.descartes.voltou, 1);
  // avaliação atendida e RETORNO que faltou é o fluxo normal, não remarcação: a falta do retorno fica
  const retorno = cand('9', 'nao-compareceu', { agenda: [ag(5, S.ATENDIDO, '2026-11-10', '10:00', 'Avaliação'), ag(6, S.NAO_COMPARECEU, '2026-11-20', '10:00', 'Retorno')] });
  assert.deepEqual(montar([retorno]).corpo.leads.map((l) => [l.k, l.df]), [['9', '2026-11-20']]);
  // uma consulta atendida MUITO antes (3 meses) não apaga a falta
  assert.equal(montar([faltou('2', {}, [ag(3, S.ATENDIDO, '2026-08-01', '10:00')])]).corpo.leads.length, 1);
  // sessão antes da falta também não é remarcação (só consulta é)
  assert.equal(montar([faltou('3', {}, [ag(4, S.ATENDIDO, '2026-11-18', '10:00', 'Sessão')])]).corpo.leads.length, 1);
  // duas famílias SEM nome no mesmo número não são repetição (a montagem as mantém e a auditoria concorda)
  const semNome = montar([cand('41', 'lead-semana', { nome: null, telefone: '63 99999-0041' }), cand('42', 'lead-semana', { nome: null, telefone: '63 99999-0041' })]);
  assert.deepEqual([semNome.corpo.leads.length, semNome.contagens.auditoria.repetidos], [2, 0]);
});

test('REGRA 4 — quem COMPARECEU depois da falta não recebe FALTOU (consulta ou sessão)', () => {
  const { corpo, contagens } = montar([
    faltou('1', {}, [ag(2, S.ATENDIDO, '2026-11-25', '10:00')]),
    faltou('2', {}, [ag(3, S.ATENDIDO, '2026-11-27', '10:00', 'Sessão')]),
    faltou('3'), // esta ninguém remarcou nem atendeu: continua FALTOU
  ]);
  assert.deepEqual(corpo.leads.map((l) => [l.k, l.g, l.df]), [['3', 'FALTOU', '2026-11-20']]);
  assert.equal(contagens.descartes.voltou, 2);
  assert.equal(contagens.auditoria.faltouDeQuemVoltou, 0);
});

test('REGRA 4 — o FALTOU é da falta MAIS RECENTE; desmarcação não é falta; falta que ainda não aconteceu não existe', () => {
  const { corpo } = montar([faltou('1', {}, [ag(2, S.NAO_COMPARECEU, '2026-11-26', '09:00', 'Retorno')])]);
  assert.deepEqual([corpo.leads[0]!.ag, corpo.leads[0]!.df], ['2026-11-26T09:00', '2026-11-26']);
  const so = montar([cand('2', 'nao-compareceu', { agenda: [ag(3, S.DESMARCADO, '2026-11-20', '09:00')] }), cand('3', 'nao-compareceu', { agenda: [ag(4, S.NAO_COMPARECEU, '2026-12-05', '09:00')] })]);
  assert.equal(so.corpo.leads.length, 0);
  assert.deepEqual([so.contagens.descartes['sem-ag'], so.contagens.descartes['faltou-futuro']], [1, 1]);
});

test('REGRA 5 — uma pessoa por lista, mesmo vindo como CONF e como FALTOU: fica uma só (CONF tem prioridade)', () => {
  const { corpo, contagens } = montar([conf('1', { telefone: '63 99999-0001' }), faltou('1', { telefone: '63 99999-0001' }), faltou('2', { nome: 'Fulano 1', telefone: '(63) 9 9999-0001' })]);
  assert.deepEqual(corpo.leads.map((l) => [l.k, l.g]), [['1', 'CONF']]);
  assert.equal(contagens.repetidos, 2);
  assert.equal(contagens.auditoria.repetidos, 0);
});

test('REGRA 6 — sem ag válido a pessoa não vai como CONF nem FALTOU (formato torto, hora impossível, data que não existe)', () => {
  const tortas = ['2026-12-03', '2026-12-03T14:30:00', '2026-12-03 14:30', '03/12/2026T14:30', '2026-12-03T25:00', '2026-12-03T14:61', '2026-02-30T10:00', ''];
  for (const t of tortas) assert.equal(agValido(t), false, t);
  assert.equal(agValido('2026-12-03T14:30'), true);
  const { corpo, contagens } = montar([
    ...tortas.map((t, i) => conf(String(100 + i), { agenda: [{ idSchedule: i, idStatus: S.AGENDADO, categoria: 'Avaliação', ag: t }] })),
    ...tortas.map((t, i) => faltou(String(200 + i), { agenda: [{ idSchedule: i, idStatus: S.NAO_COMPARECEU, categoria: 'Avaliação', ag: t }] })),
    conf('300', { agenda: [{ idSchedule: 1, idStatus: S.AGENDADO, categoria: 'Avaliação', ag: null }] }),
  ]);
  assert.equal(corpo.leads.length, 0);
  assert.equal(contagens.descartes['sem-ag'], tortas.length * 2 + 1);
});

test('REGRA 6 — FALTOU e CONF a mais de 120 dias de hoje (para trás ou para frente) são erro de cadastro: fora', () => {
  const { corpo, contagens } = montar([faltou('1', { agenda: [ag(1, S.NAO_COMPARECEU, '2026-07-01', '09:00')] }), faltou('2', { agenda: [ag(2, S.NAO_COMPARECEU, '2026-08-05', '09:00')] })]);
  assert.deepEqual(corpo.leads.map((l) => l.k), ['2']); // 119 dias: fica
  assert.equal(contagens.descartes['ag-longe'], 1);
  assert.equal(contagens.auditoria.agMaisDe120Dias, 0);
});

test('REGRA 7 — quem pediu para não ser chamado não vai (e é contado, nunca silencioso)', () => {
  const { corpo, contagens } = montar([conf('1', { naoChamar: true }), faltou('2', { naoChamar: true }), cand('3', 'lead-perdido', { naoChamar: true }), cand('4', 'lead-semana')]);
  assert.deepEqual(corpo.leads.map((l) => l.k), ['4']);
  assert.equal(contagens.descartes.bloqueado, 3);
  assert.equal(contagens.auditoria.bloqueadosNaLista, 0);
});

test('o fuso da unidade decide o «já passou»: 07:00 em Brasília ainda é 06:00 em Cuiabá', () => {
  const c = conf('1', { agenda: [ag(1, S.AGENDADO, '2026-12-02', '06:30')] });
  assert.equal(montar([c], { tz: 'America/Sao_Paulo' }).corpo.leads.length, 0); // 07:00: já passou
  assert.equal(montar([c], { tz: 'America/Cuiaba' }).corpo.leads.length, 1); // 06:00: ainda vem
  assert.equal(agoraNoFuso(AGORA, 'America/Sao_Paulo'), '2026-12-02T07:00');
  assert.equal(agoraNoFuso(new Date('2026-12-02T03:00:00Z'), 'America/Sao_Paulo'), '2026-12-02T00:00'); // meia-noite é 00, não 24
});

// ── o seco: só totais ─────────────────────────────────────────────────────────────────────────

test('SECO: os totais por unidade e dia (linhas, com telefone, CONF, FALTOU e os zeros da auditoria) — sem nome nem telefone', () => {
  const { contagens } = montar([
    conf('1', { telefone: '63 99999-0001' }), conf('2'),
    faltou('3', { telefone: '63 99999-0003' }), faltou('4', {}, [ag(9, S.ATENDIDO, '2026-11-25', '10:00')]), // 4 compareceu: fora
    cand('5', 'lead-perdido', { telefone: '63 99999-0005' }), cand('6', 'lead-semana'), cand('7', 'lead-semana', { naoChamar: true }),
  ]);
  const t = totaisDoSeco(contagens);
  assert.deepEqual({ ...t, bytes: 0 }, {
    linhas: 5, comTelefone: 3, conf: 2, faltou: 1,
    semAgDfDataValida: 0, agMaisDe120Dias: 0, confPassada: 0, repetidos: 0, bloqueadosNaLista: 0, bloqueadosRetirados: 0, faltouDeQuemVoltou: 0, jaListadosNaLista: 0, jaListadosFora: 0, agendasLidas: 0, agendasComFalha: 0, bytes: 0,
  });
  assert.ok(t.bytes > 100);
  assert.equal(/Fulano|5563/.test(JSON.stringify(t)), false); // só números
});

// ── slug do Caixa ─────────────────────────────────────────────────────────────────────────────

test('mapaDeUnidades: o slug gravado é o do CAIXA (porto), pela chave do CRM (doutor-hernia-porto)', () => {
  const m = mapaDeUnidades([
    { slug: 'porto', crm_slug: 'doutor-hernia-porto', nome: 'Porto Nacional', ativo: true },
    { slug: 'araguaina', crm_slug: 'doutor-hernia-araguaina', nome: 'Araguaína', ativo: true },
    { slug: 'rioverde', crm_slug: 'doutor-hernia-rioverde', nome: 'Rio Verde', ativo: true },
  ]);
  assert.deepEqual(m.get('doutor-hernia-porto'), { slug: 'porto', nome: 'Porto Nacional' });
  assert.equal(m.get('doutor-hernia-araguaina')!.slug, 'araguaina');
  assert.equal(m.get('porto'), undefined); // o slug do Caixa não é chave do CRM
  assert.equal([...m.values()].some((v) => v.slug === 'portonacional'), false); // o slug que a lista de 26/11 usou e o login de Porto não via
});

test('mapaDeUnidades: três linhas do Caixa para o mesmo CRM continuam ambíguas (a 3ª não ressuscita a unidade)', () => {
  const m = mapaDeUnidades([
    { slug: 'x1', crm_slug: 'doutor-hernia-x', ativo: true }, { slug: 'x2', crm_slug: 'doutor-hernia-x', ativo: true }, { slug: 'x3', crm_slug: 'doutor-hernia-x', ativo: true },
    { slug: 'porto', crm_slug: 'doutor-hernia-porto', ativo: true },
  ]);
  assert.deepEqual([...m.keys()], ['doutor-hernia-porto']);
});

test('mapaDeUnidades: inativa, sem crm_slug e slug fora do formato não entram; dois Caixas para o mesmo CRM não entram (ambíguo)', () => {
  const m = mapaDeUnidades([
    { slug: 'recife', crm_slug: '', ativo: false },
    { slug: 'magalhaes', crm_slug: null, ativo: false },
    { slug: 'balsas', crm_slug: 'doutor-hernia-balsas', ativo: false },
    { slug: "x'; drop table pac_contato; --", crm_slug: 'doutor-hernia-x', ativo: true },
    { slug: 'canaa', crm_slug: 'doutor-hernia-canaa', ativo: true },
    { slug: 'canaa2', crm_slug: 'doutor-hernia-canaa', ativo: true },
    { slug: 'taubate', crm_slug: 'doutor-hernia-taubate', nome: null, ativo: true },
  ]);
  assert.deepEqual([...m.keys()], ['doutor-hernia-taubate']);
  assert.equal(m.get('doutor-hernia-taubate')!.nome, 'taubate'); // sem nome, o slug
});

// ── a linha do RH ─────────────────────────────────────────────────────────────────────────────

test('linhaDoRh: unidade do Caixa, tipo resgate_lista, ref carga:AAAA-MM-DD, paciente «Lista do dia», observacao = {"leads":[...]}', () => {
  const { corpo } = montar([cand('1', 'lead-perdido')]);
  const l = linhaDoRh('porto', HOJE, corpo);
  assert.equal(l.unidade, 'porto');
  assert.equal(l.tipo, 'resgate_lista');
  assert.equal(l.ref, 'carga:2026-12-02');
  assert.equal(l.paciente, 'Lista do dia');
  assert.deepEqual(JSON.parse(l.observacao), corpo);
  assert.ok(l.autor.length > 0);
  assert.equal('telefone' in l, false); // telefone da linha fica nulo, como nas listas da Lia
});

test('linhaDoRh recusa slug e dia fora do formato', () => {
  const corpo = { leads: [] };
  assert.throws(() => linhaDoRh("porto' or '1'='1", HOJE, corpo));
  assert.throws(() => linhaDoRh('Porto', HOJE, corpo));
  assert.throws(() => refDaCarga('02/12/2026'));
});

// ── 07:00 de Brasília ─────────────────────────────────────────────────────────────────────────

test('o relógio é o de Brasília: 07:00 BRT = 10:00 UTC; antes das 07h e depois das 12h não roda', () => {
  assert.equal(HORA_DA_CARGA, 7);
  assert.equal(horaDaCarga(new Date('2026-12-02T09:59:00Z')), false); // 06:59
  assert.equal(horaDaCarga(new Date('2026-12-02T10:00:00Z')), true); // 07:00
  assert.equal(horaDaCarga(new Date('2026-12-02T14:59:00Z')), true); // 11:59
  assert.equal(horaDaCarga(new Date('2026-12-02T15:00:00Z')), false); // 12:00
  // a virada do dia: 02:30 UTC de 03/12 ainda é 23:30 de 02/12 em Brasília
  assert.deepEqual(diaEHoraDeBrasilia(new Date('2026-12-03T02:30:00Z')), { dia: '2026-12-02', hora: 23 });
  assert.deepEqual(diaEHoraDeBrasilia(new Date('2026-12-02T10:00:00Z')), { dia: '2026-12-02', hora: 7 });
});

test('motivoSeguro: a mensagem de banco que repete a LINHA (nome e telefone do paciente) não vai para o banco do agente nem para o log', () => {
  const m = motivoSeguro(new Error('null value in column "paciente" violates not-null constraint\nDETAIL: Failing row contains (a1b2, 2026-12-02, porto, LISTA, {"leads":[{"n":"Fulano","t":"5563999990001"}]})'));
  assert.equal(m, 'null value in column "paciente" violates not-null constraint');
  assert.equal(/Fulano|5563999990001/.test(m), false);
  assert.equal(motivoSeguro(new Error('falhou para 5563999990001 agora')), 'falhou para … agora');
  assert.equal(motivoSeguro(new Error('x'.repeat(500))).length, 200);
  assert.equal(motivoSeguro(undefined), 'falhou');
});

test('o nome na lista é o que a recepção chama: sem o «IA-» / «N-» da franquia; sem nome vira «Paciente (sem nome)»', () => {
  assert.equal(nomeParaExibir('IA-Maria Teste'), 'Maria Teste');
  assert.equal(nomeParaExibir('N - João Teste'), 'João Teste');
  assert.equal(nomeParaExibir('Ivone Teste'), 'Ivone Teste'); // «Iv…» não é o prefixo
  assert.equal(nomeParaExibir('  '), 'Paciente (sem nome)');
  assert.equal(nomeParaExibir(null), 'Paciente (sem nome)');
  const { corpo } = montar([cand('1', 'lead-semana', { nome: 'IA-Maria Teste' })]);
  assert.equal(corpo.leads[0]!.n, 'Maria Teste');
});

test('SECO: o bloqueio REAL (etiqueta, opt-out, motivo encerrado, no cartão e nos outros cartões) vem dos códigos de `fora`, não do zero estrutural da lista', () => {
  const { contagens } = montar([cand('1', 'lead-semana')]);
  const fora = { 'nao-contatar': 3, 'opt-out': 2, 'motivo-morto': 1, 'outro-cartao-nao-quer': 4, 'cartao-nao-quer': 1, 'retomar-em': 9, 'mesma-pessoa': 7 }; // retomar-em e mesma-pessoa não são «pediu para não ser chamado»
  assert.equal(bloqueiosRetirados(fora), 11);
  const t = totaisDoSeco(contagens, { fora, agendas: { tentados: 12, falhas: 1 } });
  assert.deepEqual([t.bloqueadosNaLista, t.bloqueadosRetirados, t.agendasLidas, t.agendasComFalha], [0, 11, 12, 1]);
});

test('decidirDaFranquia é a MESMA decisão da montagem (a coleta a usa antes de gastar vaga)', () => {
  const ctx = { agoraLocal: '2026-12-02T07:00', hojeLocal: '2026-12-02', confDias: 2 };
  assert.deepEqual(decidirDaFranquia('confirmar', [ag(1, S.AGENDADO, '2026-12-03', '10:00')], ctx), { ok: true, ag: '2026-12-03T10:00' });
  assert.deepEqual(decidirDaFranquia('nao-compareceu', [ag(1, S.NAO_COMPARECEU, '2026-11-20', '09:00'), ag(2, S.ATENDIDO, '2026-11-25', '09:00')], ctx), { ok: false, descarte: 'voltou' });
  assert.deepEqual(decidirDaFranquia('nao-compareceu', undefined, ctx), { ok: false, descarte: 'sem-ag' });
});

test('JANELA: quem já esteve na lista fica de fora ANTES do teto (a vaga vai para gente nova), é contado e a auditoria da lista dá zero', () => {
  assert.equal(JANELA_SEM_REPETIR_DIAS, 30);
  const velhos = ['5001', '5002', 'crm:5003'].map((k) => chaveDaJanela(k, 'B'));
  const candidatos = [cand('5001', 'lead-perdido'), cand('5002', 'lead-semana'), cand('crm:5003', 'fechou-nao-iniciou'), cand('5004', 'lead-semana'), cand('5005', 'lead-semana'), cand('5006', 'lead-semana')];
  const { corpo, contagens } = montar(candidatos, { jaListados: new Set(velhos), maximo: 2 });
  assert.deepEqual(corpo.leads.map((l) => l.k).sort(), ['5004', '5005']); // os 3 velhos fora; dos 3 novos, o teto de 2 corta 1
  assert.equal(contagens.jaListados, 3);
  assert.equal(contagens.cortados, 1);
  assert.equal(contagens.auditoria.jaListadosNaLista, 0);
  // sem o filtro (conjunto vazio ou ausente) nada muda
  assert.equal(montar(candidatos).corpo.leads.length, 6);
  assert.equal(montar(candidatos, { jaListados: new Set() }).contagens.jaListados, 0);
});

test('JANELA: CONF e FALTOU da MESMA consulta saem; consulta outra e falta outra entram; o fato novo (resgate → CONF, CONF → FALTOU) entra; A e B são a mesma classe', () => {
  // conf() = consulta de 03/12 14:30; faltou() = falta de 20/11 09:00
  const CONF1 = chaveDaJanela('6001', 'CONF', '2026-12-03T14:30');
  const FALTA1 = chaveDaJanela('6002', 'FALTOU', '2026-11-20T09:00');
  const repetidos = montar([conf('6001'), faltou('6002'), conf('6003')], { jaListados: new Set([CONF1, FALTA1]) });
  assert.deepEqual(repetidos.corpo.leads.map((l) => l.k), ['6003']);
  assert.equal(repetidos.contagens.jaListados, 2);
  assert.equal(repetidos.contagens.descartes['sem-ag'], 0);
  assert.equal(repetidos.contagens.auditoria.jaListadosNaLista, 0);
  // DEFEITO A: 6001 confirmou a consulta de 25/11 e marcou OUTRA (03/12): o CONF da nova entra
  const outraConsulta = montar([conf('6001')], { jaListados: new Set([chaveDaJanela('6001', 'CONF', '2026-11-25T10:00')]) });
  assert.deepEqual(outraConsulta.corpo.leads.map((l) => [l.k, l.ag]), [['6001', '2026-12-03T14:30']]);
  // DEFEITO A: 6002 já foi FALTOU de uma falta anterior (10/11) e faltou de novo (20/11): a 2ª falta entra
  const segundaFalta = montar([faltou('6002', {}, [ag(2, S.NAO_COMPARECEU, '2026-11-10', '09:00')])], { jaListados: new Set([chaveDaJanela('6002', 'FALTOU', '2026-11-10T09:00')]) });
  assert.deepEqual(segundaFalta.corpo.leads.map((l) => [l.k, l.df]), [['6002', '2026-11-20']]);
  // 6001 estava na lista como resgate (B) e agora marcou: o CONF dele entra; 6002 foi CONF e agora faltou: o FALTOU entra
  const novo = montar([conf('6001'), faltou('6002')], { jaListados: new Set([chaveDaJanela('6001', 'B'), chaveDaJanela('6002', 'CONF', '2026-11-20T09:00')]) });
  assert.deepEqual(novo.corpo.leads.map((l) => [l.k, l.g]).sort(), [['6001', 'CONF'], ['6002', 'FALTOU']]);
  assert.equal(novo.contagens.jaListados, 0);
  // quem foi A e hoje seria B é a mesma pessoa a recuperar: fica de fora
  const ab = montar([cand('6004', 'avaliou-nao-fechou')], { jaListados: new Set([chaveDaJanela('6004', 'A')]) });
  assert.equal(ab.corpo.leads.length, 0);
  // quem foi CONF ou FALTOU e hoje seria resgate (B) é fato novo: entra
  assert.equal(montar([cand('6005', 'avaliou-nao-fechou')], { jaListados: new Set([chaveDaJanela('6005', 'FALTOU', '2026-11-20T09:00'), chaveDaJanela('6005', 'CONF', '2026-12-03T14:30')]) }).corpo.leads.length, 1);
});
