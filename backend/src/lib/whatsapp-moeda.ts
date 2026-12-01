/**
 * Moeda do custo da Meta (`whatsapp_cost_daily.currency`, `whatsapp_template_daily.currency`).
 *
 * A Meta cobra cada WABA na moeda dela: Taubaté, Rio Verde, Boituva e Bebedouro em BRL; as demais em USD.
 * A coluna se chama `cost_usd` por legado, mas o valor está em `currency`. Quem soma custo SEPARA por moeda
 * (ou converte explicitamente): somar BRL como USD e multiplicar pelo câmbio inflava essas unidades ~5,6×.
 */

export type ValorDecimal = number | string | { toString(): string } | null | undefined;

/** `null`/vazio vira USD (linhas gravadas antes do conserto já vêm com a moeda errada; o regravar do sync corrige). */
export function moedaDe(currency: string | null | undefined): string {
  const m = (currency ?? '').trim().toUpperCase();
  return m || 'USD';
}

export function numero(v: ValorDecimal): number {
  if (v === null || v === undefined) return 0;
  const n = typeof v === 'number' ? v : Number(v.toString());
  return Number.isFinite(n) ? n : 0;
}

/** Soma o valor de cada linha na sua própria moeda. */
export function somarPorMoeda<T>(
  linhas: readonly T[],
  valor: (l: T) => ValorDecimal,
  moeda: (l: T) => string | null | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of linhas) {
    const m = moedaDe(moeda(l));
    out[m] = (out[m] ?? 0) + numero(valor(l));
  }
  return out;
}

/**
 * Converte um valor para USD. USD fica como está; BRL divide pelo câmbio (R$ por US$). Outra moeda, ou BRL sem câmbio
 * válido, = `null`: não se converte no palpite.
 */
export function emUsd(valor: number, moeda: string | null | undefined, brlPorUsd: number | null): number | null {
  const m = moedaDe(moeda);
  if (m === 'USD') return valor;
  if (m === 'BRL' && brlPorUsd !== null && brlPorUsd > 0) return valor / brlPorUsd;
  return null;
}

/** Converte um total por moeda para reais. O que não for USD nem BRL (ou USD sem câmbio) fica em `naoConvertido`. */
export function totalEmBrl(
  porMoeda: Record<string, number>,
  brlPorUsd: number | null,
): { brl: number; naoConvertido: Record<string, number> } {
  let brl = 0;
  const naoConvertido: Record<string, number> = {};
  for (const [m, v] of Object.entries(porMoeda)) {
    if (m === 'BRL') brl += v;
    else if (m === 'USD' && brlPorUsd !== null && brlPorUsd > 0) brl += v * brlPorUsd;
    else if (v !== 0) naoConvertido[m] = v;
  }
  return { brl, naoConvertido };
}

/** Total em USD (BRL convertido pelo câmbio); o que não converte vai para `naoConvertido`. */
export function totalEmUsd(
  porMoeda: Record<string, number>,
  brlPorUsd: number | null,
): { usd: number; naoConvertido: Record<string, number> } {
  let usd = 0;
  const naoConvertido: Record<string, number> = {};
  for (const [m, v] of Object.entries(porMoeda)) {
    const c = emUsd(v, m, brlPorUsd);
    if (c === null) {
      if (v !== 0) naoConvertido[m] = v;
    } else usd += c;
  }
  return { usd, naoConvertido };
}

/**
 * Uma WABA é cobrada numa moeda só: vale a da linha MAIS RECENTE. Linhas antigas ainda marcadas USD pelo erro de antes
 * (o sync assumia dólar) têm o número certo da moeda da WABA, só o rótulo estava errado, até o histórico ser regravado.
 */
export function moedaMaisRecente(linhas: ReadonlyArray<{ date: Date; currency?: string | null; syncedAt?: Date | null }>): string {
  type L = { date: Date; currency?: string | null; syncedAt?: Date | null };
  const depois = (a: L, b: L) => a.date.getTime() > b.date.getTime() || (a.date.getTime() === b.date.getTime() && (a.syncedAt?.getTime() ?? 0) > (b.syncedAt?.getTime() ?? 0));
  let melhor: L | null = null;
  for (const l of linhas) if (!melhor || depois(l, melhor)) melhor = l;
  return moedaDe(melhor?.currency);
}

/** Troca a moeda de cada linha pela da WABA (a da linha mais recente). Para quem agrega linhas de UMA unidade. */
export function comMoedaDaWaba<T extends { date: Date; currency?: string | null; syncedAt?: Date | null }>(linhas: readonly T[]): Array<T & { currency: string }> {
  const moeda = moedaMaisRecente(linhas);
  return linhas.map((l) => ({ ...l, currency: moeda }));
}
