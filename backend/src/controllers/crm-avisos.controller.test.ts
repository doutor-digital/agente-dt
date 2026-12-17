/**
 * O sino de avisos no servidor: desligado por padrão (404), só quem é do CRM e membro da conta, cada papel com o filtro certo, e o «lido» como única escrita.
 * O Chatwoot e o banco são falsos; dado INVENTADO.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const cw = { papel: 'agent', email: 'ana@clinica.test', id: 7, inboxes: [3, 4] as number[] | 'erro', chamadas: [] as string[] };
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const h = (init?.headers ?? {}) as Record<string, string>;
  cw.chamadas.push(`${init?.method ?? 'GET'} ${u.replace('https://chatwoot.exemplo.test', '')}`);
  if (u.endsWith('/api/v1/profile')) {
    return h['access-token'] === 'bom' ? new Response(JSON.stringify({ id: cw.id, name: 'Ana', email: cw.email, accounts: [{ id: 1, role: cw.papel }] }), { status: 200 }) : new Response('{}', { status: 401 });
  }
  if (u.includes('/inboxes')) return cw.inboxes === 'erro' ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ payload: cw.inboxes.map((id) => ({ id })) }), { status: 200 });
  return new Response('{}', { status: 200 });
}) as typeof fetch;

const { avisosListarHandler, avisosLidoHandler, portaDosAvisos, _esquecerCaixas } = await import('./crm-avisos.controller.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { logger } = await import('../lib/logger.js');

const BOM = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@clinica.test' };
function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const req = (query: Record<string, string>, body: unknown = {}, login: Record<string, string> = BOM) => ({ body, query, params: {}, ip: '1.1.1.1', get: (n: string) => login[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;

const real = { ...portaDosAvisos };
let listados: Array<{ conta: number; q: any }> = [], lidos: any[] = [];
function preparar(contas: string | null = '1', ajuste: Partial<typeof cw> = {}) {
  _esquecerSessoesConferidas(); _esquecerCaixas();
  if (contas === null) delete process.env.CRM_AVISOS_CONTAS; else process.env.CRM_AVISOS_CONTAS = contas;
  delete process.env.CRM_AVISOS_DD_EMAILS;
  Object.assign(cw, { papel: 'agent', email: 'ana@clinica.test', id: 7, inboxes: [3, 4], chamadas: [] }, ajuste);
  listados = []; lidos = [];
  portaDosAvisos.listar = (async (conta: number, q: unknown) => { listados.push({ conta, q }); return { avisos: [{ id: 'a1', titulo: 'x' }], naoLidos: 1 }; }) as never;
  portaDosAvisos.marcarLidos = (async (conta: number, q: unknown, ids: readonly string[]) => { lidos.push({ conta, q, ids }); return ids.length; }) as never;
  portaDosAvisos.marcarTudo = (async (conta: number, q: any) => { lidos.push({ conta, usuario: q.usuarioId, tudo: true }); }) as never;
  portaDosAvisos.caixas = real.caixas;
}

test('desligado por padrão: sem a chave (ou conta fora da lista) responde 404 «desligado» a quem tem login; sem login a recusa é a de sempre (ninguém descobre o que está ligado)', async () => {
  for (const contas of [null, '', '2,3']) {
    preparar(contas);
    const r = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r));
    assert.equal(r.codigo, 404, String(contas)); assert.deepEqual(r.corpo, { error: 'desligado' });
    assert.equal(r.cab['Cache-Control'], 'private, no-store');
    assert.deepEqual(listados, []);
    const sem = resp(); await avisosListarHandler(req({ conta: '1' }, {}, {}), asRes(sem)); assert.equal(sem.codigo, 401, 'sem login: 401, ligado ou não');
  }
});

test('sem o login do CRM: 401; login recusado: 401; ninguém chega ao banco', async () => {
  preparar();
  const r = resp(); await avisosListarHandler(req({ conta: '1' }, {}, {}), asRes(r)); assert.equal(r.codigo, 401);
  const r2 = resp(); await avisosListarHandler(req({ conta: '1' }, {}, { 'x-cw-token': 'ruim', 'x-cw-client': 'c', 'x-cw-uid': 'ana@clinica.test' }), asRes(r2)); assert.equal(r2.codigo, 401);
  const r3 = resp(); await avisosLidoHandler(req({ conta: '1' }, { tudo: true }, {}), asRes(r3)); assert.equal(r3.codigo, 401);
  assert.deepEqual([listados, lidos], [[], []]);
});

test('ATENDENTE: vê o dela e o sem dono nas caixas DELAS (as que o Chatwoot mostra para o login dela); o pedido nunca escolhe a pessoa', async () => {
  preparar();
  const r = resp(); await avisosListarHandler(req({ conta: '1', usuario: '999', papel: 'dd' }), asRes(r));
  assert.equal(r.codigo, 200); assert.deepEqual(r.corpo, { ligado: true, papel: 'atendente', avisos: [{ id: 'a1', titulo: 'x' }], naoLidos: 1 });
  assert.deepEqual(listados, [{ conta: 1, q: { papel: 'atendente', usuarioId: 7, caixas: [3, 4] } }]);
  assert.ok(cw.chamadas.some((c) => c.includes('/inboxes')), 'as caixas vêm do Chatwoot, com o login dela');
  const antes = cw.chamadas.length; const r2 = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r2));
  assert.equal(cw.chamadas.length, antes, 'a 2ª consulta (30 s depois) reaproveita as caixas e a sessão');
});

test('atendente com o Chatwoot das caixas fora do ar: vê só o que é dela (nunca «tudo»)', async () => {
  preparar('1', { inboxes: 'erro' });
  const r = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r));
  assert.deepEqual(listados[0]!.q, { papel: 'atendente', usuarioId: 7, caixas: [] });
});

test('GERENTE (administrador da conta) vê tudo da conta e nem consulta as caixas; Doutor Digital (e-mail do servidor) tem o papel dd', async () => {
  preparar('1', { papel: 'administrator', email: 'gerente@clinica.test' });
  const r = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r));
  assert.deepEqual(listados[0]!.q, { papel: 'gerente', usuarioId: 7, caixas: [] }); assert.ok(!cw.chamadas.some((c) => c.includes('/inboxes')));
  preparar('1', { papel: 'agent', email: 'joao@dd.test' }); process.env.CRM_AVISOS_DD_EMAILS = 'joao@dd.test';
  const r2 = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r2));
  assert.equal(listados[0]!.q.papel, 'dd'); delete process.env.CRM_AVISOS_DD_EMAILS;
});

test('«LIDO» (a única escrita): ids da pessoa logada; {tudo:true} marca tudo; sem nada é 400; o id da pessoa vem do login, nunca do corpo', async () => {
  preparar();
  const r = resp(); await avisosLidoHandler(req({ conta: '1' }, { ids: ['a1', 'a2', 5, null], usuario: 999 }), asRes(r));
  assert.deepEqual(r.corpo, { ok: true, marcados: 2 }); assert.deepEqual(lidos[0].ids, ['a1', 'a2']); assert.equal(lidos[0].q.usuarioId, 7);
  const t = resp(); await avisosLidoHandler(req({ conta: '1' }, { tudo: true, usuario: 999 }), asRes(t));
  assert.deepEqual(lidos[1], { conta: 1, usuario: 7, tudo: true }); assert.equal(t.codigo, 200);
  const v = resp(); await avisosLidoHandler(req({ conta: '1' }, { ids: [] }), asRes(v)); assert.equal(v.codigo, 400);
  const w = resp(); await avisosLidoHandler(req({ conta: '1' }, undefined), asRes(w)); assert.equal(w.codigo, 400);
  assert.ok(!cw.chamadas.some((c) => /^(POST|PUT|PATCH|DELETE)/.test(c) && !c.includes('/profile')), 'nada é escrito no Chatwoot');
});

test('falha do banco: 502 com frase pronta e UM aviso no log sem dado de conversa; nada vaza do erro para a resposta', async () => {
  preparar();
  portaDosAvisos.listar = (async () => { throw new Error('connection refused postgresql://u:senha@db/x'); }) as never;
  const logs: unknown[] = []; const orig = logger.warn.bind(logger); (logger as any).warn = (o: unknown) => void logs.push(o);
  try {
    const r = resp(); await avisosListarHandler(req({ conta: '1' }), asRes(r));
    assert.equal(r.codigo, 502); assert.deepEqual(r.corpo, { error: 'não consegui ler os avisos agora' });
    assert.equal(logs.length, 1); assert.ok(!JSON.stringify(logs).includes('senha'), 'a URL do banco (com usuário e senha) não vai para o log');
  } finally { (logger as any).warn = orig; }
});
