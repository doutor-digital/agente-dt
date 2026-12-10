import { createContext, useContext } from 'react';
import type { ClinicaResumo } from './contratos';
import type { Filtros } from './filtros';
import type { IdDoModulo } from './rotas';
import type { AppTab } from '@/lib/nav';

export interface ContextoDaCentral {
  /** Canal, período e tipo de erro. A CLÍNICA não está aqui: é `clinicaId`. */
  filtros: Filtros;
  mudarFiltros: (f: Filtros) => void;
  /** A clínica que vale: a do seletor do topo do console (`null` = «Todos os agentes»). */
  clinicaId: string | null;
  /** Só existe na prévia isolada, que não tem seletor de topo. No console é `undefined`: ninguém muda a clínica por dentro. */
  mudarClinica?: (id: string | null) => void;
  clinicas: ClinicaResumo[];
  erroDasClinicas: boolean;
  nomeDaClinica: (unitId: string | null | undefined) => string;
  params: URLSearchParams;
  ir: (id: IdDoModulo, params?: Record<string, string | null | undefined>) => void;
  /** `substituir`: troca a entrada atual do histórico em vez de empilhar/voltar (ex.: trocar de aba dentro do módulo). */
  definirParams: (params: Record<string, string | null | undefined>, opcoes?: { substituir?: boolean }) => void;
  /** Abre uma aba do console fora da Central (ex.: «Saúde da IA»). Ausente na prévia isolada. */
  abrirAbaDoConsole?: (aba: AppTab) => void;
}

export const CentralContext = createContext<ContextoDaCentral | null>(null);

export function useCentral(): ContextoDaCentral {
  const c = useContext(CentralContext);
  if (!c) throw new Error('useCentral fora da Central da IA');
  return c;
}
