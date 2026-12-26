import { temConsultaPagaPorComprovante } from './comprovante-pago.js';
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { createKommoClient } from '../services/kommo.service.js';
import { decisaoDeCobrancaDoLead, MOTIVO_PARADA_LEITURA } from '../services/kommo-talks.service.js';
import { emPausa } from './pausa-unidade.js';
import { MOTIVO_ESCADA_CONCLUIDA, MOTIVO_PULADO_SEM_ENVIO, ehIntocavel } from './follow-up-presets.js';
import { ehFeriadoNacionalAgora } from './feriados.js';
import { carimbarContato } from '../services/lead-memory.service.js';
import { carimbarSemResposta } from '../services/lead-metrics.service.js';
import { automacaoLigada } from './automacoes-estado.js';
import { pacienteDeRedeSocialCalado } from './sofia-so-whatsapp.js';
import { leadPausadoPorJanela } from './pausa-lead.js';
import { enviosDeRetomadaRecentes, limiteDoDiaAtingido, LIMITE_COBRANCAS_POR_DIA, marcaDoDegrau } from './cobrancas-do-dia.js';
import { fusoDaUnidade } from './fuso.js';
import { unidadeSemAntecipado, type FlagsDePagamento } from '../agent/pagamento-da-unidade.js';
import { sinalDaUnidade } from '../agent/prompt-composer.js';
import { decisaoDaTrava, estadoDoJaEPaciente, pacienteNoCartao, type MotivoDePaciente } from './ja-e-paciente.js';
import { registrarSimulacao } from './so-no-papel.js';
import { desfechoImpossivel, motivoParaEvitar, passarPeloPortaoDoDegrau } from './follow-up-um-cerebro.js';
import { anotarBarrado, esquecerBarrado, motivoDaBarrada } from './follow-up-um-cerebro-recusas.js';
import type { MotivoDaBarrada } from '../agent/follow-up.js';
import { optOut } from './etiquetas-auto.js';
import { conversaPediuParaSair, MOTIVO_OPT_OUT_NO_CARTAO, MOTIVO_PEDIU_PARA_SAIR, vereditoNaHoraDoEnvio } from './follow-up-trava-final.js';
import { funilComercial } from './ponte-cartao.js';

const SWEEP_MS = 60_000;

const MOTIVO_JANELA_FECHOU = 'janela de 24h do WhatsApp fechou';
const MOTIVO_CONSULTA_MARCADA = 'consulta marcada';

/**
 * Motivos que a ESCADA grava sobre o ESTADO dela (acabou, a janela de 24 h fechou, houve consulta/equipe/resposta por fora naquele momento) — não são uma decisão sobre o
 * paciente. `addMessage` só limpa o «degrau pulado sem envio anterior» (o paciente voltou a escrever); os outros ficam. Não impedem a reativação pós-handoff: ela tem as travas dela, com data (consulta no vínculo, fala da equipe DESDE o handoff).
 */
const MOTIVOS_DE_ESTADO_DA_ESCADA: ReadonlySet<string> = new Set([MOTIVO_ESCADA_CONCLUIDA, MOTIVO_PULADO_SEM_ENVIO, MOTIVO_JANELA_FECHOU, MOTIVO_CONSULTA_MARCADA, ...Object.values(MOTIVO_PARADA_LEITURA)]);

/** O motivo de parada que TAMBÉM barra a reativação (SAIR, irritação, opt-out, já é paciente, motivo de perda que não recebe follow-up…), ou null. */
export function motivoQueBarraAReativacao(motivo: string | null | undefined): string | null {
  return motivo && !MOTIVOS_DE_ESTADO_DA_ESCADA.has(motivo) ? motivo : null;
}

interface Degrau {
  aposMin: number;
  intencao: string;
  /**
   * Degrau que fala de pagamento. Nao sai para quem ja pagou o antecipado.
   *
   * Existe porque pagar NAO move o lead de etapa: ele fica em AGENDADO com o
   * campo do cartao marcado. Na Imperatriz, 8 dos 25 leads parados nessa etapa
   * ja tinham pago — sem esta trava, quase um terco das cobrancas iria para
   * quem acabou de pagar, que e o pior erro possivel neste ponto da conversa.
   */
  pularSePagou?: boolean;
  /** Só sai para quem ESCOLHEU Pix antecipado ao marcar (conversation.pagamentoEscolhido). */
  soPix?: boolean;
}

/**
 * O degrau é da régua do Pix e este paciente não a ouve: escolheu pagar na clínica, ou a unidade não tem pagamento
 * antecipado (Timbó) — escolha gravada ou não: cartão marcado pela recepção não tem `pagamentoEscolhido`, e sem isto
 * cairia na régua do Pix numa unidade que não tem Pix para reservar.
 */
export function degrauDoPixNaoSeAplica(
  degrau: Pick<Degrau, 'soPix'>,
  pagamentoEscolhido: string | null | undefined,
  unit: FlagsDePagamento & { sourceProdutos?: string | null; systemPrompt?: string | null },
): boolean {
  // Sinal por Pix (Sofia 2.0): o degrau do Pix manda a CHAVE FIXA da unidade; ali o Pix é um link gerado na conversa, então a escada antiga não roda.
  // `sinal_oferecido` (chave `pix-depois-de-marcar`) é só a OFERTA feita: quem não respondeu NÃO escolheu Pix e não recebe o degrau (o erro de 11/09). Só
  // `pix_antecipado` (e `sinal_pix`, numa unidade sem sinal hoje) o recebem.
  return degrau.soPix === true && (pagamentoEscolhido === 'na_clinica' || pagamentoEscolhido === 'sinal_oferecido' || unidadeSemAntecipado(unit) || sinalDaUnidade(unit) !== null);
}

const JANELA_WHATSAPP_MIN = 23 * 60;

/**
 * O instante a partir do qual ainda da para mandar mensagem livre no WhatsApp.
 * Depois da janela de 24h a Meta so aceita template, entao cobrar nao e
 * possivel — e uma conversa fora dela nao deve nem entrar na fila.
 */
export function inicioDaJanela(agora: Date = new Date()): Date {
  return new Date(agora.getTime() - JANELA_WHATSAPP_MIN * 60_000);
}

interface EstadoDoLead {
  /** O funil do cartão. 142 e 143 existem em TODO funil (no TRATAMENTO são ALTA e TRATAMENTO CANCELADO): só o par (funil, etapa) identifica a etapa. */
  pipelineId: number | null;
  statusId: number | null;
  lossReasonId: number | null;
  /** Campo "Pausar IA" marcado no cartao: um humano assumiu a conversa. */
  pausada: boolean;
  /** Ja pagou a consulta antecipada — nao pode receber cobranca. */
  pagouAntecipado: boolean;
  /** Título do cartão: é dele que o degrau tira o nome do paciente (ver nome-apresentavel.ts). */
  titulo: string | null;
  /** O cartão diz que a consulta já foi feita ou o tratamento fechado: já é paciente, não é lead parado (chave `ja-e-paciente`). */
  paciente: MotivoDePaciente | null;
  /** O cartão diz «não contatar» (etiqueta NAO_PERTURBAR/NO_FOLLOW_UP/… ou «✓ Opt-out WhatsApp» = Sim): a régua para de vez. */
  naoContatar: boolean;
}

/**
 * O paciente ja pagou o antecipado?
 *
 * Vai por NOME do campo, nao por id: cada conta da Kommo tem os seus, e a
 * replicacao entre unidades nao preserva id.
 *
 * A ARMADILHA: DOIS CAMPOS PARECIDOS, E SO UM E PROVA DE PAGAMENTO
 * ---------------------------------------------------------------
 * "¤ Pagamento antecipado" guarda a forma que o paciente ESCOLHEU, e vem "Sim"
 * assim que ele diz que vai pagar por Pix — antes de o dinheiro entrar.
 * "✓ Consulta pg antecipado" e o que a regra do comprovante e a SDR carimbam
 * quando o pagamento aconteceu. Na Imperatriz, 19 leads tinham o primeiro sem
 * o segundo.
 *
 * Aceitar o primeiro custou caro em producao: o lead 25277743 recebeu a chave
 * Pix as 08:58 e passou uma hora sem nenhum toque, porque a trava concluiu que
 * ele ja tinha pago. Por isso o nome do campo precisa falar da CONSULTA paga,
 * e nao apenas de pagamento.
 *
 * Na duvida esta funcao responde `false`. Errar para esse lado manda uma
 * cobranca a mais; errar para o outro deixa o lead esfriar em silencio.
 */
export function pagouOAntecipado(
  campos: Array<{ field_name?: string | null; values?: Array<{ value?: unknown }> | null }> | null | undefined,
): boolean {
  if (!campos) return false;

  for (const c of campos) {
    const nome = (c.field_name ?? '')
      .toLowerCase()
      .replace(/[^a-zà-ú ]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!nome.includes('antecipad')) continue;
    if (nome.includes('no dia')) continue; // "Consulta pg no dia" é o oposto
    // Tem de falar da CONSULTA paga: "¤ Pagamento antecipado" é só a forma escolhida.
    if (!nome.includes('consulta') && !nome.includes('pg')) continue;

    const bruto = c.values?.[0]?.value;
    if (campoMarcado(bruto)) return true;
    if (typeof bruto === 'string' && /^\s*(sim|s)\s*$/i.test(bruto)) return true;

    // Campo monetário: qualquer valor lançado significa que entrou dinheiro.
    const n = typeof bruto === 'number' ? bruto : Number(String(bruto ?? '').replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return true;
  }
  return false;
}

/**
 * Le o valor de um campo de caixa de selecao do Kommo.
 *
 * O Kommo devolve marcado como `true`, `"true"`, `"1"` ou `1`, dependendo de
 * onde o campo foi preenchido — pela tela, por robo ou pela API. Tratar so um
 * dos formatos faria a trava de pausa falhar em silencio justamente nos casos
 * em que ela mais importa.
 */
export function campoMarcado(valor: unknown): boolean {
  if (valor === true) return true;
  if (typeof valor === 'string') return valor === 'true' || valor === '1';
  if (typeof valor === 'number') return valor === 1;
  return false;
}
/**
 * Chave `ja-e-paciente` na escada: o cartão já diz que a consulta foi feita ou o tratamento fechado. Ligada, PARA a escada desta conversa (o motivo
 * fica em `followUpStoppedReason`); no papel, anota «pularia» na tela e o degrau sai como hoje; desligada, não faz nada.
 */
export async function travaDePaciente(
  unit: { id: string; slug: string },
  conv: { id: string; leadId: string },
  paciente: MotivoDePaciente | null,
): Promise<'segue' | 'parou'> {
  const pac = decisaoDaTrava(estadoDoJaEPaciente(unit.slug), paciente);
  if (pac.bloqueia) {
    await prisma.conversation
      .update({ where: { id: conv.id }, data: { followUpStoppedReason: `paciente: ${pac.bloqueia.texto}` } })
      .catch(() => undefined);
    return 'parou';
  }
  if (pac.anota) registrarSimulacao(unit, 'ja-e-paciente', { leadId: Number(conv.leadId), acao: 'pularia', alvo: 'follow-up', motivo: pac.anota.texto });
  return 'segue';
}

const CACHE_ETAPAS_MS = 3 * 60_000;
const cacheEtapas = new Map<string, { em: number; mapa: Map<number, EstadoDoLead> }>();

async function etapasDosLeads(unit: {
  id: string;
  slug: string;
}): Promise<Map<number, EstadoDoLead>> {
  const cached = cacheEtapas.get(unit.id);
  if (cached && Date.now() - cached.em < CACHE_ETAPAS_MS) return cached.mapa;

  const mapa = new Map<number, EstadoDoLead>();
  try {
    const completa = await prisma.unit.findUnique({ where: { id: unit.id } });
    if (!completa) return mapa;
    const kommo = createKommoClient(completa);
    const desde = Math.floor(Date.now() / 1000) - 3 * 86_400;
    // Com campos, e nao so a etapa: sai de graca na mesma chamada e evita uma
    // consulta ao Kommo por lead so para saber se a IA esta pausada.
    const pausaId = completa.kommoPausedFieldId;
    for (const l of await kommo.listLeadsAtualizadosComCampos(desde)) {
      const campoPausa = pausaId
        ? l.custom_fields_values?.find((f) => f.field_id === pausaId)
        : undefined;
      mapa.set(l.id, {
        pipelineId: l.pipeline_id ?? null,
        statusId: l.status_id ?? null,
        lossReasonId: l.loss_reason_id ?? null,
        pausada: campoMarcado(campoPausa?.values?.[0]?.value),
        pagouAntecipado: pagouOAntecipado(l.custom_fields_values),
        titulo: l.name ?? null,
        paciente: pacienteNoCartao(l, Math.floor(Date.now() / 1000)),
        naoContatar: optOut(l),
      });
    }
    cacheEtapas.set(unit.id, { em: Date.now(), mapa });
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, 'follow-up: não consegui ler as etapas');
  }
  return mapa;
}

/** Os dois ids que existem em TODO funil do Kommo: 142 (GANHO; no TRATAMENTO é ALTA) e 143 (PERDIDO; no TRATAMENTO é TRATAMENTO CANCELADO). Qualquer outro id de etapa é de um funil só. */
export const ETAPAS_DE_TODO_FUNIL: ReadonlySet<number> = new Set([142, 143]);

/**
 * A etapa do cartão conta como a da regra? Para 142/143 só se o cartão está no funil COMERCIAL da unidade (`funilComercialId` null = não deu para ler = não conta);
 * os demais ids de etapa são de um funil só e contam sempre. Usada pela cobrança (`regraPara`) e pelo fechamento da escada interrompida pela janela.
 */
export function etapaValeNoFunil(statusId: number, pipelineId: number | null, funilComercialId: number | null): boolean {
  if (!ETAPAS_DE_TODO_FUNIL.has(statusId)) return true;
  return funilComercialId != null && pipelineId === funilComercialId;
}

/**
 * A escada que vale para este cartão, ou null. As regras (`follow_up_rules`) são do funil COMERCIAL da unidade.
 *
 * 142 e 143 valem nos DOIS funis: um cartão em TRATAMENTO › TRATAMENTO CANCELADO (143) com o motivo «Não interagiu» casava com a regra do PERDIDO comercial e
 * recebia a escada de recuperação de lead frio. Para esses dois ids a regra só vale se o cartão está no funil comercial; `funilComercialId` null (não deu para ler
 * qual é) = não casa: na dúvida a régua não fala. Os demais ids de etapa são de um funil só (medido: as 50 etapas com regra ligada, em 13 unidades, estão no funil
 * COMERCIAL): o id já diz o funil e nada muda para eles, nem quando o funil comercial não pôde ser lido.
 */
export function regraPara(
  regras: Array<{ statusId: number; lossReasonId: number | null; steps: unknown }>,
  estado: Pick<EstadoDoLead, 'pipelineId' | 'statusId' | 'lossReasonId'>,
  funilComercialId: number | null,
): Degrau[] | null {
  if (estado.statusId == null) return null;
  if (!etapaValeNoFunil(estado.statusId, estado.pipelineId, funilComercialId)) return null;
  const doMotivo = regras.find(
    (r) => r.statusId === estado.statusId && r.lossReasonId === estado.lossReasonId,
  );
  const daEtapa = regras.find((r) => r.statusId === estado.statusId && r.lossReasonId === null);
  const escolhida = doMotivo ?? daEtapa;
  if (!escolhida) return null;
  const passos = escolhida.steps as Degrau[];
  return Array.isArray(passos) && passos.length > 0 ? passos : null;
}

const FALHA_DO_FUNIL_MS = 5 * 60_000;
const FUNIL_TTL_MS = 10 * 60_000;
const falhasDoFunil = new Map<string, number>();
const cacheDoFunil = new Map<string, { em: number; id: number }>();
const ultimoAvisoDeFunil = new Map<string, number>();

/**
 * O funil COMERCIAL da conta da unidade, pelo MESMO critério da Ponte (`funilComercial`, ponte-cartao.ts): o que se chama COMERCIAL; sem esse nome, o principal.
 * Pelo nome vem primeiro porque é onde as regras vivem (medido: 13 unidades com régua, cada uma com UM funil COMERCIAL e um TRATAMENTO; as etapas das regras são todas do
 * COMERCIAL) e não depende de o `is_main` da conta estar certo. Cache de 10 min. null = não consegui ler: só as regras de 142/143 ficam de fora nesta volta (uma falha não
 * se repete a cada varredura de 60 s: 5 min de descanso, um aviso). Só lê quando a unidade TEM regra de 142/143 (as outras não dependem dele).
 *
 * Não usa `funisDaConta` (rotina-nucleo.ts): ele puxa `rotina-nucleo → nao-paciente → trava-perda → follow-up-worker`, um ciclo de import que derrubava o servidor no boot.
 */
async function funilComercialDaUnidade(unit: Parameters<typeof createKommoClient>[0] & { id: string; slug: string }, regras: ReadonlyArray<{ statusId: number }>): Promise<number | null> {
  if (!regras.some((r) => ETAPAS_DE_TODO_FUNIL.has(r.statusId))) return null;
  const hit = cacheDoFunil.get(unit.id);
  if (hit && Date.now() - hit.em < FUNIL_TTL_MS) return hit.id;
  const falhouEm = falhasDoFunil.get(unit.id);
  if (falhouEm && Date.now() - falhouEm < FALHA_DO_FUNIL_MS) return null;
  try {
    const f = funilComercial(await createKommoClient(unit).listPipelines());
    if (!f) throw new Error('a conta não tem funil COMERCIAL nem principal');
    falhasDoFunil.delete(unit.id);
    cacheDoFunil.set(unit.id, { em: Date.now(), id: f.id });
    return f.id;
  } catch (err) {
    falhasDoFunil.set(unit.id, Date.now());
    logger.warn({ err: String(err), unit: unit.slug }, 'follow-up: não consegui ler o funil comercial — as regras de GANHO/PERDIDO (142/143) ficam de fora por 5 min');
    return null;
  }
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

/**
 * Qual degrau sai AGORA: o PRÓXIMO da escada, nunca um mais adiante. -1 = o próximo ainda não venceu (ou não há mais degrau).
 *
 * Antes a varredura percorria os degraus a partir do passo atual e ficava com o ÚLTIMO vencido. Entre 21h e 8h nada sai (silêncio noturno), então às 08h
 * vários degraus (5/60/180/540 min) já estavam vencidos e a régua pulava direto para o último — o «encerramento» (despedida), sem os toques antes.
 * Medido em 30 dias (nosso banco): 1.660 de 3.727 envios (45%) saíram pulando degrau, 1.183 deles na abertura das 08h; o degrau 4 era 35% de tudo.
 *
 * `minimoApos`: quem pediu tempo («vou falar com meu marido») perde os degraus CURTOS de propósito (só o de 20 h sobra) — esses não contam como «próximo».
 * Os que sobram saem em ordem, um por vez; o intervalo entre eles continua sendo o de `intervaloNatural` (varrer).
 */
export function proximoDegrau(escada: ReadonlyArray<{ aposMin: number }>, passoAtual: number, paradoMin: number, minimoApos = 0): number {
  for (let i = passoAtual; i < escada.length; i++) {
    if (escada[i].aposMin < minimoApos) continue;
    return paradoMin >= escada[i].aposMin ? i : -1;
  }
  return -1;
}

export const COBRANCA_INICIO_MIN = 8 * 60;
export const COBRANCA_FIM_MIN = 21 * 60;

/** Régua de pagamento só entre 08:00 e 21:00 locais, mesmo onde o follow-up é 24 h. */
export function foraDaJanelaDeCobranca(minutosLocais: number): boolean {
  return minutosLocais < COBRANCA_INICIO_MIN || minutosLocais >= COBRANCA_FIM_MIN;
}

/** Silêncio noturno de TODA mensagem automática: nada sai entre 21:00 e 08:00 locais. */
/**
 * Depois de o paciente pedir tempo, só degrau a partir daqui (12 h).
 *
 * Escolhido para cair no último degrau da escada de qualificação (1200 min = 20 h), que é o
 * "encerramento educado, SEM pedir resposta". Não é um número redondo por gosto: é o corte que
 * deixa passar o toque que não cobra e barra os quatro que cobram.
 */
export const APOS_MIN_DEPOIS_DE_PEDIR_TEMPO = 12 * 60;

export const SILENCIO_INICIO_MIN = 21 * 60;
export const SILENCIO_FIM_MIN = 8 * 60;

export function emHorarioDeSilencio(minutosLocais: number): boolean {
  return minutosLocais >= SILENCIO_INICIO_MIN || minutosLocais < SILENCIO_FIM_MIN;
}

function agoraLocal(tz: string, agora: Date = new Date()): { minutos: number; diaSemana: number } {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz || 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(agora);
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
 * Unidades que cobram lead parado a qualquer hora e qualquer dia.
 *
 * A trava normal segue a agenda da CLÍNICA — segunda a sexta, 8h às 20h — o que
 * faz sentido para marcar consulta e nenhum sentido para responder quem escreveu
 * no domingo. Foi exatamente o que aconteceu: 15 leads entraram num domingo, a
 * IA cumprimentou, o paciente não respondeu, e ninguém cobrou até segunda. O
 * dono ligou para eles na mão.
 *
 * Fica atrás de env por unidade porque cobrar fora do horário da clínica é
 * decisão de negócio, não de código, e uma escolha errada aqui vira reclamação
 * em 25 cidades ao mesmo tempo.
 *
 * "24 horas" NÃO é literal desde 12/09/2026: vale todo dia, fim de semana e
 * feriado, mas nunca entre 21h e 8h. Porto cobrou às 23:28, Parauapebas às
 * 03:01 e Taubaté às 04:01 falando de Pix — ninguém marca consulta às 3 da
 * manhã, e isso alimenta o "achei que era golpe" das desistências.
 */
export function semJanelaDeHorario(slug: string): boolean {
  return automacaoLigada(slug, 'follow-up-24h', process.env.FOLLOW_UP_24H_SLUGS);
}

export function dentroDoHorario(
  unit: {
    slug: string;
    spineAgendaStart: string | null;
    spineAgendaEnd: string | null;
    spineTimezone: string | null;
    spineAgendaDays: number[];
  },
  agora: Date = new Date(),
): boolean {
  const tz = unit.spineTimezone ?? 'America/Sao_Paulo';
  if (semJanelaDeHorario(unit.slug)) return !emHorarioDeSilencio(agoraLocal(tz, agora).minutos);
  if (ehFeriadoNacionalAgora(agora, tz)) return false;
  const { minutos, diaSemana } = agoraLocal(tz, agora);
  const dias = unit.spineAgendaDays?.length ? unit.spineAgendaDays : [1, 2, 3, 4, 5];
  if (!dias.includes(diaSemana)) return false;
  const abre = Math.max(paraMinutos(unit.spineAgendaStart) ?? 8 * 60, 8 * 60);
  const fecha = Math.min(paraMinutos(unit.spineAgendaEnd) ?? 20 * 60, 20 * 60);
  return minutos >= abre && minutos < fecha;
}

async function varrer(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const unidades = (await prisma.unit.findMany({ where: { followUpEnabled: true } })).filter((u) => !emPausa(u));
    for (const unit of unidades) {
      if (!dentroDoHorario(unit)) continue;

      const regras = await prisma.followUpRule.findMany({
        where: { unitId: unit.id, enabled: true },
      });
      if (regras.length === 0) continue;

      // 142/143 existem nos dois funis: a regra deles só vale para cartão do funil COMERCIAL (as demais etapas não dependem disto).
      const funilComercialId = await funilComercialDaUnidade(unit, regras);

      const etapas = await etapasDosLeads(unit);
      let barradosPorFunil = 0;

      const candidatas = await prisma.conversation.findMany({
        where: {
          unitId: unit.id,
          followUpStoppedReason: null,
          // Conversa CONVERTIDA continua na fila de proposito.
          //
          // Converter aqui quer dizer "marcou a consulta", e era o que tirava o
          // lead da fila: o motor nasceu para perseguir quem nao marcou. So que
          // marcar nao e a linha de chegada -- pagar e. O lead 25277743 marcou as
          // 08:57, foi carimbado como convertido 9 segundos depois, e por isso
          // nao recebeu nenhum dos toques entre marcar e pagar.
          //
          // Quem controla o que sai daqui passa a ser a REGRA DA ETAPA (quem nao
          // tem regra e ignorado logo abaixo) e a trava de pagamento do degrau.
          // Medido antes de mudar: 7 conversas convertidas na janela de 23h da
          // rede inteira entram por esta porta.

          // Fora da janela de 24h do WhatsApp nao ha o que enviar, entao essas
          // conversas nao podem ocupar vaga na fila. Sem este filtro o motor
          // gastava as 60 vagas em conversas de dez dias atras — presas ali
          // porque estao em etapas sem regra, e por isso nunca marcadas como
          // encerradas — e as recentes, que dava para salvar, nunca chegavam a
          // ser olhadas. Medido na Parauapebas: as 60 primeiras eram de 18 a 21
          // de agosto, e so 32 das 304 estavam dentro da janela.
          lastMessageAt: { gt: inicioDaJanela() },
        },
        orderBy: { lastMessageAt: 'asc' },
        take: 60,
        // A última fala do paciente vem junto para sabermos se ele pediu tempo ("vou falar com
        // meu marido e te aviso"). Quem pede tempo não pode tomar o degrau de 5 minutos.
        include: {
          messages: {
            where: { role: 'user' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { meta: true },
          },
        },
      });

      for (const conv of candidatas) {
        const estado = etapas.get(Number(conv.leadId));
        if (!estado) continue;

        // Pausada = um humano assumiu. Cobrar aqui e falar por cima da SDR no
        // meio do atendimento dela. Nao marca motivo de parada de proposito: a
        // pausa e temporaria, e quando ela sair o lead volta para a fila.
        // Pausa por janela do widget (com data de volta): vale mesmo que a caixinha não tenha sido marcada.
        if (estado.pausada || (await leadPausadoPorJanela(unit.id, Number(conv.leadId)))) continue;

        // Opt-out no cartão (etiqueta NAO_PERTURBAR e afins, «✓ Opt-out WhatsApp»): a régua não lia (só a recuperação-agenda). Para de vez.
        if (estado.naoContatar) {
          await pararPorSaida(unit.slug, conv, MOTIVO_OPT_OUT_NO_CARTAO, 'decisao');
          continue;
        }

        if (ehIntocavel(estado.lossReasonId)) {
          await prisma.conversation
            .update({
              where: { id: conv.id },
              data: { followUpStoppedReason: 'motivo de perda não recebe follow-up' },
            })
            .catch(() => undefined);
          continue;
        }

        const ESCADA_DA_REGRA = regraPara(regras, estado, funilComercialId);
        if (!ESCADA_DA_REGRA) {
          // cartão em 142/143 de OUTRO funil (TRATAMENTO) com regra de 142/143 na unidade: é o que este filtro barra — conta, para dar para ver em produção
          if (estado.statusId != null && !etapaValeNoFunil(estado.statusId, estado.pipelineId, funilComercialId) && regras.some((r) => r.statusId === estado.statusId)) barradosPorFunil++;
          continue;
        }
        if (conv.followUpStep >= ESCADA_DA_REGRA.length) continue;

        const paradoMin = (Date.now() - conv.lastMessageAt.getTime()) / 60_000;

        // "Vou analisar e te aviso", "vou falar com meu marido", "qualquer coisa eu retorno":
        // 532 pacientes disseram isso em 30 dias. Hoje a régua zera o contador e cobra em 5
        // minutos — foi o que a paciente do lead 22584955 (Serra) recebeu antes de escrever "não gosto
        // de insistência" e ir procurar outro profissional.
        //
        // Quem pede tempo não perde a régua, só perde os degraus curtos: na escada de
        // qualificação sobra o de 20 h, que é justamente o "encerramento educado, SEM pedir
        // resposta". Um toque, longo e sem cobrança, em vez de quatro.
        const pediuTempo =
          (conv.messages[0]?.meta as { pediuTempo?: boolean } | null)?.pediuTempo === true;
        const minimoApos = pediuTempo ? APOS_MIN_DEPOIS_DE_PEDIR_TEMPO : 0;

        const alvo = proximoDegrau(ESCADA_DA_REGRA, conv.followUpStep, paradoMin, minimoApos);
        if (alvo < 0) continue;
        const proximo = ESCADA_DA_REGRA[alvo];

        // Chave `sofia-so-whatsapp` (Salto e Tatuí): paciente de Instagram/Facebook é da equipe — nada nosso sai por iniciativa própria.
        // Só quem tem um degrau DEVIDO chega aqui (uma leitura por cartão a cada 10 min, e só com a chave ligada). Só pula: não grava motivo
        // de parada nem mexe no degrau, então desligar a chave devolve a conversa à escada sem migração.
        if (await pacienteDeRedeSocialCalado(unit, conv.leadId)) continue;

        // Quem ja pagou nao ouve falar de pagamento. O degrau e pulado, nao
        // adiado: se o proximo degrau tambem for de cobranca, ele cai aqui na
        // proxima varredura pelo mesmo motivo.
        // Boa Vista: quem teve a consulta marcada pela Sofia com o comprovante da taxa (consulta de hoje em diante) também já pagou, mesmo antes de a
        // equipe conferir o extrato e marcar «✓ Consulta pg antecipado» no cartão (comprovante-da-taxa.ts).
        const pagouPorComprovante = proximo.pularSePagou && !estado.pagouAntecipado && unit.spineBookingRequiresPayment
          ? await temConsultaPagaPorComprovante(prisma, unit.id, Number(conv.leadId), unit.spineTimezone ?? 'America/Sao_Paulo')
          : false;
        if (proximo.pularSePagou && (estado.pagouAntecipado || pagouPorComprovante)) {
          await prisma.conversation
            .update({ where: { id: conv.id }, data: { followUpStep: alvo + 1 } })
            .catch(() => undefined);
          continue;
        }

        // Quem escolheu pagar na clínica não recebe a régua do Pix. Foi o que
        // mais apareceu nas desistências de 11/09/2026: "nunca vi isso, só pago
        // na hora" → cedeu a vaga.
        if (degrauDoPixNaoSeAplica(proximo, conv.pagamentoEscolhido, unit)) {
          await prisma.conversation
            .update({ where: { id: conv.id }, data: { followUpStep: alvo + 1 } })
            .catch(() => undefined);
          continue;
        }

        if (conv.followUpLastAt) {
          const desdeUltimo = (Date.now() - conv.followUpLastAt.getTime()) / 60_000;
          const intervaloNatural =
            alvo > 0 ? ESCADA_DA_REGRA[alvo].aposMin - ESCADA_DA_REGRA[alvo - 1].aposMin : 5;
          if (desdeUltimo < intervaloNatural) continue;
        }

        if (paradoMin > JANELA_WHATSAPP_MIN) {
          await prisma.conversation
            .update({
              where: { id: conv.id },
              data: { followUpStoppedReason: MOTIVO_JANELA_FECHOU },
            })
            .catch(() => undefined);
          continue;
        }

        const ultima = await prisma.message.findFirst({
          where: { conversationId: conv.id },
          orderBy: { createdAt: 'desc' },
          select: { role: true },
        });
        if (!ultima || ultima.role !== 'assistant') continue;

        // «SAIR», «Não quero receber», «me tira dessa lista» em QUALQUER fala do paciente desta conversa (inclusive a resposta a uma onda de disparo):
        // nunca mais degrau. `addMessage` já para a escada quando a frase chega; isto cobre quem pediu antes da trava existir (Salto: 12 pacientes, 21 degraus).
        if (conversaPediuParaSair(await textosDoPaciente(conv.id))) {
          await pararPorSaida(unit.slug, conv, MOTIVO_PEDIU_PARA_SAIR, 'decisao');
          continue;
        }

        // Chave `ja-e-paciente`: quem já fez a consulta ou fechou o tratamento não é lead parado — nem a escada de Pix lhe serve (Acailândia 26/11:
        // «valor promocional de R$250» ao paciente que tinha acabado de ser atendido; Tatuí 02/12: Pix antecipado a quem já estava EM TRATAMENTO).
        // Só olha o cartão (já lido) e só roda quando o degrau SAIRIA agora (passou pelos filtros acima): ligada, para a escada desta conversa
        // (o motivo fica em `followUpStoppedReason`); no papel, anota «pularia» e o degrau sai como hoje; desligada, não faz nada.
        if ((await travaDePaciente(unit, conv, estado.paciente)) === 'parou') continue;

        // No máximo 2 cobranças no dia local (Araguaína, lead 28655414, 15/10: 08:30, 09:28, 11:28 e 17:29).
        // Não marca parada nem pula o degrau: amanhã a régua segue de onde der. Ver cobrancas-do-dia.ts.
        const envios = await enviosDeRetomadaRecentes(unit, conv.leadId).catch(() => null);
        if (envios && limiteDoDiaAtingido(envios, new Date(), fusoDaUnidade(unit))) {
          logger.debug(
            { unit: unit.slug, leadId: conv.leadId, limite: LIMITE_COBRANCAS_POR_DIA },
            'follow-up: já saíram as cobranças do dia — espera o dia seguinte',
          );
          continue;
        }

        // Só cobra quem LEU e não respondeu (rota oficial do WhatsApp). Equipe
        // falou por último = a conversa é dela. Não entregue = janela fechada ou
        // número errado — cobrar de novo só empilha erro. Se a rota falhar, a
        // régua segue como antes.
        const cobranca = await decisaoDeCobrancaDoLead(unit, Number(conv.leadId)).catch(() => 'cobrar' as const);
        if (cobranca === 'esperar_leitura') continue;
        if (cobranca !== 'cobrar') {
          await prisma.conversation
            .update({ where: { id: conv.id }, data: { followUpStoppedReason: MOTIVO_PARADA_LEITURA[cobranca] } })
            .catch(() => undefined);
          continue;
        }

        // Ter consulta marcada encerra a perseguicao por RESPOSTA, nunca a
        // conversa sobre PAGAMENTO.
        //
        // Esta parada existe para o lead que marcou e continuaria ouvindo "vi
        // que voce nao respondeu" da escada de qualificacao. Mas ela tambem
        // calava a escada de AGENDADO, que so faz sentido para quem JA marcou:
        // foi o terceiro motivo pelo qual o lead 25277743 ficou mudo entre
        // marcar as 08:57 e pagar.
        //
        // A escada de pagamento se identifica pelos degraus com `pularSePagou`,
        // que so existem depois do agendamento. Nessas, consulta marcada e a
        // premissa, nao o motivo de parar.
        const escadaDePagamento = ESCADA_DA_REGRA.some((d) => d.pularSePagou);
        // Cobrança de madrugada ("Pix" às 02:10) não é lembrete, é susto. A
        // régua de pagamento espera o horário comercial mesmo nas unidades 24h.
        if (escadaDePagamento && foraDaJanelaDeCobranca(agoraLocal(unit.spineTimezone ?? 'America/Sao_Paulo').minutos)) {
          continue;
        }
        if (!escadaDePagamento) {
          const temConsulta = await prisma.spineLeadLink.findFirst({
            where: { unitId: unit.id, kommoLeadId: Number(conv.leadId), spineIdSchedule: { not: null } },
            select: { id: true },
          });
          if (temConsulta) {
            await prisma.conversation
              .update({ where: { id: conv.id }, data: { followUpStoppedReason: MOTIVO_CONSULTA_MARCADA } })
              .catch(() => undefined);
            continue;
          }
        }

        // Reserva o degrau ANTES de gerar e enviar. O passo ficava gravado só depois
        // do envio, então dois processos varrendo no mesmo minuto (segunda réplica,
        // janela de deploy) viam os dois o degrau 0 e mandavam os dois — Lucilene,
        // Araguaína, 05/09/2026, duas cobranças com 3 s de diferença. Com a reserva
        // atômica, o segundo encontra o passo já avançado e não faz nada.
        const reservadoEm = new Date();
        const reserva = await prisma.conversation.updateMany({
          where: { id: conv.id, followUpStep: conv.followUpStep, followUpStoppedReason: null },
          data: { followUpStep: alvo + 1, followUpLastAt: reservadoEm },
        });
        if (reserva.count !== 1) continue;

        await enviarDegrau(unit, conv, proximo, alvo, ESCADA_DA_REGRA.length, estado.titulo, estado.statusId, reservadoEm, Math.round(paradoMin - proximo.aposMin));
      }

      if (barradosPorFunil > 0 && Date.now() - (ultimoAvisoDeFunil.get(unit.id) ?? 0) > 30 * 60_000) {
        ultimoAvisoDeFunil.set(unit.id, Date.now());
        logger.info({ unit: unit.slug, barrados: barradosPorFunil, funilComercialId }, 'follow-up: cartões em 142/143 fora do funil comercial NÃO recebem a escada do PERDIDO (por volta; aviso a cada 30 min)');
      }

      // Escada que a janela de 24 h interrompeu no meio: fecha e marca «Sem resposta», como o último degrau (a despedida NÃO sai fora de hora).
      await fecharEscadasQueAJanelaEncerrou(unit, regras, etapas, funilComercialId).catch((err) =>
        logger.warn({ err: String(err), unit: unit.slug }, 'follow-up: falha ao fechar escadas interrompidas pela janela — segue'),
      );
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'follow-up: varredura falhou');
  } finally {
    rodando = false;
  }
}

/**
 * Até quanto tempo DEPOIS de a janela fechar a varredura ainda procura escada interrompida: 72 h cobrem um fim de semana com feriado em unidade que não varre nesses
 * dias (a rede da Suzanne manda todo dia, das 8h às 21h), e é o alcance da leitura de cartões (`etapasDosLeads`, 3 dias): mais velho que isso o cartão nem está na leitura.
 */
export const MARGEM_DA_JANELA_MIN = 72 * 60;
/** Por volta e por unidade: leitura barata (até 200 conversas), mas só estas fecham — cada uma lê e grava no Kommo, e o `varrer` espera. */
const MAX_FECHAMENTOS_POR_VOLTA = 20;

/** A faixa de `lastMessageAt` das conversas cuja janela de 23 h fechou, e há no máximo `MARGEM_DA_JANELA_MIN`. PURA. */
export function faixaDaJanelaFechada(agora: Date): { depoisDe: Date; ate: Date } {
  const ate = inicioDaJanela(agora);
  return { depoisDe: new Date(ate.getTime() - MARGEM_DA_JANELA_MIN * 60_000), ate };
}

/** Alguma etapa desta regra tem degrau de PAGAMENTO (Pix antecipado / «pula se pagou»)? A escada do Pix tem degrau de 24 h que nunca cabe na janela de 23 h: não se carimba. */
export function etapaComEscadaDePagamento(regras: ReadonlyArray<{ statusId: number; steps: unknown }>, statusId: number): boolean {
  return regras.some((r) => r.statusId === statusId && Array.isArray(r.steps) && (r.steps as Degrau[]).some((d) => d.pularSePagou === true || d.soPix === true));
}

/** A escada do cartão (mesma escolha da cobrança: regra do motivo, senão a da etapa; sem degraus = sem escada). Não olha o funil: aqui só interessa a escada que JÁ andou. */
function escadaDoCartao(regras: ReadonlyArray<{ statusId: number; lossReasonId?: number | null; steps: unknown }>, statusId: number, lossReasonId: number | null): Degrau[] | null {
  const r = regras.find((x) => x.statusId === statusId && (x.lossReasonId ?? null) === lossReasonId) ?? regras.find((x) => x.statusId === statusId && (x.lossReasonId ?? null) === null);
  return r && Array.isArray(r.steps) && r.steps.length > 0 ? (r.steps as Degrau[]) : null;
}

/**
 * A janela de 24 h do WhatsApp fechou com a escada incompleta (começou, o paciente não voltou, falta degrau): a despedida não pode sair (só modelo da Meta),
 * mas o cartão precisa terminar como terminava quando o salto levava ao último degrau: `escada concluída` + «Sem resposta» + `sumiu`. Sem isso o `parados-worker`
 * (que só lê `escada concluída`) nunca leva o cartão para PERDIDO «Não interagiu».
 *
 * PURA. Só escada SEM pagamento e só quem a régua ainda poderia ter cobrado: degrau de fato enviado (`followUpLastAt`; pular degrau de Pix avança o passo sem enviar),
 * sem motivo de parada (concluída/parada ficam como estão), cartão sem pausa, sem opt-out, sem «já é paciente», sem motivo de perda intocável, com escada para a etapa e
 * motivo e com degrau faltando. Os bloqueios que precisam do banco/Kommo (consulta marcada, pausa com data, equipe falou, pediu para sair) vêm de `DepsDaJanela.barrar`.
 */
export function escadaFechadaPelaJanela(
  conv: { followUpStep: number; followUpLastAt: Date | null; followUpStoppedReason: string | null; lastMessageAt: Date },
  estado: Pick<EstadoDoLead, 'pipelineId' | 'statusId' | 'lossReasonId' | 'pausada' | 'naoContatar' | 'paciente'> | undefined,
  regras: ReadonlyArray<{ statusId: number; lossReasonId?: number | null; steps: unknown }>,
  agora: Date,
  funilComercialId: number | null,
): boolean {
  if (conv.followUpStep < 1 || conv.followUpLastAt === null || conv.followUpStoppedReason !== null) return false;
  if ((agora.getTime() - conv.lastMessageAt.getTime()) / 60_000 <= JANELA_WHATSAPP_MIN) return false;
  if (!estado || estado.statusId == null) return false;
  // a mesma regra de funil da cobrança: um cartão em TRATAMENTO CANCELADO (143) não tem a escada do PERDIDO comercial, então não ganha o fechamento dela
  if (!etapaValeNoFunil(estado.statusId, estado.pipelineId, funilComercialId)) return false;
  if (estado.pausada || estado.naoContatar || estado.paciente || ehIntocavel(estado.lossReasonId)) return false;
  const escada = escadaDoCartao(regras, estado.statusId, estado.lossReasonId);
  if (!escada || conv.followUpStep >= escada.length) return false;
  return !etapaComEscadaDePagamento(regras, estado.statusId);
}

export interface DepsDaJanela {
  /** conversas com degrau enviado, sem motivo de parada, cuja janela fechou há no máximo `MARGEM_DA_JANELA_MIN` (as mais novas primeiro) */
  conversas(): Promise<Array<{ id: string; leadId: string; followUpStep: number; followUpLastAt: Date | null; followUpStoppedReason: string | null; lastMessageAt: Date }>>;
  /**
   * As travas que o laço principal aplica antes de cobrar e que precisam do banco/Kommo: consulta marcada, pausa com data (widget), paciente de rede social calado,
   * pedido de SAIR, equipe falou por último / não entregue. null = pode fechar. `{ motivo }` = NÃO carimba; com motivo, grava-o como parada (como o laço principal faz),
   * sem motivo (pausa temporária) só pula.
   */
  barrar(conv: { id: string; leadId: string }): Promise<{ motivo: string | null } | null>;
  /** marca `escada concluída` SE a conversa ainda está como foi lida (atômico); false = outro processo mexeu */
  concluir(conv: { id: string; followUpStep: number }): Promise<boolean>;
  /** grava o motivo de parada de quem a trava barrou (só se a conversa ainda não tem) */
  pararPor(conv: { id: string }, motivo: string): Promise<void>;
  /** os mesmos carimbos do último degrau: `sumiu` e «Sem resposta» no cartão (as falhas do Kommo são engolidas lá dentro, como no último degrau) */
  carimbarSemResposta(leadId: number): Promise<void>;
  agora(): Date;
}

/** Devolve quantas escadas fechou (no máximo `MAX_FECHAMENTOS_POR_VOLTA`). Não envia nada. Uma conversa que falha não derruba o resto. */
export async function fecharEscadasInterrompidas(
  d: DepsDaJanela,
  regras: ReadonlyArray<{ statusId: number; lossReasonId?: number | null; steps: unknown }>,
  etapas: ReadonlyMap<number, Pick<EstadoDoLead, 'pipelineId' | 'statusId' | 'lossReasonId' | 'pausada' | 'naoContatar' | 'paciente'>>,
  funilComercialId: number | null,
  maximo: number = MAX_FECHAMENTOS_POR_VOLTA,
): Promise<number> {
  let fechadas = 0;
  for (const conv of await d.conversas()) {
    if (fechadas >= maximo) break;
    const leadId = Number(conv.leadId);
    if (!Number.isFinite(leadId)) continue;
    if (!escadaFechadaPelaJanela(conv, etapas.get(leadId), regras, d.agora(), funilComercialId)) continue;
    try {
      const barrada = await d.barrar(conv);
      if (barrada) {
        if (barrada.motivo) await d.pararPor(conv, barrada.motivo);
        continue;
      }
      if (!(await d.concluir(conv))) continue;
      await d.carimbarSemResposta(leadId);
      fechadas++;
    } catch (err) {
      logger.warn({ err: String(err), conversationId: conv.id }, 'follow-up: falha ao fechar uma escada interrompida pela janela — segue');
    }
  }
  return fechadas;
}

async function fecharEscadasQueAJanelaEncerrou(unit: Unit, regras: ReadonlyArray<{ statusId: number; lossReasonId: number | null; steps: unknown }>, etapas: ReadonlyMap<number, EstadoDoLead>, funilComercialId: number | null): Promise<void> {
  const parar = (convId: string, motivo: string) => prisma.conversation.updateMany({ where: { id: convId, followUpStoppedReason: null }, data: { followUpStoppedReason: motivo } });
  const fechadas = await fecharEscadasInterrompidas(
    {
      conversas: () => {
        const { depoisDe, ate } = faixaDaJanelaFechada(new Date());
        return prisma.conversation.findMany({
          where: { unitId: unit.id, followUpStep: { gte: 1 }, followUpStoppedReason: null, followUpLastAt: { not: null }, lastMessageAt: { lte: ate, gt: depoisDe } },
          orderBy: { lastMessageAt: 'desc' },
          take: 200,
          select: { id: true, leadId: true, followUpStep: true, followUpLastAt: true, followUpStoppedReason: true, lastMessageAt: true },
        });
      },
      barrar: async (conv) => {
        const leadId = Number(conv.leadId);
        if (await leadPausadoPorJanela(unit.id, leadId)) return { motivo: null };
        if (await pacienteDeRedeSocialCalado(unit, conv.leadId)) return { motivo: null };
        if (conversaPediuParaSair(await textosDoPaciente(conv.id))) return { motivo: MOTIVO_PEDIU_PARA_SAIR };
        const temConsulta = await prisma.spineLeadLink.findFirst({ where: { unitId: unit.id, kommoLeadId: leadId, spineIdSchedule: { not: null } }, select: { id: true } });
        if (temConsulta) return { motivo: 'consulta marcada' }; // o mesmo motivo que o laço principal grava
        const cobranca = await decisaoDeCobrancaDoLead(unit, leadId).catch(() => 'cobrar' as const);
        if (cobranca === 'cobrar' || cobranca === 'esperar_leitura') return null;
        return { motivo: MOTIVO_PARADA_LEITURA[cobranca] };
      },
      concluir: async (conv) =>
        (
          await prisma.conversation.updateMany({
            where: { id: conv.id, followUpStep: conv.followUpStep, followUpStoppedReason: null },
            data: { followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA },
          })
        ).count === 1,
      pararPor: async (conv, motivo) => {
        await parar(conv.id, motivo);
      },
      carimbarSemResposta: async (leadId) => {
        carimbarContato(unit.id, leadId, { desfecho: 'sumiu' });
        await carimbarSemResposta(unit, leadId, createKommoClient(unit));
        logger.info({ unit: unit.slug, leadId }, 'follow-up: a janela de 24 h fechou com a escada incompleta — escada concluída; carimbo «Sem resposta» pedido ao Kommo');
      },
      agora: () => new Date(),
    },
    regras,
    etapas,
    funilComercialId,
  );
  if (fechadas > 0) logger.info({ unit: unit.slug, fechadas }, 'follow-up: escadas interrompidas pela janela fechadas nesta volta');
}

/** As falas do paciente desta conversa (as 200 mais novas): é nelas que se procura o pedido de saída. */
export async function textosDoPaciente(conversationId: string): Promise<string[]> {
  const msgs = await prisma.message.findMany({
    where: { conversationId, role: 'user' },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { content: true },
  });
  return msgs.map((m) => m.content);
}

/** Para a escada desta conversa de vez (pedido de saída / opt-out). O log é a prova em produção: «degrau barrado». */
export async function pararPorSaida(slug: string, conv: { id: string; leadId: string }, motivo: string, quando: 'decisao' | 'envio', origem: 'regua' | 'reativacao' = 'regua'): Promise<void> {
  await prisma.conversation.update({ where: { id: conv.id }, data: { followUpStoppedReason: motivo } }).catch(() => undefined);
  logger.info(
    { unit: slug, conversationId: conv.id, leadId: conv.leadId, motivo, quando, origem },
    origem === 'reativacao' ? 'reativação: barrada — paciente pediu para sair ou tem opt-out' : 'follow-up: degrau barrado — paciente pediu para sair ou tem opt-out',
  );
}

/**
 * Relê tudo o que pode ter mudado enquanto a IA escrevia o degrau e devolve o veredito (`follow-up-trava-final.ts`).
 *
 * `reativacao` (a reativação pós-handoff usa o MESMO portão): o cartão chega pausado — foi o próprio handoff que pausou, e quem despausa é a reativação, DEPOIS deste
 * portão —, então a caixinha «Pausar IA» não conta como «a equipe assumiu»; a pausa com data (widget) conta, porque essa é decisão da equipe. A reativação passa
 * `followUpEnabled` = `reactivationEnabled` da unidade.
 */
export async function vereditoAgora(
  unit: Parameters<typeof emPausa>[0] & { id: string; followUpEnabled: boolean; kommoPausedFieldId: number | null },
  conversationId: string,
  leadId: number,
  passoReservado: number,
  reservadoEm: Date,
  kommo: ReturnType<typeof createKommoClient>,
  opcoes: { reativacao?: boolean } = {},
) {
  const [conversa, ultima, textos, pausadaPorJanela] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId }, select: { followUpStoppedReason: true, followUpStep: true } }),
    prisma.message.findFirst({ where: { conversationId }, orderBy: { createdAt: 'desc' }, select: { role: true, createdAt: true } }),
    textosDoPaciente(conversationId),
    leadPausadoPorJanela(unit.id, leadId),
  ]);
  let cartao: { pausada: boolean; naoContatar: boolean } | null = null;
  try {
    const lead = await kommo.getLead(leadId);
    const campoPausa = unit.kommoPausedFieldId ? lead.custom_fields_values?.find((f) => f.field_id === unit.kommoPausedFieldId) : undefined;
    cartao = { pausada: (!opcoes.reativacao && campoMarcado(campoPausa?.values?.[0]?.value)) || pausadaPorJanela, naoContatar: optOut(lead) };
  } catch (err) {
    logger.warn({ err: String(err), leadId }, 'follow-up: não consegui reler o cartão antes de enviar');
  }
  return vereditoNaHoraDoEnvio({
    conversa: opcoes.reativacao && conversa ? { ...conversa, followUpStoppedReason: motivoQueBarraAReativacao(conversa.followUpStoppedReason) } : conversa,
    passoReservado,
    ultima,
    reservadoEm,
    textosDoPaciente: textos,
    unidade: { followUpEnabled: unit.followUpEnabled, emPausa: emPausa(unit) },
    cartao,
    reativacao: opcoes.reativacao,
  });
}

/**
 * Textos SEGUIDOS de um degrau que a trava da régua pode barrar antes de o degrau ser pulado. Sem teto o degrau volta a cada varredura (60 s) com 1 ou 2 chamadas de IA por volta.
 * 5, e não 3: medido em 30 dias, o degrau barrado muitas vezes acaba saindo numa tentativa seguinte; e agora o modelo recebe o motivo da barrada na nova tentativa.
 * Modelo fora do ar, leitura que falhou e «esperar» do último portão não contam.
 */
export const MAX_BARRADOS_POR_DEGRAU = 5;

/**
 * Gera e envia um degrau. O degrau JÁ foi reservado na conversa (followUpStep
 * avançado) por quem chamou; se não sair texto ou o envio falhar, devolve o passo
 * ao que era, para a próxima varredura tentar de novo.
 */
export async function enviarDegrau(
  unit: { id: string; slug: string },
  conv: { id: string; leadId: string; followUpStep: number; followUpLastAt: Date | null },
  degrau: Degrau,
  indice: number,
  totalDegraus: number,
  tituloDoCartao: string | null,
  statusId: number | null,
  reservadoEm: Date,
  /** quantos minutos depois de vencer o degrau ele sai (silêncio noturno, teto de 2 por dia, intervalo). `pulados` agora só conta os degraus curtos que quem pediu tempo perde de propósito */
  atrasoMin: number,
): Promise<void> {
  const leadId = Number(conv.leadId);
  const devolver = () =>
    prisma.conversation
      .update({
        where: { id: conv.id },
        data: { followUpStep: conv.followUpStep, followUpLastAt: conv.followUpLastAt },
      })
      .catch(() => undefined);
  if (!Number.isFinite(leadId)) {
    await devolver();
    return;
  }

  // Degrau PULADO (portão ou trava): o passo fica avançado, mas nada saiu. `followUpLastAt` volta ao do último envio de verdade (como no degrau de Pix pulado) e, no
  // último degrau, só quem já foi cobrado vira «escada concluída» + «Sem resposta» (senão os parados levam a PERDIDO quem nunca recebeu nada). A escrita só vale se a
  // conversa ainda está como foi reservada: enquanto a IA escrevia, o paciente pode ter respondido ou outra trava ter gravado o motivo de parada.
  // Antes de FECHAR a escada vale o mesmo último portão do envio (`vereditoAgora`): os parados não olham pausa, então o carimbo em quem a equipe assumiu levaria a PERDIDO.
  // false = o portão não deixou fechar (o degrau voltou, ou a escada parou por pedido de saída / opt-out).
  const pularDegrau = async (u: Unit): Promise<boolean> => {
    const ultimo = indice + 1 >= totalDegraus;
    const houveEnvio = conv.followUpLastAt !== null;
    if (ultimo && houveEnvio) {
      const veredito = await vereditoAgora(u, conv.id, leadId, indice + 1, reservadoEm, createKommoClient(u));
      if (veredito.tipo !== 'mandar') {
        logger.info({ unit: unit.slug, conversationId: conv.id, leadId, degrau: indice + 1, motivo: veredito.motivo }, 'follow-up: último degrau pulado, mas a escada não fechou agora');
        if (veredito.tipo === 'parar') {
          await prisma.conversation.updateMany({ where: { id: conv.id, followUpStep: indice + 1 }, data: { followUpLastAt: conv.followUpLastAt } });
          await pararPorSaida(unit.slug, conv, veredito.motivo, 'envio');
        } else if (veredito.devolverPasso) {
          // condicionado, ao contrário do `devolver()`: se o paciente escreveu durante a releitura, a escada já recomeçou e o passo antigo não pode voltar por cima
          await prisma.conversation.updateMany({ where: { id: conv.id, followUpStep: indice + 1, followUpStoppedReason: null }, data: { followUpStep: conv.followUpStep, followUpLastAt: conv.followUpLastAt } });
        }
        return false;
      }
    }
    const gravou = await prisma.conversation.updateMany({
      where: { id: conv.id, followUpStep: indice + 1, followUpStoppedReason: null },
      data: { followUpLastAt: conv.followUpLastAt, ...(ultimo ? { followUpStoppedReason: houveEnvio ? MOTIVO_ESCADA_CONCLUIDA : MOTIVO_PULADO_SEM_ENVIO } : {}) },
    });
    if (gravou.count === 1 && ultimo && houveEnvio) {
      carimbarContato(unit.id, leadId, { desfecho: 'sumiu' });
      void carimbarSemResposta(u, leadId, createKommoClient(u));
    }
    return true;
  };

  try {
    const { runAgentFollowUp } = await import('../agent/follow-up.js');
    let barrado: MotivoDaBarrada | null = null;
    const texto = await runAgentFollowUp({
      aoBarrar: (motivo) => {
        barrado = motivo;
      },
      unitId: unit.id,
      leadId,
      conversationId: conv.id,
      intencao: degrau.intencao,
      ultimoDegrau: indice === totalDegraus - 1,
      tituloDoCartao,
      // só existe depois de uma barrada da trava ou de uma recusa do portão (chave ligada): sem elas é `null` e o prompt é o de sempre
      evitar: motivoDaBarrada(conv.id, indice) ?? motivoParaEvitar(unit.slug, conv.id, indice),
      escadaDePagamento: degrau.pularSePagou === true || degrau.soPix === true,
    });
    if (!texto) {
      // o modelo escreveu e a trava barrou: conta. Na 5ª seguida o degrau é pulado, como na 2ª recusa do portão.
      if (barrado && anotarBarrado(conv.id, indice, barrado) >= MAX_BARRADOS_POR_DEGRAU) {
        const u = await prisma.unit.findUnique({ where: { id: unit.id } });
        if (u) {
          // o portão final não deixou fechar: a conta fica, senão o degrau devolvido ganharia mais 5 chamadas de IA
          if (await pularDegrau(u)) {
            logger.warn(
              { unit: unit.slug, leadId, degrau: indice + 1, barrados: MAX_BARRADOS_POR_DEGRAU, motivo: barrado, ultimo: indice + 1 >= totalDegraus },
              `follow-up: degrau pulado — a trava da régua barrou o texto ${MAX_BARRADOS_POR_DEGRAU} vezes seguidas`,
            );
            esquecerBarrado(conv.id, indice);
          }
          return;
        }
      }
      await devolver();
      return;
    }
    esquecerBarrado(conv.id, indice);

    const unitCompleta = await prisma.unit.findUnique({ where: { id: unit.id } });
    if (!unitCompleta) {
      await devolver();
      return;
    }
    // Chave `follow-up-um-cerebro`: o texto que o agente escreveu é conferido contra a consulta e os dados da unidade ANTES de sair (desligada: não lê nada).
    // No papel `aplicar` é sempre «mandar»; ligada, `calar` não envia: tenta de novo no próximo ciclo (devolve o degrau) ou, esgotadas as tentativas, deixa o degrau pulado.
    const portao = await passarPeloPortaoDoDegrau({ unit: unitCompleta, leadId, conversationId: conv.id, indice, texto, pagamento: degrau.pularSePagou === true || degrau.soPix === true });
    switch (portao.aplicar.tipo) {
      case 'mandar':
        break;
      case 'calar':
        if (portao.aplicar.tentarDeNovo) {
          await devolver();
          return;
        }
        // 2ª recusa: o degrau fica pulado.
        await pularDegrau(unitCompleta);
        return;
      default:
        return desfechoImpossivel(portao.aplicar);
    }

    const kommo = createKommoClient(unitCompleta);
    // ÚLTIMO PORTÃO: a IA levou segundos escrevendo. Relê a conversa, a unidade e o cartão AGORA (paciente respondeu? pediu para sair? a equipe pausou?
    // a clínica desligou?). Medido: 20 degraus em 30 d saíram 0–8 s depois de o paciente escrever.
    const veredito = await vereditoAgora(unitCompleta, conv.id, leadId, indice + 1, reservadoEm, kommo);
    if (veredito.tipo === 'parar') {
      await pararPorSaida(unit.slug, conv, veredito.motivo, 'envio');
      return;
    }
    if (veredito.tipo === 'esperar') {
      logger.info({ unit: unit.slug, conversationId: conv.id, leadId, degrau: indice + 1, motivo: veredito.motivo }, 'follow-up: degrau segurado na hora do envio');
      if (veredito.devolverPasso) await devolver();
      return;
    }
    await kommo.sendChatReply({ leadId, text: texto, chatId: null, talkId: null, contactId: null });

    if (indice + 1 >= totalDegraus) {
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA },
      });
    }

    await prisma.message.create({
      data: {
        conversationId: conv.id,
        role: 'assistant',
        content: texto,
        // A marca que o limite de 2 por dia conta (cobrancas-do-dia.ts).
        meta: marcaDoDegrau(indice + 1),
      },
    });

    if (indice + 1 >= totalDegraus) {
      carimbarContato(unit.id, leadId, { desfecho: 'sumiu' });
      // Bloco DIGITAL: escada inteira sem o paciente voltar → "⬢ Status da conversa" = Sem resposta.
      // O "Sem resposta" é o sinal que o worker de leads parados lê: 24 h depois, sem o paciente
      // responder ao último toque, o cartão vai pra PERDIDO "Não interagiu" (parados-worker).
      // Cartão em PERDIDO/GANHO cujo campo já diz "Encerrada" NÃO recebe: o do carimbo de etapa vale; se o campo diz
      // outra coisa, grava (gravarStatusConversa lê o cartão e decide — lib/status-conversa.ts).
      void carimbarSemResposta(unitCompleta, leadId, kommo);
    }

    logger.info(
      {
        unit: unit.slug,
        leadId,
        degrau: indice + 1,
        pulados: indice - conv.followUpStep,
        atrasoMin,
        // Para medir quanto da régua sai para cartão em 143 (PERDIDO no funil COMERCIAL: regras de recuperação por motivo de perda).
        statusId,
      },
      'follow-up: reengajamento enviado',
    );
  } catch (err) {
    await devolver();
    logger.warn(
      { err: String(err), unit: unit.slug, leadId },
      'follow-up: falha ao enviar reengajamento',
    );
  }
}

export async function pararFollowUp(
  unitId: string,
  leadId: string | number,
  motivo: string,
): Promise<void> {
  await prisma.conversation
    .updateMany({
      where: { unitId, leadId: String(leadId) },
      data: { followUpStoppedReason: motivo },
    })
    .catch(() => undefined);
}

export async function reiniciarFollowUp(unitId: string, leadId: string | number): Promise<void> {
  await prisma.conversation
    .updateMany({
      where: { unitId, leadId: String(leadId), followUpStep: { gt: 0 } },
      data: { followUpStep: 0, followUpLastAt: null },
    })
    .catch(() => undefined);
}

export function startFollowUpWorker(): void {
  if (timer) return;
  timer = setInterval(() => void varrer(), SWEEP_MS);
  logger.info('follow-up: worker iniciado — escadas vêm das regras por etapa');
}

export function stopFollowUpWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
