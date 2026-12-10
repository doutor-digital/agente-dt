// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/navegacao.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARCA_DO_DETALHE, aplicarParametros, entradaEhDoDetalhe, modoDaNavegacao, slugCanonico, temDetalhe } from './navegacao.ts';

const q = (s: string) => new URLSearchParams(s);
const marcado = { [MARCA_DO_DETALHE]: true };

test('abrir o detalhe a partir da lista EMPILHA (o Voltar do aparelho volta à lista, não sai do módulo)', () => {
  assert.equal(modoDaNavegacao(q(''), q('execucao=a'), null), 'push');
});

test('«Voltar para a lista» VOLTA no histórico: o detalhe fechado sai do caminho do Voltar do aparelho', () => {
  assert.equal(modoDaNavegacao(q('execucao=a&chamada=c1'), q(''), marcado), 'voltar');
});

test('detalhe aberto por link direto (sem entrada da lista atrás): fechar só substitui, não sai da Central', () => {
  assert.equal(modoDaNavegacao(q('execucao=a'), q(''), null), 'replace');
  assert.equal(modoDaNavegacao(q('execucao=a'), q(''), { outra: 1 }), 'replace');
});

test('sequência completa: abrir, fechar e apertar Voltar não reabre a execução', () => {
  // histórico simulado: [lista]
  const pilha: Array<{ url: string; state: unknown }> = [{ url: '', state: null }];
  let i = 0;
  const aplicar = (params: Record<string, string | null>) => {
    const antes = q(pilha[i]!.url);
    const depois = aplicarParametros(antes, params);
    const modo = modoDaNavegacao(antes, depois, pilha[i]!.state);
    if (modo === 'push') {
      pilha.splice(i + 1);
      pilha.push({ url: depois.toString(), state: marcado });
      i++;
    } else if (modo === 'voltar') i--;
    else pilha[i] = { url: depois.toString(), state: pilha[i]!.state };
  };
  aplicar({ execucao: 'a' }); // abre
  aplicar({ chamada: 'c2' }); // troca de chamada: substitui
  assert.equal(pilha.length, 2);
  aplicar({ execucao: null, chamada: null }); // botão «Voltar para a lista»
  assert.equal(pilha[i]!.url, '');
  i--; // Voltar do aparelho: sai da lista para a tela de antes (não reabre a execução)
  assert.equal(i, -1);
});

test('trocar de chamada ou de execução DENTRO do detalhe só troca a entrada atual', () => {
  assert.equal(modoDaNavegacao(q('execucao=a'), q('execucao=a&chamada=c2'), marcado), 'replace');
  assert.equal(modoDaNavegacao(q('execucao=a'), q('execucao=b'), marcado), 'replace');
  assert.equal(modoDaNavegacao(q(''), q(''), null), 'replace');
});

test('entradaEhDoDetalhe só aceita a marca exata', () => {
  assert.equal(entradaEhDoDetalhe(marcado), true);
  assert.equal(entradaEhDoDetalhe(null), false);
  assert.equal(entradaEhDoDetalhe('x'), false);
  assert.equal(entradaEhDoDetalhe({ [MARCA_DO_DETALHE]: 'sim' }), false);
});

test('aplicarParametros põe, troca e remove sem tocar nos outros', () => {
  const r = aplicarParametros(q('execucao=a&x=1'), { execucao: 'b', chamada: 'c', x: null });
  assert.equal(r.toString(), 'execucao=b&chamada=c');
});

test('endereço antigo /modelos leva a modelos-de-mensagem; os demais ficam como estão', () => {
  assert.equal(slugCanonico('modelos'), 'modelos-de-mensagem');
  assert.equal(slugCanonico('modelos-de-mensagem'), 'modelos-de-mensagem');
  assert.equal(slugCanonico('linha-do-tempo'), 'linha-do-tempo');
  assert.equal(slugCanonico(undefined), undefined);
  assert.equal(slugCanonico('toString'), 'toString'); // nada herdado do Object
});

test('o registro de montagem é um detalhe como a execução: abrir empilha, fechar volta, trocar de registro substitui', () => {
  assert.equal(temDetalhe(q('visao=montagem&registro=r1')), true);
  assert.equal(temDetalhe(q('visao=montagem')), false);
  assert.equal(modoDaNavegacao(q('visao=montagem'), q('visao=montagem&registro=r1'), null), 'push');
  assert.equal(modoDaNavegacao(q('visao=montagem&registro=r1'), q('visao=montagem'), marcado), 'voltar');
  assert.equal(modoDaNavegacao(q('visao=montagem&registro=r1'), q('visao=montagem&registro=r2'), marcado), 'replace');
  // da execução para o registro (ou o contrário) continua dentro de um detalhe: substitui
  assert.equal(modoDaNavegacao(q('execucao=a'), q('registro=r1'), marcado), 'replace');
});
