/**
 * `/api/v1/anuncios/*` (P4) com portas falsas (Chatwoot, banco, Graph da Meta):
 *  - só a gestão da conta vê (sem login, agente comum e conta alheia = 403, e nada é lido da Meta nem gravado);
 *  - números na moeda da conta, alcance que nunca soma, moedas que nunca se misturam, dia sem veiculação = zero e dia do futuro não existe;
 *  - plug and play: sem conta definida a tela pede a escolha; a escolha só grava id que o token DA CLÍNICA enxerga; a tabela vale mais que o ambiente;
 *  - nenhum token (nem o id da conta de anúncios, fora da lista de escolha) sai nas respostas, e o token vai só no cabeçalho do Graph.
 */
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

// ── o Graph falso ────────────────────────────────────────────────────────────────────────────────
const TOKEN = 'EAAG-token-secreto-nao-pode-vazar';
const CONTA_ENV = '1111111111';
const CONTA_NOVA = '2222222222';
const CONTA_ALHEIA = '9999999999';
interface ChamadaGraph {
  url: string;
  auth: string | undefined;
}
let graph: ChamadaGraph[] = [];
let insights: Record<string, (u: URL) => { status?: number; corpo: unknown; cab?: Record<string, string> }> = {};
let contasDoToken: Array<Record<string, unknown>> = [];
let tokenRecusado = false;
const dia = (d: string, extra: Record<string, unknown> = {}) => ({ date_start: d, date_stop: d, spend: '10', impressions: '1000', reach: '400', clicks: '20', inline_link_clicks: '12', account_currency: 'BRL', actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '2' }], ...extra });

globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? new Response(JSON.stringify(PERFIS[headers['access-token']!]), { status: 200 }) : new Response('{}', { status: 401 });
  if (u.startsWith('https://graph.facebook.com')) {
    graph.push({ url: u, auth: headers.Authorization });
    const g = new URL(u);
    if (tokenRecusado) return new Response(JSON.stringify({ error: { code: 190, message: 'token vencido' } }), { status: 401 });
    if (g.pathname.endsWith('/me/adaccounts')) return new Response(JSON.stringify({ data: contasDoToken }), { status: 200 });
    if (g.pathname === '/v23.0/' && g.searchParams.get('ids')) {
      const o: Record<string, unknown> = {};
      for (const id of g.searchParams.get('ids')!.split(',')) o[id] = { creative: { thumbnail_url: `https://scontent.xx.fbcdn.net/${id}.jpg?oe=${Math.floor((Date.now() + 5 * 86_400_000) / 1000).toString(16)}` } };
      return new Response(JSON.stringify(o), { status: 200 });
    }
    const m = /\/act_(\d+)\/insights$/.exec(g.pathname);
    if (m) {
      const chave = `${m[1]}|${g.searchParams.get('level')}|${g.searchParams.get('time_increment') ? 'dia' : 'total'}`;
      const f = insights[chave];
      if (!f) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      const r = f(g);
      return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200, headers: r.cab });
    }
    const info = /\/act_(\d+)$/.exec(g.pathname);
    if (info) return new Response(JSON.stringify({ name: `Conta ${info[1]!.slice(0, 3)}`, currency: info[1] === '3333333333' ? 'USD' : 'BRL', account_status: 1 }), { status: 200 });
  }
  return new Response('{"payload":[]}', { status: 200 });
}) as typeof fetch;

const U = await import('../lib/chatwoot-unidades.js');
const { prisma } = await import('../lib/prisma.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { limparCacheDeInsights } = await import('../lib/meta-insights.js');
const { anunciosResumoV1Handler, anunciosCampanhasV1Handler, anunciosAnunciosV1Handler, anunciosSerieV1Handler, anunciosContasV1Handler, anunciosEscolherContaV1Handler } = await import('./metricas-v1-anuncios.controller.js');
const { fontesV1Handler } = await import('./metricas-v1.controller.js');
const { credencialDeAnuncioDaUnidade } = await import('../lib/meta-ads-conta.js');

const PARAU = 'doutor-hernia-parauapebas';
const RIO = 'doutor-hernia-rioverde';
const SEM_TOKEN = 'doutor-hernia-semtoken';
const OUTRA = 'doutor-hernia-contadois';
const cfg = (slug: string, contaId: number | null, sufixo: string, caixa: number) => ({
  ...U.SEMENTE_PARAUAPEBAS, slug, contaId, subdominio: null, prefixoModelos: `${sufixo.toLowerCase()}_`, envSufixo: sufixo, usuarioCelularId: null, gerenteId: null,
  metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, caixas: [{ id: caixa, tipo: 'cloud' as const }],
});
const unidades = [
  { id: 'u-parau', slug: PARAU, name: 'Parauapebas', metaWabaId: null, metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
  { id: 'u-rio', slug: RIO, name: 'Rio Verde', metaWabaId: null, metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
  { id: 'u-sem', slug: SEM_TOKEN, name: 'Sem token', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
  { id: 'u-dois', slug: OUTRA, name: 'Conta dois', metaWabaId: null, metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
];
let vinculos: Array<{ unitId: string; adAccountId: string; nome: string | null; moeda: string | null; escolhidoPor: string; escolhidoEm: Date }> = [];
let gravacoes: Array<Record<string, any>> = [];

function semear() {
  const falso = {
    unit: {
      findMany: async (a: any) => unidades.filter((x) => !a.where.slug || a.where.slug.in.includes(x.slug)).sort((p, q) => p.slug.localeCompare(q.slug)),
      findUnique: async (a: any) => {
        const x = unidades.find((y) => y.slug === a.where.slug);
        return x ? { metaAccessToken: x.metaAccessToken, metaAdsConta: vinculos.find((v) => v.unitId === x.id) ?? null } : null;
      },
    },
    whatsappCostDaily: { groupBy: async () => [] },
    whatsappTemplateDaily: { groupBy: async () => [] },
    unitMetaAdsConta: {
      findMany: async (a: any) => vinculos.filter((v) => a.where.unitId.in.includes(v.unitId)),
      findFirst: async (a: any) => (a.where.unit ? vinculos.find((v) => unidades.find((x) => x.id === v.unitId)?.slug === a.where.unit.slug) ?? null : vinculos.find((v) => v.adAccountId === a.where.adAccountId && v.unitId !== a.where.unitId.not) ?? null),
      upsert: async (a: any) => {
        gravacoes.push(a);
        const novo = { unitId: a.where.unitId, ...a.create, escolhidoEm: new Date('2026-12-02T15:00:00Z') };
        vinculos = [...vinculos.filter((v) => v.unitId !== novo.unitId), novo];
        return novo;
      },
    },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
}

// Relógio fixo em dezembro/2026: «mes_anterior» é novembro e os dados falsos abaixo são de novembro. Sem isto o teste dependia do mês em que roda
// (em janeiro, «mês anterior» é dezembro). O código lê o relógio de propósito: o período é sempre relativo a hoje.
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T15:00:00Z') });
});
afterEach(() => {
  mock.timers.reset();
});

beforeEach(() => {
  U.aplicarConfigs([{ ...U.SEMENTE_PARAUAPEBAS, kapsoPhoneNumberId: null }, cfg(RIO, null, 'RIOVERDE', 21), cfg(SEM_TOKEN, null, 'SEMTOKEN', 22), cfg(OUTRA, 2, 'CONTADOIS', 31)]);
  _esquecerSessoesConferidas();
  limparCacheDeInsights();
  graph = [];
  insights = {};
  contasDoToken = [{ account_id: CONTA_ENV, name: 'Clínica A', currency: 'BRL', account_status: 1 }, { account_id: CONTA_NOVA, name: 'Clínica B', currency: 'BRL', account_status: 1 }];
  tokenRecusado = false;
  vinculos = [];
  gravacoes = [];
  delete process.env.META_ADS_CONTA_PARAUAPEBAS;
  delete process.env.META_ADS_CONTA_RIOVERDE;
  semear();
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null, query: Record<string, string> = {}, body?: unknown, method = 'GET') => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' });
  return { query, body, method, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
const LEITURAS = [anunciosResumoV1Handler, anunciosCampanhasV1Handler, anunciosAnunciosV1Handler, anunciosSerieV1Handler, anunciosContasV1Handler];

// ── a porta ──────────────────────────────────────────────────────────────────────────────────────

test('quem não é da gestão (sem login, login inválido, agente comum, conta alheia) é recusado em TODOS os endpoints, e nada é lido da Meta nem gravado', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  for (const h of [...LEITURAS, anunciosEscolherContaV1Handler]) {
    for (const [login, query] of [[null, {}], ['intruso', {}], ['agente', {}], ['admin2', {}], ['admin', { conta: '2' }]] as const) {
      const r = resp();
      const corpo = h === anunciosEscolherContaV1Handler ? { unidade: PARAU, conta: CONTA_NOVA } : undefined;
      await h(pedido(login, { unidade: PARAU, ...query }, corpo, h === anunciosEscolherContaV1Handler ? 'POST' : 'GET'), asRes(r));
      assert.equal(r.codigo, 403, `${h.name} ${login} ${JSON.stringify(query)}`);
      assert.equal(r.corpo?.dados, undefined);
    }
  }
  assert.equal(graph.length, 0, 'nenhuma chamada à Meta');
  assert.equal(gravacoes.length, 0, 'nada gravado');
});

// ── resumo ───────────────────────────────────────────────────────────────────────────────────────

test('resumo: investido, alcance, cliques, CTR, CPC, conversas e custo por contato na moeda da conta; com o período anterior; sem token nem id da conta na resposta', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|account|total`] = (u) => ({ corpo: { data: [dia('2026-11-01', { spend: u.searchParams.get('time_range')!.includes('2026-11-01') ? '150' : '100', reach: '4000', impressions: '10000', clicks: '200', inline_link_clicks: '120', actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '30' }, { action_type: 'lead', value: '3' }] })] } });
  const r = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior', comparar: 'anterior' }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.contaDeAnuncio.estado, 'ok');
  assert.equal(u.contaDeAnuncio.origem, 'ambiente');
  assert.equal(u.moeda, 'BRL');
  assert.deepEqual(u.metricas.investido, { valor: 150, moeda: 'BRL' });
  assert.equal(u.metricas.alcance, 4000);
  assert.equal(u.metricas.frequencia, 2.5);
  assert.equal(u.metricas.ctr, 2);
  assert.deepEqual(u.metricas.cpc, { valor: 0.75, moeda: 'BRL' });
  assert.equal(u.metricas.conversasIniciadas, 30);
  assert.deepEqual(u.metricas.custoPorConversa, { valor: 5, moeda: 'BRL' });
  assert.equal(u.metricas.leadsMeta, 3);
  assert.ok(u.comparacao, 'veio o período anterior');
  assert.equal(u.comparacao.anterior.investido.valor, 100);
  assert.equal(u.comparacao.variacao.investido, 50);
  assert.deepEqual(r.corpo.dados.totaisPorMoeda.map((t: any) => [t.moeda, t.investido.valor, t.alcance]), [['BRL', 150, 4000]]);
  assert.ok(r.corpo.dados.definicoes.length >= 8, 'a definição de cada número vem junto (Meta ≠ CRM)');
  assert.match(r.corpo.avisos.join(' '), /Meta.*CRM/);
  assert.equal(r.corpo.fontes[0].estado, 'ok');
  assert.equal(r.corpo.periodo.fuso, 'conta_de_anuncios');
  assert.equal(r.cab['Cache-Control'], 'no-store');
  const texto = JSON.stringify(r.corpo);
  assert.ok(!texto.includes(TOKEN) && !texto.includes(CONTA_ENV), 'nem token nem id da conta de anúncios');
  for (const c of graph) {
    assert.equal(c.auth, `Bearer ${TOKEN}`, 'o token vai no cabeçalho');
    assert.ok(!c.url.includes(TOKEN) && !c.url.includes('access_token'), 'e nunca na URL');
  }
});

test('resumo: o mesmo pedido repetido não volta à Meta (cache) e «hoje» sem gasto é zero de verdade, não erro', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|account|total`] = () => ({ corpo: { data: [] } });
  const r1 = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU, periodo: 'hoje' }), asRes(r1));
  assert.equal(r1.codigo, 200);
  assert.deepEqual(r1.corpo.dados.unidades[0].metricas.investido, { valor: 0, moeda: 'BRL' });
  assert.equal(r1.corpo.dados.unidades[0].metricas.ctr, null);
  const n = graph.filter((g) => g.url.includes('/insights')).length;
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU, periodo: 'hoje' }), asRes(resp()));
  assert.equal(graph.filter((g) => g.url.includes('/insights')).length, n, 'cache de 10 min');
});

test('PLUG AND PLAY: sem conta definida o resumo diz «escolher» (sem ler a Meta); sem token diz «falta ligar»; /v1/fontes diz o mesmo com códigos fixos', async () => {
  const r = resp();
  await anunciosResumoV1Handler(pedido('admin'), asRes(r));
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, u]));
  assert.equal(por[PARAU].contaDeAnuncio.estado, 'escolher');
  assert.equal(por[PARAU].metricas, null);
  assert.equal(por[SEM_TOKEN].contaDeAnuncio.estado, 'sem_token');
  assert.equal(graph.filter((g) => g.url.includes('/insights')).length, 0, 'sem conta não há o que ler');
  assert.equal(r.corpo.fontes[0].estado, 'conectar');
  const f = resp();
  await fontesV1Handler(pedido('admin'), asRes(f));
  const fp = Object.fromEntries(f.corpo.dados.unidades.map((u: any) => [u.unidade, Object.fromEntries(u.fontes.map((x: any) => [x.fonte, x]))]));
  assert.equal(fp[PARAU].meta_ads.codigo, 'escolher_conta');
  assert.equal(fp[SEM_TOKEN].meta_ads.codigo, 'falta_credencial');
  assert.equal(fp[PARAU].meta_ads.naApi, true);
});

test('a Meta recusou o token: 200 com o motivo e fonte «erro» (código fixo), a tela explica; nenhum token vaza', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  tokenRecusado = true;
  const r = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.dados.unidades[0].contaDeAnuncio.estado, 'erro');
  assert.equal(r.corpo.dados.unidades[0].metricas, null);
  assert.match(r.corpo.dados.unidades[0].motivo, /recusou/);
  assert.equal(r.corpo.fontes[0].estado, 'erro');
  assert.equal(r.corpo.fontes[0].codigo, 'token_recusado');
  assert.ok(!JSON.stringify(r.corpo).includes(TOKEN));
});

test('moedas: real e dólar nunca se somam; o alcance de duas contas na mesma moeda vai null (não soma)', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  process.env.META_ADS_CONTA_RIOVERDE = '3333333333';
  insights[`${CONTA_ENV}|account|total`] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '100', reach: '4000' })] } });
  insights['3333333333|account|total'] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '20', reach: '900', account_currency: 'USD' })] } });
  const r = resp();
  await anunciosResumoV1Handler(pedido('admin', { periodo: 'mes_anterior' }), asRes(r));
  const t = Object.fromEntries(r.corpo.dados.totaisPorMoeda.map((x: any) => [x.moeda, x]));
  assert.deepEqual(Object.keys(t).sort(), ['BRL', 'USD']);
  assert.equal(t.BRL.investido.valor, 100);
  assert.equal(t.USD.investido.valor, 20);
  assert.equal(t.USD.alcance, 900, 'uma clínica na moeda: o alcance dela');
  // duas clínicas em BRL, em contas de anúncios DIFERENTES: soma o investimento, sem alcance
  process.env.META_ADS_CONTA_RIOVERDE = '4444444444';
  insights['4444444444|account|total'] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '100', reach: '4000' })] } });
  limparCacheDeInsights();
  const r2 = resp();
  await anunciosResumoV1Handler(pedido('admin', { periodo: 'mes_anterior' }), asRes(r2));
  const brl = r2.corpo.dados.totaisPorMoeda.find((x: any) => x.moeda === 'BRL');
  assert.equal(brl.unidades, 2);
  assert.equal(brl.contas, 2);
  assert.equal(brl.investido.valor, 200);
  assert.equal(brl.alcance, null);
  assert.match(brl.alcanceMotivo, /não se soma/);
  // as DUAS clínicas na MESMA conta de anúncios: entra uma vez só (senão o investimento dobra), e a resposta avisa
  process.env.META_ADS_CONTA_RIOVERDE = CONTA_ENV;
  limparCacheDeInsights();
  const r3 = resp();
  await anunciosResumoV1Handler(pedido('admin', { periodo: 'mes_anterior' }), asRes(r3));
  const unico = r3.corpo.dados.totaisPorMoeda.find((x: any) => x.moeda === 'BRL');
  assert.equal(unico.unidades, 2, 'as duas unidades entram na contagem de clínicas');
  assert.equal(unico.contas, 1, 'mas a conta de anúncios conta uma vez só');
  assert.equal(unico.investido.valor, 100);
  assert.match(r3.corpo.avisos.join(' '), /MESMA conta de anúncios/);
  assert.ok(!JSON.stringify(r3.corpo).includes(CONTA_ENV), 'o id da conta não sai nem no aviso');
});

test('comparar: se só o período ANTERIOR falhou, os números atuais valem e a fonte fica «parcial» (não «erro»)', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|account|total`] = (u) => (u.searchParams.get('time_range')!.includes('2026-10-01') ? { status: 400, corpo: { error: { code: 100 } } } : { corpo: { data: [dia('2026-11-01', { spend: '60' })] } });
  const r = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior', comparar: 'anterior' }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.metricas.investido.valor, 60);
  assert.equal(u.comparacao, null);
  assert.equal(u.fonte.estado, 'parcial');
  assert.equal(u.fonte.codigo, 'comparacao_indisponivel');
  assert.equal(r.corpo.fontes[0].estado, 'parcial');
  assert.match(r.corpo.avisos.join(' '), /período anterior/);
});

// ── campanhas, anúncios, série ───────────────────────────────────────────────────────────────────

test('campanhas: ordenar, limite e cursor; alcance de cada linha é o dela; parâmetro ruim = 400 com o campo', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|campaign|total`] = () => ({ corpo: { data: [
    dia('2026-11-01', { campaign_id: '11111', campaign_name: 'A', spend: '100' }),
    dia('2026-11-01', { campaign_id: '22222', campaign_name: 'B', spend: '300' }),
    dia('2026-11-01', { campaign_id: '33333', campaign_name: 'C', spend: '200' }),
  ] } });
  const r = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior', limite: '2' }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual(u.campanhas.map((c: any) => c.nome), ['B', 'C']);
  assert.equal(u.total, 3);
  assert.equal(u.campanhas[0].parteDoGasto, 50);
  assert.deepEqual(r.corpo.pagina, { proximo: '2', limite: 2 });
  const r2 = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior', limite: '2', cursor: '2' }), asRes(r2));
  assert.deepEqual(r2.corpo.dados.unidades[0].campanhas.map((c: any) => c.nome), ['A']);
  assert.equal(r2.corpo.pagina.proximo, null);
  for (const [q, campo] of [[{ ordenar: 'xyz' }, 'ordenar'], [{ limite: '0' }, 'limite'], [{ limite: '500' }, 'limite'], [{ cursor: 'a' }, 'cursor'], [{ periodo: 'ontem' }, 'periodo']] as const) {
    const e = resp();
    await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU, ...q }), asRes(e));
    assert.equal(e.codigo, 400, JSON.stringify(q));
    assert.equal(e.corpo.campo, campo);
  }
});

test('várias clínicas: o cursor vale por clínica (com cursor informe a unidade) e a próxima página não é prometida para uma só delas', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  process.env.META_ADS_CONTA_RIOVERDE = '4444444444';
  const muitas = (n: number) => ({ corpo: { data: Array.from({ length: n }, (_, i) => dia('2026-11-01', { campaign_id: String(10000 + i), campaign_name: `C${i}`, spend: String(10 + i) })) } });
  insights[`${CONTA_ENV}|campaign|total`] = () => muitas(5);
  insights['4444444444|campaign|total'] = () => muitas(1);
  const r = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { periodo: 'mes_anterior', limite: '2' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.pagina.proximo, null, 'com mais de uma clínica não há cursor único');
  assert.match(r.corpo.avisos.join(' '), /uma clínica de cada vez/);
  const c = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { periodo: 'mes_anterior', limite: '2', cursor: '2' }), asRes(c));
  assert.equal(c.codigo, 400);
  assert.equal(c.corpo.campo, 'unidade');
  const so = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior', limite: '2' }), asRes(so));
  assert.equal(so.corpo.pagina.proximo, '2', 'com uma clínica só o cursor volta');
});

test('acesso amplo demais (token de agência): a lista não é oferecida (código acesso_amplo) e a escolha é recusada com 409, sem gravar', async () => {
  contasDoToken = Array.from({ length: 11 }, (_, i) => ({ account_id: String(5000000000 + i), name: `Conta ${i}`, currency: 'BRL', account_status: 1 }));
  const r = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: PARAU }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.dados.opcoes, null);
  assert.equal(r.corpo.fontes[0].codigo, 'acesso_amplo');
  assert.ok(!JSON.stringify(r.corpo).includes('Conta 3'), 'o nome das outras contas não sai');
  const p = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: '5000000003' }, 'POST'), asRes(p));
  assert.equal(p.codigo, 409);
  assert.equal(gravacoes.length, 0);
});

test('anúncios: nome, campanha e miniatura com expiraEm (só host da Meta); unidade de outra conta = 404', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|ad|total`] = () => ({ corpo: { data: [dia('2026-11-01', { ad_id: '55555', ad_name: 'Vídeo hérnia', campaign_id: '11111', campaign_name: 'Camp A', spend: '90' })] } });
  const r = resp();
  await anunciosAnunciosV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior' }), asRes(r));
  const a = r.corpo.dados.unidades[0].anuncios[0];
  assert.equal(a.nome, 'Vídeo hérnia');
  assert.equal(a.campanhaNome, 'Camp A');
  assert.ok(a.miniatura.url.startsWith('https://scontent.xx.fbcdn.net/'));
  assert.ok(Date.parse(a.miniatura.expiraEm) > Date.now());
  assert.ok(graph.every((c) => c.auth === `Bearer ${TOKEN}` && !c.url.includes(TOKEN)));
  const alheia = resp();
  await anunciosAnunciosV1Handler(pedido('admin', { unidade: OUTRA }), asRes(alheia));
  assert.equal(alheia.codigo, 404);
});

test('série: um ponto por dia até hoje; dia sem veiculação = zero; alcance só no dia; comparar traz a série anterior', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_ENV}|account|dia`] = () => ({ corpo: { data: [dia('2026-11-02', { spend: '10' }), dia('2026-11-04', { spend: '30' })] } });
  const r = resp();
  await anunciosSerieV1Handler(pedido('admin', { unidade: PARAU, de: '2026-11-01', ate: '2026-11-05', comparar: 'anterior' }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual(u.serie.map((p: any) => p.investido.valor), [0, 10, 0, 30, 0]);
  assert.equal(u.serie[1].alcance, 400);
  assert.equal(u.serie[0].alcance, 0);
  assert.ok(Array.isArray(u.anterior));
  assert.equal(r.corpo.periodo.granularidade, 'dia');
  const semana = resp();
  await anunciosSerieV1Handler(pedido('admin', { unidade: PARAU, de: '2026-11-02', ate: '2026-11-08', granularidade: 'semana' }), asRes(semana));
  assert.deepEqual(semana.corpo.dados.unidades[0].serie.map((p: any) => [p.data, p.investido.valor, p.alcance]), [['2026-11-02', 40, null]]);
});

// ── escolher a conta (plug and play) ─────────────────────────────────────────────────────────────

test('contas: a gestão vê as contas que o token da clínica enxerga (nome, moeda, situação) e qual está em uso; nunca o token', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  const r = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: PARAU }), asRes(r));
  assert.equal(r.codigo, 200);
  const d = r.corpo.dados;
  assert.deepEqual(d.opcoes.map((o: any) => [o.nome, o.moeda, o.situacao, o.escolhida]), [['Clínica A', 'BRL', 'ativa', true], ['Clínica B', 'BRL', 'ativa', false]]);
  assert.equal(d.atual.origem, 'ambiente');
  assert.ok(!JSON.stringify(r.corpo).includes(TOKEN));
  const sem = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: SEM_TOKEN }), asRes(sem));
  assert.equal(sem.corpo.dados.opcoes, null);
  assert.match(sem.corpo.dados.motivo, /Doutor Digital precisa conectar/);
  const faltaUnidade = resp();
  await anunciosContasV1Handler(pedido('admin'), asRes(faltaUnidade));
  assert.equal(faltaUnidade.codigo, 400);
  const alheia = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: OUTRA }), asRes(alheia));
  assert.equal(alheia.codigo, 404);
});

test('ESCOLHER: grava (quem e quando), troca a conta usada e vale mais que o ambiente; as telas Marketing e Gestor passam a ver a mesma conta', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  insights[`${CONTA_NOVA}|account|total`] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '77' })] } });
  insights[`${CONTA_ENV}|account|total`] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '11' })] } });
  const r = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: `act_${CONTA_NOVA}` }, 'POST'), asRes(r));
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(gravacoes.length, 1);
  assert.equal(gravacoes[0]!.create.adAccountId, CONTA_NOVA);
  assert.equal(gravacoes[0]!.create.escolhidoPor, 'Suzanne <s@dd.com>');
  assert.equal(gravacoes[0]!.where.unitId, 'u-parau');
  assert.equal(r.corpo.dados.atual.origem, 'tabela');
  assert.equal(r.corpo.dados.trocouDe, 'ambiente');
  assert.ok(!JSON.stringify(r.corpo).includes(TOKEN));
  // daí em diante o resumo lê a conta NOVA, não a do ambiente
  const resumo = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: PARAU, periodo: 'mes_anterior' }), asRes(resumo));
  assert.equal(resumo.corpo.dados.unidades[0].metricas.investido.valor, 77);
  assert.equal(resumo.corpo.dados.unidades[0].contaDeAnuncio.origem, 'tabela');
  assert.equal(resumo.corpo.dados.unidades[0].contaDeAnuncio.escolhidoPor, 'Suzanne', 'só o nome, nunca o e-mail');
  // as telas Marketing/Gestor usam a mesma resolução (tabela > ambiente)
  const cred = await credencialDeAnuncioDaUnidade(PARAU);
  assert.deepEqual(cred, { token: TOKEN, conta: CONTA_NOVA });
});

test('ESCOLHER: unidade sem conta alguma passa a funcionar só com a escolha (o plug and play), sem tocar no .env', async () => {
  const antes = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: RIO }), asRes(antes));
  assert.equal(antes.corpo.dados.unidades[0].contaDeAnuncio.estado, 'escolher');
  insights[`${CONTA_NOVA}|account|total`] = () => ({ corpo: { data: [dia('2026-11-01', { spend: '42' })] } });
  const g = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_NOVA }, 'POST'), asRes(g));
  assert.equal(g.codigo, 200);
  assert.equal(g.corpo.dados.trocouDe, null);
  const depois = resp();
  await anunciosResumoV1Handler(pedido('admin', { unidade: RIO, periodo: 'mes_anterior' }), asRes(depois));
  assert.equal(depois.corpo.dados.unidades[0].contaDeAnuncio.estado, 'ok');
  assert.equal(depois.corpo.dados.unidades[0].metricas.investido.valor, 42);
});

test('ESCOLHER recusa id arbitrário: de outra clínica, inventado, malformado — e unidade de outra conta, sem token, Meta fora do ar; nada é gravado', async () => {
  const casos: Array<[unknown, number]> = [
    [{ unidade: PARAU, conta: CONTA_ALHEIA }, 404],
    [{ unidade: PARAU, conta: 'abc' }, 400],
    [{ unidade: PARAU, conta: 123 }, 400],
    [{ unidade: PARAU }, 400],
    [{ unidade: PARAU, conta: `${CONTA_NOVA}; drop table` }, 400],
    [{ unidade: OUTRA, conta: CONTA_NOVA }, 404],
    [{ unidade: 'nao-existe', conta: CONTA_NOVA }, 404],
    [{ conta: CONTA_NOVA }, 400],
    [{ unidade: SEM_TOKEN, conta: CONTA_NOVA }, 409],
    [null, 400],
    [[{ unidade: PARAU, conta: CONTA_NOVA }], 400],
  ];
  for (const [corpo, esperado] of casos) {
    const r = resp();
    await anunciosEscolherContaV1Handler(pedido('admin', {}, corpo, 'POST'), asRes(r));
    assert.equal(r.codigo, esperado, JSON.stringify(corpo));
    assert.equal(typeof r.corpo.error, 'string');
  }
  tokenRecusado = true;
  const fora = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(fora));
  assert.equal(fora.codigo, 502, 'se a Meta não confirma a lista, não grava no escuro');
  assert.equal(gravacoes.length, 0, 'nada gravado em nenhum dos casos');
});

test('conta de anúncios JÁ ligada a outra clínica é recusada (409): na tabela, no ambiente de outra unidade, e na corrida (índice único); a própria clínica pode repetir a sua', async () => {
  const p = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(p));
  assert.equal(p.codigo, 200);
  const outra = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_NOVA }, 'POST'), asRes(outra));
  assert.equal(outra.codigo, 409);
  assert.match(outra.corpo.error, /outra clínica/);
  assert.equal(gravacoes.length, 1, 'a segunda não gravou');
  // a própria clínica repetindo a sua conta não é conflito
  const igual = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(igual));
  assert.equal(igual.codigo, 200);
  // a conta que o AMBIENTE já deu a outra unidade também vale como «ligada»
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  vinculos = [];
  const doEnv = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_ENV }, 'POST'), asRes(doEnv));
  assert.equal(doEnv.codigo, 409);
  // corrida: o índice único do banco segura a segunda escolha
  delete process.env.META_ADS_CONTA_PARAUAPEBAS;
  const original = (prisma as any).unitMetaAdsConta.upsert;
  (prisma as any).unitMetaAdsConta.upsert = async () => { throw Object.assign(new Error('unique'), { code: 'P2002' }); };
  try {
    const corrida = resp();
    await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_ENV }, 'POST'), asRes(corrida));
    assert.equal(corrida.codigo, 409);
  } finally {
    (prisma as any).unitMetaAdsConta.upsert = original;
  }
});

test('a conta antiga do AMBIENTE de outra unidade deixa de bloquear depois que ela escolheu outra pela tela (a tabela vale mais que o ambiente)', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  const antes = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_ENV }, 'POST'), asRes(antes));
  assert.equal(antes.codigo, 409, 'enquanto a Parauapebas usa essa conta (ambiente), ela está ligada');
  const troca = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(troca));
  assert.equal(troca.codigo, 200);
  const depois = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: RIO, conta: CONTA_ENV }, 'POST'), asRes(depois));
  assert.equal(depois.codigo, 200, 'a Parauapebas escolheu outra: a conta do ambiente dela ficou livre');
});

test('P2002: a chave da unidade (duas escolhas da MESMA clínica ao mesmo tempo) não diz «ligada a outra clínica»', async () => {
  const original = (prisma as any).unitMetaAdsConta.upsert;
  (prisma as any).unitMetaAdsConta.upsert = async () => { throw Object.assign(new Error('unique'), { code: 'P2002', meta: { target: ['unit_id'] } }); };
  try {
    const r = resp();
    await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(r));
    assert.equal(r.codigo, 409);
    assert.ok(!/outra clínica/.test(r.corpo.error));
    assert.match(r.corpo.error, /tente de novo/);
    (prisma as any).unitMetaAdsConta.upsert = async () => { throw Object.assign(new Error('unique'), { code: 'P2002', meta: { target: ['ad_account_id'] } }); };
    const s = resp();
    await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(s));
    assert.match(s.corpo.error, /outra clínica/);
  } finally {
    (prisma as any).unitMetaAdsConta.upsert = original;
  }
});

test('/contas sem token: o estado atual é «sem_token» (não «escolher»)', async () => {
  const r = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: SEM_TOKEN }), asRes(r));
  assert.equal(r.corpo.dados.atual.estado, 'sem_token');
  const com = resp();
  await anunciosContasV1Handler(pedido('admin', { unidade: PARAU }), asRes(com));
  assert.equal(com.corpo.dados.atual.estado, 'escolher');
});

test('lista sem leitura: fonte com falha ou sem credencial devolve total null (não zero campanhas)', async () => {
  const sem = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU }), asRes(sem));
  assert.equal(sem.corpo.dados.unidades[0].total, null);
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  tokenRecusado = true;
  const erro = resp();
  await anunciosCampanhasV1Handler(pedido('admin', { unidade: PARAU }), asRes(erro));
  assert.equal(erro.corpo.dados.unidades[0].total, null);
  assert.deepEqual(erro.corpo.dados.unidades[0].campanhas, []);
});

test('fontes: com token e conta, a fonte de anúncios é «configurada» (ninguém falou com a Meta), não «ok/funcionando»', async () => {
  process.env.META_ADS_CONTA_PARAUAPEBAS = CONTA_ENV;
  const f = resp();
  await fontesV1Handler(pedido('admin', { unidade: PARAU }), asRes(f));
  const meta = f.corpo.dados.unidades[0].fontes.find((x: any) => x.fonte === 'meta_ads');
  assert.equal(meta.codigo, 'configurada');
  assert.equal(meta.naApi, true);
  assert.equal(graph.length, 0, 'não foi à Meta');
});

test('trocar de novo: a segunda escolha substitui a primeira (uma conta por clínica) e diz que veio da tabela', async () => {
  const a = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_ENV }, 'POST'), asRes(a));
  const b = resp();
  await anunciosEscolherContaV1Handler(pedido('admin', {}, { unidade: PARAU, conta: CONTA_NOVA }, 'POST'), asRes(b));
  assert.equal(b.corpo.dados.trocouDe, 'tabela');
  assert.equal(vinculos.length, 1);
  assert.equal(vinculos[0]!.adAccountId, CONTA_NOVA);
});

test('a rota de escolha é registrada ANTES do «405 só leitura» (senão o POST nunca chegaria), e é o único POST de /v1', () => {
  const rotas = readFileSync(new URL('../routes/api.routes.ts', import.meta.url), 'utf8');
  const iPost = rotas.indexOf("apiRouter.post('/v1/anuncios/conta', anunciosEscolherContaV1Handler)");
  const iNegar = rotas.indexOf("apiRouter.use('/v1', rotaV1NaoExiste)");
  assert.ok(iPost > 0 && iNegar > iPost);
  assert.deepEqual([...rotas.matchAll(/apiRouter\.(post|put|patch|delete)\('\/v1\//g)].map((m) => m[0]), ["apiRouter.post('/v1/"]);
});
