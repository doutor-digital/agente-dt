import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { criarLimite } from './extensao-limite.js';

describe('limite da extensão', () => {
  it('passou do teto na janela: recusa; a janela nova zera', () => {
    let t = 0;
    const l = criarLimite(1000, 2, () => t);
    assert.equal(l.excedeu('a'), false);
    assert.equal(l.excedeu('a'), false);
    assert.equal(l.excedeu('a'), true);
    t = 1001;
    assert.equal(l.excedeu('a'), false);
  });

  it('devolver uma tentativa libera uma vaga (login que deu certo)', () => {
    const l = criarLimite(1000, 1);
    assert.equal(l.excedeu('ip'), false);
    l.devolver('ip');
    assert.equal(l.excedeu('ip'), false);
    assert.equal(l.excedeu('ip'), true);
  });

  it('chaves diferentes em laço dentro da janela não crescem sem fim: o mapa tem teto', () => {
    const l = criarLimite(60_000, 5, () => 0);
    for (let i = 0; i < 12_000; i++) l.excedeu(`chave-${i}`);
    // a mais antiga foi descartada (conta de novo do zero) e a mais nova continua contada
    assert.equal(l.excedeu('chave-11999'), false);
    for (let i = 0; i < 4; i++) l.excedeu('chave-11999');
    assert.equal(l.excedeu('chave-11999'), true);
    assert.equal(l.excedeu('chave-0'), false);
  });
});
