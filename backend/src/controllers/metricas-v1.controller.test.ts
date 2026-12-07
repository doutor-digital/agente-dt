/**
 * `/api/v1` (métricas da Meta, só GET) — a PORTA e os dois primeiros endpoints, com portas falsas (Chatwoot, banco, Meta):
 *  - quem não pode (sem login, login inválido, link avulso, agente comum, conta alheia) é recusado NO SERVIDOR e não vê nenhum dado;
 *  - a unidade vem da conta que o servidor derivou, nunca do pedido;
 *  - dinheiro sempre `{valor, moeda}` na moeda da WABA, moedas nunca somadas;
 *  - insights de modelo desligados na Meta viram um estado explícito (200), não erro 500;
 *  - nenhum token, id de WABA ou telefone sai nas respostas.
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

const PERFIS: Record<string, unknown> = {
  admin: { id: 1, name: 'Suzanne', email: 's@dd.com', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia', email: 'bia@dd.com', accounts: [{ id: 1, role: 'agent' }] },
  ana: { id: 3, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 1, role: 'agent' }] },
  admin2: { id: 4, name: 'Dona da conta 2', email: 'd2@dd.com', accounts: [{ id: 2, role: 'administrator' }] },
};
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? new Response(JSON.stringify(PERFIS[headers['access-token']!]), { status: 200 }) : new Response('{}', { status: 401 });
  return new Response('{"payload":[]}', { status: 200 });
}) as typeof fetch;

const U = await import('../lib/chatwoot-unidades.js');
const { prisma } = await import('../lib/prisma.js');
const { _esquecerSondas } = await import('../lib/whatsapp-modelos-insights.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { fontesV1Handler, whatsappCustosV1Handler, whatsappModelosV1Handler, rotaV1NaoExiste } = await import('./metricas-v1.controller.js');

const PARAU = 'doutor-hernia-parauapebas';
const RIO = 'doutor-hernia-rioverde';
const SEM_WABA = 'doutor-hernia-semwaba';
const OUTRA = 'doutor-hernia-contadois';
const INATIVA = 'doutor-hernia-inativa';
const cfg = (slug: string, contaId: number | null, sufixo: string, caixa: number) => ({
  ...U.SEMENTE_PARAUAPEBAS, slug, contaId, subdominio: null, prefixoModelos: `${sufixo.toLowerCase()}_`, envSufixo: sufixo, usuarioCelularId: null, gerenteId: null,
  metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, caixas: [{ id: caixa, tipo: 'cloud' as const }],
});
const WABA_SECRETA = '999000111222333';
const TOKEN_SECRETO = 'EAAG-token-secreto-nao-pode-vazar';
const unidades = [
  { id: 'u-parau', slug: PARAU, name: 'Parauapebas', metaWabaId: WABA_SECRETA, metaAccessToken: TOKEN_SECRETO, igUserId: null, igAccessToken: null },
  { id: 'u-rio', slug: RIO, name: 'Rio Verde', metaWabaId: '777', metaAccessToken: TOKEN_SECRETO, igUserId: null, igAccessToken: null },
  { id: 'u-sem', slug: SEM_WABA, name: 'Sem WABA', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null },
  { id: 'u-dois', slug: OUTRA, name: 'Conta dois', metaWabaId: '888', metaAccessToken: TOKEN_SECRETO, igUserId: null, igAccessToken: null },
  { id: 'u-inativa', slug: INATIVA, name: 'Inativa', metaWabaId: '555', metaAccessToken: TOKEN_SECRETO, igUserId: null, igAccessToken: null, isActive: false },
];
let SYNC = new Date(Date.now() - 3600_000);
const d = (dia: string) => new Date(`${dia}T00:00:00Z`);
const custo = (unitId: string, dia: string, categoria: string, volume: number, costUsd: number, currency: string, pricingType = 'REGULAR') => ({ unitId, date: d(dia), pricingCategory: categoria, pricingType, volume, costUsd, currency, syncedAt: SYNC });
let linhasCusto: ReturnType<typeof custo>[] = [];
let linhasModelo: Array<Record<string, any>> = [];

function faltaSemear() {
  const noIntervalo = (dt: Date, w: any) => dt >= w.gte && dt <= w.lte;
  const falso = {
    unit: {
      findMany: async (a: any) => unidades.filter((x) => (!a.where.slug || a.where.slug.in.includes(x.slug)) && (!a.where.isActive || x.isActive !== false)).sort((p, q) => p.slug.localeCompare(q.slug)),
      count: async (a: any) => unidades.filter((x) => a.where.slug.in.includes(x.slug) && (!a.where.isActive || x.isActive !== false)).length,
    },
    whatsappCostDaily: {
      findMany: async (a: any) => {
        const dele = linhasCusto.filter((l) => a.where.unitId.in.includes(l.unitId));
        return dele.filter((l) => noIntervalo(l.date, a.where.date));
      },
      // `moedaDaUnidade`: a linha mais recente da unidade
      findFirst: async (a: any) => {
        const dele = linhasCusto.filter((l) => l.unitId === a.where.unitId).sort((p, q) => q.date.getTime() - p.date.getTime());
        return dele[0] ? { currency: dele[0].currency } : null;
      },
      groupBy: async (a: any) => [...new Set(linhasCusto.filter((l) => a.where.unitId.in.includes(l.unitId)).map((l) => l.unitId))].map((unitId) => ({ unitId, _min: { date: new Date(Math.min(...linhasCusto.filter((l) => l.unitId === unitId).map((l) => l.date.getTime()))) }, _max: { syncedAt: SYNC } })),
    },
    unitMetaAdsConta: { findMany: async () => [] },
    whatsappTemplateDaily: {
      findMany: async (a: any) => linhasModelo.filter((l) => a.where.unitId.in.includes(l.unitId) && noIntervalo(l.date, a.where.date)),
      groupBy: async (a: any) => [...new Set(linhasModelo.filter((l) => a.where.unitId.in.includes(l.unitId)).map((l) => l.unitId))].map((unitId) => ({ unitId, _max: { syncedAt: SYNC } })),
    },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
}

beforeEach(() => {
  U.aplicarConfigs([
    { ...U.SEMENTE_PARAUAPEBAS, kapsoPhoneNumberId: null }, // (com o número na Kapso o custo viria da Kapso: aqui o teste é do custo pela Meta)
    cfg(RIO, null, 'RIOVERDE', 21),
    cfg(SEM_WABA, null, 'SEMWABA', 22),
    cfg(OUTRA, 2, 'CONTADOIS', 31),
    cfg(INATIVA, null, 'INATIVA', 23),
  ]);
  _esquecerSondas();
  _esquecerSessoesConferidas();
  linhasCusto = [];
  linhasModelo = [];
  faltaSemear();
});
afterEach(() => {
  mock.restoreAll();
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const pedido = (login: string | null, query: Record<string, string> = {}, extra: Record<string, string> = {}, method = 'GET') => {
  const h: Record<string, string> = { ...extra };
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' });
  return { query, method, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const TODOS = [fontesV1Handler, whatsappCustosV1Handler, whatsappModelosV1Handler];
const PERIODO = { de: '2026-11-01', ate: '2026-11-14' };

/** A Meta falsa: `modelos` = o que a lista de modelos devolve; `insights` = o que o template_analytics responde. */
function metaFalsa(o: { insights: 'desligados' | 'ligados' | 'cai' }) {
  const chamadas: string[] = [];
  mock.method(axios, 'get', async (url: string) => {
    chamadas.push(url);
    if (url.endsWith('/message_templates')) return { status: 200, data: { data: [{ id: '1', name: 'parau_x', language: 'pt_BR', category: 'UTILITY', status: 'APPROVED' }] } };
    if (o.insights === 'cai') throw new Error('timeout');
    if (o.insights === 'desligados') return { status: 400, data: { error: { message: 'x', code: 1, error_subcode: 4182004 } } };
    return { status: 200, data: { data: [] } };
  });
  return chamadas;
}

// ── a porta: 403 ─────────────────────────────────────────────────────────────────────────────────

test('sem sessão, com login inválido ou só com a chave avulsa do funil: 403 e nenhum dado, nos três endpoints', async () => {
  for (const h of TODOS) {
    const sem = resp();
    await h(pedido(null, PERIODO), asRes(sem));
    assert.equal(sem.codigo, 403);
    assert.equal(sem.corpo.dados, undefined);
    const chave = resp();
    await h(pedido(null, PERIODO, { 'x-funil-chave': 'x'.repeat(32) }), asRes(chave));
    assert.equal(chave.codigo, 403);
    assert.equal(chave.corpo.dados, undefined);
    const inv = resp();
    await h(pedido('qualquer-coisa', PERIODO), asRes(inv));
    assert.equal(inv.codigo, 403);
    assert.equal(inv.corpo.sessao, 'invalida');
    assert.equal(inv.corpo.dados, undefined);
  }
});

test('agente comum (não é administrador nem gestor): 403 «só para a gestão», mesmo chamando a URL direto', async () => {
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD')];
  for (const h of TODOS) {
    const r = resp();
    await h(pedido('agente', PERIODO), asRes(r));
    assert.equal(r.codigo, 403);
    assert.equal(r.corpo.semPermissao, true);
    assert.equal(r.corpo.dados, undefined);
    assert.equal(JSON.stringify(r.corpo).includes('Parauapebas'), false);
  }
});

test('outra conta: quem é da conta 2 pedindo a conta 1 (e conta que não existe) recebe a MESMA recusa, sem dado', async () => {
  for (const h of TODOS) {
    const alheia = resp();
    await h(pedido('admin2', { ...PERIODO, conta: '1' }), asRes(alheia));
    const inexistente = resp();
    await h(pedido('admin2', { ...PERIODO, conta: '99' }), asRes(inexistente));
    assert.equal(alheia.codigo, 403);
    assert.equal(alheia.corpo.sessao, 'sem-conta');
    assert.deepEqual(alheia.corpo, inexistente.corpo);
    assert.equal(alheia.corpo.dados, undefined);
  }
  // e o contrário: a administradora da conta 1 não abre a conta 2
  const r = resp();
  await fontesV1Handler(pedido('admin', { conta: '2' }), asRes(r));
  assert.equal(r.codigo, 403);
  assert.equal(r.corpo.dados, undefined);
  // conta que não é número: 400, não consulta nada
  const lixo = resp();
  await fontesV1Handler(pedido('admin', { conta: '1e3' }), asRes(lixo));
  assert.equal(lixo.codigo, 400);
});

test('unidade de OUTRA conta no pedido: 404 (a mesma resposta de «não existe»); a conta 2 só enxerga a unidade dela', async () => {
  const alheia = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...PERIODO, unidade: OUTRA }), asRes(alheia));
  assert.equal(alheia.codigo, 404);
  const naoExiste = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...PERIODO, unidade: 'doutor-hernia-fantasma' }), asRes(naoExiste));
  assert.deepEqual(naoExiste.corpo, alheia.corpo);
  const dois = resp();
  await fontesV1Handler(pedido('admin2', { conta: '2' }), asRes(dois));
  assert.equal(dois.codigo, 200);
  assert.deepEqual(dois.corpo.unidades, [OUTRA]);
  assert.equal(dois.corpo.conta, 2);
});

test('unidade INATIVA no pedido: 404 (a mesma resposta de «não existe»), e ela não entra na lista da conta', async () => {
  const inativa = resp();
  await fontesV1Handler(pedido('admin', { unidade: INATIVA }), asRes(inativa));
  assert.equal(inativa.codigo, 404);
  const naoExiste = resp();
  await fontesV1Handler(pedido('admin', { unidade: 'doutor-hernia-fantasma' }), asRes(naoExiste));
  assert.deepEqual(inativa.corpo, naoExiste.corpo);
  const todas = resp();
  await fontesV1Handler(pedido('admin'), asRes(todas));
  assert.equal(todas.corpo.unidades.includes(INATIVA), false);
});

test('a gestão passa: administrador da conta e e-mail na lista de gestores; resposta nunca fica em cache', async () => {
  for (const quem of ['admin', 'ana']) {
    const r = resp();
    await fontesV1Handler(pedido(quem), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.conta, 1);
    assert.equal(r.cab['Cache-Control'], 'no-store');
  }
});

test('o gestor da lista de e-mails de Parauapebas NÃO vale numa conta de clínica (só o administrador dela)', async () => {
  PERFIS.anaNaDois = { id: 5, name: 'Ana 2', email: 'ana@dd.com', accounts: [{ id: 2, role: 'agent' }] };
  const r = resp();
  await fontesV1Handler(pedido('anaNaDois', { conta: '2' }), asRes(r));
  assert.equal(r.codigo, 403);
  assert.equal(r.corpo.semPermissao, true);
});

test('a API é de leitura: POST/PUT/DELETE em rota que não aceita = 405 com Allow e a mensagem cita a única escrita; caminho que não existe = 404 (nunca cai no login do console)', () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const r = resp();
    rotaV1NaoExiste(pedido('admin', {}, {}, method), asRes(r));
    assert.equal(r.codigo, 405);
    assert.equal(r.cab.Allow, 'GET, HEAD');
    assert.match(r.corpo.error, /POST \/api\/v1\/anuncios\/conta/, 'não diz «só leitura»: existe uma escrita');
  }
  const nao = resp();
  rotaV1NaoExiste(pedido('admin'), asRes(nao));
  assert.equal(nao.codigo, 404);
});

// ── /v1/fontes ───────────────────────────────────────────────────────────────────────────────────

test('fontes: por unidade ok / conectar, a moeda da WABA, e NENHUM token ou id sai na resposta', async () => {
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD'), custo('u-rio', '2026-11-03', 'UTILITY', 4, 2, 'BRL')];
  const r = resp();
  await fontesV1Handler(pedido('admin'), asRes(r));
  assert.equal(r.codigo, 200);
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, Object.fromEntries(u.fontes.map((f: any) => [f.fonte, f]))]));
  assert.equal(por[PARAU].whatsapp_custo.estado, 'ok');
  assert.equal(por[PARAU].whatsapp_custo.moeda, 'USD');
  assert.equal(por[RIO].whatsapp_custo.moeda, 'BRL');
  assert.equal(por[SEM_WABA].whatsapp_custo.estado, 'conectar');
  assert.equal(por[SEM_WABA].whatsapp_custo.moeda, null);
  // modelos nunca sincronizaram: parcial, com o porquê (não finge que está ok)
  assert.equal(por[PARAU].whatsapp_modelos.estado, 'parcial');
  assert.equal(por[PARAU].meta_ads.naApi, true);
  assert.equal(por[PARAU].meta_ads.codigo, 'escolher_conta'); // tem o token, falta só escolher a conta (a gestão escolhe pela tela)
  assert.equal(por[PARAU].instagram.estado, 'conectar');
  const texto = JSON.stringify(r.corpo);
  for (const segredo of [TOKEN_SECRETO, WABA_SECRETA, 'token-da-conta']) assert.equal(texto.includes(segredo), false, segredo);
  assert.deepEqual(r.corpo.fontes.map((f: any) => f.fonte), ['whatsapp_custo', 'whatsapp_modelos', 'meta_ads', 'instagram']);
  assert.equal(r.corpo.fontes[0].estado, 'parcial'); // 2 de 3 unidades prontas
});

test('fontes: modelo sincronizado há 90 dias NÃO é ok (a regra de 48 h vale para os modelos também)', async () => {
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD')];
  linhasModelo = [{ unitId: 'u-parau', date: d('2026-09-01'), templateName: 'x', language: 'pt_BR', sent: 1, delivered: 1, read: 1, clicked: 0 }];
  const velho = new Date(Date.now() - 90 * 86_400_000);
  (prisma.whatsappTemplateDaily as any).groupBy = async () => [{ unitId: 'u-parau', _max: { syncedAt: velho } }];
  const r = resp();
  await fontesV1Handler(pedido('admin', { unidade: PARAU }), asRes(r));
  const f = r.corpo.dados.unidades[0].fontes.find((x: any) => x.fonte === 'whatsapp_modelos');
  assert.equal(f.estado, 'parcial');
  assert.match(f.motivo, /48 h/);
  assert.equal(r.corpo.fontes.find((x: any) => x.fonte === 'whatsapp_modelos').estado, 'parcial');
});

test('fontes: custo sincronizado há mais de 48 h = parcial (a fonte parou), não ok', async () => {
  const velho = { ...custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD'), syncedAt: new Date(Date.now() - 72 * 3600_000) };
  linhasCusto = [velho];
  (prisma.whatsappCostDaily as any).groupBy = async () => [{ unitId: 'u-parau', _min: { date: velho.date }, _max: { syncedAt: velho.syncedAt } }];
  const r = resp();
  await fontesV1Handler(pedido('admin', { unidade: PARAU }), asRes(r));
  const f = r.corpo.dados.unidades[0].fontes.find((x: any) => x.fonte === 'whatsapp_custo');
  assert.equal(f.estado, 'parcial');
  assert.match(f.motivo, /48 h/);
});

// ── /v1/whatsapp/custos ──────────────────────────────────────────────────────────────────────────

test('custos: cada unidade na moeda da WABA ({valor, moeda}); BRL e USD NUNCA somados (totaisPorMoeda)', async () => {
  linhasCusto = [
    custo('u-parau', '2026-11-03', 'MARKETING', 100, 32.5, 'USD'),
    custo('u-parau', '2026-11-03', 'UTILITY', 50, 4, 'USD'),
    custo('u-parau', '2026-11-04', 'UTILITY', 20, 1.5, 'USD', 'FREE_CUSTOMER_SERVICE'),
    custo('u-rio', '2026-11-03', 'MARKETING', 10, 20, 'BRL'),
    custo('u-rio', '2026-10-30', 'MARKETING', 999, 999, 'BRL'), // fora do período
  ];
  const r = resp();
  await whatsappCustosV1Handler(pedido('admin', PERIODO), asRes(r));
  assert.equal(r.codigo, 200);
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, u]));
  assert.deepEqual(por[PARAU].custo, { valor: 38, moeda: 'USD' });
  assert.equal(por[PARAU].volume, 170);
  assert.deepEqual(por[PARAU].custoPorMensagem, { valor: 0.2235, moeda: 'USD' });
  assert.deepEqual(por[PARAU].porCategoria[0], { categoria: 'MARKETING', volume: 100, custo: { valor: 32.5, moeda: 'USD' } });
  assert.deepEqual(por[RIO].custo, { valor: 20, moeda: 'BRL' });
  assert.equal(por[RIO].volume, 10);
  // a unidade sem WABA vem com tudo null (e não «0 dólares»)
  assert.equal(por[SEM_WABA].moeda, null);
  assert.equal(por[SEM_WABA].custo, null);
  assert.deepEqual(r.corpo.dados.totaisPorMoeda, [
    { moeda: 'BRL', unidades: 1, volume: 10, custo: { valor: 20, moeda: 'BRL' }, completo: true }, // Rio Verde: a 1ª linha é de 30/10, o período 01 a 14/11 inteiro chegou
    { moeda: 'USD', unidades: 1, volume: 170, custo: { valor: 38, moeda: 'USD' }, completo: false }, // Parauapebas: a 1ª linha é de 03/11, 01 e 02/11 não chegaram
  ]);
  assert.deepEqual(r.corpo.periodo, { de: '2026-11-01', ate: '2026-11-14', fuso: 'UTC', granularidade: 'total' });
  assert.equal(r.corpo.fontes[0].fonte, 'whatsapp_custo');
  const texto = JSON.stringify(r.corpo);
  for (const segredo of [TOKEN_SECRETO, WABA_SECRETA, 'phone', 'telefone']) assert.equal(texto.includes(segredo), false, segredo);
});

test('custos: série por dia/semana/mês e comparação com o período anterior (divisor zero = null)', async () => {
  linhasCusto = [
    custo('u-parau', '2026-11-02', 'MARKETING', 10, 10, 'USD'), // segunda
    custo('u-parau', '2026-11-04', 'MARKETING', 10, 20, 'USD'),
    custo('u-parau', '2026-11-09', 'MARKETING', 5, 5, 'USD'), // segunda seguinte: o último dia que a Meta entregou
    custo('u-parau', '2026-10-25', 'MARKETING', 10, 17.5, 'USD'), // período anterior (23/10 a 31/10)
    custo('u-parau', '2026-10-23', 'MARKETING', 0, 0, 'USD'), // a 1ª linha da unidade: o período anterior inteiro chegou
  ];
  const q = { de: '2026-11-01', ate: '2026-11-09', unidade: PARAU };
  const dia = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, granularidade: 'dia' }), asRes(dia));
  assert.equal(dia.corpo.dados.unidades[0].serie.length, 9); // série densa: dia sem envio que já chegou = 0
  assert.deepEqual(dia.corpo.dados.unidades[0].serie.map((s: any) => s.custo.valor), [0, 10, 0, 20, 0, 0, 0, 0, 5]);
  const semana = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, granularidade: 'semana' }), asRes(semana));
  assert.deepEqual(semana.corpo.dados.unidades[0].serie.map((s: any) => [s.data, s.custo.valor]), [['2026-10-26', 0], ['2026-11-02', 30], ['2026-11-09', 5]]);
  const mes = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, granularidade: 'mes' }), asRes(mes));
  assert.deepEqual(mes.corpo.dados.unidades[0].serie.map((s: any) => [s.data, s.custo.valor]), [['2026-11', 35]]);
  const comp = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, comparar: 'anterior' }), asRes(comp));
  assert.deepEqual(comp.corpo.dados.unidades[0].comparacao, {
    completo: true, cortadoEm: null,
    atual: { de: '2026-11-01', ate: '2026-11-09', volume: 25, custo: { valor: 35, moeda: 'USD' } },
    anterior: { de: '2026-10-23', ate: '2026-10-31', volume: 10, custo: { valor: 17.5, moeda: 'USD' } },
    variacaoVolumePct: 150, variacaoCustoPct: 100,
  });
  // a unidade só começou a ser sincronizada em 25/10: o trecho comparável é o que chegou nos DOIS lados (com a data do corte)
  linhasCusto = linhasCusto.filter((l) => l.volume > 0);
  const parcial = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, comparar: 'anterior' }), asRes(parcial));
  const cp = parcial.corpo.dados.unidades[0].comparacao;
  assert.deepEqual([cp.completo, cp.cortadoEm, cp.atual.de, cp.anterior.de, cp.variacaoCustoPct], [false, '2026-11-09', '2026-11-03', '2026-10-25', 42.86]);
  // sem base no período anterior: variação null, nunca Infinity/NaN
  linhasCusto = [custo('u-parau', '2026-10-23', 'MARKETING', 0, 0, 'USD'), custo('u-parau', '2026-11-02', 'MARKETING', 10, 10, 'USD')];
  const semBase = resp();
  await whatsappCustosV1Handler(pedido('admin', { ...q, comparar: 'anterior' }), asRes(semBase));
  assert.equal(semBase.corpo.dados.unidades[0].comparacao.variacaoCustoPct, null);
  assert.equal(semBase.corpo.dados.unidades[0].comparacao.anterior.custo.valor, 0);
});

test('custos: dia ainda não sincronizado NÃO é custo zero — completoAte/completoDesde, hoje = null, 7d só soma o que chegou, comparação só do trecho que chegou', async () => {
  // 01/12 12h em Belém; o sync das 03h UTC já leu até 30/11 (completo) e o 01/12 está correndo
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T15:00:00Z') });
  SYNC = new Date('2026-12-01T03:00:30Z');
  try {
    linhasCusto = [custo('u-parau', '2026-11-20', 'MARKETING', 10, 1, 'USD'), custo('u-parau', '2026-11-29', 'MARKETING', 10, 5, 'USD'), custo('u-parau', '2026-11-30', 'MARKETING', 10, 3, 'USD'), custo('u-parau', '2026-12-01', 'MARKETING', 99, 99, 'USD')];
    const hoje = resp();
    await whatsappCustosV1Handler(pedido('admin', { periodo: 'hoje', unidade: PARAU, comparar: 'anterior' }), asRes(hoje));
    const u = hoje.corpo.dados.unidades[0];
    assert.equal(hoje.corpo.completoAte, '2026-11-30');
    assert.deepEqual([u.completoDesde, u.completoAte], ['2026-11-20', '2026-11-30']);
    assert.deepEqual([u.custo, u.volume, u.custoPorMensagem, u.completo], [null, null, null, false]); // o 01/12 (99) é parcial e não entra
    assert.deepEqual([u.comparacao.atual, u.comparacao.variacaoCustoPct], [null, null]); // nada de «−100% vs ontem»
    assert.deepEqual(hoje.corpo.dados.totaisPorMoeda, [{ moeda: 'USD', unidades: 0, volume: null, custo: null, completo: false }]);
    assert.ok(hoje.corpo.avisos.some((a: string) => a.includes('completoAte')));

    const sete = resp(); // 25/11 a 01/12
    await whatsappCustosV1Handler(pedido('admin', { periodo: '7d', unidade: PARAU, granularidade: 'dia', comparar: 'anterior' }), asRes(sete));
    const s = sete.corpo.dados.unidades[0];
    assert.equal(s.completo, false);
    assert.deepEqual(s.custo, { valor: 8, moeda: 'USD' });
    assert.equal(s.serie.length, 7);
    assert.equal(s.serie[6].custo, null); // 01/12
    assert.equal(s.serie[6].completo, false);
    assert.equal(s.serie[5].custo.valor, 3); // 30/11
    // o período PADRÃO compara o trecho que chegou nos dois lados: 27 a 30/11 contra 20 a 23/11 (a unidade só tem dado desde 20/11)
    assert.equal(s.comparacao.cortadoEm, '2026-11-30');
    assert.deepEqual([s.comparacao.atual.de, s.comparacao.atual.ate, s.comparacao.anterior.de, s.comparacao.anterior.ate], ['2026-11-27', '2026-11-30', '2026-11-20', '2026-11-23']);
    assert.deepEqual([s.comparacao.atual.custo.valor, s.comparacao.variacaoCustoPct], [8, 700]);
    assert.equal(sete.corpo.dados.totaisPorMoeda[0].completo, false);
  } finally {
    // relógio de verdade ANTES de recalcular: com o relógio falso (01/12 15h) o SYNC ficava em 01/12 14h e,
    // 48 h depois (03/12 14h UTC), os testes seguintes passavam a ver a fonte como parada
    mock.timers.reset();
    SYNC = new Date(Date.now() - 3600_000);
  }
});

test('custos: parâmetro inválido = 400 com o campo (nunca 500, nunca dado)', async () => {
  const casos: Array<[Record<string, string>, string]> = [
    [{ periodo: 'ano' }, 'periodo'],
    [{ de: '2026-11-01' }, 'ate'],
    [{ de: '2026-13-40', ate: '2026-11-02' }, 'de'],
    [{ de: '2026-11-10', ate: '2026-11-01' }, 'de'],
    [{ periodo: '7d', de: '2026-11-01', ate: '2026-11-02' }, 'periodo'],
    [{ de: '2026-01-01', ate: '2026-11-01' }, 'de'], // > 93 dias
    [{ ...PERIODO, granularidade: 'hora' }, 'granularidade'],
    [{ ...PERIODO, comparar: 'ano' }, 'campo-comparar'],
  ];
  for (const [q, campo] of casos) {
    const r = resp();
    await whatsappCustosV1Handler(pedido('admin', q), asRes(r));
    assert.equal(r.codigo, 400, JSON.stringify(q));
    assert.equal(r.corpo.error, 'parametro_invalido');
    assert.equal(r.corpo.campo, campo === 'campo-comparar' ? 'comparar' : campo);
    assert.equal(r.corpo.dados, undefined);
  }
  // query repetida (?periodo=7d&periodo=15d vira array): recusada
  const rep = resp();
  await whatsappCustosV1Handler({ ...pedido('admin'), query: { periodo: ['7d', '15d'] } } as unknown as Request, asRes(rep));
  assert.equal(rep.codigo, 400);
});

// ── /v1/whatsapp/modelos ─────────────────────────────────────────────────────────────────────────

test('modelos: insights desligados na Meta viram estado explícito (200), com o motivo — não 500; a Meta é consultada 1× por WABA (cache)', async () => {
  const chamadas = metaFalsa({ insights: 'desligados' });
  const r = resp();
  await whatsappModelosV1Handler(pedido('admin', { ...PERIODO, unidade: PARAU }), asRes(r));
  assert.equal(r.codigo, 200);
  const u = r.corpo.dados.unidades[0];
  assert.deepEqual(u.insights, { estado: 'desligados', motivo: 'insights de modelo desligados na Meta' });
  assert.deepEqual(u.modelos, []);
  assert.equal(u.totais, null);
  assert.equal(r.corpo.dados.totais, null);
  assert.ok(r.corpo.avisos.some((a: string) => a.includes('insights de modelo desligados na Meta')));
  assert.equal(r.corpo.fontes[0].estado, 'parcial');
  const texto = JSON.stringify(r.corpo);
  for (const segredo of [TOKEN_SECRETO, WABA_SECRETA]) assert.equal(texto.includes(segredo), false);
  // de novo (e por outra pessoa): a Meta não é consultada outra vez
  const antes = chamadas.length;
  const r2 = resp();
  await whatsappModelosV1Handler(pedido('ana', { ...PERIODO, unidade: PARAU }), asRes(r2));
  assert.equal(r2.corpo.dados.unidades[0].insights.estado, 'desligados');
  assert.equal(chamadas.length, antes);
});

test('modelos: com dado sincronizado = ok, contagens somadas e taxas sobre os contadores; sem consultar a Meta', async () => {
  const chamadas = metaFalsa({ insights: 'desligados' });
  const m = (dia: string, nome: string, sent: number, delivered: number, read: number, clicked: number) => ({ unitId: 'u-parau', date: d(dia), templateName: nome, language: 'pt_BR', sent, delivered, read, clicked });
  linhasModelo = [m('2026-11-03', 'parau_lembrete', 10, 8, 4, 2), m('2026-11-04', 'parau_lembrete', 10, 10, 6, 0), m('2026-11-04', 'parau_confirma', 0, 0, 0, 0)];
  const r = resp();
  await whatsappModelosV1Handler(pedido('admin', { ...PERIODO, unidade: PARAU }), asRes(r));
  const u = r.corpo.dados.unidades[0];
  assert.equal(u.insights.estado, 'ok');
  assert.deepEqual(u.modelos[0], { nome: 'parau_lembrete', idioma: 'pt_BR', enviadas: 20, entregues: 18, lidas: 10, cliques: 2, taxaEntrega: 90, taxaLeitura: 55.56, taxaClique: 11.11 });
  // modelo sem envio: taxas null (divisor zero), nunca 0 nem NaN
  assert.equal(u.modelos[1].taxaEntrega, null);
  assert.equal(chamadas.length, 0);
});

test('modelos: unidade sem WABA = conectar; Meta fora do ar = indisponível (200, com o motivo), nunca 500', async () => {
  metaFalsa({ insights: 'cai' });
  const r = resp();
  await whatsappModelosV1Handler(pedido('admin', PERIODO), asRes(r));
  assert.equal(r.codigo, 200);
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, u.insights]));
  assert.equal(por[SEM_WABA].estado, 'conectar');
  assert.equal(por[PARAU].estado, 'indisponivel');
  assert.equal(por[PARAU].motivo, 'não consegui consultar a Meta agora');
});

test('modelos: insights ligados e nenhum envio = sem_dados (não é «desligado»)', async () => {
  metaFalsa({ insights: 'ligados' });
  const r = resp();
  await whatsappModelosV1Handler(pedido('admin', { ...PERIODO, unidade: PARAU }), asRes(r));
  assert.equal(r.corpo.dados.unidades[0].insights.estado, 'sem_dados');
});

// ── a TELA «Métricas» lendo a resposta REAL dos handlers ─────────────────────────────────────────

/** Roda as contas e os textos da tela (o mesmo JavaScript que vai para o navegador) num contexto isolado. */
async function textosDaTela(): Promise<Record<string, (...a: any[]) => any>> {
  const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');
  const vm = await import('node:vm');
  const ctx = vm.createContext({ Intl, Date, Math, String, isFinite, isNaN });
  vm.runInContext(METRICAS_NA_PAGINA_JS, ctx);
  return ctx as unknown as Record<string, (...a: any[]) => any>;
}

test('tela: dinheiro SEMPRE com a moeda (USD e BRL separados), «dados até/a partir de» no lugar de zero, a moeda desconhecida aparece pelo código', async () => {
  const T = await textosDaTela();
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 100, 32.5, 'USD'), custo('u-parau', '2026-11-03', 'UTILITY', 50, 4, 'USD'), custo('u-rio', '2026-10-30', 'MARKETING', 1, 1, 'BRL'), custo('u-rio', '2026-11-03', 'MARKETING', 10, 20, 'BRL')];
  const r = resp();
  await whatsappCustosV1Handler(pedido('admin', PERIODO), asRes(r));
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, u]));
  assert.equal(T.dinheiroTxt!(por[PARAU].custo), 'US$ 36,50');
  assert.equal(T.dinheiroTxt!(por[RIO].custo), 'R$ 20,00');
  assert.equal(T.dinheiroTxt!(por[PARAU].custoPorMensagem, 4), 'US$ 0,2433');
  assert.equal(T.dinheiroTxt!({ valor: 1234.5, moeda: 'BRL' }), 'R$ 1.234,50');
  assert.equal(T.dinheiroTxt!({ valor: 3, moeda: 'xyz' }), 'XYZ 3,00');
  // sem valor ou sem moeda: traço, nunca «0» nem «NaN»
  for (const ruim of [null, undefined, { valor: null, moeda: 'USD' }, { valor: 5, moeda: null }, { valor: NaN, moeda: 'BRL' }]) assert.equal(T.dinheiroTxt!(ruim), '—');
  assert.equal(T.moedaNome!('USD'), 'dólar (USD)');
  assert.equal(T.moedaNome!('BRL'), 'real (BRL)');
  // Parauapebas só tem dado desde 03/11: o aviso diz «a partir de», não finge que foi zero antes
  assert.equal(por[PARAU].completo, false);
  const parau = T.dadosParcialTxt!(por[PARAU].completo, por[PARAU].completoDesde, por[PARAU].completoAte, r.corpo.periodo);
  assert.match(parau, /^dados a partir de 03\/11/);
  assert.equal(T.dadosParcialTxt!(true, '2026-11-01', '2026-11-14', r.corpo.periodo), '');
  assert.equal(T.dadosParcialTxt!(false, '2026-11-01', '2026-11-10', PERIODO), 'dados até 10/11');
  assert.equal(T.dadosParcialTxt!(false, '2026-11-03', '2026-11-10', PERIODO), 'dados a partir de 03/11 e até 10/11');
  assert.equal(T.dadosParcialTxt!(false, null, null, PERIODO), 'ainda sem dados da Meta');
  assert.equal(T.diaCurto!('2026-11-09'), '09/11');
  // só falta o último dia (o de hoje): aviso leve; começo cortado ou vários dias fora: atenção
  assert.deepEqual(JSON.parse(JSON.stringify(T.avisoDeDados!(false, '2026-11-01', '2026-11-13', PERIODO))), { txt: 'dados até 13/11', leve: true, frase: 'Dados até 13/11: o último dia ainda não chegou da Meta.' });
  assert.equal(T.avisoDeDados!(false, '2026-11-03', '2026-11-13', PERIODO).leve, false);
  assert.equal(T.avisoDeDados!(false, '2026-11-01', '2026-11-10', PERIODO).leve, false);
  assert.equal(T.avisoDeDados!(true, '2026-11-01', '2026-11-14', PERIODO), null);
});

test('tela: a variação por moeda soma só unidades da MESMA moeda, e sem comparação em alguma delas não inventa número', async () => {
  const T = await textosDaTela();
  const unid = (moeda: string, atual: number, anterior: number, completo = true) => ({ moeda, comparacao: { completo, atual: { custo: { valor: atual, moeda } }, anterior: { custo: { valor: anterior, moeda } } } });
  assert.deepEqual(JSON.parse(JSON.stringify(T.variacaoDaMoeda!([unid('USD', 150, 100), unid('USD', 50, 100), unid('BRL', 1, 1000)], 'USD'))), { pct: 0, inteira: true });
  assert.deepEqual(JSON.parse(JSON.stringify(T.variacaoDaMoeda!([unid('USD', 30, 10, false)], 'USD'))), { pct: 200, inteira: false });
  assert.equal(T.variacaoDaMoeda!([unid('USD', 30, 10), { moeda: 'USD', comparacao: null }], 'USD').pct, null);
  assert.equal(T.variacaoDaMoeda!([unid('USD', 30, 0)], 'USD').pct, null); // sem base: nada de «subiu infinito»
  assert.equal(T.variacaoTxt!(12.5), 'subiu 12,5% em relação ao período anterior');
  assert.equal(T.variacaoTxt!(-3), 'caiu 3,0% em relação ao período anterior');
  assert.equal(T.variacaoTxt!(0), 'ficou igual ao do período anterior');
  assert.equal(T.variacaoTxt!(null), 'não tem base para comparar');
});

test('tela: cada estado de fonte e de modelo da API vira frase de gente, sem jargão (WABA, token, endpoint) e sem número inventado', async () => {
  const T = await textosDaTela();
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD')];
  const f = resp();
  await fontesV1Handler(pedido('admin'), asRes(f));
  const todas: any[] = f.corpo.dados.unidades.flatMap((u: any) => u.fontes);
  assert.ok(todas.length > 0);
  const jargao = /\b(waba|token|endpoint|api|insights?\b(?! de modelos)|webhook|sync|null|undefined)\b/i;
  for (const fonte of todas) {
    const s = T.situacaoDaFonte!(fonte);
    assert.ok(s.rotulo && s.texto, JSON.stringify(fonte));
    assert.doesNotMatch(`${s.rotulo} ${s.texto}`, jargao, JSON.stringify(fonte));
    assert.ok(['vivo', 'seco', 'off', 'ruim'].includes(s.classe));
  }
  const por = Object.fromEntries(f.corpo.dados.unidades.map((u: any) => [u.unidade, Object.fromEntries(u.fontes.map((x: any) => [x.fonte, x]))]));
  assert.equal(T.situacaoDaFonte!(por[SEM_WABA].whatsapp_custo).rotulo, 'Falta ligar');
  assert.match(T.situacaoDaFonte!(por[SEM_WABA].whatsapp_custo).texto, /Doutor Digital precisa conectar/);
  assert.equal(T.situacaoDaFonte!(por[PARAU].whatsapp_custo).rotulo, 'Funcionando');
  // anúncios com token e sem conta escolhida: «Escolher a conta», nunca «funcionando»
  assert.equal(T.situacaoDaFonte!(por[PARAU].meta_ads).rotulo, 'Escolher a conta');
  // com token e conta a fonte é «configurada»: a tela diz «Conectado», nunca «Funcionando» (ninguém leu a Meta aqui; token vencido também cairia nisto)
  const configurada = T.situacaoDaFonte!({ fonte: 'meta_ads', estado: 'ok', naApi: true, codigo: 'configurada', motivo: 'x' });
  assert.equal(configurada.rotulo, 'Conectado');
  assert.notEqual(configurada.rotulo, 'Funcionando');
  // modelos sem sync nenhum: a API diz «insights desligados OU nenhum envio» (código modelos_sem_dado) — a tela NÃO afirma «desligado» nem manda pedir para ligar
  assert.equal(por[PARAU].whatsapp_modelos.codigo, 'modelos_sem_dado');
  const semDado = T.situacaoDaFonte!(por[PARAU].whatsapp_modelos);
  assert.equal(semDado.rotulo, 'Esperando a Meta');
  assert.doesNotMatch(semDado.texto, /Desligado|peça à Doutor Digital|Para liberar/);
  // só o código CONFIRMADO pela Meta (insights_desligados) diz «Desligado na Meta» — e decide pelo código, não pelo texto
  const confirmado = T.situacaoDaFonte!({ fonte: 'whatsapp_modelos', estado: 'parcial', naApi: true, codigo: 'insights_desligados', motivo: 'qualquer coisa' });
  assert.equal(confirmado.rotulo, 'Desligado na Meta');
  assert.match(confirmado.texto, /WhatsApp Manager/);
  assert.equal(T.situacaoDaFonte!({ fonte: 'whatsapp_modelos', estado: 'parcial', naApi: true, codigo: 'modelos_sem_dado', motivo: 'insights de modelo desligados na Meta' }).rotulo, 'Esperando a Meta', 'o texto livre do motivo não decide');
  assert.equal(T.situacaoDaFonte!({ fonte: 'whatsapp_custo', estado: 'parcial', naApi: true, codigo: 'parada', motivo: 'x' }).rotulo, 'Atrasado');
  assert.equal(T.situacaoDaFonte!({ fonte: 'whatsapp_custo', estado: 'parcial', naApi: true, codigo: 'nunca_sincronizou', motivo: 'x' }).rotulo, 'Esperando a Meta');
  assert.equal(T.situacaoDaFonte!({ fonte: 'whatsapp_modelos', estado: 'erro', naApi: true, codigo: 'meta_indisponivel', motivo: 'x' }).rotulo, 'Sem resposta da Meta');
  assert.equal(T.situacaoDaFonte!({ fonte: 'whatsapp_modelos', estado: 'parcial', naApi: true, codigo: 'codigo-novo-que-a-tela-nao-conhece', motivo: 'x' }).rotulo, 'Atenção');

  // a aba de modelos: desligado explica em português simples; sem WABA = falta ligar; Meta fora = tente depois
  metaFalsa({ insights: 'desligados' });
  const m = resp();
  await whatsappModelosV1Handler(pedido('admin', PERIODO), asRes(m));
  const ins = Object.fromEntries(m.corpo.dados.unidades.map((u: any) => [u.unidade, u.insights]));
  const desligado = T.situacaoDosModelos!(ins[PARAU]);
  assert.deepEqual([desligado.ok, desligado.rotulo], [false, 'Desligado na Meta']);
  assert.match(desligado.texto, /WhatsApp Manager/);
  assert.match(desligado.texto, /não quer dizer que nenhuma mensagem foi enviada/);
  assert.equal(T.situacaoDosModelos!(ins[SEM_WABA]).rotulo, 'Falta ligar');
  assert.equal(T.situacaoDosModelos!({ estado: 'ok', motivo: null }).ok, true);
  assert.equal(T.situacaoDosModelos!({ estado: 'indisponivel', motivo: 'x' }).classe, 'ruim');
  assert.equal(T.situacaoDosModelos!({ estado: 'sem_dados', motivo: 'x' }).rotulo, 'Sem envio');
  assert.equal(T.situacaoDosModelos!(undefined).ok, false);
});

test('tela: o que a API recusa vira o aviso certo — agente comum e conta alheia somem a tela, sessão vencida pede login, queda é «tente de novo»', async () => {
  const T = await textosDaTela();
  // as recusas REAIS dos handlers, não montadas à mão
  const comum = resp();
  await whatsappCustosV1Handler(pedido('agente', PERIODO), asRes(comum));
  const a = T.mensagemDoErro!(comum.codigo, comum.corpo);
  assert.equal(a.tipo, 'sem-permissao');
  assert.match(a.texto, /só para a gestão da clínica/);
  const alheia = resp();
  await fontesV1Handler(pedido('admin2', { conta: '1' }), asRes(alheia));
  assert.equal(T.mensagemDoErro!(alheia.codigo, alheia.corpo).tipo, 'sem-permissao');
  const vencida = resp();
  await fontesV1Handler(pedido('qualquer-coisa'), asRes(vencida));
  assert.equal(T.mensagemDoErro!(vencida.codigo, vencida.corpo).tipo, 'sessao');
  const semLogin = resp();
  await fontesV1Handler(pedido(null), asRes(semLogin));
  assert.equal(T.mensagemDoErro!(semLogin.codigo, semLogin.corpo).tipo, 'sessao');
  assert.equal(T.mensagemDoErro!(429, {}).tipo, 'tente');
  assert.equal(T.mensagemDoErro!(502, {}).tipo, 'tente');
  assert.equal(T.mensagemDoErro!(500, { error: 'x' }).tipo, 'tente');
  assert.equal(T.mensagemDoErro!(404, {}).tipo, 'outro');
});

test('tela: as contas do gráfico — série diária por moeda (dia que não chegou = pendente, nunca zero), escala redonda, fatias que fecham em 100, variação com seta', async () => {
  const T = await textosDaTela();
  const j = (x: unknown) => JSON.parse(JSON.stringify(x));
  // dia a dia por moeda: só as clínicas da MESMA moeda; ninguém chegou = pendente (valor null); só parte chegou = parcial
  const pt = (data: string, v: number | null, vol = 1) => ({ data, volume: v == null ? null : vol, custo: v == null ? null : { valor: v, moeda: 'USD' }, completo: v != null });
  const unidades = [
    { moeda: 'USD', serie: [pt('2026-11-01', 2), pt('2026-11-02', 3), pt('2026-11-03', null)] },
    { moeda: 'USD', serie: [pt('2026-11-01', null), pt('2026-11-02', 1), pt('2026-11-03', null)] },
    { moeda: 'BRL', serie: [pt('2026-11-01', 999)] },
  ];
  const s = j(T.serieDaMoeda!(unidades, 'USD'));
  assert.deepEqual(s.map((p: any) => [p.data, p.valor, p.estado]), [['2026-11-01', 2, 'parcial'], ['2026-11-02', 4, 'ok'], ['2026-11-03', null, 'pendente']]);
  assert.deepEqual(j(T.serieDaMoeda!(unidades, 'EUR')), []);
  // escala: topo redondo, 4 marcas iguais, nunca divide por zero
  for (const [max, esperado] of [[29.2, [0, 10, 20, 30]], [3, [0, 1, 2, 3]], [0.108, [0, 0.05, 0.1, 0.15]], [0, [0, 0.4, 0.8, 1.2]], [4, [0, 2, 4, 6]], [100, [0, 40, 80, 120]]] as Array<[number, number[]]>) {
    const e = j(T.escalaDoGrafico!(max));
    assert.equal(e.marcas.length, 4);
    assert.ok(e.topo >= max, `topo ${e.topo} cobre ${max}`);
    if (max === 29.2 || max === 3) assert.deepEqual(e.marcas, esperado);
  }
  assert.equal(T.escalaDoGrafico!(NaN).topo > 0, true);
  // o eixo com a moeda; sem casas quando o passo é inteiro
  assert.equal(T.marcaTxt!(10, 'USD', 30), 'US$ 10');
  assert.equal(T.marcaTxt!(0.5, 'BRL', 1.5), 'R$ 0,5');
  // fatias: a cor segue o TIPO; as partes fecham em 100; total zero = sem fatia
  const f = j(T.fatiasDeCategoria!([{ categoria: 'UTILITY', volume: 4, custo: { valor: 1.5, moeda: 'USD' } }, { categoria: 'MARKETING', volume: 6, custo: { valor: 3.5, moeda: 'USD' } }]));
  assert.deepEqual(f.map((x: any) => [x.categoria, x.pct, x.slot]), [['UTILITY', 30, 2], ['MARKETING', 70, 1]]);
  assert.deepEqual(j(T.fatiasDeCategoria!([{ categoria: 'MARKETING', volume: 0, custo: { valor: 0, moeda: 'USD' } }])), []);
  assert.deepEqual(j(T.fatiasDeCategoria!([])), []);
  assert.deepEqual([T.slotDaCategoria!('SERVICE'), T.slotDaCategoria!('AUTHENTICATION'), T.slotDaCategoria!('QUALQUER')], [3, 4, 5]);
  // variação: seta e classe (sobe = vermelho, cai = verde) com o texto junto
  assert.deepEqual(j(T.variacaoCurta!(9)), { seta: '▲', classe: 'sobe', txt: 'subiu 9,0%' });
  assert.deepEqual(j(T.variacaoCurta!(-12.5)), { seta: '▼', classe: 'cai', txt: 'caiu 12,5%' });
  assert.equal(T.variacaoCurta!(0).classe, 'igual');
  assert.equal(T.variacaoCurta!(null).classe, 'sem');
  // o período em destaque
  assert.equal(T.periodoTxt!({ de: '2026-11-26', ate: '2026-12-02' }), '26 nov a 2 dez');
  assert.equal(T.periodoTxt!({ de: '2026-12-02', ate: '2026-12-02' }), '2 dez');
  assert.equal(T.diaSemana!('2026-11-26'), 'qui');
});

test('API: cada fonte de /v1/fontes traz um CÓDIGO fixo do porquê (a tela decide por ele, não pelo texto); sem token nem id; e o motivo continua existindo', async () => {
  linhasCusto = [custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD')];
  const r = resp();
  await fontesV1Handler(pedido('admin'), asRes(r));
  const por = Object.fromEntries(r.corpo.dados.unidades.map((u: any) => [u.unidade, Object.fromEntries(u.fontes.map((f: any) => [f.fonte, f]))]));
  assert.equal(por[PARAU].whatsapp_custo.codigo, null);
  assert.equal(por[PARAU].whatsapp_modelos.codigo, 'modelos_sem_dado');
  assert.equal(por[PARAU].meta_ads.codigo, 'escolher_conta');
  assert.equal(por[SEM_WABA].meta_ads.codigo, 'falta_credencial');
  assert.equal(por[SEM_WABA].whatsapp_custo.codigo, 'falta_credencial');
  assert.equal(por[SEM_WABA].whatsapp_modelos.codigo, 'falta_credencial');
  assert.equal(por[PARAU].instagram.codigo, 'conta_com_varias_unidades', 'esta conta de teste tem 3 unidades ativas: o Instagram dela não é de uma só');
  // custo parado há mais de 48 h = parada
  const velho = { ...custo('u-parau', '2026-11-03', 'MARKETING', 10, 5, 'USD'), syncedAt: new Date(Date.now() - 72 * 3600_000) };
  linhasCusto = [velho];
  (prisma.whatsappCostDaily as any).groupBy = async () => [{ unitId: 'u-parau', _min: { date: velho.date }, _max: { syncedAt: velho.syncedAt } }];
  const p = resp();
  await fontesV1Handler(pedido('admin', { unidade: PARAU }), asRes(p));
  assert.equal(p.corpo.dados.unidades[0].fontes.find((x: any) => x.fonte === 'whatsapp_custo').codigo, 'parada');
  for (const segredo of [TOKEN_SECRETO, WABA_SECRETA]) assert.equal(JSON.stringify(r.corpo).includes(segredo), false);
});

test('tela: o aviso do total de CADA moeda sai só das clínicas dela (a conta inteira mistura moedas); clínica que começou tarde não é «ainda não chegou»', async () => {
  const T = await textosDaTela();
  const j = (x: unknown) => JSON.parse(JSON.stringify(x));
  const per = { de: '2026-11-26', ate: '2026-12-02' };
  const u = (moeda: string, desde: string, ate: string, completo = false) => ({ moeda, completoDesde: desde, completoAte: ate, completo });
  // caso A: dólar em dia (falta só o último dia) e real parado há 5 dias — o dólar NÃO herda o 27/11
  const A = [u('USD', '2026-01-01', '2026-12-01'), u('BRL', '2026-01-01', '2026-11-27')];
  assert.deepEqual(j(T.avisoDaMoeda!(A, 'USD', per)), { leve: true, ate: '2026-12-01', frase: 'Dados até 01/12: o último dia ainda não chegou da Meta.' });
  const brl = j(T.avisoDaMoeda!(A, 'BRL', per));
  assert.equal(brl.leve, false);
  assert.equal(brl.frase, 'Dados só até 27/11 (os dias seguintes ainda não chegaram da Meta).');
  // caso B: mesma moeda, uma clínica só tem dado desde 30/11 — não é aviso leve
  const B = [u('USD', '2026-01-01', '2026-12-01'), u('USD', '2026-11-30', '2026-12-01')];
  const b = j(T.avisoDaMoeda!(B, 'USD', per));
  assert.equal(b.leve, false);
  assert.equal(b.frase, 'Há clínica sem dados antes de 30/11; o último dia ainda não chegou da Meta (veja cada clínica abaixo).');
  // tudo completo = sem aviso; moeda que ninguém tem = sem aviso
  assert.equal(T.avisoDaMoeda!([u('USD', '2026-01-01', '2026-12-02', true)], 'USD', per), null);
  assert.equal(T.avisoDaMoeda!(A, 'EUR', per), null);
  // a clínica sozinha: «sem dados antes de» (nunca houve) e «o último dia» (ainda não chegou) são coisas diferentes
  const so = j(T.avisoDeDados!(false, '2026-11-28', '2026-12-01', per));
  assert.equal(so.frase, 'Sem dados antes de 28/11 (a clínica começou a ser lida nessa data); o último dia ainda não chegou da Meta.');
  // série: antes de a clínica ser lida x ainda não chegou
  const pt = (data: string, v: number | null) => ({ data, volume: v == null ? null : 1, custo: v == null ? null : { valor: v, moeda: 'USD' }, completo: v != null });
  const s = j(T.serieDaMoeda!([{ moeda: 'USD', completoDesde: '2026-11-28', serie: [pt('2026-11-27', null), pt('2026-11-28', 1), pt('2026-12-02', null)] }], 'USD'));
  assert.deepEqual(s.map((p: any) => [p.estado, p.motivo, p.antesDe]), [['pendente', 'antes', '2026-11-28'], ['ok', null, null], ['pendente', 'depois', null]]);
  assert.equal(T.idiomaTxt!('pt_BR'), 'português (Brasil)');
  assert.equal(T.idiomaTxt!('xx_YY'), 'xx_YY');
});
