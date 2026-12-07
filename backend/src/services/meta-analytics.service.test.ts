process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  _limparCacheMoedaWaba,
  extractCost,
  fetchPricingAnalytics,
  fetchTemplateAnalytics,
  fetchWabaCurrency,
  normalizarMoeda,
} from './meta-analytics.service.js';

const unit = (waba: string) => ({ metaWabaId: waba, metaAccessToken: 'token-de-teste' });

/** Responde por URL: `/{waba}` = moeda; `/{waba}/pricing_analytics` = custos. */
function falarComAMeta(opts: { currency?: unknown; currencyStatus?: number; pricing?: unknown }) {
  const chamadas: string[] = [];
  mock.method(axios, 'get', async (url: string) => {
    chamadas.push(url);
    if (url.endsWith('/pricing_analytics')) return { status: 200, data: opts.pricing };
    return { status: opts.currencyStatus ?? 200, data: opts.currency === undefined ? { error: { message: 'sem permissão' } } : { currency: opts.currency } };
  });
  return chamadas;
}

const PRECOS = {
  data: [
    {
      start: 1_700_000_000,
      end: 1_700_086_400,
      data_points: [
        { start: 1_700_000_000, end: 1_700_086_400, pricing_category: 'MARKETING', pricing_type: 'REGULAR', country: 'BR', volume: 100, cost: 32.17 },
      ],
    },
  ],
};

beforeEach(() => _limparCacheMoedaWaba());
afterEach(() => mock.restoreAll());

test('extractCost: número puro NÃO é USD (moeda desconhecida = null); objeto traz a própria moeda', () => {
  assert.deepEqual(extractCost(12.5), { amount: 12.5, currency: null });
  assert.deepEqual(extractCost('3.2'), { amount: 3.2, currency: null });
  assert.deepEqual(extractCost(undefined), { amount: 0, currency: null });
  assert.deepEqual(extractCost({ value: 4, currency: 'brl' }), { amount: 4, currency: 'BRL' });
});

test('normalizarMoeda: só ISO 4217 de 3 letras', () => {
  assert.equal(normalizarMoeda(' usd '), 'USD');
  assert.equal(normalizarMoeda('REAL'), null);
  assert.equal(normalizarMoeda(undefined), null);
});

test('com a moeda da WABA em BRL as linhas saem BRL (antes saíam USD); valor não muda', async () => {
  falarComAMeta({ pricing: PRECOS });
  const r = await fetchPricingAnalytics(unit('waba-brl'), { start: 1, end: 2, currency: 'BRL' });
  assert.equal(r.ok, true);
  assert.equal(r.data?.currency, 'BRL');
  assert.equal(r.data?.rows[0].currency, 'BRL');
  assert.equal(r.data?.rows[0].costUsd, 32.17);
});

test('com a moeda USD segue USD; o fetch NÃO pergunta a moeda de novo (quem chama resolve uma vez)', async () => {
  const chamadas = falarComAMeta({ pricing: PRECOS });
  const r = await fetchPricingAnalytics(unit('waba-usd'), { start: 1, end: 2, currency: 'USD' });
  assert.equal(r.data?.rows[0].currency, 'USD');
  assert.equal(chamadas.filter((u) => !u.endsWith('/pricing_analytics')).length, 0);
});

test('sem moeda informada não grava custo (nada de palpite em USD)', async () => {
  falarComAMeta({ pricing: PRECOS });
  const r = await fetchPricingAnalytics(unit('waba-sem-moeda'), { start: 1, end: 2, currency: '' });
  assert.equal(r.ok, false);
  assert.equal(r.data, undefined);
});

test('fetchWabaCurrency: sem permissão é erro (não USD)', async () => {
  falarComAMeta({ currencyStatus: 403 });
  const r = await fetchWabaCurrency(unit('waba-sem-permissao'));
  assert.equal(r.ok, false);
});

test('a moeda da WABA é pedida uma vez por WABA (cache)', async () => {
  const chamadas = falarComAMeta({ currency: 'BRL', pricing: PRECOS });
  await fetchWabaCurrency(unit('waba-cache'));
  await fetchWabaCurrency(unit('waba-cache'));
  await fetchWabaCurrency(unit('waba-cache'));
  assert.equal(chamadas.filter((u) => !u.endsWith('/pricing_analytics')).length, 1);
});

test('moeda inválida da Meta vira erro, não USD', async () => {
  falarComAMeta({ currency: 'dólar' });
  const r = await fetchWabaCurrency(unit('waba-estranha'));
  assert.equal(r.ok, false);
});

test('template_analytics com os insights de modelo desligados (1/4182004): sem erro, e AVISA que desligou (rows vazio não é «ninguém enviou»)', async () => {
  mock.method(axios, 'get', async () => ({ status: 400, data: { error: { message: 'x', code: 1, error_subcode: 4182004 } } }));
  const r = await fetchTemplateAnalytics(unit('waba-sem-insights'), { start: 1, end: 2, templateIds: ['1'] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, { rows: [], insightsDesligados: true });
  // outro erro da Meta segue sendo erro
  mock.method(axios, 'get', async () => ({ status: 400, data: { error: { message: 'y', code: 100 } } }));
  const e = await fetchTemplateAnalytics(unit('waba-sem-insights'), { start: 1, end: 2, templateIds: ['1'] });
  assert.equal(e.ok, false);
});
