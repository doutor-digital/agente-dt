'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', 'src');
const ler = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function abrirOpcoes(sessao) {
  const html = ler('opcoes.html').replace(/<script src="[^"]+"><\/script>/g, '');
  const w = new JSDOM(html, { runScripts: 'outside-only' }).window;
  w.chrome = { storage: { local: { get: (_k, cb) => cb(sessao ? { sessao } : {}), remove: (_k, cb) => cb && cb() } } };
  for (const f of ['config.js', 'api.js', 'opcoes.js']) w.eval(ler(f));
  return w.document;
}

describe('página de opções', () => {
  it('sessão dentro do prazo: «Você está dentro»', async () => {
    const d = abrirOpcoes({ token: 't', expiraEm: '2999-01-01T00:00:00Z', unidade: 'Clínica' });
    assert.match(d.getElementById('o-estado').textContent, /Você está dentro/);
    assert.equal(d.getElementById('o-unidade').textContent, 'Clínica');
  });
  it('sessão VENCIDA (o painel já não a aceita): diz que venceu e não mostra a unidade como se estivesse dentro', () => {
    const d = abrirOpcoes({ token: 't', expiraEm: '2020-01-01T00:00:00Z', unidade: 'Clínica' });
    assert.match(d.getElementById('o-estado').textContent, /venceu/);
    assert.equal(d.getElementById('o-unidade').textContent, '—');
  });
  it('sem sessão: «Você não está dentro»', () => {
    assert.match(abrirOpcoes(null).getElementById('o-estado').textContent, /não está dentro/);
  });
});

describe('service worker (fundo.js)', () => {
  it('aba fechada sai de `habilitadas`: um id reaproveitado volta a ter o painel ligado', async () => {
    const chamadas = [];
    let aoMensagem;
    let aoRemover;
    const ctx = {
      chrome: {
        storage: { local: { setAccessLevel: () => Promise.resolve() } },
        sidePanel: { setPanelBehavior: () => Promise.resolve(), setOptions: (o) => { chamadas.push(o); return Promise.resolve(); } },
        runtime: { onInstalled: { addListener() {} }, onStartup: { addListener() {} }, onMessage: { addListener: (f) => { aoMensagem = f; } } },
        tabs: { onRemoved: { addListener: (f) => { aoRemover = f; } } },
      },
    };
    vm.runInNewContext(ler('fundo.js'), ctx);
    const leitura = { tipo: 'leitura' };
    aoMensagem(leitura, { tab: { id: 7 } });
    aoMensagem(leitura, { tab: { id: 7 } });
    assert.equal(chamadas.length, 1, 'a 2ª leitura da mesma aba não religa');
    aoRemover(7);
    aoMensagem(leitura, { tab: { id: 7 } });
    await espera(5);
    assert.equal(chamadas.length, 2, 'depois de fechada, a aba (id reaproveitado) liga de novo');
  });
});
