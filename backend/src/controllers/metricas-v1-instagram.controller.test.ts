/**
 * `/api/v1/instagram/*` (P6): a porta (403), o estado «conectar» (sem leitura do CRM, sem caixa, token vencido), o que a Meta devolve (seguidores, posts,
 * alcance — inclusive o 403 código 10 dos insights com o token do CRM), a foto diária (série, variação, worker de um escritor só) e a tela lendo a resposta REAL.
 * Portas falsas: Chatwoot (sessão), banco, leitura do CRM e Graph do Instagram. Nenhum token, id de Instagram ou de conta real aqui.
 */
import { afterEach, beforeEach, test } from 'node:test';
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

const PERFIS: Record<string, unknown> = {
  admin: { id: 1, name: 'Suzanne', email: 's@dd.com', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia', email: 'bia@dd.com', accounts: [{ id: 1, role: 'agent' }] },
  admin2: { id: 4, name: 'Dona da conta 2', email: 'd2@dd.com', accounts: [{ id: 2, role: 'administrator' }] },
};
const TOKEN_IG = 'IGAA-token-do-crm-nao-pode-vazar';
type Chamada = { url: string; auth: string | undefined };
let chamadas: Chamada[] = [];
let grafo: { perfil: unknown; midias: unknown; insights: unknown } = { perfil: null, midias: null, insights: null };
const reposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? reposta(200, PERFIS[headers['access-token']!]) : reposta(401, {});
  if (u.startsWith('https://graph.instagram.com/')) {
    chamadas.push({ url: u, auth: headers.Authorization });
    const caminho = new URL(u).pathname.split('/').slice(2).join('/');
    const g = caminho === 'me' ? grafo.perfil : caminho === 'me/media' ? grafo.midias : caminho === 'me/insights' ? grafo.insights : null;
    const { status, corpo } = (g ?? { status: 500, corpo: {} }) as { status: number; corpo: unknown };
    return reposta(status, corpo);
  }
  return reposta(200, { payload: [] });
}) as typeof fetch;

const U = await import('../lib/chatwoot-unidades.js');
const { prisma } = await import('../lib/prisma.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { _esquecerCacheInstagram } = await import('../lib/instagram-graph.js');
const { _usarLeitorDoCrm } = await import('../lib/instagram-credencial.js');
const H = await import('./metricas-v1-instagram.controller.js');
const { fontesV1Handler } = await import('./metricas-v1.controller.js');
const M = await import('../lib/metricas-v1-instagram.js');
const W = await import('../lib/instagram-foto-worker.js');

const PARAU = 'doutor-hernia-parauapebas';
const OUTRA = 'doutor-hernia-contadois';
const cfg = (slug: string, contaId: number | null, sufixo: string, caixa: number) => ({
  ...U.SEMENTE_PARAUAPEBAS, slug, contaId, subdominio: null, prefixoModelos: `${sufixo.toLowerCase()}_`, envSufixo: sufixo, usuarioCelularId: null, gerenteId: null,
  metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, caixas: [{ id: caixa, tipo: 'cloud' as const }],
});
const unidades = [
  { id: 'u-parau', slug: PARAU, name: 'Parauapebas', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
  { id: 'u-dois', slug: OUTRA, name: 'Conta dois', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
];
type Foto = { unitId: string; date: Date; followers: number | null; follows: number | null; mediaCount: number | null; coletadoEm: Date };
let fotos: Foto[] = [];
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const foto = (unitId: string, d: string, followers: number | null, follows = 10, mediaCount = 5): Foto => ({ unitId, date: dia(d), followers, follows, mediaCount, coletadoEm: new Date('2026-12-02T09:00:00Z') });

function semear() {
  const falso = {
    unit: {
      findMany: async (a: any) => unidades.filter((x) => !a.where.slug || a.where.slug.in.includes(x.slug)),
      count: async (a: any) => unidades.filter((x) => a.where.slug.in.includes(x.slug) && (!a.where.isActive || (x as any).isActive !== false)).length,
    },
    whatsappCostDaily: { findMany: async () => [], findFirst: async () => null, groupBy: async () => [] },
    whatsappTemplateDaily: { findMany: async () => [], groupBy: async () => [] },
    instagramFotoDiaria: {
      findMany: async (a: any) => fotos.filter((f) => f.unitId === a.where.unitId && f.date >= a.where.date.gte && f.date <= a.where.date.lte).sort((p, q) => p.date.getTime() - q.date.getTime()),
      findFirst: async (a: any) => {
        const dele = fotos.filter((f) => f.unitId === a.where.unitId && (!a.where.date?.lt || f.date < a.where.date.lt));
        dele.sort((p, q) => (a.orderBy.date === 'asc' ? 1 : -1) * (p.date.getTime() - q.date.getTime()));
        return dele[0] ?? null;
      },
    },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
}

const PERFIL_OK = { status: 200, corpo: { followers_count: 1250, follows_count: 310, media_count: 87, account_type: 'BUSINESS', id: '17841400000000000' } };
const SEM_PERMISSAO = { status: 403, corpo: { error: { message: 'Application does not have permission for this action', type: 'IGApiException', code: 10 } } };
const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // dia de Belém
const diasAtras = (n: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const midia = (id: string, tipo: string, diasAntes: number, curtidas: number | null, comentarios: number, extra: Record<string, unknown> = {}) => ({
  id, media_type: tipo, media_product_type: 'FEED', timestamp: `${diasAtras(diasAntes)}T15:00:00+0000`, like_count: curtidas ?? undefined, comments_count: comentarios,
  permalink: `https://www.instagram.com/p/${id}/`, media_url: `https://scontent.cdninstagram.com/v/${id}.jpg?oe=${Math.floor((Date.now() + 86_400_000) / 1000).toString(16).toUpperCase()}&x=1`, ...extra,
});

beforeEach(() => {
  U.aplicarConfigs([{ ...U.SEMENTE_PARAUAPEBAS, kapsoPhoneNumberId: null }, cfg(OUTRA, 2, 'CONTADOIS', 31)]);
  _esquecerSessoesConferidas();
  _esquecerCacheInstagram();
  _usarLeitorDoCrm({ canaisDaConta: async (conta) => (conta === 1 ? [{ instagramId: '17841400000000000', token: TOKEN_IG, expiraEm: new Date(Date.now() + 30 * 86_400_000) }] : []) });
  chamadas = [];
  grafo = { perfil: PERFIL_OK, midias: { status: 200, corpo: { data: [] } }, insights: SEM_PERMISSAO };
  fotos = [];
  semear();
});
afterEach(() => {
  _usarLeitorDoCrm(undefined);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const pedido = (login: string | null, query: Record<string, string> = {}) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' });
  return { query, method: 'GET', ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const TODOS = [H.instagramResumoV1Handler, H.instagramPostsV1Handler, H.instagramSerieV1Handler];
const semSegredo = (corpo: unknown) => {
  const t = JSON.stringify(corpo);
  for (const s of [TOKEN_IG, '17841400000000000', 'token-da-conta']) assert.equal(t.includes(s), false, `vazou ${s}`);
};

// ── a porta ──────────────────────────────────────────────────────────────────────────────────────

test('sem login, agente comum e conta alheia: 403 e nenhum dado, nos três endpoints; a Meta nem é consultada', async () => {
  for (const h of TODOS) {
    const sem = resp();
    await h(pedido(null), asRes(sem));
    assert.equal(sem.codigo, 403);
    assert.equal(sem.corpo.dados, undefined);
    const comum = resp();
    await h(pedido('agente'), asRes(comum));
    assert.equal(comum.codigo, 403);
    assert.equal(comum.corpo.semPermissao, true);
    assert.equal(JSON.stringify(comum.corpo).includes('Parauapebas'), false);
    const alheia = resp();
    await h(pedido('admin2', { conta: '1' }), asRes(alheia));
    assert.equal(alheia.codigo, 403);
    assert.equal(alheia.corpo.dados, undefined);
  }
  assert.equal(chamadas.length, 0);
});

test('unidade de outra conta no pedido: 404; parâmetros ruins: 400', async () => {
  const alheia = resp();
  await H.instagramResumoV1Handler(pedido('admin', { unidade: OUTRA }), asRes(alheia));
  assert.equal(alheia.codigo, 404);
  for (const [h, q] of [[H.instagramPostsV1Handler, { ordenar: 'aleatorio' }], [H.instagramPostsV1Handler, { limite: '0' }], [H.instagramPostsV1Handler, { limite: '51' }], [H.instagramPostsV1Handler, { limite: 'x' }], [H.instagramSerieV1Handler, { granularidade: 'ano' }], [H.instagramResumoV1Handler, { periodo: 'sempre' }]] as const) {
    const r = resp();
    await h(pedido('admin', q), asRes(r));
    assert.equal(r.codigo, 400, JSON.stringify(q));
    assert.equal(r.corpo.error, 'parametro_invalido');
  }
});

// ── «conectar» ───────────────────────────────────────────────────────────────────────────────────

test('sem a leitura do CRM ligada no servidor: 200 «conectar» com código fixo, sem erro e sem falar com a Meta', async () => {
  _usarLeitorDoCrm(null);
  for (const h of TODOS) {
    const r = resp();
    await h(pedido('admin'), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.fontes[0].fonte, 'instagram');
    assert.equal(r.corpo.fontes[0].estado, 'conectar');
    assert.equal(r.corpo.dados.unidades[0].estado, 'conectar');
  }
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].codigo, 'leitura_do_crm_desligada');
  assert.equal(r.corpo.dados.unidades[0].perfil, null);
  assert.equal(chamadas.length, 0);
});

test('a clínica não conectou o Instagram no CRM: «conectar» com o código falta_credencial e o motivo diz onde conectar', async () => {
  _usarLeitorDoCrm({ canaisDaConta: async () => [] });
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.codigo, 'falta_credencial');
  assert.equal(u.estado, 'conectar');
  const p = resp();
  await H.instagramPostsV1Handler(pedido('admin'), asRes(p));
  assert.deepEqual([p.corpo.dados.unidades[0].posts, p.corpo.dados.unidades[0].totalNoPeriodo, p.corpo.dados.unidades[0].completo], [null, null, null], 'não conectado: NÃO se sabe quantos posts há (nada de 0 nem «lista completa»)');
  assert.ok(p.corpo.dados.unidades[0].motivo.includes('Configurações → Caixas de entrada → Instagram'));
  const f = M.fonteDoInstagram('falta_credencial', null);
  assert.ok(f.motivo!.includes('Configurações → Caixas de entrada → Instagram'));
  assert.equal(chamadas.length, 0);
});

test('conexão vencida no CRM (expires_at passou): «conectar» token_vencido, sem usar o token; o banco do CRM fora do ar vira erro com código, sem o texto do erro', async () => {
  _usarLeitorDoCrm({ canaisDaConta: async () => [{ instagramId: '1', token: TOKEN_IG, expiraEm: new Date(Date.now() - 1000) }] });
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].codigo, 'token_vencido');
  assert.equal(chamadas.length, 0);
  _usarLeitorDoCrm({ canaisDaConta: async () => { throw new Error('connection refused postgres://u:senha@host'); } });
  const q = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(q));
  assert.equal(q.codigo, 200);
  assert.equal(q.corpo.dados.unidades[0].codigo, 'crm_indisponivel');
  assert.equal(q.corpo.dados.unidades[0].estado, 'erro');
  assert.equal(JSON.stringify(q.corpo).includes('senha'), false);
});

test('variável do banco do CRM malformada: «CRM indisponível» (200), nunca 500 nem exceção; o worker só pula', async () => {
  _usarLeitorDoCrm(undefined);
  const antes = process.env.CHATWOOT_DB_LEITURA_URL;
  process.env.CHATWOOT_DB_LEITURA_URL = 'isto não é uma url';
  try {
    const r = resp();
    await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.dados.unidades[0].codigo, 'crm_indisponivel');
    const s = resp();
    await H.instagramPostsV1Handler(pedido('admin'), asRes(s));
    assert.equal(s.codigo, 200);
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_DB_LEITURA_URL;
    else process.env.CHATWOOT_DB_LEITURA_URL = antes;
  }
});

test('conta do CRM com mais de 1 unidade ATIVA: nenhuma recebe o Instagram (cada uma veria os números da outra); inativa não conta; conta com uma só segue normal', async () => {
  const { situacaoDoInstagram } = await import('../lib/metricas-v1-instagram-fonte.js');
  assert.equal((await situacaoDoInstagram(PARAU)).credencial.ok, true);
  U.aplicarConfigs([{ ...U.SEMENTE_PARAUAPEBAS, kapsoPhoneNumberId: null }, cfg(OUTRA, 2, 'CONTADOIS', 31), cfg('doutor-hernia-segunda-na-conta-1', null, 'SEGUNDA', 32)]);
  unidades.push({ id: 'u-seg', slug: 'doutor-hernia-segunda-na-conta-1', name: 'Segunda', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null });
  try {
    const s = await situacaoDoInstagram(PARAU);
    assert.deepEqual([s.credencial.ok, !s.credencial.ok && s.credencial.codigo], [false, 'conta_com_varias_unidades']);
    const r = resp();
    await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
    assert.equal(r.corpo.dados.unidades[0].codigo, 'conta_com_varias_unidades');
    assert.equal(r.corpo.dados.unidades[0].perfil, null);
    assert.equal(chamadas.length, 0, 'nem a Meta nem o token são tocados');
    assert.ok(r.corpo.fontes[0].motivo !== null);
    // a segunda unidade inativa deixa de contar: volta ao normal
    (unidades[unidades.length - 1] as any).isActive = false;
    assert.equal((await situacaoDoInstagram(PARAU)).credencial.ok, true);
  } finally {
    unidades.pop();
  }
  const { contaDoCrmDaUnidade } = await import('../lib/metricas-v1-instagram-fonte.js');
  assert.equal(contaDoCrmDaUnidade(OUTRA), 2, 'quem tem conta própria resolve a dela');
});

test('credencial do CRM: perto de vencer o cache acompanha o vencimento (lê de novo, não espera 10 min); o cache do Graph tem teto', async () => {
  const { credencialDoInstagram } = await import('../lib/instagram-credencial.js');
  let lidas = 0;
  const agora0 = Date.parse('2026-12-02T12:00:00Z');
  const leitor = { canaisDaConta: async () => { lidas += 1; return [{ instagramId: '1', token: TOKEN_IG, expiraEm: new Date(agora0 + 60_000) }]; } };
  assert.equal((await credencialDoInstagram(1, leitor, () => agora0)).ok, true);
  await credencialDoInstagram(1, leitor, () => agora0 + 30_000);
  assert.equal(lidas, 1, 'dentro da vida do token, o cache vale');
  const depois = await credencialDoInstagram(1, leitor, () => agora0 + 61_000);
  assert.equal(lidas, 2, 'passou do vencimento: lê o banco de novo (o Chatwoot pode ter renovado)');
  assert.equal(depois.ok, false);
  const G = await import('../lib/instagram-graph.js');
  for (let i = 0; i < 700; i++) await G.perfilCacheado(`chave-${i}`, 'x', () => agora0);
  assert.ok(G._tamanhoDoCache() <= 501, `cache com teto (${G._tamanhoDoCache()})`);
});

test('a Meta recusa o token (190): «conectar» token_invalido; limite de uso: erro meta_limite; rede caída: meta_indisponivel', async () => {
  const casos: Array<[number, number, string]> = [[400, 190, 'token_invalido'], [400, 4, 'meta_limite'], [500, 1, 'meta_indisponivel']];
  for (const [status, codigo, esperado] of casos) {
    _esquecerCacheInstagram();
    grafo.perfil = { status, corpo: { error: { code: codigo, message: 'x' } } };
    const r = resp();
    await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
    assert.equal(r.corpo.dados.unidades[0].codigo, esperado, esperado);
  }
});

// ── resumo ───────────────────────────────────────────────────────────────────────────────────────

test('resumo: seguidores/seguindo/posts da Meta; o alcance recusado (403 código 10) vira «sem_permissao» e a fonte fica parcial com o código estável', async () => {
  fotos = [foto('u-parau', diasAtras(10), 1200), foto('u-parau', diasAtras(1), 1240)];
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual(u.perfil, { seguidores: 1250, seguindo: 310, posts: 87, tipoDaConta: 'BUSINESS' });
  assert.equal(u.insights.estado, 'sem_permissao');
  assert.equal(u.insights.metricas, null);
  assert.equal(u.codigo, 'instagram_sem_permissao_insights');
  assert.equal(r.corpo.fontes[0].estado, 'parcial');
  assert.equal(r.corpo.fontes[0].fonte, 'instagram');
  // variação: de ontem-10 (1200, antes do período de 7 dias) até o número de hoje da Meta (1250)
  assert.equal(u.seguidores.variacao.valor, 50);
  assert.equal(u.seguidores.variacao.base, 'foto_anterior', 'a foto de antes do período é de 10 dias atrás: não é «dia anterior»');
  semSegredo(r.corpo);
});

test('resumo: o token vai SÓ no cabeçalho Authorization (nunca na URL) e a Meta é consultada 1 vez por conta enquanto vale o cache', async () => {
  await H.instagramResumoV1Handler(pedido('admin'), asRes(resp()));
  const antes = chamadas.length;
  assert.ok(antes >= 2);
  for (const c of chamadas) {
    assert.equal(c.auth, `Bearer ${TOKEN_IG}`);
    assert.equal(c.url.includes(TOKEN_IG), false);
    assert.equal(c.url.includes('access_token'), false);
  }
  await H.instagramResumoV1Handler(pedido('admin'), asRes(resp()));
  await H.instagramResumoV1Handler(pedido('admin'), asRes(resp()));
  assert.equal(chamadas.length, antes, 'pedido repetido não vira chamada à Meta');
});

test('resumo: quando a Meta libera os insights (outro token), os números aparecem por nome estável e a comparação sai em %', async () => {
  grafo.insights = { status: 200, corpo: { data: [
    { name: 'reach', total_value: { value: 900 } }, { name: 'views', total_value: { value: 4000 } }, { name: 'accounts_engaged', total_value: { value: 60 } },
    { name: 'total_interactions', total_value: { value: 150 } }, { name: 'profile_links_taps', total_value: { value: 12 } },
  ] } };
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin', { periodo: '7d', comparar: 'anterior' }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.insights.estado, 'ok');
  assert.deepEqual(u.insights.metricas, { alcance: 900, visualizacoes: 4000, contasEngajadas: 60, interacoes: 150, cliquesNoPerfil: 12 });
  assert.equal(u.insights.variacaoPct.alcance, 0, 'mesmo valor nos dois períodos = 0%');
  assert.equal(u.codigo, null);
  assert.equal(r.corpo.fontes[0].estado, 'ok');
  assert.ok(r.corpo.avisos.every((a: string) => !a.includes(TOKEN_IG)));
});

// ── posts ────────────────────────────────────────────────────────────────────────────────────────

test('posts: os que mais funcionaram primeiro (curtidas + comentários), só os do período, com tipo, data, link permanente e miniatura com expiraEm', async () => {
  grafo.midias = { status: 200, corpo: { data: [
    midia('aaa', 'IMAGE', 2, 30, 4),
    midia('bbb', 'VIDEO', 3, 100, 20, { thumbnail_url: `https://scontent.cdninstagram.com/v/bbb_t.jpg?oe=${(Math.floor(Date.now() / 1000) + 3600).toString(16)}`, media_product_type: 'REELS' }),
    midia('ccc', 'CAROUSEL_ALBUM', 4, null, 7),
    midia('velho', 'IMAGE', 40, 999, 99),
  ] } };
  const r = resp();
  await H.instagramPostsV1Handler(pedido('admin', { periodo: '15d', limite: '10' }), asRes(r));
  assert.equal(r.codigo, 200);
  const d = r.corpo.dados.unidades[0];
  assert.equal(d.totalNoPeriodo, 3, 'o de 40 dias fica de fora');
  assert.deepEqual(d.posts.map((p: any) => [p.tipo, p.engajamento]), [['video', 120], ['imagem', 34], ['carrossel', 7]]);
  const video = d.posts[0];
  assert.equal(video.formato, 'reels');
  assert.equal(video.link, 'https://www.instagram.com/p/bbb/');
  assert.ok(video.miniatura.url.includes('bbb_t.jpg'), 'vídeo usa a thumbnail_url, não o arquivo do vídeo');
  assert.ok(Date.parse(video.miniatura.expiraEm) > Date.now(), 'expiraEm vem do parâmetro oe');
  assert.equal(d.posts[2].curtidasOcultas, true, 'curtidas escondidas ficam null e só os comentários contam');
  assert.equal(d.posts[2].curtidas, null);
  assert.equal(r.corpo.dados.ordenadoPor, 'engajamento');
  const rec = resp();
  await H.instagramPostsV1Handler(pedido('admin', { periodo: '15d', ordenar: 'recentes', limite: '2' }), asRes(rec));
  assert.deepEqual(rec.corpo.dados.unidades[0].posts.map((p: any) => p.tipo), ['imagem', 'video']);
  semSegredo(r.corpo);
});

test('posts: link e miniatura de fora do Instagram são descartados (a tela nunca recebe endereço que não é da Meta)', () => {
  const base = { id: '1', tipo: 'IMAGE', tipoDoProduto: null, quando: '2026-12-01T10:00:00+0000', curtidas: 1, comentarios: 0 };
  const p = M.postDaApi({ ...base, link: 'javascript:alert(1)', mediaUrl: 'https://evil.example.com/x.jpg', thumbnailUrl: null });
  assert.equal(p.link, null);
  assert.equal(p.miniatura, null);
  assert.equal(M.postDaApi({ ...base, link: 'http://www.instagram.com/p/x/', mediaUrl: 'http://scontent.cdninstagram.com/x.jpg', thumbnailUrl: null }).link, null, 'só https');
  const ok = M.postDaApi({ ...base, link: 'https://www.instagram.com/reel/x/', mediaUrl: 'https://scontent-gru1-1.cdninstagram.com/v/x.jpg?oe=ABCDEF12', thumbnailUrl: null });
  assert.equal(ok.link, 'https://www.instagram.com/reel/x/');
  assert.equal(ok.miniatura?.expiraEm, new Date(parseInt('ABCDEF12', 16) * 1000).toISOString());
  assert.equal(M.miniaturaDoPost({ tipo: 'VIDEO', mediaUrl: 'https://scontent.cdninstagram.com/v.mp4', thumbnailUrl: null }), null, 'vídeo sem thumbnail: sem miniatura (o arquivo do vídeo não é imagem)');
});

test('posts: lista cheia (50) com o mais antigo ainda dentro do período avisa que pode haver mais', async () => {
  grafo.midias = { status: 200, corpo: { data: Array.from({ length: 50 }, (_, i) => midia(`p${i}`, 'IMAGE', 1 + (i % 5), 1, 1)) } };
  const r = resp();
  await H.instagramPostsV1Handler(pedido('admin', { periodo: '15d' }), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].completo, false);
  assert.ok(r.corpo.avisos.some((a: string) => a.includes('50 posts')));
});

// ── série (foto diária) ──────────────────────────────────────────────────────────────────────────

test('série: um ponto por dia; dia sem foto vai null «pendente» (antes da 1ª foto ≠ buraco no meio), nunca zero; sem chamar a Meta', async () => {
  fotos = [foto('u-parau', diasAtras(3), 1200), foto('u-parau', diasAtras(1), 1230), foto('u-parau', hoje, 1250)];
  const r = resp();
  await H.instagramSerieV1Handler(pedido('admin', { periodo: '7d', granularidade: 'dia' }), asRes(r));
  assert.equal(r.codigo, 200);
  const s = r.corpo.dados.unidades[0].serie;
  assert.equal(s.length, 7);
  assert.deepEqual(s.map((p: any) => [p.estado, p.motivo]), [['pendente', 'antes'], ['pendente', 'antes'], ['pendente', 'antes'], ['ok', null], ['pendente', 'sem_foto'], ['ok', null], ['ok', null]]);
  assert.equal(s[0].seguidores, null);
  assert.equal(s[3].seguidores, 1200);
  assert.equal(r.corpo.dados.unidades[0].primeiraFoto, diasAtras(3));
  assert.equal(chamadas.length, 0);
  // por semana: a última foto do balde
  const sem = resp();
  await H.instagramSerieV1Handler(pedido('admin', { periodo: '15d', granularidade: 'semana' }), asRes(sem));
  assert.ok(sem.corpo.dados.unidades[0].serie.some((p: any) => p.estado === 'ok'));
  semSegredo(r.corpo);
});

test('série por semana/mês: balde sem foto compara o ÚLTIMO dia dele com a 1ª foto — um balde que já tinha dia fotografado é «sem_foto», não «antes»', () => {
  const f = (data: string, seguidores: number) => ({ data, seguidores, seguindo: 1, posts: 1 });
  const periodo = { de: '2026-11-23', ate: '2026-12-13' };
  const serie = M.montarSerie([f('2026-12-04', 1200)], periodo, 'semana', '2026-12-02');
  const por = Object.fromEntries(serie.map((p) => [p.data, [p.estado, p.motivo]]));
  assert.deepEqual(por['2026-11-23'], ['pendente', 'antes'], 'semana inteira antes da 1ª foto');
  assert.deepEqual(por['2026-11-30'], ['ok', null]);
  assert.deepEqual(por['2026-12-07'], ['pendente', 'sem_foto']);
  // semana que começa ANTES da 1ª foto mas termina depois dela, sem nenhuma foto: «sem_foto» (a de 02/12 devia existir), não «antes»
  const meio = M.montarSerie([], { de: '2026-11-30', ate: '2026-12-06' }, 'semana', '2026-12-02');
  assert.deepEqual([meio[0]!.estado, meio[0]!.motivo], ['pendente', 'sem_foto']);
  const mes = M.montarSerie([], { de: '2026-11-15', ate: '2026-12-10' }, 'mes', '2026-12-02');
  assert.deepEqual(mes.map((p) => [p.data, p.motivo]), [['2026-11', 'antes'], ['2026-12', 'sem_foto']]);
});

test('variação de seguidores: só com 2 dias distintos; parte do dia anterior ao período, ou da 1ª foto dentro dele; nunca um zero inventado', () => {
  const f = (data: string, seguidores: number) => ({ data, seguidores, seguindo: 1, posts: 1 });
  assert.equal(M.variacaoDeSeguidores({ fotos: [], antes: null, agora: null, periodoDe: '2026-12-01' }), null);
  assert.equal(M.variacaoDeSeguidores({ fotos: [f('2026-12-02', 100)], antes: null, agora: null, periodoDe: '2026-12-01' }), null, 'uma foto só');
  assert.equal(M.variacaoDeSeguidores({ fotos: [], antes: null, agora: { data: '2026-12-02', seguidores: 100 }, periodoDe: '2026-12-01' }), null, 'só o número de hoje, sem base');
  const v = M.variacaoDeSeguidores({ fotos: [f('2026-12-01', 110), f('2026-12-02', 120)], antes: f('2026-11-30', 100), agora: null, periodoDe: '2026-12-01' })!;
  assert.deepEqual([v.valor, v.pct, v.de, v.ate, v.base], [20, 20, '2026-11-30', '2026-12-02', 'dia_anterior']);
  const w = M.variacaoDeSeguidores({ fotos: [f('2026-12-01', 110)], antes: null, agora: { data: '2026-12-02', seguidores: 105 }, periodoDe: '2026-12-01' })!;
  assert.deepEqual([w.valor, w.base], [-5, 'primeira_foto_do_periodo']);
  // a última foto de antes é de 10 dias atrás: a conta vale, mas NÃO se chama de «dia anterior»
  const x = M.variacaoDeSeguidores({ fotos: [f('2026-12-02', 120)], antes: f('2026-11-20', 100), agora: null, periodoDe: '2026-12-01' })!;
  assert.deepEqual([x.valor, x.base, x.de], [20, 'foto_anterior', '2026-11-20']);
});

test('insights: a janela nunca passa de 30 dias nem de agora, e fica alinhada (o cache não muda a cada segundo)', () => {
  const agora = Date.parse('2026-12-02T15:34:56Z');
  const j = M.janelaDosInsights({ de: '2026-10-01', ate: '2026-12-02' }, agora);
  assert.equal(j.recortado, true);
  assert.ok((j.ateSeg - j.desdeSeg) <= 30 * 86_400);
  assert.equal((j.desdeSeg - 10_800) % 86_400, 0, 'a janela começa à meia-noite de BELÉM (03:00 UTC), como os posts');
  assert.equal(j.ateSeg % 3_600, 0);
  assert.ok(j.ateSeg * 1000 <= agora);
  const curta = M.janelaDosInsights({ de: '2026-11-26', ate: '2026-12-02' }, agora);
  assert.equal(curta.recortado, false);
  assert.equal(curta.de, '2026-11-26');
  assert.equal(curta.vazia, false);
  // período antigo continua valendo (a janela de 30 dias é contada do FIM dela): nunca invertida
  const velha = M.janelaDosInsights({ de: '2026-10-01', ate: '2026-10-31' }, agora);
  assert.equal(velha.vazia, false);
  assert.ok(velha.desdeSeg < velha.ateSeg);
  assert.equal(velha.ate, '2026-10-31');
  // o dia que acabou de começar (menos de 1 hora): janela vazia, não se pergunta nada à Meta
  const recem = M.janelaDosInsights({ de: '2026-12-02', ate: '2026-12-02' }, Date.parse('2026-12-02T00:30:00Z'));
  assert.equal(recem.vazia, true);
});

test('sem permissão no PERFIL (não nos insights) tem código próprio (instagram_sem_permissao_basica), nunca «sem alcance — seguidores e posts já aparecem»; e a série não herda o «sem alcance»', async () => {
  grafo.perfil = SEM_PERMISSAO;
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].codigo, 'instagram_sem_permissao_basica');
  _esquecerCacheInstagram();
  grafo.perfil = PERFIL_OK;
  grafo.midias = SEM_PERMISSAO;
  const p = resp();
  await H.instagramPostsV1Handler(pedido('admin'), asRes(p));
  assert.equal(p.corpo.dados.unidades[0].codigo, 'instagram_sem_permissao_basica');
  // com o alcance recusado (cache dos insights), a SÉRIE continua ok: ela é só o banco
  _esquecerCacheInstagram();
  grafo.midias = { status: 200, corpo: { data: [] } };
  await H.instagramResumoV1Handler(pedido('admin'), asRes(resp()));
  const s = resp();
  await H.instagramSerieV1Handler(pedido('admin'), asRes(s));
  assert.equal(s.corpo.dados.unidades[0].codigo, null);
  assert.equal(s.corpo.fontes[0].estado, 'ok');
});

test('resumo: a Meta falhou agora (limite) mas a foto diária continua valendo — a variação sai do que está guardado e o motivo é o da falha, não «não conectado»', async () => {
  fotos = [foto('u-parau', diasAtras(9), 1200), foto('u-parau', diasAtras(1), 1230)];
  grafo.perfil = { status: 429, corpo: { error: { code: 4, message: 'x' } } };
  const r = resp();
  await H.instagramResumoV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.codigo, 'meta_limite');
  assert.equal(u.perfil, null);
  assert.equal(u.seguidores.variacao.valor, 30);
  assert.equal(u.insights.estado, 'indisponivel');
  assert.ok(!JSON.stringify(u).includes('não está conectado'));
});

test('cache: reconectar o Instagram (outro token) começa de novo — o «sem permissão» antigo não gruda por 10 minutos', async () => {
  const a = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(a));
  assert.equal(a.corpo.dados.unidades[0].insights.estado, 'sem_permissao');
  const NOVO = 'IGAA-outro-token-com-alcance';
  _usarLeitorDoCrm({ canaisDaConta: async () => [{ instagramId: '17841400000000000', token: NOVO, expiraEm: null }] });
  grafo.insights = { status: 200, corpo: { data: [{ name: 'reach', total_value: { value: 5 } }] } };
  const b = resp();
  await H.instagramResumoV1Handler(pedido('admin'), asRes(b));
  assert.equal(b.corpo.dados.unidades[0].insights.estado, 'ok');
  assert.ok(chamadas.some((c) => c.auth === `Bearer ${NOVO}`));
  assert.equal(JSON.stringify(b.corpo).includes(NOVO), false);
});

test('/v1/fontes: falha na fonte do Instagram (ex.: tabela da foto diária sem migrar) não derruba as outras fontes — vira «erro» só dela', async () => {
  (prisma.instagramFotoDiaria as any).findFirst = async () => { throw new Error('relation "instagram_foto_diaria" does not exist'); };
  const r = resp();
  await fontesV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.codigo, 200);
  const ig = r.corpo.dados.unidades[0].fontes.find((f: any) => f.fonte === 'instagram');
  assert.deepEqual([ig.estado, ig.codigo], ['erro', 'crm_indisponivel']);
  assert.ok(r.corpo.dados.unidades[0].fontes.some((f: any) => f.fonte === 'whatsapp_custo'));
});

test('foto diária: parar o worker limpa os dois relógios (quem perdeu a liderança não tira foto)', () => {
  W.startInstagramFotoWorker();
  W.stopInstagramFotoWorker();
  W.stopInstagramFotoWorker();
});

// ── /v1/fontes ───────────────────────────────────────────────────────────────────────────────────

test('/v1/fontes: com o token do CRM (cache vazio) já é parcial «sem alcance» e NÃO alterna ok/parcial; sem leitura do CRM, conectar — sem token nem id', async () => {
  const a = resp();
  await fontesV1Handler(pedido('admin'), asRes(a));
  const ig = a.corpo.dados.unidades[0].fontes.find((f: any) => f.fonte === 'instagram');
  assert.deepEqual([ig.estado, ig.codigo], ['parcial', 'instagram_sem_permissao_insights']);
  assert.equal(ig.naApi, true);
  assert.equal(chamadas.length, 0, '/fontes não fala com a Meta');
  await H.instagramResumoV1Handler(pedido('admin'), asRes(resp()));
  const b = resp();
  await fontesV1Handler(pedido('admin'), asRes(b));
  const ig2 = b.corpo.dados.unidades[0].fontes.find((f: any) => f.fonte === 'instagram');
  assert.equal(ig2.estado, 'parcial');
  assert.equal(ig2.codigo, 'instagram_sem_permissao_insights');
  _usarLeitorDoCrm(null);
  const c = resp();
  await fontesV1Handler(pedido('admin'), asRes(c));
  assert.equal(c.corpo.dados.unidades[0].fontes.find((f: any) => f.fonte === 'instagram').codigo, 'leitura_do_crm_desligada');
  semSegredo(a.corpo);
  semSegredo(b.corpo);
});

// ── a foto diária (um escritor só) ───────────────────────────────────────────────────────────────

function portasFalsas(over: Partial<import('../lib/instagram-foto-worker.js').PortasDaFoto> = {}) {
  const gravadas: Array<{ unitId: string; dia: string; seguidores: number | null }> = [];
  const logs: string[] = [];
  const portas: import('../lib/instagram-foto-worker.js').PortasDaFoto = {
    unidades: async () => [{ id: 'u-parau', slug: PARAU }, { id: 'u-dois', slug: OUTRA }],
    jaTemFoto: async (unitId, d) => gravadas.some((g) => g.unitId === unitId && g.dia === d),
    situacao: async (u) => (u.slug === PARAU ? { conta: 1, credencial: { ok: true, token: TOKEN_IG, instagramId: '1', expiraEm: null, origem: 'crm' }, chaveDoCache: 'x' } : { conta: 2, credencial: { ok: false, codigo: 'falta_credencial' }, chaveDoCache: '' }),
    perfil: async (token) => { logs.push(token === TOKEN_IG ? 'chamou com token' : 'token errado'); return { ok: true, dados: { seguidores: 1250, seguindo: 310, posts: 87, tipoDaConta: 'BUSINESS' } }; },
    gravar: async (unitId, d, p) => { gravadas.push({ unitId, dia: d, seguidores: p.seguidores }); },
    agora: () => Date.parse('2026-12-02T15:00:00Z'),
    ...over,
  };
  return { portas, gravadas, logs };
}

test('foto diária: tira 1 foto por unidade conectada por dia (1 chamada à Meta), pula quem não conectou e NÃO repete no mesmo dia', async () => {
  const { portas, gravadas, logs } = portasFalsas();
  const a = await W.tirarFotosDeHoje(portas);
  assert.deepEqual([a.dia, a.tiradas, a.jaTinham, a.puladas], ['2026-12-02', 1, 0, { falta_credencial: 1 }]);
  assert.deepEqual(gravadas, [{ unitId: 'u-parau', dia: '2026-12-02', seguidores: 1250 }]);
  const b = await W.tirarFotosDeHoje(portas);
  assert.deepEqual([b.tiradas, b.jaTinham], [0, 1], 'segunda passada no mesmo dia: nada a gravar');
  assert.equal(logs.length, 1, 'uma chamada à Meta por unidade por dia');
  // no dia seguinte tira de novo
  const c = await W.tirarFotosDeHoje({ ...portas, agora: () => Date.parse('2026-12-03T15:00:00Z') });
  assert.equal(c.tiradas, 1);
  assert.equal(gravadas.length, 2);
});

test('foto diária: Meta falhou ou perfil vazio = nada gravado (nunca uma linha «zerada»); erro de UMA unidade não derruba as outras; leitura do CRM desligada = pulado', async () => {
  const falha = portasFalsas({ perfil: async () => ({ ok: false, codigo: 'token_invalido', metaCodigo: 190 }) });
  const r1 = await W.tirarFotosDeHoje(falha.portas);
  assert.equal(r1.tiradas, 0);
  assert.equal(r1.puladas.meta_token_invalido, 1);
  assert.equal(falha.gravadas.length, 0);
  const vazio = portasFalsas({ perfil: async () => ({ ok: true, dados: { seguidores: null, seguindo: null, posts: null, tipoDaConta: null } }) });
  assert.equal((await W.tirarFotosDeHoje(vazio.portas)).puladas.perfil_vazio, 1);
  assert.equal(vazio.gravadas.length, 0);
  const quebra = portasFalsas({ jaTemFoto: async (id) => { if (id === 'u-parau') throw new Error('banco caiu'); return false; } });
  const r3 = await W.tirarFotosDeHoje(quebra.portas);
  assert.equal(r3.puladas.erro, 1, 'a unidade que quebrou é contada e a próxima segue');
  const desligada = portasFalsas({ situacao: async () => ({ conta: 1, credencial: { ok: false, codigo: 'leitura_do_crm_desligada' }, chaveDoCache: '' }) });
  const r4 = await W.tirarFotosDeHoje(desligada.portas);
  assert.deepEqual([r4.tiradas, r4.puladas.leitura_do_crm_desligada], [0, 2]);
  assert.equal(desligada.logs.length, 0);
});

// ── a tela lendo a resposta REAL ─────────────────────────────────────────────────────────────────

async function tela(): Promise<Record<string, (...a: any[]) => any>> {
  const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');
  const { INSTAGRAM_NA_PAGINA_JS } = await import('../lib/metricas-tela-instagram.js');
  const vm = await import('node:vm');
  const ctx = vm.createContext({ Intl, Date, Math, String, isFinite, isNaN });
  vm.runInContext(METRICAS_NA_PAGINA_JS + '\n' + INSTAGRAM_NA_PAGINA_JS, ctx);
  return ctx as unknown as Record<string, (...a: any[]) => any>;
}
const j = (x: unknown) => JSON.parse(JSON.stringify(x));

test('tela: cada estado do Instagram vira uma frase de gente (conectar no CRM, reconectar, sem alcance), decidida pelo CÓDIGO e sem jargão', async () => {
  const T = await tela();
  const f = (estado: string, codigo: string | null, extra = {}) => T.situacaoDoInstagram!({ fonte: 'instagram', estado, codigo, ...extra });
  const conectar = j(f('conectar', 'falta_credencial'));
  assert.equal(conectar.rotulo, 'Falta ligar');
  assert.ok(conectar.texto.includes('Configurações → Caixas de entrada → Instagram'));
  assert.equal(j(f('conectar', 'token_vencido')).rotulo, 'Reconectar');
  assert.ok(j(f('conectar', 'leitura_do_crm_desligada')).texto.includes('Doutor Digital'));
  const sem = j(f('parcial', 'instagram_sem_permissao_insights'));
  assert.equal(sem.texto, 'A Meta ainda não liberou alcance e visualizações para o app do CRM. Seguidores, posts e curtidas já aparecem aqui.');
  assert.equal(j(f('erro', 'meta_limite')).classe, 'ruim');
  assert.equal(j(f('ok', null, { atualizadoEm: '2026-12-02T12:00:00Z' })).rotulo, 'Funcionando');
  for (const cod of ['falta_credencial', 'token_vencido', 'instagram_sem_permissao_insights', 'crm_indisponivel', 'meta_limite']) {
    const t = j(f('conectar', cod)).texto + j(f('parcial', cod)).texto;
    assert.ok(!/token|insights|endpoint|waba|graph|api/i.test(t), `jargão em ${cod}`);
  }
  // a aba «Situação das fontes» usa a mesma frase para o Instagram
  assert.equal(j(T.situacaoDaFonte!({ fonte: 'instagram', estado: 'conectar', codigo: 'falta_credencial' })).texto, conectar.texto);
});

test('tela: contas do gráfico de seguidores (dia sem foto nunca vira ponto), escala que não começa do zero, variação em palavras e miniatura vencida', async () => {
  const T = await tela();
  fotos = [foto('u-parau', diasAtras(2), 1200), foto('u-parau', hoje, 1250)];
  const r = resp();
  await H.instagramSerieV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  const g = j(T.igSerieDoGrafico!(r.corpo.dados.unidades[0].serie));
  assert.equal(g.comFoto, 2);
  assert.equal(g.temLinha, true);
  assert.deepEqual([g.min, g.max], [1200, 1250]);
  assert.equal(g.antes, 4, 'os dias antes da 1ª foto são hachurados, não pontos');
  assert.equal(j(T.igSerieDoGrafico!(r.corpo.dados.unidades[0].serie.slice(0, 5))).comFoto, 1);
  const um = T.igSerieDoGrafico!([{ estado: 'ok', seguidores: 10, data: '2026-12-01' }]);
  assert.equal(um.temLinha, false, 'uma foto só não faz linha');
  const esc = j(T.igEscala!(1200, 1250));
  assert.ok(esc.piso > 0 && esc.piso <= 1200 && esc.topo >= 1250, 'a escala acompanha o número, não parte do zero');
  assert.equal(esc.marcas.length, 4);
  // o menor valor nunca fica abaixo do piso nem o maior acima do topo (antes, 98..112 empurrava o piso para 100 e o ponto de 98 saía do gráfico)
  for (const [min, max] of [[98, 112], [1200, 1250], [0, 3], [5, 5], [999, 1001], [1, 100000], [47, 48]]) {
    const e = j(T.igEscala!(min, max));
    assert.ok(e.piso <= min && e.topo >= max, `${min}..${max} → ${e.marcas}`);
    assert.deepEqual(e.marcas.map((m: number, i: number, a: number[]) => i === 0 || m > a[i - 1]), [true, true, true, true]);
  }
  assert.equal(T.igVariacaoTxt!(null), 'A variação aparece depois de 2 dias de fotos diárias.');
  assert.equal(T.igVariacaoTxt!({ valor: 12, de: '2026-11-30', base: 'dia_anterior' }), '+12 seguidores desde 30/11');
  assert.equal(T.igVariacaoTxt!({ valor: -3, de: '2026-11-30', base: 'dia_anterior' }), '−3 seguidores desde 30/11');
  assert.equal(T.igMiniaturaViva!({ url: 'https://x', expiraEm: '2026-12-01T00:00:00Z' }, Date.parse('2026-12-02T00:00:00Z')), false);
  assert.equal(T.igMiniaturaViva!({ url: 'https://x', expiraEm: '2026-12-03T00:00:00Z' }, Date.parse('2026-12-02T00:00:00Z')), true);
  assert.equal(T.igMiniaturaViva!(null, 0), false);
});

test('tela: o dia do post é o de Belém (UTC-3) e post sem lista não vira «nenhum post» — diz o motivo', async () => {
  const T = await tela();
  assert.equal(T.igDiaDoPost!('2026-12-01T01:30:00+0000'), '30/11', '22h30 de 30/11 em Belém não pode virar 01/12');
  assert.equal(T.igDiaDoPost!('2026-12-01T15:00:00.000Z'), '01/12');
  assert.equal(T.igDiaDoPost!('lixo'), '');
  assert.match(j(T.situacaoDoInstagram!({ estado: 'conectar', codigo: 'conta_com_varias_unidades' })).texto, /mais de uma clínica/);
  assert.equal(j(T.situacaoDoInstagram!({ estado: 'conectar', codigo: 'instagram_sem_permissao_basica' })).rotulo, 'Reconectar');
  const { INSTAGRAM_NA_PAGINA_JS } = await import('../lib/metricas-tela-instagram.js');
  assert.ok(INSTAGRAM_NA_PAGINA_JS.indexOf('!postsDaUnidade.posts') > 0 && INSTAGRAM_NA_PAGINA_JS.indexOf('!postsDaUnidade.posts') < INSTAGRAM_NA_PAGINA_JS.indexOf('Nenhum post neste período'), 'a lista nula é tratada antes do «Nenhum post neste período»');
});

test('tela: a página inclui a aba Instagram, só LÊ /api/v1/instagram, parseia e não usa sintaxe nova demais nem innerHTML', async () => {
  const { paginaDasMetricas } = await import('../lib/metricas-pagina.js');
  const html = paginaDasMetricas('https://chatwoot.exemplo.test');
  const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!html.includes('__METRICAS_INSTAGRAM_JS__'), 'marcador substituído');
  assert.ok(js.includes("['instagram', 'Instagram']"));
  assert.ok(!js.includes('`') && !js.includes('${') && !/\?\.|\?\?/.test(js) && !/\.\.\.[A-Za-z_]/.test(js) && !/innerHTML|outerHTML|insertAdjacentHTML/.test(js));
  // a ÚNICA escrita da tela inteira é a escolha da conta de anúncios (outra aba); o Instagram só LÊ
  const { INSTAGRAM_NA_PAGINA_JS } = await import('../lib/metricas-tela-instagram.js');
  assert.ok(!/method: '(POST|PUT|PATCH|DELETE)'/.test(INSTAGRAM_NA_PAGINA_JS));
  const caminhos = [...js.matchAll(/'(\/api\/v1\/instagram\/[^']*)'/g)].map((m) => m[1]!.split('?')[0]);
  assert.deepEqual([...new Set(caminhos)].sort(), ['/api/v1/instagram/conectar', '/api/v1/instagram/posts', '/api/v1/instagram/resumo', '/api/v1/instagram/serie']);
  assert.ok(js.includes('noopener noreferrer') && js.includes('no-referrer'), 'link externo sem vazar a origem');
});
