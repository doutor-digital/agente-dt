/**
 * A leitura ao vivo dos anúncios (`meta-insights.ts`): cache (10 min hoje, 6 h fechado), recuo quando a Meta diz que o uso passou de 75%, token SÓ no cabeçalho,
 * página seguinte só do próprio Graph, miniatura só de host da Meta e com `expiraEm`.
 */
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Buscar } from './meta-insights.js';

const { diaEmBelem, somar } = await import('./chatwoot-hoje.js');
const {
  ehErroDeLimite, infoDaConta, lerInsights, limparCacheDeInsights, miniaturaDaUrl, miniaturasDosAnuncios, usoDaConta, usoDosCabecalhos, validadeDoPeriodo, VALE_FECHADO_MS, VALE_HOJE_MS,
} = await import('./meta-insights.js');

const TOKEN = 'EAAG-segredo-do-token-1234567890';
beforeEach(() => limparCacheDeInsights());

const cab = (m: Record<string, string>) => ({ get: (n: string) => m[n.toLowerCase()] ?? null });
interface Chamada {
  url: string;
  headers: Record<string, string>;
}
function falsa(respostas: Array<{ status?: number; corpo: unknown; cab?: Record<string, string> }>) {
  const chamadas: Chamada[] = [];
  let i = 0;
  const buscar: Buscar = async (url, init) => {
    chamadas.push({ url, headers: init.headers });
    const r = respostas[Math.min(i++, respostas.length - 1)]!;
    const status = r.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => r.corpo, headers: cab(r.cab ?? {}) };
  };
  return { buscar, chamadas };
}
const linha = (extra: Record<string, unknown> = {}) => ({ spend: '10.50', impressions: '1000', reach: '800', clicks: '20', actions: [], account_currency: 'BRL', ...extra });
const pedido = (ate: string, extra: Record<string, unknown> = {}) => ({ conta: '123456', token: TOKEN, nivel: 'account' as const, de: '2026-11-01', ate, ...extra });

test('o token vai SÓ no cabeçalho Authorization: nunca na URL (nem na da página seguinte)', async () => {
  const f = falsa([{ corpo: { data: [linha()], paging: { next: 'https://graph.facebook.com/v23.0/act_123456/insights?after=abc' } } }, { corpo: { data: [linha()] } }]);
  const r = await lerInsights(pedido('2026-11-30'), f.buscar);
  assert.ok(r.ok);
  assert.equal(f.chamadas.length, 2);
  for (const c of f.chamadas) {
    assert.ok(!c.url.includes(TOKEN) && !c.url.includes('access_token'), c.url);
    assert.equal(c.headers.Authorization, `Bearer ${TOKEN}`);
  }
  assert.match(f.chamadas[0]!.url, /level=account/);
  assert.match(f.chamadas[0]!.url, /time_range=/);
});

test('a página seguinte só vale se for do próprio Graph (o token vai junto): link de outro site é ignorado', async () => {
  const f = falsa([{ corpo: { data: [linha()], paging: { next: 'https://site-de-terceiro.exemplo/roubar?x=1' } } }]);
  const r = await lerInsights(pedido('2026-11-30'), f.buscar);
  assert.ok(r.ok && !r.parcial);
  assert.equal(f.chamadas.length, 1, 'não seguiu o link de fora');
});

test('cache: período fechado vale 6 h; hoje e ontem valem 10 min (o mesmo pedido não volta à Meta)', async () => {
  const agora = Date.now();
  const hoje = diaEmBelem(agora);
  assert.equal(validadeDoPeriodo('2026-01-31', agora), VALE_FECHADO_MS);
  assert.equal(validadeDoPeriodo(somar(hoje, -2), agora), VALE_FECHADO_MS);
  assert.equal(validadeDoPeriodo(somar(hoje, -1), agora), VALE_HOJE_MS);
  assert.equal(validadeDoPeriodo(hoje, agora), VALE_HOJE_MS);
  const f = falsa([{ corpo: { data: [linha()] } }]);
  let t = agora;
  await lerInsights(pedido('2026-01-31'), f.buscar, () => t);
  t += 5 * 3_600_000;
  await lerInsights(pedido('2026-01-31'), f.buscar, () => t);
  assert.equal(f.chamadas.length, 1, 'período fechado: 5 h depois ainda é cache');
  t += 2 * 3_600_000;
  await lerInsights(pedido('2026-01-31'), f.buscar, () => t);
  assert.equal(f.chamadas.length, 2, '7 h depois vence');
  const g = falsa([{ corpo: { data: [linha()] } }]);
  let u = agora;
  await lerInsights(pedido(hoje), g.buscar, () => u);
  u += 9 * 60_000;
  await lerInsights(pedido(hoje), g.buscar, () => u);
  assert.equal(g.chamadas.length, 1, 'hoje: 9 min depois ainda é cache');
  u += 2 * 60_000;
  await lerInsights(pedido(hoje), g.buscar, () => u);
  assert.equal(g.chamadas.length, 2, 'hoje: 11 min depois vence');
});

test('cabeçalhos de uso da Meta: o maior percentual dos dois cabeçalhos; lixo vira 0', () => {
  assert.deepEqual(usoDosCabecalhos(cab({ 'x-ad-account-usage': '{"acc_id_util_pct":42}' })), { pct: 42, esperaMs: 0 });
  const buc = JSON.stringify({ '999': [{ type: 'ads_insights', call_count: 30, total_cputime: 81, total_time: 12, estimated_time_to_regain_access: 5 }] });
  assert.deepEqual(usoDosCabecalhos(cab({ 'x-business-use-case-usage': buc, 'x-ad-account-usage': '{"acc_id_util_pct":10}' })), { pct: 81, esperaMs: 300_000 });
  assert.deepEqual(usoDosCabecalhos(cab({ 'x-ad-account-usage': 'isto não é json' })), { pct: 0, esperaMs: 0 });
  assert.deepEqual(usoDosCabecalhos(undefined), { pct: 0, esperaMs: 0 });
});

test('RECUA acima de 75%: com a leitura vencida guardada, serve ela (avisando) em vez de pedir de novo; passado o tempo do uso, volta a ler', async () => {
  const alto = { 'x-ad-account-usage': '{"acc_id_util_pct":80}' };
  const f = falsa([{ corpo: { data: [linha({ spend: '10' })] }, cab: alto }, { corpo: { data: [linha({ spend: '20' })] }, cab: alto }, { corpo: { data: [linha({ spend: '30' })] } }]);
  const t0 = Date.now();
  const hoje = diaEmBelem(t0);
  const a = await lerInsights(pedido(hoje), f.buscar, () => t0); // cache de hoje: 10 min; a Meta informa 80%
  assert.ok(a.ok && !a.desatualizada);
  // 9 min depois outro pedido na mesma conta renova o aviso de uso (vale mais 10 min)
  await lerInsights(pedido(hoje, { de: '2026-11-15' }), f.buscar, () => t0 + 9 * 60_000);
  assert.equal(f.chamadas.length, 2);
  // 11 min: o cache do 1º venceu, mas o uso (80%) ainda vale → serve a velha, sem ir à Meta
  const velha = await lerInsights(pedido(hoje), f.buscar, () => t0 + 11 * 60_000);
  assert.ok(velha.ok && velha.desatualizada, 'serviu a leitura vencida, avisando');
  assert.equal(velha.ok && velha.linhas[0]!.spend, '10');
  assert.equal(f.chamadas.length, 2, 'não pediu de novo');
  // 25 min: o aviso de uso venceu → lê de novo
  const nova = await lerInsights(pedido(hoje), f.buscar, () => t0 + 25 * 60_000);
  assert.ok(nova.ok && !nova.desatualizada);
  assert.equal(f.chamadas.length, 3);
});

test('a partir de 95% de uso não faz pedido novo (sem leitura guardada = «limite»), até o aviso de uso vencer', async () => {
  const f = falsa([{ corpo: { data: [linha()] }, cab: { 'x-ad-account-usage': '{"acc_id_util_pct":97}' } }, { corpo: { data: [linha()] } }]);
  const t0 = Date.now();
  await lerInsights(pedido(diaEmBelem(t0)), f.buscar, () => t0);
  assert.ok(usoDaConta('123456', t0 + 5 * 60_000) >= 95);
  const outro = await lerInsights(pedido(diaEmBelem(t0), { de: '2026-11-15' }), f.buscar, () => t0 + 5 * 60_000);
  assert.ok(!outro.ok && outro.codigo === 'limite');
  assert.equal(f.chamadas.length, 1, 'não foi à Meta');
  const depois = await lerInsights(pedido(diaEmBelem(t0), { de: '2026-11-15' }), f.buscar, () => t0 + 12 * 60_000);
  assert.ok(depois.ok, 'o aviso de uso venceu: volta a ler');
});

test('erro de limite da Meta (código 17): vira «limite», trava a conta e serve a leitura guardada se houver', async () => {
  assert.ok(ehErroDeLimite(17) && ehErroDeLimite(4) && ehErroDeLimite(80004) && !ehErroDeLimite(190));
  const f = falsa([{ corpo: { data: [linha()] } }, { status: 400, corpo: { error: { code: 17 } } }]);
  const t0 = Date.now();
  const a = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0);
  assert.ok(a.ok);
  const b = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0 + 7 * 3_600_000); // vencida
  assert.ok(b.ok && b.desatualizada, 'serve a velha, avisando');
  limparCacheDeInsights();
  const g = falsa([{ status: 400, corpo: { error: { code: 17 } } }]);
  const c = await lerInsights(pedido('2026-01-31'), g.buscar);
  assert.ok(!c.ok && c.codigo === 'limite');
  assert.ok(usoDaConta('123456') >= 95);
});

test('erros: token recusado (190/401), pedido recusado (400), rede; nenhum motivo traz o token', async () => {
  for (const [status, codigo, esperado] of [[401, 190, 'token'], [403, undefined, 'token'], [400, 100, 'pedido'], [500, undefined, 'meta']] as const) {
    limparCacheDeInsights();
    const f = falsa([{ status, corpo: { error: { code: codigo, message: `token ${TOKEN} inválido` } } }]);
    const r = await lerInsights(pedido('2026-01-31'), f.buscar);
    assert.ok(!r.ok);
    assert.equal(r.codigo, esperado, String(status));
    assert.ok(!JSON.stringify(r).includes(TOKEN));
  }
  limparCacheDeInsights();
  const r = await lerInsights(pedido('2026-01-31'), (async () => { throw new Error(`falha com ${TOKEN}`); }) as Buscar);
  assert.ok(!r.ok && r.codigo === 'rede');
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test('conta: nome, moeda e situação; falha cai para vazio sem lançar', async () => {
  const f = falsa([{ corpo: { name: '  Clínica   Exemplo ', currency: 'BRL', account_status: 1 } }]);
  assert.deepEqual(await infoDaConta('123456', TOKEN, f.buscar), { nome: 'Clínica Exemplo', moeda: 'BRL', situacao: 1 });
  assert.ok(!f.chamadas[0]!.url.includes(TOKEN));
  limparCacheDeInsights();
  const g = falsa([{ status: 500, corpo: {} }]);
  assert.deepEqual(await infoDaConta('654321', TOKEN, g.buscar), { nome: null, moeda: null, situacao: null });
});

test('miniatura: só https de host da Meta; expiraEm vem do oe= (hex, segundos); javascript:, http e site de terceiro viram null', () => {
  const venceEm = Math.floor(Date.UTC(2026, 11, 7, 4, 41, 27) / 1000);
  const ok = miniaturaDaUrl(`https://scontent-gru1-1.xx.fbcdn.net/v/t45/abc.jpg?stp=dst-jpg&oe=${venceEm.toString(16).toUpperCase()}&oh=00_x`);
  assert.ok(ok);
  assert.equal(ok!.expiraEm, '2026-12-07T04:41:27.000Z');
  assert.equal(miniaturaDaUrl('https://scontent.xx.fbcdn.net/x.jpg')!.expiraEm, null, 'sem oe= não inventa data');
  for (const ruim of ['javascript:alert(1)', 'http://scontent.xx.fbcdn.net/x.jpg', 'https://evil.exemplo/x.jpg', 'https://fbcdn.net.evil.exemplo/x.jpg', 'não é url', null, 123]) assert.equal(miniaturaDaUrl(ruim), null, String(ruim));
});

test('miniaturas: uma chamada para vários anúncios, token no cabeçalho, anúncio sem imagem vai null e a leitura é guardada', async () => {
  const venceEm = Math.floor((Date.now() + 5 * 86_400_000) / 1000).toString(16);
  const f = falsa([{ corpo: { '11111': { creative: { thumbnail_url: `https://scontent.xx.fbcdn.net/a.jpg?oe=${venceEm}` } }, '22222': { creative: {} } } }]);
  const m = await miniaturasDosAnuncios(['11111', '22222', '11111', 'x; DROP'], TOKEN, f.buscar);
  assert.equal(f.chamadas.length, 1);
  assert.ok(!f.chamadas[0]!.url.includes(TOKEN));
  assert.match(f.chamadas[0]!.url, /ids=11111%2C22222/);
  assert.ok(m.get('11111')!.url.startsWith('https://scontent'));
  assert.equal(m.get('22222'), null);
  assert.ok(!m.has('x; DROP'), 'id que não é número nem vai à Meta');
  await miniaturasDosAnuncios(['11111', '22222'], TOKEN, f.buscar);
  assert.equal(f.chamadas.length, 1, 'guardada');
});

test('Meta fora do ar (5xx ou rede): fica guardada alguns segundos (as 4 leituras da tela não esperam 25 s cada a cada abertura) e depois tenta de novo', async () => {
  const f = falsa([{ status: 503, corpo: {} }, { corpo: { data: [linha()] } }]);
  const t0 = Date.now();
  const a = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0);
  assert.ok(!a.ok && a.codigo === 'meta');
  await lerInsights(pedido('2026-01-31'), f.buscar, () => t0 + 10_000);
  assert.equal(f.chamadas.length, 1, '10 s depois ainda vale a falha');
  const c = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0 + 16_000);
  assert.ok(c.ok);
  assert.equal(f.chamadas.length, 2);
  limparCacheDeInsights();
  let n = 0;
  const cai: Buscar = async () => { n++; throw new Error('timeout'); };
  await lerInsights(pedido('2026-01-31'), cai, () => t0);
  await lerInsights(pedido('2026-01-31'), cai, () => t0 + 5_000);
  assert.equal(n, 1, 'a falha de rede também fica guardada');
});

test('miniaturas: o uso alto de UMA conta não tira as miniaturas das outras', async () => {
  const alto = falsa([{ corpo: { data: [linha()] }, cab: { 'x-ad-account-usage': '{"acc_id_util_pct":90}' } }]);
  await lerInsights({ ...pedido('2026-01-31'), conta: '111111' }, alto.buscar);
  const mini = falsa([{ corpo: { '11111': { creative: { thumbnail_url: 'https://scontent.xx.fbcdn.net/a.jpg' } } } }]);
  const daOutra = await miniaturasDosAnuncios(['11111'], TOKEN, mini.buscar, Date.now, '222222');
  assert.equal(daOutra.get('11111')!.url, 'https://scontent.xx.fbcdn.net/a.jpg', 'a conta 222222 está a 0%');
  limparCacheDeInsights();
  await lerInsights({ ...pedido('2026-01-31'), conta: '111111' }, alto.buscar);
  const mini2 = falsa([{ corpo: {} }]);
  const daAlta = await miniaturasDosAnuncios(['11111'], TOKEN, mini2.buscar, Date.now, '111111');
  assert.equal(daAlta.size, 0);
  assert.equal(mini2.chamadas.length, 0, 'a conta a 90% fica sem miniatura (enfeite) para poupar a cota');
});

test('recusa de token/pedido fica 1 min guardada (a tela não vira rajada); depois de 1 min tenta de novo', async () => {
  const f = falsa([{ status: 401, corpo: { error: { code: 190 } } }, { corpo: { data: [linha()] } }]);
  const t0 = Date.now();
  const a = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0);
  assert.ok(!a.ok && a.codigo === 'token');
  const b = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0 + 59_000);
  assert.ok(!b.ok && b.codigo === 'token');
  assert.equal(f.chamadas.length, 1, 'não repetiu a chamada que se sabe que falha');
  const c = await lerInsights(pedido('2026-01-31'), f.buscar, () => t0 + 61_000);
  assert.ok(c.ok, 'passou 1 min: tenta de novo');
  assert.equal(f.chamadas.length, 2);
});

test('pedidos iguais ao mesmo tempo viram UM (a tela dispara 4 endpoints de uma vez), na leitura e na conta', async () => {
  const f = falsa([{ corpo: { data: [linha()] } }]);
  const [a, b, c] = await Promise.all([lerInsights(pedido('2026-01-31'), f.buscar), lerInsights(pedido('2026-01-31'), f.buscar), lerInsights(pedido('2026-01-31'), f.buscar)]);
  assert.ok(a.ok && b.ok && c.ok);
  assert.equal(f.chamadas.length, 1);
  const g = falsa([{ corpo: { name: 'X', currency: 'BRL', account_status: 1 } }]);
  await Promise.all([infoDaConta('123456', TOKEN, g.buscar), infoDaConta('123456', TOKEN, g.buscar), infoDaConta('123456', TOKEN, g.buscar), infoDaConta('123456', TOKEN, g.buscar)]);
  assert.equal(g.chamadas.length, 1);
});

test('miniaturas: a página pode ter 200 anúncios — pede em lotes de 50 (nenhum fica sem miniatura por corte); lote que falha não repete na hora', async () => {
  const ids = Array.from({ length: 120 }, (_, i) => String(10000 + i));
  const corpoDe = (url: string) => Object.fromEntries(new URL(url).searchParams.get('ids')!.split(',').map((id) => [id, { creative: { thumbnail_url: `https://scontent.xx.fbcdn.net/${id}.jpg` } }]));
  const chamadas: string[] = [];
  const buscar: Buscar = async (url) => { chamadas.push(url); return { ok: true, status: 200, json: async () => corpoDe(url) }; };
  const m = await miniaturasDosAnuncios(ids, TOKEN, buscar);
  assert.equal(chamadas.length, 3, '50 + 50 + 20');
  assert.equal([...m.values()].filter(Boolean).length, 120);
  limparCacheDeInsights();
  const cai: Buscar = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const f = await miniaturasDosAnuncios(['10001', '10002'], TOKEN, cai);
  assert.equal(f.size, 0);
  let n = 0;
  await miniaturasDosAnuncios(['10001', '10002'], TOKEN, (async () => { n++; return { ok: true, status: 200, json: async () => ({}) }; }) as Buscar);
  assert.equal(n, 0, 'a falha ficou guardada por 1 min');
});
