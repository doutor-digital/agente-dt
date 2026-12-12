// Tela de login nova do CRM Atende: só existe em /app/login, some inteira ao sair dela (o Chatwoot é uma SPA), CSS todo escopado,
// o login segue igual (nenhum nó do Vue trocado ou movido; os ouvintes só leem) e a SENHA nunca é lida nem guardada.
// O navegador é um DOM mínimo feito aqui (o backend não tem jsdom): só o que o bloco usa. A prova no Chrome de verdade está no PR.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { telaLoginJs, telaLoginLigada, CSS_TELA_LOGIN, LINK_SUPORTE_LOGIN, NUMERO_SUPORTE_LOGIN, FONTE_LOGIN } = await import('./chatwoot-tela-login.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');

// ───────────── um DOM mínimo ─────────────
class Texto {
  nodeType = 3;
  parentNode: No | null = null;
  constructor(public nodeValue: string) {}
  get textContent(): string { return this.nodeValue; }
}
const VOID = new Set<string>();
class No {
  nodeType = 1;
  tagName: string;
  children: Array<No | Texto> = [];
  parentNode: No | null = null;
  attrs: Record<string, string> = {};
  style: Record<string, string> = {};
  value = '';
  checked = false;
  disabled = false;
  href = ''; target = ''; rel = ''; src = '';
  constructor(tag: string, public doc?: Doc) { this.tagName = tag.toUpperCase(); }
  get firstChild(): No | Texto | null { return this.children[0] ?? null; }
  get parentElement(): No | null { return this.parentNode; }
  get className(): string { return this.attrs.class ?? ''; }
  set className(v: string) { this.attrs.class = v; }
  get name(): string { return this.attrs.name ?? ''; }
  get type(): string { return this.attrs.type ?? ''; }
  set type(v: string) { this.attrs.type = v; }
  get classes(): string[] { return this.className.split(/\s+/).filter(Boolean); }
  classList = {
    add: (...c: string[]) => { const s = new Set(this.classes); c.forEach((x) => s.add(x)); this.className = [...s].join(' '); },
    remove: (...c: string[]) => { this.className = this.classes.filter((x) => !c.includes(x)).join(' '); },
    contains: (c: string) => this.classes.includes(c),
  };
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  hasAttribute(k: string) { return k in this.attrs; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  private solta(n: No | Texto) { if (n.parentNode) n.parentNode.children = n.parentNode.children.filter((c) => c !== n); n.parentNode = this; }
  appendChild<T extends No | Texto>(n: T): T { this.solta(n); this.children.push(n); return n; }
  insertBefore<T extends No | Texto>(n: T, ref: No | Texto | null): T { this.solta(n); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(n); else this.children.splice(i, 0, n); return n; }
  removeChild(n: No | Texto) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; return n; }
  get textContent(): string { return this.children.map((c) => c.textContent).join(''); }
  set textContent(t: string) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; if (t) this.appendChild(new Texto(t)); }
  set innerHTML(h: string) {
    this.children.forEach((c) => { c.parentNode = null; }); this.children = [];
    const pilha: No[] = [this]; const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g; let m: RegExpExecArray | null;
    while ((m = re.exec(h))) {
      if (m[5] !== undefined) { pilha[pilha.length - 1]!.appendChild(new Texto(m[5])); continue; }
      if (m[1] === '/') { pilha.pop(); continue; }
      const n = new No(m[2]!, this.doc); for (const a of (m[3] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)) n.attrs[a[1]!] = a[2]!;
      pilha[pilha.length - 1]!.appendChild(n); if (!m[4] && !VOID.has(n.tagName)) pilha.push(n);
    }
  }
  *descendentes(): Generator<No> { for (const c of this.children) if (c instanceof No) { yield c; yield* c.descendentes(); } }
  querySelectorAll(sel: string): No[] { return [...this.descendentes()].filter((n) => n.matches(sel)); }
  querySelector(sel: string): No | null { return this.querySelectorAll(sel)[0] ?? null; }
  private compacto(n: No, c: string): boolean {
    const m = /^([a-zA-Z0-9]*)((?:\.[\w-]+|\[[\w-]+(?:=[\w-]+)?\])*)$/.exec(c); if (!m) throw new Error('seletor que o DOM de teste não entende: ' + c);
    if (m[1] && n.tagName !== m[1].toUpperCase()) return false;
    for (const p of m[2]!.match(/\.[\w-]+|\[[\w-]+(?:=[\w-]+)?\]/g) ?? []) {
      if (p[0] === '.') { if (!n.classes.includes(p.slice(1))) return false; continue; }
      const [k, v] = p.slice(1, -1).split('='); if (!(k! in n.attrs) || (v !== undefined && n.attrs[k!] !== v)) return false;
    }
    return true;
  }
  matches(sel: string): boolean {
    return sel.split(',').some((g) => {
      const cs = g.trim().split(/\s+/); let n: No | null = this;
      if (!this.compacto(this, cs[cs.length - 1]!)) return false;
      for (let i = cs.length - 2; i >= 0; i--) { n = n.parentNode; while (n && !this.compacto(n, cs[i]!)) n = n.parentNode; if (!n) return false; }
      return true;
    });
  }
  closest(sel: string): No | null { for (let n: No | null = this; n; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  dispatchEvent(ev: { type: string; target?: unknown }) { ev.target = this; this.doc?.disparar(ev.type, ev); return true; }
  focus() { if (this.doc) { this.doc.activeElement = this; this.doc.disparar('focusin', { type: 'focusin', target: this }); } }
}

type Ouvinte = (ev: Record<string, unknown>) => void;
class Doc {
  documentElement = new No('html', this); head = new No('head', this); body = new No('body', this);
  activeElement: No | null = null;
  ouvintes = new Map<string, Set<Ouvinte>>();
  constructor() { this.documentElement.appendChild(this.head); this.documentElement.appendChild(this.body); }
  createElement(t: string) { return new No(t, this); }
  createElementNS(_ns: string, t: string) { return new No(t, this); }
  createTextNode(t: string) { return new Texto(t); }
  querySelector(s: string) { return this.documentElement.querySelector(s); }
  querySelectorAll(s: string) { return this.documentElement.querySelectorAll(s); }
  addEventListener(t: string, f: Ouvinte) { if (!this.ouvintes.has(t)) this.ouvintes.set(t, new Set()); this.ouvintes.get(t)!.add(f); }
  removeEventListener(t: string, f: Ouvinte) { this.ouvintes.get(t)?.delete(f); }
  disparar(t: string, ev: Record<string, unknown>) { for (const f of [...(this.ouvintes.get(t) ?? [])]) f(ev); }
  get total() { let n = 0; for (const s of this.ouvintes.values()) n += s.size; return n; }
}

type Pagina = { main: No; cartao: No; form: No; email: No; senha: No; olho: No; enviar: No; link: No; textoLink: Texto; vue: No[]; leiturasDaSenha: string[] };
function pagina(doc: Doc, srcLogo = 'https://logo.exemplo.test/logo.png'): Pagina {
  const el = (t: string, cls = '', filhos: Array<No | Texto> = []) => { const n = doc.createElement(t); if (cls) n.className = cls; filhos.forEach((f) => n.appendChild(f)); return n; };
  const campo = (name: string, type: string) => { const i = el('input'); i.attrs.name = name; i.attrs.type = type; return i; };
  const email = campo('email_address', 'text'); const senha = campo('password', 'password');
  const leiturasDaSenha: string[] = []; let valorSenha = '';
  Object.defineProperty(senha, 'value', { get() { leiturasDaSenha.push('value'); return valorSenha; }, set(v: string) { valorSenha = v; } });
  const olho = el('button', 'absolute inset-y-0'); olho.attrs.type = 'button';
  const textoLink = new Texto('Esqueceu-se da sua senha?'); const link = el('a', 'text-sm text-link', [textoLink]);
  const enviar = el('button', 'w-full', [el('span', '', [new Texto('Entrar')])]); enviar.attrs.type = 'submit';
  const form = el('form', 'space-y-5', [
    el('div', 'space-y-1', [el('label', '', [new Texto('E-mail')]), el('div', 'w-full', [el('div', 'flex', [email])])]),
    el('div', 'space-y-1', [el('label', '', [new Texto('Senha'), el('p', '', [link])]), el('div', 'w-full', [el('div', 'flex', [senha, olho])])]),
    enviar,
  ]);
  const logo = el('img'); logo.src = srcLogo;
  const cartao = el('section', 'bg-white shadow', [el('div', '', [el('div', 'flex flex-col gap-4'), form])]);
  const main = el('main', 'flex', [el('section', 'max-w-5xl', [logo]), cartao]);
  doc.body.appendChild(el('div', '', [main]));
  const vue = [main, cartao, form, email, senha, olho, enviar, link, ...main.descendentes()];
  return { main, cartao, form, email, senha, olho, enviar, link, textoLink, vue: [...new Set(vue)], leiturasDaSenha };
}

type Opcoes = { caminho?: string; reduzido?: boolean; guardado?: Record<string, string>; comPagina?: boolean; srcLogo?: string; armazemQuebrado?: boolean; semNavegacao?: boolean };
function mundo(op: Opcoes = {}) {
  const doc = new Doc();
  const location = { pathname: op.caminho ?? '/app/login' };
  const armazem = new Map<string, string>(Object.entries(op.guardado ?? {}));
  const gravacoes: Array<[string, string]> = [];
  const localStorage = { getItem: (k: string) => armazem.get(k) ?? null, setItem: (k: string, v: string) => { gravacoes.push([k, String(v)]); armazem.set(k, String(v)); }, removeItem: (k: string) => { armazem.delete(k); } };
  let agora = 0, seq = 0; const timers = new Map<number, { t: number; f: () => void }>();
  const setTimeoutF = (f: () => void, ms: number) => { seq++; timers.set(seq, { t: agora + ms, f }); return seq; };
  const clearTimeoutF = (i: number) => { timers.delete(i); };
  const avancar = (ms: number) => {
    const alvo = agora + ms;
    for (;;) { const prox = [...timers.entries()].filter(([, v]) => v.t <= alvo).sort((a, b) => a[1].t - b[1].t)[0]; if (!prox) break; agora = prox[1].t; timers.delete(prox[0]); prox[1].f(); }
    agora = alvo;
  };
  const observadores: Array<{ cb: () => void; alvo: unknown; ligado: boolean }> = [];
  class MO { reg: { cb: () => void; alvo: unknown; ligado: boolean }; constructor(cb: () => void) { this.reg = { cb, alvo: null, ligado: false }; observadores.push(this.reg); } observe(alvo: unknown) { this.reg.alvo = alvo; this.reg.ligado = true; } disconnect() { this.reg.ligado = false; } }
  class Evento { target: unknown = null; constructor(public type: string, public init: unknown = {}) {} }
  const janela: Record<string, unknown> = {};
  const janelaOuvintes: Array<[string, unknown]> = [];
  const navegacao: Array<[string, unknown]> = [];
  Object.assign(janela, {
    top: janela, matchMedia: () => ({ matches: !!op.reduzido }),
    addEventListener: (t: string, f: unknown) => janelaOuvintes.push([t, f]),
  });
  if (!op.semNavegacao) janela.navigation = { addEventListener: (t: string, f: unknown) => navegacao.push([t, f]) };
  const pag = op.comPagina === false ? null : pagina(doc, op.srcLogo);
  const cabecaAntes = doc.head.children.length;
  const quebrado = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); }, removeItem() { throw new Error('bloqueado'); } };
  const semSorte = Object.create(Math, { random: { value: () => 0 } }) as Math; // o piscar do robô vira exato (2,6 s)
  const rodar = (js: string) => new Function('window', 'document', 'location', 'localStorage', 'setTimeout', 'clearTimeout', 'MutationObserver', 'Event', 'matchMedia', 'Math', js)(
    janela, doc, location, op.armazemQuebrado ? quebrado : localStorage, setTimeoutF, clearTimeoutF, MO, Evento, janela.matchMedia, semSorte,
  );
  return {
    doc, location, armazem, gravacoes, pag, cabecaAntes, avancar, rodar, janela, janelaOuvintes, navegacao, observadores,
    pendentes: () => timers.size,
    // o que a SPA faz ao trocar de rota: o endereço muda e o DOM muda (o observador acorda)
    irPara(caminho: string) { location.pathname = caminho; for (const [, f] of navegacao) (f as () => void)(); for (const o of observadores) if (o.ligado) o.cb(); },
    // o que o navegador faz quando o DOM muda: só acorda quem está observando
    mutou() { for (const o of observadores) if (o.ligado) o.cb(); },
    // o que o navegador faz em history.pushState (sem DOM): só a Navigation API avisa
    pushState(caminho: string) { location.pathname = caminho; for (const [, f] of navegacao) (f as () => void)(); },
    nos: () => doc.querySelectorAll('.dd-formas,.dd-faixa,.dd-ia,.dd-login-cabeca,.dd-lembrar,.dd-login-ajuda'),
  };
}
const JS = telaLoginJs({});
const montado = (op: Opcoes = {}) => { const m = mundo(op); m.rodar(JS); return m; };
const falaDaIA = (m: ReturnType<typeof mundo>) => m.doc.querySelector('.dd-ia-balao')?.textContent ?? '';
const teclar = (m: ReturnType<typeof mundo>, alvo: No, tipo: string) => m.doc.disparar(tipo, { type: tipo, target: alvo, preventDefault() { throw new Error('o ouvinte não pode impedir o comportamento do formulário'); }, stopPropagation() { throw new Error('o ouvinte não pode parar o evento'); } });

// ───────────── 1. montagem só em /app/login ─────────────
test('TELA LOGIN só monta em /app/login: em qualquer outra rota (mesmo com um formulário na tela) nada é criado nem muda', () => {
  for (const caminho of ['/app/accounts/1/dashboard', '/app/accounts/1/conversations/5', '/app/auth/reset/password', '/app/loginx', '/app/login/outra', '/', '/app']) {
    const m = montado({ caminho });
    assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false, caminho);
    assert.equal(m.nos().length, 0, caminho);
    assert.equal(m.doc.head.children.length, m.cabecaAntes, caminho + ': nada no <head>');
    assert.equal(m.doc.total, 0, caminho + ': nenhum ouvinte do documento');
    assert.equal(m.pag!.textoLink.nodeValue, 'Esqueceu-se da sua senha?', caminho);
  }
  for (const caminho of ['/app/login', '/app/login/']) {
    const m = montado({ caminho });
    assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true, caminho);
    assert.ok(m.doc.head.querySelector('style') && m.doc.head.querySelector('link'));
    for (const c of ['.dd-formas', '.dd-faixa', '.dd-ia', '.dd-login-cabeca', '.dd-lembrar', '.dd-login-ajuda']) assert.ok(m.doc.querySelector(c), caminho + ' ' + c);
  }
});

test('TELA LOGIN só monta quando acha main > section.bg-white > form (se o Chatwoot mudar a tela, nada é tocado); monta assim que o formulário aparece', () => {
  const m = mundo({ comPagina: false }); m.rodar(JS);
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false);
  const main = m.doc.createElement('main'); m.doc.body.appendChild(main); main.appendChild(m.doc.createElement('section'));
  m.mutou();
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false, 'sem o cartão e o formulário: nada');
  const m2 = mundo({ comPagina: false }); m2.rodar(JS);
  pagina(m2.doc); m2.mutou();
  assert.equal(m2.doc.documentElement.hasAttribute('data-dd-login'), true, 'o formulário apareceu: monta');
  assert.equal(m2.doc.querySelectorAll('.dd-ia').length, 1);
});

test('TELA LOGIN o vigia: observa o <body> e a Navigation API/popstate; carregar duas vezes o bloco não duplica nada', () => {
  const m = montado();
  assert.equal(m.observadores.length, 1); assert.equal(m.observadores[0]!.alvo, m.doc.body);
  assert.deepEqual(m.janelaOuvintes.map((x) => x[0]), ['popstate']);
  assert.deepEqual(m.navegacao.map((x) => x[0]), ['currententrychange']);
  m.rodar(JS); // o menu.js carregado de novo na mesma página
  assert.equal(m.observadores.length, 1); assert.equal(m.doc.querySelectorAll('.dd-ia').length, 1);
});

test('TELA LOGIN o montar é idempotente: o observador acordar mil vezes não cria nó nem ouvinte a mais', () => {
  const m = montado(); const antes = m.nos().length, ouvintes = m.doc.total, filhos = m.pag!.form.children.length;
  for (let i = 0; i < 1000; i++) m.mutou();
  assert.equal(m.nos().length, antes); assert.equal(m.doc.total, ouvintes); assert.equal(m.pag!.form.children.length, filhos);
  assert.equal(m.doc.head.children.length, m.cabecaAntes + 2, 'só o <link> da fonte e o <style>');
});

// ───────────── 2. limpeza ao trocar de rota ─────────────
test('TELA LOGIN ao sair de /app/login (a SPA troca a rota) TUDO some: atributo, <style>, <link>, nós, ouvintes, timers e o texto do link; ao voltar, monta de novo', () => {
  const m = montado(); const p = m.pag!;
  teclar(m, p.email, 'focusin'); m.avancar(2000); // a IA já falou, piscou, tem timers
  assert.ok(m.pendentes() > 0 && m.doc.total === 6 && p.textoLink.nodeValue === 'Esqueci minha senha');
  m.irPara('/app/accounts/1/dashboard');
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false, 'atributo');
  assert.equal(m.doc.head.children.length, m.cabecaAntes, '<style> e <link> da fonte');
  assert.equal(m.nos().length, 0, 'nós criados (palco, faixa, IA, cabeça, caixinha, ajuda)');
  assert.equal(m.doc.total, 0, 'ouvintes do documento');
  assert.equal(m.pendentes(), 0, 'timers');
  assert.equal(p.textoLink.nodeValue, 'Esqueceu-se da sua senha?', 'o texto original do link');
  assert.deepEqual(m.doc.documentElement.attrs, {}, 'o <html> sem rastro');
  // sair da conta: volta à rota de login e monta de novo, uma vez só
  m.irPara('/app/login');
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true);
  assert.equal(m.doc.querySelectorAll('.dd-ia').length, 1); assert.equal(m.doc.total, 6);
  assert.equal(p.textoLink.nodeValue, 'Esqueci minha senha');
});

test('TELA LOGIN history.pushState (sem mudança de DOM) também desmonta, pela Navigation API; e o popstate também', () => {
  const m = montado();
  m.pushState('/app/accounts/1/dashboard');
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false); assert.equal(m.nos().length, 0); assert.equal(m.doc.head.children.length, m.cabecaAntes);
  m.pushState('/app/login'); assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true);
  m.location.pathname = '/app/accounts/1/dashboard'; for (const [, f] of m.janelaOuvintes) (f as () => void)();
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false, 'popstate');
});

test('TELA LOGIN desmontar cancela o que estava marcado: a IA não fica triste depois que a pessoa já entrou na conta', () => {
  const m = montado(); const p = m.pag!;
  m.doc.disparar('submit', { type: 'submit', target: p.form }); // enviou: arma os 3,5 s
  m.avancar(200);
  m.irPara('/app/accounts/1/dashboard'); // o login deu certo
  m.avancar(10000);
  assert.equal(m.doc.querySelector('.dd-ia'), null); assert.equal(m.pendentes(), 0);
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false);
});

// ───────────── 3. CSS escopado, por regra ─────────────
function regrasDoCss(css: string): { seletores: string[]; pai: string }[] {
  const saida: { seletores: string[]; pai: string }[] = [];
  const partes = (s: string) => { const r: string[] = []; let d = 0, ini = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (c === ',' && d === 0) { r.push(s.slice(ini, i).trim()); ini = i + 1; } } r.push(s.slice(ini).trim()); return r; };
  const bloco = (s: string, de: number) => { let d = 0; for (let i = de; i < s.length; i++) { if (s[i] === '{') d++; else if (s[i] === '}') { d--; if (d === 0) return i; } } throw new Error('chave sem par'); };
  const varrer = (s: string, pai: string) => {
    let i = 0;
    while (i < s.length) {
      const abre = s.indexOf('{', i); if (abre < 0) break;
      const preludio = s.slice(i, abre).trim(); const fecha = bloco(s, abre);
      if (preludio.startsWith('@keyframes')) { assert.match(preludio, /^@keyframes dd-[\w-]+$/, 'os keyframes têm nome próprio (dd-…)'); }
      else if (preludio.startsWith('@media')) varrer(s.slice(abre + 1, fecha), preludio);
      else if (preludio.startsWith('@')) assert.fail('at-regra que não deve existir: ' + preludio);
      else saida.push({ seletores: partes(preludio), pai });
      i = fecha + 1;
    }
  };
  varrer(css, ''); return saida;
}

test('TELA LOGIN CSS: TODO seletor de TODA regra (inclusive dentro de @media) começa em html[data-dd-login]; sem o atributo nada muda no CRM', () => {
  const regras = regrasDoCss(CSS_TELA_LOGIN);
  assert.ok(regras.length > 60, 'o visual inteiro está aqui: ' + regras.length);
  for (const r of regras) for (const s of r.seletores) assert.ok(s.startsWith('html[data-dd-login]'), `regra fora do escopo: ${s.slice(0, 100)}`);
  assert.ok(CSS_TELA_LOGIN.includes('main > section:not(.bg-white):has(> img){display:none!important}'), 'esconde só a seção do logo, não qualquer irmã do cartão');
  assert.ok(CSS_TELA_LOGIN.includes('padding:max(16vh,150px) 16px 18vh'), 'celular deitado: o robô e o balão cabem acima do cartão');
  assert.ok(regras.some((r) => r.pai.startsWith('@media (max-width:760px)')) && regras.some((r) => r.pai.startsWith('@media (prefers-reduced-motion')), 'celular e movimento reduzido existem');
  assert.ok(!/@import|@font-face|@charset|@supports/.test(CSS_TELA_LOGIN), 'só regras e keyframes');
  const urls = [...CSS_TELA_LOGIN.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]!);
  for (const u of urls) assert.ok(/^"data:image\/svg\+xml,/.test(u), 'a única imagem do CSS é embutida: ' + u.slice(0, 30));
  assert.ok(!/(^|[}\s,])(body|html|#app|main)\s*[{,]/m.test(CSS_TELA_LOGIN.replace(/html\[data-dd-login\][^{,]*/g, '')), 'nenhum body/html/#app/main solto');
});

test('TELA LOGIN CSS: movimento reduzido para as animações; no celular o palco some e o cartão fica no meio; a IA nunca recebe clique', () => {
  const reduz = CSS_TELA_LOGIN.slice(CSS_TELA_LOGIN.indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.ok(reduz.includes('.dd-formas *') && reduz.includes('animation:none!important') && reduz.includes('transition:none!important'));
  const cel = CSS_TELA_LOGIN.slice(CSS_TELA_LOGIN.indexOf('@media (max-width:760px),(max-aspect-ratio:1/1)'), CSS_TELA_LOGIN.indexOf('@media (prefers-reduced-motion'));
  assert.ok(cel.includes('.dd-formas .tri-dir') && cel.includes('main > section.bg-white{position:relative!important') && cel.includes('max-width:420px'));
  assert.match(CSS_TELA_LOGIN, /\.dd-ia\{[^}]*pointer-events:none/);
  assert.match(CSS_TELA_LOGIN, /\.dd-formas\{[^}]*pointer-events:none/);
});

// ───────────── 4. o login segue igual ─────────────
test('TELA LOGIN não troca nem move nenhum nó do Vue: os mesmos nós, nos mesmos pais, na mesma ordem; só entram nós NOVOS e muda o texto do link', () => {
  const m = mundo(); const p = m.pag!;
  const foto = () => p.vue.map((n) => [n, n.parentNode, n.children.filter((c) => p.vue.includes(c as No) || c instanceof Texto)] as const);
  const antes = foto(); const attrsAntes = p.vue.map((n) => JSON.stringify(n.attrs));
  m.rodar(JS);
  const depois = foto();
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true);
  assert.equal(depois.length, antes.length);
  antes.forEach(([no, pai, filhos], i) => {
    assert.equal(depois[i]![0], no); assert.equal(depois[i]![1], pai, 'o pai do nó do Vue não mudou');
    assert.deepEqual(depois[i]![2], filhos, 'a ordem dos filhos que o Vue conhece não mudou');
  });
  assert.deepEqual(p.vue.map((n) => JSON.stringify(n.attrs)), attrsAntes, 'nenhum atributo dos nós do Vue foi tocado (só CSS os alcança)');
  assert.equal(p.link.children[0], p.textoLink, 'o nó de texto do link é o mesmo (o Vue segue dono dele)');
  assert.equal(p.textoLink.nodeValue, 'Esqueci minha senha');
  assert.equal(p.email.value, ''); assert.equal(p.leiturasDaSenha.length, 0);
});

test('TELA LOGIN os ouvintes só LEEM: nenhum chama preventDefault nem stopPropagation, e o envio segue para o Vue', () => {
  const m = montado(); const p = m.pag!;
  for (const t of ['focusin', 'focusout', 'input', 'click', 'mouseover', 'submit']) {
    for (const alvo of [p.email, p.senha, p.olho, p.link, p.form, p.enviar]) assert.doesNotThrow(() => teclar(m, alvo, t), `${t} em ${alvo.tagName}`);
  }
  m.avancar(5000);
});

// ───────────── 5. senha nunca lida nem guardada ─────────────
test('TELA LOGIN a SENHA nunca é lida (nem o .value) e nunca é guardada: o localStorage só recebe o e-mail, e só com a caixinha marcada', () => {
  const m = montado(); const p = m.pag!;
  p.email.value = 'pessoa@exemplo.test'; p.senha.value = 'segredo-falso-123'; p.leiturasDaSenha.length = 0;
  teclar(m, p.email, 'focusin'); teclar(m, p.email, 'input');
  teclar(m, p.senha, 'focusin'); teclar(m, p.senha, 'input'); teclar(m, p.senha, 'focusout');
  p.senha.attrs.type = 'text'; teclar(m, p.olho, 'click'); m.avancar(100); // mostrar a senha: só o TIPO do campo é lido
  teclar(m, p.form, 'submit'); m.avancar(4000);
  assert.deepEqual(p.leiturasDaSenha, [], 'o .value da senha nunca foi lido');
  assert.deepEqual(m.gravacoes, [['dd-login-email', 'pessoa@exemplo.test']], 'só o e-mail foi guardado');
  for (const [k, v] of m.gravacoes) assert.ok(!k.includes('senha') && !v.includes('segredo'), 'nada da senha');
  assert.ok(![...m.armazem.values()].some((v) => v.includes('segredo')));
  assert.ok(!/senha\.value|password[^;\n]{0,30}\.value/.test(JS), 'nenhuma linha do bloco lê o valor da senha');
});

test('TELA LOGIN caixinha desmarcada: o e-mail guardado é apagado, nada novo é guardado, e a caixinha nasce desmarcada da próxima vez', () => {
  const m = montado({ guardado: { 'dd-login-email': 'antigo@exemplo.test' } }); const p = m.pag!;
  const caixa = m.doc.querySelector('.dd-lembrar input')!; assert.equal(caixa.checked, true, 'nasce marcada');
  p.email.value = 'pessoa@exemplo.test'; caixa.checked = false;
  teclar(m, p.form, 'submit');
  assert.equal(m.armazem.has('dd-login-email'), false, 'o e-mail antigo foi apagado');
  assert.deepEqual(m.gravacoes, [['dd-login-email-off', '1']], 'só o aviso «não lembrar»');
  const m2 = montado({ guardado: { 'dd-login-email-off': '1' } });
  assert.equal(m2.doc.querySelector('.dd-lembrar input')!.checked, false);
  assert.equal(m2.pag!.email.value, '', 'não preenche o e-mail se a pessoa pediu para não lembrar... nada foi guardado');
});

test('TELA LOGIN e-mail sem arroba não é guardado (nada de lixo no localStorage)', () => {
  const m = montado(); const p = m.pag!; p.email.value = 'sem-arroba';
  teclar(m, p.form, 'submit'); assert.deepEqual(m.gravacoes, []);
});

test('TELA LOGIN lembrar o e-mail: preenche UMA vez por montagem, só o e-mail, e deixa o foco na senha; se a pessoa apagar, não volta', () => {
  const m = montado({ guardado: { 'dd-login-email': 'guardado@exemplo.test' } }); const p = m.pag!;
  assert.equal(p.email.value, 'guardado@exemplo.test'); assert.equal(m.doc.activeElement, p.senha);
  assert.equal(p.leiturasDaSenha.length, 0, 'preencher não toca na senha');
  p.email.value = '';
  for (let i = 0; i < 50; i++) m.mutou();
  assert.equal(p.email.value, '', 'o vigia não preenche de novo');
  // o Vue refez o formulário (a caixinha nossa some e é recriada): também não preenche de novo o que a pessoa apagou
  const caixa = m.doc.querySelector('.dd-lembrar')!; caixa.parentNode!.removeChild(caixa);
  m.mutou();
  assert.ok(m.doc.querySelector('.dd-lembrar'), 'a caixinha foi recriada'); assert.equal(p.email.value, '', 'e o e-mail apagado segue apagado');
});

test('TELA LOGIN o localStorage quebrado (navegação privada) não derruba nada', () => {
  const m = mundo({ armazemQuebrado: true });
  assert.doesNotThrow(() => m.rodar(JS));
  assert.doesNotThrow(() => teclar(m, m.pag!.form, 'submit'));
  m.doc.querySelector('.dd-lembrar input')!.checked = false; assert.doesNotThrow(() => teclar(m, m.pag!.form, 'submit'));
  m.avancar(5000);
});

// ───────────── 6. a IA ─────────────
test('TELA LOGIN a IA: olhos seguem o e-mail, tapa os olhos na senha, espia com a senha à mostra, comenta o «Esqueci» e o suporte', () => {
  const m = montado(); const p = m.pag!; m.avancar(2000);
  assert.match(falaDaIA(m), /^Oi!/); const ia = m.doc.querySelector('.dd-ia')!; const olhos = ia.querySelector('.olhos')!;
  p.email.value = ''; teclar(m, p.email, 'focusin'); m.avancar(1000); const vazio = olhos.style.transform;
  p.email.value = 'uma.pessoa.com.nome.bem.grande@exemplo.test'; teclar(m, p.email, 'input'); m.avancar(1000);
  assert.notEqual(olhos.style.transform, vazio, 'os olhos andaram junto com o e-mail'); assert.equal(falaDaIA(m), 'Perfeito! Agora é só a senha 😉');
  teclar(m, p.senha, 'focusin'); assert.equal(ia.classList.contains('tapa'), true, 'tapa os olhos'); m.avancar(1000); assert.match(falaDaIA(m), /não tô olhando/);
  p.senha.attrs.type = 'text'; teclar(m, p.olho, 'click'); m.avancar(100);
  assert.equal(ia.classList.contains('espia'), true, 'espia'); m.avancar(1000); assert.match(falaDaIA(m), /espiei só um pouquinho/);
  p.senha.attrs.type = 'password'; teclar(m, p.olho, 'click'); m.avancar(100); assert.equal(ia.classList.contains('espia'), false);
  teclar(m, p.link, 'mouseover'); m.avancar(1000); assert.match(falaDaIA(m), /Esqueceu\?/);
  teclar(m, m.doc.querySelector('.dd-login-ajuda a')!, 'mouseover'); m.avancar(1000); assert.match(falaDaIA(m), /Chama o suporte/);
  p.senha.attrs.type = 'password'; teclar(m, p.email, 'focusin'); assert.equal(ia.classList.contains('tapa'), false, 'volta ao e-mail: abre os olhos');
});

test('TELA LOGIN a IA comemora no envio e fica triste SÓ com o sinal de erro do Chatwoot (`animate-wiggle` no cartão); sai da tela = não fica triste', () => {
  const m = montado(); const p = m.pag!; const ia = m.doc.querySelector('.dd-ia')!;
  teclar(m, p.form, 'submit'); assert.equal(ia.classList.contains('feliz'), true, 'comemora'); m.avancar(1000); assert.equal(falaDaIA(m), 'Entrando… ✨');
  m.avancar(5000); assert.equal(ia.classList.contains('triste'), false, 'sem o sinal de erro, o tempo sozinho não acusa senha errada');
  p.cartao.classList.add('animate-wiggle'); // o Chatwoot respondeu 401: loginApi.hasErrored liga a classe no cartão
  m.avancar(700); assert.equal(ia.classList.contains('triste'), true, 'com o sinal: triste'); m.avancar(1000); assert.match(falaDaIA(m), /não bateram/);
  const m2 = montado(); teclar(m2, m2.pag!.form, 'submit'); m2.avancar(3000); m2.irPara('/app/accounts/1/dashboard'); m2.avancar(5000);
  assert.equal(m2.doc.querySelector('.dd-ia'), null, 'entrou: a IA nem existe mais');
});

test('TELA LOGIN movimento reduzido: sem piscar nem pontinhos, o balão troca o texto na hora', () => {
  const m = montado({ reduzido: true }); m.avancar(1);
  assert.match(falaDaIA(m), /^Oi!/, 'fala já no começo');
  const antes = m.pendentes(); m.avancar(20000); assert.equal(m.pendentes(), antes, 'nenhum laço de piscar rodando');
  teclar(m, m.pag!.email, 'focusin'); assert.equal(falaDaIA(m), 'Qual é o seu e-mail?', 'sem os 3 pontinhos');
  const normal = montado(); assert.ok(normal.pendentes() >= 2, 'o piscar do robô corre quando o movimento não é reduzido');
});

// ───────────── 6b. o vigia, a falha e o erro de verdade ─────────────
test('TELA LOGIN o vigia só fica ligado na rota de login (com a Navigation API): dentro do CRM nenhuma mudança da tela acorda o bloco', () => {
  const crm = montado({ caminho: '/app/accounts/1/dashboard' });
  assert.equal(crm.observadores[0]!.ligado, false, 'começou no CRM: o observador nem liga');
  crm.mutou(); assert.equal(crm.nos().length, 0);
  const m = montado();
  assert.equal(m.observadores[0]!.ligado, true, 'no login espera o formulário aparecer');
  m.irPara('/app/accounts/1/dashboard'); assert.equal(m.observadores[0]!.ligado, false, 'saiu do login: desliga');
  m.irPara('/app/login'); assert.equal(m.observadores[0]!.ligado, true); assert.equal(m.doc.querySelectorAll('.dd-ia').length, 1, 'e monta de novo');
});

test('TELA LOGIN sem a Navigation API o observador segue ligado e só compara o endereço (e desmonta quando a rota muda)', () => {
  const m = montado({ semNavegacao: true });
  assert.deepEqual(m.navegacao, []);
  m.location.pathname = '/app/accounts/1/dashboard'; m.mutou();
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false); assert.equal(m.nos().length, 0);
  assert.equal(m.observadores[0]!.ligado, true, 'sem como saber da próxima troca, fica de olho');
  m.location.pathname = '/app/login'; m.mutou(); assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true);
});

test('TELA LOGIN se o bloco falhar no meio (o Chatwoot mudou a tela), desmonta TUDO e não tenta mais nesta página: o CRM nunca fica meio estilizado', () => {
  const m = montado(); const p = m.pag!;
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), true);
  const cab = m.doc.querySelector('.dd-login-cabeca')!; cab.parentNode!.removeChild(cab);
  p.form.parentNode = null; // o formulário perdeu o pai: montar() vai lançar erro
  assert.doesNotThrow(() => m.mutou());
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false); assert.equal(m.nos().length, 0); assert.equal(m.doc.head.children.length, m.cabecaAntes); assert.equal(m.doc.total, 0);
  assert.equal(p.textoLink.nodeValue, 'Esqueceu-se da sua senha?'); assert.equal(m.observadores[0]!.ligado, false);
  for (let i = 0; i < 20; i++) { m.mutou(); m.irPara('/app/login'); }
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-login'), false, 'não volta a montar (nada de piscar a cada mudança)');
});

test('TELA LOGIN login CERTO em internet lenta (botão liberado, rota ainda em /app/login enquanto o painel carrega) NÃO vira «senha errada»; outro passo do login também não', () => {
  // sênior, PR #770: no login certo o Chatwoot faz `window.location = …` e chama showAlertMessage(SUCCESS), que libera o botão; a rota segue em /app/login
  const m = montado(); const p = m.pag!; const ia = m.doc.querySelector('.dd-ia')!;
  p.enviar.disabled = true; teclar(m, p.form, 'submit'); m.avancar(2000);
  p.enviar.disabled = false; m.avancar(60000); // sucesso: botão livre, sem `animate-wiggle`, a página ainda não trocou
  assert.equal(ia.classList.contains('triste'), false, 'sem o sinal de erro do Chatwoot, nunca acusa senha errada');
  assert.doesNotMatch(falaDaIA(m), /não bateram/);
  const tarde = montado(); teclar(tarde, tarde.pag!.form, 'submit'); tarde.avancar(9000);
  tarde.pag!.cartao.classList.add('animate-wiggle'); tarde.avancar(700); // erro que chega devagar (servidor lento): ainda dentro dos ~12 s
  assert.equal(tarde.doc.querySelector('.dd-ia')!.classList.contains('triste'), true, 'erro lento ainda é lido');
  const mfa = montado(); teclar(mfa, mfa.pag!.form, 'submit');
  const emailDoForm = mfa.pag!.email; emailDoForm.parentNode!.removeChild(emailDoForm); // o login pediu outro passo (código): sem o campo de e-mail
  mfa.pag!.cartao.classList.add('animate-wiggle');
  mfa.avancar(5000); assert.equal(mfa.doc.querySelector('.dd-ia')!.classList.contains('triste'), false, 'outro passo do login não é «senha errada»');
});

test('TELA LOGIN tema escuro: o cartão é SEMPRE claro (fundo branco forçado), senão o texto escuro some no cartão escuro do Chatwoot', () => {
  const regra = CSS_TELA_LOGIN.split('\n').find((l) => l.includes('main > section.bg-white{position:absolute!important'));
  assert.ok(regra, 'a regra do cartão existe');
  assert.ok(regra!.includes('background:#fff!important'), 'fundo branco com !important (o tema escuro do Chatwoot pinta o cartão)');
  assert.ok(regra!.includes('color-scheme:light'), 'controles nativos (caixinha, autofill) no tema claro');
  for (const l of CSS_TELA_LOGIN.split('\n')) if (l.includes('main > section.bg-white{')) assert.doesNotMatch(l, /background:(?!#fff!important)/, `nenhuma outra regra do cartão troca o fundo: ${l.slice(0, 80)}`);
});

test('TELA LOGIN só guarda e-mail de verdade (a@b, sem ponto, não); o robô pisca num laço só mesmo que o Vue refaça o cartão', () => {
  const m = montado(); m.pag!.email.value = 'a@b'; teclar(m, m.pag!.form, 'submit'); assert.deepEqual(m.gravacoes, []);
  m.pag!.email.value = 'a@b.co'; teclar(m, m.pag!.form, 'submit'); assert.deepEqual(m.gravacoes, [['dd-login-email', 'a@b.co']]);
  const r = montado(); r.avancar(2000);
  const ia = r.doc.querySelector('.dd-ia')!; ia.parentNode!.removeChild(ia); r.mutou(); // o Vue refez o cartão: a IA é recriada
  assert.equal(r.doc.querySelectorAll('.dd-ia').length, 1);
  r.avancar(100); assert.equal(r.pendentes(), 2, 'o laço do piscar que já existia + a fala «Oi» da IA nova (um laço só)');
});

// ───────────── 7. textos, suporte, dado pessoal ─────────────
test('TELA LOGIN textos em português e o link do suporte vai para o WhatsApp comercial, abrindo em outra aba sem passar a página', () => {
  const m = montado(); const p = m.pag!;
  assert.equal(m.doc.querySelector('.dd-login-cabeca')!.textContent, 'Bem-vindo ao LOGINQue bom te ver! Preencha os dados de login para acessar');
  assert.equal(p.textoLink.nodeValue, 'Esqueci minha senha');
  assert.equal(m.doc.querySelector('.dd-lembrar')!.textContent, ' Lembrar meu e-mail neste computador');
  const a = m.doc.querySelector('.dd-login-ajuda a')!;
  assert.equal(a.textContent, 'Problema para entrar? Fale com o suporte');
  assert.equal(a.href, LINK_SUPORTE_LOGIN); assert.equal(a.target, '_blank'); assert.equal(a.rel, 'noopener');
  assert.equal(NUMERO_SUPORTE_LOGIN, '556391039464');
  const u = new URL(a.href); assert.equal(u.host, 'wa.me'); assert.equal(u.pathname, '/556391039464');
  assert.equal(u.searchParams.get('text'), 'Olá! Estou com problema para entrar no Doutor Digital Atende.');
  assert.equal(m.doc.querySelector('.dd-formas image')!.attrs.href, 'https://logo.exemplo.test/logo.png', 'o logo é o que a página já mostra');
});

test('TELA LOGIN o palco fica FORA do #app (no <body>) e o logo só entra pelo DOM: o endereço dele nunca vira texto de HTML', () => {
  const m = montado(); const palco = m.doc.querySelector('.dd-formas')!;
  assert.equal(palco.parentNode, m.doc.body); assert.equal(m.doc.body.children[0], palco);
  const feio = 'https://x.test/a"onload="alert(1)';
  const m2 = montado({ srcLogo: feio }); const img = m2.doc.querySelector('.dd-formas image')!;
  assert.equal(img.attrs.href, feio, 'vai como VALOR de atributo (nunca interpretado como HTML)'); assert.equal('onload' in img.attrs, false);
  const m3 = montado({ srcLogo: 'javascript:alert(1)' });
  assert.equal(m3.doc.querySelector('.dd-formas image')!.attrs.href, '/brand-assets/logo_thumbnail.svg', 'endereço estranho: usa o logo do próprio Chatwoot');
});

test('TELA LOGIN o bloco não leva dado de ninguém: só o contato comercial; a fonte é a do Google, só nesta tela', () => {
  assert.ok(!/@(gmail|hotmail|outlook|yahoo|icloud)\./i.test(JS), 'nenhum e-mail pessoal');
  assert.deepEqual([...new Set(JS.match(/\b55\d{10,11}\b/g) ?? [])], ['556391039464']);
  assert.ok(!/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(JS), 'nenhum CPF');
  assert.ok(FONTE_LOGIN.startsWith('https://fonts.googleapis.com/css2?family=Baloo+2') && JS.includes(JSON.stringify(FONTE_LOGIN)));
  const m = montado(); assert.equal(m.doc.head.querySelector('link')!.href, FONTE_LOGIN);
  for (const marcador of ['__CSS__', '__FONTE__', '__SUPORTE__', '__AZUL__']) assert.ok(!JS.includes(marcador), 'marcador sem trocar: ' + marcador);
});

test('TELA LOGIN o bloco parseia sem crases nem «${» (é um String.raw) e usa innerHTML só com texto fixo', () => {
  assert.doesNotThrow(() => new Function(JS));
  const miolo = JS.replace(/^\(function\(\)\{/, ''); // o CSS entra por JSON.stringify: as crases do TS não chegam aqui
  assert.ok(!/(^|[^\\])`/.test(JS.replace(JSON.stringify(CSS_TELA_LOGIN), '')), 'sem crase fora do CSS');
  assert.ok(miolo.length > 5000);
  for (const proibido of ['eval(', 'fetch(', 'XMLHttpRequest', 'sessionStorage', 'document.cookie', 'sendBeacon', 'WebSocket']) assert.ok(!JS.includes(proibido), 'proibido: ' + proibido);
});

// ───────────── 8. encaixe no menu.js ─────────────
test('TELA LOGIN chave: CHATWOOT_TELA_LOGIN=0 (com ou sem espaço) tira o bloco; qualquer outra coisa deixa ligado (padrão)', () => {
  for (const v of ['0', ' 0 ']) { assert.equal(telaLoginLigada({ CHATWOOT_TELA_LOGIN: v }), false); assert.equal(telaLoginJs({ CHATWOOT_TELA_LOGIN: v }), ''); }
  for (const v of [undefined, '', '1', 'true', 'não']) { assert.equal(telaLoginLigada({ CHATWOOT_TELA_LOGIN: v }), true); assert.ok(telaLoginJs({ CHATWOOT_TELA_LOGIN: v }).length > 5000); }
});

test('TELA LOGIN no menu.js: entra por padrão num bloco próprio (try/catch), o arquivo todo parseia, e com a chave em 0 o arquivo volta ao de antes sem a tela', () => {
  const salvo = process.env.CHATWOOT_TELA_LOGIN;
  try {
    delete process.env.CHATWOOT_TELA_LOGIN;
    const com = montarMenuJs('https://agente.exemplo.test', [], {});
    process.env.CHATWOOT_TELA_LOGIN = '0';
    const sem = montarMenuJs('https://agente.exemplo.test', [], {});
    assert.ok(com.includes(`;try{\n${JS}\n}catch(e){}\n`), 'o bloco entra no próprio try/catch');
    assert.equal(com.replace(`;try{\n${JS}\n}catch(e){}\n`, ''), sem, 'tirando o bloco, é o menu.js de sempre');
    assert.ok(!sem.includes('__ddTelaLogin') && !sem.includes('data-dd-login'));
    assert.doesNotThrow(() => new Function(com), 'o arquivo inteiro parseia: erro de sintaxe derrubaria o menu, a assistente e o guia');
    assert.ok(com.includes('data-dd-sofia') && com.includes('window.__funilMenu'), 'o selo e o menu seguem no arquivo');
  } finally {
    if (salvo === undefined) delete process.env.CHATWOOT_TELA_LOGIN; else process.env.CHATWOOT_TELA_LOGIN = salvo;
  }
});
