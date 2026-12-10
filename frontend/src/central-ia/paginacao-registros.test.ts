// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/paginacao-registros.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aplicarCabeca, aplicarMais, listaVazia, type PaginaDaApi } from './paginacao-registros.ts';

interface R {
  id: string;
  createdAt: string;
  v?: number;
}
// n = minutos desde o início; maior n = mais novo
const r = (n: number, v = 0): R => ({ id: `r${String(n).padStart(3, '0')}`, createdAt: new Date(Date.UTC(2026, 11, 10, 0, n)).toISOString(), v });
const pagina = (de: number, ate: number, proximo: string | null): PaginaDaApi<R> => ({
  registros: Array.from({ length: de - ate + 1 }, (_, i) => r(de - i)),
  proximo,
});
const ids = (e: { itens: R[] }) => e.itens.map((x) => x.id);

test('primeira carga e «carregar mais» juntam as páginas, do mais novo ao mais velho, com o cursor da mais funda', () => {
  let e = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(100, 51, 'c51'));
  assert.equal(e.itens.length, 50);
  assert.equal(e.cursor, 'c51');
  assert.equal(e.haMais, true);
  e = aplicarMais(e, 'k', pagina(50, 1, 'c1'));
  assert.equal(e.itens.length, 100);
  assert.equal(e.itens[0]!.id, 'r100');
  assert.equal(e.itens.at(-1)!.id, 'r001');
  assert.equal(e.cursor, 'c1');
  e = aplicarMais(e, 'k', { registros: [r(0)], proximo: null });
  assert.equal(e.haMais, false);
  assert.equal(e.itens.length, 101);
});

test('ATUALIZAÇÃO AUTOMÁTICA de 30 s: não perde o que foi carregado, não mexe no cursor, não duplica', () => {
  let e = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(100, 51, 'c51'));
  e = aplicarMais(e, 'k', pagina(50, 1, 'c1'));
  // 30 s depois: 3 registros novos; a cabeça agora é 103..54
  e = aplicarCabeca(e, 'k', pagina(103, 54, 'c54'));
  assert.equal(e.itens.length, 103); // 100 + 3 novos, nenhum duplicado, nenhum perdido
  assert.equal(e.itens[0]!.id, 'r103');
  assert.equal(e.itens.at(-1)!.id, 'r001');
  assert.equal(e.cursor, 'c1', 'o cursor continua na página mais funda');
  assert.equal(e.lacuna, false);
  assert.deepEqual(ids(e), [...new Set(ids(e))]);
});

test('atualização traz o dado novo do mesmo id (o registro pode ter mudado)', () => {
  let e = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(5, 1, null));
  e = aplicarCabeca(e, 'k', { registros: [r(5, 9)], proximo: null });
  assert.equal(e.itens.find((x) => x.id === 'r005')!.v, 9);
  assert.equal(e.itens.length, 5);
});

test('cabeça sem nada novo (página vazia) não esvazia a lista', () => {
  let e = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(5, 1, null));
  e = aplicarCabeca(e, 'k', { registros: [], proximo: null });
  assert.equal(e.itens.length, 5);
});

test('LACUNA: chegaram mais novos do que cabe numa página entre duas atualizações: avisa, e não apaga o que havia', () => {
  let e = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(100, 51, 'c51'));
  e = aplicarCabeca(e, 'k', pagina(200, 151, 'c151')); // 151 é mais novo que o 100 já visto: há 101..150 que não vieram
  assert.equal(e.lacuna, true);
  assert.equal(e.itens.length, 100);
  // cabeça que ENCOSTA no que já se tinha não é lacuna
  let f = aplicarCabeca(listaVazia<R>('k'), 'k', pagina(100, 51, 'c51'));
  f = aplicarCabeca(f, 'k', pagina(120, 71, 'c71'));
  assert.equal(f.lacuna, false);
});

test('mudou a chave (clínica, canal ou período): recomeça do zero; resposta de «mais» da chave antiga é descartada', () => {
  let e = aplicarCabeca(listaVazia<R>('a'), 'a', pagina(100, 51, 'c51'));
  const emOutra = aplicarCabeca(e, 'b', pagina(10, 6, 'c6'));
  assert.equal(emOutra.chave, 'b');
  assert.equal(emOutra.itens.length, 5);
  assert.equal(emOutra.cursor, 'c6');
  // a página 2 da chave «a» chega depois de ter trocado para «b»: não entra
  const tarde = aplicarMais(emOutra, 'a', pagina(50, 1, 'c1'));
  assert.equal(tarde, emOutra);
  e = aplicarMais(e, 'a', pagina(50, 1, null));
  assert.equal(e.haMais, false);
});
