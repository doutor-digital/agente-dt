import { useId } from 'react';
import { FilterX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { Lock } from 'lucide-react';
import { useCentral } from '../contexto';
import { PERIODOS, TIPOS_DE_ERRO, filtrosAlterados, limparFiltros, type Filtros, type PeriodoDoFiltro, type TipoDeErroDoFiltro } from '../filtros';

export { FILTROS_PADRAO, PERIODOS, TIPOS_DE_ERRO, type Filtros, type PeriodoDoFiltro, type TipoDeErroDoFiltro } from '../filtros';

const TODOS = '__todos__';

export type CampoDoFiltro = 'clinica' | 'canal' | 'periodo' | 'tipoDeErro';

/**
 * Barra de filtros da Central: clínica · canal · período · tipo de erro. Cada módulo escolhe quais campos mostra
 * (`mostrar`) — só aparece filtro que o módulo de fato aplica. Todo campo tem rótulo VISÍVEL (placeholder não é rótulo).
 */
export function BarraDeFiltros({
  valor,
  aoMudar,
  mostrar,
  canais = [],
  rodape,
  className,
}: {
  valor: Filtros;
  aoMudar: (proximo: Filtros) => void;
  mostrar: CampoDoFiltro[];
  /** Canais que existem nos dados carregados (a API não lista canais). */
  canais?: string[];
  /** Linha de texto sob os filtros, para dizer ONDE cada filtro é aplicado (servidor ou só no que foi carregado). */
  rodape?: string;
  className?: string;
}) {
  const { clinicaId, mudarClinica, clinicas, nomeDaClinica } = useCentral();
  // Só os filtros que ESTA barra mostra contam para «Limpar filtros»; a clínica nunca é limpa por aqui (é a do seletor do topo).
  const alterado = filtrosAlterados({
    canal: mostrar.includes('canal') ? valor.canal : '',
    periodo: mostrar.includes('periodo') ? valor.periodo : 'tudo',
    tipoDeErro: mostrar.includes('tipoDeErro') ? valor.tipoDeErro : 'todos',
  });

  return (
    <div className={cn('space-y-2', className)}>
      <div role="group" aria-label="Filtros" className="grid grid-cols-2 items-end sm:grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),15rem))] gap-x-3 gap-y-3">
        {mostrar.includes('clinica') &&
          (mudarClinica ? (
            // Prévia isolada: não há seletor no topo, então a Central tem o seu.
            <Campo rotulo="Clínica">
              {(id) => (
                <Select value={clinicaId ?? TODOS} onValueChange={(v) => mudarClinica(v === TODOS ? null : v)}>
                  <SelectTrigger id={id} className="h-10 w-full px-2.5 text-[13px] sm:px-3 sm:text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={TODOS}>Todos os agentes</SelectItem>
                    {clinicas.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {!c.isActive ? ' (inativa)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Campo>
          ) : (
            // Console: a clínica é a do seletor do topo. Aqui só se LÊ, para ninguém achar que são dois controles.
            <div className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
              <p className="block text-[11.5px] font-medium text-muted-foreground">Clínica</p>
              <p
                className="flex h-10 items-center gap-2 rounded-md border border-border bg-card/50 px-2.5 text-[13px] text-foreground sm:px-3 sm:text-sm"
                title="Troque no seletor «Todos os agentes» da barra de cima do console"
              >
                <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{clinicaId ? nomeDaClinica(clinicaId) : 'Todos os agentes'}</span>
              </p>
              <p className="text-[11px] leading-snug text-muted-foreground">Vale a escolha da barra de cima.</p>
            </div>
          ))}
        {mostrar.includes('canal') && (
          <Campo rotulo="Canal">
            {(id) => (
              <Select value={valor.canal || TODOS} onValueChange={(v) => aoMudar({ ...valor, canal: v === TODOS ? '' : v })}>
                <SelectTrigger id={id} className="h-10 w-full px-2.5 text-[13px] sm:px-3 sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos os canais</SelectItem>
                  {canais.map((c) => (
                    <SelectItem key={c} value={c}>
                      {rotuloDoCanal(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Campo>
        )}
        {mostrar.includes('periodo') && (
          <Campo rotulo="Período">
            {(id) => (
              <Select value={valor.periodo} onValueChange={(v) => aoMudar({ ...valor, periodo: v as PeriodoDoFiltro })}>
                <SelectTrigger id={id} className="h-10 w-full px-2.5 text-[13px] sm:px-3 sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODOS.map((p) => (
                    <SelectItem key={p.valor} value={p.valor}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Campo>
        )}
        {mostrar.includes('tipoDeErro') && (
          <Campo rotulo="Tipo de erro">
            {(id) => (
              <Select value={valor.tipoDeErro} onValueChange={(v) => aoMudar({ ...valor, tipoDeErro: v as TipoDeErroDoFiltro })}>
                <SelectTrigger id={id} className="h-10 w-full px-2.5 text-[13px] sm:px-3 sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPOS_DE_ERRO.map((t) => (
                    <SelectItem key={t.valor} value={t.valor}>
                      {t.rotulo}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Campo>
        )}
        {alterado && (
          <Button
            variant="ghost"
            className="col-span-2 h-10 justify-start gap-1.5 px-2 text-[13px] text-muted-foreground sm:col-span-1 sm:justify-center"
            onClick={() => aoMudar(limparFiltros())}
          >
            <FilterX className="size-4" aria-hidden /> Limpar filtros
          </Button>
        )}
      </div>
      {rodape && <p className="text-[11.5px] leading-relaxed text-muted-foreground">{rodape}</p>}
    </div>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-[11.5px] font-medium text-muted-foreground">
        {rotulo}
      </label>
      {children(id)}
    </div>
  );
}

export function rotuloDoCanal(canal: string): string {
  switch (canal) {
    case 'kommo':
      return 'Kommo';
    case 'salesbot':
      return 'Salesbot (Kommo)';
    case 'meta':
      return 'WhatsApp (Meta)';
    case 'manual':
      return 'Manual';
    case 'chatwoot':
    case 'atende':
      return 'CRM Atende';
    default:
      return canal;
  }
}
