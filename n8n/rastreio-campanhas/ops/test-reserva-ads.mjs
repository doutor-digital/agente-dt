// node --test n8n/rastreio-campanhas/ops/test-reserva-ads.mjs
// Roda o CÓDIGO REAL dos nós (Config, reserva, Normalizar) com o Graph simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarReservaAds, NO_GRAPH, NO_RESERVA } from './reserva-ads.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(resolve(aqui, 'fixtures/araguaina-4-nos.json'), 'utf8'));
const corrigido = aplicarReservaAds(fixture);
const codigoDe = (wf, nome) => wf.nodes.find((n) => n.name === nome).parameters.jsCode;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const ENV = { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade', META_ADS_TOKEN: 'tok-global', META_ADS_TOKEN_REDE: 'tok-rede' };

function configDe(wf, env = ENV) {
  const saida = new Function('$input', '$env', codigoDe(wf, 'Config'))({ all: () => [{ json: {} }] }, env);
  return saida[0].json.cfg;
}

/** Roda um nó Code com `$('Nó')`, `$input` e `this.helpers.httpRequest`. */
async function rodar(codigo, { cfg, contexto, entradas, http, env = ENV }) {
  const dolar = (nome) => ({
    first: () => ({ json: { cfg } }),
    all: () => (nome === 'Contexto do anuncio' ? contexto : [{ json: { cfg } }]),
  });
  const este = { helpers: { httpRequest: http } };
  return new AsyncFunction('$', '$input', '$env', codigo).call(este, dolar, { all: () => entradas }, env);
}

const ERRO = { json: { error: { message: '400 - "{\\"error\\":{\\"message\\":\\"Unsupported get request. Object with ID \'1\' does not exist, cannot be loaded due to missing permissions\\"}}"' } } };
const ctx = (url, ehAnuncio = true) => ({ json: { urlGraph: url, ehAnuncio, referral: {} } });
const ANUNCIO = { id: '120256235742530119', name: 'AN 01', campaign: { id: 'c1', name: '🎯 LEADS', objective: 'OUTCOME_LEADS' }, adset: { id: 's1', name: 'CAMPEÕES DA REDE' } };

test('o fluxo corrigido liga Graph → reserva → Normalizar, sem nó solto', () => {
  assert.deepEqual(corrigido.connections[NO_GRAPH].main[0], [{ node: NO_RESERVA, type: 'main', index: 0 }]);
  assert.deepEqual(corrigido.connections[NO_RESERVA].main[0], [{ node: 'Normalizar atribuicao', type: 'main', index: 0 }]);
  assert.equal(corrigido.nodes.filter((n) => n.name === NO_RESERVA).length, 1);
  assert.equal(JSON.stringify(aplicarReservaAds(corrigido)), JSON.stringify(corrigido)); // idempotente
});

test('Config não leva o token de reserva (o cfg é gravado em todo item e no histórico de execuções)', () => {
  const cfg = configDe(corrigido);
  assert.equal(cfg.tokenAds, 'tok-unidade');
  assert.equal(cfg.tokensReserva, undefined);
  assert.ok(!codigoDe(corrigido, 'Config').includes('REDE'));
});

test('ANTES: anúncio de outra conta volta com erro e a campanha fica vazia', async () => {
  const cfg = configDe(fixture);
  const url = 'https://graph.facebook.com/v23.0/1';
  const norm = await rodar(codigoDe(fixture, 'Normalizar atribuicao'), { cfg, contexto: [ctx(url)], entradas: [ERRO] });
  assert.equal(norm[0].json.atribuicao.campanhaNome, null);
  assert.ok(norm[0].json.atribuicao.erroGraph);
});

test('DEPOIS: o token de reserva resolve e a campanha chega ao Normalizar', async () => {
  const cfg = configDe(corrigido);
  const url = 'https://graph.facebook.com/v23.0/120256235742530119';
  const chamadas = [];
  const http = async (o) => {
    chamadas.push(o);
    if (o.headers.Authorization === 'Bearer tok-rede') return ANUNCIO;
    throw new Error('sem permissão');
  };
  const reserva = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx(url)], entradas: [ERRO], http });
  assert.equal(reserva.length, 1);
  assert.equal(reserva[0].json.campaign.name, '🎯 LEADS');
  const norm = await rodar(codigoDe(corrigido, 'Normalizar atribuicao'), { cfg, contexto: [ctx(url)], entradas: reserva });
  assert.equal(norm[0].json.atribuicao.campanhaNome, '🎯 LEADS');
  assert.equal(norm[0].json.atribuicao.conjuntoNome, 'CAMPEÕES DA REDE');
  assert.equal(norm[0].json.atribuicao.erroGraph, null);
  // o token vai no header, nunca na URL
  assert.ok(chamadas.every((c) => !JSON.stringify({ url: c.url, qs: c.qs }).includes('tok-')));
});

test('item que já voltou bom passa direto, sem chamar o Graph de novo (ordem preservada)', async () => {
  const cfg = configDe(corrigido);
  const bom = { json: { id: '9', name: 'AN 9', campaign: { id: 'c', name: 'C9' } } };
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx('u1'), ctx('u2'), ctx('u3')], entradas: [bom, ERRO, bom], http });
  assert.equal(n, 1);
  assert.deepEqual(saida.map((s) => s.json.id), ['9', ANUNCIO.id, '9']);
});

test('nenhum token de reserva serve: devolve o item ORIGINAL com o erro (comportamento de hoje)', async () => {
  const cfg = configDe(corrigido);
  const http = async () => { throw new Error('400'); };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx('u')], entradas: [ERRO], http });
  assert.equal(saida[0], ERRO);
});

test('sem reserva configurada não chama nada; mesmo anúncio repetido no lote consulta uma vez só', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx('u')], entradas: [ERRO], http, env: { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade' } });
  assert.equal(n, 0);
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx('u'), ctx('u')], entradas: [ERRO, ERRO], http });
  assert.equal(n, 1);
});

test('reserva igual ao token da unidade é ignorada (não repete a mesma consulta que falhou)', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx('u')], entradas: [ERRO], http, env: { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade', META_ADS_TOKEN: 'tok-unidade' } });
  assert.equal(n, 0);
});

test('recusa fluxo ligado a outro destino (não rearranja o que não conhece)', () => {
  const estranho = JSON.parse(JSON.stringify(fixture));
  estranho.connections[NO_GRAPH].main[0] = [{ node: 'Outro', type: 'main', index: 0 }];
  assert.throws(() => aplicarReservaAds(estranho), /esperava só/);
});

test('post/reel orgânico (ehAnuncio=false) falha no Graph de propósito: não gasta chamada de reserva', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx('u', false)], entradas: [ERRO], http });
  assert.equal(n, 0);
  assert.equal(saida[0], ERRO);
});

test('aplicarNoN8n: valida o lote inteiro antes do 1º PUT e recusa fluxo editado depois da exportação', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const chamadas = [];
  const vivo = { a: '2026-12-01', b: '2026-12-02' };
  const fetchImpl = async (url, o = {}) => {
    chamadas.push(`${o.method || 'GET'} ${url.split('/').pop()}`);
    return { ok: true, status: 200, json: async () => ({ updatedAt: vivo[url.split('/').pop()] }) };
  };
  const mk = (id, updatedAt) => ({ original: { id, name: id, updatedAt }, novo: { id, name: id, nodes: [], connections: {}, settings: { executionOrder: 'v1', binaryMode: 'x' } } });
  const opcoes = { fetchImpl, base: 'http://n8n/api/v1', chave: 'k' };
  // b foi editado no n8n depois da exportação: nenhum PUT, nem o de a
  await assert.rejects(aplicarNoN8n([mk('a', '2026-12-01'), mk('b', '2026-11-30')], opcoes), /editado no n8n/);
  assert.ok(!chamadas.some((c) => c.startsWith('PUT')));
  chamadas.length = 0;
  assert.deepEqual(await aplicarNoN8n([mk('a', '2026-12-01'), mk('b', '2026-12-02')], opcoes), ['a', 'b']);
  assert.deepEqual(chamadas, ['GET a', 'GET b', 'PUT a', 'PUT b']); // todos os GET antes dos PUT
  await assert.rejects(aplicarNoN8n([mk('a', '2026-12-01')], { ...opcoes, chave: '' }), /exige N8N_API_URL/);
});
