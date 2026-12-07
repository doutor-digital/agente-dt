/**
 * «Ligar» na aba da conversa: a regra do telefone (formatado, tel:, QR), a contagem (`ligacoes`) e a nota; as rotas com o servidor de verdade e um Chatwoot de
 * mentira (o login da pessoa em tudo, os outros atributos intactos, conversa de outra clínica recusada, toque duplo conta uma vez, a nota que falha não
 * perde a contagem); e que as duas páginas (a aba e a Oportunidades) trazem o bloco/botão e continuam parseando.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { test, before, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import express from 'express';
import { prisma } from '../lib/prisma.js';

Object.defineProperty(prisma, 'systemLog', { value: { create: async () => ({}) }, configurable: true });
const L = await import('../lib/ligar.js');
const { COPIAR_NUMERO_JS } = await import('../lib/ligar-copiar-js.js');
const { paginaDasTarefas } = await import('../lib/tarefas-pagina.js');
const { paginaFunilHandler } = await import('./funil.controller.js');
const U = await import('../lib/chatwoot-unidades.js');
const R = await import('../lib/conta-da-requisicao.js');
const { apiRouter } = await import('../routes/api.routes.js');

// ── a regra do telefone ─────────────────────────────────────────────────────────────────────────────────────────

test('telefone: celular com +55, sem +, sem o 55 e com máscara viram o mesmo número discável', () => {
  const esperado = { e164: '+5594984325883', formatado: '+55 (94) 98432-5883', tel: 'tel:+5594984325883' };
  for (const bruto of ['+5594984325883', '5594984325883', '94984325883', '(94) 98432-5883', ' +55 94 98432-5883 ']) assert.deepEqual(L.telefoneParaLigar(bruto), esperado, bruto);
});

test('telefone: fixo de 8 dígitos; celular antigo SEM o 9 ganha o 9 (a operadora recusa sem ele); nada de dígito inventado quando não dá para saber', () => {
  assert.deepEqual(L.telefoneParaLigar('+559433334444'), { e164: '+559433334444', formatado: '+55 (94) 3333-4444', tel: 'tel:+559433334444' });
  assert.equal(L.telefoneParaLigar('+559484325883')?.e164, '+5594984325883', 'celular antigo: 8 dígitos começando em 8 ganha o 9');
  for (const ruim of ['', '   ', null, undefined, {}, '123', '+55949843', '+5594184325883', '+5504984325883', '+559400004444', 'abc', '+55949843258831234']) assert.equal(L.telefoneParaLigar(ruim), null, String(ruim));
});

test('telefone: número de outro país só passa pelo tamanho do E.164 e não ganha 55', () => {
  assert.equal(L.telefoneParaLigar('+351912345678')?.tel, 'tel:+351912345678');
  assert.equal(L.telefoneParaLigar('+1')?.tel, undefined);
  assert.equal(L.telefoneParaLigar('+1234567890123456'), null);
});

// ── o QR ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('QR: um caminho de SVG com o tamanho certo, só traços dentro da grade e o mesmo tel: sempre dá o mesmo desenho', () => {
  const a = L.qrDoTel('tel:+5594984325883');
  assert.ok(a.lado >= 21 && a.lado <= 33, `lado ${a.lado}`);
  assert.match(a.caminho, /^(M\d+ \d+h\d+v1h-\d+z)+$/);
  let escuros = 0;
  for (const m of a.caminho.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    assert.ok(x + n <= a.lado && y < a.lado, 'dentro da grade');
    escuros += n;
  }
  assert.ok(escuros > a.lado * 3 && escuros < a.lado * a.lado, `módulos escuros ${escuros}`);
  assert.deepEqual(L.qrDoTel('tel:+5594984325883'), a);
  assert.notDeepEqual(L.qrDoTel('tel:+5594984325884').caminho, a.caminho);
});

test('QR: o desenho lido de volta é o tel: pedido (decodifica a matriz do próprio gerador)', async () => {
  // o gerador devolve a matriz; conferimos que o caminho reproduz exatamente os módulos escuros dela
  const { encode } = await import('uqr');
  const tel = 'tel:+5594984325883';
  const { data, size } = encode(tel, { ecc: 'M', border: 0 });
  const q = L.qrDoTel(tel);
  assert.equal(q.lado, size);
  const pintado = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const m of q.caminho.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) for (let i = 0; i < Number(m[3]); i++) pintado[Number(m[2])]![Number(m[1]) + i] = true;
  assert.deepEqual(pintado, data.map((l) => l.map(Boolean)));
});

// ── a contagem e a nota ─────────────────────────────────────────────────────────────────────────────────────────

test('contagem: número, texto de dígitos, vazio ou lixo; a nota diz a ordem da ligação', () => {
  assert.deepEqual([undefined, null, '', 'abc', -3, 1.5, 0, '0', 2, '2', ' 3 '].map(L.ligacoesFeitas), [0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 3]);
  assert.equal(L.ligacoesFeitas(99999), 9999);
  assert.equal(L.notaDaLigacao('nao_atendeu', 2), '📞 Ligação: não atendeu (2ª)');
  assert.equal(L.notaDaLigacao('atendeu', 1), '📞 Ligação: atendeu (1ª)');
});

test('toque duplo: o mesmo pedido dentro de 4 s é repetição; depois da janela, ou depois de soltar a trava, vale de novo; outra pessoa/resultado não é repetição', () => {
  L._esquecerTravas();
  const t0 = 1_000_000;
  const solta = L.travarLigacao('a', t0);
  assert.ok(solta);
  assert.equal(L.travarLigacao('a', t0 + 3_999), null, 'repetição');
  assert.ok(L.travarLigacao('b', t0 + 10), 'outro pedido');
  solta!();
  assert.ok(L.travarLigacao('a', t0 + 20), 'a gravação falhou e soltou a trava: pode tentar de novo');
  assert.ok(L.travarLigacao('b', t0 + 4_011), 'passou a janela');
});

// ── as rotas, com o servidor de verdade e o CRM de mentira ───────────────────────────────────────────────────────

const PARAU = U.SEMENTE_PARAUAPEBAS.slug;
const AMBIENTE = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' };
const SALVO = { ...process.env };
const PERFIS: Record<string, { id: number; name: string; email: string; accounts: Array<{ id: number; role: string }> }> = {
  'tok-agente': { id: 7, name: 'Ana Souza', email: 'ana@clinica.com', accounts: [{ id: 1, role: 'agent' }] },
};
const INBOX_DA_CONVERSA: Record<number, number> = { 40: 3, 41: 3, 42: 3, 50: 9, 60: 4 };
type Escrita = { metodo: string; caminho: string; corpo: any; token: string | undefined; apiToken: string | undefined };
let escritas: Escrita[] = [];
let atributos: Record<number, Record<string, unknown>> = {};
let telefones: Record<number, string | null> = {};
let notaFalha = false;
const fetchReal = globalThis.fetch;

function chatwootDeMentira() {
  return (async (url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const u = new URL(String(url));
    const metodo = o.method ?? 'GET';
    const resp = (status: number, j: unknown) => ({ ok: status < 400, status, text: async () => JSON.stringify(j), json: async () => j }) as Response;
    if (u.pathname === '/api/v1/profile') {
      const p = PERFIS[o.headers?.['access-token'] ?? ''];
      return p ? resp(200, p) : resp(401, { error: 'x' });
    }
    if (metodo !== 'GET') escritas.push({ metodo, caminho: u.pathname.replace('/api/v1/accounts/1/', ''), corpo: o.body ? JSON.parse(o.body) : null, token: o.headers?.['access-token'], apiToken: o.headers?.api_access_token });
    if (/\/inboxes$/.test(u.pathname)) return resp(200, { payload: [{ id: 3, name: 'WhatsApp Parauapebas', channel_type: 'Channel::Whatsapp', provider: 'whatsapp_cloud' }] });
    const attrs = /\/conversations\/(\d+)\/custom_attributes$/.exec(u.pathname);
    if (attrs && metodo === 'POST') {
      atributos[Number(attrs[1])] = JSON.parse(o.body ?? '{}').custom_attributes;
      return resp(200, { ok: true });
    }
    if (/\/conversations\/\d+\/messages$/.test(u.pathname) && metodo === 'POST') return notaFalha ? resp(500, { error: 'caiu' }) : resp(200, { id: 1 });
    const conv = /\/conversations\/(\d+)$/.exec(u.pathname);
    if (conv && metodo === 'GET') {
      const id = Number(conv[1]);
      const inbox = INBOX_DA_CONVERSA[id];
      if (!inbox) return resp(404, { error: 'nao' });
      return resp(200, { id, inbox_id: inbox, labels: [], meta: { sender: { id: 55, name: 'Maria Silva', phone_number: telefones[id] === undefined ? '+5594984325883' : telefones[id] } }, custom_attributes: atributos[id] ?? {}, created_at: 1760000000 });
    }
    return resp(200, { payload: [] });
  }) as unknown as typeof fetch;
}

let servidor: Server;
let base = '';
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  servidor = createServer(app);
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => servidor.close(r));
});

const originais = new Map<string, PropertyDescriptor | undefined>();
function preparar() {
  Object.assign(process.env, AMBIENTE);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  R.esquecerContextoDoAmbiente();
  L._esquecerTravas();
  escritas = [];
  atributos = {};
  telefones = {};
  notaFalha = false;
  mock.method(globalThis, 'fetch', (async (url: string, o: never) => (String(url).startsWith(base) ? fetchReal(url, o) : chatwootDeMentira()(url, o))) as never);
  originais.set('unit', Object.getOwnPropertyDescriptor(prisma, 'unit'));
  Object.defineProperty(prisma, 'unit', { value: { findUnique: async (a: { where: { slug: string } }) => (a.where.slug === PARAU ? { id: 'u1', slug: PARAU, name: 'Doutor Hérnia Parauapebas', isActive: true, spineTimezone: 'America/Belem' } : null) }, configurable: true, writable: true });
}
afterEach(() => {
  mock.restoreAll();
  for (const [modelo, d] of originais) {
    if (d) Object.defineProperty(prisma, modelo, d);
    else delete (prisma as unknown as Record<string, unknown>)[modelo];
  }
  originais.clear();
  for (const k of Object.keys(process.env)) if (!(k in SALVO)) delete process.env[k];
  Object.assign(process.env, SALVO);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  R.esquecerContextoDoAmbiente();
});

async function pedir(metodo: 'GET' | 'POST', caminho: string, token: string, corpo?: unknown) {
  const r = await fetchReal(`${base}/api${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', 'X-CW-Token': token, 'X-CW-Client': 'c', 'X-CW-Uid': 'x@x.com' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return { status: r.status, corpo: (await r.json().catch(() => ({}))) as any };
}

test('GET /tarefas/ligar: o telefone formatado, o tel:, o QR do MESMO tel:, a contagem; sem login é 401 e nada é escrito', async () => {
  preparar();
  atributos[40] = { ligacoes: 2, etapa: 'Agendado' };
  const r = await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=40`, 'tok-agente');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.nome, 'Maria Silva');
  assert.deepEqual(r.corpo.telefone, { e164: '+5594984325883', formatado: '+55 (94) 98432-5883', tel: 'tel:+5594984325883' });
  assert.deepEqual(r.corpo.qr, L.qrDoTel('tel:+5594984325883'));
  assert.equal(r.corpo.ligacoes, 2);
  assert.deepEqual(escritas, [], 'só lê');
  assert.equal((await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=40`, 'tok-errado')).status, 401);
});

test('GET /tarefas/ligar: contato sem telefone válido devolve telefone e QR nulos (a tela diz que não dá para ligar); conversa torta é 400', async () => {
  preparar();
  telefones[41] = null;
  const sem = await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=41`, 'tok-agente');
  assert.equal(sem.status, 200);
  assert.deepEqual([sem.corpo.telefone, sem.corpo.qr, sem.corpo.ligacoes], [null, null, 0]);
  telefones[42] = 'Maria';
  assert.equal((await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=42`, 'tok-agente')).corpo.telefone, null);
  assert.equal((await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=abc`, 'tok-agente')).status, 400);
  assert.equal((await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}`, 'tok-agente')).status, 400);
});

test('conversa de outra clínica, do histórico ou que não existe: recusada, e NADA é escrito', async () => {
  preparar();
  for (const [conversa, status] of [[50, 403], [60, 403], [999, 404]] as const) {
    assert.equal((await pedir('GET', `/public/tarefas/ligar?slug=${PARAU}&conversa=${conversa}`, 'tok-agente')).status, status, `GET ${conversa}`);
    assert.equal((await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: conversa, resultado: 'atendeu' })).status, status, `POST ${conversa}`);
  }
  assert.deepEqual(escritas, []);
});

test('«Não atendeu»: soma 1 em ligacoes SEM apagar os outros atributos, deixa a nota privada «📞 Ligação: não atendeu (2ª)», tudo com o LOGIN da pessoa (nunca o token da conta)', async () => {
  preparar();
  atributos[40] = { ligacoes: 1, etapa: 'Agendado', qualificacao: 'Quente', valor_fechado: 250 };
  const r = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: 40, resultado: 'nao_atendeu' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.ok, r.corpo.ligacoes, r.corpo.nota], [true, 2, true]);
  assert.deepEqual(atributos[40], { ligacoes: 2, etapa: 'Agendado', qualificacao: 'Quente', valor_fechado: 250 }, 'os outros campos continuam');
  assert.deepEqual(escritas.map((e) => `${e.metodo} ${e.caminho}`), ['POST conversations/40/custom_attributes', 'POST conversations/40/messages']);
  assert.deepEqual(escritas[1]!.corpo, { content: '📞 Ligação: não atendeu (2ª)', private: true, message_type: 'outgoing' });
  for (const e of escritas) assert.deepEqual([e.token, e.apiToken], ['tok-agente', undefined], 'com o login da pessoa, sem o token da conta');
});

test('primeira ligação «Atendeu»: conversa sem o atributo começa em 1 (a conversa nunca teve `ligacoes`)', async () => {
  preparar();
  const r = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: 41, resultado: 'atendeu' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(atributos[41], { ligacoes: 1 });
  assert.equal(escritas[1]!.corpo.content, '📞 Ligação: atendeu (1ª)');
});

test('toque duplo: o mesmo clique de novo conta UMA vez e não repete a nota; o outro resultado ainda vale', async () => {
  preparar();
  const corpo = { slug: PARAU, conversaId: 40, resultado: 'nao_atendeu' };
  const [a, b] = await Promise.all([pedir('POST', '/public/tarefas/ligacao', 'tok-agente', corpo), pedir('POST', '/public/tarefas/ligacao', 'tok-agente', corpo)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal([a, b].filter((x) => x.corpo.repetida).length, 1);
  assert.equal(atributos[40]!.ligacoes, 1, 'somou uma vez');
  assert.equal(escritas.filter((e) => e.caminho.endsWith('/messages')).length, 1, 'uma nota só');
  const c = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { ...corpo, resultado: 'atendeu' });
  assert.equal(c.corpo.ligacoes, 2);
});

test('se a nota falha, a contagem fica gravada e a resposta diz que a nota não saiu; se a CONTAGEM falha, nada fica a meio e dá para tentar de novo na hora', async () => {
  preparar();
  notaFalha = true;
  const r = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: 40, resultado: 'atendeu' });
  assert.deepEqual([r.status, r.corpo.ligacoes, r.corpo.nota], [200, 1, false]);
  assert.equal(atributos[40]!.ligacoes, 1);

  // a gravação dos atributos cai: 502, sem nota, e a trava é solta (o mesmo clique logo depois vale)
  notaFalha = false;
  escritas = [];
  const original = globalThis.fetch;
  let caiu = true;
  mock.method(globalThis, 'fetch', (async (url: string, o: { method?: string }) => {
    if (caiu && o?.method === 'POST' && /custom_attributes$/.test(String(url))) return { ok: false, status: 500, text: async () => '{"error":"x"}', json: async () => ({}) } as Response;
    return (original as typeof fetch)(url, o as never);
  }) as never);
  const falhou = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: 41, resultado: 'nao_atendeu' });
  assert.equal(falhou.status, 502);
  assert.deepEqual(escritas.filter((e) => e.caminho.endsWith('/messages')), [], 'sem contagem, sem nota');
  caiu = false;
  const de_novo = await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', { slug: PARAU, conversaId: 41, resultado: 'nao_atendeu' });
  assert.deepEqual([de_novo.status, de_novo.corpo.ligacoes], [200, 1]);
});

test('pedido torto: resultado inventado, conversa sem id → 400 e nada escrito', async () => {
  preparar();
  for (const corpo of [{ slug: PARAU, conversaId: 40, resultado: 'ligou' }, { slug: PARAU, resultado: 'atendeu' }, { slug: PARAU, conversaId: '40', resultado: 'atendeu' }]) {
    assert.equal((await pedir('POST', '/public/tarefas/ligacao', 'tok-agente', corpo)).status, 400, JSON.stringify(corpo));
  }
  assert.deepEqual(escritas, []);
});

// ── as páginas ──────────────────────────────────────────────────────────────────────────────────────────────────

const scriptDe = (html: string): string => {
  const partes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  return partes[partes.length - 1]!;
};

test('a aba traz o bloco «Ligar» (número, copiar, tel:, QR sem imagem de fora, ajuda, Atendeu/Não atendeu), parseia e não usa sintaxe nova nem innerHTML', () => {
  const html = paginaDasTarefas('https://atendimento.exemplo.test');
  const js = scriptDe(html);
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!html.includes('/*__COPIAR_JS__*/'), 'o marcador foi trocado');
  assert.ok(html.includes('id="ligar"'));
  for (const t of ['Ligar pelo computador', 'Copiar número', 'Para ligar pelo WhatsApp, use o app no celular da recepção.', 'Atendeu', 'Não atendeu', "'/api/public/tarefas/ligar?slug='", "'/api/public/tarefas/ligacao'", 'function copiarNumero(', 'createElementNS']) assert.ok(js.includes(t), t);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(js));
  assert.ok(!js.includes('`') && !js.includes('${') && !/\?\./.test(js) && !/\?\?/.test(js) && !/\.\.\.[A-Za-z_]/.test(js), 'sintaxe que um iPhone antigo lê');
  assert.ok(!/qrserver|chart\.googleapis|api\.qrcode/i.test(html), 'o QR não vem de CDN nem de imagem de fora: é o SVG montado na página');
});

test('os textos que a equipe lê dizem «CRM», nunca «Chatwoot» nem «Kommo» (regra do #343)', () => {
  const js = scriptDe(paginaDasTarefas('https://atendimento.exemplo.test'));
  const bloco = js.slice(js.indexOf("// ── «Ligar»"), js.indexOf('// ── entrada: sessão'));
  assert.ok(bloco.length > 1000);
  assert.ok(!/Chatwoot|Kommo/i.test(bloco.replace(/\/\/[^\n]*/g, '')));
  assert.ok(!/Chatwoot|Kommo/i.test(COPIAR_NUMERO_JS));
});

test('a Oportunidades mantém o tel: e ganha «Copiar número» com o MESMO número; a cópia vem de uma cópia só', () => {
  preparar();
  const r = { corpo: undefined as unknown, status() { return r; }, type() { return r; }, set() { return r; }, send(c: unknown) { r.corpo = c; return r; } };
  paginaFunilHandler({} as never, r as never);
  const script = String(r.corpo).match(/<script>([\s\S]*)<\/script>/)?.[1];
  assert.ok(script, 'a página tem script');
  assert.doesNotThrow(() => new Function(script!));
  assert.match(script!, /a\.href='tel:'\+num/);
  assert.match(script!, /botaoCopiar\(num,i\.nome\)/);
  assert.match(script!, /Copiar número/);
  assert.equal((script!.match(/function copiarNumero\(/g) ?? []).length, 1, 'definida uma vez');
});

test('as rotas existem no roteador', () => {
  const rotas = readFileSync(new URL('../routes/api.routes.ts', import.meta.url), 'utf8');
  for (const r of ["apiRouter.get('/public/tarefas/ligar', ligarInfoHandler)", "apiRouter.post('/public/tarefas/ligacao', ligarRegistrarHandler)"]) assert.ok(rotas.includes(r), r);
});
