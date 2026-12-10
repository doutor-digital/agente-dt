import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { EstadoVazio } from './Estados';
import { guardarEstado, irParaPagina, mudarBusca, mudarOrdem, ordenarLinhas, paginar, reconciliar, recuperarEstado, type EstadoDaTabela, type ValorOrdenavel } from '../tabela';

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
  const [estado, setEstado] = useState<EstadoDaTabela>(() => reconciliar(idDoEstado ? recuperarEstado(idDoEstado) : { busca: '', pagina: 0, ordem: null, chave: chaveDosFiltros }, chaveDosFiltros));
  const { busca, ordem } = estado;
  const idBusca = useId();

  useEffect(() => setEstado((e) => reconciliar(e, chaveDosFiltros)), [chaveDosFiltros]);
  useEffect(() => {
    if (idDoEstado) guardarEstado(idDoEstado, estado);
  }, [idDoEstado, estado]);
  const setBusca = (b: string) => setEstado((e) => mudarBusca(e, b));

  const filtradas = useMemo(() => {
    const termo = normalizar(busca.trim());
    if (!termo) return linhas;
    const partes = termo.split(/\s+/);
    return linhas.filter((l) => {
      const alvo = normalizar(textoDeBusca(l));
      return partes.every((p) => alvo.includes(p));
    });
  }, [linhas, busca, textoDeBusca]);

  const colunaOrdenada = ordem ? colunas.find((c) => c.id === ordem.coluna && c.ordenar) : undefined;
  const ordenadas = useMemo(
    () => (colunaOrdenada?.ordenar && ordem ? ordenarLinhas(filtradas, colunaOrdenada.ordenar, ordem.direcao) : filtradas),
    [filtradas, colunaOrdenada, ordem],
  );

  // A página guardada pode não existir mais (a lista encolheu num refresh): mostra a última, sem mexer no que foi guardado.
  const { paginaSegura, totalDePaginas, inicio, fim, de, ate } = paginar(ordenadas.length, estado.pagina, tamanhoDaPagina);
  const setPagina = (p: number) => setEstado((e) => irParaPagina(e, p));
  const visiveis = ordenadas.slice(inicio, fim);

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
                        onClick={() => setEstado((e) => mudarOrdem(e, c.id))}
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

function normalizar(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
