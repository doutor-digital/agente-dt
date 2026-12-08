// Tema escuro da aparência «WhatsApp Web»: CSS escopado, o JS gerado sem as construções proibidas no modo e a chave Claro | Escuro num DOM de mentira
// (a escolha fica neste navegador, a classe `dark` só sai se fomos nós que a pusemos, e voltar a «Atual» desfaz tudo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_TEMA, LOGICA_TEMA_JS, GLUE_TEMA_JS } = await import('./chatwoot-aparencia-tema.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

const L = new Function(`return (function(){${LOGICA_TEMA_JS}})()`)() as { ehEscuro(v: unknown): boolean; proximoValor(e: boolean): string };

test('TEMA só o texto «escuro» liga o escuro; vazio, lixo e «claro» são claro', () => {
  assert.equal(L.ehEscuro('escuro'), true);
  for (const v of ['claro', '', null, undefined, 'ESCURO', 'dark', 1]) assert.equal(L.ehEscuro(v), false, String(v));
  assert.equal(L.proximoValor(true), 'escuro'); assert.equal(L.proximoValor(false), 'claro');
});

const topo = (sel: string) => { const out: string[] = []; let n = 0, ini = 0; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (c === '(') n++; else if (c === ')') n--; else if (c === ',' && n === 0) { out.push(sel.slice(ini, i).trim()); ini = i + 1; } } out.push(sel.slice(ini).trim()); return out.filter(Boolean); };

test('TEMA CSS: tudo escopado em html[data-dd-wap][data-dd-wa] (as cores só com [data-wap-escuro] também), sem barra invertida, só imagens data: e nunca depende do body', () => {
  const P = 'html[data-dd-wap][data-dd-wa]', D = `${P}[data-wap-escuro]`;
  assert.ok(!CSS_TEMA.includes('\\'), 'sem barra invertida'); assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_TEMA), 'só imagens data: embutidas');
  assert.ok(!/body\.dark/.test(CSS_TEMA), 'o escuro daqui mora no <html> (data-wap-escuro), nunca depende do body');
  const linhas = CSS_TEMA.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}');
  assert.ok(linhas.length > 40, 'o escuro inteiro está aqui');
  for (const l of linhas) for (const bloco of l.split('}').filter((x) => x.trim())) for (const s of topo(bloco.slice(0, bloco.indexOf('{')))) assert.ok(s.startsWith(P) && (s.startsWith(D) || /\[data-wap-tema\]/.test(s)), `fora do escopo: ${s.slice(0, 100)}`);
  // o que é de outras telas (chips, não lidas, ⌄, respostas rápidas) NÃO está aqui: cada tela traz o seu escuro
  for (const alheio of ['data-wap-chips', 'data-wap-naolidas', 'data-wap-chev', 'data-wap-rr']) assert.ok(!CSS_TEMA.includes(alheio), alheio);
});

test('TEMA JS gerado: entra no modo, só roda com html[data-dd-wap], guarda só a escolha do tema e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__TEMA__'));
  assert.ok(js.includes('function atualizarTema()') && js.includes('function limparTema()'));
  assert.ok(GLUE_TEMA_JS.includes('if (!visualWap()) { if (tmAtivo) { tmAtivo = false; limparTema(); } return; }'));
  const bloco = js.slice(js.indexOf('var LT = (function(){'), js.indexOf(GLUE_TEMA_JS) + GLUE_TEMA_JS.length); // só o bloco desta fatia (cada fatia tem o seu; os vizinhos têm regras diferentes)
  assert.ok(bloco.length > 2000);
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'document.addEventListener', 'new Function', '`', '${', '.dispatch(', 'XMLHttpRequest', 'sendBeacon', 'fetch(', 'axios', 'dispatchEvent', '.click()']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.deepEqual([...bloco.matchAll(/localStorage\.(\w+)\('([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`), ['getItem dd-wap-tema', 'setItem dd-wap-tema'], 'o único dado guardado é o tema');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});

class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; className = ''; type = ''; ouvintes: Record<string, Array<(e: unknown) => void>> = {};
  private _t = '';
  constructor(public tagName = 'div') {}
  get tag() { return this.tagName.toLowerCase(); }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; } set textContent(v: string) { this._t = v; }
  get classList() { const self = this; return { contains: (c: string) => self.className.split(/\s+/).includes(c), add: (c: string) => { self.className = (self.className + ' ' + c).trim(); }, remove: (c: string) => { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); } }; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; } hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: El) { if (e.parentNode) e.parentNode.removeChild(e); this.filhos.push(e); e.parentNode = this; return e; } removeChild(e: El) { const i = this.filhos.indexOf(e); if (i >= 0) this.filhos.splice(i, 1); e.parentNode = null; return e; }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  addEventListener(t: string, f: (e: unknown) => void) { (this.ouvintes[t] ??= []).push(f); }
  click() { (this.ouvintes.click ?? []).forEach((f) => f({ stopPropagation() {} })); }
  private casaSimples(c: string): boolean {
    const m = /^([a-z0-9]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:=[^\]]*)?\])*)$/.exec(c); if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    for (const k of (m[2] ?? '').split('.').filter(Boolean)) if (!this.className.split(/\s+/).includes(k)) return false;
    for (const a of (m[3] ?? '').matchAll(/\[([\w-]+)(?:=([^\]]*))?\]/g)) { const v = this.attrs.get(a[1]!); if (v === undefined || (a[2] !== undefined && v !== a[2])) return false; }
    return true;
  }
  private casa(comps: string[], i: number): boolean { if (!this.casaSimples(comps[i]!)) return false; if (i === 0) return true; for (let p = this.parentNode; p; p = p.parentNode) if (p.casa(comps, i - 1)) return true; return false; }
  querySelectorAll(sel: string): El[] { const out = new Set<El>(); for (const alt of sel.split(',')) { const comps = alt.trim().split(/\s+/).filter(Boolean); for (const e of this.desc()) if (e.casa(comps, comps.length - 1)) out.add(e); } return [...out]; }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
}

function cena(opts: { guardado?: string | null; semMenu?: boolean; classeDark?: boolean } = {}) {
  const html = new El('html'), body = new El('body'); html.appendChild(body);
  if (opts.classeDark) html.className = 'dark';
  const menu = new El('li'); menu.setAttribute('data-wap-menu', '1'); if (!opts.semMenu) body.appendChild(menu);
  const mem = new Map<string, string>(); if (opts.guardado != null) mem.set('dd-wap-tema', opts.guardado);
  const gravacoes: string[] = [];
  const document = { documentElement: html, body, querySelector: (s: string) => html.querySelector(s), querySelectorAll: (s: string) => html.querySelectorAll(s), createElement: (t: string) => new El(t) };
  const ctx: Record<string, unknown> = { document, localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { gravacoes.push(`${k}=${v}`); mem.set(k, v); } }, LIGADO: true, String, Object, Array };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; }\nvar LT = (function(){${LOGICA_TEMA_JS}})();${GLUE_TEMA_JS}`, ctx);
  const passar = () => vm.runInContext('atualizarTema()', ctx);
  const botao = (t: string) => menu.querySelectorAll('button').find((b) => b.getAttribute('data-t') === t)!;
  return { ctx, html, body, menu, mem, gravacoes, passar, botao };
}

test('TEMA DOM — sem escolha guardada fica claro; a chave Claro | Escuro entra no item «Aparência» e o clique grava, liga e marca o botão', () => {
  const c = cena(); c.passar();
  assert.equal(c.html.hasAttribute('data-wap-escuro'), false); assert.equal(c.html.className, '');
  assert.ok(c.menu.querySelector('[data-wap-tema]')); assert.equal(c.botao('claro').hasAttribute('data-on'), true); assert.equal(c.botao('escuro').getAttribute('aria-pressed'), 'false');
  c.botao('escuro').click();
  assert.deepEqual(c.gravacoes, ['dd-wap-tema=escuro']); assert.equal(c.html.hasAttribute('data-wap-escuro'), true); assert.equal(c.html.classList.contains('dark'), true, 'o Chatwoot também ganha o escuro dele');
  assert.equal(c.botao('escuro').hasAttribute('data-on'), true); assert.equal(c.botao('escuro').getAttribute('aria-pressed'), 'true'); assert.equal(c.botao('claro').hasAttribute('data-on'), false);
  c.passar(); assert.equal(c.menu.querySelectorAll('[data-wap-tema]').length, 1, 'a chave não se repete a cada passe');
  c.botao('claro').click();
  assert.deepEqual(c.gravacoes, ['dd-wap-tema=escuro', 'dd-wap-tema=claro']); assert.equal(c.html.hasAttribute('data-wap-escuro'), false); assert.equal(c.html.classList.contains('dark'), false, 'a classe que NÓS pusemos sai');
});

test('TEMA DOM — a escolha guardada vale ao abrir (e se o Chatwoot tirar a classe dark, o passe a repõe); lixo guardado é claro', () => {
  const c = cena({ guardado: 'escuro' }); c.passar();
  assert.equal(c.html.hasAttribute('data-wap-escuro'), true); assert.equal(c.html.classList.contains('dark'), true);
  c.html.classList.remove('dark'); c.passar(); assert.equal(c.html.classList.contains('dark'), true);
  assert.deepEqual(c.gravacoes, [], 'só ler não grava nada');
  const l = cena({ guardado: 'ESCURO!' }); l.passar(); assert.equal(l.html.hasAttribute('data-wap-escuro'), false);
});

test('TEMA DOM — a classe dark que o Chatwoot já tinha NÃO é tirada por nós; voltar a «Atual» tira o atributo, a chave e só a nossa classe, e não apaga a escolha guardada', () => {
  const dele = cena({ guardado: 'escuro', classeDark: true }); dele.passar();
  dele.botao('claro').click(); assert.equal(dele.html.classList.contains('dark'), true, 'a classe era do Chatwoot: fica');
  const c = cena({ guardado: 'escuro' }); c.passar(); assert.ok(c.html.classList.contains('dark'));
  c.ctx.LIGADO = false; c.passar();
  assert.equal(c.html.hasAttribute('data-wap-escuro'), false); assert.equal(c.html.classList.contains('dark'), false); assert.equal(c.menu.querySelector('[data-wap-tema]'), null);
  assert.equal(c.mem.get('dd-wap-tema'), 'escuro', 'a escolha continua guardada para quando voltar ao WhatsApp Web');
  c.ctx.LIGADO = true; c.passar(); assert.equal(c.html.hasAttribute('data-wap-escuro'), true);
  const sem = cena({ semMenu: true, guardado: 'escuro' }); assert.doesNotThrow(() => sem.passar()); assert.equal(sem.html.hasAttribute('data-wap-escuro'), true, 'sem o menu aberto o escuro vale do mesmo jeito');
});

test('TEMA no modo: «Atual» limpa o tema (limparAparencia e o laço)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  const la = js.slice(js.indexOf('function limparAparencia(){'), js.indexOf('// o item «Aparência» do menu do perfil'));
  assert.ok(la.includes('limparTema()'));
  const ps = js.slice(js.indexOf('function passar(){'));
  assert.ok(ps.includes('atualizarTema()') && ps.includes('limparTema()'));
});

// ── contraste: cada fundo branco da aparência clara tem o seu escuro; as variáveis do modo também viram no escuro ──
const { CSS_APARENCIA_WA } = await import('./chatwoot-aparencia-wa.js');
const { CSS_MODO_WHATSAPP } = await import('./chatwoot-modo-whatsapp.js');
const P = 'html[data-dd-wap][data-dd-wa]', D = `${P}[data-wap-escuro]`;
const regras = (css: string) => css.split('\n').filter((l) => l && !l.startsWith('/*') && l.includes('{')).map((l) => ({ sel: topo(l.slice(0, l.indexOf('{'))), decl: l.slice(l.indexOf('{') + 1, l.lastIndexOf('}')) }));
// o que fica branco de propósito no escuro também (ícone em máscara, botão de enviar, bolinha da chave, número sobre o verde)
const BRANCO_DE_PROPOSITO = [/\[data-dd-enviar\]/, /button\[type=submit\]/, /\.sw::after/, /\[data-n\]::after/, /::before\{?$/, /:disabled::before/];

const { CSS_LOTE3 } = await import('./chatwoot-aparencia-lote3.js');
const { CSS_MIDIA } = await import('./chatwoot-aparencia-midia.js');
// fundos claros fixos (hex), não variáveis: #fff, #ffffff, #f0f2f5 (cinza da caixa), #f5f6f6 e #e9edef (passar o mouse), #e3eefb (papel de parede)
const FUNDO_CLARO = /(^|;)background(-color)?:(#fff|#ffffff|#f0f2f5|#f5f6f6|#e9edef|#e3eefb)(?![0-9a-f])/i;
// miniaturas que mostram a foto por cima (o fundo só aparece enquanto ela não carrega) e o que é branco de propósito ficam de fora
const CLARO_DE_PROPOSITO = [...BRANCO_DE_PROPOSITO, /\.mes\b/];

test('TEMA contraste: todo fundo claro fixo (#fff, #f0f2f5…) da aparência, do lote 3 e da mídia tem a sua regra escura sob [data-wap-escuro]', () => {
  const escuras = new Set(regras(CSS_TEMA).flatMap((r) => r.sel));
  const faltam: string[] = [];
  for (const [nome, css] of [['aparência', CSS_APARENCIA_WA], ['lote 3', CSS_LOTE3], ['mídia', CSS_MIDIA]] as const) {
    for (const r of regras(css)) {
      if (!FUNDO_CLARO.test(r.decl)) continue;
      for (const s of r.sel) {
        if (!s.startsWith(P + ' ')) continue;
        if (CLARO_DE_PROPOSITO.some((re) => re.test(s))) continue;
        const esperado = D + s.slice(P.length);
        if (!escuras.has(esperado)) faltam.push(`${nome}: ${s.slice(P.length).trim()}`);
      }
    }
  }
  assert.deepEqual(faltam, [], 'fundo claro sem o escuro correspondente (o texto claro ficaria claro sobre claro)');
});

test('TEMA contraste: os fundos brancos que a lista de baixo cobre têm texto claro no escuro (e nada fica cinza-claro sobre claro)', () => {
  for (const sel of ['[data-dd-pausar]', '[data-bubble-name="activity"]', '.message-bubble-container[data-dd-dia]::after', '.conversations-list-wrap > div.border-b li a', 'aside .n-dropdown-body']) {
    const r = regras(CSS_TEMA).find((x) => x.sel.includes(`${D} ${sel}`)); assert.ok(r, sel);
    const bg = /background:(#[0-9a-f]{6})!important/.exec(r.decl)?.[1]; assert.ok(bg, `${sel}: fundo escuro`);
    const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
    assert.ok(lum(bg) < 0.05, `${sel}: fundo ${bg} é escuro`);
    const cor = /(?:^|;)color:(#[0-9a-f]{6})!important/.exec(r.decl)?.[1]; assert.ok(cor, `${sel}: texto`);
    const razao = (lum(cor) + 0.05) / (lum(bg) + 0.05); assert.ok(razao >= 4.5, `${sel}: contraste ${razao.toFixed(2)}`);
  }
});

test('TEMA as variáveis --dd-wa-* do modo viram no escuro do tema (html[data-wap-escuro] body), não só com body.dark', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter((l) => l.startsWith('html[data-dd-wa] body.dark'));
  assert.ok(linhas.length >= 2);
  for (const l of linhas) assert.ok(l.startsWith('html[data-dd-wa] body.dark,html[data-dd-wa][data-wap-escuro] body{'), l.slice(0, 80));
});

test('TEMA a conversa aberta mantém o destaque no escuro (a regra de «não passar o mouse» não a apaga) e a bolinha/etiqueta/avatar da linha não perdem o fundo', () => {
  const css = CSS_TEMA.split('\n');
  const iNao = css.findIndex((l) => l.includes(':not(:hover){background:transparent!important}')), iAtiva = css.findIndex((l) => l.includes(`${D} .conversations-list .active .relative.flex.items-start`));
  assert.ok(iNao >= 0 && iAtiva > iNao, 'a regra da conversa aberta vem DEPOIS da que apaga o fundo (mesmo peso: vale a última)');
  assert.ok(css[iAtiva]!.includes(`${D} .conversations-list .relative.flex.items-start.active`) && css[iAtiva]!.includes('background:#2a3942!important'));
  // o fundo transparente vale só para a própria linha: nunca para os filhos (apagava a bolinha vermelha da etiqueta e o círculo azul do avatar)
  assert.ok(!/\.conversations-list \.relative\.flex\.items-start \*\{[^}]*background/.test(CSS_TEMA), 'nenhum «linha *» mexe no fundo dos filhos');
  assert.ok(CSS_TEMA.includes(`${D} .conversations-list .relative.flex.items-start{background-color:transparent!important`));
});

test('TEMA o aside pintado é só o menu da conta (aside:has(~ main)), nunca o do Captain; texto das mensagens não apaga o âmbar das notas nem a cor dos links', () => {
  assert.ok(CSS_TEMA.includes(`${D} aside:has(~ main),`) && !/\n\$\{D\} aside,/.test(`\n${CSS_TEMA}`) && !CSS_TEMA.includes(`${D} aside,`));
  const l = CSS_TEMA.split('\n');
  const geral = l.find((x) => x.includes('.prose *:not(a){color:#e9edef!important}'))!; assert.ok(geral.includes(':not([class~="bg-n-solid-amber"])'), 'o texto geral não pega a nota âmbar');
  assert.ok(l.some((x) => x.includes('bg-n-solid-amber"] .prose *:not(a){color:#e9d9a6!important}')), 'a nota interna mantém o âmbar');
  assert.ok(l.some((x) => x.includes('.prose a{color:#8dd9f7!important}')), 'o link tem a própria cor, legível sobre o verde escuro');
});

test('TEMA o modo lê as variáveis CLARAS do <html> sem a nossa classe «dark» (senão gravaria cores escuras como claras)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  const f = js.slice(js.indexOf('function variaveisClaras(){'), js.indexOf('function garantirClaro()'));
  assert.ok(f.includes("h.hasAttribute('data-wap-escuro') && h.classList.contains('dark')"));
  const ant = f.indexOf("h.classList.remove('dark')"), ler = f.indexOf('cs.getPropertyValue(n)'), dep = f.indexOf("h.classList.add('dark')");
  assert.ok(ant > 0 && ler > ant && dep > ler, 'tira a classe, lê, e a devolve');
});
