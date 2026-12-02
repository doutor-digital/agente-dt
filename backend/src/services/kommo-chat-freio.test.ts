import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { chatSemSessao, enviarMensagemDeChat, KommoChatIndisponivel, obterTokenDeChat, renovarTokensDeChat, SessaoWebMorta, SessaoWebRecusada } from './kommo-chat.service.js';
import { tentarBotoes } from '../lib/resposta-com-botoes.js';
import { tentarNotaDeVoz } from '../lib/resposta-em-voz.js';
import { enviarCartaoDeChegada } from '../lib/cartao-de-chegada.js';
import { PASSO_SESSAO_MORTA } from '../lib/sessao-web-freio.js';

/**
 * Prova, de ponta a ponta no serviço, o que o PR promete: conta com a sessão web recusada NÃO chama o Kommo (nem gera voz), cai em texto na
 * hora e deixa o passo no rastro. Banco e rede são trocados por falsos: nada vai a produção.
 */

const UNIT = { id: 'u1', slug: 'doutor-hernia-salto', kommoSubdomain: 'teste', kommoAccessToken: 'token-falso', voiceReplyEnabled: true, clinicPhotoDriveUuid: null, clinicPhotoDriveVersion: null, clinicMapUrl: 'https://mapa.invalid/x', clinicAddress: 'Rua Teste 1' } as unknown as Unit;
const MSG = { chatId: 'c', recipientId: 'p', talkId: 1, contactId: 2, accountId: 3, texto: 'oi' };

type Linha = { unitId: string; slug: string; mortaDesde: Date | null; ultimoTesteEm: Date | null; voltouEm: Date | null; ultimoErro: string | null };
let freio: Linha | null;
let chat: { accessToken: string; expiresAt: Date; amojoAccountId: string | null } | null;
let ultimoOkDaSessao: Date | null;
let posts: string[];
let gravouMorta: number;
let respostaDoPost: (url: string) => unknown;

const originais = new Map<string, PropertyDescriptor | undefined>();
function falso(modelo: string, metodos: unknown): void {
  if (!originais.has(modelo)) originais.set(modelo, Object.getOwnPropertyDescriptor(prisma, modelo));
  Object.defineProperty(prisma, modelo, { value: metodos, configurable: true, writable: true });
}

beforeEach(() => {
  freio = null;
  chat = null;
  ultimoOkDaSessao = null;
  posts = [];
  gravouMorta = 0;
  respostaDoPost = () => Promise.reject(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 401, data: '<html>Authorization</html>' } }));
  falso('kommoSessaoWebConta', {
    findUnique: async () => (freio ? { ...freio } : null),
    findMany: async () => (freio?.mortaDesde ? [{ ...freio }] : []),
    updateMany: async (a: { where: Record<string, unknown>; data: Partial<Linha> }) => {
      if (!freio) return { count: 0 };
      if ('mortaDesde' in a.where && a.where.mortaDesde === null && freio.mortaDesde) return { count: 0 };
      if (a.where.mortaDesde && typeof a.where.mortaDesde === 'object' && !freio.mortaDesde) return { count: 0 };
      if ('ultimoTesteEm' in a.where) {
        const w = a.where.ultimoTesteEm as Date | null;
        if ((w?.getTime() ?? null) !== (freio.ultimoTesteEm?.getTime() ?? null)) return { count: 0 };
      }
      Object.assign(freio, a.data);
      return { count: 1 };
    },
    upsert: async (a: { create: Linha; update: Partial<Linha> }) => {
      gravouMorta += 1;
      freio = freio ? Object.assign(freio, a.update) : { ...a.create, voltouEm: null };
      return freio;
    },
  });
  falso('$transaction', async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma) as never);
  falso('kommoWebSession', {
    findUnique: async () => ({ sessionId: 'sid-falso', refreshToken: 'rt-falso', ultimoOk: ultimoOkDaSessao }),
    upsert: async () => ({}),
  });
  falso('kommoChatSession', {
    findUnique: async () => chat,
    upsert: async (a: { create: Record<string, unknown> }) => ({ ...a.create, expiresAt: a.create.expiresAt }),
  });
  mock.method(axios, 'post', async (url: string) => {
    posts.push(url);
    return respostaDoPost(url);
  });
  mock.method(axios, 'get', async () => ({ data: { amojo_id: 'amojo-falso' } }));
});

afterEach(() => {
  mock.restoreAll();
  for (const [modelo, d] of originais) {
    if (d) Object.defineProperty(prisma, modelo, d);
    else delete (prisma as unknown as Record<string, unknown>)[modelo];
  }
  originais.clear();
});

const morta = (teste: Date | null): Linha => ({ unitId: 'u1', slug: UNIT.slug, mortaDesde: new Date('2026-09-16T00:00:00Z'), ultimoTesteEm: teste, voltouEm: null, ultimoErro: 'HTTP 401' });
const passos = () => {
  const lista: Array<{ title: string; kind: string }> = [];
  return { lista, recorder: { traceId: 't', step: async (s: { title: string; kind: string }) => void lista.push(s) } };
};

test('401 da sessão web: a conta vira «morta» e o erro é SessaoWebRecusada', async () => {
  await assert.rejects(() => obterTokenDeChat(UNIT), (e: unknown) => e instanceof SessaoWebRecusada && e.status === 401);
  assert.equal(freio?.mortaDesde instanceof Date, true);
  assert.equal(freio?.ultimoErro, 'HTTP 401');
  assert.equal(posts.length, 1);
});

test('5xx do Kommo NÃO abre o disjuntor (é instabilidade, não sessão morta)', async () => {
  respostaDoPost = () => Promise.reject(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 503, data: 'x' } }));
  await assert.rejects(() => obterTokenDeChat(UNIT), (e: unknown) => e instanceof KommoChatIndisponivel && !(e instanceof SessaoWebRecusada));
  assert.equal(gravouMorta, 0);
  assert.equal(freio, null);
});

test('conta morta e testada há pouco: NÃO chama o Kommo — falha na hora com SessaoWebMorta', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  const t0 = performance.now();
  await assert.rejects(() => enviarMensagemDeChat(UNIT, MSG), (e: unknown) => e instanceof SessaoWebMorta);
  assert.ok(performance.now() - t0 < 500, 'sem espera');
  assert.deepEqual(posts, [], 'nenhuma chamada ao Kommo');
});

test('conta morta há mais de 3 h: um turno re-testa; se ainda recusa, volta a bloquear o resto', async () => {
  freio = morta(new Date(Date.now() - 4 * 3_600_000));
  await assert.rejects(() => obterTokenDeChat(UNIT), (e: unknown) => e instanceof SessaoWebRecusada);
  assert.equal(posts.length, 1, 'o re-teste chamou o Kommo uma vez');
  await assert.rejects(() => obterTokenDeChat(UNIT), (e: unknown) => e instanceof SessaoWebMorta);
  assert.equal(posts.length, 1, 'e o seguinte já não chama');
  assert.equal(freio!.mortaDesde!.toISOString(), '2026-09-16T00:00:00.000Z', 'o «desde» não é zerado pelo re-teste');
});

test('re-teste que dá certo reabre a conta (voltou_em) e o token fica salvo', async () => {
  freio = morta(new Date(Date.now() - 4 * 3_600_000));
  respostaDoPost = async () => ({ data: { response: { chats: { session: { access_token: 'tk-falso', refresh_token: 'r', expired_at: Math.floor(Date.now() / 1000) + 3 * 86_400, user: { name: 'Doutor Digital' } } } } }, headers: {} });
  const r = await obterTokenDeChat(UNIT);
  assert.equal(r.token, 'tk-falso');
  assert.equal(freio!.mortaDesde, null);
  assert.ok(freio!.voltouEm instanceof Date);
});

test('conta morta MAS com token de chat ainda válido: o envio segue normal (o token vale até vencer)', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  chat = { accessToken: 'tk-valido', expiresAt: new Date(Date.now() + 2 * 86_400_000), amojoAccountId: 'a' };
  assert.equal(await chatSemSessao(UNIT), false);
  respostaDoPost = async () => ({ data: [{ id: 'msg-1', delivery_status: 1 }] });
  const r = await enviarMensagemDeChat(UNIT, MSG);
  assert.equal(r.messageId, 'msg-1');
  assert.ok(posts.every((u) => u.includes('amojo')), 'só o amojo foi chamado, nunca a sessão web');
});

test('chatSemSessao: morta e sem token = true; viva = false; morta com token a vencer em 3 min = true', async () => {
  assert.equal(await chatSemSessao(UNIT), false);
  freio = morta(new Date(Date.now() - 30 * 60_000));
  assert.equal(await chatSemSessao(UNIT), true);
  chat = { accessToken: 't', expiresAt: new Date(Date.now() + 3 * 60_000), amojoAccountId: 'a' };
  assert.equal(await chatSemSessao(UNIT), true);
});

test('botões: conta morta → texto na hora, passo «🔌 Sessão web…» no rastro, nada chamado', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  process.env.CHAT_BOTOES_SLUGS = UNIT.slug;
  const { lista, recorder } = passos();
  const r = await tentarBotoes({ unit: UNIT, leadId: 1, reply: 'Quer confirmar?', botoes: ['Sim', 'Não'], chatId: 'c', talkId: '1', contactId: '2', authorId: 'p', accountId: 3, modoWidget: false, recorder: recorder as never });
  assert.equal(r, null);
  assert.deepEqual(lista.map((s) => s.title), [PASSO_SESSAO_MORTA]);
  assert.equal(PASSO_SESSAO_MORTA, '🔌 Sessão web do Kommo morta nesta conta — mandei texto direto');
  assert.deepEqual(posts, []);
});

test('áudio: conta morta → texto na hora, NENHUMA voz gerada e nenhum Drive (o gasto e a espera de antes)', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  const { lista, recorder } = passos();
  const r = await tentarNotaDeVoz({ unit: UNIT, leadId: 1, reply: 'Entendi, vou te ajudar com isso.', audioUrl: 'https://exemplo.invalid/a.ogg', chatId: 'c', talkId: '1', contactId: '2', authorId: 'p', accountId: 3, modoWidget: false, recorder: recorder as never });
  assert.equal(r, null);
  assert.deepEqual(lista.map((s) => s.title), [PASSO_SESSAO_MORTA]);
  assert.deepEqual(posts, [], 'sem TTS (ele passaria por axios.post) e sem Drive');
});

test('cartão de chegada: conta morta → não tenta, deixa o passo e não lança', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  const { lista, recorder } = passos();
  await enviarCartaoDeChegada({ unit: UNIT, leadId: 1, chatId: 'c', talkId: '1', contactId: '2', authorId: 'p', accountId: 3, modoWidget: false, recorder: recorder as never });
  assert.equal(lista.length, 1);
  assert.match(lista[0].title, /^🔌 Sessão web do Kommo morta nesta conta — mandei texto direto/);
  assert.deepEqual(posts, []);
});

test('conta morta com token de chat de 6 h (abaixo da margem de 12 h): usa o token que ainda serve, sem tentar criar outro', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000));
  chat = { accessToken: 'tk-6h', expiresAt: new Date(Date.now() + 6 * 3_600_000), amojoAccountId: 'a' };
  assert.equal(await chatSemSessao(UNIT), false);
  const r = await obterTokenDeChat(UNIT);
  assert.equal(r.token, 'tk-6h');
  assert.deepEqual(posts, []);
});

test('re-teste que leva 401 com token ainda válido em cache: o envio segue com o token do cache e a conta continua morta', async () => {
  freio = morta(new Date(Date.now() - 4 * 3_600_000));
  chat = { accessToken: 'tk-6h', expiresAt: new Date(Date.now() + 6 * 3_600_000), amojoAccountId: 'a' };
  const r = await obterTokenDeChat(UNIT);
  assert.equal(r.token, 'tk-6h');
  assert.equal(posts.length, 1, 'o re-teste chamou o Kommo uma vez');
  assert.ok(freio!.mortaDesde instanceof Date);
});

test('re-teste que não chega ao Kommo (5xx) devolve a vez: o próximo turno testa, não espera 3 h', async () => {
  freio = morta(new Date(Date.now() - 4 * 3_600_000));
  respostaDoPost = () => Promise.reject(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 503, data: 'x' } }));
  await assert.rejects(() => obterTokenDeChat(UNIT), (e: unknown) => e instanceof KommoChatIndisponivel && !(e instanceof SessaoWebRecusada));
  assert.equal(freio!.ultimoTesteEm, null);
  assert.ok(freio!.mortaDesde instanceof Date, '5xx não reabre a conta');
});

test('guardião/prova passam POR CIMA do disjuntor e re-testam também as contas mortas sem voz ligada (senão o vigia nunca fecha)', async () => {
  freio = morta(new Date(Date.now() - 30 * 60_000)); // testada há 30 min: o disjuntor bloquearia
  const p = prisma as unknown as { unit: unknown };
  const antes = p.unit;
  p.unit = { findMany: async (a: { where: { OR: Array<Record<string, unknown>> } }) => {
    assert.ok(a.where.OR.some((c) => JSON.stringify(c) === JSON.stringify({ id: { in: ['u1'] } })), 'a conta morta entra na lista, tenha voz ou não');
    return [{ id: 'u1', slug: UNIT.slug, kommoSubdomain: 'teste', kommoAccessToken: 'x' }];
  } };
  respostaDoPost = async () => ({ data: { response: { chats: { session: { access_token: 'tk-novo', refresh_token: 'r', expired_at: Math.floor(Date.now() / 1000) + 3 * 86_400, user: { name: 'Doutor Digital' } } } } }, headers: {} });
  try {
    const r = await renovarTokensDeChat(48);
    assert.equal(r.renovadas, 1);
    assert.deepEqual(r.falhas, []);
    assert.equal(freio!.mortaDesde, null, 'sessão renovada: a conta volta a viva');
  } finally {
    p.unit = antes;
  }
});

test('áudio, conta VIVA sem token e o Kommo recusa (turno de re-teste): a recusa vem ANTES da voz — nenhuma chamada à OpenAI, nenhum Drive', async () => {
  const chamadasDeRede: string[] = [];
  mock.method(globalThis, 'fetch', async (u: unknown) => (chamadasDeRede.push(String(u)), new Response('{}', { status: 500 })));
  const { lista, recorder } = passos();
  const r = await tentarNotaDeVoz({ unit: UNIT, leadId: 1, reply: 'Entendi, vou te ajudar com isso.', audioUrl: 'https://exemplo.invalid/a.ogg', chatId: 'c', talkId: '1', contactId: '2', authorId: 'p', accountId: 3, modoWidget: false, recorder: recorder as never });
  assert.equal(r, null);
  assert.deepEqual(chamadasDeRede, [], 'sem TTS');
  assert.deepEqual(posts.map((u) => u.includes('/ajax/v1/chats/session')), [true], 'só o pedido do token de chat');
  assert.ok(lista.some((s) => s.kind === 'ERROR' && /^🔊 Áudio falhou/.test(s.title)));
  assert.ok(freio?.mortaDesde instanceof Date, 'e a conta fica morta');
});
