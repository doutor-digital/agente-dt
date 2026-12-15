/**
 * AS CAIXAS DO CARTÃO ÚNICO, por unidade, em LISTA EXPLÍCITA (decisão de 14/12: só as caixas 2 e 10 de Parauapebas; a caixa 3, o 5883 antigo e mudo, fica de fora). Módulo PURO.
 * `CHATWOOT_CARTAO_UNICO_CAIXAS` = `slug:2+10,outra-unidade:5+6`. Unidade sem entrada, ou com menos de 2 caixas válidas, não junta nada: ligar a chave sem a lista não faz nada.
 */
export function caixasDoCartaoUnicoNaLista(slug: string, bruto: string | undefined = process.env.CHATWOOT_CARTAO_UNICO_CAIXAS): number[] {
  for (const par of String(bruto ?? '').split(',')) {
    const [s, resto] = par.split(':').map((x) => x.trim());
    if (s !== slug || !resto) continue;
    const ids = resto.split('+').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const unicas = [...new Set(ids)];
    return unicas.length >= 2 ? unicas : [];
  }
  return [];
}

/**
 * TODOS os grupos de caixas da lista, sem o slug (a TELA do cartão único não sabe a unidade: o id da caixa é único no Chatwoot e a conta já é filtrada por outra chave).
 * Mesma regra de `caixasDoCartaoUnicoNaLista`: entrada com menos de 2 caixas válidas não conta; lixo é ignorado.
 */
export function paresDoCartaoUnicoNaLista(bruto: string | undefined = process.env.CHATWOOT_CARTAO_UNICO_CAIXAS): number[][] {
  const pares: number[][] = [];
  for (const par of String(bruto ?? '').split(',')) {
    const slug = par.split(':')[0]?.trim();
    if (!slug) continue;
    const ids = caixasDoCartaoUnicoNaLista(slug, par);
    if (ids.length >= 2) pares.push(ids);
  }
  return pares;
}
