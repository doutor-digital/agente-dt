import { createContext, useContext } from 'react';
import type { ClinicaResumo } from './contratos';
import type { Filtros } from './componentes/BarraDeFiltros';
import type { IdDoModulo } from './rotas';
import type { AppTab } from '@/lib/nav';

export interface ContextoDaCentral {
  filtros: Filtros;
  mudarFiltros: (f: Filtros) => void;
  clinicas: ClinicaResumo[];
  erroDasClinicas: boolean;
  nomeDaClinica: (unitId: string | null | undefined) => string;
  params: URLSearchParams;
  ir: (id: IdDoModulo, params?: Record<string, string | null | undefined>) => void;
  definirParams: (params: Record<string, string | null | undefined>) => void;
  /** Abre uma aba do console fora da Central (ex.: «Saúde da IA»). Ausente na prévia isolada. */
  abrirAbaDoConsole?: (aba: AppTab) => void;
}

export const CentralContext = createContext<ContextoDaCentral | null>(null);

export function useCentral(): ContextoDaCentral {
  const c = useContext(CentralContext);
  if (!c) throw new Error('useCentral fora da Central da IA');
  return c;
}
