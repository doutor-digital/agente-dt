import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { contaDividida } from './extensao-conta.js';

const AMBIENTE = 1;

describe('conta do Chatwoot dividida entre unidades (a função de verdade)', () => {
  it('cada clínica na sua conta: não é dividida', () => {
    const u = [{ slug: 'parauapebas', contaId: null }, { slug: 'timbo', contaId: 3 }];
    assert.equal(contaDividida('parauapebas', u, AMBIENTE), false);
    assert.equal(contaDividida('timbo', u, AMBIENTE), false);
  });

  it('outra unidade com contaId EXPLÍCITO igual ao da conta do ambiente divide a conta de quem não tem conta própria (o buraco do null × número)', () => {
    const u = [{ slug: 'parauapebas', contaId: null }, { slug: 'outra', contaId: AMBIENTE }];
    assert.equal(contaDividida('parauapebas', u, AMBIENTE), true);
    assert.equal(contaDividida('outra', u, AMBIENTE), true);
  });

  it('duas unidades sem conta própria dividem a do ambiente', () => {
    const u = [{ slug: 'a', contaId: null }, { slug: 'b', contaId: undefined }];
    assert.equal(contaDividida('a', u, AMBIENTE), true);
  });

  it('duas com a mesma conta própria dividem', () => {
    const u = [{ slug: 'a', contaId: 5 }, { slug: 'b', contaId: 5 }, { slug: 'c', contaId: 6 }];
    assert.equal(contaDividida('a', u, AMBIENTE), true);
    assert.equal(contaDividida('c', u, AMBIENTE), false);
  });

  it('contaId inválido (0, negativo) nunca vira a conta do ambiente: não divide com Parauapebas', () => {
    const u = [{ slug: 'parauapebas', contaId: null }, { slug: 'quebrada', contaId: 0 }, { slug: 'outra', contaId: -2 }];
    assert.equal(contaDividida('parauapebas', u, AMBIENTE), false);
  });

  it('unidade desconhecida, ou sem conta alguma (nem ambiente), não prova nada: tratada como dividida (só o login do painel)', () => {
    assert.equal(contaDividida('x', [{ slug: 'a', contaId: 5 }], AMBIENTE), true);
    assert.equal(contaDividida('a', [{ slug: 'a', contaId: null }], null), true);
  });
});
