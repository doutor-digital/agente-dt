/**
 * A MARCA da conversa aberta pelo lembrete (`chatwoot-conversa-do-lembrete`): a etiqueta `lembrete-consulta`.
 *
 * O Chatwoot 4.19.1 grava `waiting_since` na CRIAÇÃO da conversa, então uma conversa vazia aberta por nós aparece como «paciente esperando» (Hoje, sino, presença), entra em «Chegaram hoje» e
 * «Agendaram hoje» e vira lead nos Relatórios — e a caixa 12 atribui sozinha. A etiqueta diz «esta conversa é nossa e o paciente ainda não falou»: tudo o que conta espera, chegada, agendamento,
 * lead e sino a IGNORA (`semFalaDoPaciente`). Na PRIMEIRA mensagem recebida do paciente o webhook tira a etiqueta (`eventoDePrimeiraFala`) e a conversa passa a contar normal.
 * (Não abri como `pending`/`snoozed`: não dá para provar aqui que régua, agenda e a resposta do paciente seguem vendo a conversa nesses status — ver o PR.)
 */
export const ETIQUETA_LEMBRETE = 'lembrete-consulta';

/** A conversa (etiquetas do Chatwoot) é uma aberta pelo lembrete em que o paciente ainda não falou? */
export function semFalaDoPaciente(etiquetas: unknown): boolean {
  return Array.isArray(etiquetas) && etiquetas.some((e) => String(e).trim().toLowerCase() === ETIQUETA_LEMBRETE);
}

/** Corpo do webhook `message_created` → a conversa em que o PACIENTE acaba de falar pela 1ª vez (tem a marca) ou null. Mensagem nossa, nota e grupo não contam. */
export function eventoDePrimeiraFala(corpo: any): { conversa: number } | null {
  if (corpo?.event !== 'message_created') return null;
  const tipo = corpo?.message_type;
  if (!(tipo === 'incoming' || tipo === 0)) return null;
  if (corpo?.private === true) return null;
  const conversa = Number(corpo?.conversation?.id);
  if (!Number.isInteger(conversa) || conversa <= 0) return null;
  if (!semFalaDoPaciente(corpo?.conversation?.labels)) return null;
  return { conversa };
}
