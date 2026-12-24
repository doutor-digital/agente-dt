import { calculateCost, type ServicoDaChamada } from '../../services/openai.service.js';

/**
 * Custo da simulação e do Promptfoo: a MESMA tabela de preços que mede o custo de produção (`calculateCost`, services/openai.service.ts —
 * claude-sonnet-5 a US$ 2/10, Opus a 5/25, gpt-4o-mini a 0,15/0,60, com leitura/gravação de cache). Uma tabela paralela aqui já errou:
 * sem o sonnet-5 o "Custo da rodada" saía ~2,5× maior. `calculateCost` devolve 0 para modelo que não é da Anthropic e não está na tabela;
 * zero custo não pode existir numa conta que PARA a rodada no teto, então aí vale o pior caso (US$ 5/25 por milhão) — erra para o lado de parar cedo.
 */
const PIOR_CASO = { entrada: 5, saida: 25 };

/**
 * Custo com cache de prompt (LangChain: `entrada` é o TOTAL e já inclui leitura e gravação). Leitura e gravação de 1 h seguem os multiplicadores
 * do `calculateCost`.
 */
export function custoComCacheEmUsd(
  modelo: string,
  uso: { entrada: number; saida: number; cacheLeitura: number; cacheEscrita1h: number },
  servico: ServicoDaChamada = 'padrao',
): number {
  const c = calculateCost(modelo, uso.entrada, uso.saida, uso.cacheLeitura, 0, uso.cacheEscrita1h, servico);
  if (c > 0 || uso.entrada + uso.saida === 0) return c;
  return ((uso.entrada * PIOR_CASO.entrada + uso.saida * PIOR_CASO.saida) / 1_000_000) * (servico === 'lote' ? 0.5 : 1);
}

export function custoEmUsd(modelo: string, tokensDeEntrada: number, tokensDeSaida: number): number {
  return custoComCacheEmUsd(modelo, { entrada: tokensDeEntrada, saida: tokensDeSaida, cacheLeitura: 0, cacheEscrita1h: 0 });
}

/** Tokens a partir do que o provedor devolveu; sem a contagem dele, ~4 caracteres por token (estimativa, para cima). */
export function tokensDaResposta(
  resposta: { usage_metadata?: { input_tokens?: number; output_tokens?: number } | undefined },
  entradaEmCaracteres: number,
  saidaEmCaracteres: number,
): { entrada: number; saida: number } {
  const u = resposta.usage_metadata;
  return {
    entrada: u?.input_tokens ?? Math.ceil(entradaEmCaracteres / 4),
    saida: u?.output_tokens ?? Math.ceil(saidaEmCaracteres / 4),
  };
}

/** Soma o gasto da rodada e avisa quando passa do teto. Um só por execução, compartilhado por Sofia e paciente. */
export class Medidor {
  usd = 0;
  chamadas = 0;
  tokensDeEntrada = 0;
  tokensDeSaida = 0;
  constructor(readonly tetoUsd: number) {}

  somar(modelo: string, entrada: number, saida: number): void {
    this.chamadas++;
    this.tokensDeEntrada += entrada;
    this.tokensDeSaida += saida;
    this.usd += custoEmUsd(modelo, entrada, saida);
  }

  get estourou(): boolean {
    return this.usd >= this.tetoUsd;
  }
}
