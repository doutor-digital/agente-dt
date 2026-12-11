// Filtros da lista («Tudo · Esperando você · Agendados · Resgate · Etapas»): funções puras, CSS escopado e a cola com o DOM (fileira que não se refaz, «Tudo» limpa, menu só escuta enquanto aberto).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_FILTROS, LOGICA_FILTROS_JS, GLUE_FILTROS_JS, logicaFiltrosJs } = await import('./chatwoot-aparencia-filtros.js');

type Chip = { id: string; nome: string; q?: Array<[string, string[]]>; menu?: boolean };
type LF = { FE_GRUPOS: Array<{ campo: string; valores: string[] }>; FE_CHIPS: Chip[]; consultaDe(q: Array<[string, string[]]>): { payload: Array<Record<string, unknown>> }; filtrosDaTela(q: Array<[string, string[]]>): Array<Record<string, unknown>>; ativoDoChip(c: Chip, a: string): boolean; rotuloChip(c: Chip, a: string, n: number): string; contagemDe(d: unknown): number | null };
const L = new Function(LOGICA_FILTROS_JS)() as LF;

test('FILTROS lógica: a consulta sempre começa por «aberta», o último filtro fecha a cadeia e a tela recebe o mesmo filtro no formato da loja', () => {
  const q: Array<[string, string[]]> = [['etapa', ['Agendado', 'Confirmado']], ['qualificacao', ['Quente']]];
  const c = L.consultaDe(q).payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'etapa', 'qualificacao']);
  assert.deepEqual(c.map((x) => x.query_operator), ['and', 'and', null]);
  assert.deepEqual(c[1]!.values, ['Agendado', 'Confirmado']);
  const t = L.filtrosDaTela([['etapa', ['Resgate']]]);
  assert.deepEqual(t[0]!.values, [{ id: 'open', name: 'Aberta' }]);
  assert.equal(t[1]!.values, 'Resgate', 'um valor só vai como texto, vários como lista');
  assert.equal(t[1]!.query_operator, null);
  assert.equal(L.consultaDe([]).payload.length, 1, 'sem filtro: só «aberta»');
});

test('FILTROS lógica: rótulo do botão, contagem só quando maior que zero, e o menu mostra a escolha feita', () => {
  const [tudo, esp, , , etapas] = L.FE_CHIPS as [Chip, Chip, Chip, Chip, Chip];
  assert.equal(L.rotuloChip(esp, 'tudo', 0), 'Esperando você');
  assert.equal(L.rotuloChip(esp, 'tudo', 7), 'Esperando você 7');
  assert.equal(L.rotuloChip(tudo, 'tudo', 0), 'Tudo');
  assert.equal(L.rotuloChip(etapas, 'tudo', 0), 'Etapas ▾');
  assert.equal(L.rotuloChip(etapas, 'etapa:Perdido', 0), 'Perdido ▾', 'o botão do menu mostra a escolha');
  assert.equal(L.ativoDoChip(etapas, 'etapa:Perdido'), true);
  assert.equal(L.ativoDoChip(etapas, 'esp'), false);
  assert.equal(L.ativoDoChip(esp, 'esp'), true);
  assert.equal(L.contagemDe({ meta: { all_count: 12 } }), 12);
  assert.equal(L.contagemDe({ meta: { all_count: 0 } }), 0);
  assert.equal(L.contagemDe({ payload: [1, 2, 3] }), 3);
  assert.equal(L.contagemDe(null), null);
  assert.deepEqual(L.FE_GRUPOS.map((g) => g.campo), ['etapa', 'qualificacao', 'situacao_consulta', 'etapa_tratamento']);
});

test('FILTROS CSS: tudo no escopo da aparência (nada vaza para o resto), sem barra invertida, imagens só data:', () => {
  assert.ok(!CSS_FILTROS.includes('\\'), 'sem barra invertida');
  assert.ok(!/url\((?!["']?data:)/.test(CSS_FILTROS), 'imagem só data:');
  let fundo = 0; let ini = 0; const fora: string[] = [];
  const corpo = CSS_FILTROS;
  for (let i = 0; i < corpo.length; i++) {
    if (corpo[i] === '{') { if (fundo === 0) { const sel = corpo.slice(ini, i).trim(); if (sel && !sel.startsWith('@media') && !sel.startsWith('@keyframes')) for (const s of sel.split(',')) if (!/^html\[data-dd-wap\]\[data-dd-wa\]/.test(s.trim())) fora.push(s.trim()); } fundo++; }
    else if (corpo[i] === '}') { fundo--; ini = i + 1; }
  }
  assert.deepEqual(fora, [], 'toda regra começa pelo escopo');
  assert.ok(CSS_FILTROS.includes('prefers-reduced-motion'), 'respeita movimento reduzido');
});

test('FILTROS JS: sem as construções proibidas; a única rede é o POST de consulta (conversations/filter) e a única escrita é o filtro nativo', () => {
  const j = GLUE_FILTROS_JS + LOGICA_FILTROS_JS;
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'eval(', 'localStorage', 'fetch(', '`', '${']) assert.ok(!j.includes(proibido), `proibido: ${proibido}`);
  const posts = j.match(/\.post\(([^,]*),/g) ?? [];
  assert.equal(posts.length, 1);
  assert.ok(j.includes("'/conversations/filter?page=1'"));
  assert.ok(!/\.(put|patch|delete)\(/.test(j), 'nunca grava');
});

// ── a cola com o DOM, num DOM de mentira ────────────────────────────────────────────────────────────────────────────────────────
class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; ouvintes: Record<string, Array<(e: unknown) => void>> = {}; style: Record<string, string> = {};
  scrollTop = 0; clicks = 0; private _t = ''; className = ''; type = ''; title = '';
  constructor(public tag: string, public raiz = false) {}
  get textContent(): string { return this.tag === '#text' ? this._t : this.filhos.map((f) => f.textContent).join(''); }
  set textContent(v: string) { if (this.tag === '#text') { this._t = v; return; } this.filhos = []; if (v) { const t = new El('#text'); t._t = v; t.parentNode = this; this.filhos.push(t); } }
  get firstChild(): El | null { return this.filhos[0] ?? null; }
  get isConnected(): boolean { let n: El | null = this; while (n) { if (n.raiz) return true; n = n.parentNode; } return false; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: El) { e.parentNode?.removeChild(e); this.filhos.push(e); e.parentNode = this; return e; }
  insertBefore(e: El, ref: El | null) { e.parentNode?.removeChild(e); const i = ref ? this.filhos.indexOf(ref) : -1; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); e.parentNode = this; return e; }
  removeChild(e: El) { const i = this.filhos.indexOf(e); if (i >= 0) this.filhos.splice(i, 1); e.parentNode = null; return e; }
  contains(e: El | null): boolean { for (let n = e; n; n = n.parentNode) if (n === this) return true; return false; }
  addEventListener(t: string, f: (e: unknown) => void) { (this.ouvintes[t] ??= []).push(f); }
  casa(sel: string): boolean {
    const m = /^([a-z0-9]*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(sel.trim()); if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    if (m[2] && (this.getAttribute(m[2]) === null || (m[3] !== undefined && this.getAttribute(m[2]) !== m[3]))) return false;
    return true;
  }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  querySelectorAll(sel: string): El[] { return this.desc().filter((e) => e.casa(sel)); }
  querySelector(sel: string): El | null {
    if (sel.startsWith(':scope > ')) return this.filhos.find((f) => f.casa(sel.slice(9))) ?? null;
    return this.querySelectorAll(sel)[0] ?? null;
  }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.parentNode) if (n.casa(sel)) return n; return null; }
  getBoundingClientRect() { return { left: 10, right: 90, top: 10, bottom: 40, width: 80, height: 30 }; }
  focus() {} click() { this.clicks++; }
  // o evento sobe da folha até a raiz (como no navegador), até alguém chamar stopPropagation
  dispara(t: string, extra: Record<string, unknown> = {}) {
    let parou = false; const ev = { target: this, stopPropagation() { parou = true; }, preventDefault() {}, ...extra };
    for (let n: El | null = this; n && !parou; n = n.parentNode) for (const f of n.ouvintes[t] ?? []) f(ev);
  }
}

function cena(opts: { limpar?: boolean } = {}) {
  const raiz = new El('html', true); const corpo = new El('body'); raiz.appendChild(corpo);
  const pai = new El('div'); const lista = new El('div'); lista.className = 'conversations-list'; pai.appendChild(lista); corpo.appendChild(pai);
  const limpar = new El('button'); limpar.setAttribute('aria-label', 'Limpar filtros');
  const despachos: Array<[string, unknown]> = []; const posts: Array<{ url: string; corpo: unknown }> = [];
  const docOuvintes: Array<['add' | 'rem', string]> = [];
  const doc = {
    hidden: false, body: corpo,
    createElement: (t: string) => new El(t), createTextNode: (t: string) => { const e = new El('#text'); e.textContent = t; return e; },
    querySelectorAll: (sel: string) => corpo.querySelectorAll(sel),
    querySelector: (sel: string) => sel === '.conversations-list-wrap .conversations-list' ? (lista.isConnected ? lista : null) : sel === '.conversations-list-wrap button[aria-label="Limpar filtros"]' ? (opts.limpar ? limpar : null) : null,
    addEventListener: (t: string) => docOuvintes.push(['add', t]), removeEventListener: (t: string) => docOuvintes.push(['rem', t]),
  };
  const ctx = vm.createContext({
    document: doc, location: { pathname: '/app/accounts/1/conversations' }, visualWap: () => true, Date, JSON, String, Array, Math, Number, setTimeout,
    loja: () => ({ dispatch: (a: string, p?: unknown) => despachos.push([a, p]), getters: {} }),
    window: { innerWidth: 1366, axios: { post: (url: string, c: unknown) => { posts.push({ url, corpo: c }); return Promise.resolve({ data: { meta: { all_count: 4 } } }); } } },
  });
  vm.runInContext(logicaFiltrosJs(), ctx);
  const rodar = () => vm.runInContext('atualizarFiltrosEtapa()', ctx);
  return { pai, lista, corpo, despachos, posts, docOuvintes, limpar, rodar, ctx, barra: () => pai.filhos.find((f) => f.hasAttribute('data-fe-barra')) ?? null };
}

test('FILTROS DOM: a fileira entra antes da lista e NÃO é refeita a cada passada; sai da tela = é montada de novo; 5 botões', async () => {
  const c = cena(); c.rodar();
  const b1 = c.barra()!; assert.ok(b1, 'montou');
  assert.equal(c.pai.filhos.indexOf(b1), 0, 'antes da lista');
  assert.equal(b1.querySelectorAll('button[data-id]').length, 5);
  assert.deepEqual(b1.querySelectorAll('button[data-id]').map((b) => b.getAttribute('data-id')), ['tudo', 'esp', 'ag', 'resg', 'etapa']);
  c.rodar(); c.rodar(); assert.equal(c.barra(), b1, 'mesma fileira nas passadas seguintes');
  c.pai.removeChild(b1); c.rodar();
  assert.ok(c.barra() && c.barra() !== b1, 'o Vue a tirou: volta');
  assert.equal(c.pai.filhos.filter((f) => f.hasAttribute('data-fe-barra')).length, 1, 'nunca duas');
  // a lista foi trocada de pai (outra tela): a fileira acompanha
  const outro = new El('div'); c.corpo.appendChild(outro); outro.appendChild(c.lista); c.rodar();
  assert.equal(c.lista.parentNode, outro); assert.ok(outro.filhos.some((f) => f.hasAttribute('data-fe-barra')));
  await Promise.resolve();
});

test('FILTROS DOM: «Agendados» usa o filtro nativo (4 passos) e consulta; «Tudo» clica «Limpar filtros» do Chatwoot (ou limpa pela loja se o botão não existe)', () => {
  const c = cena(); c.rodar();
  const btn = (id: string) => c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === id)!;
  btn('ag').dispara('click');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['setConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchFilteredConversations']);
  const busca = c.despachos[3]![1] as { queryData: { payload: Array<{ values: string[] }> }; page: number };
  assert.deepEqual(JSON.parse(JSON.stringify(busca.queryData.payload[1]!.values)), ['Agendado', 'Confirmado']); assert.equal(busca.page, 1);
  assert.equal(btn('ag').getAttribute('aria-pressed'), 'true'); assert.equal(btn('tudo').getAttribute('aria-pressed'), 'false');
  c.despachos.length = 0; btn('tudo').dispara('click');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['clearConversationFilters'], 'sem o botão nativo, limpa pela loja');
  const d = cena({ limpar: true }); d.rodar(); d.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'tudo')!.dispara('click');
  assert.equal(d.limpar.clicks, 1, 'clica o «Limpar filtros» nativo');
  assert.equal(d.despachos.length, 0);
});

test('FILTROS DOM: o menu «Etapas» só escuta o documento enquanto aberto (abre e fecha em par), conta o menu só ao abrir (cache de 90 s) e o clique no valor aplica o filtro', async () => {
  const c = cena(); c.rodar();
  const etapas = c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'etapa')!;
  assert.deepEqual(c.docOuvintes, [], 'fechado: nenhuma escuta no documento');
  const antes = c.posts.length; // as contagens dos 3 botões já saíram
  etapas.dispara('click');
  const menu = c.corpo.filhos.find((f) => f.hasAttribute('data-fe-menu'))!; assert.ok(menu, 'abriu');
  assert.deepEqual(c.docOuvintes.filter((x) => x[0] === 'add').map((x) => x[1]).sort(), ['keydown', 'mousedown']);
  assert.equal(c.posts.length - antes, 11 + 3 + 6 + 4, 'uma consulta por valor do menu, só ao abrir');
  assert.ok(c.posts.every((p) => p.url === '/api/v1/accounts/1/conversations/filter?page=1'), 'só a consulta de leitura');
  etapas.dispara('click');
  assert.equal(c.corpo.filhos.some((f) => f.hasAttribute('data-fe-menu')), false, 'fechou');
  assert.deepEqual(c.docOuvintes.filter((x) => x[0] === 'rem').map((x) => x[1]).sort(), ['keydown', 'mousedown']);
  const n = c.posts.length; etapas.dispara('click'); assert.equal(c.posts.length, n, 'reabrir logo depois usa a contagem guardada');
  const menu2 = c.corpo.filhos.find((f) => f.hasAttribute('data-fe-menu'))!;
  const perdido = menu2.querySelectorAll('button[data-chave]').find((b) => b.getAttribute('data-chave') === 'etapa:Perdido')!;
  perdido.dispara('click');
  assert.equal(c.despachos.at(-1)![0], 'fetchFilteredConversations');
  assert.equal(c.corpo.filhos.some((f) => f.hasAttribute('data-fe-menu')), false, 'aplicou e fechou');
  assert.ok(etapas.textContent.startsWith('Perdido'), 'o botão mostra a escolha');
  await Promise.resolve();
});

test('FILTROS DOM: fora da aparência (visualWap falso) a fileira sai e nada mais é montado', () => {
  const c = cena(); c.rodar(); assert.ok(c.barra());
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.rodar();
  assert.equal(c.barra(), null, 'saiu');
  c.rodar(); assert.equal(c.barra(), null);
});
