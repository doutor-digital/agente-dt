// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/lib/barra-lateral.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aoAlternarBarra, estadoDaBarra } from './barra-lateral.ts';

const base = { preferenciaRecolhida: false, telaEstreitaNaCentral: false, sobreposta: false };

test('fora da Central (ou em tela larga) vale a preferência salva, como sempre', () => {
  assert.deepEqual(estadoDaBarra(base), { recolhida: false, comoSobreposicao: false });
  assert.deepEqual(estadoDaBarra({ ...base, preferenciaRecolhida: true }), { recolhida: true, comoSobreposicao: false });
});

test('Central em tela estreita: a barra nasce recolhida mesmo com preferência «expandida»', () => {
  assert.deepEqual(estadoDaBarra({ ...base, telaEstreitaNaCentral: true }), { recolhida: true, comoSobreposicao: false });
});

test('«Expandir» na Central estreita FUNCIONA: abre por cima, sem mexer na preferência salva', () => {
  const e = { ...base, telaEstreitaNaCentral: true, preferenciaRecolhida: false };
  const depois = aoAlternarBarra(e, false);
  assert.deepEqual(depois, { preferenciaRecolhida: false, sobreposta: true });
  assert.deepEqual(estadoDaBarra({ ...e, ...depois }), { recolhida: false, comoSobreposicao: true });
});

test('«Recolher» fecha a sobreposição; fora da Central, grava a preferência', () => {
  const e = { ...base, telaEstreitaNaCentral: true, sobreposta: true };
  assert.deepEqual(aoAlternarBarra(e, true), { preferenciaRecolhida: false, sobreposta: false });
  assert.deepEqual(aoAlternarBarra(base, true), { preferenciaRecolhida: true, sobreposta: false });
  assert.deepEqual(aoAlternarBarra({ ...base, preferenciaRecolhida: true }, false), { preferenciaRecolhida: false, sobreposta: false });
});
