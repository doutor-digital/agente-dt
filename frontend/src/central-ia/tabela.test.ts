// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/tabela.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESTADO_INICIAL, esquecerEstados, guardarEstado, irParaPagina, mudarBusca, mudarOrdem, ordenarLinhas, paginar, reconciliar, recuperarEstado, reduzir, visaoDaTabela, type EstadoDaTabela } from './tabela.ts';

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

// ---- a ligação do componente: ele só despacha ações e desenha a visão ----------------------------------------------------
const CFG = {
  textoDeBusca: (l: { nome: string }) => l.nome,
  valorDeOrdem: (c: string) => (c === 'nome' ? (l: { nome: string }) => l.nome : undefined),
  tamanhoDaPagina: 10,
};
const linhasDe = (n: number, prefixo = 'item') => Array.from({ length: n }, (_, i) => ({ nome: `${prefixo} ${String(i).padStart(3, '0')}` }));

test('REFRESH: linhas novas (mesmo conjunto de filtros) mantêm página, busca e ordem; nenhuma ação os zera', () => {
  const k = 'rede|todos';
  let e: EstadoDaTabela = reduzir(ESTADO_INICIAL, { tipo: 'busca', valor: 'item', chave: k });
  e = reduzir(e, { tipo: 'ordem', coluna: 'nome', chave: k });
  e = reduzir(e, { tipo: 'pagina', valor: 6, chave: k });
  const antes = visaoDaTabela(linhasDe(100), e, CFG);
  assert.equal(antes.paginaSegura, 6);
  // 30 s depois: outro array, linhas novas, mesmo estado
  const depois = visaoDaTabela(linhasDe(103, 'item'), e, CFG);
  assert.equal(depois.paginaSegura, 6);
  assert.equal(depois.de, 61);
  assert.equal(e.busca, 'item');
  assert.deepEqual(e.ordem, { coluna: 'nome', direcao: 'asc' });
  // e uma ação do usuário com a MESMA chave não perde nada além do que pediu
  assert.equal(reduzir(e, { tipo: 'pagina', valor: 7, chave: k }).busca, 'item');
});

test('ações do usuário: buscar volta à página 1; outra chave de filtros volta à página 1 mantendo busca e ordem', () => {
  const k = 'a';
  let e = reduzir(reduzir(ESTADO_INICIAL, { tipo: 'pagina', valor: 4, chave: k }), { tipo: 'ordem', coluna: 'nome', chave: k });
  assert.equal(e.pagina, 0); // ordenar volta à 1
  e = reduzir(e, { tipo: 'pagina', valor: 3, chave: k });
  assert.equal(reduzir(e, { tipo: 'busca', valor: 'x', chave: k }).pagina, 0);
  const outra = reduzir(e, { tipo: 'pagina', valor: 3, chave: 'b' });
  assert.equal(outra.pagina, 3); // a página pedida vale; a reconciliação zerou antes e a ação aplicou depois
  assert.equal(reduzir(e, { tipo: 'busca', valor: '', chave: 'b' }).pagina, 0);
});

test('visão: busca por todas as palavras sem acento, ordem e página saem do estado', () => {
  const linhas = [{ nome: 'Ação Norte' }, { nome: 'acao sul' }, { nome: 'Zeta' }];
  const e: EstadoDaTabela = { busca: 'ACAO', pagina: 0, ordem: { coluna: 'nome', direcao: 'desc' }, chave: '' };
  const v = visaoDaTabela(linhas, e, CFG);
  assert.deepEqual(v.visiveis.map((l) => l.nome), ['acao sul', 'Ação Norte']);
  assert.equal(v.filtradas.length, 2);
  // página que deixou de existir: usa a última, sem mexer no estado
  const longe = visaoDaTabela(linhasDe(25), { ...ESTADO_INICIAL, pagina: 9 }, CFG);
  assert.equal(longe.paginaSegura, 2);
  assert.equal(longe.visiveis.length, 5);
});

test('filtro A → B → A: a tabela NÃO volta à página antiga (a chave nova fica guardada)', () => {
  let guardado: EstadoDaTabela = reduzir(ESTADO_INICIAL, { tipo: 'pagina', valor: 3, chave: 'A' });
  assert.equal(guardado.pagina, 3);
  // o componente nota a chave nova e despacha `chave`, sem a pessoa tocar na tabela
  guardado = reduzir(guardado, { tipo: 'chave', chave: 'B' });
  assert.equal(guardado.pagina, 0);
  assert.equal(guardado.chave, 'B');
  guardado = reduzir(guardado, { tipo: 'chave', chave: 'A' });
  assert.equal(guardado.chave, 'A');
  assert.equal(guardado.pagina, 0); // sem a ação `chave` a chave guardada ficava em «A» e a página 3 voltava
  // mesma chave: nada muda (a atualização de 30 s não passa por aqui)
  const p5 = irParaPagina(guardado, 5);
  assert.equal(reduzir(p5, { tipo: 'chave', chave: 'A' }), p5);
  // busca e ordem sobrevivem à troca de filtro
  const comBusca = reduzir(guardado, { tipo: 'busca', valor: 'norte', chave: 'A' });
  assert.equal(reduzir(reduzir(comBusca, { tipo: 'chave', chave: 'B' }), { tipo: 'chave', chave: 'A' }).busca, 'norte');
});
