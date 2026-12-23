/**
 * A PAUSA QUE VEM DO CONTATO.
 *
 * Quem importa contatos (Imperatriz: 940 com `ia-pausada`) põe a etiqueta no CONTATO, mas a Sofia, a faixa «Devolver para a Sofia» e a régua leem a etiqueta da
 * CONVERSA. Sem esta ponte, o primeiro «oi» de um contato pausado seria respondido pela IA, e as 5.639 etiquetas de contato que existem hoje nas contas 5 a 15
 * (medido em 23/12/2026) não valeriam nada.
 *
 * A regra, na primeira mensagem que a Sofia lê de uma conversa:
 *  1. o contato tem `ia-pausada` e a conversa NÃO: a conversa é pausada de verdade (etiqueta + `ia_pausada_por`, sem nota e sem mensagem, a mesma pausa do
 *     botão «Pausar a Sofia») e a Sofia fica calada. A faixa laranja «Devolver para a Sofia» passa a funcionar nela;
 *  2. a conversa guarda a marca `ia_pausa_do_contato_em`: a pausa herdada vale UMA VEZ por conversa. Quem clica em «Devolver para a Sofia» (ou resolve a
 *     conversa) tira a pausa da conversa e a Sofia NÃO a repõe na mensagem seguinte, embora o contato siga com a etiqueta (a atendente decidiu; a etiqueta do
 *     contato não precisa ser tirada, e nada mais a lê).
 *
 * Custo: uma leitura das etiquetas do contato (`GET contacts/:id/labels`) por conversa por vida do processo. Conversa com a marca, já pausada ou já conferida
 * não lê nada. O aviso de mensagem do Chatwoot não traz as etiquetas do contato, por isso a leitura existe.
 *
 * Se a leitura falhar, a Sofia segue como antes (não cala todo mundo por um soluço da API) e tenta de novo na mensagem seguinte. Se a GRAVAÇÃO da pausa falhar, a
 * Sofia cala (o contato está pausado) e tenta de novo na mensagem seguinte. No modo «seco» a Sofia cala sem gravar nada.
 *
 * Chave de emergência: `CHATWOOT_PAUSA_DO_CONTATO=0` desliga (ligada por padrão).
 */

import { logger } from './logger.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import type { ConversaLida } from './chatwoot-porta.js';

/** Atributo da conversa: quando a pausa do contato foi herdada. Enquanto existir, a conversa não herda de novo (nem depois de «Devolver para a Sofia»). */
export const ATRIBUTO_PAUSA_DO_CONTATO = 'ia_pausa_do_contato_em';
/** Quem aparece como «Pausada por …» na faixa do painel. */
export const POR_PAUSA_DO_CONTATO = 'etiqueta do contato';

export const pausaDoContatoLigada = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_PAUSA_DO_CONTATO ?? '').trim() !== '0';

export interface PortasDaPausaDoContato {
  /** as etiquetas do CONTATO (`GET contacts/:id/labels`); null = não deu para ler. Ausente: a regra não roda. */
  etiquetasDoContato?(contatoId: number): Promise<string[] | null>;
  /** pausa a conversa (etiqueta + atributos, sem nota nem mensagem) e grava a marca da herança; LANÇA se o Chatwoot falhar */
  pausarPeloContato?(conversa: number): Promise<string>;
}

const TETO_DA_MEMORIA = 20_000;

/**
 * `calar`: o contato está pausado e a conversa ainda não tinha herdado → a Sofia não responde. `seguir`: nada a fazer aqui (o resto das travas decide).
 * `conferidas` = a memória da conta (conversas já lidas nesta vida do processo).
 */
export async function herdarPausaDoContato(a: {
  conversa: number;
  lida: ConversaLida;
  modo: 'seco' | 'ligado';
  conferidas: Set<number>;
  portas: PortasDaPausaDoContato;
  ligada?: boolean;
}): Promise<'calar' | 'seguir'> {
  const { conversa, lida, portas } = a;
  if (a.ligada === false || !portas.etiquetasDoContato) return 'seguir';
  if (!lida.contatoId || lida.grupo || lida.interno) return 'seguir';
  // já pausada: quem cala é `motivoDeNaoResponder`. Já herdou uma vez (e alguém devolveu à Sofia, ou resolveu): não herda de novo.
  if (lida.etiquetas.includes(ETIQUETA_PAUSA)) return 'seguir';
  if (lida.attrs[ATRIBUTO_PAUSA_DO_CONTATO]) return 'seguir';
  if (a.conferidas.has(conversa)) return 'seguir';

  let doContato: string[] | null;
  try {
    doContato = await portas.etiquetasDoContato(lida.contatoId);
  } catch (err) {
    logger.warn({ err: String(err), conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: não consegui ler as etiquetas do contato — a Sofia segue como antes');
    return 'seguir';
  }
  if (!doContato) return 'seguir';
  if (!doContato.some((e) => e.trim().toLowerCase() === ETIQUETA_PAUSA)) {
    if (a.conferidas.size >= TETO_DA_MEMORIA) a.conferidas.clear();
    a.conferidas.add(conversa);
    return 'seguir';
  }

  if (a.modo === 'seco') {
    logger.info({ conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: [SECO] o contato está com ia-pausada — a Sofia ficaria calada (nada gravado)');
    return 'calar';
  }
  if (!portas.pausarPeloContato) return 'seguir';
  try {
    const r = await portas.pausarPeloContato(conversa);
    logger.info({ conversa, contato: lida.contatoId, resultado: r }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada — a conversa foi pausada e a Sofia fica calada');
  } catch (err) {
    // o contato ESTÁ pausado: sem a gravação a Sofia ainda assim não responde; a próxima mensagem tenta de novo
    logger.error({ err: String(err), conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada, mas não consegui pausar a conversa — a Sofia fica calada');
  }
  return 'calar';
}
