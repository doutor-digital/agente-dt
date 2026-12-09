/**
 * Quais rotas de webhook precisam do corpo CRU (os bytes exatos que a Meta assinou) guardado em `req.rawBody` pelo parser JSON.
 *
 * A decisão é pelo CAMINHO da URL, sem a query string, com barra final opcional e sem diferenciar caixa (o Express casa `/meta?x=1`, `/meta/` e `/META` na mesma rota), para que a conferência
 * da assinatura valha para toda variante da rota. Cobre as três rotas da Meta (`meta`, `instagram`, `facebook`); a rota de ligações do WhatsApp segue a regra própria dela.
 */
const ROTA_DA_META = /\/webhooks\/[^/]+\/(?:meta|instagram|facebook)\/?$/i;

export interface ComCorpoCru {
  rawBody?: Buffer;
}

export function rotaPrecisaDoCorpoCru(url: string): boolean {
  const caminho = url.split('?')[0] ?? '';
  if (ROTA_DA_META.test(caminho)) return true;
  // a rota de ligações do WhatsApp segue EXATAMENTE como era (não é desta correção)
  return url.includes('/webhooks/') && caminho.endsWith('/whatsapp/ligacoes');
}

/** Para o `verify` do `express.json`: guarda uma cópia do corpo nas rotas que conferem assinatura. */
export function guardarCorpoCruSeForRota(req: { url?: string } & ComCorpoCru, buf: Buffer): void {
  if (rotaPrecisaDoCorpoCru(req.url ?? '')) req.rawBody = Buffer.from(buf);
}
