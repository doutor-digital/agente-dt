/** Contas puras da Central (sem React e sem alias de importação, para rodar também no teste do Node). */

/**
 * Percentil pelo método do «posto mais próximo» (nearest-rank): ordena e pega o valor na posição ceil(p × n).
 * Não interpola, então o número que aparece é sempre um valor que de fato ocorreu. Lista vazia → null.
 */
export function percentil(valores: number[], p: number): number | null {
  if (valores.length === 0) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const pos = Math.min(ord.length, Math.max(1, Math.ceil(p * ord.length)));
  return ord[pos - 1] ?? null;
}

/** Divisão que não inventa número: denominador zero → null. */
export function razao(a: number, b: number): number | null {
  return b > 0 ? a / b : null;
}

export function soma(valores: number[]): number {
  return valores.reduce((t, v) => t + v, 0);
}
