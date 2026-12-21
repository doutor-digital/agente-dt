// Filtros da lista («Tudo · Esperando você · Agendados · Resgate · Retomar hoje · Faltam dados · Etapas · Arquivados»): funções puras, CSS escopado e a cola com o DOM (fileira que não se refaz, «Tudo» limpa, menu só escuta enquanto aberto).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_FILTROS, LOGICA_FILTROS_JS, GLUE_FILTROS_JS, logicaFiltrosJs } = await import('./chatwoot-aparencia-filtros.js');
const { ETAPAS_VALORES } = await import('./chatwoot-etapas-molde.js');
const { PAPEIS_DO_TRATAMENTO, PAPEIS_COMERCIAIS } = await import('./chatwoot-etapas.js');
// as duas fontes que puxam a régua e o agente inteiros (e não cabem importar num teste leve) são lidas do ARQUIVO: o valor vem de lá, não de uma cópia no teste
const fonte = (arq: string) => readFileSync(new URL(arq, import.meta.url), 'utf8');
const listaDoCrm = (nome: string): string[] => { const m = new RegExp(nome + ': \\[([^\\]]*)\\]').exec(fonte('./kommo-historico-crm.ts')); assert.ok(m, 'lista ' + nome + ' na fonte'); return [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!); };
const ETIQUETA_HUMANO = /export const ETIQUETA_HUMANO = '([^']+)'/.exec(fonte('./chatwoot-sofia.ts'))![1]!;

type Chip = { id: string; nome: string; faltam?: boolean; dica?: string; agora?: () => Array<[string, string[], string?]>; q?: Array<[string, string[]]>; ou?: Array<[string, string[]]>; menu?: boolean; status?: string; semConta?: boolean };
type LFN = { naoLidasDe(cs: unknown): number; tituloComN(t: unknown, n: number): string };
type LF = { FE_GRUPOS: Array<{ campo: string; valores: string[] }>; FE_CHIPS: Chip[]; consultaDe(q: Array<[string, string[]]>, ou?: Array<[string, string[]]> | null, st?: string | null): { payload: Array<Record<string, unknown>> }; filtrosDaTela(q: Array<[string, string[]]>, ou?: Array<[string, string[]]> | null, st?: string | null): Array<Record<string, unknown>>; ativoDoChip(c: Chip, a: string): boolean; rotuloChip(c: Chip, a: string, n: number): string; contagemDe(d: unknown): number | null };
const L = new Function(LOGICA_FILTROS_JS)() as LF;

test('FILTROS lógica: a consulta sempre começa por «aberta», o último filtro fecha a cadeia e a tela recebe o mesmo filtro no formato da loja', () => {
  const q: Array<[string, string[]]> = [['etapa', ['Agendado', 'Confirmado']], ['qualificacao', ['Quente']]];
  const c = L.consultaDe(q).payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'etapa', 'qualificacao']);
  assert.deepEqual(c.map((x) => x.query_operator), ['AND', 'AND', null]);
  assert.deepEqual(c[1]!.values, ['Agendado', 'Confirmado']);
  const t = L.filtrosDaTela([['etapa', ['Resgate']]]);
  assert.deepEqual(t[0]!.values, [{ id: 'open', name: 'Aberta' }]);
  assert.equal(t[1]!.values, 'Resgate', 'um valor só vai como texto, vários como lista');
  assert.equal(t[1]!.query_operator, null);
  assert.equal(L.consultaDe([]).payload.length, 1, 'sem filtro: só «aberta»');
});

test('FILTROS lógica: rótulo do botão, contagem só quando maior que zero, e o menu mostra a escolha feita', () => {
  const [tudo, , esp, , , , , etapas] = L.FE_CHIPS as [Chip, Chip, Chip, Chip, Chip, Chip, Chip, Chip];
  assert.equal(L.rotuloChip(esp, 'tudo', 0), 'Esperando atendimento');
  assert.equal(L.rotuloChip(esp, 'tudo', 7), 'Esperando atendimento 7');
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

test('FILTROS lógica: «Esperando você» = etapa «Esperando humano» OU etiqueta esperando-humano (labels com values em lista); o «aberta» é repetido nos dois lados porque o filtro do Chatwoot não tem parênteses', () => {
  const esp = L.FE_CHIPS.find((c) => c.id === 'esp')!;
  assert.deepEqual(esp.q, [['etapa', ['Esperando humano']]]);
  assert.deepEqual(esp.ou, [['labels', ['esperando-humano']]]);
  const c = L.consultaDe(esp.q!, esp.ou).payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels']);
  assert.deepEqual(c.map((x) => x.query_operator), ['AND', 'OR', 'AND', null], 'status E etapa OU status E etiqueta (o E pesa mais que o OU no SQL: conversa resolvida só com a etiqueta não entra)');
  assert.deepEqual(c[3]!.values, ['esperando-humano'], 'labels com values em ARRAY');
  assert.ok(Array.isArray(c[3]!.values) && c[3]!.filter_operator === 'equal_to');
  assert.deepEqual(c[1]!.values, ['Esperando humano']);
  assert.deepEqual(c[0]!.values, ['open']); assert.deepEqual(c[2]!.values, ['open']);
  // o mesmo filtro no formato da loja (o que a lista usa para paginar): etiqueta é filtro padrão, etapa é atributo da conversa
  const t = L.filtrosDaTela(esp.q!, esp.ou);
  assert.deepEqual(t.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels']);
  assert.deepEqual(t.map((x) => x.query_operator), ['and', 'or', 'and', null]);
  assert.equal(t[3]!.attribute_model, 'standard'); assert.deepEqual(t[3]!.values, [{ id: 'esperando-humano', name: 'esperando-humano' }]);
  assert.equal(t[1]!.attribute_model, 'additional');
  // sem `ou` nada muda (Agendados, Resgate e o menu seguem de um lado só)
  assert.deepEqual(L.consultaDe([['etapa', ['Resgate']]], null).payload.map((x) => x.attribute_key), ['status', 'etapa']);
});

test('FILTROS lógica: «Retomar hoje» fica entre Resgate e «Faltam dados»; o q é calculado na hora (retomar_em MENOR que amanhã, no relógio local) e o operador vai na consulta e na loja', () => {
  assert.deepEqual(L.FE_CHIPS.map((c) => c.id), ['tudo', 'nl', 'esp', 'ag', 'resg', 'ret', 'falta', 'etapa', 'arq']);
  const ret = L.FE_CHIPS.find((c) => c.id === 'ret')!;
  assert.equal(ret.nome, 'Retomar hoje'); assert.equal(ret.dica, 'Combinou de falar de novo hoje (ou já passou do dia)');
  assert.equal(ret.q, undefined, 'o q não é fixo: muda a cada dia');
  const g = L as unknown as { amanhaLocal(): string; qDoChip(c: Chip): Array<[string, string[], string?]> | null };
  const RealDate = Date; const amanha = (iso: string) => { const base = new RealDate(iso); globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { super(...((a.length ? a : [base.getTime()]) as [number])); } static override now() { return base.getTime(); } } as DateConstructor; try { return g.amanhaLocal(); } finally { globalThis.Date = RealDate; } };
  assert.equal(amanha('2026-12-11T15:00:00'), '2026-12-12');
  assert.equal(amanha('2026-12-31T23:30:00'), '2027-01-01', 'vira o mês e o ano');
  assert.equal(amanha('2026-02-28T08:00:00'), '2026-03-01');
  assert.match(g.amanhaLocal(), /^\d{4}-\d{2}-\d{2}$/);
  const q = g.qDoChip(ret)!;
  assert.deepEqual(JSON.parse(JSON.stringify(q)), [['retomar_em', [g.amanhaLocal()], 'is_less_than']]);
  assert.equal(g.qDoChip(L.FE_CHIPS[0]!), null, 'Tudo e Etapas não têm q');
  const c = L.consultaDe(q as unknown as Array<[string, string[]]>).payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'retomar_em']);
  assert.deepEqual(c.map((x) => x.filter_operator), ['equal_to', 'is_less_than'], 'o 3º elemento é o operador; sem ele vale equal_to');
  assert.deepEqual(c[1]!.values, [g.amanhaLocal()]); assert.deepEqual(c.map((x) => x.query_operator), ['AND', null]);
  const t = L.filtrosDaTela(q as unknown as Array<[string, string[]]>);
  assert.equal(t[1]!.filter_operator, 'is_less_than'); assert.equal(t[1]!.values, g.amanhaLocal()); assert.equal(t[1]!.attribute_model, 'additional');
  assert.equal(L.consultaDe([['etapa', ['Resgate']]]).payload[1]!.filter_operator, 'equal_to', 'o padrão não mudou');
  assert.equal(L.rotuloChip(ret, 'tudo', 0), 'Retomar hoje', 'contagem 0 = sem número'); assert.equal(L.rotuloChip(ret, 'tudo', 3), 'Retomar hoje 3');
});

test('FILTROS DOM: «Retomar hoje» conta e filtra pela data de amanhã (is_less_than), com a dica no botão', async () => {
  const c = cena(); c.rodar();
  const consulta = c.posts.map((p) => (p.corpo as { payload: Array<Record<string, unknown>> }).payload).find((p) => p[1]!.attribute_key === 'retomar_em')!;
  assert.equal(consulta[1]!.filter_operator, 'is_less_than'); assert.match(String((consulta[1]!.values as string[])[0]), /^\d{4}-\d{2}-\d{2}$/);
  const botao = c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'ret')!;
  assert.equal((botao as unknown as { title: string }).title, 'Combinou de falar de novo hoje (ou já passou do dia)');
  botao.dispara('click');
  const busca = c.despachos.find((d) => d[0] === 'fetchFilteredConversations')![1] as { queryData: { payload: Array<Record<string, unknown>> } };
  assert.equal(busca.queryData.payload[1]!.filter_operator, 'is_less_than');
  assert.equal(botao.getAttribute('aria-pressed'), 'true');
  await Promise.resolve();
});

test('FILTROS lógica: as etapas do menu vêm do MOLDE (única fonte, na ordem do funil) e todo chip de etapa usa valor que o molde conhece', () => {
  const etapas = L.FE_GRUPOS.find((g) => g.campo === 'etapa')!.valores;
  assert.deepEqual(etapas, ETAPAS_VALORES);
  for (const c of L.FE_CHIPS) for (const [campo, vs] of [...(c.q ?? []), ...(c.ou ?? [])]) if (campo === 'etapa') for (const v of vs) assert.ok(ETAPAS_VALORES.includes(v), 'o molde não tem a etapa ' + v);
  assert.ok(!GLUE_FILTROS_JS.includes('Sofia qualifica') && !GLUE_FILTROS_JS.includes('Pós-consulta'), 'a lista de etapas não é copiada à mão na cola');
});

test('FILTROS fonte: os grupos do menu e os chips TRAVAM com as fontes (papéis, listas do CRM e a etiqueta que a Sofia grava); nada fica sem dono', () => {
  const g = (campo: string) => L.FE_GRUPOS.find((x) => x.campo === campo)!.valores;
  assert.deepEqual(g('etapa'), ETAPAS_VALORES, 'Etapa: o molde da tela, que vem de chatwoot-etapas.ts');
  assert.deepEqual(g('etapa_tratamento'), [...PAPEIS_DO_TRATAMENTO], 'Tratamento: os papéis do tratamento');
  assert.deepEqual(g('qualificacao'), listaDoCrm('qualificacao'), 'Qualificação: a lista do CRM');
  assert.deepEqual(g('situacao_consulta'), listaDoCrm('situacao_consulta'), 'Consulta: a lista do CRM');
  for (const c of L.FE_CHIPS) for (const [campo, vs] of [...(c.q ?? []), ...(c.ou ?? [])]) if (campo === 'etapa') for (const v of vs) assert.ok((PAPEIS_COMERCIAIS as readonly string[]).includes(v), 'papel desconhecido: ' + v);
  const esp = L.FE_CHIPS.find((c) => c.id === 'esp')!;
  assert.deepEqual(esp.ou, [['labels', [ETIQUETA_HUMANO]]], 'a etiqueta é a MESMA que a Sofia grava na passagem para a equipe');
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

const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
type Defs = Record<string, { attribute_values?: string[]; attribute_display_type?: string }>;
function cena(opts: { limpar?: boolean; segurar?: boolean; defs?: Defs | null; conversas?: unknown[]; titulo?: string; paginas?: unknown[][]; listaFalha?: boolean } = {}) {
  const raiz = new El('html', true); const corpo = new El('body'); raiz.appendChild(corpo);
  const pai = new El('div'); const lista = new El('div'); lista.className = 'conversations-list'; pai.appendChild(lista); corpo.appendChild(pai);
  const limpar = new El('button'); limpar.setAttribute('aria-label', 'Limpar filtros');
  const despachos: Array<[string, unknown]> = []; const posts: Array<{ url: string; corpo: unknown }> = []; const soltar: Array<() => void> = [];
  const docOuvintes: Array<['add' | 'rem', string]> = [];
  const doc = {
    hidden: false, body: corpo, documentElement: raiz, title: opts.titulo ?? 'Conversas | Clínica Teste',
    createElement: (t: string) => new El(t), createTextNode: (t: string) => { const e = new El('#text'); e.textContent = t; return e; },
    querySelectorAll: (sel: string) => corpo.querySelectorAll(sel),
    querySelector: (sel: string) => sel === '.conversations-list-wrap .conversations-list' ? (lista.isConnected ? lista : null) : sel === '.conversations-list-wrap button[aria-label="Limpar filtros"]' ? (opts.limpar ? limpar : null) : null,
    addEventListener: (t: string) => docOuvintes.push(['add', t]), removeEventListener: (t: string) => docOuvintes.push(['rem', t]),
  };
  const avisos: string[] = []; let leituraDeDefs = 0; const gets: Array<{ url: string; params: Record<string, unknown> }> = [];
  const ctx = vm.createContext({
    defsCw: opts.defs ?? null, opcoesDe: (k: string) => { const d = (ctx as { defsCw: Defs | null }).defsCw?.[k]; return d?.attribute_values ?? null; }, mostrarAviso: (t: string) => avisos.push(t),
    carregarDefs: () => { leituraDeDefs++; return Promise.resolve(); },
    document: doc, location: { pathname: '/app/accounts/1/conversations' }, visualWap: () => true, Date, JSON, String, Array, Math, Number, setTimeout,
    loja: () => ({ dispatch: (a: string, p?: unknown) => despachos.push([a, p]), getters: { getAllConversations: opts.conversas ?? [] } }),
    window: { innerWidth: 1366, axios: { get: (url: string, c: { params: Record<string, unknown> }) => { gets.push({ url, params: c.params }); if (opts.listaFalha) return Promise.reject(new Error('rede')); const pg = (opts.paginas ?? [[]])[Number(c.params.page) - 1] ?? []; return Promise.resolve({ data: { data: { payload: pg } } }); }, post: (url: string, c: unknown) => { posts.push({ url, corpo: c }); return opts.segurar ? new Promise((ok) => { soltar.push(() => ok({ data: { meta: { all_count: 4 } } })); }) : Promise.resolve({ data: { meta: { all_count: 4 } } }); } } },
  });
  vm.runInContext(logicaFiltrosJs(), ctx);
  const rodar = () => vm.runInContext('atualizarFiltrosEtapa()', ctx);
  return { gets, pai, lista, corpo, despachos, posts, soltar, docOuvintes, limpar, rodar, ctx, avisos, leituras: () => leituraDeDefs, barra: () => pai.filhos.find((f) => f.hasAttribute('data-fe-barra')) ?? null };
}

test('FILTROS DOM: a fileira entra antes da lista e NÃO é refeita a cada passada; sai da tela = é montada de novo; 9 botões', async () => {
  const c = cena(); c.rodar();
  const b1 = c.barra()!; assert.ok(b1, 'montou');
  assert.equal(c.pai.filhos.indexOf(b1), 0, 'antes da lista');
  assert.equal(b1.querySelectorAll('button[data-id]').length, 9);
  assert.deepEqual(b1.querySelectorAll('button[data-id]').map((b) => b.getAttribute('data-id')), ['tudo', 'nl', 'esp', 'ag', 'resg', 'ret', 'falta', 'etapa', 'arq']);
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
  const antes = c.posts.length; // as contagens dos 4 botões já saíram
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

test('FILTROS DOM: «Esperando você» consulta e filtra por etapa OU etiqueta (a contagem e o clique usam a mesma consulta)', async () => {
  const c = cena(); c.rodar();
  const consultas = c.posts.map((p) => (p.corpo as { payload: Array<{ attribute_key: string }> }).payload.map((x) => x.attribute_key).join(','));
  assert.ok(consultas.includes('status,etapa,status,labels'), 'a contagem do botão usa etapa OU etiqueta');
  assert.equal(consultas.filter((x) => x === 'status,etapa').length, 2, 'Agendados e Resgate seguem só pela etapa');
  assert.equal(consultas.filter((x) => x === 'status,retomar_em').length, 1, 'Retomar hoje consulta a data');
  c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'esp')!.dispara('click'); await tick(); // lê a lista de quem espera e então aplica
  const busca = c.despachos.find((d) => d[0] === 'fetchFilteredConversations')![1] as { queryData: { payload: Array<{ attribute_key: string; values: unknown; query_operator: string | null }> } };
  const p = JSON.parse(JSON.stringify(busca.queryData.payload)) as Array<{ attribute_key: string; values: unknown; query_operator: string | null }>;
  assert.deepEqual(p.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels']);
  assert.deepEqual(p.map((x) => x.query_operator), ['AND', 'OR', 'AND', null]);
  assert.deepEqual(p[3]!.values, ['esperando-humano']);
  const loja = JSON.parse(JSON.stringify(c.despachos.find((d) => d[0] === 'setConversationFilters')![1])) as Array<{ attribute_key: string }>;
  assert.deepEqual(loja.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels'], 'a loja guarda o mesmo filtro (a lista pagina com ele)');
  await Promise.resolve();
});

test('FILTROS DOM: a trava das contagens segura uma 2ª rodada enquanto a 1ª não voltou, e solta quando a última volta (antes ligava e desligava na mesma volta)', async () => {
  const c = cena({ segurar: true }); c.rodar();
  const saiu = c.posts.length; assert.equal(saiu, 4, '4 botões com contagem');
  // a janela de 90 s foi zerada (outra volta da passada) com a rodada anterior ainda sem resposta, 10 s depois: não pede de novo
  const agoraReal = Date.now; let desloc = 10_000; Date.now = () => agoraReal() + desloc;
  try {
    vm.runInContext('feContaEm = 0', c.ctx); c.rodar();
    assert.equal(c.posts.length, saiu, 'rodada em andamento: a trava segura');
    // as 3 voltam: a trava solta
    c.soltar.splice(0).forEach((f) => f()); await new Promise((r) => setImmediate(r));
    assert.equal(vm.runInContext('fePedindo', c.ctx), 0, 'a última que volta solta a trava');
    vm.runInContext('feContaEm = 0', c.ctx); c.rodar();
    assert.equal(c.posts.length, saiu + 4, 'liberada: a próxima rodada sai');
    // rede de segurança: se uma consulta nunca voltar, a trava solta sozinha depois de 20 s
    desloc += 30_000; vm.runInContext('feContaEm = 0', c.ctx); c.rodar();
    assert.equal(c.posts.length, saiu + 8, 'passou de 20 s sem resposta: solta');
  } finally { Date.now = agoraReal; }
});

test('FILTROS CSS: com o filtro em zero a mensagem de vazio e a lista vão para a ordem 1 e a fileira (ordem 0) fica ACIMA delas', () => {
  assert.ok(CSS_FILTROS.includes('html[data-dd-wap][data-dd-wa] .conversations-list-wrap > p{order:1!important}'));
  assert.ok(CSS_FILTROS.includes('html[data-dd-wap][data-dd-wa] .conversations-list-wrap > .conversations-list{order:1!important}'));
  assert.ok(!/\[data-fe-barra\]\{[^}]*order:/.test(CSS_FILTROS), 'a fileira fica na ordem 0 (a de todo mundo)');
});

test('FILTROS DOM: com a lista vazia (mensagem «sem conversas» antes dela) a fileira continua montada logo antes da lista, nunca depois da mensagem em ordem de CSS', () => {
  const c = cena();
  const vazio = new El('p'); c.pai.insertBefore(vazio, c.lista); // o Chatwoot põe a mensagem antes
  c.rodar();
  const b = c.barra()!; assert.ok(b);
  assert.equal(c.pai.filhos.indexOf(b), c.pai.filhos.indexOf(c.lista) - 1, 'a fileira entra colada na lista (a ordem de tela é decidida pelo CSS: p e lista em order:1)');
  c.rodar(); assert.equal(c.pai.filhos.filter((f) => f.hasAttribute('data-fe-barra')).length, 1);
});

test('FILTROS DOM: o chip que fica ativo e passa da borda da fileira é trazido para a vista (scrollBy suave); o que já está à vista não rola', async () => {
  const c = cena(); c.rodar();
  const barra = c.barra()! as El & { scrollBy?: (o: { left: number; behavior: string }) => void; getBoundingClientRect: () => unknown };
  const rolou: Array<{ left: number; behavior: string }> = [];
  barra.scrollBy = (o) => { rolou.push(JSON.parse(JSON.stringify(o))); }; // cópia: o objeto nasce no outro «mundo» do vm
  barra.getBoundingClientRect = () => ({ left: 0, right: 200, top: 0, bottom: 30, width: 200, height: 30 });
  const chip = (id: string) => barra.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === id)! as El & { getBoundingClientRect: () => unknown };
  chip('esp').getBoundingClientRect = () => ({ left: 150, right: 400, top: 0, bottom: 30, width: 250, height: 30 });
  chip('ag').getBoundingClientRect = () => ({ left: 20, right: 90, top: 0, bottom: 30, width: 70, height: 30 });
  chip('resg').getBoundingClientRect = () => ({ left: -50, right: 20, top: 0, bottom: 30, width: 70, height: 30 });
  chip('esp').dispara('click'); await tick(); // «Esperando atendimento» lê a lista de quem espera antes de aplicar
  assert.deepEqual(rolou, [{ left: 400 - 200 + 8, behavior: 'smooth' }], 'passou da borda direita: rola até ele');
  chip('ag').dispara('click');
  assert.equal(rolou.length, 1, 'já à vista: não rola');
  chip('resg').dispara('click');
  assert.deepEqual(rolou.at(-1), { left: -50 - 0 - 8, behavior: 'smooth' }, 'passou da borda esquerda: rola para trás');
  chip('resg').dispara('click'); assert.equal(rolou.length, 2, 'o chip já ativo não rola de novo');
});

test('FILTROS DOM: com o menu aberto as contagens que voltam só trocam o número: os botões são os MESMOS nós (clique e foco não se perdem)', async () => {
  const c = cena({ segurar: true }); c.rodar();
  const etapas = c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'etapa')!;
  etapas.dispara('click');
  const menu = c.corpo.filhos.find((f) => f.hasAttribute('data-fe-menu'))!; assert.ok(menu, 'abriu');
  const antes = menu.querySelectorAll('button[data-chave]'); assert.equal(antes.length, 11 + 3 + 6 + 4);
  assert.ok(antes.every((b) => b.querySelector('i')!.textContent === ''), 'enquanto as contagens não voltam: sem número');
  const perdido = antes.find((b) => b.getAttribute('data-chave') === 'etapa:Perdido')!; const spans = menu.querySelectorAll('i');
  // volta uma a uma (as consultas do menu e as dos chips)
  for (const f of c.soltar.splice(0)) { f(); await new Promise((r) => setImmediate(r)); const agora = menu.querySelectorAll('button[data-chave]'); assert.ok(agora.length === antes.length && agora.every((b, k) => b === antes[k]), 'cada contagem que volta NÃO recria os botões'); }
  assert.ok(menu.querySelectorAll('i').every((n, k) => n === spans[k]), 'nem os números (nó <i>)');
  assert.equal(perdido.querySelector('i')!.textContent, '4', 'o número entrou no mesmo botão');
  assert.equal(menu.parentNode, c.corpo, 'o menu segue aberto, o mesmo');
  // o clique no botão que já estava na mão ainda vale (o nó não foi trocado debaixo do dedo)
  perdido.dispara('click'); assert.equal(c.despachos.at(-1)![0], 'fetchFilteredConversations');
  assert.ok(c.corpo.filhos.every((f) => !f.hasAttribute('data-fe-menu')), 'aplicou e fechou');
});

test('FILTROS DOM: ao voltar para «Atual» o filtro nativo que um chip ligou é limpo; sem filtro ligado não se mexe em nada', () => {
  const c = cena(); c.rodar();
  c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'ag')!.dispara('click');
  c.despachos.length = 0;
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.rodar();
  assert.deepEqual(c.despachos.map((d) => d[0]), ['clearConversationFilters'], 'a loja volta ao filtro limpo');
  assert.equal(c.barra(), null);
  // com o botão «Limpar filtros» do Chatwoot na tela, é ele que é clicado (refaz a lista)
  const d = cena({ limpar: true }); d.rodar();
  d.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'resg')!.dispara('click'); d.despachos.length = 0;
  vm.runInContext('visualWap = function(){ return false; }', d.ctx); d.rodar();
  assert.equal(d.limpar.clicks, 1); assert.equal(d.despachos.length, 0);
  // «Tudo» (nada ligado): voltar para «Atual» não dispara nada
  const e = cena(); e.rodar(); e.despachos.length = 0; vm.runInContext('visualWap = function(){ return false; }', e.ctx); e.rodar();
  assert.equal(e.despachos.length, 0);
});

test('FILTROS DOM: fora da aparência (visualWap falso) a fileira sai e nada mais é montado', () => {
  const c = cena(); c.rodar(); assert.ok(c.barra());
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.rodar();
  assert.equal(c.barra(), null, 'saiu');
  c.rodar(); assert.equal(c.barra(), null);
});

test('FILTROS lógica: «Arquivados» (padrão em todas as clínicas) filtra SÓ pelo status «resolvida», fecha a cadeia na linha do status e os outros botões seguem com «aberta»', () => {
  const arq = L.FE_CHIPS.find((c) => c.id === 'arq')!;
  assert.equal(arq.nome, 'Arquivados'); assert.equal(arq.status, 'resolved'); assert.equal(arq.semConta, true);
  assert.deepEqual(arq.q, [], 'sem etapa nem etiqueta: todas as arquivadas');
  assert.ok(arq.dica && /volta sozinha/.test(arq.dica), 'a dica explica que a conversa volta quando o paciente escreve');
  assert.equal(L.FE_CHIPS.at(-1)!.id, 'arq', 'fica no fim da fileira');
  const c = L.consultaDe(arq.q!, null, arq.status).payload;
  assert.deepEqual(JSON.parse(JSON.stringify(c)), [{ attribute_key: 'status', filter_operator: 'equal_to', values: ['resolved'], query_operator: null }]);
  const t = L.filtrosDaTela(arq.q!, null, arq.status);
  assert.deepEqual(JSON.parse(JSON.stringify(t)), [{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'resolved', name: 'Arquivada' }], query_operator: null, attribute_model: 'standard' }]);
  // sem status: igual a antes (aberta), inclusive com etapa OU etiqueta
  assert.deepEqual(L.consultaDe([['etapa', ['Resgate']]]).payload.map((x) => [x.values, x.query_operator]), [[['open'], 'AND'], [['Resgate'], null]]);
  const esp = L.FE_CHIPS.find((c2) => c2.id === 'esp')!;
  assert.deepEqual(L.consultaDe(esp.q!, esp.ou).payload.filter((x) => x.attribute_key === 'status').map((x) => x.values), [['open'], ['open']]);
  assert.deepEqual(L.filtrosDaTela([['etapa', ['Resgate']]])[0]!.values, [{ id: 'open', name: 'Aberta' }]);
  for (const outro of L.FE_CHIPS) if (outro.id !== 'arq') assert.equal(outro.status, undefined, 'só «Arquivados» troca o status: ' + outro.id);
});

test('FILTROS DOM: «Arquivados» aplica o filtro nativo com status resolvida, NÃO conta (sem número no botão) e «Tudo» volta às abertas', () => {
  const c = cena(); c.rodar();
  const btn = (id: string) => c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === id)!;
  const statusDe = (p: { corpo: unknown }) => ((p.corpo as { payload: Array<{ attribute_key: string; values: unknown[] }> }).payload.find((x) => x.attribute_key === 'status') ?? { values: [] }).values[0];
  assert.ok(c.posts.length > 0, 'as contagens dos outros botões saíram');
  assert.equal(c.posts.filter((p) => statusDe(p) === 'resolved').length, 0, 'nenhuma contagem das arquivadas');
  assert.equal(btn('arq').textContent, 'Arquivados', 'sem número');
  btn('arq').dispara('click');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['setConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchFilteredConversations']);
  const filtros = JSON.parse(JSON.stringify(c.despachos[0]![1])) as Array<{ attribute_key: string; values: Array<{ id: string }> }>;
  assert.deepEqual(filtros.map((f) => [f.attribute_key, f.values[0]!.id]), [['status', 'resolved']]);
  const busca = c.despachos[3]![1] as { queryData: { payload: Array<{ attribute_key: string; values: string[]; query_operator: string | null }> }; page: number };
  assert.deepEqual(JSON.parse(JSON.stringify(busca.queryData.payload)), [{ attribute_key: 'status', filter_operator: 'equal_to', values: ['resolved'], query_operator: null }]);
  assert.equal(busca.page, 1);
  assert.equal(btn('arq').getAttribute('aria-pressed'), 'true'); assert.equal(btn('tudo').getAttribute('aria-pressed'), 'false');
  assert.equal(c.posts.filter((p) => statusDe(p) === 'resolved').length, 0, 'o clique filtra pela loja, não conta');
  c.despachos.length = 0; btn('tudo').dispara('click');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['clearConversationFilters'], '«Tudo» tira o filtro: a lista volta às abertas');
  assert.equal(btn('arq').getAttribute('aria-pressed'), 'false');
});

// ── «Faltam dados» (14/12/2026): a regra vem de chatwoot-etapa-exige.ts, a mesma do cartão e do servidor ───────────────────────────────────────────────────
const { EXIGE_POR_ETAPA, MOTIVOS_SEM_LIGACOES } = await import('./chatwoot-etapa-exige.js');
type Ramo = Array<[string, string[], string?]>;
type LFaltam = LF & { ramosFaltamDados(tem: (k: string) => boolean, motivos?: string[]): Ramo[] };
const LFd = L as unknown as LFaltam;
const MOTIVOS_DA_CONTA = ['Não interagiu', 'Não deu continuidade', 'Clicou por engano', 'Sem interesse', 'Outra cidade', 'Informação para terceiro', 'Currículo', 'Fornecedor/propaganda', 'Caso enviado para a franquia', 'Não perturbar', 'Cancelamento de tratamento', 'Plano de saúde'];
const TODOS = new Set(Object.values(EXIGE_POR_ETAPA).flat());
const defsCom = (chaves: Iterable<string>, motivos: string[] = MOTIVOS_DA_CONTA): Defs => { const d: Defs = {}; for (const k of chaves) d[k] = k === 'motivo_nao_agendamento' ? { attribute_values: motivos } : {}; return d; };

test('FALTAM DADOS lógica: um ramo por etapa e campo exigido (etapa E campo vazio); campo que a conta não tem fica de fora', () => {
  const ramos = LFd.ramosFaltamDados((k) => TODOS.has(k) && k !== 'ligacoes', MOTIVOS_DA_CONTA);
  const simples = ramos.filter((r) => r.length === 2);
  const esperados = Object.entries(EXIGE_POR_ETAPA).flatMap(([e, ks]) => ks.filter((k) => k !== 'ligacoes').map((k) => `${e}|${k}`));
  assert.deepEqual(simples.map((r) => `${r[0]![1][0]}|${r[1]![0]}`).sort(), esperados.sort());
  for (const r of simples) { assert.equal(r[0]![0], 'etapa'); assert.equal(r[1]![2], 'is_not_present'); assert.deepEqual(r[1]![1], []); }
  assert.equal(ramos.length, simples.length, 'sem o campo «ligacoes» na conta, Perdido só pede o motivo');
  const semQualificacao = LFd.ramosFaltamDados((k) => TODOS.has(k) && k !== 'qualificacao' && k !== 'ligacoes', MOTIVOS_DA_CONTA);
  assert.ok(!semQualificacao.some((r) => r[1]![0] === 'qualificacao'), 'a conta sem «qualificacao» não exige para Esperando humano');
  assert.deepEqual(LFd.ramosFaltamDados(() => false, MOTIVOS_DA_CONTA), [], 'sem nenhum campo definido não há o que filtrar');
});

test('FALTAM DADOS lógica: Perdido pede as ligações SÓ nos motivos que não são exceção (um ramo por motivo que sobra: sem número e com número menor que 3)', () => {
  const ramos = LFd.ramosFaltamDados((k) => TODOS.has(k), MOTIVOS_DA_CONTA);
  const lig = ramos.filter((r) => r.some((c) => c[0] === 'ligacoes'));
  const motivosUsados = [...new Set(lig.map((r) => r.find((c) => c[0] === 'motivo_nao_agendamento')![1][0]))].sort();
  const sobram = MOTIVOS_DA_CONTA.filter((m) => !MOTIVOS_SEM_LIGACOES.includes(m)).sort();
  assert.deepEqual(motivosUsados, sobram, 'os 7 motivos de exceção nunca aparecem');
  assert.equal(lig.length, sobram.length * 2);
  for (const m of sobram) {
    const dele = lig.filter((r) => r.find((c) => c[0] === 'motivo_nao_agendamento')![1][0] === m);
    assert.deepEqual(dele.map((r) => r.at(-1)), [['ligacoes', [], 'is_not_present'], ['ligacoes', ['3'], 'is_less_than']]);
    assert.deepEqual(dele[0]![0], ['etapa', ['Perdido']]);
  }
  // sem a lista de motivos (definição sem opções) não dá para excluir exceção: um par de ramos só, sem o motivo
  const semLista = LFd.ramosFaltamDados((k) => TODOS.has(k), []).filter((r) => r.some((c) => c[0] === 'ligacoes'));
  assert.equal(semLista.length, 2); assert.ok(semLista.every((r) => r.length === 3 - 1));
});

test('FALTAM DADOS lógica: vários ramos viram «status E etapa E campo» ligados por OU, o status se repete em cada ramo e o último filtro fecha a cadeia', () => {
  const ramos = LFd.ramosFaltamDados((k) => TODOS.has(k), MOTIVOS_DA_CONTA);
  const c = L.consultaDe(ramos[0] as unknown as Array<[string, string[]]>, { ramos: ramos.slice(1) } as unknown as Array<[string, string[]]>).payload;
  assert.equal(c.filter((x) => x.attribute_key === 'status').length, ramos.length, 'um «aberta» por ramo');
  assert.equal(c.at(-1)!.query_operator, null);
  assert.equal(c.filter((x) => x.query_operator === 'OR').length, ramos.length - 1);
  assert.equal(c[0]!.attribute_key, 'status'); assert.equal(c[1]!.attribute_key, 'etapa'); assert.deepEqual(c[2], { attribute_key: ramos[0]![1]![0], filter_operator: 'is_not_present', values: [], query_operator: 'OR' });
  for (const x of c) assert.ok(x.query_operator === 'AND' || x.query_operator === 'OR' || x.query_operator === null);
  // a loja guarda o mesmo filtro (a lista pagina com ele)
  const t = L.filtrosDaTela(ramos[0] as unknown as Array<[string, string[]]>, { ramos: ramos.slice(1) } as unknown as Array<[string, string[]]>);
  assert.equal(t.length, c.length); assert.equal(t.at(-1)!.query_operator, null);
  assert.deepEqual(t.map((x) => x.query_operator), c.map((x) => x.query_operator === null ? null : String(x.query_operator).toLowerCase()));
  // «ou» como UMA lista (Esperando você) segue igual
  assert.deepEqual(L.consultaDe([['etapa', ['Esperando humano']]], [['labels', ['esperando-humano']]]).payload.map((x) => x.query_operator), ['AND', 'OR', 'AND', null]);
});

test('FALTAM DADOS DOM: com as definições lidas o botão conta e o clique filtra pela mesma consulta; o número só aparece quando maior que zero', async () => {
  const c = cena({ defs: defsCom(TODOS) }); c.rodar();
  const consultas = c.posts.map((p) => (p.corpo as { payload: Array<Record<string, unknown>> }).payload);
  const dele = consultas.filter((p) => p.some((x) => x.filter_operator === 'is_not_present'));
  assert.equal(dele.length, 1, 'uma consulta de contagem para o botão novo');
  assert.ok(dele[0]!.some((x) => x.attribute_key === 'ligacoes' && x.filter_operator === 'is_less_than'));
  await new Promise((r) => setImmediate(r));
  const botao = c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'falta')!;
  assert.equal(botao.textContent, 'Faltam dados 4', 'a contagem de mentira volta 4');
  assert.equal((botao as unknown as { title: string }).title, 'Está numa etapa, mas falta preencher algo que ela pede');
  botao.dispara('click');
  const busca = c.despachos.find((d) => d[0] === 'fetchFilteredConversations')![1] as { queryData: { payload: Array<Record<string, unknown>> } };
  assert.deepEqual(JSON.parse(JSON.stringify(busca.queryData.payload)), JSON.parse(JSON.stringify(dele[0])), 'o clique usa a MESMA consulta da contagem');
  const loja = JSON.parse(JSON.stringify(c.despachos.find((d) => d[0] === 'setConversationFilters')![1])) as Array<{ attribute_key: string; filter_operator: string; values: unknown; attribute_model: string }>;
  assert.ok(loja.some((x) => x.attribute_key === 'data_consulta' && x.filter_operator === 'is_not_present' && Array.isArray(x.values) && x.values.length === 0 && x.attribute_model === 'additional'));
  assert.equal(botao.getAttribute('aria-pressed'), 'true');
});

test('FALTAM DADOS DOM: sem as definições lidas o botão não consulta, pede a leitura (no máximo 1 por minuto) e o clique só avisa; quando elas chegam, conta de novo', async () => {
  const c = cena(); c.rodar();
  assert.equal(c.posts.filter((p) => JSON.stringify(p.corpo).includes('is_not_present')).length, 0, 'sem definições: nenhuma consulta do botão novo');
  assert.equal(c.leituras(), 1, 'pediu a leitura das definições');
  c.rodar(); c.rodar(); assert.equal(c.leituras(), 1, 'não pede de novo dentro de 1 minuto');
  const botao = c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'falta')!;
  botao.dispara('click');
  assert.equal(c.despachos.length, 0, 'não filtra nada (nem limpa o filtro que já estava)');
  assert.equal(c.avisos.length, 1); assert.match(c.avisos[0]!, /carregando/i);
  assert.equal(botao.getAttribute('aria-pressed'), 'false');
  // as definições chegaram: a próxima passada conta e o clique funciona
  await new Promise((r) => setImmediate(r)); // a rodada anterior termina
  (c.ctx as unknown as { defsCw: Defs }).defsCw = defsCom(TODOS);
  vm.runInContext('feContaEm = 0', c.ctx); c.rodar();
  assert.equal(c.posts.filter((p) => JSON.stringify(p.corpo).includes('is_not_present')).length, 1);
  botao.dispara('click'); assert.ok(c.despachos.some((d) => d[0] === 'fetchFilteredConversations'));
  await Promise.resolve();
});

test('FALTAM DADOS DOM: campo de MOEDA (valor_fechado) fica fora do pedido ao Chatwoot (ele responde 500), e o resto do filtro segue; a regra de entrada não muda', () => {
  const d = defsCom(TODOS); d.valor_fechado = { attribute_display_type: 'currency' };
  const c = cena({ defs: d }); c.rodar();
  const dele = c.posts.map((p) => (p.corpo as { payload: Array<Record<string, unknown>> }).payload).filter((p) => p.some((x) => x.filter_operator === 'is_not_present'));
  assert.equal(dele.length, 1);
  assert.ok(!dele[0]!.some((x) => x.attribute_key === 'valor_fechado'), 'sem ramo de moeda');
  assert.ok(dele[0]!.some((x) => x.attribute_key === 'programa' && x.filter_operator === 'is_not_present'), 'o outro campo de Fechou segue');
  assert.ok(dele[0]!.some((x) => x.attribute_key === 'data_consulta'));
});

test('NÃO LIDAS lógica: conta as conversas ABERTAS já carregadas com mensagem por ler (arquivada e sem não lidas ficam de fora); o título ganha «(N) » sem acumular e sem prefixo quando N = 0', () => {
  const Ln = L as unknown as LFN;
  assert.equal(Ln.naoLidasDe([{ unread_count: 3, status: 'open' }, { unread_count: 1 }, { unread_count: 0, status: 'open' }, { unread_count: 5, status: 'resolved' }, null]), 2);
  assert.equal(Ln.naoLidasDe(undefined), 0);
  assert.equal(Ln.tituloComN('Conversas | Clínica Teste', 3), '(3) Conversas | Clínica Teste');
  assert.equal(Ln.tituloComN('(3) Conversas | Clínica Teste', 5), '(5) Conversas | Clínica Teste', 'troca o prefixo, não acumula');
  assert.equal(Ln.tituloComN('(5) Conversas | Clínica Teste', 0), 'Conversas | Clínica Teste');
  assert.equal(Ln.tituloComN('Conversas (2) | Clínica Teste', 0), 'Conversas (2) | Clínica Teste', 'só o prefixo do começo');
  assert.equal(Ln.tituloComN(undefined, 2), '(2) ');
  // «Não lidas» é o 2º chip (logo depois de «Tudo»), local: não tem consulta ao servidor
  const nl = L.FE_CHIPS[1]!;
  assert.equal(nl.id, 'nl'); assert.equal(nl.nome, 'Não lidas');
  assert.equal((L as unknown as { qDoChip(c: unknown): unknown }).qDoChip(nl), null, 'sem consulta: não conta no servidor');
});

test('NÃO LIDAS DOM: o botão vem logo depois de «Tudo» com o número; o clique liga (aria-pressed + marca no <html>), o 2º clique volta a «Tudo»; outro chip desliga; nenhuma consulta nem filtro nativo é feito por ele', () => {
  const conversas = [{ unread_count: 3, status: 'open' }, { unread_count: 2, status: 'open' }, { unread_count: 0, status: 'open' }];
  const c = cena({ conversas }); c.rodar();
  const bs = () => c.barra()!.querySelectorAll('button[data-id]');
  const btn = (id: string) => bs().find((b) => b.getAttribute('data-id') === id)!;
  assert.deepEqual(bs().slice(0, 3).map((b) => b.getAttribute('data-id')), ['tudo', 'nl', 'esp']);
  assert.equal(btn('nl').textContent, 'Não lidas 2');
  assert.equal(btn('nl').title, 'Só as conversas com mensagem por ler');
  assert.equal(btn('nl').getAttribute('aria-pressed'), 'false');
  assert.equal(c.ctx.document.documentElement.hasAttribute('data-fe-nl-on'), false);
  c.despachos.length = 0;
  btn('nl').dispara('click');
  assert.equal(btn('nl').getAttribute('aria-pressed'), 'true'); assert.equal(btn('tudo').getAttribute('aria-pressed'), 'false');
  assert.equal(c.ctx.document.documentElement.hasAttribute('data-fe-nl-on'), true, 'o CSS esconde as linhas sem bolinha');
  assert.deepEqual(c.despachos, [], 'sem filtro nativo nem busca: a escolha é só local');
  // as passadas seguintes NÃO desfazem a escolha (a loja não tem filtro aplicado, e isso é o esperado aqui)
  c.rodar(); c.rodar();
  assert.equal(btn('nl').getAttribute('aria-pressed'), 'true');
  // o 2º clique volta a «Tudo»
  btn('nl').dispara('click');
  assert.equal(btn('nl').getAttribute('aria-pressed'), 'false'); assert.equal(btn('tudo').getAttribute('aria-pressed'), 'true');
  assert.equal(c.ctx.document.documentElement.hasAttribute('data-fe-nl-on'), false);
  // ligada e depois outro chip: a marca sai e o filtro do chip vale
  btn('nl').dispara('click'); c.despachos.length = 0;
  btn('ag').dispara('click');
  assert.equal(c.ctx.document.documentElement.hasAttribute('data-fe-nl-on'), false);
  assert.equal(btn('nl').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['setConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchFilteredConversations']);
  // com um filtro de etapa ligado, «Não lidas» tira o filtro nativo antes (as duas escolhas não se misturam)
  c.despachos.length = 0; btn('nl').dispara('click');
  assert.deepEqual(c.despachos.map((d) => d[0]), ['clearConversationFilters']);
  assert.equal(c.ctx.document.documentElement.hasAttribute('data-fe-nl-on'), true);
});

test('NÃO LIDAS DOM: o número do botão e o «(N) » do título seguem a loja, sem acumular; zero tira o prefixo; ao voltar a «Atual» o título e a marca saem', () => {
  const conversas: Array<{ unread_count: number; status: string }> = [{ unread_count: 3, status: 'open' }];
  const c = cena({ conversas, titulo: 'Conversas | Clínica Teste' }); c.rodar();
  const doc = c.ctx.document as { title: string; documentElement: { hasAttribute(a: string): boolean } };
  const nl = () => c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'nl')!;
  assert.equal(doc.title, '(1) Conversas | Clínica Teste');
  c.rodar(); c.rodar(); assert.equal(doc.title, '(1) Conversas | Clínica Teste', 'passadas repetidas não acumulam');
  conversas.push({ unread_count: 4, status: 'open' }, { unread_count: 9, status: 'resolved' }); c.rodar();
  assert.equal(doc.title, '(2) Conversas | Clínica Teste'); assert.equal(nl().textContent, 'Não lidas 2');
  // o Chatwoot troca o título ao mudar de tela: o prefixo entra no título novo
  doc.title = 'Contatos | Clínica Teste'; c.rodar();
  assert.equal(doc.title, '(2) Contatos | Clínica Teste');
  conversas.length = 0; c.rodar();
  assert.equal(doc.title, 'Contatos | Clínica Teste', 'zero não lidas: sem prefixo'); assert.equal(nl().textContent, 'Não lidas');
  // volta a «Atual» (visualWap falso) com «Não lidas» ligada: some o prefixo e a marca
  conversas.push({ unread_count: 1, status: 'open' }); c.rodar();
  nl().dispara('click'); assert.equal(doc.title, '(1) Contatos | Clínica Teste'); assert.equal(doc.documentElement.hasAttribute('data-fe-nl-on'), true);
  c.despachos.length = 0;
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.rodar();
  assert.equal(doc.title, 'Contatos | Clínica Teste'); assert.equal(doc.documentElement.hasAttribute('data-fe-nl-on'), false);
  assert.deepEqual(c.despachos, [], 'escolha local: não há filtro nativo a limpar');
});

test('NÃO LIDAS CSS: só com a escolha ligada, e esconde a linha SEM a bolinha nativa de não lidas (span.bg-n-teal-9); tudo sob o escopo da aparência', () => {
  const regra = CSS_FILTROS.split('\n').find((l) => l.includes('[data-fe-nl-on]'))!;
  assert.ok(regra.startsWith('html[data-dd-wap][data-dd-wa][data-fe-nl-on] .conversations-list .conversation:not(.active):not(:has(span.bg-n-teal-9)){'), 'a conversa ABERTA (.active) não some: o Chatwoot zera as não lidas ao abri-la');
  assert.ok(regra.includes('display:none!important'));
  // a lista do Chatwoot é virtualizada e acaba num marcador «carregar mais» (div.h-6.w-full): com as linhas escondidas ele ficaria à vista e puxaria página atrás de página
  const marcador = CSS_FILTROS.split('\n').find((l) => l.includes('.conversations-list > div.h-6.w-full'))!;
  assert.ok(marcador && marcador.startsWith('html[data-dd-wap][data-dd-wa][data-fe-nl-on] .conversations-list > div.h-6.w-full{') && marcador.includes('display:none!important'), 'o marcador some só com «Não lidas» ligada');
});

test('NÃO LIDAS DOM: com um filtro de etapa ligado a loja só tem as conversas dele: o número do botão e o «(N)» do título guardam o último valor da lista sem filtro (não mudam a cada chip)', () => {
  const conversas: Array<{ unread_count: number; status: string }> = [{ unread_count: 3, status: 'open' }, { unread_count: 1, status: 'open' }, { unread_count: 2, status: 'open' }];
  const c = cena({ conversas, titulo: 'Conversas | Clínica Teste' }); c.rodar();
  const doc = c.ctx.document as { title: string };
  const btn = (id: string) => c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === id)!;
  assert.equal(doc.title, '(3) Conversas | Clínica Teste');
  btn('ag').dispara('click');
  conversas.splice(1); // o filtro de etapa trouxe só 1 conversa, com não lidas
  c.rodar(); c.rodar();
  assert.equal(doc.title, '(3) Conversas | Clínica Teste', 'com o filtro ligado o título não vira «(1)»');
  assert.equal(btn('nl').textContent, 'Não lidas 3');
  btn('tudo').dispara('click'); // voltou a «Tudo» (a loja recarrega a lista sem filtro)
  conversas.length = 0; conversas.push({ unread_count: 4, status: 'open' }, { unread_count: 5, status: 'open' }); c.rodar();
  assert.equal(doc.title, '(2) Conversas | Clínica Teste', 'sem filtro volta a seguir a loja');
});

test('FILTROS nomes: o chip «Esperando atendimento» e o menu «Etapas» mostram o nome de exibição; a CONSULTA segue pelo valor gravado («Esperando humano», «Fechou»)', () => {
  const LL = L as unknown as { rotuloDoValor(c: string, v: string): string; rotuloDaEscolha(ch: string): string; rotuloChip(c: Chip, ativo: string, n: number): string };
  const esp = L.FE_CHIPS.find((c) => c.id === 'esp')!;
  assert.equal(esp.nome, 'Esperando atendimento');
  assert.deepEqual(esp.q, [['etapa', ['Esperando humano']]], 'o valor consultado não mudou');
  assert.equal(LL.rotuloDoValor('etapa', 'Fechou'), 'Fechou o tratamento'); assert.equal(LL.rotuloDoValor('etapa', 'Esperando humano'), 'Esperando atendimento'); assert.equal(LL.rotuloDoValor('etapa', 'Perdido'), 'Perdido');
  assert.equal(LL.rotuloDoValor('situacao_consulta', 'Agendado'), 'Agendado', 'só o campo «etapa» ganha nome de exibição');
  assert.equal(LL.rotuloDaEscolha('etapa:Fechou'), 'Fechou o tratamento');
  const menu = L.FE_CHIPS.find((c) => c.menu)!;
  assert.equal(LL.rotuloChip(menu, 'etapa:Fechou', 0), 'Fechou o tratamento ▾');
  assert.equal(L.consultaDe([['etapa', ['Fechou']]]).payload[1]!.values instanceof Array, true); assert.deepEqual(L.consultaDe([['etapa', ['Fechou']]]).payload[1]!.values, ['Fechou']);
});

test('FILTROS DOM «Mais ▾»: Faltam dados, Etapas e Arquivados ficam atrás do botão (a fileira cabe sem rolar de lado); abre e fecha; escolher um deles mostra o nome no botão', async () => {
  const c = cena(); c.rodar();
  const b = c.barra()!, chips = () => b.querySelectorAll('button[data-id]');
  const sec = chips().filter((x) => x.hasAttribute('data-fe-sec')).map((x) => x.getAttribute('data-id'));
  assert.deepEqual(sec, ['falta', 'etapa', 'arq']);
  assert.ok(b.hasAttribute('data-fe-grupos'));
  const mais = () => b.querySelectorAll('button[data-fe-mais]');
  assert.equal(mais().length, 1, 'um só «Mais»'); c.rodar(); c.rodar(); assert.equal(mais().length, 1, 'nunca duplica');
  assert.equal(mais()[0]!.textContent.replace(/\s+/g, ' ').trim(), 'Mais ▾');
  assert.equal(mais()[0]!.getAttribute('aria-expanded'), 'false'); assert.equal(b.hasAttribute('data-fe-aberto'), false);
  mais()[0]!.dispara('click'); assert.ok(b.hasAttribute('data-fe-aberto'), 'abre a 2ª linha'); assert.equal(mais()[0]!.getAttribute('aria-expanded'), 'true');
  mais()[0]!.dispara('click'); assert.equal(b.hasAttribute('data-fe-aberto'), false, 'fecha');
  // escolher «Arquivados» (de dentro do «Mais») fecha a 2ª linha e o botão passa a dizer o nome dele
  mais()[0]!.dispara('click'); chips().find((x) => x.getAttribute('data-id') === 'arq')!.dispara('click');
  assert.equal(b.hasAttribute('data-fe-aberto'), false); assert.equal(mais()[0]!.textContent.replace(/\s+/g, ' ').trim(), 'Arquivados ▾'); assert.equal(mais()[0]!.getAttribute('aria-pressed'), 'true');
  // voltar para «Tudo» limpa o nome do botão
  chips().find((x) => x.getAttribute('data-id') === 'tudo')!.dispara('click'); assert.equal(mais()[0]!.textContent.replace(/\s+/g, ' ').trim(), 'Mais ▾'); assert.equal(mais()[0]!.getAttribute('aria-pressed'), 'false');
  // o CSS: a fileira quebra em linhas (sem barra de rolagem lateral) e esconde os de dentro enquanto fechado
  assert.match(CSS_FILTROS, /\[data-fe-barra\]\[data-fe-grupos\]\{flex-wrap:wrap!important;overflow:visible!important/);
  assert.match(CSS_FILTROS, /\[data-fe-barra\]\[data-fe-grupos\]:not\(\[data-fe-aberto\]\) > \[data-fe-sec\]\{display:none!important\}/);
  await Promise.resolve();
});

test('FILTROS DOM «Mais ▾»: mostra a contagem de «Faltam dados» (que ficaria escondida atrás dele), some quando outro filtro de dentro vale, e o title diz o número', async () => {
  const c = cena(); c.rodar();
  const b = c.barra()!, mais = () => b.querySelectorAll('button[data-fe-mais]')[0]!, limpo = () => mais().textContent.replace(/\s+/g, ' ').trim();
  vm.runInContext('feConta.falta = 4', c.ctx); vm.runInContext('fePintar()', c.ctx);
  assert.equal(limpo(), 'Mais 4 ▾'); assert.match(mais().title, /Faltam dados \(4\)/);
  vm.runInContext('feConta.falta = 0', c.ctx); vm.runInContext('fePintar()', c.ctx); assert.equal(limpo(), 'Mais ▾'); assert.doesNotMatch(mais().title, /\(\d+\)/);
  vm.runInContext('feConta.falta = 4', c.ctx); vm.runInContext('fePintar()', c.ctx);
  b.querySelectorAll('button[data-id]').find((x) => x.getAttribute('data-id') === 'arq')!.dispara('click'); assert.equal(limpo(), 'Arquivados ▾', 'outro filtro de dentro valendo: o nome dele, sem a conta de «Faltam dados»');
  await Promise.resolve();
});


// ── «ESPERANDO ATENDIMENTO» além do que a Sofia passou (21/12/2026): quem escreveu e está há 5 min ou mais sem resposta de ninguém ──
type Esp = { esperaDe(c: unknown, agora: number): number; idsEsperando(l: unknown, agora: number): number[]; ouComEspera(ou: unknown, ids: number[] | null): unknown; FE_ESPERA_MIN: number };
const E = L as unknown as Esp;
const AGORA_S = 1_800_000_000;
const conv = (id: number, o: Record<string, unknown> = {}) => ({ id, status: 'open', waiting_since: AGORA_S - 900, labels: [], meta: { sender: { identifier: '5511999990000', additional_attributes: {} } }, last_non_activity_message: { message_type: 0, private: false, content: 'Posso levar meu irmão?' }, ...o });

test('ESPERANDO lógica: conta quem está há 5 min ou mais sem resposta; antes disso (a Sofia respondendo naquele segundo) a conversa NÃO entra', () => {
  assert.equal(E.FE_ESPERA_MIN, 300);
  assert.equal(E.esperaDe(conv(1, { waiting_since: AGORA_S - 299 }), AGORA_S), 0, 'com 4 min 59 s ainda é a Sofia respondendo');
  assert.equal(E.esperaDe(conv(1, { waiting_since: AGORA_S - 300 }), AGORA_S), 300, 'com 5 min entra');
  assert.equal(E.esperaDe(conv(1, { waiting_since: AGORA_S - 86400 * 11 }), AGORA_S), 86400 * 11, 'e continua entrando dias depois: a secretária precisa ver');
  assert.equal(E.esperaDe(conv(1, { waiting_since: null }), AGORA_S), 0, 'sem waiting_since (alguém respondeu): fora');
  assert.equal(E.esperaDe(conv(1, { waiting_since: 0 }), AGORA_S), 0);
  assert.equal(E.esperaDe(null, AGORA_S), 0);
});

test('ESPERANDO lógica: arquivada, contato interno, grupo e conversa cuja última fala é nossa ficam de fora; aviso automático e nota privada não contam como resposta', () => {
  assert.equal(E.esperaDe(conv(1, { status: 'resolved' }), AGORA_S), 0, 'arquivada');
  assert.equal(E.esperaDe(conv(1, { status: 'pending' }), AGORA_S), 0, 'só as abertas');
  assert.equal(E.esperaDe(conv(1, { labels: ['interno'] }), AGORA_S), 0, 'contato interno');
  assert.equal(E.esperaDe(conv(1, { meta: { sender: { identifier: '120363000000000000@g.us' } } }), AGORA_S), 0, 'grupo pelo identificador');
  assert.equal(E.esperaDe(conv(1, { meta: { sender: { identifier: '1', additional_attributes: { type: 'group' } } } }), AGORA_S), 0, 'grupo pelo tipo');
  assert.equal(E.esperaDe(conv(1, { last_non_activity_message: { message_type: 1, private: false, content: 'Oi! Posso ajudar?' } }), AGORA_S), 0, 'a Sofia ou a equipe já respondeu (mesmo se o waiting_since ficou)');
  assert.equal(E.esperaDe(conv(1, { last_non_activity_message: { message_type: 3, private: false, content: 'modelo' } }), AGORA_S), 0, 'modelo enviado conta como resposta');
  assert.ok(E.esperaDe(conv(1, { last_non_activity_message: { message_type: 1, private: false, content: 'Recebemos sua mensagem! Já vamos atender.' } }), AGORA_S) > 0, 'só o aviso automático «Recebemos sua mensagem» não tira o paciente da espera');
  assert.ok(E.esperaDe(conv(1, { last_non_activity_message: { message_type: 1, private: true, content: 'nota da equipe' } }), AGORA_S) > 0, 'nota privada não é resposta ao paciente');
  assert.ok(E.esperaDe(conv(1, { last_non_activity_message: undefined }), AGORA_S) > 0, 'sem a última mensagem na lista vale o waiting_since');
});

test('ESPERANDO lógica: etiqueta sofia-atendendo segura a conversa por mais 5 min (10 min no total) para não piscar; passou disso, a Sofia travou e a equipe precisa ver', () => {
  assert.equal(E.esperaDe(conv(1, { labels: ['sofia-atendendo'], waiting_since: AGORA_S - 599 }), AGORA_S), 0);
  assert.equal(E.esperaDe(conv(1, { labels: ['sofia-atendendo'], waiting_since: AGORA_S - 600 }), AGORA_S), 600);
  assert.ok(E.esperaDe(conv(1, { labels: ['quente'], waiting_since: AGORA_S - 301 }), AGORA_S) > 0, 'outra etiqueta não segura');
});

test('ESPERANDO lógica: os números saem do mais antigo para o mais novo, sem repetir, no máximo 200; lista estranha não quebra', () => {
  const l = [conv(3, { waiting_since: AGORA_S - 400 }), conv(1, { waiting_since: AGORA_S - 9000 }), conv(3, { waiting_since: AGORA_S - 400 }), conv(2, { waiting_since: AGORA_S - 5000 }), conv(9, { waiting_since: AGORA_S - 10 }), conv(8, { status: 'resolved' })];
  assert.deepEqual(E.idsEsperando(l, AGORA_S), [1, 2, 3]);
  assert.deepEqual(E.idsEsperando(null, AGORA_S), []); assert.deepEqual(E.idsEsperando('x', AGORA_S), []); assert.deepEqual(E.idsEsperando([], AGORA_S), []);
  const muitas = Array.from({ length: 300 }, (_, i) => conv(i + 1, { waiting_since: AGORA_S - 1000 - i }));
  assert.equal(E.idsEsperando(muitas, AGORA_S).length, 200);
});

test('ESPERANDO lógica: o «ou» do chip ganha o ramo «número da conversa»; sem números fica como estava; a consulta repete o status em cada ramo e a tela guarda o mesmo filtro', () => {
  const ou = [['labels', ['esperando-humano']]];
  assert.deepEqual(E.ouComEspera(ou, []), ou); assert.deepEqual(E.ouComEspera(ou, null), ou); assert.equal(E.ouComEspera(null, []), null);
  assert.deepEqual(E.ouComEspera(ou, [7, 8]), { ramos: [ou, [['display_id', [7, 8]]]] });
  assert.deepEqual(E.ouComEspera({ ramos: [ou] }, [7]), { ramos: [ou, [['display_id', [7]]]] });
  const esp = L.FE_CHIPS.find((c) => c.id === 'esp')! as Chip & { espera?: boolean };
  assert.equal(esp.espera, true); assert.match(esp.dica!, /5 minutos sem resposta/);
  const q = esp.q!, o2 = E.ouComEspera(esp.ou, [7, 8]) as { ramos: Array<[string, string[]]>[] };
  const c = L.consultaDe(q, o2 as never).payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels', 'status', 'display_id']);
  assert.deepEqual(c.map((x) => x.query_operator), ['AND', 'OR', 'AND', 'OR', 'AND', null]);
  assert.deepEqual(c[5]!.values, [7, 8]); assert.equal(c[5]!.filter_operator, 'equal_to');
  const t = L.filtrosDaTela(q, o2 as never);
  assert.deepEqual(t.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels', 'status', 'display_id']);
  assert.equal(t[5]!.attribute_model, 'standard', 'número da conversa é atributo padrão do Chatwoot, não personalizado');
  assert.deepEqual(t[5]!.values, [{ id: 7, name: '7' }, { id: 8, name: '8' }]);
  assert.equal(t[5]!.query_operator, null);
});

const chipEsp = (c: ReturnType<typeof cena>) => c.barra()!.querySelectorAll('button[data-id]').find((b) => b.getAttribute('data-id') === 'esp')!;

test('ESPERANDO DOM: o clique lê a lista aberta pela espera (só leitura), e a lista do chip traz quem a Sofia passou MAIS quem espera há 5 min ou mais; a Sofia respondendo agora fica de fora', async () => {
  const agora = Math.floor(Date.now() / 1000);
  const c = cena({ paginas: [[conv(11, { waiting_since: agora - 4000 }), conv(12, { waiting_since: agora - 30 }), conv(13, { waiting_since: agora - 500, labels: ['sofia-atendendo'] }), conv(14, { waiting_since: agora - 700, last_non_activity_message: { message_type: 1, private: false, content: 'Oi!' } }), conv(15, { waiting_since: agora - 2000 })]] });
  c.rodar(); await tick();
  chipEsp(c).dispara('click'); await tick();
  assert.ok(c.gets.length >= 1, 'leu a lista'); const g = c.gets[c.gets.length - 1]!;
  assert.match(g.url, /\/api\/v1\/accounts\/1\/conversations$/); assert.deepEqual({ ...g.params, page: 1 }, { status: 'open', assignee_type: 'all', sort_by: 'waiting_since_desc', page: 1 });
  const busca = c.despachos.filter((d) => d[0] === 'fetchFilteredConversations').pop()![1] as { queryData: { payload: Array<{ attribute_key: string; values: unknown }> } };
  const p = JSON.parse(JSON.stringify(busca.queryData.payload)) as Array<{ attribute_key: string; values: unknown }>;
  assert.deepEqual(p.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'labels', 'status', 'display_id']);
  assert.deepEqual(JSON.parse(JSON.stringify(p[5]!.values)), [11, 15], '11 e 15 esperam; 12 é a Sofia respondendo agora, 13 está com a Sofia atendendo, 14 já foi respondida');
});

test('ESPERANDO DOM: a contagem do botão refaz só o «Esperando atendimento» depois de ler a lista, com os números no filtro', async () => {
  const agora = Math.floor(Date.now() / 1000);
  const c = cena({ paginas: [[conv(21, { waiting_since: agora - 3000 })]] });
  c.rodar(); await tick(); await tick();
  const espPosts = c.posts.map((p) => (p.corpo as { payload: Array<{ attribute_key: string; values: unknown }> }).payload).filter((pl) => pl.some((x) => x.attribute_key === 'labels'));
  assert.equal(espPosts.length, 2, 'a 1ª contagem (sem números, a lista ainda não voltou) e a refeita com os números');
  assert.deepEqual(JSON.parse(JSON.stringify(espPosts[0]!.map((x) => x.attribute_key))), ['status', 'etapa', 'status', 'labels']);
  assert.deepEqual(JSON.parse(JSON.stringify(espPosts[1]!.map((x) => x.attribute_key))), ['status', 'etapa', 'status', 'labels', 'status', 'display_id']);
  assert.deepEqual(JSON.parse(JSON.stringify(espPosts[1]![5]!.values)), [21]);
  const antes = c.gets.length; c.rodar(); await tick(); assert.equal(c.gets.length, antes, 'a lista é guardada por 90 s: outra passada não lê de novo');
});

test('ESPERANDO DOM: se a lista não carrega, o chip segue com o que a Sofia passou (nunca fica sem funcionar) e tenta de novo depois', async () => {
  const c = cena({ listaFalha: true });
  c.rodar(); await tick();
  chipEsp(c).dispara('click'); await tick();
  const busca = c.despachos.filter((d) => d[0] === 'fetchFilteredConversations').pop()![1] as { queryData: { payload: Array<{ attribute_key: string }> } };
  assert.deepEqual(JSON.parse(JSON.stringify(busca.queryData.payload)).map((x: { attribute_key: string }) => x.attribute_key), ['status', 'etapa', 'status', 'labels'], 'só etapa OU etiqueta, como antes');
});

test('ESPERANDO DOM: lê mais páginas só enquanto a página vem cheia e a última dela ainda espera (quem não espera vem no fim); para na página curta, no fim dos que esperam e no teto de 8', async () => {
  const agora = Math.floor(Date.now() / 1000);
  const cheia = (ini: number, ws: number | null) => Array.from({ length: 25 }, (_, i) => conv(ini + i, { waiting_since: ws === null ? null : agora - ws + i }));
  const a = cena({ paginas: [cheia(100, 2000), cheia(200, 9000), [conv(300, { waiting_since: agora - 90000 })]] });
  a.rodar(); await tick(); chipEsp(a).dispara('click'); await tick();
  assert.deepEqual(a.gets.slice(-3).map((g) => Number(g.params.page)), [1, 2, 3], '3 páginas: as duas cheias e a curta');
  // a 2ª página já termina em quem NÃO espera (waiting_since vazio, que a lista põe no fim): não pede a 3ª
  const b = cena({ paginas: [cheia(100, 9000), [...cheia(200, 9000).slice(0, 24), conv(999, { waiting_since: null })], cheia(300, 9000)] });
  b.rodar(); await tick(); chipEsp(b).dispara('click'); await tick();
  assert.deepEqual(b.gets.slice(-2).map((g) => Number(g.params.page)), [1, 2]);
  assert.ok(!b.gets.some((g) => Number(g.params.page) === 3));
  // todas cheias e esperando: no teto de 8 páginas (ficam as 200 que esperam há MENOS tempo)
  const todas = Array.from({ length: 12 }, (_, k) => cheia(1000 * (k + 1), 90000 + k * 1000));
  const d = cena({ paginas: todas }); d.rodar(); await tick(); chipEsp(d).dispara('click'); await tick();
  assert.equal(Math.max(...d.gets.map((g) => Number(g.params.page))), 8, 'no máximo 8 páginas por leitura');
  const busca = d.despachos.filter((x) => x[0] === 'fetchFilteredConversations').pop()![1] as { queryData: { payload: Array<{ attribute_key: string; values: unknown }> } };
  const ids = JSON.parse(JSON.stringify(busca.queryData.payload.find((x) => x.attribute_key === 'display_id')!.values)) as number[];
  assert.equal(ids.length, 200); assert.ok(ids.includes(1000) && !ids.includes(9000), 'as páginas lidas (1ª a 8ª) entram; a 9ª em diante não');
});

test('ESPERANDO JS: a lista é só LIDA (GET), com a sessão da própria pessoa; nenhuma gravação, nenhum ouvinte novo, nenhum timer', () => {
  const j = GLUE_FILTROS_JS;
  assert.ok(/ax\.get\('\/api\/v1\/accounts\/' \+ conta \+ '\/conversations'/.test(j));
  assert.ok(!/\.(put|patch|delete)\(/.test(j));
  assert.ok(!/setInterval|setTimeout\(/.test(j.slice(j.indexOf('function feEsperaFim'), j.indexOf('function feContarChips'))), 'a leitura não cria timer');
});
