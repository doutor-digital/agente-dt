'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Api = require('../src/api.js');

function falso(resposta) {
  const chamadas = [];
  const f = async (url, o) => {
    chamadas.push({ url, ...o });
    if (resposta instanceof Error) throw resposta;
    return { ok: resposta.status < 400, status: resposta.status, json: async () => resposta.corpo };
  };
  return { f, chamadas };
}

describe('a conversa com o servidor', () => {
  it('login: POST /api/extensao/login, sem token e sem cookie', async () => {
    const { f, chamadas } = falso({ status: 200, corpo: { token: 'dde_x' } });
    const r = await Api.entrar('https://srv', 'clinica', 'a@b.com', 'senha', f);
    assert.equal(r.ok, true);
    assert.equal(chamadas[0].url, 'https://srv/api/extensao/login');
    assert.equal(chamadas[0].method, 'POST');
    assert.equal(chamadas[0].credentials, 'omit');
    assert.equal(chamadas[0].headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(chamadas[0].body), { unidade: 'clinica', email: 'a@b.com', senha: 'senha' });
  });

  it('conversa: o token vai no cabeçalho (nunca na URL) e o corpo leva só telefone/nome ou o id escolhido', async () => {
    const { f, chamadas } = falso({ status: 200, corpo: { achado: false } });
    await Api.conversa('https://srv', 'dde_abc', { telefone: '5594984325883', nome: 'Maria' }, f);
    assert.equal(chamadas[0].headers.Authorization, 'Bearer dde_abc');
    assert.ok(!chamadas[0].url.includes('dde_abc'));
    assert.deepEqual(Object.keys(JSON.parse(chamadas[0].body)).sort(), ['nome', 'telefone']);
  });

  it('pausar usa POST e religar usa DELETE, sempre com o id da conversa', async () => {
    const { f, chamadas } = falso({ status: 200, corpo: { ok: true } });
    await Api.pausar('https://srv', 't', 11, f);
    await Api.religar('https://srv', 't', 11, f);
    assert.deepEqual(chamadas.map((c) => c.method), ['POST', 'DELETE']);
    assert.deepEqual(chamadas.map((c) => c.url), ['https://srv/api/extensao/pausa', 'https://srv/api/extensao/pausa?conversa=11']);
    assert.ok(chamadas.every((c) => JSON.parse(c.body).conversa === 11));
  });

  it('sem rede nunca lança: devolve status 0', async () => {
    const { f } = falso(new TypeError('Failed to fetch'));
    const r = await Api.conversa('https://srv', 't', { telefone: '1' }, f);
    assert.deepEqual(r, { ok: false, status: 0, corpo: null });
  });

  it('resposta que não é JSON não derruba', async () => {
    const f = async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } });
    const r = await Api.eu('https://srv', 't', f);
    assert.deepEqual(r, { ok: false, status: 502, corpo: null });
  });
});
