/**
 * A memória das recusas do portão `follow-up-um-cerebro` (módulo sem dependências: o `addMessage` e o worker importam daqui sem puxar o resto).
 *
 * Em memória, 1 h: quantas vezes o texto de um degrau já foi recusado e por quê. Um reinício do processo zera (o pior é mais uma tentativa).
 * Quando a escada RECOMEÇA (o paciente escreveu, `addMessage`; ou `reiniciarFollowUp`) a conversa inteira é esquecida: um degrau novo não herda a recusa do antigo.
 */
interface Recusa {
  n: number;
  ate: number;
  motivo: string;
}

export const VALIDADE_DAS_RECUSAS_MS = 3_600_000;
const recusas = new Map<string, Recusa>();
const chave = (conversationId: string, indice: number): string => `${conversationId}|${indice}`;

export function recusasVigentes(conversationId: string, indice: number, agora: number = Date.now()): number {
  const r = recusas.get(chave(conversationId, indice));
  if (!r) return 0;
  if (r.ate <= agora) {
    recusas.delete(chave(conversationId, indice));
    return 0;
  }
  return r.n;
}

export function anotarRecusa(conversationId: string, indice: number, motivo: string, agora: number = Date.now()): void {
  if (recusas.size > 5000) recusas.clear();
  recusas.set(chave(conversationId, indice), { n: recusasVigentes(conversationId, indice, agora) + 1, ate: agora + VALIDADE_DAS_RECUSAS_MS, motivo });
}

export function esquecerRecusa(conversationId: string, indice: number): void {
  recusas.delete(chave(conversationId, indice));
}

/** O motivo da última recusa deste degrau (para o agente não repetir o erro na nova tentativa); null = nenhuma vigente. */
export function motivoDaRecusaAnterior(conversationId: string, indice: number, agora: number = Date.now()): string | null {
  const r = recusas.get(chave(conversationId, indice));
  return r && r.ate > agora ? r.motivo : null;
}

/** A escada desta conversa recomeçou: nada do que foi recusado vale mais. */
export function esquecerRecusasDaConversa(conversationId: string): void {
  const prefixo = `${conversationId}|`;
  for (const k of recusas.keys()) if (k.startsWith(prefixo)) recusas.delete(k);
}

/** Só para teste. */
export const esquecerTodasAsRecusas = (): void => recusas.clear();
