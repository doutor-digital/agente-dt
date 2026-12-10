// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/tabela.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESTADO_INICIAL, esquecerEstados, guardarEstado, irParaPagina, mudarBusca, mudarOrdem, ordenarLinhas, paginar, reconciliar, recuperarEstado } from './tabela.ts';

test('atualização automática (mesma chave) NÃO tira o usuário da página 7', () => {
  let e = reconciliar(ESTADO_INICIAL, 'rede|todos');
  e = irParaPagina(e, 6);
  const depoisDe30s = reconciliar(e, 'rede|todos'); // chegaram linhas novas; a chave dos filtros é a mesma
  assert.equal(depoisDe30s.pagina, 6);
  assert.equal(depoisDe30s, e);
});

test('mudar filtro volta à página 1, mas mantém busca e ordem', () => {
  let e = reconciliar(ESTADO_INICIAL, 'a');
  e = mudarBusca(e, 'norte');
  e = mudarOrdem(e, 'duracao');
  e = irParaPagina(e, 3);
  const r = reconciliar(e, 'b');
  assert.equal(r.pagina, 0);
  assert.equal(r.busca, 'norte');
  assert.deepEqual(r.ordem, { coluna: 'duracao', direcao: 'asc' });
});

test('buscar e ordenar voltam à página 1; repetir a mesma busca não', () => {
  let e = irParaPagina(ESTADO_INICIAL, 4);
  assert.equal(mudarBusca(e, '').pagina, 4);
  assert.equal(mudarBusca(e, 'x').pagina, 0);
  assert.equal(mudarOrdem(e, 'c').pagina, 0);
  e = mudarOrdem(mudarOrdem(mudarOrdem(ESTADO_INICIAL, 'c'), 'c'), 'c');
  assert.equal(e.ordem, null); // asc → desc → sem ordem
});

test('paginar: lista que encolheu usa a última página sem quebrar', () => {
  assert.deepEqual(paginar(200, 6, 10), { paginaSegura: 6, totalDePaginas: 20, inicio: 60, fim: 70, de: 61, ate: 70 });
  assert.equal(paginar(25, 9, 10).paginaSegura, 2);
  assert.deepEqual(paginar(0, 0, 10), { paginaSegura: 0, totalDePaginas: 1, inicio: 0, fim: 0, de: 0, ate: 0 });
});

test('ordenarLinhas: estável, números e textos, vazio sempre no fim', () => {
  const l = [{ n: 'b', v: 2 }, { n: 'a', v: null }, { n: 'c', v: 1 }, { n: 'd', v: 2 }];
  assert.deepEqual(ordenarLinhas(l, (x) => x.v, 'asc').map((x) => x.n), ['c', 'b', 'd', 'a']);
  assert.deepEqual(ordenarLinhas(l, (x) => x.v, 'desc').map((x) => x.n), ['b', 'd', 'c', 'a']);
  assert.deepEqual(ordenarLinhas(l, (x) => x.n, 'asc').map((x) => x.n), ['a', 'b', 'c', 'd']);
});

test('memória entre telas: voltar para a lista reencontra a página, a busca e a ordem', () => {
  esquecerEstados();
  assert.deepEqual(recuperarEstado('execucoes'), ESTADO_INICIAL);
  const e = irParaPagina(mudarBusca(reconciliar(ESTADO_INICIAL, 'k'), 'sul'), 5);
  guardarEstado('execucoes', e);
  assert.deepEqual(recuperarEstado('execucoes'), e);
  assert.deepEqual(recuperarEstado('outra'), ESTADO_INICIAL);
});
