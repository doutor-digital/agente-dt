/**
 * Chave `falha-nao-e-silencio` no compositor REAL do Kommo (`composeSystemPromptPartsForUnit`), com as leituras trocadas por falsas que falham quando o teste manda.
 * Sem banco nem rede: o prisma e o Kommo/franquia são substituídos nos pontos em que o compositor lê. Dados inventados.
 *
 * Cada fonte (memória, consulta, etapa do cartão, paciente na franquia):
 *  - falha uma vez e a 2ª leitura funciona: o bloco entra NORMAL, sem aviso, e o registro diz `nova_tentativa_deu_certo`;
 *  - falha duas vezes: o aviso entra no prompt, a fonte é `falhou` no registro (com `falhou_apos_nova_tentativa`);
 *  - tempo esgotado na 2ª: aviso e `nova_tentativa_estourou_o_tempo`;
 *  - chave DESLIGADA: o prompt é idêntico ao que as leituras de sempre dariam (nenhum aviso, uma leitura só por fonte) e a etapa que falhou segue guardada como antes;
 *  - chave ligada: a etapa que falhou NÃO é servida do cache como «vazia» no turno seguinte.
 */
import { after, afterEach, before, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { AVISO_POR_FONTE } from '../lib/avisos-de-leitura.js';
import { ColetorDoContexto } from '../lib/registro-do-contexto.js';
import { prisma } from '../lib/prisma.js';
import { AxiosError } from 'axios';
import { KommoClient, buildHttp } from '../services/kommo.service.js';
import { SPINE_STATUS, SpineService } from '../services/spine.service.js';
import { estadoEtapaDoLead } from '../services/lead-stage.service.js';
import { composeSystemPrompt, composeSystemPromptPartsForUnit, composeSystemPromptParts } from './prompt-composer.js';

// o nome das tags também aparece nas regras escritas do prompt: só vale a tag aberta numa linha sozinha
const TAG_ETAPA = /^<etapa_do_lead>$/m;
const TAG_CONSULTA = /^<consulta_do_paciente>$/m;
const SLUG = 'clinica-de-teste';
const AGORA = new Date('2026-12-10T15:00:00Z');
let proximoCartao = 9_000_100;
const novoCartao = () => ++proximoCartao;

function unidade(): Unit {
  return {
    id: 'u-teste-falha', slug: SLUG, name: 'Clínica de Teste', category: 'saude',
    systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [],
    pipelineIntents: null, spineEnabled: true, spineToken: 'token-falso', spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', kommoSubdomain: 'conta-de-teste', kommoAccessToken: 'token-falso-kommo',
  } as unknown as Unit;
}

/** O que cada fonte faz a cada chamada: `ok` devolve o dado, `erro` lança, `pendura` nunca responde. */
type Passo = 'ok' | 'erro' | 'pendura';
interface Roteiro {
  memoria: Passo[];
  consulta: Passo[];
  etapa: Passo[];
  franquia: Passo[];
  /** o cartão está em «Agendado»: a franquia é perguntada */
  agendado: boolean;
  /** a consulta marcada do cartão existe (vínculo com a franquia) */
  temConsulta: boolean;
  /** a ficha do paciente na franquia veio, mas sem nada a dizer (sem consulta, sem tratamento, sem atendimento) */
  franquiaVazia?: boolean;
}
const chamadas = { memoria: 0, consulta: 0, etapa: 0, franquia: 0 };
const proximo = (lista: Passo[], que: keyof typeof chamadas): Passo => {
  const i = chamadas[que]++;
  return lista[Math.min(i, lista.length - 1)] ?? 'ok';
};

const RESUMO_DA_MEMORIA = 'Resumo inventado da memoria do cartao de teste';
const TITULO_DO_CARTAO = 'Cartao de Teste Inventado';

function instalar(r: Roteiro): void {
  for (const k of Object.keys(chamadas) as Array<keyof typeof chamadas>) chamadas[k] = 0;
  const pronto = <T,>(v: T) => async () => v;
  // as leituras que o compositor faz e que não importam aqui
  (prisma as any).messageTemplate.findMany = pronto([]);
  (prisma as any).message.findMany = pronto([]);
  (prisma as any).unitAction.findMany = pronto([]);
  (prisma as any).globalAction.findMany = pronto([]);
  (prisma as any).leadFieldRule.findMany = pronto([]);
  (prisma as any).unitLesson.findMany = pronto([]);
  (prisma as any).unit.findMany = pronto([]); // sem unidade irmã na mesma conta do Kommo
  (prisma as any).conversation.findUnique = pronto({ phone: '5500000000000', contactName: 'Contato Inventado' });
  // memória
  (prisma as any).leadMemory.findUnique = async () => {
    const p = proximo(r.memoria, 'memoria');
    if (p === 'erro') throw Object.assign(new Error('conexao com o banco caiu'), { code: 'ECONNRESET' });
    if (p === 'pendura') return new Promise(() => undefined);
    return { unitId: 'u-teste-falha', leadId: '1', summary: RESUMO_DA_MEMORIA, facts: { nome_preferido: 'Fulano' }, updatedAt: new Date(AGORA.getTime() - 3600_000), turnsSinceUpdate: 0 };
  };
  // consulta do cartão (vínculo com a franquia) e cadastro do paciente (idClient)
  (prisma as any).spineLeadLink.findFirst = async (args: { where: Record<string, unknown> }) => {
    if (args.where.spineIdClient) return { spineIdClient: 555 };
    const p = proximo(r.consulta, 'consulta');
    if (p === 'erro') throw Object.assign(new Error('tabela indisponivel'), { code: 'P2024' });
    if (p === 'pendura') return new Promise(() => undefined);
    return r.temConsulta ? { id: 'l1', spineIdSchedule: 777, spineIdClient: 555, agendadoPara: '2026-12-20T10:00' } : null;
  };
  mock.method(SpineService, 'searchSchedules', async () => ({
    ok: true,
    data: { schedules: [{ idSchedule: 777, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-20', timeLocal: '10:00', physicalTherapist: null, clientName: 'Paciente Inventado' }] },
  }));
  // etapa do cartão (Kommo)
  mock.method(KommoClient.prototype, 'getLead', async () => {
    const p = proximo(r.etapa, 'etapa');
    if (p === 'erro') throw new Error('kommo fora do ar');
    if (p === 'pendura') return new Promise(() => undefined);
    return { id: 1, name: TITULO_DO_CARTAO, status_id: r.agendado ? 111 : 110, pipeline_id: 1 };
  });
  mock.method(KommoClient.prototype, 'listPipelines', async () => [{ id: 1, name: 'Funil', statuses: [{ id: 110, name: 'Novo contato', sort: 10 }, { id: 111, name: 'Agendado', sort: 20 }] }]);
  // cadastro na franquia
  mock.method(SpineService, 'getClient', async () => {
    const p = proximo(r.franquia, 'franquia');
    if (p === 'erro') return { ok: false, error: 'franquia fora do ar' };
    if (p === 'pendura') return new Promise(() => undefined);
    if (r.franquiaVazia) return { ok: true, data: { client: { schedules: [], treatments: [] } } };
    return {
      ok: true,
      data: {
        client: {
          schedules: [{ idSchedule: 1, idTreatment: null, idStatus: SPINE_STATUS.ATENDIDO, statusName: null, clientName: 'Paciente Inventado', categoryName: 'AVALIACAO', physicalTherapist: null, dateAttendanceUtc: null, dateAttendanceLocal: '2026-11-20T10:00:00', dayLocal: '2026-11-20', timeLocal: '10:00', isBusy: true, requiresManualValidation: false }],
          treatments: [],
        },
      },
    };
  });
}

const roteiro = (o: Partial<Roteiro> = {}): Roteiro => ({ memoria: ['ok'], consulta: ['ok'], etapa: ['ok'], franquia: ['ok'], agendado: false, temConsulta: false, ...o });

// as funções trocadas são restauradas no fim
const originais = new Map<string, unknown>();
const guardar = (obj: any, nome: string, chave: string) => originais.set(chave, obj[nome]);
const delegados: Array<[string, string]> = [['messageTemplate', 'findMany'], ['message', 'findMany'], ['unitAction', 'findMany'], ['globalAction', 'findMany'], ['leadFieldRule', 'findMany'], ['unitLesson', 'findMany'], ['unit', 'findMany'], ['conversation', 'findUnique'], ['leadMemory', 'findUnique'], ['spineLeadLink', 'findFirst']];
before(() => {
  for (const [m, f] of delegados) guardar((prisma as any)[m], f, `${m}.${f}`);
  process.env.FALHA_NAO_E_SILENCIO_SLUGS = '';
});
afterEach(() => {
  mock.restoreAll();
  for (const [m, f] of delegados) (prisma as any)[m][f] = originais.get(`${m}.${f}`);
  _semearParaTeste([]);
});
after(() => {
  delete process.env.FALHA_NAO_E_SILENCIO_SLUGS;
});
beforeEach(() => _semearParaTeste([]));

const ligar = () => _semearParaTeste([{ slug: SLUG, automacao: 'falha-nao-e-silencio', estado: 'ligado' }]);
const coletorFalso = () => new ColetorDoContexto({ unitId: 'u-teste-falha', slug: SLUG, canal: 'kommo' }, { banco: { contextoRegistro: { create: async () => undefined } } });
const fonteDe = (c: ColetorDoContexto, nome: string) => (c.paraGravar().fontes as Array<Record<string, any>>).find((f) => f.fonte === nome);

async function montar(r: Roteiro, o: { leadId?: number; coletor?: ColetorDoContexto } = {}): Promise<{ cacheable: string; dynamic: string; tudo: string }> {
  instalar(r);
  const partes = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: o.leadId ?? novoCartao(), userMessage: 'oi', agora: AGORA, coletor: o.coletor });
  return { ...partes, tudo: `${partes.cacheable}\n\n${partes.dynamic}` };
}

// ── memória do lead ──────────────────────────────────────────────────────────────────────────

test('memória: falha uma vez e a 2ª funciona = o bloco da memória entra normal, SEM aviso, e o registro diz que a nova tentativa deu certo', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ memoria: ['erro', 'ok'] }), { coletor: c });
  assert.equal(chamadas.memoria, 2);
  assert.ok(p.dynamic.includes(RESUMO_DA_MEMORIA), 'a memória está no prompt');
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  assert.ok(!p.tudo.includes(AVISO_POR_FONTE.memoria));
  const f = fonteDe(c, 'memoria_do_lead');
  assert.equal(f?.situacao, 'usada');
  assert.equal(f?.detalhe, 'nova_tentativa_deu_certo');
});

test('memória: falha duas vezes = o aviso entra no prompt, a memória não, e a fonte é `falhou` (com o desfecho) no registro', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ memoria: ['erro'] }), { coletor: c });
  assert.equal(chamadas.memoria, 2, 'uma nova tentativa, não mais');
  assert.ok(!p.tudo.includes(RESUMO_DA_MEMORIA));
  assert.ok(p.dynamic.includes('<leitura_que_falhou>'));
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.memoria));
  assert.ok(!p.cacheable.includes('leitura_que_falhou'), 'o aviso é do turno: nunca entra no prefixo cacheado');
  const f = fonteDe(c, 'memoria_do_lead');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'falhou_apos_nova_tentativa');
  assert.deepEqual((c.paraGravar().errosDeLeitura as Array<{ fonte: string }>).map((e) => e.fonte), ['memoria_do_lead']);
  assert.ok((c.paraGravar().faltas as string[]).includes('memoria_do_lead'));
});

// ── consulta ─────────────────────────────────────────────────────────────────────────────────

test('consulta: falha uma vez e a 2ª funciona = o bloco da consulta entra, sem aviso', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ temConsulta: true, consulta: ['erro', 'ok'] }), { coletor: c });
  assert.equal(chamadas.consulta, 2);
  assert.ok(TAG_CONSULTA.test(p.dynamic), 'a consulta confirmada na franquia está no prompt');
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  const f = fonteDe(c, 'consulta_do_lead');
  assert.equal(f?.situacao, 'usada');
  assert.equal(f?.detalhe, 'nova_tentativa_deu_certo');
});

test('consulta: falha duas vezes = o aviso da agenda («não afirme nem negue consulta; diga que vai confirmar») entra no prompt e a fonte é `falhou`', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ temConsulta: true, consulta: ['erro'] }), { coletor: c });
  assert.equal(chamadas.consulta, 2);
  assert.ok(!TAG_CONSULTA.test(p.tudo));
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.agenda));
  assert.match(p.dynamic, /não afirme nem negue que existe consulta marcada; diga que vai confirmar/);
  const f = fonteDe(c, 'consulta_do_lead');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'falhou_apos_nova_tentativa');
});

// ── etapa do cartão ──────────────────────────────────────────────────────────────────────────

test('etapa: falha uma vez e a 2ª funciona = o bloco da etapa entra, sem aviso', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ etapa: ['erro', 'ok'], agendado: true }), { coletor: c });
  assert.equal(chamadas.etapa, 2);
  assert.ok(TAG_ETAPA.test(p.dynamic), 'a etapa do cartão está no prompt');
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  const f = fonteDe(c, 'etapa_do_cartao');
  assert.equal(f?.situacao, 'usada');
  assert.equal(f?.detalhe, 'nova_tentativa_deu_certo');
});

test('etapa: falha duas vezes = aviso da etapa no prompt; sem etapa a franquia não é perguntada e nada foi dito como «vazio»', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ etapa: ['erro'], agendado: true }), { coletor: c });
  assert.equal(chamadas.etapa, 2, 'duas leituras; a leitura com telefone (2ª chamada do compositor) não gasta uma terceira num cartão que acabou de falhar');
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.etapa));
  assert.ok(!TAG_ETAPA.test(p.tudo));
  const f = fonteDe(c, 'etapa_do_cartao');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'falhou_apos_nova_tentativa');
});

test('etapa: a falha NÃO fica guardada como «vazia» por 90 s: passada a janela curta do freio (10 s), o turno seguinte lê de novo e o bloco volta', async () => {
  ligar();
  const cartao = novoCartao();
  const c1 = coletorFalso();
  await montar(roteiro({ etapa: ['erro', 'erro', 'ok'] }), { leadId: cartao, coletor: c1 });
  assert.equal(fonteDe(c1, 'etapa_do_cartao')?.situacao, 'falhou');
  assert.equal(chamadas.etapa, 2);
  // próximo turno do MESMO cartão, 11 s depois (bem antes dos 90 s do cache de sempre): o Kommo voltou e o bloco volta
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 11_000 });
  try {
    const c2 = coletorFalso();
    const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
    const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c2 });
    assert.equal(getLead.mock.callCount(), 1, 'leu o Kommo de novo, não serviu a falha do cache');
    assert.ok(TAG_ETAPA.test(p2.dynamic), 'a falha do turno anterior não virou «sem etapa» por 90 s');
    assert.equal(fonteDe(c2, 'etapa_do_cartao')?.situacao, 'usada');
    assert.ok(!p2.dynamic.includes('leitura_que_falhou'));
  } finally {
    mock.timers.reset();
  }
});

test('etapa: a volta SEGUINTE do mesmo turno (o prompt é remontado a cada ferramenta) não lê de novo nem repete a espera: o aviso segue e o registro diz que a falha é recente', async () => {
  ligar();
  const cartao = novoCartao();
  await montar(roteiro({ etapa: ['erro'], agendado: true }), { leadId: cartao });
  assert.equal(chamadas.etapa, 2, '1ª passada: leitura + 1 nova tentativa');
  const c2 = coletorFalso();
  const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const t0 = Date.now();
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c2 });
  assert.ok(Date.now() - t0 < 1000, 'sem pausa nem espera');
  assert.equal(getLead.mock.callCount(), 0, '2ª passada não pergunta ao Kommo');
  assert.ok(p2.dynamic.includes(AVISO_POR_FONTE.etapa), 'o aviso segue');
  assert.equal(fonteDe(c2, 'etapa_do_cartao')?.situacao, 'falhou');
  assert.equal(fonteDe(c2, 'etapa_do_cartao')?.detalhe, 'falha_recente_nao_leu_de_novo');
});

test('etapa: a falha de quem tem a chave ligada também não fica guardada para os OUTROS chamadores (o grafo, os workers): eles leem o Kommo de novo em vez de receber «sem etapa»', async () => {
  ligar();
  const cartao = novoCartao();
  await montar(roteiro({ etapa: ['erro'], agendado: true }), { leadId: cartao });
  const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const doChamadorDeSempre = await estadoEtapaDoLead(unidade(), cartao);
  assert.equal(getLead.mock.callCount(), 1, 'não serviu a falha do cache');
  assert.equal(doChamadorDeSempre?.nome, 'Agendado');
});

test('franquia: a nova tentativa funcionou mas a ficha não tem nada a dizer = `vazia` (e não `falhou` pelo rastro da 1ª falha) e o registro diz da nova tentativa', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ agendado: true, franquia: ['erro', 'ok'], franquiaVazia: true }), { coletor: c });
  assert.equal(chamadas.franquia, 2);
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  const f = fonteDe(c, 'paciente_na_franquia');
  assert.equal(f?.situacao, 'vazia');
  assert.equal(f?.detalhe, 'nada_a_dizer', 'o motivo que o registro já dava vale mais que o fato da nova tentativa (que fica no log)');
});

test('etapa, chave DESLIGADA: a falha segue guardada por 90 s como antes (o 2º turno nem pergunta ao Kommo) — o contrário da chave ligada', async () => {
  const cartao = novoCartao();
  const c1 = coletorFalso();
  await montar(roteiro({ etapa: ['erro'] }), { leadId: cartao, coletor: c1 });
  assert.equal(chamadas.etapa, 1, 'uma leitura só: sem nova tentativa');
  assert.equal(fonteDe(c1, 'etapa_do_cartao')?.situacao, 'falhou');
  const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA });
  assert.equal(getLead.mock.callCount(), 0, 'servido do cache');
  assert.ok(!TAG_ETAPA.test(p2.dynamic), 'sem a chave, a falha continua virando «sem etapa» por 90 s');
});

test('etapa: entrada de FALHA que outro chamador deixou no cache não é servida à chave ligada (e o acerto a substitui)', async () => {
  const cartao = novoCartao();
  // outro chamador (ex.: o grafo) falha primeiro e deixa a falha guardada
  instalar(roteiro({ etapa: ['erro'] }));
  assert.equal(await estadoEtapaDoLead(unidade(), cartao), null);
  assert.equal(chamadas.etapa, 1);
  ligar();
  const c = coletorFalso();
  mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c });
  assert.ok(TAG_ETAPA.test(p.dynamic));
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.situacao, 'usada', 'a falha velha do cache não vira «falhou» à toa');
  // e o acerto agora está guardado: o chamador de sempre o recebe
  assert.equal((await estadoEtapaDoLead(unidade(), cartao))?.nome, 'Agendado');
});

// ── paciente na franquia ─────────────────────────────────────────────────────────────────────

test('franquia: falha uma vez e a 2ª funciona = o bloco do paciente entra, sem aviso, registro com a nova tentativa', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ agendado: true, franquia: ['erro', 'ok'] }), { coletor: c });
  assert.equal(chamadas.franquia, 2);
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  assert.ok(TAG_CONSULTA.test(p.dynamic), 'o cadastro do paciente na franquia entrou');
  const f = fonteDe(c, 'paciente_na_franquia');
  assert.equal(f?.situacao, 'usada');
  assert.equal(f?.detalhe, 'nova_tentativa_deu_certo');
});

test('franquia: falha duas vezes = aviso do cadastro no prompt e a fonte é `falhou` com o desfecho', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ agendado: true, franquia: ['erro'] }), { coletor: c });
  assert.equal(chamadas.franquia, 2);
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.paciente_na_franquia));
  assert.ok(!TAG_CONSULTA.test(p.tudo));
  const f = fonteDe(c, 'paciente_na_franquia');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'falhou_apos_nova_tentativa');
});

test('franquia, chave DESLIGADA: uma busca só, sem aviso, e a falha segue como `falhou` no registro (o comportamento de sempre)', async () => {
  const c = coletorFalso();
  const p = await montar(roteiro({ agendado: true, franquia: ['erro', 'ok'] }), { coletor: c });
  assert.equal(chamadas.franquia, 1);
  assert.ok(!p.tudo.includes('leitura_que_falhou'));
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.situacao, 'falhou');
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.detalhe, null);
});

// ── tempo esgotado ───────────────────────────────────────────────────────────────────────────

test('tempo esgotado na 2ª tentativa: aviso no prompt, desfecho `nova_tentativa_estourou_o_tempo`, e a resposta não espera a leitura pendurada', async () => {
  ligar();
  const c = coletorFalso();
  const t0 = Date.now();
  const p = await montar(roteiro({ memoria: ['erro', 'pendura'] }), { coletor: c });
  const gasto = Date.now() - t0;
  assert.ok(gasto >= 2000 && gasto < 4500, `esperou o teto da nova tentativa (2 s) e não mais: ${gasto} ms`);
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.memoria));
  assert.equal(fonteDe(c, 'memoria_do_lead')?.detalhe, 'nova_tentativa_estourou_o_tempo');
  assert.equal(fonteDe(c, 'memoria_do_lead')?.situacao, 'falhou');
});

// ── várias fontes, chave desligada idêntica à base ───────────────────────────────────────────

test('as quatro falham ao mesmo tempo: um bloco só, com as quatro linhas, na ordem do catálogo', async () => {
  ligar();
  const p = await montar(roteiro({ memoria: ['erro'], consulta: ['erro'], etapa: ['erro'], temConsulta: true }));
  const blocos = p.dynamic.match(/<leitura_que_falhou>/g) ?? [];
  assert.equal(blocos.length, 1);
  const i = (t: string) => p.dynamic.indexOf(t);
  assert.ok(i(AVISO_POR_FONTE.agenda) > 0 && i(AVISO_POR_FONTE.agenda) < i(AVISO_POR_FONTE.memoria) && i(AVISO_POR_FONTE.memoria) < i(AVISO_POR_FONTE.etapa));
});

test('CHAVE DESLIGADA: com TODAS as leituras falhando, o prompt é byte a byte o que as leituras de sempre dão (mesmos dados, nenhum bloco novo), e cada fonte é lida uma vez só', async () => {
  const falhando = roteiro({ memoria: ['erro'], consulta: ['erro'], etapa: ['erro'], franquia: ['erro'], agendado: true, temConsulta: true });
  const p = await montar(falhando);
  assert.deepEqual({ ...chamadas }, { memoria: 1, consulta: 1, etapa: 1, franquia: 0 }, 'uma leitura por fonte, nenhuma a mais (a franquia nem é perguntada: a etapa falhou)');
  // o que o compositor de sempre produz com os dados que ficaram: nenhum (tudo falhou) — a montagem direta, sem a camada de leitura
  const esperado = composeSystemPromptParts({
    unit: unidade(), leadId: proximoCartao, userMessage: 'oi', agora: AGORA, templates: [], flaggedExamples: [], knowledge: [], actions: [], globalActions: [], leadFieldRules: [],
    leadMemory: null, consulta: null, pacienteFranquia: null, cadastroPeloTelefone: null, estadoEtapa: null, lessons: [], telefone: '5500000000000', outraSofia: [], redeDeUnidades: [], ofertaDaCampanha: null,
    horaNoTurno: false, saudacaoPelaHora: false,
  });
  assert.equal(p.cacheable, esperado.cacheable);
  assert.equal(p.dynamic, esperado.dynamic);
  assert.ok(!/leitura_que_falhou|Não foi possível/.test(p.tudo));
});

test('CHAVE LIGADA sem nenhuma falha: o prompt é idêntico ao da chave desligada (a chave só age quando algo falha)', async () => {
  const cartao = novoCartao();
  const desligada = await montar(roteiro({ agendado: true, temConsulta: true }), { leadId: cartao });
  ligar();
  // outro cartão com os mesmos dados: os caches de etapa/consulta/franquia são por cartão
  const ligada = await montar(roteiro({ agendado: true, temConsulta: true }));
  assert.equal(ligada.cacheable, desligada.cacheable);
  assert.equal(ligada.dynamic, desligada.dynamic);
});

test('os três montadores de prompt levam o aviso (prompt achatado, em partes e prompt único)', () => {
  const entrada = { unit: unidade(), leadId: 1, userMessage: 'oi', agora: AGORA, falhasDeLeitura: ['agenda', 'etapa'] as const };
  const partes = composeSystemPromptParts({ ...entrada });
  assert.ok(partes.dynamic.includes(AVISO_POR_FONTE.agenda) && partes.dynamic.includes(AVISO_POR_FONTE.etapa));
  const achatado = composeSystemPrompt({ ...entrada });
  assert.ok(achatado.includes(AVISO_POR_FONTE.agenda) && achatado.includes(AVISO_POR_FONTE.etapa));
  const unico = { ...unidade(), singlePromptMode: true, systemPrompt: 'Prompt único escrito à mão para o teste.' } as unknown as Unit;
  const emPartesUnico = composeSystemPromptParts({ ...entrada, unit: unico });
  assert.ok(emPartesUnico.dynamic.includes(AVISO_POR_FONTE.agenda), 'prompt único em partes');
  const achatadoUnico = composeSystemPrompt({ ...entrada, unit: unico });
  assert.ok(achatadoUnico.includes(AVISO_POR_FONTE.agenda), 'prompt único achatado');
  // sem a lista, nada muda
  const sem = composeSystemPromptParts({ unit: unidade(), leadId: 1, userMessage: 'oi', agora: AGORA });
  const vazia = composeSystemPromptParts({ unit: unidade(), leadId: 1, userMessage: 'oi', agora: AGORA, falhasDeLeitura: [] });
  assert.equal(sem.dynamic, vazia.dynamic);
  assert.equal(sem.cacheable, vazia.cacheable);
});

// O freio do Kommo é global e dura segundos: este teste fica por ÚLTIMO para não afetar os que esperam a nova tentativa da etapa.
test('etapa: com o Kommo FREANDO a conta (429 acabou de acontecer) a etapa não insiste: uma leitura só e o aviso entra direto', async () => {
  ligar();
  // um 429 de verdade pelo cliente HTTP do Kommo (adaptador falso): é ele que arma o freio global (a fila passa a esperar segundos)
  const http = buildHttp({ slug: null, subdomain: 'conta-de-teste', accessToken: 'x', salesbotId: null, replyFieldId: null, bypassSalesbot: false, salesbotExecuteEnabled: false } as any, {
    adapter: async (config) => {
      throw new AxiosError('Too Many Requests', 'ERR_BAD_REQUEST', config, {}, { status: 429, statusText: 'Too Many Requests', headers: {}, config, data: { retry_after: 5 } } as any);
    },
  });
  await assert.rejects(http.get('/leads/1'));
  const c = coletorFalso();
  const p = await montar(roteiro({ etapa: ['erro', 'ok'], agendado: true }), { coletor: c });
  assert.equal(chamadas.etapa, 1, 'não tentou de novo com o Kommo freando');
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.etapa));
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.detalhe, 'falhou_sem_nova_tentativa');
});
