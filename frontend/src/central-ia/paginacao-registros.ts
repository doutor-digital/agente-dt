/**
 * Lista paginada por CURSOR com atualização automática (pura, testada em `paginacao-registros.test.ts`).
 *
 * A primeira página («cabeça», as mais recentes) é buscada de novo a cada 30 s; as páginas seguintes vêm do botão «Carregar
 * mais» e usam o `proximo` devolvido pela API. A atualização AUTOMÁTICA nunca joga fora o que já foi carregado e nunca volta
 * ao topo: ela só ACRESCENTA ao que se viu (união por `id`). Mudar a chave (clínica, canal, período) recomeça do zero.
 */
export interface ComId {
  id: string;
  createdAt: string;
}

export interface PaginaDaApi<T> {
  registros: T[];
  proximo: string | null;
}

export interface EstadoDaListaPaginada<T extends ComId> {
  /** Identifica o conjunto de filtros que gerou a lista. */
  chave: string;
  /** Do mais novo para o mais velho. */
  itens: T[];
  /** O `antes` da próxima página: o `proximo` da página MAIS FUNDA já carregada. */
  cursor: string | null;
  haMais: boolean;
  /**
   * Chegaram mais registros novos, entre duas atualizações, do que cabe numa página: os do meio NÃO foram carregados. A tela
   * avisa (não esconde). Fica ligado até a chave mudar.
   */
  lacuna: boolean;
}

/** `proximo` nulo, ausente ou vazio = fim da lista (hoje o backend manda `null`). */
export const temMaisPaginas = (proximo: string | null | undefined): proximo is string => typeof proximo === 'string' && proximo !== '';

export function listaVazia<T extends ComId>(chave: string): EstadoDaListaPaginada<T> {
  return { chave, itens: [], cursor: null, haMais: false, lacuna: false };
}

const depois = (a: ComId, b: ComId): number => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.createdAt < b.createdAt ? 1 : -1);

function uniao<T extends ComId>(antigos: T[], novos: T[]): T[] {
  const mapa = new Map<string, T>();
  for (const r of antigos) mapa.set(r.id, r);
  for (const r of novos) mapa.set(r.id, r); // o dado mais recente do mesmo id vale
  return [...mapa.values()].sort(depois);
}

/** A página de cima (a atualização automática, e também a primeira carga). */
export function aplicarCabeca<T extends ComId>(estado: EstadoDaListaPaginada<T>, chave: string, pagina: PaginaDaApi<T>): EstadoDaListaPaginada<T> {
  const base = estado.chave === chave ? estado : listaVazia<T>(chave);
  if (base.itens.length === 0) return { ...base, itens: [...pagina.registros].sort(depois), cursor: temMaisPaginas(pagina.proximo) ? pagina.proximo : null, haMais: temMaisPaginas(pagina.proximo), lacuna: false };
  if (pagina.registros.length === 0) return base;
  const maisNovoJaVisto = base.itens[0]!;
  const maisVelhoDaPagina = [...pagina.registros].sort(depois).at(-1)!;
  // A página cheia (`proximo` ≠ null) cujo registro mais velho ainda é MAIS NOVO que o mais novo já visto não se encosta no
  // que temos: há registros no meio que não vieram.
  const lacuna = base.lacuna || (temMaisPaginas(pagina.proximo) && depois(maisVelhoDaPagina, maisNovoJaVisto) < 0);
  return { ...base, itens: uniao(base.itens, pagina.registros), lacuna };
}

/** «Carregar mais»: a página seguinte pelo cursor. Se a chave mudou no meio do caminho, a resposta é jogada fora. */
export function aplicarMais<T extends ComId>(estado: EstadoDaListaPaginada<T>, chave: string, pagina: PaginaDaApi<T>): EstadoDaListaPaginada<T> {
  if (estado.chave !== chave) return estado;
  return { ...estado, itens: uniao(estado.itens, pagina.registros), cursor: temMaisPaginas(pagina.proximo) ? pagina.proximo : null, haMais: temMaisPaginas(pagina.proximo) };
}

/**
 * A lista que a tela mostra AGORA: a guardada, se for da chave de agora (senão, vazia), já com a primeira página que chegou.
 * Calculada na renderização, sem esperar um efeito: antes, por um quadro a consulta já estava «ok» e a lista ainda vazia, e a
 * tela dizia «Nenhum registro» antes de a lista chegar. A união por `id` é idempotente, então repetir não duplica nada.
 */
export function listaVisivel<T extends ComId>(guardada: EstadoDaListaPaginada<T>, chave: string, cabeca: PaginaDaApi<T> | null): EstadoDaListaPaginada<T> {
  const base = guardada.chave === chave ? guardada : listaVazia<T>(chave);
  return cabeca ? aplicarCabeca(base, chave, cabeca) : base;
}

/** O «carregar mais» de uma chave: carregando e erro são DESTA lista, e não vazam para a lista da clínica nova. */
export interface EstadoDoCarregarMais {
  chave: string;
  carregando: boolean;
  erro: unknown;
}
export const semCarregarMais = (chave: string): EstadoDoCarregarMais => ({ chave, carregando: false, erro: null });

export function carregarMaisDaChave(estado: EstadoDoCarregarMais, chave: string): EstadoDoCarregarMais {
  return estado.chave === chave ? estado : semCarregarMais(chave);
}
