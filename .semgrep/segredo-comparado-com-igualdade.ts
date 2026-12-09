export function ruim(provided: string) {
  // ruleid: agente-segredo-comparado-com-igualdade
  if (provided !== env.INTERNAL_API_KEY) return false;
  // ruleid: agente-segredo-comparado-com-igualdade
  if (provided === process.env.WEBHOOK_SECRET) return true;
  return false;
}

export function bom(modo: string, a: Buffer, b: Buffer) {
  // ok: agente-segredo-comparado-com-igualdade
  if (modo === process.env.NODE_ENV) return true;
  // ok: agente-segredo-comparado-com-igualdade
  return a.length === b.length && timingSafeEqual(a, b);
}
