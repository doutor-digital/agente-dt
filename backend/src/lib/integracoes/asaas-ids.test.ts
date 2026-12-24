import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idCobrancaValido, idAssinaturaValido, idClienteValido } from './asaas-ids.js';

test('cobranca: aceita formato antigo e o novo com "_"', () => {
  assert.equal(idCobrancaValido('pay_080225913252'), true);
  assert.equal(idCobrancaValido('pay_0_bcbwo3eusl02za'), true);
});

test('cobranca: recusa caracteres que mudariam a URL da API', () => {
  for (const ruim of ['pay_../x', 'pay_a/b', 'pay_ abcdefg', 'pay_abc def', 'pay_abc?x=1', 'pay_abcdef\n', '', 'pay_', 'pay_abc', 'cus_080225913252', 'xpay_080225913252', `pay_${'a'.repeat(41)}`]) {
    assert.equal(idCobrancaValido(ruim), false, JSON.stringify(ruim));
  }
});

test('assinatura e cliente: mesma regra, prefixo certo', () => {
  assert.equal(idAssinaturaValido('sub_VXJBYgP2u0eO'), true);
  assert.equal(idAssinaturaValido('sub_0_abcdefghij'), true);
  assert.equal(idAssinaturaValido('sub_a/b12345'), false);
  assert.equal(idAssinaturaValido('pay_080225913252'), false);
  assert.equal(idClienteValido('cus_000005401844'), true);
  assert.equal(idClienteValido('cus_0_abcdefghij'), true);
  assert.equal(idClienteValido('cus_../abcdef'), false);
});
