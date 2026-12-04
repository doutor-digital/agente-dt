/**
 * «Modo WhatsApp» (CHATWOOT_MODO_WHATSAPP_CONTAS): desligado (padrão) o `menu.js` sai BYTE A BYTE igual ao de antes; ligado o bloco entra no fim, independente, parseia,
 * só liga na conta da lista, só mexe em CSS/atributo e na gaveta do contato (uma vez), e o CSS inteiro fica escopado em `html[data-dd-wa]`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { modoWhatsappJs, modoWhatsappContas, modoWhatsappLigado, CSS_MODO_WHATSAPP } = await import('./chatwoot-modo-whatsapp.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { seloSofiaJs } = await import('./chatwoot-selo-sofia.js');

const CHAVE = 'CHATWOOT_MODO_WHATSAPP_CONTAS';
const DOMINIOS = { 'x.exemplo.test': 5 };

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

test('SEM a chave o menu.js sai BYTE A BYTE igual ao que sai sem o módulo; COM a chave o bloco entra no FIM, dentro do seu try, e o resto é o mesmo', () => {
  const sem = comChave(undefined, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  for (const v of ['', ' ', '0', 'abc']) assert.equal(comChave(v, () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS)), sem, `com ${JSON.stringify(v)} nada muda`);
  const com = comChave('5,9', () => montarMenuJs('https://agente.exemplo.test', [], DOMINIOS));
  const bloco = `;try{\n${modoWhatsappJs({ [CHAVE]: '5,9' })}\n}catch(e){}\n`;
  assert.ok(com.endsWith(bloco), 'o bloco é o último, no próprio try/catch');
  assert.equal(com.slice(0, com.length - bloco.length), sem, 'tirando o bloco, volta ao menu.js de sempre');
  assert.doesNotThrow(() => new Function(com), 'o arquivo inteiro parseia (erro de sintaxe derrubaria menu, assistente, guia e selo)');
  assert.ok(com.includes(seloSofiaJs().slice(0, 80)), 'o selo da Sofia segue no arquivo');
});

test('o CSS: toda regra é escopada em html[data-dd-wa] (sem o atributo nada muda), sem imagem/URL/fonte externa, sem marca de terceiros', () => {
  const linhas = CSS_MODO_WHATSAPP.split('\n').filter(Boolean);
  assert.ok(linhas.length > 20);
  for (const l of linhas) {
    if (l.startsWith('@media') || l === '}') continue;
    const seletores = l.slice(0, l.indexOf('{')).split(',');
    for (const s of seletores) assert.ok(s.trim().startsWith('html[data-dd-wa]'), `regra fora do escopo: ${s}`);
  }
  assert.ok(!/url\(|@import|@font-face|https?:\/\//i.test(CSS_MODO_WHATSAPP), 'nada externo');
  assert.ok(!/whatsapp|clinicpro|#25D366|#128C7E|#075E54/i.test(CSS_MODO_WHATSAPP.replace(/data-dd-wa/g, '')), 'sem marca nem cor de marca de terceiros');
  // o trilho de ícones só vale em tela de computador; no celular (360 px) vale o menu do próprio Chatwoot
  const aposMedia = CSS_MODO_WHATSAPP.slice(CSS_MODO_WHATSAPP.indexOf('@media (min-width:768px){'), CSS_MODO_WHATSAPP.indexOf('}\n@media (min-width:1280px)'));
  assert.ok(aposMedia.includes('aside{width:64px!important'), 'o trilho está dentro do @media de 768 px');
  const fora = CSS_MODO_WHATSAPP.replace(aposMedia, '');
  assert.ok(!fora.includes('aside{width:64px'), 'o trilho não vaza para o celular');
});

// ── o JavaScript, executado num navegador de mentira ────────────────────────────────────────────────────────────────────────────
type Despacho = { acao: string; dados: unknown };
function navegador(opts: { path: string; search?: string; abertaNoChatwoot?: boolean; semStore?: boolean; storage?: Record<string, string>; top?: boolean }) {
  const attrs = new Map<string, string>();
  const estilos: Array<{ textContent: string; attrs: Map<string, string> }> = [];
  const despachos: Despacho[] = [];
  const storage = { ...(opts.storage ?? {}) };
  const intervalos: Array<() => void> = [];
  const ui: { is_contact_sidebar_open: boolean } = { is_contact_sidebar_open: opts.abertaNoChatwoot ?? false };
  const store = {
    getters: { getUISettings: ui },
    dispatch: (acao: string, dados: { uiSettings: { is_contact_sidebar_open: boolean } }) => {
      despachos.push({ acao, dados });
      ui.is_contact_sidebar_open = dados.uiSettings.is_contact_sidebar_open;
    },
  };
  const location = { pathname: opts.path, search: opts.search ?? '' };
  const html = {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    getAttribute: (k: string) => attrs.get(k) ?? null,
    hasAttribute: (k: string) => attrs.has(k),
    removeAttribute: (k: string) => void attrs.delete(k),
    appendChild: (e: { textContent: string; attrs: Map<string, string> }) => void estilos.push(e),
  };
  const document = {
    documentElement: html,
    head: html,
    createElement: () => {
      const e = { textContent: '', attrs: new Map<string, string>(), setAttribute(k: string, v: string) { e.attrs.set(k, v); } };
      return e;
    },
    querySelector: (sel: string) => (sel.startsWith('style[') ? estilos[0] ?? null : null),
    getElementById: (id: string) => (id === 'app' && !opts.semStore ? { __vue_app__: { config: { globalProperties: { $store: store } } } } : null),
  };
  const window: Record<string, unknown> = {};
  window.top = opts.top === false ? {} : window;
  const ctx = {
    window,
    document,
    location,
    localStorage: {
      getItem: (k: string) => storage[k] ?? null,
      setItem: (k: string, v: string) => void (storage[k] = v),
      removeItem: (k: string) => void delete storage[k],
    },
    setInterval: (fn: () => void) => void intervalos.push(fn),
  };
  return { ctx, attrs, estilos, despachos, storage, intervalos, location, ui };
}
function rodar(codigo: string, n: ReturnType<typeof navegador>) {
  vm.runInNewContext(codigo, n.ctx);
}
const JS = modoWhatsappJs({ [CHAVE]: '4,9' });

test('conta da lista: liga (atributo no <html> + um <style>); conta fora da lista e página sem conta: nada', () => {
  const dentro = navegador({ path: '/app/accounts/9/conversations/1' });
  rodar(JS, dentro);
  assert.equal(dentro.attrs.get('data-dd-wa'), '1');
  assert.equal(dentro.estilos.length, 1);
  assert.equal(dentro.estilos[0]!.textContent, CSS_MODO_WHATSAPP);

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
  n.intervalos.forEach((f) => f());
  assert.equal(n.attrs.has('data-dd-wa'), false, 'saiu da lista: volta ao Chatwoot de sempre');
  n.location.pathname = '/app/accounts/9/dashboard';
  n.intervalos.forEach((f) => f());
  assert.equal(n.attrs.get('data-dd-wa'), '1');
});

test('?modo=padrao sai do modo neste navegador (e fica guardado); ?modo=whatsapp volta', () => {
  const n = navegador({ path: '/app/accounts/4/dashboard', search: '?modo=padrao' });
  rodar(JS, n);
  assert.equal(n.attrs.has('data-dd-wa'), false);
  assert.equal(n.storage['dd:modo-whatsapp'], 'off');
  n.location.search = '';
  n.intervalos.forEach((f) => f());
  assert.equal(n.attrs.has('data-dd-wa'), false, 'continua fora na tela seguinte');
  n.location.search = '?x=1&modo=whatsapp';
  n.intervalos.forEach((f) => f());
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
  n.intervalos.forEach((f) => f());
  n.intervalos.forEach((f) => f());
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
  const n = navegador({ path: '/app/accounts/4/dashboard' });
  rodar(JS, n);
  rodar(JS, n);
  assert.equal(n.intervalos.length, 1, 'a segunda execução na mesma página não duplica a checagem');
});

test('só LÊ o Chatwoot: o bloco não faz requisição, não escuta teclado e a única escrita é a gaveta do contato', () => {
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|addEventListener|innerHTML|eval\(|document\.write/.test(JS));
  const escritas = JS.match(/store\.dispatch\([^)]*\)/g) ?? [];
  assert.equal(escritas.length, 1);
  assert.ok(escritas[0]!.includes("'updateUISettings'") && escritas[0]!.includes('is_contact_sidebar_open: false'));
});
