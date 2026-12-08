const nextAllowedAt = new Map<string, number>();

const PRUNE_THRESHOLD = 5_000;
const PRUNE_OLDER_THAN_MS = 60 * 60 * 1000;

function prune(now: number): void {
  if (nextAllowedAt.size <= PRUNE_THRESHOLD) return;
  const cutoff = now - PRUNE_OLDER_THAN_MS;
  for (const [key, ts] of nextAllowedAt) {
    if (ts < cutoff) nextAllowedAt.delete(key);
  }
}

/**
 * Devolve a vaga que `enforceReplyGap` reservou quando a resposta NÃO saiu (foi segurada): sem isto o turno seguinte, que responde as duas mensagens,
 * esperaria de novo o intervalo por uma resposta que nunca foi enviada.
 */
export function devolverReplyGap(unitId: string, leadId: number | string, gapSec: number): void {
  if (!gapSec || gapSec <= 0) return;
  const key = `${unitId}:${leadId}`;
  const atual = nextAllowedAt.get(key);
  if (atual === undefined) return;
  nextAllowedAt.set(key, Math.max(Date.now(), atual - gapSec * 1000));
}

/** Só para teste. */
export function _limparReplyGap(): void {
  nextAllowedAt.clear();
}

export async function enforceReplyGap(
  unitId: string,
  leadId: number | string,
  gapSec: number,
): Promise<void> {
  if (!gapSec || gapSec <= 0) return;
  const key = `${unitId}:${leadId}`;
  const gapMs = gapSec * 1000;
  const now = Date.now();
  const earliest = Math.max(now, nextAllowedAt.get(key) ?? 0);
  nextAllowedAt.set(key, earliest + gapMs);
  prune(now);
  const waitMs = earliest - now;
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}
