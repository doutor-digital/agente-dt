/**
 * Contas da Visão geral, puras e testáveis (`calculos.test.ts`). Cada função é a FÓRMULA que a tela mostra no «i» do indicador:
 * se mudar uma, muda a outra.
 */
import type { ChamadaAoModeloResumo, Estatisticas, ExecucaoResumo } from '../../contratos';
import { diaEm } from '../../../lib/fusos.ts';
import { percentil, razao, soma } from '../../matematica.ts';

const FUSO = 'America/Sao_Paulo';

export interface IndicadoresDoAcumulado {
  execucoes: number;
  taxaDeSucesso: number | null;
  falhas: number;
  tempoMedioMs: number | null;
  chamadas: number;
  custoUsd: number;
  custoPorChamadaUsd: number | null;
  tokensPorChamada: number | null;
}

/** Tudo vem de `GET /api/stats`; as duas últimas são divisões em cima dele. */
export function indicadoresDoAcumulado(s: Estatisticas): IndicadoresDoAcumulado {
  return {
    execucoes: s.total,
    taxaDeSucesso: s.total > 0 ? s.successRate : null,
    falhas: s.failed,
    tempoMedioMs: s.avgLatencyMs > 0 ? s.avgLatencyMs : null,
    chamadas: s.llm.calls,
    custoUsd: s.llm.costUsd,
    custoPorChamadaUsd: razao(s.llm.costUsd, s.llm.calls),
    tokensPorChamada: razao(s.llm.totalTokens, s.llm.calls),
  };
}

export interface IndicadoresDaAmostra {
  execucoes: number;
  /** Execuções FAILED: o numerador da taxa de falha (a base é `execucoes`). */
  execucoesComFalha: number;
  taxaDeFalha: number | null;
  /** Quantas execuções entraram nos percentis de tempo (SUCCESS com latência gravada): o `n` do p50 e do p95. */
  execucoesNoTempo: number;
  tempoP50Ms: number | null;
  tempoP95Ms: number | null;
  /** Todas as chamadas da amostra (inclui canceladas). */
  chamadas: number;
  /** A BASE da taxa de erro: chamadas success + error. As canceladas não entram. */
  chamadasConcluidas: number;
  chamadasCanceladas: number;
  chamadasComErro: number;
  taxaDeErroDoModelo: number | null;
  /** Quantas chamadas entraram no p95 de resposta do modelo (as success): o `n` desse p95. */
  chamadasNoTempo: number;
  latenciaDoModeloP95Ms: number | null;
  custoUsd: number;
}

export function indicadoresDaAmostra(execucoes: ExecucaoResumo[], chamadas: ChamadaAoModeloResumo[]): IndicadoresDaAmostra {
  const tempos = execucoes.filter((e) => e.status === 'SUCCESS' && e.latencyMs != null).map((e) => e.latencyMs as number);
  const ok = chamadas.filter((c) => c.status === 'success');
  const erro = chamadas.filter((c) => c.status === 'error');
  return {
    execucoes: execucoes.length,
    execucoesComFalha: execucoes.filter((e) => e.status === 'FAILED').length,
    execucoesNoTempo: tempos.length,
    taxaDeFalha: razao(execucoes.filter((e) => e.status === 'FAILED').length, execucoes.length),
    tempoP50Ms: percentil(tempos, 0.5),
    tempoP95Ms: percentil(tempos, 0.95),
    chamadas: chamadas.length,
    chamadasConcluidas: ok.length + erro.length,
    chamadasCanceladas: chamadas.filter((c) => c.status === 'cancelled').length,
    chamadasComErro: erro.length,
    chamadasNoTempo: ok.length,
    // `cancelled` não entra: o backend não conta como falha do provedor (quem chamou desistiu).
    taxaDeErroDoModelo: razao(erro.length, ok.length + erro.length),
    latenciaDoModeloP95Ms: percentil(ok.map((c) => c.latencyMs), 0.95),
    custoUsd: soma(chamadas.map((c) => c.costUsd)),
  };
}

export interface ExecucoesDoDia {
  dia: string;
  sucesso: number;
  falhas: number;
  emAndamento: number;
}

/** Execuções por dia (relógio de Brasília), com os dias sem execução entre o primeiro e o último preenchidos com zero. */
export function execucoesPorDia(execucoes: ExecucaoResumo[]): ExecucoesDoDia[] {
  if (execucoes.length === 0) return [];
  const mapa = new Map<string, ExecucoesDoDia>();
  for (const e of execucoes) {
    const dia = diaEm(FUSO, e.createdAt);
    const linha = mapa.get(dia) ?? { dia, sucesso: 0, falhas: 0, emAndamento: 0 };
    if (e.status === 'SUCCESS') linha.sucesso++;
    else if (e.status === 'FAILED') linha.falhas++;
    else linha.emAndamento++;
    mapa.set(dia, linha);
  }
  const dias = [...mapa.keys()].sort();
  const primeiro = dias[0]!;
  const ultimo = dias[dias.length - 1]!;
  const saida: ExecucoesDoDia[] = [];
  // Andar dia a dia em UTC ao meio-dia evita escorregar um dia na troca de horário.
  for (let t = Date.parse(`${primeiro}T12:00:00Z`); t <= Date.parse(`${ultimo}T12:00:00Z`); t += 86_400_000) {
    const dia = new Date(t).toISOString().slice(0, 10);
    saida.push(mapa.get(dia) ?? { dia, sucesso: 0, falhas: 0, emAndamento: 0 });
  }
  return saida;
}

export interface CustoDoModelo {
  modelo: string;
  chamadas: number;
  comErro: number;
  tokens: number;
  custoUsd: number;
}

/** Custo e uso por modelo, do maior custo para o menor. Chamada cancelada conta no uso (gastou) mas não como erro. */
export function custoPorModelo(chamadas: ChamadaAoModeloResumo[]): CustoDoModelo[] {
  const mapa = new Map<string, CustoDoModelo>();
  for (const c of chamadas) {
    const l = mapa.get(c.model) ?? { modelo: c.model, chamadas: 0, comErro: 0, tokens: 0, custoUsd: 0 };
    l.chamadas++;
    if (c.status === 'error') l.comErro++;
    l.tokens += c.totalTokens;
    l.custoUsd += c.costUsd;
    mapa.set(c.model, l);
  }
  return [...mapa.values()].sort((a, b) => b.custoUsd - a.custoUsd);
}

export function intervaloDaAmostra(itens: Array<{ createdAt: string }>): { de: string; ate: string } | null {
  if (itens.length === 0) return null;
  let de = itens[0]!.createdAt;
  let ate = de;
  for (const i of itens) {
    if (i.createdAt < de) de = i.createdAt;
    if (i.createdAt > ate) ate = i.createdAt;
  }
  return { de, ate };
}
