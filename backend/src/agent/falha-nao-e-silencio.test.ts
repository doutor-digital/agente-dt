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
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { AxiosError } from 'axios';
import { KommoClient, buildHttp } from '../services/kommo.service.js';
import { SPINE_STATUS, SpineService } from '../services/spine.service.js';
import { estadoEtapaDoLead, invalidarEtapa } from '../services/lead-stage.service.js';
import { esqueceConsulta } from '../services/agenda-reconcile.service.js';
import { armazemPadrao } from '../lib/franquia-indice-telefones.js';
import { composeSystemPrompt, composeSystemPromptPartsForUnit, composeSystemPromptParts, falhasQueAvisam } from './prompt-composer.js';

// o nome das tags também aparece nas regras escritas do prompt: só vale a tag aberta numa linha sozinha
const TAG_ETAPA = /^<etapa_do_lead>$/m;
const TAG_CONSULTA = /^<consulta_do_paciente>$/m;
const SLUG = 'clinica-de-teste';
const AGORA = new Date('2026-12-10T15:00:00Z');
/** a consulta «futura» da ficha: 20 dias à frente do relógio real (o código compara com a hora de verdade; data fixa venceu em 21/12/2026 e quebrou o deploy) */
const DIA_FUTURO = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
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
type Passo = 'ok' | 'erro' | 'pendura' | 'lenta' | 'demora';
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
  /** a consulta do cartão está cancelada na franquia (consulta «vencida»: a franquia é perguntada mesmo com a consulta lida) */
  consultaCancelada?: boolean;
  /** a consulta do cartão está confirmada mas JÁ PASSOU (01/12/2026): a franquia é perguntada mesmo com a consulta lida */
  consultaPassada?: boolean;
  /** a ficha da franquia traz uma consulta futura (DIA_FUTURO às 10:00) */
  franquiaComProxima?: boolean;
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
    return r.temConsulta ? { id: 'l1', spineIdSchedule: 777, spineIdClient: 555, agendadoPara: r.consultaPassada ? '2026-12-01T10:00' : `${DIA_FUTURO}T10:00` } : null;
  };
  mock.method(SpineService, 'searchSchedules', async () => ({
    ok: true,
    data: { schedules: [{ idSchedule: 777, idStatus: r.consultaCancelada ? SPINE_STATUS.DESMARCADO : SPINE_STATUS.AGENDADO, dayLocal: r.consultaPassada ? '2026-12-01' : DIA_FUTURO, timeLocal: '10:00', physicalTherapist: null, clientName: 'Paciente Inventado' }] },
  }));
  // etapa do cartão (Kommo)
  mock.method(KommoClient.prototype, 'getLead', async () => {
    const p = proximo(r.etapa, 'etapa');
    if (p === 'erro') throw new Error('kommo fora do ar');
    if (p === 'lenta') {
      await new Promise((r) => setTimeout(r, 3100)); // acima do limite de 3 s da 1ª falha
      throw new Error('kommo pendurado e caiu');
    }
    if (p === 'demora') await new Promise((r) => setTimeout(r, 2400)); // passa do teto de 2 s da nova tentativa e ainda assim responde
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
    if (r.franquiaComProxima) {
      return { ok: true, data: { client: { schedules: [{ idSchedule: 9, idTreatment: null, idStatus: SPINE_STATUS.AGENDADO, statusName: null, clientName: 'Paciente Inventado', categoryName: 'AVALIACAO', physicalTherapist: null, dateAttendanceUtc: null, dateAttendanceLocal: `${DIA_FUTURO}T10:00:00`, dayLocal: DIA_FUTURO, timeLocal: '10:00', isBusy: true, requiresManualValidation: false }], treatments: [] } } };
    }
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

test('etapa: a falha fica guardada pelos mesmos 90 s de sempre, mas é DITA como falha (aviso), nunca como «sem etapa»; vencidos os 90 s, o bloco volta', async () => {
  ligar();
  const cartao = novoCartao();
  const c1 = coletorFalso();
  const p1 = await montar(roteiro({ etapa: ['erro', 'erro', 'ok'] }), { leadId: cartao, coletor: c1 });
  assert.equal(fonteDe(c1, 'etapa_do_cartao')?.situacao, 'falhou');
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.etapa));
  assert.equal(chamadas.etapa, 2);
  // próximo turno do MESMO cartão, 20 s depois (passou o freio de 10 s, não passou o cache de 90 s): nada é lido, o aviso segue
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 20_000 });
  try {
    const c2 = coletorFalso();
    const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
    const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c2 });
    assert.equal(getLead.mock.callCount(), 0, 'a falha guardada não é relida (o Kommo não ouve mais perguntas por causa da chave)');
    assert.ok(p2.dynamic.includes(AVISO_POR_FONTE.etapa), 'e é dita como falha, não como «sem etapa»');
    assert.equal(fonteDe(c2, 'etapa_do_cartao')?.detalhe, 'falha_recente_nao_leu_de_novo');
    assert.equal(fonteDe(c2, 'etapa_do_cartao')?.situacao, 'falhou');
  } finally {
    mock.timers.reset();
  }
  // 100 s depois a falha guardada venceu: lê de novo e o bloco volta
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 100_000 });
  try {
    const c3 = coletorFalso();
    const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
    const p3 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c3 });
    assert.equal(getLead.mock.callCount(), 1);
    assert.ok(TAG_ETAPA.test(p3.dynamic));
    assert.equal(fonteDe(c3, 'etapa_do_cartao')?.situacao, 'usada');
    assert.ok(!p3.dynamic.includes('leitura_que_falhou'));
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

test('etapa: a falha de quem tem a chave ligada fica guardada para os OUTROS chamadores (o grafo, os workers): eles NÃO releem o Kommo por causa da chave', async () => {
  ligar();
  const cartao = novoCartao();
  await montar(roteiro({ etapa: ['erro'], agendado: true }), { leadId: cartao });
  assert.equal(chamadas.etapa, 2);
  const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const doChamadorDeSempre = await estadoEtapaDoLead(unidade(), cartao);
  assert.equal(getLead.mock.callCount(), 0, 'serviu a falha guardada, como sem a chave');
  assert.equal(doChamadorDeSempre, null);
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

test('etapa: falha que OUTRO chamador (o nó `situar`) já guardou não é relida nem apagada: o compositor a dá como falha (aviso), sem getLead e sem nova tentativa', async () => {
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['erro'] }));
  assert.equal(await estadoEtapaDoLead(unidade(), cartao), null);
  assert.equal(chamadas.etapa, 1);
  ligar();
  const c = coletorFalso();
  const getLead = mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: TITULO_DO_CARTAO, status_id: 111, pipeline_id: 1 }));
  const t0 = Date.now();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c });
  assert.equal(getLead.mock.callCount(), 0, 'não releu');
  assert.ok(Date.now() - t0 < 1000, 'sem pausa de nova tentativa');
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.etapa), 'a falha guardada vira aviso, não silêncio');
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.situacao, 'falhou');
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.detalhe, 'falha_recente_nao_leu_de_novo');
  // e a entrada continua lá para quem vem depois (não foi apagada)
  assert.equal(await estadoEtapaDoLead(unidade(), cartao), null);
  assert.equal(getLead.mock.callCount(), 0);
});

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

// ── custo por mensagem: a chave nunca faz o Kommo ser lido mais do que a base lia ──────────────────────

/** Roda `fn` com o relógio (só `Date`) adiantado em `ms`: passa o freio de 10 s sem esperar. Não serve para leitura lenta (o relógio fica parado). */
async function adiantado<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ['Date'], now: Date.now() + ms });
  try {
    return await fn();
  } finally {
    mock.timers.reset();
  }
}

/** Uma mensagem como o grafo a faz: `situar` (estadoEtapaDoLead) antes, se `comSituar`, e depois o compositor. */
async function mensagem(cartao: number, comSituar: boolean): Promise<{ lidas: number; ms: number; prompt: { dynamic: string }; coletor: ColetorDoContexto }> {
  const antes = chamadas.etapa;
  const t0 = Date.now();
  if (comSituar) await estadoEtapaDoLead(unidade(), cartao);
  const coletor = coletorFalso();
  const prompt = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor });
  return { lidas: chamadas.etapa - antes, ms: Date.now() - t0, prompt, coletor };
}

test('CUSTO (a): chave ligada + falha LENTA do Kommo (3,1 s) + `situar` antes do compositor = 1 leitura na 1ª mensagem e ZERO da 2ª em diante, sem tempo a mais e com o aviso em todas', async () => {
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['lenta'], agendado: true }));
  const m1 = await mensagem(cartao, true);
  assert.equal(m1.lidas, 1, 'a 1ª mensagem lê UMA vez (o `situar`); o compositor não relê a falha de outro chamador');
  assert.ok(m1.ms < 4500, `sem tempo a mais (gastou ${m1.ms} ms: só a leitura lenta do situar)`);
  assert.ok(m1.prompt.dynamic.includes(AVISO_POR_FONTE.etapa), 'e o aviso entra, mesmo assim');
  for (const [i, depois] of [11_000, 22_000, 33_000].entries()) {
    const m = await adiantado(depois, () => mensagem(cartao, true));
    assert.equal(m.lidas, 0, `mensagem ${i + 2}: nenhuma leitura do Kommo (a falha guardada vale os mesmos 90 s de sempre)`);
    assert.ok(m.ms < 500, `mensagem ${i + 2}: nenhuma espera (${m.ms} ms)`);
    assert.ok(m.prompt.dynamic.includes(AVISO_POR_FONTE.etapa), `mensagem ${i + 2}: o aviso segue`);
  }
});

test('CUSTO (a, sem `situar`): falha LENTA lida pelo próprio compositor = 1 leitura (sem 2ª tentativa: já gastou o limite), e zero nas mensagens seguintes', async () => {
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['lenta'], agendado: true }));
  const c = coletorFalso();
  const t0 = Date.now();
  const p1 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c });
  assert.equal(chamadas.etapa, 1);
  assert.ok(Date.now() - t0 < 4500);
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.detalhe, 'falhou_sem_nova_tentativa');
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.etapa));
  const m2 = await adiantado(11_000, () => mensagem(cartao, true));
  assert.equal(m2.lidas, 0);
  assert.ok(m2.prompt.dynamic.includes(AVISO_POR_FONTE.etapa));
});

test('CUSTO (b): falha RÁPIDA = no máximo 2 leituras na mensagem (a 2ª é a nova tentativa), `situar` depois do compositor NÃO relê, e nenhuma nas mensagens seguintes', async () => {
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['erro'], agendado: true }));
  const m1 = await mensagem(cartao, false);
  assert.equal(m1.lidas, 2, 'leitura + nova tentativa');
  assert.ok(m1.prompt.dynamic.includes(AVISO_POR_FONTE.etapa));
  const antes = chamadas.etapa;
  assert.equal(await estadoEtapaDoLead(unidade(), cartao), null);
  assert.equal(chamadas.etapa, antes, 'o `situar` que vem depois serve a falha guardada, não relê');
  for (const depois of [11_000, 22_000]) {
    const m = await adiantado(depois, () => mensagem(cartao, true));
    assert.equal(m.lidas, 0, 'dentro dos 90 s a falha guardada vale: nada é lido (nem pelo `situar`, nem pelo compositor)');
    assert.ok(m.prompt.dynamic.includes(AVISO_POR_FONTE.etapa));
  }
});

test('CUSTO (b, `situar` primeiro): falha rápida lida pelo `situar` = 1 leitura na mensagem (a do `situar`, como na base); o compositor não relê nem tenta de novo', async () => {
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['erro'], agendado: true }));
  const m1 = await mensagem(cartao, true);
  assert.equal(m1.lidas, 1);
  assert.ok(m1.ms < 1000);
  assert.ok(m1.prompt.dynamic.includes(AVISO_POR_FONTE.etapa));
});

test('CUSTO: a nova tentativa que estourou o tempo termina DEPOIS e enche o cache; a mensagem seguinte (ainda dentro dos 10 s do freio) usa o dado e NÃO mostra o aviso', async () => {
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ etapa: ['erro', 'demora'], agendado: true }));
  const c1 = coletorFalso();
  const p1 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c1 });
  assert.equal(fonteDe(c1, 'etapa_do_cartao')?.detalhe, 'nova_tentativa_estourou_o_tempo');
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.etapa));
  await new Promise((r) => setTimeout(r, 700)); // a leitura abandonada (2,4 s) termina e guarda a resposta
  const c2 = coletorFalso();
  const antes = chamadas.etapa;
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c2 });
  assert.equal(chamadas.etapa, antes, 'nada foi lido de novo');
  assert.ok(TAG_ETAPA.test(p2.dynamic), 'o bloco da etapa voltou');
  assert.ok(!p2.dynamic.includes('leitura_que_falhou'), 'sem aviso: o dado está à mão (o freio não o esconde)');
  assert.equal(fonteDe(c2, 'etapa_do_cartao')?.situacao, 'usada');
});

test('log: cada falha vira UM WARN (o do leitor, com o desfecho); o `.catch` do compositor não repete a mesma falha, nem na volta seguinte da ferramenta. Sem a chave, o WARN de sempre.', async () => {
  const avisos = (): string[] => (logger.warn as any).mock.calls.map((c: { arguments: unknown[] }) => String(c.arguments[1] ?? ''));
  const memoria = (l: string[]) => l.filter((m) => /getLeadMemory falhou/.test(m));
  const doLeitor = (l: string[]) => l.filter((m) => /falha-nao-e-silencio:.*(falhou_apos_nova_tentativa|falha_recente)/.test(m));
  // chave ligada: duas montagens do mesmo cartão (a volta da ferramenta)
  ligar();
  const cartao = novoCartao();
  instalar(roteiro({ memoria: ['erro'] }));
  mock.method(logger, 'warn', () => undefined);
  await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA });
  await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA });
  assert.equal(memoria(avisos()).length, 0, 'o `.catch` não repete o que o leitor já avisou');
  assert.equal(doLeitor(avisos()).filter((m) => /falhou_apos_nova_tentativa/.test(m)).length, 1, 'o WARN da leitura que de fato falhou (1 só, na 1ª montagem)');
  assert.equal(avisos().filter((m) => /memoria|conferida/.test(m)).length, 1, 'e nenhum outro WARN da memória na volta seguinte');
  mock.restoreAll();
  // chave desligada: o WARN de sempre, um por leitura
  _semearParaTeste([]);
  instalar(roteiro({ memoria: ['erro'] }));
  mock.method(logger, 'warn', () => undefined);
  await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'oi', agora: AGORA });
  assert.equal(memoria(avisos()).length, 1);
});

// ── busca pelo telefone (chave `consulta-pelo-telefone`) ──────────────────────────────────────────────

/** Liga a busca pelo telefone com um índice falso que acha o cadastro 555 para qualquer telefone; a ficha vem de `SpineService.getClient` (o roteiro manda). */
function instalarIndiceDeTelefones(): void {
  const agora = new Date();
  mock.method(armazemPadrao, 'lerStatus', async () => ({ completoEm: agora, cargaCompletaEm: agora, tentativaEm: agora, clientesTotal: 1, leadsAte: null, resultado: 'ok' }) as any);
  mock.method(armazemPadrao, 'procurar', async (_u: string, chave: string) => [{ chave, origem: 'paciente' as const, id: 555, criado: null }]);
}
const ligarComBuscaPeloTelefone = () =>
  _semearParaTeste([
    { slug: SLUG, automacao: 'falha-nao-e-silencio', estado: 'ligado' },
    { slug: SLUG, automacao: 'consulta-pelo-telefone', estado: 'ligado' },
  ]);

test('telefone: a busca pelo telefone FALHA (franquia fora) com as duas chaves ligadas = aviso do cadastro no prompt e o registro diz `busca_pelo_telefone_falhou` (sem nova tentativa: uma busca só)', async () => {
  ligarComBuscaPeloTelefone();
  instalar(roteiro({ franquia: ['erro'] }));
  instalarIndiceDeTelefones();
  const c = coletorFalso();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'tenho consulta amanhã?', agora: AGORA, coletor: c });
  assert.equal(chamadas.franquia, 1, 'uma tentativa só: o teto da busca já foi gasto');
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.paciente_na_franquia), 'o aviso do cadastro entra: sem ele o prompt seria o de «não é paciente»');
  assert.ok(!p.dynamic.includes('<cadastro_pelo_telefone>'));
  const f = fonteDe(c, 'paciente_na_franquia');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'busca_pelo_telefone_falhou');
});

test('telefone: a busca pelo telefone ESTOURA o tempo (franquia pendurada) = aviso e `busca_pelo_telefone_estourou_o_tempo`', async () => {
  ligarComBuscaPeloTelefone();
  instalar(roteiro({ franquia: ['pendura'] }));
  instalarIndiceDeTelefones();
  const c = coletorFalso();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'tenho consulta amanhã?', agora: AGORA, coletor: c });
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.paciente_na_franquia));
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.situacao, 'falhou');
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.detalhe, 'busca_pelo_telefone_estourou_o_tempo');
});

test('telefone: a busca acha o cadastro = o bloco entra e NÃO há aviso (a chave só fala quando falha)', async () => {
  ligarComBuscaPeloTelefone();
  instalar(roteiro({ franquia: ['ok'] }));
  instalarIndiceDeTelefones();
  const c = coletorFalso();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'oi', agora: AGORA, coletor: c });
  assert.ok(!p.dynamic.includes('leitura_que_falhou'));
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.situacao, 'usada');
});

test('telefone: a falha vira aviso SÓ com a chave nova ligada; sem ela o prompt não ganha aviso nenhum (e o registro segue como sempre: `falhou` sem desfecho de nova tentativa)', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: 'consulta-pelo-telefone', estado: 'ligado' }]);
  instalar(roteiro({ franquia: ['erro'] }));
  instalarIndiceDeTelefones();
  const c = coletorFalso();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'oi', agora: AGORA, coletor: c });
  assert.ok(!p.dynamic.includes('leitura_que_falhou'));
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.situacao, 'falhou');
  assert.equal(fonteDe(c, 'paciente_na_franquia')?.detalhe ?? null, null);
});

test('telefone: a resposta «não achei» que chegou DEPOIS do teto já está no cache: na volta seguinte não há aviso (nem por 3 min)', async () => {
  ligarComBuscaPeloTelefone();
  instalar(roteiro({ franquia: ['ok'] }));
  const agora = new Date();
  mock.method(armazemPadrao, 'lerStatus', async () => ({ completoEm: agora, cargaCompletaEm: agora, tentativaEm: agora, clientesTotal: 1, leadsAte: null, resultado: 'ok' }) as any);
  mock.method(armazemPadrao, 'procurar', async () => {
    await new Promise((r) => setTimeout(r, 3300)); // passa do teto de 3 s do turno e responde em seguida: «não há cadastro com este telefone»
    return [];
  });
  const cartao = novoCartao();
  const c1 = coletorFalso();
  const p1 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c1 });
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.paciente_na_franquia), 'no turno em que estourou, o aviso é verdadeiro');
  assert.equal(fonteDe(c1, 'paciente_na_franquia')?.detalhe, 'busca_pelo_telefone_estourou_o_tempo');
  await new Promise((r) => setTimeout(r, 500)); // a resposta tardia entra no cache do serviço
  const c2 = coletorFalso();
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: c2 });
  assert.ok(!p2.dynamic.includes('leitura_que_falhou'), 'com a resposta à mão não há falha a avisar');
});

// ── o aviso da etapa não contradiz o que já está no prompt ───────────────────────────────────────

test('aviso x consulta: etapa falha, MAS a consulta confirmada está no prompt = o aviso da etapa NÃO entra (não manda «não afirme nem negue» sobre uma consulta que o prompt confirma); o registro segue dizendo que a etapa falhou', async () => {
  ligar();
  const c = coletorFalso();
  const p = await montar(roteiro({ etapa: ['erro'], agendado: true, temConsulta: true }), { coletor: c });
  assert.ok(TAG_CONSULTA.test(p.dynamic), 'a consulta confirmada está no prompt');
  assert.ok(/Consulta CONFIRMADA agora/.test(p.dynamic));
  assert.ok(!p.dynamic.includes(AVISO_POR_FONTE.etapa), 'sem o aviso da etapa');
  assert.ok(!p.dynamic.includes('leitura_que_falhou'), 'e sem bloco de aviso nenhum (nada mais falhou)');
  assert.equal(fonteDe(c, 'etapa_do_cartao')?.situacao, 'falhou');
});

test('aviso x consulta: etapa falha e a consulta NÃO está no prompt = o aviso da etapa entra (a regra só tira o que contradiria)', async () => {
  ligar();
  const p = await montar(roteiro({ etapa: ['erro'], agendado: true, temConsulta: false }));
  assert.ok(!TAG_CONSULTA.test(p.dynamic));
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.etapa));
});

test('aviso x consulta: etapa falha E outra fonte também (a memória) = a memória segue avisada, só a linha da etapa sai', async () => {
  ligar();
  const p = await montar(roteiro({ etapa: ['erro'], memoria: ['erro'], agendado: true, temConsulta: true }));
  assert.ok(p.dynamic.includes(AVISO_POR_FONTE.memoria));
  assert.ok(!p.dynamic.includes(AVISO_POR_FONTE.etapa));
});

test('aviso x cadastro pelo telefone: etapa falha e o cadastro pelo telefone entrou no prompt = sem o aviso da etapa', async () => {
  ligarComBuscaPeloTelefone();
  instalar(roteiro({ etapa: ['erro'], franquia: ['ok'], agendado: false }));
  instalarIndiceDeTelefones();
  const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'oi', agora: AGORA });
  assert.ok(p.dynamic.includes('<cadastro_pelo_telefone>'), 'o cadastro pelo telefone entrou');
  assert.ok(!p.dynamic.includes(AVISO_POR_FONTE.etapa));
});

// ── a grade: fontes que falham × o que entrou no prompt ────────────────────────────────────────────
//
// Regra geral: se QUALQUER dado de consulta entrou no prompt (consulta do cartão, ficha da franquia com consulta, cadastro pelo telefone), nenhuma linha do aviso que
// fale de consulta (agenda, etapa, ficha na franquia) aparece; a da memória continua. Sem nada no prompt (controle), todas as linhas das fontes que falharam aparecem.

type Fonte = 'agenda' | 'etapa' | 'franquia';
type Entrou = 'consulta' | 'ficha' | 'telefone' | 'nada';
const AVISO_DA_FONTE: Record<Fonte, string> = { agenda: AVISO_POR_FONTE.agenda, etapa: AVISO_POR_FONTE.etapa, franquia: AVISO_POR_FONTE.paciente_na_franquia };
const MARCA_DO_DADO: Record<Exclude<Entrou, 'nada'>, RegExp> = { consulta: TAG_CONSULTA, ficha: /Próximo agendamento/, telefone: /^<cadastro_pelo_telefone>$/m };

/**
 * Monta o turno em que as fontes de `falhas` falham e `entrou` chega ao prompt por outro caminho; `null` = combinação que não existe por construção:
 *  - `consulta` com a agenda falhando: a leitura que falhou é a que traria a consulta do cartão;
 *  - `ficha` com a franquia falhando: a ficha que falhou é a que traria a consulta futura; com agenda E etapa falhando a franquia nem é perguntada (sem consulta lida e sem etapa);
 *  - `telefone` com a franquia falhando: a busca por nome só roda com o cartão «agendado» ou consulta vencida, e a por telefone só sem uma nem outra (nunca no mesmo turno);
 *  - `nada` com a franquia E a etapa falhando: sem etapa a franquia só é perguntada se a consulta lida está vencida, e então a consulta é dado no prompt.
 * Franquia falhando com consulta no prompt: a franquia só é perguntada se a consulta do cartão está vencida, então o dado é a consulta que JÁ PASSOU (não há consulta confirmada futura).
 */
function cenarioDaGrade(falhas: ReadonlySet<Fonte>, entrou: Entrou): Partial<Roteiro> | null {
  const A = falhas.has('agenda');
  const E = falhas.has('etapa');
  const F = falhas.has('franquia');
  const base: Partial<Roteiro> = { memoria: ['erro'], consulta: [A ? 'erro' : 'ok'], etapa: [E ? 'erro' : 'ok'], franquia: [F ? 'erro' : 'ok'] };
  switch (entrou) {
    case 'nada':
      if (F && E) return null;
      return { ...base, agendado: F, temConsulta: false };
    case 'consulta':
      if (A) return null;
      return F ? { ...base, agendado: true, temConsulta: true, consultaPassada: true } : { ...base, agendado: true, temConsulta: true };
    case 'ficha':
      if (F || (A && E)) return null;
      return A ? { ...base, agendado: true, temConsulta: false, franquiaComProxima: true } : { ...base, agendado: true, temConsulta: true, consultaCancelada: true, franquiaComProxima: true };
    case 'telefone':
      if (F) return null;
      return { ...base, agendado: false, temConsulta: false };
  }
}

const COMBINACOES: Fonte[][] = [['agenda'], ['etapa'], ['franquia'], ['agenda', 'etapa'], ['agenda', 'franquia'], ['etapa', 'franquia'], ['agenda', 'etapa', 'franquia']];
let celulasDaGrade = 0;
for (const lista of COMBINACOES) {
  const falhas = new Set<Fonte>(lista);
  for (const entrou of ['consulta', 'ficha', 'telefone', 'nada'] as const) {
    const cenario = cenarioDaGrade(falhas, entrou);
    if (!cenario) continue;
    celulasDaGrade++;
    test(`grade: ${lista.join('+')} falha(m) e ${entrou === 'nada' ? 'NADA entrou no prompt (controle)' : `${entrou} entrou no prompt`} = ${entrou === 'nada' ? 'o aviso de cada fonte que falhou aparece' : 'o dado aparece, nenhum aviso de consulta aparece, o da memória fica'}`, async () => {
      if (entrou === 'telefone') ligarComBuscaPeloTelefone();
      else ligar();
      instalar(roteiro(cenario));
      if (entrou === 'telefone') instalarIndiceDeTelefones();
      const p = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: novoCartao(), userMessage: 'minha consulta está confirmada?', agora: AGORA, coletor: coletorFalso() });
      if (entrou !== 'nada') assert.ok(MARCA_DO_DADO[entrou].test(p.dynamic), 'o dado entrou no prompt');
      for (const f of ['agenda', 'etapa', 'franquia'] as const) {
        const deveAvisar = entrou === 'nada' && falhas.has(f);
        assert.equal(p.dynamic.includes(AVISO_DA_FONTE[f]), deveAvisar, `aviso da ${f}: ${deveAvisar ? 'tem de aparecer' : 'não pode aparecer'}`);
      }
      assert.ok(p.dynamic.includes(AVISO_POR_FONTE.memoria), 'a linha que não fala de consulta (memória) continua');
    });
  }
}

test('grade: a grade não encolheu sem aviso (combinações que existem por construção)', () => {
  assert.equal(celulasDaGrade, 13);
});

test('aviso x consulta (decisão pura): a mesma função que o compositor usa tira as linhas que falam de consulta, e só quando a consulta está no prompt por qualquer caminho (consulta, ficha na franquia ou telefone)', () => {
  assert.deepEqual(falhasQueAvisam(['etapa', 'memoria'], () => true), ['memoria']);
  assert.deepEqual(falhasQueAvisam(['etapa', 'memoria'], () => false), ['etapa', 'memoria']);
  assert.deepEqual(falhasQueAvisam(['memoria'], () => { throw new Error('não deveria nem ser perguntado'); }), ['memoria']);
  assert.deepEqual(falhasQueAvisam(['etapa'], () => { throw new Error('x'); }), ['etapa'], 'na dúvida, o aviso fica');
  assert.deepEqual(falhasQueAvisam(['agenda', 'etapa', 'memoria', 'paciente_na_franquia'], () => true), ['memoria'], 'toda linha que fala de consulta sai (agenda, etapa, ficha na franquia); a memória fica');
  assert.deepEqual(falhasQueAvisam(['agenda'], () => { throw new Error('x'); }), ['agenda'], 'na dúvida, o aviso da agenda fica');
  assert.deepEqual(falhasQueAvisam(['agenda'], () => false), ['agenda']);
  assert.deepEqual(falhasQueAvisam(['paciente_na_franquia', 'memoria'], () => true), ['memoria'], 'a ficha na franquia também fala de consulta');
  assert.deepEqual(falhasQueAvisam(['memoria'], () => { throw new Error('a memória não fala de consulta: nem pergunta'); }), ['memoria']);
});

// ── a ferramenta mudou o dado no meio do turno: o freio daquela fonte é solto ─────────────────────────

test('freio x ferramenta (consulta): a leitura falha, a ferramenta marca a consulta (`esqueceConsulta`) e a volta seguinte MOSTRA a consulta, sem aviso; sem o `esqueceConsulta` o freio segue e o aviso fica', async () => {
  ligar();
  const cartao = novoCartao();
  const c1 = coletorFalso();
  const p1 = await montar(roteiro({ consulta: ['erro', 'erro', 'ok'], temConsulta: true }), { leadId: cartao, coletor: c1 });
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.agenda));
  assert.equal(chamadas.consulta, 2);
  // controle: sem a ferramenta, a volta seguinte não lê (freio) e o aviso segue
  const controle = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: coletorFalso() });
  assert.equal(chamadas.consulta, 2);
  assert.ok(controle.dynamic.includes(AVISO_POR_FONTE.agenda));
  // a ferramenta marcou a consulta
  esqueceConsulta('u-teste-falha', cartao);
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: coletorFalso() });
  assert.equal(chamadas.consulta, 3, 'leu de novo');
  assert.ok(TAG_CONSULTA.test(p2.dynamic), 'o bloco da consulta entrou');
  assert.ok(!p2.dynamic.includes('leitura_que_falhou'), 'e sem aviso');
});

test('freio x ferramenta (etapa): a etapa falha, o cartão é movido (`invalidarEtapa`) e a volta seguinte MOSTRA a etapa nova, sem aviso', async () => {
  ligar();
  const cartao = novoCartao();
  const p1 = await montar(roteiro({ etapa: ['erro', 'erro', 'ok'], agendado: true }), { leadId: cartao });
  assert.ok(p1.dynamic.includes(AVISO_POR_FONTE.etapa));
  invalidarEtapa('u-teste-falha', cartao);
  const p2 = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: cartao, userMessage: 'oi', agora: AGORA, coletor: coletorFalso() });
  assert.ok(TAG_ETAPA.test(p2.dynamic), 'o bloco da etapa entrou');
  assert.ok(!p2.dynamic.includes('leitura_que_falhou'));
});

test('freio x ferramenta: soltar o freio de um cartão não solta o de OUTRO cartão', async () => {
  ligar();
  const a = novoCartao();
  const b = novoCartao();
  await montar(roteiro({ consulta: ['erro'], temConsulta: true }), { leadId: a });
  await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: b, userMessage: 'oi', agora: AGORA });
  const antes = chamadas.consulta;
  esqueceConsulta('u-teste-falha', a);
  const pb = await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: b, userMessage: 'oi', agora: AGORA });
  assert.equal(chamadas.consulta, antes, 'b segue no freio: nada lido');
  assert.ok(pb.dynamic.includes(AVISO_POR_FONTE.agenda));
  await composeSystemPromptPartsForUnit({ unit: unidade(), leadId: a, userMessage: 'oi', agora: AGORA });
  assert.ok(chamadas.consulta > antes, 'a foi solto: lê de novo');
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
