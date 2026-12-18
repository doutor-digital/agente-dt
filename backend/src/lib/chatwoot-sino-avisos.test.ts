/**
 * O sino no menu.js: desligado (byte a byte igual) sem a chave, JS que só lê a tela e só grava o «lido» da própria pessoa, CSS escopado, e o comportamento num navegador de mentira:
 * ícone + bolinha, painel e filtros, aviso novo urgente (canto, som, aviso do navegador só com a aba fora de vista), clique que abre a conversa pelo roteador, «marcar tudo» e 404.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { sinoAvisosJs, CSS_SINO_AVISOS } = await import('./chatwoot-sino-avisos.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');

const ENV = { CRM_AVISOS_CONTAS: '1,2' } as NodeJS.ProcessEnv;
const AGENTE = 'https://agente.exemplo.test';
// o menu.js entrega a origem JÁ em JSON (como aos outros blocos)
const JS = sinoAvisosJs(JSON.stringify(AGENTE), ENV);

test('sem CRM_AVISOS_CONTAS o bloco é vazio e o menu.js sai igual ao de antes; com a chave ele entra independente (try/catch) e o arquivo parseia', () => {
  assert.equal(sinoAvisosJs(JSON.stringify(AGENTE), {} as NodeJS.ProcessEnv), '');
  assert.equal(sinoAvisosJs(JSON.stringify(AGENTE), { CRM_AVISOS_CONTAS: 'x,0' } as NodeJS.ProcessEnv), '');
  const salvo = process.env.CRM_AVISOS_CONTAS;
  try {
    delete process.env.CRM_AVISOS_CONTAS;
    const sem = montarMenuJs(AGENTE);
    process.env.CRM_AVISOS_CONTAS = '1,2';
    const com = montarMenuJs(AGENTE);
    assert.ok(!sem.includes('__sinoDD') && com.includes('__sinoDD'));
    assert.ok(com.includes(';try{\n(function(){var s=document.createElement(\'style\');s.setAttribute(\'data-dd-sino-estilo\''), 'entra como bloco próprio');
    assert.doesNotThrow(() => new Function(com));
    assert.doesNotThrow(() => new Function(sem));
    assert.equal(com.replace(com.slice(com.indexOf(';try{\n(function(){var s=document.createElement(\'style\');s.setAttribute(\'data-dd-sino-estilo\''), com.indexOf('}catch(e){}\n', com.indexOf('__sinoDD')) + '}catch(e){}\n'.length), ''), sem, 'tirando o bloco, o resto é byte a byte o de antes');
  } finally {
    if (salvo === undefined) delete process.env.CRM_AVISOS_CONTAS; else process.env.CRM_AVISOS_CONTAS = salvo;
  }
});

test('JS: só LÊ a tela; uma rede só (o NOSSO servidor, 1 GET e 1 POST de «lido»); sem innerHTML, eval, crase; nada do Chatwoot é escrito', () => {
  for (const proibido of ['innerHTML', 'insertAdjacentHTML', 'outerHTML', 'eval(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'MutationObserver', 'cwApi', '/api/v1/', 'dispatch(', 'execCommand', 'location.href', 'location.reload', 'location.assign', '`', '${'])
    assert.ok(!JS.includes(proibido), proibido);
  assert.equal((JS.match(/fetch\(/g) ?? []).length, 1, 'um único ponto de rede');
  assert.ok(JS.includes("AGENTE + caminho + '?conta=' + c"));
  assert.deepEqual([...JS.matchAll(/pedir\('(GET|POST)', '([^']+)'/g)].map((m) => `${m[1]} ${m[2]}`).sort(), ['GET /api/public/avisos', 'POST /api/public/avisos/lido', 'POST /api/public/avisos/lido']);
  assert.ok(JS.includes('.push(') && JS.includes('$router'), 'a conversa abre pelo roteador do Vue');
  assert.ok(JS.includes('Notification.requestPermission') && (JS.match(/requestPermission/g) ?? []).length === 1, 'a permissão só é pedida num clique (data-sn-notificar)');
  assert.ok(JS.indexOf('requestPermission') > JS.indexOf("closest('[data-sn-notificar]')"));
});

test('CSS: tudo sob html[data-dd-sino] (só existe com o bloco ligado), claro e escuro, painel e aviso cabem no celular', () => {
  for (const l of CSS_SINO_AVISOS.split('\n').filter((x) => x && !x.startsWith('@media') && x !== '}')) assert.ok(l.startsWith('html[data-dd-sino]'), l.slice(0, 70));
  assert.ok(CSS_SINO_AVISOS.includes('body.dark') && CSS_SINO_AVISOS.includes('[data-wap-escuro] body'));
  assert.ok(CSS_SINO_AVISOS.includes('width:min(400px,calc(100vw - 80px))') && CSS_SINO_AVISOS.includes('@media (max-width:767px)'));
  assert.ok(CSS_SINO_AVISOS.includes('background:var(--dd-wa-lista,#fff)'), 'cor do tema, não branco fixo');
});

// ── o navegador de mentira ────────────────────────────────────────────────────────────────────────────────────────────────
type Ev = Record<string, unknown>;
class El {
  filhos: El[] = []; atrs: Record<string, string> = {}; pai: El | null = null; className = ''; hidden = false; type = ''; style: Record<string, string> = {}; ouv: Record<string, Array<(e: Ev) => void>> = {};
  scrollTop = 0; private _t = ''; constructor(public tag: string) {}
  get parentNode() { return this.pai; }
  get firstChild() { return this.filhos[0] ?? null; }
  get lastElementChild() { return this.filhos[this.filhos.length - 1] ?? null; }
  get textContent(): string { return this.filhos.length ? this.filhos.map((f) => f.textContent).join('') : this._t; }
  set textContent(v: string) { this._t = v; this.filhos = []; }
  setAttribute(k: string, v: string) { this.atrs[k] = String(v); }
  getAttribute(k: string) { return k in this.atrs ? this.atrs[k]! : null; }
  hasAttribute(k: string) { return k in this.atrs; }
  removeAttribute(k: string) { delete this.atrs[k]; }
  appendChild(f: El) { f.pai?.removeChild(f); f.pai = this; this.filhos.push(f); return f; }
  removeChild(f: El) { this.filhos = this.filhos.filter((x) => x !== f); f.pai = null; return f; }
  contains(o: unknown): boolean { return o === this || this.filhos.some((f) => f.contains(o)); }
  get classList() { const s = this; return { add: (c: string) => { s.className = [...new Set([...s.className.split(' ').filter(Boolean), c])].join(' '); }, remove: (c: string) => { s.className = s.className.split(' ').filter((x) => x && x !== c).join(' '); } }; }
  addEventListener(t: string, f: (e: Ev) => void) { (this.ouv[t] ??= []).push(f); }
  casa(sel: string): boolean { const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel); if (!m) return false; const v = this.atrs[m[1]!]; return v !== undefined && (m[2] === undefined || v === m[2]); }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.pai) if (n.casa(sel)) return n; return null; }
  todos(): El[] { return [this, ...this.filhos.flatMap((f) => f.todos())]; }
  querySelector(sel: string): El | null { return this.todos().slice(1).find((e) => e.casa(sel) || (sel === '.lista' && e.className === 'lista')) ?? null; }
  querySelectorAll(sel: string): El[] { return this.todos().slice(1).filter((e) => e.casa(sel)); }
  getBoundingClientRect() { return { left: 0, top: this.tag === 'section' ? 846 : 0, right: 64, width: 64, height: 53 }; }
  /** dispara no alvo e sobe pelos pais (como o navegador) */
  clicar(extra: Ev = {}) { const ev: Ev = { target: this, key: undefined, preventDefault() {}, stopPropagation() {}, ...extra }; for (let n: El | null = this; n; n = n.pai) (n.ouv.click ?? []).forEach((f) => f(ev)); }
  teclar(key: string) { const ev: Ev = { target: this, key, preventDefault() {}, stopPropagation() {} }; for (let n: El | null = this; n; n = n.pai) (n.ouv.keydown ?? []).forEach((f) => f(ev)); }
  texto(): string { return this.textContent; }
}
const SESSAO = encodeURIComponent(JSON.stringify({ 'access-token': 'tk', client: 'cl', uid: 'ana@x.test' }));

function aviso(id: string, extra: Record<string, unknown> = {}) {
  return { id, tipo: 'esperando', grupo: 'pacientes', urgente: true, titulo: 'Paciente esperando resposta', texto: 'Escreveu e ninguém respondeu ainda.', contato: 'Ana', conversa: 31, conta: 1, ocorridoEm: new Date(Date.now() - 18 * 60_000).toISOString(), criadoEm: new Date().toISOString(), lido: false, ...extra };
}

function cena(o: { conta?: number; wa?: boolean; permissao?: string; escondida?: boolean; avisos?: unknown[]; status?: number; largura?: number; rotas?: boolean } = {}) {
  const html = new El('html'), body = new El('body'), head = new El('head');
  if (o.wa !== false) html.setAttribute('data-dd-wa', '1');
  const doc = {
    documentElement: html, body, head, hidden: !!o.escondida, cookie: 'cw_d_session_info=' + SESSAO,
    createElement: (t: string) => new El(t), createElementNS: (_n: string, t: string) => new El(t), createTextNode: (t: string) => { const e = new El('#text'); e.textContent = t; return e; },
    querySelector: (s: string) => (s === 'aside' ? aside : null), querySelectorAll: (s: string) => body.querySelectorAll(s), getElementById: (id: string) => (id === 'app' && o.rotas !== false ? { __vue_app__: { config: { globalProperties: { $router: { push: (c: string) => void rotas.push(c) } } } } } : null),
    addEventListener: (t: string, f: (e: Ev) => void) => void (docOuv[t] ??= []).push(f), removeEventListener: (t: string, f: (e: Ev) => void) => void (docOuv[t] = (docOuv[t] ?? []).filter((x) => x !== f)),
  };
  const aside = new El('aside'); aside.appendChild(new El('section'));
  const docOuv: Record<string, Array<(e: Ev) => void>> = {};
  const rotas: string[] = [], pedidos: Array<{ url: string; metodo: string; corpo: unknown; h: Record<string, string> }> = [], timers: Array<{ f: () => void; ms: number; vivo: boolean; intervalo: boolean }> = [], notificacoes: Array<{ titulo: string; opts: any }> = [];
  let resposta = { avisos: o.avisos ?? [], naoLidos: ((o.avisos ?? []) as Array<{ lido: boolean }>).filter((a) => !a.lido).length, papel: 'atendente' };
  let status = o.status ?? 200; let bipes = 0;
  const janela: Record<string, any> = {
    innerWidth: o.largura ?? 1440, innerHeight: 900, matchMedia: (q: string) => ({ matches: q.includes('768') ? (o.largura ?? 1440) >= 768 : false }),
    addEventListener: () => {}, requestAnimationFrame: (f: () => void) => { f(); return 1; },
    AudioContext: function () { bipes++; return { currentTime: 0, createOscillator: () => ({ frequency: {}, connect() {}, start() {}, stop() {}, set onended(_f: unknown) {} }), createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }), destination: {}, close() {} }; },
  };
  janela.top = janela;
  const Notif: any = function (titulo: string, opts: unknown) { notificacoes.push({ titulo, opts }); return { close() {}, set onclick(_f: unknown) {} }; };
  Notif.permission = o.permissao ?? 'default'; Notif.requestPermission = () => { Notif.permission = 'granted'; return Promise.resolve('granted'); };
  const ctx: Record<string, any> = {
    window: janela, document: doc, Notification: Notif, localStorage: { getItem: () => null, setItem() {} }, location: { pathname: `/app/accounts/${o.conta ?? 1}/conversations/5` }, Date, Promise, encodeURIComponent, decodeURIComponent, JSON, Math, Array, String, Number, isNaN, Object,
    setInterval: (f: () => void, ms: number) => { timers.push({ f, ms, vivo: true, intervalo: true }); return timers.length; }, clearInterval: (id: number) => { if (timers[id - 1]) timers[id - 1]!.vivo = false; },
    setTimeout: (f: () => void, ms: number) => { timers.push({ f, ms, vivo: true, intervalo: false }); return timers.length; }, clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1]!.vivo = false; },
    fetch: (url: string, init: { method: string; body?: string; headers: Record<string, string> }) => { pedidos.push({ url, metodo: init.method, corpo: init.body ? JSON.parse(init.body) : null, h: { ...init.headers } }); return Promise.resolve({ status, json: () => Promise.resolve(status === 200 ? resposta : { error: 'desligado' }) }); },
  };
  vm.createContext(ctx); vm.runInContext(JS, ctx);
  const tick = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  const passada = () => timers.filter((t) => t.vivo && t.intervalo && t.ms === 1000).forEach((t) => t.f());
  const consulta = async () => { timers.filter((t) => t.vivo && t.intervalo && t.ms === 30000).forEach((t) => t.f()); await tick(); };
  return { html, body, ctx, rotas, pedidos, timers, notificacoes, docOuv, passada, tick, consulta, set resposta(v: typeof resposta) { resposta = v; }, set status(v: number) { status = v; }, get bipes() { return bipes; }, janela, Notif };
}
const sino = (c: ReturnType<typeof cena>) => c.body.querySelector('[data-dd-sino-item]');
const painel = (c: ReturnType<typeof cena>) => c.body.querySelector('[data-dd-sino-painel]')!;

test('liga só no modo WhatsApp de conta da lista: ícone cinza acima da foto (no trilho), painel escondido, 1ª consulta com o login da própria pessoa e SEM aviso no canto (não berra no recarregar)', async () => {
  const c = cena({ avisos: [aviso('a1'), aviso('a2', { lido: true })] }); await c.tick();
  const s = sino(c)!; assert.ok(s, 'o ícone entrou'); assert.equal(c.html.getAttribute('data-dd-sino'), '1');
  assert.equal(s.getAttribute('aria-label'), 'Avisos: 1 não lido'); assert.equal(s.querySelector('[data-dd-sino-bolinha]')!.textContent, '1');
  assert.equal(painel(c).hidden, true);
  assert.equal(c.pedidos.length, 1); assert.equal(c.pedidos[0]!.url, `${AGENTE}/api/public/avisos?conta=1`); assert.equal(c.pedidos[0]!.metodo, 'GET');
  assert.deepEqual(JSON.parse(JSON.stringify(c.pedidos[0]!.h)), { 'X-CW-Token': 'tk', 'X-CW-Client': 'cl', 'X-CW-Uid': 'ana@x.test' });
  assert.equal(c.body.querySelector('[data-dd-sino-toast]'), null, 'a 1ª consulta não faz toast');
  assert.equal(c.bipes, 0); assert.equal(c.notificacoes.length, 0);
  assert.equal(s.style.top, '806px', 'logo acima da foto (a última seção do trilho)');
  for (const fora of [cena({ conta: 5 }), cena({ wa: false })]) { await fora.tick(); assert.equal(sino(fora), null); assert.equal(fora.pedidos.length, 0); }
});

test('painel: abre pelo ícone, 5 filtros, aviso com nome e texto como TEXTO (nunca HTML), «Precisa de você agora» no topo, «Esperando há N min» vem do início da espera', async () => {
  const c = cena({ avisos: [aviso('a1', { contato: '<img src=x onerror=alert(1)>' }), aviso('a2', { tipo: 'retomar_hoje', grupo: 'agenda', urgente: false, titulo: 'Retomar hoje', texto: 'Marcada para hoje.', contato: 'Bia' }), aviso('a3', { tipo: 'nao_enviada', titulo: 'Mensagem não enviada', texto: 'A Meta, dona do WhatsApp, colocou este paciente num pequeno grupo de teste.', conversa: 3106, lido: true })] });
  await c.tick(); sino(c)!.clicar(); const p = painel(c);
  assert.equal(p.hidden, false); assert.equal(p.getAttribute('role'), 'dialog');
  const t = p.textContent;
  for (const k of ['Avisos', 'Marcar tudo como lido', 'Tudo', 'Não lidos', 'Pacientes', 'Agenda', 'Sistema', 'Precisa de você agora', 'Paciente esperando há 18 min', 'Retomar hoje', 'Avisos somem depois de 7 dias.', 'Ativar avisos do navegador', 'Som: ligado']) assert.ok(t.includes(k), k);
  assert.ok(t.includes('<img src=x onerror=alert(1)>') && !p.todos().some((e) => e.tag === 'img'), 'aparece como texto e nunca vira elemento');
  assert.ok(t.indexOf('Precisa de você agora') < t.indexOf('Hoje'));
  const filtro = (nome: string) => p.todos().find((e) => e.getAttribute('data-sn-filtro') === nome)!;
  filtro('Agenda').clicar(); assert.deepEqual(painel(c).querySelectorAll('[data-sn-aviso]').map((e) => e.getAttribute('data-sn-aviso')), ['a2']);
  filtro('Não lidos').clicar(); assert.deepEqual(painel(c).querySelectorAll('[data-sn-aviso]').map((e) => e.getAttribute('data-sn-aviso')), ['a1', 'a2']);
  filtro('Sistema').clicar(); assert.ok(painel(c).textContent.includes('Nenhum aviso aqui. Tudo em dia!'));
  assert.equal(filtro('Sistema').getAttribute('aria-pressed'), 'true');
  filtro('Tudo').clicar();
  c.resposta = { avisos: [aviso('h1', { ocorridoEm: new Date(Date.now() - 26 * 3_600_000).toISOString() }), aviso('h2', { ocorridoEm: new Date(Date.now() - 3 * 3_600_000).toISOString() })], naoLidos: 2, papel: 'atendente' }; await c.consulta();
  assert.ok(painel(c).textContent.includes('Paciente esperando há 1 d') && painel(c).textContent.includes('Paciente esperando há 3 h'), 'horas e dias, não «1560 min»');
});

test('clique no aviso: marca lido (só o id dele), abre a conversa PELO ROTEADOR do Vue (nunca recarrega) e fecha o painel; teclado (Enter) faz o mesmo', async () => {
  const c = cena({ avisos: [aviso('a1', { conversa: 3106, conta: 1 })] }); await c.tick(); sino(c)!.clicar();
  const av = painel(c).querySelector('[data-sn-aviso]')!; av.clicar(); await c.tick();
  assert.deepEqual(c.rotas, ['/app/accounts/1/conversations/3106']); assert.equal(painel(c).hidden, true);
  const post = c.pedidos.find((p) => p.metodo === 'POST')!; assert.equal(post.url, `${AGENTE}/api/public/avisos/lido?conta=1`); assert.deepEqual(post.corpo, { ids: ['a1'] });
  assert.equal(sino(c)!.querySelector('[data-dd-sino-bolinha]'), null, 'a bolinha some na hora (otimista)');
  sino(c)!.clicar(); painel(c).querySelector('[data-sn-aviso]')!.teclar('Enter'); assert.equal(c.rotas.length, 2);
  const sem = cena({ avisos: [aviso('b1')], rotas: false }); await sem.tick(); sino(sem)!.clicar(); painel(sem).querySelector('[data-sn-aviso]')!.clicar();
  assert.deepEqual(sem.rotas, [], 'sem roteador não faz nada (e nunca troca o endereço da página)');
});

test('«Marcar tudo como lido»: um POST {tudo:true}, zera a bolinha e o ponto verde; Esc e clique fora fecham', async () => {
  const c = cena({ avisos: [aviso('a1'), aviso('a2')] }); await c.tick(); sino(c)!.clicar();
  painel(c).querySelector('[data-sn-tudo]')!.clicar();
  assert.deepEqual(c.pedidos.filter((p) => p.metodo === 'POST').map((p) => p.corpo), [{ tudo: true }]);
  assert.equal(sino(c)!.querySelector('[data-dd-sino-bolinha]'), null); assert.ok(painel(c).querySelectorAll('.ponto').length === 0 && !painel(c).textContent.includes('undefined'));
  const esc = (c.docOuv.keydown ?? []); esc.forEach((f) => f({ key: 'Escape' })); assert.equal(painel(c).hidden, true);
  sino(c)!.clicar(); assert.equal(painel(c).hidden, false);
  (c.docOuv.mousedown ?? []).forEach((f) => f({ target: new El('div') })); assert.equal(painel(c).hidden, true, 'clique fora');
  sino(c)!.clicar(); (c.docOuv.mousedown ?? []).forEach((f) => f({ target: sino(c)! })); assert.equal(painel(c).hidden, false, 'clique no próprio ícone não fecha antes do clique dele');
});

test('AVISO NOVO urgente (depois da 1ª leitura): aviso no canto por 6 s, som curto e, com a aba FORA de vista e a permissão já dada, o aviso do navegador; não urgente e já lido não avisam', async () => {
  const c = cena({ avisos: [aviso('a1')], permissao: 'granted', escondida: true }); await c.tick();
  c.resposta = { avisos: [aviso('n1', { titulo: 'Mensagem não enviada', tipo: 'nao_enviada', texto: 'A Meta recusou.' }), aviso('n2', { urgente: false, tipo: 'lead_anuncio' }), aviso('n3', { lido: true }), aviso('a1')], naoLidos: 3, papel: 'atendente' };
  await c.consulta();
  const t = c.body.querySelector('[data-dd-sino-toast]')!; assert.ok(t, 'toast'); assert.ok(t.textContent.includes('Mensagem não enviada') && t.textContent.includes('Ana · A Meta recusou.'));
  assert.equal(c.bipes, 1, 'um som');
  assert.deepEqual(c.notificacoes.map((n) => n.titulo), ['Mensagem não enviada'], 'só o urgente novo, e só porque a aba está escondida');
  const rem = c.timers.filter((x) => x.vivo && !x.intervalo && x.ms === 6000); assert.equal(rem.length, 1, 'some em 6 s'); rem[0]!.f();
  await c.consulta(); assert.equal(c.bipes, 1, 'a mesma lista na consulta seguinte não repete');
  // vários de uma vez: um toast só e um som só
  c.resposta = { avisos: [aviso('m1'), aviso('m2'), aviso('m3')], naoLidos: 3, papel: 'atendente' }; await c.consulta();
  assert.ok([...c.body.querySelectorAll('[data-dd-sino-toast]')].some((e) => e.textContent.includes('3 avisos novos')));
  assert.equal(c.bipes, 2);
});

test('aba à vista: toast e som sim, aviso do Windows não; permissão «default»: nada do navegador (só o botão do rodapé pede, num clique); toque no toast abre a conversa', async () => {
  const c = cena({ avisos: [], permissao: 'default' }); await c.tick();
  c.resposta = { avisos: [aviso('n1', { conversa: 77 })], naoLidos: 1, papel: 'atendente' }; await c.consulta();
  assert.equal(c.notificacoes.length, 0); assert.equal(c.Notif.permission, 'default', 'nunca pede sozinho');
  sino(c)!.clicar(); painel(c).querySelector('[data-sn-notificar]')!.clicar(); await c.tick(); assert.equal(c.Notif.permission, 'granted', 'pediu no clique');
  c.body.querySelector('[data-dd-sino-toast]')!.clicar(); await c.tick(); assert.deepEqual(c.rotas, ['/app/accounts/1/conversations/77']);
});

test('404 «desligado»: o bloco some (ícone, painel, atributo) e para de consultar; erro de rede só deixa «Não consegui ler» sem derrubar nada', async () => {
  const off = cena({ status: 404 }); await off.tick();
  assert.equal(sino(off), null); assert.equal(off.html.hasAttribute('data-dd-sino'), false);
  off.passada(); assert.equal(sino(off), null, 'e não volta na passada seguinte');
  const ruim = cena({ avisos: [] }); await ruim.tick(); ruim.status = 500; await ruim.consulta(); sino(ruim)!.clicar();
  assert.ok(painel(ruim).textContent.includes('Nenhum aviso aqui') || painel(ruim).textContent.includes('Não consegui ler os avisos agora.'));
});

test('resposta atrasada da conta ANTIGA (trocou de clínica no meio) é descartada: nada de toast nem de aviso de outra clínica', async () => {
  const c = cena({ avisos: [aviso('a1')] }); await c.tick();
  const guardada: Array<(v: unknown) => void> = []; (c.ctx as any).fetch = () => new Promise((res) => guardada.push(res));
  await c.consulta(); // consulta da conta 1 fica pendente
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/2/dashboard'; c.passada(); await c.tick();
  guardada[0]!({ status: 200, json: () => Promise.resolve({ avisos: [aviso('velho')], naoLidos: 1, papel: 'atendente' }) }); await c.tick();
  assert.equal(c.body.querySelector('[data-dd-sino-toast]'), null); assert.equal(sino(c)!.querySelector('[data-dd-sino-bolinha]'), null, 'a bolinha não mostra aviso da outra clínica');
});

test('refazer o painel (consulta, filtro, «lido») mantém a posição da rolagem da lista', async () => {
  const c = cena({ avisos: [aviso('a1'), aviso('a2')] }); await c.tick(); sino(c)!.clicar();
  (painel(c).querySelector('.lista') as unknown as { scrollTop: number }).scrollTop = 0; // o fake guarda o que for posto
  const lista = () => painel(c).todos().find((e) => e.className === 'lista')! as unknown as { scrollTop: number };
  lista().scrollTop = 120; c.resposta = { avisos: [aviso('a1'), aviso('a2'), aviso('a3')], naoLidos: 3, papel: 'atendente' }; await c.consulta();
  assert.equal(lista().scrollTop, 120);
});

test('troca de conta no meio (SPA) recomeça do zero; sair do modo WhatsApp remove tudo', async () => {
  const c = cena({ avisos: [aviso('a1')] }); await c.tick(); assert.ok(sino(c));
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/9/dashboard'; c.passada(); assert.equal(sino(c), null, 'conta fora da lista: some');
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/2/dashboard'; c.passada(); await c.tick(); assert.ok(sino(c), 'conta 2 da lista: volta, e sem toast de aviso antigo');
  assert.equal(c.body.querySelector('[data-dd-sino-toast]'), null);
  c.html.removeAttribute('data-dd-wa'); c.passada(); assert.equal(sino(c), null);
});

test('celular: o ícone vai para o alto da lista e some dentro de uma conversa; no computador sem trilho vai para o canto', async () => {
  const c = cena({ largura: 390, avisos: [] }); await c.tick();
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/dashboard'; c.passada();
  assert.deepEqual([sino(c)!.hidden, sino(c)!.style.right, sino(c)!.style.top], [false, '84px', '14px']);
  (c.ctx.location as { pathname: string }).pathname = '/app/accounts/1/conversations/5'; c.passada(); assert.equal(sino(c)!.hidden, true);
});

test('PR C: cada tipo novo tem ícone e cor (agenda, pagamento, sistema); aviso da CONTA (sem conversa) só marca como lido e não navega; aviso de sistema urgente avisa como os outros', async () => {
  const c = cena({ avisos: [], permissao: 'granted', escondida: true }); await c.tick();
  const a = (id: string, tipo: string, grupo: string, extra: Record<string, unknown> = {}) => aviso(id, { tipo, grupo, titulo: tipo, urgente: false, conversa: null, ...extra });
  c.resposta = { avisos: [a('g1', 'agenda_sem_confirmacao', 'agenda'), a('g2', 'agenda_desmarcou', 'agenda', { conversa: 31 }), a('g3', 'pagamento', 'pacientes'), a('g4', 'sistema_numero_caiu', 'sistema', { urgente: true, titulo: 'WhatsApp 63 9999-0001 desconectado' }), a('g5', 'sistema_pagamento_meta', 'sistema'), a('g6', 'tipo_que_nao_existe', 'sistema')], naoLidos: 6, papel: 'dd' };
  await c.consulta();
  assert.equal(c.bipes, 1, 'o de sistema urgente soa'); assert.deepEqual(c.notificacoes.map((n) => n.titulo), ['WhatsApp 63 9999-0001 desconectado']);
  sino(c)!.clicar();
  const icones = painel(c).querySelectorAll('[data-sn-aviso]').map((r) => r.todos().find((e) => e.className === 'ic')!.todos().filter((e) => e.tag === 'path').map((e) => e.getAttribute('d')).join('|'));
  // ordem na tela: «precisa de você agora» primeiro (g4), depois os outros na ordem recebida
  const porId = Object.fromEntries(painel(c).querySelectorAll('[data-sn-aviso]').map((r, i) => [r.getAttribute('data-sn-aviso')!, icones[i]!]));
  assert.equal(porId.g1, porId.g2, 'as 2 de agenda têm o mesmo ícone'); assert.equal(porId.g3, porId.g5, 'pagamento e falha de pagamento da Meta também');
  assert.equal(porId.g4, porId.g6, 'tipo desconhecido do grupo Sistema cai no ícone do grupo');
  assert.equal(new Set([porId.g1, porId.g3, porId.g4]).size, 3, 'agenda, pagamento e sistema são 3 ícones diferentes');
  const rotas0 = c.rotas.length; painel(c).querySelector('[data-sn-aviso="g1"]')!.clicar(); await c.tick();
  assert.equal(c.rotas.length, rotas0, 'aviso da conta não abre conversa nenhuma'); assert.ok(c.pedidos.some((p) => p.metodo === 'POST' && JSON.stringify(p.corpo) === '{"ids":["g1"]}'), 'mas marca como lido');
  assert.equal(painel(c).hidden, false, 'e o painel segue aberto (não havia para onde ir)');
  const sist = painel(c).todos().find((e) => e.getAttribute('data-sn-filtro') === 'Sistema')!; sist.clicar();
  assert.deepEqual(painel(c).querySelectorAll('[data-sn-aviso]').map((e) => e.getAttribute('data-sn-aviso')).sort(), ['g4', 'g5', 'g6']);
});
