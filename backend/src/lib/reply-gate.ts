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
 * Só devolve se a reserva ainda é DESTA resposta (`reservada` = o que `enforceReplyGap` devolveu): se outro turno do mesmo paciente reservou depois, a vaga é dele e não se mexe.
 */
export function devolverReplyGap(unitId: string, leadId: number | string, gapSec: number, reservada: number | null): void {
  if (!gapSec || gapSec <= 0 || reservada === null) return;
  const key = `${unitId}:${leadId}`;
  const atual = nextAllowedAt.get(key);
  if (atual === undefined || atual !== reservada) return;
  nextAllowedAt.set(key, Math.max(Date.now(), atual - gapSec * 1000));
}

/** Só para teste. */
export function _limparReplyGap(): void {
  nextAllowedAt.clear();
}

/** Devolve a vaga reservada (o instante em que o intervalo desta resposta termina), ou null se não havia intervalo. */
export async function enforceReplyGap(
  unitId: string,
  leadId: number | string,
  gapSec: number,
): Promise<number | null> {
  if (!gapSec || gapSec <= 0) return null;
  const key = `${unitId}:${leadId}`;
  const gapMs = gapSec * 1000;
  const now = Date.now();
  const earliest = Math.max(now, nextAllowedAt.get(key) ?? 0);
  const reservada = earliest + gapMs;
  nextAllowedAt.set(key, reservada);
  prune(now);
  const waitMs = earliest - now;
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return reservada;
}
