/**
 * Ponta a ponta POR CONTROLADOR (os 4 handlers de verdade, parser de verdade, HTTP de verdade; só o banco é falso): chave desligada = o handler segue como sempre;
 * chave ligada = 401/429 antes de qualquer trabalho. Cada requisição aqui para o handler cedo (corpo inválido, sem lead…) para não depender de banco nem de IA.
 */
import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import express, { type Request } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { invalidarAutomacoes, recarregarAutomacoes } from '../lib/automacoes-estado.js';
import { parserDoWebhookKommo } from '../lib/parser-webhook-kommo.js';
import { LIMITE_POR_UNIDADE_POR_MIN, segredoDoWebhook } from '../lib/webhook-entrada.js';
import { handleKommoWebhook } from './webhook.controller.js';
import { handleSalesbotWebhook } from './salesbot.controller.js';
import { handleWidgetRequest } from './widget.controller.js';
import { handleMetaVerify, handleMetaWebhook } from './meta.controller.js';
import { handleInstagramVerify, handleInstagramWebhook } from './instagram.controller.js';
import { guardarCorpoCruSeForRota } from '../lib/corpo-cru-webhook.js';

const MESTRE = 'mestre-de-teste-ponta-a-ponta-'.padEnd(48, 'z');
const CHAVE_INTERNA = 'chave-de-servico-de-teste-0123456789';
const WIDGET_SECRET = 'segredo-da-integracao-do-widget';
const APP_SECRET = 'app-secret-da-ua';
const RETURN_URL = 'https://conta1.kommo.com/api/v4/salesbot/1/continue/2';

const UA = { id: 'ua', slug: 'ua', isActive: true, kommoSubdomain: 'conta1', kommoWidgetReplyEnabled: true, kommoWidgetSecret: WIDGET_SECRET, metaAppSecret: APP_SECRET, metaVerifyToken: 'verifica-meta', igVerifyToken: 'verifica-ig', fbVerifyToken: 'verifica-fb' };
const UB = { id: 'ub', slug: 'ub', isActive: true, kommoSubdomain: 'conta1', kommoWidgetReplyEnabled: true, kommoWidgetSecret: WIDGET_SECRET, metaAppSecret: null };
const UC = { id: 'uc', slug: 'uc', isActive: true, kommoSubdomain: 'conta2', kommoWidgetReplyEnabled: false, kommoWidgetSecret: null, metaAppSecret: null, igAppSecret: 'segredo-so-do-instagram', fbAppSecret: 'segredo-so-do-facebook' };
const DEFAULT = { id: 'ud', slug: 'default', isActive: true, kommoSubdomain: 'conta1', kommoWidgetReplyEnabled: false, kommoWidgetSecret: null, metaAppSecret: null };
const UNIDADES = [UA, UB, UC, DEFAULT];

let consultasDeIrmas = 0;
let linhas: Array<{ automacao: string; estado: string; unit: { slug: string } }> = [];
let servidor: Server;
let base = '';
const salvo: Record<string, string | undefined> = {};
const originais: Array<[Record<string, unknown>, string, unknown]> = [];

async function estados(l: Array<[slug: string, automacao: 'webhook-exige-segredo' | 'webhook-meta-exige-assinatura', estado: 'ligado' | 'seco' | 'desligado']>) {
  linhas = l.map(([slug, automacao, estado]) => ({ automacao, estado, unit: { slug } }));
  invalidarAutomacoes();
  await recarregarAutomacoes();
}

before(async () => {
  for (const k of ['WEBHOOK_SEGREDO_MESTRE', 'INTERNAL_API_KEY']) salvo[k] = process.env[k];
  process.env.WEBHOOK_SEGREDO_MESTRE = MESTRE;
  process.env.INTERNAL_API_KEY = CHAVE_INTERNA;
  mock.method(logger, 'warn', () => undefined);
  mock.method(logger, 'info', () => undefined);
  mock.method(logger, 'error', () => undefined);
  // (os delegates do Prisma não aceitam `mock.method`: troca por atribuição, como os outros testes, e devolve no `after`)
  const p = prisma as unknown as Record<string, Record<string, unknown>>;
  for (const [modelo, nome, fn] of [
    ['unitAutomacao', 'findMany', async () => linhas],
    ['unit', 'findUnique', async (args: { where: { slug?: string } }) => UNIDADES.find((u) => u.slug === args.where.slug) ?? null],
    ['unit', 'findMany', async (args: { where: { kommoSubdomain: string } }) => (consultasDeIrmas += 1, UNIDADES).filter((u) => u.kommoSubdomain === args.where.kommoSubdomain).map((u) => ({ slug: u.slug }))],
  ] as Array<[string, string, unknown]>) {
    originais.push([p[modelo]!, nome, p[modelo]![nome]]);
    p[modelo]![nome] = fn;
  }

  const app = express();
  app.use(['/api/webhooks/:unitSlug/kommo', '/api/webhooks/kommo'], parserDoWebhookKommo());
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  // igual ao server.ts (a mesma função): o corpo cru é guardado pelo CAMINHO das rotas da Meta, com ou sem query string
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => guardarCorpoCruSeForRota(req as Request & { rawBody?: Buffer }, buf) }));
  app.post('/api/webhooks/:unitSlug/kommo', handleKommoWebhook);
  app.post('/api/webhooks/kommo', handleKommoWebhook);
  app.post('/api/webhooks/:unitSlug/salesbot', handleSalesbotWebhook);
  app.post('/api/webhooks/:unitSlug/widget', handleWidgetRequest);
  app.post('/api/webhooks/:unitSlug/meta', handleMetaWebhook);
  app.post('/api/webhooks/:unitSlug/instagram', handleInstagramWebhook);
  app.post('/api/webhooks/:unitSlug/facebook', handleInstagramWebhook);
  app.get('/api/webhooks/:unitSlug/meta', handleMetaVerify);
  app.get('/api/webhooks/:unitSlug/instagram', handleInstagramVerify);
  app.get('/api/webhooks/:unitSlug/facebook', handleInstagramVerify);
  servidor = await new Promise<Server>((ok) => { const s = app.listen(0, () => ok(s)); });
  base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}/api/webhooks`;
});

after(async () => {
  await new Promise((ok) => servidor.close(ok));
  for (const [k, v] of Object.entries(salvo)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const [alvo, nome, original] of originais) alvo[nome] = original;
  mock.restoreAll();
});

const k = (slug: string) => segredoDoWebhook(slug, MESTRE)!;

async function postar(url: string, corpo: string, tipo: string, extra: Record<string, string> = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': tipo, ...extra }, body: corpo });
  return { status: r.status, corpo: (await r.json().catch(() => null)) as Record<string, unknown> | null, retryAfter: r.headers.get('retry-after') };
}
const form = (url: string, corpo: string, extra?: Record<string, string>) => postar(url, corpo, 'application/x-www-form-urlencoded', extra);
const json = (url: string, corpo: unknown, extra?: Record<string, string>) => postar(url, JSON.stringify(corpo), 'application/json', extra);

// ───────────────────────── webhook do Kommo ─────────────────────────

// corpo que o handler recusa SOZINHO e cedo (leadId não numérico): prova que a chamada passou do portão sem tocar em banco
const KOMMO_CORPO = (conta: string) => `account[subdomain]=${conta}&account[id]=1&leadId=abc`;

test('KOMMO desligado: sem segredo, sem conta, segredo errado — o handler segue como sempre (400 do próprio corpo, nunca 401/429)', async () => {
  await estados([]);
  for (const [url, corpo] of [
    [`${base}/ua/kommo`, 'leadId=abc'],
    [`${base}/ua/kommo?k=errado`, KOMMO_CORPO('outraconta')],
    [`${base}/ua/kommo?k=${k('ua')}`, KOMMO_CORPO('conta1')],
  ] as const) {
    const r = await form(url, corpo);
    assert.equal(r.status, 400, url);
    assert.deepEqual(r.corpo, { ok: false, error: 'invalid payload' });
  }
  assert.equal((await form(`${base}/inexistente/kommo`, 'x=1')).status, 404, 'slug que não existe segue 404');
  assert.equal(consultasDeIrmas, 0, 'chave desligada em toda a rede: o caminho do Kommo não ganha a consulta das unidades da conta');
});

test('KOMMO ligado: sem segredo, segredo errado, de outra unidade, conta diferente e entrada manual sem chave = 401; com prova passa do portão', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'ligado']]);
  const cenarios: Array<[string, string, Record<string, string>?]> = [
    [`${base}/ua/kommo`, KOMMO_CORPO('conta1')],
    [`${base}/ua/kommo?k=errado`, KOMMO_CORPO('conta1')],
    [`${base}/ua/kommo?k=${k('ub')}`, KOMMO_CORPO('conta1')],
    [`${base}/ua/kommo?k=${k('ua')}`, KOMMO_CORPO('outraconta')],
    [`${base}/ua/kommo?k=${k('ua')}`, 'account[subdomain]=conta1&leadId=5&text=cancela+tudo'],
  ];
  for (const [url, corpo, h] of cenarios) {
    const r = await form(url, corpo, h);
    assert.equal(r.status, 401, `${url} ${corpo}`);
    assert.deepEqual(r.corpo, { ok: false, error: 'unauthorized' });
  }
  const ok = await form(`${base}/ua/kommo?k=${k('ua')}`, KOMMO_CORPO('CONTA1'));
  assert.equal(ok.status, 400, 'passou do portão e parou no corpo inválido');
  assert.deepEqual(ok.corpo, { ok: false, error: 'invalid payload' });
});

test('KOMMO: unidade DESLIGADA da mesma conta de uma LIGADA também exige prova (a etapa do cartão pode trocar a unidade depois do portão), inclusive pela rota sem slug', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'ligado']]);
  assert.equal((await form(`${base}/ub/kommo`, KOMMO_CORPO('conta1'))).status, 401, 'entrou pela irmã sem prova');
  assert.equal((await form(`${base}/kommo`, KOMMO_CORPO('conta1'))).status, 401, 'rota sem slug cai em `default`, que divide a conta');
  assert.equal((await form(`${base}/ub/kommo?k=${k('ub')}`, KOMMO_CORPO('conta1'))).status, 400, 'com o segredo do slug cadastrado a irmã passa');
  assert.equal((await form(`${base}/kommo?k=${k('default')}`, KOMMO_CORPO('conta1'))).status, 400);
  await estados([]);
  assert.equal((await form(`${base}/ub/kommo`, KOMMO_CORPO('conta1'))).status, 400, 'ninguém ligado: como sempre');
});

test('KOMMO: um «ligado» já conhecido continua ligado quando a releitura do banco FALHA', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'ligado']]);
  assert.equal((await form(`${base}/ua/kommo`, KOMMO_CORPO('conta1'))).status, 401);
  const p = prisma as unknown as Record<string, Record<string, unknown>>;
  const boa = p.unitAutomacao!.findMany;
  p.unitAutomacao!.findMany = async () => { throw new Error('banco fora'); };
  try {
    invalidarAutomacoes();
    await recarregarAutomacoes();
    assert.equal((await form(`${base}/ua/kommo`, KOMMO_CORPO('conta1'))).status, 401, 'o mapa antigo segue valendo');
  } finally {
    p.unitAutomacao!.findMany = boa;
  }
});

test('KOMMO seco: anota e deixa passar', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'seco']]);
  const r = await form(`${base}/ua/kommo`, KOMMO_CORPO('conta1'));
  assert.equal(r.status, 400);
});

// ───────────────────────── Salesbot ─────────────────────────

test('SALESBOT: desligado segue como sempre; ligado exige o segredo da URL', async () => {
  await estados([]);
  const sem = await json(`${base}/ua/salesbot`, {});
  assert.equal(sem.status, 400);
  assert.equal(sem.corpo?.error, 'missing_fields');
  await estados([['ua', 'webhook-exige-segredo', 'ligado']]);
  assert.equal((await json(`${base}/ua/salesbot`, {})).status, 401);
  assert.equal((await json(`${base}/ua/salesbot?k=errado`, {})).status, 401);
  assert.equal((await json(`${base}/ua/salesbot?k=${k('ub')}`, {})).status, 401, 'segredo de outra unidade');
  assert.equal((await json(`${base}/ua/salesbot?k=${k('ua')}`, { ...{ account: { subdomain: 'outra' } } })).status, 401, 'conta diferente');
  const ok = await json(`${base}/ua/salesbot?k=${k('ua')}`, {});
  assert.equal(ok.status, 400);
  assert.equal(ok.corpo?.error, 'missing_fields', 'passou do portão e parou no corpo vazio');
});

// ───────────────────────── widget ─────────────────────────

const jwtDoWidget = (claims: Record<string, unknown>, segredo = WIDGET_SECRET) => jwt.sign({ subdomain: 'conta1', account_id: 1, entity_type: 'leads', entity_id: 9, ...claims }, segredo, { algorithm: 'HS256' });
const corpoWidget = (token?: string, retorno = RETURN_URL) => ({ ...(token ? { token } : {}), data: { message: 'oi' }, return_url: retorno });

test('WIDGET desligado: sem token, token inválido — segue permissivo como sempre (400 de «sem lead»); return_url fora do Kommo é recusado SEMPRE', async () => {
  await estados([]);
  for (const t of [undefined, 'lixo', jwtDoWidget({}, 'outro-segredo')]) {
    const r = await json(`${base}/ua/widget`, corpoWidget(t));
    assert.equal(r.status, 400);
    assert.equal(r.corpo?.error, 'lead not found in data');
  }
  const ruim = await json(`${base}/ua/widget`, corpoWidget(undefined, 'https://evil.example/api/v4/salesbot/1/continue/2'));
  assert.equal(ruim.status, 400);
  assert.equal(ruim.corpo?.error, 'invalid return_url');
});

test('WIDGET ligado: sem token, inválido, de outro segredo, de outra conta, sem validade e unidade sem segredo = 401; JWT certo passa do portão', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'ligado'], ['ub', 'webhook-exige-segredo', 'ligado']]);
  const recusados = [undefined, 'lixo', jwtDoWidget({}, 'outro-segredo'), jwtDoWidget({ subdomain: 'outraconta' }), jwt.sign({ subdomain: 'conta1' }, WIDGET_SECRET, { algorithm: 'HS256', noTimestamp: true })];
  for (const t of recusados) assert.equal((await json(`${base}/ua/widget`, corpoWidget(t))).status, 401);
  const certo = await json(`${base}/ua/widget`, corpoWidget(jwtDoWidget({})));
  assert.equal(certo.status, 400);
  assert.equal(certo.corpo?.error, 'lead not found in data');
  // unidade sem segredo da integração não consegue provar nada
  UB.kommoWidgetSecret = null as never;
  try {
    assert.equal((await json(`${base}/ub/widget`, corpoWidget(jwtDoWidget({})))).status, 401);
  } finally {
    UB.kommoWidgetSecret = WIDGET_SECRET as never;
  }
});

// ───────────────────────── Meta ─────────────────────────

const CORPO_META = '{"entry":[]}';
const assinatura = (corpo: string, segredo = APP_SECRET) => `sha256=${createHmac('sha256', segredo).update(corpo).digest('hex')}`;

test('META desligada: sem app secret passa, assinatura errada ou ausente 401, assinatura certa 200', async () => {
  await estados([]);
  const semSecret = await json(`${base}/ub/meta`, JSON.parse(CORPO_META));
  assert.equal(semSecret.status, 200);
  assert.equal(semSecret.corpo?.received, 0);
  const ausente = await postar(`${base}/ua/meta`, CORPO_META, 'application/json');
  assert.deepEqual([ausente.status, ausente.corpo?.error], [401, 'invalid_signature']);
  const falsa = await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': 'sha256=00' });
  assert.deepEqual([falsa.status, falsa.corpo?.error], [401, 'invalid_signature']);
  const certa = await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META) });
  assert.deepEqual([certa.status, certa.corpo?.received], [200, 0]);
  // a conferência vale também com `?x=1` (o corpo cru é guardado pelo caminho, sem a query): assinatura ausente ou falsa = 401, a certa = 200
  assert.equal((await postar(`${base}/ua/meta?x=1`, CORPO_META, 'application/json')).status, 401);
  assert.equal((await postar(`${base}/ua/meta/?x=1`, CORPO_META, 'application/json', { 'x-hub-signature-256': 'sha256=00' })).status, 401, 'barra final');
  assert.equal((await postar(`${base}/ua/META?x=1`, CORPO_META, 'application/json', { 'x-hub-signature-256': 'sha256=00' })).status, 401, 'caixa alta (o Express casa a mesma rota)');
  assert.equal((await postar(`${base}/ua/meta?x=1`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META) })).status, 200);
});

test('META ligada: sem app secret, sem corpo cru e assinatura ausente/falsa = 401; assinatura certa = 200', async () => {
  await estados([['ua', 'webhook-meta-exige-assinatura', 'ligado'], ['ub', 'webhook-meta-exige-assinatura', 'ligado']]);
  assert.deepEqual((await json(`${base}/ub/meta`, JSON.parse(CORPO_META))).corpo, { ok: false, error: 'unauthorized' }, 'unidade sem app secret');
  assert.equal((await postar(`${base}/ua/meta?x=1`, CORPO_META, 'application/json')).status, 401, '`?x=1` sem assinatura não pula a conferência');
  assert.equal((await postar(`${base}/ua/meta?x=1`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META) })).status, 200, '`?x=1` com a assinatura certa passa');
  assert.equal((await postar(`${base}/ua/meta`, CORPO_META, 'application/json')).status, 401, 'sem assinatura');
  assert.equal((await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': 'sha256=00' })).status, 401, 'assinatura falsa');
  assert.equal((await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META, 'outro') })).status, 401);
  const certa = await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META) });
  assert.deepEqual([certa.status, certa.corpo?.received], [200, 0]);
});

test('META ligada: 600+ POSTs com assinatura FALSA não derrubam a Meta verdadeira (nada de 429 para quem tem assinatura certa)', async () => {
  await estados([['ua', 'webhook-meta-exige-assinatura', 'ligado']]);
  let falsos429 = 0;
  for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN + 100; i += 1) {
    const r = await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': `sha256=${String(i).padStart(64, '0')}` });
    assert.ok(r.status === 401 || r.status === 429, String(r.status));
    if (r.status === 429) falsos429 += 1;
  }
  assert.ok(falsos429 > 0, 'o IP que insiste sem prova é freado (429), o que é o esperado');
  for (let i = 0; i < 20; i += 1) {
    const certa = await postar(`${base}/ua/meta`, CORPO_META, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_META) });
    assert.equal(certa.status, 200, 'a Meta verdadeira segue passando');
  }
});

// ───────────────────────── Instagram e Facebook (mesma chave da Meta) ─────────────────────────

const CORPO_IG = '{"object":"instagram","entry":[]}';
const ROTAS_SOCIAIS = ['instagram', 'facebook'] as const;

test('INSTAGRAM/FACEBOOK desligada: nada é recusado (sem assinatura, falsa, sem app secret, com ?x=1)', async () => {
  await estados([]);
  for (const rota of ROTAS_SOCIAIS) {
    for (const [unidade, extra, url] of [
      ['ua', {}, `${base}/ua/${rota}`],
      ['ua', { 'x-hub-signature-256': 'sha256=00' }, `${base}/ua/${rota}`],
      ['ua', {}, `${base}/ua/${rota}?x=1`],
      ['ub', {}, `${base}/ub/${rota}`],
    ] as Array<[string, Record<string, string>, string]>) {
      const r = await postar(url, CORPO_IG, 'application/json', extra);
      assert.deepEqual([r.status, r.corpo], [200, { ok: true, received: 0 }], `${rota} ${unidade} ${url.slice(base.length)}`);
    }
  }
});

test('INSTAGRAM/FACEBOOK seco: anota «RECUSARIA» com a rota e o motivo e deixa passar', async () => {
  await estados([['ua', 'webhook-meta-exige-assinatura', 'seco'], ['ub', 'webhook-meta-exige-assinatura', 'seco']]);
  const avisos = mock.method(logger, 'warn', () => undefined);
  try {
    for (const rota of ROTAS_SOCIAIS) {
      assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { 'x-hub-signature-256': 'sha256=00', 'x-forwarded-for': '198.51.100.21' })).status, 200);
      assert.equal((await postar(`${base}/ub/${rota}`, CORPO_IG, 'application/json', { 'x-forwarded-for': '198.51.100.21' })).status, 200, 'unidade sem app secret passa no seco');
    }
    const vistos = avisos.mock.calls.map((c) => c.arguments as unknown as [Record<string, unknown>, string]).filter(([, m]) => /RECUSARIA \(sem prova/.test(m)).map(([d]) => `${d.unit}|${d.canal}|${d.motivo}`).sort();
    assert.deepEqual(vistos, ['ua|facebook|meta_assinatura_invalida', 'ua|instagram|meta_assinatura_invalida', 'ub|facebook|meta_sem_app_secret', 'ub|instagram|meta_sem_app_secret']);
  } finally {
    avisos.mock.restore();
  }
});

test('INSTAGRAM/FACEBOOK ligada: sem app secret, assinatura ausente ou falsa, de outro segredo = 401 (também com ?x=1); a certa = 200', async () => {
  await estados([['ua', 'webhook-meta-exige-assinatura', 'ligado'], ['ub', 'webhook-meta-exige-assinatura', 'ligado']]);
  // IP próprio: o limite de chamadas sem prova por IP é do processo todo e os outros testes já gastaram o do 127.0.0.1
  const ip = { 'x-forwarded-for': '198.51.100.30' };
  for (const rota of ROTAS_SOCIAIS) {
    assert.deepEqual((await json(`${base}/ub/${rota}`, JSON.parse(CORPO_IG), ip)).corpo, { ok: false, error: 'unauthorized' }, `${rota}: unidade sem app secret`);
    assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', ip)).status, 401, `${rota}: sem assinatura`);
    assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': 'sha256=00' })).status, 401, `${rota}: falsa`);
    assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': assinatura(CORPO_IG, 'outro') })).status, 401, `${rota}: de outro segredo`);
    assert.equal((await postar(`${base}/ua/${rota}?x=1`, CORPO_IG, 'application/json', ip)).status, 401, `${rota}?x=1 sem assinatura não pula`);
    assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG + ' ', 'application/json', { ...ip, 'x-hub-signature-256': assinatura(CORPO_IG) })).status, 401, `${rota}: assinatura de outro corpo`);
    const certa = await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': assinatura(CORPO_IG) });
    assert.deepEqual([certa.status, certa.corpo], [200, { ok: true, received: 0 }], `${rota}: assinatura certa`);
    assert.equal((await postar(`${base}/ua/${rota}?x=1`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': assinatura(CORPO_IG) })).status, 200, `${rota}?x=1 com assinatura certa`);
  }
});

test('INSTAGRAM/FACEBOOK ligada: a chave do Kommo ligada NÃO liga a da Meta (as rotas não passam a exigir assinatura)', async () => {
  await estados([['ua', 'webhook-exige-segredo', 'ligado']]);
  for (const rota of ROTAS_SOCIAIS) assert.equal((await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json')).status, 200, rota);
});

test('INSTAGRAM/FACEBOOK ligada: 600+ POSTs com assinatura FALSA não derrubam a Meta verdadeira (o balde da unidade não é gasto)', async () => {
  await estados([['ua', 'webhook-meta-exige-assinatura', 'ligado']]);
  for (const rota of ROTAS_SOCIAIS) {
    for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN + 100; i += 1) {
      const r = await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { 'x-hub-signature-256': `sha256=${String(i).padStart(64, '0')}` });
      assert.ok(r.status === 401 || r.status === 429, String(r.status));
    }
  }
  // o IP que insiste sem prova está freado, mas quem tem a assinatura certa NÃO conta contra esse limite nem gasta o balde da unidade
  for (const rota of ROTAS_SOCIAIS) {
    for (let i = 0; i < 20; i += 1) {
      const certa = await postar(`${base}/ua/${rota}`, CORPO_IG, 'application/json', { 'x-hub-signature-256': assinatura(CORPO_IG) });
      assert.equal(certa.status, 200, `${rota}: a Meta verdadeira segue passando`);
    }
  }
});

test('DESAFIO de cadastro (GET hub.challenge) segue respondendo nas três rotas, com a chave da Meta desligada e ligada', async () => {
  for (const estado of ['desligado', 'ligado'] as const) {
    await estados(estado === 'ligado' ? [['ua', 'webhook-meta-exige-assinatura', 'ligado']] : []);
    for (const [rota, token] of [['meta', 'verifica-meta'], ['instagram', 'verifica-ig'], ['facebook', 'verifica-fb']] as const) {
      const certo = await fetch(`${base}/ua/${rota}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=desafio-123`);
      assert.deepEqual([certo.status, await certo.text()], [200, 'desafio-123'], `${rota} (${estado})`);
      const errado = await fetch(`${base}/ua/${rota}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=desafio-123`);
      assert.equal(errado.status, 403, `${rota} com token errado (${estado})`);
    }
  }
});

test('INSTAGRAM/FACEBOOK: a rota é lida igual pelo servidor e pelo controlador — `/facebook/`, `/FACEBOOK` e `/facebook?x=1` usam o app secret do FACEBOOK, não o do Instagram', async () => {
  await estados([['uc', 'webhook-meta-exige-assinatura', 'ligado']]);
  const ip = { 'x-forwarded-for': '198.51.100.40' };
  const doFb = assinatura(CORPO_IG, 'segredo-so-do-facebook');
  const doIg = assinatura(CORPO_IG, 'segredo-so-do-instagram');
  for (const caminho of ['facebook', 'facebook/', 'FACEBOOK', 'Facebook/', 'facebook?x=1', 'facebook/?x=1']) {
    const certa = await postar(`${base}/uc/${caminho}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': doFb });
    assert.deepEqual([certa.status, certa.corpo], [200, { ok: true, received: 0 }], `/${caminho} com o segredo do Facebook`);
    const errada = await postar(`${base}/uc/${caminho}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': doIg });
    assert.equal(errada.status, 401, `/${caminho} com o segredo do Instagram`);
  }
  for (const caminho of ['instagram', 'instagram/', 'INSTAGRAM?x=1']) {
    assert.equal((await postar(`${base}/uc/${caminho}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': doIg })).status, 200, `/${caminho} com o segredo do Instagram`);
    assert.equal((await postar(`${base}/uc/${caminho}`, CORPO_IG, 'application/json', { ...ip, 'x-hub-signature-256': doFb })).status, 401, `/${caminho} com o segredo do Facebook`);
  }
});

test('META: cabeçalho de assinatura com 64 caracteres que NÃO são hexadecimais dá 401, não derruba o handler (chave desligada e ligada)', async () => {
  const lixo = { 'x-hub-signature-256': `sha256=${'z'.repeat(64)}`, 'x-forwarded-for': '198.51.100.41' };
  for (const [rota, estado] of [['meta', 'desligado'], ['meta', 'ligado'], ['instagram', 'ligado']] as const) {
    await estados(estado === 'ligado' ? [['ua', 'webhook-meta-exige-assinatura', 'ligado']] : []);
    const r = await postar(`${base}/ua/${rota}`, CORPO_META, 'application/json', lixo);
    assert.equal(r.status, 401, `${rota} (${estado})`);
  }
});

// ───────────────────────── corpo que não é JSON não pula a conferência da Meta ─────────────────────────

test('META: o TIPO do corpo não pula a conferência — form-urlencoded, texto, sem Content-Type e corpo vazio, sem assinatura, em unidade COM app secret = 401 (chave desligada, seca e ligada)', async () => {
  const ip = { 'x-forwarded-for': '198.51.100.50' };
  const semAssinatura = async () => {
    const saidas: Array<[string, number]> = [];
    const f = async (nome: string, tipo: string | null, corpo: string | Uint8Array) => {
      const r = await fetch(`${base}/ua/meta`, { method: 'POST', headers: { ...(tipo ? { 'content-type': tipo } : {}), ...ip }, body: corpo as string });
      saidas.push([nome, r.status]);
    };
    await f('form', 'application/x-www-form-urlencoded', 'entry=1&a=b');
    await f('form com ?x=1 no corpo', 'application/x-www-form-urlencoded', 'entry[0][id]=1');
    await f('texto', 'text/plain', '{"entry":[]}');
    await f('sem content-type', null, new Uint8Array([123, 125]));
    await f('json vazio', 'application/json', '');
    await f('tipo esquisito', 'application/x-qualquer-coisa', '{"entry":[]}');
    return saidas;
  };
  for (const estado of [[], [['ua', 'webhook-meta-exige-assinatura', 'seco']], [['ua', 'webhook-meta-exige-assinatura', 'ligado']]] as Array<Array<['ua', 'webhook-meta-exige-assinatura', 'seco' | 'ligado']>>) {
    await estados(estado);
    const rotulo = estado[0]?.[2] ?? 'desligado';
    for (const [nome, status] of await semAssinatura()) assert.equal(status, 401, `${nome} (${rotulo})`);
  }
  // com assinatura (mesmo a certa) num corpo que não é JSON também não vale: o servidor não guarda os bytes assinados
  await estados([]);
  const certaMasForm = await fetch(`${base}/ua/meta`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...ip, 'x-hub-signature-256': assinatura('entry=1') }, body: 'entry=1' });
  assert.equal(certaMasForm.status, 401);
});

test('META: a Meta de verdade (JSON assinado) segue 200 com a chave desligada, seca e ligada, e o JSON com charset também', async () => {
  const ip = { 'x-forwarded-for': '198.51.100.51' };
  for (const estado of [[], [['ua', 'webhook-meta-exige-assinatura', 'seco']], [['ua', 'webhook-meta-exige-assinatura', 'ligado']]] as Array<Array<['ua', 'webhook-meta-exige-assinatura', 'seco' | 'ligado']>>) {
    await estados(estado);
    for (const tipo of ['application/json', 'application/json; charset=utf-8']) {
      const r = await postar(`${base}/ua/meta`, CORPO_META, tipo, { ...ip, 'x-hub-signature-256': assinatura(CORPO_META) });
      assert.deepEqual([r.status, r.corpo?.received], [200, 0], `${tipo} (${estado[0]?.[2] ?? 'desligado'})`);
    }
  }
});

test('META desligada: o que NÃO muda — unidade sem app secret e as rotas /instagram e /facebook seguem aceitando corpo de qualquer tipo, sem assinatura', async () => {
  await estados([]);
  const ip = { 'x-forwarded-for': '198.51.100.52' };
  const form = (rota: string, unidade: string) => fetch(`${base}/${unidade}/${rota}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...ip }, body: 'entry=1' });
  assert.equal((await form('meta', 'ub')).status, 200, '/meta de unidade sem secret');
  for (const rota of ['instagram', 'facebook']) {
    assert.equal((await form(rota, 'ua')).status, 200, `/${rota} de unidade com secret`);
    assert.equal((await form(rota, 'ub')).status, 200, `/${rota} de unidade sem secret`);
  }
  // secret em branco (só espaços) vale como «sem secret», como no Instagram/Facebook
  UB.metaAppSecret = '   ' as unknown as null;
  try {
    assert.equal((await form('meta', 'ub')).status, 200, 'secret só de espaços = sem secret (form)');
    assert.equal((await json(`${base}/ub/meta`, JSON.parse(CORPO_META), ip)).status, 200, 'secret só de espaços = sem secret (JSON sem assinatura)');
  } finally {
    UB.metaAppSecret = null;
  }
});
