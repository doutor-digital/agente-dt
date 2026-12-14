/**
 * A MARCA dos campos que vieram POR CÓPIA do cartão único (`chatwoot-cartao-unico`, #782), lida pelo CAPI (#783) e pela régua. Módulo PURO, igual nos dois PRs (o mesmo arquivo).
 *
 * `cartao_unico_copiou` = JSON `{campo: valor}` com o que a conversa RECEBEU da outra conversa da pessoa (só quem recebe leva a marca; quem só leva o carimbo não). Um campo só conta como
 * cópia ENQUANTO ainda tem o valor copiado: se a menina, a Sofia ou a agenda o mudaram depois, deixou de ser cópia e volta a valer como mudança de ORIGEM.
 */
export const ATRIBUTO_COPIOU = 'cartao_unico_copiou';

/** A marca como o Chatwoot a guarda (texto JSON); lixo, lista ou valor que não é texto = vazia. */
export function lerCopiados(attrs: Record<string, unknown> | null | undefined): Record<string, string> {
  const bruto = attrs?.[ATRIBUTO_COPIOU];
  if (typeof bruto !== 'string' || !bruto) return {};
  try {
    const o = JSON.parse(bruto) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    return Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v as string]));
  } catch {
    return {};
  }
}

/** Os campos que AGORA ainda têm o valor que veio por cópia (`attrs` = os `custom_attributes` COMO O CHATWOOT OS TEM, nunca em «papel»). */
export function camposDeCopia(attrs: Record<string, unknown> | null | undefined): string[] {
  return Object.entries(lerCopiados(attrs)).filter(([k, v]) => String(attrs?.[k] ?? '') === v).map(([k]) => k);
}
