// Mídia da aparência «WhatsApp Web» (cartão do contato, visor e galeria): funções puras, CSS escopado, o JS gerado sem as construções proibidas no modo,
// e a parte que usa a tela, num DOM de mentira (ordem e total dos anexos, aba escondida, só http(s), Esc, som da galeria, limpeza ao voltar a «Atual»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_MIDIA, LOGICA_MIDIA_JS, GLUE_MIDIA_JS } = await import('./chatwoot-aparencia-midia.js');
const { LOGICA_LOTE3_JS, GLUE_LOTE3_JS } = await import('./chatwoot-aparencia-lote3.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type Anexo = { file_type?: string; extension?: string; data_url?: string; thumb_url?: string; message_id?: number; created_at?: number; sender?: { type?: string; name?: string; contact_type?: string } };
type Msg = { id: number; private?: boolean; message_type?: number; content?: string; created_at?: number };
const L = new Function(`return (function(){${LOGICA_MIDIA_JS}})()`)() as {
  urlHttp(u: unknown): string; extDe(a: Anexo): string; indicesDoCartao(l: Anexo[]): number[]; lerAnexos(c: unknown): { lista: Anexo[]; total: number }; avisoParcial(n: number, t: number): string;
  mesRotulo(ts: number, agora: number): string; diaRotulo(ts: number, agora: number): string; horaDe(ts: number): string; kbTexto(n: number): string; quemDe(a: Anexo): string;
  agrupar(l: unknown[], f: (x: never) => string): Array<{ k: string; ids: number[] }>; linksDe(m: Msg[]): Array<{ url: string; quem: string }>; volta(i: number, n: number): number; rotuloVisor(i: number, n: number): string;
};

test('MÍDIA tipos e cartão: fotos/vídeos e docs primeiro (no máximo 4); só áudio na conversa mostra os áudios; extensão pelo arquivo', () => {
  const img: Anexo = { file_type: 'image' }, vid: Anexo = { file_type: 'video' }, aud: Anexo = { file_type: 'audio' }, pdf: Anexo = { file_type: 'file', data_url: 'https://x/y/laudo.pdf?a=1' };
  assert.deepEqual(L.indicesDoCartao([img, aud, pdf, vid, img, img, img]), [0, 3, 4, 5]);
  assert.deepEqual(L.indicesDoCartao([img, pdf]), [0, 1]); assert.deepEqual(L.indicesDoCartao([aud, aud]), [0, 1]); assert.deepEqual(L.indicesDoCartao([]), []);
  assert.equal(L.extDe(pdf), 'PDF'); assert.equal(L.extDe({ extension: 'docx' }), 'DOCX'); assert.equal(L.extDe({}), 'DOC');
});

test('MÍDIA resposta do Chatwoot: a ordem vem pronta (mais novo primeiro) e o total vem de meta.total_count, nunca do tamanho da página', () => {
  const a = L.lerAnexos({ payload: [{ file_type: 'image' }, { file_type: 'audio' }], meta: { total_count: 250 } });
  assert.equal(a.lista.length, 2); assert.equal(a.total, 250);
  assert.equal(L.lerAnexos({ payload: [{}, {}], meta: { total_count: 1 } }).total, 2, 'total menor que a página não vale');
  assert.equal(L.lerAnexos([{}, {}, {}]).total, 3); assert.equal(L.lerAnexos(null).total, 0); assert.deepEqual(L.lerAnexos({ payload: 'x' }).lista, []);
  assert.equal(L.avisoParcial(100, 250), 'Mostrando as 100 mais recentes de 250.'); assert.equal(L.avisoParcial(3, 3), '');
});

test('MÍDIA só http(s): javascript:, data:, blob: e lixo não passam; os links da conversa vêm do mais novo ao mais antigo, sem pontuação e sem nota privada', () => {
  assert.equal(L.urlHttp('https://a.com/x.png?y=1'), 'https://a.com/x.png?y=1'); assert.equal(L.urlHttp(' HTTP://a.com '), 'HTTP://a.com');
  for (const ruim of ['javascript:alert(1)', 'data:text/html,<script>', 'blob:https://a.com/1', '//a.com/x', 'ftp://a.com', 'https://a.com/"onerror=x', '', null, undefined, 'https://a b']) assert.equal(L.urlHttp(ruim), '', String(ruim));
  const ms: Msg[] = [{ id: 1, message_type: 0, content: 'veja https://a.com/x, e http://b.org.', created_at: 1 }, { id: 2, message_type: 1, content: 'ok https://c.net/y', created_at: 2 }, { id: 3, message_type: 1, private: true, content: 'https://interno.com', created_at: 3 }];
  assert.deepEqual(L.linksDe(ms).map((l) => [l.url, l.quem]), [['https://c.net/y', 'Clínica'], ['http://b.org', 'Paciente'], ['https://a.com/x', 'Paciente']]);
});

test('MÍDIA rótulos: mês, dia, hora, tamanho, remetente, grupos por mês e contador do visor', () => {
  const agora = new Date(2026, 11, 8, 15, 0, 0).getTime();
  const ts = (a: number, m: number, d: number) => new Date(a, m, d, 10, 5).getTime() / 1000;
  assert.equal(L.mesRotulo(ts(2026, 11, 2), agora), 'Este mês'); assert.equal(L.mesRotulo(ts(2026, 9, 20), agora), 'Outubro'); assert.equal(L.mesRotulo(ts(2025, 2, 1), agora), 'Março de 2025');
  assert.equal(L.diaRotulo(ts(2026, 11, 8), agora), 'Hoje'); assert.equal(L.diaRotulo(ts(2026, 11, 7), agora), 'Ontem');
  assert.equal(L.horaDe(ts(2026, 11, 8)), '10:05');
  assert.equal(L.kbTexto(0), ''); assert.equal(L.kbTexto(100), '1 kB'); assert.equal(L.kbTexto(2048), '2 kB'); assert.equal(L.kbTexto(1572864), '1,5 MB');
  assert.equal(L.quemDe({ sender: { type: 'contact' } }), 'Paciente'); assert.equal(L.quemDe({ sender: { name: 'Ana Souza' } }), 'Ana'); assert.equal(L.quemDe({}), 'Clínica');
  assert.deepEqual(L.agrupar(['a', 'a', 'b', 'a'], (x) => String(x)), [{ k: 'a', ids: [0, 1] }, { k: 'b', ids: [2] }, { k: 'a', ids: [3] }]);
  assert.equal(L.volta(-1, 5), 4); assert.equal(L.volta(5, 5), 0); assert.equal(L.volta(2, 0), -1);
  assert.equal(L.rotuloVisor(0, 3), '1 de 3'); assert.equal(L.rotuloVisor(0, 1), '');
});

// separa os seletores pela vírgula de FORA dos parênteses (:is(a,b) é um seletor só)
const topo = (sel: string) => { const out: string[] = []; let n = 0, ini = 0; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (c === '(') n++; else if (c === ')') n--; else if (c === ',' && n === 0) { out.push(sel.slice(ini, i).trim()); ini = i + 1; } } out.push(sel.slice(ini).trim()); return out.filter(Boolean); };

test('MÍDIA CSS: tudo escopado em html[data-dd-wap][data-dd-wa], sem barra invertida e só imagens data: embutidas', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_MIDIA.includes('\\'), 'sem barra invertida (derruba a regra no template literal)');
  assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_MIDIA), 'só imagens data: embutidas');
  const linhas = CSS_MIDIA.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}' && !/^@media[^{]*\{$/.test(l));
  assert.ok(linhas.length > 40, 'o cartão, a galeria e o visor estão aqui');
  for (const l of linhas) {
    const corpoMedia = /^@media[^{]*\{ (.*) \}$/.exec(l);
    const regra = corpoMedia ? corpoMedia[1]! : l;
    for (const bloco of regra.split('}').filter((x) => x.trim())) for (const s of topo(bloco.slice(0, bloco.indexOf('{')))) assert.ok(s.startsWith(P), `fora do escopo: ${s.slice(0, 100)}`);
  }
});

test('MÍDIA JS gerado: entra no modo, só roda com html[data-dd-wap] e não usa o que o modo proíbe (observador, timer, innerHTML, ouvinte novo no documento, escrita no Chatwoot)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__MIDIA__'), 'o marcador foi substituído');
  assert.ok(js.includes('function atualizarMidia()') && js.includes('function limparMidia()') && js.includes('function midiaTeclado(e)'));
  assert.ok(GLUE_MIDIA_JS.includes('if (!visualWap()) { if (mdAtivo) { mdAtivo = false; limparMidia(); } return; }'), 'sem a escolha «WhatsApp Web» desfaz e sai');
  const bloco = js.slice(js.indexOf('var LM = (function(){'), js.indexOf('function garantirEstilo()'));
  assert.ok(bloco.length > 10000, 'o bloco inteiro foi achado');
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'document.addEventListener', 'new Function', '`', '${', '.dispatch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'dispatchEvent']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.ok(!/\bfetch\(/.test(bloco), 'nada de fetch: a única leitura de rede é o GET de anexos pelo axios do próprio Chatwoot');
  assert.deepEqual([...bloco.matchAll(/\bax\.(\w+)\(/g)].map((m) => m[1]), ['get'], 'só leitura (GET /conversations/<id>/attachments)');
  assert.ok(!/\b(ax|axios|api)\.(post|put|patch|delete)\(/.test(bloco) && !/cwApi\('(POST|PUT|PATCH|DELETE)'/.test(bloco), 'nenhuma escrita no Chatwoot');
  assert.ok(!/\.pushState|\.replaceState|location\.(assign|replace|href\s*=)/.test(bloco), 'não navega');
  assert.deepEqual([...bloco.matchAll(/(\w+)\.click\(\)/g)].map((m) => m[1]), ['e', 'b'], 'cliques que um humano faria: Enter/Espaço nos nossos botões (e) e a seta do visor (b)');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});

// ── a parte que usa a tela, num DOM de mentira ──
type Ouvinte = (ev: Evento) => void;
interface Evento { target: El; key?: string; preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void; parou?: boolean; tratado?: boolean }
class El {
  attrs = new Map<string, string>(); filhos: El[] = []; parentNode: El | null = null; style: Record<string, string> = {}; className = ''; type = ''; src = ''; href = ''; alt = ''; controls = false; autoplay = false; isContentEditable = false;
  private _t = ''; ouvintes: Record<string, Ouvinte[]> = {}; pausou = 0; focado = 0;
  constructor(public tagName = 'div') {}
  get tag() { return this.tagName.toLowerCase(); }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.filhos = []; }
  get firstChild(): El | null { return this.filhos[0] ?? null; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); } getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); } removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(e: El) { if (e.parentNode) e.parentNode.removeChild(e); this.filhos.push(e); e.parentNode = this; return e; }
  insertBefore(e: El, ref: El | null) { if (e.parentNode) e.parentNode.removeChild(e); const i = ref ? this.filhos.indexOf(ref) : -1; if (i < 0) this.filhos.push(e); else this.filhos.splice(i, 0, e); e.parentNode = this; return e; }
  removeChild(e: El) { const i = this.filhos.indexOf(e); if (i >= 0) this.filhos.splice(i, 1); e.parentNode = null; return e; }
  get nextSibling(): El | null { const p = this.parentNode; return p ? (p.filhos[p.filhos.indexOf(this) + 1] ?? null) : null; }
  desc(): El[] { return this.filhos.flatMap((f) => [f, ...f.desc()]); }
  pause() { this.pausou++; } focus() { this.focado++; }
  addEventListener(t: string, f: Ouvinte) { (this.ouvintes[t] ??= []).push(f); }
  click() { const ev: Evento = { target: this, preventDefault() {}, stopPropagation() { ev.parou = true; }, stopImmediatePropagation() { ev.parou = true; } }; for (let n: El | null = this; n && !ev.parou; n = n.parentNode) (n.ouvintes.click ?? []).forEach((f) => f(ev)); }
  clique(alvo: El) { const ev: Evento = { target: alvo, preventDefault() {}, stopPropagation() { ev.parou = true; }, stopImmediatePropagation() { ev.parou = true; } }; for (let n: El | null = alvo; n && !ev.parou; n = n.parentNode) (n.ouvintes.click ?? []).forEach((f) => f(ev)); }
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

const atraso = () => new Promise((r) => setImmediate(r));
function cena(opts: { anexos?: unknown; msgs?: unknown[]; hidden?: boolean; comContato?: boolean; semAxios?: boolean } = {}) {
  const raiz = el('div');
  const secao = el('section'); const painel = el('div', 'max-w-sm fixed'); const cab = el('div', '', { 'channel-type': 'Channel::Api' }); painel.appendChild(cab); secao.appendChild(painel);
  if (opts.comContato !== false) raiz.appendChild(secao);
  const gets: string[] = [], audios: Array<{ src: string; pausou: number; tocou: number }> = [];
  class Audio { src: string; pausou = 0; tocou = 0; ev: Record<string, Ouvinte[]> = {}; constructor(s: string) { this.src = s; audios.push(this as never); } play() { this.tocou++; return Promise.resolve(); } pause() { this.pausou++; } addEventListener(t: string, f: Ouvinte) { (this.ev[t] ??= []).push(f); } }
  const document = { hidden: !!opts.hidden, body: el('body'), documentElement: el('html'), activeElement: null as El | null, querySelector: (s: string) => raiz.querySelector(s), querySelectorAll: (s: string) => raiz.querySelectorAll(s), createElement: (t: string) => new El(t), createTextNode: (t: string) => { const e = new El('#text'); e.textContent = t; return e; } };
  raiz.appendChild(document.body);
  const ctx: Record<string, unknown> = {
    document, location: { pathname: '/app/accounts/1/conversations/5' }, Date, Number, String, Object, Array, Math, RegExp, Promise, Audio, isFinite,
    window: { axios: opts.semAxios ? undefined : { get: (u: string) => { gets.push(u); return Promise.resolve({ data: opts.anexos }); } } },
    LIGADO: true, CHAT: { id: 5, messages: opts.msgs ?? [] },
  };
  vm.createContext(ctx);
  vm.runInContext(`function visualWap(){ return LIGADO; } function loja(){ return { getters: { getSelectedChat: CHAT } }; } function conversa(){ return CHAT; }
    var L3 = (function(){${LOGICA_LOTE3_JS}})();${GLUE_LOTE3_JS}
    var LM = (function(){${LOGICA_MIDIA_JS}})();${GLUE_MIDIA_JS}`, ctx);
  const passar = () => vm.runInContext('atualizarMidia()', ctx);
  const ler = <T>(c: string) => vm.runInContext(c, ctx) as T;
  const cartao = () => raiz.querySelector('[data-wap-midia]'), visor = () => raiz.querySelector('[data-wap-visor]'), galeria = () => raiz.querySelector('[data-wap-galeria]');
  const tecla = (key: string, alvo?: El) => { const ev: Evento = { target: alvo ?? document.body, key, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { ev.tratado = true; } } as Evento; const r = vm.runInContext('midiaTeclado', ctx) as (e: Evento) => boolean; return { r: r(ev), ev }; };
  return { ctx, raiz, document, painel, gets, audios, passar, ler, cartao, visor, galeria, tecla, async carregar() { passar(); await atraso(); await atraso(); passar(); } };
}
const img = (id: number, url = 'https://x.test/a.jpg', extra: Anexo = {}): Anexo => ({ file_type: 'image', data_url: url, thumb_url: url, message_id: id, created_at: 1765200000 - id, ...extra });

test('MÍDIA DOM — anexos: a ordem do Chatwoot (mais novo primeiro) não é invertida e o número do cartão é o meta.total_count', async () => {
  const c = cena({ anexos: { payload: [img(30), img(20), img(10)], meta: { total_count: 250 } } });
  await c.carregar();
  assert.equal(c.gets.length, 1); assert.ok(c.gets[0]!.endsWith('/api/v1/accounts/1/conversations/5/attachments'));
  const card = c.cartao()!; assert.ok(card);
  assert.equal(card.querySelector('b')!.textContent, '250 ›', 'o total do Chatwoot, não as 3 da página');
  assert.deepEqual(card.querySelectorAll('a').map((a) => a.getAttribute('data-i')), ['0', '1', '2'], 'índices na ordem recebida');
  assert.equal(card.querySelectorAll('a')[0]!.style.backgroundImage, 'url("https://x.test/a.jpg")');
  // a galeria avisa que mostra só as mais recentes
  card.clique(card.querySelector('b')!);
  assert.match(c.galeria()!.textContent, /Mostrando as 3 mais recentes de 250\./);
});

test('MÍDIA DOM — o GET de anexos só sai com a aba visível e a tela do contato aberta; atualiza a cada 60 s, nunca com a aba escondida', async () => {
  const escondida = cena({ hidden: true, anexos: { payload: [img(1)] } });
  escondida.passar(); escondida.passar(); await atraso();
  assert.equal(escondida.gets.length, 0, 'aba escondida: nada é pedido');
  const semContato = cena({ comContato: false, anexos: { payload: [img(1)] } });
  semContato.passar(); await atraso();
  assert.equal(semContato.gets.length, 0, 'tela do contato fechada: nada é pedido');
  const c = cena({ anexos: { payload: [img(1)] } });
  await c.carregar(); assert.equal(c.gets.length, 1);
  c.passar(); c.passar(); assert.equal(c.gets.length, 1, 'dentro dos 60 s não pede de novo');
  c.ler('md.em[5] = Date.now() - 61000');
  c.document.hidden = true; c.passar(); assert.equal(c.gets.length, 1, 'passou dos 60 s mas a aba está escondida');
  c.document.hidden = false; c.passar(); assert.equal(c.gets.length, 2, 'aba visível de novo: atualiza');
});

test('MÍDIA DOM — só http(s) vira imagem, vídeo, áudio, download e link: javascript:, data: e blob: nunca chegam ao navegador', async () => {
  const ruim = (id: number, tipo: string, url: string): Anexo => ({ file_type: tipo, data_url: url, thumb_url: url, message_id: id, created_at: 1765200000 });
  const c = cena({ anexos: { payload: [img(1, 'https://x.test/ok.jpg'), ruim(2, 'image', 'javascript:alert(1)'), ruim(3, 'video', 'data:text/html,x'), ruim(4, 'audio', 'blob:https://x/1'), ruim(5, 'file', 'javascript:alert(2)')] },
    msgs: [{ id: 9, message_type: 0, content: 'veja javascript:alert(1) e https://ok.test/p', created_at: 1765200000 }] });
  await c.carregar();
  const tiles = c.cartao()!.querySelectorAll('a');
  assert.equal(tiles[1]!.style.backgroundImage, undefined, 'miniatura de javascript: fica sem imagem');
  const abrir = (i: number) => { c.cartao()!.clique(c.cartao()!.querySelectorAll('a')[i]!); return c.visor()!; };
  const ok = abrir(0); assert.equal(ok.querySelector('img')!.src, 'https://x.test/ok.jpg'); assert.equal(ok.querySelector('a')!.href, 'https://x.test/ok.jpg', 'baixar');
  for (const i of [1, 2, 3, 4]) { const v = abrir(i); assert.equal(v.querySelector('img'), null); assert.equal(v.querySelector('video'), null); assert.equal(v.querySelector('audio'), null); assert.match(v.querySelector('.c')!.textContent, /Arquivo indisponível/); assert.equal(v.querySelector('a')!.hasAttribute('href') || !!v.querySelector('a')!.href, false, 'sem baixar'); }
  // os links da galeria
  c.cartao()!.clique(c.cartao()!.querySelector('b')!);
  const g = c.galeria()!; g.clique(g.querySelector('[data-aba=l]')!);
  assert.deepEqual(g.querySelectorAll('a.li').map((a) => a.href), ['https://ok.test/p']);
});

test('MÍDIA DOM — Esc: o visor fecha primeiro; a galeria só fecha se o foco está nela ou solto; com o foco em outro campo o Esc segue para o Chatwoot', async () => {
  const c = cena({ anexos: { payload: [img(2), img(1)] } });
  await c.carregar();
  const card = c.cartao()!; card.clique(card.querySelector('b')!); assert.ok(c.galeria());
  const campo = el('textarea'); campo.isContentEditable = false; c.raiz.appendChild(campo);
  const fora = c.tecla('Escape', campo); assert.equal(fora.r, false, 'foco no campo de escrever: o Esc não é engolido'); assert.ok(c.galeria());
  const dentro = c.tecla('Escape', c.galeria()!.querySelector('.corpo')!); assert.equal(dentro.r, true); assert.equal(dentro.ev.tratado, true); assert.equal(c.galeria(), null);
  card.clique(card.querySelector('b')!); const solto = c.tecla('Escape'); assert.equal(solto.r, true, 'foco solto na página: fecha'); assert.equal(c.galeria(), null);
  // visor: janela por cima de tudo, Esc sempre fecha; as setas passam as fotos, menos dentro de um campo
  card.clique(card.querySelectorAll('a')[0]!); assert.ok(c.visor());
  assert.equal(c.tecla('ArrowRight', campo).r, false, 'seta dentro de um campo não passa a foto');
  assert.equal(c.tecla('ArrowRight').r, true); assert.match(c.visor()!.querySelector('.n')!.textContent, /2 de 2/);
  assert.equal(c.tecla('Escape', campo).r, true); assert.equal(c.visor(), null);
  assert.equal(c.tecla('Escape').r, false, 'nada aberto: o Esc é do Chatwoot');
  c.ctx.LIGADO = false; card.clique(card.querySelectorAll('a')[0]!); assert.equal(c.tecla('Escape').r, false, 'em «Atual» a função nem trata a tecla');
});

test('MÍDIA DOM — o som da galeria pára ao fechar, ao trocar de aba, ao abrir o visor e quando a galeria some por outro motivo; só toca http(s)', async () => {
  const aud = (id: number, url: string): Anexo => ({ file_type: 'audio', data_url: url, message_id: id, created_at: 1765200000 });
  const c = cena({ anexos: { payload: [aud(3, 'https://x.test/3.ogg'), aud(2, 'javascript:alert(1)'), aud(1, 'https://x.test/1.ogg'), img(9)] } });
  await c.carregar();
  const abrir = () => { c.cartao()!.clique(c.cartao()!.querySelector('b')!); const g = c.galeria()!; g.clique(g.querySelector('[data-aba=a]')!); return g; };
  let g = abrir(); const tocar = (i: number) => { const bs = g.querySelectorAll('[data-toca]'); g.clique(bs[i]!); return bs[i]!; };
  tocar(0); assert.equal(c.audios.length, 1); assert.equal(c.audios[0]!.src, 'https://x.test/3.ogg'); assert.equal(c.audios[0]!.tocou, 1);
  tocar(1); assert.equal(c.audios.length, 1, 'javascript: não vira Audio'); assert.equal(c.audios[0]!.pausou, 1, 'começar outro pára o que tocava');
  const b3 = tocar(2); assert.equal(c.audios.length, 2); assert.ok(b3.hasAttribute('data-tocando'));
  g.clique(g.querySelector('[data-aba=d]')!); assert.equal(c.audios[1]!.pausou, 1, 'trocar de aba pára o som'); assert.equal(b3.hasAttribute('data-tocando'), false);
  g.clique(g.querySelector('[data-aba=a]')!); tocar(0); assert.equal(c.audios.length, 3);
  c.tecla('Escape'); assert.equal(c.galeria(), null); assert.equal(c.audios[2]!.pausou, 1, 'fechar a galeria pára o som');
  g = abrir(); tocar(0); assert.equal(c.audios.length, 4);
  g.parentNode!.removeChild(g); c.passar(); assert.equal(c.audios[3]!.pausou, 1, 'a galeria saiu da tela por fora: o som pára no próximo passe');
});

test('MÍDIA DOM — a transcrição na galeria é a do casamento do lote 3 (por id, fora de ordem e sem trocar o texto de um áudio por outro)', async () => {
  const aud = (id: number): Anexo => ({ file_type: 'audio', data_url: `https://x.test/${id}.ogg`, message_id: id, created_at: 1765200000, sender: { type: 'contact' } });
  const audM = (id: number) => ({ id, message_type: 0, attachments: [{ file_type: 'audio' }], content: '' });
  const nota = (id: number, t: string, de?: number) => ({ id, message_type: 1, private: true, content: `🎙️ Transcrição do áudio:\n«${t}»`, ...(de ? { content_attributes: { dd_transcricao_de: de } } : {}) });
  const c = cena({ anexos: { payload: [aud(2), aud(1)] }, msgs: [audM(1), audM(2), nota(3, 'do segundo às 14:30', 2), nota(4, 'do primeiro', 1)] });
  await c.carregar(); c.cartao()!.clique(c.cartao()!.querySelector('b')!); const g = c.galeria()!; g.clique(g.querySelector('[data-aba=a]')!);
  assert.deepEqual(g.querySelectorAll('i').map((i) => i.textContent), ['"do segundo às 14:30"', '"do primeiro"']);
  // sem id e dois áudios esperando: na dúvida, nenhum recebe texto
  const d = cena({ anexos: { payload: [aud(2), aud(1)] }, msgs: [audM(1), audM(2), nota(3, 'a'), nota(4, 'b')] });
  await d.carregar(); d.cartao()!.clique(d.cartao()!.querySelector('b')!); const g2 = d.galeria()!; g2.clique(g2.querySelector('[data-aba=a]')!);
  assert.equal(g2.querySelectorAll('i').length, 0);
});

test('MÍDIA DOM — voltar a «Atual» (ou trocar de conversa) tira o cartão, o visor e a galeria', async () => {
  const c = cena({ anexos: { payload: [img(2), img(1)] } });
  await c.carregar();
  const card = c.cartao()!; card.clique(card.querySelector('b')!); card.clique(card.querySelectorAll('a')[0]!);
  assert.ok(c.visor() && c.galeria());
  c.ctx.LIGADO = false; c.passar();
  assert.equal(c.cartao(), null); assert.equal(c.visor(), null); assert.equal(c.galeria(), null);
  // trocar de conversa fecha a galeria e o visor
  c.ctx.LIGADO = true; await c.carregar(); const k = c.cartao()!; k.clique(k.querySelector('b')!); assert.ok(c.galeria());
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/6'; c.passar();
  assert.equal(c.galeria(), null); assert.equal(c.cartao(), null, 'o cartão da conversa antiga sai');
});

test('MÍDIA no modo: «Atual» limpa também a mídia (limparAparencia) e o teclado dela vem antes do resto', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  const la = js.slice(js.indexOf('function limparAparencia(){'), js.indexOf('// o item «Aparência» do menu do perfil'));
  assert.ok(la.includes('limparMidia()'), 'voltar a «Atual» pela chave limpa a mídia na hora');
  const te = js.slice(js.indexOf('function tecladoEnxuto(e){'));
  assert.ok(te.indexOf('midiaTeclado(e)') > 0 && te.indexOf('midiaTeclado(e)') < te.indexOf("e.key === 'Escape' && popNaoSaiu"), 'visor e galeria tratam o Esc antes do resto');
  const ps = js.slice(js.indexOf('function passar(){'));
  assert.ok(ps.includes('atualizarMidia()') && ps.includes('limparMidia()'), 'o laço liga e desfaz');
});
