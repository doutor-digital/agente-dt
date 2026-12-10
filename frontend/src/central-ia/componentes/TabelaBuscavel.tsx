import { useEffect, useId, useReducer, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { EstadoVazio } from './Estados';
import { ESTADO_INICIAL, guardarEstado, reconciliar, recuperarEstado, reduzir, visaoDaTabela, type ValorOrdenavel } from '../tabela';

export interface ColunaDaTabela<L> {
  id: string;
  titulo: string;
  celula: (linha: L) => ReactNode;
  alinhar?: 'esquerda' | 'direita';
  /** Some em tela estreita (celular): a linha continua legível com as colunas que ficam. */
  ocultarNoCelular?: boolean;
  classe?: string;
  /** Valor pelo qual a coluna ordena. Sem isto a coluna não é ordenável. */
  ordenar?: (linha: L) => ValorOrdenavel;
}

/**
 * Tabela com busca e paginação. A busca é no navegador, sobre as linhas já carregadas — o texto «Procurando em N
 * registros carregados» deixa isso claro, para ninguém achar que a busca varreu o banco inteiro.
 *
 * Busca, ordem e página SOBREVIVEM à atualização automática (as linhas mudam a cada 30 s): só voltam à página 1 quando a
 * pessoa muda a busca, a ordem ou os filtros (`chaveDosFiltros`). Com `idDoEstado` o estado também sobrevive a sair da
 * tela e voltar (no celular, «Voltar para a lista»). Regras puras e testadas em `../tabela.ts`.
 */
export function TabelaBuscavel<L>({
  rotulo,
  linhas,
  colunas,
  chaveDe,
  textoDeBusca,
  placeholderDaBusca = 'Buscar',
  tamanhoDaPagina = 10,
  selecionadoId,
  aoEscolher,
  vazio,
  nomeDoItem = ['registro', 'registros'],
  idDoEstado,
  chaveDosFiltros = '',
}: {
  rotulo: string;
  linhas: L[];
  colunas: ColunaDaTabela<L>[];
  chaveDe: (linha: L) => string;
  textoDeBusca: (linha: L) => string;
  placeholderDaBusca?: string;
  tamanhoDaPagina?: number;
  selecionadoId?: string | null;
  aoEscolher?: (linha: L) => void;
  /** O que mostrar quando NÃO há linha nenhuma (sem filtro, sem busca). */
  vazio?: ReactNode;
  nomeDoItem?: [string, string];
  /** Nome sob o qual lembrar busca, ordem e página ao sair e voltar para esta tabela. */
  idDoEstado?: string;
  /** Identifica o conjunto de filtros que gerou as linhas. Mudou = página 1. Mudança só nas linhas (refresh) não conta. */
  chaveDosFiltros?: string;
}) {
  // Este componente não decide nada sobre página, busca ou ordem: despacha as ações da pessoa para `reduzir` e desenha o que
  // `visaoDaTabela` devolve (ambos em `../tabela.ts`, testados). Mudança só nas `linhas` (atualização automática) não passa por lá.
  const [guardado, despachar] = useReducer(reduzir, undefined, () => (idDoEstado ? recuperarEstado(idDoEstado) : ESTADO_INICIAL));
  const estado = reconciliar(guardado, chaveDosFiltros);
  // A chave NOVA precisa ficar guardada: sem isto, filtro A → B → A (sem nenhuma ação da pessoa no meio) deixava a chave guardada
  // em A e a tabela voltava à página antiga. Despachar durante a renderização é permitido para o estado do próprio componente.
  if (guardado.chave !== chaveDosFiltros) despachar({ tipo: 'chave', chave: chaveDosFiltros });
  const { busca, ordem } = estado;
  const idBusca = useId();

  useEffect(() => {
    if (idDoEstado) guardarEstado(idDoEstado, estado);
  }, [idDoEstado, estado]);

  const setBusca = (valor: string) => despachar({ tipo: 'busca', valor, chave: chaveDosFiltros });
  const setPagina = (valor: number) => despachar({ tipo: 'pagina', valor, chave: chaveDosFiltros });
  const ordenarPor = (coluna: string) => despachar({ tipo: 'ordem', coluna, chave: chaveDosFiltros });

  const { filtradas, ordenadas, visiveis, paginaSegura, totalDePaginas, de, ate } = visaoDaTabela(linhas, estado, {
    textoDeBusca,
    valorDeOrdem: (coluna) => colunas.find((c) => c.id === coluna)?.ordenar,
    tamanhoDaPagina,
  });

  return (
    <div className="space-y-3">
      <div className="relative">
        <label htmlFor={idBusca} className="sr-only">
          {placeholderDaBusca}
        </label>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          id={idBusca}
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder={placeholderDaBusca}
          autoComplete="off"
          className="h-10 pl-9 pr-9"
        />
        {busca && (
          <button
            type="button"
            onClick={() => setBusca('')}
            aria-label="Limpar a busca"
            className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {linhas.length === 0 ? (
        (vazio ?? <EstadoVazio titulo={`Nenhum ${nomeDoItem[0]} para mostrar`} compacto />)
      ) : filtradas.length === 0 ? (
        <EstadoVazio titulo={`Nenhum ${nomeDoItem[0]} encontrado`} compacto>
          Nada combina com «{busca}» no que foi carregado ({linhas.length.toLocaleString('pt-BR')} no total).{' '}
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setBusca('')}>
            Limpar a busca
          </button>
        </EstadoVazio>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table aria-label={rotulo}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {colunas.map((c) => (
                  <TableHead
                    key={c.id}
                    aria-sort={ordem?.coluna === c.id ? (ordem.direcao === 'asc' ? 'ascending' : 'descending') : c.ordenar ? 'none' : undefined}
                    className={cn(
                      'h-9 text-[11px] font-medium uppercase tracking-wider text-muted-foreground',
                      c.alinhar === 'direita' && 'text-right',
                      c.ocultarNoCelular && 'hidden sm:table-cell',
                      c.classe,
                    )}
                  >
                    {c.ordenar ? (
                      <button
                        type="button"
                        onClick={() => ordenarPor(c.id)}
                        className={cn('-mx-1 inline-flex min-h-8 items-center gap-1 rounded px-1 uppercase tracking-wider hover:text-foreground', ordem?.coluna === c.id && 'text-foreground')}
                        title={`Ordenar por ${c.titulo.toLowerCase()}`}
                      >
                        {c.titulo}
                        {ordem?.coluna === c.id && (ordem.direcao === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
                      </button>
                    ) : (
                      c.titulo
                    )}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visiveis.map((linha) => {
                const id = chaveDe(linha);
                const ativa = selecionadoId === id;
                return (
                  <TableRow
                    key={id}
                    data-state={ativa ? 'selected' : undefined}
                    aria-selected={aoEscolher ? ativa : undefined}
                    tabIndex={aoEscolher ? 0 : undefined}
                    onClick={aoEscolher ? () => aoEscolher(linha) : undefined}
                    onKeyDown={
                      aoEscolher
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              aoEscolher(linha);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      'min-h-11',
                      aoEscolher && 'cursor-pointer focus-visible:bg-accent focus-visible:outline-offset-[-2px]',
                      ativa && 'bg-accent shadow-[inset_2px_0_0_var(--primary)]',
                    )}
                  >
                    {colunas.map((c) => (
                      <TableCell
                        key={c.id}
                        className={cn(
                          'py-2.5 text-[13px]',
                          c.alinhar === 'direita' && 'text-right',
                          c.ocultarNoCelular && 'hidden sm:table-cell',
                          c.classe,
                        )}
                      >
                        {c.celula(linha)}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {ordenadas.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
          <span aria-live="polite">
            {de.toLocaleString('pt-BR')}–{ate.toLocaleString('pt-BR')} de {ordenadas.length.toLocaleString('pt-BR')}
            {busca ? ` (busca no que foi carregado: ${linhas.length.toLocaleString('pt-BR')})` : ''}
          </span>
          {totalDePaginas > 1 && (
            <div className="flex items-center gap-1">
              <Button variant="outline" size="sm" className="h-9 gap-1 px-2.5" disabled={paginaSegura === 0} onClick={() => setPagina(paginaSegura - 1)}>
                <ChevronLeft className="size-4" aria-hidden /> Anterior
              </Button>
              <span className="min-w-16 text-center tabular-nums">
                {paginaSegura + 1} / {totalDePaginas}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-1 px-2.5"
                disabled={paginaSegura >= totalDePaginas - 1}
                onClick={() => setPagina(paginaSegura + 1)}
              >
                Próxima <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
