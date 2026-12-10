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

// ---- o que o componente usa --------------------------------------------------------------------------------------------
// O componente `TabelaBuscavel` NÃO decide nada sobre página, busca ou ordem: só despacha ações do usuário para `reduzir` e
// desenha o que `visaoDaTabela` devolve. Não existe ação «as linhas mudaram»: uma atualização automática não passa por aqui,
// então não há como zerar a página por causa dela. Quem quiser recolocar esse efeito terá de mexer neste arquivo, e o teste cai.

export type AcaoDaTabela =
  /** Os filtros mudaram (o componente despacha ao notar). Grava a chave NOVA no estado: voltar ao filtro anterior também é «mudou». */
  | { tipo: 'chave'; chave: string }
  | { tipo: 'busca'; valor: string; chave: string }
  | { tipo: 'ordem'; coluna: string; chave: string }
  | { tipo: 'pagina'; valor: number; chave: string };

export function reduzir(e: EstadoDaTabela, a: AcaoDaTabela): EstadoDaTabela {
  const base = reconciliar(e, a.chave);
  switch (a.tipo) {
    case 'chave':
      return base;
    case 'busca':
      return mudarBusca(base, a.valor);
    case 'ordem':
      return mudarOrdem(base, a.coluna);
    case 'pagina':
      return irParaPagina(base, a.valor);
  }
}

export function normalizarParaBusca(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export interface VisaoDaTabela<L> extends Paginacao {
  /** Depois da busca. */
  filtradas: L[];
  /** Depois da ordem. */
  ordenadas: L[];
  /** A página que aparece. */
  visiveis: L[];
}

/** Tudo que a tabela mostra, calculado só do estado e das linhas: busca (todas as palavras), ordem e página. */
export function visaoDaTabela<L>(
  linhas: L[],
  estado: EstadoDaTabela,
  { textoDeBusca, valorDeOrdem, tamanhoDaPagina }: { textoDeBusca: (l: L) => string; valorDeOrdem?: (coluna: string) => ((l: L) => ValorOrdenavel) | undefined; tamanhoDaPagina: number },
): VisaoDaTabela<L> {
  const termo = normalizarParaBusca(estado.busca.trim());
  const partes = termo ? termo.split(/\s+/) : [];
  const filtradas = partes.length === 0 ? linhas : linhas.filter((l) => {
    const alvo = normalizarParaBusca(textoDeBusca(l));
    return partes.every((p) => alvo.includes(p));
  });
  const fn = estado.ordem ? valorDeOrdem?.(estado.ordem.coluna) : undefined;
  const ordenadas = fn && estado.ordem ? ordenarLinhas(filtradas, fn, estado.ordem.direcao) : filtradas;
  const pag = paginar(ordenadas.length, estado.pagina, tamanhoDaPagina);
  return { ...pag, filtradas, ordenadas, visiveis: ordenadas.slice(pag.inicio, pag.fim) };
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
