import { useId } from 'react';
import { FilterX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { ClinicaResumo } from '../contratos';

export type PeriodoDoFiltro = 'tudo' | '1h' | '24h' | '7d';
export type TipoDeErroDoFiltro = 'todos' | 'sem_erro' | 'execucao_falhou' | 'modelo_com_erro';

export interface Filtros {
  /** `''` = todas as clínicas. */
  unitId: string;
  /** `''` = todos os canais. */
  canal: string;
  periodo: PeriodoDoFiltro;
  tipoDeErro: TipoDeErroDoFiltro;
}

export const FILTROS_PADRAO: Filtros = { unitId: '', canal: '', periodo: 'tudo', tipoDeErro: 'todos' };

export const PERIODOS: Array<{ valor: PeriodoDoFiltro; rotulo: string; ms: number | null }> = [
  { valor: 'tudo', rotulo: 'Tudo carregado', ms: null },
  { valor: '1h', rotulo: 'Última hora', ms: 3_600_000 },
  { valor: '24h', rotulo: 'Últimas 24 horas', ms: 86_400_000 },
  { valor: '7d', rotulo: 'Últimos 7 dias', ms: 7 * 86_400_000 },
];

export const TIPOS_DE_ERRO: Array<{ valor: TipoDeErroDoFiltro; rotulo: string }> = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'sem_erro', rotulo: 'Sem erro' },
  { valor: 'execucao_falhou', rotulo: 'Execução falhou' },
  { valor: 'modelo_com_erro', rotulo: 'Erro numa chamada ao modelo' },
];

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
  clinicas,
  canais = [],
  rodape,
  className,
}: {
  valor: Filtros;
  aoMudar: (proximo: Filtros) => void;
  mostrar: CampoDoFiltro[];
  clinicas: ClinicaResumo[];
  /** Canais que existem nos dados carregados (a API não lista canais). */
  canais?: string[];
  /** Linha de texto sob os filtros, para dizer ONDE cada filtro é aplicado (servidor ou só no que foi carregado). */
  rodape?: string;
  className?: string;
}) {
  const alterado =
    mostrar.some((c) => (c === 'clinica' ? valor.unitId : c === 'canal' ? valor.canal : c === 'periodo' ? valor.periodo !== 'tudo' : valor.tipoDeErro !== 'todos'));

  return (
    <div className={cn('space-y-2', className)}>
      <div role="group" aria-label="Filtros" className="grid grid-cols-2 items-end sm:grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),15rem))] gap-x-3 gap-y-3">
        {mostrar.includes('clinica') && (
          <Campo rotulo="Clínica">
            {(id) => (
              <Select value={valor.unitId || TODOS} onValueChange={(v) => aoMudar({ ...valor, unitId: v === TODOS ? '' : v })}>
                <SelectTrigger id={id} className="h-10 w-full px-2.5 text-[13px] sm:px-3 sm:text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todas as clínicas</SelectItem>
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
        )}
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
            onClick={() => aoMudar({ ...FILTROS_PADRAO, unitId: mostrar.includes('clinica') ? '' : valor.unitId })}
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
    case 'atende':
      return 'CRM Atende';
    default:
      return canal;
  }
}
