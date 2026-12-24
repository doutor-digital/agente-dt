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
const { modoWhatsappJs, CSS_MODO_WHATSAPP } = await import('./chatwoot-modo-whatsapp.js');

type Trecho = { ini: number; fim: number };
const L = new Function(`return (function(){${LOGICA_PESQUISA_JS}})()`)() as {
  tira(t: unknown): string; semAcento(s: unknown): string; acharTrechos(t: unknown, q: unknown): Trecho[]; volta(i: number, n: number): number; rotuloAchado(i: number, n: number, tem: boolean): string;
  ondeCai(p: Array<{ ini: number; len: number; real: boolean }>, ini: number, fim: number): { a: number; ao: number; b: number; bo: number } | null;
  textoDaBusca(t: unknown): string | null;
};

test('PESQUISA página de busca: textos do Chatwoot em português correto («8 days ago» vira «há 8 dias»; «Nenhum messagem» vira «Nenhuma mensagem»)', () => {
  assert.equal(L.textoDaBusca("Nenhum contatos foi encontrado para a consulta 'Paulo'"), 'Nenhum contato encontrado para «Paulo»');
  assert.equal(L.textoDaBusca("Nenhum messagem foi encontrado para a consulta 'Paulo'"), 'Nenhuma mensagem encontrada para «Paulo»');
  assert.equal(L.textoDaBusca("Nenhuma conversas foi encontrada para a consulta 'a b'"), 'Nenhuma conversa encontrada para «a b»');
  assert.equal(L.textoDaBusca('Messagem'), 'Mensagens');
  assert.equal(L.textoDaBusca('8 days ago'), 'há 8 dias'); assert.equal(L.textoDaBusca('a day ago'), 'há 1 dia'); assert.equal(L.textoDaBusca('an hour ago'), 'há 1 hora'); assert.equal(L.textoDaBusca('3 months ago'), 'há 3 meses');
  assert.equal(L.textoDaBusca('just now'), 'agora'); assert.equal(L.textoDaBusca('yesterday'), 'ontem');
  // TODAS as formas de «quanto tempo faz» do Chatwoot (date-fns), medidas na tela real: o prefixo em português («atualizado …») fica, só a frase em inglês é trocada
  const casos: Array<[string, string]> = [
    ['about 1 month ago', 'há cerca de 1 mês'], ['about 2 months ago', 'há cerca de 2 meses'], ['about 1 hour ago', 'há cerca de 1 hora'], ['about 5 hours ago', 'há cerca de 5 horas'], ['about 1 year ago', 'há cerca de 1 ano'],
    ['over 1 year ago', 'há mais de 1 ano'], ['over 3 years ago', 'há mais de 3 anos'], ['almost 2 years ago', 'há quase 2 anos'], ['almost 1 year ago', 'há quase 1 ano'],
    ['less than a minute ago', 'há menos de 1 minuto'], ['1 minute ago', 'há 1 minuto'], ['45 minutes ago', 'há 45 minutos'], ['1 day ago', 'há 1 dia'], ['12 days ago', 'há 12 dias'], ['2 weeks ago', 'há 2 semanas'], ['11 months ago', 'há 11 meses'],
    ['atualizado about 1 month ago', 'atualizado há cerca de 1 mês'], ['atualizado 3 days ago', 'atualizado há 3 dias'], ['About 1 month ago', 'há cerca de 1 mês'],
  ];
  for (const [em, pt] of casos) assert.equal(L.textoDaBusca(em), pt, em);
  assert.equal(L.textoDaBusca('about 1 month ago'.repeat(5)), null, 'texto comprido (mensagem de paciente) não é tocado');
  assert.equal(L.textoDaBusca('Paulo disse: faz 2 days ago?'), 'Paulo disse: faz há 2 dias?', 'frase curta com a forma exata é trocada; só ela');
  // o que não é do Chatwoot em inglês fica como está (null = não mexe); nome de paciente com «ago» ou «Nenhum» dentro não é tocado
  for (const t of ['Paulo (teste)', 'Conversas (1)', 'Nenhum contato', 'Ana ago', '2 days', '']) assert.equal(L.textoDaBusca(t), null, t);
});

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

test('PESQUISA CSS: tudo escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, só imagens data: embutidas e a Highlight API; abas da busca no celular quebram em 2 linhas', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_PESQUISA.includes('\\'), 'sem barra invertida'); assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_PESQUISA), 'só imagens data: embutidas');
  const linhas = CSS_PESQUISA.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}');
  assert.ok(linhas.length > 15);
  // as chaves FECHAM: uma `}` sobrando (ou faltando) faz o navegador descartar a regra seguinte em silêncio (foi o que apagou o amarelo dos achados, 22/12). O filtro acima ignora linhas só com `}`, então a conta é feita à parte
  const semComentario = CSS_PESQUISA.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal((semComentario.match(/\{/g) ?? []).length, (semComentario.match(/\}/g) ?? []).length, 'chaves abertas e fechadas em igual número');
  let fundo = 0; for (const ch of semComentario) { if (ch === '{') fundo++; if (ch === '}') fundo--; assert.ok(fundo >= 0, 'nenhuma `}` antes da sua `{`'); }
  assert.ok(CSS_PESQUISA.includes('::highlight(wap-achou){background-color:#ffe08a;color:#111b21}'), 'o amarelo dos achados está lá');
  for (const l of linhas) {
    const corpoMedia = /^@media[^{]*\{ (.*) \}$/.exec(l);
    const regra = corpoMedia ? corpoMedia[1]! : l;
    for (const bloco of regra.split('}').filter((x) => x.trim())) for (const s of topo(bloco.slice(0, bloco.indexOf('{')))) assert.ok(s.startsWith(P) || /^::highlight\(/.test(s), `fora do escopo: ${s.slice(0, 100)}`);
  }
  assert.ok(CSS_PESQUISA.includes('::highlight(wap-achou)') && CSS_PESQUISA.includes('::highlight(wap-atual)'));
  assert.ok(CSS_PESQUISA.includes('[data-wap-busca-abas]{flex-wrap:wrap!important;height:auto!important;width:100%!important') && /@media \(max-width:767px\)\{ [^\n]*\[data-wap-busca-abas\] > button\{flex:1 1 auto;[^\n]*min-height:44px/.test(CSS_PESQUISA), 'abas em 2 linhas e com 44 px de toque, só no celular');
});

test('PESQUISA JS gerado: entra no modo, só roda com html[data-dd-wap] e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__PESQUISA__'));
  assert.ok(js.includes('function atualizarPesquisa()') && js.includes('function limparPesquisa()') && js.includes('function pesquisaTeclado(e)'));
  assert.ok(GLUE_PESQUISA_JS.includes('if (!visualWap()) { if (psAtivo) { psAtivo = false; limparPesquisa(); } return; }'));
  const bloco = js.slice(js.indexOf('var LP = (function(){'), js.indexOf(GLUE_PESQUISA_JS) + GLUE_PESQUISA_JS.length); // só o bloco desta fatia (cada fatia tem o seu; os vizinhos têm regras diferentes)
  assert.ok(bloco.length > 4000);
  assert.equal((bloco.match(/setTimeout\(/g) ?? []).length, 1, 'um só timer: a espera de ~150 ms depois da última tecla'); assert.equal((bloco.match(/clearTimeout\(/g) ?? []).length, 1);
  assert.ok(/, 150\);/.test(bloco), 'espera de 150 ms');
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'document.addEventListener', 'new Function', '`', '${', '.dispatch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'dispatchEvent', 'fetch(', 'axios']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.deepEqual([...bloco.matchAll(/(\w+(?:\.\w+)*)\.(?:post|put|patch|delete)\(/g)].map((m) => m[1]), ['window.CSS.highlights', 'window.CSS.highlights'], 'os únicos «delete» são do destaque (CSS.highlights), nunca de rede');
  assert.deepEqual([...bloco.matchAll(/(\w+)\.click\(\)/g)].map((m) => m[1]), ['f'], 'o único clique: o «x» da tela do contato no celular, para a pesquisa aparecer na conversa');
  assert.ok(bloco.includes("button:has(.i-lucide-x)") && !bloco.includes('[aria-label=Fechar]'), 'o botão de fechar da tela do contato é achado pelo ícone, não pelo texto (que muda de idioma)');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});

// ── a parte que usa a tela, num DOM de mentira ──
type Ouvinte = (ev: Evento) => void;
interface Evento { target: El; key?: string; shiftKey?: boolean; preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void; tratado?: boolean }
class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; rect = { left: 0, right: 0, width: 0 };
  vars = new Map<string, string>(); style = { setProperty: (k: string, v: string) => { this.vars.set(k, v); }, getPropertyValue: (k: string) => this.vars.get(k) ?? '', removeProperty: (k: string) => { this.vars.delete(k); } }; className = ''; type = ''; value = ''; title = ''; placeholder = '';
  textos: Array<{ nodeValue: string; parentElement: El }> = []; oculto = false; private _t = ''; ouvintes: Record<string, Ouvinte[]> = {}; focado = 0; rolou = 0;
  constructor(public tagName = 'div') {}
  get tag() { return this.tagName.toLowerCase(); }
  get parentElement() { return this.parentNode; }
  get childElementCount() { return this.filhos.length; }
  getBoundingClientRect() { return this.rect; }
  getClientRects() { for (let n: El | null = this; n; n = n.parentNode) if (n.oculto) return []; return [{}]; }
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
    const h = /:has\(([^)]+)\)$/.exec(c);
    if (h) { const base = c.slice(0, h.index); return this.casaSimples(base || '*') && this.desc().some((d) => d.casaSimples(h[1]!)); }
    if (c === '*') return true;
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
const balao = (...textos: string[]) => { const p = el('div', 'prose'); p.textContent = textos.join(''); textos.forEach((t) => p.textos.push({ nodeValue: t, parentElement: p })); return p; };
// balão com texto partido em vários nós (negrito, vários parágrafos): cada parte diz o elemento onde o texto mora
const balaoMisto = (...partes: Array<[string, string]>) => { const p = el('div', 'prose'); const pais = new Map<string, El>(); for (const [tag, t] of partes) { let e = pais.get(tag); if (!e) { e = el(tag.replace(/#\d+$/, '')); p.appendChild(e); pais.set(tag, e); } p.textos.push({ nodeValue: t, parentElement: e }); } return p; };

function cena(opts: { textos?: string[][]; largura?: 'desktop' | 'celular'; comContato?: boolean } = {}) {
  const raiz = el('div'), wrap = el('div', 'conversation-details-wrap'); raiz.appendChild(wrap);
  const acoes = el('div', 'actions--container'), linhaAcoes = el('div', '', {}, [acoes]), cab = el('div', '', { 'data-wap-cab': '' }, [linhaAcoes]); wrap.appendChild(cab);
  const painel = el('ul', 'conversation-panel'); (opts.textos ?? []).forEach((t) => painel.appendChild(balao(...t))); wrap.appendChild(painel);
  const campo = el('textarea'); wrap.appendChild(campo);
  let contato: El | null = null, fechouContato = 0;
  if (opts.comContato) { const secao = el('section'), pn = el('div', 'max-w-sm fixed'), cab2 = el('div', 'h-12 border-b'), x = el('button', '', {}, [el('span', 'i-lucide-x')]); x.addEventListener('click', () => { fechouContato++; pn.oculto = true; }); cab2.appendChild(x); pn.appendChild(cab2); secao.appendChild(pn); raiz.appendChild(secao); contato = pn; }
  const destaques = new Map<string, unknown>(), apagados: string[] = [], setados: string[] = [];
  const fila: Array<{ em: number; f: () => void; id: number }> = []; let agora = 0, ids = 0;
  const document = { body: el('body'), documentElement: el('html'), activeElement: null as El | null, querySelector: (s: string) => raiz.querySelector(s), querySelectorAll: (s: string) => raiz.querySelectorAll(s), createElement: (t: string) => new El(t),
    createTreeWalker: (r: El) => { const ns = r.textos.slice(); return { nextNode: () => ns.shift() ?? null }; } };
  class Range { nodo: unknown; fimNodo: unknown; i = 0; f = 0; get startContainer() { return this.nodo as { parentElement: El }; } setStart(n: { nodeValue: string }, i: number) { if (i < 0 || i > n.nodeValue.length) throw new Error('IndexSizeError'); this.nodo = n; this.i = i; } setEnd(n: { nodeValue: string }, f: number) { if (f < 0 || f > n.nodeValue.length) throw new Error('IndexSizeError'); this.fimNodo = n; this.f = f; } }
  class Highlight { itens: Range[] = []; add(r: Range) { this.itens.push(r); } }
  const ctx: Record<string, unknown> = {
    document, location: { pathname: '/app/accounts/1/conversations/5' }, window: { CSS: { highlights: { set: (k: string, v: unknown) => { setados.push(k); destaques.set(k, v); }, delete: (k: string) => { apagados.push(k); destaques.delete(k); } } } },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 }, Range, Highlight, String, Number, Object, Array, Math, RegExp, LIGADO: true, DESKTOP: opts.largura !== 'celular',
    setTimeout: (f: () => void, ms: number) => { const id = ++ids; fila.push({ em: agora + ms, f, id }); return id; },
    clearTimeout: (id: number) => { const i = fila.findIndex((x) => x.id === id); if (i >= 0) fila.splice(i, 1); },
  };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; } function desktop(){ return DESKTOP; }
    var LP = (function(){${LOGICA_PESQUISA_JS}})();${GLUE_PESQUISA_JS}`, ctx);
  const passar = () => vm.runInContext('atualizarPesquisa()', ctx);
  const barra = () => raiz.querySelector('[data-wap-pesq]'), lupa = () => raiz.querySelector('[data-wap-lupa]');
  const avancar = (ms: number) => { agora += ms; for (;;) { const i = fila.findIndex((x) => x.em <= agora); if (i < 0) break; const [t] = fila.splice(i, 1); t!.f(); } };
  const digitar = (q: string, esperar = true) => { const i = barra()!.querySelector('input')!; i.value = q; i.emitir('input'); if (esperar) avancar(150); };
  const tecla = (key: string, alvo?: El) => { const ev: Evento = { target: alvo ?? campo, key, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { ev.tratado = true; } }; const r = (vm.runInContext('pesquisaTeclado', ctx) as (e: Evento) => boolean)(ev); return { r, ev }; };
  return { ctx, raiz, wrap, painel, campo, destaques, apagados, setados, fila, avancar, contato: () => contato, fechouContato: () => fechouContato, document, passar, barra, lupa, digitar, tecla, abrir() { passar(); lupa()!.click(); return barra()!; } };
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

test('PESQUISA trechos em nós de verdade: o achado que cruza nós vira começo e fim certos; a quebra entre blocos nunca é achada', () => {
  const partes = [{ ini: 0, len: 5, real: true }, { ini: 5, len: 3, real: true }, { ini: 8, len: 8, real: true }];
  assert.deepEqual(L.ondeCai(partes, 0, 8), { a: 0, ao: 0, b: 1, bo: 3 }, 'avali + ação');
  assert.deepEqual(L.ondeCai(partes, 2, 4), { a: 0, ao: 2, b: 0, bo: 4 }); assert.deepEqual(L.ondeCai(partes, 5, 8), { a: 1, ao: 0, b: 1, bo: 3 });
  assert.deepEqual(L.ondeCai(partes, 3, 12), { a: 0, ao: 3, b: 2, bo: 4 });
  const quebra = [{ ini: 0, len: 2, real: true }, { ini: 2, len: 1, real: false }, { ini: 3, len: 2, real: true }];
  assert.equal(L.ondeCai(quebra, 2, 3), null, 'a quebra não é achado'); assert.equal(L.ondeCai(quebra, 9, 12), null); assert.equal(L.ondeCai([], 0, 1), null);
});

test('PESQUISA DOM — não acha texto escondido: a nota de transcrição que a bolha esconde e os registros escondidos pelo modo (sem caixa na tela)', () => {
  const c = cena({ textos: [['quero a avaliação'], ['transcrição: avaliação marcada'], ['outra avaliação']] });
  c.painel.filhos[1]!.oculto = true; // a nota que o lote 3 esconde
  c.painel.filhos[2]!.filhos.length; (c.painel.filhos[2]!.parentNode as El).oculto = false;
  const b = c.abrir(); c.digitar('avaliacao');
  assert.equal(b.querySelector('small')!.textContent, '2 de 2', 'o achado invisível não conta');
  assert.equal((c.destaques.get('wap-achou') as { itens: unknown[] }).itens.length, 2);
  // um nó escondido só por dentro (o elemento do texto sem caixa) também fica de fora
  const d = cena({ textos: [['sem nada aqui']] }); const filho = el('span'); filho.oculto = true; d.painel.filhos[0]!.appendChild(filho);
  d.painel.filhos[0]!.textos.push({ nodeValue: 'avaliação escondida', parentElement: filho });
  d.abrir(); d.digitar('avaliacao'); assert.equal(d.barra()!.querySelector('small')!.textContent, 'nada');
});

test('PESQUISA DOM — espera ~150 ms depois da última tecla: 5 teclas, uma só busca; Enter busca na hora; campo vazio limpa na hora', () => {
  const c = cena({ textos: [['avaliação marcada']] }); const b = c.abrir();
  for (const q of ['a', 'av', 'ava', 'aval', 'avali']) { c.digitar(q, false); c.avancar(100); }
  assert.equal(c.setados.filter((k) => k === 'wap-achou').length, 0, 'enquanto digita (menos de 150 ms entre as teclas) nada é buscado');
  c.avancar(150); assert.equal(c.setados.filter((k) => k === 'wap-achou').length, 1, 'uma só busca no fim'); assert.equal(b.querySelector('small')!.textContent, '1 de 1');
  c.digitar('av', false); b.querySelector('input')!.emitir('keydown', { key: 'Enter' } as never); assert.equal(c.setados.filter((k) => k === 'wap-achou').length, 2, 'Enter busca já'); assert.equal(c.fila.length, 0, 'a espera foi cancelada');
  c.digitar('avali', false); c.digitar('', false); assert.equal(b.querySelector('small')!.textContent, '', 'vazio limpa na hora'); assert.equal(c.fila.length, 0);
  c.digitar('ava', false); c.tecla('Escape', b.querySelector('input')!); assert.equal(c.fila.length, 0, 'fechar cancela a espera');
});

test('PESQUISA DOM — chegou mensagem com a pesquisa aberta: os resultados se atualizam, no mesmo achado e sem rolar a tela; sem mudança nada é refeito', () => {
  const c = cena({ textos: [['avaliação um'], ['avaliação dois']] }); const b = c.abrir(); c.digitar('avaliacao');
  assert.equal(b.querySelector('small')!.textContent, '2 de 2'); b.querySelector('[data-a=sobe]')!.click(); assert.equal(b.querySelector('small')!.textContent, '1 de 2');
  const sets = c.setados.length; c.passar(); c.passar(); assert.equal(c.setados.length, sets, 'nada mudou: não busca de novo');
  const rolou = (c.destaques.get('wap-atual') as { itens: Array<{ nodo: { parentElement: El } }> }).itens[0]!.nodo.parentElement.rolou;
  c.painel.appendChild(balao('e a avaliação três')); c.passar();
  assert.equal(b.querySelector('small')!.textContent, '1 de 3', 'achou a nova e ficou no mesmo');
  assert.equal((c.destaques.get('wap-achou') as { itens: unknown[] }).itens.length, 3);
  assert.equal((c.destaques.get('wap-atual') as { itens: Array<{ nodo: { parentElement: El } }> }).itens[0]!.nodo.parentElement.rolou, rolou, 'sem rolar a tela');
  c.digitar('ava', false); c.painel.appendChild(balao('avaliação quatro')); c.passar(); assert.equal(b.querySelector('small')!.textContent, '1 de 3', 'digitando (espera pendente) não refaz por fora');
});

test('PESQUISA DOM — palavra partida por negrito acha inteira; texto de parágrafos diferentes não se junta', () => {
  const c = cena(); c.painel.appendChild(balaoMisto(['span', 'quero a avali'], ['b', 'ação'], ['span#2', ' marcada']));
  c.painel.appendChild(balaoMisto(['p', 'termina em ab'], ['p#2', 'cd começa']));
  const b = c.abrir(); c.digitar('avaliacao'); assert.equal(b.querySelector('small')!.textContent, '1 de 1');
  const r = (c.destaques.get('wap-achou') as { itens: Array<{ nodo: { nodeValue: string }; fimNodo: { nodeValue: string }; i: number; f: number }> }).itens[0]!;
  assert.equal(r.nodo.nodeValue, 'quero a avali'); assert.equal(r.i, 8); assert.equal(r.fimNodo.nodeValue, 'ação'); assert.equal(r.f, 4, 'o trecho começa num nó e termina no outro');
  c.digitar('abcd'); assert.equal(b.querySelector('small')!.textContent, 'nada', 'fim de um parágrafo + começo do outro não é um achado');
  c.digitar('ab'); assert.equal(b.querySelector('small')!.textContent, '1 de 1'); c.digitar('cd c'); assert.equal(b.querySelector('small')!.textContent, '1 de 1');
});

test('PESQUISA DOM — fechar devolve o foco a quem abriu; no celular o «x» da tela do contato é achado pelo ícone (não pelo texto) e só no celular', () => {
  const c = cena({ textos: [['olá']] }); c.document.activeElement = c.campo; const b = c.abrir(); assert.equal(c.campo.focado, 0);
  c.tecla('Escape', b.querySelector('input')!); assert.equal(c.campo.focado, 1, 'o foco volta ao campo de escrever');
  const d = cena({ textos: [['olá']], largura: 'celular', comContato: true }); d.abrir(); assert.equal(d.fechouContato(), 1, 'no celular fecha a tela do contato para a pesquisa aparecer');
  const e = cena({ textos: [['olá']], comContato: true }); e.abrir(); assert.equal(e.fechouContato(), 0, 'no computador não fecha nada');
});

test('PESQUISA foco: trocar de conversa com a pesquisa aberta NÃO puxa o foco para quem abriu a pesquisa (a atendente já está digitando); só voltar (botão) ou Esc devolvem', () => {
  const c = cena({ textos: [['olá'], ['oi']] });
  c.passar(); const lupa = c.lupa()!;
  c.document.activeElement = lupa; lupa.click(); // Chrome: o botão clicado fica com o foco → pq.foco = lupa
  c.digitar('ol');
  const antesLupa = lupa.focado;
  c.campo.focus(); c.document.activeElement = c.campo; // a atendente clica outra conversa e começa a escrever no campo de resposta
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/6'; c.passar(); // o laço de 1 s passa
  assert.equal(c.barra(), null, 'a pesquisa da conversa anterior fecha');
  assert.equal(lupa.focado, antesLupa, 'o foco não foi puxado do campo de escrever para a lupa');
  // a limpeza do modo (voltar a «Atual») também não mexe no foco
  const d = cena({ textos: [['olá']] }); d.passar(); const lupaD = d.lupa()!;
  d.document.activeElement = lupaD; lupaD.click(); d.digitar('ol'); const antesD = lupaD.focado;
  d.ctx.LIGADO = false; d.passar();
  assert.equal(d.barra(), null); assert.equal(lupaD.focado, antesD, 'limpar o modo não devolve foco');
  // quem fecha por vontade própria (botão de voltar) ganha o foco de volta
  const e = cena({ textos: [['olá']] }); e.passar(); const lupaE = e.lupa()!;
  e.document.activeElement = lupaE; lupaE.click(); e.digitar('ol'); const antesE = lupaE.focado;
  e.barra()!.querySelector('[data-a=fecha]')!.click();
  assert.equal(e.barra(), null); assert.equal(lupaE.focado, antesE + 1, 'o botão de voltar devolve o foco a quem abriu');
});

test('PESQUISA DOM — Enter durante a composição (IME/teclado do celular, keyCode 229) NÃO busca nem anda de achado; Enter normal segue igual', () => {
  const c = cena({ textos: [['avaliação marcada']] }); const b = c.abrir(); c.digitar('avaliacao');
  const inp = b.querySelector('input')!, antes = c.setados.length, cont = b.querySelector('small')!.textContent;
  inp.emitir('keydown', { key: 'Enter', isComposing: true } as never);
  inp.emitir('keydown', { key: 'Enter', keyCode: 229 } as never);
  assert.equal(c.setados.length, antes, 'não refez a busca'); assert.equal(b.querySelector('small')!.textContent, cont, 'não andou de achado');
  c.digitar('av', false); inp.emitir('keydown', { key: 'Enter' } as never);
  assert.ok(c.setados.length > antes, 'Enter normal busca já');
});

test('PESQUISA DOM — <br> dentro do balão vale como espaço: «olá<br>mundo» acha «ola mundo», nunca «olamundo»', () => {
  const c = cena(); const p = el('div', 'prose');
  p.textContent = 'olámundo';
  p.textos.push({ nodeValue: 'olá', parentElement: p }, { nodeType: 1, nodeName: 'BR', parentElement: p } as never, { nodeValue: 'mundo', parentElement: p });
  c.painel.appendChild(p);
  const b = c.abrir(); c.digitar('ola mundo'); assert.equal(b.querySelector('small')!.textContent, '1 de 1', 'a quebra de linha é um espaço');
  c.digitar('olamundo'); assert.equal(b.querySelector('small')!.textContent, 'nada', 'sem o <br> virar espaço, as duas palavras não se colam');
});

test('PESQUISA DOM — abrir a pesquisa logo depois de trocar de conversa (antes do laço de 1 s passar) NÃO a fecha na passada seguinte; trocar de conversa de novo fecha', () => {
  const c = cena({ textos: [['olá']] }); c.passar();
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/6'; // trocou de conversa e abriu a pesquisa antes do laço perceber
  const lupa = c.lupa()!; lupa.click(); const b = c.barra()!; c.digitar('ol'); assert.ok(b); // a lupa já estava na tela: o clique abre SEM o laço ter visto a troca
  c.passar(); assert.ok(c.barra(), 'a pesquisa recém-aberta segue aberta'); assert.equal(b.querySelector('small')!.textContent, '1 de 1');
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/7'; c.passar();
  assert.equal(c.barra(), null, 'outra troca de conversa fecha');
});

// ── a lupa não pode ficar debaixo do «Tarefas» (medido em produção em 09/12/2026: com a janela larga, document.elementFromPoint no centro da lupa devolvia o <a> «Tarefas») ──
// A barra Etapa/Tarefas é position:absolute ancorada à direita da conversa; a lupa fica à esquerda do grupo Resolver/Arquivar, cuja largura VARIA (conversa arquivada: «Desarquivar» ~23 px mais largo).
// Por isso o recuo da barra é MEDIDO na caixa real da lupa (psBarra → --dd-wa-lupa-dir), e a CSS só tem um padrão para o instante antes da 1ª medida.
const regra = (css: string, sel: RegExp) => { const l = css.split('\n').find((x) => sel.test(x)); assert.ok(l, `regra não achada: ${sel}`); const m = /^(.*?)\{(.*)\}\s*$/.exec(l!)!; return { seletor: m[1]!.trim(), corpo: m[2]! }; };
const especificidade = (sel: string) => (sel.match(/\[[^\]]*\]|\.[\w-]+/g) ?? []).length;
const LP = new Function(`return (function(){${LOGICA_PESQUISA_JS}})()`)() as { direitaBarra(dirConversa: number, esqLupa: number, largLupa: number, folga: number): string };
// medidas de produção (09/12): ar de 16 px na borda direita do cabeçalho; entre a lupa e o grupo Resolver/Arquivar há 8 px (gap-2); o grupo mede 172 px com «Arquivar» e ~195 px com «Desarquivar»
const AR_DIREITA = 16, VAO = 8, LUPA = 40;
const lupaEsq = (janela: number, grupo: number) => janela - AR_DIREITA - grupo - VAO - LUPA;

test('PESQUISA CABEÇALHO: a medida da barra deixa o «Tarefas» terminar antes da lupa para QUALQUER largura do grupo Resolver/Arquivar (172 «Arquivar», 195 «Desarquivar», 230)', () => {
  for (const janela of [1334, 1440, 1920]) for (const grupo of [172, 195, 230]) {
    const direita = LP.direitaBarra(janela, lupaEsq(janela, grupo), LUPA, 6);
    assert.match(direita, /^\d+px$/);
    const tarefasDir = janela - Number(direita.replace('px', ''));
    assert.ok(tarefasDir <= lupaEsq(janela, grupo) - 6, `janela ${janela}, grupo ${grupo}: o «Tarefas» termina em ${tarefasDir}, a lupa começa em ${lupaEsq(janela, grupo)}`);
  }
  // o defeito do 1º conserto: um número fixo para o grupo de 172 px cobre a lupa quando o grupo é o de «Desarquivar» (195 px)
  const fixo = LP.direitaBarra(1440, lupaEsq(1440, 172), LUPA, 6), fixoPx = Number(fixo.replace('px', ''));
  assert.ok(1440 - fixoPx > lupaEsq(1440, 195), 'com o número fixo de 172 px o «Tarefas» cobriria a lupa na conversa arquivada');
  // sem caixa (lupa escondida no celular, ainda sem medida, ou caixa invertida): sem medida, a CSS cai no padrão
  assert.equal(LP.direitaBarra(1440, 1204, 0, 6), ''); assert.equal(LP.direitaBarra(1440, 1500, 40, 6), ''); assert.equal(LP.direitaBarra(0, 0, 40, 6), '');
});

test('PESQUISA CABEÇALHO: o laço mede a lupa REAL e refaz a medida quando o grupo muda de largura (arquivar/desarquivar), na linha própria e ao voltar a «Atual»', () => {
  const c = cena(); c.passar();
  const lupa = c.lupa()!; c.wrap.rect = { left: 496, right: 1440, width: 944 };
  const lerVar = () => c.wrap.vars.get('--dd-wa-lupa-dir');
  lupa.rect = { left: lupaEsq(1440, 172), right: lupaEsq(1440, 172) + LUPA, width: LUPA };
  assert.equal(c.passar(), true, 'a medida mudou (nasceu)'); assert.equal(lerVar(), '242px', 'grupo de «Arquivar» (172 px)');
  assert.equal(c.passar(), false, 'sem mudança, nada a refazer');
  lupa.rect = { left: lupaEsq(1440, 195), right: lupaEsq(1440, 195) + LUPA, width: LUPA };
  assert.equal(c.passar(), true); assert.equal(lerVar(), '265px', 'conversa arquivada: o grupo de «Desarquivar» (195 px) empurra a lupa 23 px e a barra recua os mesmos 23 px');
  lupa.rect = { left: 0, right: 0, width: 0 }; // lupa sem caixa (celular, display:none)
  assert.equal(c.passar(), true); assert.equal(lerVar(), undefined, 'sem caixa: sem medida (a CSS cai no padrão)');
  lupa.rect = { left: lupaEsq(1440, 172), right: lupaEsq(1440, 172) + LUPA, width: LUPA }; c.passar(); assert.equal(lerVar(), '242px');
  (c.document.documentElement as El).setAttribute('data-dd-wa-cab-linha', '1'); // linha própria: a barra não é absoluta
  assert.equal(c.passar(), true); assert.equal(lerVar(), undefined, 'linha própria: sem medida');
  (c.document.documentElement as El).removeAttribute('data-dd-wa-cab-linha'); c.passar(); assert.equal(lerVar(), '242px');
  c.ctx.LIGADO = false; c.passar(); assert.equal(lerVar(), undefined, 'voltou a «Atual»: a medida some junto com a lupa'); assert.equal(c.lupa(), null);
});

test('PESQUISA CABEÇALHO: a CSS usa a medida (com o padrão de 172 px antes da 1ª medida), só com a lupa, só fora da linha própria, só em «WhatsApp Web», e vence a regra antiga', () => {
  const base = regra(CSS_MODO_WHATSAPP, /position:absolute!important;top:calc\(var\(--dd-wa-cab-topo/);
  const nova = regra(CSS_PESQUISA, /:has\(\[data-wap-lupa\]\)>div\.border-b\.h-10\{/);
  const m = /(?:^|;)right:var\(--dd-wa-lupa-dir,(\d+)px\)/.exec(nova.corpo); assert.ok(m, 'o recuo vem da variável medida');
  assert.ok(Number(m![1]) >= AR_DIREITA + 172 + VAO + LUPA, 'o padrão já cobre a lupa para o grupo de «Arquivar»');
  assert.ok(nova.seletor.startsWith('html[data-dd-wap][data-dd-wa]'), 'só em «WhatsApp Web»');
  assert.ok(nova.seletor.includes(':not([data-dd-wa-cab-linha])'), 'na linha própria a barra não é absoluta: nada muda');
  assert.ok(especificidade(nova.seletor) > especificidade(base.seletor), 'a regra nova precisa vencer a antiga (o right da antiga não é !important)');
  assert.ok(!/right:\d+px!important/.test(base.corpo) && /right:180px/.test(base.corpo), '«Atual» e a barra sem lupa seguem com a conta de sempre (180 px)');
});

test('PESQUISA CABEÇALHO: o laço do modo refaz a Etapa na mesma volta em que a medida da barra muda (a Etapa nunca fica 1 s por cima do «Tarefas»)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(js.includes('if (atualizarPesquisa()) atualizarEtapa();'));
  assert.ok(js.indexOf('atualizarEtapa(); } catch (e) {}') < js.indexOf('if (atualizarPesquisa()) atualizarEtapa();'), 'a Etapa normal roda antes; a lupa só nasce depois dela');
  assert.ok(GLUE_PESQUISA_JS.includes('acoes.parentElement.insertBefore(b, acoes)'), 'a lupa fica entre a Etapa/Tarefas e o grupo');
  assert.ok(GLUE_PESQUISA_JS.includes('return mudou;'));
});

test('PESQUISA página de busca (cola): troca só a frase em inglês dentro do texto, com «$&»/«$1» literais no resto, e desfaz ao sair do modo; esconde a aba «Artigos»', () => {
  const mk = (v: string) => ({ nodeType: 3, nodeValue: v, parentElement: { tagName: 'SPAN' } as unknown });
  const nos = [mk(' atualizado about 1 month ago '), mk('Nenhum contatos foi encontrado para a consulta \'a$&b $1\''), mk('Paulo (teste)'), mk('almost 2 years ago')];
  const aba = { tagName: 'BUTTON', textContent: ' Artigos ', parentElement: null as unknown, previousElementSibling: null as unknown, attrs: new Map<string, string>(), hasAttribute(n: string) { return this.attrs.has(n); }, setAttribute(n: string, v: string) { this.attrs.set(n, v); }, removeAttribute(n: string) { this.attrs.delete(n); } };
  const outra = { tagName: 'BUTTON', textContent: 'Mensagens', parentElement: null as unknown };
  // a faixa das abas é o pai do botão «Todos os resultados»: ganha a marca que faz o CELULAR quebrar as abas em 2 linhas
  const faixa = { attrs: new Map<string, string>(), hasAttribute(n: string) { return this.attrs.has(n); }, setAttribute(n: string, v: string) { this.attrs.set(n, v); }, removeAttribute(n: string) { this.attrs.delete(n); } };
  const todos = { tagName: 'BUTTON', textContent: ' Todos os resultados ', parentElement: faixa as unknown };
  const pai = { children: [outra, aba] }; aba.parentElement = pai; outra.parentElement = pai;
  const fila = [...nos];
  const ctx = vm.createContext({
    document: { querySelector: () => ({}), querySelectorAll: (s: string) => (s === 'main button' ? [todos, outra, aba] : s === '[data-wap-busca-esconde],[data-wap-busca-abas]' ? [...(aba.hasAttribute('data-wap-busca-esconde') ? [aba] : []), ...(faixa.hasAttribute('data-wap-busca-abas') ? [faixa] : [])] : []), createTreeWalker: () => ({ nextNode: () => fila.shift() ?? null }) },
    location: { pathname: '/app/accounts/1/search' }, NodeFilter: { SHOW_TEXT: 4 }, visualWap: () => true, desktop: () => true,
  });
  vm.runInContext(`var LP = (function(){${LOGICA_PESQUISA_JS}})();\n${GLUE_PESQUISA_JS}`, ctx);
  vm.runInContext('psBuscaTrocar()', ctx);
  assert.equal(nos[0]!.nodeValue, ' atualizado há cerca de 1 mês ', 'o prefixo em português e os espaços ficam');
  assert.equal(nos[1]!.nodeValue, 'Nenhum contato encontrado para «a$&b $1»', '«$&» e «$1» da consulta saem literais');
  assert.equal(nos[2]!.nodeValue, 'Paulo (teste)'); assert.equal(nos[3]!.nodeValue, 'há quase 2 anos');
  assert.equal(aba.hasAttribute('data-wap-busca-esconde'), true, 'aba «Artigos» escondida');
  assert.equal(faixa.hasAttribute('data-wap-busca-abas'), true, 'a faixa das abas é marcada (o CSS do celular a quebra em 2 linhas)');
  vm.runInContext('psBuscaDesfaz()', ctx);
  assert.equal(faixa.hasAttribute('data-wap-busca-abas'), false, 'ao sair do modo a faixa volta ao que era');
  assert.equal(nos[0]!.nodeValue, ' atualizado about 1 month ago '); assert.equal(nos[3]!.nodeValue, 'almost 2 years ago'); assert.equal(aba.hasAttribute('data-wap-busca-esconde'), false);
});
