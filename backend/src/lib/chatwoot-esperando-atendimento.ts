/**
 * «ESPERANDO ATENDIMENTO» NO SERVIDOR — quem escreveu e a EQUIPE ainda não respondeu (21/12/2026, revisão do sênior no #848).
 *
 * Por que o servidor e não a tela: o `waiting_since` do Chatwoot 4.19.1 é ZERADO por qualquer mensagem pública nossa, inclusive o «Recebemos sua mensagem» que a demora manda aos 5 min
 * (`crm-demora/regras.ts`). Medido em produção (conta 1, 7 dias): 57 avisos em 40 conversas; só 34 tiveram resposta depois (mediana 6 min) e 4 nunca. Quem esperava de verdade ficava fora do chip.
 * A espera aqui é medida pela MESMA regra do alerta de demora (`esperaDaEquipe`: a 1ª mensagem do paciente depois da última resposta HUMANA, com a Sofia como piso, sem contar o robô, a mensagem
 * de espera nem as notas; a passagem da Sofia abre a espera), lida das MENSAGENS da conversa.
 *
 * Leitura por CONTA, compartilhada: as conversas vêm da leitura crua guardada por conta e caixas (funil.controller.ts: `paginasDasCaixas`, só as caixas que a pessoa enxerga) e a leitura das mensagens de
 * cada conversa fica guardada por conta, valendo enquanto a conversa não muda (`last_activity_at` e etiquetas iguais). Todas as abas e todas as pessoas da conta dividem a mesma leitura: o custo não
 * cresce com o número de abas. Nada aqui grava no Chatwoot nem manda mensagem. Módulo puro: a leitura das mensagens entra por parâmetro.
 */
import { ehNaoLead } from './nao-lead.js';
import { classificarMensagem, esperaDaEquipe, mensagensDaConversa } from './crm-demora/regras.js';
import { ehMensagemDeEspera } from './crm-demora/marca.js';
import { conversaLidaDoChatwoot } from './chatwoot-porta.js';
import { ETIQUETA_HUMANO } from './chatwoot-sofia.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';

/** Só as conversas com movimento nos últimos 7 dias entram: a espera de meses atrás é fila morta, não «agora». */
export const JANELA_DA_ESPERA_DIAS = 7;
/** Menos que isto é a Sofia (ou a equipe) ainda respondendo: o chip não pisca a conversa que está sendo respondida naquele segundo. */
export const ESPERA_MINIMA_MIN = 5;
/** Com a etiqueta `sofia-atendendo` a Sofia está conversando: a conversa só entra depois deste tanto (ela travou). */
export const SOFIA_ATENDENDO_MIN = 10;
/** No máximo estas conversas por resposta (as que esperam há mais tempo primeiro). */
export const MAX_NO_CHIP = 200;
/** No máximo estas leituras de mensagens por pedido; o resto entra como «esperando» até a leitura chegar (errar para o lado de mostrar). */
export const MAX_LEITURAS_POR_PEDIDO = 150;
const SIMULTANEAS = 5;
/** Quantas mensagens o Chatwoot devolve por página (a mais nova; `before=<id>` traz as 20 anteriores). */
export const MENSAGENS_POR_PAGINA = 20;
/**
 * Quanto um pedido espera pelas leituras. As leituras são de FUNDO (passam pelo freio do Chatwoot: 3 por segundo, atrás das varreduras): numa conta fria com muitas candidatas o pedido NÃO fica preso
 * na fila — passado o prazo devolve o que já leu (`parcial: true`) e as leituras seguem em andamento, guardadas para o pedido seguinte.
 */
export const PRAZO_DO_PEDIDO_MS = 10_000;
const MAX_POR_CONTA = 4000;

export interface EsperaDaConversa {
  id: number;
  /** quando a equipe passou a dever resposta (ms), `null` = não deve */
  desde: number | null;
}

interface Guardada {
  sig: string;
  desde: number | null;
}
const porConta = new Map<number, Map<number, Guardada>>();
/**
 * A leitura EM ANDAMENTO de cada conversa (conta + conversa + assinatura), compartilhada por todos os pedidos: cinco abas «frias» ao mesmo tempo esperam a MESMA promessa em vez de ler
 * cinco vezes (conta 4 medida: ~47 candidatas, 5 abas = ~235 leituras num Chatwoot de um processo só). A entrada sai quando a leitura termina, com sucesso ou erro.
 */
const emAndamento = new Map<string, Promise<number | null>>();

export function _esquecerEsperas(): void {
  porConta.clear();
  emAndamento.clear();
}

export interface OpcoesDaEspera {
  agoraMs: number;
  robos: ReadonlySet<number>;
  /** a conta tem a Sofia ligada e NÃO tem o robô do CRM: ela fala pelo conector (a fala dele em texto livre conta como a da Sofia) */
  conectorEhSofia: boolean;
  /** quanto o pedido espera pelas leituras (padrão `PRAZO_DO_PEDIDO_MS`); só o teste muda */
  prazoMs?: number;
}

export interface Candidata {
  id: number;
  atividade: number;
  esperandoHumano: boolean;
  sofiaAtendendo: boolean;
  /**
   * a ÚLTIMA mensagem da conversa é do paciente — ou a nossa mensagem de espera, que só sai quando ele estava esperando e some se a equipe responde depois: só estas entram provisoriamente
   * quando a leitura das mensagens ainda não chegou (a do robô, do disparo, a nota ou sem informação, não)
   */
  ultimaDoPaciente: boolean;
  /** de quando a conversa conta como «esperando» enquanto a leitura não chega (ms): a hora da mensagem do paciente; com a NOSSA mensagem de espera por último, ela menos os 5 min que a demora esperou antes de mandá-la */
  desdeProvisorio: number;
  /** muda quando a conversa muda — ou quando muda QUEM é robô (o `/profile` que falhou devolve só o 2 por 5 min): a leitura guardada só vale com a mesma assinatura */
  sig: string;
}

/**
 * As conversas que PODEM ter a equipe devendo resposta: abertas, com movimento nos últimos 7 dias, que não são grupo nem contato interno e cuja ÚLTIMA mensagem não é uma resposta
 * de gente nem da Sofia (se ela é, ninguém espera nada). A última mensagem pode ser do paciente, o aviso da demora, uma nota (a da demora, a da passagem) ou o robô: só a leitura das mensagens decide.
 */
export function candidatas(conversas: readonly any[], o: OpcoesDaEspera): Candidata[] {
  const corte = o.agoraMs / 1000 - JANELA_DA_ESPERA_DIAS * 86400;
  const saida: Candidata[] = [];
  const vistos = new Set<number>();
  for (const c of conversas) {
    const id = Number(c?.id);
    if (!Number.isInteger(id) || id <= 0 || vistos.has(id)) continue;
    if (c?.status !== 'open') continue;
    // grupo e contato INTERNO (a etiqueta `interno` ou o atributo `interno` do contato): a MESMA leitura que a Sofia usa (`chatwoot-porta.ts`)
    const lida = conversaLidaDoChatwoot(c);
    if (!lida || lida.grupo || lida.interno) continue;
    const etq: string[] = Array.isArray(c?.labels) ? c.labels.map(String) : [];
    if (ehNaoLead(etq)) continue; // não é lead (`nao-lead`/`curriculo`, nao-lead.ts): ninguém da equipe está devendo resposta de paciente
    const atividade = Number(c?.last_activity_at) || Number(c?.timestamp) || 0;
    if (atividade < corte) continue;
    const ult = c?.last_non_activity_message;
    const esperandoHumano = etq.includes(ETIQUETA_HUMANO);
    let ultimaDoPaciente = false;
    let desdeProvisorio = atividade * 1000;
    if (ult) {
      const m = classificarMensagem(ult, o.robos, o.conectorEhSofia);
      if (m && (m.papel === 'humano' || m.papel === 'sofia')) continue;
      const aviso = ehMensagemDeEspera(ult);
      ultimaDoPaciente = m?.papel === 'paciente' || aviso;
      if (aviso) desdeProvisorio -= ESPERA_MINIMA_MIN * 60_000; // o aviso sai depois de a espera já ter passado dos minutos da demora: contar da hora dele atrasaria o chip
    }
    vistos.add(id);
    saida.push({ id, atividade, esperandoHumano, sofiaAtendendo: etq.includes(ETIQUETA_SOFIA_ATENDENDO), ultimaDoPaciente, desdeProvisorio, sig: `${atividade}|${esperandoHumano ? 1 : 0}|${o.conectorEhSofia ? 1 : 0}|${[...o.robos].sort((a, b) => a - b).join(',')}` });
  }
  return saida;
}

/** `desde` (ms) da espera da equipe a partir das mensagens cruas da conversa; `null` = a equipe não deve resposta. */
export function desdeDaEspera(mensagens: readonly unknown[], o: { esperandoHumano: boolean; robos: ReadonlySet<number>; conectorEhSofia: boolean }): number | null {
  const e = esperaDaEquipe(mensagensDaConversa([...mensagens], o.robos, o.conectorEhSofia), { esperandoHumano: o.esperandoHumano });
  return e ? e.desde.getTime() : null;
}

/**
 * A página mais nova (`MENSAGENS_POR_PAGINA`) basta para medir a espera? Só NÃO basta quando veio cheia e nenhuma mensagem dela é resposta da equipe/da Sofia nem passagem: aí o paciente pode ter começado a
 * esperar antes dela e a página anterior entra (as 40 mensagens que a demora lê). Havendo uma resposta na página, o que veio antes dela nunca muda a espera.
 */
export function precisaDaPaginaAnterior(pagina: readonly unknown[], o: { robos: ReadonlySet<number>; conectorEhSofia: boolean }): boolean {
  if (pagina.length < MENSAGENS_POR_PAGINA) return false;
  return !pagina.some((m) => {
    const c = classificarMensagem(m, o.robos, o.conectorEhSofia);
    return c !== null && c.papel !== 'paciente' && c.papel !== 'robo';
  });
}

/** Este `desde` já conta como «esperando»? (≥ 5 min; ≥ 10 com a Sofia atendendo). */
export function jaEstaEsperando(desde: number | null, sofiaAtendendo: boolean, agoraMs: number): boolean {
  if (desde === null) return false;
  const min = (agoraMs - desde) / 60_000;
  return min >= (sofiaAtendendo ? SOFIA_ATENDENDO_MIN : ESPERA_MINIMA_MIN);
}

/**
 * Quem espera na conta, do que espera há mais tempo para o que espera há menos. `ler(id)` devolve as mensagens cruas da conversa (uma página). A leitura de cada conversa é guardada por conta e só se
 * repete quando a conversa mudou; no máximo `MAX_LEITURAS_POR_PEDIDO` por pedido (o resto entra provisoriamente, com `parcial: true`). Uma leitura que falha também entra provisoriamente e não é guardada.
 */
export async function esperandoNaConta(conta: number, conversas: readonly any[], o: OpcoesDaEspera & { ler: (id: number) => Promise<unknown[]> }): Promise<{ itens: EsperaDaConversa[]; parcial: boolean }> {
  const cands = candidatas(conversas, o);
  let guardadas = porConta.get(conta);
  if (!guardadas) { guardadas = new Map(); porConta.set(conta, guardadas); }
  // a conversa que saiu da lista (fechada, antiga, fora das caixas desta pessoa) não pesa na memória; o teto vale para o pior caso
  const agora = new Set(cands.map((c) => c.id));
  if (guardadas.size > MAX_POR_CONTA) for (const k of guardadas.keys()) if (!agora.has(k)) guardadas.delete(k);
  const lerAgora: Candidata[] = [];
  const resultado = new Map<number, number | null>();
  for (const c of cands) {
    const g = guardadas.get(c.id);
    if (g && g.sig === c.sig) resultado.set(c.id, g.desde);
    else lerAgora.push(c);
  }
  const doPedido = lerAgora.slice(0, MAX_LEITURAS_POR_PEDIDO);
  let parcial = lerAgora.length > doPedido.length;
  let i = 0;
  const lerUma = (c: Candidata): Promise<number | null> => {
    const chave = `${conta}|${c.id}|${c.sig}`;
    let p = emAndamento.get(chave);
    if (!p) {
      p = o.ler(c.id)
        .then((msgs) => {
          const desde = desdeDaEspera(msgs, { esperandoHumano: c.esperandoHumano, robos: o.robos, conectorEhSofia: o.conectorEhSofia });
          guardadas!.set(c.id, { sig: c.sig, desde });
          return desde;
        })
        .finally(() => { if (emAndamento.get(chave) === p) emAndamento.delete(chave); });
      emAndamento.set(chave, p);
    }
    return p;
  };
  const operario = async () => {
    for (;;) {
      const c = doPedido[i++];
      if (!c) return;
      try {
        resultado.set(c.id, await lerUma(c));
      } catch {
        parcial = true; // não guarda: a próxima leitura tenta de novo
      }
    }
  };
  // o pedido espera até o prazo; passado ele, responde com o que já leu e os operários seguem lendo em segundo plano (cada leitura se guarda sozinha)
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const estourou = await Promise.race([
    Promise.all(Array.from({ length: Math.min(SIMULTANEAS, doPedido.length) }, operario)).then(() => false),
    new Promise<boolean>((r) => { relogio = setTimeout(() => r(true), o.prazoMs ?? PRAZO_DO_PEDIDO_MS); }),
  ]);
  clearTimeout(relogio);
  if (estourou) parcial = true;
  const itens: EsperaDaConversa[] = [];
  for (const c of cands) {
    if (!resultado.has(c.id)) {
      // sem leitura ainda: errar para o lado de MOSTRAR, contando do último movimento da conversa, mas SÓ se a última mensagem é do paciente (robô, disparo e nota não são pedido de ninguém)
      if (c.ultimaDoPaciente && jaEstaEsperando(c.desdeProvisorio, c.sofiaAtendendo, o.agoraMs)) itens.push({ id: c.id, desde: c.desdeProvisorio });
      continue;
    }
    const desde = resultado.get(c.id) ?? null;
    if (jaEstaEsperando(desde, c.sofiaAtendendo, o.agoraMs)) itens.push({ id: c.id, desde });
  }
  itens.sort((a, b) => (a.desde ?? 0) - (b.desde ?? 0) || a.id - b.id);
  return { itens: itens.slice(0, MAX_NO_CHIP), parcial };
}
