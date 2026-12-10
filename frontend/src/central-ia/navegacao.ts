/**
 * Regra do histórico do navegador dentro da Central (pura, testada em `navegacao.test.ts`).
 *
 * No celular a lista e o detalhe são TELAS diferentes. Abrir o detalhe (ou voltar à lista) tem de empilhar uma entrada,
 * senão o botão Voltar do aparelho sai do módulo em vez de voltar à lista. Já trocar de execução ou de chamada DENTRO do
 * detalhe só troca a entrada atual (senão o Voltar teria de passar por cada clique).
 */
export function modoDaNavegacao(antes: URLSearchParams, depois: URLSearchParams): 'push' | 'replace' {
  const tinha = !!antes.get('execucao');
  const tem = !!depois.get('execucao');
  return tinha !== tem ? 'push' : 'replace';
}

export function aplicarParametros(atual: URLSearchParams, params: Record<string, string | null | undefined>): URLSearchParams {
  const q = new URLSearchParams(atual);
  for (const [k, v] of Object.entries(params)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  return q;
}
