/**
 * «Modo WhatsApp» (CHATWOOT_MODO_WHATSAPP_CONTAS): desligado (padrão) o `menu.js` sai BYTE A BYTE igual ao de antes; ligado o bloco entra no fim, independente, parseia,
 * só liga na conta da lista, só mexe em CSS/atributo e na gaveta do contato (uma vez), e o CSS inteiro fica escopado em `html[data-dd-wa]`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { CSS_APARENCIA_WA } from './chatwoot-aparencia-wa.js';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_LOTE3 } = await import('./chatwoot-aparencia-lote3.js');
const { CSS_MIDIA } = await import('./chatwoot-aparencia-midia.js');
const { CSS_PC } = await import('./chatwoot-aparencia-pc.js');
const { CSS_TEMA } = await import('./chatwoot-aparencia-tema.js');
const { CSS_PESQUISA } = await import('./chatwoot-aparencia-pesquisa.js');
const { CSS_APERFEICOAR, logicaAperfeicoarJs } = await import('./chatwoot-aparencia-aperfeicoar.js');
const { CSS_FILTROS, logicaFiltrosJs } = await import('./chatwoot-aparencia-filtros.js');
const { CSS_MENU_ETAPAS, ETAPAS_GRUPOS, ETAPAS_VALORES } = await import('./chatwoot-etapas-molde.js');
const { CSS_ANIMA, logicaAnimaJs } = await import('./chatwoot-aparencia-anima.js');
const { CSS_NOTAS, logicaNotasJs } = await import('./chatwoot-aparencia-notas.js');
const { CSS_RESP, logicaRespJs } = await import('./chatwoot-aparencia-resp.js');
const { CSS_PACOTE2, logicaPacote2Js } = await import('./chatwoot-aparencia-pacote2.js');
const { CSS_MOTIVO_FALHA, logicaMotivoFalhaJs } = await import('./chatwoot-motivo-falha.js');
const { CSS_VENDA } = await import('./chatwoot-aparencia-venda.js');
const { CSS_RESTOS } = await import('./chatwoot-aparencia-restos.js');

const { modoWhatsappJs, caixasSemEnvio, modoWhatsappContas, modoWhatsappLigado, CSS_MODO_WHATSAPP, cssDoModoComSeletor } = await import('./chatwoot-modo-whatsapp.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { seloSofiaJs } = await import('./chatwoot-selo-sofia.js');

const CHAVE = 'CHATWOOT_MODO_WHATSAPP_CONTAS';
const DOMINIOS = { 'x.exemplo.test': 5 };
const BARRA = 'aside:has(~main)';
const ITEM = 'aside:has(~main) nav>ul>li>a';

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const salvo = process.env[CHAVE];
  try {
    if (valor === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = valor;
    return fn();
  } finally {
    if (salvo === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = salvo;
  }
}

test('a lista de contas: só inteiros positivos, únicos e em ordem; lixo, vazio e «0» não ligam nada', () => {
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '7, 1,7,abc,,0,-3,1.5,  12 ' }), [1, 7, 12]);
  for (const v of [undefined, '', ' ', '0', 'true', '*', 'todas', ',,', 'a,b']) {
    assert.deepEqual(modoWhatsappContas(v === undefined ? {} : { [CHAVE]: v }), [], `com ${JSON.stringify(v)}`);
    assert.equal(modoWhatsappLigado(v === undefined ? {} : { [CHAVE]: v }), false);
    assert.equal(modoWhatsappJs(v === undefined ? {} : { [CHAVE]: v }), '');
  }
  assert.equal(modoWhatsappLigado({ [CHAVE]: '3' }), true);
});

test('a chave aceita «2,1» (rollout: conta 2 primeiro, a 1 depois): liga as duas e deixa a conta 3 de fora', () => {
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '2,1' }), [1, 2]);
  assert.deepEqual(modoWhatsappContas({ [CHAVE]: '2' }), [2]);
  const js = modoWhatsappJs({ [CHAVE]: '2,1' });
  for (const [conta, liga] of [[2, true], [1, true], [3, false]] as const) {
    const n = navegador({ path: `/app/accounts/${conta}/conversations/1` });
    rodar(js, n);
    assert.equal(n.attrs.has('data-dd-wa'), liga, `conta ${conta}`);
  }
});

test('menu azul-marinho do DASHBOARD_SCRIPTS (classe `dark` na própria <aside>, mesmo no tema claro): as VARIÁVEIS do trilho são refeitas nela (ícone, realce, anel da bolinha), sem depender de seletor de fora', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa] aside:has(~main).dark{'));
  assert.ok(regra, 'regra das variáveis na aside.dark');
  for (const v of ['--dd-wa-trilho:#0B122B', '--dd-wa-texto:#fff', '--dd-wa-texto2:rgba(255,255,255,.74)', '--dd-wa-hover:rgba(255,255,255,.1)']) assert.ok(regra!.includes(v), v);
  // o ícone, o realce e o anel da bolinha vermelha usam essas variáveis (nenhuma cor fixa clara/escura do trilho comum)
  assert.ok(CSS_MODO_WHATSAPP.includes('nav a svg,html[data-dd-wa] aside:has(~main) nav a [class*="i-lucide"]{color:var(--dd-wa-texto2)}'));
  assert.ok(CSS_MODO_WHATSAPP.includes('box-shadow:0 0 0 2px var(--dd-wa-trilho)'), 'o anel da bolinha acompanha o fundo do menu');
  assert.ok(!/aside:has\(~main\)\.dark nav/.test(CSS_MODO_WHATSAPP), 'sem regra de ícone solta para .dark');
});

test('trilho fechado: a setinha «v» do «Hoje» (button[data-hoje-seta] do menu.js) some, senão o ícone sai do centro; com o painel aberto pelo ☰ ela volta', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n');
  const regra = linhas.find((l) => l.includes('nav [data-hoje-seta]{display:none}'));
  assert.ok(regra, 'regra que esconde a seta');
  assert.ok(regra!.startsWith('html[data-dd-wa]:not([data-dd-wa-menu]) aside:has(~main) nav [data-hoje-seta]'), 'só no trilho FECHADO (sem o ☰ aberto) e só na barra principal');
  assert.ok(!linhas.some((l) => l.startsWith('html[data-dd-wa][data-dd-wa-menu]') && l.includes('data-hoje-seta')), 'o painel aberto não esconde a seta');
});

test('abrir/fechar o ☰ não mexe a LISTA: a transição da barra não anima margem nem flex-basis (o flex-basis troca na hora e a margem de -160 px animada fazia a lista pular)', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa] aside:has(~main){width:64px'));
  assert.ok(regra, 'regra base da barra');
  const tr = /transition:([^;}]*)/.exec(regra!)?.[1] ?? '';
  assert.ok(tr.includes('width'), 'segue animando a largura');
  assert.ok(!/\bmargin\b/.test(tr), 'sem margem animada (a lista pulava 225 px e voltava)');
  assert.ok(!/flex-basis/.test(tr), 'sem flex-basis animado (a borda ficaria 160 ms em 224 e o menu.js leria a margem errada)');
});

test('cabeçalho da lista: o círculo de 40 px é SÓ dos botões do cabeçalho, nunca dos balões «Filtrar conversas» e «Ordenar» que abrem dentro dele (opções cortadas «Res»/«Per»)', () => {
  const L = 'html[data-dd-wa] .conversations-list-wrap>div:first-child';
  assert.ok(!CSS_MODO_WHATSAPP.includes(`${L} button`), 'nenhum `button` solto (descendente) no cabeçalho: ele pegava os botões dos balões');
  assert.ok(!CSS_MODO_WHATSAPP.includes(`${L} h1`), 'o título também só pelo caminho do próprio cabeçalho');
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('border-radius:9999px') && l.includes(`${L}>div>button`));
  assert.ok(regra, 'regra do círculo nos botões do cabeçalho');
  const seletores = regra!.slice(0, regra!.indexOf('{')).split(',');
  assert.deepEqual(seletores, [`${L}>div>button`, `${L}>div>div>button`], 'filho do grupo (recolher/limpar) e do div.relative (filtro/ordenar); o balão fica em div.absolute, um nível abaixo');
});

test('SEM a chave o menu.js sai BYTE A BYTE igual ao que sai sem o módulo; COM a chave o bloco entra no FIM, dentro do seu try, e o resto é o mesmo', () => {
  const sem = comChave(undefined, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  for (const v of ['', ' ', '0', 'abc']) assert.equal(comChave(v, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS)), sem, `com ${JSON.stringify(v)} nada muda`);
  const com = comChave('5,9', () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  const bloco = `;try{\n${modoWhatsappJs({ [CHAVE]: '5,9' }, 'https://agente.exemplo.test')}\n}catch(e){}\n`;
  assert.ok(com.endsWith(bloco), 'o bloco é o último, no próprio try/catch');
  assert.equal(com.slice(0, com.length - bloco.length), sem, 'tirando o bloco, volta ao menu.js de sempre');
  assert.doesNotThrow(() => new Function(com), 'o arquivo inteiro parseia (erro de sintaxe derrubaria menu, assistente, guia e selo)');
  assert.ok(com.includes(seloSofiaJs().slice(0, 80)), 'o selo da Sofia segue no arquivo');
});

// separa seletores por vírgula SÓ fora de parênteses (`:is(a,b)` e `:has(a,b)` têm vírgula por dentro)
const separarSeletores = (s: string): string[] => {
  const r: string[] = []; let d = 0, ini = 0;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '(') d++; else if (c === ')') d--; else if (c === ',' && d === 0) { r.push(s.slice(ini, i)); ini = i + 1; } }
  r.push(s.slice(ini)); return r;
};

test('o CSS: toda regra é escopada em html[data-dd-wa] (sem o atributo nada muda), sem imagem/URL/fonte externa, sem marca de terceiros', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter(Boolean);
  assert.ok(linhas.length > 20);
  for (const l of linhas) {
    if (l.startsWith('@media') || l.startsWith('@container') || l === '}') continue;
    const seletores = separarSeletores(l.slice(0, l.indexOf('{')));
    for (const s of seletores) assert.ok(s.trim().startsWith('html[data-dd-wa]'), `regra fora do escopo: ${s}`);
  }
  // o único `url(` é o ícone «list-checks» do botão Tarefas, EMBUTIDO (data:image/svg+xml): sem endereço, sem rede. O `xmlns` do SVG é um nome, não uma requisição
  const semIcone = CSS_MODO_WHATSAPP.replace(/url\("data:image\/svg\+xml;utf8,[^")]*"\)/g, '');
  assert.ok(!/url\(|@import|@font-face|https?:\/\//i.test(semIcone), 'nada externo');
  // ÚNICA exceção de cor: a bolinha do contador do «Responder» usa #25d366 por pedido expresso da Suzanne (07/12, prévia aprovada); o resto segue sem a paleta da marca
  // o texto «Abra esta conversa no WhatsApp Business para ler.» é o nome do aplicativo da clínica, dito ao usuário (não é marca do modo)
  assert.ok(!/whatsapp|clinicpro|#25D366|#128C7E|#075E54/i.test(CSS_MODO_WHATSAPP.replace(/data-dd-wa/g, '').replace('Abra esta conversa no WhatsApp Business para ler.', '').replace('background:#25d366;color:#fff', '')), 'sem o nome nem as cores da marca; só a paleta medida (tokens.json)');
  assert.ok(!/@font-face|font-display/i.test(CSS_MODO_WHATSAPP), 'a fonte deles não é baixada nem servida: só a pilha em texto');
  assert.ok(CSS_MODO_WHATSAPP.includes('--dd-wa-fonte:"Helvetica Neue",Helvetica,Arial,sans-serif'), 'a pilha de fontes de sistema');
  assert.ok(!/roboto/i.test(CSS_MODO_WHATSAPP), 'decisão do João: sem Roboto na pilha');
  // o Chatwoot põe a classe `dark` no <body> (não no <html>): o escuro tem de olhar o body
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] body.dark,html[data-dd-wa][data-wap-escuro] body{'), 'tema escuro pelo body.dark');
  assert.ok(!/html\[data-dd-wa\]\.dark/.test(CSS_MODO_WHATSAPP), 'nada de html.dark (nunca liga)');
  // só a barra principal vira trilho: toda regra que cita <aside> o faz por `aside:has(~main)` (Captain, automações e painéis laterais também são <aside>)
  for (const l of CSS_MODO_WHATSAPP.split('\n')) for (const m of l.matchAll(/aside(?!:has\(~main\))/g)) assert.fail(`aside solto na regra: ${l.slice(0, 120)}`);
  assert.ok(CSS_MODO_WHATSAPP.includes('aside:has(~main)'));
  // o trilho de ícones só vale em tela de computador; no celular (360 px) vale o menu do próprio Chatwoot
  const aposMedia = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.indexOf('@media (min-width:768px){'), CSS_MODO_WHATSAPP.indexOf('}\n@media (min-width:1300px)'));
  assert.ok(aposMedia.includes('aside:has(~main){width:64px!important'), 'o trilho está dentro do @media de 768 px');
  const fora = CSS_MODO_WHATSAPP.replace(aposMedia, '');
  assert.ok(!fora.includes('aside:has(~main){width:64px'), 'o trilho não vaza para o celular');
});

// ── o JavaScript, executado num navegador de mentira ────────────────────────────────────────────────────────────────────────────
type Despacho = { acao: string; dados: unknown };
type Msg = { id: number; created_at: number; message_type: number; private?: boolean; status?: string | number; source_id?: string | null; content?: string; sender?: { type: string }; content_attributes?: Record<string, unknown>; attachments?: unknown[] };
class No {
  attrs = new Map<string, string>();
  filhos: No[] = [];
  hidden = false;
  style: Record<string, string> = {};
  textContent = '';
  escutas: Record<string, Array<(e?: unknown) => void>> = {};
  clicks = 0;
  focos = 0;
  disabled = false;
  children: No[] = [];
  parentNode: No | null = null;
  nextElementSibling: { tagName: string } | null = null;
  get nextSibling(): No | null { const i = this.parentNode ? this.parentNode.filhos.indexOf(this) : -1; return i >= 0 ? this.parentNode!.filhos[i + 1] ?? null : null; }
  constructor(public tag = 'div', public props: Record<string, unknown> = {}) {}
  focus() { this.focos++; }
  getBoundingClientRect() { return { right: 64, top: 200, height: 40 }; }
  insertBefore(e: No, ref: No | null) { const ant = e.parentNode; if (ant) { const k = ant.filhos.indexOf(e); if (k >= 0) ant.filhos.splice(k, 1); } /* tira ANTES de achar o índice do ref: se o nó já estava aqui, os índices andam */ const i = ref ? this.filhos.indexOf(ref) : -1; e.parentNode = this; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); return e; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: No) { this.filhos.push(e); e.parentNode = this; return e; }
  get firstChild() { return this.filhos[0] ?? null; }
  get firstElementChild() { return this.filhos[0] ?? null; }
  get lastChild() { return this.filhos[this.filhos.length - 1] ?? null; }
  get childNodes() { return this.filhos; }
  removeChild(e: No) { const k = this.filhos.indexOf(e); if (k >= 0) this.filhos.splice(k, 1); e.parentNode = null; return e; }
  getClientRects() { return [1]; }
  closest(sel: string): No | null { return (this.props['closest:' + sel] as No | undefined) ?? null; }
  addEventListener(t: string, f: (e?: unknown) => void) { (this.escutas[t] ??= []).push(f); }
  click() { this.clicks++; (this.escutas.click ?? []).forEach((f) => f()); }
  querySelector(sel: string): No | null { return (this.props[sel] as No | undefined) ?? null; }
  // a aparência «WhatsApp Web»: classes, irmão seguinte e um buscador mínimo de seletores (tag.classe[atributo], vírgula = «ou», espaço/«>» = descendente)
  className = '';
  offsetParent: unknown = {};
  tem(c: string): boolean { return String(this.className).split(/\s+/).includes(c); }
  casa(composto: string): boolean {
    const m = /^([a-z0-9]*)((?:\.[\w-]+)*)((?:\[[\w-]+(?:[$^]?="[^"]*")?\])*)$/.exec(composto); if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    for (const c of (m[2] ?? '').split('.').filter(Boolean)) if (!this.tem(c)) return false;
    for (const a of (m[3] ?? '').matchAll(/\[([\w-]+)(?:([$^]?)="([^"]*)")?\]/g)) {
      const v = this.getAttribute(a[1]!); if (v === null) return false;
      if (a[3] !== undefined && (a[2] === '$' ? !v.endsWith(a[3]) : a[2] === '^' ? !v.startsWith(a[3]) : v !== a[3])) return false;
    }
    return true;
  }
  descendentes(): No[] { return this.filhos.flatMap((f) => [f, ...f.descendentes()]); }
  acharTodos(sel: string): No[] {
    const achados = new Set<No>();
    for (const alt of sel.split(',')) {
      const partes = alt.trim().split(/\s*>\s*|\s+/).filter(Boolean); if (!partes.length) continue;
      const busca = (no: No, i: number) => { for (const f of no.descendentes()) if (f.casa(partes[i]!)) { if (i === partes.length - 1) achados.add(f); else busca(f, i + 1); } };
      busca(this, 0);
    }
    return [...achados];
  }
}
// um nó com buscador de verdade (só a aparência «WhatsApp Web» usa; o resto dos testes segue com o `props` de sempre)
class NoDom extends No {
  get classList() { return { contains: (c: string) => this.tem(c) }; }
  get nextSibling(): No | null { const p = this.parentNode; if (!p) return null; return p.filhos[p.filhos.indexOf(this) + 1] ?? null; }
  override querySelector(sel: string): No | null { return this.acharTodos(sel)[0] ?? null; }
  querySelectorAll(sel: string): No[] { return this.acharTodos(sel); }
  override closest(sel: string): No | null {
    const combinado = this.props['closest:' + sel] as No | undefined; if (combinado) return combinado;
    const alts = sel.split(',').map((x) => x.trim());
    for (let n: No | null = this; n; n = n.parentNode) if (alts.some((a) => n!.casa(a))) return n;
    return null;
  }
}
function navegador(opts: {
  replyDesc?: No[]; viaBotoes?: No[]; path: string; search?: string; abertaNoChatwoot?: boolean; semStore?: boolean; storage?: Record<string, string>; top?: boolean;
  mensagens?: Msg[]; caixaTopo?: number; ap?: { ids?: Record<string, NoDom>; menu?: NoDom[]; lista?: NoDom; bolhas?: NoDom[]; wrap?: NoDom; nativa?: NoDom; raf?: Array<() => void>; raiz?: NoDom; achar?: Record<string, NoDom>; folhas?: Array<{ cssRules: Array<{ selectorText?: string; style: string[] }> }>; cores?: Record<string, string> }; pastasCw?: Array<{ id: number; name: string; query?: unknown }>; layout?: string; uiExtra?: Record<string, unknown>; semUi?: boolean; semUsuario?: boolean; botaoEnviar?: string; painel?: { scrollHeight: number; scrollTop: number; clientHeight: number }; larguraTela?: number; area?: boolean; aba?: boolean; atributos?: Record<string, unknown>; fetch?: (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<unknown>; cookie?: string; timers?: boolean; larguraConversa?: number; aviso?: { modo: string; tit?: string; sub?: string; feedback?: boolean }; cabecalho?: boolean; caixa?: { texto?: string; privada?: boolean; semEditor?: boolean }; todas?: unknown[]; spans?: Array<{ texto: string; cartao: string }>; nomeContato?: string; waiting_since?: number; listaAberta?: boolean; janelaAberta?: boolean; balaoAberto?: boolean; barra?: boolean; itens?: No[]; foco?: unknown; papel?: string; caixas?: Array<{ id: number; name: string; channel_type: string }>;
}) {
  const attrs = new Map<string, string>();
  const estilos: Array<{ textContent: string; attrs: Map<string, string> }> = [];
  const despachos: Despacho[] = [];
  const storage = { ...(opts.storage ?? {}) };
  const intervalos: Array<() => void> = [];
  // o servidor do Chatwoot 4.19.1 TROCA o ui_settings inteiro (sem merge): esta store de mentira faz o mesmo, para o teste pegar quem manda objeto parcial
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const estado: { ui: Record<string, any> } = { ui: opts.semUi ? {} : { is_contact_sidebar_open: opts.abertaNoChatwoot ?? false, ...(opts.layout ? { conversation_display_type: opts.layout } : {}), ...(opts.uiExtra ?? {}) } };
  const usuario: { id?: number } = opts.semUsuario ? {} : { id: 1 };
  const chat: { inbox_id?: number; id: number; messages: Msg[]; custom_attributes?: Record<string, unknown>; meta?: { sender: { name: string } }; waiting_since?: number; status?: string } = { id: 3, ...(opts.caixas?.length ? { inbox_id: opts.caixas[0]!.id } : {}), messages: opts.mensagens ?? [], ...(opts.atributos ? { custom_attributes: opts.atributos } : {}), ...(opts.nomeContato ? { meta: { sender: { name: opts.nomeContato } } } : {}), ...(opts.waiting_since ? { waiting_since: opts.waiting_since } : {}) };
  const store = {
    getters: {
      get getUISettings() { return estado.ui; },
      get getCurrentUser() { return usuario; },
      get getCurrentRole() { return opts.papel ?? 'administrator'; },
      getSelectedChat: opts.mensagens ? chat : null,
      'inboxes/getInboxes': opts.caixas ?? [],
      ...(opts.pastasCw ? { 'customViews/getConversationCustomViews': opts.pastasCw } : {}),
      get getAllConversations() { return opts.todas ?? []; },
    },
    dispatch: (acao: string, dados: { uiSettings: Record<string, unknown> }) => {
      despachos.push({ acao, dados });
      if (acao === 'updateUISettings') estado.ui = { ...dados.uiSettings };
    },
  };
  const location = { pathname: opts.path, search: opts.search ?? '', origin: 'https://atendimento.exemplo.test' };
  const rotas: string[] = []; // as rotas que o JS pediu ao roteador do Chatwoot ($router.push)
  const vars = new Map<string, string>(); // as variáveis CSS que o JS grava no <html> (--dd-wa-ferr-*)
  const html = {
    style: { setProperty: (k: string, v: string) => void vars.set(k, v), getPropertyValue: (k: string) => vars.get(k) ?? '', removeProperty: (k: string) => void vars.delete(k) },
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    hasAttribute: (k: string) => attrs.has(k),
    removeAttribute: (k: string) => void attrs.delete(k),
    appendChild: (e: { textContent: string; attrs: Map<string, string>; parentNode?: unknown }) => { e.parentNode = { removeChild: (x: unknown) => { const k = estilos.indexOf(x as never); if (k >= 0) estilos.splice(k, 1); } }; estilos.push(e); },
  };
  // uma <div class="message-bubble-container"> por mensagem, com seu <time>
  const containers = (opts.mensagens ?? []).map((m) => {
    const c = new No('div'); c.setAttribute('data-message-id', String(m.id)); Object.assign(c, { id: 'message' + m.id });
    c.props['time'] = new No('time'); c.props['[data-bubble-name]'] = new No('div'); return c;
  });
  const painel = opts.painel ? Object.assign(new No('ul'), { ...opts.painel, getBoundingClientRect: () => ({ right: 900, bottom: 560 }), scrollTo: (o: { top: number }) => { painelScrollTo.push(o.top); } }) : null;
  const painelScrollTo: number[] = [];
  const body = new No('body');
  // a área das mensagens (1440 px de janela): canto de cima em (97, 1040)
  const abaNo = opts.aba ? Object.assign(new No('a'), { getBoundingClientRect: () => ({ left: 1100, top: 100, right: 1200, bottom: 134, width: 100, height: 34 }) }) : null; // o link «Tarefas»
  const varsWrap = new Map<string, string>(); // variáveis CSS que o JS grava na coluna da conversa (--dd-wa-cab-reserva)
  const wrapNo = opts.larguraConversa ? Object.assign(new No('div'), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, width: opts.larguraConversa, height: 800 }), style: { setProperty: (k: string, v: string) => void varsWrap.set(k, v), getPropertyValue: (k: string) => varsWrap.get(k) ?? '', removeProperty: (k: string) => void varsWrap.delete(k) } as unknown as Record<string, string> }) : null;
  const resolverNo = opts.larguraConversa ? Object.assign(new No('div'), { getBoundingClientRect: () => ({ left: 1199, top: 16, right: 1350, bottom: 48, width: 151, height: 32 }) }) : null;
  const timers: Array<{ fn: () => void; ms: number; ativo: boolean }> = [];
  // a faixa da Sofia (chatwoot-botao-pausar) como o JS dela a monta: data-dd-pausar=modo, com título e frase de ajuda
  const avisoNo = opts.aviso ? (() => {
    const b = new No('div'); b.setAttribute('data-dd-pausar', opts.aviso!.modo);
    b.props['.dd-tit'] = Object.assign(new No('span'), { textContent: opts.aviso!.tit ?? '' });
    if (opts.aviso!.sub) b.props['.dd-sub'] = Object.assign(new No('span'), { textContent: opts.aviso!.sub });
    if (opts.aviso!.feedback) b.props['.dd-sub.dd-ok,.dd-sub.dd-erro,.dd-sub.dd-fixa'] = new No('span');
    return b;
  })() : null;
  const linhaNo = opts.cabecalho ? new No('div') : null; // a linha «#47 • WhatsApp oficial…» do cabeçalho
  const editorNo = opts.caixa && !opts.caixa.semEditor ? Object.assign(new No('div'), { innerText: opts.caixa.texto ?? '' }) : null;
  const execucoes: Array<{ cmd: string; texto: string }> = [];
  const spansNo = (opts.spans ?? []).map((x) => { const cartao = Object.assign(new No('div'), { innerText: x.cartao }); return Object.assign(new No('span'), { textContent: x.texto, props: { 'closest:div.relative.flex.items-start': cartao } as Record<string, unknown> }); });
  const areaNo = opts.area ? Object.assign(new No('div'), { getBoundingClientRect: () => ({ left: 100, top: 97, right: 1040, bottom: 897, width: 940, height: 800 }) }) : null;
  let barraNo: No | null = opts.barra ? new No('aside') : null; // a barra do Chatwoot (o ☰ vira o 1º filho dela)
  const enviar = opts.botaoEnviar ? Object.assign(new No('button'), { textContent: opts.botaoEnviar }) : null;
  const escutasDoc: Record<string, Array<(e: unknown) => void>> = {};
  const document = {
    documentElement: html,
    head: html,
    body,
    cookie: opts.cookie ?? '',
    execCommand: (cmd: string, _ui: boolean, texto: string) => { execucoes.push({ cmd, texto }); if (editorNo) (editorNo as unknown as { innerText: string }).innerText = texto; return true; },
    createTextNode: (t: string) => Object.assign(new No('#text'), { textContent: t }),
    createElement: (tag: string) => {
      if (tag === 'style') { const e = { textContent: '', attrs: new Map<string, string>(), setAttribute(k: string, v: string) { e.attrs.set(k, v); } }; return e; }
      return opts.ap ? new NoDom(tag) : new No(tag);
    },
    createElementNS: (_ns: string, tag: string) => new NoDom(tag),
    querySelector: (sel: string) => {
      if (opts.ap) {
        if (sel === '.conversations-list-wrap') return opts.ap.lista ?? null;
        if (sel === 'aside a[href*="search"]') return opts.ap.nativa ?? null;
        if (sel === '[data-wap-busca]') return opts.ap.lista?.querySelector('[data-wap-busca]') ?? null;
        if (sel === '[data-wap-nav]') return body.filhos.find((x) => x.hasAttribute('data-wap-nav')) ?? null;
        if (sel === '.conversation-details-wrap' && opts.ap.wrap) return opts.ap.wrap;
        if (opts.ap.achar?.[sel]) return opts.ap.achar[sel]!;
        if (opts.ap.raiz) { const r = opts.ap.raiz.querySelector(sel); if (r) return r; }
      }
      if (sel.startsWith('style[')) return estilos[0] ?? null;
      if (sel === '.conversation-panel') return painel;
      if (sel === '.conversation-details-wrap>div.h-full.min-h-0') return areaNo;
      if (sel === '.conversation-details-wrap>div.border-b.h-10 li:not(:first-child) a') return abaNo;
      if (sel === '.conversation-details-wrap') return wrapNo;
      if (sel === '.conversation-details-wrap .actions--container') return resolverNo;
      if (sel === '.conversation-details-wrap>[data-dd-pausar]') return avisoNo;
      if (sel === '[data-dd-passo]') return avisoNo?.filhos.find((f) => f.hasAttribute('data-dd-passo')) ?? null;
      if (sel === '.conversation-details-wrap .conversation--header--actions') return linhaNo;
      if (sel === '[data-dd-wa-consulta]') return linhaNo?.filhos.find((f) => f.hasAttribute('data-dd-wa-consulta')) ?? null;
      if (sel === '.reply-box .ProseMirror[contenteditable="true"]' || sel === '.reply-box .ProseMirror') return editorNo;
      if (sel === '.reply-box.is-private, .reply-box--private') return opts.caixa?.privada ? new No('div') : null;
      if (sel === '.reply-box') return opts.caixaTopo != null ? Object.assign(new No('div'), { getBoundingClientRect: () => ({ left: 0, top: opts.caixaTopo, right: 390, bottom: 900, width: 390, height: 900 - opts.caixaTopo! }) }) : null;
      if (sel === BARRA) return barraNo;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (opts.ap) {
        const todos = [...(opts.ap.lista ? [opts.ap.lista, ...opts.ap.lista.descendentes()] : []), ...(opts.ap.wrap ? [opts.ap.wrap, ...opts.ap.wrap.descendentes()] : []), ...(opts.ap.bolhas ?? []).flatMap((b) => [b, ...b.descendentes()]), ...(opts.ap.menu ?? []).flatMap((u) => [u, ...u.descendentes()])];
        if (sel === 'ul.n-dropdown-body') return opts.ap.menu ?? [];
        if (sel === 'ul.conversation-panel > .message-bubble-container') return opts.ap.bolhas ?? [];
        if (sel === '[data-wap-busca]') return todos.filter((x) => x.hasAttribute('data-wap-busca'));
        if (sel === '[data-wap-menu]') return todos.filter((x) => x.hasAttribute('data-wap-menu'));
        if (sel === '[data-wap-menu],[data-wap-instalar]') return todos.filter((x) => x.hasAttribute('data-wap-menu') || x.hasAttribute('data-wap-instalar'));
        if (sel === '[data-wap-cab],[data-wap-rabo],[data-wap-inicio]') return todos.filter((x) => x.hasAttribute('data-wap-cab') || x.hasAttribute('data-wap-rabo') || x.hasAttribute('data-wap-inicio'));
        if (/^\[[\w-]+\]$/.test(sel) && sel !== '[data-wap-busca]' && sel !== '[data-wap-menu]') { const a = sel.slice(1, -1); const r = todos.filter((x) => x.hasAttribute(a)); if (r.length) return r; }
        if (sel === '[data-wap-canais],[data-wap-nav],[data-wap-claro]') return [...(opts.ap.raiz?.acharTodos('[data-wap-canais]') ?? []), ...body.filhos.filter((x) => x.hasAttribute('data-wap-nav')), ...estilos.filter((e) => e.attrs.has('data-wap-claro'))];
        if (sel === '[data-wap-bt],[data-wap-ct]') return [...(opts.ap.raiz?.acharTodos('[data-wap-bt]') ?? []), ...(opts.ap.raiz?.acharTodos('[data-wap-ct]') ?? [])];
        if (opts.ap.raiz && sel !== '.conversation-panel') { const r = opts.ap.raiz.acharTodos(sel); if (r.length) return r; }
      }
      if (sel === '[data-dd-wa-sit-pilula]') return linhaNo?.filhos.filter((f) => f.hasAttribute('data-dd-wa-sit-pilula')) ?? [];
      if (sel === '.message-bubble-container[data-message-id]') return containers;
      if (sel.startsWith('[role="listbox"],[role="dialog"],[role="menu"],[aria-modal="true"],dialog[open]')) {
        const vis = { getClientRects: () => [1], closest: () => null };
        // o balão «Nova conversa» só é achado se o seletor de verdade o procurar (assim o teste pega o código que esquece o SOBRE)
        return [...(opts.janelaAberta ? [vis] : []), ...(opts.balaoAberto && sel.includes('[data-popover-content]') ? [vis] : [])];
      }
      if (sel === '[role="listbox"]') return opts.listaAberta ? [{ getClientRects: () => [1] }] : [{ getClientRects: () => [] }];
      if (sel === '.conversations-list div.ml-auto.leading-4.text-xxs > span') return spansNo;
      if (sel === '[data-dd-esp]') return spansNo.filter((x) => x.hasAttribute('data-dd-esp'));
      if (sel === '[data-dd-passo-on]') return avisoNo && avisoNo.hasAttribute('data-dd-passo-on') ? [avisoNo] : [];
      if (sel === '[data-dd-auto]') return containers.filter((c) => c.hasAttribute('data-dd-auto'));
      if (sel === '[data-wap-rx-oculta]') return containers.filter((c) => c.hasAttribute('data-wap-rx-oculta'));
      if (sel === '.reply-box *') return opts.replyDesc ?? [];
      if (sel === '[data-popover-content] button') return opts.viaBotoes ?? []; // a lista «Via» do balão «Nova conversa»
      if (sel === '[data-dd-via-oculta]') return (opts.viaBotoes ?? []).filter((e) => e.hasAttribute('data-dd-via-oculta'));
      if (sel === '.reply-box button[type="submit"]') return enviar ? [enviar] : [];
      if (sel === ITEM) return opts.itens ?? [];
      if (sel === '[data-dd-wa-nome]') return (opts.itens ?? []).filter((e) => e.hasAttribute('data-dd-wa-nome'));
      if (sel === '[data-dd-dia],[data-dd-hora],[data-dd-enviar],[data-dd-m]') return [...containers, ...containers.map((c) => c.props['time'] as No), ...(enviar ? [enviar] : [])].filter((e) => e.hasAttribute('data-dd-dia') || e.hasAttribute('data-dd-hora') || e.hasAttribute('data-dd-enviar') || e.hasAttribute('data-dd-m'));
      return [];
    },
    getElementById: (id: string) => (id === 'app' && !opts.semStore ? { __vue_app__: { config: { globalProperties: { $store: store, $router: { push: (c: string) => void rotas.push(c) } } } } } : (opts.ap?.ids ? (opts.ap.ids[id] ?? null) : (containers.find((c) => (c as unknown as { id: string }).id === id) ?? null))),
    styleSheets: opts.ap?.folhas ?? [],
    addEventListener: (t: string, f: (e: unknown) => void) => void (escutasDoc[t] ??= []).push(f),
    activeElement: opts.foco ?? null,
  };
  const window: Record<string, unknown> = { innerWidth: 1440, innerHeight: 900, matchMedia: (q: string) => ({ matches: q.includes('1280') ? (opts.larguraTela ?? 1366) >= 1280 : q.includes('768') ? (opts.larguraTela ?? 1366) >= 768 : false }) };
  window.top = opts.top === false ? {} : window;
  const intl = { n: 0 };
  const IntlContado = {
    DateTimeFormat: function (...a: ConstructorParameters<typeof Intl.DateTimeFormat>) { intl.n++; return new Intl.DateTimeFormat(...a); },
    RelativeTimeFormat: function (...a: ConstructorParameters<typeof Intl.RelativeTimeFormat>) { intl.n++; return new Intl.RelativeTimeFormat(...a); },
  };
  const ctx = {
    Intl: IntlContado,
    window,
    document,
    location,
    localStorage: {
      getItem: (k: string) => storage[k] ?? null,
      setItem: (k: string, v: string) => void (storage[k] = v),
      removeItem: (k: string) => void delete storage[k],
    },
    setInterval: (fn: () => void) => void intervalos.push(fn),
    getComputedStyle: () => ({ getPropertyValue: (n: string) => opts.ap?.cores?.[n] ?? '' }),
    ...(opts.ap?.raf ? { requestAnimationFrame: (fn: () => void) => void opts.ap!.raf!.push(fn) } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    ...(opts.timers ? { setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms, ativo: true }); return timers.length; }, clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1]!.ativo = false; } } : {}),
  };
  // teclado: devolve o que o evento fez
  const apertar = (e: Record<string, unknown>) => {
    const r = { prevenido: false, parou: false, propagou: true };
    const ev = { isComposing: false, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...e, preventDefault: () => { r.prevenido = true; }, stopImmediatePropagation: () => { r.parou = true; }, stopPropagation: () => { r.propagou = false; } };
    (escutasDoc.keydown ?? []).forEach((f) => f(ev));
    return r;
  };
  const disparar = (tipo: string, ev: Record<string, unknown>) => void (escutasDoc[tipo] ?? []).forEach((f) => f(ev));
  return { rotas, timers, vars, varsWrap, faixa: avisoNo, linhaNo, editorNo, execucoes, spansNo, get barraNo() { return barraNo; }, trocarBarra: () => { barraNo = new No('aside'); return barraNo; }, tirarBarra: () => { barraNo = null; }, disparar, enviar, intl, ctx, attrs, estilos, despachos, storage, intervalos, location, get ui() { return estado.ui; }, containers, painel, painelScrollTo, body, apertar, chat, escutasDoc };
}
function rodar(codigo: string, n: ReturnType<typeof navegador>) {
  vm.runInNewContext(codigo, n.ctx);
}
const JS = modoWhatsappJs({ [CHAVE]: '4,9' });
// o pacote 2a (prévia, início, linha, extras, consulta) tem as regras dele em chatwoot-aparencia-pacote2a.test.ts: as contas de «só lê / escutas / ouvintes» abaixo valem para o resto do modo
const JS_SEM_P2 = JS.split(logicaPacote2Js()).join('');
const passar = (n: ReturnType<typeof navegador>) => n.intervalos.forEach((f) => f());
// desde 11/12/2026 o visual «WhatsApp Web» vale para todos (João: «novo para todos, sem volta»): a única tela sem ele é a do tema escuro do próprio Chatwoot (body.dark)
const semVisual = (n: { body: unknown }) => {
  const b = n.body as { className: string; classList: unknown };
  b.className = 'dark';
  b.classList = { contains: (x: string) => String(b.className).split(' ').includes(x) };
};

test('conta da lista: liga (atributo no <html> + um <style>); conta fora da lista e página sem conta: nada', () => {
  const dentro = navegador({ path: '/app/accounts/9/conversations/1' });
  rodar(JS, dentro);
  assert.equal(dentro.attrs.get('data-dd-wa'), '1');
  assert.equal(dentro.estilos.length, 1);
  assert.equal(dentro.estilos[0]!.textContent, CSS_MODO_WHATSAPP + '\n' + CSS_APARENCIA_WA + '\n' + CSS_LOTE3 + '\n' + CSS_MIDIA + '\n' + CSS_PC + '\n' + CSS_TEMA + '\n' + CSS_PESQUISA + '\n' + CSS_APERFEICOAR + '\n' + CSS_FILTROS + '\n' + CSS_ANIMA + '\n' + CSS_NOTAS + '\n' + CSS_RESP + '\n' + CSS_MENU_ETAPAS + '\n' + CSS_PACOTE2 + '\n' + CSS_VENDA + '\n' + CSS_RESTOS + '\n' + CSS_MOTIVO_FALHA, 'o <style> é o do modo + o da aparência + o do lote 3 + o da mídia + o da varredura do computador + o do tema escuro + o da pesquisa + o do pacote 2 + o da arrumação para a venda + o dos restos do sistema antigo + o do motivo da falha (inertes sem data-dd-wap)');

  const fora = navegador({ path: '/app/accounts/5/conversations/1' }); // 5 não está em «4,9» (nem 49/94: o id é comparado inteiro)
  rodar(JS, fora);
  assert.equal(fora.attrs.has('data-dd-wa'), false);
  assert.equal(fora.estilos.length, 0, 'nem o <style> entra em conta fora da lista');

  const semConta = navegador({ path: '/funil/tarefas' });
  rodar(JS, semConta);
  assert.equal(semConta.attrs.has('data-dd-wa'), false);

  const parecida = navegador({ path: '/app/accounts/49/dashboard' });
  rodar(JS, parecida);
  assert.equal(parecida.attrs.has('data-dd-wa'), false, '49 não é 4');
});

test('trocar de conta na mesma aba liga e desliga (a checagem roda a cada segundo)', () => {
  const n = navegador({ path: '/app/accounts/4/dashboard' });
  rodar(JS, n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
  n.location.pathname = '/app/accounts/5/dashboard';
  passar(n);
  assert.equal(n.attrs.has('data-dd-wa'), false, 'saiu da lista: volta ao Chatwoot de sempre');
  n.location.pathname = '/app/accounts/9/dashboard';
  passar(n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
});

test('?modo=padrao sai do modo neste navegador (e fica guardado); ?modo=whatsapp volta', () => {
  const n = navegador({ path: '/app/accounts/4/dashboard', search: '?modo=padrao' });
  rodar(JS, n);
  assert.equal(n.attrs.has('data-dd-wa'), false);
  assert.equal(n.storage['dd:modo-whatsapp'], 'off');
  n.location.search = '';
  passar(n);
  assert.equal(n.attrs.has('data-dd-wa'), false, 'continua fora na tela seguinte');
  n.location.search = '?x=1&modo=whatsapp';
  passar(n);
  assert.equal(n.attrs.get('data-dd-wa'), '1');
  assert.equal(n.storage['dd:modo-whatsapp'], undefined);
  // quem já tinha saído antes continua fora
  const antes = navegador({ path: '/app/accounts/4/dashboard', storage: { 'dd:modo-whatsapp': 'off' } });
  rodar(JS, antes);
  assert.equal(antes.attrs.has('data-dd-wa'), false);
});

test('a gaveta do contato começa FECHADA: se o Chatwoot lembrava «aberta», fecha UMA vez pela ação dele; depois respeita a pessoa', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/1', abertaNoChatwoot: true });
  rodar(JS, n);
  // JSON: os objetos nascem dentro do vm (outro «realm»), o deepStrictEqual os acharia diferentes
  assert.equal(JSON.stringify(n.despachos), JSON.stringify([{ acao: 'updateUISettings', dados: { uiSettings: { is_contact_sidebar_open: false } } }]));
  // a pessoa abre pelo ícone: as próximas passadas NÃO fecham de novo
  n.ui.is_contact_sidebar_open = true;
  passar(n);
  passar(n);
  assert.equal(n.despachos.length, 1);
  assert.equal(n.ui.is_contact_sidebar_open, true);
});

test('gaveta já fechada: não grava nada; Chatwoot sem estado: não faz nada e não quebra; conta fora da lista: nunca mexe', () => {
  const fechada = navegador({ path: '/app/accounts/4/dashboard', abertaNoChatwoot: false });
  rodar(JS, fechada);
  assert.equal(fechada.despachos.length, 0);

  const semEstado = navegador({ path: '/app/accounts/4/dashboard', semStore: true });
  assert.doesNotThrow(() => rodar(JS, semEstado));
  assert.equal(semEstado.attrs.get('data-dd-wa'), '1', 'o visual entra mesmo sem o estado');
  assert.equal(semEstado.despachos.length, 0);

  const fora = navegador({ path: '/app/accounts/5/dashboard', abertaNoChatwoot: true });
  rodar(JS, fora);
  assert.equal(fora.despachos.length, 0, 'conta fora da lista: a gaveta fica como o Chatwoot lembrava');
});

test('só roda na janela de cima (não dentro de iframe) e só uma vez por página', () => {
  const iframe = navegador({ path: '/app/accounts/4/dashboard', top: false });
  rodar(JS, iframe);
  assert.equal(iframe.attrs.has('data-dd-wa'), false);
  assert.equal(iframe.intervalos.length, 0);
  assert.equal(Object.keys(iframe.escutasDoc).length, 0, 'nem escuta de teclado dentro de iframe');
  const n = navegador({ path: '/app/accounts/4/dashboard' });
  rodar(JS, n);
  rodar(JS, n);
  assert.equal(n.intervalos.length, 1, 'a segunda execução na mesma página não duplica a checagem');
  // desde 11/12 o visual vale para todos: os atalhos do pacote 2a (chatwoot-aparencia-extras.ts) também escutam o teclado, uma vez só
  assert.equal(n.escutasDoc.keydown?.length, 3, 'teclado: o da nota/janela de tarefas, o de sempre e o dos atalhos');
});

// ── separador por dia e hora HH:MM ──────────────────────────────────────────────────────────────────────────────────────────────
const meioDia = (diasAtras: number) => { const d = new Date(); d.setDate(d.getDate() - diasAtras); d.setHours(12, 5, 0, 0); return Math.floor(d.getTime() / 1000); };

test('separador por dia: só a 1ª mensagem de cada dia ganha o rótulo (Hoje/Ontem/dia da semana/data) e a hora vira HH:MM', () => {
  const mensagens: Msg[] = [
    { id: 1, created_at: meioDia(12), message_type: 0 },
    { id: 2, created_at: meioDia(12) + 60, message_type: 1 },
    { id: 3, created_at: meioDia(1), message_type: 0 },
    { id: 4, created_at: meioDia(0), message_type: 0 },
    { id: 5, created_at: meioDia(0) + 120, message_type: 1 },
  ];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens });
  rodar(JS, n);
  const rot = n.containers.map((c) => c.getAttribute('data-dd-dia'));
  assert.equal(rot[1], null, 'a 2ª do mesmo dia não repete o rótulo');
  assert.equal(rot[4], null);
  assert.equal(rot[2], 'Ontem');
  assert.equal(rot[3], 'Hoje');
  assert.match(String(rot[0]), /^\d{2}\/\d{2}\/\d{4}$/, 'mais de uma semana: data completa');
  assert.match(String((n.containers[0]!.props['time'] as No).getAttribute('data-dd-hora')), /^\d{2}:\d{2}$/);
  // uma mensagem nova no fim do dia não ganha rótulo; sem o modo, as marcas saem
  n.location.pathname = '/app/accounts/5/conversations/3';
  passar(n);
  assert.equal(n.containers.some((c) => c.hasAttribute('data-dd-dia')), false, 'fora do modo: sem marca nenhuma');
  assert.equal((n.containers[0]!.props['time'] as No).hasAttribute('data-dd-hora'), false);
});

test('mensagem que o estado não conhece é ignorada (não quebra nem inventa rótulo); sem conversa selecionada: nada', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: meioDia(0), message_type: 0 }] });
  n.containers[0]!.setAttribute('data-message-id', '999');
  assert.doesNotThrow(() => rodar(JS, n));
  assert.equal(n.containers[0]!.hasAttribute('data-dd-dia'), false);
  const sem = navegador({ path: '/app/accounts/4/dashboard' });
  assert.doesNotThrow(() => rodar(JS, sem));
});

// ── botão «ir para o fim» ───────────────────────────────────────────────────────────────────────────────────────────────────
test('«ir para o fim»: um botão no <body>; some perto do fim, aparece longe; conta só as mensagens RECEBIDAS depois que a pessoa saiu do fim; o clique rola até o fim', () => {
  const mensagens: Msg[] = [{ id: 1, created_at: meioDia(0), message_type: 0 }, { id: 2, created_at: meioDia(0), message_type: 1 }];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens, painel: { scrollHeight: 2000, scrollTop: 1400, clientHeight: 500 } });
  rodar(JS, n);
  const botao = n.body.filhos[0]!;
  assert.equal(botao.getAttribute('data-dd-wa-fim'), '1');
  assert.equal(botao.getAttribute('aria-label'), 'Ir para o fim da conversa');
  assert.equal(botao.hidden, true, 'perto do fim (100 px): escondido');
  // a pessoa sobe e chegam 2 recebidas e 1 enviada
  n.painel!.scrollTop = 200;
  n.chat.messages.push({ id: 3, created_at: meioDia(0), message_type: 0 }, { id: 4, created_at: meioDia(0), message_type: 1 }, { id: 5, created_at: meioDia(0), message_type: 0 });
  passar(n);
  assert.equal(botao.hidden, false);
  assert.equal(botao.firstChild!.textContent, '2', 'só as recebidas contam');
  assert.equal(botao.style.left, '844px');
  botao.click();
  assert.deepEqual(n.painelScrollTo, [2000]);
  // chegou ao fim: contador zera e o botão some
  n.painel!.scrollTop = 1500;
  passar(n);
  assert.equal(botao.hidden, true);
  assert.equal(botao.firstChild!.textContent, '');
  assert.equal(n.body.filhos.filter((b) => b.getAttribute('data-dd-wa-fim') === '1').length, 1, 'um só botão, nunca duplica');
});

test('«⤢ Ampliar»: um ícone redondo no <body>; liga data-dd-wa-amplo (vira «⤡» e aparece a pílula «✍️ Responder») e desliga; trocar de conversa volta ao normal; celular não tem; nada é gravado', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], painel: { scrollHeight: 2000, scrollTop: 1500, clientHeight: 500 } });
  rodar(JS, n);
  const botoes = () => n.body.filhos.filter((b) => b.getAttribute('data-dd-wa-amplo-btn') === '1');
  const resp = () => n.body.filhos.filter((b) => b.getAttribute('data-dd-wa-resp-btn') === '1');
  const b = botoes()[0]!;
  assert.ok(b, 'o botão nasce com a conversa aberta');
  assert.equal(b.hidden, false);
  assert.equal(b.textContent, '⤢', 'só o ícone (32 px redondo, empilhado com o perfil e o 🕘)');
  assert.ok(b.getAttribute('aria-label')!.startsWith('Ampliar') && b.getAttribute('title') === b.getAttribute('aria-label'), 'o nome está no rótulo e na dica');
  assert.equal(b.getAttribute('aria-pressed'), 'false');
  assert.equal(resp().length, 0, 'a pílula Responder só existe ampliado');
  b.click();
  assert.equal(n.attrs.get('data-dd-wa-amplo'), '1');
  assert.equal(b.textContent, '⤡');
  assert.equal(b.getAttribute('aria-pressed'), 'true');
  assert.ok(b.getAttribute('aria-label')!.startsWith('Voltar'));
  assert.equal(resp().length, 1);
  assert.equal(resp()[0]!.textContent, '✍️ Responder');
  assert.equal(resp()[0]!.hidden, false);
  resp()[0]!.click();
  assert.equal(n.attrs.has('data-dd-wa-amplo'), false, 'a pílula devolve a caixa de resposta');
  assert.equal(resp()[0]!.hidden, true);
  b.click();
  b.click();
  assert.equal(n.attrs.has('data-dd-wa-amplo'), false, 'o mesmo ícone também desliga');
  b.click();
  n.chat.id = 99; // a pessoa abriu outra conversa
  passar(n);
  assert.equal(n.attrs.has('data-dd-wa-amplo'), false, 'trocar de conversa sempre volta ao normal');
  assert.equal(resp()[0]!.hidden, true);
  passar(n);
  assert.equal(botoes().length, 1, 'nunca duplica');
  assert.equal(resp().length, 1, 'nem a pílula');
  assert.equal(n.despachos.length, 0, 'nada é gravado no Chatwoot');

  const cel = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], painel: { scrollHeight: 2000, scrollTop: 1500, clientHeight: 500 }, larguraTela: 360 });
  rodar(JS, cel);
  assert.equal(cel.body.filhos.filter((x) => x.getAttribute('data-dd-wa-amplo-btn') === '1' && !x.hidden).length, 0, 'celular: sem o botão');
});

test('SIMPLES: atendente (papel agent) ganha data-dd-wa-simples (menu só «Conversas»); administradora não; trocar o papel tira a marca; nada é gravado', () => {
  const ag = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], papel: 'agent' });
  rodar(JS, ag);
  assert.equal(ag.attrs.get('data-dd-wa-simples'), '1');
  assert.equal(ag.despachos.length, 0);
  const adm = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [] });
  rodar(JS, adm);
  assert.equal(adm.attrs.has('data-dd-wa-simples'), false, 'administradora vê o menu inteiro');
  const fora = navegador({ path: '/app/accounts/7/conversations/3', mensagens: [], papel: 'agent' });
  rodar(JS, fora);
  assert.equal(fora.attrs.has('data-dd-wa-simples'), false, 'conta fora da lista: nada');
});

test('CSS SIMPLES: menu do atendente só com «Conversas», «Sofia» e «Contatos» (pela estrutura, não pelo texto); gaveta esconde o marcado (salvo «Mostrar tudo»), apagar e mesclar SÓ na fileira do contato; Macros SAI (11/12)', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa]:not([data-dd-wa-tudo]) aside:has(~main) nav>ul>li:not(:has(.i-lucide-message-circle)):not(:has(.i-lucide-contact)):not([data-ia-menu]):not(:has([data-ia-menu])):not([data-relatorios-menu]):not(:has([data-relatorios-menu])):not([data-numeros-menu]):not(:has([data-numeros-menu])):not([data-resgate-menu]):not(:has([data-resgate-menu])){display:none!important}'));
  assert.ok(!CSS_MODO_WHATSAPP.includes('data-dd-wa-nome="Conversas"'), 'o menu não depende do texto «Conversas»');
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa]:not([data-dd-wa-tudo]) [data-dd-wa-extra]{display:none!important}'));
  assert.ok(CSS_MODO_WHATSAPP.includes('div:has(>button .i-ph-chat-circle-dots)>button:has(.i-ph-trash)') && CSS_MODO_WHATSAPP.includes('div:has(>button .i-ph-chat-circle-dots)>button:has(.i-ph-arrows-merge)'), 'apagar e mesclar só na fileira do contato');
  assert.ok(!/\.conversation-details-wrap~div button:has\(\.i-ph-trash\)/.test(CSS_MODO_WHATSAPP), 'a lixeira das notas e de limpar campo fica');
  for (const t of ['Atributos do contato', 'Anexos', 'Participantes da conversa', 'Macros', 'Time atribuído', 'Prioridade', 'Funil', 'Etapa do tratamento']) assert.ok(JS.includes("'" + t + "'"), t);
  // «Macros» (decisão do João, 11/12/2026): a sanfona sai junto das outras seções extras da gaveta, só na tela (nada é apagado), e volta com «Mostrar tudo (gestão)»
  const secoes = new Function('return ' + /var SECOES_EXTRA = (\[[^\]]*\]);/.exec(JS)![1]!)() as string[];
  assert.ok(secoes.includes('Macros'), 'a sanfona «Macros» é marcada como extra'); assert.deepEqual(secoes.slice(0, 3), ['Atributos do contato', 'Anexos', 'Participantes da conversa'], 'as outras seções seguem');
  assert.ok(!/Macros FICA|«Macros» do painel do contato FICA/.test(JS), 'o comentário velho («Macros FICA», 12/11) saiu');
  for (const fica of ['Notas do contato', 'Conversas anteriores', 'Etiquetas']) assert.ok(!JS.includes("'" + fica + "'"), 'fica na gaveta: ' + fica);
  assert.ok(JS.includes('velhas[v].removeAttribute(EXTRA)'), 'as marcas da gaveta são refeitas a cada passada (linha reaproveitada pelo Vue)');
  assert.ok(JS.includes("document.querySelectorAll('[data-dd-wa-ligar],[data-dd-wa-tudo-btn]')"), 'sair do modo tira os botões nossos da gaveta');
});

test('CSS da conversa ampla: «Caixa de Entrada» sai do menu (só o item), faixa da pausa fina, aviso de 24 h só some com a caixa de resposta na tela, modo amplo esconde faixas e caixa', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('aside:has(~main) nav li:has(>a[href$="/inbox-view"]){display:none!important}'));
  assert.ok(CSS_MODO_WHATSAPP.includes('[data-dd-pausar]:not([data-dd-aberto]) .dd-sub:not(.dd-ok):not(.dd-erro):not(.dd-fixa)'), 'só a frase de ajuda some até abrir; resultado, erro e «Um instante…» ficam');
  assert.ok(CSS_MODO_WHATSAPP.includes('.conversation-details-wrap:has(.reply-box) .woot-banner.alert[data-dd-wa-aviso24]{display:none}'), 'só o aviso de 24 h some');
  assert.ok(!CSS_MODO_WHATSAPP.includes('.woot-banner.alert{display:none}'), 'outro aviso vermelho fica');
  const re24 = /(^|\D)24\s*h/i;
  assert.ok(re24.test('Você só pode responder usando uma mensagem de modelo devido à restrição da janela de 24 horas'));
  assert.ok(re24.test('due to the 24 hour message window restriction'));
  assert.ok(!re24.test('Esta caixa de entrada está desconectada') && !re24.test('124 horas'));
  assert.ok(JS.includes('/(^|\\D)24\\s*h/i'), 'a regex testada é a do JS');
  assert.ok(CSS_MODO_WHATSAPP.includes(".reply-box:has([data-dd-atalhos]:not([hidden]) [data-dd-modelos]:not([hidden])) [data-dd-wa-modelo-nativo]{display:none}"), "ícone nativo de modelos só some com o nosso «📋» visível");
  const regraAmplo = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('[data-dd-wa-amplo] .reply-box{'))!;
  for (const alvo of ['[data-dd-pausar]', '[data-dd-sofia-barra]', '.woot-banner', '.reply-box']) assert.ok(regraAmplo.includes(alvo), alvo + ' (a caixa de resposta INTEIRA some: nada de enviar rascunho escondido)');
});

test('FILTROS: botões grandes acima da lista (Todas, Responder, Novos, Quentes, ＋ Avançado) que só ABREM pastas que já existem; nada é gravado; lápis e lixeira da pasta somem só para a atendente', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] [data-dd-filtros]{flex-shrink:0;height:auto!important'), 'a linha não é espremida pela lista (bug visto na prévia)');
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] [data-dd-filtros-grade][hidden]{display:none}'), 'o ＋ Avançado começa fechado');
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa][data-dd-wa-simples] .conversations-list-wrap button:has(.i-lucide-trash-2)'), 'lixeira da pasta só some para a atendente');
  for (const p of ['Esperando humano', 'Novos leads', 'Quentes', 'Agendados', 'Faltaram', 'Compareceram (fechar tratamento)', 'Ficou de ver depois', 'Sem resposta', 'Urgentes', 'Pagou antecipado', 'Resgate', 'Retorno 2 meses', 'Perdidos']) assert.ok(JS.includes("'" + p + "'"), 'pasta ' + p);
  assert.ok(JS.includes("'＋ Avançado'") && JS.includes("'Todas'"));
  assert.ok(JS.includes("'/custom_view/'") && JS.includes('r.push(url)'), 'navega pelo router do Chatwoot');
  assert.ok(JS.includes('try { atualizarFiltros(); } catch (e) {}'), 'entra na passada, protegido');
  // o nome da pasta sem o prefixo (emoji ou «7 · »): a mesma regex do JS
  const nome = (n: string) => n.replace(/^[^A-Za-zÀ-ÿ]+/, '').trim();
  assert.equal(nome('🔥 Quentes'), 'Quentes');
  assert.equal(nome('7 · Pagou antecipado'), 'Pagou antecipado');
  assert.equal(nome('✅ Compareceram (fechar tratamento)'), 'Compareceram (fechar tratamento)');
  assert.ok(JS.includes('[^A-Za-zÀ-ÿ]+'), 'a regex testada é a do JS');
});

test('FILTROS: no visual «WhatsApp Web» a fileira de botões grandes sai e não é montada (fica só a de cima, que rola); no visual «Atual» ela é montada como antes', () => {
  const ini = JS.indexOf('function atualizarFiltros(){');
  const trecho = JS.slice(ini, JS.indexOf('// ── QUAL NÚMERO', ini));
  const fnWap = JS.slice(JS.indexOf('function visualWap(){'), JS.indexOf('\n', JS.indexOf('function visualWap(){')));
  assert.ok(ini > 0 && trecho.length > 200 && fnWap.includes("getAttribute(WAP) === '1'"), 'roda o código REAL extraído do menu.js');
  const rodar = (wap: boolean) => {
    const saiu: string[] = [];
    let montou = 0;
    const lista = {};
    const velha = { parentNode: { removeChild: () => saiu.push('velha') } };
    const wrap = { querySelector: (s: string) => (s === ':scope>.conversations-list' ? lista : null), insertBefore: () => {} };
    const ctx = vm.createContext({
      WAP: 'data-dd-wap',
      filtrosAssin: '1|9:Quentes',
      document: {
        documentElement: { getAttribute: (a: string) => (a === 'data-dd-wap' && wap ? '1' : null) },
        querySelectorAll: (s: string) => (s === '[data-dd-filtros]' ? [velha] : []),
        querySelector: (s: string) => (s === '.conversations-list-wrap' ? wrap : null),
      },
      contaDaUrl: () => 1,
      pastas: () => [],
      montarFiltros: () => { montou++; return { nextElementSibling: lista }; },
      marcarFiltroAtivo: () => {},
    });
    vm.runInContext(`${fnWap}\n${trecho}\natualizarFiltros();`, ctx);
    return { saiu, montou, assin: ctx.filtrosAssin };
  };
  const wa = rodar(true);
  assert.deepEqual(wa.saiu, ['velha'], 'a fileira que já estava na tela sai');
  assert.equal(wa.montou, 0, 'e não é montada de novo');
  assert.equal(wa.assin, null, 'ao voltar para «Atual» ela é montada do zero');
  const atual = rodar(false);
  assert.deepEqual(atual.saiu, [], '«Atual» não tira nada');
  assert.equal(atual.montou, 1, '«Atual» monta a fileira');
});

test('QUAL NÚMERO: etiqueta com ícone na lista e «Enviar por:» só com 2+ números de envio; abre a Nova conversa do Chatwoot (nada é enviado sozinho); Treinamento/Antigo fora da lista «Via» da atendente', () => {
  for (const r of ['[data-dd-num="clinica"]{background:#d9fdd3', '[data-dd-num="anuncios"]{background:#dbeafe', '[data-dd-num="naooficial"]{background:#ffedd5', 'html[data-dd-wa][data-dd-wa-simples] [data-dd-via-oculta]{display:none!important}', 'html[data-dd-wa][data-dd-wa-amplo] [data-dd-via]{display:none!important}', 'html[data-dd-wa] [data-dd-via][hidden]{display:none}']) assert.ok(CSS_MODO_WHATSAPP.includes(r), r);
  for (const ic of ['i-lucide-building-2', 'i-lucide-megaphone', 'i-lucide-smartphone']) assert.ok(JS.includes("'" + ic + "'"), ic);
  assert.ok(JS.includes('ns.length < 2') && JS.includes('if (ns.length >= 2) marcarNumerosNaLista(ns); else limparEtiquetas();'), 'com 1 número nada aparece (tela limpa)');
  assert.ok(JS.includes('try { atualizarNumeros(); } catch (e) {}') && JS.includes('try { limparNumeros(); } catch (e) {}'), 'entra na passada e sai limpo');
  const abrir = JS.slice(JS.indexOf('function abrirNovaConversa'), JS.indexOf('function barraVia'));
  assert.ok(abrir.length > 100 && !/submit|Enviar/.test(abrir), 'abrir a Nova conversa nunca clica em enviar');
  // o tipo de cada caixa: roda a regra REAL extraída do JS (não uma cópia): só WhatsApp oficial e canal API «não oficial» (ou com telefone de verdade) ganham número
  const trecho = JS.slice(JS.indexOf('var NAO_ENVIA'), JS.indexOf('function finalDoNumero'));
  const tipo = vm.runInNewContext(`var SEM_ENVIO = [];\n${trecho}\ntipoDaCaixa`) as (c: { id?: number; name: string; channel_type: string; phone_number?: string }) => string | null;
  assert.equal(tipo({ name: 'WhatsApp oficial · 94 0000-5555', channel_type: 'Channel::Whatsapp' }), 'clinica');
  assert.equal(tipo({ name: 'WhatsApp anúncios · 94 0000-5555', channel_type: 'Channel::Whatsapp' }), 'anuncios');
  assert.equal(tipo({ name: 'Não oficial · 94 9999-0000', channel_type: 'Channel::Api' }), 'naooficial');
  assert.equal(tipo({ name: 'Antigo (desligado) · 94 0000-5555', channel_type: 'Channel::Api' }), null);
  assert.equal(tipo({ name: '🎬 Treinamento (vídeos — não é paciente)', channel_type: 'Channel::Api' }), null);
  assert.equal(tipo({ name: 'perfil-instagram', channel_type: 'Channel::Instagram' }), null);
  // o caso real (nomes iguais aos da conta, números inventados): a caixa API ATIVA tem o número no nome e vale como «não oficial»; a oficial aposentada «(antigo)» não envia
  assert.equal(tipo({ name: 'WhatsApp da unidade · 94 0000-5555', channel_type: 'Channel::Api' }), 'naooficial', 'API ativa com número no nome envia como não oficial');
  assert.equal(tipo({ name: 'WhatsApp da unidade (94) 90000-5555', channel_type: 'Channel::Api' }), 'naooficial', 'telefone com parênteses');
  assert.equal(tipo({ name: 'WhatsApp da unidade +55 94 90000-5555', channel_type: 'Channel::Api' }), 'naooficial', 'telefone com +55');
  assert.equal(tipo({ name: 'Caixa da unidade', channel_type: 'Channel::Api', phone_number: '+5594900005555' }), 'naooficial', 'o campo phone_number da caixa vale');
  assert.equal(tipo({ name: 'WhatsApp oficial (antigo) · 94 0000-5555', channel_type: 'Channel::Whatsapp' }), null, 'oficial aposentada não envia');
  assert.equal(tipo({ name: 'Atendimento interno', channel_type: 'Channel::Api' }), null, 'API sem número e sem «não oficial» fica de fora');
  // o conserto: 8 ou mais dígitos SOLTOS no nome (data, código, id) NÃO são telefone; antes toda caixa API assim virava «Não oficial»
  assert.equal(tipo({ name: 'Importação 20251210', channel_type: 'Channel::Api' }), null, 'data colada');
  assert.equal(tipo({ name: 'Integração 2025 12 10 v2', channel_type: 'Channel::Api' }), null, 'ano, mês e dia soltos');
  assert.equal(tipo({ name: 'Robô 12345678', channel_type: 'Channel::Api' }), null, 'código de 8 dígitos');
  assert.equal(tipo({ name: 'Relatório 2025-12-10 · lote 4455', channel_type: 'Channel::Api', phone_number: '' }), null, 'datas e lote');
  assert.equal(tipo({ name: 'Caixa API', channel_type: 'Channel::Api', phone_number: '12345' }), null, 'phone_number curto não é telefone');
  assert.ok(JS.includes('/desligad|antigo|treinamento|hist[oó]rico/i') && JS.includes('/an[uú]ncio/i') && JS.includes('/n[aã]o oficial/i') && !JS.includes("n.replace(/\\D/g, '').length >= 8"), 'dígitos soltos não decidem mais');
  // pontos do senior (07/12): etiqueta relê o texto (linha reaproveitada pelo Vue); a marca «Via» só no balão e refeita; o clique final só no balão
  assert.ok(JS.includes("var nosso = el.hasAttribute('data-dd-num-pintado') && t === el.getAttribute('data-dd-num-pintado');"), 'texto reescrito pelo Vue = nome novo');
  assert.ok(JS.includes('if (!n) { if (!nosso) tirarMarcasNumero(el); return; }'), 'caixa que não é número: marcas saem');
  const via = JS.slice(JS.indexOf('function marcarViaOculta'), JS.indexOf('function atualizarNumeros'));
  assert.ok(via.includes("cadaUm(document, BALAO + ' button'") && via.includes("removeAttribute('data-dd-via-oculta')") && !/'li, \[role="option"\]'/.test(via), 'só no balão da Nova conversa, refeitas a cada passada');
  assert.ok(JS.includes("BALAO = '[data-popover-content]'") && (abrir.match(/BALAO \+ ' button'/g) ?? []).length === 2 && !abrir.includes("'body *'"), 'abrir: «Via» e o número procurados só dentro do balão');
  assert.ok(abrir.includes('if (abrindoVia) return;') && abrir.includes('!== id0) return fim();'), 'toque repetido ignorado; trocou de conversa, para');
});

// ── layout EXPANDIDO da lista e rótulo do botão de enviar ───────────────────────────────────────────────────────────────────────
test('layout expandido da lista (preferência do usuário): o JS só LÊ e marca o <html>; ao voltar para condensado a marca sai; sem gravar nada', () => {
  const exp = navegador({ path: '/app/accounts/4/conversations', layout: 'expanded' });
  rodar(JS, exp);
  assert.equal(exp.attrs.get('data-dd-wa-exp'), '1');
  exp.ui.conversation_display_type = 'condensed';
  passar(exp);
  assert.equal(exp.attrs.has('data-dd-wa-exp'), false);
  exp.ui.conversation_display_type = 'expanded';
  passar(exp);
  assert.equal(exp.attrs.get('data-dd-wa-exp'), '1');
  exp.location.pathname = '/app/accounts/5/conversations';
  passar(exp);
  assert.equal(exp.attrs.has('data-dd-wa-exp'), false, 'fora do modo não sobra marca');
  assert.equal(exp.despachos.length, 0, 'não troca a preferência do usuário');
  const semPref = navegador({ path: '/app/accounts/4/conversations' });
  rodar(JS, semPref);
  assert.equal(semPref.attrs.has('data-dd-wa-exp'), false, 'sem a preferência o padrão do Chatwoot é condensado');
});

test('CSS do layout expandido: largura da lista e linhas de 2 linhas só valem SEM a marca de expandido; o estado vazio não ganha cabeçalho de 64 px', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter(Boolean);
  const largura = linhas.filter((l) => /\.conversations-list-wrap\{width:/.test(l));
  assert.ok(largura.length >= 2);
  for (const l of largura) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp])'), `largura da lista sem o portão: ${l}`);
  const linha = linhas.filter((l) => l.includes('.conversations-list .conversation'));
  assert.ok(linha.length > 10);
  for (const l of linha) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp])'), `regra de linha sem o portão: ${l}`);
  // o cabeçalho é o filho que CONTÉM `.actions--container` (o estado vazio não tem): nunca «o 1º filho», que é a faixa do selo/da pausa quando elas existem
  const cab = linhas.filter((l) => l.includes('.conversation-details-wrap>div:has(.actions--container)'));
  assert.ok(cab.length > 3);
  for (const l of cab) assert.ok(l.includes(':has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])'), `cabeçalho sem excluir as faixas injetadas e o estado vazio: ${l}`);
  assert.ok(!linhas.some((l) => l.includes('.conversation-details-wrap>div:first-child')), 'nenhuma regra do modo escolhe o cabeçalho por posição');
});

test('rótulo do botão de enviar: «(CTRL + ↵)» vira «(↵)» só em computador; no celular fica o do Chatwoot; fora do modo some', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)' });
  rodar(JS, n);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Enviar (↵)');
  const nota = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Adicionar nota (⌘ + ↵)' });
  rodar(JS, nota);
  assert.equal(nota.enviar!.getAttribute('data-dd-enviar'), 'Adicionar nota (↵)');
  const sem = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar' });
  rodar(JS, sem);
  assert.equal(sem.enviar!.hasAttribute('data-dd-enviar'), false, 'rótulo sem atalho: não mexe');
  const cel = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)', larguraTela: 360 });
  rodar(JS, cel);
  assert.equal(cel.enviar!.hasAttribute('data-dd-enviar'), false, 'celular: o Enter não envia, o rótulo continua verdadeiro');
  n.location.pathname = '/app/accounts/5/conversations/3';
  passar(n);
  assert.equal(n.enviar!.hasAttribute('data-dd-enviar'), false);
});

// ── atalhos ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function editor(opts: { semCaixa?: boolean; desabilitado?: boolean; semBotao?: boolean } = {}) {
  const enviar = new No('button'); enviar.disabled = opts.desabilitado ?? false;
  const caixa = new No('div', opts.semBotao ? {} : { 'button[type="submit"]': enviar });
  const pm = { closest: (sel: string) => (sel === '.ProseMirror' ? pm : sel === '.reply-box' ? (opts.semCaixa ? null : caixa) : null) };
  return { alvo: pm, enviar };
}

test('Enter no editor da resposta clica o botão «Enviar» do Chatwoot (e só ele); Shift+Enter, Ctrl+Enter e celular NÃO mexem; editor vazio não envia', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const r = n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(e.enviar.clicks, 1);
  assert.ok(r.prevenido && r.parou, 'o Enter não vira quebra de linha nem dispara a tecla do Chatwoot');
  for (const mod of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }]) {
    const r2 = n.apertar({ key: 'Enter', target: e.alvo, ...mod });
    assert.equal(r2.prevenido, false, `com ${JSON.stringify(mod)} o Enter é do Chatwoot`);
  }
  assert.equal(e.enviar.clicks, 1);
  // foco fora do editor da resposta (busca, nota em outro campo): nada
  const fora = editor({ semCaixa: true });
  assert.equal(n.apertar({ key: 'Enter', target: fora.alvo }).prevenido, false);
  assert.equal(n.apertar({ key: 'Enter', target: { closest: () => null } }).prevenido, false);
  // editor vazio: o botão está desabilitado, nada é enviado, e o Enter também não quebra linha
  const vazio = editor({ desabilitado: true });
  const rv = n.apertar({ key: 'Enter', target: vazio.alvo });
  assert.equal(vazio.enviar.clicks, 0);
  assert.equal(rv.prevenido, true);
});

test('Enter: celular (< 768 px) e lista de respostas prontas/menções aberta usam o Enter do Chatwoot; conta fora da lista nunca', () => {
  const celular = navegador({ path: '/app/accounts/4/conversations/3', larguraTela: 360 });
  rodar(JS, celular);
  const e1 = editor();
  assert.equal(celular.apertar({ key: 'Enter', target: e1.alvo }).prevenido, false);
  assert.equal(e1.enviar.clicks, 0);

  const lista = navegador({ path: '/app/accounts/4/conversations/3', listaAberta: true });
  rodar(JS, lista);
  const e2 = editor();
  assert.equal(lista.apertar({ key: 'Enter', target: e2.alvo }).prevenido, false);
  assert.equal(e2.enviar.clicks, 0);

  const fora = navegador({ path: '/app/accounts/5/conversations/3' });
  rodar(JS, fora);
  const e3 = editor();
  assert.equal(fora.apertar({ key: 'Enter', target: e3.alvo }).prevenido, false);
  assert.equal(e3.enviar.clicks, 0);
});

test('Esc fecha a gaveta (se aberta); Ctrl+Alt+P abre e fecha; nada disso grava mais que a gaveta', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  assert.equal(n.despachos.length, 0);
  n.apertar({ key: 'Escape' });
  assert.equal(n.despachos.length, 0, 'gaveta já fechada: o Esc não grava');
  const r = n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.ok(r.prevenido);
  assert.equal(n.ui.is_contact_sidebar_open, true);
  n.apertar({ key: 'Escape' });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  n.apertar({ key: 'P', ctrlKey: true, altKey: true });
  n.apertar({ key: 'P', ctrlKey: true, altKey: true });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  assert.deepEqual(n.despachos.map((d) => d.acao), ['updateUISettings', 'updateUISettings', 'updateUISettings', 'updateUISettings']);
  assert.equal(n.apertar({ key: 'p', ctrlKey: true }).prevenido, false, 'Ctrl+P sozinho (imprimir) não é nosso');
  const fora = navegador({ path: '/app/accounts/5/conversations/3' });
  rodar(JS, fora);
  fora.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(fora.despachos.length, 0);
});

test('só LÊ o Chatwoot: sem requisição nem HTML injetado; as únicas escutas são teclado, clique, mouse/foco (dica) e rolagem; a única escrita é a gaveta (objeto COMPLETO); o Enter só clica o botão dele', () => {
  assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|innerHTML|eval\(|document\.write|\.value\s*=/.test(JS_SEM_P2));
  // o único «escrever» na tela é o texto de confirmação NA CAIXA (execCommand insertText, uma vez, só com a caixa vazia); nunca clica em enviar por conta própria além do Enter da pessoa
  assert.equal((JS_SEM_P2.match(/execCommand\(/g) ?? []).length, 2, 'dois lugares, os dois só escrevem NO CAMPO: a confirmação e a resposta rápida (⚡) que a pessoa escolheu');
  assert.ok(JS_SEM_P2.includes("document.execCommand('insertText', false, texto)"));
  // a ÚNICA rede é o cwApi (API do próprio Chatwoot, mesmo endereço, sessão da pessoa) e as ÚNICAS escritas são custom_attributes da conversa (etapa, motivo, «não veio»)
  assert.equal((JS_SEM_P2.match(/fetch\(/g) ?? []).length, 4, 'quatro pontos de rede: o cwApi, a leitura do arquivo do áudio (desenho da onda), o GET de «Esperando atendimento» ao servidor da casa (filtros) e o GET «posso abrir o Resgate?» (atalho da barra de baixo)');
  assert.ok(JS_SEM_P2.includes("fetch(AGENTE + '/api/public/funil/esperando?conta='"));
  assert.ok(JS_SEM_P2.includes("fetch(AGENTE + '/api/public/funil/resgate/acesso?conta=' + conta, { headers: { 'X-CW-Token'") && !/fetch\(AGENTE \+ '\/api\/public\/funil\/resgate\/acesso[^)]*method/.test(JS_SEM_P2), 'só GET, com a sessão da pessoa');
  assert.ok(JS_SEM_P2.includes("return fetch('/api/v1/accounts/' + c + '/' + caminho,"));
  assert.ok(JS_SEM_P2.includes("fetch(src, { credentials: 'same-origin' })") && !/fetch\(src,\s*\{[^}]*method/.test(JS_SEM_P2), 'o arquivo do áudio só é LIDO (GET), com a sessão da própria pessoa');
  const posts = JS_SEM_P2.match(/cwApi\('POST'[^;]*;/g) ?? [];
  const pastaPosts = posts.filter((x) => x.includes("'custom_filters'"));
  assert.equal(pastaPosts.length, 1, 'a única escrita nova: criar a pasta «WhatsApp» do canal (só a aparência WhatsApp Web, só se ela não existe)');
  assert.ok(posts.length >= 3 && posts.every((x) => x.includes("'/custom_attributes'") || x.includes("'custom_filters'") || x.includes("'conversations/filter?page=1000000'") || x.includes("/messages'")), 'só POST em custom_attributes, na pasta, a consulta de leitura da pasta (conversations/filter, que não grava) e a NOTA INTERNA do tratamento (private: true, nunca vai ao paciente)');
  const msgs = posts.filter((x) => x.includes("/messages'"));
  assert.equal(msgs.length, 1, 'a única mensagem: a nota interna da mudança de etapa do tratamento');
  assert.ok(msgs[0]!.includes('private: true'), 'e ela é PRIVADA');
  const patches = JS_SEM_P2.match(/cwApi\('PATCH'[^;]*;/g) ?? [];
  assert.equal(patches.length, 1, 'a única alteração: consertar a pasta «WhatsApp» da própria pessoa (tirar a Treinamento, pôr o status «aberta»)');
  assert.ok(patches[0]!.includes("'custom_filters/' + p.id"), 'só em custom_filters/<id>');
  assert.ok(!/cwApi\('(PUT|DELETE)'/.test(JS_SEM_P2) && !/toggle_status|assignments|\/labels|\/contacts/.test(JS_SEM_P2) && (JS_SEM_P2.match(/\/messages/g) ?? []).length === 1, 'nunca envia mensagem ao paciente (a única /messages é a nota PRIVADA do tratamento), resolve, atribui nem mexe em contato/etiqueta');
  // as escutas do documento dos blocos «aperfeiçoar» (⚡) e «filtros» (menu Etapas) só existem enquanto a lista/menu estão ABERTOS (entram e saem juntas): conferidas à parte
  const semNovos = JS_SEM_P2.split(logicaAperfeicoarJs()).join('').split(logicaFiltrosJs()).join('').split(logicaAnimaJs()).join('').split(logicaNotasJs()).join('').split(logicaRespJs()).join('').split(logicaMotivoFalhaJs({ [CHAVE]: '4,9' })).join('');
  assert.ok(semNovos.length < JS_SEM_P2.length, 'os dois blocos novos estão no JS');
  for (const bloco of [logicaAperfeicoarJs(), logicaFiltrosJs()]) {
    assert.equal((bloco.match(/document\.addEventListener\(/g) ?? []).length, 2, 'só teclado e clique, num único lugar (ao abrir)');
    assert.equal((bloco.match(/document\.removeEventListener\(/g) ?? []).length, 2, 'e saem ao fechar');
  }
  const escutas = [...semNovos.matchAll(/document\.addEventListener\('(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(escutas, ['keydown', 'keydown', 'click', 'click', 'click', 'mouseover', 'mouseout', 'focusin', 'focusout', 'scroll'], 'escutas: teclado (nota/janela de tarefas e atalhos), clique (barra, nota, janela de tarefas, «!» da mensagem que não saiu), mouse/foco (só a dica do ícone) e rolagem');
  // os filtros novos só usam as ações do PRÓPRIO filtro do Chatwoot (o mesmo que o clique na tela faz): trocam a lista que a pessoa vê e consultam; não gravam nada
  const doFiltro = (logicaFiltrosJs().match(/\.dispatch\('(\w+(?:\/\w+)?)'/g) ?? []).map((x) => x.slice(11, -1));
  assert.deepEqual(doFiltro, ['clearConversationFilters', 'setConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchFilteredConversations']);
  assert.ok(!/updateUISettings|custom_attributes|cwApi/.test(logicaFiltrosJs() + logicaAperfeicoarJs()), 'os blocos novos não gravam preferência nem atributo');
  const escritas = semNovos.match(/\.dispatch\([^;]*;/g) ?? [];
  assert.equal(escritas.length, 2, 'dois pontos: a gaveta e a releitura das pastas depois de criar a «WhatsApp»');
  const gaveta = escritas.filter((x) => x.includes("'updateUISettings'"));
  assert.equal(gaveta.length, 1);
  assert.ok(gaveta[0]!.includes('Object.assign({}, ui, { is_contact_sidebar_open: aberta })'), 'vai o objeto completo, só com a chave da gaveta mudada');
  assert.ok(escritas.some((x) => x.includes("'customViews/get', 'conversation'")), 'a outra só RELÊ as pastas (a ação de leitura do próprio Chatwoot)');
  assert.ok(JS_SEM_P2.includes('enviar.click()'), 'o envio é o clique no botão do Chatwoot');
});

// ── preferências da pessoa: o servidor do Chatwoot TROCA o ui_settings inteiro ──────────────────────────────────────────────────
const PREFS = { editor_message_key: 'enter', conversation_display_type: 'expanded', conversations_filter_by: { status: 'open' }, signature: 'Att.', collapsed_groups: ['a', 'b'], is_copilot_panel_open: false };

test('PREFERÊNCIAS sobrevivem: fechar a gaveta, Esc e Ctrl+Alt+P mandam o objeto COMPLETO (a store de mentira troca tudo, como o servidor)', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', abertaNoChatwoot: true, uiExtra: PREFS });
  rodar(JS, n);
  // 1) o fechamento inicial
  assert.equal(n.despachos.length, 1);
  assert.equal(JSON.stringify(n.ui), JSON.stringify({ is_contact_sidebar_open: false, ...PREFS, conversation_display_type: 'expanded' }));
  for (const k of Object.keys(PREFS)) assert.equal(JSON.stringify(n.ui[k]), JSON.stringify((PREFS as Record<string, unknown>)[k]), `perdeu ${k}`);
  // 2) Ctrl+Alt+P abre, Esc fecha, Ctrl+Alt+P de novo abre
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(n.ui.is_contact_sidebar_open, true);
  n.apertar({ key: 'Escape' });
  assert.equal(n.ui.is_contact_sidebar_open, false);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(n.despachos.length, 4);
  for (const k of Object.keys(PREFS)) assert.equal(JSON.stringify(n.ui[k]), JSON.stringify((PREFS as Record<string, unknown>)[k]), `perdeu ${k} depois dos atalhos`);
  // cada despacho carrega TODAS as chaves da pessoa
  for (const d of n.despachos) { const u = (d.dados as { uiSettings: Record<string, unknown> }).uiSettings; for (const k of Object.keys(PREFS)) assert.ok(k in u, `despacho sem ${k}`); }
});

test('espera as preferências CARREGAREM de verdade: com o getter devolvendo {} (usuário ainda não veio) não grava nada, nem fecha a gaveta, nem atende o atalho', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', semUi: true, semUsuario: true });
  rodar(JS, n);
  passar(n);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  n.apertar({ key: 'Escape' });
  assert.equal(n.despachos.length, 0, 'gravar {} + a chave apagaria as preferências da pessoa');
  // o Chatwoot terminou de carregar: agora a gaveta que ele lembrava aberta é fechada UMA vez, sem perder as outras chaves
  Object.assign(n.ui, { ...PREFS, is_contact_sidebar_open: true });
  passar(n);
  passar(n);
  assert.equal(n.despachos.length, 1);
  assert.equal(n.ui.is_contact_sidebar_open, false);
  assert.equal(n.ui.editor_message_key, 'enter');
  assert.equal(n.ui.signature, 'Att.');
});

test('usuário carregado com preferências realmente vazias ({}): o fechamento não grava (nada a fechar); Ctrl+Alt+P grava só a chave da gaveta', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', semUi: true });
  rodar(JS, n);
  assert.equal(n.despachos.length, 0);
  n.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(JSON.stringify(n.ui), JSON.stringify({ is_contact_sidebar_open: true }));
});

// ── Enter envia (OK do João): proteções ──────────────────────────────────────────────────────────────────────────────────────────
test('Enter envia com o modo ligado na conta: clica o botão do Chatwoot e o rótulo vira «Enviar (↵)»; a preferência Enter/Ctrl+Enter do perfil NÃO é tocada', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Enviar (CTRL + ↵)', uiExtra: { editor_message_key: 'cmd_enter' } });
  rodar(JS, n);
  const e = editor();
  assert.equal(n.apertar({ key: 'Enter', target: e.alvo }).prevenido, true);
  assert.equal(e.enviar.clicks, 1);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Enviar (↵)');
  assert.equal(n.despachos.length, 0, 'nenhuma gravação de preferência');
  assert.equal(n.ui.editor_message_key, 'cmd_enter');
});

test('IME: durante a composição (isComposing ou keyCode 229) o Enter NÃO envia nem é engolido', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const a = n.apertar({ key: 'Enter', target: e.alvo, isComposing: true });
  const b = n.apertar({ key: 'Process', keyCode: 229, target: e.alvo });
  const c = n.apertar({ key: 'Enter', keyCode: 229, target: e.alvo });
  for (const r of [a, b, c]) { assert.equal(r.prevenido, false); assert.equal(r.parou, false); }
  assert.equal(e.enviar.clicks, 0);
});

test('nota privada também envia com Enter, pelo MESMO botão do Chatwoot (que decide se vai como nota); nunca um segundo caminho de envio', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', botaoEnviar: 'Adicionar nota (CTRL + ↵)' });
  rodar(JS, n);
  const e = editor();
  n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(e.enviar.clicks, 1);
  assert.equal(n.enviar!.getAttribute('data-dd-enviar'), 'Adicionar nota (↵)');
  // a ÚNICA exceção ao «nenhum evento sintético» é a setinha do balão (abrirMenuDoBalao), que só abre o menu nativo com um «contextmenu»; o teste da setinha confere isso
  const semSeta = JS.slice(0, JS.indexOf('function abrirMenuDoBalao')) + JS.slice(JS.indexOf('function marcarSeta'));
  assert.ok(JS.includes('function abrirMenuDoBalao') && JS.slice(JS.indexOf('function abrirMenuDoBalao'), JS.indexOf('function marcarSeta')).match(/\.dispatchEvent\(/g)!.length === 1);
  assert.ok(!/\/api\/|\.send\(|submit\(\)|requestSubmit|dispatchEvent|new KeyboardEvent/.test(semSeta.split("'/api/v1/accounts/'").join('').split("'/api/public/funil/esperando?conta='").join('').split("'/api/public/funil/resgate/acesso?conta='").join('')), 'só o clique no botão; nenhum envio próprio nem tecla sintética (a única rota é a API de atributos da etapa)');
});

test('foco no campo de busca da lista aberta (respostas prontas, menção, variável) ou em botão (emoji): o Enter não é do modo', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor();
  const campoDaLista = { closest: (sel: string) => (sel === '.ProseMirror' ? null : null) }; // <input> do popup: fora do editor
  const botaoEmoji = { closest: () => null };
  assert.equal(n.apertar({ key: 'Enter', target: campoDaLista }).prevenido, false);
  assert.equal(n.apertar({ key: 'Enter', target: botaoEmoji }).prevenido, false);
  assert.equal(e.enviar.clicks, 0);
});

test('lista aberta (respostas prontas, menção, emoji): o Enter é dela, mesmo com a opção do Enter ligada; lista escondida não bloqueia', () => {
  const aberta = navegador({ path: '/app/accounts/4/conversations/3', listaAberta: true });
  rodar(JS, aberta);
  const e1 = editor();
  assert.equal(aberta.apertar({ key: 'Enter', target: e1.alvo }).prevenido, false);
  assert.equal(e1.enviar.clicks, 0);
  const fechada = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, fechada);
  const e2 = editor();
  assert.equal(fechada.apertar({ key: 'Enter', target: e2.alvo }).prevenido, true);
  assert.equal(e2.enviar.clicks, 1);
});

test('Copiloto aberto (sem botão «Enviar» type=submit): o Enter NÃO é engolido nem prevenido, segue para o Chatwoot; falha aberto', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  const e = editor({ semBotao: true });
  const r = n.apertar({ key: 'Enter', target: e.alvo });
  assert.equal(r.prevenido, false, 'sem botão não há o que clicar: o Enter fica com quem o trata');
  assert.equal(r.parou, false);
  assert.equal(e.enviar.clicks, 0);
  // com botão desabilitado (campo vazio) o Enter segue sendo contido, como antes
  const v = editor({ desabilitado: true });
  assert.equal(n.apertar({ key: 'Enter', target: v.alvo }).prevenido, true);
  assert.equal(v.enviar.clicks, 0);
});

test('Esc: só fecha a gaveta se não houver outra coisa aberta por cima (lista, menu, janela); a gaveta sozinha fecha', () => {
  const com = navegador({ path: '/app/accounts/4/conversations/3', janelaAberta: true });
  rodar(JS, com);
  com.ui.is_contact_sidebar_open = true; // a gaveta está aberta de verdade
  com.apertar({ key: 'Escape' });
  assert.equal(com.despachos.length, 0, 'janela aberta: o Esc é dela');
  assert.equal(com.ui.is_contact_sidebar_open, true);
  const sem = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, sem);
  sem.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(sem.ui.is_contact_sidebar_open, true);
  sem.apertar({ key: 'Escape' });
  assert.equal(sem.ui.is_contact_sidebar_open, false);
});

test('conta fora da lista (ou ?modo=padrao): a gaveta nunca grava preferência, nem pela passada, nem por Esc, nem por Ctrl+Alt+P', () => {
  const fora = navegador({ path: '/app/accounts/5/conversations/3', abertaNoChatwoot: true });
  rodar(JS, fora);
  fora.intervalos.forEach((f) => f());
  fora.apertar({ key: 'Escape' });
  fora.apertar({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true });
  assert.equal(fora.despachos.length, 0);
  assert.equal(fora.ui.is_contact_sidebar_open, true, 'a preferência da pessoa ficou como estava');
  const saiu = navegador({ path: '/app/accounts/4/conversations/3', abertaNoChatwoot: true, storage: { 'dd:modo-whatsapp': 'off' } });
  rodar(JS, saiu);
  saiu.intervalos.forEach((f) => f());
  saiu.apertar({ key: 'Escape' });
  assert.equal(saiu.despachos.length, 0);
});

test('selo «Sofia atendendo»: a regra da linha de 72 px não o apaga (fundo roxo, faixa de 5 px e etiqueta na faixa de cima) e a de passar o mouse não zera o fundo', () => {
  const selo = seloSofiaJs();
  assert.ok(selo.includes('#7C3AED') && selo.includes('rgba(124,58,237,.10)'), 'as cores do selo são as que repetimos aqui');
  const regras = CSS_MODO_WHATSAPP.split('\n');
  const das = (frag: string) => regras.filter((l) => l.includes('[data-dd-sofia]') && l.includes(frag));
  assert.equal(das('background-image:linear-gradient(rgba(124,58,237,.10)').length, 1, 'fundo roxo leve refeito');
  assert.equal(das('box-shadow:inset 5px 0 0 #7C3AED').length, 1, 'faixa lateral refeita');
  assert.equal(das('::after{top:0;left:76px}').length, 1, 'etiqueta na linha de 72 px: topo, alinhada ao nome (a 76 px)');
  assert.equal(das('>div:nth-child(2){justify-content:flex-end').length, 1, 'o texto da linha desce para não ficar por baixo da etiqueta');
  // todas começam pela mesma especificidade da linha (ou maior): ganham da regra `background:transparent` / `padding:0`
  for (const l of [...das('background-image'), ...das('::after')]) assert.ok(l.startsWith('html[data-dd-wa]:not([data-dd-wa-exp]) .conversations-list .conversation[data-dd-sofia]'), l.slice(0, 100));
  assert.ok(CSS_MODO_WHATSAPP.includes('>div:nth-child(2)>div.absolute~div{display:none}'), 'a linha de etiquetas não estoura as 72 px (some da vista, fica no DOM para o selo)');
  // o hover/ativo troca só a COR de fundo (o atalho `background` zeraria o fundo roxo)
  const hover = regras.find((l) => l.includes(':hover') && l.includes('.conversations-list .conversation'));
  assert.ok(hover && hover.includes('background-color:var(--dd-wa-hover)!important') && !/[{;]background:/.test(hover), hover);
});

// ── custo: formatadores em cache e nada refeito sem mudança ─────────────────────────────────────────────────────────────────────
test('custo por segundo: os formatadores Intl são criados UMA vez (não por mensagem, não por passada) e sem mudança nada é refeito', () => {
  const mensagens: Msg[] = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, created_at: meioDia(i % 9) + i, message_type: i % 2 }));
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens });
  rodar(JS, n);
  const aposPrimeira = n.intl.n;
  assert.ok(aposPrimeira > 0 && aposPrimeira <= 4, `formatadores criados: ${aposPrimeira}`);
  for (let i = 0; i < 20; i++) passar(n);
  assert.equal(n.intl.n, aposPrimeira, '20 passadas depois: nenhum formatador novo');
  // uma mensagem nova entra: só reprocessa, sem formatador novo
  n.chat.messages.push({ id: 301, created_at: meioDia(0) + 999, message_type: 0 });
  const c = new No('div'); c.setAttribute('data-message-id', '301'); c.props['time'] = new No('time'); n.containers.push(c);
  passar(n);
  assert.equal(n.intl.n, aposPrimeira);
  assert.match(String((c.props['time'] as No).getAttribute('data-dd-hora')), /^\d{2}:\d{2}$/);
});

// ── a barra lateral só abre no CLIQUE do ☰ (decisão do João, 05/12): mouse e foco não abrem; a dica mostra o nome do ícone ───────────────────────
const MENU = 'data-dd-wa-menu';
/** Um item de 1º nível da barra do Chatwoot: <a title=…><div ícone/><div>nome</div></a>. `grupo` = tem sublista (<ul>) logo depois, como «Conversas». */
function itemDaBarra(nome: string, titulo = nome, grupo = false): No {
  const a = new No('a');
  if (titulo) a.setAttribute('title', titulo);
  const icone = new No('div'); const rotulo = new No('div'); rotulo.textContent = nome;
  a.children = [icone, rotulo];
  if (grupo) a.nextElementSibling = { tagName: 'UL' };
  return a;
}
/** Alvo de evento de mentira: `closest(seletor)` devolve o que o mapa disser. */
const alvoDe = (mapa: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ closest: (sel: string) => mapa[sel] ?? null, ...extra });
const achar = (n: ReturnType<typeof navegador>, atributo: string) => [...n.body.filhos, ...(n.barraNo?.filhos ?? [])].find((f) => f.hasAttribute(atributo)) ?? null;
function comBarra(extra: Partial<Parameters<typeof navegador>[0]> = {}) {
  const itens = [itemDaBarra('☀️ Hoje', 'Contatos'), itemDaBarra('Conversas', 'Conversas', true), itemDaBarra('Tarefas')];
  const n = navegador({ path: '/app/accounts/4/conversations/3', barra: true, itens, ...extra });
  rodar(JS, n);
  return { n, itens, hoje: itens[0]!, conversas: itens[1]!, tarefas: itens[2]!, btn: achar(n, 'data-dd-wa-menu-btn')!, aberto: () => n.attrs.has(MENU) };
}

test('o ☰ nasce como 1º filho da PRÓPRIA barra do Chatwoot (1º no Tab, sem vão, acompanha o aviso de versão), é um botão com «Abrir menu» e aria-expanded; só com a barra na tela', () => {
  const { n, btn } = comBarra();
  assert.ok(btn, 'o botão existe');
  assert.equal(btn.tag, 'button');
  assert.equal(btn.getAttribute('aria-label'), 'Abrir menu');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(btn.hidden, false, 'em computador aparece');
  assert.equal(n.barraNo!.filhos[0], btn, 'o 1º filho da barra: primeiro na ordem do Tab, no fluxo (não fixo na tela)');
  assert.equal(n.body.filhos.some((f) => f.hasAttribute('data-dd-wa-menu-btn')), false, 'não fica solto no <body>');
  assert.ok(achar(n, 'data-dd-wa-scrim'), 'a camada que escurece o resto existe no <body> (vazia até abrir)');
  passar(n); passar(n);
  assert.equal(n.barraNo!.filhos.filter((f) => f.hasAttribute('data-dd-wa-menu-btn')).length, 1, 'nunca duplica');
  // o Vue refez a barra (nó novo): o ☰ volta para ela na passada seguinte, o mesmo botão
  const nova = n.trocarBarra();
  passar(n);
  assert.equal(nova.filhos[0], btn, 'o ☰ acompanha a barra nova');
  const semBarra = navegador({ path: '/app/accounts/4/conversations/3' }); // login, tela sem menu
  rodar(JS, semBarra);
  assert.equal(achar(semBarra, 'data-dd-wa-menu-btn'), null);
  assert.equal(semBarra.attrs.has('data-dd-wa'), true, 'o resto do modo segue');
});

test('PASSAR O MOUSE e PEGAR FOCO NÃO abrem a barra: só a dica com o NOME do ícone (o do próprio item, não o title errado); sai ao tirar o mouse', () => {
  const { n, hoje, tarefas, aberto } = comBarra();
  n.disparar('mouseover', { target: alvoDe({ [ITEM]: hoje }) });
  assert.equal(aberto(), false, 'mouse no ícone não abre nada');
  const dica = achar(n, 'data-dd-wa-dica')!;
  assert.equal(dica.textContent, '☀️ Hoje', 'o nome vem do texto do item: o title herdado do menu.js diz «Contatos»');
  assert.equal(dica.hidden, false);
  assert.equal(dica.getAttribute('role'), 'tooltip');
  assert.equal(dica.style.left, '74px'); assert.equal(dica.style.top, '220px');
  n.disparar('mouseout', {});
  assert.equal(dica.hidden, true);
  n.disparar('focusin', { target: alvoDe({ [ITEM]: tarefas }) });
  assert.equal(aberto(), false, 'foco por teclado também não abre a barra inteira');
  assert.equal(dica.textContent, 'Tarefas'); assert.equal(dica.hidden, false, 'o foco do teclado mostra o nome');
  n.disparar('focusout', {});
  assert.equal(dica.hidden, true);
  // foco que não é «visível» (clique do mouse num botão) não mostra dica
  n.disparar('focusin', { target: alvoDe({ [ITEM]: tarefas }, { matches: () => false }) });
  assert.equal(dica.hidden, true);
  // mouse em outra coisa: nada
  n.disparar('mouseover', { target: alvoDe({}) });
  assert.equal(dica.hidden, true);
  assert.equal(n.despachos.length, 0);
});

test('a dica do ☰ diz «Menu»; com a barra aberta não há dica (os nomes já estão à vista)', () => {
  const { n, btn, hoje } = comBarra();
  n.disparar('mouseover', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(achar(n, 'data-dd-wa-dica')!.textContent, 'Menu');
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(achar(n, 'data-dd-wa-dica')!.hidden, true, 'abrir esconde a dica');
  n.disparar('mouseover', { target: alvoDe({ [ITEM]: hoje, [BARRA]: {} }) });
  assert.equal(achar(n, 'data-dd-wa-dica')!.hidden, true);
});

test('o nome de cada ícone vira aria-label (o title nativo, às vezes errado, sai e fica guardado); ao sair do modo tudo volta como estava', () => {
  const { n, hoje, tarefas } = comBarra();
  assert.equal(hoje.getAttribute('aria-label'), '☀️ Hoje');
  assert.equal(hoje.hasAttribute('title'), false, 'o title errado («Contatos») não aparece como dica nativa');
  assert.equal(hoje.getAttribute('data-dd-wa-titulo'), 'Contatos');
  assert.equal(tarefas.getAttribute('aria-label'), 'Tarefas');
  n.location.pathname = '/app/accounts/5/conversations/3'; // saiu do modo
  passar(n);
  assert.equal(hoje.getAttribute('title'), 'Contatos', 'o title original volta');
  assert.equal(hoje.hasAttribute('aria-label'), false);
  assert.equal(hoje.hasAttribute('data-dd-wa-nome'), false);
  assert.equal(achar(n, 'data-dd-wa-menu-btn')!.hidden, true, 'o ☰ some fora do modo');
});

test('CLIQUE no ☰ abre (atributo no <html> + aria-expanded) e clicar de novo fecha', () => {
  const { n, btn, aberto } = comBarra();
  const noBtn = alvoDe({ '[data-dd-wa-menu-btn]': btn });
  n.disparar('click', { target: noBtn });
  assert.equal(aberto(), true);
  assert.equal(n.attrs.get(MENU), '1');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  n.disparar('click', { target: noBtn });
  assert.equal(aberto(), false);
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(n.despachos.length, 0, 'abrir e fechar a barra não grava nada no Chatwoot');
});

test('Esc fecha a barra (e devolve o foco ao ☰ se ele estava dentro dela); com a barra aberta o Esc NÃO mexe na gaveta; com janela por cima o Esc é dela', () => {
  const dentro = alvoDe({ [BARRA]: {} });
  const { n, btn, aberto } = comBarra({ foco: dentro });
  n.ui.is_contact_sidebar_open = true; // gaveta do contato aberta ao mesmo tempo
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(aberto(), true);
  n.apertar({ key: 'Escape' });
  assert.equal(aberto(), false);
  assert.equal(btn.focos, 1, 'o foco volta ao ☰');
  assert.equal(n.ui.is_contact_sidebar_open, true, 'o 1º Esc fechou só a barra');
  assert.equal(n.despachos.length, 0);
  n.apertar({ key: 'Escape' });
  assert.equal(n.ui.is_contact_sidebar_open, false, 'o 2º Esc fecha a gaveta, como sempre');

  const com = comBarra({ janelaAberta: true });
  com.n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': com.btn }) });
  com.n.apertar({ key: 'Escape' });
  assert.equal(com.aberto(), true, 'menu/lista/janela aberta por cima: o Esc é dela');
  // foco fora da barra: não rouba o foco
  const fora = comBarra({ foco: alvoDe({}) });
  fora.n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': fora.btn }) });
  fora.n.apertar({ key: 'Escape' });
  assert.equal(fora.btn.focos, 0);
});

test('CLIQUE FORA fecha (a camada escura e qualquer ponto fora da barra); clique dentro da barra, em área que não é item, não fecha', () => {
  const { n, btn, aberto } = comBarra();
  const abrir = () => n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  abrir();
  n.disparar('click', { target: alvoDe({ [BARRA]: {} }) }); // perfil, pesquisa, espaço vazio da barra
  assert.equal(aberto(), true);
  n.disparar('click', { target: alvoDe({}) }); // a lista, a conversa ou a camada escura: fora da barra
  assert.equal(aberto(), false);
  abrir();
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-scrim]': {} }) });
  assert.equal(aberto(), false, 'a camada escura fecha');
});

test('item que LEVA A OUTRA TELA fecha a barra; abrir/fechar GRUPO (cabeçalho com sublista, botão com aria-expanded) NÃO fecha', () => {
  const { n, btn, aberto, tarefas, conversas } = comBarra();
  const abrir = () => n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  abrir();
  // «Pastas», «Etiquetas», «Canais»: <button aria-expanded>
  n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'button[aria-expanded]': {}, 'a[href]': null }) });
  assert.equal(aberto(), true, 'botão de grupo não fecha');
  // «Conversas»: <a href> com <ul> logo depois (cabeçalho de grupo)
  n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'a[href]': conversas }) });
  assert.equal(aberto(), true, 'cabeçalho de grupo não fecha');
  // o botão de abrir/fechar que mora DENTRO de um link (o do «Hoje»): é grupo, não navegação
  n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'button[aria-expanded]': {}, 'a[href]': tarefas }) });
  assert.equal(aberto(), true);
  // «Tarefas»: link folha, leva a outra tela
  n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'a[href]': tarefas }) });
  assert.equal(aberto(), false, 'item que navega fecha');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  // com a barra FECHADA o clique num ícone do trilho segue o link e não abre nada
  n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'a[href]': tarefas }) });
  assert.equal(aberto(), false);
});

test('celular (< 768 px): sem ☰, sem dica, o clique não abre nada; se a janela encolhe com a barra aberta, ela fecha e o menu do Chatwoot assume', () => {
  const cel = comBarra({ larguraTela: 360 });
  assert.equal(cel.btn.hidden, true, 'o ☰ fica escondido');
  cel.n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': cel.btn }) });
  assert.equal(cel.aberto(), false);
  cel.n.disparar('mouseover', { target: alvoDe({ [ITEM]: cel.tarefas }) });
  assert.equal(achar(cel.n, 'data-dd-wa-dica'), null, 'a dica nem nasce');

  const { n, btn, aberto } = comBarra();
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(aberto(), true);
  (n.ctx.window as { matchMedia: (q: string) => { matches: boolean } }).matchMedia = () => ({ matches: false });
  passar(n);
  assert.equal(aberto(), false);
  assert.equal(btn.hidden, true);
});

test('conta fora da lista (ou ?modo=padrao): nenhum ☰, nenhuma dica, o clique não faz nada e nenhum atributo da barra aparece', () => {
  const fora = comBarra({ path: '/app/accounts/5/conversations/3' });
  assert.ok(!fora.btn, 'sem ☰');
  fora.n.disparar('mouseover', { target: alvoDe({ [ITEM]: fora.tarefas }) });
  fora.n.disparar('click', { target: alvoDe({ [BARRA]: {}, 'a[href]': fora.tarefas }) });
  assert.equal(fora.aberto(), false);
  assert.equal(achar(fora.n, 'data-dd-wa-dica'), null);
  assert.equal(fora.tarefas.hasAttribute('aria-label'), false, 'nada de aria-label em conta fora da lista');
  assert.equal(fora.tarefas.getAttribute('title'), 'Tarefas');
  const saiu = comBarra({ storage: { 'dd:modo-whatsapp': 'off' } });
  assert.ok(!saiu.btn, 'sem ☰');
});

test('CSS da barra: NENHUMA regra abre a barra por :hover nem :focus-within (só o atributo do ☰); aberta fica por cima da lista (z-index, sombra, borda); a camada escurece', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n');
  for (const l of linhas) {
    assert.ok(!/aside:has\(~main\)(:hover|:focus-within|:not\(:hover\)|:not\(:focus-within\))/.test(l), `a barra não pode abrir/fechar por hover/foco: ${l.slice(0, 120)}`);
    if (l.includes('width:224px')) assert.ok(l.startsWith('html[data-dd-wa][data-dd-wa-menu] aside:has(~main){'), `a barra de 224 px só com o atributo do ☰: ${l.slice(0, 100)}`);
  }
  const aberta = linhas.find((l) => l.includes('width:224px'))!;
  assert.ok(/z-index:\d{4,10};/.test(aberta) && aberta.includes('box-shadow:') && aberta.includes('border-width:0 1px 0 0!important') && aberta.includes('margin-right:-160px'), 'por cima da lista: sombra, borda clara e a coluna segue com 64 px');
  const trilho = linhas.filter((l) => l.startsWith('html[data-dd-wa]:not([data-dd-wa-menu]) aside:has(~main)'));
  assert.ok(trilho.length >= 8, 'as regras do trilho valem só com a barra fechada');
  // a camada escura: só aparece com a barra aberta e cobre a tela, abaixo da barra (a ordem exata é conferida no teste de z-index)
  const camada = linhas.filter((l) => l.includes('[data-dd-wa-scrim]'));
  assert.ok(camada.some((l) => /position:fixed;inset:0;z-index:\d{4,10};background:rgba\(0,0,0,/.test(l)));
  assert.ok(camada.some((l) => l.startsWith('html[data-dd-wa][data-dd-wa-menu] [data-dd-wa-scrim]{display:block}')));
  // o ☰ e a camada não existem no celular: escondidos fora do @media de 768 px
  const fora = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.indexOf('}\n@media (min-width:1300px)'));
  assert.ok(fora.includes('html[data-dd-wa] [data-dd-wa-menu-btn],html[data-dd-wa] [data-dd-wa-scrim]{display:none}'));
  const dentro = CSS_MODO_WHATSAPP.slice(0, CSS_MODO_WHATSAPP.indexOf('}\n@media (min-width:1300px)'));
  assert.ok(dentro.includes('[data-dd-wa-menu-btn]:not([hidden]){display:block}'));
  // foco visível no trilho (o foco não abre mais a barra, então o anel tem de aparecer)
  assert.ok(CSS_MODO_WHATSAPP.includes('nav a:focus-visible{outline:2px solid var(--dd-wa-foco)'));
  // sem imagem nem ícone de terceiros no ☰: as 3 barras são gradientes
  assert.ok(!/url\(|<svg/i.test(camada.join('')));
});

test('SEM a chave o menu.js segue idêntico (nada da barra vaza para ele); COM a chave o JS tem o ☰, a camada e a dica', () => {
  const sem = comChave(undefined, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  for (const marca of ['data-dd-wa-menu', 'data-dd-wa-scrim', 'data-dd-wa-dica', 'Abrir menu']) assert.ok(!sem.includes(marca), `«${marca}» vazou para o menu.js sem a chave`);
  const com = comChave('5', () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  for (const marca of ['data-dd-wa-menu-btn', 'data-dd-wa-scrim', 'data-dd-wa-dica', 'Abrir menu', 'aria-expanded']) assert.ok(com.includes(marca), marca);
});

// ── o cabeçalho da conversa é o REAL, não «o 1º filho»: o selo da Sofia e a faixa «Pausar a Sofia» entram como 1º filho e não podem ganhar o estilo dele ─────────────────────
test('CABEÇALHO: o seletor casa com o cabeçalho real (o que tem .actions--container) e NÃO com o selo da Sofia nem com a faixa de pausa que entram como 1º filho; estado vazio também não casa', () => {
  // as marcas que cada módulo grava: lidas dos arquivos deles, para o teste quebrar se alguém renomear
  const selo = seloSofiaJs();
  const marcaSelo = /BARRA = '(data-dd-[a-z-]+)'/.exec(selo)?.[1];
  assert.equal(marcaSelo, 'data-dd-sofia-barra', 'o selo marca a faixa com data-dd-sofia-barra');
  // a faixa «Pausar a Sofia» (PR #473) ainda não está na main: quando o arquivo chegar, a marca dela tem de continuar a que o seletor exclui
  const arqPausar = new URL('./chatwoot-botao-pausar.ts', import.meta.url);
  if (existsSync(arqPausar)) assert.match(readFileSync(arqPausar, 'utf8'), /BARRA = 'data-dd-pausar'/, 'a faixa de pausa marca com data-dd-pausar');
  const cabec = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('{min-height:64px;padding:0 16px!important'))!.split('{')[0]!;
  assert.equal(cabec, 'html[data-dd-wa] .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])');
  // um modelo mínimo da coluna da conversa: [faixa do selo, faixa da pausa, cabeçalho real, corpo]. Não há motor de seletores com `:has` nas dependências, então aqui a regra é conferida
  // por uma implementação direta do que o seletor diz; a prova no motor de verdade (Chrome, DOM do Chatwoot 4.19.1 com o selo como 1º filho) são as capturas do PR
  type Filho = { marcas: string[]; temAcoes: boolean };
  const casa = (f: Filho) => f.temAcoes && !f.marcas.includes('data-dd-sofia-barra') && !f.marcas.includes('data-dd-pausar');
  const seloF: Filho = { marcas: ['data-dd-sofia-barra'], temAcoes: false };
  const pausaF: Filho = { marcas: ['data-dd-pausar'], temAcoes: false };
  const real: Filho = { marcas: [], temAcoes: true };
  const corpo: Filho = { marcas: [], temAcoes: false };
  assert.deepEqual([seloF, pausaF, real, corpo].map(casa), [false, false, true, false], 'só o cabeçalho real casa, esteja onde estiver na ordem');
  assert.deepEqual([real, corpo].map(casa), [true, false], 'sem faixas o cabeçalho segue casando (era o 1º filho)');
  assert.deepEqual([{ marcas: [], temAcoes: false }].map(casa), [false], 'estado vazio (só a ilustração): não casa');
  // mesmo com o selo E a faixa de pausa por cima, as faixas mantêm o estilo delas: nenhuma regra do modo as alcança
  const regras = CSS_MODO_WHATSAPP.split('\n').filter((l) => l.includes('.conversation-details-wrap>div'));
  for (const l of regras) assert.ok(!/first-child(?!:not|\))/.test(l.replace(/>div:only-child>div:first-child/g, '').replace(/>div\.border-b\.h-10 li:first-child/g, '')), `regra escolhe filho por posição: ${l.slice(0, 120)}`);
});

// ── a barra aberta fica POR CIMA das telas do menu.js (Hoje, Funil, Tarefas…); foco, Esc e dica ──────────────────────────────────────────────────────────────────────────────────
test('Z-INDEX em DOIS degraus: com uma tela do menu.js aberta, barra/camada/dica ficam ACIMA dela (valor LIDO do funil.controller); sem tela, ficam ABAIXO do balão e das janelas do Chatwoot (9999/9990)', () => {
  const fonte = readFileSync(new URL('../controllers/funil.controller.ts', import.meta.url), 'utf8');
  const linha = fonte.split('\n').find((l) => l.includes('cam.style.cssText') && l.includes('position:fixed'))!;
  assert.ok(linha, 'a tela do menu.js continua sendo criada com cam.style.cssText');
  const tela = Number(/z-index:(\d+)/.exec(linha)![1]);
  assert.ok(tela > 1_000_000_000, `a tela do menu.js está num z-index altíssimo (${tela})`);
  // e o <html> ganha `dd-tela-aberta` enquanto ela está aberta: é o gatilho do degrau alto
  assert.ok(fonte.includes("classList.toggle('dd-tela-aberta', !!ativo)"), 'o menu.js marca dd-tela-aberta no <html>');
  const altos = [...fonte.matchAll(/z-index:(\d{9,10})/g)].map((m) => Number(m[1]));
  const z = (re: RegExp) => Number(re.exec(CSS_MODO_WHATSAPP)![1]);
  const T = 'html\\[data-dd-wa\\]\\.dd-tela-aberta';
  // degrau NORMAL (sem tela aberta)
  const barra = z(/html\[data-dd-wa\]\[data-dd-wa-menu\] aside:has\(~main\)\{[^}]*z-index:(\d+)/);
  const camada = z(/html\[data-dd-wa\] \[data-dd-wa-scrim\]\{position:fixed;inset:0;z-index:(\d+)/);
  const dica = z(/html\[data-dd-wa\] \[data-dd-wa-dica\]\{position:fixed;z-index:(\d+)/);
  const JANELAS_CHATWOOT = 9990; // .modal-mask; o balão (Popover.vue) é 9999
  for (const [nome, v] of [['barra aberta', barra], ['camada', camada], ['dica', dica]] as const) assert.ok(v < JANELAS_CHATWOOT && v > 100, `${nome} (${v}) tem de ficar ABAIXO das janelas/balão do Chatwoot (${JANELAS_CHATWOOT}) e acima da lista`);
  assert.ok(camada < barra && barra < dica, 'normal: camada < barra < dica');
  // degrau ALTO (tela do menu.js aberta)
  const barraT = z(new RegExp(`${T}\\[data-dd-wa-menu\\] aside:has\\(~main\\)\\{z-index:(\\d+)`));
  const camadaT = z(new RegExp(`${T} \\[data-dd-wa-scrim\\]\\{z-index:(\\d+)`));
  const dicaT = z(new RegExp(`${T} \\[data-dd-wa-dica\\]\\{z-index:(\\d+)`));
  const sobreT = z(new RegExp(`${T}\\[data-dd-wa-menu\\] \\[data-popover-content\\],[^{]*\\.modal-mask\\{z-index:(\\d+)!important`));
  for (const [nome, v] of [['barra aberta', barraT], ['camada', camadaT], ['balão/janelas do Chatwoot', sobreT], ['dica', dicaT]] as const) {
    assert.ok(v > tela, `${nome} (${v}) tem de ficar ACIMA da tela do menu.js (${tela})`);
    assert.ok(v <= 2147483647, `${nome} passa do teto do navegador`);
    for (const x of altos) assert.ok(v > x, `${nome} (${v}) acima de ${x}`);
  }
  assert.ok(camadaT < barraT && barraT < sobreT && sobreT < dicaT, 'com tela: camada < barra < balão/janelas do Chatwoot < dica');
  // o ☰ mora dentro da barra (herda o z-index dela): nada de ☰ fixo na tela
  const btn = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('>[data-dd-wa-menu-btn]{'))!;
  assert.ok(btn && !btn.includes('position:fixed'), 'o ☰ está no fluxo da barra');
  assert.ok(!/\[data-dd-wa-menu-btn\]\{position:fixed/.test(CSS_MODO_WHATSAPP));
  // o degrau alto só vale com a tela aberta (e o do balão só com o menu aberto): nenhuma regra solta com z-index ≥ 10 dígitos fora delas
  for (const l of CSS_MODO_WHATSAPP.split('\n')) if (/z-index:\d{10}/.test(l)) assert.ok(l.startsWith('html[data-dd-wa].dd-tela-aberta'), `z-index alto fora do degrau da tela: ${l.slice(0, 100)}`);
});

test('BALÃO «Nova conversa» e janelas do Chatwoot: clicar neles, COM a barra aberta, NÃO a fecha — com e sem tela do menu.js aberta; o foco que vai para eles também não', () => {
  for (const comTela of [false, true]) {
    const { n, btn, aberto } = comBarra();
    n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
    assert.equal(aberto(), true);
    const SOBRE = '[data-popover-content],.modal-mask';
    n.disparar('click', { target: alvoDe({ [SOBRE]: {} }) }); // dentro do balão, ou na janela do Chatwoot
    assert.equal(aberto(), true, `clique no balão/janela não fecha a barra (tela do menu.js ${comTela ? 'aberta' : 'fechada'})`);
    n.disparar('focusout', { target: alvoDe({ [BARRA]: {} }), relatedTarget: alvoDe({ [SOBRE]: {} }) });
    assert.equal(aberto(), true, 'foco do lápis para dentro do balão não é «sair da barra»');
    // fora de tudo continua fechando
    n.disparar('click', { target: alvoDe({}) });
    assert.equal(aberto(), false);
  }
});

test('foco: só FECHA quando o foco estava DENTRO da barra e foi para fora (Safari/Firefox do Mac: clique não dá foco a botão — troca de foco fora da barra não pode fechá-la)', () => {
  const { n, btn, aberto } = comBarra();
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  n.disparar('focusout', { target: alvoDe({}), relatedTarget: alvoDe({}) }); // foco que já estava FORA da barra anda para outro lugar fora
  assert.equal(aberto(), true, 'troca de foco fora da barra não fecha');
  n.disparar('focusout', { target: alvoDe({ [BARRA]: {} }), relatedTarget: alvoDe({}) });
  assert.equal(aberto(), false, 'saiu da barra: fecha');
});

test('o ☰ vira «Fechar menu» com a barra aberta e volta a «Abrir menu»; se a barra SAI da tela com o menu aberto, a camada some junto', () => {
  const { n, btn, aberto } = comBarra();
  assert.equal(btn.getAttribute('aria-label'), 'Abrir menu');
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(btn.getAttribute('aria-label'), 'Fechar menu');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(btn.getAttribute('aria-label'), 'Abrir menu');
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(aberto(), true);
  n.tirarBarra(); // a rota mudou para uma tela sem o menu (login…)
  passar(n);
  assert.equal(aberto(), false, 'sem barra na tela não há menu aberto: a camada (que depende do atributo) some');
  assert.equal(btn.getAttribute('aria-label'), 'Abrir menu');
});

test('com a barra aberta, o foco que SAI dela (Tab além do último item) a fecha; foco que fica dentro, ou que não vai a lugar nenhum, não', () => {
  const { n, btn, aberto } = comBarra();
  const abrir = () => n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  abrir();
  n.disparar('focusout', { target: alvoDe({}), relatedTarget: alvoDe({ [BARRA]: {} }) });
  assert.equal(aberto(), true, 'foco que anda dentro da barra');
  n.disparar('focusout', { target: alvoDe({}), relatedTarget: null });
  assert.equal(aberto(), true, 'sem destino (clicou na camada): quem fecha é o clique');
  n.disparar('focusout', { target: alvoDe({ [BARRA]: {} }), relatedTarget: alvoDe({}) });
  assert.equal(aberto(), false, 'foco foi para fora da barra');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  // barra fechada: foco fora não faz nada
  n.disparar('focusout', { target: alvoDe({}), relatedTarget: alvoDe({}) });
  assert.equal(aberto(), false);
});

test('Esc com o balão «Nova conversa» (ou janela antiga .modal-mask) aberto é DELE: a barra fica aberta e o Esc segue até o Chatwoot', () => {
  const { n, btn, aberto } = comBarra({ balaoAberto: true });
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(aberto(), true);
  const r = n.apertar({ key: 'Escape' });
  assert.equal(aberto(), true, 'o Esc fecha o balão (Chatwoot), não a barra');
  assert.equal(r.propagou, true, 'o Esc não é parado: o Chatwoot escuta no document (useKeyboardEvents) e fecha o balão');
});

test('Esc esconde a dica (WCAG 1.4.13) e, com a barra aberta, NÃO deixa o Esc chegar à tela do menu.js (que fecharia a tela junto)', () => {
  const { n, btn, tarefas, aberto } = comBarra();
  n.disparar('mouseover', { target: alvoDe({ [ITEM]: tarefas }) });
  const dica = achar(n, 'data-dd-wa-dica')!;
  assert.equal(dica.hidden, false);
  const r = n.apertar({ key: 'Escape' });
  assert.equal(dica.hidden, true, 'a dica some com o Esc');
  assert.equal(r.propagou, true, 'sem barra aberta o Esc segue para quem for (tela do menu.js, gaveta)');
  n.disparar('click', { target: alvoDe({ '[data-dd-wa-menu-btn]': btn }) });
  assert.equal(aberto(), true);
  const r2 = n.apertar({ key: 'Escape' });
  assert.equal(aberto(), false);
  assert.equal(r2.propagou, false, 'o Esc que fechou a barra para aí: a tela «Hoje», «Funil»… por baixo continua aberta');
});

test('o nome do ícone é o do rótulo, sem o contador de não lidas que mora ao lado; title novo escrito pelo Vue substitui o guardado', () => {
  const a = itemDaBarra('Caixa de Entrada', 'Caixa de Entrada');
  const rotulo = a.children[1]!;
  const nome = new No('span'); nome.textContent = 'Caixa de Entrada';
  const contador = new No('span'); contador.textContent = '12';
  rotulo.textContent = 'Caixa de Entrada12';
  rotulo.props['span'] = nome;
  rotulo.querySelector = (sel: string) => (sel === 'span' ? nome : null);
  const { n } = comBarra({ itens: [a] });
  void contador;
  assert.equal(a.getAttribute('data-dd-wa-nome'), 'Caixa de Entrada', 'sem o «12»');
  assert.equal(a.getAttribute('aria-label'), 'Caixa de Entrada');
  n.disparar('mouseover', { target: alvoDe({ [ITEM]: a }) });
  assert.equal(achar(n, 'data-dd-wa-dica')!.textContent, 'Caixa de Entrada');
  // o Vue escreve outro title: o guardado acompanha (ao sair do modo volta o ATUAL, não o velho)
  a.setAttribute('title', 'Caixa (novo)');
  passar(n);
  assert.equal(a.hasAttribute('title'), false);
  n.location.pathname = '/app/accounts/5/conversations/3';
  passar(n);
  assert.equal(a.getAttribute('title'), 'Caixa (novo)');
});

test('anel de foco com contraste ≥ 3:1 (WCAG 1.4.11) contra o trilho, nos dois temas', () => {
  const v = (re: RegExp, de = CSS_MODO_WHATSAPP) => re.exec(de)![1]!;
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
  const razao = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const claro = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa]{--dd-wa-verde'))!;
  const escuro = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa] body.dark,html[data-dd-wa][data-wap-escuro] body{'))!;
  assert.ok(razao(v(/--dd-wa-foco:(#[0-9A-Fa-f]{6})/, claro), v(/--dd-wa-trilho:(#[0-9A-Fa-f]{6})/, claro)) >= 3, 'tema claro');
  assert.ok(razao(v(/--dd-wa-foco:(#[0-9A-Fa-f]{6})/, escuro), v(/--dd-wa-trilho:(#[0-9A-Fa-f]{6})/, escuro)) >= 3, 'tema escuro');
  // e também contra o azul-marinho do menu da instância (#0B122B), que fica sob o trilho em qualquer tema
  assert.ok(razao(v(/--dd-wa-foco:(#[0-9A-Fa-f]{6})/, claro), '#0B122B') >= 3);
  assert.ok(razao(v(/--dd-wa-foco:(#[0-9A-Fa-f]{6})/, escuro), '#0B122B') >= 3);
  assert.ok(!/outline:2px solid var\(--dd-wa-verde\)/.test(CSS_MODO_WHATSAPP), 'nenhum anel usa o verde de marca (2,75:1 no claro)');
});


// ── CRM ENXUTO (prévia aprovada pelo João em 07/12/2026) ───────────────────────────────────────────────────────────────────────────────────────
const linhasCss = CSS_MODO_WHATSAPP.split('\n');
const regra = (trecho: string) => linhasCss.filter((l) => l.includes(trecho));
const NOTA = '.right-bubble[class~="bg-n-solid-amber"]';

test('CRM enxuto: toda regra nova começa em html[data-dd-wa] (sem o atributo nada muda) e o JS novo só roda com o modo ligado na conta', () => {
  const novas = [':has(audio,video,img)', 'unsupported', 'content^="Atribuído a"', NOTA, '.reply-box>div', 'dashboard-app--container', 'dd-modal-', 'div.border-b.h-10', 'data-dd-aberto', 'dd-ver'];
  let achou = 0;
  for (const l of linhasCss) {
    if (!novas.some((t) => l.includes(t))) continue;
    achou++;
    for (const sel of separarSeletores(l.slice(0, l.indexOf('{')))) assert.ok(sel.trim().startsWith('html[data-dd-wa]'), `regra nova fora do escopo: ${sel}`);
  }
  assert.ok(achou >= 33, `as regras novas estão no CSS (${achou})`);
  // o JS novo é do mesmo bloco (modo ligado só nas contas da chave) e só entra se a chave existir
  assert.equal(modoWhatsappJs({} as NodeJS.ProcessEnv), '');
  for (const nome of ['function marcarNotas', 'function atualizarModal', 'function cliqueEnxuto', 'function tecladoEnxuto']) assert.ok(JS.includes(nome), nome);
  assert.ok(JS.includes('if (!ligado()) return;'), 'clique e teclado novos só valem com o modo ligado');
});

test('CRM enxuto: «Conteúdo da mensagem indisponível» vira «📱 Mensagem só no celular»; o balão de uma linha (Facebook/Instagram) não é pego', () => {
  const U = 'html[data-dd-wa] [data-bubble-name="unsupported"]';
  const alvo = U + '>p:first-of-type:not(:only-of-type)';
  assert.ok(regra(U + '{').some((l) => l.includes('border:0!important') && l.includes('background:var(--dd-wa-in)!important')), 'balão branco igual aos outros, sem borda tracejada');
  assert.ok(regra(alvo + '::before').some((l) => l.includes('📱 Mensagem só no celular') && l.includes('font-style:italic')));
  assert.ok(regra(alvo + '::after').some((l) => l.includes('Abra esta conversa no WhatsApp Business para ler.') && l.includes('font-size:12px')));
  assert.ok(regra(alvo + '~p{display:none!important}').length === 1, 'os outros 2 parágrafos (explicação e link da Meta) somem');
  // o balão do modo é flex: o 1º parágrafo cresce e a hora fica à direita (não 3 colunas)
  assert.ok(regra(alvo + '{').some((l) => l.includes('flex:1 1 auto') && l.includes('min-width:0')), 'o parágrafo que sobra ocupa a linha e a hora fica à direita');
  // nenhuma regra de texto atinge o parágrafo único do balão de uma linha
  for (const l of regra('[data-bubble-name="unsupported"]>p')) assert.ok(l.includes(':first-of-type:not(:only-of-type)'), l.slice(0, 120));
});

test('CRM enxuto: «Atribuído a…» vira pílula verde só nessa linha de sistema', () => {
  const l = regra('[data-bubble-name="activity"][content^="Atribuído a"]{')[0]!;
  assert.ok(l, 'regra existe');
  assert.ok(l.includes('background:var(--dd-wa-verde-claro)!important') && l.includes('color:var(--dd-wa-verde-texto)!important') && l.includes('font-weight:600') && l.includes('border:1px solid rgba(29,170,97,.35)'));
  assert.ok(regra('[content^="Atribuído a"]>span::before').some((x) => x.includes('content:"👤 "')));
  assert.equal(regra('[data-bubble-name="activity"]').filter((x) => !x.includes('content^="Atribuído a"')).length, 0, 'as outras linhas de sistema não mudam');
});

test('CRM enxuto: a nota privada pega o token EXATO bg-n-solid-amber (nunca bg-n-solid-amber/70 do balão indisponível) e vira uma linha centralizada, sem rótulo e sem hora', () => {
  const todas = linhasCss.filter((l) => l.includes('bg-n-solid-amber'));
  assert.ok(todas.length >= 8);
  for (const l of todas) assert.ok(l.includes('[class~="bg-n-solid-amber"]') && !/bg-n-solid-amber[^"\]]/.test(l.replace('[class~="bg-n-solid-amber"]', '')), `só o token exato: ${l.slice(0, 100)}`);
  assert.ok(!CSS_MODO_WHATSAPP.includes('bg-n-solid-amber/') && !CSS_MODO_WHATSAPP.includes('class*="bg-n-solid-amber'), 'nada de prefixo nem barra: o balão indisponível usa /70');
  const cont = 'html[data-dd-wa] .message-bubble-container:has(' + NOTA + ')';
  assert.ok(regra(cont + '{').some((l) => l.includes('justify-content:center!important') && l.includes('margin-top:8px!important') && l.includes('margin-bottom:8px!important')));
  assert.ok(regra(cont + '>div:first-child{').some((l) => l.includes('margin:0 auto!important')), 'só o 1º filho é centrado: o .context-menu-wrap irmão quebra o centro');
  assert.ok(!regra('.context-menu-wrap').some((l) => l.includes('bg-n-solid-amber')));
  const n = 'html[data-dd-wa] ' + NOTA;
  assert.ok(regra(n + '{').some((l) => l.includes('max-width:560px!important') && l.includes('text-align:left!important') && l.includes('background:var(--dd-wa-nota-fundo)!important')));
  assert.ok(regra(n + ' .prose-bubble{').some((l) => l.includes('font-size:12.5px!important')));
  assert.ok(regra(n + ' .prose-bubble>p:first-child::before').some((l) => l.includes('content:"🔒 "')), 'o cadeado só no 1º parágrafo');
  assert.ok(!regra('p::before').some((l) => l.includes('🔒') && !l.includes('>p:first-child::before')), 'não em cada parágrafo');
  assert.ok(regra(n + '>div:last-child:not(:first-child)').some((l) => l.includes('display:none!important')), 'sem hora (e nunca esconde o texto se for o único filho)');
});

test('RESPONSIVO: o medidor do painel entra no JS do modo, roda na passada, sai junto com a aparência (dos dois caminhos) e o CSS dele vai no <style>', () => {
  assert.ok(JS.includes(logicaRespJs()), 'o bloco do medidor está no JS');
  assert.ok(!JS.includes('__RESP__'), 'o marcador foi trocado');
  assert.equal((JS.match(/try \{ atualizarResp\(\); \} catch \(e\) \{\}/g) ?? []).length, 1, 'uma chamada por passada');
  assert.equal((JS.split(logicaRespJs()).join('').match(/if \(rsAtivo\) \{ rsAtivo = false;/g) ?? []).length, 2, 'sai quando a aparência «WhatsApp Web» desliga e quando o modo todo desliga');
  assert.ok(CSS_RESP.length > 200 && CSS_MODO_WHATSAPP.length > 0);
  assert.doesNotThrow(() => new vm.Script(JS), 'continua sendo JS válido');
});

test('NOTA na aparência WhatsApp Web: o clique em foto/vídeo/áudio da nota NÃO abre o modal (é da galeria) — o filtro ntClique é chamado antes de ntAbrir; clique no texto abre o modal', () => {
  const clique = JS.slice(JS.indexOf('function cliqueEnxuto'), JS.indexOf('function tecladoEnxuto'));
  const i1 = clique.indexOf('if (!ntClique(t)) return;'), i2 = clique.indexOf('if (ntAbrir(n)) return;'), i3 = clique.indexOf('alternarNota(n); return;');
  assert.ok(i1 > 0 && i2 > i1 && i3 > i2, 'ntClique filtra ANTES de ntAbrir, e a linha que abre e fecha só vem depois');
  assert.ok(clique.indexOf('if (visualWap()) {', clique.indexOf('var n = t.closest(NOTA)')) > 0 && clique.indexOf('if (visualWap()) {', clique.indexOf('var n = t.closest(NOTA)')) < i1, 'só na aparência nova (sem ela o modo antigo segue igual)');
  // o filtro de fato: img/video/audio/campo/link/botão = true para «interativo» => não abre
  const interativo = JS.slice(JS.indexOf('function ntClique'), JS.indexOf('function ntMontar'));
  assert.ok(interativo.includes("closest('a, button, img, video, audio, input, textarea')"), 'imagem e vídeo contam como controle');
});

test('CRM enxuto: nota fechada mostra 2 linhas; clicar (ou Enter/Espaço) alterna data-dd-nota-aberta, com aria-expanded, sem pegar link nem botão', () => {
  const n = 'html[data-dd-wa] ' + NOTA;
  assert.ok(regra(n + ':not([data-dd-nota-aberta]) .prose-bubble{').some((l) => l.includes('-webkit-line-clamp:2') && l.includes('display:-webkit-box!important') && l.includes('overflow:hidden')));
  assert.ok(regra(n + ':not([data-dd-nota-aberta]) .prose-bubble>p{').some((l) => l.includes('display:inline')));
  assert.ok(regra(n + ':focus-visible').length === 1, 'foco visível (WCAG 2.4.7)');
  for (const t of ['data-dd-nota-aberta', "setAttribute('role', 'button')", "setAttribute('tabindex', '0')", "'aria-expanded'", "t.closest('a,button')"]) assert.ok(JS.includes(t), t);
  assert.ok(JS.includes("(e.key === 'Enter' || e.key === ' ')"), 'Enter e Espaço no teclado');
  assert.ok(JS.includes('window.getSelection'), 'arrastar para copiar o texto não abre nem fecha');
  assert.equal((JS_SEM_P2.match(/document\.addEventListener\('click'/g) ?? []).length, 3, 'delegação: um único ouvinte de clique para todas as notas (não um por nota)');
  // sair do modo devolve a nota como estava
  assert.ok(JS.includes("removeAttribute('role')") && JS.includes('limparEnxuto();'));
});

test('CRM enxuto: nota no tema escuro fica legível (âmbar translúcido + texto claro) e no claro tem contraste ≥ 4,5:1', () => {
  const claro = linhasCss.find((l) => l.startsWith('html[data-dd-wa]{--dd-wa-verde'))!;
  const escuro = linhasCss.find((l) => l.startsWith('html[data-dd-wa] body.dark,html[data-dd-wa][data-wap-escuro] body{'))!;
  assert.ok(/--dd-wa-nota-fundo:#FFF5D6;--dd-wa-nota-texto:#6B5B2E/.test(claro));
  assert.ok(/--dd-wa-nota-fundo:rgba\(245,166,35,\.18\);--dd-wa-nota-texto:#F3DFA8/.test(escuro), 'âmbar translúcido com texto claro no escuro');
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
  const razao = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  assert.ok(razao('#6B5B2E', '#FFF5D6') >= 4.5, 'claro');
  // escuro: o âmbar a 18% sobre o fundo da conversa (#0A0A0A) dá ~#2F2007; o texto precisa de 4,5:1 contra isso
  const mistura = (f: number, base: number, topo: number) => Math.round(base * (1 - f) + topo * f);
  const fundo = '#' + [mistura(.18, 10, 245), mistura(.18, 10, 166), mistura(.18, 10, 35)].map((v) => v.toString(16).padStart(2, '0')).join('');
  assert.ok(razao('#F3DFA8', fundo) >= 4.5, 'escuro: ' + fundo);
});

test('CRM enxuto: faixa da Sofia numa linha só (~39 px), título com reticências, frase escondida até abrir e botão mais baixo (26 px) na mesma linha', () => {
  const P = 'html[data-dd-wa] [data-dd-pausar]';
  assert.ok(regra(P + '{').some((l) => l.includes('flex-wrap:nowrap') && l.includes('padding:3px 8px 3px 12px')));
  assert.ok(regra(P + ' .dd-tit{').some((l) => l.includes('white-space:nowrap') && l.includes('text-overflow:ellipsis') && l.includes('overflow:hidden')));
  assert.ok(regra(P + ' .dd-bts button{').some((l) => l.includes('height:26px')));
  assert.ok(regra(P + ' .dd-bts{').some((l) => l.includes('flex-wrap:nowrap')), 'o botão fica sempre na mesma linha');
  assert.ok(regra('html[data-dd-wa] [data-dd-pausar="confirmar"] .dd-tit').some((l) => l.includes('white-space:normal')), 'a pergunta «Pausar?» é lida inteira');
  assert.ok(regra(P + ' button.dd-ver{').some((l) => l.includes('min-height:24px')), 'alvo de toque ≥ 24 px (WCAG 2.5.8)');
  // o título e o botão «ver detalhes» são feitos no chatwoot-botao-pausar (botão de verdade com aria-expanded) e o atributo que os liga é o mesmo nos dois arquivos
  const pausar = readFileSync(new URL('./chatwoot-botao-pausar.ts', import.meta.url), 'utf8');
  assert.ok(pausar.includes("setAttribute('aria-expanded'") && pausar.includes("setAttribute('data-dd-aberto', '1')") && pausar.includes("className = 'dd-ver'"), 'o aviso tem o botão com aria-expanded');
  assert.ok(CSS_MODO_WHATSAPP.includes('[data-dd-aberto]') && !CSS_MODO_WHATSAPP.includes('::after{content:"  ▾'), 'não há mais o texto «ver detalhes» desenhado por CSS (era um ouvinte global na prévia)');
});

test('CRM enxuto: caixa de escrever mais baixa («Enviar por» compacto: 2px 12px e botões de 24 px, o escolhido em verde; Responder/Mensagem Privada 38 px; rodapé 4px 12px 6px)', () => {
  const via = regra('html[data-dd-wa] [data-dd-via]{')[0]!;
  assert.ok(via.includes('padding:2px 12px') && via.includes('gap:2px') && via.includes('border:0'));
  const bt = regra('html[data-dd-wa] [data-dd-via] button{')[0]!;
  assert.ok(bt.includes('height:24px') && bt.includes('border:0') && bt.includes('background:transparent'), 'alvo de toque de 24 px (WCAG 2.2), sem borda');
  const on = regra('html[data-dd-wa] [data-dd-via] button[aria-pressed="true"]{')[0]!;
  assert.ok(on.includes('background:var(--dd-wa-verde-claro)') && on.includes('color:var(--dd-wa-verde-texto)'), 'o número escolhido fica em verde');
  assert.ok(regra('html[data-dd-wa] .reply-box>div:first-child{')[0]!.includes('height:38px!important'));
  assert.ok(regra('html[data-dd-wa] .reply-box>div:last-child{')[0]!.includes('padding:4px 12px 6px!important'));
});

test('CRM enxuto: as abas «Mensagens | Tarefas» viram o botão «Tarefas» (ícone desenhado, sem emoji) e o painel do Dashboard App abre como JANELA que fecha no ✕, no fundo e no Esc', () => {
  const A = 'html[data-dd-wa] .conversation-details-wrap>div.border-b.h-10';
  assert.ok(regra('html[data-dd-wa]:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div.border-b.h-10{').some((l) => l.includes('position:absolute!important') && l.includes('top:calc(var(--dd-wa-cab-topo,0px) + 14px)') && l.includes('right:180px')), 'só sobe para a linha do nome quando a conversa tem folga (sem a marca de LINHA)');
  assert.ok(regra(A + '{').some((l) => l.includes('height:auto!important') && !l.includes('position:absolute')), 'o padrão (celular, tablet, conversa estreita) é a fileira própria, no fluxo');
  // a faixa roxa do selo entra antes do cabeçalho e o empurra: o botão acompanha o topo REAL do cabeçalho (o JS grava --dd-wa-cab-topo) e o botão do contato é do topo das mensagens
  assert.ok(JS.includes('function marcarTopoCabecalho') && JS.includes("setProperty('--dd-wa-cab-topo', v)") && JS.includes("removeProperty('--dd-wa-cab-topo')"));
  assert.ok(regra('.conversation-details-wrap>div.h-full.min-h-0>div.absolute:has(.i-ph-user-bold){top:8px!important;right:8px!important;width:32px;height:32px').length === 1 && regra('.conversation-details-wrap>div.h-full.min-h-0{position:relative}').length === 1);
  // as 3 ferramentas ficam EMPILHADAS (perfil, ⤢, 🕘) no canto de cima da área das mensagens: o JS só mede a área; o CSS põe cada uma no lugar
  assert.ok(JS.includes("'--dd-wa-ferr-topo'") && JS.includes("'--dd-wa-ferr-dir'") && !JS.includes('btnAmplo.style.top') && !/b\.style\.(top|right) =/.test(JS), 'o JS não escreve top/right nos botões: só as variáveis');
  assert.ok(regra('[data-dd-wa-amplo-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 56px)!important}').length === 1 && regra('[data-dd-wa-reg-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 112px)!important').length === 1, '⤢ 56 px e 🕘 112 px abaixo do perfil (cabe o nome curto escrito embaixo de cada círculo)');
  assert.ok(regra(A + ' li:first-child{').some((l) => l.includes('display:none!important')), 'o «Mensagens» some');
  assert.ok(regra(A + ' li a{').some((l) => l.includes('border-radius:9999px')), 'o «Tarefas» vira pílula');
  const ic = regra(A + ' li a::before')[0]!;
  assert.ok(ic.includes('-webkit-mask:url("data:image/svg+xml') && ic.includes('background:var(--dd-wa-verde)') && !ic.includes('📋'), 'ícone list-checks do Lucide pintado de verde por máscara, sem emoji');
  assert.ok(regra(A + ' li a:focus-visible').length === 1);
  // a janela vale para QUALQUER Dashboard App (o seletor é o painel, não a aba «Tarefas»)
  const jan = regra('.dashboard-app--container{')[0]!;
  assert.ok(jan.startsWith('html[data-dd-wa] .conversation-details-wrap>.dashboard-app--container{'));
  for (const t of ['position:fixed!important', 'left:50%!important', 'width:min(920px,86vw)!important', 'height:min(560px,80vh)!important', 'border-radius:14px', 'box-shadow:0 12px 40px']) assert.ok(jan.includes(t), t);
  assert.ok(regra('.conversation-details-wrap:has(>.dashboard-app--container)>div.h-full.min-h-0{display:flex!important}').length === 1, 'as mensagens seguem atrás (o Vue usa v-show)');
  assert.ok(!linhasCss.some((l) => l.includes('dashboard-app--container') && /Tarefas|li a/.test(l.slice(0, l.indexOf('{')))), 'o modal não depende do nome da aba');
  assert.ok(regra('#dd-modal-fundo{')[0]!.startsWith('html[data-dd-wa] #dd-modal-fundo{') && regra('#dd-modal-x{')[0]!.startsWith('html[data-dd-wa] #dd-modal-x{'));
  // o fundo e o ✕ são nós do menu.js; fechar = clicar na aba «Mensagens» (escondida), em qualquer das 3 formas
  for (const t of ["f.id = 'dd-modal-fundo'", "x.id = 'dd-modal-x'", "x.textContent = '✕'", "'Fechar as tarefas (Esc)'", 'ABA_MENSAGENS', "a.click()", "t.id === 'dd-modal-fundo' || t.closest('#dd-modal-x')", "e.key === 'Escape' && modalAberto()"]) assert.ok(JS.includes(t), t);
  // o laço de 1 s continua único; o ÚNICO observador do modo (a tela reage na hora a nó novo) é freado: 1 passada por quadro, janela de 100 ms, takeRecords no fim (ver o teste «OBSERVADOR»)
  assert.equal((JS.match(/new MutationObserver/g) ?? []).length, 1, 'um só observador, o da tela toda (só childList)');
  assert.equal((JS.match(/setInterval\(/g) ?? []).length, 1, 'continua um único laço');
});

test('CRM enxuto: o Esc de dentro do iframe das tarefas também fecha a janela, mas só se o aviso vier do iframe do próprio painel; «aberto» = painel à vista (o Chatwoot o esconde com v-show)', () => {
  assert.ok(JS.includes("d.event !== 'dd:fechar-janela'") && JS.includes('l[i].contentWindow === e.source'), 'confere quem mandou: o iframe do painel aberto');
  assert.ok(JS.includes("window.addEventListener('message', avisoDoPainel, false)"));
  assert.ok(JS.includes('getClientRects().length > 0'), 'painel escondido por display:none não conta como aberto');
  const pagina = readFileSync(new URL('./tarefas-pagina.ts', import.meta.url), 'utf8');
  assert.ok(pagina.includes("postMessage({ event: 'dd:fechar-janela' }, CW)") && pagina.includes("ev.key === 'Escape' && !ev.defaultPrevented && !MENU"), 'a página avisa o pai (na origem do Chatwoot), só como aba da conversa');
});

test('CRM enxuto: a hora fica DENTRO do balão de áudio/vídeo/imagem (coluna, hora embaixo à direita); balão só de texto não é pego', () => {
  const B = 'html[data-dd-wa] :is(.left-bubble,.right-bubble):has(audio,video,img)';
  assert.ok(regra(B + '{').some((l) => l.includes('flex-direction:column!important') && l.includes('align-items:stretch!important')));
  assert.ok(regra(B + '>div.text-xs{').some((l) => l.includes('align-self:flex-end!important') && l.includes('margin:0 12px 6px 0!important') && l.includes('float:none!important')));
  // versão final da prévia: no ÁUDIO sai a moldura `div.p-2` (borda/fundo próprios), e a hora fica abaixo do player sem sobrepor
  const moldura = regra('html[data-dd-wa] :is(.left-bubble,.right-bubble):has(audio)>div.p-2:where(:not(.cursor-pointer)){');
  assert.equal(moldura.length, 1);
  assert.ok(moldura[0]!.includes('border:0!important') && moldura[0]!.includes('background:transparent!important') && moldura[0]!.includes('box-shadow:none!important') && moldura[0]!.includes('padding:4px 6px 0!important'));
  assert.ok(regra(B + '>div.text-xs *{').length === 1);
  // toda regra da hora exige mídia no balão (o balão de texto continua o flex em linha de antes)
  for (const l of linhasCss.filter((x) => x.includes('div.text-xs'))) assert.ok(l.includes(':has(audio,video,img)'), l.slice(0, 100));
  assert.ok(regra('{display:flex;flex-wrap:nowrap;align-items:flex-end;column-gap:4px').length === 1, 'o balão de texto segue como era');
});

test('CRM enxuto: áudio/vídeo/imagem RESPONDENDO a uma mensagem: a citação fica em cima com a barra verde e o player, a transcrição e a hora ficam DENTRO do balão (13/12, «front quebrado»)', () => {
  const B = 'html[data-dd-wa] :is(.left-bubble,.right-bubble):has(audio,video,img)';
  const CIT = '>div.cursor-pointer.rounded-lg:first-child';
  // a coluna do balão de mídia não quebra quando há citação (com quebra, a citação de «flex:0 0 100%» tomava a altura e o resto ia para uma 2ª coluna, fora do balão)
  assert.equal(regra(B + ':has(' + CIT + '){flex-wrap:nowrap!important}').length, 1);
  assert.equal(regra(B + CIT + '{flex:none!important;align-self:stretch!important}').length, 1, 'a citação curta estica na largura do balão (o visual «WhatsApp Web» alinha os filhos à direita)');
  // força da regra (a,b,c) sem :is/:has/:where escondidos: as duas ganham das regras que ligam a quebra e o «100%»
  const forca = (sel: string): number[] => {
    let s = sel.replace(/:where\([^)]*\)/g, '');
    const conta = (re: RegExp) => (s.match(re) || []).length;
    s = s.replace(/:is\(([^)]*)\)/g, (_m, a: string) => a.split(',')[0]!).replace(/:has\(([^)]*)\)/g, (_m, a: string) => ' ' + a.split(',')[0]!.replace(/^>/, ''));
    return [conta(/#[\w-]+/g), conta(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g), conta(/(^|[\s>+~])[a-z][\w-]*/gi)];
  };
  const maior = (a: number[], b: number[]) => a[0]! !== b[0]! ? a[0]! > b[0]! : a[1]! !== b[1]! ? a[1]! > b[1]! : a[2]! > b[2]!;
  const quebraCitacao = 'html[data-dd-wa] :is(.left-bubble,.right-bubble):has(>div.cursor-pointer.rounded-lg:first-child)';
  assert.ok(regra(quebraCitacao + '{flex-wrap:wrap!important}').length === 1, 'a regra da citação em balão de TEXTO continua');
  assert.ok(maior(forca(B + ':has(' + CIT + ')'), forca(quebraCitacao)), 'nowrap ganha da quebra da citação');
  assert.ok(maior(forca(B + ':has(' + CIT + ')'), forca('html[data-dd-wap][data-dd-wa] :is(.left-bubble,.right-bubble)')), 'nowrap ganha da quebra do visual «WhatsApp Web»');
  assert.ok(maior(forca(B + CIT), forca('html[data-dd-wa] :is(.left-bubble,.right-bubble)' + CIT)), 'flex:none ganha do «flex:0 0 100%»');
  // a moldura do player (div.p-2) não pega a citação (o Chatwoot põe p-2 nas duas), senão a barra verde some; e com :where a força dela não muda (a bolha sem citação fica igual)
  const moldura = 'html[data-dd-wa] :is(.left-bubble,.right-bubble):has(audio)>div.p-2:where(:not(.cursor-pointer))';
  assert.equal(regra(moldura + '{border:0!important').length, 1);
  assert.deepEqual(forca(moldura), forca('html[data-dd-wa] :is(.left-bubble,.right-bubble):has(audio)>div.p-2'));
  assert.ok(!linhasCss.some((l) => l.includes(':has(audio)>div.p-2{')), 'nenhuma moldura sem a exceção da citação');
});

test('CRM enxuto: a janela das tarefas fica acima das mensagens e acima da ficha e abaixo do menu.js (z-index 64/65/66: acima da ficha, que é 60, e abaixo dos avisos 70/71; o quadro do menu.js usa 2147483000)', () => {
  assert.ok(regra('#dd-modal-fundo{')[0]!.includes('z-index:64'));
  assert.ok(regra('.dashboard-app--container{')[0]!.includes('z-index:65'));
  assert.ok(regra('#dd-modal-x{')[0]!.includes('z-index:66'));
  // computador (10 de 10, 21/12): o ✕ fica FORA do canto da janela, à direita (sobre o fundo escuro), e não em cima do botão «Tarefas» do cabeçalho; 40 px de toque
  assert.ok(CSS_MODO_WHATSAPP.includes('@media (min-width:768px){') && CSS_MODO_WHATSAPP.includes('html[data-dd-wa] #dd-modal-x{top:7vh;left:calc(50% + min(460px,43vw) + 8px);width:40px;height:40px;line-height:40px}'), 'no computador o ✕ sai do cabeçalho');
});

test('CRM enxuto: na LISTA o número da clínica é texto cinza («Clínica · 5883»), sem selo colorido; o «Enviar por» segue com as cores do número', () => {
  const lista = regra('html[data-dd-wa] .conversations-list-wrap [data-dd-num]{');
  assert.equal(lista.length, 1);
  assert.ok(lista[0]!.includes('background:none!important') && lista[0]!.includes('padding:0!important') && lista[0]!.includes('color:var(--dd-wa-texto2)!important'), 'cinza do tema (contraste ≥ 4,5:1 nos dois temas), não um cinza fixo');
  assert.ok(regra('html[data-dd-wa] .conversations-list-wrap [data-dd-num] [data-dd-num-ico]{').length === 1, 'o ícone acompanha o cinza');
  // só na lista: as cores por tipo (verde/azul/laranja) seguem existindo para o «Enviar por»
  assert.ok(regra('html[data-dd-wa] [data-dd-via] button[data-dd-via-tipo="clinica"] [data-dd-num-ico]').length >= 1);
  assert.ok(!linhasCss.some((l) => l.startsWith('html[data-dd-wa] [data-dd-num]{') && l.includes('background:none')), 'a regra do cinza não vale fora da lista');
});

// ── CRM enxuto, 2ª parte: registros automáticos escondidos (🕘) e as 3 ferramentas redondas empilhadas ────────────────────────────────────────
const AGORA_S = Math.round(Date.now() / 1000);
const MSGS_REGISTROS: Msg[] = [
  { id: 1, created_at: AGORA_S - 50, message_type: 2, content: 'Conversa foi reaberta por Sofia' },
  { id: 2, created_at: AGORA_S - 40, message_type: 0, content: 'Oi, quero marcar' },
  { id: 3, created_at: AGORA_S - 30, message_type: 1, private: true, content: '📅 Agenda da franquia: consulta marcada para 08/12' },
  { id: 4, created_at: AGORA_S - 20, message_type: 2, content: 'Atribuído a Cleia por Política Padrão' },
  { id: 5, created_at: AGORA_S - 10, message_type: 1, private: true, content: '🎙️ Transcrição do áudio: «bom dia»' },
  { id: 6, created_at: AGORA_S - 5, message_type: 1, private: true, content: '🤖 Sofia respondeu por aqui' },
];
const regBtn = (n: ReturnType<typeof navegador>) => n.body.filhos.find((b) => b.getAttribute('data-dd-wa-reg-btn') === '1')!;

test('REGISTROS: o que o sistema escreve (agenda, régua, IA pausada, atividade) ganha data-dd-auto; gente, transcrição de áudio e «Atribuído a…» nunca; só marcação, nada é apagado nem gravado', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS, area: true });
  rodar(JS, n);
  assert.deepEqual(n.containers.map((c) => c.hasAttribute('data-dd-auto')), [true, false, true, false, false, true]);
  assert.equal(n.despachos.length, 0);
  // o CSS esconde só quem tem a marca, e só enquanto o 🕘 não estiver ligado
  const regra1 = CSS_MODO_WHATSAPP.split('\n').filter((l) => l.startsWith('html[data-dd-wa]:not([data-dd-wa-reg]) [data-dd-auto]{'));
  assert.equal(regra1.length, 1);
  assert.ok(regra1[0]!.includes('display:none!important'));
});

test('REGISTROS: a mensagem que o estado ainda não conhece é lida do balão (atividade e nota do sistema); sem marca indevida', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 7, created_at: AGORA_S, message_type: 0 }] });
  n.chat.messages.length = 0; // o estado não tem a mensagem 7
  const c = n.containers[0]!;
  const atividade = new No('div'); atividade.attrs.set('content', 'Robô automático adicionou ia-pausada');
  c.props['[data-bubble-name="activity"]'] = atividade;
  rodar(JS, n);
  assert.equal(c.hasAttribute('data-dd-auto'), true, 'atividade pelo balão');
  delete c.props['[data-bubble-name="activity"]'];
  const nota = Object.assign(new No('div'), { textContent: '⏸ IA pausada nesta conversa — respondeu pelo celular.' });
  c.props['.right-bubble[class~="bg-n-solid-amber"]'] = nota;
  passar(n);
  assert.equal(c.hasAttribute('data-dd-auto'), true, 'nota do sistema pelo balão');
  nota.textContent = 'Paciente pediu para ligar depois das 18h';
  passar(n);
  assert.equal(c.hasAttribute('data-dd-auto'), false, 'nota escrita por gente volta a aparecer');
});

test('🕘: um botão redondo no <body> que liga/desliga os registros (data-dd-wa-reg no <html>), com aria-pressed e rótulo; a escolha fica no navegador e sobrevive ao recarregar', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS, area: true });
  rodar(JS, n);
  const b = regBtn(n);
  assert.ok(b, 'o 🕘 nasce com a conversa aberta');
  assert.equal(b.textContent, '🕘');
  assert.equal(b.hidden, false);
  assert.equal(b.getAttribute('aria-pressed'), 'false');
  assert.ok(b.getAttribute('aria-label')!.startsWith('Mostrar os registros automáticos'));
  assert.equal(b.getAttribute('title'), b.getAttribute('aria-label'));
  assert.equal(n.attrs.has('data-dd-wa-reg'), false, 'por padrão escondidos');
  b.click();
  assert.equal(n.attrs.get('data-dd-wa-reg'), '1');
  assert.equal(b.getAttribute('aria-pressed'), 'true');
  assert.ok(b.getAttribute('aria-label')!.startsWith('Esconder'));
  assert.equal(n.storage['dd:wa-registros'], '1');
  b.click();
  assert.equal(n.attrs.has('data-dd-wa-reg'), false);
  assert.equal(n.storage['dd:wa-registros'], '0');
  b.click();
  passar(n);
  assert.equal(n.attrs.get('data-dd-wa-reg'), '1', 'a passada de 1 s não desfaz a escolha');
  // «recarregar a página»: a escolha ligada volta ligada
  const outra = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS, area: true, storage: { 'dd:wa-registros': '1' } });
  rodar(JS, outra);
  assert.equal(outra.attrs.get('data-dd-wa-reg'), '1');
  assert.equal(regBtn(outra).getAttribute('aria-pressed'), 'true');
  // sem conversa aberta (ou fora do modo): o 🕘 não aparece
  const vazio = navegador({ path: '/app/accounts/4/conversations/3', area: true });
  rodar(JS, vazio);
  assert.equal(regBtn(vazio).hidden, true);
  const fora = navegador({ path: '/app/accounts/77/conversations/3', mensagens: MSGS_REGISTROS, area: true });
  rodar(JS, fora);
  assert.equal(fora.body.filhos.filter((x) => x.getAttribute('data-dd-wa-reg-btn') === '1').length, 0, 'conta fora da lista: nada nasce');
  assert.equal(fora.attrs.size, 0);
});

test('REGISTROS escondidos: o rótulo do dia vai para a 1ª mensagem que APARECE (não some com o registro); com o 🕘 ligado volta para o 1º registro', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS, area: true });
  rodar(JS, n);
  const dias = () => n.containers.map((c) => c.getAttribute('data-dd-dia'));
  assert.deepEqual(dias(), [null, 'Hoje', null, null, null, null], 'a linha de atividade escondida não leva o «Hoje»');
  regBtn(n).click();
  passar(n);
  assert.deepEqual(dias(), ['Hoje', null, null, null, null, null], 'com os registros à mostra o dia volta para a 1ª linha');
});

test('FERRAMENTAS: o JS só mede a área das mensagens e grava duas variáveis no <html>; sem área (ou conta fora da lista) nada é gravado; sair do modo limpa tudo', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS, area: true });
  rodar(JS, n);
  assert.equal(n.vars.get('--dd-wa-ferr-topo'), '105px', 'topo da área (97) + 8');
  assert.equal(n.vars.get('--dd-wa-ferr-dir'), '408px', 'janela 1440 − borda direita da área 1040 + 8');
  const sem = navegador({ path: '/app/accounts/4/conversations/3', mensagens: MSGS_REGISTROS });
  rodar(JS, sem);
  assert.equal(sem.vars.size, 0, 'sem a área medida não inventa posição');
  // ?modo=padrao sai do modo: variáveis, marcas e botão somem
  n.location.search = '?modo=padrao';
  passar(n);
  assert.equal(n.vars.size, 0);
  assert.equal(n.attrs.has('data-dd-wa-reg'), false);
  assert.equal(n.containers.some((c) => c.hasAttribute('data-dd-auto')), false);
  assert.equal(regBtn(n).hidden, true);
});

test('FERRAMENTAS (CSS): perfil, ⤢ e 🕘 são três círculos de 32 px empilhados com a mesma coluna (--dd-wa-ferr-dir); no celular o 🕘 sobe para o 2º lugar; ligado fica verde; foco visível', () => {
  const duas = regra('html[data-dd-wa] [data-dd-wa-amplo-btn],html[data-dd-wa] [data-dd-wa-reg-btn]{');
  assert.equal(duas.length, 1);
  for (const x of ['width:32px', 'height:32px', 'border-radius:9999px', 'right:var(--dd-wa-ferr-dir,16px)!important', 'position:fixed']) assert.ok(duas[0]!.includes(x), x);
  const perfil = regra('html[data-dd-wa] .conversation-details-wrap>div.h-full.min-h-0>div.absolute:has(.i-ph-user-bold){')[0]!;
  for (const x of ['top:8px!important', 'right:8px!important', 'width:32px', 'height:32px']) assert.ok(perfil.includes(x), x);
  const celular = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.indexOf('@media (max-width:767px){\nhtml[data-dd-wa] [data-dd-wa-reg-btn]'));
  assert.ok(celular.startsWith('@media (max-width:767px){\nhtml[data-dd-wa] [data-dd-wa-reg-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 56px)!important}\n}'));
  assert.ok(regra('[data-dd-wa-reg-btn][aria-pressed="true"]').some((l) => l.includes('background:var(--dd-wa-verde-claro)') && l.includes('filter:none')));
  assert.ok(regra('[data-dd-wa-reg-btn]:focus-visible').length >= 1);
  assert.ok(regra('[data-dd-wa-resp-btn]{').some((l) => l.includes('transform:translateX(-50%)') && l.includes('height:36px')), 'a pílula «Responder» do ampliado');
});

// ── ETAPA: um botão só, escrita pela API do Chatwoot com a sessão da pessoa, e DESFAZER de 8 s ────────────────────────────────────────────────
const COOKIE_CW = 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 'tk', client: 'cl', uid: 'u@x' }));
const DEFS = [
  { attribute_key: 'etapa', attribute_values: ['Novo lead', 'Agendado', 'Compareceu', 'Fechou', 'Perdido', 'Resgate'] },
  { attribute_key: 'motivo_nao_agendamento', attribute_values: ['Preço', 'Sem tempo', 'Mora longe'] },
  { attribute_key: 'situacao_consulta', attribute_values: ['Agendado', 'Confirmado', 'Atendido', 'Não compareceu', 'Desmarcado'] },
];
type Chamada = { url: string; metodo: string; cabecalhos: Record<string, string>; corpo: unknown };
// um «servidor do Chatwoot» de mentira: guarda os atributos e TROCA o objeto inteiro no POST, como o de verdade
function servidor(atributos: Record<string, unknown>, falhar?: (c: Chamada) => number | null) {
  const chamadas: Chamada[] = [];
  const estado = { atributos: { ...atributos } };
  const fetchFalso = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const c: Chamada = { url, metodo: init.method ?? 'GET', cabecalhos: init.headers ?? {}, corpo: init.body ? JSON.parse(init.body) : null };
    chamadas.push(c);
    const erro = falhar?.(c);
    const resp = (status: number, json: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(json) });
    if (erro) return resp(erro, {});
    if (url.includes('/custom_attribute_definitions')) return resp(200, DEFS);
    if (c.metodo === 'GET') return resp(200, { id: 3, custom_attributes: { ...estado.atributos } });
    if (c.metodo === 'POST' && url.endsWith('/conversations/3/custom_attributes')) { estado.atributos = { ...(c.corpo as { custom_attributes: Record<string, unknown> }).custom_attributes }; return resp(200, { custom_attributes: estado.atributos }); }
    return resp(404, {});
  };
  return { chamadas, estado, fetchFalso };
}
const esperar = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const etapaNo = (n: ReturnType<typeof navegador>) => n.body.filhos.find((b) => b.getAttribute('data-dd-wa-etapa') === '1')!;
const desfazerNo = (n: ReturnType<typeof navegador>) => n.body.filhos.find((b) => b.getAttribute('data-dd-wa-desfazer') === '1')!;
const avisoNo = (n: ReturnType<typeof navegador>) => n.body.filhos.find((b) => b.getAttribute('data-dd-wa-aviso') === '1')!;
const itens = (n: ReturnType<typeof navegador>) => etapaNo(n).lastChild!.filhos.filter((x) => x.getAttribute('role') === 'menuitem');
const porGrava = (n: ReturnType<typeof navegador>, g: string) => itens(n).find((x) => x.getAttribute('data-grava') === g)!;
const rotuloDe = (x: No) => x.filhos[x.filhos.length - 1]!.filhos[0]!.textContent;
function montarEtapa(atributos: Record<string, unknown>, extra: { falhar?: (c: Chamada) => number | null; larguraConversa?: number; larguraTela?: number; wap?: boolean } = {}) {
  const srv = servidor(atributos, extra.falhar);
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aba: true, atributos, fetch: srv.fetchFalso, cookie: COOKIE_CW, timers: true, larguraConversa: extra.larguraConversa, larguraTela: extra.larguraTela });
  if (!extra.wap) semVisual(n); // sem o visual («Atual» até 11/12; hoje só no tema escuro do Chatwoot)
  rodar(JS, n);
  return { n, srv };
}

test('ETAPA: o botão «Etapa: Agendado ▾» fica à esquerda do «Tarefas» (o JS mede, o CSS posiciona); sem o «Tarefas» ou sem conversa não aparece; nada é gravado só de olhar', () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado' });
  const r = etapaNo(n);
  assert.ok(r, 'nasce com a conversa aberta');
  assert.equal(r.hidden, false);
  const ab = r.firstChild!;
  assert.equal(ab.filhos[0]!.textContent, 'Etapa');
  assert.equal(ab.filhos[1]!.textContent, ': Agendou', 'o mesmo nome do menu');
  assert.equal(ab.getAttribute('aria-haspopup'), 'menu');
  assert.equal(ab.getAttribute('aria-expanded'), 'false');
  assert.ok(ab.getAttribute('aria-label')!.startsWith('Etapa: Agendou'));
  assert.equal(n.vars.get('--dd-wa-etapa-topo'), '100px', 'alinhado ao «Tarefas» (34 px)');
  assert.equal(n.vars.get('--dd-wa-etapa-dir'), String(1440 - 1100 + 8) + 'px', 'à esquerda do «Tarefas», 8 px de folga');
  assert.equal(n.vars.get('--dd-wa-etapa-esq'), '1208px', 'celular: à direita do «Tarefas»');
  assert.equal(srv.chamadas.length, 0, 'olhar não grava nem lê');
  // sem etapa: só «Etapa ▾»
  const sem = montarEtapa({});
  assert.equal(etapaNo(sem.n).firstChild!.filhos[1]!.textContent, '');
  // sem o botão «Tarefas» (caixa sem Dashboard App): some, sem chute de posição
  const nA = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, atributos: { etapa: 'Agendado' } });
  rodar(JS, nA);
  assert.equal(etapaNo(nA).hidden, true);
});

test('«Tarefas» e «Etapa»: no computador (≥ 768 px) SOBEM para a linha do nome com a conversa a partir de 560 px (até 800 px viram só ícone, também em LINHA); só o celular e conversa menor que 560 px ficam numa fileira própria (LINHA), sem cobrir o nome; e no SOBE o nome ganha reserva para terminar em reticências', () => {
  const marca = (larguraConversa: number, larguraTela: number, wap = true) => { const { n } = montarEtapa({ etapa: 'Agendado' }, { larguraConversa, larguraTela, wap }); return { n, linha: n.attrs.has('data-dd-wa-cab-linha'), compacto: n.attrs.has('data-dd-wa-cab-compacto'), estreito: n.attrs.has('data-dd-wa-cab-estreito') }; };
  assert.equal(marca(891, 1366).linha, false, '1366 px: a conversa tem 891 px → SOBE');
  assert.equal(marca(891, 1366).compacto, false, 'com 891 px os rótulos aparecem');
  assert.equal(marca(800, 1366).compacto, false, 'a borda: 800 px ainda tem rótulo');
  assert.equal(marca(799, 1366).compacto, true, 'um pixel a menos: só ícone');
  assert.equal(marca(704, 1280).linha, false, '1280 px: a conversa tem 704 px → SOBE (antes ia para uma 2ª linha)');
  assert.equal(marca(704, 1280).compacto, true);
  assert.equal(marca(527, 975).linha, true, '975 px: a conversa tem 527 px < 560 → LINHA, em ícones (o nome tinha só 93 px na barra que sobe)');
  assert.equal(marca(527, 975).compacto, true);
  assert.equal(marca(560, 975).linha, false, 'a borda: 560 px ainda sobe'); assert.equal(marca(559, 975).linha, true, 'um pixel a menos: LINHA');
  assert.equal(marca(900, 1100).linha, false, 'janela de 1100 px: o cabeçalho do computador fica numa linha');
  assert.equal(marca(560, 1440).linha, false, 'a borda: 560 px ainda sobe');
  assert.equal(marca(559, 1440).linha, true, 'um pixel a menos: LINHA');
  assert.equal(marca(472, 1280).linha, true, '1280 px com lista e painel (conversa de 472): LINHA, o nome ficava com 34 px');
  assert.equal(marca(358, 768).linha, true, 'tablet de 768 px: a conversa tem 358 px < 560 → LINHA');
  // obrigatório do sênior: em LINHA no computador (conversa < 400 px) o «Arquivar» também perde o rótulo, senão espreme o nome (janela de 768 px; 1100 px com lista e painel abertos)
  assert.equal(marca(358, 768).compacto, true, '768 px: linha E compacto');
  assert.equal(marca(292, 1100).linha, true); assert.equal(marca(292, 1100).compacto, true, '1100 px com lista e painel: linha E compacto');
  assert.equal(marca(559, 1440).compacto, true, 'linha e compacto');
  assert.equal(marca(359, 1440).estreito, true, 'abaixo de 360 px o avatar sai'); assert.equal(marca(360, 1440).estreito, false); assert.equal(marca(292, 390).estreito, false, 'celular: não'); assert.equal(marca(292, 1100, false).estreito, false, 'Atual: não');
  assert.equal(marca(358, 768, false).compacto, false, 'Atual: nunca compacta');
  assert.equal(marca(390, 390).linha, true, 'celular');
  assert.equal(marca(390, 390).compacto, false, 'no celular a marca de ícone não vale (o celular tem o próprio cabeçalho)');
  // a marca vai e volta com a janela (1 s): encolheu a conversa → LINHA; voltou → SOBE
  // «Atual» NÃO muda (medido: em 1280 px com a lista aberta os botões subiam também em «Atual»): vale a regra de antes, 860 px de conversa e 1280 px de janela, e nunca há marca de ícone
  assert.equal(marca(704, 1280, false).linha, true, 'Atual 1280 px, conversa de 704: segue em LINHA');
  assert.equal(marca(860, 1366, false).linha, false, 'Atual: 860 px ainda sobe');
  assert.equal(marca(859, 1366, false).linha, true, 'Atual: um pixel a menos, LINHA');
  assert.equal(marca(900, 1100, false).linha, true, 'Atual: janela abaixo de 1280 px, LINHA');
  assert.equal(marca(704, 1280, false).compacto, false, 'Atual: sem marca de ícone');
  assert.equal(marca(799, 1440, false).compacto, false, 'Atual: sem marca de ícone');
  const { n } = montarEtapa({ etapa: 'Agendado' }, { larguraConversa: 900, larguraTela: 1440, wap: true });
  assert.equal(n.attrs.has('data-dd-wa-cab-linha'), false);
  // a reserva: do começo do «Etapa» até o «Resolver» (+8 px de folga), só no SOBE
  etapaNo(n).getBoundingClientRect = () => ({ left: 997, top: 14, right: 1079, bottom: 48, width: 82, height: 34 });
  passar(n);
  assert.equal(n.varsWrap.get('--dd-wa-cab-reserva'), String(1199 - 997 + 8) + 'px');
  // com a ficha aberta a coluna do nome termina ANTES dos botões da direita: a reserva mede até o fim DELA (o menor dos dois), senão sobravam 60 px de vão e a data da consulta virava «sáb 05/12 às…» (10 de 10, 21/12)
  assert.ok(JS.includes(".conversation-details-wrap>div:has(.actions--container)>div:has(.conversation--header--actions)") && JS.includes('Math.min(rr.left, nr.right)') && JS.includes('Math.round(fim - et.left) + 8'), 'a reserva do cabeçalho usa o fim da coluna do nome');
  const linhaMode = montarEtapa({ etapa: 'Agendado' }, { larguraConversa: 350, larguraTela: 1440, wap: true });
  etapaNo(linhaMode.n).getBoundingClientRect = () => ({ left: 120, top: 165, right: 200, bottom: 199, width: 80, height: 34 });
  passar(linhaMode.n);
  assert.equal(linhaMode.n.attrs.get('data-dd-wa-cab-linha'), '1');
  assert.equal(linhaMode.n.varsWrap.has('--dd-wa-cab-reserva'), false, 'na LINHA os botões não cobrem o cabeçalho: sem reserva');
  // sair do modo tira a marca e a reserva
  n.location.search = '?modo=padrao';
  passar(n);
  assert.equal(n.varsWrap.has('--dd-wa-cab-reserva'), false);
  assert.equal(n.attrs.has('data-dd-wa-cab-linha'), false);
});

test('ETAPA: «Veio» grava só custom_attributes.etapa = Compareceu pela API, com a sessão da pessoa, SEM perder os outros atributos; a barra «Etapa: Veio · Desfazer» dura 8 s (grava Compareceu)', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado', data_consulta: '2026-12-08', hora_consulta: '11:00' });
  etapaNo(n).firstChild!.click();
  await esperar();
  assert.equal(etapaNo(n).firstChild!.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(itens(n).map(rotuloDe), ['Novo lead', 'Agendou', 'Veio', 'Fechou o tratamento', 'Resgate', 'Perdido'], 'só as etapas que o CRM tem (as opções de DEFS), na ordem do funil');
  assert.equal(porGrava(n, 'Agendado').hasAttribute('data-on'), true, 'a atual vem marcada');
  assert.equal(porGrava(n, 'Compareceu').hasAttribute('data-on'), false);
  porGrava(n, 'Compareceu').click();
  await esperar();
  const [defs, ler, gravar] = srv.chamadas;
  assert.ok(defs!.url.endsWith('/api/v1/accounts/4/custom_attribute_definitions?attribute_model=0'));
  assert.equal(ler!.metodo, 'GET'); assert.equal(ler!.url, '/api/v1/accounts/4/conversations/3');
  assert.equal(gravar!.metodo, 'POST'); assert.equal(gravar!.url, '/api/v1/accounts/4/conversations/3/custom_attributes');
  assert.deepEqual(gravar!.corpo, { custom_attributes: { etapa: 'Compareceu', data_consulta: '2026-12-08', hora_consulta: '11:00' } }, 'o objeto INTEIRO, só com a etapa trocada');
  assert.equal(gravar!.cabecalhos['access-token'], 'tk'); assert.equal(gravar!.cabecalhos.client, 'cl'); assert.equal(gravar!.cabecalhos.uid, 'u@x');
  assert.equal(srv.chamadas.length, 3, 'nada além de definições, leitura e uma gravação');
  assert.deepEqual(srv.estado.atributos, { etapa: 'Compareceu', data_consulta: '2026-12-08', hora_consulta: '11:00' });
  // o botão já mostra o valor novo, e a barra de desfazer aparece
  assert.equal(etapaNo(n).firstChild!.filhos[1]!.textContent, ': Veio', 'o botão diz o MESMO nome do menu («Veio»), não o valor gravado');
  assert.ok(etapaNo(n).firstChild!.getAttribute('aria-label')!.startsWith('Etapa: Veio'));
  const d = desfazerNo(n);
  assert.equal(d.hidden, false);
  assert.equal(d.firstChild!.filhos[0]!.textContent, 'Etapa: ', 'rótulo');
  assert.equal(d.firstChild!.filhos[1]!.textContent, 'Veio', 'a barra diz o MESMO nome do menu; o que foi gravado (acima) segue «Compareceu»');
  assert.equal(d.filhos[1]!.textContent, 'Desfazer');
  assert.equal(d.getAttribute('role'), 'status');
  assert.ok(n.timers.some((t) => t.ms === 8000 && t.ativo), 'some sozinha em 8 s');
  assert.equal(d.lastChild!.style.width, '0', 'a barrinha anda até zero');
  assert.equal(d.lastChild!.style.transition, 'width 8s linear');
  n.timers.filter((t) => t.ms === 8000).forEach((t) => t.fn());
  assert.equal(d.hidden, true, 'passados os 8 s a barra some');
});

test('ETAPA molde: o menu mostra as 11 etapas em 4 grupos com título, «agora: …» no título, ✓ só na atual, e cada uma grava EXATAMENTE o valor do molde (Perdido só depois do motivo)', async () => {
  const antes = DEFS[0]!.attribute_values;
  DEFS[0]!.attribute_values = [...ETAPAS_VALORES, 'Etapa que o menu não conhece'];
  try {
    for (const valor of ETAPAS_VALORES) {
      const { n, srv } = montarEtapa({ etapa: 'Confirmado', data_consulta: '2026-12-08' });
      etapaNo(n).firstChild!.click(); await esperar();
      const m = etapaNo(n).lastChild!;
      assert.equal(itens(n).length, 11, 'as 11 etapas');
      assert.deepEqual(m.filhos.filter((x) => x.className === 'dd-etp-grupo').map((x) => x.textContent), ['Antes da consulta', 'Consulta', 'Depois da consulta', 'Saída']);
      assert.ok(m.filhos[0]!.textContent.startsWith('Mudar a etapa'));
      assert.equal(m.filhos[0]!.filhos[0]!.textContent, 'agora: Confirmou', 'o título diz a etapa de agora');
      assert.deepEqual(itens(n).filter((x) => x.hasAttribute('data-on')).map((x) => x.getAttribute('data-grava')), ['Confirmado'], 'só a atual (Agendou NÃO acende junto: Confirmado tem item próprio)');
      assert.equal(itens(n).every((x) => x.getAttribute('data-ico') && x.filhos.length === 3 && x.filhos[1]!.className === 'dd-etp-ok'), true, 'ícone, ✓ e texto (o texto segue sendo o último)');
      porGrava(n, valor).click(); await esperar();
      if (valor === 'Perdido') { assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0, 'Perdido ainda pergunta o motivo'); itens(n)[1]!.click(); await esperar(); }
      const post = srv.chamadas.filter((c) => c.metodo === 'POST');
      assert.equal(post.length, 1, valor);
      assert.equal((post[0]!.corpo as { custom_attributes: Record<string, string> }).custom_attributes.etapa, valor, 'grava o valor do molde, sem trocar');
      assert.equal(srv.estado.atributos.data_consulta, '2026-12-08', 'e não perde o resto');
    }
  } finally { DEFS[0]!.attribute_values = antes; }
});

test('ETAPA molde: só aparece o que o CRM tem (grupo sem nenhuma etapa do CRM some, com o título) e, sem ler as opções, aparecem todas', async () => {
  const { n } = montarEtapa({ etapa: 'Novo lead' });
  etapaNo(n).firstChild!.click(); await esperar();
  const m = etapaNo(n).lastChild!;
  assert.deepEqual(m.filhos.filter((x) => x.className === 'dd-etp-grupo').map((x) => x.textContent), ['Antes da consulta', 'Consulta', 'Depois da consulta', 'Saída'], 'DEFS tem ao menos uma de cada grupo');
  const antes = DEFS[0]!.attribute_values;
  DEFS[0]!.attribute_values = ['Novo lead', 'Perdido'];
  try {
    const o = montarEtapa({ etapa: 'Novo lead' });
    etapaNo(o.n).firstChild!.click(); await esperar();
    assert.deepEqual(etapaNo(o.n).lastChild!.filhos.filter((x) => x.className === 'dd-etp-grupo').map((x) => x.textContent), ['Antes da consulta', 'Saída'], 'Consulta e Depois da consulta somem inteiros');
    assert.deepEqual(itens(o.n).map(rotuloDe), ['Novo lead', 'Perdido']);
  } finally { DEFS[0]!.attribute_values = antes; }
});

test('DESFAZER: volta o valor de ANTES pela API (lendo a conversa de novo, para não apagar o que mudou no meio) e avisa «Desfeito»', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado', qualificacao: 'quente' });
  etapaNo(n).firstChild!.click(); await esperar();
  porGrava(n, 'Compareceu').click(); await esperar();
  srv.estado.atributos.etapa_extra = 'mudou no meio'; // alguém mexeu em outro campo depois da gravação
  desfazerNo(n).filhos[1]!.click();
  assert.equal(desfazerNo(n).hidden, true, 'a barra some ao clicar');
  await esperar();
  assert.deepEqual(srv.estado.atributos, { etapa: 'Agendado', qualificacao: 'quente', etapa_extra: 'mudou no meio' });
  assert.equal(avisoNo(n).textContent, 'Desfeito.');
  assert.equal(etapaNo(n).firstChild!.filhos[1]!.textContent, ': Agendou');
});

test('PERDIDO: pergunta SÓ o motivo, com as opções do próprio CRM; grava etapa + motivo juntos; Desfazer remove o motivo que não existia', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado' });
  etapaNo(n).firstChild!.click(); await esperar();
  porGrava(n, 'Perdido').click(); await esperar();
  assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0, 'ainda NÃO gravou: falta o motivo');
  assert.deepEqual(itens(n).map(rotuloDe), ['Preço', 'Sem tempo', 'Mora longe', '← Voltar']);
  assert.equal(etapaNo(n).lastChild!.filhos[0]!.textContent, 'Qual o motivo de ter perdido?');
  itens(n)[1]!.click(); await esperar();
  const post = srv.chamadas.filter((c) => c.metodo === 'POST');
  assert.equal(post.length, 1);
  assert.deepEqual(post[0]!.corpo, { custom_attributes: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem tempo' } });
  assert.equal(desfazerNo(n).firstChild!.filhos[1]!.textContent, 'Perdido');
  desfazerNo(n).filhos[1]!.click(); await esperar();
  assert.deepEqual(srv.estado.atributos, { etapa: 'Agendado' }, 'o motivo que não existia some de novo');
  // «Voltar» devolve ao menu, sem gravar
  const o = montarEtapa({ etapa: 'Agendado' });
  etapaNo(o.n).firstChild!.click(); await esperar();
  porGrava(o.n, 'Perdido').click(); await esperar();
  itens(o.n)[3]!.click();
  assert.ok(etapaNo(o.n).lastChild!.filhos[0]!.textContent.startsWith('Mudar a etapa'), 'voltou ao menu');
  assert.equal(o.srv.chamadas.filter((c) => c.metodo === 'POST').length, 0);
});

test('PERDIDO sem a lista de motivos no CRM: não grava e diz o que fazer (nada de inventar motivo)', async () => {
  const srv = servidor({ etapa: 'Agendado' });
  const semMotivos = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => srv.fetchFalso(url, init).then((r) => (url.includes('/custom_attribute_definitions') ? { ok: true, status: 200, json: () => Promise.resolve(DEFS.filter((d) => d.attribute_key === 'etapa')) } : r));
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aba: true, atributos: { etapa: 'Agendado' }, fetch: semMotivos, cookie: COOKIE_CW, timers: true });
  rodar(JS, n);
  etapaNo(n).firstChild!.click(); await esperar();
  porGrava(n, 'Perdido').click(); await esperar();
  assert.deepEqual(itens(n).map(rotuloDe), ['← Voltar'], 'sem opções para escolher');
  assert.equal(etapaNo(n).lastChild!.filhos[0]!.textContent, 'Não achei a lista de motivos.', 'o título não promete o que não há nem fica «carregando» para sempre');
  assert.ok(etapaNo(n).lastChild!.filhos[1]!.textContent.includes('Perdido: …'), 'e diz o caminho');
  assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0);
});

test('ETAPA com erro: servidor recusa → nada muda, aparece o aviso que ensina o que fazer e NÃO há barra de desfazer; sem permissão (403) diz isso', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado' }, { falhar: (c) => (c.metodo === 'POST' ? 500 : null) });
  etapaNo(n).firstChild!.click(); await esperar();
  porGrava(n, 'Compareceu').click(); await esperar();
  assert.equal(avisoNo(n).textContent, 'Não consegui gravar agora. Nada foi mudado: tente de novo.');
  assert.equal(avisoNo(n).hidden, false);
  assert.equal(avisoNo(n).getAttribute('role'), 'status');
  assert.equal(desfazerNo(n), undefined, 'nada a desfazer');
  assert.equal(etapaNo(n).firstChild!.filhos[1]!.textContent, ': Agendou', 'o botão segue com o valor que vale');
  assert.equal(etapaNo(n).firstChild!.disabled, false, 'e volta a funcionar');
  assert.equal(srv.estado.atributos.etapa, 'Agendado');
  const p = montarEtapa({ etapa: 'Agendado' }, { falhar: (c) => (c.metodo === 'POST' ? 403 : null) });
  etapaNo(p.n).firstChild!.click(); await esperar();
  porGrava(p.n, 'Compareceu').click(); await esperar();
  assert.equal(avisoNo(p.n).textContent, 'Você não tem permissão para mudar isso.');
  // sem sessão do Chatwoot (cookie ausente): nem tenta, avisa
  const sem = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aba: true, atributos: { etapa: 'Agendado' }, fetch: srv.fetchFalso, cookie: '', timers: true });
  rodar(JS, sem);
  const antes = srv.chamadas.length;
  etapaNo(sem).firstChild!.click(); await esperar();
  porGrava(sem, 'Compareceu').click(); await esperar();
  assert.equal(srv.chamadas.length, antes, 'sem sessão não há chamada');
  assert.ok(avisoNo(sem).textContent.includes('Nada foi mudado'));
});

test('ETAPA: Esc fecha o menu (e devolve o foco ao botão); clicar fora também; só um gravar por vez; trocar de conversa fecha', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado' });
  const ab = etapaNo(n).firstChild!;
  ab.click(); await esperar();
  assert.equal(etapaNo(n).lastChild!.hidden, false);
  const esc = n.apertar({ key: 'Escape' });
  assert.equal(esc.prevenido, true); assert.equal(esc.parou, true, 'o Esc é do menu (não fecha a gaveta nem a tela do menu.js)');
  assert.equal(etapaNo(n).lastChild!.hidden, true);
  assert.equal(ab.getAttribute('aria-expanded'), 'false');
  assert.ok(ab.focos >= 1, 'o foco volta ao botão');
  ab.click(); await esperar();
  n.disparar('click', { target: { id: '', closest: () => null } });
  assert.equal(etapaNo(n).lastChild!.hidden, true, 'clique fora fecha');
  ab.click(); await esperar();
  n.disparar('click', { target: { id: '', closest: (sel: string) => (sel === '[data-dd-wa-etapa]' ? etapaNo(n) : null) } });
  assert.equal(etapaNo(n).lastChild!.hidden, false, 'clique dentro não fecha');
  n.chat.id = 99; // outra conversa
  passar(n);
  assert.equal(etapaNo(n).lastChild!.hidden, true, 'trocou de conversa: o menu fecha');
  assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0);
});

test('ETAPA (CSS): botão de 34 px à esquerda do «Tarefas» pelas variáveis, menu com itens de 44 px, foco visível, barra de desfazer escura com 8 s e sem animar para quem pede menos movimento', () => {
  const E = 'html[data-dd-wa] [data-dd-wa-etapa]';
  assert.ok(regra(E + '{position:fixed').some((l) => l.includes('top:var(--dd-wa-etapa-topo,14px)!important')), 'o JS mede, o CSS posiciona (com !important)');
  assert.ok(regra(E + '>button.abre{').some((l) => l.includes('height:34px') && l.includes('border-radius:9999px')));
  assert.ok(regra(E + '>.menu button{').some((l) => l.includes('min-height:44px')), 'alvo de toque de 44 px');
  assert.ok(regra(E + ' button:focus-visible{').length === 1);
  assert.ok(!CSS_MODO_WHATSAPP.includes('data-dd-tam'), 'sem tamanhos por largura: o botão fica inteiro em qualquer tela');
  assert.ok(regra('html[data-dd-wa]:not([data-dd-wa-cab-linha]) [data-dd-wa-etapa]{').some((l) => l.includes('right:var(--dd-wa-etapa-dir,200px)!important') && l.includes('left:auto!important')), 'SOBE: à esquerda do «Tarefas»');
  assert.ok(regra(E + '{position:fixed').some((l) => l.includes('left:var(--dd-wa-etapa-esq,120px)!important') && l.includes('right:auto!important')), 'LINHA: à direita do «Tarefas», na mesma fileira');
  assert.ok(regra(E + '>.menu{').some((l) => l.includes('left:min(0px,calc(100vw - var(--dd-wa-etapa-esq,120px) - 256px))')), 'o menu nunca passa da borda da janela');
  assert.ok(regra('{padding-inline-end:var(--dd-wa-cab-reserva,0px)}').some((l) => l.startsWith('html[data-dd-wa]:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div:has(.actions--container)') && l.includes('>div:has(.conversation--header--actions)')), 'a reserva é do grupo do nome (por estrutura, não por posição), só no SOBE');
  assert.ok(regra('[data-dd-wa-desfazer]{position:fixed').some((l) => l.includes('z-index:71') && l.includes('bottom:calc(env(safe-area-inset-bottom,0px) + 22px)')));
  assert.ok(CSS_MODO_WHATSAPP.includes('@media (prefers-reduced-motion:reduce){\nhtml[data-dd-wa] [data-dd-wa-desfazer] .barra{display:none}'));
});

// ── CONSULTA embaixo do nome, PRÓXIMO PASSO na faixa da Sofia e RELÓGIO na lista ──────────────────────────────────────────────────────────────
const TEXTO_SOFIA = { modo: 'ativa', tit: '🤖 A Sofia está respondendo este paciente', sub: 'Para conversar sem a Sofia, clique em «Pausar a Sofia».' };
const passoNo = (n: ReturnType<typeof navegador>) => n.faixa!.filhos.find((f) => f.hasAttribute('data-dd-passo'))!;
const ladoDe = (p: No) => p.firstChild!;
const botoesDoPasso = (n: ReturnType<typeof navegador>) => ladoDe(passoNo(n)).filhos.filter((f) => f.tag === 'button');
// (no navegador de mentira o textContent é só um campo: o texto de um nó é o dele mais o dos filhos, como no DOM de verdade)
const textoDoLado = (n: ReturnType<typeof navegador>) => ladoDe(passoNo(n)).filhos.map((f) => (f.textContent || '') + f.filhos.map((x) => x.textContent).join('')).join(' | ');
const dtLocal = (offsetDias: number, h = 11) => { const d = new Date(); d.setDate(d.getDate() + offsetDias); d.setHours(h, 0, 0, 0); return d; };
const isoDe = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('CONSULTA: «📅 seg 07/12 às 19h» na linha de baixo do nome, da data_consulta (ou da próxima sessão); some sem data; nunca duplica', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, cabecalho: true, atributos: { data_consulta: '2026-12-07', hora_consulta: '19:00' } });
  rodar(JS, n);
  const chips = () => n.linhaNo!.filhos.filter((f) => f.hasAttribute('data-dd-wa-consulta'));
  assert.equal(chips().length, 1);
  assert.equal(chips()[0]!.textContent, '📅 seg 07/12 às 19h');
  passar(n); passar(n);
  assert.equal(chips().length, 1, 'nunca duplica');
  n.chat.custom_attributes = { proxima_sessao: '2026-12-11', hora_sessao: '14:30' };
  passar(n);
  assert.equal(chips()[0]!.textContent, '📅 sex 11/12 às 14h30', 'sem consulta, a próxima sessão');
  n.chat.custom_attributes = {};
  passar(n);
  assert.equal(chips().length, 0, 'sem data nada aparece');
  const css = regra('html[data-dd-wa] [data-dd-wa-consulta]{')[0]!;
  assert.ok(css.includes('flex:none') && css.includes('color:var(--dd-wa-verde-texto)'));
});

test('CONSULTA PERDIDA: «Não compareceu» → pílula «Faltou», «Desmarcado» → «Desmarcou» (vermelhas), «Remarcado» → «Remarcou» (âmbar) logo depois da data, que fica riscada; outras situações não mudam nada; nunca duas pílulas', () => {
  const base = { data_consulta: '2026-12-12', hora_consulta: '11:00' };
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, cabecalho: true, atributos: { ...base } });
  rodar(JS, n);
  const chip = () => n.linhaNo!.filhos.find((f) => f.hasAttribute('data-dd-wa-consulta'))!;
  const pilulas = () => n.linhaNo!.filhos.filter((f) => f.hasAttribute('data-dd-wa-sit-pilula'));
  assert.equal(pilulas().length, 0, 'sem situação perdida: nenhuma pílula');
  assert.equal(chip().hasAttribute('data-dd-wa-sit'), false, 'e a data não é riscada');
  for (const [situacao, texto, tom] of [['Não compareceu', 'Faltou', 'vermelho'], ['Desmarcado', 'Desmarcou', 'vermelho'], ['Remarcado', 'Remarcou', 'ambar']] as const) {
    n.chat.custom_attributes = { ...base, situacao_consulta: situacao };
    passar(n); passar(n);
    assert.equal(pilulas().length, 1, `${situacao}: UMA pílula`);
    assert.equal(pilulas()[0]!.textContent, texto);
    assert.equal(pilulas()[0]!.getAttribute('data-tom'), tom);
    assert.equal(pilulas()[0]!.getAttribute('title'), 'Consulta ' + texto.toLowerCase());
    assert.equal(pilulas()[0]!.tag, 'b', 'é um <b>: as regras de «span depois do nome» (cinza com !important) não o alcançam');
    assert.equal(n.linhaNo!.filhos.indexOf(pilulas()[0]!), n.linhaNo!.filhos.indexOf(chip()) + 1, 'logo depois da data');
    assert.equal(chip().getAttribute('data-dd-wa-sit'), texto, 'a data leva a marca que o CSS risca');
    assert.equal(chip().textContent, '📅 sáb 12/12 às 11h', 'o texto da data não muda');
  }
  n.chat.custom_attributes = { ...base, situacao_consulta: 'Não compareceu' }; passar(n);
  const mesma = pilulas()[0]!; passar(n); passar(n);
  assert.equal(pilulas()[0], mesma, 'a pílula não é refeita a cada passada (o mesmo nó)');
  for (const situacao of ['Agendado', 'Confirmado', 'Atendido', '', undefined]) {
    n.chat.custom_attributes = { ...base, situacao_consulta: situacao };
    passar(n);
    assert.equal(pilulas().length, 0, `«${String(situacao)}»: sem pílula`);
    assert.equal(chip().hasAttribute('data-dd-wa-sit'), false, `«${String(situacao)}»: sem risco`);
  }
  // some a data (a conversa trocou): a pílula vai junto
  n.chat.custom_attributes = { ...base, situacao_consulta: 'Desmarcado' }; passar(n);
  assert.equal(pilulas().length, 1);
  n.chat.custom_attributes = { situacao_consulta: 'Desmarcado' }; passar(n);
  assert.equal(pilulas().length, 0, 'sem data não sobra pílula solta'); assert.equal(n.linhaNo!.filhos.filter((f) => f.hasAttribute('data-dd-wa-consulta')).length, 0);
  // o chip foi tirado por outro caminho e deixou a pílula para trás: a passada seguinte a limpa
  n.chat.custom_attributes = { ...base, situacao_consulta: 'Desmarcado' }; passar(n);
  n.linhaNo!.removeChild(chip()); assert.equal(pilulas().length, 1, 'ficou órfã');
  n.chat.custom_attributes = {}; passar(n);
  assert.equal(pilulas().length, 0, 'sem data e sem chip, a pílula órfã sai');
});

test('CONSULTA PERDIDA CSS: as cores aprovadas (vermelha #b42318 sobre #fdecea; âmbar #9a5b00 sobre #fff4e0), a cor com !important, a data riscada, e a faixa da consulta (#dd-cs) esconde a pílula junto com a data', () => {
  const css = (sel: string) => regra(sel)[0]!;
  assert.ok(css('html[data-dd-wa] [data-dd-wa-sit-pilula][data-tom="vermelho"]{').includes('background:#fdecea;color:#b42318!important'));
  assert.ok(css('html[data-dd-wa] [data-dd-wa-sit-pilula][data-tom="ambar"]{').includes('background:#fff4e0;color:#9a5b00!important'));
  const base = css('html[data-dd-wa] [data-dd-wa-sit-pilula]{');
  for (const p of ['flex:0 0 auto', 'margin-left:6px', 'padding:1px 8px', 'border-radius:10px', 'font-size:12px', 'line-height:18px', 'font-weight:700']) assert.ok(base.includes(p), p);
  assert.ok(css('html[data-dd-wa] [data-dd-wa-consulta][data-dd-wa-sit]{').includes('text-decoration:line-through;text-decoration-color:rgba(102,119,129,.6)'));
});

test('PRÓXIMO PASSO a): paciente esperando → «Responder Maria · esperando há 4h50 [Responder]» com a cor da espera; o botão só põe o cursor na caixa; nada é enviado nem gravado', () => {
  const T = Math.round(Date.now() / 1000);
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: T - 290 * 60, message_type: 0, content: 'oi' }], area: true, aviso: TEXTO_SOFIA, caixa: {}, nomeContato: 'MARIA da Silva', atributos: {} });
  rodar(JS, n);
  assert.equal(n.faixa!.getAttribute('data-dd-passo-on'), '1');
  assert.equal(textoDoLado(n), 'Responder Maria | esperando há 4h50 | Responder');
  const pilula = ladoDe(passoNo(n)).filhos[1]!;
  assert.equal(pilula.getAttribute('data-dd-cor'), 'vermelho');
  botoesDoPasso(n)[0]!.click();
  assert.ok(n.editorNo!.focos >= 1, 'o cursor vai para a caixa');
  assert.equal(n.execucoes.length, 0, 'não escreve nada');
  assert.equal(n.despachos.length, 0);
  // a conta do tempo anda: 20 min → amarelo
  n.chat.messages[0]!.created_at = T - 20 * 60;
  passar(n);
  assert.equal(ladoDe(passoNo(n)).filhos[1]!.getAttribute('data-dd-cor'), 'amarelo');
  assert.equal(n.faixa!.filhos.filter((f) => f.hasAttribute('data-dd-passo')).length, 1, 'um só próximo passo na faixa');
});

test('PRÓXIMO PASSO a): a resposta automática do robô NÃO tira o paciente da espera, mas uma resposta humana tira (vira «nada pendente»)', () => {
  const T = Math.round(Date.now() / 1000);
  const msgs: Msg[] = [{ id: 1, created_at: T - 30 * 60, message_type: 0 }, { id: 2, created_at: T - 29 * 60, message_type: 1, content: 'Recebemos sua mensagem', sender: { type: 'agent_bot' } }];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, area: true, aviso: TEXTO_SOFIA, nomeContato: 'Ana', atributos: {} });
  rodar(JS, n);
  assert.equal(textoDoLado(n), 'Responder Ana | esperando há 30 min | Responder');
  n.chat.messages.push({ id: 3, created_at: T - 5 * 60, message_type: 1, content: 'Olá, Ana!', sender: { type: 'user' } });
  passar(n);
  assert.equal(textoDoLado(n), '✓ Nada pendente nesta conversa');
});

test('PRÓXIMO PASSO b): consulta que já passou («veio na avaliação de DD/MM?») → [Sim, veio] grava Compareceu; [Não veio] grava situacao_consulta = Não compareceu e MANTÉM a etapa, SÓ se a opção existir no CRM, senão abre o menu da etapa', async () => {
  const ontem = dtLocal(-2);
  const dia = `${String(ontem.getDate()).padStart(2, '0')}/${String(ontem.getMonth() + 1).padStart(2, '0')}`;
  const attrs: Record<string, unknown> = { etapa: 'Agendado', data_consulta: isoDe(ontem), hora_consulta: '11:00' };
  const monta = (defs: unknown[], atributos: Record<string, unknown> = attrs) => {
    const srv = servidor(atributos);
    const f = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => (url.includes('/custom_attribute_definitions') ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(defs) }) : srv.fetchFalso(url, init));
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aba: true, aviso: TEXTO_SOFIA, nomeContato: 'Maria Souza', atributos, fetch: f, cookie: COOKIE_CW, timers: true });
    rodar(JS, n);
    return { n, srv };
  };
  const a = monta(DEFS);
  assert.equal(textoDoLado(a.n), `Maria veio na avaliação de ${dia}? | Sim, veio | Não veio`);
  botoesDoPasso(a.n)[0]!.click(); await esperar();
  assert.deepEqual(a.srv.estado.atributos, { ...attrs, etapa: 'Compareceu' }, '«Sim, veio» → Compareceu e nada mais');
  assert.equal(desfazerNo(a.n).hidden, false, 'com Desfazer');
  // «Não veio»: só situacao_consulta = Não compareceu; a etapa continua Agendado (a conversa segue na régua de falta); nada de Resgate
  const b = monta(DEFS);
  botoesDoPasso(b.n)[1]!.click(); await esperar();
  assert.deepEqual(b.srv.estado.atributos, { ...attrs, situacao_consulta: 'Não compareceu' });
  assert.equal((b.srv.estado.atributos as Record<string, unknown>).etapa, 'Agendado', 'a etapa NÃO mudou');
  assert.equal(desfazerNo(b.n).filhos[0]!.filhos[1]!.textContent, 'Não compareceu');
  desfazerNo(b.n).filhos[1]!.click(); await esperar();
  assert.deepEqual(b.srv.estado.atributos, attrs, 'Desfazer tira a chave que não existia');
  // com uma situação anterior («Agendado»), o Desfazer volta o valor ANTERIOR da situacao_consulta
  const antes = { ...attrs, situacao_consulta: 'Agendado' };
  const e = monta(DEFS, antes);
  botoesDoPasso(e.n)[1]!.click(); await esperar();
  assert.deepEqual(e.srv.estado.atributos, { ...antes, situacao_consulta: 'Não compareceu' });
  desfazerNo(e.n).filhos[1]!.click(); await esperar();
  assert.deepEqual(e.srv.estado.atributos, antes, 'Desfazer volta «Agendado»');
  // sem a opção «Não compareceu» no CRM: não inventa (nem Resgate, nem Faltou), abre o menu da etapa
  const c = monta(DEFS.filter((d) => d.attribute_key === 'motivo_nao_agendamento').concat([{ attribute_key: 'etapa', attribute_values: ['Agendado', 'Perdido', 'Resgate'] }, { attribute_key: 'situacao_consulta', attribute_values: ['Compareceu', 'Faltou'] }] as never));
  botoesDoPasso(c.n)[1]!.click(); await esperar();
  assert.equal(c.srv.chamadas.filter((x) => x.metodo === 'POST').length, 0, 'nada gravado');
  assert.equal(avisoNo(c.n).textContent, 'Escolha a etapa certa no botão «Etapa».');
  assert.equal(etapaNo(c.n).lastChild!.hidden, false, 'o menu da etapa abriu');
  // quem já está Compareceu/Perdido não recebe a pergunta
  const d = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aviso: TEXTO_SOFIA, atributos: { ...attrs, etapa: 'Compareceu' } });
  rodar(JS, d);
  assert.equal(textoDoLado(d), '✓ Nada pendente nesta conversa');
});

test('PRÓXIMO PASSO b): a pergunta «veio?» NÃO aparece quando a situação da consulta já foi resolvida (Atendido, Desmarcado, Não compareceu); vazia/Agendado/Confirmado aparecem', () => {
  const ontem = dtLocal(-2);
  const pergunta = (situ: string | undefined) => {
    const atributos: Record<string, unknown> = { etapa: 'Agendado', data_consulta: isoDe(ontem), hora_consulta: '11:00' };
    if (situ !== undefined) atributos.situacao_consulta = situ;
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aviso: TEXTO_SOFIA, nomeContato: 'Maria Souza', atributos });
    rodar(JS, n);
    return textoDoLado(n).includes('Sim, veio');
  };
  for (const aberta of [undefined, '', 'Agendado', 'Confirmado']) assert.equal(pergunta(aberta), true, String(aberta));
  for (const resolvida of ['Atendido', 'Desmarcado', 'Não compareceu']) assert.equal(pergunta(resolvida), false, resolvida);
});

test('PRÓXIMO PASSO a): resposta de VERDADE da Sofia (agent_bot) tira o paciente da espera; só o aviso «Recebemos sua mensagem» não tira', () => {
  const T = Math.round(Date.now() / 1000);
  const msgs: Msg[] = [{ id: 1, created_at: T - 30 * 60, message_type: 0 }, { id: 2, created_at: T - 29 * 60, message_type: 1, content: 'Oi! Posso te ajudar a marcar a avaliação?', sender: { type: 'agent_bot' } }];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, area: true, aviso: TEXTO_SOFIA, nomeContato: 'Ana', atributos: {} });
  rodar(JS, n);
  assert.equal(textoDoLado(n), '✓ Nada pendente nesta conversa');
});

test('PRÓXIMO PASSO c): consulta amanhã → [Confirmar] só coloca o texto na CAIXA (revisar e enviar); caixa com texto, em nota privada ou ausente não é mexida; NUNCA envia', () => {
  const amanha = dtLocal(1);
  const attrs = { etapa: 'Agendado', data_consulta: isoDe(amanha), hora_consulta: '11:00' };
  const monta = (caixa: { texto?: string; privada?: boolean; semEditor?: boolean }) => { const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aviso: TEXTO_SOFIA, nomeContato: 'Maria Souza', atributos: attrs, caixa, botaoEnviar: 'Enviar' }); rodar(JS, n); return n; };
  const n = monta({});
  assert.equal(textoDoLado(n), 'Confirmar a consulta de amanhã às 11h | Confirmar');
  botoesDoPasso(n)[0]!.click();
  assert.equal(n.execucoes.length, 1);
  assert.equal(n.execucoes[0]!.cmd, 'insertText');
  assert.ok(n.execucoes[0]!.texto.startsWith('Olá, Maria!') && n.execucoes[0]!.texto.includes('às 11h'));
  assert.equal(n.enviar!.clicks, 0, 'o botão Enviar do Chatwoot NÃO é clicado');
  assert.equal(n.despachos.length, 0);
  assert.ok(avisoNo(n).textContent.includes('nada foi enviado'));
  // caixa com texto: não troca
  const ocupada = monta({ texto: 'Bom dia, já te respondo' });
  botoesDoPasso(ocupada)[0]!.click();
  assert.equal(ocupada.execucoes.length, 0);
  assert.ok(avisoNo(ocupada).textContent.includes('já tem texto'));
  // nota privada: não escreve
  const privada = monta({ privada: true });
  botoesDoPasso(privada)[0]!.click();
  assert.equal(privada.execucoes.length, 0);
  assert.ok(avisoNo(privada).textContent.includes('Nota interna'));
  // sem editor
  const sem = monta({ semEditor: true });
  botoesDoPasso(sem)[0]!.click();
  assert.equal(sem.execucoes.length, 0);
  assert.ok(avisoNo(sem).textContent.startsWith('Não achei a caixa'));
});

test('PRÓXIMO PASSO: a faixa de passos leva o TIPO do passo em data-dd-passo (a faixa «Consulta amanhã» lê «confirmar» para trazer o botão para dentro dela); o texto e o botão do passo seguem como eram', () => {
  const T = Math.round(Date.now() / 1000), amanha = dtLocal(1), ontem = dtLocal(-2);
  const tipo = (o: { msgs?: Msg[]; atributos: Record<string, unknown> }) => { const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: o.msgs ?? [], area: true, aviso: TEXTO_SOFIA, nomeContato: 'Maria Souza', atributos: o.atributos }); rodar(JS, n); return { n, tipo: passoNo(n).getAttribute('data-dd-passo') }; };
  const conf = tipo({ atributos: { etapa: 'Agendado', data_consulta: isoDe(amanha), hora_consulta: '11:00' } });
  assert.equal(conf.tipo, 'confirmar'); assert.equal(textoDoLado(conf.n), 'Confirmar a consulta de amanhã às 11h | Confirmar', 'a linha e o botão continuam na faixa de passos (quem os esconde é o CSS, só com a faixa da consulta)');
  assert.equal(tipo({ msgs: [{ id: 1, created_at: T - 30 * 60, message_type: 0 }], atributos: {} }).tipo, 'responder');
  assert.equal(tipo({ atributos: { etapa: 'Agendado', data_consulta: isoDe(ontem), hora_consulta: '11:00' } }).tipo, 'veio');
  assert.equal(tipo({ atributos: {} }).tipo, 'nada');
});

test('PRÓXIMO PASSO c): contato sem nome (ou com o telefone no lugar do nome) → o texto da caixa começa só com «Olá!»', () => {
  const attrs = { etapa: 'Agendado', data_consulta: isoDe(dtLocal(1)), hora_consulta: '11:00' };
  for (const nome of ['+55 94 91234-5678', '']) {
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aviso: TEXTO_SOFIA, nomeContato: nome, atributos: attrs, caixa: {}, botaoEnviar: 'Enviar' });
    rodar(JS, n);
    botoesDoPasso(n)[0]!.click();
    assert.equal(n.execucoes.length, 1, nome);
    assert.ok(n.execucoes[0]!.texto.startsWith('Olá! Passando para confirmar'), n.execucoes[0]!.texto);
  }
});

test('DESFAZER no celular: a barra sobe para cima da caixa de resposta (o JS mede a caixa e grava --dd-wa-desf-baixo); o CSS só usa isso abaixo de 768 px', async () => {
  const ontem = dtLocal(-2);
  const attrs = { etapa: 'Agendado', data_consulta: isoDe(ontem), hora_consulta: '11:00' };
  const srv = servidor(attrs);
  const opcoes = { path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aba: true, aviso: TEXTO_SOFIA, nomeContato: 'Maria Souza', atributos: attrs, fetch: srv.fetchFalso, cookie: COOKIE_CW, timers: true, caixaTopo: 700 };
  const n = navegador(opcoes);
  rodar(JS, n);
  assert.equal(n.vars.get('--dd-wa-desf-baixo'), undefined, 'sem a barra, nada é medido');
  botoesDoPasso(n)[0]!.click(); await esperar();
  assert.equal(desfazerNo(n).hidden, false);
  assert.equal(n.vars.get('--dd-wa-desf-baixo'), '240px', 'janela 900 − topo da caixa 700 + 40');
  // a caixa cresceu (mais texto): a barra acompanha na próxima volta
  opcoes.caixaTopo = 600; passar(n);
  assert.equal(n.vars.get('--dd-wa-desf-baixo'), '340px');
  const css = CSS_MODO_WHATSAPP;
  const i = css.indexOf('[data-dd-wa-desfazer]{bottom:calc(env(safe-area-inset-bottom,0px) + var(--dd-wa-desf-baixo,200px))}');
  assert.ok(i > 0, 'regra do celular');
  assert.ok(css.slice(css.lastIndexOf('@media', i), i).startsWith('@media (max-width:767px){'), 'dentro do @media de celular');
  assert.ok(css.indexOf('[data-dd-wa-desfazer]{position:fixed') < i, 'depois da regra base: vence pela ordem');
});

test('PRÓXIMO PASSO d): nada pendente; e o estado da Sofia fica à direita («✋ Sofia pausada» / «🤖 Sofia respondendo» / «🔕 Sofia calada») com o detalhe no title e ao clicar', () => {
  const casos: Array<[string, string, string]> = [['ativa', '🤖', 'Sofia respondendo'], ['pausada', '✋', 'Sofia pausada'], ['calada', '🔕', 'Sofia calada']];
  for (const [modo, ic, nome] of casos) {
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, aviso: { modo, tit: 'Título ' + modo, sub: 'Detalhe ' + modo }, atributos: {} });
    rodar(JS, n);
    assert.equal(textoDoLado(n), '✓ Nada pendente nesta conversa');
    const sof = passoNo(n).lastChild!;
    assert.equal(sof.filhos[0]!.textContent, ic);
    assert.equal(sof.filhos[1]!.textContent, nome);
    assert.equal(sof.getAttribute('title'), `Título ${modo} — Detalhe ${modo}`, 'o detalhe fica no title');
    assert.equal(sof.getAttribute('aria-expanded'), 'false');
    sof.click();
    assert.equal(n.faixa!.hasAttribute('data-dd-aberto'), true, 'clicar abre o detalhe');
    assert.equal(sof.getAttribute('aria-expanded'), 'true');
    sof.click();
    assert.equal(n.faixa!.hasAttribute('data-dd-aberto'), false);
  }
});

test('PRÓXIMO PASSO: pergunta «Pausar?», resultado/erro e a faixa sem estado NUNCA são escondidos; o passo volta quando passam; sair do modo desfaz tudo', () => {
  const T = Math.round(Date.now() / 1000);
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: T - 60, message_type: 0 }], area: true, aviso: TEXTO_SOFIA, atributos: {} });
  rodar(JS, n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), true);
  n.faixa!.setAttribute('data-dd-pausar', 'confirmar'); // «A Sofia vai parar de responder… Pausar?»
  passar(n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), false, 'o título/pergunta voltam');
  assert.equal(n.faixa!.filhos.some((f) => f.hasAttribute('data-dd-passo')), false);
  n.faixa!.setAttribute('data-dd-pausar', 'ativa');
  passar(n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), true);
  n.faixa!.props['.dd-sub.dd-ok,.dd-sub.dd-erro,.dd-sub.dd-fixa'] = new No('span'); // «✓ Pronto!…» ou «Não consegui…»
  passar(n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), false, 'resultado e erro ficam à vista');
  delete n.faixa!.props['.dd-sub.dd-ok,.dd-sub.dd-erro,.dd-sub.dd-fixa'];
  passar(n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), true);
  n.location.search = '?modo=padrao';
  passar(n);
  assert.equal(n.faixa!.hasAttribute('data-dd-passo-on'), false);
  assert.equal(n.faixa!.filhos.some((f) => f.hasAttribute('data-dd-passo')), false, 'sair do modo tira o passo');
  // sem faixa da Sofia (caixa sem Sofia): nada é inventado
  const sem = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], area: true, atributos: {} });
  rodar(JS, sem);
  assert.equal(sem.faixa, null);
});

test('PRÓXIMO PASSO (CSS): uma linha só, o título da Sofia só aparece aberto ou com pergunta/resultado; botão em contorno; faixa é «container» e a pílula/rótulo encolhem pelo espaço', () => {
  const B = 'html[data-dd-wa] [data-dd-pausar][data-dd-passo-on]';
  assert.ok(regra(B + ' .dd-txt{display:none}').length === 1);
  assert.ok(regra(B + '[data-dd-aberto] .dd-txt{').some((l) => l.includes('flex:1 0 100%')), 'aberto: o detalhe vem embaixo, inteiro');
  assert.ok(regra(B + ' .dd-bts button{').some((l) => l.includes('background:transparent') && l.includes('border:1px solid var(--dd-wa-verde-texto)')), '«Devolver para a Sofia» em contorno');
  assert.ok(regra(B + '>[data-dd-passo]{').some((l) => l.includes('flex:1 1 300px') && l.includes('min-width:0')), 'o passo encolhe (reticências) e a faixa quebra sozinha quando não cabe');
  assert.ok(regra(B + '{').some((l) => l.includes('flex-wrap:wrap')));
  assert.ok(regra('html[data-dd-wa] [data-dd-pausar]{container:dd-aviso/inline-size}').length === 1);
  assert.ok(CSS_MODO_WHATSAPP.includes('@container dd-aviso (max-width:560px){\nhtml[data-dd-wa] [data-dd-passo] button.sofia .rot{display:none}'), 'estreito: só o ícone da Sofia');
  assert.ok(CSS_MODO_WHATSAPP.includes('@container dd-aviso (max-width:430px){\nhtml[data-dd-wa] [data-dd-passo] .esp .pre{display:none}'), 'mais estreito: «há 4h50»');
  assert.ok(regra('[data-dd-passo] .txt{').some((l) => l.includes('text-overflow:ellipsis') && l.includes('white-space:nowrap')));
  for (const c of ['verde', 'amarelo', 'vermelho']) assert.ok(regra(`[data-dd-cor="${c}"]{`).some((l) => l.includes(`var(--dd-wa-esp-${c}-f)`) && l.includes(`var(--dd-wa-esp-${c})`)), c);
});

test('CORES da espera: texto com contraste ≥ 4,5:1 sobre o fundo suave, no claro e no escuro', () => {
  const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
  const razao = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const claro = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa]{--dd-wa-esp-verde'))!;
  for (const c of ['verde', 'amarelo', 'vermelho']) {
    const t = claro.match(new RegExp(`--dd-wa-esp-${c}:(#[0-9a-f]{6})`))![1]!, f = claro.match(new RegExp(`--dd-wa-esp-${c}-f:(#[0-9a-f]{6})`))![1]!;
    assert.ok(razao(t, f) >= 4.5, `${c} claro ${razao(t, f).toFixed(2)}`);
  }
  // escuro: o fundo suave é translúcido sobre o #161717 da lista; confere sobre o fundo composto aproximado
  const escuro = CSS_MODO_WHATSAPP.split('\n').find((l) => l.startsWith('html[data-dd-wa] body.dark,html[data-dd-wa][data-wap-escuro] body{--dd-wa-esp-verde'))!;
  const compor = (rgba: string) => { const m = rgba.match(/rgba\((\d+),(\d+),(\d+),([\d.]+)\)/)!; const a = Number(m[4]); const base = [0x16, 0x17, 0x17]; return '#' + [1, 2, 3].map((i, k) => Math.round(Number(m[i]) * a + base[k]! * (1 - a)).toString(16).padStart(2, '0')).join(''); };
  for (const c of ['verde', 'amarelo', 'vermelho']) {
    const t = escuro.match(new RegExp(`--dd-wa-esp-${c}:(#[0-9a-f]{6})`))![1]!, f = escuro.match(new RegExp(`--dd-wa-esp-${c}-f:(rgba\\([^)]*\\))`))![1]!;
    assert.ok(razao(t, compor(f)) >= 4.5, `${c} escuro ${razao(t, compor(f)).toFixed(2)}`);
  }
});

test('RELÓGIO na lista: «⏱ 6 min» colorido quando o paciente espera (o waiting_since completa o histórico curto da lista); senão a última atividade em cinza; nome repetido ou desconhecido fica cinza', () => {
  const T = Math.round(Date.now() / 1000);
  type Conv = { id: number; meta: { sender: { name: string } }; messages: Array<Record<string, unknown>>; waiting_since?: number };
  const conv = (id: number, nome: string, extra: Partial<Conv>): Conv => ({ id, meta: { sender: { name: nome } }, messages: [], ...extra });
  const todas = [
    conv(10, 'Maria Souza', { waiting_since: T - 6 * 60, messages: [{ id: 1, created_at: T - 6 * 60, message_type: 0 }] }),
    conv(11, 'Ana Lima', { waiting_since: 0, messages: [{ id: 2, created_at: T - 3 * 60, message_type: 1, sender: { type: 'user' }, content: 'oi' }] }),
    conv(12, 'Bia Rocha', { waiting_since: T - 100 * 60, messages: [{ id: 3, created_at: T - 99 * 60, message_type: 1, sender: { type: 'agent_bot' }, content: 'Recebemos sua mensagem' }] }),
    conv(13, 'Repetido', { waiting_since: T - 5 * 60, messages: [{ id: 4, created_at: T - 5 * 60, message_type: 0 }] }),
    conv(14, 'Repetido', { waiting_since: T - 50 * 60, messages: [{ id: 5, created_at: T - 50 * 60, message_type: 0 }] }),
  ];
  const n = navegador({
    path: '/app/accounts/4/conversations/3', mensagens: [], todas,
    spans: [
      { texto: '6m • 6m', cartao: 'Maria Souza\nOlá\n6m • 6m' }, { texto: '3m • 3m', cartao: 'Ana Lima\nOK\n3m • 3m' }, { texto: '2h • 99m', cartao: 'Bia Rocha\nRecebemos sua mensagem' },
      { texto: '5m • 5m', cartao: 'Repetido\nx' }, { texto: '1d • 1d', cartao: 'Fulano Sem Conversa\nx' },
    ],
  });
  rodar(JS, n);
  const lido = n.spansNo.map((x) => [x.getAttribute('data-dd-esp'), x.getAttribute('data-dd-cor')]);
  assert.deepEqual(lido, [['⏱ 6 min', 'verde'], ['3m', 'cinza'], ['⏱ 1h40', 'vermelho'], ['5m', 'cinza'], ['1d', 'cinza']]);
  // o texto original do Chatwoot nunca é reescrito (o Vue o reescreve; o desenho vem do atributo + ::after)
  assert.deepEqual(n.spansNo.map((x) => x.textContent), ['6m • 6m', '3m • 3m', '2h • 99m', '5m • 5m', '1d • 1d']);
  // a conversa mudou (o paciente foi respondido): na passada seguinte volta ao cinza
  todas[0]!.messages.push({ id: 6, created_at: T - 60, message_type: 1, sender: { type: 'user' }, content: 'resp' });
  todas[0]!.waiting_since = 0;
  passar(n);
  assert.deepEqual([n.spansNo[0]!.getAttribute('data-dd-esp'), n.spansNo[0]!.getAttribute('data-dd-cor')], ['6m', 'cinza']);
  // o CSS: o texto do Vue some (fonte 0) e o atributo é desenhado por ::after, nas mesmas cores da faixa
  assert.ok(regra('html[data-dd-wa] .conversations-list [data-dd-esp]{').some((l) => l.includes('font-size:0!important')));
  assert.ok(regra('.conversations-list [data-dd-esp]::after{').some((l) => l.includes('content:attr(data-dd-esp)')));
  for (const c of ['verde', 'amarelo', 'vermelho', 'cinza']) assert.ok(regra(`[data-dd-esp][data-dd-cor="${c}"]::after{`).length === 1, c);
  // sair do modo tira os atributos
  n.location.search = '?modo=padrao';
  passar(n);
  assert.ok(n.spansNo.every((x) => !x.hasAttribute('data-dd-esp') && !x.hasAttribute('data-dd-cor')));
});

test('pílula do dia ganha do rótulo do robô (`margin-top:22px!important` do chatwoot-rotulo-robo): a margem dela também é !important, senão a data cai por cima do balão anterior', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] .message-bubble-container[data-dd-dia]{position:relative;margin-top:44px!important}'));
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] .message-bubble-container[data-dd-dia][data-dd-rotulo]{margin-top:64px!important}'));
});

test('MENU ENXUTO: o seletor que esconde a barra vale para TODOS os papéis (não só agent) e cede só ao «Mostrar tudo» da administradora; ☰ e avatar ficam fora; Ctrl+Alt+G só da administradora', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('nav>ul>li:not(:has(.i-lucide-message-circle))'))!;
  assert.ok(regra.startsWith('html[data-dd-wa]:not([data-dd-wa-tudo]) aside:has(~main) nav>ul>li:not('), regra);
  assert.ok(!regra.includes('data-dd-wa-simples'), 'a administradora também vê enxuto');
  assert.ok(regra.includes(':not([data-ia-menu])') && regra.includes(':not(:has([data-ia-menu]))') && regra.endsWith('{display:none!important}'), 'Conversas e Sofia ficam');
  assert.ok(!regra.includes('data-dd-wa-menu-btn'), 'o ☰ (filho da barra, não de nav>ul>li) não é tocado');
  assert.ok(JS.includes("e.code === 'KeyG'") && JS.includes("papel() === 'administrator'"), 'atalho de «Mostrar tudo» só da administradora');
});

test('FILTROS sem emoji: ícones Phosphor fill EMBUTIDOS (sem CDN), 18 px, currentColor; cinza claro #f0f2f5, ativo #d9fdd3/#008069, folgas aprovadas; «＋ Avançado» fica', () => {
  const ini = JS.indexOf('// ícones: Phosphor'), fim = JS.indexOf('function marcarFiltroAtivo');
  const bloco = JS.slice(ini, fim);
  assert.equal(/\p{Extended_Pictographic}/u.test(bloco.replace('＋', '')), false, 'nenhum emoji nos botões de filtro');
  assert.ok(!bloco.includes('jsdelivr') && !bloco.includes('unpkg'), 'sem CDN');
  assert.ok(bloco.includes('licença MIT') && bloco.includes("setAttribute('viewBox', '0 0 256 256')") && bloco.includes("setAttribute('fill', 'currentColor')") && bloco.includes("'18'"));
  for (const k of ['todas', 'responder', 'novos', 'quentes', 'agendados', 'faltaram', 'vieram', 'depois', 'semresposta', 'urgentes', 'pagou', 'resgate', 'retorno', 'perdidos']) assert.ok(bloco.includes('    ' + k + ": ['M"), 'ícone ' + k);
  assert.ok(bloco.includes("'＋ Avançado'"));
  assert.ok(!/botaoFiltro\('[^a-z]/.test(JS), 'o 1º argumento é nome de ícone, não emoji');
  const css = CSS_MODO_WHATSAPP;
  assert.ok(css.includes('html[data-dd-wa] [data-dd-filtros]{flex-shrink:0;height:auto!important;padding:12px 16px 14px'));
  assert.ok(css.includes('gap:10px 8px') && css.includes('height:34px;gap:7px;padding:0 14px 0 11px;border:0;border-radius:9999px;background:#f0f2f5;color:#54656f;font:500 14px'));
  assert.ok(css.includes('background:#d9fdd3;color:#008069;font-weight:600'));
  assert.doesNotThrow(() => new Function(JS));
});

test('NÃO SAIU: marca só saída, não privada, SEM source_id e com mais de 60 s; entrada, privada, com source_id e recente NÃO marcam; nada é gravado', () => {
  const agora = Math.round(Date.now() / 1000);
  const caixas = [{ id: 1, name: 'Clínica 5883', channel_type: 'Channel::Whatsapp' }, { id: 2, name: 'Anúncios 1111', channel_type: 'Channel::Whatsapp' }];
  const mensagens: Msg[] = [
    { id: 1, created_at: agora - 120, message_type: 1, source_id: null },            // marca
    { id: 2, created_at: agora - 120, message_type: 1, source_id: 'wamid.X' },       // entregue: não
    { id: 3, created_at: agora - 120, message_type: 1, private: true },               // nota privada: não
    { id: 4, created_at: agora - 20, message_type: 1 },                               // recente: não
    { id: 5, created_at: agora - 120, message_type: 0 },                              // entrada: não
    { id: 6, created_at: agora - 120, message_type: 2 },                              // atividade: não
    { id: 7, created_at: agora - 120, message_type: 1, source_id: '' },              // marca
  ];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens, caixas });
  rodar(JS, n);
  assert.deepEqual(n.containers.map((c) => c.hasAttribute('data-dd-nao-saiu')), [true, false, false, false, false, false, true]);
  assert.equal(n.despachos.length, 0, 'só leitura');
  const sem = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: agora - 120, message_type: 1 }] }); // conversa fora de número de envio
  rodar(JS, sem);
  assert.equal(sem.containers[0]!.hasAttribute('data-dd-nao-saiu'), false);
});

test('NÃO SAIU: só o círculo vermelho «!» (22 px, #ea0038, 10 px do balão), respiro de 10 px entre balões, popover com «Reenviar pelo …» que NÃO envia sozinho; a pílula do dia (#628) segue intacta', () => {
  const css = CSS_MODO_WHATSAPP;
  assert.ok(css.includes('html[data-dd-wa] [data-dd-nao-saiu-bolha]::before{content:"!"'), 'o «!» é o ::before de um <span> injetado, não do contêiner');
  assert.ok(!css.includes('.message-bubble-container[data-dd-nao-saiu]::before') && !css.includes('.message-bubble-container[data-dd-nao-saiu]::after'), 'não toca ::before (rótulo) nem ::after (pílula do dia) do contêiner');
  assert.ok(css.includes('width:22px;height:22px;border-radius:9999px;background:#ea0038;color:#fff') && css.includes('width:32px;height:32px;margin-right:4px'), 'círculo de 22 px dentro de área de toque de 32 px');
  assert.ok(css.includes('html[data-dd-wa] .message-bubble-container{margin-bottom:10px!important}'));
  assert.ok(css.includes('.message-bubble-container[data-dd-dia]{position:relative;margin-top:44px!important}') && css.includes('[data-dd-dia][data-dd-rotulo]{margin-top:64px!important}'), 'pílula do dia intacta');
  assert.ok(JS.includes("'Esta mensagem não foi enviada.'") && JS.includes("'Reenviar pelo '"));
  assert.ok(JS.includes('navigator.clipboard.writeText') && JS.includes('abrirNovaConversa(outro.cx)'), 'copia o texto e abre a Nova conversa no outro número');
  const bloco = JS.slice(JS.indexOf('function abrirNaoSaiu'), JS.indexOf('function limparNaoSaiu'));
  assert.ok(!/fetch\(|XMLHttpRequest|sendMessage|createMessage|dispatch\(/.test(bloco), 'nenhum envio automático');
  assert.ok(JS.includes('data-dd-nao-saiu-pop') && JS.includes('fecharNaoSaiu();'), 'fecha ao clicar fora');
  assert.ok(!JS.includes('data-dd-nao-saiu]::before'));
  assert.ok(!JS.slice(JS.indexOf('function naoSaiu'), JS.indexOf('function outroNumero')).includes('private === false'));
});

test('AVISO DA ASSINATURA: o texto em pt-BR do editor ganha data-dd-wa-aviso-assin (só na caixa de resposta) e o CSS o esconde; nada é apagado', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('html[data-dd-wa] [data-dd-wa-aviso-assin]{display:none!important}'));
  assert.ok(JS.includes("'.reply-box *'") && JS.includes('A assinatura da mensagem n[aã]o est[aá] configurada'), 'só dentro da caixa de resposta, pelo texto em português');
  assert.ok(JS.includes("classList.contains('reply-box')"), 'nunca marca a caixa de resposta inteira');
  assert.ok(JS.includes('try { marcarAvisoAssinatura(); } catch (e) {}') && JS.includes("removeAttribute('data-dd-wa-aviso-assin')"), 'entra na passada e as marcas são refeitas');
  assert.doesNotThrow(() => new Function(JS));
});

const CAIXAS_2 = [{ id: 1, name: 'Clínica 5883', channel_type: 'Channel::Whatsapp' }, { id: 2, name: 'Anúncios 1111', channel_type: 'Channel::Whatsapp' }];
const CAIXAS_EVO = [{ id: 5, name: 'Não oficial 9999', channel_type: 'Channel::Api' }, ...CAIXAS_2];

test('NÃO SAIU: o «!» é um <span> injetado (1º filho), convive com data-dd-rotulo e data-dd-dia no mesmo balão, e some quando a mensagem sai', () => {
  const agora = Math.round(Date.now() / 1000);
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: agora - 120, message_type: 1, source_id: null }], caixas: CAIXAS_2 });
  const c = n.containers[0]!;
  c.setAttribute('data-dd-rotulo', 'robo'); c.setAttribute('data-dd-dia', '07/12');
  rodar(JS, n);
  assert.equal(c.filhos.length, 1);
  const b = c.filhos[0]!;
  assert.ok(b.hasAttribute('data-dd-nao-saiu-bolha') && b.getAttribute('role') === 'button' && b.getAttribute('tabindex') === '0');
  assert.ok(c.hasAttribute('data-dd-rotulo') && c.hasAttribute('data-dd-dia'), 'rótulo e pílula do dia intactos');
  passar(n);
  assert.equal(c.filhos.length, 1, 'não duplica a cada passada');
  // o toque no «!» abre o balão (e só nele)
  b.props['closest:[data-dd-nao-saiu-bolha]'] = b; b.props['closest:.message-bubble-container'] = c;
  n.disparar('click', { target: b, clientX: 20, clientY: 50, preventDefault() {}, stopPropagation() {} });
  const pop = n.body.filhos.find((f) => f.hasAttribute('data-dd-nao-saiu-pop'))!;
  assert.ok(pop && !pop.hidden, 'balão aberto');
  n.chat.messages[0]!.source_id = 'wamid.Y'; // a Meta entregou
  passar(n);
  assert.equal(c.filhos.length, 0, 'o «!» some');
  assert.equal(c.hasAttribute('data-dd-nao-saiu'), false);
});

test('NÃO SAIU: caixa «Não oficial» (Evolution) NÃO marca por falta de source_id; falha (status failed) marca em qualquer caixa; Kapso/oficial marca sem source_id', () => {
  const agora = Math.round(Date.now() / 1000);
  const msgs: Msg[] = [{ id: 1, created_at: agora - 120, message_type: 1, source_id: null }, { id: 2, created_at: agora - 120, message_type: 1, source_id: null, status: 'failed' }, { id: 3, created_at: agora - 5, message_type: 1, status: 'failed' }];
  const evo = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, caixas: CAIXAS_EVO });
  rodar(JS, evo);
  assert.deepEqual(evo.containers.map((c) => c.hasAttribute('data-dd-nao-saiu')), [false, true, true], 'Evolution: só a que falhou');
  const kapso = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, caixas: CAIXAS_2 });
  rodar(JS, kapso);
  assert.deepEqual(kapso.containers.map((c) => c.hasAttribute('data-dd-nao-saiu')), [true, true, true]);
  const fora = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, caixas: [{ id: 9, name: 'Instagram', channel_type: 'Channel::Instagram' }] });
  rodar(JS, fora);
  assert.deepEqual(fora.containers.map((c) => c.hasAttribute('data-dd-nao-saiu')), [false, true, true], 'caixa qualquer: só failed');
});

test('NÃO SAIU: «Reenviar» não mistura pacientes: troca de conversa fecha o balão e o clique antigo não copia nem abre nada; Esc também fecha', () => {
  const agora = Math.round(Date.now() / 1000);
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [{ id: 1, created_at: agora - 120, message_type: 1, source_id: null, content: 'texto do paciente A' }], caixas: CAIXAS_2 });
  const copiados: string[] = [];
  (n.ctx as Record<string, unknown>).navigator = { clipboard: { writeText: (t: string) => void copiados.push(t) } };
  const agendados: Array<() => void> = []; (n.ctx as Record<string, unknown>).setTimeout = (f: () => void) => agendados.push(f);
  rodar(JS, n);
  const c = n.containers[0]!, b = c.filhos[0]!;
  b.props['closest:[data-dd-nao-saiu-bolha]'] = b; b.props['closest:.message-bubble-container'] = c;
  const abrir = () => n.disparar('click', { target: b, clientX: 20, clientY: 50, preventDefault() {}, stopPropagation() {} });
  abrir();
  const pop = n.body.filhos.find((f) => f.hasAttribute('data-dd-nao-saiu-pop'))!;
  const reenviar = pop.filhos.find((f) => f.tag === 'button')!;
  // 1) Esc fecha
  const esc = n.apertar({ key: 'Escape' });
  assert.ok(pop.hidden && esc.parou, 'Esc fecha');
  // 2) trocou de conversa com o balão aberto: some na passada e o botão antigo não faz nada
  abrir(); assert.equal(pop.hidden, false);
  n.chat.id = 99;
  passar(n);
  assert.equal(pop.hidden, true, 'fecha ao trocar de conversa');
  reenviar.click();
  assert.deepEqual(copiados, [], 'nada copiado de outra conversa');
  assert.equal(agendados.length, 0, 'a Nova conversa não abre');
  // 3) mesma conversa: copia
  n.chat.id = 3; passar(n);
  abrir(); const re2 = n.body.filhos.find((f) => f.hasAttribute('data-dd-nao-saiu-pop'))!.filhos.find((f) => f.tag === 'button')!;
  re2.click();
  assert.deepEqual(copiados, ['texto do paciente A']);
});

test('NÃO SAIU + MOTIVO: o menu do «!» traz Motivo, O que fazer e o código entre o aviso e o botão; «Reenviar pelo» segue o único botão e nada é enviado; a chave por conta tira o bloco', () => {
  const agora = Math.round(Date.now() / 1000);
  const erro = { external_error: "130472: User's number is part of an experiment" };
  const mensagens: Msg[] = [{ id: 1, created_at: agora - 120, message_type: 1, source_id: null, status: 3, content: 'texto', content_attributes: erro }];
  const cena = (js: string) => {
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens, caixas: CAIXAS_EVO });
    rodar(js, n);
    return n;
  };
  const n = cena(JS);
  assert.equal(n.attrs.get('data-dd-mf'), '1', 'o bloco ligou na passada do modo');
  const c = n.containers[0]!, b = c.filhos[0]!;
  b.props['closest:[data-dd-nao-saiu-bolha]'] = b; b.props['closest:.message-bubble-container'] = c;
  n.disparar('click', { target: b, clientX: 20, clientY: 50, preventDefault() {}, stopPropagation() {} });
  const pop = n.body.filhos.find((f) => f.hasAttribute('data-dd-nao-saiu-pop'))!;
  assert.deepEqual(pop.filhos.map((f) => f.tag), ['div', 'div', 'button', 'div'], 'aviso · motivo · Reenviar · «O texto é copiado»');
  const bloco = pop.filhos[1]!; assert.equal(bloco.getAttribute('data-dd-mf-motivo'), '1');
  const texto = bloco.filhos.map((f) => f.textContent).join(' ');
  for (const k of ['Motivo', 'grupo de teste', 'O que fazer', 'Tentar de novo dá o mesmo erro', "130472 · User's number is part of an experiment"]) assert.ok(texto.includes(k), k);
  assert.equal(pop.filhos.filter((f) => f.tag === 'button').length, 1);
  assert.equal(n.despachos.length, 0, 'só leitura');
  // restringida a outra conta: o menu volta a ser o de antes (sem bloco), e o <html> nem é marcado
  const fora = cena(modoWhatsappJs({ [CHAVE]: '4,9', CHATWOOT_MOTIVO_FALHA_CONTAS: '9' }));
  assert.equal(fora.attrs.has('data-dd-mf'), false);
  const c2 = fora.containers[0]!, b2 = c2.filhos[0]!;
  b2.props['closest:[data-dd-nao-saiu-bolha]'] = b2; b2.props['closest:.message-bubble-container'] = c2;
  fora.disparar('click', { target: b2, clientX: 20, clientY: 50, preventDefault() {}, stopPropagation() {} });
  const pop2 = fora.body.filhos.find((f) => f.hasAttribute('data-dd-nao-saiu-pop'))!;
  assert.deepEqual(pop2.filhos.map((f) => f.tag), ['div', 'button', 'div'], 'o menu de antes, sem o bloco');
});

test('AVISO DA ASSINATURA: estrutura real do 4.19.1 (<p> com <Button> dentro) é achada e escondida; o botão-filho e a caixa de resposta ficam', () => {
  const caixa = Object.assign(new No('div'), { classList: { contains: (c: string) => c === 'reply-box' }, parentElement: null, textContent: 'A assinatura da mensagem não está configurada. Configurar agora Mensagem...' });
  const botao = Object.assign(new No('button'), { classList: { contains: () => false }, textContent: 'Configurar agora', children: [] as No[] });
  const p = Object.assign(new No('p'), { classList: { contains: () => false }, textContent: 'A assinatura da mensagem não está configurada. Configurar agora', children: [botao] });
  const outro = Object.assign(new No('span'), { classList: { contains: () => false }, textContent: 'Enviar', children: [] as No[] });
  botao.parentNode = p; (botao as unknown as { parentElement: No }).parentElement = p; (p as unknown as { parentElement: No }).parentElement = caixa; (outro as unknown as { parentElement: No }).parentElement = caixa;
  caixa.children = [p, outro];
  const n = navegador({ path: '/app/accounts/4/conversations/3', replyDesc: [caixa, p, botao, outro] });
  rodar(JS, n);
  assert.ok(p.hasAttribute('data-dd-wa-aviso-assin'), 'o <p> some');
  assert.equal(caixa.hasAttribute('data-dd-wa-aviso-assin'), false, 'nunca a caixa inteira');
  assert.equal(outro.hasAttribute('data-dd-wa-aviso-assin'), false);
});

test('AVISO DA ASSINATURA: nunca esconde o pai que tem o editor (.reply-box__top com editor vazio tem o mesmo texto do aviso)', () => {
  const ED = '[contenteditable],.ProseMirror,textarea,input';
  const AV = 'A assinatura da mensagem não está configurada. Configurar agora';
  const caixa = Object.assign(new No('div'), { classList: { contains: (c: string) => c === 'reply-box' }, parentElement: null, textContent: AV });
  const editor = Object.assign(new No('div'), { classList: { contains: () => false }, textContent: '', children: [] as No[] });
  const top = Object.assign(new No('div'), { classList: { contains: () => false }, textContent: AV });
  const raiz = Object.assign(new No('div'), { classList: { contains: () => false }, textContent: AV });
  const botao = Object.assign(new No('button'), { classList: { contains: () => false }, textContent: 'Configurar agora', children: [] as No[] });
  const p = Object.assign(new No('p'), { classList: { contains: () => false }, textContent: AV, children: [botao] });
  (botao as unknown as { parentElement: No }).parentElement = p; (p as unknown as { parentElement: No }).parentElement = raiz;
  (raiz as unknown as { parentElement: No }).parentElement = top; (editor as unknown as { parentElement: No }).parentElement = top;
  (top as unknown as { parentElement: No }).parentElement = caixa;
  raiz.children = [p]; top.children = [editor, raiz]; caixa.children = [top];
  top.props[ED] = editor; caixa.props[ED] = editor;
  const n = navegador({ path: '/app/accounts/4/conversations/3', replyDesc: [caixa, top, editor, raiz, p, botao] });
  rodar(JS, n);
  assert.equal(top.hasAttribute('data-dd-wa-aviso-assin'), false, 'o pai com o editor NUNCA some');
  assert.ok(raiz.hasAttribute('data-dd-wa-aviso-assin') || p.hasAttribute('data-dd-wa-aviso-assin'), 'o aviso some');
});

test('MOSTRAR TUDO (gestão): a administradora guarda a escolha no localStorage (botão e Ctrl+Alt+G); só ela; sair do modo limpa a marca', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3' });
  rodar(JS, n);
  assert.equal(n.attrs.has('data-dd-wa-tudo'), false);
  const r = n.apertar({ key: 'g', code: 'KeyG', ctrlKey: true, altKey: true });
  assert.ok(r.prevenido && n.attrs.has('data-dd-wa-tudo') && n.storage['dd-wa-tudo'] === '1');
  const volta = navegador({ path: '/app/accounts/4/conversations/3', storage: { 'dd-wa-tudo': '1' } });
  rodar(JS, volta);
  assert.equal(volta.attrs.has('data-dd-wa-tudo'), true, 'volta aberto');
  volta.apertar({ key: 'g', code: 'KeyG', ctrlKey: true, altKey: true });
  assert.equal(volta.attrs.has('data-dd-wa-tudo'), false); assert.equal(volta.storage['dd-wa-tudo'], undefined, 'desligar apaga a lembrança');
  const agente = navegador({ path: '/app/accounts/4/conversations/3', papel: 'agent', storage: { 'dd-wa-tudo': '1' } });
  rodar(JS, agente);
  assert.equal(agente.attrs.has('data-dd-wa-tudo'), false, 'atendente nunca vê tudo');
});

test('RESPOSTA COM CITAÇÃO: citação em cima (largura toda, barra verde) e o texto embaixo no tamanho normal', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes(':has(>div.cursor-pointer.rounded-lg:first-child){flex-wrap:wrap!important}'), 'o balão com citação quebra linha');
  assert.ok(CSS_MODO_WHATSAPP.includes('>div.cursor-pointer.rounded-lg:first-child{flex:0 0 100%!important'), 'a citação ocupa a largura toda');
  assert.ok(CSS_MODO_WHATSAPP.includes(':has(>div.cursor-pointer.rounded-lg:first-child)>div:nth-child(2){flex:1 1 auto!important;margin:0!important;font-size:14px!important'), 'o texto da resposta não herda o estilo da hora');
});

test('CITAÇÃO: texto citado menor e cinza (mira o .prose-bubble) e fundo por variável (claro e escuro)', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('>div.cursor-pointer.rounded-lg:first-child .prose-bubble{font-size:13px!important'), 'o 14px da regra geral do prose-bubble não vence');
  assert.ok(CSS_MODO_WHATSAPP.includes('background:var(--dd-wa-citacao)!important'), 'sem cor fixa');
  assert.ok(CSS_MODO_WHATSAPP.includes('--dd-wa-citacao:rgba(11,20,26,.05)') && CSS_MODO_WHATSAPP.includes('--dd-wa-citacao:rgba(255,255,255,.08)'), 'um valor no claro e outro no escuro');
});

// ── APARÊNCIA «WhatsApp Web»: para TODOS desde 11/12 (sem a chave «Atual | WhatsApp Web»); o item «Aparência» do menu do perfil segue para o Tema ──────────────────────────────
const dom = (tag: string, cls = '', filhos: NoDom[] = [], atributos: Record<string, string> = {}, texto = ''): NoDom => {
  const n = new NoDom(tag); n.className = cls; n.textContent = texto;
  (n as unknown as { style: unknown }).style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' };
  for (const [k, v] of Object.entries(atributos)) n.setAttribute(k, v);
  for (const f of filhos) n.appendChild(f);
  return n;
};
// uma tela de mentira com o que a aparência mexe: lista, conversa (cabeçalho + faixa da Sofia), balões e o menu do perfil
function cenaAparencia(extra: { storage?: Record<string, string>; path?: string; search?: string; balaoLados?: Array<'e' | 'd' | 'c'>; diaNoTerceiro?: boolean; raf?: boolean } = {}) {
  const cabLista = dom('div', 'cab-lista');
  const lista = dom('div', 'conversations-list-wrap', [cabLista]);
  const cab = dom('div', 'cab', [dom('span', 'text-sm font-medium truncate', [], {}, 'Maria Souza')]);
  const pausar = dom('div', 'faixa', [dom('span', 'text-sm font-medium truncate', [], {}, 'não é cabeçalho')], { 'data-dd-pausar': 'calada' });
  const wrap = dom('div', 'conversation-details-wrap', [pausar, cab]);
  const tema = dom('li', 'n-dropdown-item', [], {}, 'Alterar Tema'), sair = dom('li', 'n-dropdown-item', [], {}, 'Sair');
  const menu = dom('ul', 'n-dropdown-body', [tema, sair]);
  const outroMenu = dom('ul', 'n-dropdown-body', [dom('li', 'n-dropdown-item', [], {}, 'Copiar link')]);
  const lados = extra.balaoLados ?? [];
  const bolhas = lados.map((l, i) => {
    const b = dom('div', l === 'd' ? 'right-bubble' : 'left-bubble');
    const c = dom('div', 'message-bubble-container ' + (l === 'd' ? 'justify-end' : l === 'e' ? 'justify-start' : ''), [b]);
    if (l === 'c') c.removeChild(b);
    if (extra.diaNoTerceiro && i === 2) c.setAttribute('data-dd-dia', 'x');
    return c;
  });
  const nativa = dom('a');
  const raf: Array<() => void> = [];
  const n = navegador({ path: extra.path ?? '/app/accounts/4/conversations/3', search: extra.search, mensagens: [], storage: extra.storage, ap: { menu: [menu, outroMenu], lista, bolhas, wrap, nativa, ...(extra.raf ? { raf } : {}) } });
  return { n, lista, cabLista, cab, pausar, wrap, tema, sair, menu, outroMenu, bolhas, nativa, raf };
}
const botoesDaChave = (menu: NoDom) => menu.acharTodos('[data-wap-menu] .seg button');

test('APARÊNCIA: vale para TODOS sem ninguém escolher (João, 11/12: «novo para todos, sem volta»): atributo, busca em pílula, cabeçalho e rabinhos; o item do menu entra DEPOIS de «Alterar Tema» e SEM a chave «Atual | WhatsApp Web»', () => {
  const c = cenaAparencia({ balaoLados: ['e', 'e', 'd', 'd', 'c', 'd'], diaNoTerceiro: false });
  rodar(JS, c.n);
  assert.equal(c.n.attrs.get('data-dd-wa'), '1', 'o modo WhatsApp segue ligado');
  assert.equal(c.n.attrs.get('data-dd-wap'), '1', 'liga sem escolha nenhuma');
  const busca = c.cabLista.nextSibling!;
  assert.ok(busca && busca.hasAttribute('data-wap-busca'), 'a busca em pílula entra logo depois do título da lista');
  assert.equal(busca.getAttribute('role'), 'button');
  assert.equal(busca.getAttribute('tabindex'), '0');
  assert.equal(busca.filhos[1]!.textContent, 'Pesquisar ou começar uma nova conversa');
  assert.equal(c.cab.hasAttribute('data-wap-cab'), true, 'o cabeçalho (o filho com o nome) é marcado');
  assert.equal(c.pausar.hasAttribute('data-wap-cab'), false, 'a faixa da Sofia não é cabeçalho');
  // rabinho: 1º de cada sequência do mesmo lado; item central nunca; depois do aviso central o próximo lado volta a ter
  assert.deepEqual(c.bolhas.map((b) => b.hasAttribute('data-wap-inicio')), [true, false, true, false, false, true]);
  assert.deepEqual(c.bolhas.map((b) => b.filhos[0]?.hasAttribute('data-wap-rabo') ?? false), [true, false, true, false, false, true]);
  // o item do menu: depois de «Alterar Tema» (e antes de «Sair»); a chave «Atual | WhatsApp Web» não existe mais
  assert.deepEqual(c.menu.filhos.map((f) => f.hasAttribute('data-wap-menu') ? 'chave' : f.textContent), ['Alterar Tema', 'chave', 'Sair']);
  assert.equal(c.menu.acharTodos('[data-wap-menu] .seg button').length, 0, 'sem os botões «Atual» e «WhatsApp Web»');
  assert.equal(c.outroMenu.filhos.some((f) => f.hasAttribute('data-wap-menu')), false, 'outro menu (sem «Alterar Tema») não ganha o item');
  assert.equal(c.n.storage['dd-aparencia'], undefined, 'nada é gravado');
  // uma volta a mais não duplica o item
  passar(c.n);
  assert.equal(c.menu.filhos.filter((f) => f.hasAttribute('data-wap-menu')).length, 1);
});

test('APARÊNCIA: sem volta — o «dd-aparencia» guardado antes (inclusive «atual») não desliga; só o tema escuro do Chatwoot fica sem o visual claro (tira atributo, busca, marcas e o item do menu) e o claro liga de novo', () => {
  for (const v of ['atual', '', 'WhatsApp Web', 'true', '1', 'wa']) {
    const d = cenaAparencia({ storage: { 'dd-aparencia': v } });
    rodar(JS, d.n);
    assert.equal(d.n.attrs.get('data-dd-wap'), '1', `«${v}» guardado não desliga`);
    assert.equal(d.n.storage['dd-aparencia'], v, 'o valor antigo não é mexido');
  }
  // escuro desde o começo: não liga nem põe o item no menu; de volta ao claro, liga
  const e = cenaAparencia({});
  semVisual(e.n);
  rodar(JS, e.n);
  assert.equal(e.n.attrs.has('data-dd-wap'), false, 'no escuro não liga');
  assert.equal(e.menu.filhos.some((f) => f.hasAttribute('data-wap-menu')), false, 'nem o item do menu');
  e.n.body.className = '';
  passar(e.n);
  assert.equal(e.n.attrs.get('data-dd-wap'), '1', 'tema claro de novo: liga');
  // ligado e depois o escuro: atributo, busca, marcas e item saem; o modo WhatsApp (e a tela de hoje) segue
  const c = cenaAparencia({ balaoLados: ['e', 'e', 'd'] });
  rodar(JS, c.n);
  assert.equal(c.n.attrs.get('data-dd-wap'), '1');
  semVisual(c.n); passar(c.n);
  assert.equal(c.n.attrs.has('data-dd-wap'), false);
  assert.equal(c.cabLista.nextSibling, null, 'a busca sai');
  assert.equal(c.cab.hasAttribute('data-wap-cab'), false);
  for (const b of c.bolhas) { assert.equal(b.hasAttribute('data-wap-inicio'), false); assert.equal(b.filhos[0]?.hasAttribute('data-wap-rabo') ?? false, false); }
  assert.equal(c.menu.filhos.some((f) => f.hasAttribute('data-wap-menu')), false, 'o item do menu sai');
  assert.equal(c.n.attrs.get('data-dd-wa'), '1', 'o modo WhatsApp segue');
});

test('APARÊNCIA: só vale com o modo WhatsApp ligado (conta fora da lista e ?modo=padrao não ganham atributo, busca nem chave); sair do modo limpa tudo', () => {
  const fora = cenaAparencia({ storage: { 'dd-aparencia': 'wa' }, path: '/app/accounts/77/conversations/3' });
  rodar(JS, fora.n);
  assert.equal(fora.n.attrs.has('data-dd-wap'), false);
  assert.equal(fora.n.attrs.has('data-dd-wa'), false);
  assert.equal(fora.cabLista.nextSibling, null);
  assert.equal(fora.menu.filhos.some((f) => f.hasAttribute('data-wap-menu')), false, 'a chave não entra em conta sem o modo WhatsApp');
  // liga e depois sai do modo (?modo=padrao): o atributo e as marcas saem
  const c = cenaAparencia({ storage: { 'dd-aparencia': 'wa' }, balaoLados: ['d'] });
  rodar(JS, c.n);
  assert.equal(c.n.attrs.get('data-dd-wap'), '1');
  c.n.storage['dd:modo-whatsapp'] = 'off';
  passar(c.n);
  assert.equal(c.n.attrs.has('data-dd-wa'), false);
  assert.equal(c.n.attrs.has('data-dd-wap'), false, 'sem o modo, sem o visual');
  assert.equal(c.cabLista.nextSibling, null);
  assert.equal(c.menu.filhos.some((f) => f.hasAttribute('data-wap-menu')), false);
});

test('APARÊNCIA: a busca em pílula abre a busca NATIVA (clique, Enter e Espaço); o clique no avatar confere o menu a cada quadro até a chave entrar', () => {
  const c = cenaAparencia({ storage: { 'dd-aparencia': 'wa' }, raf: true });
  rodar(JS, c.n);
  const busca = c.cabLista.nextSibling!;
  busca.escutas.click!.forEach((f) => f());
  assert.equal(c.nativa.clicks, 1, 'o clique abre a busca do Chatwoot');
  const evs: boolean[] = [];
  busca.escutas.keydown!.forEach((f) => f({ key: 'Enter', preventDefault: () => evs.push(true) }));
  busca.escutas.keydown!.forEach((f) => f({ key: ' ', preventDefault: () => evs.push(true) }));
  busca.escutas.keydown!.forEach((f) => f({ key: 'a', preventDefault: () => evs.push(true) }));
  assert.equal(c.nativa.clicks, 3, 'Enter e Espaço também; outra tecla não');
  // o menu do perfil é desenhado DEPOIS do clique no avatar (o Vue o monta no tick seguinte): o clique agenda a conferência no quadro de tela e ela repete até a chave entrar
  for (const f of [...c.menu.filhos]) c.menu.removeChild(f);
  c.n.disparar('click', { target: dom('div') });
  assert.equal(c.raf.length, 1, 'menu ainda não desenhado: confere no próximo quadro');
  c.raf.shift()!();
  assert.equal(c.raf.length, 1, 'ainda vazio: tenta de novo no quadro seguinte');
  c.menu.appendChild(c.tema); c.menu.appendChild(c.sair);
  c.raf.shift()!();
  assert.deepEqual(c.menu.filhos.map((f) => f.hasAttribute('data-wap-menu') ? 'chave' : f.textContent), ['Alterar Tema', 'chave', 'Sair'], 'a chave entra logo após o clique, depois de «Alterar Tema»');
  assert.equal(c.raf.length, 0, 'achou: para de conferir');
  // sem requestAnimationFrame (ou fora do modo) o clique não agenda nada
  const sem = cenaAparencia({});
  rodar(JS, sem.n);
  assert.doesNotThrow(() => sem.n.disparar('click', { target: dom('div') }));
});

test('APARÊNCIA: o JS não observa o DOM, não usa timer novo nem HTML injetado, e não lê nem grava o localStorage (vale para todos; nada no Chatwoot)', () => {
  const a = JS.indexOf('// ── APARÊNCIA «WhatsApp Web»'), b = JS.indexOf('function passar(){');
  const bloco = JS.slice(a, b);
  assert.ok(a > 0 && b > a);
  assert.ok(!/MutationObserver|setTimeout|setInterval|innerHTML|insertAdjacentHTML|fetch\(|XMLHttpRequest|\.dispatch\(/.test(bloco));
  assert.equal([...bloco.matchAll(/localStorage\.(\w+)\(/g)].length, 0, 'sem dd-aparencia: a escolha saiu');
  assert.ok(!bloco.includes('`'), 'sem crase dentro do String.raw');
});

// ── APARÊNCIA «WhatsApp Web» (atualização de 08/12): canais no trilho, menu aberto claro, fora das 24 h e prévia da nota interna ──────────────────────────
const CX_CAIXAS = [
  { id: 1, name: 'Clínica', channel_type: 'Channel::Whatsapp' }, { id: 2, name: 'Anúncios', channel_type: 'Channel::Api' },
  { id: 3, name: 'Insta', channel_type: 'Channel::Instagram' }, { id: 4, name: 'Face', channel_type: 'Channel::FacebookPage' },
];
const attr = (n: No, c: string) => n.getAttribute(c);
// uma tela de mentira com o menu lateral (Conversas + Sofia), a caixa de escrever e a lista com linhas; o estado do Chatwoot (caixas, pastas, conversas) vem por parâmetro
function cenaCanais(extra: {
  path?: string; storage?: Record<string, string>; caixas?: typeof CX_CAIXAS; pastas?: Array<{ id: number; name: string; query?: unknown }>; largura?: number; semAgente?: boolean; comGrupos?: boolean; fetch?: ReturnType<typeof servidor>['fetchFalso'];
  linhas?: string[]; todas?: unknown[]; mensagens?: Msg[]; ids?: Record<string, NoDom>; bolhas?: NoDom[]; folhas?: Array<{ cssRules: Array<{ selectorText?: string; style: string[] }> }>; cores?: Record<string, string>; foraDas24?: boolean; semCookie?: boolean;
} = {}) {
  const dash = dom('a', '', [], { href: '/app/accounts/4/dashboard' }), agente = dom('a', '', [], { href: '#agente' }), grupos = dom('a', '', [], { href: '#grupos' });
  const ul = dom('ul', '', [dom('li', '', [dash]), ...(extra.semAgente ? [] : [dom('li', '', [agente])]), ...(extra.comGrupos ? [dom('li', '', [grupos])] : [])]);
  const aside = Object.assign(dom('aside', 'bg-n-background z-40 dark', [ul]), { getBoundingClientRect: () => ({ width: extra.largura ?? 64, right: 64, top: 0, height: 900 }) });
  const campo = dom('div', extra.foraDas24 === false ? 'input' : 'input cursor-not-allowed'), topo = dom('div', 'reply-box__top', [campo]);
  const modelo = Object.assign(dom('button', '', [], { 'data-dd-modelos': '1' }), { offsetWidth: 90 }), nativo = Object.assign(dom('button', '', [], { 'data-dd-wa-modelo-nativo': '1' }), { offsetWidth: 0 });
  const caixa = dom('div', 'reply-box', [topo, modelo, nativo]);
  const previas = (extra.linhas ?? []).map((nome) => { const pv = dom('div', 'leading-6'); return { pv, no: dom('div', 'relative flex items-start', [dom('h4', '', [], {}, nome), pv]) }; });
  const cabLista = dom('div', 'cab-lista');
  const lista = dom('div', 'conversations-list-wrap', [cabLista, dom('div', 'conversations-list', previas.map((x) => x.no))]);
  const raiz = dom('div', '', [aside, caixa, lista]);
  const srv = servidor({});
  const chamadas: Array<{ url: string; metodo: string; corpo: unknown }> = [];
  const respostas: Record<string, unknown> = {};
  const fetchFalso = extra.fetch ?? ((url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const metodo = init.method ?? 'GET';
    chamadas.push({ url, metodo, corpo: init.body ? JSON.parse(init.body) : null });
    const resp = (json: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) });
    if (metodo === 'POST' && url.endsWith('/custom_filters')) return resp({ id: 77, name: 'WhatsApp' });
    if (metodo === 'PATCH' && /\/custom_filters\/\d+$/.test(url)) return resp({ id: 12, name: 'WhatsApp' });
    if (url.includes('/conversations?status=open')) return resp(respostas.conversas ?? { data: { payload: [] } });
    return srv.fetchFalso(url, init);
  });
  const n = navegador({
    path: extra.path ?? '/app/accounts/4/conversations/3', storage: extra.storage ?? { 'dd-aparencia': 'wa' }, ...(extra.caixas && !extra.caixas.length ? {} : { mensagens: extra.mensagens ?? [] }), caixas: extra.caixas ?? CX_CAIXAS, pastasCw: extra.pastas, todas: extra.todas,
    fetch: fetchFalso as never, cookie: extra.semCookie ? '' : COOKIE_CW,
    ap: { menu: [], lista, bolhas: extra.bolhas ?? [], ids: extra.ids, raiz, nativa: dom('a'), folhas: extra.folhas, cores: extra.cores },
  });
  const rotulos = () => (attr(raiz.querySelector('[data-wap-canais]') as NoDom, 'data-assin') ?? '').split(',');
  const canal = (c: string) => raiz.acharTodos('[data-wap-canais] a').find((a) => a.getAttribute('data-c') === c)!;
  return { n, raiz, aside, dash, agente, grupos, caixa, topo, campo, modelo, nativo, previas, lista, chamadas, respostas, rotulos, canal, cx: () => raiz.querySelector('[data-wap-canais]') as NoDom | null };
}
const clicar = (a: No) => a.escutas.click!.forEach((f) => f({ preventDefault: () => {} }));

test('CANAIS no trilho: menu FECHADO mostra WhatsApp, Instagram, Facebook e Sofia, em ordem, logo depois de «Conversas»; o ícone nativo de Conversas e o da Sofia seguem no DOM (o CSS só os esconde)', () => {
  const c = cenaCanais();
  rodar(JS, c.n);
  assert.equal(c.aside.hasAttribute('data-wap-fechado'), true, 'menos de 100 px = fechado');
  const cx = c.cx()!;
  assert.ok(cx, 'a caixa dos canais entrou');
  assert.equal(cx.hidden, false);
  assert.deepEqual(cx.filhos.map((a) => attr(a, 'data-c')), ['zap', 'ig', 'fb', 'ia']);
  assert.deepEqual(cx.filhos.map((a) => a.filhos[1]!.textContent), ['WhatsApp', 'Instagram', 'Facebook', 'Sofia']);
  assert.deepEqual(cx.filhos.map((a) => a.getAttribute('role')), ['link', 'link', 'link', 'link']);
  assert.equal(cx.parentNode, c.aside.filhos[0], 'na mesma lista do menu');
  assert.equal(c.aside.filhos[0]!.filhos.indexOf(cx), 1, 'logo depois do item «Conversas»');
  // cada ícone é um <svg> montado por createElementNS (sem HTML injetado): linha fina de 1,8
  const svg = cx.filhos[0]!.filhos[0]!.filhos[0]!;
  assert.equal(svg.tag, 'svg'); assert.equal(svg.getAttribute('stroke-width'), '1.8'); assert.equal(svg.getAttribute('stroke'), 'currentColor');
  assert.ok(svg.filhos.length >= 1);
  assert.equal(c.dash.parentNode!.parentNode, c.aside.filhos[0], 'o item nativo continua lá');
  // menu ABERTO (288 px): os canais ficam escondidos e o menu nativo volta
  const aberto = cenaCanais({ largura: 288 });
  rodar(JS, aberto.n);
  assert.equal(aberto.aside.hasAttribute('data-wap-fechado'), false);
  assert.equal(aberto.cx()!.hidden, true);
  // fechou de novo: reaparece e marca fechado; abriu: some e desmarca (sem recriar)
  const caixaAntes = aberto.cx();
  (aberto.aside as unknown as { getBoundingClientRect: () => { width: number } }).getBoundingClientRect = () => ({ width: 64 });
  passar(aberto.n);
  assert.equal(aberto.cx(), caixaAntes); assert.equal(aberto.cx()!.hidden, false); assert.equal(aberto.aside.hasAttribute('data-wap-fechado'), true);
});

test('CANAIS: «Grupos» entra logo depois do WhatsApp SÓ quando o item do menu existe (conta com a chave ligada); o clique abre a tela pelo link do menu; a bolinha vem do total dos grupos, não das conversas', () => {
  const sem = cenaCanais();
  rodar(JS, sem.n);
  assert.deepEqual(sem.cx()!.filhos.map((a) => attr(a, 'data-c')), ['zap', 'ig', 'fb', 'ia'], 'sem o item «Grupos» no menu (chave desligada) o trilho é o de sempre');
  const c = cenaCanais({ comGrupos: true });
  (c.n.ctx.window as { __ddGruposN?: number }).__ddGruposN = 3;
  rodar(JS, c.n);
  assert.deepEqual(c.cx()!.filhos.map((a) => attr(a, 'data-c')), ['zap', 'gr', 'ig', 'fb', 'ia']);
  assert.deepEqual(c.cx()!.filhos.map((a) => a.filhos[1]!.textContent), ['WhatsApp', 'Grupos', 'Instagram', 'Facebook', 'Sofia']);
  clicar(c.canal('gr'));
  assert.equal(c.grupos.clicks, 1, 'o ícone clica o link do menu (que abre a tela)');
  assert.deepEqual(c.n.rotas, [], 'nenhuma rota do Chatwoot: Grupos não é caixa nem pasta');
  const bola = (k: string) => c.canal(k).filhos[0]!.getAttribute('data-n');
  assert.equal(bola('gr'), '3', 'a bolinha do ícone «Grupos»');
  assert.equal(bola('zap'), null, 'e só nele: a dos pacientes não muda');
  (c.n.ctx.window as { __ddGruposN?: number }).__ddGruposN = 120;
  passar(c.n);
  assert.equal(bola('gr'), '99+');
  (c.n.ctx.window as { __ddGruposN?: number }).__ddGruposN = 0;
  passar(c.n);
  assert.equal(bola('gr'), null, 'sem mensagem nova some');
  // sem caixa de paciente nenhuma o trilho não nasce (como sempre): Grupos sozinho não cria o trilho
  const soGrupos = cenaCanais({ comGrupos: true, caixas: [] });
  rodar(JS, soGrupos.n);
  assert.equal(soGrupos.cx(), null);
});

test('CANAIS no trilho: canal sem caixa não aparece (Instagram e Facebook pelo tipo, o resto é WhatsApp); sem caixa nenhuma ou sem a Sofia nada sobra; «Atual» não ganha NADA no menu', () => {
  const soWa = cenaCanais({ caixas: [CX_CAIXAS[0]!, CX_CAIXAS[1]!] });
  rodar(JS, soWa.n);
  assert.deepEqual(soWa.cx()!.filhos.map((a) => attr(a, 'data-c')), ['zap', 'ia']);
  const semSofia = cenaCanais({ caixas: [CX_CAIXAS[2]!], semAgente: true });
  rodar(JS, semSofia.n);
  assert.deepEqual(semSofia.cx()!.filhos.map((a) => attr(a, 'data-c')), ['ig'], 'sem o link da Sofia no menu não se inventa o ícone');
  const vazio = cenaCanais({ caixas: [] });
  rodar(JS, vazio.n);
  assert.equal(vazio.cx(), null, 'sem caixa nenhuma o menu nativo fica como está (o CSS só esconde o nativo COM os canais)');
  assert.equal(vazio.aside.hasAttribute('data-wap-fechado'), true);
  const atual = cenaCanais({ linhas: ['Maria'], todas: [{ meta: { sender: { name: 'Maria' } }, last_non_activity_message: { private: true, content: 'Sofia respondeu' } }] });
  semVisual(atual.n); rodar(JS, atual.n); passar(atual.n);
  assert.equal(atual.cx(), null); assert.equal(atual.aside.hasAttribute('data-wap-fechado'), false);
  assert.equal(atual.n.estilos.filter((e) => e.attrs.has('data-wap-claro')).length, 0);
  assert.equal(atual.previas[0]!.pv.hasAttribute('data-wap-ult'), false);
  assert.equal(atual.chamadas.length, 0, '«Atual» não lê nem escreve nada no servidor');
});

test('CANAIS: Instagram e Facebook vão para a caixa deles; a Sofia clica o link nativo; o ativo é o da rota (a caixa), com o teclado também', () => {
  const c = cenaCanais();
  rodar(JS, c.n);
  clicar(c.canal('ig')); clicar(c.canal('fb'));
  assert.deepEqual(c.n.rotas, ['/app/accounts/4/inbox/3', '/app/accounts/4/inbox/4']);
  clicar(c.canal('ia'));
  assert.equal(c.agente.clicks, 1, 'a Sofia clica o link nativo (escondido), que abre o painel dela');
  const teclas: string[] = [];
  for (const k of ['Enter', ' ', 'a']) c.canal('ig').escutas.keydown!.forEach((f) => f({ key: k, preventDefault: () => teclas.push(k) }));
  assert.deepEqual(c.n.rotas.slice(2), ['/app/accounts/4/inbox/3', '/app/accounts/4/inbox/3'], 'Enter e Espaço navegam; outra tecla não');
  assert.deepEqual(c.chamadas.filter((x) => x.metodo !== 'GET'), [], 'nada foi escrito');
  // o ativo
  const nIg = cenaCanais({ path: '/app/accounts/4/inbox/3/conversations/9' });
  rodar(JS, nIg.n);
  assert.deepEqual(['zap', 'ig', 'fb', 'ia'].map((k) => nIg.canal(k).hasAttribute('data-on')), [false, true, false, false]);
  nIg.n.location.pathname = '/app/accounts/4/inbox/31'; passar(nIg.n);
  assert.equal(nIg.canal('ig').hasAttribute('data-on'), false, '/inbox/31 não é a caixa 3');
});

test('CANAIS: WhatsApp abre a pasta «WhatsApp» que já existe (sem rede); se NÃO existe, cria UMA vez (POST custom_filters com as caixas de WhatsApp), relê as pastas e abre', async () => {
  const tem = cenaCanais({ pastas: [{ id: 12, name: '📱 WhatsApp' }, { id: 5, name: 'Quentes' }] });
  rodar(JS, tem.n);
  clicar(tem.canal('zap'));
  assert.deepEqual(tem.n.rotas, ['/app/accounts/4/custom_view/12'], 'o emoji na frente do nome não atrapalha');
  assert.equal(tem.chamadas.filter((x) => x.metodo === 'POST').length, 0);
  tem.n.location.pathname = '/app/accounts/4/custom_view/12'; passar(tem.n);
  assert.equal(tem.canal('zap').hasAttribute('data-on'), true, 'a pasta aberta marca o ícone');

  const nao = cenaCanais({ pastas: [{ id: 5, name: 'Quentes' }] });
  rodar(JS, nao.n);
  clicar(nao.canal('zap')); clicar(nao.canal('zap')); // duplo clique: uma só criação
  await esperar();
  const posts = nao.chamadas.filter((x) => x.metodo === 'POST');
  assert.equal(posts.length, 1, 'cria uma vez só');
  assert.ok(posts[0]!.url.endsWith('/api/v1/accounts/4/custom_filters'));
  assert.deepEqual(posts[0]!.corpo, { custom_filter: { name: 'WhatsApp', filter_type: 'conversation', query: { payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values: [1, 2], query_operator: 'and', custom_attribute_type: '' }, { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null, custom_attribute_type: '' }] } } }, 'só as caixas de WhatsApp, e só conversa ABERTA (sem o status a pasta devolvia as arquivadas e o chip «Tudo» as mostrava) (nem Instagram nem Facebook)');
  assert.deepEqual(nao.n.despachos.map((d) => d.acao), ['customViews/get'], 'relê as pastas do Chatwoot');
  assert.deepEqual(nao.n.rotas, ['/app/accounts/4/custom_view/77']);
  // sem sessão do Chatwoot (cookie) nada é criado e a tela não quebra
  const semSessao = cenaCanais({ semCookie: true });
  rodar(JS, semSessao.n);
  clicar(semSessao.canal('zap')); await esperar();
  assert.deepEqual(semSessao.n.rotas, []); assert.equal(semSessao.chamadas.length, 0);
});

test('CANAIS: a pasta «WhatsApp» de antes (com a Treinamento no filtro) é consertada UMA vez, só tirando o id da Treinamento, e só abre depois de consertar; pasta sem Treinamento não é tocada', async () => {
  const caixas = [...CX_CAIXAS, { id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const q = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '' }] });
  const velha = cenaCanais({ caixas, pastas: [{ id: 12, name: '📱 WhatsApp', query: q([1, 2, 9]) }] });
  rodar(JS, velha.n);
  clicar(velha.canal('zap')); clicar(velha.canal('zap'));
  assert.deepEqual(velha.n.rotas, ['/app/accounts/4/custom_view/12'], 'o 2º clique (conserto em andamento) abre na hora; o 1º só abre DEPOIS de consertar a pasta');
  await esperar();
  assert.deepEqual(velha.n.rotas, ['/app/accounts/4/custom_view/12', '/app/accounts/4/custom_view/12'], 'o 1º abre quando o conserto terminou');
  const patches = velha.chamadas.filter((x) => x.metodo === 'PATCH');
  assert.equal(patches.length, 1, 'uma vez só');
  assert.ok(patches[0]!.url.endsWith('/api/v1/accounts/4/custom_filters/12'));
  const pl = (patches[0]!.corpo as { custom_filter: { name: string; query: { payload: Array<{ values: number[] }> } } }).custom_filter;
  assert.deepEqual(pl.query.payload[0]!.values, [1, 2], 'sem o 9 (Treinamento)'); assert.equal(pl.name, '📱 WhatsApp');
  assert.equal(pl.query.payload.length, 2, 'e, no mesmo PATCH, ganha a condição de status (a pasta antiga não tinha)'); assert.deepEqual(pl.query.payload[1], STATUS_ABERTA);
  assert.deepEqual(velha.n.despachos.map((d) => d.acao), ['customViews/get'], 'relê as pastas');
  assert.equal(velha.chamadas.filter((x) => x.metodo === 'POST').length, 0, 'não cria outra pasta');
  const boa = cenaCanais({ caixas, pastas: [{ id: 12, name: 'WhatsApp', query: qNova([1, 2]) }] });
  rodar(JS, boa.n); clicar(boa.canal('zap')); await esperar();
  assert.equal(boa.chamadas.filter((x) => x.metodo !== 'GET').length, 0, 'sem Treinamento no filtro e já com o status: nenhuma escrita');
});

// a pasta «WhatsApp» do formato antigo (só `inbox_id`) trazia aberta + resolvida: o chip «Tudo» (que só limpa o filtro e volta para a pasta) mostrava as ARQUIVADAS junto
const STATUS_ABERTA = { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null, custom_attribute_type: '' };
const qNova = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: 'and', custom_attribute_type: '' }, STATUS_ABERTA] });
const qAntiga = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '' }] });

test('CANAIS: a pasta «WhatsApp» antiga SEM status ganha «status = aberta» UMA vez (PATCH só na pasta da própria pessoa), abre depois do conserto; a que já tem status, ou que a pessoa montou, não é tocada', async () => {
  const velha = cenaCanais({ pastas: [{ id: 12, name: '📱 WhatsApp', query: qAntiga([1, 2]) }] });
  rodar(JS, velha.n);
  clicar(velha.canal('zap'));
  assert.deepEqual(velha.n.rotas, [], 'abre só DEPOIS de consertar a pasta');
  await esperar();
  assert.deepEqual(velha.n.rotas, ['/app/accounts/4/custom_view/12']);
  const patches = velha.chamadas.filter((x) => x.metodo === 'PATCH');
  assert.equal(patches.length, 1); assert.ok(patches[0]!.url.endsWith('/api/v1/accounts/4/custom_filters/12'));
  assert.deepEqual(patches[0]!.corpo, { custom_filter: { name: '📱 WhatsApp', filter_type: 'conversation', query: qNova([1, 2]) } }, 'as mesmas caixas, o operador «and» e a condição de status');
  assert.equal(velha.chamadas.filter((x) => x.metodo === 'POST').length, 0, 'não cria outra pasta');
  clicar(velha.canal('zap')); await esperar();
  assert.equal(velha.chamadas.filter((x) => x.metodo === 'PATCH').length, 1, 'depois de consertada, nunca mais (trava)');
  // já com o status (a nossa nova): nada
  const nova = cenaCanais({ pastas: [{ id: 12, name: 'WhatsApp', query: qNova([1, 2]) }] });
  rodar(JS, nova.n); clicar(nova.canal('zap')); await esperar();
  assert.equal(nova.chamadas.filter((x) => x.metodo !== 'GET').length, 0);
  // a pessoa montou a dela (2 condições, ou o status «resolvida» de propósito): a pasta é dela
  const dela = cenaCanais({ pastas: [{ id: 12, name: 'WhatsApp', query: { payload: [{ ...qAntiga([1, 2]).payload[0]!, query_operator: 'and' }, { ...STATUS_ABERTA, values: ['resolved'] }] } }] });
  rodar(JS, dela.n); clicar(dela.canal('zap')); await esperar();
  assert.equal(dela.chamadas.filter((x) => x.metodo !== 'GET').length, 0, 'pasta com status escolhido pela pessoa não é tocada');
});

test('CANAIS: o PATCH do status que falha 2 vezes na mesma página desiste (a pasta abre igual); não fica repetindo a cada clique', async () => {
  const chamadas: Array<{ metodo: string }> = [];
  const f = ((url: string, init: { method?: string }) => {
    const metodo = init.method ?? 'GET'; chamadas.push({ metodo });
    if (metodo === 'PATCH') return Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({}) });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 12 }) });
  }) as never;
  const c = cenaCanais({ pastas: [{ id: 12, name: 'WhatsApp', query: qAntiga([1, 2]) }], fetch: f });
  rodar(JS, c.n);
  for (let i = 0; i < 5; i++) { clicar(c.canal('zap')); await esperar(); }
  assert.equal(chamadas.filter((x) => x.metodo === 'PATCH').length, 2, 'tenta 2 vezes e para');
  assert.ok(c.n.rotas.length >= 5, 'a pasta abre mesmo assim: o conserto nunca trava o clique');
});

test('CANAIS: o conserto da pasta só vale como feito DEPOIS de dar certo (falhou = tenta no próximo clique); pasta só de Treinamento de quem ganhou caixa de clínica passa a ter as caixas dela', async () => {
  const caixas = [...CX_CAIXAS, { id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const q = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '' }] });
  const chamadas: Array<{ metodo: string; url: string; corpo: unknown }> = [];
  let falhar = true;
  const f = ((url: string, init: { method?: string; body?: string }) => {
    const metodo = init.method ?? 'GET'; chamadas.push({ metodo, url, corpo: init.body ? JSON.parse(init.body) : null });
    if (metodo === 'PATCH' && falhar) return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 12 }) });
  }) as never;
  const c = cenaCanais({ caixas, pastas: [{ id: 12, name: 'WhatsApp', query: q([9]) }], fetch: f });
  rodar(JS, c.n);
  clicar(c.canal('zap')); await esperar();
  falhar = false; clicar(c.canal('zap')); await esperar(); clicar(c.canal('zap')); await esperar();
  const patches = chamadas.filter((x) => x.metodo === 'PATCH');
  assert.equal(patches.length, 2, 'falhou na 1ª, deu certo na 2ª e parou');
  assert.deepEqual((patches[1]!.corpo as { custom_filter: { query: { payload: Array<{ values: number[] }> } } }).custom_filter.query.payload[0]!.values, [1, 2], 'a pasta só de Treinamento passa a ter as caixas de WhatsApp da clínica');
});

test('CANAIS: sem a lista de caixas carregada a pasta NÃO conta como vista (senão a Treinamento ficava para sempre); carregou, o próximo clique conserta antes de abrir', async () => {
  const todas = [...CX_CAIXAS, { id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const q = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '' }] });
  const caixas = [...todas];
  const c = cenaCanais({ caixas, pastas: [{ id: 12, name: '📱 WhatsApp', query: q([1, 2, 9]) }] });
  rodar(JS, c.n);
  caixas.length = 0; // a lista de caixas ainda não chegou
  clicar(c.canal('zap')); await esperar();
  assert.equal(c.chamadas.filter((x) => x.metodo === 'PATCH').length, 0, 'sem a lista não dá para saber qual caixa é a Treinamento');
  assert.deepEqual(c.n.rotas, ['/app/accounts/4/custom_view/12'], 'abre mesmo assim');
  caixas.push(...todas); // a lista chegou
  clicar(c.canal('zap'));
  assert.equal(c.n.rotas.length, 1, 'ainda não abriu: está consertando a pasta');
  await esperar();
  assert.equal(c.chamadas.filter((x) => x.metodo === 'PATCH').length, 1, 'agora conserta');
  assert.equal(c.n.rotas.length, 2, 'e abre depois do conserto');
});

test('CANAIS: a pasta antiga com o PATCH que nunca volta não trava o clique — abre depois de ~1,5 s, e só se a pessoa não saiu da tela; um conserto parado não bloqueia o próximo clique', async () => {
  const caixas = [...CX_CAIXAS, { id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const q = (values: number[]) => ({ payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '' }] });
  const chamadas: string[] = [];
  const f = ((url: string, init: { method?: string }) => {
    const metodo = init.method ?? 'GET'; chamadas.push(metodo);
    if (metodo === 'PATCH') return new Promise(() => {}); // nunca responde
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 12 }) });
  }) as never;
  const prazos: Array<{ f: () => void; ms: number }> = [];
  const c = cenaCanais({ caixas, pastas: [{ id: 12, name: '📱 WhatsApp', query: q([1, 2, 9]) }], fetch: f });
  (c.n.ctx as Record<string, unknown>).setTimeout = (fn: () => void, ms: number) => { prazos.push({ f: fn, ms }); return prazos.length; };
  rodar(JS, c.n);
  clicar(c.canal('zap')); await esperar();
  assert.deepEqual(chamadas.filter((x) => x === 'PATCH'), ['PATCH']);
  assert.deepEqual(c.n.rotas, [], 'o conserto ainda não voltou: não abriu');
  assert.deepEqual(prazos.map((p) => p.ms), [1500], 'o prazo é de 1,5 s');
  prazos[0]!.f();
  assert.deepEqual(c.n.rotas, ['/app/accounts/4/custom_view/12'], 'passou o prazo: abre mesmo sem o conserto voltar');
  prazos[0]!.f();
  assert.equal(c.n.rotas.length, 1, 'abre uma vez só');
  // a pessoa foi para outra tela antes do prazo: não a puxamos de volta
  const d = cenaCanais({ caixas, pastas: [{ id: 12, name: '📱 WhatsApp', query: q([1, 2, 9]) }], fetch: f });
  const prazos2: Array<() => void> = []; (d.n.ctx as Record<string, unknown>).setTimeout = (fn: () => void) => prazos2.push(fn);
  rodar(JS, d.n);
  clicar(d.canal('zap')); await esperar();
  d.n.location.pathname = '/app/accounts/4/conversations/9';
  prazos2[0]!();
  assert.deepEqual(d.n.rotas, [], 'a rota mudou desde o clique: não abre');
});

test('CANAIS: quem só tem a caixa de Treinamento (agente das gravações) continua com o ícone WhatsApp no trilho e na barra do celular; com outras caixas a Treinamento não conta', () => {
  const so = cenaCanais({ caixas: [{ id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }] });
  rodar(JS, so.n);
  assert.deepEqual(so.cx()!.filhos.map((a) => attr(a, 'data-c')), ['zap', 'ia'], 'o ícone WhatsApp segue lá');
  const com = cenaCanais({ caixas: [{ id: 9, name: '🎬 Treinamento', channel_type: 'Channel::Api' }, { id: 3, name: 'Insta', channel_type: 'Channel::Instagram' }] });
  rodar(JS, com.n);
  assert.deepEqual(com.cx()!.filhos.map((a) => attr(a, 'data-c')), ['ig', 'ia'], 'com outra caixa, só ela');
});

test('CANAIS: a bolinha verde conta CONVERSAS não lidas por canal (1 leitura a cada 20 s, só com o menu fechado); passou o tempo, lê de novo; menu aberto não lê', async () => {
  let agora = Date.now();
  const c = cenaCanais();
  (c.n.ctx as Record<string, unknown>).Date = class extends Date { static override now() { return agora; } };
  c.respostas.conversas = { data: { payload: [{ inbox_id: 1, unread_count: 2 }, { inbox_id: 2, unread_count: 1 }, { inbox_id: 3, unread_count: 4 }, { inbox_id: 4, unread_count: 0 }, { inbox_id: 1, unread_count: 0 }] } };
  rodar(JS, c.n);
  await esperar(); passar(c.n);
  const leituras = () => c.chamadas.filter((x) => x.url.includes('/conversations?status=open&assignee_type=all&page=1'));
  assert.equal(leituras().length, 1);
  const bola = (k: string) => c.canal(k).filhos[0]!.getAttribute('data-n');
  assert.deepEqual(['zap', 'ig', 'fb', 'ia'].map(bola), ['2', '1', null, null], 'WhatsApp: 2 conversas (caixas 1 e 2); Instagram: 1; Facebook e Sofia: nenhuma');
  assert.match(c.canal('zap').getAttribute('aria-label')!, /WhatsApp, 2 conversas não lidas/);
  assert.match(c.canal('ig').getAttribute('aria-label')!, /Instagram, 1 conversa não lida/);
  passar(c.n); passar(c.n); await esperar();
  assert.equal(leituras().length, 1, 'dentro de 20 s não lê de novo');
  c.respostas.conversas = { data: { payload: [{ inbox_id: 3, unread_count: 150 }] } };
  agora += 21000; passar(c.n); await esperar(); passar(c.n);
  assert.equal(leituras().length, 2);
  assert.deepEqual(['zap', 'ig'].map(bola), [null, '1'], 'a bolinha some quando o canal zera');
  assert.equal(c.canal('zap').getAttribute('aria-label'), 'WhatsApp');
  // só GET, nunca escreve
  assert.deepEqual(c.chamadas.filter((x) => x.metodo !== 'GET'), []);
  // menu aberto: não lê
  const aberto = cenaCanais({ largura: 288 });
  rodar(JS, aberto.n); await esperar(); passar(aberto.n);
  // (a leitura das DEFINIÇÕES dos campos é do botão «Faltam dados» da fileira de filtros: outra coisa, guardada por 10 min; aqui o que não pode ler é a contagem de não lidas)
  assert.deepEqual(aberto.chamadas.filter((x) => !x.url.includes('custom_attribute_definitions') && !x.url.includes('/api/public/funil/esperando')), []); // (e a leitura de «Esperando atendimento» ao nosso servidor, dos filtros: outra coisa)
  // falha da rede não quebra nem trava: tenta de novo no próximo ciclo
  const ruim = cenaCanais({ fetch: () => Promise.reject(new Error('x')) });
  rodar(JS, ruim.n); await esperar(); assert.doesNotThrow(() => passar(ruim.n));
});

test('MENU CLARO: as variáveis do tema claro (as que o Chatwoot redefine em «.dark») viram UMA regra no escopo do visual; vale só com a aparência ligada e sai com «Atual»', () => {
  const folhas = [
    { cssRules: [{ selectorText: '.dark', style: ['--slate-1', '--slate-12', 'color'] }, { selectorText: '.foo', style: ['--nao'] }, { selectorText: 'html.dark, .dark', style: ['--tambem'] }] },
    { cssRules: [{ selectorText: ':root, .light', style: ['--root'] }, { selectorText: '.dark , .x', style: ['--slate-1', '--azul'] }] },
  ];
  const c = cenaCanais({ folhas, cores: { '--slate-1': ' 252 252 253 ', '--slate-12': '32 32 32', '--azul': '', '--tambem': '1 2 3' } });
  rodar(JS, c.n);
  const claro = c.n.estilos.filter((e) => e.attrs.has('data-wap-claro'));
  assert.equal(claro.length, 1);
  assert.equal(claro[0]!.textContent, 'html[data-dd-wap][data-dd-wa] aside.bg-n-background.z-40.dark{--slate-1:252 252 253;--slate-12:32 32 32;--tambem:1 2 3}', 'só nomes de variável; valor vazio fica de fora; repetido entra uma vez');
  passar(c.n); passar(c.n);
  assert.equal(c.n.estilos.filter((e) => e.attrs.has('data-wap-claro')).length, 1, 'uma vez só');
  // escolher «Atual» tira a regra, os canais e a marca de fechado
  semVisual(c.n); passar(c.n);
  assert.equal(c.n.estilos.filter((e) => e.attrs.has('data-wap-claro')).length, 0);
  assert.equal(c.cx(), null); assert.equal(c.aside.hasAttribute('data-wap-fechado'), false);
  // sem variável nenhuma (a folha não deixou ler) não cria regra vazia e tenta poucas vezes
  const sem = cenaCanais({ folhas: [{ cssRules: [] }], cores: {} });
  rodar(JS, sem.n); for (let i = 0; i < 12; i++) passar(sem.n);
  assert.equal(sem.n.estilos.filter((e) => e.attrs.has('data-wap-claro')).length, 0);
});

test('FORA DAS 24 h: o clique em qualquer parte da pílula clica no botão de modelos VISÍVEL (nunca no escondido, nunca em cima do próprio botão, nunca envia)', () => {
  const c = cenaCanais();
  rodar(JS, c.n);
  c.n.disparar('click', { target: c.campo });
  assert.equal(c.modelo.clicks, 1, 'abriu os modelos pelo botão visível');
  assert.equal(c.nativo.clicks, 0, 'o escondido (largura 0) não é clicado');
  c.n.disparar('click', { target: c.modelo });
  assert.equal(c.modelo.clicks, 1, 'clique no próprio botão segue o caminho dele (não clica duas vezes)');
  // só o nativo visível: clica nele
  Object.assign(c.modelo, { offsetWidth: 0 }); Object.assign(c.nativo, { offsetWidth: 40 });
  c.n.disparar('click', { target: c.campo });
  assert.equal(c.nativo.clicks, 1);
  // dentro das 24 h (sem .cursor-not-allowed) o clique é do editor
  const dentro = cenaCanais({ foraDas24: false });
  rodar(JS, dentro.n);
  dentro.n.disparar('click', { target: dentro.campo });
  assert.equal(dentro.modelo.clicks, 0);
  // com «Atual» a tela é a de hoje: nada de clicar por ela
  const atual = cenaCanais();
  semVisual(atual.n); rodar(JS, atual.n);
  atual.n.disparar('click', { target: atual.campo });
  assert.equal(atual.modelo.clicks, 0);
});

test('PRÉVIA DA LISTA: quando a última coisa é uma NOTA interna a linha ganha um resumo curto (atributo data-wap-ult); nome repetido, mensagem normal e «Atual» ficam como estão; nada é buscado', () => {
  const nota = (content: string, priv = true) => ({ last_non_activity_message: { private: priv, content } });
  const conv = (nome: string, ult: unknown) => ({ meta: { sender: { name: nome } }, ...(ult as object) });
  const c = cenaCanais({
    linhas: ['Ana', 'Beto', 'Carla', 'Duda', 'Eva', 'Eva', 'Fabi'],
    todas: [
      conv('Ana', nota('Agenda da franquia · data=08/12/2026 hora=13:30 situação=Remarcado')), conv('Beto', nota('[@Bia] paciente esperando')), conv('Carla', nota('qualquer nota')),
      conv('Duda', nota('Olá, tudo bem?', false)), conv('Eva', nota('IA reativada')), conv('Eva', nota('Sofia respondeu')), conv('Fabi', {}),
    ],
  });
  rodar(JS, c.n);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-ult')), ['📅 Consulta ter 08/12 às 13:30 · Remarcado', '🔔 Bia: paciente esperando resposta', '🔒 Nota interna', null, null, null, null]);
  assert.deepEqual(c.previas.map((x) => x.pv.hasAttribute('data-wap-ultia')), [false, false, false, false, false, false, false], 'resumo de agenda, menção e nota interna não levam o selo «IA»');
  assert.equal(c.chamadas.filter((x) => x.url.includes('/messages')).length, 0, 'nunca busca mensagem');
  // a nota deixou de ser a última: o resumo sai
  const store = (c.n.ctx.document as { getElementById: (i: string) => { __vue_app__: { config: { globalProperties: { $store: { getters: { getAllConversations: unknown[] } } } } } } }).getElementById('app');
  (store.__vue_app__.config.globalProperties.$store.getters.getAllConversations[0] as { last_non_activity_message: { private: boolean } }).last_non_activity_message.private = false;
  passar(c.n);
  assert.equal(c.previas[0]!.pv.hasAttribute('data-wap-ult'), false);
});

test('PRÉVIA DA LISTA: o resumo da IA («Sofia respondeu», «Sofia voltou a atender», «Mensagem automática») leva o selo «IA» (data-wap-ultia) e some junto quando a nota deixa de ser a última', () => {
  const nota = (content: string) => ({ last_non_activity_message: { private: true, content } });
  const conv = (nome: string, ult: unknown) => ({ meta: { sender: { name: nome } }, ...(ult as object) });
  const c = cenaCanais({ linhas: ['Ana', 'Beto', 'Carla', 'Duda'], todas: [conv('Ana', nota('Sofia respondeu')), conv('Beto', nota('IA reativada')), conv('Carla', nota('🤖 Régua: lembrete')), conv('Duda', nota('nota qualquer'))] });
  rodar(JS, c.n);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-ult')), ['Sofia respondeu', 'Sofia voltou a atender', 'Mensagem automática', '🔒 Nota interna']);
  assert.deepEqual(c.previas.map((x) => x.pv.hasAttribute('data-wap-ultia')), [true, true, true, false]);
  // a escolha volta a «Atual»: some tudo, inclusive o selo
  semVisual(c.n); passar(c.n);
  assert.deepEqual(c.previas.map((x) => [x.pv.hasAttribute('data-wap-ult'), x.pv.hasAttribute('data-wap-ultia')]), [[false, false], [false, false], [false, false], [false, false]]);
});

test('QUEM MANDOU na lista: a nossa ganha data-wap-quem (Sofia / 1º nome / Celular / Robô, pela regra do rótulo do balão), a do paciente data-wap-pac; a que falhou ganha data-wap-quem-st; nota e nome repetido ficam sem; muda na hora e some ao voltar a «Atual»', () => {
  const m = (message_type: number, sender?: unknown, extra: object = {}) => ({ message_type, ...(sender ? { sender } : {}), ...extra });
  const conv = (nome: string, msgs: unknown[], extra: object = {}) => ({ meta: { sender: { name: nome } }, messages: msgs, ...extra });
  const todas = [
    conv('Ana', [m(0)]), conv('Beto', [m(1, { type: 'agent_bot', name: 'Sofia' })]), conv('Carla', [m(1, { type: 'user', name: 'Maria Teste' })]),
    conv('Duda', [m(1, null, { content_attributes: { external_echo: true } })]), conv('Eva', [m(0)]), conv('Eva', [m(1, { type: 'user', name: 'Bia' })]),
    conv('Fabi', [m(1, { type: 'user', name: 'Bia' }, { private: true, content: 'qualquer nota' })], { last_non_activity_message: { private: true, content: 'qualquer nota' } }),
    conv('Gabi', [m(2)], { last_non_activity_message: m(1, { type: 'user', name: '🤖 Robô automático' }) }),
    // a Sofia publicada pelo conector (com a marca) e que FALHOU: «Sofia», sem ✓✓
    conv('Hugo', [m(1, { type: 'user', id: 2, name: '🤖 Robô automático' }, { content_attributes: { dd_sofia: true }, status: 'failed' })]),
    // só mensagens velhas carregadas; a da lista (mais nova) é do paciente — vale ela, como no Chatwoot
    conv('Ivo', [m(1, { type: 'agent_bot', name: 'Sofia' }, { created_at: 100 })], { last_non_activity_message: m(0, { type: 'contact', name: 'Ivo' }, { created_at: 200 }) }),
    // a da lista era uma NOTA; depois chegou (pelo websocket, só em messages) a resposta da Sofia: a linha sai do «🔒 Nota interna» e mostra «✓✓ Sofia:»
    conv('Juca', [m(1, { type: 'user', name: 'Bia' }, { private: true, content: 'qualquer nota', created_at: 300 }), m(1, { type: 'agent_bot', name: 'Sofia' }, { created_at: 400 })], { last_non_activity_message: m(1, { type: 'user', name: 'Bia' }, { private: true, content: 'qualquer nota', created_at: 300 }) }),
  ];
  const c = cenaCanais({ linhas: ['Ana', 'Beto', 'Carla', 'Duda', 'Eva', 'Fabi', 'Gabi', 'Hugo', 'Ivo', 'Juca'], todas });
  rodar(JS, c.n);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-quem')), [null, 'Sofia', 'Maria', 'Celular', null, null, 'Robô', 'Sofia', null, 'Sofia']);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-quem-st')), [null, null, null, null, null, null, null, 'falhou', null, null]);
  assert.deepEqual(c.previas.map((x) => x.pv.hasAttribute('data-wap-pac')), [true, false, false, false, false, false, false, false, true, false]);
  assert.equal(c.previas[9]!.pv.hasAttribute('data-wap-ult'), false, 'a nota deixou de ser a última: sem resumo de nota');
  assert.equal(c.previas[5]!.pv.getAttribute('data-wap-ult'), '🔒 Nota interna', 'a nota segue com o resumo dela');
  assert.equal(c.chamadas.filter((x) => x.url.includes('/messages')).length, 0, 'nunca busca mensagem');
  // a equipe respondeu a Ana: na passada seguinte a linha vira nossa
  (todas[0]!.messages as unknown[]).push(m(1, { type: 'user', name: 'Fulana Teste' }));
  passar(c.n);
  assert.equal(c.previas[0]!.pv.getAttribute('data-wap-quem'), 'Fulana');
  assert.equal(c.previas[0]!.pv.hasAttribute('data-wap-pac'), false);
  // volta a «Atual»: some tudo
  semVisual(c.n); passar(c.n);
  assert.ok(c.previas.every((x) => !x.pv.hasAttribute('data-wap-quem') && !x.pv.hasAttribute('data-wap-quem-st') && !x.pv.hasAttribute('data-wap-pac')));
});

test('CANAIS + MENU CLARO + PRÉVIA: o código novo só lê o estado do Chatwoot, não observa o DOM, não usa timer nem HTML injetado; as únicas escritas são criar a pasta «WhatsApp», tirar a Treinamento dela e relê-las', () => {
  const a = JS.indexOf('// ── CANAIS NO TRILHO'), b = JS.indexOf('// ── APARÊNCIA «WhatsApp Web»');
  const bloco = JS.slice(a, b);
  assert.ok(a > 0 && b > a);
  assert.ok(!/MutationObserver|setInterval|innerHTML|insertAdjacentHTML|XMLHttpRequest|eval\(|\.value\s*=|localStorage|document\.addEventListener/.test(bloco));
  assert.deepEqual([...bloco.matchAll(/setTimeout\(([^)]*)\)/g)].map((m) => m[1]), ['abrir, 1500'], 'o único timer: o prazo de 1,5 s para abrir a pasta quando o conserto demora');
  assert.ok(!/\bfetch\(/.test(bloco), 'a rede é só o cwApi (a API do próprio Chatwoot, com a sessão da pessoa)');
  assert.deepEqual([...bloco.matchAll(/cwApi\('(\w+)', '([^']+)'/g)].map((m) => m[1] + ' ' + m[2]), ['POST custom_filters', 'PATCH custom_filters/', 'GET conversations?status=open&assignee_type=all&page=1']);
  assert.deepEqual([...bloco.matchAll(/\.dispatch\(([^)]*)\)/g)].map((m) => m[1]), ["'customViews/get', 'conversation'"]);
  assert.ok(!/\/messages/.test(JS.slice(a)), 'a prévia da nota nunca busca mensagem');
  assert.ok(!bloco.includes('`') && !bloco.includes('${'), 'sem crase nem interpolação dentro do String.raw');
});

// ── a Sofia no cabeçalho (spec 6): a faixa «Pausar a Sofia» só se esconde quando está tudo em ordem; o botão novo CLICA no original ──────────────────────
function cenaCabecalho(modo: string, extra: { sig?: string; semPasso?: boolean; aviso?: boolean; storage?: Record<string, string>; textoBotao?: string; semBotao?: boolean } = {}) {
  const sub = dom('div', '', [dom('button', 'truncate', [], {}, '#2730'), dom('span', '', [], {}, '•')]);
  const nome = dom('span', 'text-sm font-medium truncate', [], {}, 'Maria Souza');
  const cab = dom('div', 'cab', [dom('div', '', [dom('div', 'flex-col', [dom('div', '', [nome]), sub])])]);
  const original = dom('button', '', [], {}, extra.textoBotao ?? 'Pausar a Sofia');
  const filhosFaixa = [
    ...(extra.semPasso ? [] : [dom('div', '', [], { 'data-dd-passo': '1', 'data-dd-sig': extra.sig ?? '3|nada||||||ativa|x|0' })]),
    ...(extra.aviso ? [dom('div', 'dd-sub dd-ok', [], {}, 'Pausada')] : []),
    ...(extra.semBotao ? [] : [dom('div', 'dd-bts', [original])]),
  ];
  const faixa = dom('div', 'faixa', filhosFaixa, { 'data-dd-pausar': modo });
  const wc = dom('div', 'conversation-details-wrap', [faixa, cab]);
  const lista = dom('div', 'conversations-list-wrap', [dom('div', 'cab-lista')]);
  // só o botão original é achado pelo seletor do clique (o resto da faixa o JS acha andando pelos filhos)
  const n = navegador({ path: '/app/accounts/4/conversations/3', storage: extra.storage ?? { 'dd-aparencia': 'wa' }, mensagens: [], ap: { menu: [], lista, bolhas: [], wrap: wc, nativa: dom('a'), achar: { '.conversation-details-wrap > [data-dd-pausar] .dd-bts button': original } } });
  return { n, wc, faixa, sub, cab, original };
}
const pilulaDe = (c: ReturnType<typeof cenaCabecalho>) => c.sub.filhos.find((x) => x.hasAttribute('data-wap-sofia')) ?? null;

test('SOFIA NO CABEÇALHO: tudo em ordem (ativa, sem pendência) — a faixa só se esconde; «Sofia atendendo» + botão redondo entram primeiro na linha de baixo do nome, a bolinha vai no rosto e o botão CLICA no original', () => {
  const c = cenaCabecalho('ativa');
  rodar(JS, c.n);
  assert.equal(c.faixa.hasAttribute('data-wap-escondida'), true);
  const p = pilulaDe(c)!;
  assert.ok(p, 'a pílula entrou');
  assert.equal(c.sub.filhos[0], p, 'em primeiro, antes do «#2730 •»');
  assert.deepEqual(p.filhos.map((x) => [x.tag, x.className, x.textContent]), [['span', 'st', 'Sofia atendendo'], ['button', 'ic', '']]);
  assert.equal(p.getAttribute('data-m'), 'ativa');
  assert.equal(p.filhos[1]!.getAttribute('title'), 'Pausar a Sofia'); assert.equal(p.filhos[1]!.getAttribute('aria-label'), 'Pausar a Sofia', 'botão só com ícone: rótulo para leitor de tela');
  assert.equal(c.cab.getAttribute('data-wap-sm'), 'ativa', 'a bolinha no rosto (o CSS a desenha)');
  assert.equal(p.filhos[1]!.getAttribute('type') ?? (p.filhos[1] as unknown as { type?: string }).type, 'button');
  // a faixa de verdade NÃO foi movida nem copiada
  assert.equal(c.faixa.parentNode, c.wc); assert.equal(c.wc.acharTodos('[data-dd-pausar]').length, 1);
  // o clique no botão novo clica no ORIGINAL (e não deixa o clique subir)
  const parou: boolean[] = [];
  p.filhos[1]!.escutas.click!.forEach((f) => f({ stopPropagation: () => parou.push(true) }));
  assert.equal(c.original.clicks, 1); assert.deepEqual(parou, [true]);
  // vários ciclos não duplicam a pílula
  passar(c.n); passar(c.n);
  assert.equal(c.sub.filhos.filter((x) => x.hasAttribute('data-wap-sofia')).length, 1);
  // calada: o mesmo nó vira «Sofia pausada» + o texto do botão original
  c.faixa.setAttribute('data-dd-pausar', 'calada'); c.original.textContent = 'Devolver para a Sofia';
  passar(c.n);
  assert.equal(pilulaDe(c), p, 'atualiza no lugar');
  assert.equal(p.filhos[0]!.textContent, 'Sofia pausada');
  assert.equal(p.filhos[1]!.getAttribute('title'), 'Devolver para a Sofia', 'o texto do botão original vira a dica do redondo');
  assert.equal(p.getAttribute('data-m'), 'calada'); assert.equal(c.cab.getAttribute('data-wap-sm'), 'calada');
  assert.equal(p.hasAttribute('data-fixo'), false, 'com botão original o redondo aparece');
});

test('SOFIA NO CABEÇALHO (atualização de 08/12): «pausada» com botão também vira pílula; calada SEM botão = «Sofia não atende este paciente» (só o texto, sem o redondo); «responder» não pede faixa', () => {
  const pausada = cenaCabecalho('pausada', { textoBotao: 'Devolver para a Sofia' });
  rodar(JS, pausada.n);
  assert.equal(pausada.faixa.hasAttribute('data-wap-escondida'), true); const pp = pilulaDe(pausada)!; assert.ok(pp);
  assert.equal(pp.filhos[0]!.textContent, 'Sofia pausada'); assert.equal(pp.getAttribute('data-m'), 'pausada'); assert.equal(pausada.cab.getAttribute('data-wap-sm'), 'pausada');
  const fixo = cenaCabecalho('calada', { semBotao: true });
  rodar(JS, fixo.n);
  const pf = pilulaDe(fixo)!; assert.ok(pf, 'sem botão e calada: a pílula só com o texto');
  assert.equal(pf.filhos[0]!.textContent, 'Sofia não atende este paciente'); assert.equal(pf.hasAttribute('data-fixo'), true);
  assert.equal(fixo.faixa.hasAttribute('data-wap-escondida'), true);
  const responder = cenaCabecalho('ativa', { sig: '3|responder|Responder||||||ativa|x|0' });
  rodar(JS, responder.n);
  assert.equal(responder.faixa.hasAttribute('data-wap-escondida'), true, '«responder» não precisa de faixa: a caixa de texto já está embaixo'); assert.ok(pilulaDe(responder));
  // calada sem botão mas ativa sem botão: a faixa fica (não há como agir nem o que dizer)
  const ativaSem = cenaCabecalho('ativa', { semBotao: true });
  rodar(JS, ativaSem.n); assert.equal(pilulaDe(ativaSem), null);
});

test('SOFIA NO CABEÇALHO: pendência, modo «confirmar», pergunta/resultado/erro na faixa, falta de botão ou da linha do nome — a faixa de baixo VOLTA e nenhuma pílula fica; «Atual» não mexe em nada', () => {
  const pendencia = cenaCabecalho('ativa', { sig: '3|esperar|Resposta||||||ativa|x|0' });
  rodar(JS, pendencia.n);
  assert.equal(pendencia.faixa.hasAttribute('data-wap-escondida'), false, 'com pendência a faixa fica à vista'); assert.equal(pilulaDe(pendencia), null, 'pilula 1'); assert.equal(pendencia.cab.hasAttribute('data-wap-sm'), false);
  const confirmar = cenaCabecalho('confirmar');
  rodar(JS, confirmar.n);
  assert.equal(confirmar.faixa.hasAttribute('data-wap-escondida'), false); assert.equal(pilulaDe(confirmar), null, 'pilula 2');
  const aviso = cenaCabecalho('ativa', { aviso: true });
  rodar(JS, aviso.n);
  assert.equal(aviso.faixa.hasAttribute('data-wap-escondida'), false, 'resultado/erro da faixa nunca fica escondido'); assert.equal(pilulaDe(aviso), null, 'pilula 3');
  const semBotao = cenaCabecalho('ativa', { semBotao: true });
  rodar(JS, semBotao.n);
  assert.equal(semBotao.faixa.hasAttribute('data-wap-escondida'), false, 'sem o botão original não há como agir: a faixa fica'); assert.equal(pilulaDe(semBotao), null);
  // a pendência passou: some a pílula e a faixa fica escondida de novo; a pendência voltou: a pílula sai e a faixa volta
  const c = cenaCabecalho('ativa', { sig: '3|esperar|x' });
  rodar(JS, c.n);
  c.faixa.querySelector('[data-dd-passo]')!.setAttribute('data-dd-sig', '3|nada|x'); passar(c.n);
  assert.equal(c.faixa.hasAttribute('data-wap-escondida'), true); assert.ok(pilulaDe(c));
  c.faixa.querySelector('[data-dd-passo]')!.setAttribute('data-dd-sig', '3|esperar|x'); passar(c.n);
  assert.equal(c.faixa.hasAttribute('data-wap-escondida'), false); assert.equal(pilulaDe(c), null, 'pilula 4');
  // «Atual» (a tela de hoje): nada
  const atual = cenaCabecalho('ativa');
  semVisual(atual.n); rodar(JS, atual.n); passar(atual.n);
  assert.equal(atual.faixa.hasAttribute('data-wap-escondida'), false); assert.equal(pilulaDe(atual), null, 'pilula 5');
  // ligado e depois «Atual»: tudo sai
  const volta = cenaCabecalho('ativa');
  rodar(JS, volta.n); assert.ok(pilulaDe(volta));
  semVisual(volta.n); passar(volta.n);
  assert.equal(pilulaDe(volta), null, 'pilula 6'); assert.equal(volta.cab.hasAttribute('data-wap-sm'), false); assert.equal(volta.faixa.hasAttribute('data-wap-escondida'), false); assert.equal(volta.cab.hasAttribute('data-wap-cab'), false);
});

// ── CELULAR («WhatsApp Web» ligado): barra de baixo, toques, tela «Dados do contato», app instalável (atualização de 08/12) ───────────────────────────────
const celular = (n: ReturnType<typeof navegador>, w = 390) => { (n.ctx.window as { innerWidth: number }).innerWidth = w; };
const navDe = (n: ReturnType<typeof navegador>) => n.body.filhos.find((x) => x.hasAttribute('data-wap-nav')) ?? null;
const evt = () => { const r = { prevenido: 0, parou: 0 }; return { r, ev: { preventDefault: () => { r.prevenido++; }, stopPropagation: () => { r.parou++; } } }; };

test('CELULAR: a barra de baixo (WhatsApp, Instagram, Facebook, Sofia) mostra as não lidas, marca o ativo, esconde dentro da conversa, navega como o trilho e SOME com «Atual»', async () => {
  const c = cenaCanais();
  celular(c.n);
  c.respostas.conversas = { data: { payload: [{ inbox_id: 1, unread_count: 2 }, { inbox_id: 2, unread_count: 5 }, { inbox_id: 3, unread_count: 1 }] } };
  rodar(JS, c.n); await esperar(); passar(c.n);
  const nav = navDe(c.n)!;
  assert.ok(nav, 'a barra entrou no <body>'); assert.equal(nav.tag, 'nav');
  assert.deepEqual(nav.filhos.map((a) => attr(a, 'data-c')), ['zap', 'ig', 'fb', 'ia']);
  assert.deepEqual(nav.filhos.map((a) => a.filhos[1]!.textContent), ['WhatsApp', 'Instagram', 'Facebook', 'Sofia']);
  assert.deepEqual(nav.filhos.map((a) => a.filhos[0]!.getAttribute('data-n')), ['2', '1', null, null], 'as mesmas bolinhas do trilho');
  assert.equal(nav.hasAttribute('data-dentro'), true, 'dentro de uma conversa a barra fica escondida (o CSS lê data-dentro)');
  c.n.location.pathname = '/app/accounts/4/inbox/3'; passar(c.n);
  assert.equal(nav.hasAttribute('data-dentro'), false, 'na lista a barra aparece');
  assert.deepEqual(nav.filhos.map((a) => a.hasAttribute('data-on')), [false, true, false, false], 'o ativo é o da rota');
  clicar(nav.filhos[2]!); clicar(nav.filhos[3]!);
  assert.deepEqual(c.n.rotas, ['/app/accounts/4/inbox/4'], 'Facebook vai à caixa dele');
  assert.equal(c.agente.clicks, 1, 'a Sofia clica o link nativo');
  assert.equal(c.raiz.acharTodos('[data-wap-canais]').length, 1, 'o trilho segue (o CSS esconde cada um no seu tamanho de tela)');
  // «Atual»: a barra sai
  semVisual(c.n); passar(c.n);
  assert.equal(navDe(c.n), null, '«Atual» tira a barra');
  // sem canal nenhum não há barra
  const vazio = cenaCanais({ caixas: [] }); celular(vazio.n); rodar(JS, vazio.n);
  assert.equal(navDe(vazio.n), null);
});

test('CELULAR: o botão de enviar vazio é o microfone (toque clica o microfone original); com texto não; tocar na foto/nome abre os dados do contato; tocar no número atual não faz nada (rádios); no computador nada disso', () => {
  const c = cenaCanais();
  const sub = Object.assign(dom('button', '', [], { type: 'submit' }), { disabled: true });
  const mic = dom('button', '', [dom('span', 'i-ph-microphone')]);
  c.caixa.appendChild(dom('div', 'left-wrap', [mic])); c.caixa.appendChild(dom('div', 'right-wrap', [sub]));
  const nome = dom('span', 'text-sm font-medium truncate'), foto = dom('span'), resolver = dom('button', '', [dom('span')]);
  c.raiz.appendChild(dom('div', 'cab', [dom('div', '', [foto, nome]), dom('div', '', [resolver])], { 'data-wap-cab': '' }));
  const ver = dom('button', '!rounded-full', [dom('span', 'i-ph-user-bold')]); c.raiz.appendChild(ver);
  const b1 = dom('button', '', [], { 'aria-pressed': 'true' }), b2 = dom('button', '', [], { 'aria-pressed': 'false' }); c.raiz.appendChild(dom('div', '', [b1, b2], { 'data-dd-via': '' }));
  rodar(JS, c.n);
  // computador (1440 px): o microfone vale na tela toda (o botão cinza vira microfone no CSS); contato e número não mudam
  let e = evt(); c.n.disparar('click', { target: sub, ...e.ev });
  assert.equal(mic.clicks, 1, 'enviar desabilitado = microfone'); assert.equal(e.r.prevenido, 1);
  c.n.disparar('click', { target: nome, ...evt().ev }); c.n.disparar('click', { target: b1, ...evt().ev });
  assert.deepEqual([ver.clicks, b2.clicks], [0, 0], 'no computador o toque na foto e no número não faz nada');
  // com texto (enviar habilitado) não grava
  sub.disabled = false; c.n.disparar('click', { target: sub, ...evt().ev }); assert.equal(mic.clicks, 1);
  // celular
  celular(c.n);
  e = evt(); c.n.disparar('click', { target: nome, ...e.ev });
  assert.equal(ver.clicks, 1, 'o nome abre os dados do contato (o botão do painel)'); assert.equal(e.r.prevenido, 1); assert.equal(e.r.parou, 1, 'o toque original para aqui (o nome também alterna o painel no Chatwoot: sem parar, os dois cliques se anulam)');
  c.n.disparar('click', { target: foto, ...evt().ev }); assert.equal(ver.clicks, 2, 'a foto também');
  c.n.disparar('click', { target: resolver, ...evt().ev }); assert.equal(ver.clicks, 2, 'botão do cabeçalho segue o caminho dele');
  // «Enviar por» são RÁDIOS (○ / ●): tocar no número ATUAL não faz nada (antes clicava o próximo e abria a «Nova conversa»); o desvio antigo da pílula ⇄ está desligado
  e = evt(); c.n.disparar('click', { target: b1, ...e.ev });
  assert.deepEqual([b1.clicks, b2.clicks], [0, 0], 'o número escolhido NÃO passa para o outro'); assert.equal(e.r.prevenido, 0, 'o toque não é desviado'); assert.equal(e.r.parou, 0);
  c.n.disparar('click', { target: b2, ...evt().ev }); assert.deepEqual([b1.clicks, b2.clicks], [0, 0], 'tocar no outro número só segue o clique do próprio botão');
  // com 3 números também: tocar no atual (qualquer um) não clica nenhum outro
  const t1 = dom('button', '', [], { 'aria-pressed': 'false' }), t2 = dom('button', '', [], { 'aria-pressed': 'false' }), t3 = dom('button', '', [], { 'aria-pressed': 'true' });
  c.raiz.appendChild(dom('div', '', [t1, t2, t3], { 'data-dd-via': '' }));
  c.n.disparar('click', { target: t3, ...evt().ev }); assert.deepEqual([t1.clicks, t2.clicks, t3.clicks], [0, 0, 0], 'o 3º não passa ao 1º');
  t3.setAttribute('aria-pressed', 'false'); t1.setAttribute('aria-pressed', 'true'); c.n.disparar('click', { target: t1, ...evt().ev }); assert.deepEqual([t1.clicks, t2.clicks, t3.clicks], [0, 0, 0], 'o 1º não passa ao 2º');
  // «Atual»: nada
  const a = cenaCanais(); celular(a.n); semVisual(a.n);
  const sub2 = Object.assign(dom('button', '', [], { type: 'submit' }), { disabled: true }), mic2 = dom('button', '', [dom('span', 'i-ph-microphone')]);
  a.caixa.appendChild(dom('div', 'left-wrap', [mic2])); a.caixa.appendChild(dom('div', 'right-wrap', [sub2]));
  rodar(JS, a.n); a.n.disparar('click', { target: sub2, ...evt().ev });
  assert.equal(mic2.clicks, 0, '«Atual» não mexe em clique nenhum');
});

// a tela «Dados do contato» do celular: o painel do contato em tela cheia
function cenaContato(extra: { reg?: boolean } = {}) {
  const c = cenaCanais();
  const fechar = dom('button', '', [], { 'aria-label': 'Fechar' }), chat = dom('button', '', [dom('span', 'i-ph-chat-circle-dots')]), ligar = dom('button', '', [], { 'data-dd-wa-ligar': '' }), editar = dom('button', '', [dom('span', 'i-ph-pencil-simple')]);
  const spans = [dom('span', 'inline-flex', [chat]), dom('span', 'inline-flex', [ligar]), dom('span', 'inline-flex', [editar])];
  const acoes = dom('div', 'w-full', spans);
  const tn = Object.assign(new No('#text'), { nodeType: 3, nodeValue: '+551155550100' });
  const sp = dom('span'); sp.appendChild(tn);
  const canal = dom('div', '', [dom('a', '', [sp], { href: 'tel:+5511555501000' })], { 'channel-type': 'Channel::Whatsapp' });
  const painel = dom('div', 'max-w-sm fixed', [dom('div', 'h-12', [fechar]), canal, acoes]);
  c.raiz.appendChild(dom('section', '', [painel]));
  const reg = dom('button', '', [], { 'data-dd-wa-reg-btn': '', 'aria-pressed': 'false' }); if (extra.reg !== false) c.raiz.appendChild(reg);
  const aba = dom('a', '', [], {}, 'Tarefas');
  c.raiz.appendChild(dom('div', 'conversation-details-wrap', [dom('div', 'border-b h-10', [dom('ul', '', [dom('li', '', [dom('a', '', [], {}, 'Mensagens')]), dom('li', '', [aba])])])]));
  return { ...c, fechar, ligar, spans, acoes, tn, painel, canal, reg, aba };
}

test('CELULAR «Dados do contato»: ganha o botão Tarefas (entre Ligar e Editar), a chave «Registros automáticos» (espelha e aciona a original) e o telefone no jeito do Android; Tarefas fecha o painel e abre a aba depois de ~250 ms; sem duplicar; «Atual» desfaz', () => {
  const c = cenaContato();
  let agora = Date.now();
  (c.n.ctx as Record<string, unknown>).Date = class extends Date { static override now() { return agora; } };
  celular(c.n);
  rodar(JS, c.n); passar(c.n); passar(c.n);
  const bt = c.acoes.acharTodos('[data-wap-bt]');
  assert.equal(bt.length, 1, 'um só botão, mesmo depois de duas voltas');
  assert.equal(c.acoes.filhos.indexOf(bt[0]!), 2, 'entre Ligar e Editar'); assert.equal(bt[0]!.getAttribute('data-wap-bt'), 'tarefas'); assert.equal(bt[0]!.getAttribute('aria-label'), 'Tarefas');
  assert.equal(c.tn.nodeValue, '+55 11 5555-0100');
  c.tn.nodeValue = '+5511955550100'; passar(c.n); assert.equal(c.tn.nodeValue, '+55 11 95555-0100', 'celular de 9 dígitos');
  c.tn.nodeValue = '(11) 5555-0100'; passar(c.n); assert.equal(c.tn.nodeValue, '(11) 5555-0100', 'outra forma fica como veio');
  // a chave
  const ct = c.painel.acharTodos('[data-wap-ct]'); assert.equal(ct.length, 1);
  assert.equal(c.painel.filhos.indexOf(ct[0]!), 2, 'logo depois do cartão do contato');
  const lb = ct[0]!.filhos[0]!;
  assert.equal(lb.getAttribute('role'), 'switch'); assert.equal(lb.getAttribute('aria-checked'), 'false'); assert.equal(ct[0]!.hasAttribute('data-on'), false);
  c.reg.setAttribute('aria-pressed', 'true'); passar(c.n);
  assert.equal(ct[0]!.hasAttribute('data-on'), true, 'espelha o botão original'); assert.equal(lb.getAttribute('aria-checked'), 'true');
  const e = evt(); lb.escutas.click!.forEach((f) => f(e.ev));
  assert.equal(c.reg.clicks, 1, 'o clique aciona o botão original'); assert.equal(e.r.prevenido, 1);
  lb.escutas.keydown!.forEach((f) => f({ key: 'Enter', preventDefault: () => {} })); assert.equal(c.reg.clicks, 2, 'Enter também');
  // Tarefas: fecha o painel e, passados 250 ms, clica a aba (uma vez)
  const t = evt(); bt[0]!.escutas.click!.forEach((f) => f(t.ev));
  assert.equal(c.fechar.clicks, 1, 'fecha o painel'); assert.equal(c.aba.clicks, 0, 'ainda não: o painel está fechando'); assert.equal(t.r.parou, 1);
  passar(c.n); assert.equal(c.aba.clicks, 0);
  agora += 300; passar(c.n); assert.equal(c.aba.clicks, 1, 'depois de 250 ms abre a aba Tarefas');
  agora += 300; passar(c.n); assert.equal(c.aba.clicks, 1, 'uma vez só');
  // sem o botão de registros (conta sem ele) não há chave
  const sem = cenaContato({ reg: false }); celular(sem.n); rodar(JS, sem.n);
  assert.equal(sem.painel.acharTodos('[data-wap-ct]').length, 0);
  // no computador (largura ≥ 768) o painel é a gaveta de sempre: nada é inserido nem reescrito
  const pc = cenaContato(); rodar(JS, pc.n); passar(pc.n);
  assert.equal(pc.acoes.acharTodos('[data-wap-bt]').length, 0); assert.equal(pc.painel.acharTodos('[data-wap-ct]').length, 0); assert.equal(pc.tn.nodeValue, '+551155550100');
  // «Atual»: o que entrou sai
  semVisual(c.n); passar(c.n);
  assert.equal(c.acoes.acharTodos('[data-wap-bt]').length, 0); assert.equal(c.painel.acharTodos('[data-wap-ct]').length, 0);
});

test('APP INSTALÁVEL: o link do manifesto troca para o do servidor (com a origem de quem pediu), entram o ícone e o título da Apple — uma vez só, nas contas do modo, e SEM o endereço do servidor nada muda', () => {
  const montar = () => {
    const c = cenaAparencia({});
    const lk = dom('link', '', [], { rel: 'manifest', href: '/manifest.json' }), ic = dom('link', '', [], { rel: 'apple-touch-icon', href: '/a.png', sizes: '180x180' }), mt = dom('meta', '', [], { name: 'apple-mobile-web-app-title', content: 'Chatwoot' });
    const raiz = dom('div', '', [lk, ic, mt]); (c.n.ctx as Record<string, unknown>).__raiz = raiz;
    return { c, lk, ic, mt, raiz };
  };
  const JSA = modoWhatsappJs({ [CHAVE]: '4,9' }, 'https://agente.exemplo.test');
  const ap = (r: ReturnType<typeof montar>) => navegador({ path: '/app/accounts/4/conversations/3', mensagens: [], ap: { menu: [], lista: dom('div', 'conversations-list-wrap', [dom('div')]), bolhas: [], raiz: r.raiz, nativa: dom('a') } });
  // sem o visual (tema escuro do Chatwoot): nada muda — manifesto, ícone da Apple e título ficam os do Chatwoot
  const rA = montar(); const nA = ap(rA); semVisual(nA); rodar(JSA, nA); passar(nA); passar(nA);
  assert.equal(rA.lk.getAttribute('href'), '/manifest.json'); assert.equal(rA.ic.getAttribute('href'), '/a.png'); assert.equal(rA.ic.getAttribute('sizes'), '180x180'); assert.equal(rA.mt.getAttribute('content'), 'Chatwoot');
  // com o visual (o padrão de todos desde 11/12): aí sim
  const r = montar(); const n = ap(r);
  rodar(JSA, n); passar(n); passar(n);
  assert.equal(r.lk.getAttribute('href'), 'https://agente.exemplo.test/funil/app.webmanifest?o=' + encodeURIComponent('https://atendimento.exemplo.test'));
  assert.equal(r.lk.getAttribute('crossorigin'), 'anonymous');
  assert.equal(r.ic.getAttribute('href'), 'https://agente.exemplo.test/funil/app-icone/180.png'); assert.equal(r.ic.hasAttribute('sizes'), false);
  assert.equal(r.mt.getAttribute('content'), 'DD Atende');
  r.lk.setAttribute('href', 'x'); passar(n); assert.equal(r.lk.getAttribute('href'), 'x', 'só uma vez por carga');
  // o visual sai (tema escuro do Chatwoot): tudo volta ao que o Chatwoot tinha
  semVisual(n); passar(n);
  assert.equal(r.lk.hasAttribute('crossorigin'), false); assert.equal(r.ic.getAttribute('href'), '/a.png'); assert.equal(r.ic.getAttribute('sizes'), '180x180'); assert.equal(r.mt.getAttribute('content'), 'Chatwoot');
  // sem o endereço do servidor (chamada antiga) e fora da conta do modo: nada
  const r2 = montar(); const n2 = ap(r2); rodar(modoWhatsappJs({ [CHAVE]: '4,9' }), n2); passar(n2);
  assert.equal(r2.lk.getAttribute('href'), '/manifest.json');
  const r3 = montar(); const n3 = navegador({ path: '/app/accounts/77/conversations/3', ap: { menu: [], lista: dom('div'), bolhas: [], raiz: r3.raiz, nativa: dom('a') } }); rodar(JSA, n3); passar(n3);
  assert.equal(r3.lk.getAttribute('href'), '/manifest.json'); assert.equal(r3.mt.getAttribute('content'), 'Chatwoot');
});

test('APP INSTALÁVEL: o item «Instalar no celular» entra no menu do perfil depois do item Aparência — Android guarda o evento e abre o convite; iPhone mostra o aviso; já instalado ou sem suporte, não aparece', async () => {
  const escutasWin: Record<string, (e: unknown) => void> = {};
  const cena = (win: Record<string, unknown> = {}, escuro = false) => {
    const c = cenaAparencia({});
    Object.assign(c.n.ctx.window as Record<string, unknown>, { addEventListener: (t: string, f: (e: unknown) => void) => { escutasWin[t] = f; } }, win);
    if (escuro) semVisual(c.n);
    rodar(JS, c.n);
    return c;
  };
  const rotulos = (c: ReturnType<typeof cenaAparencia>) => c.menu.filhos.map((f) => f.hasAttribute('data-wap-menu') ? 'chave' : f.hasAttribute('data-wap-instalar') ? 'instalar' : f.textContent);
  // sem o visual (tema escuro do Chatwoot): o evento NÃO é guardado nem suprimido (o aviso do Chrome segue como sempre) e o item não entra, nem no iPhone
  const atualN = cena({ navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' } }, true); const ea = evt();
  escutasWin.beforeinstallprompt!({ ...ea.ev, prompt: () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
  assert.equal(ea.r.prevenido, 0, 'sem o visual o evento do Chrome não é mexido'); passar(atualN.n);
  assert.deepEqual(rotulos(atualN), ['Alterar Tema', 'Sair'], 'sem o visual nem o item Aparência nem o Instalar aparecem');
  // sem evento e fora do iPhone (ou sem suporte): o item não aparece
  const nada = cena(); passar(nada.n);
  assert.deepEqual(rotulos(nada), ['Alterar Tema', 'chave', 'Sair']);
  // + os 5 do «Por que não foi enviada» (chatwoot-motivo-falha.ts): mouse em cima/saiu, clique, Esc e rolagem, só na janela e só enquanto o bloco está ligado (conferidos em chatwoot-motivo-falha.test.ts)
  assert.deepEqual(Object.keys(escutasWin).sort(), ['appinstalled', 'beforeinstallprompt', 'click', 'keydown', 'message', 'mouseout', 'mouseover', 'scroll'], 'os ouvintes da janela: o aviso do painel, os dois do convite de instalação e os 5 da caixinha do motivo');
  // Android/Chrome: o evento é guardado (e o mini-aviso do Chrome suprimido); o item entra logo depois da chave; o clique abre o convite UMA vez
  const android = cena();
  let prompts = 0; const e = evt();
  escutasWin.beforeinstallprompt!({ ...e.ev, prompt: () => { prompts++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
  assert.equal(e.r.prevenido, 1);
  passar(android.n);
  assert.deepEqual(rotulos(android), ['Alterar Tema', 'chave', 'instalar', 'Sair']);
  const item = android.menu.filhos.find((f) => f.hasAttribute('data-wap-instalar'))!;
  assert.equal(item.filhos[0]!.filhos[1]!.textContent, 'Instalar no celular');
  const parou: boolean[] = []; item.filhos[0]!.escutas.click!.forEach((f) => f({ stopPropagation: () => parou.push(true) }));
  assert.equal(prompts, 1, 'abre o convite de instalação'); assert.deepEqual(parou, [true], 'não fecha o menu do perfil');
  await esperar(); passar(android.n);
  assert.deepEqual(rotulos(android), ['Alterar Tema', 'chave', 'Sair'], 'o convite só vale uma vez: o item sai');
  // iPhone/Safari: sem o evento, o item mostra o aviso de como adicionar à tela de início
  const ios = cena({ navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' } });
  passar(ios.n);
  const itemIos = ios.menu.filhos.find((f) => f.hasAttribute('data-wap-instalar'))!; assert.ok(itemIos);
  const aviso = itemIos.filhos[1]!; assert.equal(aviso.hidden, true);
  itemIos.filhos[0]!.escutas.click!.forEach((f) => f({ stopPropagation: () => {} }));
  assert.equal(aviso.hidden, false); assert.equal(aviso.textContent, 'Toque em Compartilhar ⬆ e depois em "Adicionar à Tela de Início"');
  // já instalado (tela cheia): nem com o evento nem no iPhone
  const standalone = cena({ matchMedia: (q: string) => ({ matches: q.includes('standalone') }), navigator: { userAgent: 'iPhone' } });
  escutasWin.beforeinstallprompt!({ ...evt().ev, prompt: () => {} }); passar(standalone.n);
  assert.deepEqual(rotulos(standalone), ['Alterar Tema', 'chave', 'Sair']);
  // o aparelho avisou que instalou: o item sai
  const depois = cena(); escutasWin.beforeinstallprompt!({ ...evt().ev, prompt: () => {} }); passar(depois.n); assert.ok(rotulos(depois).includes('instalar'));
  escutasWin.appinstalled!({}); passar(depois.n); assert.equal(rotulos(depois).includes('instalar'), false);
});

test('CELULAR: o código novo não observa o DOM, não usa timer, não monta HTML em texto e não abre ouvinte de documento (os toques entram no ouvinte de clique que já existe)', () => {
  const ini = JS.indexOf('// ── CELULAR («WhatsApp Web» ligado'), fim = JS.indexOf('// ── APARÊNCIA «WhatsApp Web» (para todos');
  assert.ok(ini > 0 && fim > ini);
  const bloco = JS.slice(ini, fim);
  assert.ok(!/MutationObserver|setTimeout|setInterval|innerHTML|insertAdjacentHTML|XMLHttpRequest|eval\(|document\.addEventListener|fetch\(|localStorage|\.dispatch\(/.test(bloco), 'nenhuma dessas APIs no bloco novo');
  assert.ok(!bloco.includes('`'), 'sem crase dentro do String.raw');
  assert.equal((bloco.match(/window\.addEventListener\(/g) ?? []).length, 0, 'os ouvintes da janela ficam na linha dos ouvintes do modo');
  assert.ok(JS.includes("window.addEventListener('beforeinstallprompt', antesDeInstalar, false)") && JS.includes("window.addEventListener('appinstalled', depoisDeInstalar, false)"));
  assert.ok(JS.includes('if (visualWap()) {') && JS.includes('tratado = gravarAudioDoEnviar(e, t)') && JS.includes('tratado = abrirContatoDoCelular(e, t)') && !JS.includes('trocarViaDoCelular'), 'os 2 toques entram (o desvio do «Enviar por» saiu) no cliqueEnxuto, só com a aparência ligada');
  assert.equal((JS.match(/try \{ tratado = (gravarAudioDoEnviar|abrirContatoDoCelular)\(e, t\); \} catch \(x\) \{\}/g) ?? []).length, 2, 'cada toque novo tem o próprio try: um erro num não derruba os outros nem o resto do clique');
  assert.equal((JS_SEM_P2.match(/document\.addEventListener\('click'/g) ?? []).length, 3, 'o número de ouvintes de clique do documento não mudou');
  assert.ok(JS.includes('if (contando || document.hidden || Date.now() - contouEm < 20000) return;'), 'aba escondida não consulta as conversas a cada 20 s');
});

test('A) CRM_CAIXAS_SEM_ENVIO: ids lidos do servidor (lixo ignorado), entram no JS e a caixa da lista não vira número de envio nem etiqueta; sem a variável a lista é vazia', () => {
  assert.deepEqual(caixasSemEnvio({ CRM_CAIXAS_SEM_ENVIO: ' 3, 7,x,0,3 ' } as NodeJS.ProcessEnv), [3, 7]);
  assert.deepEqual(caixasSemEnvio({ CRM_CAIXAS_SEM_ENVIO: '12, 3,10' } as NodeJS.ProcessEnv), [3, 10, 12], 'ids com mais de um dígito valem (a caixa 10 não pode cair fora)');
  assert.deepEqual(caixasSemEnvio({} as NodeJS.ProcessEnv), []);
  const com = modoWhatsappJs({ [CHAVE]: '4', CRM_CAIXAS_SEM_ENVIO: '3' });
  assert.ok(com.includes('SEM_ENVIO = [3]'), 'a lista do servidor chega ao navegador');
  assert.ok(JS.includes('SEM_ENVIO = []') && !JS.includes('__SEM_ENVIO__'), 'sem a variável: lista vazia e nenhum marcador sobra');
  assert.ok(JS.includes('SEM_ENVIO.indexOf(cx.id) >= 0 || NAO_ENVIA.test(n)'), 'a caixa da lista não é número de envio');
  assert.ok(JS.includes('ns.length < 2'), 'sobrou um número só: a barra «Enviar por» fica escondida');
  assert.doesNotThrow(() => new Function(com));
});

test('C) contador do «Responder»: bolinha #25d366 (11px bold, min 19px) com o total da pasta «Esperando humano»; só leitura; sem número, sem bolinha; a cada rota/60 s', () => {
  assert.ok(CSS_MODO_WHATSAPP.includes('min-width:19px') && CSS_MODO_WHATSAPP.includes('background:#25d366;color:#fff;font:700 11px/1'));
  assert.ok(JS.includes("acharPasta(pastas(), 'Esperando humano')") && JS.includes("cwApi('POST', 'conversations/filter?page=1000000', p.query)"), 'consulta a pasta pelo filtro nativo');
  assert.ok(JS.includes('Date.now() - contResp.em < 60000') && JS.includes('rota === contResp.rota'), '60 s e troca de rota');
  assert.ok(JS.includes('contResp.n = n > 0 ? n : null') && JS.includes('a.removeChild(b)'), 'zero ou erro = sem bolinha');
  assert.ok(JS.includes('try { contarResponder(); pintarContador(); } catch (e) {}'));
});

test('B) botão «Respostas prontas»: raio Phosphor fill #e8a400 embutido (sem emoji), rótulo novo, continua abrindo a lista NATIVA de respostas prontas (insere sem enviar)', () => {
  const fonte = readFileSync(new URL('./chatwoot-assistente-ui.ts', import.meta.url), 'utf8');
  assert.ok(fonte.includes("botaoAtalho('raio', 'Respostas prontas',"), 'rótulo e ícone novos');
  assert.ok(fonte.includes("sv.setAttribute('fill', '#e8a400')") && fonte.includes('licença MIT'), 'cor ouro e licença');
  assert.ok(!fonte.includes("botaoAtalho('⚡'"), 'sem emoji no botão');
  assert.ok(fonte.includes('abrirProntas(wrap)'), 'abre a lista nativa da conta (editada em Configurações > Respostas prontas)');
});

test('NÃO SAIU: a caixa listada em CRM_CAIXAS_SEM_ENVIO segue sendo canal OFICIAL — a decisão é pelo tipo do canal, não pela lista «Enviar por» (não perde o «!» nem o «Reenviar pelo»)', () => {
  const agora = Math.round(Date.now() / 1000);
  const msgs: Msg[] = [{ id: 1, created_at: agora - 120, message_type: 1, source_id: null }, { id: 2, created_at: agora - 120, message_type: 1, source_id: 'wamid.X' }];
  const marcas = (js: string, caixas: Array<{ id: number; name: string; channel_type: string }>) => {
    const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: msgs, caixas });
    rodar(js, n);
    return n.containers.map((c) => c.hasAttribute('data-dd-nao-saiu'));
  };
  const SEM = modoWhatsappJs({ [CHAVE]: '4', CRM_CAIXAS_SEM_ENVIO: '1' });
  assert.deepEqual(marcas(SEM, CAIXAS_2), [true, false], 'caixa 1 (WhatsApp oficial) está na lista dos sem envio e MESMO ASSIM marca a mensagem sem wamid');
  assert.deepEqual(marcas(JS, CAIXAS_2), [true, false], 'sem a variável, o mesmo');
  // o que não é canal oficial segue sem o critério do wamid
  assert.deepEqual(marcas(modoWhatsappJs({ [CHAVE]: '4', CRM_CAIXAS_SEM_ENVIO: '5' }), CAIXAS_EVO), [false, false], 'Evolution («Não oficial», canal API) listada ou não: nunca marca só por falta de wamid');
  assert.deepEqual(marcas(SEM, [{ id: 1, name: 'doutorherniaparauapebas', channel_type: 'Channel::Instagram' }]), [false, false], 'Instagram: nunca');
});

test('QUAL NÚMERO: a lista «Via» da «Nova conversa» também esconde as caixas de CRM_CAIXAS_SEM_ENVIO (não só as de nome Treinamento/desligado/histórico); sem a variável, só as de nome', () => {
  const botao = (t: string) => { const b = new No('button'); b.textContent = t; return b; };
  const lista = () => [botao('Clínica 5883'), botao('Anúncios 1111'), botao('Treinamento (vídeos)'), botao('Instagram doutorherniaparauapebas')];
  const caixas = [...CAIXAS_2, { id: 7, name: 'Treinamento', channel_type: 'Channel::Api' }, { id: 9, name: 'Instagram doutorherniaparauapebas', channel_type: 'Channel::Instagram' }];
  const ocultos = (js: string) => {
    const bs = lista();
    const n = navegador({ path: '/app/accounts/4/conversations/3', caixas, viaBotoes: bs });
    rodar(js, n);
    return bs.map((b) => b.hasAttribute('data-dd-via-oculta'));
  };
  assert.deepEqual(ocultos(JS), [false, false, true, false], 'sem a variável: só a de nome Treinamento');
  assert.deepEqual(ocultos(modoWhatsappJs({ [CHAVE]: '4', CRM_CAIXAS_SEM_ENVIO: '9' })), [false, false, true, true], 'a caixa 9 listada some da lista «Via»');
  assert.deepEqual(ocultos(modoWhatsappJs({ [CHAVE]: '4', CRM_CAIXAS_SEM_ENVIO: '2' })), [false, true, true, false], 'a caixa 2 (Anúncios) listada some, a 1 fica');
});

// ── o observador da tela: a passada reage na hora a nó novo, sem laço ─────────────────────────────────────────────────────────────
test('OBSERVADOR: só childList+subtree no body; uma passada por quadro; janela de 100 ms; takeRecords no fim; a passada não chama a si mesma; o laço de 1 s segue; troca de rota agenda', () => {
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens: [] });
  let agora = 5_000_000;
  class DataFalsa extends Date { static override now() { return agora; } }
  const quadros: Array<() => void> = []; const esperas: Array<{ fn: () => void; ms: number }> = []; const guardas: Array<() => void> = [];
  let aoMudar: (() => void) | null = null; let opcoes: Record<string, unknown> | null = null; let alvo: unknown = null; let descartes = 0; let criados = 0;
  class Obs { constructor(cb: () => void) { aoMudar = cb; criados++; } observe(a: unknown, o: Record<string, unknown>) { alvo = a; opcoes = o; } takeRecords() { descartes++; return []; } disconnect() {} }
  const doc = n.ctx.document as Record<string, unknown>;
  Object.assign(n.ctx, { Date: DataFalsa, MutationObserver: Obs, requestAnimationFrame: (f: () => void) => void quadros.push(f), setTimeout: (fn: () => void, ms: number) => void esperas.push({ fn, ms }) });
  doc.getElementById = (id: string) => (id === 'app' ? { __vue_app__: { config: { globalProperties: { $router: { afterEach: (f: () => void) => void guardas.push(f) } } } } } : null);
  rodar(JS, n);
  assert.equal(criados, 1, 'um observador');
  assert.deepEqual(JSON.parse(JSON.stringify(opcoes)), { childList: true, subtree: true }, 'sem characterData e sem attributes (a própria passada mexe em atributos)');
  assert.equal(alvo, doc.body, 'observa o body');
  assert.equal(descartes, 0, 'a passada de entrada roda antes do observador existir: nada a descartar ainda');
  assert.equal(n.intervalos.length, 1, 'o laço de 1 s continua como rede de segurança');
  // 2 ganchos: o dos atalhos do pacote 2a (entra na 1ª passada, que roda antes do observador existir) e o do observador (o ÚLTIMO, o que este teste aciona)
  assert.equal(guardas.length, 2, 'o gancho da troca de rota entra uma vez só (mais o dos atalhos)');
  // 1) rajada de 50 mudanças longe da última passada: UM quadro agendado, nenhuma espera
  agora += 500;
  for (let i = 0; i < 50; i++) aoMudar!();
  assert.equal(quadros.length, 1, 'no máximo uma passada pendente');
  assert.equal(esperas.length, 0, 'fora da janela de 100 ms: vai direto ao próximo quadro');
  quadros.shift()!();
  assert.equal(descartes, 1, 'a passada roda e descarta o que ela mexeu');
  assert.equal(quadros.length + esperas.length, 0, 'a passada NÃO agenda outra por conta própria (sem laço)');
  // 2) mudança logo depois (dentro da janela): espera o fim dos 100 ms, uma só espera, e então um quadro
  agora += 30;
  for (let i = 0; i < 20; i++) aoMudar!();
  assert.equal(quadros.length, 0, 'ainda não: a janela não acabou');
  assert.equal(esperas.length, 1, 'uma única espera pendente');
  assert.ok(esperas[0]!.ms > 0 && esperas[0]!.ms <= 100, 'espera só o que falta da janela: ' + esperas[0]!.ms);
  agora += 100; esperas.shift()!.fn();
  assert.equal(quadros.length, 1); quadros.shift()!();
  assert.equal(descartes, 2);
  // 3) troca de rota agenda a passada (e também não duplica)
  agora += 500; const rotaDoObservador = guardas[guardas.length - 1]!; rotaDoObservador(); rotaDoObservador();
  assert.equal(quadros.length, 1, 'a rota agenda UMA passada'); quadros.shift()!();
  assert.equal(descartes, 3);
  // 4) o laço de 1 s também passa e também descarta
  n.intervalos[0]!();
  assert.equal(descartes, 4);
  // o gancho continua UM só DEPOIS da 2ª, 3ª... passada (o `var obsRota = false` ficava depois da 1ª passada e a zerava: o 2º registro entrava)
  n.intervalos[0]!(); n.intervalos[0]!();
  assert.equal(guardas.length, 2, 'o afterEach do roteador entra uma vez só (mais o dos atalhos), mesmo depois de várias passadas');
  // 5) conta fora da lista: o observador não agenda nada
  const fora = navegador({ path: '/app/accounts/77/conversations/3', mensagens: [] });
  const q2: Array<() => void> = []; let mudou2: (() => void) | null = null;
  class Obs2 { constructor(cb: () => void) { mudou2 = cb; } observe() {} takeRecords() { return []; } }
  Object.assign(fora.ctx, { MutationObserver: Obs2, requestAnimationFrame: (f: () => void) => void q2.push(f) });
  rodar(JS, fora);
  if (mudou2) (mudou2 as () => void)();
  assert.equal(q2.length, 0, 'fora do modo não agenda passada');
});

// João, 11/12: «deixe a aba Contato do lado esquerdo também para as SDRs» — o menu enxuto deixa passar o grupo de Contatos (pelo ícone, não pelo texto)
test('menu enxuto: «Contatos» fica no menu da esquerda para todo mundo (atendente inclusive), sem precisar do «Mostrar tudo»', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('nav>ul>li:not(:has(.i-lucide-message-circle))'));
  assert.ok(regra, 'a regra do menu enxuto existe');
  assert.ok(regra!.includes(':not(:has(.i-lucide-contact))'), 'o grupo de Contatos não é escondido');
  assert.ok(!regra!.includes('data-dd-wa-simples'), 'vale para todos os papéis');
});

// ── ETAPA, 2º grupo «TRATAMENTO» (funil Tratamento: funil + etapa_tratamento, o mesmo efeito do funilMoverHandler) ─────────────────────────────
async function comDefsDeTratamento<T>(f: () => Promise<T>): Promise<T> {
  const antes = DEFS.length;
  DEFS.push({ attribute_key: 'etapa_tratamento', attribute_values: ['Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado'] }, { attribute_key: 'funil', attribute_values: ['Comercial', 'Tratamento'] });
  try { return await f(); } finally { DEFS.length = antes; }
}
const nomeDoGrupo = (n: ReturnType<typeof navegador>) => etapaNo(n).lastChild!.filhos.filter((x) => x.className === 'dd-etp-grupo').map((x) => x.textContent);
const notas = (srv: ReturnType<typeof servidor>) => srv.chamadas.filter((c) => c.metodo === 'POST' && c.url.endsWith('/messages'));

test('TRATAMENTO no menu Etapa: 2º grupo com as 4 etapas; «Em tratamento» grava funil + etapa_tratamento, NÃO mexe em «etapa» e deixa a nota do /funil', () =>
  comDefsDeTratamento(async () => {
    const { n, srv } = montarEtapa({ etapa: 'Compareceu', data_consulta: '2026-12-08' });
    etapaNo(n).firstChild!.click(); await esperar();
    assert.deepEqual(nomeDoGrupo(n).slice(-1), ['Tratamento']);
    assert.deepEqual(itens(n).filter((x) => x.getAttribute('data-funil') === 'tratamento').map((x) => x.getAttribute('data-grava')), ['Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado']);
    porGrava(n, 'Em tratamento').click(); await esperar();
    assert.deepEqual(srv.estado.atributos, { etapa: 'Compareceu', data_consulta: '2026-12-08', etapa_tratamento: 'Em tratamento', funil: 'Tratamento' }, 'etapa comercial intacta, resto preservado');
    const nt = notas(srv);
    assert.equal(nt.length, 1);
    assert.deepEqual(nt[0]!.corpo, { content: '📋 Etapa do tratamento: Entrada → Em tratamento — pelo funil', private: true, message_type: 'outgoing' }, 'a MESMA nota do funilMoverHandler (sem nome: o teste não tem usuário logado)');
    assert.equal(etapaNo(n).firstChild!.filhos[1]!.textContent, ': Em tratamento', 'o botão do cabeçalho diz a etapa do tratamento');
    assert.equal(desfazerNo(n).firstChild!.filhos[0]!.textContent, 'Etapa do tratamento: ');
  }));

test('TRATAMENTO: Alta e Tratamento cancelado pedem confirmação (a régua manda mensagem ao paciente) e Voltar não grava nada', () =>
  comDefsDeTratamento(async () => {
    const { n, srv } = montarEtapa({ etapa: 'Fechou', funil: 'Tratamento', etapa_tratamento: 'Em tratamento' });
    etapaNo(n).firstChild!.click(); await esperar();
    assert.equal(porGrava(n, 'Em tratamento').hasAttribute('data-on'), true, 'a atual do tratamento vem marcada');
    assert.equal(porGrava(n, 'Fechou').hasAttribute('data-on'), false, 'e a comercial não acende junto');
    assert.equal(etapaNo(n).lastChild!.filhos[0]!.filhos[0]!.textContent, 'agora: Em tratamento');
    porGrava(n, 'Alta').click(); await esperar();
    assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0, 'ainda não gravou');
    assert.equal(etapaNo(n).lastChild!.filhos[0]!.textContent, 'Mover para «Alta»?');
    itens(n).find((x) => x.className === 'voltar')!.click();
    assert.ok(etapaNo(n).lastChild!.filhos[0]!.textContent.startsWith('Mudar a etapa'));
    assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0);
    porGrava(n, 'Tratamento cancelado').click(); await esperar();
    itens(n).find((x) => x.getAttribute('data-confirma') === '1')!.click(); await esperar();
    assert.equal(srv.estado.atributos.etapa_tratamento, 'Tratamento cancelado');
    assert.equal(srv.estado.atributos.etapa, 'Fechou', 'a etapa comercial segue como estava');
    assert.equal(notas(srv)[0]!.corpo && (notas(srv)[0]!.corpo as { content: string }).content, '📋 Etapa do tratamento: Em tratamento → Tratamento cancelado — pelo funil');
  }));

test('TRATAMENTO: escolher a etapa em que já está não grava; conta sem o atributo etapa_tratamento não ganha o grupo; sem «Tratamento» na lista de funil só grava a etapa', async () => {
  const { n, srv } = montarEtapa({ etapa: 'Agendado' });
  etapaNo(n).firstChild!.click(); await esperar();
  assert.deepEqual(nomeDoGrupo(n), ['Antes da consulta', 'Consulta', 'Depois da consulta', 'Saída'], 'DEFS sem etapa_tratamento: nada novo no menu');
  assert.equal(itens(n).some((x) => x.getAttribute('data-funil')), false);
  assert.equal(srv.chamadas.some((c) => c.metodo === 'POST'), false);
  await comDefsDeTratamento(async () => {
    const igual = montarEtapa({ funil: 'Tratamento', etapa_tratamento: 'Em tratamento' });
    etapaNo(igual.n).firstChild!.click(); await esperar();
    porGrava(igual.n, 'Em tratamento').click(); await esperar();
    assert.equal(igual.srv.chamadas.some((c) => c.metodo === 'POST'), false, 'já está lá: nada gravado');
    assert.equal(avisoNo(igual.n).textContent, 'Já está em «Em tratamento».');
    const f = DEFS.find((d) => d.attribute_key === 'funil')!;
    f.attribute_values = ['Comercial'];
    const semOpcao = montarEtapa({ etapa: 'Fechou' });
    etapaNo(semOpcao.n).firstChild!.click(); await esperar();
    porGrava(semOpcao.n, 'Entrada').click(); await esperar();
    assert.deepEqual(semOpcao.srv.estado.atributos, { etapa: 'Fechou', etapa_tratamento: 'Entrada' }, 'sem a opção «Tratamento» no atributo funil, só a etapa do tratamento');
  });
});

test('TRATAMENTO: conversa do Tratamento que escolhe etapa COMERCIAL pergunta e, ao confirmar, volta ao funil Comercial (funil = Comercial, etapa_tratamento sai) e o Desfazer devolve os dois', () =>
  comDefsDeTratamento(async () => {
    DEFS.find((d) => d.attribute_key === 'funil')!.attribute_values = ['Comercial', 'Tratamento'];
    const { n, srv } = montarEtapa({ etapa: 'Fechou', funil: 'Tratamento', etapa_tratamento: 'Em tratamento' });
    etapaNo(n).firstChild!.click(); await esperar();
    porGrava(n, 'Agendado').click(); await esperar();
    assert.equal(srv.chamadas.filter((c) => c.metodo === 'POST').length, 0, 'ainda não gravou: pergunta antes');
    assert.equal(etapaNo(n).lastChild!.filhos[0]!.textContent, 'Mover para «Agendou»?');
    itens(n).find((x) => x.getAttribute('data-confirma') === '1')!.click(); await esperar();
    assert.deepEqual(srv.estado.atributos, { etapa: 'Agendado', funil: 'Comercial' }, 'etapa comercial gravada, funil Comercial e a etapa do tratamento sai');
    assert.equal(etapaNo(n).firstChild!.filhos[1]!.textContent, ': Agendou', 'o botão volta a dizer a etapa comercial');
    desfazerNo(n).filhos[1]!.click(); await esperar();
    assert.deepEqual(srv.estado.atributos, { etapa: 'Fechou', funil: 'Tratamento', etapa_tratamento: 'Em tratamento' });
  }));

test('VISTO na lista (15/12): lido = data-wap-tk=read, entregue = delivered, só saiu = sent; a do paciente, a nota, a que falhou e o nome repetido ficam sem; muda na hora e some ao voltar a «Atual»', () => {
  const m = (message_type: number, status: string, sender?: unknown, extra: object = {}) => ({ message_type, status, ...(sender ? { sender } : {}), ...extra });
  const conv = (nome: string, msgs: unknown[], extra: object = {}) => ({ meta: { sender: { name: nome } }, messages: msgs, ...extra });
  const maria = { type: 'user', name: 'Maria Teste' };
  const todas = [
    conv('Ana', [m(1, 'read', maria)]), conv('Beto', [m(1, 'delivered', maria)]), conv('Carla', [m(1, 'sent', { type: 'agent_bot', name: 'Sofia' })]),
    conv('Duda', [m(1, 'failed', maria)]), conv('Eva', [m(0, 'read')]),
    conv('Fabi', [m(1, 'read', maria, { private: true, content: 'qualquer nota' })], { last_non_activity_message: { private: true, content: 'qualquer nota' } }),
    conv('Gabi', [m(1, 'read', maria)]), conv('Gabi', [m(1, 'read', maria)]),
  ];
  const c = cenaCanais({ linhas: ['Ana', 'Beto', 'Carla', 'Duda', 'Eva', 'Fabi', 'Gabi'], todas });
  rodar(JS, c.n);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-tk')), ['read', 'delivered', 'sent', null, null, null, null]);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-quem')), ['Maria', 'Maria', 'Sofia', 'Maria', null, null, null], 'o prefixo de quem mandou convive com o visto');
  // o paciente leu: a linha vira azul na passada seguinte
  (todas[1]!.messages as Array<{ status: string }>)[0]!.status = 'read';
  (todas[2]!.messages as Array<{ status: string }>)[0]!.status = 'delivered';
  passar(c.n);
  assert.deepEqual(c.previas.map((x) => x.pv.getAttribute('data-wap-tk')).slice(0, 3), ['read', 'read', 'delivered']);
  semVisual(c.n); passar(c.n);
  assert.ok(c.previas.every((x) => !x.pv.hasAttribute('data-wap-tk')), 'voltou a «Atual»: some tudo');
});

test('VISTO na lista: autor que não se sabe (sem prefixo) também ganha o visto no lugar da flecha', () => {
  const todas = [{ meta: { sender: { name: 'Ana' } }, messages: [{ message_type: 1, status: 'read' }] }];
  const c = cenaCanais({ linhas: ['Ana'], todas });
  rodar(JS, c.n);
  assert.equal(c.previas[0]!.pv.getAttribute('data-wap-quem'), null, 'sem autor conhecido não se inventa o nome');
  assert.equal(c.previas[0]!.pv.getAttribute('data-wap-tk'), 'read');
});

test('NÃO LIDAS (15/12): a bolinha é a NATIVA do Chatwoot (span.bg-n-teal-9, que só escreve «9+»): acima de 9 ganha data-wap-nl com o número («99+» no máximo); até 9 e nome repetido ficam como o Chatwoot faz; nenhuma bolinha nova', () => {
  const conv = (nome: string, n: number) => ({ meta: { sender: { name: nome } }, messages: [], unread_count: n });
  const c = cenaCanais({ linhas: ['Ana', 'Beto', 'Carla', 'Duda', 'Duda'], todas: [conv('Ana', 25), conv('Beto', 150), conv('Carla', 4), conv('Duda', 30), conv('Duda', 30)] });
  const bolinhas = c.previas.map((x) => { const b = dom('span', 'bg-n-teal-9'); x.no.appendChild(b); return b; });
  rodar(JS, c.n);
  assert.deepEqual(bolinhas.map((b) => b.getAttribute('data-wap-nl')), ['25', '99+', null, null, null]);
  assert.equal(c.previas.every((x) => x.no.filhos.filter((f) => f.tag === 'span').length === 1), true, 'uma bolinha só por linha (a nativa)');
  // a equipe leu a da Ana (sobraram 3 não lidas): o atributo sai na passada seguinte
  const todas = (c.n.ctx.document as { getElementById: (i: string) => { __vue_app__: { config: { globalProperties: { $store: { getters: { getAllConversations: Array<{ unread_count: number }> } } } } } } }).getElementById('app').__vue_app__.config.globalProperties.$store.getters.getAllConversations;
  todas[0]!.unread_count = 3; passar(c.n);
  assert.deepEqual(bolinhas.map((b) => b.getAttribute('data-wap-nl')), [null, '99+', null, null, null]);
  semVisual(c.n); passar(c.n);
  assert.ok(bolinhas.every((b) => !b.hasAttribute('data-wap-nl')), 'voltou a «Atual»: some');
});

test('REAÇÕES (15/12): o emoji que responde a uma mensagem vira o selo no balão-alvo (data-wap-rx); o balão solto só some (data-wap-rx-oculta) com o alvo NA TELA; alvo que não carregou = a reação continua visível; alvo saiu da tela = o emoji volta', () => {
  const bal = (lado: string) => dom('div', lado, [], { 'data-bubble-name': 'text' });
  const cont = (id: number, b: NoDom) => Object.assign(dom('div', 'message-bubble-container', [b]), { id: 'message' + id });
  const b10 = bal('right-bubble'), c10 = cont(10, b10), b11 = bal('left-bubble'), c11 = cont(11, b11), b12 = bal('left-bubble'), c12 = cont(12, b12), b13 = bal('left-bubble'), c13 = cont(13, b13);
  const b15 = bal('right-bubble'), c15 = cont(15, b15);
  const ids: Record<string, NoDom> = { message10: c10, message11: c11, message12: c12, message13: c13, message15: c15 };
  const msg = (id: number, message_type: number, content: string, extra: object = {}) => ({ id, created_at: 100 + id, message_type, content, ...extra });
  const c = cenaCanais({
    ids, bolhas: [c10, c11, c12, c13, c15], caixas: [CX_CAIXAS[1]!, CX_CAIXAS[0]!], // a 1ª caixa (a da conversa aberta) é a da API (Evolution)
    mensagens: [
      msg(10, 1, 'Bom dia, tudo bem?'),
      msg(11, 0, '👍', { content_attributes: { in_reply_to: 10 } }),   // reação ao 10 (na tela)
      msg(12, 0, '❤️', { content_attributes: { in_reply_to: 99 } }),  // reação a uma mensagem que NÃO carregou
      msg(13, 0, '👍', { content_attributes: {} }),                   // emoji solto, sem alvo: é mensagem comum
      msg(15, 1, '👍', { content_attributes: { in_reply_to: 10 } }),  // a EQUIPE respondeu «👍» citando pelo Atende: é resposta, não reação
    ],
  });
  rodar(JS, c.n);
  assert.equal(b10.getAttribute('data-wap-rx'), '👍', 'o selo vai no balão-alvo');
  assert.equal(c11.hasAttribute('data-wap-rx-oculta'), true, 'o emoji solto some: o alvo está na tela');
  assert.equal(c12.hasAttribute('data-wap-rx-oculta'), false, 'alvo fora da tela: a reação continua visível como antes');
  assert.equal(c13.hasAttribute('data-wap-rx-oculta') || b13.hasAttribute('data-wap-rx'), false, 'emoji sem alvo é mensagem comum');
  assert.equal(b11.hasAttribute('data-wap-rx') || b12.hasAttribute('data-wap-rx'), false);
  assert.equal(c15.hasAttribute('data-wap-rx-oculta'), false, 'a resposta da equipe com o mesmo emoji continua com o balão');
  // o eco do celular da clínica também reage ao mesmo alvo: as duas aparecem no selo
  const store = (c.n.ctx.document as { getElementById: (i: string) => { __vue_app__: { config: { globalProperties: { $store: { getters: { getSelectedChat: { messages: unknown[] } } } } } } } }).getElementById('app');
  store.__vue_app__.config.globalProperties.$store.getters.getSelectedChat.messages.push(msg(14, 1, '😂', { content_attributes: { in_reply_to: 10, external_echo: true } }));
  passar(c.n);
  assert.equal(b10.getAttribute('data-wap-rx'), '👍😂');
  // o alvo saiu da tela (a lista virtualiza): o selo some e o emoji solto VOLTA
  delete ids.message10;
  passar(c.n);
  assert.equal(b10.hasAttribute('data-wap-rx'), false);
  assert.equal(c11.hasAttribute('data-wap-rx-oculta'), false, 'sem o alvo na tela a reação não pode sumir');
});

test('SETINHA ⌄: o único evento sintético do modo é o «contextmenu» (abre o menu nativo); nenhum clique, tecla ou envio sintético', () => {
  const f = JS.slice(JS.indexOf('function abrirMenuDoBalao'), JS.indexOf('function marcarSeta'));
  assert.deepEqual([...f.matchAll(/new (\w+Event)\(\s*'(\w+)'/g)].map((m) => `${m[1]}:${m[2]}`), ['MouseEvent:contextmenu']);
  assert.ok(!/\.click\(|KeyboardEvent|submit|\/api\//.test(f));
});

test('SETINHA ⌄ (15/12): só o balão com TEXTO (.prose) ganha o botão; áudio/imagem sem texto ficam sem (lá o menu do Chatwoot não abriria); o clique dispara o «contextmenu» NO TEXTO, na posição do botão; some ao voltar a «Atual»', () => {
  const citado = dom('div', 'prose', [dom('p', '', [], {}, 'Mensagem citada')]);
  const texto = dom('div', 'prose', [dom('p', '', [], {}, 'Olá')]);
  const comTexto = dom('div', 'left-bubble', [citado, texto], { 'data-bubble-name': 'text' });
  const audio = dom('div', 'left-bubble', [dom('div', 'skip-context-menu')], { 'data-bubble-name': 'audio' });
  const cont50 = Object.assign(dom('div', 'message-bubble-container', [comTexto]), { id: 'message50' });
  const mensagens: Array<{ id: number; created_at: number; message_type: number; content_attributes?: Record<string, unknown> }> = [];
  // a NOTA PRIVADA (balão amarelo) fica sem setinha: o botão viraria o último filho do balão e a regra do modo que esconde a linha «10:00 🔒» (>div:last-child:not(:first-child)) deixaria de valer
  const hora = dom('div', 'text-xs', [], {}, '10:00');
  const nota = dom('div', 'right-bubble bg-n-solid-amber', [dom('div', 'prose', [dom('p', '', [], {}, 'Nota interna')]), hora], { 'data-bubble-name': 'text' });
  const c = cenaCanais({ ids: { message50: cont50 }, mensagens });
  c.raiz.appendChild(cont50); c.raiz.appendChild(dom('div', 'message-bubble-container', [nota])); c.raiz.appendChild(dom('div', 'message-bubble-container', [audio]));
  const disparos: Array<{ tipo: string; x: number; y: number; bolhas: boolean }> = [];
  const p = texto.filhos[0]!, pCitado = citado.filhos[0]!;
  Object.assign(pCitado, { dispatchEvent: () => { disparos.push({ tipo: 'ERRADO-citado', x: 0, y: 0, bolhas: false }); return true; } });
  Object.assign(p, { dispatchEvent: (e: { type: string; clientX: number; clientY: number; bubbles: boolean }) => { disparos.push({ tipo: e.type, x: e.clientX, y: e.clientY, bolhas: e.bubbles }); return true; } });
  Object.assign(c.n.ctx, { MouseEvent: class { constructor(public type: string, init: Record<string, unknown>) { Object.assign(this, init); } } });
  rodar(JS, c.n);
  const setas = (b: NoDom) => b.filhos.filter((f) => f.hasAttribute('data-wap-seta'));
  assert.equal(setas(comTexto).length, 1, 'o balão de texto ganha o botão');
  assert.equal(setas(audio).length, 0, 'áudio sem texto: sem setinha');
  assert.equal(setas(nota).length, 0, 'nota privada: sem setinha');
  assert.equal(nota.filhos[nota.filhos.length - 1], hora, 'a linha da hora segue sendo o ÚLTIMO filho do balão da nota (a regra que a esconde depende disso)');
  const s = setas(comTexto)[0]!;
  assert.equal(s.tag, 'button'); assert.equal((s as unknown as { type: string }).type, 'button'); assert.equal(s.getAttribute('aria-label'), 'Mais opções da mensagem');
  passar(c.n);
  assert.equal(setas(comTexto).length, 1, 'uma passada não duplica o botão');
  // o clique abre o menu nativo: contextmenu no TEXTO (não no balão), na posição de baixo do botão
  Object.assign(s, { getBoundingClientRect: () => ({ left: 300, bottom: 140 }) });
  let parou = 0; s.escutas.click!.forEach((f) => f({ preventDefault: () => {}, stopPropagation: () => { parou++; }, currentTarget: s }));
  assert.deepEqual(disparos, [{ tipo: 'contextmenu', x: 300, y: 140, bolhas: true }], 'o menu abre no texto da PRÓPRIA mensagem, não no da citação que vem antes');
  assert.equal(parou, 1, 'o clique não segue para o balão');
  // o texto some do balão (mensagem apagada, imagem trocada): a setinha sai junto
  comTexto.filhos.splice(comTexto.filhos.indexOf(texto), 1); comTexto.filhos.splice(comTexto.filhos.indexOf(citado), 1);
  passar(c.n);
  assert.equal(setas(comTexto).length, 0);
  // mensagem apagada não tem Responder/Copiar: a setinha sai (e não volta enquanto estiver apagada)
  comTexto.appendChild(texto); passar(c.n); assert.equal(setas(comTexto).length, 1, 'o texto voltou: a setinha volta');
  mensagens.push({ id: 50, created_at: 1, message_type: 0, content_attributes: { deleted: true } }); passar(c.n);
  assert.equal(setas(comTexto).length, 0, 'apagada: sem setinha');
  mensagens.length = 0; passar(c.n); assert.equal(setas(comTexto).length, 1, 'deixou de estar apagada: a setinha volta');
  // com «Atual» as setinhas saem
  semVisual(c.n); passar(c.n);
  assert.equal(setas(comTexto).length, 0, 'voltou a «Atual»: some tudo');
});

test('MENSAGEM APAGADA (15/12): content_attributes.deleted marca o contêiner (eu = a nossa, ele = a que chegou); a que não está apagada, a que não está na tela e o «Atual» ficam sem; a marca sai quando a mensagem deixa de estar apagada', () => {
  const cont = (id: number) => Object.assign(dom('div', 'message-bubble-container', [dom('div', 'left-bubble', [], { 'data-bubble-name': 'text' })]), { id: 'message' + id });
  const c10 = cont(10), c11 = cont(11), c12 = cont(12), c13 = cont(13);
  const ids: Record<string, NoDom> = { message10: c10, message11: c11, message12: c12 };
  const msg = (id: number, message_type: number, deleted?: boolean) => ({ id, created_at: 100 + id, message_type, content: 'Esta mensagem foi excluída', ...(deleted ? { content_attributes: { deleted: true } } : {}) });
  const mensagens = [msg(10, 0, true), msg(11, 1, true), msg(12, 0), msg(13, 1, true)];
  const c = cenaCanais({ ids, bolhas: [c10, c11, c12, c13], mensagens });
  c.raiz.appendChild(c10); c.raiz.appendChild(c11); c.raiz.appendChild(c12);
  rodar(JS, c.n);
  assert.equal(c10.getAttribute('data-wap-apagada'), 'ele', 'a que chegou');
  assert.equal(c11.getAttribute('data-wap-apagada'), 'eu', 'a nossa');
  assert.equal(c12.hasAttribute('data-wap-apagada'), false, 'mensagem normal');
  assert.equal(c13.hasAttribute('data-wap-apagada'), false, 'fora da tela (sem contêiner): nada a marcar');
  // o paciente apagou outra: entra na passada seguinte; a nossa deixou de estar apagada: a marca sai
  mensagens[2]!.content_attributes = { deleted: true }; delete mensagens[1]!.content_attributes;
  passar(c.n);
  assert.equal(c12.getAttribute('data-wap-apagada'), 'ele'); assert.equal(c11.hasAttribute('data-wap-apagada'), false);
  // voltou a «Atual»: some tudo
  semVisual(c.n); passar(c.n);
  assert.ok([c10, c12].every((x) => !x.hasAttribute('data-wap-apagada')));
});

test('PÍLULA DO DIA (15/12): a reação ESCONDIDA não leva o rótulo do dia: se ela é a 1ª do dia, o «Hoje» vai para a 1ª mensagem que aparece', () => {
  const mensagens: Msg[] = [
    { id: 1, created_at: meioDia(1), message_type: 1, content: 'Bom dia' },
    { id: 2, created_at: meioDia(0), message_type: 0, content: '👍', content_attributes: { in_reply_to: 1 } }, // reação do paciente, 1ª do dia
    { id: 3, created_at: meioDia(0) + 60, message_type: 1, content: 'Posso ajudar?' },
  ];
  const n = navegador({ path: '/app/accounts/4/conversations/3', mensagens, caixas: [CX_CAIXAS[1]!] }); // caixa da API (Evolution)
  rodar(JS, n);
  passar(n); passar(n);
  assert.equal(n.containers[1]!.hasAttribute('data-wap-rx-oculta'), true, 'a reação (alvo na tela) está escondida');
  assert.equal(n.containers[1]!.hasAttribute('data-dd-dia'), false, 'a escondida não carrega a pílula');
  assert.equal(n.containers[2]!.getAttribute('data-dd-dia'), 'Hoje', 'a pílula vai para a 1ª que aparece');
  assert.equal(n.containers[0]!.getAttribute('data-dd-dia'), 'Ontem');
  // o alvo saiu da tela: a reação volta a aparecer e leva a pílula de novo
  n.containers[0]!.setAttribute('data-message-id', '999'); n.containers.splice(0, 1);
  passar(n); passar(n);
  assert.equal(n.containers[0]!.hasAttribute('data-wap-rx-oculta'), false);
  assert.equal(n.containers[0]!.getAttribute('data-dd-dia'), 'Hoje');
  assert.equal(n.containers[1]!.hasAttribute('data-dd-dia'), false);
});

test('REAÇÕES só nas caixas da API (Evolution): no WhatsApp oficial (a reação chega sem texto; emoji com in_reply_to é resposta de verdade), no Instagram e sem caixa conhecida nada é marcado nem escondido', () => {
  const bal = () => dom('div', 'left-bubble', [], { 'data-bubble-name': 'text' });
  const cena = (caixas: typeof CX_CAIXAS) => {
    const b10 = bal(), c10 = Object.assign(dom('div', 'message-bubble-container', [b10]), { id: 'message10' }), c11 = Object.assign(dom('div', 'message-bubble-container', [bal()]), { id: 'message11' });
    const n = cenaCanais({ ids: { message10: c10, message11: c11 }, bolhas: [c10, c11], caixas, mensagens: [
      { id: 10, created_at: 110, message_type: 1, content: 'Bom dia' }, { id: 11, created_at: 111, message_type: 0, content: '🙏', content_attributes: { in_reply_to: 10 } },
    ] });
    rodar(JS, n.n);
    return { b10, c11, n };
  };
  const api = cena([CX_CAIXAS[1]!]);
  assert.equal(api.b10.getAttribute('data-wap-rx'), '🙏'); assert.equal(api.c11.hasAttribute('data-wap-rx-oculta'), true);
  for (const outra of [CX_CAIXAS[0]!, CX_CAIXAS[2]!, CX_CAIXAS[3]!]) {
    const c = cena([outra]);
    assert.equal(c.b10.hasAttribute('data-wap-rx'), false, outra.channel_type + ': sem selo');
    assert.equal(c.c11.hasAttribute('data-wap-rx-oculta'), false, outra.channel_type + ': o emoji segue como mensagem');
  }
  // a conversa passou da caixa API para a oficial (abriu outra): as marcas saem
  const trocar = cena([CX_CAIXAS[1]!]);
  (trocar.n.n.ctx.document as { getElementById: (i: string) => { __vue_app__: { config: { globalProperties: { $store: { getters: Record<string, unknown> } } } } } }).getElementById('app').__vue_app__.config.globalProperties.$store.getters['inboxes/getInboxes'] = [{ ...CX_CAIXAS[1]!, channel_type: 'Channel::Whatsapp' }];
  passar(trocar.n.n);
  assert.equal(trocar.b10.hasAttribute('data-wap-rx'), false); assert.equal(trocar.c11.hasAttribute('data-wap-rx-oculta'), false);
});

// ── CELULAR: «Etapa ▾» a 1 toque, numa faixa logo abaixo do cabeçalho da conversa (21/12/2026) ──
test('ETAPA no celular: faixa abaixo do cabeçalho (só ≤ 767 px), cabeçalho ganha 54 px (botão de 44 px) sem escolher filho por posição, e a regra vence a que esconde o botão fora da tela do contato', () => {
  const ini = CSS_MODO_WHATSAPP.indexOf("html[data-dd-wa][data-dd-wap][data-dd-wa-etapa-cel] .conversation-details-wrap");
  assert.ok(ini > 0, 'as regras do celular existem');
  const bloco = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.lastIndexOf('@media (max-width:767px){', ini), CSS_MODO_WHATSAPP.indexOf('\n}\n', ini) + 3);
  assert.ok(bloco.startsWith('@media (max-width:767px){'), 'só no celular');
  assert.ok(bloco.includes('[data-dd-wa-etapa]{display:block!important;top:var(--dd-wa-etapa-cel-topo,64px)!important;left:12px!important;right:auto!important'), 'o botão aparece e fica à esquerda, logo abaixo do cabeçalho');
  assert.ok(bloco.includes(':has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar]){flex:none!important;height:auto!important;padding-bottom:54px!important}'), 'o cabeçalho REAL (o que tem .actions--container) ganha a faixa; nunca «o 1º filho»');
  assert.ok(bloco.includes('>div.h-full.min-h-0{height:auto!important;flex:1 1 0!important}'), 'a área das mensagens encolhe o que o cabeçalho cresceu (a tela não rola por inteiro)');
  assert.ok(bloco.includes('[data-dd-wa-etapa]>.menu{left:0!important;right:auto!important;width:min(320px,calc(100vw - 24px))'), 'o menu cabe nos 360 px do celular');
  // a regra do aparencia-wa «só na tela do contato» esconde o botão com !important: a nossa tem mais um atributo (data-dd-wap) e a marca
  assert.ok(/html\[data-dd-wa\]\[data-dd-wap\]\[data-dd-wa-etapa-cel\] \[data-dd-wa-etapa\]/.test(bloco));
});

test('ETAPA no celular JS: só quando a aba «Tarefas» não existe, com conversa, na aparência ligada e fora da tela do contato; a marca e a medida saem ao sair', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  const f = js.slice(js.indexOf('function etapaCelular(chat){'), js.indexOf('function atualizarEtapa(){'));
  assert.ok(f.includes('telaDeCelular() && visualWap()') && f.includes("!document.querySelector('section > div.max-w-sm.fixed')"));
  assert.ok(f.includes("removeAttribute('data-dd-wa-etapa-cel')") && f.includes("removeProperty('--dd-wa-etapa-cel-topo')"), 'sai a marca e a medida');
  const g = js.slice(js.indexOf('function atualizarEtapa(){'), js.indexOf('// ── CONSULTA embaixo do nome'));
  assert.ok(g.includes('if (!ok) cel = etapaCelular(chat); else if (document.documentElement.hasAttribute(\'data-dd-wa-etapa-cel\')) etapaCelular(null);'), 'com a aba «Tarefas» à vista (computador, tela do contato) a faixa do celular sai');
  assert.ok(g.includes('if (!cel && html.style && html.style.setProperty)'), 'as medidas do computador não são escritas no celular');
  assert.ok(js.includes("document.documentElement.removeAttribute('data-dd-wa-etapa-cel');"), 'voltar para «Atual» desfaz');
});

test('CÍRCULOS: o botão «ir para o fim» e a folga do guia — o botão sobe/recua a folga que o guia reserva (não fica em cima do cartão)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  assert.ok(js.includes("var gm = document.documentElement.getAttribute('data-dd-gu')") && js.includes("(gm === 'lado' ? gr : 0)") && !js.includes("(gm === 'doca' ? gr : 0)"), 'no lado o botão recua a folga; na doca a lista já encolheu e o botão acompanha o fim dela');
});

// ───────────── modo WhatsApp + seletor de clínica: o item «Trocar de clínica» aparece no menu enxuto ─────────────
const ENV_WA = { CHATWOOT_MODO_WHATSAPP_CONTAS: '1' };

test('MODO WHATSAPP + SELETOR: com as duas chaves a regra do menu enxuto ganha a exceção do item «Trocar de clínica» (mesma regra, mesma especificidade)', () => {
  const comSeletor = cssDoModoComSeletor(CSS_MODO_WHATSAPP);
  assert.notEqual(comSeletor, CSS_MODO_WHATSAPP, 'a regra foi ACHADA e trocada (se o texto da regra mudar, este teste acusa)');
  assert.equal(comSeletor.split('[data-dd-clinicas-menu]').length - 1, 1, 'uma exceção só');
  assert.equal(comSeletor.replace(':not([data-dd-clinicas-menu])', ''), CSS_MODO_WHATSAPP, 'a única diferença é essa exceção');
  const regra = comSeletor.split('\n').find((l) => l.includes('[data-dd-clinicas-menu]'))!;
  assert.ok(regra.includes(':not(:has(.i-lucide-contact))') && regra.endsWith('{display:none!important}'), 'é a regra que esconde os itens do menu, com as outras exceções');
  const ligado = modoWhatsappJs({ ...ENV_WA, CHATWOOT_SELETOR_CONTA_EMAILS: 'ana@exemplo.test' });
  assert.ok(ligado.includes(':not([data-dd-clinicas-menu])'));
  new Function(ligado);
});

test('MODO WHATSAPP com o seletor DESLIGADO: byte a byte o de sempre (nem a exceção, nem o nome do item)', () => {
  const desligado = modoWhatsappJs(ENV_WA);
  assert.ok(desligado.length > 1000);
  assert.ok(!desligado.includes('dd-clinicas-menu'));
  assert.ok(desligado.includes(JSON.stringify(CSS_MODO_WHATSAPP).slice(0, -1).replace(/</g, '\\u003c')), 'o CSS do modo WhatsApp entra inteiro e sem mudança');
  assert.equal(modoWhatsappJs({ ...ENV_WA, CHATWOOT_SELETOR_CONTA_EMAILS: ' , ; ' }), desligado, 'lista vazia/lixo = desligado');
});

test('MENU.JS com as DUAS chaves ligadas: o seletor e o modo WhatsApp entram, parseia, e o item continua dentro do bloco do seletor', () => {
  process.env.CHATWOOT_MODO_WHATSAPP_CONTAS = '1'; process.env.CHATWOOT_SELETOR_CONTA_EMAILS = 'ana@exemplo.test';
  try {
    const js = montarMenuJs('https://agente.exemplo.test');
    new Function(js);
    assert.ok(js.includes('__ddSeletorConta') && js.includes(':not([data-dd-clinicas-menu])'));
  } finally { delete process.env.CHATWOOT_MODO_WHATSAPP_CONTAS; delete process.env.CHATWOOT_SELETOR_CONTA_EMAILS; }
});
