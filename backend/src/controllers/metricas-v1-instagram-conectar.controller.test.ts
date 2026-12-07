/**
 * «Ligar alcance e visualizações» (login do Instagram): só a administradora vê e usa; o `state` é assinado, de uso único e amarrado à conta e a quem pediu; o retorno só segue
 * se o `state` passa (nada é pedido à Meta antes); confere de quem é o Instagram; guarda o token CIFRADO; a renovação mantém vivo; e nenhum token, código ou segredo do app aparece em
 * resposta nem em log. Portas falsas: Chatwoot, banco, leitura do CRM e as duas pontas do Instagram. Nenhum token, id ou segredo real aqui.
 */
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.CHATWOOT_GESTORES = 'ana@dd.com';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const APP_ID = '1234567890123';
const APP_SECRET = 'segredo-do-app-nao-pode-vazar-9f3a';
const TOKEN_CURTO = 'IGAA-token-curto-segredo';
const TOKEN_LONGO = 'IGAA-token-longo-segredo';
const TOKEN_RENOVADO = 'IGAA-token-renovado-segredo';
const TOKEN_CRM = 'IGAA-token-da-caixa-do-crm';
const CODIGO = 'AQC-codigo-de-uso-unico-do-instagram-123';
const IG_DA_CLINICA = 'IGPROF-DA-CLINICA';
const SEGREDOS = [APP_SECRET, TOKEN_CURTO, TOKEN_LONGO, TOKEN_RENOVADO, TOKEN_CRM, CODIGO, IG_DA_CLINICA, 'token-da-conta'];

const PERFIS: Record<string, unknown> = {
  admin: { id: 1, name: 'Suzanne', email: 's@dd.com', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia', email: 'bia@dd.com', accounts: [{ id: 1, role: 'agent' }] },
  ana: { id: 3, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 1, role: 'agent' }] }, // gestora (CHATWOOT_GESTORES), NÃO administradora
  admin2: { id: 4, name: 'Dona da conta 2', email: 'd2@dd.com', accounts: [{ id: 2, role: 'administrator' }] },
};
type Chamada = { url: string; metodo: string; auth: string | undefined; corpo: string };
let chamadas: Chamada[] = [];
let ig: { permissoes: string; userId: string; trocaCodigo: number; trocaLonga: number; renovar: number; insightsComToken: string | null; recusarToken: string | null } = { permissoes: '', userId: '', trocaCodigo: 200, trocaLonga: 200, renovar: 200, insightsComToken: null, recusarToken: null };
const R = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? R(200, PERFIS[headers['access-token']!]) : R(401, {});
  if (u.startsWith('https://api.instagram.com/') || u.startsWith('https://graph.instagram.com/') || u.startsWith('https://www.instagram.com/')) {
    chamadas.push({ url: u, metodo: init?.method ?? 'GET', auth: headers.Authorization, corpo: String(init?.body ?? '') });
    const p = new URL(u).pathname;
    // a Meta recusa (190) um token já em uso (revogado pela clínica, por exemplo)
    if (ig.recusarToken && headers.Authorization === `Bearer ${ig.recusarToken}` && /\/me(\/|$)/.test(p)) return R(400, { error: { code: 190, message: 'x' } });
    if (p === '/oauth/access_token') return ig.trocaCodigo === 200 ? R(200, { data: [{ access_token: TOKEN_CURTO, user_id: 'APP-SCOPED-1', permissions: ig.permissoes }] }) : R(ig.trocaCodigo, { error_message: 'x' });
    if (p === '/access_token') return ig.trocaLonga === 200 ? R(200, { access_token: TOKEN_LONGO, token_type: 'bearer', expires_in: 5_184_000 }) : R(ig.trocaLonga, { error: { code: 190 } });
    if (p === '/refresh_access_token') return ig.renovar === 200 ? R(200, { access_token: TOKEN_RENOVADO, token_type: 'bearer', expires_in: 5_184_000 }) : R(ig.renovar, { error: { code: 190 } });
    if (p.endsWith('/me/insights')) return headers.Authorization === `Bearer ${ig.insightsComToken}` ? R(200, { data: [{ name: 'reach', total_value: { value: 777 } }] }) : R(403, { error: { code: 10, message: 'x' } });
    if (p.endsWith('/me/media')) return R(200, { data: [] });
    if (p.endsWith('/me')) return R(200, { user_id: ig.userId, id: 'APP-SCOPED-1', account_type: 'BUSINESS', followers_count: 1250, follows_count: 310, media_count: 87 });
  }
  return R(200, { payload: [] });
}) as typeof fetch;

const U = await import('../lib/chatwoot-unidades.js');
const { prisma } = await import('../lib/prisma.js');
const { logger } = await import('../lib/logger.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { _esquecerCacheInstagram } = await import('../lib/instagram-graph.js');
const { _usarLeitorDoCrm } = await import('../lib/instagram-credencial.js');
const O = await import('../lib/instagram-oauth.js');
const K = await import('../lib/instagram-conexao.js');
const { instagramConectarHandler, instagramRetornoHandler } = await import('./metricas-v1-instagram-conectar.controller.js');
const { instagramResumoV1Handler } = await import('./metricas-v1-instagram.controller.js');
const { situacaoDoInstagram } = await import('../lib/metricas-v1-instagram-fonte.js');
const { decifrar } = await import('../lib/integracoes/cofre.js');

const PARAU = 'doutor-hernia-parauapebas';
const OUTRA = 'doutor-hernia-contadois';
const cfg = (slug: string, contaId: number | null, sufixo: string, caixa: number) => ({
  ...U.SEMENTE_PARAUAPEBAS, slug, contaId, subdominio: null, prefixoModelos: `${sufixo.toLowerCase()}_`, envSufixo: sufixo, usuarioCelularId: null, gerenteId: null,
  metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, caixas: [{ id: caixa, tipo: 'cloud' as const }],
});
type Un = { id: string; slug: string; name: string; metaWabaId: null; metaAccessToken: null; igUserId: null; igAccessToken: null; isActive?: boolean };
let unidades: Un[] = [];
type Conexao = { unitId: string; instagramId: string; tokenCifrado: string; expiraEm: Date; estado: string; conectadoPor: number | null; conectadoEm: Date; renovadoEm: Date | null; verificada: boolean };
let conexoes: Conexao[] = [];
let nonces: Set<string> = new Set();
let logs: string[] = [];

function semear() {
  const falso = {
    unit: {
      findMany: async (a: any) => unidades.filter((x) => !a.where.slug || a.where.slug.in.includes(x.slug)),
      findUnique: async (a: any) => unidades.find((x) => x.slug === a.where.slug) ?? null,
      count: async (a: any) => unidades.filter((x) => a.where.slug.in.includes(x.slug) && (!a.where.isActive || x.isActive !== false)).length,
    },
    whatsappCostDaily: { findMany: async () => [], findFirst: async () => null, groupBy: async () => [] },
    whatsappTemplateDaily: { findMany: async () => [], groupBy: async () => [] },
    instagramFotoDiaria: { findMany: async () => [], findFirst: async () => null },
    instagramConexao: {
      findUnique: async (a: any) => conexoes.find((c) => c.unitId === a.where.unitId) ?? null,
      findMany: async () => conexoes.filter((c) => c.estado === 'ok'),
      upsert: async (a: any) => {
        const i = conexoes.findIndex((c) => c.unitId === a.where.unitId);
        if (i >= 0) conexoes[i] = { ...conexoes[i]!, ...a.update, conectadoEm: a.update.conectadoEm ?? conexoes[i]!.conectadoEm };
        else conexoes.push({ conectadoEm: new Date(), renovadoEm: null, ...a.create });
      },
      updateMany: async (a: any) => {
        const c = conexoes.find((x) => x.unitId === a.where.unitId && x.tokenCifrado === a.where.tokenCifrado);
        if (c) Object.assign(c, a.data);
        return { count: c ? 1 : 0 };
      },
    },
    instagramOauthUsado: {
      create: async (a: any) => {
        if (nonces.has(a.data.nonce)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        nonces.add(a.data.nonce);
      },
    },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
}

beforeEach(() => {
  process.env.INSTAGRAM_APP_ID = APP_ID;
  process.env.INSTAGRAM_APP_SECRET = APP_SECRET;
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, cfg(OUTRA, 2, 'CONTADOIS', 31)]);
  _esquecerSessoesConferidas();
  _esquecerCacheInstagram();
  _usarLeitorDoCrm({ canaisDaConta: async (conta) => (conta === 1 ? [{ instagramId: IG_DA_CLINICA, token: TOKEN_CRM, expiraEm: new Date(Date.now() + 30 * 86_400_000) }] : []) });
  chamadas = [];
  ig = { permissoes: 'instagram_business_basic,instagram_business_manage_insights', userId: IG_DA_CLINICA, trocaCodigo: 200, trocaLonga: 200, renovar: 200, insightsComToken: TOKEN_LONGO, recusarToken: null };
  unidades = [
    { id: 'u-parau', slug: PARAU, name: 'Parauapebas', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null, isActive: true },
    { id: 'u-dois', slug: OUTRA, name: 'Conta dois', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null, isActive: true },
  ];
  conexoes = [];
  nonces = new Set();
  logs = [];
  for (const nivel of ['info', 'warn', 'error', 'debug'] as const) mock.method(logger, nivel, (...a: unknown[]) => void logs.push(JSON.stringify(a)));
  semear();
});
afterEach(() => {
  mock.restoreAll();
  _usarLeitorDoCrm(undefined);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  delete process.env.INSTAGRAM_APP_ID;
  delete process.env.INSTAGRAM_APP_SECRET;
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, html: '', cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string | Record<string, string>, v?: string) { if (typeof k === 'string') r.cab[k] = v!; else Object.assign(r.cab, k); return r; }, type() { return r; }, send(h: string) { r.html = h; return r; } };
  return r;
}
const pedido = (login: string | null, query: Record<string, string> = {}) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' });
  return { query, method: 'GET', ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const semSegredo = (...partes: unknown[]) => {
  const t = JSON.stringify(partes);
  for (const s of SEGREDOS) assert.equal(t.includes(s), false, `vazou ${s.slice(0, 12)}…`);
};
const origemDoToken = async (): Promise<string | null> => {
  const c = (await situacaoDoInstagram(PARAU, process.env, 'u-parau')).credencial;
  return c.ok ? c.origem : null;
};
const stateDa = (url: string): string => new URL(url).searchParams.get('state')!;
const segredo = (): string => process.env.SESSION_JWT_SECRET!;

async function iniciar(login: string | null = 'admin', query: Record<string, string> = { unidade: PARAU }) {
  const r = resp();
  await instagramConectarHandler(pedido(login, query), asRes(r));
  return r;
}
async function voltar(state: string, code = CODIGO) {
  const r = resp();
  await instagramRetornoHandler(pedido(null, { state, code }), asRes(r));
  return r;
}

// ── começar: só a administradora ─────────────────────────────────────────────────────────────────

test('começar: só a ADMINISTRADORA da conta (gestora, agente comum, sem login, conta alheia e conta pedida errada são recusados; nenhuma URL é gerada)', async () => {
  for (const [login, query, esperado] of [
    [null, { unidade: PARAU }, 403], ['agente', { unidade: PARAU }, 403], ['ana', { unidade: PARAU }, 403], ['admin2', { unidade: PARAU, conta: '1' }, 403], ['admin2', { conta: '99', unidade: PARAU }, 403],
  ] as const) {
    const r = await iniciar(login, { ...query });
    assert.equal(r.codigo, esperado, `${login}`);
    assert.equal(r.corpo.url, undefined);
  }
  const gestora = await iniciar('ana');
  assert.equal(gestora.corpo.semPermissao, true, 'a gestora vê as métricas mas NÃO liga o alcance');
  // unidade de outra conta e unidade que não existe: 404, nada gerado
  assert.equal((await iniciar('admin', { unidade: OUTRA })).codigo, 404);
  assert.equal((await iniciar('admin', { unidade: 'doutor-hernia-fantasma' })).codigo, 404);
  assert.equal((await iniciar('admin', {})).codigo, 400);
  assert.equal(chamadas.length, 0);
});

test('começar: sem INSTAGRAM_APP_ID/INSTAGRAM_APP_SECRET fica desligado (404) e o resumo diz «indisponível» (o botão nem aparece)', async () => {
  delete process.env.INSTAGRAM_APP_SECRET;
  assert.equal((await iniciar()).codigo, 404);
  const r = resp();
  await instagramResumoV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].conexaoDoAlcance.disponivel, false);
});

test('começar: a URL é a do login do Instagram com as duas permissões, o retorno FIXO, force_reauth e um state assinado amarrado à conta, à unidade e a quem pediu; só o id do app aparece', async () => {
  const r = await iniciar();
  assert.equal(r.codigo, 200);
  const u = new URL(r.corpo.url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://www.instagram.com/oauth/authorize');
  assert.equal(u.searchParams.get('client_id'), APP_ID);
  assert.equal(u.searchParams.get('redirect_uri'), 'https://agente-vps.doutordigitalconsultoria.com/api/v1/instagram/conectar/retorno');
  assert.equal(u.searchParams.get('scope'), 'instagram_business_basic,instagram_business_manage_insights');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('force_reauth'), 'true');
  const estado = O.verificarEstado(stateDa(r.corpo.url), segredo());
  assert.ok(estado);
  assert.deepEqual([estado!.c, estado!.s, estado!.u], [1, PARAU, 1]);
  assert.ok(estado!.e > Date.now() && estado!.e <= Date.now() + 11 * 60_000);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  semSegredo(r.corpo);
  assert.equal(JSON.stringify(r.corpo).includes(APP_ID), true);
});

// ── o state ──────────────────────────────────────────────────────────────────────────────────────

test('state: forjado, alterado, de outro segredo, vencido, com lixo ou faltando = inválido; NADA é pedido à Meta e nada é guardado', async () => {
  const bom = O.assinarEstado({ conta: 1, unidade: PARAU, usuario: 1 }, segredo()).state;
  const [p, a] = bom.split('.') as [string, string];
  const adulterado = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), c: 2, s: OUTRA }), 'utf8').toString('base64url');
  const venceu = O.assinarEstado({ conta: 1, unidade: PARAU, usuario: 1 }, segredo(), Date.now() - 11 * 60_000).state;
  const outroSegredo = O.assinarEstado({ conta: 1, unidade: PARAU, usuario: 1 }, 'outro-segredo-completamente-diferente-do-servidor').state;
  const longe = O.assinarEstado({ conta: 1, unidade: PARAU, usuario: 1 }, segredo(), Date.now() + 3_600_000).state;
  for (const [nome, s] of [['alterado', `${adulterado}.${a}`], ['assinatura trocada', `${p}.${a.split('').reverse().join('')}`], ['vencido', venceu], ['outro segredo', outroSegredo], ['vence tarde demais', longe], ['sem assinatura', p], ['três partes', `${bom}.x`], ['lixo', 'lixo'], ['vazio', '']] as const) {
    const r = await voltar(s);
    assert.equal(r.codigo, 400, nome);
    assert.match(r.html, /Link inválido ou vencido/, nome);
  }
  const semCodigo = resp();
  await instagramRetornoHandler(pedido(null, { state: bom }), asRes(semCodigo));
  assert.equal(semCodigo.codigo, 400);
  assert.equal(chamadas.length, 0, 'state ruim: nenhuma chamada à Meta');
  assert.equal(conexoes.length, 0);
  assert.equal(nonces.size, 0, 'nem o número de uso único é gasto por state ruim');
});

test('state: é de USO ÚNICO — o mesmo retorno chamado duas vezes (code reusado) só vale a primeira; a Meta é consultada uma vez', async () => {
  const state = stateDa((await iniciar()).corpo.url);
  const a = await voltar(state);
  assert.equal(a.codigo, 200);
  const antes = chamadas.length;
  assert.ok(antes >= 3);
  const b = await voltar(state);
  assert.equal(b.codigo, 400);
  assert.match(b.html, /já foi usado/);
  assert.equal(chamadas.length, antes, 'o segundo retorno não chama a Meta');
  assert.equal(conexoes.length, 1);
});

// ── o retorno feliz ──────────────────────────────────────────────────────────────────────────────

test('retorno: troca o código (segredo do app só no corpo do POST), pega o token de 60 dias, confere o dono, guarda CIFRADO e passa a usar esse token — o alcance aparece', async () => {
  const state = stateDa((await iniciar()).corpo.url);
  const r = await voltar(state);
  assert.equal(r.codigo, 200);
  assert.match(r.html, /Instagram conectado/);
  // as 3 chamadas, na ordem
  assert.deepEqual(chamadas.map((c) => `${c.metodo} ${new URL(c.url).pathname}`), ['POST /oauth/access_token', 'GET /access_token', 'GET /v23.0/me']);
  assert.ok(chamadas[0]!.corpo.includes('grant_type=authorization_code') && chamadas[0]!.corpo.includes(encodeURIComponent('https://agente-vps.doutordigitalconsultoria.com/api/v1/instagram/conectar/retorno')), 'o redirect_uri é o fixo');
  assert.equal(chamadas[0]!.url.includes(APP_SECRET), false, 'o segredo do app não vai na URL do POST');
  assert.equal(chamadas[2]!.auth, `Bearer ${TOKEN_LONGO}`);
  // guardado cifrado: o banco nunca vê o token em claro, e abre com a chave do servidor
  assert.equal(conexoes.length, 1);
  const c = conexoes[0]!;
  assert.equal(c.tokenCifrado.includes(TOKEN_LONGO), false);
  assert.equal(decifrar(c.tokenCifrado, segredo()), TOKEN_LONGO);
  assert.deepEqual([c.unitId, c.estado, c.conectadoPor, c.verificada, c.instagramId], ['u-parau', 'ok', 1, true, IG_DA_CLINICA]);
  assert.ok(Math.abs(c.expiraEm.getTime() - (Date.now() + 5_184_000_000)) < 60_000);
  // agora o token em uso é o próprio e os insights respondem
  const s = await situacaoDoInstagram(PARAU, process.env, 'u-parau');
  assert.equal(s.credencial.ok && s.credencial.origem, 'proprio');
  const res = resp();
  await instagramResumoV1Handler(pedido('admin'), asRes(res));
  const u = res.corpo.dados.unidades[0];
  assert.equal(u.insights.estado, 'ok');
  assert.equal(u.insights.metricas.alcance, 777);
  assert.equal(u.codigo, null);
  assert.deepEqual([u.conexaoDoAlcance.origemDoToken, u.conexaoDoAlcance.estado, u.conexaoDoAlcance.podeConectar], ['proprio', 'ok', true]);
  semSegredo(res.corpo, r.html, r.cab);
});

test('NENHUM token, código ou segredo do app em log nem em resposta, em nenhuma etapa (sucesso e falhas)', async () => {
  const state = stateDa((await iniciar()).corpo.url);
  const ok = await voltar(state);
  ig.trocaCodigo = 400;
  const s2 = stateDa((await iniciar()).corpo.url);
  const recusado = await voltar(s2);
  ig.trocaCodigo = 200;
  ig.userId = 'OUTRO';
  const s3 = stateDa((await iniciar()).corpo.url);
  const errado = await voltar(s3);
  semSegredo(ok.html, recusado.html, errado.html, ok.cab, logs);
  assert.ok(logs.length > 0, 'houve log (o teste enxerga o logger)');
});

test('conferência: o Instagram escolhido NÃO é o da caixa do CRM → recusado, nada guardado; sem caixa no CRM (ou sem leitura do CRM) → guarda como «não verificada»', async () => {
  ig.userId = 'OUTRO-INSTAGRAM';
  const errado = await voltar(stateDa((await iniciar()).corpo.url));
  assert.equal(errado.codigo, 400);
  assert.match(errado.html, /não é o Instagram da clínica|Este não é o Instagram/);
  assert.equal(conexoes.length, 0);
  _usarLeitorDoCrm({ canaisDaConta: async () => [] });
  const semCaixa = await voltar(stateDa((await iniciar()).corpo.url));
  assert.equal(semCaixa.codigo, 200);
  assert.equal(conexoes[0]!.verificada, false);
  // o CRM fora do ar na hora de conferir: não grava às cegas
  conexoes = [];
  _usarLeitorDoCrm({ canaisDaConta: async () => { throw new Error('banco do crm fora'); } });
  const fora = await voltar(stateDa((await iniciar()).corpo.url));
  assert.equal(fora.codigo, 503);
  assert.equal(conexoes.length, 0);
});

test('a pessoa não concedeu a permissão de alcance, o código é recusado ou o Instagram está fora: nada guardado e o texto diz o que fazer', async () => {
  ig.permissoes = 'instagram_business_basic';
  const sem = await voltar(stateDa((await iniciar()).corpo.url));
  assert.equal(sem.codigo, 400);
  assert.match(sem.html, /permissão de alcance/);
  ig.permissoes = 'instagram_business_basic,instagram_business_manage_insights';
  ig.trocaCodigo = 400;
  assert.equal((await voltar(stateDa((await iniciar()).corpo.url))).codigo, 400);
  ig.trocaCodigo = 503;
  assert.equal((await voltar(stateDa((await iniciar()).corpo.url))).codigo, 503);
  ig.trocaCodigo = 200;
  ig.trocaLonga = 400;
  assert.equal((await voltar(stateDa((await iniciar()).corpo.url))).codigo, 400);
  assert.equal(conexoes.length, 0);
  const cancelou = resp();
  await instagramRetornoHandler(pedido(null, { error: 'access_denied' }), asRes(cancelou));
  assert.match(cancelou.html, /Conexão cancelada/);
});

test('o state vale para a UNIDADE e a CONTA em que foi emitido: unidade desativada ou que mudou de conta depois = recusado', async () => {
  const state = stateDa((await iniciar()).corpo.url);
  unidades[0]!.isActive = false;
  assert.equal((await voltar(state)).codigo, 400);
  unidades[0]!.isActive = true;
  const outra = O.assinarEstado({ conta: 2, unidade: PARAU, usuario: 1 }, segredo()).state;
  assert.equal((await voltar(outra)).codigo, 400, 'a unidade é da conta 1: um state da conta 2 para ela não vale');
  assert.equal(conexoes.length, 0);
});

// ── usar a conexão ───────────────────────────────────────────────────────────────────────────────

test('sem conexão própria (ou vencida/recusada/ilegível) a API usa o token da caixa do CRM; com ela, o próprio — e a chave do cache muda com o token', async () => {
  const a = await situacaoDoInstagram(PARAU, process.env, 'u-parau');
  assert.equal(a.credencial.ok && a.credencial.origem, 'crm');
  await voltar(stateDa((await iniciar()).corpo.url));
  const b = await situacaoDoInstagram(PARAU, process.env, 'u-parau');
  assert.equal(b.credencial.ok && b.credencial.origem, 'proprio');
  assert.notEqual(a.chaveDoCache, b.chaveDoCache);
  conexoes[0]!.estado = 'reconectar';
  const c = await situacaoDoInstagram(PARAU, process.env, 'u-parau');
  assert.equal(c.credencial.ok && c.credencial.origem, 'crm', 'recusada pela Meta: volta ao do CRM');
  conexoes[0]!.estado = 'ok';
  conexoes[0]!.expiraEm = new Date(Date.now() - 1000);
  assert.equal(await origemDoToken(), 'crm', 'vencida');
  conexoes[0]!.expiraEm = new Date(Date.now() + 86_400_000);
  conexoes[0]!.tokenCifrado = 'v1.lixo.lixo.lixo';
  assert.equal(await origemDoToken(), 'crm', 'chave-mestra trocada / cifra ilegível: cai no CRM, sem 500');
});

test('o resumo mostra o botão só para quem pode: administradora vê (podeConectar), gestora e outros não; o servidor é quem decide (a gestora leva 403 no começar)', async () => {
  const adm = resp();
  await instagramResumoV1Handler(pedido('admin'), asRes(adm));
  assert.deepEqual([adm.corpo.dados.unidades[0].conexaoDoAlcance.disponivel, adm.corpo.dados.unidades[0].conexaoDoAlcance.podeConectar, adm.corpo.dados.unidades[0].insights.estado], [true, true, 'sem_permissao']);
  const ges = resp();
  await instagramResumoV1Handler(pedido('ana'), asRes(ges));
  assert.equal(ges.codigo, 200);
  assert.equal(ges.corpo.dados.unidades[0].conexaoDoAlcance.podeConectar, false);
  semSegredo(adm.corpo, ges.corpo);
});

test('a Meta recusa (190) o token PRÓPRIO no uso (resumo e posts): a conexão vira «reconectar», a API volta ao token do CRM na mesma resposta e a tela manda religar no botão', async () => {
  await voltar(stateDa((await iniciar()).corpo.url));
  assert.equal(conexoes[0]!.estado, 'ok');
  ig.recusarToken = TOKEN_LONGO;
  const r = resp();
  await instagramResumoV1Handler(pedido('admin'), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.equal(conexoes[0]!.estado, 'reconectar');
  assert.equal(u.perfil.seguidores, 1250, 'refeito com o token do CRM na mesma resposta');
  assert.deepEqual([u.conexaoDoAlcance.origemDoToken, u.conexaoDoAlcance.estado, u.insights.estado], ['crm', 'reconectar', 'sem_permissao']);
  // posts: mesma reação
  conexoes[0]!.estado = 'ok';
  _esquecerCacheInstagram();
  const { instagramPostsV1Handler } = await import('./metricas-v1-instagram.controller.js');
  const p = resp();
  await instagramPostsV1Handler(pedido('admin'), asRes(p));
  assert.equal(conexoes[0]!.estado, 'reconectar');
  assert.equal(p.corpo.dados.unidades[0].estado, 'ok');
  // outro erro (limite) ou token do CRM NÃO desligam a conexão
  const { reagirAoTokenRecusado } = await import('../lib/metricas-v1-instagram-fonte.js');
  conexoes[0]!.estado = 'ok';
  const propria = await situacaoDoInstagram(PARAU, process.env, 'u-parau');
  assert.equal(await reagirAoTokenRecusado(propria, 'meta_limite'), false);
  assert.equal(conexoes[0]!.estado, 'ok');
  assert.equal(await reagirAoTokenRecusado(propria, 'token_invalido'), true);
  assert.equal(await reagirAoTokenRecusado(await situacaoDoInstagram(PARAU, process.env, 'u-parau'), 'token_invalido'), false, 'agora é o token do CRM: nada a desligar');
  const T = await tela();
  assert.match(T.TEXTO_IG_RECONECTAR_ALCANCE, /precisa ligar de novo/);
  semSegredo(r.corpo, p.corpo, logs);
});

// ── renovação ────────────────────────────────────────────────────────────────────────────────────

test('renovação: renova quando faltam menos de 30 dias e já passou 1 dia; não mexe no que está longe de vencer; a Meta fora adia; a Meta que recusa marca «reconectar»; vencido marca «reconectar»', async () => {
  const { cifrar } = await import('../lib/integracoes/cofre.js');
  const agora = Date.parse('2026-12-02T12:00:00Z');
  const d = (dias: number) => new Date(agora + dias * 86_400_000);
  const linha = (unitId: string, expiraEmDias: number, conectadoHaDias: number) => ({ unitId, tokenCifrado: cifrar(`${TOKEN_LONGO}-${unitId}`, segredo()), expiraEm: d(expiraEmDias), conectadoEm: d(-conectadoHaDias), renovadoEm: null });
  const lista = [linha('perto', 20, 40), linha('longe', 50, 10), linha('recente', 20, 0.2), linha('recusa', 10, 50), linha('rede', 10, 50), linha('ilegivel', 10, 50), linha('vencido', -1, 61)];
  const salvos: Record<string, unknown> = {};
  const marcados: string[] = [];
  const pedidos: string[] = [];
  const portas = {
    listar: async () => lista,
    renovar: async (token: string) => {
      pedidos.push(token);
      if (token.endsWith('recusa')) return { ok: false as const, codigo: 'recusado' as const };
      if (token.endsWith('rede')) return { ok: false as const, codigo: 'meta_indisponivel' as const };
      if (token.endsWith('ilegivel')) return { ok: false as const, codigo: 'resposta_invalida' as const };
      return { ok: true as const, dados: { token: TOKEN_RENOVADO, expiraEmSegundos: 5_184_000 } };
    },
    salvar: async (unitId: string, _lido: string, novo: { tokenCifrado: string; expiraEm: Date; renovadoEm: Date }) => void (salvos[unitId] = novo),
    reconectar: async (unitId: string, _lido: string) => void marcados.push(unitId),
    agora: () => agora,
  };
  const r = await K.renovarConexoes(portas);
  assert.deepEqual(r, { renovadas: 1, adiadas: 2, reconectar: 2, falhas: 2 }, 'resposta que não deu para ler NÃO marca «reconectar»');
  assert.deepEqual(pedidos.sort(), [`${TOKEN_LONGO}-perto`, `${TOKEN_LONGO}-recusa`, `${TOKEN_LONGO}-rede`, `${TOKEN_LONGO}-ilegivel`].sort());
  const s = salvos.perto as { tokenCifrado: string; expiraEm: Date };
  assert.equal(decifrar(s.tokenCifrado, segredo()), TOKEN_RENOVADO);
  assert.equal(s.tokenCifrado.includes(TOKEN_RENOVADO), false);
  assert.equal(s.expiraEm.getTime(), agora + 5_184_000_000);
  assert.deepEqual(marcados.sort(), ['recusa', 'vencido']);
  semSegredo(logs);
});

test('renovação: a chave-mestra trocada (token ilegível) marca «reconectar» em vez de quebrar a passada; parar o worker limpa os dois relógios', async () => {
  const agora = Date.parse('2026-12-02T12:00:00Z');
  const marcados: string[] = [];
  const r = await K.renovarConexoes({
    listar: async () => [{ unitId: 'x', tokenCifrado: 'v1.a.b.c', expiraEm: new Date(agora + 10 * 86_400_000), conectadoEm: new Date(agora - 50 * 86_400_000), renovadoEm: null }],
    renovar: async () => { throw new Error('não era para chamar'); },
    salvar: async () => undefined,
    reconectar: async (u: string) => void marcados.push(u),
    agora: () => agora,
  });
  assert.deepEqual([r.reconectar, marcados], [1, ['x']]);
  K.startInstagramRenovacaoWorker();
  K.stopInstagramRenovacaoWorker();
  K.stopInstagramRenovacaoWorker();
});

test('renovação: só erro de TOKEN (190/102/401) marca «reconectar»; limite de uso e erro passageiro, mesmo com HTTP 400, só adiam; e religar no meio da renovação não é sobrescrito', async () => {
  const caso = async (status: number, corpo: unknown) => {
    const antes = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify(corpo), { status })) as typeof fetch;
    try {
      const r = await O.renovarToken(TOKEN_LONGO);
      return r.ok ? 'ok' : r.codigo;
    } finally {
      globalThis.fetch = antes;
    }
  };
  assert.equal(await caso(400, { error: { code: 190, message: 'x' } }), 'recusado');
  assert.equal(await caso(400, { error: { code: 102 } }), 'recusado');
  assert.equal(await caso(401, {}), 'recusado');
  for (const codigo of [1, 2, 4, 17, 32, 613]) assert.equal(await caso(400, { error: { code: codigo } }), 'meta_indisponivel', `código ${codigo}`);
  assert.equal(await caso(429, {}), 'meta_indisponivel');
  assert.equal(await caso(500, {}), 'meta_indisponivel');
  assert.equal(await caso(400, { error: { code: 100, message: 'Cannot refresh a token younger than 24 hours' } }), 'meta_indisponivel');
  // a corrida: a linha é religada (token novo) enquanto a renovação do token ANTIGO termina; a gravação é condicionada ao token lido
  await voltar(stateDa((await iniciar()).corpo.url));
  const lido = conexoes[0]!.tokenCifrado;
  conexoes[0]!.tokenCifrado = 'v1.token-novo-da-religacao';
  await K.portasReaisDaRenovacao.salvar('u-parau', lido, { tokenCifrado: 'v1.renovado-do-antigo', expiraEm: new Date(), renovadoEm: new Date() });
  await K.portasReaisDaRenovacao.reconectar('u-parau', lido);
  assert.equal(conexoes[0]!.tokenCifrado, 'v1.token-novo-da-religacao', 'o token novo NÃO foi sobrescrito');
  assert.equal(conexoes[0]!.estado, 'ok');
});

test('conta do CRM com 2 unidades ativas: a conferência com a caixa NÃO se aplica (a caixa é da conta): a clínica certa liga o próprio Instagram e a conexão fica «não verificada», com aviso na tela', async () => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, cfg('doutor-hernia-segunda-na-conta-1', null, 'SEGUNDA', 32)]);
  unidades.push({ id: 'u-seg', slug: 'doutor-hernia-segunda-na-conta-1', name: 'Segunda', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null, isActive: true });
  ig.userId = 'INSTAGRAM-DA-SEGUNDA-CLINICA';
  const r = await voltar(stateDa((await iniciar('admin', { unidade: 'doutor-hernia-segunda-na-conta-1' })).corpo.url));
  assert.equal(r.codigo, 200, 'não recusa por não bater com a caixa da conta');
  assert.equal(conexoes[0]!.verificada, false);
  const s = await situacaoDoInstagram('doutor-hernia-segunda-na-conta-1', process.env, 'u-seg');
  assert.equal(s.credencial.ok && s.credencial.origem, 'proprio', 'a conexão própria é por unidade: vale mesmo com a conta tendo várias');
  const res = resp();
  await instagramResumoV1Handler(pedido('admin', { unidade: 'doutor-hernia-segunda-na-conta-1' }), asRes(res));
  assert.equal(res.corpo.dados.unidades[0].conexaoDoAlcance.verificada, false);
});

// ── a tela ───────────────────────────────────────────────────────────────────────────────────────

async function tela() {
  const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');
  const { INSTAGRAM_NA_PAGINA_JS } = await import('../lib/metricas-tela-instagram.js');
  const vm = await import('node:vm');
  const ctx = vm.createContext({ Intl, Date, Math, String, isFinite, isNaN });
  vm.runInContext(METRICAS_NA_PAGINA_JS + '\n' + INSTAGRAM_NA_PAGINA_JS, ctx);
  return ctx as unknown as Record<string, any>;
}

test('tela: o botão só abre o endereço de autorização do Instagram, só faz GET, abre em janela nova sem opener, e os textos mandam a administradora ligar (os outros são avisados)', async () => {
  const T = await tela();
  assert.match(T.TEXTO_IG_SEM_ALCANCE_ADMIN, /Ligar alcance e visualizações/);
  assert.match(T.TEXTO_IG_SEM_ALCANCE_OUTROS, /administradora da conta do CRM/);
  assert.ok(T.TEXTO_IG_SEM_ALCANCE.startsWith('A Meta ainda não liberou alcance e visualizações para o app do CRM.'), 'o texto-base é o mesmo');
  const { paginaDasMetricas } = await import('../lib/metricas-pagina.js');
  const js = [...paginaDasMetricas('https://chatwoot.exemplo.test').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;
  assert.doesNotThrow(() => new Function(js));
  assert.ok(js.includes("indexOf('https://www.instagram.com/oauth/authorize?') === 0"), 'só esse endereço é aberto');
  assert.ok(js.includes('w.opener = null') && js.includes("'noopener'"));
  // a página inteira tem um POST de outra aba (anúncios); o do Instagram só faz GET
  const { INSTAGRAM_NA_PAGINA_JS } = await import('../lib/metricas-tela-instagram.js');
  assert.ok(js.includes("'/api/v1/instagram/conectar?unidade='") && !/method: '(POST|PUT|PATCH|DELETE)'/.test(INSTAGRAM_NA_PAGINA_JS));
  assert.ok(!js.includes('`') && !js.includes('${') && !/\?\.|\?\?/.test(js) && !/\.\.\.[A-Za-z_]/.test(js) && !/innerHTML/.test(js));
  assert.ok(!js.includes('INSTAGRAM_APP') && !js.includes('client_secret'));
  // o botão também aparece onde o Instagram não está lendo (sem caixa no CRM, vencido, conta com várias unidades), mas não na falha passageira da Meta
  assert.ok(js.includes("cx0.disponivel && cx0.podeConectar && !passageira"));
  assert.ok(js.includes('Esta conexão não pôde ser conferida'));
});
