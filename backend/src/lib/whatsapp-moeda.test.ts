import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emUsd, moedaDe, somarPorMoeda, totalEmBrl, totalEmUsd } from './whatsapp-moeda.js';

test('moedaDe: vazio vira USD, minúscula sobe', () => {
  assert.equal(moedaDe(null), 'USD');
  assert.equal(moedaDe(''), 'USD');
  assert.equal(moedaDe(' brl '), 'BRL');
});

test('somarPorMoeda: cada moeda na sua conta, Decimal como string', () => {
  const r = somarPorMoeda(
    [
      { v: '1.5', m: 'USD' },
      { v: 2, m: 'USD' },
      { v: { toString: () => '10.25' }, m: 'BRL' },
      { v: 'x', m: 'BRL' },
    ],
    (l) => l.v,
    (l) => l.m,
  );
  assert.deepEqual(r, { USD: 3.5, BRL: 10.25 });
});

test('emUsd: BRL divide pelo câmbio; sem câmbio ou outra moeda é null', () => {
  assert.equal(emUsd(10, 'USD', null), 10);
  assert.equal(emUsd(11.329, 'BRL', 5.6645), 2);
  assert.equal(emUsd(11, 'BRL', null), null);
  assert.equal(emUsd(11, 'BRL', 0), null);
  assert.equal(emUsd(11, 'EUR', 5), null);
});

test('totalEmBrl: BRL entra como está, USD pelo câmbio', () => {
  assert.deepEqual(totalEmBrl({ USD: 10, BRL: 20 }, 5), { brl: 70, naoConvertido: {} });
  assert.deepEqual(totalEmBrl({ USD: 10, BRL: 20 }, null), { brl: 20, naoConvertido: { USD: 10 } });
  assert.deepEqual(totalEmBrl({ EUR: 3 }, 5), { brl: 0, naoConvertido: { EUR: 3 } });
});

test('totalEmUsd: BRL dividido pelo câmbio', () => {
  assert.deepEqual(totalEmUsd({ USD: 1, BRL: 10 }, 5), { usd: 3, naoConvertido: {} });
  assert.deepEqual(totalEmUsd({ BRL: 10 }, null), { usd: 0, naoConvertido: { BRL: 10 } });
});
