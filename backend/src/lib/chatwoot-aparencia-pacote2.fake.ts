/**
 * DOM de mentira para os testes do pacote 2 (chatwoot-aparencia-pacote2a.test.ts). Não existe jsdom no repositório, então este arquivo tem o mínimo que as peças do pacote usam:
 * nós com atributos, filhos e texto; buscador de seletores (tag, #id, .classe, [attr], [attr="v"], [attr*="v"], :not(...), vírgula, espaço e «>»); eventos com fase de captura e de bolha;
 * estilo com getPropertyValue; retângulos configuráveis. Nada de dado real: só nomes inventados.
 */
export type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
export type Ouvinte = { f: (e: Evento) => void; captura: boolean };
export type Evento = { type: string; target: El; key?: string; deltaX?: number; deltaY?: number; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; prevenido: boolean; parou: boolean; preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void };

const rect = (l: number, t: number, w: number, h: number): Rect => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h });

function partes(sel: string, sep: string): string[] {
  const r: string[] = []; let d = 0, q = '', atual = '';
  for (const ch of sel) {
    if (q) { atual += ch; if (ch === q) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; atual += ch; continue; }
    if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--;
    if (ch === sep && d === 0) { r.push(atual); atual = ''; continue; }
    atual += ch;
  }
  r.push(atual); return r.map((x) => x.trim()).filter(Boolean);
}

// «a > b c» vira [['a', ' '], ['b', '>'], ['c', ...]]: cada composto e o combinador que o liga ao composto anterior
function complexo(sel: string): Array<{ comp: string; comb: '' | ' ' | '>' }> {
  const out: Array<{ comp: string; comb: '' | ' ' | '>' }> = []; let comp = '', comb: '' | ' ' | '>' = '', d = 0, q = '';
  const fecha = () => { if (comp) { out.push({ comp, comb }); comp = ''; comb = ' '; } };
  for (const ch of sel.trim()) {
    if (q) { comp += ch; if (ch === q) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; comp += ch; continue; }
    if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--;
    if (d === 0 && ch === '>') { fecha(); comb = '>'; continue; }
    if (d === 0 && /\s/.test(ch)) { if (comp) { out.push({ comp, comb }); comp = ''; comb = ' '; } continue; }
    comp += ch;
  }
  fecha(); return out;
}

export class El {
  attrs = new Map<string, string>();
  filhos: El[] = [];
  parentNode: El | null = null;
  ouvintes: Record<string, Ouvinte[]> = {};
  style: Record<string, string> & { getPropertyValue(k: string): string; setProperty(k: string, v: string): void; removeProperty(k: string): string } = (() => { const m: Record<string, string> = {}; return Object.assign(m, { getPropertyValue: (k: string) => m['--' + k] ?? m[k] ?? '', setProperty: (k: string, v: string) => { m[k] = v; }, removeProperty: (k: string) => { const v = m[k] ?? ''; delete m[k]; return v; } }); })();
  className = '';
  type = ''; title = ''; placeholder = ''; min = ''; max = ''; step = ''; inputMode = ''; disabled = false; hidden = false; selected = false;
  clicks = 0; foco = 0; raiz = false; rectP: Rect = rect(10, 10, 80, 30); visivel = true; position = 'static';
  private _t = ''; private _v: string | null = null;
  constructor(public tag: string, public doc: Doc | null = null) {}
  get tagName(): string { return this.tag.toUpperCase(); }
  get id(): string { return this.attrs.get('id') ?? ''; } set id(v: string) { this.attrs.set('id', v); }
  get textContent(): string { return this.tag === '#text' ? this._t : this.filhos.map((f) => f.textContent).join(''); }
  set textContent(v: string) { if (this.tag === '#text') { this._t = String(v); return; } this.filhos.forEach((f) => { f.parentNode = null; }); this.filhos = []; if (v !== '' && v != null) { const t = new El('#text'); t._t = String(v); t.parentNode = this; this.filhos.push(t); } }
  get innerText(): string { return this.textContent; }
  get value(): string { return this._v ?? this.attrs.get('value') ?? ''; } set value(v: string) { this._v = String(v); }
  get firstChild(): El | null { return this.filhos[0] ?? null; }
  get lastChild(): El | null { return this.filhos[this.filhos.length - 1] ?? null; }
  get firstElementChild(): El | null { return this.filhos.find((f) => f.tag !== '#text') ?? null; }
  get children(): El[] { return this.filhos.filter((f) => f.tag !== '#text'); }
  get nextSibling(): El | null { const p = this.parentNode; return p ? p.filhos[p.filhos.indexOf(this) + 1] ?? null : null; }
  get previousSibling(): El | null { const p = this.parentNode; return p ? p.filhos[p.filhos.indexOf(this) - 1] ?? null : null; }
  get nextElementSibling(): El | null { const p = this.parentNode; if (!p) return null; const l = p.children; return l[l.indexOf(this) + 1] ?? null; }
  get previousElementSibling(): El | null { const p = this.parentNode; if (!p) return null; const l = p.children; return l[l.indexOf(this) - 1] ?? null; }
  get isConnected(): boolean { for (let n: El | null = this; n; n = n.parentNode) if (n.raiz) return true; return false; }
  get classList() { return { contains: (c: string) => this.classes().includes(c) }; }
  get offsetHeight(): number { return 40; } get offsetWidth(): number { return 252; }
  get scrollWidth(): number { return 600; } get clientWidth(): number { return 300; }
  scrollLeft = 0; scrollTop = 0;
  classes(): string[] { return String(this.className).split(/\s+/).filter(Boolean); }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: El) { e.parentNode?.removeChild(e); this.filhos.push(e); e.parentNode = this; return e; }
  insertBefore(e: El, ref: El | null) { e.parentNode?.removeChild(e); const i = ref ? this.filhos.indexOf(ref) : -1; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); e.parentNode = this; return e; }
  removeChild(e: El) { const i = this.filhos.indexOf(e); if (i >= 0) this.filhos.splice(i, 1); e.parentNode = null; return e; }
  contains(e: El | null): boolean { for (let n = e; n; n = n.parentNode) if (n === this) return true; return false; }
  addEventListener(t: string, f: (e: Evento) => void, captura?: boolean | { passive?: boolean }) { (this.ouvintes[t] ??= []).push({ f, captura: captura === true }); }
  removeEventListener(t: string, f: (e: Evento) => void) { const l = this.ouvintes[t]; if (!l) return; const i = l.findIndex((o) => o.f === f); if (i >= 0) l.splice(i, 1); }
  getBoundingClientRect(): Rect { return this.rectP; }
  getClientRects(): unknown[] { return this.visivel ? [this.rectP] : []; }
  focus() { this.foco++; if (this.doc) this.doc.activeElement = this; } blur() { if (this.doc && this.doc.activeElement === this) this.doc.activeElement = null; }
  scrollIntoView() {}
  click() { this.clicks++; this.dispara('click'); }
  casaComposto(c: string): boolean {
    let i = 0; const m = /^[a-zA-Z][\w-]*|^\*/.exec(c); if (m) { if (m[0] !== '*' && m[0].toLowerCase() !== this.tag) return false; i = m[0].length; }
    while (i < c.length) {
      const ch = c[i]!;
      if (ch === '#') { const r = /^#([\w-]+)/.exec(c.slice(i))!; if (this.id !== r[1]) return false; i += r[0].length; }
      else if (ch === '.') { const r = /^\.([\w-]+)/.exec(c.slice(i))!; if (!this.classes().includes(r[1]!)) return false; i += r[0].length; }
      else if (ch === '[') {
        const fim = c.indexOf(']', i), corpo = c.slice(i + 1, fim), r = /^([\w-]+)(?:([*^$]?)=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/.exec(corpo);
        if (!r) return false; const v = this.getAttribute(r[1]!); const esp = r[3] ?? r[4] ?? r[5];
        if (r[1] === 'class' && esp !== undefined && r[2] === '*') { if (!String(this.className).includes(esp)) return false; }
        else {
          const real = r[1] === 'class' ? this.className : v; if (real === null || real === undefined) return false;
          if (esp !== undefined && (r[2] === '*' ? !String(real).includes(esp) : r[2] === '^' ? !String(real).startsWith(esp) : r[2] === '$' ? !String(real).endsWith(esp) : String(real) !== esp)) return false;
        }
        i = fim + 1;
      } else if (c.startsWith(':not(', i)) {
        let d = 0, j = i + 4; for (; j < c.length; j++) { if (c[j] === '(') d++; if (c[j] === ')') { d--; if (d === 0) break; } }
        if (this.casaComposto(c.slice(i + 5, j))) return false; i = j + 1;
      } else return false;
    }
    return true;
  }
  casa(sel: string): boolean { return partes(sel, ',').some((alt) => this.casaComplexo(complexo(alt), complexo(alt).length - 1)); }
  private casaComplexo(l: Array<{ comp: string; comb: string }>, i: number): boolean {
    if (!this.casaComposto(l[i]!.comp)) return false; if (i === 0) return true;
    if (l[i]!.comb === '>') return !!this.parentNode && this.parentNode.casaComplexo(l, i - 1);
    for (let p = this.parentNode; p; p = p.parentNode) if (p.casaComplexo(l, i - 1)) return true;
    return false;
  }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  querySelectorAll(sel: string): El[] { return this.desc().filter((e) => e.tag !== '#text' && e.casa(sel)); }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.parentNode) if (n.tag !== '#text' && n.casa(sel)) return n; return null; }
  // o evento desce em captura (raiz → alvo) e sobe em bolha (alvo → raiz); stopPropagation corta as fases seguintes; stopImmediatePropagation corta os ouvintes que faltam
  dispara(tipo: string, extra: Record<string, unknown> = {}): Evento {
    let imediato = false;
    const ev: Evento = { type: tipo, target: this, prevenido: false, parou: false, preventDefault() { ev.prevenido = true; }, stopPropagation() { ev.parou = true; }, stopImmediatePropagation() { ev.parou = true; imediato = true; }, ...extra } as Evento;
    const caminho: El[] = []; for (let n: El | null = this; n; n = n.parentNode) caminho.push(n);
    for (const n of [...caminho].reverse()) { if (ev.parou) break; for (const o of [...(n.ouvintes[tipo] ?? [])]) { if (o.captura) { o.f(ev); if (imediato) break; } } }
    for (const n of caminho) { if (ev.parou) break; for (const o of [...(n.ouvintes[tipo] ?? [])]) { if (!o.captura) { o.f(ev); if (imediato) break; } } }
    return ev;
  }
}

export class Doc extends El {
  activeElement: El | null = null; hidden = false;
  body: El; documentElement: El;
  constructor() {
    super('#document'); this.doc = this; this.raiz = true;
    this.documentElement = new El('html', this); this.documentElement.rectP = rect(0, 0, 1366, 768); this.body = new El('body', this);
    this.appendChild(this.documentElement); this.documentElement.appendChild(this.body);
  }
  createElement(tag: string): El { return new El(tag, this); }
  createTextNode(t: string): El { const e = new El('#text', this); e.textContent = t; return e; }
  getElementById(id: string): El | null { return this.querySelector('#' + id); }
}

/** Atalho: um nó com classes, atributos e filhos (e o documento a que pertence). */
export function no(doc: Doc, tag: string, cls = '', attrs: Record<string, string> = {}, filhos: El[] = [], texto?: string): El {
  const e = doc.createElement(tag); e.className = cls; for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]!);
  if (texto !== undefined) e.textContent = texto; for (const f of filhos) e.appendChild(f); return e;
}
export { rect };
