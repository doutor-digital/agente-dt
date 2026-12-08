/**
 * A porta do webhook (Kommo) quando só a chave `nao-paciente-tipos` está ligada: a Sofia cala para a EQUIPE (RH) e para o telefone já marcado como
 * não-paciente, e NUNCA consulta a franquia nem cala «paciente em tratamento» (a chave de tratamento segue desligada). Kommo e banco são de mentira;
 * os telefones são inventados.
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import type { KommoClient } from '../services/kommo.service.js';
import { _definirEquipeParaTeste, _esquecerEquipeParaTeste, montarListaDaEquipe } from './equipe-rh.js';
import { _esquecerSemIndicioParaTeste, portaPacienteEmTratamento } from './paciente-em-tratamento-porta.js';
import { limparCacheEsquema } from './kommo-schema.js';

logger.warn = (() => undefined) as never;
logger.info = (() => undefined) as never;

const unit = (slug: string) => ({ id: 'u1', slug }) as unknown as Unit;
let chamadasAoKommo = 0;
/** `statusId`: 100 = «Novo» no funil Comercial; 200 = «Em sessão» no funil Tratamento; 0 = esquema não consultado. */
const kommoFalso = (notas: string[] = [], statusId = 0) =>
  ({
    listLeadCustomFields: async () => ({ _embedded: { custom_fields: [] } }),
    listPipelines: async () => [
      { id: 10, name: 'Funil Comercial', statuses: [{ id: 100, name: 'Novo' }] },
      { id: 20, name: 'Tratamento', statuses: [{ id: 200, name: 'Em sessão' }] },
    ],
    getLead: async (id: number) => {
      chamadasAoKommo++;
      return { id, pipeline_id: statusId === 100 ? 10 : statusId === 200 ? 20 : 0, status_id: statusId, _embedded: { contacts: [{ id: 9, is_main: true }] } };
    },
    getContactPhone: async () => '+5511900001111',
    addLeadNote: async (_id: number, t: string) => {
      notas.push(t);
      return { id: 1 };
    },
  }) as unknown as KommoClient;

let franquiaConsultada = 0;
let marcado = false;
let idClientNaFranquia = false;
let filtroDaMarca: Record<string, unknown> | null = null;
const delegado = (prisma as any);
const originais = { link: delegado.spineLeadLink, conv: delegado.conversation, alerta: delegado.cardAlert };
beforeEach(() => {
  franquiaConsultada = 0;
  marcado = false;
  idClientNaFranquia = false;
  filtroDaMarca = null;
  chamadasAoKommo = 0;
  _esquecerSemIndicioParaTeste();
  limparCacheEsquema();
  delegado.spineLeadLink = { findFirst: async () => (idClientNaFranquia ? { id: 'l1' } : null), findUnique: async () => null };
  delegado.conversation = {
    findFirst: async (a: { where: Record<string, unknown> }) => {
      filtroDaMarca = a.where;
      return marcado ? { id: 'c1' } : null;
    },
  };
  delegado.cardAlert = { findUnique: async () => null, upsert: async () => ({}), create: async () => ({}) };
  _esquecerEquipeParaTeste();
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'ativo', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  delete process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS;
  process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-taubate';
});
after(() => {
  delegado.spineLeadLink = originais.link;
  delegado.conversation = originais.conv;
  delegado.cardAlert = originais.alerta;
  delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
});

const rodar = (slug: string, notas: string[] = [], statusId = 0) => portaPacienteEmTratamento({ unit: unit(slug), leadId: 5, contactId: '9', humanMessage: 'oi, posso folgar sexta?', cliente: kommoFalso(notas, statusId) });

test('telefone de colaborador ativo do RH da unidade: a Sofia CALA (número interno) e deixa a nota', async () => {
  const notas: string[] = [];
  const r = await rodar('doutor-hernia-taubate', notas);
  assert.ok(r);
  assert.equal(r!.decisao.calar, true);
  assert.equal(r!.decisao.motivo, 'equipe_rh', 'rótulo próprio: não é NUMEROS_INTERNOS');
  assert.equal(r!.estado, 'ligado');
  assert.equal(r!.sinal, null, 'a franquia NÃO é consultada');
  assert.equal(notas.length, 1);
  assert.match(notas[0]!, /colaborador da casa \(cadastro do RH/);
  assert.doesNotMatch(notas[0]!, /Número interno da rede/);
});

test('telefone que NÃO é da equipe: a Sofia segue, e a franquia não é consultada nem «paciente em tratamento» cala (a chave de tratamento está desligada)', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '11 98888-7777', status: 'ativo', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  const r = await rodar('doutor-hernia-taubate');
  assert.ok(r);
  assert.equal(r!.decisao.calar, false);
  assert.equal(r!.sinal, null);
});

test('colaborador de OUTRA unidade não cala esta; o desligado também não', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'ativo', slug: 'doutor-hernia-araguaina', unidade: 'Araguaína' }]));
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false);
  _esquecerSemIndicioParaTeste();
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'desligado', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false);
});

test('telefone já marcado como não-paciente (fornecedor/equipe/currículo de antes): a Sofia cala na conversa nova do mesmo número', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  marcado = true;
  const r = await rodar('doutor-hernia-taubate');
  assert.ok(r);
  assert.equal(r!.decisao.calar, true);
  assert.equal(r!.decisao.motivo, 'nao_paciente');
});

test('sem a chave (ou em Caxias, mesmo com «*»): a porta devolve null e nem chama o Kommo', async () => {
  process.env.NAO_PACIENTE_TIPOS_SLUGS = '';
  assert.equal(await rodar('doutor-hernia-taubate'), null);
  process.env.NAO_PACIENTE_TIPOS_SLUGS = '*';
  assert.equal(await rodar('doutor-hernia-caxias'), null);
  assert.equal(await rodar('doutor-hernia-petropolis'), null);
});

test('ex-candidato que VOLTA como paciente: a marca vale só por 45 dias (a consulta leva o prazo) e o cartão com idClient nunca é calado por ela', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  marcado = true;
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, true, 'marca dentro do prazo: cala');
  const corte = (filtroDaMarca!.lastMessageAt as { gte: Date }).gte;
  const dias = (Date.now() - corte.getTime()) / 86_400_000;
  assert.ok(dias > 44.9 && dias < 45.1, `o prazo é de 45 dias (foi ${dias})`);
  // marca expirada = a consulta não acha nada (o banco filtra pelo prazo): a Sofia atende
  marcado = false;
  _esquecerSemIndicioParaTeste();
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false, 'marca vencida: a Sofia atende o ex-candidato');
  // paciente vence: dentro do prazo, mas o cartão já tem idClient na franquia
  marcado = true;
  idClientNaFranquia = true;
  _esquecerSemIndicioParaTeste();
  const r = await rodar('doutor-hernia-taubate');
  assert.equal(r!.decisao.calar, false);
  assert.equal(r!.decisao.motivo, 'ja_tem_idclient');
});

test('paciente vence: cartão fora do funil COMERCIAL (tratamento) não é calado pela marca do telefone; no COMERCIAL cala', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  marcado = true;
  const emTratamento = await rodar('doutor-hernia-taubate', [], 200);
  assert.equal(emTratamento!.decisao.calar, false, 'em Tratamento a marca nem é consultada');
  assert.equal(filtroDaMarca, null);
  _esquecerSemIndicioParaTeste();
  assert.equal((await rodar('doutor-hernia-taubate', [], 100))!.decisao.calar, true, 'no Comercial a marca vale');
});

test('volume: quem já foi conferido e não é da equipe nem marcado não volta ao Kommo a cada mensagem (10 min); um calar nunca fica em cache', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  await rodar('doutor-hernia-taubate');
  const depoisDaPrimeira = chamadasAoKommo;
  assert.ok(depoisDaPrimeira >= 1);
  assert.equal(await rodar('doutor-hernia-taubate'), null);
  assert.equal(chamadasAoKommo, depoisDaPrimeira, 'a 2ª mensagem não chama o Kommo');
  _esquecerSemIndicioParaTeste();
  marcado = true;
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, true);
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, true, 'calar não é cacheado: a conferência repete');
});

test('volume: conferência que FALHOU (banco da marca, telefone ilegível) não vira «nada a fazer» por 10 min', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  delegado.conversation = { findFirst: async () => { throw new Error('banco fora'); } };
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false);
  const depois = chamadasAoKommo;
  // o banco voltou e o telefone está marcado: a 2ª mensagem TEM de conferir de novo (não pode estar em cache)
  delegado.conversation = { findFirst: async () => ({ id: 'c1' }) };
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, true);
  assert.ok(chamadasAoKommo > depois, 'voltou ao Kommo');
});

test('SÓ com a `nao-paciente-manual` ligada (chave dos tipos desligada): a porta age como ANTES — marca de 60 dias cala, idClient e funil não a desfazem', async () => {
  process.env.NAO_PACIENTE_TIPOS_SLUGS = '';
  process.env.NAO_PACIENTE_MANUAL_SLUGS = 'doutor-hernia-petropolis';
  process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS = 'doutor-hernia-petropolis'; // a porta só roda por esta chave (a de hoje); a manual só alimenta a memória do telefone
  try {
    _definirEquipeParaTeste(montarListaDaEquipe([]));
    marcado = true;
    idClientNaFranquia = true;
    const r = await rodar('doutor-hernia-petropolis', [], 200); // funil Tratamento + idClient
    assert.ok(r);
    assert.equal(r!.decisao.calar, true, 'a marca manual vale para sempre, como antes');
    assert.equal(r!.decisao.motivo, 'nao_paciente');
    assert.equal(filtroDaMarca!.lastMessageAt, undefined, 'sem prazo na consulta');
  } finally {
    delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
    delete process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS;
    process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-taubate';
  }
});

test('com a chave dos tipos LIGADA o prazo (e «paciente vence») valem também para a marca da `nao-paciente-manual`', async () => {
  process.env.NAO_PACIENTE_MANUAL_SLUGS = 'doutor-hernia-taubate';
  try {
    _definirEquipeParaTeste(montarListaDaEquipe([]));
    marcado = true;
    await rodar('doutor-hernia-taubate');
    assert.ok((filtroDaMarca!.lastMessageAt as { gte: Date }).gte instanceof Date, 'o prazo vai na consulta');
    idClientNaFranquia = true;
    _esquecerSemIndicioParaTeste();
    assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false, 'idClient vence');
  } finally {
    delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
  }
});

test('modo «só equipe» forçado (o Salesbot): com a chave de tratamento LIGADA a franquia continua sem ser consultada, e o RH cala; sem a chave dos tipos a porta nem roda', async () => {
  process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS = 'doutor-hernia-taubate';
  try {
    const comRh = await portaPacienteEmTratamento({ unit: unit('doutor-hernia-taubate'), leadId: 5, contactId: '9', humanMessage: 'oi', cliente: kommoFalso([], 100), soEquipe: true });
    assert.equal(comRh!.decisao.calar, true);
    assert.equal(comRh!.decisao.motivo, 'equipe_rh');
    assert.equal(comRh!.estado, 'ligado');
    assert.equal(comRh!.sinal, null);
    _esquecerSemIndicioParaTeste();
    _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '11 98888-7777', status: 'ativo', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
    const semRh = await portaPacienteEmTratamento({ unit: unit('doutor-hernia-taubate'), leadId: 5, contactId: '9', humanMessage: 'oi', cliente: kommoFalso([], 100), soEquipe: true });
    assert.equal(semRh!.decisao.calar, false);
    assert.equal(semRh!.sinal, null, 'paciente em tratamento NÃO é decidido neste modo');
    assert.equal(franquiaConsultada, 0);
    delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    assert.equal(await portaPacienteEmTratamento({ unit: unit('doutor-hernia-taubate'), leadId: 5, contactId: '9', humanMessage: 'oi', cliente: kommoFalso([], 100), soEquipe: true }), null);
  } finally {
    delete process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS;
  }
});

test('Salesbot estourou o teto de 3 s e a Sofia vai responder: a porta que segue por trás NÃO deixa a nota «a Sofia não responde»', async () => {
  const notas: string[] = [];
  const r = await portaPacienteEmTratamento({ unit: unit('doutor-hernia-taubate'), leadId: 5, contactId: '9', humanMessage: 'oi, posso folgar sexta?', cliente: kommoFalso(notas, 0), soEquipe: true, desistiu: () => true });
  assert.ok(r);
  assert.equal(r!.decisao.calar, true, 'a decisão existe, mas ninguém mais a escuta');
  assert.equal(r!.anotou, false);
  assert.equal(notas.length, 0, 'nenhuma nota no cartão');
  // sem o teto estourado a nota sai como sempre
  const notas2: string[] = [];
  await portaPacienteEmTratamento({ unit: unit('doutor-hernia-taubate'), leadId: 5, contactId: '9', humanMessage: 'oi', cliente: kommoFalso(notas2, 0), soEquipe: true, desistiu: () => false });
  assert.equal(notas2.length, 1);
});

test('paciente vence também do RH: colaborador ativo que tem idClient na franquia, ou está no funil Tratamento, é atendido; sem isso a equipe segue calada', async () => {
  const notas: string[] = [];
  idClientNaFranquia = true;
  const comId = await rodar('doutor-hernia-taubate', notas);
  assert.equal(comId!.decisao.calar, false, 'a fisioterapeuta que também é paciente (idClient) é atendida');
  assert.equal(notas.length, 0, 'e nenhuma nota «a Sofia não responde» fica no cartão');
  idClientNaFranquia = false;
  _esquecerSemIndicioParaTeste();
  const emTratamento = await rodar('doutor-hernia-taubate', notas, 200);
  assert.equal(emTratamento!.decisao.calar, false, 'funil Tratamento: paciente');
  _esquecerSemIndicioParaTeste();
  assert.equal((await rodar('doutor-hernia-taubate', [], 100))!.decisao.motivo, 'equipe_rh', 'no COMERCIAL e sem vínculo: é a equipe');
});
