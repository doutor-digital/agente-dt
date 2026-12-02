/**
 * Custo da simulação: preço por milhão de tokens (USD) dos modelos que o paciente simulado e a Sofia de teste podem usar.
 *
 * Tabela fixa de propósito: a simulação roda no PR e precisa dizer ANTES de estourar quanto gastou. Modelo que não está aqui
 * é cobrado como o mais caro da tabela (estimativa pessimista) — erra para o lado de parar cedo, nunca para o de gastar.
 */

export const PRECO_POR_MILHAO: Record<string, { entrada: number; saida: number }> = {
  'gpt-4o-mini': { entrada: 0.15, saida: 0.6 },
  'gpt-4.1-mini': { entrada: 0.4, saida: 1.6 },
  'gpt-4.1-nano': { entrada: 0.1, saida: 0.4 },
  'gpt-4o': { entrada: 2.5, saida: 10 },
  'gpt-4.1': { entrada: 2, saida: 8 },
  'claude-haiku-4-5': { entrada: 1, saida: 5 },
  'claude-sonnet-4-6': { entrada: 3, saida: 15 },
  'claude-opus-4-8': { entrada: 5, saida: 25 },
};

const PIOR_CASO = { entrada: 5, saida: 25 };

export function precoDoModelo(modelo: string): { entrada: number; saida: number } {
  const exato = PRECO_POR_MILHAO[modelo];
  if (exato) return exato;
  // "gpt-4o-mini-2024-07-18" → o prefixo mais longo que a tabela conhece
  const prefixo = Object.keys(PRECO_POR_MILHAO)
    .filter((k) => modelo.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return prefixo ? PRECO_POR_MILHAO[prefixo]! : PIOR_CASO;
}

export function custoEmUsd(modelo: string, tokensDeEntrada: number, tokensDeSaida: number): number {
  const p = precoDoModelo(modelo);
  return (tokensDeEntrada * p.entrada + tokensDeSaida * p.saida) / 1_000_000;
}

/**
 * Custo com cache de prompt da Anthropic: leitura a 10% do preço de entrada, gravação de 1 h a 200%. `entrada` é o total que o
 * LangChain reporta (já inclui leitura e gravação): a parte cheia é o que sobra. Modelo de outro provedor não tem esses campos (0).
 */
export function custoComCacheEmUsd(
  modelo: string,
  uso: { entrada: number; saida: number; cacheLeitura: number; cacheEscrita1h: number },
): number {
  const p = precoDoModelo(modelo);
  const cheia = Math.max(0, uso.entrada - uso.cacheLeitura - uso.cacheEscrita1h);
  return (cheia * p.entrada + uso.cacheLeitura * p.entrada * 0.1 + uso.cacheEscrita1h * p.entrada * 2 + uso.saida * p.saida) / 1_000_000;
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
