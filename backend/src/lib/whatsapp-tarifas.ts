/**
 * A tarifa PÚBLICA da Meta por mensagem cobrável no Brasil, em USD, com a data em que passou a valer. É o que a Kapso usa para cobrar quando a WABA paga a Meta com créditos
 * dela (USD). Serve para ESTIMAR o custo do WhatsApp de uma clínica na Kapso: nº de mensagens cobráveis × tarifa. Não é a fatura: é a conta pela tabela pública.
 *
 * COMO ATUALIZAR: a Meta publica a tabela nova com antecedência (https://developers.facebook.com/docs/whatsapp/pricing#rates). Acrescente uma linha NOVA com a data `desde`
 * (nunca edite a antiga: o custo de um dia passado continua sendo calculado pela tarifa que valia nele).
 *  - marketing, utility, authentication: tabela do Brasil de 01/07/2025.
 *  - authentication: CONFIRA contra a tabela da Meta antes de confiar no total (o valor abaixo é o da tabela de 07/2025, não conferido contra a fatura).
 *  - service: a partir de 01/10/2026 a mensagem fora de modelo, além das 1.000 gratuitas por número por mês, é cobrada a taxa de UTILITY em todos os mercados (doc de preços da Kapso).
 */
export interface Tarifa {
  /** a categoria como a Kapso/Meta devolve (minúscula) */
  categoria: string;
  usd: number;
  /** AAAA-MM-DD: a 1ª data (dia UTC da mensagem) em que vale */
  desde: string;
}

export const TARIFAS_META_BRASIL_USD: readonly Tarifa[] = [
  { categoria: 'marketing', usd: 0.0625, desde: '2025-07-01' },
  { categoria: 'utility', usd: 0.0068, desde: '2025-07-01' },
  { categoria: 'authentication', usd: 0.0315, desde: '2025-07-01' },
  { categoria: 'service', usd: 0.0068, desde: '2026-10-01' },
];

/** A tarifa da categoria no dia (a mais recente com `desde` ≤ dia), ou `null` se a categoria não tem tarifa nessa data (o custo vai sem valor, nunca inventado). */
export function tarifaDe(categoria: string, dia: string, tabela: readonly Tarifa[] = TARIFAS_META_BRASIL_USD): number | null {
  const c = categoria.toLowerCase();
  const vale = tabela.filter((t) => t.categoria === c && t.desde <= dia).sort((a, b) => b.desde.localeCompare(a.desde));
  return vale[0]?.usd ?? null;
}
