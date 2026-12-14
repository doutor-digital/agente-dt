/**
 * Paciente que JÁ É DA CLÍNICA no CRM: a Sofia não atende (é a equipe). Puro, sem importar o resto do CRM (a pausa e a Sofia usam os dois).
 *
 * Incidente de 13/12/2026 (conta 1, conversa 2842, caixa 10 / 0153 de Parauapebas): o seu Raimundo estava EM TRATAMENTO — a ficha do contato dizia
 * `kommo_funil=TRATAMENTO` e `kommo_etapa=EM TRATAMENTO` (vindos da migração do Kommo de 08/12) e a conversa estava em «Fechou» —, mas a trava só olhava
 * `funil`/`etapa_tratamento` NA CONVERSA. A equipe resolveu a conversa (a pausa saiu), ele clicou num anúncio no domingo e a Sofia o atendeu como lead novo.
 * Medido na conta 1 em 14 dias: 12 conversas de contato com ficha TRATAMENTO receberam resposta do robô (9 sem nada de tratamento na conversa).
 *
 * Três sinais, qualquer um basta:
 *  1. a conversa no funil de tratamento (`funil`=Tratamento ou `etapa_tratamento` preenchida) — a regra de sempre;
 *  2. a conversa em «Fechou» (fechou tratamento) ou «Compareceu» (já passou pela avaliação): no Kommo o cartão nessas etapas segurava a Sofia;
 *  3. a FICHA do contato com `kommo_funil`=TRATAMENTO, menos ALTA (quem teve alta e volta com dor nova é lead de novo — a mesma regra da franquia).
 */

/** Etapas da conversa de quem já é paciente: a Sofia não atende. */
export const ETAPAS_DE_PACIENTE: ReadonlySet<string> = new Set(['Fechou', 'Compareceu']);

const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const norm = (v: unknown): string => txt(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ');

/** A ficha do contato (atributos do CONTATO no Chatwoot) diz que ele está no funil de tratamento, sem ter tido alta? */
export function fichaEmTratamento(contato: Record<string, unknown> | null | undefined): boolean {
  if (!contato || typeof contato !== 'object') return false;
  return norm(contato.kommo_funil) === 'TRATAMENTO' && norm(contato.kommo_etapa) !== 'ALTA';
}

/**
 * Por que a Sofia não atende quem já é paciente: `em-tratamento` (funil de tratamento, «Fechou» ou a ficha) ou `ja-compareceu` («Compareceu»); null = não é.
 * `attrs` = atributos da CONVERSA (em papéis); `ficha` = o resultado de `fichaEmTratamento`.
 */
export function motivoDePaciente(attrs: Record<string, unknown>, ficha: boolean): 'em-tratamento' | 'ja-compareceu' | null {
  if (txt(attrs.funil) === 'Tratamento' || txt(attrs.etapa_tratamento)) return 'em-tratamento';
  const etapa = txt(attrs.etapa);
  if (etapa === 'Fechou' || ficha) return 'em-tratamento';
  if (ETAPAS_DE_PACIENTE.has(etapa)) return 'ja-compareceu';
  return null;
}
