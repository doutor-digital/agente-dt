// Responsivo da aparência «WhatsApp Web»: o medidor da largura do painel (data-dd-painel), a marca de cabeçalho apertado (histerese de 60 px) e o CSS do bloco «Sofia atendendo».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_RESP, LOGICA_RESP_JS, GLUE_RESP_JS, logicaRespJs } = await import('./chatwoot-aparencia-resp.js');

type R = { left: number; right: number; top: number; bottom: number; width?: number };
const L = new Function(LOGICA_RESP_JS)() as { faixaDoPainel(w: number): string; encosta(a: R, b: R): boolean; passaDe(b: R, c: R): boolean; soltaApertado(a: number, e: number): boolean };
const rect = (left: number, right: number, top = 0, bottom = 20): R => ({ left, right, top, bottom, width: right - left });

test('RESP faixas: estreito abaixo de 560, médio abaixo de 900, largo daí em diante; sem painel, sem faixa', () => {
  assert.equal(L.faixaDoPainel(359), 'estreito'); assert.equal(L.faixaDoPainel(559.9), 'estreito');
  assert.equal(L.faixaDoPainel(560), 'medio'); assert.equal(L.faixaDoPainel(899), 'medio');
  assert.equal(L.faixaDoPainel(900), 'largo'); assert.equal(L.faixaDoPainel(1500), 'largo');
  assert.equal(L.faixaDoPainel(0), ''); assert.equal(L.faixaDoPainel(NaN), '');
});

test('RESP geometria: encostar é sobrepor (1 px de folga), passar da coluna tem folga de meio pixel e a marca só solta 60 px depois', () => {
  assert.equal(L.encosta(rect(0, 100), rect(99, 200)), false, 'só se tocam: não encosta');
  assert.equal(L.encosta(rect(0, 100), rect(90, 200)), true);
  assert.equal(L.encosta(rect(0, 100, 0, 20), rect(90, 200, 30, 50)), false, 'em linhas diferentes não encosta');
  assert.equal(L.passaDe(rect(0, 300), rect(0, 300)), false); assert.equal(L.passaDe(rect(0, 301), rect(0, 300)), true);
  assert.equal(L.soltaApertado(660, 600), false); assert.equal(L.soltaApertado(661, 600), true);
});

test('RESP CSS: o bloco da Sofia encolhe (shrink 1, min-width 0), o texto corta com reticências, o botão não encolhe; cabeçalho apertado esconde o texto; painel estreito deixa só o ícone; tudo no escopo', () => {
  assert.ok(!CSS_RESP.includes('\\') && !/url\(/.test(CSS_RESP));
  assert.ok(CSS_RESP.includes('[data-wap-sofia]{flex-shrink:1!important;min-width:0!important}'));
  assert.ok(CSS_RESP.includes('[data-wap-sofia] .st{flex:0 1 auto!important;min-width:0!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important}'));
  assert.ok(CSS_RESP.includes('[data-wap-sofia] .ic{flex:0 0 auto!important}'));
  assert.ok(CSS_RESP.includes('[data-dd-cab-apertado] [data-wap-cab] [data-wap-sofia] .st{display:none!important}'));
  assert.ok(CSS_RESP.includes('[data-dd-painel="estreito"] [data-wap-cab] [data-wap-sofia] .ic::after{content:none!important}'));
  for (const l of CSS_RESP.split('\n')) assert.ok(l.replace(/^@media \(max-width:767px\)\{/, '').startsWith('html[data-dd-wap][data-dd-wa]'), 'fora do escopo: ' + l.slice(0, 60));
  assert.ok(CSS_RESP.includes('[data-wap-sofia][data-m=pausada] .ic::after{content:"Devolver"!important}') && CSS_RESP.includes('min-height:44px!important'), 'celular: o botão tem nome e alvo de 44 px');
  assert.ok(CSS_RESP.includes('[data-dd-pausar="confirmar"] .dd-txt{flex:1 0 100%!important;min-width:100%!important}'), 'celular: a pergunta «Pausar?» usa a largura toda');
});

test('RESP JS: só um ResizeObserver no painel; nenhum ouvinte no documento, nenhum MutationObserver, nada de rede nem de escrita; escreve só as 2 marcas do <html>', () => {
  const j = LOGICA_RESP_JS + GLUE_RESP_JS;
  for (const proibido of ['MutationObserver', 'addEventListener', 'setInterval', 'innerHTML', 'eval(', 'fetch(', 'axios', 'dispatch(', 'localStorage', '`', '${']) assert.ok(!j.includes(proibido), 'proibido: ' + proibido);
  assert.equal((j.match(/new ResizeObserver\(/g) ?? []).length, 1);
  const marcas = [...j.matchAll(/rsMarca\('([\w-]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(marcas)].sort(), ['data-dd-cab-apertado', 'data-dd-painel']);
  assert.ok(logicaRespJs().startsWith('var LRS = (function(){'));
});

// ── DOM de mentira: o painel, o cabeçalho, o bloco da Sofia e um botão do cabeçalho fora da coluna do nome ────────────────────────────
function cena(opts: { sofia?: boolean } = {}) {
  const attrs = new Map<string, string>(); let largura = 1200; let caminho = '/app/accounts/1/conversations/10';
  const g = { botao: rect(500, 560), sofia: rect(300, 420), ic: rect(380, 420), col: rect(0, 480) };
  const mk = (r: () => R, extra: Record<string, unknown> = {}) => ({ getBoundingClientRect: () => r(), isConnected: true, ...extra });
  const col: Record<string, unknown> = mk(() => g.col);
  const ic = mk(() => g.ic);
  const sof: Record<string, unknown> = mk(() => g.sofia, { parentElement: col, closest: (s: string) => (s === '[data-wap-cab]' ? cab : s === '.min-w-0' ? col : null), querySelector: (s: string) => (s === '.ic' ? ic : null), contains: (x: unknown) => x === sof || x === ic });
  const btn: Record<string, unknown> = mk(() => g.botao, { contains: (x: unknown) => x === btn });
  const cab: Record<string, unknown> = mk(() => rect(0, 600), { querySelectorAll: () => [btn, ic] });
  col.contains = (x: unknown) => x === sof || x === ic || x === col;
  const painel = mk(() => ({ left: 0, right: largura, top: 0, bottom: 800, width: largura }));
  let obs: (() => void) | null = null; let observando: unknown = null; let desligou = 0; let criados = 0;
  const doc = {
    documentElement: { getAttribute: (k: string) => attrs.get(k) ?? null, setAttribute: (k: string, v: string) => void attrs.set(k, v), hasAttribute: (k: string) => attrs.has(k), removeAttribute: (k: string) => void attrs.delete(k) },
    querySelector: (s: string) => (s === '.conversation-details-wrap' ? painel : s === '[data-wap-cab] [data-wap-sofia]' ? (opts.sofia === false ? null : sof) : null),
  };
  class RO { constructor(f: () => void) { obs = f; criados++; } observe(a: unknown) { observando = a; } disconnect() { desligou++; } }
  const ctx = vm.createContext({ document: doc, location: { get pathname() { return caminho; } }, visualWap: () => true, ResizeObserver: RO, String, Math });
  vm.runInContext(logicaRespJs(), ctx);
  return {
    attrs, g, ctx, set largura(v: number) { largura = v; }, set caminho(v: string) { caminho = v; },
    passar: () => vm.runInContext('atualizarResp()', ctx), redimensionar: () => obs!(), painel,
    obs: () => ({ criados, desligou, observando }),
  };
}

test('RESP medidor: marca o <html> com a faixa do painel, observa o painel uma vez e mede de novo quando ele muda de tamanho', () => {
  const c = cena(); c.passar();
  assert.equal(c.attrs.get('data-dd-painel'), 'largo');
  assert.deepEqual({ criados: c.obs().criados, painel: c.obs().observando === c.painel }, { criados: 1, painel: true });
  c.passar(); c.passar(); assert.equal(c.obs().criados, 1, 'as passadas seguintes não criam outro observador');
  c.largura = 700; c.redimensionar(); assert.equal(c.attrs.get('data-dd-painel'), 'medio');
  c.largura = 359; c.redimensionar(); assert.equal(c.attrs.get('data-dd-painel'), 'estreito');
});

test('RESP cabeçalho apertado: o bloco da Sofia encosta num botão fora da coluna = marca; some a marca só 60 px depois (histerese); trocar de conversa tira a marca', () => {
  const c = cena(); c.largura = 700; c.g.botao = rect(500, 560); c.g.sofia = rect(300, 520); c.passar();
  assert.equal(c.attrs.has('data-dd-cab-apertado'), true, 'o bloco chega em cima do botão do cabeçalho');
  // o painel cresce um pouco (menos de 60 px): a marca fica, mesmo sem encostar mais
  c.g.sofia = rect(300, 420); c.largura = 740; c.redimensionar(); assert.equal(c.attrs.has('data-dd-cab-apertado'), true, 'histerese: não pisca');
  c.largura = 761; c.redimensionar(); assert.equal(c.attrs.has('data-dd-cab-apertado'), false, 'cresceu mais de 60 px e não encosta: solta');
  // solta mas ainda encosta: marca de novo (sem ficar piscando, w0 passa a ser a largura nova)
  c.g.sofia = rect(300, 520); c.largura = 900; c.redimensionar(); assert.equal(c.attrs.has('data-dd-cab-apertado'), true);
  // outra conversa: a marca sai e é medida de novo na mesma passada
  c.g.sofia = rect(300, 420); c.caminho = '/app/accounts/1/conversations/11'; c.passar();
  assert.equal(c.attrs.has('data-dd-cab-apertado'), false, 'outra conversa, cabeçalho folgado');
});

test('RESP cabeçalho apertado: o botão de pausa passando da coluna do nome também marca; sem bloco da Sofia não há marca', () => {
  const c = cena(); c.g.botao = rect(900, 960); c.g.ic = rect(380, 500); c.g.col = rect(0, 480); c.passar();
  assert.equal(c.attrs.has('data-dd-cab-apertado'), true, 'o ic passa da coluna');
  const s = cena({ sofia: false }); s.g.ic = rect(380, 500); s.passar(); assert.equal(s.attrs.has('data-dd-cab-apertado'), false);
  // folgado: nada marca
  const f = cena(); f.passar(); assert.equal(f.attrs.has('data-dd-cab-apertado'), false);
});

test('RESP desliga: sair da aparência tira as 2 marcas e solta o observador', () => {
  const c = cena(); c.g.sofia = rect(300, 520); c.passar();
  assert.ok(c.attrs.has('data-dd-painel') && c.attrs.has('data-dd-cab-apertado'));
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.passar();
  assert.equal(c.attrs.size, 0); assert.equal(c.obs().desligou >= 1, true);
});
