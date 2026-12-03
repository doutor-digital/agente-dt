/**
 * «Outra unidade mora na MESMA conta do Chatwoot?» Ser membro da conta não prova ser DESTA clínica; quando a conta é dividida, o login do CRM não vale.
 * A conta efetiva de uma unidade é a dela (`contaId`) ou, sem conta própria (`null`), a do AMBIENTE (`CHATWOOT_CONTA_ID`): uma unidade com `contaId`
 * igual ao número da conta do ambiente mora NA MESMA conta que Parauapebas (mesma regra de `caixasDaConta`). Comparar `null` com número deixaria passar.
 */
export interface UnidadeComConta {
  slug: string;
  contaId: number | null | undefined;
}

export function contaDividida(slug: string, unidades: readonly UnidadeComConta[], contaDoAmbiente: number | null): boolean {
  // `contaId` ausente = a do ambiente; INVÁLIDO (0, negativo, fracionário) nunca vira a do ambiente (como `contaDaUnidade`): conta própria que não existe, não divide com ninguém
  const efetiva = (u: UnidadeComConta): number | string | null => {
    if (u.contaId === null || u.contaId === undefined) return contaDoAmbiente;
    return typeof u.contaId === 'number' && Number.isInteger(u.contaId) && u.contaId > 0 ? u.contaId : `invalida:${u.slug}`;
  };
  const eu = unidades.find((u) => u.slug === slug);
  if (!eu) return true; // unidade que não conheço: não prova nada, só o login do painel
  const minha = efetiva(eu);
  // sem número de conta nenhum (sem ambiente e sem conta própria) não há como provar que a conta é só dela
  if (minha === null) return true;
  return unidades.some((u) => u.slug !== slug && efetiva(u) === minha);
}
