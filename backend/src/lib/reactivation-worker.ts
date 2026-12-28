import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { ehFeriadoNacionalAgora } from './feriados.js';
import { emPausa } from './pausa-unidade.js';
import { createKommoClient, type KommoClient, type KommoLead } from '../services/kommo.service.js';
import { estadoEtapaDoLead } from '../services/lead-stage.service.js';
import { leadPausadoPorJanela } from './pausa-lead.js';
import { falaDaEquipeDesde } from './pausa-equipe.js';
import { pacienteDeRedeSocialCalado } from './sofia-so-whatsapp.js';
import { temEtiquetaDePrioridade } from '../agent/sinal-de-alerta.js';
import { decisaoDaTrava, estadoDoJaEPaciente, pacienteNoCartao } from './ja-e-paciente.js';
import { registrarSimulacao } from './so-no-papel.js';
import { optOut } from './etiquetas-auto.js';
import { desfechoImpossivel, motivoParaEvitar, passarPeloPortaoDoDegrau, type ResultadoDoPortao } from './follow-up-um-cerebro.js';
import { conversaPediuParaSair, MOTIVO_OPT_OUT_NO_CARTAO, MOTIVO_PEDIU_PARA_SAIR, type VereditoDoEnvio } from './follow-up-trava-final.js';
import { campoMarcado, motivoQueBarraAReativacao, pararPorSaida, textosDoPaciente, vereditoAgora } from './follow-up-worker.js';

const SWEEP_MS = 5 * 60_000;
const ESPERA_MIN = 30;
const JANELA_WHATSAPP_MIN = 23 * 60;
const MAX_REATIVACOES = 2;

/**
 * Tentativas SEGUIDAS da mesma conversa que gastaram a IA e não saíram, dentro de `JANELA_DAS_FALHAS_MS`: envio que lançou ou texto barrado (trava da régua ou portão).
 * Em memória: zera no reinício e quando uma volta termina com outro desfecho (sem texto da IA não soma nem zera).
 */
export const MAX_FALHAS_POR_CONVERSA = 3;
const JANELA_DAS_FALHAS_MS = 30 * 60_000;
const falhasDeEnvio = new Map<string, { n: number; em: number }>();
/** Soma uma falha e devolve quantas a conversa já tem na janela (falha antiga, de mais de 30 min, recomeça a conta). */
export function anotarFalhaDeEnvio(convId: string, agora: number = Date.now()): number {
  if (falhasDeEnvio.size > 5000) falhasDeEnvio.clear();
  const antes = falhasDeEnvio.get(convId);
  const n = antes && agora - antes.em <= JANELA_DAS_FALHAS_MS ? antes.n + 1 : 1;
  falhasDeEnvio.set(convId, { n, em: agora });
  return n;
}
/** A conversa terminou uma volta sem exceção: as falhas anteriores não contam mais. */
export function esquecerFalhasDaConversa(convId: string): void {
  falhasDeEnvio.delete(convId);
}
export function esquecerFalhasDeEnvio(): void {
  falhasDeEnvio.clear();
}

/** A unidade tem por onde falar com o paciente (salesbot ou bypass + campo de resposta)? Sem isso o Kommo só grava NOTA no cartão — e isso nunca se resolve sozinho. */
export function unidadeTemCanalDeEnvio(unit: Pick<Unit, 'kommoBypassSalesbot' | 'kommoSalesbotId' | 'kommoReplyFieldId'>): boolean {
  return !!unit.kommoReplyFieldId && (!!unit.kommoBypassSalesbot || !!unit.kommoSalesbotId);
}

/** A unidade ainda quer a reativação AGORA (chave ligada e fora de pausa)? Relida do banco a cada conversa: desligar no meio da varredura vale na hora. */
export function reativacaoPermitida(unit: Pick<Unit, 'reactivationEnabled'> & Parameters<typeof emPausa>[0]): boolean {
  return unit.reactivationEnabled && !emPausa(unit);
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

function agoraLocal(tz: string): { minutos: number; diaSemana: number } {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz || 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(p.find((x) => x.type === 'hour')?.value ?? 0);
  const m = Number(p.find((x) => x.type === 'minute')?.value ?? 0);
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    minutos: h * 60 + m,
    diaSemana: dias[p.find((x) => x.type === 'weekday')?.value ?? 'Mon'] ?? 1,
  };
}

function paraMinutos(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

/**
 * Janela em que vale reativar a IA num lead que o humano não assumiu.
 *
 * NÃO olha o dia da semana de propósito. Antes olhava — usava `spineAgendaDays`, que
 * nas unidades é seg–sex — e o efeito era o pior possível: um lead quente que a IA
 * pausasse na sexta à noite ficava parado até segunda 08:00. No fim de semana não há
 * SDR para assumir, então a trava garantia justamente o que ela deveria evitar.
 *
 * A clínica estar fechada é quando a IA mais importa: ela continua consultando a
 * agenda e marcando para o próximo dia útil. O que a agenda fechada impede é a
 * CONSULTA acontecer no domingo, não o agendamento ser feito no domingo.
 *
 * O que continua valendo é a hora civilizada — a janela segue presa ao horário da
 * unidade, com piso 08:00 e teto 20:00. Ninguém recebe mensagem de madrugada.
 */
function dentroDoHorario(unit: Unit): boolean {
  if (ehFeriadoNacionalAgora(new Date(), unit.spineTimezone ?? 'America/Sao_Paulo')) return false;
  const { minutos } = agoraLocal(unit.spineTimezone ?? 'America/Sao_Paulo');
  const abre = Math.max(paraMinutos(unit.spineAgendaStart) ?? 8 * 60, 8 * 60);
  const fecha = Math.min(paraMinutos(unit.spineAgendaEnd) ?? 20 * 60, 20 * 60);
  return minutos >= abre && minutos < fecha;
}

async function encerrar(convId: string): Promise<void> {
  await prisma.conversation
    .update({ where: { id: convId }, data: { handoffAt: null } })
    .catch((err) => logger.warn({ err: String(err), conversationId: convId }, 'reativação: NÃO consegui encerrar a conversa (handoffAt continua) — pode voltar na próxima varredura'));
}

/**
 * O que a IA recebe para reabrir o contato. SEM «encaixe»/«vaga»: o portão `follow-up-um-cerebro` (ligado em Araguaína) recusa «encaixe», «posso te encaixar» e
 * «surgiu uma vaga» como promessa de vaga sem olhar a agenda; mandar a IA falar nisso só gasta as duas tentativas do portão e encerra a reabertura.
 */
export const INTENCAO_DA_REABERTURA =
  'REABERTURA PÓS-HANDOFF. Este paciente é QUENTE, demonstrou interesse e tinha ' +
  'queixa de coluna, mas a consulta NÃO foi marcada e a equipe não deu sequência. ' +
  'Reabra o contato com acolhimento, retome de onde parou e conduza pro agendamento. ' +
  'Uma mensagem curta, calorosa e humana — ' +
  'sem parecer automática, sem cobrar, sem citar que houve pausa ou transferência. ' +
  'Ex: "Oi {nome}, aqui é a Sofia 😊 vi que você queria marcar sua consulta. ' +
  'Posso te ajudar com os horários?"';

/**
 * O «degrau» da reativação no portão `follow-up-um-cerebro` (a memória de recusas e a linha da tela são por conversa e degrau): 90 e tantos nunca colide com os degraus
 * reais da escada (no máximo 5) e a tela mostra «follow-up:d91» para ela.
 */
export const INDICE_DO_PORTAO_DA_REATIVACAO = 90;

export type DesfechoDaReabertura =
  /** o texto saiu (e a «Pausar IA» foi tirada logo antes) */
  | { tipo: 'enviada'; texto: string }
  /** SAIR / opt-out: a conversa não volta a receber nada automático; `quando` diz se foi na decisão ou na hora do envio */
  | { tipo: 'parada'; motivo: string; quando: 'decisao' | 'envio' }
  /** o portão `follow-up-um-cerebro` recusou o texto duas vezes: esta reabertura acaba aqui */
  | { tipo: 'encerrada'; motivo: string }
  /**
   * nada saiu agora e a conversa continua candidata: tenta de novo na próxima varredura (a IA escreve outra vez). `textoBarrado`: a IA escreveu e uma trava recusou —
   * conta para o teto de 3 (sem isso repete a cada volta)
   */
  | { tipo: 'segurada'; motivo: string; textoBarrado?: true; semTexto?: true }
  /** o Kommo não tem canal para falar com este paciente e gravou só uma NOTA no cartão: nada foi entregue; a pausa voltou e a reabertura acaba aqui (senão volta a cada 5 min) */
  | { tipo: 'sem_canal' }
  /**
   * A unidade TEM canal, mas o Kommo gravou uma nota no cartão: o envio falhou no meio. No bypass o texto vai em pedaços (um PATCH por pedaço, sem repetição) — o paciente
   * pode ter recebido parte dele. Mandar um texto NOVO repetiria a mensagem (e criaria outra nota «🤖 IA»): a pausa volta e a reabertura acaba aqui, sem repetir.
   */
  | { tipo: 'incerto'; texto: string };

export interface DepsDaReabertura {
  /** as falas do paciente desta conversa, da mais nova para a mais velha */
  textosDoPaciente(): Promise<string[]>;
  /** o cartão (lido antes) diz «não contatar» */
  cartaoNaoContatar: boolean;
  /** `follow_up_stopped_reason` da conversa: alguém (SAIR, irritação, consulta marcada, equipe assumiu…) já decidiu parar o automático nela */
  motivoDeParada: string | null;
  /** a IA escreve o texto */
  escrever(): Promise<TextoDaIa>;
  portao(texto: string): Promise<ResultadoDoPortao>;
  /** o último portão, o MESMO da régua (`vereditoAgora`), com a conversa e o cartão relidos agora */
  veredito(reservadoEm: Date): Promise<VereditoDoEnvio>;
  /** tira «Pausar IA» do cartão — o handoff pausou, e a reativação é justamente a IA voltar; só chamada quando TUDO acima deixou passar */
  despausar(): Promise<void>;
  /** devolve a pausa que `despausar` tirou: o envio falhou, o cartão volta ao estado em que estava (senão a Sofia fica solta e sem ter falado) */
  repausar(): Promise<void>;
  /**
   * envia o texto. `sem_canal` = a unidade não tem canal (o Kommo só gravou uma nota; nada chegou); `incerto` = a unidade tem canal e o Kommo gravou a nota mesmo assim
   * (parte do texto pode ter chegado). Se LANÇAR, é `FalhaDeEnvio` (conta para o teto de 3 por conversa).
   */
  enviar(texto: string): Promise<'entregue' | 'sem_canal' | 'incerto'>;
  agora(): Date;
}

/**
 * Reabre o contato pelas MESMAS travas da régua da Sofia (A1), nesta ordem, e só no fim mexe no cartão:
 *   0. conversa com motivo de parada (a régua também não fala nela) — antes de gastar uma chamada ao modelo;
 *   1. SAIR em qualquer fala do paciente, ou opt-out no cartão (a reativação não olhava nenhum dos dois: 49 envios em 30 dias);
 *   2. a IA escreve;
 *   3. portão `follow-up-um-cerebro` (desligado: passa; só no papel: registra e passa; ligado: pode recusar);
 *   4. último portão: relê a conversa e o cartão agora (paciente escreveu durante a escrita? pediu para sair? a equipe pausou com data?);
 *   5. SÓ ENTÃO tira «Pausar IA» e envia. Antes a pausa era tirada ANTES de tudo: se qualquer trava barrasse depois, o cartão já tinha ficado sem pausa.
 */
/** O envio lançou erro (depois de a IA escrever e de a pausa sair): é o único erro que conta para o teto de falhas por conversa. Falha de LEITURA (Kommo fora ao ler o cartão) volta a tentar, como antes. */
export class FalhaDeEnvio extends Error {
  constructor(readonly causa: unknown) {
    super(`falha ao enviar a reabertura: ${String(causa)}`);
    this.name = 'FalhaDeEnvio';
  }
}

/** O que sai da escrita: o texto; `TEXTO_BARRADO` = a IA escreveu e a trava da régua barrou; `null` = não saiu texto (modelo fora do ar, teto do mês, sem histórico). */
export type TextoDaIa = string | typeof TEXTO_BARRADO | null;
export const TEXTO_BARRADO = Symbol('texto-barrado-pela-trava-da-regua');

export async function reabrirContato(d: DepsDaReabertura): Promise<DesfechoDaReabertura> {
  if (d.motivoDeParada) return { tipo: 'encerrada', motivo: `a conversa tem motivo de parada: ${d.motivoDeParada}` };
  if (conversaPediuParaSair(await d.textosDoPaciente())) return { tipo: 'parada', motivo: MOTIVO_PEDIU_PARA_SAIR, quando: 'decisao' };
  if (d.cartaoNaoContatar) return { tipo: 'parada', motivo: MOTIVO_OPT_OUT_NO_CARTAO, quando: 'decisao' };

  const reservadoEm = d.agora();
  const texto = await d.escrever();
  if (texto === TEXTO_BARRADO) return { tipo: 'segurada', motivo: 'a trava da régua barrou o texto', textoBarrado: true };
  if (!texto) return { tipo: 'segurada', motivo: 'a IA não escreveu texto', semTexto: true };

  const portao = await d.portao(texto);
  switch (portao.aplicar.tipo) {
    case 'mandar':
      break;
    case 'calar':
      return portao.aplicar.tentarDeNovo
        ? { tipo: 'segurada', motivo: `portão recusou o texto: ${portao.aplicar.motivo}`, textoBarrado: true }
        : { tipo: 'encerrada', motivo: `portão recusou o texto duas vezes: ${portao.aplicar.motivo}` };
    default:
      return desfechoImpossivel(portao.aplicar);
  }

  const veredito = await d.veredito(reservadoEm);
  if (veredito.tipo === 'parar') return { tipo: 'parada', motivo: veredito.motivo, quando: 'envio' };
  if (veredito.tipo === 'esperar') return { tipo: 'segurada', motivo: veredito.motivo };

  await d.despausar();
  let entrega: 'entregue' | 'sem_canal' | 'incerto';
  try {
    entrega = await d.enviar(texto);
  } catch (err) {
    await d.repausar();
    throw new FalhaDeEnvio(err);
  }
  if (entrega !== 'entregue') {
    await d.repausar();
    return entrega === 'sem_canal' ? { tipo: 'sem_canal' } : { tipo: 'incerto', texto };
  }
  return { tipo: 'enviada', texto };
}

/** O pedaço do cliente do Kommo que a reativação usa (o teste entrega um falso). */
export type KommoDaReativacao = Pick<KommoClient, 'getLead' | 'setLeadFieldFlag' | 'sendChatReply'>;

/** Tudo o que o laço lê e escreve, para o teste rodar o laço de verdade com falsos. `depsReais` (abaixo) é o que o worker usa. */
export interface DepsDaVarredura {
  relerUnidade(id: string): Promise<Unit | null>;
  noHorario(unit: Unit): boolean;
  kommoDe(unit: Unit): KommoDaReativacao;
  redeSocialCalada(unit: Unit, leadId: number): Promise<boolean>;
  temConsulta(unit: Unit, leadId: number): Promise<boolean>;
  jaAgendadoOuPaciente(unit: Unit, leadId: number): Promise<boolean>;
  pausadoPorJanela(unitId: string, leadId: number): Promise<boolean>;
  falaDaEquipeDesde(unit: Unit, leadId: number, desde: Date): Promise<{ autorNome?: string | null } | null>;
  textosDoPaciente(convId: string): Promise<string[]>;
  escrever(unit: Unit, conv: ConversaDaReativacao, leadId: number): Promise<TextoDaIa>;
  portao(unit: Unit, conv: ConversaDaReativacao, leadId: number, texto: string): Promise<ResultadoDoPortao>;
  veredito(unit: Unit, conv: ConversaDaReativacao, leadId: number, reservadoEm: Date, kommo: KommoDaReativacao): Promise<VereditoDoEnvio>;
  encerrar(convId: string): Promise<void>;
  pararPorSaida(unit: Unit, conv: ConversaDaReativacao, motivo: string, quando: 'decisao' | 'envio'): Promise<void>;
  /** registra o envio (e encerra o handoff). `incerto`: o texto pode ter chegado só em parte — fica no histórico marcado como tal, para a próxima fala da Sofia ter contexto. */
  gravarEnvio(conv: ConversaDaReativacao, texto: string, incerto?: boolean): Promise<void>;
  agora(): Date;
}

export interface ConversaDaReativacao {
  id: string;
  leadId: string;
  handoffAt: Date | null;
  lastMessageAt: Date;
  reactivations: number;
  followUpStep: number;
  followUpStoppedReason: string | null;
}

const depsReais: DepsDaVarredura = {
  relerUnidade: (id) => prisma.unit.findUnique({ where: { id } }),
  noHorario: (u) => dentroDoHorario(u),
  kommoDe: (u) => createKommoClient(u),
  redeSocialCalada: (u, leadId) => pacienteDeRedeSocialCalado(u, leadId),
  temConsulta: async (u, leadId) =>
    (await prisma.spineLeadLink.findFirst({ where: { unitId: u.id, kommoLeadId: leadId, spineIdSchedule: { not: null } }, select: { id: true } })) !== null,
  jaAgendadoOuPaciente: async (u, leadId) => !!(await estadoEtapaDoLead(u, leadId))?.jaAgendadoOuPaciente,
  pausadoPorJanela: (unitId, leadId) => leadPausadoPorJanela(unitId, leadId),
  falaDaEquipeDesde: (u, leadId, desde) => falaDaEquipeDesde(u, leadId, desde),
  textosDoPaciente: (convId) => textosDoPaciente(convId),
  escrever: async (u, conv, leadId) => {
    const { runAgentFollowUp } = await import('../agent/follow-up.js');
    let barrado = false;
    const texto = await runAgentFollowUp({
      aoBarrar: () => {
        barrado = true;
      },
      unitId: u.id,
      leadId,
      conversationId: conv.id,
      intencao: INTENCAO_DA_REABERTURA,
      ultimoDegrau: false,
      // depois de uma recusa do portão (chave ligada) o modelo recebe o motivo e escreve outro texto; sem recusa é `null` e o prompt é o de sempre
      evitar: motivoParaEvitar(u.slug, conv.id, INDICE_DO_PORTAO_DA_REATIVACAO + conv.reactivations),
    });
    return barrado ? TEXTO_BARRADO : texto;
  },
  portao: (u, conv, leadId, texto) => passarPeloPortaoDoDegrau({ unit: u, leadId, conversationId: conv.id, indice: INDICE_DO_PORTAO_DA_REATIVACAO + conv.reactivations, texto }),
  veredito: (u, conv, leadId, reservadoEm, kommo) =>
    vereditoAgora({ ...u, followUpEnabled: u.reactivationEnabled }, conv.id, leadId, conv.followUpStep, reservadoEm, kommo as ReturnType<typeof createKommoClient>, { reativacao: true }),
  encerrar: (convId) => encerrar(convId),
  pararPorSaida: (u, conv, motivo, quando) => pararPorSaida(u.slug, conv, motivo, quando, 'reativacao'),
  gravarEnvio: async (conv, texto, incerto) => {
    await prisma.conversation.update({ where: { id: conv.id }, data: { handoffAt: null, reactivations: { increment: 1 } } });
    await prisma.message.create({
      data: { conversationId: conv.id, role: 'assistant', content: texto, meta: incerto ? { reactivation: conv.reactivations + 1, entregaIncerta: true } : { reactivation: conv.reactivations + 1 } },
    });
  },
  agora: () => new Date(),
};

async function reativarUnidade(unidadeDoInicio: Unit): Promise<void> {
  if (!dentroDoHorario(unidadeDoInicio)) return;

  const limite = new Date(Date.now() - ESPERA_MIN * 60_000);
  const candidatas = await prisma.conversation.findMany({
    where: {
      unitId: unidadeDoInicio.id,
      handoffAt: { not: null, lte: limite },
      convertedAt: null,
      reactivations: { lt: MAX_REATIVACOES },
    },
    orderBy: { handoffAt: 'asc' },
    take: 40,
  });
  if (candidatas.length === 0) return;
  await reativarConversas(unidadeDoInicio, candidatas, depsReais);
}

/**
 * O laço de verdade, com as dependências injetadas (`DepsDaVarredura`). Regras de falha, por quê:
 *  - falha de LEITURA (Kommo 5xx ao ler o cartão, banco…): loga e a conversa volta na próxima varredura, quantas vezes for preciso — uma queda de 10 min do Kommo não pode
 *    descartar paciente nenhum;
 *  - falha de ENVIO (`FalhaDeEnvio`: a IA escreveu, a pausa saiu, o envio lançou): conta; na 3ª em 30 min a conversa é encerrada (sem isso: uma chamada de IA a cada 5 min até a janela fechar);
 *  - texto BARRADO (trava da régua ou portão; a pausa nem saiu): conta na MESMA conta das falhas de envio. Modelo fora do ar não soma nem zera; «esperar» do último portão zera;
 *  - nota no cartão (`sem_canal`/`incerto`): encerra de uma vez, sem repetir;
 *  - a mensagem foi entregue e a gravação do banco falhou: encerra (senão reenviaria a cada 5 min).
 */
export async function reativarConversas(unidadeDoInicio: Unit, candidatas: ConversaDaReativacao[], d: DepsDaVarredura): Promise<void> {
  let unit = unidadeDoInicio;

  for (const conv of candidatas) {
    // a unidade lida no começo da varredura pode ter sido desligada ou pausada enquanto as conversas anteriores eram atendidas (cada uma chama a IA e o Kommo):
    // relê antes de cada conversa, como a régua faz com `unitCompleta`; o cliente do Kommo nasce da unidade relida (credenciais e campo de pausa de agora)
    const unitAgora = await d.relerUnidade(unit.id).catch(() => null);
    if (!unitAgora) continue; // não deu para reler agora: esta conversa fica para a próxima varredura
    if (!reativacaoPermitida(unitAgora) || !d.noHorario(unitAgora)) {
      logger.info({ unit: unit.slug }, 'reativação: a unidade foi desligada, pausada ou saiu do horário no meio da varredura — paro aqui');
      return;
    }
    unit = unitAgora;

    const leadId = Number(conv.leadId);
    if (!Number.isFinite(leadId)) {
      await d.encerrar(conv.id);
      continue;
    }

    const paradoMin = (d.agora().getTime() - conv.lastMessageAt.getTime()) / 60_000;
    if (paradoMin > JANELA_WHATSAPP_MIN) {
      await d.encerrar(conv.id);
      continue;
    }

    try {
      const kommo = d.kommoDe(unit); // pode lançar (credenciais apagadas no meio da varredura): é falha de leitura, volta a tentar
      // Chave `sofia-so-whatsapp` (Salto e Tatuí): paciente de Instagram/Facebook é da equipe — a Sofia não reabre o contato. ANTES de despausar o
      // cartão e de gerar texto. Só pula (não limpa o handoff): se a chave for desligada a conversa volta a ser candidata; a janela de 24 h acima
      // é quem a encerra quando vence.
      if (await d.redeSocialCalada(unit, leadId)) continue;

      if (await d.temConsulta(unit, leadId)) {
        await d.encerrar(conv.id);
        continue;
      }

      if (await d.jaAgendadoOuPaciente(unit, leadId)) {
        await d.encerrar(conv.id);
        continue;
      }

      // Sinal de alerta (🔴 PRIORIDADE) é da equipe, que tem de LIGAR: a Sofia não religa nem reabre a conversa, mesmo que
      // ninguém tenha assumido em 30 min. Antes religava: Araguaína 30463676 (03/12/2026) — perda de força às 11:20, IA
      // despausada e "Fiquei pensando em você…" às 11:53, e a Sofia combinou "semana que vem" sozinha num caso de alerta.
      const lead: KommoLead = await kommo.getLead(leadId);
      if (temEtiquetaDePrioridade((lead?._embedded?.tags ?? []).map((t) => t.name))) {
        await d.encerrar(conv.id);
        logger.info({ unit: unit.slug, leadId }, 'reativação: cartão com 🔴 PRIORIDADE (sinal de alerta) — não religa a IA');
        continue;
      }

      if (unit.qualificationEnabled) {
        const tags = (lead?._embedded?.tags ?? []).map((t) => (t.name ?? '').toLowerCase());
        const alvo = (unit.qualificationHotTag ?? 'Quente').toLowerCase();
        if (!tags.includes(alvo)) {
          await d.encerrar(conv.id);
          continue;
        }
      }

      // A reativação só existe para quando NINGUÉM assumiu. Pausa com data (widget) = a equipe decidiu até
      // quando; fala da equipe depois do handoff = gente assumiu — inclusive pelo celular da clínica, que o
      // webhook não avisa (Bebedouro, lead 6374469, 20/10). Falha ao ler a conversa = segue como antes.
      if (await d.pausadoPorJanela(unit.id, leadId)) {
        await d.encerrar(conv.id);
        continue;
      }
      const daEquipe = await d.falaDaEquipeDesde(unit, leadId, conv.handoffAt as Date);
      if (daEquipe) {
        await d.encerrar(conv.id);
        logger.info(
          { unit: unit.slug, leadId, autor: daEquipe.autorNome || null },
          'reativação: a equipe falou com o paciente depois do handoff (rota oficial) — não reativa',
        );
        continue;
      }

      // Chave `ja-e-paciente`: o cartão já diz que a consulta foi feita ou o tratamento fechado — não é lead a reabrir. Por último dos filtros
      // (só o que REABRIRIA chega aqui), como o `jaAgendadoOuPaciente` acima: encerra a conversa. No papel, anota «pularia» e reabre como hoje.
      const pac = decisaoDaTrava(estadoDoJaEPaciente(unit.slug), lead ? pacienteNoCartao(lead, Math.floor(d.agora().getTime() / 1000)) : null);
      if (pac.bloqueia) {
        await d.encerrar(conv.id);
        logger.info({ unit: unit.slug, leadId, motivo: pac.bloqueia.texto }, 'reativação: já é paciente — não reabre');
        continue;
      }
      if (pac.anota) registrarSimulacao(unit, 'ja-e-paciente', { leadId, acao: 'pularia', alvo: 'reativacao', motivo: pac.anota.texto });

      const estavaPausada = unit.kommoPausedFieldId
        ? campoMarcado(lead?.custom_fields_values?.find((f) => f.field_id === unit.kommoPausedFieldId)?.values?.[0]?.value)
        : false;
      const desfecho = await reabrirContato({
        textosDoPaciente: () => d.textosDoPaciente(conv.id),
        cartaoNaoContatar: lead ? optOut(lead) : false,
        motivoDeParada: motivoQueBarraAReativacao(conv.followUpStoppedReason),
        escrever: () => d.escrever(unit, conv, leadId),
        portao: (texto) => d.portao(unit, conv, leadId, texto),
        veredito: (reservadoEm) => d.veredito(unit, conv, leadId, reservadoEm, kommo),
        despausar: async () => {
          if (!unit.kommoPausedFieldId) return;
          await kommo
            .setLeadFieldFlag(leadId, unit.kommoPausedFieldId, false)
            .catch((e) => logger.warn({ err: String(e), leadId }, 'reativação: falha ao despausar'));
        },
        repausar: async () => {
          // só devolve a pausa que ESTAVA no cartão (lido antes): se a equipe já a tinha tirado, o envio que falhou não a põe de volta
          if (!unit.kommoPausedFieldId || !estavaPausada) return;
          await kommo
            .setLeadFieldFlag(leadId, unit.kommoPausedFieldId, true)
            .catch((e) => logger.warn({ err: String(e), leadId }, 'reativação: falha ao devolver a pausa depois do envio que falhou'));
        },
        enviar: async (texto) => {
          const r = await kommo.sendChatReply({ leadId, text: texto, chatId: null, talkId: null, contactId: null });
          // o Kommo grava só uma NOTA no cartão e devolve normalmente quando não há canal OU quando o canal falhou no meio (5xx, timeout num pedaço do bypass).
          if (r.via !== 'lead_note') return 'entregue';
          if (!unidadeTemCanalDeEnvio(unit)) return 'sem_canal';
          // com canal: no bypass o texto vai em pedaços (um PATCH por pedaço, sem repetição) e parte pode ter chegado → `incerto` (encerra sem repetir);
          // só salesbot → falha de envio comum (devolve a pausa, tenta de novo, até 3 vezes). Em geral o disparo que falha não entrega nada, mas NÃO é garantido: o
          // `/bots/run` pode estourar o tempo ou cair («socket hang up») depois de o Kommo já ter disparado o robô, e aí a nova tentativa pode repetir a mensagem
          if (unit.kommoBypassSalesbot) return 'incerto';
          throw new Error('o salesbot do Kommo falhou na hora: a mensagem caiu na nota do cartão');
        },
        agora: () => d.agora(),
      });

      // voltou sem exceção: as tentativas passadas não contam — salvo texto barrado (mais uma tentativa gasta) e IA sem texto (não diz nada sobre a conversa)
      const barrada = desfecho.tipo === 'segurada' && desfecho.textoBarrado === true;
      if (!barrada && !(desfecho.tipo === 'segurada' && desfecho.semTexto)) esquecerFalhasDaConversa(conv.id);
      switch (desfecho.tipo) {
        case 'parada':
          await d.pararPorSaida(unit, conv, desfecho.motivo, desfecho.quando);
          await d.encerrar(conv.id);
          continue;
        case 'encerrada':
          logger.info({ unit: unit.slug, leadId, motivo: desfecho.motivo }, 'reativação: não reabre');
          await d.encerrar(conv.id);
          continue;
        case 'segurada':
          if (barrada && anotarFalhaDeEnvio(conv.id, d.agora().getTime()) >= MAX_FALHAS_POR_CONVERSA) {
            logger.warn({ unit: unit.slug, leadId, motivo: desfecho.motivo, falhas: MAX_FALHAS_POR_CONVERSA }, 'reativação: desisto desta conversa depois de textos barrados seguidos');
            await d.encerrar(conv.id);
            continue;
          }
          logger.info({ unit: unit.slug, leadId, motivo: desfecho.motivo }, 'reativação: nada saiu agora — tenta na próxima varredura');
          continue;
        case 'sem_canal':
          logger.warn({ unit: unit.slug, leadId }, 'reativação: o Kommo não tem canal para este paciente (só gravou nota no cartão) — pausa devolvida, reabertura encerrada');
          await d.encerrar(conv.id);
          continue;
        case 'incerto':
          logger.warn({ unit: unit.slug, leadId }, 'reativação: a unidade tem canal mas o Kommo gravou só nota no cartão (parte do texto pode ter chegado) — pausa devolvida, reabertura encerrada SEM repetir');
          // fica no histórico (marcado como incerto) e encerra o handoff: se o paciente respondeu a um pedaço, a Sofia tem contexto
          await d.gravarEnvio(conv, desfecho.texto, true).catch(async () => d.encerrar(conv.id));
          continue;
        case 'enviada':
          break;
        default:
          return desfechoImpossivel(desfecho);
      }

      // A mensagem JÁ foi entregue: uma falha do banco aqui NÃO é falha de envio (não entra na conta das 3) e não pode derrubar o resto da volta. Encerra a conversa: se o
      // `handoffAt` ficasse, a mesma conversa receberia uma reabertura nova a cada 5 min.
      try {
        await d.gravarEnvio(conv, desfecho.texto);
      } catch (err) {
        logger.error({ err: String(err), unit: unit.slug, leadId }, 'reativação: a mensagem foi ENTREGUE mas não consegui gravar (handoffAt/mensagem) — encerro a conversa para não reenviar');
        await d.encerrar(conv.id).catch(() => undefined);
        continue;
      }

      logger.info({ unit: unit.slug, leadId, tentativa: conv.reactivations + 1 }, 'reativação: lead quente reaberto pela IA');
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'reativação: falha — segue');
      // só a falha de ENVIO conta para desistir da conversa; falha de leitura (Kommo fora…) volta a tentar na próxima varredura
      if (err instanceof FalhaDeEnvio && anotarFalhaDeEnvio(conv.id, d.agora().getTime()) >= MAX_FALHAS_POR_CONVERSA) {
        logger.warn({ unit: unit.slug, leadId, falhas: MAX_FALHAS_POR_CONVERSA }, 'reativação: desisto desta conversa depois de falhas de envio seguidas');
        await d.encerrar(conv.id);
      }
    }
  }
}

async function varrer(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const unidades = (await prisma.unit.findMany({ where: { reactivationEnabled: true } })).filter((u) => !emPausa(u));
    for (const unit of unidades) {
      await reativarUnidade(unit).catch((err) =>
        logger.warn({ err: String(err), unit: unit.slug }, 'reativação: unidade falhou'),
      );
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'reativação: varredura falhou');
  } finally {
    rodando = false;
  }
}

export function startReactivationWorker(): void {
  if (timer) return;
  timer = setInterval(() => void varrer(), SWEEP_MS);
  logger.info('reativação: worker iniciado (guardado por reactivationEnabled)');
}

export function stopReactivationWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
