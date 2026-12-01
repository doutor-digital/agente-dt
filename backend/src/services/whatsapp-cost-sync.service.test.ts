process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { prisma } from '../lib/prisma.js';
import { _limparCacheMoedaWaba } from './meta-analytics.service.js';
import { syncUnitWhatsappCosts } from './whatsapp-cost-sync.service.js';

const unit = { id: 'u1', slug: 'doutor-hernia-taubate', metaWabaId: 'W-SYNC', metaAccessToken: 'token-de-teste' };
const originais = new Map<string, PropertyDescriptor | undefined>();
function falso(modelo: string, metodos: Record<string, unknown>): void {
  if (!originais.has(modelo)) originais.set(modelo, Object.getOwnPropertyDescriptor(prisma, modelo));
  Object.defineProperty(prisma, modelo, { value: metodos, configurable: true, writable: true });
}

interface Gravado { create: Record<string, unknown>; update: Record<string, unknown> }
let custosGravados: Gravado[];
let templatesGravados: Gravado[];
let chamadas: string[];

function templatesDaMeta(n: number): unknown {
  return { data: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `modelo${i}`, language: 'pt_BR', category: 'MARKETING', status: 'APPROVED' })) };
}
const PRECOS = { data: [{ start: 1_700_000_000, end: 1_700_086_400, data_points: [{ pricing_category: 'MARKETING', pricing_type: 'REGULAR', country: 'BR', volume: 100, cost: 32.17 }] }] };
const ANALISE = { data: [{ start: 1_700_000_000, end: 1_700_086_400, data_points: [{ template_id: 't0', sent: 10, delivered: 9, read: 5, clicked: 1 }] }] };

function meta(moeda: { status: number; body: unknown }): void {
  mock.method(axios, 'get', async (url: string) => {
    chamadas.push(url.replace('https://graph.facebook.com/v25.0/', ''));
    if (url.endsWith('/W-SYNC')) return { status: moeda.status, data: moeda.body };
    if (url.endsWith('/pricing_analytics')) return { status: 200, data: PRECOS };
    if (url.endsWith('/message_templates')) return { status: 200, data: templatesDaMeta(25) };
    if (url.endsWith('/template_analytics')) return { status: 200, data: ANALISE };
    return { status: 404, data: {} };
  });
}

beforeEach(() => {
  _limparCacheMoedaWaba();
  custosGravados = [];
  templatesGravados = [];
  chamadas = [];
  falso('whatsappCostDaily', { upsert: async (a: Gravado) => void custosGravados.push(a), findUnique: async () => null });
  falso('whatsappTemplateDaily', { upsert: async (a: Gravado) => void templatesGravados.push(a), findUnique: async () => null });
});
afterEach(() => {
  mock.restoreAll();
  for (const [modelo, d] of originais) {
    if (d) Object.defineProperty(prisma, modelo, d);
    else delete (prisma as unknown as Record<string, unknown>)[modelo];
  }
  originais.clear();
});

test('moeda BRL descoberta: o custo e os templates saem gravados com BRL', async () => {
  meta({ status: 200, body: { currency: 'BRL' } });
  const r = await syncUnitWhatsappCosts(unit);
  assert.equal(r.currencyError, null);
  assert.equal(r.currency, 'BRL');
  assert.equal(custosGravados.length, 1);
  assert.equal(custosGravados[0].create.currency, 'BRL');
  assert.equal(custosGravados[0].update.currency, 'BRL');
  assert.equal(templatesGravados[0].create.currency, 'BRL');
  assert.equal(chamadas.filter((c) => c === 'W-SYNC').length, 1, 'a moeda é pedida UMA vez por unidade');
});

test('moeda da WABA falhou (token sem permissão): custo NÃO é gravado, templates SIM, sem repetir por template', async () => {
  meta({ status: 403, body: { error: { message: 'sem permissão' } } });
  const r = await syncUnitWhatsappCosts(unit);
  assert.match(r.currencyError ?? '', /moeda da WABA indisponível/);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /custo NÃO gravado/.test(e)), 'o motivo fica visível no resultado');
  assert.equal(custosGravados.length, 0, 'nada de custo em USD por palpite');
  assert.equal(chamadas.some((c) => c.endsWith('/pricing_analytics')), false, 'nem chama o pricing sem a moeda');
  // as contagens dos templates (sent/delivered/read) NÃO dependem de moeda e foram gravadas
  assert.ok(templatesGravados.length >= 1);
  assert.equal(templatesGravados[0].create.sent, 10);
  assert.equal(templatesGravados[0].create.delivered, 9);
  assert.equal('currency' in templatesGravados[0].create, false);
  assert.equal('currency' in templatesGravados[0].update, false, 'não mexe no rótulo que já existe');
  // 25 templates = 3 lotes; nada de uma chamada por template, nem a moeda de novo
  assert.equal(chamadas.filter((c) => c.endsWith('/template_analytics')).length, 3);
  assert.equal(chamadas.filter((c) => c === 'W-SYNC').length, 1);
});

test('modo seco: não grava nada e conta as linhas que trocariam de moeda', async () => {
  meta({ status: 200, body: { currency: 'BRL' } });
  falso('whatsappCostDaily', { upsert: async () => assert.fail('seco não grava'), findUnique: async () => ({ currency: 'USD' }) });
  falso('whatsappTemplateDaily', { upsert: async () => assert.fail('seco não grava'), findUnique: async () => null });
  const r = await syncUnitWhatsappCosts(unit, { dryRun: true });
  assert.equal(r.rowsCurrencyWouldChange, 1);
  assert.equal(r.pricingRowsUpserted, 0);
});
