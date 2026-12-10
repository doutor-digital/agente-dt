// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/navegacao.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aplicarParametros, modoDaNavegacao } from './navegacao.ts';

const q = (s: string) => new URLSearchParams(s);

test('abrir o detalhe a partir da lista EMPILHA (o Voltar do aparelho volta à lista, não sai do módulo)', () => {
  assert.equal(modoDaNavegacao(q(''), q('execucao=a')), 'push');
});

test('«Voltar para a lista» também empilha: a lista é uma tela própria', () => {
  assert.equal(modoDaNavegacao(q('execucao=a&chamada=c1'), aplicarParametros(q('execucao=a&chamada=c1'), { execucao: null, chamada: null })), 'push');
});

test('trocar de chamada ou de execução DENTRO do detalhe só troca a entrada atual', () => {
  assert.equal(modoDaNavegacao(q('execucao=a'), q('execucao=a&chamada=c2')), 'replace');
  assert.equal(modoDaNavegacao(q('execucao=a'), q('execucao=b')), 'replace');
  assert.equal(modoDaNavegacao(q(''), q('')), 'replace');
});

test('aplicarParametros põe, troca e remove sem tocar nos outros', () => {
  const r = aplicarParametros(q('execucao=a&x=1'), { execucao: 'b', chamada: 'c', x: null });
  assert.equal(r.toString(), 'execucao=b&chamada=c');
});
