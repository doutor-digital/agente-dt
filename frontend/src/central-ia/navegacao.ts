/**
 * Regra do histórico do navegador dentro da Central (pura, testada em `navegacao.test.ts`).
 *
 * No celular a lista e o detalhe são TELAS diferentes:
 *  - ABRIR o detalhe empilha uma entrada marcada (`MARCA_DO_DETALHE`), para o Voltar do aparelho voltar à lista;
 *  - FECHAR pelo botão da tela VOLTA no histórico (a entrada do detalhe sai do caminho), em vez de empilhar outra: assim o
 *    Voltar do aparelho depois disso não reabre a execução que acabou de ser fechada. Se o detalhe não foi aberto por nós
 *    (link direto), não há entrada da lista atrás: aí só substitui a atual;
 *  - trocar de execução ou de chamada DENTRO do detalhe só troca a entrada atual.
 */
export const MARCA_DO_DETALHE = 'central-ia:detalhe';

export type AcaoDoHistorico = 'push' | 'replace' | 'voltar';

/** O `history.state` guarda a marca? */
export function entradaEhDoDetalhe(estadoDoHistorico: unknown): boolean {
  return typeof estadoDoHistorico === 'object' && estadoDoHistorico !== null && (estadoDoHistorico as Record<string, unknown>)[MARCA_DO_DETALHE] === true;
}

/** O detalhe está aberto? Uma execução (`execucao`) ou um registro de montagem (`registro`). */
export function temDetalhe(q: URLSearchParams): boolean {
  return !!q.get('execucao') || !!q.get('registro');
}

export function modoDaNavegacao(antes: URLSearchParams, depois: URLSearchParams, estadoDoHistorico: unknown): AcaoDoHistorico {
  const tinha = temDetalhe(antes);
  const tem = temDetalhe(depois);
  if (!tinha && tem) return 'push';
  if (tinha && !tem) return entradaEhDoDetalhe(estadoDoHistorico) ? 'voltar' : 'replace';
  return 'replace';
}

export function aplicarParametros(atual: URLSearchParams, params: Record<string, string | null | undefined>): URLSearchParams {
  const q = new URLSearchParams(atual);
  for (const [k, v] of Object.entries(params)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  return q;
}

/** Endereços que já existiram e mudaram de nome. O endereço antigo leva ao módulo novo, em vez de cair em silêncio na Visão geral. */
const SLUGS_ANTIGOS: Record<string, string> = { modelos: 'modelos-de-mensagem' };

export function slugCanonico(slug: string | undefined): string | undefined {
  return slug !== undefined && Object.hasOwn(SLUGS_ANTIGOS, slug) ? SLUGS_ANTIGOS[slug] : slug;
}
