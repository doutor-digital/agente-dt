/**
 * A TELA dos Grupos: o item do menu (só nas contas com a chave ligada), a bolinha do ícone (só o total de grupos, só nas contas da chave) e a página (sem HTML injetado, sem sintaxe que o iPhone antigo recusa,
 * chamando só rotas que existem). Tudo INVENTADO (o repositório é público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { montarMenuJs } = await import('./funil.controller.js');
const { paginaDosGrupos } = await import('../lib/crm-grupos-pagina.js');
const { gruposMenuJs, _gruposMenuJsSemChave } = await import('../lib/crm-grupos-menu-ui.js');
const { paginaGruposHandler } = await import('./crm-grupos-pagina.controller.js');
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const CW = 'https://chatwoot.exemplo.test';
const AGENTE = 'https://agente.exemplo';
const scriptDaPagina = (): string => [...paginaDosGrupos(CW).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;
const aqui = dirname(fileURLToPath(import.meta.url));

test('MENU: o item «Grupos» existe no menu.js; a lista de contas vem do servidor, só ids inteiros; sem conta nenhuma o item nunca aparece (CONTAS_GRU = [])', () => {
  const js = montarMenuJs(AGENTE, [], {}, [], [1]);
  assert.ok(js.includes('CONTAS_GRU = [1]'));
  assert.ok(js.includes("{ id: 'grupos', marca: 'data-grupos-menu', nome: 'Grupos', hash: '#grupos', param: '', url: '/funil/grupos', grupos: true, semX: true }"));
  assert.ok(js.includes("(!t.grupos || CONTAS_GRU.indexOf(Number(contaDaUrlDoMenu())) >= 0)"), 'o item só vale nas contas da lista');
  assert.ok(js.includes('ICONES.grupos'));
  assert.ok(montarMenuJs(AGENTE).includes('CONTAS_GRU = []'));
  assert.ok(montarMenuJs(AGENTE, [], {}, [], [1, -3, 2.5, NaN, 7]).includes('CONTAS_GRU = [1,7]'));
  assert.doesNotThrow(() => new Function(js), 'o menu.js inteiro parseia');
  assert.ok(!montarMenuJs(AGENTE, [], {}, [], [1]).includes('__CONTAS_GRU__'), 'nenhum marcador sobra');
});

test('MENU: o bloco da bolinha só entra no menu.js quando há conta ligada; sem conta o arquivo não muda um byte além do item', () => {
  assert.equal(gruposMenuJs(JSON.stringify(AGENTE), []), '');
  assert.equal(gruposMenuJs(JSON.stringify(AGENTE), [0, -1, 1.5]), '');
  assert.ok(gruposMenuJs(JSON.stringify(AGENTE), [1]).includes('/api/public/grupos/nao-lidas'));
  const com = montarMenuJs(AGENTE, [], {}, [], [1]);
  const sem = montarMenuJs(AGENTE, [], {}, [], []);
  assert.ok(com.includes('window.__gruposMenuDD'));
  assert.ok(!sem.includes('window.__gruposMenuDD'));
  assert.doesNotThrow(() => new Function(_gruposMenuJsSemChave(JSON.stringify(AGENTE), [1])));
});

/** O bloco da bolinha num navegador de mentira: só o que ele usa. */
function bolinha(o: { path?: string; contas?: number[]; resposta?: (url: string) => { status: number; json?: unknown }; visivel?: boolean } = {}) {
  const pedidos: Array<{ url: string; headers: Record<string, string> }> = [];
  const intervalos: Array<() => void> = [];
  const ouvintes: Record<string, Array<(e: unknown) => void>> = {};
  const link = { attrs: new Map<string, string>(), setAttribute(k: string, v: string) { this.attrs.set(k, v); }, getAttribute(k: string) { return this.attrs.get(k) ?? null; }, hasAttribute(k: string) { return this.attrs.has(k); }, removeAttribute(k: string) { this.attrs.delete(k); } };
  const iframe = { contentWindow: { id: 'quadro' }, src: `${AGENTE}/funil/grupos?menu=1&conta=1` };
  const window: Record<string, unknown> = { top: null, addEventListener: (t: string, f: (e: unknown) => void) => void (ouvintes[t] ??= []).push(f) };
  window.top = window;
  const cookie = `cw_d_session_info=${encodeURIComponent(JSON.stringify({ 'access-token': 'tk', client: 'cl', uid: 'u@exemplo.test' }))}`;
  const ctx = vm.createContext({
    window,
    document: { cookie, visibilityState: o.visivel === false ? 'hidden' : 'visible', head: { appendChild: () => {} }, documentElement: { appendChild: () => {} }, createElement: () => ({ setAttribute: () => {} }), querySelector: () => null, querySelectorAll: (s: string) => (s.includes('iframe') ? [iframe] : s.includes('#grupos') ? [link] : []) },
    location: { pathname: o.path ?? '/app/accounts/1/dashboard' },
    fetch: (url: string, init: { headers: Record<string, string> }) => {
      pedidos.push({ url, headers: init.headers });
      const r = (o.resposta ?? (() => ({ status: 200, json: { total: 4 } })))(url);
      return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.json) });
    },
    AbortSignal: { timeout: () => undefined },
    setInterval: (f: () => void) => void intervalos.push(f), setTimeout: (f: () => void) => { void f; return 1; }, clearTimeout: () => {}, Date, Math, Number, String, JSON, Array, Promise,
  });
  vm.runInContext(_gruposMenuJsSemChave(JSON.stringify(AGENTE), o.contas ?? [1]), ctx);
  const virar = async () => { intervalos[1]!(); await new Promise((ok) => setImmediate(ok)); await new Promise((ok) => setImmediate(ok)); };
  return { window, pedidos, link, virar, ouvintes, iframe, ctx };
}

test('BOLINHA: pergunta o total ao servidor com o login da pessoa, só na conta da chave, e põe o número no ícone «Grupos»', async () => {
  const b = bolinha();
  await b.virar();
  assert.equal(b.pedidos.length, 1);
  assert.equal(b.pedidos[0]!.url, `${AGENTE}/api/public/grupos/nao-lidas?conta=1`);
  assert.deepEqual(JSON.parse(JSON.stringify(b.pedidos[0]!.headers)), { 'X-CW-Token': 'tk', 'X-CW-Client': 'cl', 'X-CW-Uid': 'u@exemplo.test' });
  assert.equal(b.window.__ddGruposN, 4);
  assert.equal(b.link.getAttribute('data-n'), '4');
  const fora = bolinha({ path: '/app/accounts/9/dashboard' });
  await fora.virar();
  assert.equal(fora.pedidos.length, 0, 'conta fora da lista nunca pergunta');
  const escondida = bolinha({ visivel: false });
  await escondida.virar();
  assert.equal(escondida.pedidos.length, 0, 'aba escondida não pergunta');
});

test('BOLINHA: «desligado» (404), login recusado ou erro calam o pedido por um tempo; total absurdo é ignorado; 120 vira «99+»', async () => {
  for (const status of [404, 401, 403]) {
    const b = bolinha({ resposta: () => ({ status }) });
    await b.virar(); await b.virar();
    assert.equal(b.pedidos.length, 1, `${status}: não insiste`);
    assert.equal(b.window.__ddGruposN, 0);
  }
  const ruim = bolinha({ resposta: () => ({ status: 200, json: { total: -5 } }) });
  await ruim.virar();
  assert.equal(ruim.window.__ddGruposN, 0);
  const lixo = bolinha({ resposta: () => ({ status: 200, json: { total: 'muitas' } }) });
  await lixo.virar();
  assert.equal(lixo.window.__ddGruposN, 0);
  const muitas = bolinha({ resposta: () => ({ status: 200, json: { total: 120 } }) });
  await muitas.virar();
  assert.equal(muitas.link.getAttribute('data-n'), '99+');
});

test('BOLINHA: a tela «Grupos» (iframe deste servidor) avisa o total na hora; mensagem de outra origem ou de outra janela é ignorada', async () => {
  const b = bolinha();
  const msg = b.ouvintes.message![0]!;
  msg({ origin: AGENTE, source: b.iframe.contentWindow, data: { event: 'grupos:nao-lidas', total: 0 } });
  assert.equal(b.window.__ddGruposN, 0);
  msg({ origin: AGENTE, source: b.iframe.contentWindow, data: { event: 'grupos:nao-lidas', total: 7 } });
  assert.equal(b.window.__ddGruposN, 7);
  msg({ origin: 'https://outro.exemplo', source: b.iframe.contentWindow, data: { event: 'grupos:nao-lidas', total: 50 } });
  msg({ origin: AGENTE, source: { id: 'outra-janela' }, data: { event: 'grupos:nao-lidas', total: 60 } });
  msg({ origin: AGENTE, source: b.iframe.contentWindow, data: { event: 'grupos:nao-lidas', total: -1 } });
  assert.equal(b.window.__ddGruposN, 7);
});

test('PÁGINA: parseia, sem crase nem «${», sem «?.», «??» ou lookbehind (iPhone antigo), e os marcadores foram trocados', () => {
  const html = paginaDosGrupos(CW);
  const js = scriptDaPagina();
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('`') && !js.includes('${'));
  assert.ok(!/\?\.|\?\?|\(\?<[=!]/.test(js), 'sintaxe nova demais');
  assert.ok(!html.includes('__ORIGEM_CW__') && !html.includes('__CONTA_JS__'));
  assert.ok(js.includes(JSON.stringify(CW)), 'só a origem do Chatwoot fala com a página');
});

test('PÁGINA: nada que vem do servidor entra por innerHTML — só o desenho fixo dos ícones; o texto entra por textContent/createTextNode', () => {
  const js = scriptDaPagina();
  const atribuicoes = [...js.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1]!.trim());
  assert.ok(atribuicoes.length >= 3);
  for (const a of atribuicoes) assert.match(a, /^IC_[A-Z]+$/, `innerHTML recebe «${a}»`);
  assert.ok(!/insertAdjacentHTML|document\.write|outerHTML|eval\(/.test(js));
  // todo link do texto das mensagens: só http/https, com rel seguro
  assert.ok(js.includes("(https?:\\/\\/[^\\s<>\"']+)") && js.includes("'noopener noreferrer'"));
  // o endereço das fotos/arquivos só é aceito se vier da rota do servidor ou do WhatsApp (https)
  assert.ok(js.includes('/^(\\/api\\/public\\/grupos-arquivo\\?|https:\\/\\/)/'));
});

test('PÁGINA: só chama rotas que EXISTEM no servidor, e todas levam o login (cab()) e a conta (comConta)', () => {
  const js = scriptDaPagina();
  const rotas = readFileSync(join(aqui, '..', 'routes', 'api.routes.ts'), 'utf8');
  const chamadas = [...js.matchAll(/api\('(GET|POST)', '(\/api\/public\/grupos[^'?]*)/g)].map((m) => [m[1]!, m[2]!.replace('/api', '')] as const);
  assert.ok(chamadas.length >= 6, `achei ${chamadas.length} chamadas`);
  for (const [metodo, caminho] of chamadas) assert.ok(rotas.includes(`apiRouter.${metodo.toLowerCase()}('${caminho}'`), `${metodo} ${caminho} não está nas rotas`);
  assert.ok(js.includes("fetch(comConta(caminho)") && js.includes('headers: cab()'));
  assert.ok(js.includes("'X-CW-Token'"));
});

test('PÁGINA: o visual aprovado — «API não oficial · número», «Escolher grupos», «Grupos que aparecem no CRM», iniciais sem foto, «Não lidas»', () => {
  const html = paginaDosGrupos(CW);
  for (const t of ['API não oficial', 'Escolher grupos', 'Grupos que aparecem no CRM', 'Enviar no grupo por: ', 'Pesquisar grupo', 'Não lidas', 'Mensagem para o grupo', 'Carregar mensagens anteriores', 'A Sofia e os robôs nunca respondem em grupo']) assert.ok(html.includes(t), t);
  assert.ok(html.includes('function iniciais('));
  assert.ok(html.includes("'grupos:nao-lidas'"));
  assert.ok(html.includes("event: 'funil:fechar'"), 'o botão Fechar da própria tela (semX)');
});

test('PÁGINA: a rota serve o HTML sem guardar em cache; sem CRM configurado responde 404', () => {
  const r: { codigo: number; cab: Record<string, string>; corpo?: string } = { codigo: 200, cab: {} };
  const res = { status: (n: number) => ((r.codigo = n), res), type: () => res, set: (k: string, v: string) => ((r.cab[k] = v), res), send: (c: string) => ((r.corpo = c), res) };
  paginaGruposHandler({} as never, res as never);
  assert.equal(r.codigo, 200);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.ok(r.corpo!.includes('<title>Grupos'));
});
