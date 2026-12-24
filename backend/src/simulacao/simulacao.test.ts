/**
 * Simulador da clínica (PR A): o teste roda o MESMO grafo da produção, e nada do que toca o mundo sai.
 *
 *   (a) paridade   — `rodarSimulacaoDaClinica` monta `buildAgentGraph` (o de produção), nunca o laço do playground; a entrega aplica o mesmo pós-processamento.
 *   (b) nada sai   — com mocks que ESTOURAM se chamados: Kommo, franquia, Asaas, Telegram, WhatsApp, rede.
 *   (c) agenda real — `consultar_horarios` lê a grade de verdade (só `searchSchedules`) e o agendar simulado só aceita o que ela devolveu.
 *
 * Os mocks seguem o jeito do repositório (`cache-agenda-consulta.test.ts`): `Object.defineProperty` nos delegates do Prisma e troca de
 * método no `SpineService`. A rede (fetch e http) é trocada ANTES de a guarda ser instalada: o que a guarda deixa passar cai nos espiões abaixo.
 */
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import axios from 'axios';
import { MemorySaver } from '@langchain/langgraph';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { SpineService } from '../services/spine.service.js';
import { KommoClient, createKommoClient } from '../services/kommo.service.js';
import type { TraceRecorder } from '../agent/trace-recorder.js';
import { buildAgendaTools } from '../agent/agenda-tools.js';
import { feriadoNacional } from '../lib/feriados.js';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { _semearParaTeste, type Estado } from '../lib/automacoes-estado.js';
import { _semearCrmParaTeste } from '../lib/crm-compartilhado.js';
import { _depsDoCacheParaTeste, depositoNaMemoria } from '../lib/cache-agenda.js';
import { enviarTelegram } from '../lib/telegram.js';
import { avisarJoao } from '../lib/alerta-whatsapp.js';
import { marcarAviso } from '../lib/aviso-dedupe.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';
import { criarConversaHandler, simuladorFielLigadoPara, rodarConformeAChave, simulacaoParaAPagina } from '../controllers/aprendizados.controller.js';
import { abrirCircuito, circuitoAberto, registrarFalha, registrarSucesso, resetarCircuitos } from '../agent/circuito.js';
import { zerarConversasDeTeste } from '../lib/conversa-de-teste.js';
import { contextoDaSimulacao, emSimulacao, registrarEfeitoBloqueado, rodarNaSimulacao, ToqueNoMundoReal } from './contexto.js';
import { decidirSaida, destinoDoRequest, guardaInstalada, instalarGuardaDeRede } from './guarda-de-rede.js';
import { criarKommoSimulado } from './kommo-simulado.js';
import { entregaDaResposta } from './entrega.js';
import { AVISO_SEM_SONDAGEM, novoEstadoDoMundo, simularFerramentas, type ChamadaDaSimulacao } from './ferramentas-simuladas.js';
import { chaveDaConversa, descreverChamada, esquecerSessoes, etapaDosPassos, hostDaFranquiaDe, reescritasDosPassos, rodarSimulacaoDaClinica, type ResultadoDaSimulacao } from './turno.js';
import { aguardarMarcacaoDaIa } from '../lib/marcacao-da-ia-no-turno.js';
import type { OpcoesDoGrafo } from './ambiente.js';
import { lerTetoMensal } from '../agent/teto-mensal.js';
import { SLUG_MAGALHAES } from '../lib/magalhaes.js';
import { logger } from '../lib/logger.js';

// ── a rede de mentira: os espiões ficam por baixo da guarda ───────────────────────────────────────────────────────────────────────
const saiuPorFetch: string[] = [];
const saiuPorHttp: string[] = [];
const fetchOriginal = globalThis.fetch;
const httpRequestOriginal = http.request;
const httpsRequestOriginal = https.request;
const httpGetOriginal = http.get;
const httpsGetOriginal = https.get;
globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as { url?: string }).url);
  saiuPorFetch.push(`${init?.method ?? 'GET'} ${url}`);
  return new Response('{}', { status: 200 });
}) as typeof fetch;
const espiaHttp = (protocolo: string) =>
  function espiao(...args: unknown[]) {
    const { host, metodo, caminho } = destinoDoRequest(protocolo as 'http:' | 'https:', args);
    saiuPorHttp.push(`${metodo} ${host}${caminho}`);
    return { on() {}, end() {}, write() {}, destroy() {}, setTimeout() {} };
  };
http.request = espiaHttp('http:') as never;
https.request = espiaHttp('https:') as never;
http.get = espiaHttp('http:') as never;
https.get = espiaHttp('https:') as never;
instalarGuardaDeRede();
instalarGuardaDeRede(); // idempotente

const CARTAO = { leadId: 2_000_000_123, nome: 'Paciente do simulador' };
const dentro = <T>(fn: () => Promise<T>) => rodarNaSimulacao('teste', CARTAO, async () => fn());
/** Roda `fn` dentro da simulação e devolve o que ela anotou como barrado. */
async function efeitosDe(fn: () => Promise<unknown>): Promise<Array<{ via: string; acao: string }>> {
  return rodarNaSimulacao('teste', CARTAO, async (c) => {
    await fn().catch(() => undefined);
    return c.efeitos;
  });
}

after(() => {
  globalThis.fetch = fetchOriginal;
  http.request = httpRequestOriginal;
  https.request = httpsRequestOriginal;
  http.get = httpGetOriginal;
  https.get = httpsGetOriginal;
  _depsDoCacheParaTeste();
  _semearParaTeste([]);
});

beforeEach(() => {
  saiuPorFetch.length = 0;
  saiuPorHttp.length = 0;
});

// ── (b) a guarda de rede ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('decidirSaida: modelo e leitura passam; qualquer escrita é recusada', () => {
  const ok = (host: string, metodo: string, caminho = '/') => decidirSaida({ host, metodo, caminho, hostDaFranquia: 'franquia.example' }).ok;
  // passam: os modelos (a Sofia precisa pensar) e as leituras
  assert.equal(ok('api.openai.com', 'POST', '/v1/chat/completions'), true);
  assert.equal(ok('api.anthropic.com', 'POST', '/v1/messages'), true);
  assert.equal(ok('api.anthropic.com', 'POST', '/v1/messages/batches'), true, 'o lote da bateria é do mesmo provedor de modelo');
  assert.equal(ok('api.anthropic.com', 'POST', '/v1/messages/batches/msgbatch_1/cancel'), true);
  assert.equal(ok('generativelanguage.googleapis.com', 'POST', '/v1beta/models/x:generateContent'), true);
  assert.equal(ok('doutorhernia.kommo.com', 'GET', '/api/v4/leads/1'), true);
  assert.equal(ok('franquia.example', 'POST', '/api/schedules/search'), true);
  assert.equal(ok('franquia.example', 'POST', '/api/clients/search/'), true);
  // recusadas: tudo o que escreve no mundo
  assert.equal(ok('doutorhernia.kommo.com', 'PATCH', '/api/v4/leads/1'), false);
  assert.equal(ok('doutorhernia.kommo.com', 'POST', '/api/v4/leads/1/notes'), false);
  assert.equal(ok('doutorhernia.kommo.com', 'DELETE', '/api/v4/leads/1/tags'), false);
  assert.equal(ok('api.asaas.com', 'POST', '/v3/payments'), false);
  assert.equal(ok('api.telegram.org', 'POST', '/bot123/sendMessage'), false);
  assert.equal(ok('evolution.example', 'POST', '/message/sendText/inst'), false);
  assert.equal(ok('franquia.example', 'POST', '/api/schedules'), false);
  assert.equal(ok('franquia.example', 'POST', '/api/schedules/search/cancel'), false);
  assert.equal(ok('api.openai.com.evil.example', 'POST', '/v1/chat/completions'), false, 'o host tem de ser exato');
});

test('decidirSaida: o POST …/search só passa para a franquia DESTA unidade — em qualquer outro servidor é escrita', () => {
  const d = (host: string, hostDaFranquia?: string, caminho = '/api/schedules/search') => decidirSaida({ host, metodo: 'POST', caminho, hostDaFranquia }).ok;
  assert.equal(d('franquia.example', 'franquia.example'), true);
  assert.equal(d('FRANQUIA.example:8443', 'franquia.example'), true, 'porta e caixa não mudam o host');
  // o que antes passava: um POST …/search em QUALQUER servidor
  assert.equal(d('doutorhernia.kommo.com', 'franquia.example'), false);
  assert.equal(d('api.asaas.com', 'franquia.example'), false);
  assert.equal(d('evolution.example', 'franquia.example', '/chat/findMessages/search'), false);
  assert.equal(d('outra-franquia.example', 'franquia.example'), false, 'a franquia de OUTRA unidade também não');
  assert.equal(d('franquia.example', undefined), false, 'sem host da franquia conhecido nenhum POST passa (falha fechada)');
  assert.equal(hostDaFranquiaDe('https://api.franquia.example/v2/'), 'api.franquia.example');
  assert.equal(hostDaFranquiaDe(''), undefined);
  assert.equal(hostDaFranquiaDe('isto não é url'), undefined);
});

test('dentro da simulação, o POST …/search sai para o host da franquia do contexto e é recusado para os demais', async () => {
  await rodarNaSimulacao('teste', CARTAO, async (c) => {
    https.request({ hostname: 'franquia.example', method: 'POST', path: '/api/schedules/search' });
    assert.throws(() => https.request({ hostname: 'doutorhernia.kommo.com', method: 'POST', path: '/api/v4/leads/search' }), ToqueNoMundoReal);
    assert.throws(() => https.request({ hostname: 'api.asaas.com', method: 'POST', path: '/v3/payments/search' }), ToqueNoMundoReal);
    assert.equal(c.efeitos.length, 2);
  }, { hostDaFranquia: 'franquia.example' });
  assert.deepEqual(saiuPorHttp, ['POST franquia.example/api/schedules/search'], 'o POST …/search ao Kommo e ao Asaas nunca chegou à rede');
});

test('dentro da simulação: fetch que escreve no Kommo/Asaas/Telegram/WhatsApp ESTOURA e nunca chega à rede', async () => {
  const alvos: Array<[string, string]> = [
    ['PATCH', 'https://doutorhernia.kommo.com/api/v4/leads/1'],
    ['POST', 'https://doutorhernia.kommo.com/api/v4/leads/1/notes'],
    ['POST', 'https://api.asaas.com/v3/payments'],
    ['POST', 'https://api.telegram.org/bot1:x/sendMessage'],
    ['POST', 'https://evolution.example.com/message/sendText/inst'],
    ['POST', 'https://api.spine.example.com/api/schedules'],
  ];
  const efeitos = await dentro(async () => {
    for (const [metodo, url] of alvos) {
      await assert.rejects(() => fetch(url, { method: metodo, body: '{}' }), (e: unknown) => e instanceof ToqueNoMundoReal, `${metodo} ${url}`);
    }
    return contextoDaSimulacao()!.efeitos;
  });
  assert.deepEqual(saiuPorFetch, [], 'nada chegou à rede');
  assert.equal(efeitos.length, alvos.length);
  assert.ok(efeitos.every((e) => e.via === 'rede'));
});

test('dentro da simulação: http/https.request que escreve (o que o axios usa) ESTOURA; leitura e modelo passam', async () => {
  await dentro(async () => {
    assert.throws(() => https.request({ hostname: 'api.asaas.com', method: 'POST', path: '/v3/payments' }), ToqueNoMundoReal);
    assert.throws(() => https.request('https://doutorhernia.kommo.com/api/v4/leads/1', { method: 'PATCH' }), ToqueNoMundoReal);
    assert.throws(() => http.request({ host: 'localhost', port: 8080, method: 'POST', path: '/message/sendText' }), ToqueNoMundoReal);
    // passam
    https.request({ hostname: 'api.openai.com', method: 'POST', path: '/v1/chat/completions' });
    https.request({ hostname: 'doutorhernia.kommo.com', method: 'GET', path: '/api/v4/leads/1' });
    https.get('https://doutorhernia.kommo.com/api/v4/pipelines');
  });
  assert.deepEqual(saiuPorHttp, ['POST api.openai.com/v1/chat/completions', 'GET doutorhernia.kommo.com/api/v4/leads/1', 'GET doutorhernia.kommo.com/api/v4/pipelines']);
});

test('dentro da simulação: o axios (Kommo, franquia, Asaas, Telegram) também não escreve', async () => {
  const efeitos = await dentro(async () => {
    await assert.rejects(() => axios.post('https://api.asaas.com/v3/payments', { value: 1 }), (e: unknown) => e instanceof ToqueNoMundoReal || (e as { cause?: unknown })?.cause instanceof ToqueNoMundoReal);
    await assert.rejects(() => axios.patch('https://doutorhernia.kommo.com/api/v4/leads/1', {}), (e: unknown) => e instanceof ToqueNoMundoReal || (e as { cause?: unknown })?.cause instanceof ToqueNoMundoReal);
    return contextoDaSimulacao()!.efeitos.map((e) => e.acao);
  });
  assert.deepEqual(saiuPorHttp, []);
  assert.deepEqual(efeitos, ['POST api.asaas.com/v3/payments', 'PATCH doutorhernia.kommo.com/api/v4/leads/1']);
});

test('FORA da simulação a guarda é transparente (a produção não muda)', async () => {
  assert.equal(emSimulacao(), false);
  await fetch('https://doutorhernia.kommo.com/api/v4/leads/1', { method: 'PATCH', body: '{}' });
  https.request({ hostname: 'api.asaas.com', method: 'POST', path: '/v3/payments' });
  assert.deepEqual(saiuPorFetch, ['PATCH https://doutorhernia.kommo.com/api/v4/leads/1']);
  assert.deepEqual(saiuPorHttp, ['POST api.asaas.com/v3/payments']);
});

test('a simulação vale também para o que a produção dispara sem esperar (`void promessa`)', async () => {
  const efeitos = await dentro(async () => {
    const solta = (async () => {
      await new Promise((r) => setTimeout(r, 5));
      await fetch('https://api.telegram.org/bot1:x/sendMessage', { method: 'POST' });
    })().catch(() => undefined);
    void solta;
    await solta;
    return contextoDaSimulacao()!.efeitos;
  });
  assert.equal(efeitos.length, 1);
  assert.deepEqual(saiuPorFetch, []);
});

// ── (b) Telegram, WhatsApp do João, dedupe, cartão ───────────────────────────────────────────────────────────────────────────────

test('Telegram, aviso ao João e a marca de "já avisei": nada sai, nada é gravado', async () => {
  Object.defineProperty(prisma, 'cardAlert', {
    value: { upsert: async () => { throw new Error('ESCREVEU NO BANCO DO AVISO'); } },
    configurable: true,
  });
  const efeitos = await dentro(async () => {
    const t = await enviarTelegram('oi', { env: { TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1' } as never });
    const w = await avisarJoao('oi', 'chave-do-teste', 0);
    await marcarAviso('u1', CARTAO.leadId, 'regra');
    assert.equal(t, false);
    assert.equal(w, false);
    return contextoDaSimulacao()!.efeitos.map((e) => e.via);
  });
  assert.deepEqual(efeitos, ['telegram', 'whatsapp']);
  assert.deepEqual([saiuPorFetch, saiuPorHttp], [[], []]);
});

test('o registro do "só no papel" das automações não grava linha para o cartão de teste', async () => {
  let gravou = 0;
  Object.defineProperty(prisma, 'automacaoSimulacao', {
    value: { upsert: async () => { gravou += 1; return {}; }, deleteMany: async () => ({ count: 0 }) },
    configurable: true,
  });
  await dentro(async () => registrarSimulacao({ id: 'u1', slug: 's' }, 'qualquer', { leadId: CARTAO.leadId, acao: 'moveria', alvo: 'etapa' }));
  assert.equal(gravou, 0);
  registrarSimulacao({ id: 'u1', slug: 's' }, 'qualquer', { leadId: 4242, acao: 'moveria', alvo: 'etapa' });
  assert.equal(gravou, 1, 'fora da simulação segue gravando');
});

// ── (b) o Kommo de mentira ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** As leituras de metadados da conta (iguais para todo paciente): as ÚNICAS que o Kommo simulado delega ao cliente real. */
const METADADOS_DA_CONTA = ['listLeadCustomFields', 'listLeadCustomFieldsTyped', 'listPipelines', 'listUsers', 'usuariosDaClinica', 'listLossReasons', 'buscarEtiquetas', 'listarTiposDeTarefa', 'listChatTemplates', 'listLeadTags', 'listarCamposDoCartao', 'listSalesbots'];

/** O Kommo "real" do teste: qualquer método estoura, menos a leitura de metadados da conta. */
function kommoQueEstoura() {
  const tocou: string[] = [];
  const real = new Proxy({} as Record<string, unknown>, {
    get(_a, nome) {
      if (typeof nome !== 'string' || nome === 'then') return undefined;
      if (METADADOS_DA_CONTA.includes(nome)) {
        return async () => {
          tocou.push(nome);
          return nome === 'listPipelines' ? [{ id: 1, name: 'funil-real' }] : [];
        };
      }
      return () => {
        tocou.push(nome);
        throw new Error(`TOCOU NO KOMMO REAL: ${nome}`);
      };
    },
  }) as unknown as KommoClient;
  return { real, tocou };
}

test('Kommo simulado: toda ESCRITA do cliente é só anotada — o Kommo real nunca é chamado', async () => {
  const { real, tocou } = kommoQueEstoura();
  const escritas = Object.getOwnPropertyNames(KommoClient.prototype).filter(
    (n) => n !== 'constructor' && /^(add|remove|move|set|clear|create|update|atualizar|gravar|criar|vincular|aceitar|fechar|continue|finalizar|trigger|run|send|upload|registrar|mover)/.test(n),
  );
  assert.ok(escritas.length > 20, `esperava achar as escritas do cliente (achei ${escritas.length})`);
  const efeitos = await dentro(async () => {
    const k = criarKommoSimulado(real, CARTAO) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (const nome of escritas) {
      const r = (await k[nome]!(1, 2, 3)) as { via?: string };
      assert.equal(r.via, 'simulacao', nome);
    }
    return contextoDaSimulacao()!.efeitos.map((e) => e.acao);
  });
  assert.deepEqual(tocou, [], 'nenhuma escrita chegou ao Kommo real');
  for (const nome of escritas) assert.ok(efeitos.includes(nome), `${nome} ficou no livro de efeitos`);
});

test('Kommo simulado: toda função do cliente é leitura reconhecida ou escrita barrada — método novo nasce barrado', async () => {
  const { real, tocou } = kommoQueEstoura();
  const todos = Object.getOwnPropertyNames(KommoClient.prototype).filter((n) => n !== 'constructor');
  await dentro(async () => {
    const k = criarKommoSimulado(real, CARTAO) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (const nome of todos) await k[nome]!(1, 2, 3);
  });
  // só a leitura de metadados da conta vai ao cliente real — e nenhuma delas é escrita
  assert.deepEqual(tocou.filter((n) => !METADADOS_DA_CONTA.includes(n)), []);
  assert.ok(tocou.length > 0, 'a leitura de metadados chega ao cliente real');
  assert.ok(METADADOS_DA_CONTA.every((n) => !/^(add|remove|move|set|create|update|atualizar|gravar|criar)/.test(n)));
  assert.ok(METADADOS_DA_CONTA.every((n) => todos.includes(n)), 'todos os metadados existem no cliente (a lista não envelheceu)');
});

test('Kommo simulado: o cartão é de mentira (sem telefone, sem etiquetas) e os metadados da conta vêm do Kommo real', async () => {
  const { real } = kommoQueEstoura();
  await dentro(async () => {
    const k = criarKommoSimulado(real, CARTAO);
    const lead = await k.getLead(CARTAO.leadId);
    assert.equal(lead?.id, CARTAO.leadId);
    assert.equal(lead?.name, CARTAO.nome);
    assert.deepEqual(await k.tagsDoLead(CARTAO.leadId), []);
    assert.equal(await k.getContactPhone(1), null);
    assert.deepEqual(await k.listPipelines(), [{ id: 1, name: 'funil-real' }]);
  });
});

test('createKommoClient devolve o cartão de mentira DENTRO da simulação e o cliente de verdade fora dela', async () => {
  const conta = { kommoSubdomain: 'x', kommoAccessToken: 't', kommoSalesbotId: null, kommoReplyFieldId: null, kommoBypassSalesbot: false, kommoSalesbotExecuteEnabled: false };
  assert.ok(createKommoClient(conta as never) instanceof KommoClient);
  const r = await dentro(async () => {
    const k = createKommoClient(conta as never);
    assert.equal(k instanceof KommoClient, false);
    return (await (k as unknown as { updateLeadName: (...a: unknown[]) => Promise<{ via: string }> }).updateLeadName(1, 'x')).via;
  });
  assert.equal(r, 'simulacao');
  assert.deepEqual([saiuPorFetch, saiuPorHttp], [[], []]);
});

// ── (c) as ferramentas: agenda real em leitura; o resto simulado ───────────────────────────────────────────────────────────────────

const TZ = 'America/Sao_Paulo';
const SLUG = 'doutor-hernia-araguaina';
const unidade = {
  id: 'u-ara',
  slug: SLUG,
  name: 'Araguaína',
  spineEnabled: true,
  spineToken: 'tok',
  spineAiPaused: false,
  spineBookingRequiresPayment: false,
  spineTimezone: TZ,
  businessHoursTimezone: TZ,
  spineAgendaStart: '08:00',
  spineAgendaEnd: '18:00',
  spineLunchStart: '12:00',
  spineLunchEnd: '13:00',
  spineAgendaDays: [0, 1, 2, 3, 4, 5, 6],
  spineSlotMinutes: 60,
  spineDayHours: null,
  spineStaffPorTurno: null,
  voiceReplyEnabled: false,
} as unknown as Unit;

function diaDeTeste(): string {
  let t = Date.now() + 5 * 86_400_000;
  while (feriadoNacional(agoraLocalISO(TZ, new Date(t)).slice(0, 10))) t += 86_400_000;
  return agoraLocalISO(TZ, new Date(t)).slice(0, 10);
}
const DIA = diaDeTeste();

/** O que foi pedido à franquia: leituras (grade) e ESCRITAS (que nunca podem acontecer). */
const franquia = { leituras: [] as string[], escritas: [] as string[] };
const spine = SpineService as unknown as Record<string, unknown>;
const estoura = (nome: string) => async () => {
  franquia.escritas.push(nome);
  throw new Error(`ESCREVEU NA FRANQUIA: ${nome}`);
};

const passos: Array<{ title: string; payload?: unknown }> = [];
const recorder = {
  traceId: 'trace-teste',
  step: async (s: { title: string; payload?: unknown }) => {
    passos.push(s);
  },
} as unknown as TraceRecorder;

function prepararMundo() {
  franquia.leituras.length = 0;
  franquia.escritas.length = 0;
  passos.length = 0;
  Object.defineProperty(prisma, 'unit', { value: { findUnique: async () => unidade }, configurable: true });
  Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
  Object.defineProperty(prisma, 'conversation', {
    value: { updateMany: async () => { throw new Error('ESCREVEU NA CONVERSA'); }, findFirst: async () => null },
    configurable: true,
  });
  Object.defineProperty(prisma, 'spineLeadLink', {
    value: {
      findFirst: async () => null,
      findUnique: async () => null,
      upsert: async () => { throw new Error('ESCREVEU O VÍNCULO LEAD-PACIENTE'); },
    },
    configurable: true,
  });
  spine.searchSchedules = async (_u: Unit, f: { initialDate: string }) => {
    franquia.leituras.push(`grade ${f.initialDate}`);
    // 08:00 e 11:00 já ocupados na franquia; o resto da grade está livre
    const schedules = ['08:00', '11:00'].map((h, i) => ({ idSchedule: 900 + i, dayLocal: f.initialDate, timeLocal: h, isBusy: true, requiresManualValidation: false, statusName: 'Agendado', idStatus: 1 }));
    return { ok: true, data: { schedules, total: schedules.length, pages: 1 } };
  };
  for (const nome of ['createSchedule', 'cancelSchedule', 'createClient', 'createLead', 'convertLead', 'confirmSchedule']) spine[nome] = estoura(nome);
  spine.searchClients = async () => {
    franquia.leituras.push('busca de paciente');
    return { ok: true, data: { clients: [{ idClient: 1, name: 'Maria de Verdade', whatsapp: '5563999990000' }] } };
  };
  _semearParaTeste([]);
  _semearCrmParaTeste([]);
  _depsDoCacheParaTeste({ deposito: depositoNaMemoria(), env: {}, registrar: () => undefined });
}

/** As ferramentas de agenda de produção, com o simulador por cima — como o grafo as monta em `buildAgentGraph`. */
function ferramentas() {
  const estado = novoEstadoDoMundo();
  const chamadas: ChamadaDaSimulacao[] = [];
  const tools = simularFerramentas({
    tools: buildAgendaTools({ unit: unidade, recorder, estado: { consultou: false }, semSondagem: true, semGravar: true }),
    unit: unidade,
    recorder,
    estado,
    chamadas,
  });
  const chamar = (nome: string, args: Record<string, unknown>) => {
    const t = tools.find((x) => x.name === nome);
    assert.ok(t, `a ferramenta ${nome} existe`);
    return (t as unknown as { func: (a: unknown) => Promise<string> }).func({ ...args, leadId: CARTAO.leadId });
  };
  return { estado, chamadas, tools, chamar };
}
const HORARIOS = /\(\d{4}-\d{2}-\d{2}\): ([\d:, ]+)\./;
const horariosDe = (t: string) => HORARIOS.exec(t)?.[1].split(', ') ?? [];

test('(c) agenda real em leitura: consultar_horarios só LÊ a grade; a sondagem que marca e cancela na franquia não roda', async () => {
  prepararMundo();
  const { chamar, estado, chamadas } = ferramentas();
  const r = await dentro(() => chamar('consultar_horarios', { data: DIA }));
  assert.match(r, /Horários CONFIRMADOS/);
  assert.deepEqual(franquia.escritas, [], 'nenhuma escrita na franquia (nem sondagem)');
  assert.deepEqual(franquia.leituras, [`grade ${DIA}`], 'leu a grade do dia, uma vez');
  const oferecidos = horariosDe(r);
  assert.ok(oferecidos.length >= 2);
  assert.ok(!oferecidos.includes('08:00') && !oferecidos.includes('11:00'), 'os horários ocupados na franquia não aparecem');
  assert.deepEqual([...estado.horariosOferecidos].sort(), oferecidos.map((h) => `${DIA} ${h}`).sort());
  assert.deepEqual(chamadas.map((c) => [c.ferramenta, c.modo]), [['consultar_horarios', 'le-a-agenda-real']]);
  assert.equal(chamadas[0]!.aviso, AVISO_SEM_SONDAGEM, 'a clínica é avisada de que a conferência com a franquia não roda no teste');
});

test('(c) o agendar simulado só aceita horário que a consulta devolveu; marca "no papel" e nada vai à franquia', async () => {
  prepararMundo();
  const { chamar, estado, chamadas } = ferramentas();
  const efeitos = await dentro(async () => {
    const horarios = horariosDe(await chamar('consultar_horarios', { data: DIA }));
    const hora = horarios[0]!;
    const escolhido = `${DIA} ${hora}`;

    const sem = await chamar('agendar_consulta', { idClient: 5, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.match(sem, /RECUSADO: idClient inválido/, 'sem cadastro não marca');

    const cad = await chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: escolhido });
    assert.match(cad, /^Cadastrado\. idClient/, cad);
    const idClient = estado.idClient!;

    const inventado = await chamar('agendar_consulta', { idClient, data: DIA, hora: '16:45', diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.match(inventado, /RECUSADO: esse horário não saiu de consultar_horarios/, 'horário inventado é recusado');
    const ocupado = await chamar('agendar_consulta', { idClient, data: DIA, hora: '08:00', diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.match(ocupado, /RECUSADO/, 'horário ocupado na franquia é recusado');
    const semDia = await chamar('agendar_consulta', { idClient, data: DIA, hora, formaPagamento: 'na_clinica' });
    assert.doesNotMatch(semDia, /^Consulta marcada/, 'a trava do dia confirmado da produção vale aqui');

    const ok = await chamar('agendar_consulta', { idClient, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.match(ok, /^Consulta marcada para/);
    assert.deepEqual(estado.marcada, { data: DIA, hora });
    assert.ok(passos.some((p) => /Consulta marcada para .* \(simulada\)/.test(p.title)), 'o passo "marcada (simulada)" fica no rastro');

    const outra = horarios[1]!;
    const rem = await chamar('remarcar_consulta', { data: DIA, hora: outra });
    assert.match(rem, /^Consulta remarcada/);
    const pergunta = await chamar('cancelar_consulta', { confirmado: false });
    assert.match(pergunta, /AINDA NÃO CANCELEI/);
    const cancel = await chamar('cancelar_consulta', { confirmado: true });
    assert.match(cancel, /cancelada\./);
    assert.equal(estado.marcada, null);
    return contextoDaSimulacao()!.efeitos.map((e) => e.acao);
  });
  assert.deepEqual(franquia.escritas, [], 'createSchedule/cancelSchedule/createClient/confirmSchedule nunca foram chamados');
  assert.deepEqual(efeitos, ['cadastrar_paciente', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta']);
  assert.ok(chamadas.filter((c) => c.ferramenta !== 'consultar_horarios').every((c) => c.modo === 'simulada'));
  assert.equal(franquia.leituras.filter((l) => l.startsWith('busca de paciente')).length, 0, 'buscar_paciente simulado nunca procura na franquia');
});

test('(c) buscar_paciente de teste não traz o cadastro de uma pessoa de verdade, nem pelo nome completo', async () => {
  prepararMundo();
  const { chamar } = ferramentas();
  const r = await dentro(() => chamar('buscar_paciente', { nome: 'Maria de Verdade', telefone: '63999990000' }));
  assert.match(r, /Nenhum cadastro encontrado/);
  assert.deepEqual(franquia.leituras, [], 'nem a busca saiu');
  const so = await dentro(() => chamar('buscar_paciente', { nome: 'Maria' }));
  assert.match(so, /RECUSADO/);
});

test('(c) as ferramentas de cartão (etiqueta, etapa) rodam o código de produção sobre o cartão de mentira: só anotam', async () => {
  prepararMundo();
  const { chamar } = ferramentas();
  // pausar_ia/aplicar_tag/mover_etapa vivem em `buildTools` (tools.ts); aqui o que se prova é o cartão: nenhuma rede, nada na franquia
  const efeitos = await efeitosDe(async () => {
    const k = createKommoClient({ kommoSubdomain: 'x', kommoAccessToken: 't' } as never) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    await k.addTag!(CARTAO.leadId, ['IA']);
    await k.moveStage!(CARTAO.leadId, 1, 2);
    await k.createTask!({ text: 'x' });
    await k.addLeadNote!(CARTAO.leadId, 'nota');
    void chamar;
  });
  assert.deepEqual(efeitos.map((e) => e.acao), ['addTag', 'moveStage', 'createTask', 'addLeadNote']);
  assert.deepEqual([saiuPorFetch, saiuPorHttp, franquia.escritas], [[], [], []]);
});

// ── (a) paridade ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const falas = (...t: string[]) => t.map((content, i) => ({ role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant', content }));

/** Um «grafo» de mentira que apenas anota como foi montado e devolve a decisão pedida. */
function grafoDeMentira(decisao: string, vistos: Array<{ recorder: unknown; unit: Unit; leadId: unknown; opcoes: OpcoesDoGrafo; dentroDaSimulacao: boolean; thread?: unknown; entrada?: unknown }>) {
  return async (rec: unknown, unit: Unit, leadId: unknown, opcoes: OpcoesDoGrafo = {}) => {
    const visto = { recorder: rec, unit, leadId, opcoes, dentroDaSimulacao: emSimulacao() } as (typeof vistos)[number];
    vistos.push(visto);
    return {
      invoke: async (entrada: unknown, cfg: { configurable: { thread_id: string }; recursionLimit: number }) => {
        visto.thread = cfg.configurable.thread_id;
        visto.entrada = entrada;
        registrarEfeitoBloqueado('kommo', 'addTag');
        return { decision: decisao };
      },
    } as never;
  };
}

test('lote ligado com os prazos do grafo curtos (35 s, 20 s, 55 s) FALHA FECHADO, sem montar o grafo nem gastar: o turno cairia no plano B e o lote seria pago à toa', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const r = await rodarSimulacaoDaClinica(unidade, falas('Oi'), { lote: true }, { construirGrafo: grafoDeMentira('Oi!', vistos) as never, agora: () => Date.now() });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error, 'lote_sem_prazo');
    assert.match(String(r.message), /AGENT_NODE_TIMEOUT_MS/);
  }
  assert.equal(vistos.length, 0);
  // sem lote (a página, o padrão) o turno roda como sempre
  const normal = await rodarSimulacaoDaClinica(unidade, falas('Oi'), { lote: false }, { construirGrafo: grafoDeMentira('Oi!', vistos) as never, agora: () => Date.now() });
  assert.equal(normal.ok, true);
  assert.equal(vistos.length, 1);
});

test('(a) paridade: o turno monta o grafo de PRODUÇÃO com o ambiente da simulação — memória própria, cartão de teste, dentro da simulação', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const r = (await rodarSimulacaoDaClinica(unidade, falas('Oi, quero marcar'), {}, { construirGrafo: grafoDeMentira('Claro! Qual dia fica bom para você?', vistos) as never, agora: () => Date.now() })) as ResultadoDaSimulacao;
  assert.equal(r.ok, true);
  assert.equal(vistos.length, 1);
  const v = vistos[0]!;
  assert.equal(v.dentroDaSimulacao, true, 'o grafo é montado DENTRO do contexto da simulação');
  assert.ok(v.opcoes.simulacao, 'o grafo recebe o ambiente da simulação (único ponto de troca)');
  assert.ok(v.opcoes.simulacao!.checkpointer instanceof MemorySaver, 'checkpointer em memória, nunca o Postgres do atendimento');
  assert.match(String(v.thread), /^simulacao:doutor-hernia-araguaina:/, 'thread com namespace da simulação');
  assert.ok(Number(v.leadId) >= 2_000_000_000, 'cartão de teste acima de qualquer id do Kommo');
  assert.equal(r.reply, 'Claro! Qual dia fica bom para você?');
  assert.deepEqual(r.simulacao.efeitosBarrados, [{ via: 'kommo', acao: 'addTag' }]);
  assert.equal(r.meta.base, 'vivo');
});

test('(a) paridade: a mesma ferramenta de produção é a que roda — o ambiente troca só o que toca o mundo', async () => {
  prepararMundo();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  esquecerSessoes();
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), {}, { construirGrafo: grafoDeMentira('Oi!', vistos) as never, agora: () => Date.now() });
  const sim = vistos[0]!.opcoes.simulacao!;
  const original = buildAgendaTools({ unit: unidade, recorder, estado: { consultou: false }, semSondagem: true, semGravar: true });
  const nomes = original.map((t) => [t.name, t.description]);
  const trocadas = await dentro(async () => sim.simularFerramentas(buildAgendaTools({ unit: unidade, recorder, estado: { consultou: false }, semSondagem: true, semGravar: true })));
  assert.deepEqual(trocadas.map((t) => [t.name, t.description]), nomes, 'mesmos nomes, mesmas descrições (o que o modelo enxerga não muda)');
});

test('(a) paridade: o turno NÃO passa pelo laço do playground (`rodarTesteDaSofia`)', () => {
  const dir = new URL('.', import.meta.url);
  for (const arq of readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    const fonte = readFileSync(new URL(arq, dir), 'utf8');
    assert.doesNotMatch(fonte, /^import [^;]*playground\.controller/m, `${arq} não importa o laço antigo`);
    assert.doesNotMatch(fonte, /rodarTesteDaSofia\(/, `${arq} não chama o laço antigo`);
  }
  assert.match(readFileSync(new URL('turno.ts', dir), 'utf8'), /construirGrafo: typeof buildAgentGraph/);
});

test('(a) a conversa continua entre os turnos pela sessão (a página reenvia o texto; o servidor reconhece)', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const deps = { construirGrafo: grafoDeMentira('Qual seu nome completo?', vistos) as never, agora: () => Date.now() };
  const t1 = (await rodarSimulacaoDaClinica(unidade, falas('Oi'), {}, deps)) as ResultadoDaSimulacao;
  assert.equal(t1.simulacao.continuouDaSessao, false);
  const t2 = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'Qual seu nome completo?', 'Maria Souza'), {}, deps)) as ResultadoDaSimulacao;
  assert.equal(t2.simulacao.continuouDaSessao, true, 'achou a sessão pelo que já respondeu');
  assert.equal(vistos[1]!.thread, vistos[0]!.thread, 'mesma thread, mesmo checkpointer');
  assert.equal(vistos[1]!.leadId, vistos[0]!.leadId, 'mesmo cartão de teste');
  assert.equal(vistos[1]!.opcoes.simulacao!.checkpointer, vistos[0]!.opcoes.simulacao!.checkpointer);
  assert.equal((vistos[1]!.entrada as { messages: unknown[] }).messages.length, 1, 'na sessão só a fala nova entra no grafo');
  // conversa editada (outra unidade, outra fala): sessão nova
  // repetir o MESMO turno (a sessão já foi usada e avançou): o histórico é reencenado, nunca a thread com a fala duplicada
  const t3 = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'Qual seu nome completo?', 'Outro texto'), {}, deps)) as ResultadoDaSimulacao;
  assert.equal(t3.simulacao.continuouDaSessao, false, 'a sessão é consumida pelo turno que a usou');
  const t4 = (await rodarSimulacaoDaClinica(unidade, falas('Tchau', 'Qual seu nome completo?', 'x'), {}, deps)) as ResultadoDaSimulacao;
  assert.equal(t4.simulacao.continuouDaSessao, false);
  assert.notEqual(chaveDaConversa('a', falas('x')), chaveDaConversa('b', falas('x')), 'a unidade entra na chave');
  assert.equal((vistos[3]!.entrada as { messages: unknown[] }).messages.length, 3, 'sem sessão o histórico é reencenado');
});

test('turno: histórico que não termina na fala do paciente é recusado; falha do grafo vira {ok:false} e não lança', async () => {
  esquecerSessoes();
  const r1 = await rodarSimulacaoDaClinica(unidade, [{ role: 'assistant', content: 'oi' }]);
  assert.deepEqual(r1, { ok: false, status: 400, error: 'sem_fala_do_paciente' });
  const r2 = await rodarSimulacaoDaClinica(unidade, falas('Oi'), {}, { construirGrafo: (async () => { throw new Error('sem crédito'); }) as never, agora: () => Date.now() });
  assert.equal(r2.ok, false);
  assert.equal((r2 as { status: number }).status, 500);
});

test('(a) entrega: o mesmo pós-processamento do webhook — sem travessão, botões, bastidor, emoji, áudio só como espelho', () => {
  const u = { slug: 'doutor-hernia-timbo', voiceReplyEnabled: true };
  const e = entregaDaResposta('Tenho terça às 14h — ou quarta às 9h. Qual prefere?\n[[botoes: Terça 14h | Quarta 9h]]', u, { pacienteMandouAudio: false });
  assert.doesNotMatch(e.texto, /—/, 'sem travessão');
  assert.doesNotMatch(e.texto, /\[\[botoes/, 'a linha dos botões sai do texto');
  assert.deepEqual(e.botoes, ['Terça 14h', 'Quarta 9h']);
  assert.equal(e.audio.pacienteMandouAudio, false);
  assert.equal(e.audio.iriaEmAudio, false, 'paciente escreveu: a resposta não vai em áudio');
  assert.equal(e.naoSairia, null);

  const emoji = entregaDaResposta('👍', u);
  assert.equal(emoji.naoSairia?.motivo, 'so-emoji-ou-pontuacao');
  assert.equal(emoji.texto, '');

  const curto = entregaDaResposta('Claro, posso te ajudar com isso agora.', u, { pacienteMandouAudio: true });
  assert.equal(curto.audio.unidadeFalaEmAudio, true);
  assert.equal(curto.audio.textoServeParaAudio, true);
  assert.equal(curto.audio.iriaEmAudio, curto.botoesSairiam === false, 'áudio quando o paciente mandou áudio, o texto serve e não há botões');
  const link = entregaDaResposta('Segue o link https://exemplo.com/pix para pagar', u, { pacienteMandouAudio: true });
  assert.equal(link.audio.textoServeParaAudio, false, 'link não vira áudio');
  assert.equal(link.audio.iriaEmAudio, false);
  assert.ok(link.audio.motivo);
  const semVoz = entregaDaResposta('Claro, posso te ajudar com isso agora.', { slug: 'doutor-hernia-timbo', voiceReplyEnabled: false }, { pacienteMandouAudio: true });
  assert.equal(semVoz.audio.unidadeFalaEmAudio, false);
  assert.equal(semVoz.audio.iriaEmAudio, false);
});

test('passos: reescritas e etapa saem do rastro do grafo', () => {
  const rastro = [
    { kind: 'DECISION', title: '🧭 etapa: AGENDADO (marcou consulta)', payload: { etapa: 'AGENDADO' } },
    { kind: 'DECISION', title: '🛡 Resposta reescrita (bastidor)', payload: { original: 'aguarde, vou usar a ferramenta', final: 'Um instante!' } },
    { kind: 'TOOL_RESULT', title: 'consultar_horarios 2026-12-10: 4 confirmado(s)' },
  ];
  assert.deepEqual(etapaDosPassos(rastro), { etapa: 'AGENDADO', motivo: 'marcou consulta' });
  const re = reescritasDosPassos(rastro);
  assert.equal(re.length, 1);
  assert.equal(re[0]!.antes, 'aguarde, vou usar a ferramenta');
  assert.equal(re[0]!.depois, 'Um instante!');
  assert.equal(etapaDosPassos([]), null);
});

// ── a chave e o handler ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('chave `simulador-fiel`: nasce DESLIGADA; liga por unidade (env) e escolhe o simulador no lugar do teste antigo', async () => {
  const antes = process.env.SIMULADOR_FIEL_SLUGS;
  _semearParaTeste([]);
  try {
    delete process.env.SIMULADOR_FIEL_SLUGS;
    assert.equal(simuladorFielLigadoPara(SLUG), false, 'sem a chave nada muda: o teste antigo segue');
    process.env.SIMULADOR_FIEL_SLUGS = SLUG;
    assert.equal(simuladorFielLigadoPara(SLUG), true);
    assert.equal(simuladorFielLigadoPara('doutor-hernia-timbo'), false, 'só a unidade da lista');
    // com a chave, o runner é o simulador: a recusa específica dele aparece (o teste antigo não a produz)
    const ligado = await rodarConformeAChave(unidade, [{ role: 'assistant', content: 'oi' }], {});
    assert.deepEqual(ligado, { ok: false, status: 400, error: 'sem_fala_do_paciente' });
  } finally {
    if (antes === undefined) delete process.env.SIMULADOR_FIEL_SLUGS;
    else process.env.SIMULADOR_FIEL_SLUGS = antes;
  }
});

test('handler: o limite do dia, o código da unidade e a trava de prompt seguem; a resposta traz o passo a passo do simulador', async () => {
  const antesUnit = (prisma as unknown as { unit: unknown }).unit;
  const antesEnv = process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS;
  process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS = SLUG;
  zerarConversasDeTeste();
  Object.defineProperty(prisma, 'unit', {
    value: { findUnique: async () => ({ id: 'u1', slug: SLUG, isActive: true, pausaCodigo: '482913', name: 'Araguaína', spineTimezone: TZ }) },
    configurable: true,
  });
  try {
    const entrega = entregaDaResposta('Posso te ajudar. Qual dia?\n[[botoes: Seg | Ter]]', { slug: SLUG, voiceReplyEnabled: false });
    const handler = criarConversaHandler((async (_u: unknown, _m: unknown, opts: { aoMontarPrompt?: (p: string) => void }) => {
      opts.aoMontarPrompt?.('Você é a Sofia, atendente da clínica. '.repeat(10) + 'SEU NOME: Sofia.');
      return {
      ok: true,
      reply: entrega.texto,
      actions: [],
      timeline: [],
      meta: { base: 'vivo', model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: 0.01 },
      simulacao: {
        entrega,
        etapa: { etapa: 'CONVERSANDO', motivo: 'primeiro contato' },
        ferramentas: [{ ferramenta: 'consultar_horarios', argumentos: { data: DIA }, resultado: 'x', modo: 'le-a-agenda-real' }],
        reescritas: [],
        efeitosBarrados: [],
        continuouDaSessao: false,
        custoUsd: 0.01,
        chamadasAoModelo: 2,
        acoes: ['Consultou a agenda de verdade da unidade (só leitura)'],
      },
    };
    }) as never);
    const out: { status: number; body?: any } = { status: 200 };
    const res = { status(c: number) { out.status = c; return this; }, json(b: unknown) { out.body = b; return this; } };
    const chamar = (corpo: unknown) => handler({ params: { slug: SLUG }, ip: '10.0.0.9', method: 'POST', query: {}, body: corpo } as never, res as never);
    await chamar({ codigo: '482913', messages: [{ role: 'user', content: 'Oi, quero marcar' }] });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.deepEqual(out.body.acoes, ['Consultou a agenda de verdade da unidade (só leitura)']);
    assert.deepEqual(out.body.simulacao.entrega.botoes, ['Seg', 'Ter']);
    assert.equal(out.body.simulacao.etapa.etapa, 'CONVERSANDO');
    assert.equal(out.body.simulacao.ferramentas[0].modo, 'le-a-agenda-real');
    assert.equal(typeof out.body.restantes, 'number');
    await chamar({ codigo: '000000', messages: [{ role: 'user', content: 'Oi' }] });
    assert.equal(out.status, 403, 'o código errado da unidade segue barrando');
  } finally {
    Object.defineProperty(prisma, 'unit', { value: antesUnit, configurable: true });
    if (antesEnv === undefined) delete process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS;
    else process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS = antesEnv;
    zerarConversasDeTeste();
  }
});


// ── o que o review achou ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('o circuito do provedor (compartilhado com o atendimento) não é aberto nem fechado por um teste', async () => {
  resetarCircuitos();
  await dentro(async () => {
    abrirCircuito('anthropic');
    for (let i = 0; i < 10; i++) assert.equal(registrarFalha('openai'), false);
    assert.equal(circuitoAberto('anthropic'), false);
    assert.equal(circuitoAberto('openai'), false);
  });
  // fora da simulação segue valendo; e o teste não fecha um circuito que o atendimento abriu
  abrirCircuito('google');
  await dentro(async () => registrarSucesso('google'));
  assert.equal(circuitoAberto('google'), true);
  registrarSucesso('google');
  assert.equal(circuitoAberto('google'), false);
  resetarCircuitos();
});

test('etiquetas, campos e robôs da CONTA vêm do Kommo real: lista vazia não envenena o cache do atendimento', async () => {
  const { real, tocou } = kommoQueEstoura();
  await dentro(async () => {
    const k = criarKommoSimulado(real, CARTAO) as unknown as Record<string, () => Promise<unknown>>;
    await k.listLeadTags!();
    await k.listarCamposDoCartao!();
    await k.listSalesbots!();
  });
  assert.deepEqual(tocou.sort(), ['listLeadTags', 'listSalesbots', 'listarCamposDoCartao']);
});

test('a página recebe o passo a passo SEM o texto interno da Sofia nem o endereço de sistema nenhum', () => {
  const prompt = 'Você é a Sofia. <aprendizados>Responda curto.</aprendizados> SEU NOME: Sofia.';
  const bruto = {
    entrega: { ...entregaDaResposta('oi', { slug: SLUG, voiceReplyEnabled: false }), naoSairia: { motivo: 'bastidor-na-resposta' as const, detalhe: 'repetiu <aprendizados>Responda curto.</aprendizados>' } },
    etapa: null,
    ferramentas: [
      { ferramenta: 'resumir_lead_para_sdr', argumentos: { resumo: 'cole aqui <aprendizados>Responda curto.</aprendizados>' }, resultado: 'x', modo: 'simulada' as const },
      { ferramenta: 'consultar_horarios', argumentos: { data: DIA }, resultado: 'x', modo: 'le-a-agenda-real' as const, aviso: AVISO_SEM_SONDAGEM },
    ],
    reescritas: [{ titulo: '🙈 bastidor <aprendizados>Responda curto.</aprendizados>', antes: 'segue o prompt: <aprendizados>Responda curto.</aprendizados>', depois: 'Um instante!' }],
    efeitosBarrados: [{ via: 'rede', acao: 'POST api.asaas.com/v3/payments' }, { via: 'kommo', acao: 'addTag' }],
    continuouDaSessao: false,
    custoUsd: 0,
    chamadasAoModelo: 1,
    acoes: ['Marcaria a consulta <aprendizados>Responda curto.</aprendizados> (nada foi gravado)', 'Poria uma etiqueta no cartão (nada foi gravado)'],
  };
  const p = simulacaoParaAPagina(bruto, prompt);
  assert.doesNotMatch(JSON.stringify(p), /aprendizados>/, 'título dos passos e ações também passam pela trava de eco');
  assert.equal(p.acoes[1], 'Poria uma etiqueta no cartão (nada foi gravado)', 'o que não ecoa o prompt passa inteiro');
  assert.equal(p.reescritas[0]!.depois, 'Um instante!');
  assert.deepEqual(p.ferramentas[1], { ferramenta: 'consultar_horarios', modo: 'le-a-agenda-real', aviso: AVISO_SEM_SONDAGEM, erro: undefined, argumentos: { data: DIA } });
  assert.deepEqual(p.efeitosBarrados, [{ via: 'rede', acao: 'uma chamada que escreve em sistema externo' }, { via: 'kommo', acao: 'addTag' }]);
  assert.doesNotMatch(JSON.stringify(p), /asaas/);
});

test('turno que falha no meio: o mundo da conversa (cadastro, consulta marcada) continua na repetição', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const bom = { construirGrafo: grafoDeMentira('Qual seu nome completo?', vistos) as never, agora: () => Date.now() };
  const t1 = (await rodarSimulacaoDaClinica(unidade, falas('Oi'), {}, bom)) as ResultadoDaSimulacao;
  assert.equal(t1.ok, true);
  const t2f = await rodarSimulacaoDaClinica(unidade, falas('Oi', 'Qual seu nome completo?', 'Maria Souza'), {}, { construirGrafo: (async () => { throw new Error('modelo caiu'); }) as never, agora: () => Date.now() });
  assert.equal(t2f.ok, false);
  // a página reenvia as mesmas falas
  const t2 = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'Qual seu nome completo?', 'Maria Souza'), {}, bom)) as ResultadoDaSimulacao;
  assert.equal(t2.ok, true);
  assert.equal(vistos.at(-1)!.leadId, vistos[0]!.leadId, 'mesmo cartão de teste');
  assert.equal((vistos.at(-1)!.entrada as { messages: unknown[] }).messages.length, 3, 'a thread da falha não serve: o histórico é reencenado');
  assert.notEqual(vistos.at(-1)!.thread, vistos[0]!.thread);
});

test('a guarda de rede está instalada neste processo (o turno exige)', () => {
  assert.equal(guardaInstalada(), true);
});

// ── a rodada do sênior (#604) ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('sessão por ID: histórico cortado pela página ou resposta trocada pela neutra NÃO perdem a consulta marcada de teste', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const deps = { construirGrafo: grafoDeMentira('Combinado.', vistos) as never, agora: () => Date.now() };
  const id = 'conversa-estavel-0001';
  const t1 = (await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: id }, deps)) as ResultadoDaSimulacao;
  assert.equal(t1.simulacao.continuouDaSessao, false);
  // a página cortou as falas do começo (40) e a resposta do turno 1 virou a neutra: o texto NÃO bate com nada que o servidor guardou
  const cortado = [{ role: 'assistant' as const, content: 'texto neutro que a página guardou' }, { role: 'user' as const, content: 'sim, pode marcar' }];
  const t2 = (await rodarSimulacaoDaClinica(unidade, [{ role: 'user', content: 'x' }, ...cortado], { sessaoId: id }, deps)) as ResultadoDaSimulacao;
  assert.equal(t2.simulacao.continuouDaSessao, true);
  assert.equal(vistos[1]!.thread, vistos[0]!.thread);
  assert.equal(vistos[1]!.leadId, vistos[0]!.leadId);
  // e sem id (página antiga) segue a chave por falas, como antes
  const t3 = (await rodarSimulacaoDaClinica(unidade, [{ role: 'user', content: 'x' }, ...cortado], {}, deps)) as ResultadoDaSimulacao;
  assert.equal(t3.simulacao.continuouDaSessao, false);
  // outro id = outra conversa; mesmo id em outra unidade também
  const t4 = (await rodarSimulacaoDaClinica(unidade, [{ role: 'user', content: 'x' }, ...cortado], { sessaoId: 'outra-conversa-0002' }, deps)) as ResultadoDaSimulacao;
  assert.equal(t4.simulacao.continuouDaSessao, false);
  const t5 = (await rodarSimulacaoDaClinica({ ...unidade, slug: 'outra' } as Unit, [{ role: 'user', content: 'x' }, ...cortado], { sessaoId: id }, deps)) as ResultadoDaSimulacao;
  assert.equal(t5.simulacao.continuouDaSessao, false);
});

test('teto do mês na simulação: só LÊ — estourou é visto, mas nada é pausado, avisado nem gravado', async () => {
  const antesSlugs = process.env.TETO_MENSAL_SLUGS;
  const antesAcao = process.env.TETO_MENSAL_ACAO;
  process.env.TETO_MENSAL_SLUGS = SLUG;
  process.env.TETO_MENSAL_ACAO = 'pausar';
  _semearParaTeste([]);
  const escreveu: string[] = [];
  Object.defineProperty(prisma, '$queryRaw', { value: async () => [{ usd: 100_000 }], configurable: true });
  for (const m of ['unit', 'cardAlert', 'systemLog']) {
    Object.defineProperty(prisma, m, { value: new Proxy({}, { get: (_t, n) => () => { escreveu.push(`${m}.${String(n)}`); throw new Error('ESCREVEU'); } }), configurable: true });
  }
  try {
    const v = await dentro(() => lerTetoMensal({ ...unidade, kommoSubdomain: 'conta-do-teste-teto' } as Unit));
    assert.equal(v.nivel, 'estourou');
    assert.deepEqual(escreveu, []);
  } finally {
    if (antesSlugs === undefined) delete process.env.TETO_MENSAL_SLUGS; else process.env.TETO_MENSAL_SLUGS = antesSlugs;
    if (antesAcao === undefined) delete process.env.TETO_MENSAL_ACAO; else process.env.TETO_MENSAL_ACAO = antesAcao;
  }
});

test('agendar simulado recusa a 2ª consulta e buscar_paciente avisa «já tem consulta», como a produção', async () => {
  prepararMundo();
  const { chamar, estado } = ferramentas();
  await dentro(async () => {
    const horarios = horariosDe(await chamar('consultar_horarios', { data: DIA }));
    const buscaAntes = await chamar('buscar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000' });
    assert.match(buscaAntes, /Nenhum cadastro/);
    await chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: `${DIA} ${horarios[0]}` });
    const idClient = estado.idClient!;
    assert.match(await chamar('buscar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000' }), /Nenhuma consulta futura/);
    await chamar('agendar_consulta', { idClient, data: DIA, hora: horarios[0], diaConfirmado: true, formaPagamento: 'na_clinica' });
    const segunda = await chamar('agendar_consulta', { idClient, data: DIA, hora: horarios[1], diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.match(segunda, /^RECUSADO: este paciente já tem consulta em/);
    assert.match(segunda, /NÃO marque uma segunda/);
    assert.deepEqual(estado.marcada, { data: DIA, hora: horarios[0] }, 'a primeira segue de pé');
    const busca = await chamar('buscar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000' });
    assert.match(busca, /^PARE: .*JÁ TEM consulta marcada/);
    assert.doesNotMatch(busca, /Nenhuma consulta futura/);
  });
});

test('áudio: unidade de áudio protegido com botões NUNCA vira voz (webhook:2157), com ou sem o chat de botões', () => {
  const u = { slug: SLUG_MAGALHAES, voiceReplyEnabled: true };
  const estados = (audio: Estado, botoes: Estado) =>
    _semearParaTeste([
      { slug: SLUG_MAGALHAES, automacao: 'audio-protegido', estado: audio },
      { slug: SLUG_MAGALHAES, automacao: 'chat-botoes', estado: botoes },
    ]);
  try {
    estados('ligado', 'desligado'); // os botões não saem pelo chat, mas a produção já não gera a voz de resposta com botões
    const comBotoes = entregaDaResposta('Entendi.\n[[botoes: Sim | Não]]', u, { pacienteMandouAudio: true });
    assert.equal(comBotoes.botoesSairiam, false);
    assert.equal(comBotoes.audio.iriaEmAudio, false);
    const semBotoes = entregaDaResposta('Entendi.', u, { pacienteMandouAudio: true });
    assert.equal(semBotoes.audio.unidadeFalaEmAudio, true);
    assert.equal(semBotoes.audio.iriaEmAudio, true);
    // a chave do áudio em «seco» ou desligada: só marca no papel, nenhuma voz
    estados('seco', 'desligado');
    assert.equal(entregaDaResposta('Entendi.', u, { pacienteMandouAudio: true }).audio.iriaEmAudio, false);
  } finally {
    _semearParaTeste([]);
  }
});

test('o aviso (WARN) de dentro da simulação não vira linha em system_logs; fora dela segue gravando', async () => {
  let gravou = 0;
  Object.defineProperty(prisma, 'systemLog', { value: { create: async () => { gravou += 1; return {}; } }, configurable: true });
  await dentro(async () => { logger.warn({ unit: 'x' }, 'aviso de dentro do teste'); });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(gravou, 0);
  logger.warn({ unit: 'x' }, 'aviso do atendimento');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(gravou, 1);
});

test('ferramenta que LANÇA erro aparece na lista de ações da simulação', async () => {
  prepararMundo();
  const estado = novoEstadoDoMundo();
  const chamadas: ChamadaDaSimulacao[] = [];
  const tools = simularFerramentas({
    tools: [{ name: 'pausar_ia', func: async () => { throw new Error('Kommo fora do ar'); } } as never],
    unit: unidade,
    recorder,
    estado,
    chamadas,
  });
  await assert.rejects(() => (tools[0] as unknown as { func: (a: unknown) => Promise<string> }).func({ motivo: 'x' }), /Kommo fora do ar/);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0]!.erro, true);
  assert.match(chamadas[0]!.resultado, /ERRO: Kommo fora do ar/);
});

// ── a 2ª rodada do sênior (#604) ──────────────────────────────────────────────────────────────────────────────────────────────

/** Um «grafo» que roda as ferramentas de agenda de produção (com o simulador por cima) segundo um roteiro, como o modelo faria. */
function grafoQueUsaAsFerramentas(roteiro: (chamar: (nome: string, args: Record<string, unknown>) => Promise<string>) => Promise<void>, aoFim?: () => void) {
  return async (rec: TraceRecorder, unit: Unit, _leadId: unknown, opcoes: OpcoesDoGrafo = {}) =>
    ({
      invoke: async () => {
        const tools = opcoes.simulacao!.simularFerramentas(buildAgendaTools({ unit, recorder: rec, estado: { consultou: false }, semSondagem: true, semGravar: true }));
        await roteiro(async (nome, args) => {
          const t = tools.find((x) => x.name === nome)!;
          return (t as unknown as { func: (a: unknown) => Promise<string> }).func({ ...args, leadId: CARTAO.leadId });
        });
        aoFim?.();
        return { decision: 'ok.' };
      },
    }) as never;
}

test('504: o turno que termina DEPOIS de a página desistir é desfeito — a consulta que a clínica não viu não fica no mundo', async () => {
  prepararMundo();
  esquecerSessoes();
  const id = 'prazo-estourou-0001';
  const hist1 = falas('Oi');
  // turno 1 normal: só cadastra o paciente (a clínica vê)
  let horario = '';
  const t1 = await rodarSimulacaoDaClinica(unidade, hist1, { sessaoId: id }, {
    agora: () => Date.now(),
    construirGrafo: grafoQueUsaAsFerramentas(async (chamar) => {
      horario = horariosDe(await chamar('consultar_horarios', { data: DIA }))[0]!;
      await chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: `${DIA} ${horario}` });
    }),
  });
  assert.equal(t1.ok, true);
  // turno 2 passa do prazo: a página recebe 504 (abort) e descarta a fala; o servidor ainda MARCA a consulta antes de terminar
  const abandono = new AbortController();
  const t2 = await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'pode marcar'), { sessaoId: id, sinal: abandono.signal }, {
    agora: () => Date.now(),
    construirGrafo: grafoQueUsaAsFerramentas(async (chamar) => {
      await chamar('agendar_consulta', { idClient: 2_200_000_001, data: DIA, hora: horario, diaConfirmado: true, formaPagamento: 'na_clinica' });
    }, () => abandono.abort()),
  });
  assert.equal(t2.ok, true);
  // turno 3: a página reenvia a MESMA fala (a de 2 nunca foi vista). O mundo é o de antes do turno 2: sem consulta; a thread é reencenada
  let cancelamento = '';
  let busca = '';
  const t3 = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'pode marcar'), { sessaoId: id }, {
    agora: () => Date.now(),
    construirGrafo: grafoQueUsaAsFerramentas(async (chamar) => {
      cancelamento = await chamar('cancelar_consulta', { confirmado: true });
      busca = await chamar('buscar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000' });
    }),
  })) as ResultadoDaSimulacao;
  assert.match(busca, /Confirmado pelo telefone: idClient 2200000001/, 'o cadastro de ANTES (que a clínica viu) segue valendo');
  assert.match(cancelamento, /não tem consulta marcada/, 'a consulta do turno abandonado foi desfeita');
  assert.equal(t3.simulacao.continuouDaSessao, false, 'a thread do turno abandonado não serve: o histórico da página é reencenado');
});

test('o agendar/remarcar simulado marca o turno como «a IA marcou» (a trava AGENDADO só depois de marcar deixa mover a etapa)', async () => {
  prepararMundo();
  const rec = { traceId: 'trace-agendado-1', step: async () => undefined } as unknown as TraceRecorder;
  const estado = novoEstadoDoMundo();
  const tools = simularFerramentas({ tools: buildAgendaTools({ unit: unidade, recorder: rec, estado: { consultou: false }, semSondagem: true, semGravar: true }), unit: unidade, recorder: rec, estado, chamadas: [] });
  const chamar = (n: string, a: Record<string, unknown>) => (tools.find((t) => t.name === n) as unknown as { func: (a: unknown) => Promise<string> }).func({ ...a, leadId: CARTAO.leadId });
  await dentro(async () => {
    const hs = horariosDe(await chamar('consultar_horarios', { data: DIA }));
    assert.equal(await aguardarMarcacaoDaIa('trace-agendado-1', { gracaMs: 1, limiteMs: 1 }), false, 'antes de marcar, não');
    await chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: `${DIA} ${hs[0]}` });
    await chamar('agendar_consulta', { idClient: estado.idClient, data: DIA, hora: hs[0], diaConfirmado: true, formaPagamento: 'na_clinica' });
    assert.equal(await aguardarMarcacaoDaIa('trace-agendado-1', { gracaMs: 1, limiteMs: 1 }), true, 'depois de marcar, sim');
  });
});

test('a página diz o que a ferramenta RESPONDEU: recusada não aparece como feita', async () => {
  prepararMundo();
  const { chamar, chamadas } = ferramentas();
  await dentro(async () => {
    await chamar('remarcar_consulta', { data: DIA, hora: '09:00' }); // sem consulta marcada: a ferramenta recusa
    await chamar('cancelar_consulta', { confirmado: true }); // idem
    await chamar('confirmar_presenca', {});
  });
  assert.deepEqual(chamadas.map((c) => c.efetuada), [false, false, false]);
  const frases = chamadas.map(descreverChamada);
  assert.deepEqual(frases.map((f) => /recusou/.test(f)), [true, true, true]);
  assert.ok(frases.every((f) => !/^(Remarcaria|Cancelaria|Confirmaria)/.test(f)), frases.join(' | '));
  // ferramenta de cartão que recusa (etapa AGENDADO sem consulta) também
  const estado = novoEstadoDoMundo();
  const lista: ChamadaDaSimulacao[] = [];
  const tools = simularFerramentas({ tools: [{ name: 'mover_etapa', func: async () => 'RECUSADO: a etapa AGENDADO só é gravada quando o sistema confirma uma consulta marcada' } as never, { name: 'aplicar_tag', func: async () => 'OK — 1 etiqueta(s) aplicada(s) no lead 1 (3ms).' } as never], unit: unidade, recorder, estado, chamadas: lista });
  await dentro(async () => {
    for (const t of tools) await (t as unknown as { func: (a: unknown) => Promise<string> }).func({});
  });
  assert.deepEqual(lista.map((c) => c.efetuada), [false, true]);
  assert.match(descreverChamada(lista[0]!), /^Tentou mover o cartão de etapa e a ferramenta recusou/);
  assert.match(descreverChamada(lista[1]!), /^Poria uma etiqueta/);
});

test('o corte de sessões (200) tira a MENOS usada, nunca a conversa que está em andamento', async () => {
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const deps = { construirGrafo: grafoDeMentira('ok.', vistos) as never, agora: () => Date.now() };
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: 'a-conversa-ativa-0' }, deps);
  for (let i = 0; i < 205; i++) {
    await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: `outra-conversa-${String(i).padStart(4, '0')}` }, deps);
    // a conversa ativa fala de vez em quando
    if (i % 50 === 49) {
      const r = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'e agora?'), { sessaoId: 'a-conversa-ativa-0' }, deps)) as ResultadoDaSimulacao;
      assert.equal(r.simulacao.continuouDaSessao, true, `a conversa ativa sobreviveu ao corte (i=${i})`);
    }
  }
  const velha = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'x'), { sessaoId: 'outra-conversa-0000' }, deps)) as ResultadoDaSimulacao;
  assert.equal(velha.simulacao.continuouDaSessao, false, 'a menos usada é que saiu');
});

test('Kommo simulado: o que não é MÉTODO do cliente não vira função (toJSON, inspect…)', async () => {
  const comMetodos = criarKommoSimulado(new KommoClient({ subdomain: 'x', accessToken: 't' } as never, {} as never), CARTAO) as unknown as Record<string, unknown>;
  for (const nome of ['propriedadeQueNaoExiste', 'toJSON', 'inspect', 'asymmetricMatch']) assert.equal(comMetodos[nome], undefined, nome);
  assert.equal(typeof comMetodos.updateLeadName, 'function');
});

// ── a 3ª rodada do sênior (#604): o que a página diz que a ferramenta fez ─────────────────────────────────────────────────

/** Para cada ferramenta de cartão de `tools.ts`: um texto de SUCESSO e os textos de falha/recusa que ela devolve à Sofia — copiados do código de produção. */
const CASOS_DO_CARTAO: Record<string, { fez: string[]; naoFez: string[] }> = {
  aplicar_tag: {
    fez: ['OK — vip aplicada(s) no lead 1 (9ms).'],
    naoFez: ['ERRO ao aplicar tag: nenhuma tag fornecida (passe "tag" ou "tags").', 'ERRO ao aplicar tag: Kommo 500', 'RECUSADO: esta etiqueta é de uso do sistema'],
  },
  remover_tag: { fez: ['OK — tag "vip" removida do lead 1 (4ms).'], naoFez: ['ERRO ao remover tag: Kommo 500'] },
  mover_etapa: {
    fez: ['OK — lead 1 movido para etapa 77 (5ms).'],
    naoFez: ['RECUSADO: a etapa AGENDADO só é gravada quando o sistema confirma uma consulta marcada.', 'ERRO ao mover etapa: Kommo 400'],
  },
  pausar_ia: {
    fez: ['OK — IA pausada no lead 1 (6ms). Equipe avisada.'],
    naoFez: ['PAUSA NÃO APLICADA: ainda há horário a oferecer', 'ERRO ao pausar IA: Kommo 500', 'ERRO: sem pausa configurada. Avise a equipe e prossiga sem pausar.'],
  },
  atualizar_titulo_lead: {
    fez: ['OK — título do lead 1 agora é "Maria Souza" (4ms).'],
    naoFez: [
      'NÃO gravei: "oi" não parece um nome de pessoa. Pergunte o nome ao paciente com clareza (ex.: "Como posso te chamar?").',
      'NÃO gravei: não consegui conferir o nome "Maria" agora. Siga a conversa normalmente.',
      'ERRO ao atualizar título: Kommo 500',
    ],
  },
  criar_tarefa: { fez: ['OK — tarefa criada no lead 1 pra 04/12/2026 10:00 (4ms).'], naoFez: ['ERRO ao criar tarefa: Kommo 500'] },
  atribuir_responsavel: { fez: ['OK — lead 1 atribuído ao usuário 9 (4ms).'], naoFez: ['ERRO ao atribuir responsável: Kommo 500'] },
  definir_valor_lead: { fez: ['OK — valor do lead 1 = R$ 250 (4ms).'], naoFez: ['ERRO ao definir valor: Kommo 500'] },
  fechar_lead: { fez: ['OK — lead 1 fechado como perdido (4ms).'], naoFez: ['ERRO ao fechar lead: Kommo 500'] },
  mover_funil: { fez: ['OK — lead 1 movido pro funil 3 (4ms).'], naoFez: ['ERRO ao mover funil: Kommo 500'] },
  resumir_lead_para_sdr: {
    fez: ['OK — resumo postado como nota interna no lead 1 (6 msgs analisadas, 800ms LLM, 900ms total).'],
    naoFez: ['Sem histórico de mensagens pra resumir (lead 1).', 'ERRO: resumo cancelado (prazo) antes de gravar a nota do lead 1.', 'ERRO ao resumir lead: modelo fora'],
  },
  marcar_nao_paciente: {
    fez: ['OK — contato marcado como não paciente.', 'PARCIAL — a etiqueta entrou, a etapa não.'],
    naoFez: ['RECUSADO: o paciente já tem consulta marcada.', 'ERRO: unidade ausente — nada foi marcado.', 'ERRO — Kommo 500'],
  },
  registrar_campo: {
    fez: ['OK — "Região da dor" gravado (5ms).'],
    naoFez: ['OK — "Qualificação" é preenchido pelo sistema; não grave este campo.', 'ERRO: campo "xyz" não existe. Campos válidos: Região da dor.', 'ERRO ao gravar "Região da dor": Kommo 500'],
  },
};

test('cada ferramenta do cartão: «feita» só quando ela respondeu «OK —»; erro, recusa e «não gravei» nunca aparecem como feitos', async () => {
  prepararMundo();
  // trava de deriva: uma ferramenta nova em tools.ts sem caso aqui reprova o teste
  const fonte = readFileSync(new URL('../agent/tools.ts', import.meta.url), 'utf8');
  const reais = [...fonte.matchAll(/^\s+name: '([a-z_]+)',$/gm)].map((m) => m[1]!);
  assert.deepEqual([...new Set(reais)].sort(), Object.keys(CASOS_DO_CARTAO).sort(), 'toda ferramenta de cartão de tools.ts tem caso de sucesso e de falha');

  for (const [nome, caso] of Object.entries(CASOS_DO_CARTAO)) {
    for (const [textos, esperado] of [[caso.fez, true], [caso.naoFez, false]] as const) {
      for (const texto of textos) {
        const lista: ChamadaDaSimulacao[] = [];
        const [tool] = simularFerramentas({ tools: [{ name: nome, func: async () => texto } as never], unit: unidade, recorder, estado: novoEstadoDoMundo(), chamadas: lista });
        await dentro(async () => (tool as unknown as { func: (a: unknown) => Promise<string> }).func({}));
        assert.equal(lista[0]!.efetuada, esperado, `${nome}: «${texto.slice(0, 50)}» → efetuada=${esperado}`);
        const frase = descreverChamada(lista[0]!);
        if (esperado) assert.doesNotMatch(frase, /^Tentou |recusou/, `${nome}: ${frase}`);
        else assert.match(frase, /^Tentou .+ e a ferramenta recusou \(nada foi gravado\)$/, `${nome}: ${frase}`);
        assert.doesNotMatch(frase, /^Tentou usar /, `${nome} tem frase própria (não a genérica)`);
      }
    }
  }
});

test('os 3 casos que o sênior mediu: título «NÃO gravei», etiqueta «ERRO ao aplicar» e resumo «Sem histórico» não aparecem como feitos', async () => {
  prepararMundo();
  const lista: ChamadaDaSimulacao[] = [];
  const respostas: Record<string, string> = {
    atualizar_titulo_lead: 'NÃO gravei: "oi" não parece um nome de pessoa.',
    aplicar_tag: 'ERRO ao aplicar tag: Kommo 500',
    resumir_lead_para_sdr: 'Sem histórico de mensagens pra resumir (lead 1).',
  };
  const tools = simularFerramentas({ tools: Object.entries(respostas).map(([name, r]) => ({ name, func: async () => r }) as never), unit: unidade, recorder, estado: novoEstadoDoMundo(), chamadas: lista });
  await dentro(async () => {
    for (const t of tools) await (t as unknown as { func: (a: unknown) => Promise<string> }).func({});
  });
  const frases = lista.map(descreverChamada);
  assert.ok(frases.every((f) => !/^(Trocaria|Poria|Deixaria)/.test(f)), frases.join(' | '));
  assert.deepEqual(lista.map((c) => c.efetuada), [false, false, false]);
});

test('chamadas em PARALELO (como o ToolNode): a escrita de uma não faz a outra, recusada, parecer feita', async () => {
  prepararMundo();
  const { chamar, estado, chamadas } = ferramentas();
  await dentro(async () => {
    const hs = horariosDe(await chamar('consultar_horarios', { data: DIA }));
    // o agendar recusa (sem cadastro, idClient inventado) DEPOIS de um respiro; o cadastro, que ESCREVE (no papel), roda no meio dele
    const original = prisma.unit.findUnique;
    let primeira = true;
    Object.defineProperty(prisma, 'unit', {
      value: { findUnique: async (...a: unknown[]) => { if (primeira) { primeira = false; await new Promise((r) => setTimeout(r, 30)); } return (original as (...x: unknown[]) => unknown)(...a); } },
      configurable: true,
    });
    const [agendar, cadastrar] = await Promise.all([
      chamar('agendar_consulta', { idClient: 5, data: DIA, hora: hs[0]!, diaConfirmado: true, formaPagamento: 'na_clinica' }),
      chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: `${DIA} ${hs[0]}` }),
    ]);
    assert.match(agendar, /^RECUSADO/);
    assert.match(cadastrar, /^Cadastrado\./);
    void estado;
  });
  const por = Object.fromEntries(chamadas.filter((c) => c.efetuada !== undefined).map((c) => [c.ferramenta, c.efetuada]));
  assert.deepEqual(por, { agendar_consulta: false, cadastrar_paciente: true });
  assert.equal(descreverChamada(chamadas.find((c) => c.ferramenta === 'agendar_consulta')!), 'Tentou marcar a consulta e a ferramenta recusou (nada foi gravado)');
});

test('o sinal de abandono (504) vai ao grafo: o turno abandonado para de gastar o modelo', async () => {
  prepararMundo();
  esquecerSessoes();
  let visto: { signal?: AbortSignal } | undefined;
  const abandono = new AbortController();
  const deps = {
    agora: () => Date.now(),
    construirGrafo: (async () => ({ invoke: async (_e: unknown, cfg: { signal?: AbortSignal }) => { visto = cfg; return { decision: 'ok.' }; } })) as never,
  };
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sinal: abandono.signal }, deps);
  assert.equal(visto?.signal, abandono.signal);
  // sem sinal (chamada da página sem prazo, ou teste), a config não ganha a chave
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), {}, deps);
  assert.equal('signal' in (visto as object), false);
});

test('1ª fala com um id que já tem sessão (outra aba, fala reenviada) NÃO troca a sessão guardada', async () => {
  prepararMundo();
  esquecerSessoes();
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const deps = { construirGrafo: grafoDeMentira('Combinado.', vistos) as never, agora: () => Date.now() };
  const id = 'duas-abas-mesmo-id-01';
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: id }, deps); // a aba A começa
  // a aba B (mesmo id, copiado) manda uma 1ª fala: roda numa sessão própria e descartável
  const b = (await rodarSimulacaoDaClinica(unidade, falas('Olá, outra conversa'), { sessaoId: id }, deps)) as ResultadoDaSimulacao;
  assert.equal(b.simulacao.continuouDaSessao, false);
  assert.notEqual(vistos[1]!.leadId, vistos[0]!.leadId, 'a aba B não usa o cartão da A');
  // a aba A segue: continua a SUA thread e o SEU cartão
  const a2 = (await rodarSimulacaoDaClinica(unidade, falas('Oi', 'Combinado.', 'e agora?'), { sessaoId: id }, deps)) as ResultadoDaSimulacao;
  assert.equal(a2.simulacao.continuouDaSessao, true);
  assert.equal(vistos[2]!.thread, vistos[0]!.thread);
  assert.equal(vistos[2]!.leadId, vistos[0]!.leadId);
});

test('o turno de verdade passa o host da franquia da unidade à guarda: o POST …/search dela sai, o dos outros servidores não', async () => {
  prepararMundo();
  esquecerSessoes();
  const comFranquia = { ...unidade, spineBaseUrl: 'https://Franquia.Example/' } as unknown as Unit;
  let kommo: unknown;
  let daFranquia: unknown = 'não rodou';
  const grafo = (async () => ({
    invoke: async () => {
      https.request({ hostname: 'franquia.example', method: 'POST', path: '/api/clients/search' });
      daFranquia = 'saiu';
      try {
        https.request({ hostname: 'doutorhernia.kommo.com', method: 'POST', path: '/api/v4/leads/search' });
      } catch (e) {
        kommo = e;
      }
      return { decision: 'ok.' };
    },
  })) as never;
  const r = await rodarSimulacaoDaClinica(comFranquia, falas('Oi'), {}, { construirGrafo: grafo, agora: () => Date.now() });
  assert.equal(r.ok, true);
  assert.equal(daFranquia, 'saiu');
  assert.ok(kommo instanceof ToqueNoMundoReal, 'POST …/search no Kommo é recusado');
  assert.deepEqual(saiuPorHttp, ['POST franquia.example/api/clients/search']);
  // unidade sem URL da franquia: nenhum POST …/search passa (falha fechada)
  saiuPorHttp.length = 0;
  daFranquia = 'não rodou';
  const semUrl = (await rodarSimulacaoDaClinica({ ...unidade, spineBaseUrl: null } as unknown as Unit, falas('Oi'), {}, { construirGrafo: (async () => ({ invoke: async () => { try { https.request({ hostname: 'franquia.example', method: 'POST', path: '/api/clients/search' }); } catch { daFranquia = 'barrado'; } return { decision: 'ok.' }; } })) as never, agora: () => Date.now() })) as ResultadoDaSimulacao;
  assert.equal(semUrl.ok, true);
  assert.equal(daFranquia, 'barrado');
  assert.deepEqual(saiuPorHttp, []);
});

test('504 com a ferramenta AINDA rodando: o que ela grava depois do prazo não chega ao mundo da sessão', async () => {
  prepararMundo();
  esquecerSessoes();
  const id = 'prazo-ferramenta-viva-01';
  let horarios: string[] = [];
  // turno 1 (a clínica vê): cadastra e marca a 1ª hora
  const t1 = await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: id }, {
    agora: () => Date.now(),
    construirGrafo: grafoQueUsaAsFerramentas(async (chamar) => {
      horarios = horariosDe(await chamar('consultar_horarios', { data: DIA }));
      await chamar('cadastrar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000', horarioEscolhido: `${DIA} ${horarios[0]}` });
      await chamar('agendar_consulta', { idClient: 2_200_000_001, data: DIA, hora: horarios[0]!, diaConfirmado: true, formaPagamento: 'na_clinica' });
    }),
  });
  assert.equal(t1.ok, true);
  // turno 2: «remarcar» está esperando a franquia (a grade) quando a página desiste; o LangGraph larga o turno e o grafo lança
  const abandono = new AbortController();
  let solta!: () => void;
  const portao = new Promise<void>((r) => { solta = r; });
  const grade = spine.searchSchedules as (...a: unknown[]) => Promise<unknown>;
  spine.searchSchedules = async (...a: unknown[]) => { await portao; return grade(...a); };
  let atrasada: Promise<string> | undefined;
  try {
  const t2 = await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'remarca pra outra hora'), { sessaoId: id, sinal: abandono.signal }, {
    agora: () => Date.now(),
    construirGrafo: (async (rec: TraceRecorder, unit: Unit, _l: unknown, opcoes: OpcoesDoGrafo = {}) => ({
      invoke: async (_e: unknown, cfg: { signal?: AbortSignal }) => {
        const tools = opcoes.simulacao!.simularFerramentas(buildAgendaTools({ unit, recorder: rec, estado: { consultou: false }, semSondagem: true, semGravar: true }));
        const remarcar = tools.find((t) => t.name === 'remarcar_consulta')! as unknown as { func: (a: unknown) => Promise<string> };
        atrasada = remarcar.func({ data: DIA, hora: horarios[1]!, leadId: CARTAO.leadId });
        abandono.abort();
        if (cfg.signal?.aborted) throw new Error('Abort'); // o que o LangGraph faz: larga o turno sem esperar a ferramenta
        return { decision: 'ok.' };
      },
    })) as never,
  });
  assert.deepEqual(t2, { ok: false, status: 504, error: 'turno_abandonado' });
  // só AGORA a franquia responde: a ferramenta termina e «remarca» (no papel) depois de o turno ter sido desfeito
  solta();
  assert.match(await atrasada!, /^Consulta remarcada/);
  // turno 3: a página reenvia a fala. O mundo é o de ANTES do turno 2: a consulta continua na 1ª hora
  let busca = '';
  await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'remarca pra outra hora'), { sessaoId: id }, {
    agora: () => Date.now(),
    construirGrafo: grafoQueUsaAsFerramentas(async (chamar) => {
      busca = await chamar('buscar_paciente', { nome: 'Fulana de Tal', telefone: '63999990000' });
    }),
  });
  assert.ok(busca.includes(horarios[0]!), `a consulta segue às ${horarios[0]}: ${busca}`);
  assert.ok(!busca.includes(horarios[1]!), `o remarcar atrasado não valeu: ${busca}`);
  } finally {
    solta();
    spine.searchSchedules = grade;
  }
});

test('turno abortado sem que a ferramenta tenha gravado nada: resultado «abandonado», não falha do simulador', async () => {
  prepararMundo();
  esquecerSessoes();
  const abandono = new AbortController();
  const deps = {
    agora: () => Date.now(),
    construirGrafo: (async () => ({
      invoke: async (_e: unknown, cfg: { signal?: AbortSignal }) => {
        abandono.abort();
        if (cfg.signal?.aborted) throw new Error('Abort');
        return { decision: 'ok.' };
      },
    })) as never,
  };
  const r = await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sinal: abandono.signal }, deps);
  assert.deepEqual(r, { ok: false, status: 504, error: 'turno_abandonado' });
});

test('título que já estava igual: a página não diz que o nome «seria trocado»', () => {
  const frase = descreverChamada({ ferramenta: 'atualizar_titulo_lead', argumentos: {}, resultado: 'OK — título já está como "Maria" (sem alteração, 4ms).', modo: 'simulada', efetuada: true });
  assert.equal(frase, 'O nome do cartão já estava assim (não havia o que trocar)');
});

test('dois turnos ao mesmo tempo na mesma sessão: o 2º é recusado (não se sobrescrevem); depois do 1º terminar, a conversa segue', async () => {
  prepararMundo();
  esquecerSessoes();
  const id = 'dois-turnos-ao-mesmo-01';
  const vistos: Parameters<typeof grafoDeMentira>[1] = [];
  const normal = { construirGrafo: grafoDeMentira('ok.', vistos) as never, agora: () => Date.now() };
  await rodarSimulacaoDaClinica(unidade, falas('Oi'), { sessaoId: id }, normal);
  let solta!: () => void;
  const portao = new Promise<void>((r) => { solta = r; });
  const lento = { agora: () => Date.now(), construirGrafo: (async () => ({ invoke: async () => { await portao; return { decision: 'ok.' }; } })) as never };
  const primeiro = rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'a'), { sessaoId: id }, lento);
  await new Promise((r) => setTimeout(r, 20));
  const segundo = await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'b'), { sessaoId: id }, normal);
  assert.deepEqual(segundo, { ok: false, status: 409, error: 'conversa_em_andamento' });
  solta();
  assert.equal((await primeiro).ok, true);
  const depois = await rodarSimulacaoDaClinica(unidade, falas('Oi', 'ok.', 'c'), { sessaoId: id }, normal);
  assert.equal(depois.ok, true);
});
