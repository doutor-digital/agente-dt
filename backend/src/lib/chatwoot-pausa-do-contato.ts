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
 * Custo: uma leitura das etiquetas do contato (`GET contacts/:id/labels`) por conversa a cada 30 minutos de conversa ativa (a memória tem validade: a etiqueta
 * posta no contato no meio da conversa vale na leitura seguinte). Conversa com a marca ou já pausada não lê nada.
 *
 * Limites conhecidos: (a) só vale na caixa em que a conversa é única por contato (WhatsApp oficial, `lock_to_single_conversation`); numa caixa em que o paciente abre
 * conversa NOVA depois de resolver, a conversa nova herda a pausa de novo; (b) quem lê a etiqueta da conversa sem a Sofia rodar (régua, convite) só vê a pausa
 * depois que o contato escreve e a conversa é pausada aqui. O aviso de mensagem do Chatwoot não traz as etiquetas do contato, por isso a leitura existe.
 *
 * Se a leitura falhar, a Sofia segue como antes (não cala todo mundo por um soluço da API) e tenta de novo na mensagem seguinte. Se a GRAVAÇÃO da pausa falhar, a
 * Sofia cala (o contato está pausado) e tenta de novo na mensagem seguinte. No modo «seco» a Sofia cala sem gravar nada.
 *
 * Chave de emergência: `CHATWOOT_PAUSA_DO_CONTATO=0` desliga (ligada por padrão).
 */

import { logger } from './logger.js';
import { ETIQUETA_PAUSA, pausarSemMensagem, type PortaDaPausa } from './chatwoot-pausa.js';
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
  /** grava SÓ a marca da herança (a conversa já estava pausada por outra pessoa: a pausa e quem a pôs ficam como estão); LANÇA se o Chatwoot falhar */
  marcarPeloContato?(conversa: number): Promise<void>;
}

const TETO_DA_MEMORIA = 20_000;
/** quanto tempo vale «o contato não tinha a etiqueta» antes de ler de novo */
export const VALIDADE_DA_CONFERENCIA_MS = 30 * 60_000;

/**
 * `calar`: o contato está pausado e a conversa ainda não tinha herdado → a Sofia não responde. `seguir`: nada a fazer aqui (o resto das travas decide).
 * `conferidas` = a memória da conta (conversas já lidas nesta vida do processo).
 */
export async function herdarPausaDoContato(a: {
  conversa: number;
  lida: ConversaLida;
  modo: 'seco' | 'ligado';
  conferidas: Map<number, number>;
  portas: PortasDaPausaDoContato;
  ligada?: boolean;
  /** a conversa vai calar por OUTRA razão (tratamento, grupo, interno, esperando humano): a herança não pausa nada; só grava a marca se a conversa já estava pausada */
  jaCalada?: boolean;
  agora?: () => number;
}): Promise<'calar' | 'seguir'> {
  const { conversa, lida, portas } = a;
  if (a.ligada === false || !portas.etiquetasDoContato) return 'seguir';
  if (!lida.contatoId || lida.grupo || lida.interno) return 'seguir';
  // outra razão de calar (tratamento, grupo…) e a conversa não está pausada: não há o que herdar aqui
  if (a.jaCalada && !lida.etiquetas.includes(ETIQUETA_PAUSA)) return 'seguir';
  // já herdou uma vez (e alguém devolveu à Sofia, ou resolveu): não herda de novo
  if (lida.attrs[ATRIBUTO_PAUSA_DO_CONTATO]) return 'seguir';
  const agora = (a.agora ?? Date.now)();
  if ((a.conferidas.get(conversa) ?? 0) > agora) return 'seguir';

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
    a.conferidas.set(conversa, agora + VALIDADE_DA_CONFERENCIA_MS);
    return 'seguir';
  }

  // a conversa JÁ está pausada (a equipe assumiu, ou respondeu pelo celular): quem cala é `motivoDeNaoResponder`. Mas a herança fica registrada agora: quando a
  // atendente clicar em «Devolver para a Sofia», o contato (que segue com a etiqueta) não pode pausar a conversa de novo.
  if (lida.etiquetas.includes(ETIQUETA_PAUSA)) {
    if (a.modo !== 'seco' && portas.marcarPeloContato) {
      await portas.marcarPeloContato(conversa).catch((err) =>
        logger.warn({ err: String(err), conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: não consegui gravar a marca da herança numa conversa já pausada (tenta de novo na próxima mensagem)'),
      );
    }
    return 'seguir';
  }

  if (a.modo === 'seco') {
    logger.info({ conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: [SECO] o contato está com ia-pausada — a Sofia ficaria calada (nada gravado)');
    return 'calar';
  }
  if (!portas.pausarPeloContato) return 'seguir';
  try {
    const r = await portas.pausarPeloContato(conversa);
    // `ignorada` = a conversa não está aberta (resolvida): nada foi gravado; a Sofia cala do mesmo jeito e a mensagem seguinte tenta de novo
    if (r === 'ignorada') logger.warn({ conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada, mas a conversa não está aberta — nada gravado, a Sofia fica calada');
    else logger.info({ conversa, contato: lida.contatoId, resultado: r }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada — a conversa foi pausada e a Sofia fica calada');
  } catch (err) {
    // o contato ESTÁ pausado: sem a gravação a Sofia ainda assim não responde; a próxima mensagem tenta de novo
    logger.error({ err: String(err), conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada, mas não consegui pausar a conversa — a Sofia fica calada');
  }
  return 'calar';
}

/**
 * A porta da pausa para o tráfego AO VIVO: as gravações entram na fila de etiquetas da conversa (`mudarEtiquetas`, que relê a lista dentro da fila) e os atributos
 * são mesclados com os que a conversa tem AGORA (só as chaves que a pausa mudou), para a pausa herdada nunca desfazer o que o anúncio, o formulário ou a origem
 * acabaram de gravar. `base` = a porta da pausa de sempre; `mudar` = `mudarEtiquetas` da conta.
 */
export function portaDaPausaEmFila(base: PortaDaPausa, mudar: (conversa: number, somar: string[], tirar: string[]) => Promise<void>): PortaDaPausa {
  let etiquetasLidas: string[] = [];
  let atributosLidos: Record<string, unknown> = {};
  return {
    ...base,
    async conversa(id) {
      const c = await base.conversa(id);
      etiquetasLidas = c.etiquetas;
      atributosLidos = c.attrs;
      return c;
    },
    async etiquetas(id, lista) {
      const lidas = etiquetasLidas;
      await mudar(id, lista.filter((e) => !lidas.includes(e)), lidas.filter((e) => !lista.includes(e)));
      etiquetasLidas = [...lista]; // o desfazer de `pausarSemMensagem` (atributos que falham) parte do que acabou de ser gravado
    },
    async atributos(id, attrs) {
      const mudados = Object.fromEntries(Object.entries(attrs).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(atributosLidos[k])));
      const agora = (await base.conversa(id)).attrs;
      await base.atributos(id, { ...agora, ...mudados });
    },
  };
}

/** Grava SÓ a marca da herança, sem tocar na etiqueta nem em quem pausou. */
export async function marcarHeranca(porta: PortaDaPausa, conversa: number, extras: Record<string, unknown>): Promise<void> {
  const c = await porta.conversa(conversa);
  await porta.atributos(conversa, { ...c.attrs, ...extras });
}

/**
 * A pausa herdada do contato, pela porta em fila. `extras` = a marca da herança. Se a conversa já estava pausada (alguém pausou entre a leitura e a gravação),
 * a pausa e quem a pôs ficam como estão e só a marca é gravada.
 */
export async function pausarPorHeranca(porta: PortaDaPausa, conversa: number, extras: Record<string, unknown>): Promise<string> {
  const r = await pausarSemMensagem(conversa, POR_PAUSA_DO_CONTATO, porta, { atributosExtras: extras });
  if (r === 'ja-pausada' || r === 'ja-pausada-nossa') await marcarHeranca(porta, conversa, extras);
  return r;
}
