'use strict';
/**
 * As REGRAS DURAS da extensão (risco de banimento do número), como teste: se alguém as quebrar sem querer, a suíte falha.
 * São verificações estáticas do código e do manifesto — não provam o comportamento no WhatsApp real (isso é o teste de 1 dia na recepção).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RAIZ = path.join(__dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const manifest = JSON.parse(ler('manifest.json'));
const semComentarios = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('manifesto', () => {
  it('permissões mínimas: só sidePanel e storage (nada de tabs, scripting, cookies, webRequest, history, downloads, clipboard…)', () => {
    assert.deepEqual([...manifest.permissions].sort(), ['sidePanel', 'storage']);
    assert.equal(manifest.optional_permissions, undefined);
    assert.equal(manifest.optional_host_permissions, undefined);
  });
  it('só fala com o servidor do Doutor Digital (host_permissions) e nunca com «todos os sites»', () => {
    assert.deepEqual(manifest.host_permissions, ['https://agente-vps.doutordigitalconsultoria.com/*']);
    assert.ok(!JSON.stringify(manifest).includes('<all_urls>'));
    assert.ok(!JSON.stringify(manifest).includes('*://*/*'));
  });
  it('o content script roda SÓ no WhatsApp Web, na aba principal (sem all_frames), isolado da página', () => {
    assert.equal(manifest.content_scripts.length, 1);
    const c = manifest.content_scripts[0];
    assert.deepEqual(c.matches, ['https://web.whatsapp.com/*']);
    assert.equal(c.all_frames, false);
    assert.equal(c.world, 'ISOLATED');
    assert.deepEqual(c.js, ['src/seletores.js', 'src/leitor.js', 'src/conteudo.js']);
  });
  it('todos os arquivos que o manifesto cita existem', () => {
    const citados = [manifest.background.service_worker, manifest.side_panel.default_path, manifest.options_page, ...manifest.content_scripts[0].js];
    for (const f of citados) assert.ok(fs.existsSync(path.join(RAIZ, f)), f);
  });
  it('o id da extensão (que vira EXTENSAO_IDS no servidor) é o do README e bate com a chave do manifesto', () => {
    const der = Buffer.from(manifest.key, 'base64');
    const hex = crypto.createHash('sha256').update(der).digest('hex').slice(0, 32);
    const id = [...hex].map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
    assert.match(id, /^[a-p]{32}$/);
    assert.ok(ler('README.md').includes(id), `o README precisa trazer o id ${id}`);
  });
});

describe('o código que roda DENTRO do WhatsApp Web (seletores, leitor, conteudo)', () => {
  const DENTRO = ['src/seletores.js', 'src/leitor.js', 'src/conteudo.js'];
  const PROIBIDO = [
    [/\.click\s*\(/, 'clicar'],
    [/\.focus\s*\(/, 'focar'],
    [/\.blur\s*\(/, 'desfocar'],
    [/\.submit\s*\(/, 'enviar formulário'],
    [/dispatchEvent/, 'disparar evento'],
    [/execCommand/, 'digitar/colar'],
    [/new\s+(Keyboard|Mouse|Input|Pointer|Clipboard)Event/, 'evento sintético'],
    [/\.(value|innerHTML|outerHTML|innerText)\s*=[^=]/, 'escrever na página'],
    [/\b(appendChild|insertBefore|insertAdjacentHTML|removeChild|replaceChild|setAttribute|remove\(\))/, 'alterar o DOM da página'],
    [/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/, 'rede de dentro da página'],
    [/chrome\.(tabs|scripting|cookies|webRequest)/, 'API que não é do content script'],
    [/\bwindow\.(Store|require|webpackChunk)/, 'módulos internos do WhatsApp'],
    [/indexedDB|localStorage|sessionStorage/, 'armazenamento do WhatsApp'],
  ];
  for (const f of DENTRO) {
    it(`${f} não clica, não digita, não escreve na página, não faz rede`, () => {
      const js = semComentarios(ler(f));
      for (const [re, o] of PROIBIDO) assert.ok(!re.test(js), `${f}: ${o} (${re})`);
    });
  }
  it('NENHUM seletor aponta para mensagens, texto de mensagem, lista de conversas ou caixa de digitação', () => {
    const S = require('../src/seletores.js');
    const todos = JSON.stringify(S, (_k, v) => (v instanceof RegExp ? undefined : v));
    for (const proibido of ['data-id', 'data-pre-plain-text', 'selectable-text', 'copyable-text', 'listitem', 'pane-side', '#side', 'contenteditable', 'textbox', 'compose', 'footer', 'message-in', 'message-out', 'role="row"', 'role="application"']) {
      assert.ok(!todos.includes(proibido), `seletor proibido: ${proibido}`);
    }
  });
  it('o content script não lê os registros do observador (só agenda a releitura do cabeçalho)', () => {
    const js = semComentarios(ler('src/conteudo.js'));
    assert.ok(!/addedNodes|removedNodes|\.target\b|characterData|takeRecords/.test(js));
    assert.ok(/new MutationObserver\(agendar\)/.test(js));
  });
});

describe('o painel e o service worker', () => {
  it('o texto que vem do servidor nunca entra por innerHTML (nome de paciente com «<» não vira código)', () => {
    for (const f of ['src/painel.js', 'src/opcoes.js', 'src/fundo.js']) {
      const js = semComentarios(ler(f));
      assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js), f);
    }
  });
  it('nenhuma rota do cliente envia mensagem de WhatsApp: o cliente só conhece estas rotas', () => {
    const js = ler('src/api.js');
    const rotas = [...js.matchAll(/'(\/[a-z]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual([...new Set(rotas)], ['/conversa', '/eu', '/login', '/logout', '/pausa', '/saude', '/sinal']);
  });
  it('o token fica em chrome.storage.local e nunca vai à URL', () => {
    const api = semComentarios(ler('src/api.js'));
    assert.ok(!/\?[a-z]+=.*token|token.*\?[a-z]+=/.test(api));
    assert.ok(/Authorization: 'Bearer '/.test(api));
    assert.ok(/credentials: 'omit'/.test(api));
  });
  it('o painel só pede ao content script a leitura da conversa (ler-agora) e nada mais', () => {
    const js = semComentarios(ler('src/painel.js'));
    const mensagens = [...js.matchAll(/sendMessage\([^,]+,\s*\{\s*tipo:\s*'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(mensagens, ['ler-agora']);
  });
});
