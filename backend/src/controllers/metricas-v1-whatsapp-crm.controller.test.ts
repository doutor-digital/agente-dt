/**
 * WhatsApp «plug and play» na API de métricas: a WABA e o token vêm de units, do CRM (WABA) e do ambiente (tokens), WABA dividida entre clínicas conta UMA vez, e os
 * modelos de conta do aplicativo WhatsApp Business (que a Meta nunca mede) saem dos envios registrados pelo CRM, com o código `modelos_conta_app_business`.
 * Portas falsas: Chatwoot (sessão), banco, Graph (axios e fetch) e a leitura do CRM. Nenhum token, id de WABA ou de conta real.
 */
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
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

const PERFIS: Record<string, unknown> = { admin: { id: 1, name: 'Suzanne', email: 's@dd.com', accounts: [{ id: 1, role: 'administrator' }] } };
/** quais WABAs são de conta do aplicativo (`is_on_biz_app`): o que a Graph responde em /phone_numbers */
let ehApp: Record<string, boolean> = {};
let chamadasFb: string[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? new Response(JSON.stringify(PERFIS[headers['access-token']!]), { status: 200 }) : new Response('{}', { status: 401 });
  if (u.startsWith('https://graph.facebook.com/') && u.includes('/phone_numbers')) {
    chamadasFb.push(u);
    const waba = decodeURIComponent(new URL(u).pathname.split('/')[2] ?? '');
    return waba in ehApp ? new Response(JSON.stringify({ data: [{ id: 'n1', is_on_biz_app: ehApp[waba] }] }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 100 } }), { status: 400 });
  }
  return new Response('{"payload":[]}', { status: 200 });
}) as typeof fetch;

const U = await import('../lib/chatwoot-unidades.js');
const { prisma } = await import('../lib/prisma.js');
const { _esquecerSondas } = await import('../lib/whatsapp-modelos-insights.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { _usarLeitorDoCrm } = await import('../lib/instagram-credencial.js');
const { _esquecerTipoDaConta } = await import('../lib/whatsapp-conta-app.js');
const { _esquecerModelosDoCrm, agregarModelosDoCrm, diferencaCrmMeta } = await import('../lib/whatsapp-modelos-crm.js');
const C = await import('../lib/whatsapp-credencial.js');
const { fontesV1Handler, whatsappModelosV1Handler, whatsappCustosV1Handler } = await import('./metricas-v1.controller.js');
const { syncAllUnitsWhatsappCosts } = await import('../services/whatsapp-cost-sync.service.js');
const { _limparCacheMoedaWaba } = await import('../services/meta-analytics.service.js');

const A = 'doutor-hernia-parauapebas';
const B = 'doutor-hernia-bebedouro';
const cfg = (slug: string, sufixo: string, caixa: number, wabaId: string | null) => ({
  ...U.SEMENTE_PARAUAPEBAS, slug, contaId: null, subdominio: null, prefixoModelos: `${sufixo.toLowerCase()}_`, envSufixo: sufixo, usuarioCelularId: null, gerenteId: null,
  metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId, caixas: [{ id: caixa, tipo: 'cloud' as const }],
});
const TOKEN = 'EAAG-token-secreto-nao-pode-vazar';
type Un = { id: string; slug: string; name: string; metaWabaId: string | null; metaAccessToken: string | null; igUserId: null; igAccessToken: null; isActive?: boolean };
let unidades: Un[] = [];
let linhasModelo: Array<Record<string, any>> = [];
let linhasCrm: Array<{ dia: string; modelo: string; idioma: string; status: number; n: number }> = [];
const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const SYNC = new Date(Date.now() - 3600_000);

function semear() {
  const falso = {
    unit: {
      findMany: async (a: any) => unidades.filter((x) => (!a.where.slug || a.where.slug.in.includes(x.slug)) && (!a.where.isActive || x.isActive !== false)).sort((p, q) => p.slug.localeCompare(q.slug)),
      count: async (a: any) => unidades.filter((x) => a.where.slug.in.includes(x.slug) && (!a.where.isActive || x.isActive !== false)).length,
    },
    whatsappCostDaily: { findMany: async () => [], findFirst: async () => null, groupBy: async () => [] },
    whatsappTemplateDaily: {
      findMany: async (a: any) => linhasModelo.filter((l) => a.where.unitId.in.includes(l.unitId) && l.date >= a.where.date.gte && l.date <= a.where.date.lte),
      groupBy: async (a: any) => [...new Set(linhasModelo.filter((l) => a.where.unitId.in.includes(l.unitId)).map((l) => l.unitId))].map((unitId) => ({ unitId, _max: { syncedAt: SYNC } })),
    },
    instagramFotoDiaria: { findFirst: async () => null, findMany: async () => [] },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
}

const ENV_ORIGINAL = { ...process.env };
beforeEach(() => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null)]); // uma unidade só na conta do ambiente: os números do CRM são dela
  _esquecerSondas();
  _esquecerSessoesConferidas();
  _esquecerTipoDaConta();
  _esquecerModelosDoCrm();
  _limparCacheMoedaWaba();
  unidades = [
    { id: 'u-a', slug: A, name: 'Parauapebas', metaWabaId: 'W-A', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
    { id: 'u-b', slug: B, name: 'Bebedouro', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
  ];
  linhasModelo = [];
  linhasCrm = [];
  ehApp = { 'W-A': true };
  chamadasFb = [];
  _usarLeitorDoCrm({ canaisDaConta: async () => [], modelosDaConta: async () => linhasCrm });
  semear();
});
afterEach(() => {
  mock.restoreAll();
  _usarLeitorDoCrm(undefined);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  for (const k of Object.keys(process.env)) if (!(k in ENV_ORIGINAL)) delete process.env[k];
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set() { return r; } };
  return r;
}
const pedido = (query: Record<string, string> = {}) => ({ query, method: 'GET', ip: '1.1.1.1', get: (n: string) => ({ 'x-cw-token': 'admin', 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' } as Record<string, string>)[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const PERIODO = { de: '2026-11-01', ate: '2026-11-14' };
const crm = (modelo: string, d: string, status: number, n: number) => ({ dia: d, modelo, idioma: 'pt_BR', status, n });

// ── a regra da credencial ────────────────────────────────────────────────────────────────────────

test('credencial: WABA = a da unidade, senão a do CRM; token = META_WA_TOKEN_<SUF> › META_ADS_TOKEN_<SUF> › o da unidade › META_WA_TOKEN', () => {
  const env = { META_WA_TOKEN_PARAUAPEBAS: 'wa', META_ADS_TOKEN_PARAUAPEBAS: 'ads', META_WA_TOKEN: 'global' };
  const u = { slug: A, metaWabaId: 'W-UNIDADE', metaAccessToken: 'da-unidade' };
  const ordem = (e: Record<string, string>) => { const c = C.credencialDoWhatsapp(u, e, 'W-CRM'); return c.ok ? [c.origemToken, c.token, c.wabaId, c.origemWaba] : c; };
  assert.deepEqual(ordem(env), ['env_whatsapp', 'wa', 'W-UNIDADE', 'unidade']);
  assert.deepEqual(ordem({ META_ADS_TOKEN_PARAUAPEBAS: 'ads', META_WA_TOKEN: 'global' }), ['env_anuncios', 'ads', 'W-UNIDADE', 'unidade']);
  assert.deepEqual(ordem({ META_WA_TOKEN: 'global' }), ['unidade', 'da-unidade', 'W-UNIDADE', 'unidade']);
  const semToken = C.credencialDoWhatsapp({ ...u, metaAccessToken: null }, { META_WA_TOKEN: 'global' }, null);
  assert.deepEqual(semToken.ok && [semToken.origemToken, semToken.token], ['env_global', 'global']);
  // a WABA do CRM só entra quando a unidade não tem a dela
  const crmSo = C.credencialDoWhatsapp({ slug: A, metaWabaId: null, metaAccessToken: null }, { META_WA_TOKEN_PARAUAPEBAS: 'wa' }, 'W-CRM');
  assert.deepEqual(crmSo.ok && [crmSo.wabaId, crmSo.origemWaba, crmSo.origemToken], ['W-CRM', 'crm', 'env_whatsapp']);
  // o que falta é dito, sem inventar: nunca o token do CRM (a chave da caixa é do Kapso)
  assert.deepEqual(C.credencialDoWhatsapp({ slug: A, metaWabaId: null, metaAccessToken: null }, {}, 'W-CRM'), { ok: false, falta: ['token'] });
  assert.deepEqual(C.credencialDoWhatsapp({ slug: A, metaWabaId: '  ', metaAccessToken: 'x' }, {}, null), { ok: false, falta: ['waba'] });
  assert.deepEqual(C.credencialDoWhatsapp({ slug: A, metaWabaId: '', metaAccessToken: '' }, {}, null), { ok: false, falta: ['waba', 'token'] });
});

test('WABA dividida: a titular (1ª por slug) fica com ela; a outra é «compartilhada» e nunca soma de novo; quem não tem credencial completa não entra', () => {
  const lista = [
    { slug: 'doutor-hernia-petropolis', metaWabaId: 'W-X', metaAccessToken: 't1' },
    { slug: 'doutor-hernia-caxias', metaWabaId: 'W-X', metaAccessToken: 't2' },
    { slug: 'doutor-hernia-serra', metaWabaId: 'W-S', metaAccessToken: 't3' },
    { slug: 'doutor-hernia-olimpia', metaWabaId: 'W-X', metaAccessToken: null },
  ];
  const t = C.titularesDeWaba(lista, {});
  assert.equal(t.get('W-X'), 'doutor-hernia-caxias');
  assert.equal(t.get('W-S'), 'doutor-hernia-serra');
  assert.deepEqual(lista.map((u) => C.ehCompartilhada(u, t, {})), [true, false, false, false]);
});

// ── o sync diário ────────────────────────────────────────────────────────────────────────────────

test('sync: quem só tem a WABA do CRM + token do ambiente entra; a WABA dividida sincroniza UMA vez; quem não tem credencial fica de fora', async () => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null), cfg(B, 'BEBEDOURO', 12, 'W-B-CRM'), cfg('doutor-hernia-serra', 'SERRA', 13, null)]);
  process.env.META_WA_TOKEN_BEBEDOURO = 'tok-env-bebedouro';
  unidades = [
    { id: 'u-a', slug: A, name: 'A', metaWabaId: 'W-A', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
    { id: 'u-b', slug: B, name: 'B', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
    { id: 'u-c', slug: 'doutor-hernia-serra', name: 'C', metaWabaId: 'W-A', metaAccessToken: 'outro', igUserId: null, igAccessToken: null }, // divide a W-A com a A
    { id: 'u-d', slug: 'doutor-hernia-sem', name: 'D', metaWabaId: '', metaAccessToken: '', igUserId: null, igAccessToken: null },
  ];
  const gets: Array<{ url: string; auth: string | undefined }> = [];
  // (o serviço da Meta manda o token em `params.access_token`; mover para o cabeçalho é outro trabalho, do desenho da API)
  mock.method(axios, 'get', async (url: string, cfgAxios?: { params?: Record<string, string> }) => {
    gets.push({ url: url.replace('https://graph.facebook.com/v25.0/', ''), auth: cfgAxios?.params?.access_token });
    return { status: 400, data: { error: { message: 'x', code: 100 } } }; // a moeda falha de propósito: o que interessa é QUEM foi consultado e com qual token
  });
  const r = await syncAllUnitsWhatsappCosts();
  assert.deepEqual(r.map((x) => x.unitSlug).sort(), [B, A], 'A (titular) e B (WABA do CRM); serra divide a W-A e fica de fora; a sem credencial também');
  const daB = gets.filter((g) => g.url.startsWith('W-B-CRM'));
  assert.ok(daB.length >= 1, 'a WABA do CRM foi consultada');
  assert.ok(daB.every((g) => g.auth === 'tok-env-bebedouro'), 'com o token do ambiente');
  assert.ok(gets.filter((g) => g.url.startsWith('W-A')).every((g) => g.auth === TOKEN));
  assert.equal(gets.filter((g) => g.url === 'W-A').length, 1, 'a WABA dividida é consultada UMA vez');
});

// ── API: modelos de conta do aplicativo, pelo CRM ────────────────────────────────────────────────

test('conta do aplicativo (is_on_biz_app): código modelos_conta_app_business, números = envios do CRM (enviadas, entregues, lidas, falhas por modelo), sem consultar a Meta por modelo', async () => {
  linhasCrm = [crm('parau_lembrete', '2026-11-03', 0, 2), crm('parau_lembrete', '2026-11-03', 1, 7), crm('parau_lembrete', '2026-11-04', 2, 5), crm('parau_lembrete', '2026-11-04', 3, 1), crm('parau_convite', '2026-11-05', 2, 4)];
  const axiosGet = mock.method(axios, 'get', async () => { throw new Error('não era para consultar template_analytics'); });
  const r = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.insights.estado, 'conta_app_business');
  assert.equal(u.fonteDosNumeros, 'crm');
  assert.deepEqual(u.totais, { enviadas: 19, entregues: 16, lidas: 9, falhas: 1, cliques: null, taxaEntrega: 84.21, taxaLeitura: 56.25, taxaClique: null });
  assert.deepEqual(u.modelos.map((m: any) => [m.nome, m.enviadas, m.entregues, m.lidas, m.falhas, m.cliques]), [['parau_lembrete', 15, 12, 5, 1, null], ['parau_convite', 4, 4, 4, 0, null]]);
  assert.equal(r.corpo.fontes[0].estado, 'parcial');
  assert.equal(r.corpo.fontes[0].fonte, 'whatsapp_modelos');
  assert.equal(axiosGet.mock.callCount(), 0);
  assert.ok(r.corpo.avisos.some((x: string) => x.includes('conta do aplicativo WhatsApp Business')));
  const texto = JSON.stringify(r.corpo);
  for (const segredo of [TOKEN, 'W-A', 'token-da-conta']) assert.equal(texto.includes(segredo), false, segredo);
});

test('a fonte da unidade em /v1/fontes e nas respostas: modo registrado_pelo_crm + código modelos_conta_app_business (sem chamar a sonda de insights)', async () => {
  const r = resp();
  await fontesV1Handler(pedido(), asRes(r));
  const m = r.corpo.dados.unidades.find((x: any) => x.unidade === A).fontes.find((f: any) => f.fonte === 'whatsapp_modelos');
  assert.deepEqual([m.estado, m.codigo, m.modo], ['parcial', 'modelos_conta_app_business', 'registrado_pelo_crm']);
  assert.ok(m.motivo.includes('aplicativo WhatsApp Business'));
  // 1 consulta de tipo por WABA (cache de 6 h): pedir de novo não vai à Meta
  const antes = chamadasFb.length;
  await fontesV1Handler(pedido(), asRes(resp()));
  assert.equal(chamadasFb.length, antes);
  assert.equal(antes, 1);
});

test('conta do aplicativo SEM envio registrado pelo CRM: sem número (null), mas o motivo é o da conta do aplicativo — nunca «peça à Doutor Digital para ligar os insights»', async () => {
  const r = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual([u.insights.estado, u.fonteDosNumeros, u.totais, u.modelos], ['conta_app_business', null, null, []]);
  assert.ok(r.corpo.avisos.some((x: string) => x.includes('ainda não há envio de modelo registrado pelo CRM')));
});

test('conta da API (não é do aplicativo) com insights desligados: o motivo continua «insights desligados», e o CRM entra como número (modo registrado_pelo_crm)', async () => {
  ehApp = { 'W-A': false };
  linhasCrm = [crm('parau_x', '2026-11-03', 2, 3)];
  mock.method(axios, 'get', async (url: string) => {
    if (url.endsWith('/message_templates')) return { status: 200, data: { data: [{ id: '1', name: 'parau_x', language: 'pt_BR', category: 'UTILITY', status: 'APPROVED' }] } };
    return { status: 400, data: { error: { message: 'x', code: 1, error_subcode: 4182004 } } };
  });
  const r = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual([u.insights.estado, u.fonteDosNumeros, u.totais.enviadas], ['desligados', 'crm', 3]);
  assert.equal(r.corpo.fontes[0].codigo, undefined, 'o resumo da conta não traz código; o da unidade sim');
  const f = resp();
  await fontesV1Handler(pedido(), asRes(f));
  assert.equal(f.codigo, 200);
});

test('Meta com número (insights ligados, como Tatuí): a Meta vale, o CRM aparece ao lado e a diferença é mostrada', async () => {
  linhasModelo = [{ unitId: 'u-a', date: dia('2026-11-03'), templateName: 'parau_x', language: 'pt_BR', sent: 100, delivered: 90, read: 60, clicked: 4 }];
  linhasCrm = [crm('parau_x', '2026-11-03', 2, 70), crm('parau_x', '2026-11-03', 1, 10)];
  const r = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual([u.insights.estado, u.fonteDosNumeros, u.totais.enviadas, u.totais.cliques], ['ok', 'meta', 100, 4]);
  assert.deepEqual(u.crm.totais.enviadas, 80);
  assert.deepEqual(u.crm.diferenca, { enviadas: 20, entregues: 10, lidas: -10, crmSobreMetaPct: 80 });
  assert.equal(chamadasFb.length, 0, 'com número da Meta nem se pergunta o tipo da conta');
});

test('conta do CRM com 2 unidades ativas: o CRM não diz de qual é cada envio, então nenhuma recebe os números dele (nada atribuído duas vezes); variável malformada = sem CRM, 200', async () => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null), cfg(B, 'BEBEDOURO', 12, null)]);
  unidades = [
    { id: 'u-a', slug: A, name: 'Parauapebas', metaWabaId: 'W-A', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
    { id: 'u-b', slug: B, name: 'Bebedouro', metaWabaId: 'W-B', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
  ];
  ehApp = { 'W-A': true, 'W-B': true };
  linhasCrm = [crm('x', '2026-11-03', 2, 5)];
  const r = resp();
  await whatsappModelosV1Handler(pedido(PERIODO), asRes(r));
  for (const u of r.corpo.dados.unidades) assert.deepEqual([u.insights.estado, u.fonteDosNumeros, u.totais], ['conta_app_business', null, null], u.unidade);
  // variável do banco do CRM malformada: não lança, não derruba
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null)]);
  unidades = unidades.slice(0, 1);
  _usarLeitorDoCrm(undefined);
  _esquecerModelosDoCrm();
  process.env.CHATWOOT_DB_LEITURA_URL = 'isto não é uma url';
  const m = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(m));
  assert.equal(m.codigo, 200);
  assert.equal(m.corpo.dados.unidades[0].fonteDosNumeros, null);
});

test('sem a leitura do CRM ligada (ou a função ausente no banco do CRM): a API segue só com a Meta, sem erro', async () => {
  _usarLeitorDoCrm(null);
  const a = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(a));
  assert.equal(a.codigo, 200);
  assert.deepEqual([a.corpo.dados.unidades[0].insights.estado, a.corpo.dados.unidades[0].fonteDosNumeros], ['conta_app_business', null]);
  _usarLeitorDoCrm({ canaisDaConta: async () => [], modelosDaConta: async () => { throw new Error('function metricas_modelos_dia does not exist'); } });
  _esquecerModelosDoCrm();
  const b = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(b));
  assert.equal(b.codigo, 200);
  assert.equal(JSON.stringify(b.corpo).includes('does not exist'), false);
});

// ── plug and play: a WABA e o token do CRM/ambiente também valem na API ─────────────────────────

test('clínica só com a WABA do CRM + token do ambiente: aparece como conectada em /fontes e /modelos (não «falta a WABA»)', async () => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, 'W-CRM')]);
  unidades = [{ id: 'u-a', slug: A, name: 'Parauapebas', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null }];
  const sem = resp();
  await fontesV1Handler(pedido(), asRes(sem));
  assert.equal(sem.corpo.dados.unidades[0].fontes.find((f: any) => f.fonte === 'whatsapp_custo').codigo, 'falta_credencial', 'WABA do CRM mas sem token: continua conectar');
  process.env.META_WA_TOKEN_PARAUAPEBAS = TOKEN;
  ehApp = { 'W-CRM': true };
  const r = resp();
  await fontesV1Handler(pedido(), asRes(r));
  const f = r.corpo.dados.unidades[0].fontes;
  assert.equal(f.find((x: any) => x.fonte === 'whatsapp_custo').codigo, 'nunca_sincronizou');
  assert.equal(f.find((x: any) => x.fonte === 'whatsapp_modelos').codigo, 'modelos_conta_app_business');
  assert.equal(JSON.stringify(r.corpo).includes(TOKEN), false);
  assert.equal(JSON.stringify(r.corpo).includes('W-CRM'), false);
});

test('WABA dividida: a titular tem o custo; a outra vem «waba_compartilhada» (custo e modelos), nunca somada duas vezes', async () => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null), cfg(B, 'BEBEDOURO', 12, null)]);
  unidades = [
    { id: 'u-a', slug: A, name: 'Parauapebas', metaWabaId: 'W-X', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
    { id: 'u-b', slug: B, name: 'Bebedouro', metaWabaId: 'W-X', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
  ];
  ehApp = { 'W-X': true };
  const r = resp();
  await fontesV1Handler(pedido(), asRes(r));
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, Object.fromEntries(u.fontes.map((f: any) => [f.fonte, f]))]));
  assert.equal(por[A].whatsapp_custo.codigo, 'waba_compartilhada', 'bebedouro vem antes de parauapebas por slug: a titular é ela, parauapebas é a compartilhada');
  assert.equal(por[A].whatsapp_modelos.codigo, 'waba_compartilhada');
  assert.equal(por[A].whatsapp_custo.estado, 'parcial');
  assert.notEqual(por[B].whatsapp_custo.codigo, 'waba_compartilhada');
  const m = resp();
  await whatsappModelosV1Handler(pedido(PERIODO), asRes(m));
  const est = Object.fromEntries(m.corpo.dados.unidades.map((u: any) => [u.unidade, u.insights.estado]));
  assert.deepEqual([est[A], est[B]], ['waba_compartilhada', 'conta_app_business']);
  // a compartilhada não consulta a Meta de novo: o tipo da conta é pedido UMA vez (para a titular)
  assert.equal(chamadasFb.length, 1);
});

// ── contas do CRM ────────────────────────────────────────────────────────────────────────────────

test('contas: enviadas = tudo que o CRM registrou (inclusive as que falharam); taxas pelos contadores somados; divisor zero = null; a diferença com a Meta', () => {
  const a = agregarModelosDoCrm([]);
  assert.deepEqual([a.totais.enviadas, a.totais.taxaEntrega, a.totais.taxaLeitura, a.modelos], [0, null, null, []]);
  const b = agregarModelosDoCrm([crm('m', '2026-11-01', 3, 2)]);
  assert.deepEqual([b.totais.enviadas, b.totais.entregues, b.totais.falhas, b.totais.taxaEntrega, b.totais.taxaLeitura], [2, 0, 2, 0, null]);
  assert.deepEqual(diferencaCrmMeta({ enviadas: 10, entregues: 8, lidas: 4 }, { enviadas: 5, entregues: 5, lidas: 5 }), { enviadas: 5, entregues: 3, lidas: -1, crmSobreMetaPct: 50 });
  assert.equal(diferencaCrmMeta({ enviadas: 0, entregues: 0, lidas: 0 }, { enviadas: 3, entregues: 0, lidas: 0 }).crmSobreMetaPct, null);
});

// ── a tela ───────────────────────────────────────────────────────────────────────────────────────

test('tela: o texto de conta do aplicativo (a Meta não fornece; os números são os do CRM) e o de WABA dividida; sem «peça à Doutor Digital» para o caso que não tem conserto', async () => {
  const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');
  const vm = await import('node:vm');
  const ctx = vm.createContext({ Intl, Date, Math, String, isFinite, isNaN }) as Record<string, (...a: any[]) => any>;
  vm.runInContext(METRICAS_NA_PAGINA_JS, ctx);
  const j = (x: unknown) => JSON.parse(JSON.stringify(x));
  const app = j(ctx.situacaoDaFonte!({ fonte: 'whatsapp_modelos', estado: 'parcial', codigo: 'modelos_conta_app_business' }));
  assert.equal(app.rotulo, 'Pelo CRM');
  assert.match(app.texto, /não fornece números de modelos de mensagem para contas do aplicativo WhatsApp Business/);
  assert.match(app.texto, /envios registrados pelo CRM/);
  assert.ok(!/peça à Doutor Digital/.test(app.texto));
  assert.match(j(ctx.situacaoDosModelos!({ estado: 'conta_app_business' })).texto, /ainda não há envio de modelo registrado/);
  assert.match(j(ctx.situacaoDaFonte!({ fonte: 'whatsapp_custo', estado: 'parcial', codigo: 'waba_compartilhada' })).texto, /divide o número de WhatsApp com outra/);
  assert.equal(j(ctx.situacaoDosModelos!({ estado: 'desligados' })).rotulo, 'Desligado na Meta', 'o caso que a clínica pode resolver continua como era');
  const { paginaDasMetricas } = await import('../lib/metricas-pagina.js');
  const js = [...paginaDasMetricas('https://chatwoot.exemplo.test').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('`') && !js.includes('${') && !/\?\.|\?\?/.test(js) && !/innerHTML/.test(js));
  assert.ok(js.includes("u.fonteDosNumeros === 'crm'"));
});

// ── achados da revisão ───────────────────────────────────────────────────────────────────────────

test('custos: a clínica que divide a WABA NÃO soma o custo (mesmo com linhas gravadas pelo sync antigo) e /custos nunca pergunta o tipo da conta à Meta', async () => {
  U.aplicarConfigs([cfg(A, 'PARAUAPEBAS', 11, null), cfg(B, 'BEBEDOURO', 12, null)]);
  unidades = [
    { id: 'u-a', slug: A, name: 'Parauapebas', metaWabaId: 'W-X', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
    { id: 'u-b', slug: B, name: 'Bebedouro', metaWabaId: 'W-X', metaAccessToken: TOKEN, igUserId: null, igAccessToken: null },
  ];
  const linha = (unitId: string) => ({ unitId, date: dia('2026-11-03'), pricingCategory: 'MARKETING', pricingType: 'REGULAR', volume: 10, costUsd: 5, currency: 'USD', syncedAt: SYNC });
  const todas = [linha('u-a'), linha('u-b')];
  const base = (prisma as any).whatsappCostDaily;
  Object.defineProperty(prisma, 'whatsappCostDaily', {
    configurable: true,
    value: {
      ...base,
      findMany: async (a: any) => todas.filter((l) => a.where.unitId.in.includes(l.unitId)),
      groupBy: async (a: any) => todas.filter((l) => a.where.unitId.in.includes(l.unitId)).map((l) => ({ unitId: l.unitId, _min: { date: l.date }, _max: { syncedAt: SYNC } })),
      findFirst: async (a: any) => todas.find((l) => l.unitId === a.where.unitId) ?? null,
    },
  });
  const r = resp();
  await whatsappCustosV1Handler(pedido(PERIODO), asRes(r));
  assert.equal(r.codigo, 200);
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, u]));
  assert.equal(por[A].custo, null, 'parauapebas é a compartilhada (bebedouro vem antes por slug): sem custo próprio');
  assert.equal(por[B].custo.valor, 5);
  assert.deepEqual(r.corpo.dados.totaisPorMoeda.map((t: any) => [t.moeda, t.custo.valor]), [['USD', 5]], 'a WABA conta UMA vez');
  assert.equal(chamadasFb.length, 0, 'custos nunca vai à Meta por causa do tipo da conta');
});

test('tipo da conta: «de aplicativo» só quando TODOS os números são; segue a paginação (só endereços da própria Graph); a rota rápida não espera a Meta travada', async () => {
  const { tipoDaContaWhatsapp, tipoDaContaSemDemora } = await import('../lib/whatsapp-conta-app.js');
  const original = globalThis.fetch;
  try {
    // WABA mista: um número de app e um só de API → API (a sonda de insights decide)
    globalThis.fetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('page=2')) return new Response(JSON.stringify({ data: [{ id: 'n2', is_on_biz_app: false }] }), { status: 200 });
      return new Response(JSON.stringify({ data: [{ id: 'n1', is_on_biz_app: true }], paging: { next: 'https://graph.facebook.com/v23.0/W-MISTA/phone_numbers?page=2' } }), { status: 200 });
    }) as typeof fetch;
    assert.equal(await tipoDaContaWhatsapp({ metaWabaId: 'W-MISTA', metaAccessToken: TOKEN }), 'api');
    // a próxima página de FORA da Graph nunca é seguida (o token iria no cabeçalho)
    _esquecerTipoDaConta();
    const chamadas: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      chamadas.push(String(url));
      return new Response(JSON.stringify({ data: [{ id: 'n1', is_on_biz_app: true }], paging: { next: 'https://evil.example.com/steal' } }), { status: 200 });
    }) as typeof fetch;
    await tipoDaContaWhatsapp({ metaWabaId: 'W-EVIL', metaAccessToken: TOKEN });
    assert.equal(chamadas.some((c) => c.includes('evil.example.com')), false);
    // a Graph travada: a rota de leitura rápida não espera
    _esquecerTipoDaConta();
    globalThis.fetch = ((): Promise<Response> => new Promise(() => undefined)) as typeof fetch;
    const t0 = Date.now();
    assert.equal(await tipoDaContaSemDemora({ metaWabaId: 'W-LENTA', metaAccessToken: TOKEN }, 80), 'desconhecido');
    assert.ok(Date.now() - t0 < 1000);
  } finally {
    globalThis.fetch = original;
  }
});

test('CRM: a janela é o dia de BELÉM (03:00 UTC); o total da conta não mistura Meta e CRM (totais = Meta; totaisCrm à parte, com falhas)', async () => {
  const { modelosDoCrm } = await import('../lib/whatsapp-modelos-crm.js');
  let janela: { desde: Date; ate: Date } | null = null;
  await modelosDoCrm(1, '2026-11-01', '2026-11-14', { canaisDaConta: async () => [], modelosDaConta: async (_c, desde, ate) => { janela = { desde, ate }; return []; } });
  assert.deepEqual([janela!.desde.toISOString(), janela!.ate.toISOString()], ['2026-11-01T03:00:00.000Z', '2026-11-15T03:00:00.000Z']);
  _esquecerModelosDoCrm(); // (a chamada acima ficou no cache de 5 min)
  linhasCrm = [crm('parau_x', '2026-11-03', 3, 2), crm('parau_x', '2026-11-03', 2, 3)];
  const r = resp();
  await whatsappModelosV1Handler(pedido({ ...PERIODO, unidade: A }), asRes(r));
  assert.equal(r.corpo.dados.totais, null, 'nenhuma clínica com número da Meta: nada de total «da Meta» inventado com número do CRM');
  assert.deepEqual([r.corpo.dados.totaisCrm.enviadas, r.corpo.dados.totaisCrm.falhas, r.corpo.dados.totaisCrm.cliques], [5, 2, null]);
});

test('sync manual: 409 só quando EXISTE uma titular e é outra; unidade sem titular ativa sincroniza normal', async () => {
  const { syncWhatsappCostsHandler } = await import('./whatsapp-costs.controller.js');
  const inativa = { id: 'u-i', slug: 'doutor-hernia-inativa', metaWabaId: 'W-I', metaAccessToken: TOKEN };
  Object.defineProperty(prisma, 'unit', { configurable: true, value: { findUnique: async () => inativa, findMany: async () => [] } });
  mock.method(axios, 'get', async () => ({ status: 400, data: { error: { message: 'x', code: 100 } } }));
  const r = resp();
  await syncWhatsappCostsHandler({ params: { id: 'u-i' }, body: {} } as unknown as Request, asRes(r));
  assert.notEqual(r.codigo, 409, 'ninguém divide a WABA: não é «compartilhada»');
});

test('tela: o texto de «Pelo CRM» depende do MOTIVO (aplicativo, WABA dividida, sem WABA, insights desligados) — nunca «a Meta não está liberando» para quem nem tem a conta ligada', async () => {
  const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');
  const vm = await import('node:vm');
  const ctx = vm.createContext({ Intl, Date, Math, String, isFinite, isNaN }) as Record<string, (...a: any[]) => any>;
  vm.runInContext(METRICAS_NA_PAGINA_JS, ctx);
  assert.match(ctx.textoPeloCrm!('conta_app_business'), /aplicativo WhatsApp Business/);
  assert.match(ctx.textoPeloCrm!('waba_compartilhada'), /divide o número de WhatsApp com outra/);
  assert.match(ctx.textoPeloCrm!('conectar'), /ainda não está ligado às métricas da Meta/);
  assert.match(ctx.textoPeloCrm!('desligados'), /a Meta ainda não está liberando/);
  for (const e of ['conta_app_business', 'waba_compartilhada', 'conectar']) assert.ok(!/ainda não está liberando/.test(ctx.textoPeloCrm!(e)), e);
});
