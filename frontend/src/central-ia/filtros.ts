/**
 * Filtros da Central e a regra de classificação de erro das execuções. Puro (sem React, sem alias) para ser testado
 * com `node --test` (`filtros.test.ts`).
 *
 * A CLÍNICA NÃO É UM FILTRO DAQUI: vale a do seletor do topo do console (`UnitContext`), que a Central só lê. Assim
 * só existe um seletor valendo, e o topo nunca diz uma clínica enquanto os números são de outra.
 */
import type { ChamadaAoModeloResumo, ExecucaoResumo } from './contratos';

export type PeriodoDoFiltro = 'tudo' | '1h' | '24h' | '7d';
export type TipoDeErroDoFiltro = 'todos' | 'sem_erro' | 'execucao_falhou' | 'modelo_com_erro' | 'nao_conferido';

export interface Filtros {
  /** `''` = todos os canais. */
  canal: string;
  periodo: PeriodoDoFiltro;
  tipoDeErro: TipoDeErroDoFiltro;
}

export const FILTROS_PADRAO: Filtros = { canal: '', periodo: 'tudo', tipoDeErro: 'todos' };

export const PERIODOS: Array<{ valor: PeriodoDoFiltro; rotulo: string; ms: number | null }> = [
  { valor: 'tudo', rotulo: 'Tudo carregado', ms: null },
  { valor: '1h', rotulo: 'Última hora', ms: 3_600_000 },
  { valor: '24h', rotulo: 'Últimas 24 horas', ms: 86_400_000 },
  { valor: '7d', rotulo: 'Últimos 7 dias', ms: 7 * 86_400_000 },
];

export const TIPOS_DE_ERRO: Array<{ valor: TipoDeErroDoFiltro; rotulo: string }> = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'sem_erro', rotulo: 'Sem erro (conferido)' },
  { valor: 'execucao_falhou', rotulo: 'Execução falhou' },
  { valor: 'modelo_com_erro', rotulo: 'Erro numa chamada ao modelo' },
  { valor: 'nao_conferido', rotulo: 'Chamadas não conferidas' },
];

export function filtrosAlterados(f: Filtros): boolean {
  return f.canal !== '' || f.periodo !== 'tudo' || f.tipoDeErro !== 'todos';
}

/** «Limpar filtros» devolve os filtros ao padrão. Não há clínica aqui dentro: limpar nunca mexe no seletor do topo. */
export function limparFiltros(): Filtros {
  return { ...FILTROS_PADRAO };
}

/** Nome da clínica que vale na Central, vindo do seletor do topo (`null` = «Todos os agentes»). */
export function rotuloDaClinicaAtiva(clinicaId: string | null, clinicas: Array<{ id: string; name: string }>): string {
  if (!clinicaId) return 'Todos os agentes';
  return clinicas.find((c) => c.id === clinicaId)?.name ?? 'Clínica selecionada';
}

// ---------------------------------------------------------------------------------------------------------------------
// Erro de chamada ao modelo: o que dá para AFIRMAR
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Até onde as chamadas ao modelo carregadas enxergam. A rota devolve as `limite` mais recentes (inclui juiz e revisora, que
 * não pertencem a execução alguma). Se vieram menos que `limite`, veio o histórico todo; se veio `limite`, só se enxerga
 * de `desde` para cá: uma execução anterior a isso pode ter chamada com erro que ficou fora.
 */
export interface Cobertura {
  completa: boolean;
  /** Instante da chamada mais antiga carregada. `null` = nada carregado. */
  desde: string | null;
  carregadas: number;
}

export function coberturaDasChamadas(chamadas: ChamadaAoModeloResumo[] | null, limite: number): Cobertura {
  if (!chamadas) return { completa: false, desde: null, carregadas: 0 };
  let desde: string | null = null;
  for (const c of chamadas) if (desde === null || Date.parse(c.createdAt) < Date.parse(desde)) desde = c.createdAt;
  return { completa: chamadas.length < limite, desde, carregadas: chamadas.length };
}

export interface ClasseDeErro {
  falhou: boolean;
  /** Há chamada com erro DESTA execução entre as carregadas (evidência positiva: sempre vale). */
  modeloComErro: boolean;
  /** Dá para dizer que NÃO há erro de chamada: as chamadas da execução estão todas dentro do que foi carregado. */
  conferida: boolean;
}

export function classificarErro(e: ExecucaoResumo, cob: Cobertura, traceIdsComErro: ReadonlySet<string>): ClasseDeErro {
  const falhou = e.status === 'FAILED';
  const modeloComErro = traceIdsComErro.has(e.id);
  // Em andamento: a próxima chamada ainda pode falhar, então nunca é «sem erro conferido».
  const dentro = cob.completa || (cob.desde !== null && Date.parse(e.createdAt) > Date.parse(cob.desde));
  return { falhou, modeloComErro, conferida: e.status !== 'RUNNING' && dentro };
}

export function idsComErroDeModelo(chamadas: ChamadaAoModeloResumo[] | null): Set<string> {
  return new Set((chamadas ?? []).filter((c) => c.status === 'error' && c.traceId).map((c) => c.traceId as string));
}

/** Aplica no navegador os filtros que a API de execuções não tem (canal, período, tipo de erro). */
export function filtrarExecucoes(
  execucoes: ExecucaoResumo[],
  chamadas: ChamadaAoModeloResumo[] | null,
  f: Filtros,
  agora: number = Date.now(),
  limiteDeChamadas = 500,
): ExecucaoResumo[] {
  const janela = PERIODOS.find((p) => p.valor === f.periodo)?.ms ?? null;
  const cob = coberturaDasChamadas(chamadas, limiteDeChamadas);
  const comErro = idsComErroDeModelo(chamadas);
  return execucoes.filter((e) => {
    if (f.canal && e.channel !== f.canal) return false;
    if (janela != null && agora - new Date(e.createdAt).getTime() > janela) return false;
    const c = classificarErro(e, cob, comErro);
    switch (f.tipoDeErro) {
      case 'todos':
        return true;
      case 'sem_erro':
        return !c.falhou && !c.modeloComErro && c.conferida;
      case 'execucao_falhou':
        return c.falhou;
      case 'modelo_com_erro':
        return c.modeloComErro;
      case 'nao_conferido':
        return !c.falhou && !c.modeloComErro && !c.conferida;
    }
  });
}

/** Quantas execuções (já filtradas por canal e período) não têm as chamadas conferidas — para avisar na tela. */
export function contarNaoConferidas(execucoes: ExecucaoResumo[], chamadas: ChamadaAoModeloResumo[] | null, limiteDeChamadas = 500): number {
  const cob = coberturaDasChamadas(chamadas, limiteDeChamadas);
  const comErro = idsComErroDeModelo(chamadas);
  return execucoes.filter((e) => {
    const c = classificarErro(e, cob, comErro);
    return !c.falhou && !c.modeloComErro && !c.conferida;
  }).length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Qual clínica vale — um seletor só
// ---------------------------------------------------------------------------------------------------------------------

/**
 * `doConsole`: a clínica do seletor do topo do console (`null` = «Todos os agentes»); `undefined` = a Central está fora do
 * console (prévia isolada), que não tem seletor de topo e por isso usa a escolha própria.
 */
export function clinicaEfetiva(doConsole: string | null | undefined, propria: string | null): string | null {
  return doConsole !== undefined ? doConsole : propria;
}

/** Só a prévia isolada desenha um seletor de clínica dentro da Central; no console o do topo é o único. */
export function centralTemSeletorProprio(doConsole: string | null | undefined): boolean {
  return doConsole === undefined;
}
