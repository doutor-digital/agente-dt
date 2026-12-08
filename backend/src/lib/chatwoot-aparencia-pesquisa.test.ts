// Pesquisa na conversa da aparência «WhatsApp Web»: busca sem acento (texto composto e decomposto), CSS escopado, o JS gerado sem as construções proibidas no modo
// e a parte que usa a tela, num DOM de mentira (lupa, pílula, destaque, Esc só dentro da pesquisa, limpeza ao voltar a «Atual»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_PESQUISA, LOGICA_PESQUISA_JS, GLUE_PESQUISA_JS } = await import('./chatwoot-aparencia-pesquisa.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type Trecho = { ini: number; fim: number };
const L = new Function(`return (function(){${LOGICA_PESQUISA_JS}})()`)() as {
  tira(t: unknown): string; semAcento(s: unknown): string; acharTrechos(t: unknown, q: unknown): Trecho[]; volta(i: number, n: number): number; rotuloAchado(i: number, n: number, tem: boolean): string;
};

test('PESQUISA sem acento e sem caixa: «avaliacao» acha «AVALIAÇÃO», e os índices são os do texto ORIGINAL', () => {
  assert.equal(L.semAcento('Ação'), 'acao'); assert.equal(L.semAcento('İstanbul'), 'istanbul'); assert.equal(L.semAcento(null), '');
  const t = 'Consulta de AVALIAÇÃO e avaliacao';
  assert.deepEqual(L.acharTrechos(t, 'avaliação'), [{ ini: 12, fim: 21 }, { ini: 24, fim: 33 }]);
  assert.deepEqual(L.acharTrechos(t, '  AVALIACAO '), [{ ini: 12, fim: 21 }, { ini: 24, fim: 33 }]);
  assert.deepEqual(L.acharTrechos('abc', ''), []); assert.deepEqual(L.acharTrechos('abc', '   '), []); assert.deepEqual(L.acharTrechos('aaaa', 'aa'), [{ ini: 0, fim: 2 }, { ini: 2, fim: 4 }]);
  assert.deepEqual(L.acharTrechos(undefined, 'a'), []);
});

test('PESQUISA texto DECOMPOSTO (letra + acento solto): o trecho cobre o acento e nunca passa do tamanho do texto (era o que dava erro no Range)', () => {
  const dec = 'avaliação de joão'; // «avaliação de joão» com cedilha e til soltos
  assert.equal(dec.length, 20);
  const r = L.acharTrechos(dec, 'avaliacao');
  assert.deepEqual(r, [{ ini: 0, fim: 11 }], 'cobre as 9 letras e os 2 acentos soltos');
  assert.ok(r.every((x) => x.ini >= 0 && x.fim <= dec.length && x.fim > x.ini));
  assert.deepEqual(L.acharTrechos(dec, 'joão'), [{ ini: 15, fim: 20 }], 'consulta composta num texto decomposto');
  assert.deepEqual(L.acharTrechos('avaliação', 'avaliação'), [{ ini: 0, fim: 9 }], 'consulta decomposta num texto composto');
  // um acento solto no começo (lixo) não cria achado nem índice negativo
  assert.deepEqual(L.acharTrechos('\u0301abc', 'abc'), [{ ini: 1, fim: 4 }]);
  // texto cheio de emoji e maiúsculas especiais não quebra
  for (const t of ['😀 Avaliação 😀', 'İİİ ıı', 'ﬁ ß ǆ', 'á̂̃b']) for (const q of ['a', 'i', 'ss', 'b', 'avaliacao']) for (const x of L.acharTrechos(t, q)) assert.ok(x.ini >= 0 && x.fim <= t.length && x.fim > x.ini, `${t} / ${q}`);
});

test('PESQUISA navegação: as setas dão a volta e o contador diz «2 de 5», «nada» ou nada', () => {
  assert.equal(L.volta(-1, 5), 4); assert.equal(L.volta(5, 5), 0); assert.equal(L.volta(2, 0), -1);
  assert.equal(L.rotuloAchado(1, 4, true), '2 de 4'); assert.equal(L.rotuloAchado(0, 0, true), 'nada'); assert.equal(L.rotuloAchado(0, 0, false), '');
});

const topo = (sel: string) => { const out: string[] = []; let n = 0, ini = 0; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (c === '(') n++; else if (c === ')') n--; else if (c === ',' && n === 0) { out.push(sel.slice(ini, i).trim()); ini = i + 1; } } out.push(sel.slice(ini).trim()); return out.filter(Boolean); };

test('PESQUISA CSS: tudo escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, só imagens data: embutidas e a Highlight API', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_PESQUISA.includes('\\'), 'sem barra invertida'); assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_PESQUISA), 'só imagens data: embutidas');
  const linhas = CSS_PESQUISA.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}');
  assert.ok(linhas.length > 15);
  for (const l of linhas) {
    const corpoMedia = /^@media[^{]*\{ (.*) \}$/.exec(l);
    const regra = corpoMedia ? corpoMedia[1]! : l;
    for (const bloco of regra.split('}').filter((x) => x.trim())) for (const s of topo(bloco.slice(0, bloco.indexOf('{')))) assert.ok(s.startsWith(P) || /^::highlight\(/.test(s), `fora do escopo: ${s.slice(0, 100)}`);
  }
  assert.ok(CSS_PESQUISA.includes('::highlight(wap-achou)') && CSS_PESQUISA.includes('::highlight(wap-atual)'));
});

test('PESQUISA JS gerado: entra no modo, só roda com html[data-dd-wap] e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__PESQUISA__'));
  assert.ok(js.includes('function atualizarPesquisa()') && js.includes('function limparPesquisa()') && js.includes('function pesquisaTeclado(e)'));
  assert.ok(GLUE_PESQUISA_JS.includes('if (!visualWap()) { if (psAtivo) { psAtivo = false; limparPesquisa(); } return; }'));
  const bloco = js.slice(js.indexOf('var LP = (function(){'), js.indexOf('function garantirEstilo()'));
  assert.ok(bloco.length > 4000);
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'document.addEventListener', 'new Function', '`', '${', '.dispatch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'dispatchEvent', 'fetch(', 'axios']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.deepEqual([...bloco.matchAll(/(\w+(?:\.\w+)*)\.(?:post|put|patch|delete)\(/g)].map((m) => m[1]), ['window.CSS.highlights', 'window.CSS.highlights'], 'os únicos «delete» são do destaque (CSS.highlights), nunca de rede');
  assert.deepEqual([...bloco.matchAll(/(\w+)\.click\(\)/g)].map((m) => m[1]), ['f'], 'o único clique: «Fechar» da tela do contato no celular, para a pesquisa aparecer na conversa');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});

// ── a parte que usa a tela, num DOM de mentira ──
type Ouvinte = (ev: Evento) => void;
interface Evento { target: El; key?: string; shiftKey?: boolean; preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void; tratado?: boolean }
class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; style: Record<string, string> = {}; className = ''; type = ''; value = ''; title = ''; placeholder = '';
  textos: Array<{ nodeValue: string; parentElement: El }> = []; private _t = ''; ouvintes: Record<string, Ouvinte[]> = {}; focado = 0; rolou = 0;
  constructor(public tagName = 'div') {}
  get tag() { return this.tagName.toLowerCase(); }
  get parentElement() { return this.parentNode; }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.filhos = []; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: El) { if (e.parentNode) e.parentNode.removeChild(e); this.filhos.push(e); e.parentNode = this; return e; }
  insertBefore(e: El, ref: El | null) { if (e.parentNode) e.parentNode.removeChild(e); const i = ref ? this.filhos.indexOf(ref) : -1; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); e.parentNode = this; return e; }
  removeChild(e: El) { const i = this.filhos.indexOf(e); if (i >= 0) this.filhos.splice(i, 1); e.parentNode = null; return e; }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  focus() { this.focado++; } scrollIntoView() { this.rolou++; }
  addEventListener(t: string, f: Ouvinte) { (this.ouvintes[t] ??= []).push(f); }
  emitir(t: string, extra: Partial<Evento> = {}) { const ev: Evento = { target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...extra }; (this.ouvintes[t] ?? []).forEach((f) => f(ev)); }
  click() { this.emitir('click'); }
  casaSimples(c: string): boolean {
    const m = /^([a-z0-9]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:=[^\]]*)?\])*)$/.exec(c); if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    for (const k of (m[2] ?? '').split('.').filter(Boolean)) if (!this.className.split(/\s+/).includes(k)) return false;
    for (const a of (m[3] ?? '').matchAll(/\[([\w-]+)(?:=([^\]]*))?\]/g)) { const v = this.attrs.get(a[1]!); if (v === undefined || (a[2] !== undefined && v !== a[2])) return false; }
    return true;
  }
  casa(comps: Array<{ c: string; rel: string }>, i: number): boolean {
    if (!this.casaSimples(comps[i]!.c)) return false;
    if (i === 0) return true;
    if (comps[i]!.rel === '>') return !!this.parentNode && this.parentNode.casa(comps, i - 1);
    for (let p = this.parentNode; p; p = p.parentNode) if (p.casa(comps, i - 1)) return true;
    return false;
  }
  private comps(alt: string) { const toks = alt.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean), comps: Array<{ c: string; rel: string }> = []; for (let k = 0; k < toks.length; k++) { if (toks[k] === '>') continue; comps.push({ c: toks[k]!, rel: toks[k - 1] === '>' ? '>' : ' ' }); } return comps; }
  querySelectorAll(sel: string): El[] { const out = new Set<El>(); for (const alt of sel.split(',')) { const comps = this.comps(alt); for (const e of this.desc()) if (e.casa(comps, comps.length - 1)) out.add(e); } return [...out]; }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.parentNode) for (const alt of sel.split(',')) { const comps = this.comps(alt); if (n.casa(comps, comps.length - 1)) return n; } return null; }
}
const el = (tag: string, cls = '', attrs: Record<string, string> = {}, filhos: El[] = []): El => { const e = new El(tag); e.className = cls; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); filhos.forEach((f) => e.appendChild(f)); return e; };
const balao = (...textos: string[]) => { const p = el('div', 'prose'); textos.forEach((t) => p.textos.push({ nodeValue: t, parentElement: p })); return p; };

function cena(opts: { textos?: string[][]; largura?: 'desktop' | 'celular' } = {}) {
  const raiz = el('div'), wrap = el('div', 'conversation-details-wrap'); raiz.appendChild(wrap);
  const acoes = el('div', 'actions--container'), linhaAcoes = el('div', '', {}, [acoes]), cab = el('div', '', { 'data-wap-cab': '' }, [linhaAcoes]); wrap.appendChild(cab);
  const painel = el('ul', 'conversation-panel'); (opts.textos ?? []).forEach((t) => painel.appendChild(balao(...t))); wrap.appendChild(painel);
  const campo = el('textarea'); wrap.appendChild(campo);
  const destaques = new Map<string, unknown>(), apagados: string[] = [];
  const document = { body: el('body'), documentElement: el('html'), querySelector: (s: string) => raiz.querySelector(s), querySelectorAll: (s: string) => raiz.querySelectorAll(s), createElement: (t: string) => new El(t),
    createTreeWalker: (r: El) => { const ns = r.textos.slice(); return { nextNode: () => ns.shift() ?? null }; } };
  class Range { nodo: unknown; i = 0; f = 0; get startContainer() { return this.nodo as { parentElement: El }; } setStart(n: { nodeValue: string }, i: number) { if (i < 0 || i > n.nodeValue.length) throw new Error('IndexSizeError'); this.nodo = n; this.i = i; } setEnd(n: { nodeValue: string }, f: number) { if (f < 0 || f > n.nodeValue.length) throw new Error('IndexSizeError'); this.f = f; } }
  class Highlight { itens: Range[] = []; add(r: Range) { this.itens.push(r); } }
  const ctx: Record<string, unknown> = {
    document, location: { pathname: '/app/accounts/1/conversations/5' }, window: { CSS: { highlights: { set: (k: string, v: unknown) => destaques.set(k, v), delete: (k: string) => { apagados.push(k); destaques.delete(k); } } } },
    NodeFilter: { SHOW_TEXT: 4 }, Range, Highlight, String, Number, Object, Array, Math, RegExp, LIGADO: true, DESKTOP: opts.largura !== 'celular',
  };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; } function desktop(){ return DESKTOP; }
    var LP = (function(){${LOGICA_PESQUISA_JS}})();${GLUE_PESQUISA_JS}`, ctx);
  const passar = () => vm.runInContext('atualizarPesquisa()', ctx);
  const barra = () => raiz.querySelector('[data-wap-pesq]'), lupa = () => raiz.querySelector('[data-wap-lupa]');
  const digitar = (q: string) => { const i = barra()!.querySelector('input')!; i.value = q; i.emitir('input'); };
  const tecla = (key: string, alvo?: El) => { const ev: Evento = { target: alvo ?? campo, key, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { ev.tratado = true; } }; const r = (vm.runInContext('pesquisaTeclado', ctx) as (e: Evento) => boolean)(ev); return { r, ev }; };
  return { ctx, raiz, wrap, painel, campo, destaques, apagados, passar, barra, lupa, digitar, tecla, abrir() { passar(); lupa()!.click(); return barra()!; } };
}

test('PESQUISA DOM — a lupa abre a pílula com o campo focado; digitar destaca todos os achados (sem acento e sem caixa) e o contador mostra o último', () => {
  const c = cena({ textos: [['Boa tarde, quero marcar a AVALIAÇÃO'], ['pode ser avaliacao amanhã?', 'sim, avaliação às 14h']] });
  const b = c.abrir(); assert.ok(c.lupa() && b); assert.equal(b.querySelector('input')!.focado, 1);
  c.digitar('avaliacao');
  assert.equal(b.querySelector('small')!.textContent, '3 de 3'); assert.equal(b.hasAttribute('data-tem'), true);
  assert.equal((c.destaques.get('wap-achou') as { itens: unknown[] }).itens.length, 3); assert.equal((c.destaques.get('wap-atual') as { itens: unknown[] }).itens.length, 1);
  b.querySelector('[data-a=sobe]')!.click(); assert.equal(b.querySelector('small')!.textContent, '2 de 3');
  b.querySelector('[data-a=desce]')!.click(); b.querySelector('[data-a=desce]')!.click(); assert.equal(b.querySelector('small')!.textContent, '1 de 3', 'dá a volta');
  c.digitar('zzz'); assert.equal(b.querySelector('small')!.textContent, 'nada'); assert.equal(c.destaques.has('wap-achou'), true);
  c.digitar(''); assert.equal(b.querySelector('small')!.textContent, ''); assert.equal(b.hasAttribute('data-tem'), false);
});

test('PESQUISA DOM — texto decomposto (letra + acento solto) acha sem dar erro e o destaque cobre o acento', () => {
  const c = cena({ textos: [['avaliação marcada', 'joão ligou']] });
  c.abrir(); c.digitar('avaliacao');
  assert.equal(c.barra()!.querySelector('small')!.textContent, '1 de 1');
  const r = (c.destaques.get('wap-achou') as { itens: Array<{ i: number; f: number }> }).itens[0]!; assert.deepEqual([r.i, r.f], [0, 11]);
  c.digitar('joão'); assert.equal(c.barra()!.querySelector('small')!.textContent, '1 de 1');
});

test('PESQUISA DOM — Esc: só fecha a pesquisa quando o foco está dentro dela; com o foco em outro lugar o Esc segue para o Chatwoot', () => {
  const c = cena({ textos: [['olá']] }); const b = c.abrir(); c.digitar('ol');
  const fora = c.tecla('Escape', c.campo); assert.equal(fora.r, false); assert.equal(fora.ev.tratado, undefined); assert.ok(c.barra(), 'segue aberta');
  const solto = c.tecla('Escape', el('body')); assert.equal(solto.r, false); assert.ok(c.barra());
  const dentro = c.tecla('Escape', b.querySelector('input')!); assert.equal(dentro.r, true); assert.equal(dentro.ev.tratado, true);
  assert.equal(c.barra(), null); assert.deepEqual(c.apagados.slice(-2), ['wap-achou', 'wap-atual'], 'o destaque some junto');
  assert.equal(c.tecla('Escape', c.campo).r, false, 'sem pesquisa aberta o Esc é do Chatwoot'); assert.equal(c.tecla('Enter', c.campo).r, false);
  const d = cena(); d.abrir(); d.ctx.LIGADO = false; assert.equal(d.tecla('Escape', d.barra()!.querySelector('input')!).r, false, 'em «Atual» nem trata');
});

test('PESQUISA DOM — trocar de conversa e voltar a «Atual» fecham a pesquisa e tiram a lupa', () => {
  const c = cena({ textos: [['olá']] }); c.abrir(); c.digitar('ol'); assert.ok(c.destaques.has('wap-achou'));
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/6'; c.passar();
  assert.equal(c.barra(), null); assert.equal(c.destaques.has('wap-achou'), false); assert.ok(c.lupa(), 'a lupa fica');
  c.abrir(); c.ctx.LIGADO = false; c.passar(); assert.equal(c.barra(), null); assert.equal(c.lupa(), null);
});

test('PESQUISA no modo: «Atual» limpa a pesquisa (limparAparencia) e o teclado dela vem antes do resto', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  const la = js.slice(js.indexOf('function limparAparencia(){'), js.indexOf('// o item «Aparência» do menu do perfil'));
  assert.ok(la.includes('limparPesquisa()'));
  const te = js.slice(js.indexOf('function tecladoEnxuto(e){'));
  assert.ok(te.indexOf('pesquisaTeclado(e)') > 0 && te.indexOf('pesquisaTeclado(e)') < te.indexOf("e.key === 'Escape' && popNaoSaiu"));
  const ps = js.slice(js.indexOf('function passar(){'));
  assert.ok(ps.includes('atualizarPesquisa()') && ps.includes('limparPesquisa()'));
});
