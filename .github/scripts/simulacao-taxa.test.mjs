import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taxaPorCenario, emMarkdown } from './simulacao-taxa.mjs';

const v = (persona, passou, regras = []) => ({ persona, titulo: `T ${persona}`, passou, falhas: regras.map((regra) => ({ regra, detalhe: 'texto que não pode aparecer' })) });

test('taxa por persona, com a regra que falhou, ordenada do pior para o melhor', () => {
  const l = taxaPorCenario({ veredictos: [v('a', true), v('a', false, ['idioma_errado']), v('a', true), v('b', true), v('b', true), v('c', false, ['x', 'x'])] });
  assert.deepEqual(l.map((e) => [e.persona, e.n, e.falhou]), [['c', 1, 1], ['a', 3, 1], ['b', 2, 0]]);
  assert.deepEqual(l[1].regras, { idioma_errado: 1 });
  assert.deepEqual(l[0].regras, { x: 1 }); // a mesma regra duas vezes na mesma conversa conta uma vez
});

test('markdown não traz o texto do detalhe, só a regra', () => {
  const md = emMarkdown(taxaPorCenario({ veredictos: [v('a', false, ['idioma_errado'])] }), 0.31);
  assert.match(md, /idioma_errado \(1\)/);
  assert.match(md, /100%/);
  assert.match(md, /US\$ 0\.31/);
  assert.doesNotMatch(md, /não pode aparecer/);
});

test('sem veredicto não quebra', () => {
  assert.match(emMarkdown(taxaPorCenario({})), /Nenhum veredito/);
});
