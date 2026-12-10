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

/** O texto da situação da execução, o MESMO do selo da tela (usado para mostrar, ordenar e buscar). */
export function rotuloDaSituacao(status: ExecucaoResumo['status']): string {
  if (status === 'SUCCESS') return 'Sucesso';
  if (status === 'FAILED') return 'Falhou';
  return 'Em andamento';
}

/**
 * Como ficam as execuções diante da conferência de erro de chamada. Os grupos NÃO se sobrepõem e somam `total`:
 *  - `comErroConhecido`: a execução falhou ou há chamada dela com erro entre as carregadas;
 *  - das demais: `emAndamento` (ainda pode falhar, nunca é conferida), `conferidas` (as chamadas dela estão dentro do que foi
 *    carregado e nenhuma deu erro) e `naoConferidas` (a amostra não chega nelas).
 * «Sem erro (conferido)» = `conferidas`. «Chamadas não conferidas» = `naoConferidas` + `emAndamento`.
 */
export interface ResumoDaConferencia {
  total: number;
  comErroConhecido: number;
  conferidas: number;
  naoConferidas: number;
  emAndamento: number;
}

export function resumirConferencia(execucoes: ExecucaoResumo[], chamadas: ChamadaAoModeloResumo[] | null, limiteDeChamadas = 500): ResumoDaConferencia {
  const cob = coberturaDasChamadas(chamadas, limiteDeChamadas);
  const comErro = idsComErroDeModelo(chamadas);
  const r: ResumoDaConferencia = { total: execucoes.length, comErroConhecido: 0, conferidas: 0, naoConferidas: 0, emAndamento: 0 };
  for (const e of execucoes) {
    const c = classificarErro(e, cob, comErro);
    if (c.falhou || c.modeloComErro) r.comErroConhecido++;
    else if (e.status === 'RUNNING') r.emAndamento++;
    else if (c.conferida) r.conferidas++;
    else r.naoConferidas++;
  }
  return r;
}

/**
 * A frase de cobertura que a tela mostra sob a lista. `estadoDasChamadas`: enquanto carregam, não se afirma nada; se falharam, diz
 * que não deu para conferir. `desde` já vem formatado (data e hora) para esta função continuar pura.
 */
export function textoDaCobertura(
  estadoDasChamadas: 'carregando' | 'erro' | 'ok',
  cob: Cobertura,
  r: ResumoDaConferencia,
  desde: string | null,
  limiteDeChamadas = 500,
): string {
  if (estadoDasChamadas === 'carregando') return 'Conferindo os erros das chamadas ao modelo…';
  if (estadoDasChamadas === 'erro') return 'As chamadas ao modelo não carregaram: nenhuma execução pode ser dada como «sem erro». O filtro «Chamadas não conferidas» lista todas as que não falharam.';
  const n = (v: number) => v.toLocaleString('pt-BR');
  const partes = [`${n(r.conferidas)} conferidas sem erro`, `${n(r.naoConferidas)} não conferidas`, `${n(r.emAndamento)} em andamento (ainda podem falhar)`, `${n(r.comErroConhecido)} com erro`];
  const base = `De ${n(r.total)} execuções: ${partes.join(' · ')}.`;
  if (cob.completa) return `${base} Vieram todas as ${n(cob.carregadas)} chamadas registradas.`;
  return `${base} As ${n(limiteDeChamadas)} chamadas mais recentes (juiz e revisora incluídos) só alcançam${desde ? ` a partir de ${desde}` : ' parte do período'}; as execuções mais antigas ficam sem conferência.`;
}

/** A execução aberta serve para a clínica escolhida? Sem clínica escolhida («Todos os agentes»), toda serve. */
export function execucaoPertenceAClinica(unitIdDaExecucao: string | null | undefined, clinicaId: string | null): boolean {
  return clinicaId === null || unitIdDaExecucao === clinicaId;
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
