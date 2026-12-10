// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/paginacao-registros.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aplicarCabeca, aplicarMais, carregarMaisDaChave, listaVazia, temMaisPaginas, listaVisivel, semCarregarMais, type PaginaDaApi } from './paginacao-registros.ts';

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

test('SEM QUADRO VAZIO: a lista visível já tem a primeira página no mesmo quadro em que a consulta fica «ok» (o efeito ainda não rodou)', () => {
  const guardada = listaVazia<R>('A'); // o que o estado guardado tem antes do efeito
  const v = listaVisivel(guardada, 'A', pagina(3, 1, null));
  assert.deepEqual(ids(v), ['r003', 'r002', 'r001']); // sem isto: [] e a tela dizia «Nenhum registro» por um quadro
  // resposta realmente vazia: aí sim vazia
  assert.deepEqual(ids(listaVisivel(guardada, 'A', { registros: [], proximo: null })), []);
  // sem resposta ainda: vazia (a tela está em «carregando»)
  assert.deepEqual(ids(listaVisivel(guardada, 'A', null)), []);
});

test('lista guardada de OUTRA chave nunca aparece sob a chave nova', () => {
  const daClinicaA = aplicarCabeca(listaVazia<R>('A'), 'A', pagina(3, 1, 'p'));
  assert.deepEqual(ids(listaVisivel(daClinicaA, 'B', null)), []);
  assert.deepEqual(ids(listaVisivel(daClinicaA, 'B', pagina(9, 8, null))), ['r009', 'r008']);
  // idempotente: a primeira página chegando de novo não duplica nem tira o que «carregar mais» trouxe
  const comMais = aplicarMais(daClinicaA, 'A', pagina(0, 0, null));
  assert.deepEqual(ids(listaVisivel(comMais, 'A', pagina(3, 1, 'p'))), ['r003', 'r002', 'r001', 'r000']);
});

test('«carregar mais» carregando ou com erro NÃO vaza para a lista da clínica nova', () => {
  const daA = { chave: 'A', carregando: true, erro: new Error('falhou na A') };
  assert.equal(carregarMaisDaChave(daA, 'A'), daA);
  const naB = carregarMaisDaChave(daA, 'B');
  assert.deepEqual(naB, semCarregarMais('B'));
  assert.equal(naB.carregando, false);
  assert.equal(naB.erro, null);
});

test('`proximo` nulo, ausente ou vazio é o fim da lista: sem «Carregar mais» e sem cursor', () => {
  assert.equal(temMaisPaginas(null), false);
  assert.equal(temMaisPaginas(undefined), false);
  assert.equal(temMaisPaginas(''), false);
  assert.equal(temMaisPaginas('2026-12-10T00:00:00.000Z|r001'), true);
  for (const proximo of ['', undefined as unknown as null, null]) {
    const e = aplicarCabeca(listaVazia<R>('A'), 'A', { registros: [r(2), r(1)], proximo });
    assert.equal(e.haMais, false);
    assert.equal(e.cursor, null);
    const m = aplicarMais(aplicarCabeca(listaVazia<R>('A'), 'A', pagina(5, 4, 'c')), 'A', { registros: [r(3)], proximo });
    assert.equal(m.haMais, false);
    assert.equal(m.cursor, null);
  }
});
