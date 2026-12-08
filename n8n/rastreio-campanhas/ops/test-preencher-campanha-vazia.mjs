// node --test n8n/rastreio-campanhas/ops/test-preencher-campanha-vazia.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { montarPreenchimento, candidatos, lerLeads, executar, CHAVES } from './preencher-campanha-vazia.mjs';

const ids = { anuncioId: 1, campanha: 2, conjunto: 3, anuncio: 4 };
const cartao = (campos) => ({ id: 99, custom_fields_values: Object.entries(campos).map(([k, v]) => ({ field_id: ids[k], values: [{ value: v }] })) });
const ANUNCIOS = { 111: { name: 'AD05', campaign: { id: 'c', name: '🎯 BALSAS | LEADS' }, adset: { id: 's', name: 'ABERTO' } }, 222: null };

test('preenche os 3 campos de nome quando o cartão tem só o ID do anúncio (UTM fica de fora)', () => {
  const d = montarPreenchimento(cartao({ anuncioId: '111' }), ids, ANUNCIOS);
  assert.deepEqual(d.campos, ['campanha', 'conjunto', 'anuncio']);
  assert.deepEqual(CHAVES, ['campanha', 'conjunto', 'anuncio']);
  assert.deepEqual(d.patch.custom_fields_values.find((f) => f.field_id === ids.campanha), { field_id: 2, values: [{ value: '🎯 BALSAS | LEADS' }] });
  assert.deepEqual(d.patch.custom_fields_values.find((f) => f.field_id === ids.conjunto).values, [{ value: 'ABERTO' }]);
});

test('first-touch: campo que já tem valor nunca entra no PATCH', () => {
  const d = montarPreenchimento(cartao({ anuncioId: '111', anuncio: 'ja-tinha' }), ids, ANUNCIOS);
  assert.deepEqual(d.campos, ['campanha', 'conjunto']);
});

test('cartão que já tem campanha, sem ID de anúncio, ou anúncio não resolvido: não escreve nada', () => {
  assert.equal(montarPreenchimento(cartao({ anuncioId: '111', campanha: 'X' }), ids, ANUNCIOS).patch, undefined);
  assert.equal(montarPreenchimento(cartao({}), ids, ANUNCIOS).motivo, 'sem ID do anúncio no cartão');
  assert.equal(montarPreenchimento(cartao({ anuncioId: '222' }), ids, ANUNCIOS).motivo, 'anúncio não resolvido no Graph');
  assert.equal(montarPreenchimento(cartao({ anuncioId: '333' }), ids, ANUNCIOS).motivo, 'anúncio não resolvido no Graph');
});

test('candidatos = ID do anúncio preenchido e campanha vazia (o orgânico, sem anúncio, nunca entra)', () => {
  const L = [cartao({ anuncioId: '111' }), cartao({ anuncioId: '111', campanha: 'ok' }), cartao({}), cartao({ origem: 'x' })];
  assert.equal(candidatos(L, ids).length, 1);
});

test('lerLeads só faz GET, pagina e manda o token no header', async () => {
  const chamadas = [];
  const pag = (n) => ({ _embedded: { leads: Array.from({ length: n }, (_, i) => ({ id: i })) } });
  const fetchImpl = async (url, o = {}) => {
    chamadas.push({ url, metodo: o.method || 'GET', auth: o.headers.Authorization });
    return chamadas.length === 1 ? { ok: true, status: 200, json: async () => pag(250) } : { ok: true, status: 200, json: async () => pag(3) };
  };
  const L = await lerLeads({ subdominio: 'x', token: 'tok', desdeUnix: 1, fetchImpl, esperaMs: 0 });
  assert.equal(L.length, 253);
  assert.ok(chamadas.every((c) => c.metodo === 'GET' && c.auth === 'Bearer tok' && !c.url.includes('tok')));
});

// Kommo de mentira: 2 cartões candidatos (um com campo já preenchido desde a leitura) e 1 que não é candidato.
function kommoFalso({ cartoes, depois = {} }) {
  const chamadas = [];
  const fetchImpl = async (url, o = {}) => {
    const metodo = o.method || 'GET';
    chamadas.push({ metodo, url, corpo: o.body ? JSON.parse(o.body) : null });
    const m = url.match(/\/leads\/(\d+)$/);
    if (metodo === 'PATCH') return { ok: true, status: 200, json: async () => ({}) };
    if (m) return { ok: true, status: 200, json: async () => depois[m[1]] || cartoes.find((c) => String(c.id) === m[1]) };
    return { ok: true, status: 200, json: async () => ({ _embedded: { leads: cartoes } }) };
  };
  return { fetchImpl, chamadas };
}
const IDS_BALSAS = JSON.parse(readFileSync(new URL('./campos-por-unidade.json', import.meta.url), 'utf8')).balsas;
const cartaoBalsas = (id, campos) => ({ id, custom_fields_values: Object.entries(campos).map(([k, v]) => ({ field_id: IDS_BALSAS[k], values: [{ value: v }] })) });
const CARTOES = [cartaoBalsas(1, { anuncioId: '111' }), cartaoBalsas(2, { anuncioId: '111' }), cartaoBalsas(3, { origemTipo: 'Org-WhatsApp' })];

test('SECO (padrão): lê, conta o que escreveria e faz ZERO PATCH', async () => {
  const k = kommoFalso({ cartoes: CARTOES });
  const linhas = [];
  const r = await executar({ slug: 'balsas', token: 'tok', anuncios: ANUNCIOS, fetchImpl: k.fetchImpl, log: (l) => linhas.push(l), esperaMs: 0 });
  assert.equal(r.preencheria, 2);
  assert.equal(r.camposTotal, 6);
  assert.equal(r.gravados, 0);
  assert.ok(k.chamadas.every((c) => c.metodo === 'GET'));
  assert.ok(linhas.some((l) => l.startsWith('gravaria lead 1')));
});

test('--gravar: relê o cartão antes do PATCH, 1 PATCH por cartão, só campo vazio; cartão que mudou no meio é pulado', async () => {
  // entre a leitura em lote e o PATCH, o fluxo preencheu a campanha do cartão 2
  const k = kommoFalso({ cartoes: CARTOES, depois: { 2: cartaoBalsas(2, { anuncioId: '111', campanha: 'do fluxo' }) } });
  const r = await executar({ slug: 'balsas', token: 'tok', anuncios: ANUNCIOS, gravando: true, fetchImpl: k.fetchImpl, log: () => {}, esperaMs: 0 });
  const patches = k.chamadas.filter((c) => c.metodo === 'PATCH');
  assert.equal(patches.length, 1);
  assert.match(patches[0].url, /\/leads\/1$/);
  assert.deepEqual(patches[0].corpo.custom_fields_values.map((f) => f.field_id), [IDS_BALSAS.campanha, IDS_BALSAS.conjunto, IDS_BALSAS.anuncio]);
  assert.equal(r.gravados, 1);
  assert.equal(r.pulados['já tem campanha (mudou desde a leitura)'], 1);
});

test('lerLeads tenta de novo em 429 e não perde as páginas já lidas', async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; return n === 1 ? { ok: false, status: 429 } : { ok: true, status: 200, json: async () => ({ _embedded: { leads: [{ id: 1 }] } }) }; };
  assert.equal((await lerLeads({ subdominio: 'x', token: 't', desdeUnix: 1, fetchImpl, esperaMs: 0 })).length, 1);
  assert.equal(n, 2);
});

test('CLI recusa unidade fora das 3, exige arquivo de token e rejeita --gravar=1', async () => {
  const { execFileSync } = await import('node:child_process');
  const cli = (...a) => execFileSync(process.execPath, [new URL('./preencher-campanha-vazia.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.throws(() => cli('--unidade', 'maraba', '--token-arquivo', '/x'), (e) => /precisa ser uma de/.test(String(e.stderr)));
  assert.throws(() => cli('--unidade', 'balsas'), (e) => /--token-arquivo é obrigatório/.test(String(e.stderr)));
  assert.throws(() => cli('--unidade', 'balsas', '--gravar=1', '--token-arquivo', '/x'), (e) => /argumento desconhecido/.test(String(e.stderr)));
});

test('--gravar: lead apagado (releitura 204) vira «pulado»; erro de rede na releitura soma em falhas; o lote segue e o resumo sai', async () => {
  const cartoes = [cartaoBalsas(1, { anuncioId: '111' }), cartaoBalsas(2, { anuncioId: '111' }), cartaoBalsas(3, { anuncioId: '111' })];
  const patches = [];
  const fetchImpl = async (url, o = {}) => {
    const m = url.match(/\/leads\/(\d+)$/);
    if (o.method === 'PATCH') { patches.push(m[1]); return { ok: true, status: 200, json: async () => ({}) }; }
    if (m && m[1] === '1') return { ok: true, status: 204, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } }; // apagado
    if (m && m[1] === '2') throw new TypeError('fetch failed'); // rede
    if (m) return { ok: true, status: 200, json: async () => cartoes[2] };
    return { ok: true, status: 200, json: async () => ({ _embedded: { leads: cartoes } }) };
  };
  const linhas = [];
  const r = await executar({ slug: 'balsas', token: 'tok', anuncios: ANUNCIOS, gravando: true, fetchImpl, log: (l) => linhas.push(l), esperaMs: 0 });
  assert.deepEqual(patches, ['3']);
  assert.equal(r.gravados, 1);
  assert.equal(r.falhas, 1);
  assert.equal(r.pulados['cartão não relido (HTTP 204)'], 1);
  assert.ok(linhas.at(-1).startsWith('{')); // o resumo foi impresso
});

test('--gravar: PATCH com 429/5xx tenta de novo; erro definitivo (400) não repete', async () => {
  const cartoes = [cartaoBalsas(1, { anuncioId: '111' }), cartaoBalsas(2, { anuncioId: '111' })];
  const respostas = { 1: [429, 503, 200], 2: [400] };
  const tentativas = { 1: 0, 2: 0 };
  const fetchImpl = async (url, o = {}) => {
    const m = url.match(/\/leads\/(\d+)$/);
    if (o.method === 'PATCH') { const st = respostas[m[1]][Math.min(tentativas[m[1]]++, respostas[m[1]].length - 1)]; return { ok: st === 200, status: st, json: async () => ({}) }; }
    if (m) return { ok: true, status: 200, json: async () => cartoes.find((c) => String(c.id) === m[1]) };
    return { ok: true, status: 200, json: async () => ({ _embedded: { leads: cartoes } }) };
  };
  const r = await executar({ slug: 'balsas', token: 'tok', anuncios: ANUNCIOS, gravando: true, fetchImpl, log: () => {}, esperaMs: 0 });
  assert.equal(tentativas[1], 3);
  assert.equal(tentativas[2], 1);
  assert.equal(r.gravados, 1);
  assert.equal(r.falhas, 1);
});
