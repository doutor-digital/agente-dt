/**
 * A PAUSA QUE VEM DO CONTATO.
 *
 * Quem importa contatos (Imperatriz: 994 com `ia-pausada` em 23/12/2026; rede: 5.600+ nas contas 5 a 15) põe a etiqueta no CONTATO, mas a Sofia, a faixa «Devolver
 * para a Sofia» e a régua leem a etiqueta da CONVERSA. Sem esta ponte, o primeiro «oi» de um contato pausado seria respondido pela IA.
 *
 * A regra, em toda mensagem que a Sofia lê de uma conversa SEM `ia-pausada`:
 *  1. o contato tem `ia-pausada`: a conversa é pausada de verdade (etiqueta + `ia_pausada_por`, sem nota e sem mensagem, a mesma pausa do botão «Pausar a Sofia»)
 *     e a Sofia fica calada. A faixa laranja «Devolver para a Sofia» passa a funcionar nela;
 *  2. a pausa do contato SÓ ACABA no «Devolver para a Sofia» (decisão do João, 23/12/2026): o «Devolver» tira a etiqueta da conversa E a do contato
 *     (`reativar`, chatwoot-pausa.ts). Resolver a conversa, ou um anúncio novo, não devolvem à Sofia enquanto o contato estiver com a etiqueta (`reativar` com
 *     `quem` = null devolve «segue-pausada»); e, se a conversa for reaberta sem a etiqueta por outro caminho, a regra 1 a pausa de novo.
 *
 * Sem marca nem estado novo: a verdade é a etiqueta do contato. Uma gravação que falha no meio se cura sozinha (a mensagem seguinte lê o contato e pausa de novo).
 *
 * Custo: uma leitura das etiquetas do contato (`GET contacts/:id/labels`) por conversa a cada 30 minutos de conversa ativa (a memória só guarda «o contato NÃO tinha
 * a etiqueta»; a etiqueta posta depois vale na leitura seguinte). Conversa já pausada não lê nada. O aviso de mensagem do Chatwoot não traz as etiquetas do contato.
 *
 * Se a leitura falhar, a Sofia segue como antes (não cala todo mundo por um soluço da API) e tenta de novo na mensagem seguinte. Se a GRAVAÇÃO da pausa falhar,
 * a Sofia cala (o contato está pausado) e tenta de novo na mensagem seguinte. No modo «seco» a Sofia cala sem gravar nada.
 *
 * Limites: quem tira a etiqueta da conversa SEM o botão (menu de etiquetas do Chatwoot) vê a pausa voltar na mensagem seguinte; a régua e o convite leem só a conversa,
 * então só enxergam a pausa depois que o contato escreve.
 *
 * Chave de emergência: `CHATWOOT_PAUSA_DO_CONTATO=0` desliga (ligada por padrão), tanto aqui quanto no «Devolver».
 */

import { logger } from './logger.js';
import { ETIQUETA_PAUSA, pausaDoContatoLigada, pausarSemMensagem, type PortaDaPausa } from './chatwoot-pausa.js';
import type { ConversaLida } from './chatwoot-porta.js';

export { pausaDoContatoLigada };
/** Quem aparece como «Pausada por …» na faixa do painel. */
export const POR_PAUSA_DO_CONTATO = 'etiqueta do contato';

export interface PortasDaPausaDoContato {
  /** as etiquetas do CONTATO (`GET contacts/:id/labels`); null = não deu para ler. Ausente: a regra não roda. */
  etiquetasDoContato?(contatoId: number): Promise<string[] | null>;
  /** pausa a conversa (etiqueta + atributos, sem nota nem mensagem); LANÇA se o Chatwoot falhar */
  pausarPeloContato?(conversa: number): Promise<string>;
}

const TETO_DA_MEMORIA = 20_000;
/** quanto tempo vale «o contato não tinha a etiqueta» antes de ler de novo */
export const VALIDADE_DA_CONFERENCIA_MS = 30 * 60_000;

/**
 * `calar`: o contato está pausado e a conversa ainda não → a Sofia não responde. `seguir`: nada a fazer aqui (o resto das travas decide).
 * `conferidas` = a memória da conta (conversa → até quando vale «o contato não tinha a etiqueta»).
 */
export async function herdarPausaDoContato(a: {
  conversa: number;
  lida: ConversaLida;
  modo: 'seco' | 'ligado';
  conferidas: Map<number, number>;
  portas: PortasDaPausaDoContato;
  ligada?: boolean;
  agora?: () => number;
}): Promise<'calar' | 'seguir'> {
  const { conversa, lida, portas } = a;
  if (a.ligada === false || !portas.etiquetasDoContato) return 'seguir';
  if (!lida.contatoId || lida.grupo || lida.interno) return 'seguir';
  // já pausada: quem cala é `motivoDeNaoResponder`, e quem a encerra é o «Devolver» (que também limpa o contato)
  if (lida.etiquetas.includes(ETIQUETA_PAUSA)) return 'seguir';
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
    // o contato ESTÁ pausado: sem a gravação a Sofia ainda assim não responde; a próxima mensagem lê o contato de novo e tenta outra vez
    logger.error({ err: String(err), conversa, contato: lida.contatoId }, 'chatwoot-pausa-do-contato: o contato está com ia-pausada, mas não consegui pausar a conversa — a Sofia fica calada');
  }
  return 'calar';
}

/**
 * A porta da pausa para o tráfego AO VIVO: as gravações entram na fila de etiquetas da conversa (`mudarEtiquetas`, que relê a lista dentro da fila) e os atributos
 * são mesclados com os que a conversa tem AGORA (só as chaves que a pausa mudou), para a pausa herdada não desfazer o que o anúncio, o formulário ou a origem
 * acabaram de gravar (a janela entre a leitura e o POST dos atributos continua existindo, como em todo escritor de atributos). `base` = a porta da pausa de sempre;
 * `mudar` = `mudarEtiquetas` da conta.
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

/** A pausa herdada do contato, pela porta em fila. */
export const pausarPorHeranca = (porta: PortaDaPausa, conversa: number) => pausarSemMensagem(conversa, POR_PAUSA_DO_CONTATO, porta);
