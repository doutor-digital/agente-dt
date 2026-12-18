/**
 * A MARCA dos campos que vieram POR CÓPIA do cartão único (`chatwoot-cartao-unico`, #782), lida pelo CAPI (#783) e pela régua (#787). Módulo PURO, igual nos três PRs (o mesmo arquivo).
 *
 * `cartao_unico_copiou` = JSON `{campo: valor}` com o que a conversa RECEBEU da outra conversa da pessoa (só quem recebe leva a marca; quem só leva o carimbo não). Um campo só conta como
 * cópia ENQUANTO continua no MESMO ESTADO do que foi copiado: se a menina, a Sofia ou a agenda o mudaram para outro estado, deixou de ser cópia e volta a valer como mudança de ORIGEM.
 * «Mesmo estado» para a etapa compara o que o valor copiado JÁ SIGNIFICAVA, não o texto: Agendado e Confirmado são a mesma consulta (só mudou a confirmação).
 */
export const ATRIBUTO_COPIOU = 'cartao_unico_copiou';
/**
 * DE QUAL conversa cada campo copiado veio (`cartao_unico_de`, JSON `{campo: id da conversa de origem}`) e QUANDO a mudança aconteceu na origem (`cartao_unico_em`, JSON `{campo: data ISO}`).
 * A PRIMEIRA junção de uma pessoa copia ESTADO ANTIGO (tudo o que as duas conversas já tinham): esses campos NÃO levam data — «sem data, nunca gera evento». Nas junções seguintes o campo leva a
 * data em que o cartão único viu a mudança na origem (no máximo 2 min depois dela).
 */
export const ATRIBUTO_DE = 'cartao_unico_de';
export const ATRIBUTO_EM = 'cartao_unico_em';

const semAcento = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
/** Agendado e Confirmado são a MESMA consulta (a mesma etapa para quem conta eventos); o resto compara o texto. */
function estadoDoCampo(campo: string, valor: unknown): string {
  const v = semAcento(valor);
  return campo === 'etapa' && v === 'confirmado' ? 'agendado' : v;
}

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

/** Os campos que AGORA ainda estão no mesmo estado do que veio por cópia (`attrs` = os `custom_attributes` COMO O CHATWOOT OS TEM, nunca em «papel»). */
export function camposDeCopia(attrs: Record<string, unknown> | null | undefined): string[] {
  return Object.entries(lerCopiados(attrs)).filter(([k, v]) => estadoDoCampo(k, attrs?.[k]) === estadoDoCampo(k, v)).map(([k]) => k);
}

function lerMapa(attrs: Record<string, unknown> | null | undefined, chave: string): Record<string, unknown> {
  const bruto = attrs?.[chave];
  if (typeof bruto !== 'string' || !bruto) return {};
  try {
    const o = JSON.parse(bruto) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A origem de cada campo que AINDA vale como cópia; lixo = vazio. */
export function origensDaCopia(attrs: Record<string, unknown> | null | undefined): Record<string, number> {
  const validos = new Set(camposDeCopia(attrs));
  return Object.fromEntries(Object.entries(lerMapa(attrs, ATRIBUTO_DE)).filter(([k, v]) => validos.has(k) && Number.isInteger(v) && (v as number) > 0).map(([k, v]) => [k, v as number]));
}

/** QUANDO cada campo que ainda vale como cópia mudou na origem (ISO). Campo SEM data aqui = estado antigo da primeira junção: nunca gera evento. */
export function datasDaCopia(attrs: Record<string, unknown> | null | undefined): Record<string, string> {
  const validos = new Set(camposDeCopia(attrs));
  return Object.fromEntries(Object.entries(lerMapa(attrs, ATRIBUTO_EM)).filter(([k, v]) => validos.has(k) && typeof v === 'string' && !Number.isNaN(Date.parse(v))).map(([k, v]) => [k, v as string]));
}
