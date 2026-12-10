/**
 * Estado e contas da tabela da Central (busca, ordem, página). Puro e testado (`tabela.test.ts`).
 *
 * Regra: o estado SOBREVIVE à atualização automática (a lista é buscada de novo a cada 30 s com linhas novas).
 * Só volta à página 1 quando o USUÁRIO muda a busca, a ordem ou os filtros (`chave` do conjunto).
 */

export type Direcao = 'asc' | 'desc';

export interface EstadoDaTabela {
  busca: string;
  /** Começa em 0. */
  pagina: number;
  ordem: { coluna: string; direcao: Direcao } | null;
  /** Identifica o conjunto de filtros que gerou as linhas; mudou = outro conjunto, volta à página 1. */
  chave: string;
}

export const ESTADO_INICIAL: EstadoDaTabela = { busca: '', pagina: 0, ordem: null, chave: '' };

export function mudarBusca(e: EstadoDaTabela, busca: string): EstadoDaTabela {
  return busca === e.busca ? e : { ...e, busca, pagina: 0 };
}

/** Clicar na coluna: nova coluna começa crescente; a mesma alterna crescente → decrescente → sem ordem. */
export function mudarOrdem(e: EstadoDaTabela, coluna: string): EstadoDaTabela {
  const o = e.ordem;
  if (!o || o.coluna !== coluna) return { ...e, ordem: { coluna, direcao: 'asc' }, pagina: 0 };
  if (o.direcao === 'asc') return { ...e, ordem: { coluna, direcao: 'desc' }, pagina: 0 };
  return { ...e, ordem: null, pagina: 0 };
}

export function irParaPagina(e: EstadoDaTabela, pagina: number): EstadoDaTabela {
  return { ...e, pagina: Math.max(0, pagina) };
}

/** Mudou o conjunto de filtros? Volta à página 1 e MANTÉM busca e ordem. Mesma chave: não mexe em nada. */
export function reconciliar(e: EstadoDaTabela, chave: string): EstadoDaTabela {
  return e.chave === chave ? e : { ...e, chave, pagina: 0 };
}

export interface Paginacao {
  paginaSegura: number;
  totalDePaginas: number;
  inicio: number;
  fim: number;
  /** 1-based, para mostrar «1–10 de 200». 0 quando não há linha. */
  de: number;
  ate: number;
}

/** A página pedida pode não existir mais (a lista encolheu): usa a última, sem alterar o estado guardado. */
export function paginar(total: number, pagina: number, tamanho: number): Paginacao {
  const totalDePaginas = Math.max(1, Math.ceil(total / tamanho));
  const paginaSegura = Math.min(Math.max(0, pagina), totalDePaginas - 1);
  const inicio = paginaSegura * tamanho;
  const fim = Math.min(total, inicio + tamanho);
  return { paginaSegura, totalDePaginas, inicio, fim, de: total === 0 ? 0 : inicio + 1, ate: fim };
}

export type ValorOrdenavel = string | number | null | undefined;

/** Ordenação estável; vazio (null) vai sempre para o fim, em qualquer direção. */
export function ordenarLinhas<L>(linhas: L[], valorDe: (l: L) => ValorOrdenavel, direcao: Direcao): L[] {
  const sinal = direcao === 'asc' ? 1 : -1;
  return linhas
    .map((l, i) => ({ l, i, v: valorDe(l) }))
    .sort((a, b) => {
      const av = a.v ?? null;
      const bv = b.v ?? null;
      if (av === null && bv === null) return a.i - b.i;
      if (av === null) return 1;
      if (bv === null) return -1;
      const c = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'pt-BR');
      return c !== 0 ? c * sinal : a.i - b.i;
    })
    .map((x) => x.l);
}

// ---- memória entre telas ---------------------------------------------------------------------------------------------
// No celular a lista some enquanto o detalhe está aberto; ao «Voltar para a lista» a pessoa tem de reencontrar a página,
// a busca e a ordem onde deixou. A memória vive no módulo (dura a sessão da aba) e é indexada pelo `id` de cada tabela.
const memoria = new Map<string, EstadoDaTabela>();

export function guardarEstado(id: string, e: EstadoDaTabela): void {
  memoria.set(id, e);
}
export function recuperarEstado(id: string): EstadoDaTabela {
  return memoria.get(id) ?? ESTADO_INICIAL;
}
export function esquecerEstados(): void {
  memoria.clear();
}
