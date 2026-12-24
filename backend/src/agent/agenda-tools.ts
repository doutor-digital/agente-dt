import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { valorDaConsultaAoAgendar } from '../lib/valor-consulta-agendar.js';
import { logger } from '../lib/logger.js';
import type { TraceRecorder } from './trace-recorder.js';
import type { KommoClient } from '../services/kommo.service.js';
import { SpineService, recusaCertaDaFranquia, recusaDeHorarioOcupado } from '../services/spine.service.js';
import { travaDaUnidadeDeAtendimento } from '../lib/trava-unidade-atendimento.js';
import { esquemaDaUnidade } from '../lib/kommo-schema.js';
import { AgendaService, DURACAO_NA_FRANQUIA_MIN, toMinutes } from '../services/agenda.service.js';
import { AgendaReconcileService } from '../services/agenda-reconcile.service.js';
import { registrarTempoAteAgendamento } from '../services/lead-metrics.service.js';
import { avisoDeConsultaExistente, consultasFuturas } from './consulta-existente.js';
import { dataDaConfirmacao, dataPorExtenso, feriadoNacional } from '../lib/feriados.js';
import { marcarAgendaMexidaNoTurno, marcarConsultaNoTurno } from '../lib/cartao-de-chegada.js';
import { CAMPO_FEITO_POR, CAMPO_SITUACAO_CONSULTA, comMarcacaoEmCurso, registrarMarcacaoDaIa } from '../lib/marcacao-da-ia-no-turno.js';
import { conferirConsultaDePe, type PossivelDuplicado } from '../lib/consulta-em-outro-cadastro.js';
import { abrirTarefaParaEquipe } from './confirmacao-so-com-crm.js';
import { fim8 } from '../lib/paciente-existente.js';
import { fmtBRL, precosDaConsulta, sinalDaUnidade, type SinalDaUnidade } from './prompt-composer.js';
import { FECHO_RECUSA_SEM_PAGAMENTO, formaParaOCarimbo, OFERTA_DO_SINAL_FEITA, orientacaoPixDepoisComChave, orientacaoPixDepoisComSinal, orientacaoPixDepoisSemSinal, pixDepoisDeMarcar } from './pix-depois-de-marcar.js';
import { buildGerarSinalPix, registrarLeadDoSinal } from './sinal-pix-tool.js';
import { acompanharRemarcacao } from '../lib/sinal-pix.js';
import { avisarJoao } from '../lib/alerta-whatsapp.js';
import { avisoLigadoPara, chaveDoAviso, textoDoAviso } from '../lib/aviso-de-agendamento.js';
import { avisarClinicaMarcou, avisoClinicaAtivo } from '../lib/aviso-clinica-agendamento.js';
import { comQuemVaiSerAtendido } from '../lib/nome-do-profissional.js';
import { tratamentoDeQuemAtende } from './rede-doutor-hernia.js';
import { travaDaAgendaDaIa } from '../lib/crm-compartilhado.js';
import { CAMPO_ID_CLIENT, ID_AUTOMACAO as AUTOMACAO_1610, estadoCasamentoJornada } from '../lib/casamento-jornada.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';
import { leadParaConverter, pacienteQueJaExiste } from '../services/paciente-existente.js';
import { avisoRecente, marcarAviso } from '../lib/aviso-dedupe.js';
import { PARA_SEMPRE_MS } from '../lib/conflito-paciente.js';
import { carimbarQuenteAoAgendar, decidirPagamentoAntecipado, valorDoCampo } from './carimbos-do-agendamento.js';
import { carimboDaConsulta } from './horario-oferecido.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { ehUnidadeDemo } from '../lib/chatwoot-unidades.js';
import { PAGAMENTO_NO_DIA, unidadeSemAntecipado, valorDaConsultaNoDia, type FlagsDePagamento } from './pagamento-da-unidade.js';
import { esquecerConfirmacaoDoTurno, modeloDaConfirmacao, montarConfirmacao, registrarConfirmacaoDoTurno } from './confirmacao-padrao.js';
import { valorDaConfirmacao } from './precos-da-confirmacao.js';
import { apagarDoCache, medidorDoCache } from '../lib/cache-agenda.js';
import { fraseDaUnidade, semPromessaDeRetorno, textoDaRecusaDaFranquia } from './sem-promessa-de-retorno.js';
import {
  agendamentoDeuCerto,
  desfechoDaRemarcacao,
  escolherAlvo,
  recadoDaRemarcacao,
  recadoSemAlvo,
  tarefaDaVagaPresa,
  type SemAlvo,
} from './remarcacao.js';

const TZ_PADRAO = 'America/Sao_Paulo';

function agoraLocal(unit: Unit): string {
  return SpineService.instanteNoFuso(new Date(), unit.spineTimezone || TZ_PADRAO);
}

function somarDias(dia: string, n: number): string {
  const t = Date.parse(`${dia}T00:00:00Z`);
  if (Number.isNaN(t)) return dia;
  return new Date(t + n * 86_400_000).toISOString().slice(0, 10);
}

export async function unidadeFresca(unitId: string): Promise<Unit | null> {
  return prisma.unit.findUnique({ where: { id: unitId } });
}

/**
 * Conta com duas cidades e o token da franquia de uma só (Petrópolis × Caxias, 14/10/2026): cartão de outra
 * cidade, ou sem cidade, não escreve na franquia. Devolve o texto de recusa para a IA, ou null para seguir.
 * Nas outras unidades é null na hora, sem ler o Kommo. Ver `lib/trava-unidade-atendimento.ts`.
 */
async function travaParaIa(
  ferramenta: string,
  unit: Unit,
  leadId: number | undefined,
  kommo: KommoClient | undefined,
  recorder: TraceRecorder,
): Promise<string | null> {
  const trava = await travaDaUnidadeDeAtendimento(unit, leadId, kommo);
  if (!trava) return null;
  await recorder
    .step({ kind: 'ERROR', title: `🛡 ${ferramenta} travado (${trava.codigo}): ${trava.motivo}`, payload: { leadId: leadId ?? null, codigo: trava.codigo } })
    .catch(() => undefined);
  return trava.paraIa;
}

/**
 * Sinal de que a agenda foi realmente consultada nesta execução.
 *
 * Existe por causa de um caso real (Imperatriz, 28/08/2026, lead 24954279): a IA
 * pausou o atendimento alegando "agenda sem vaga automática" sem ter chamado
 * `consultar_horarios` uma única vez na conversa inteira. A afirmação até estava
 * certa naquele dia — por sorte, não por verificação — e a paciente saiu sem
 * nenhuma data alternativa, embora a tool avance sozinha até o próximo dia com vaga.
 */
export interface EstadoAgenda {
  consultou: boolean;
}

/** Data de hoje (AAAA-MM-DD) no fuso da clínica, não no do servidor. */
export function hojeLocal(unit: Unit): string {
  return agoraLocal(unit).slice(0, 10);
}

interface Contexto {
  unit: Unit;
  recorder: TraceRecorder;
  kommo?: KommoClient;
  /** Compartilhado com o safety-net do `pausar_ia`. */
  estado?: EstadoAgenda;
  /**
   * Conversa do Chatwoot (sem Kommo): o telefone do WhatsApp da conversa ocupa o lugar do telefone do contato do cartão (mesma regra:
   * o cadastro achado tem de ser de quem escreve ou de um telefone que o paciente informou). Sem isto e sem Kommo, só o telefone que
   * o modelo escrever confere.
   */
  telefoneDaConversa?: string;
  /**
   * Sem Kommo não há tarefa nem nota no cartão: é por aqui que a equipe fica sabendo (Chatwoot: etiqueta + nota). `true` = o aviso saiu.
   * Cobre o cadastro duplicado, a agenda sem conferir, o cadastro recusado e a vaga presa de uma remarcação.
   */
  avisoSemKommo?: (motivo: string, detalhe: string) => Promise<boolean>;
  /** Não probe a franquia (a sondagem marca e desmarca de verdade): só a grade. Para o «seco» do Chatwoot. */
  semSondagem?: boolean;
  /** Não grave o vínculo lead↔paciente (`buscar_paciente`). Para o «seco» do Chatwoot. */
  semGravar?: boolean;
}

const NOME_AGENDOU = '✓ Agendou';
const NOME_DATA_AGENDAMENTO = '◷ Agendado pela SDR em';
/** Bloco DIGITAL: quem marcou. A IA carimba "IA"; o sincronizador da franquia carimba "Humano" quando a SDR marcou. */
const NOME_FEITO_POR = CAMPO_FEITO_POR;
const NOME_DATA_CONSULTA = '◷ Data da Consulta';
const NOME_RESPONSAVEL = '☻ Responsável agendamento';
const RESPONSAVEL_IA = 'I.A Sofia';
const NOME_SITUACAO_CONSULTA = CAMPO_SITUACAO_CONSULTA;
const NOME_PAGAMENTO_ANTECIPADO = '¤ Pagamento antecipado';
const NOME_ST_RETORNO = 'RETORNO PÓS-TRATAMENTO';

export async function gradeDoDia(unit: Unit, dia: string) {
  const [r, blocks] = await Promise.all([
    SpineService.searchSchedules(unit, { initialDate: dia, endDate: dia }),
    prisma.agendaBlock.findMany({ where: { unitId: unit.id, dayLocal: dia } }),
  ]);
  if (!r.ok || !r.data) return { erro: r.error ?? 'agenda indisponível', slots: [] as const };

  const slots = AgendaService.buildAgenda(
    {
      start: unit.spineAgendaStart,
      end: unit.spineAgendaEnd,
      lunchStart: unit.spineLunchStart,
      lunchEnd: unit.spineLunchEnd,
      days: unit.spineAgendaDays,
      slotMinutes: unit.spineSlotMinutes,
      dayHours: (unit.spineDayHours as Record<string, { start: string; end: string; lunchStart?: string | null; lunchEnd?: string | null }> | null) ?? null,
    },
    r.data.schedules,
    { initialDate: dia, endDate: dia },
    agoraLocal(unit),
    blocks,
  );
  return { erro: null, slots };
}

const MAX_VALIDACOES = 4;

function espalhar(lista: string[], max: number): string[] {
  if (max <= 0) return [];
  if (lista.length <= max) return [...lista];
  if (max === 1) return [lista[0]];
  const passo = (lista.length - 1) / (max - 1);
  const escolhidos = new Set<string>();
  for (let i = 0; i < max; i++) escolhidos.add(lista[Math.round(i * passo)]);
  return [...escolhidos];
}

async function horariosQueAFranquiaAceita(
  unit: Unit,
  data: string,
  candidatos: string[],
  idClientSonda: number,
): Promise<{ aceitos: string[]; recusados: string[]; sondados: string[]; fantasmas: string[] }> {
  const aceitos: string[] = [];
  const recusados: string[] = [];
  /** Sondados que a franquia aceitou e NÃO consegui cancelar: o horário ficou ocupado pelo paciente de sondagem. */
  const fantasmas: string[] = [];
  const sondados = espalhar(candidatos, MAX_VALIDACOES);
  for (const hora of sondados) {
    const r = await SpineService.createSchedule(unit, {
      idClient: idClientSonda,
      dateAttendanceLocal: `${data}T${hora}:00`,
      idCategory: 1,
    });
    if (r.ok && r.data?.idSchedule) {
      aceitos.push(hora);
      const c = await SpineService.cancelSchedule(unit, r.data.idSchedule);
      if (!c.ok) {
        fantasmas.push(hora);
        logger.warn(
          { idSchedule: r.data.idSchedule, data, hora, unit: unit.slug },
          'sondagem: NÃO consegui cancelar — agendamento fantasma na franquia',
        );
      }
    } else {
      recusados.push(hora);
    }
  }
  return { aceitos, recusados, sondados, fantasmas };
}

/**
 * O horário que o paciente aceitou ainda está livre NA FRANQUIA? Marca e cancela na hora com o
 * paciente de sondagem — mesma técnica do `consultar_horarios`. `null` = não deu pra sondar
 * (sem paciente de sondagem); aí não bloqueia nada.
 *
 * Existe por causa do vazamento medido em 23/09/2026: em 30 dias a IA criou 226 pacientes na
 * franquia que NUNCA viraram agendamento, contra 65 que viraram. O cadastro vinha antes da reserva,
 * então toda reserva recusada deixava um paciente fantasma no sistema da clínica.
 */
export async function horarioAindaLivre(unit: Unit, dataHoraLocal: string): Promise<boolean | null> {
  const sonda = await clienteDeSondagem(unit);
  if (!sonda) return null;
  const r = await SpineService.createSchedule(unit, { idClient: sonda, dateAttendanceLocal: dataHoraLocal, idCategory: 1 });
  if (!r.ok || !r.data?.idSchedule) return false;
  const c = await SpineService.cancelSchedule(unit, r.data.idSchedule);
  if (!c.ok) logger.warn({ idSchedule: r.data.idSchedule, dataHoraLocal, unit: unit.slug }, 'sondagem do cadastro: NÃO consegui cancelar — agendamento fantasma na franquia');
  return true;
}

let sondaCache: { unitId: string; idClient: number; em: number } | null = null;

async function clienteDeSondagem(unit: Unit): Promise<number | null> {
  // UNIDADE DE DEMONSTRAÇÃO: a franquia é de mentira e já recusa horário ocupado ao agendar; sondar (marcar e desmarcar de verdade) só encheria a tabela da demonstração de linhas canceladas
  if (ehUnidadeDemo(unit.slug)) return null;
  if (sondaCache?.unitId === unit.id && Date.now() - sondaCache.em < 30 * 60_000) {
    return sondaCache.idClient;
  }
  const vinculo = await prisma.spineLeadLink.findFirst({
    where: { unitId: unit.id, spineIdClient: { not: null } },
    orderBy: { updatedAt: 'desc' },
  });
  const id = vinculo?.spineIdClient ?? null;
  if (id) sondaCache = { unitId: unit.id, idClient: id, em: Date.now() };
  return id;
}

export function buildConsultarHorarios({ unit, recorder, estado, kommo, semSondagem }: Contexto) {
  return new DynamicStructuredTool({
    name: 'consultar_horarios',
    description:
      'Consulta os horários REALMENTE disponíveis da clínica a partir de uma data. ' +
      'Já desconta consultas marcadas, almoço, dias sem atendimento e bloqueios da ' +
      'recepção, e CONFIRMA com o sistema da clínica antes de devolver. Se a data ' +
      'pedida estiver lotada ou bloqueada, AVANÇA SOZINHA até o próximo dia com vaga ' +
      '(inclusive semana ou mês que vem) e devolve os horários desse dia — nunca ' +
      'deixe o paciente sem opção só porque a semana está cheia. Use SEMPRE antes de ' +
      'oferecer qualquer horário — nunca invente nem repita horário de consulta ' +
      'anterior. Passe a data que o paciente pediu (ou amanhã); a tool acha a próxima ' +
      'vaga real a partir dela.',
    schema: z.object({
      data: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .describe('Data no formato AAAA-MM-DD, no fuso da clínica.'),
      turno: z
        .enum(['manha', 'tarde'])
        .optional()
        .describe(
          'Passe quando o paciente disser a preferência ("de manhã", "à tarde"). ' +
          'Sem isso a consulta gasta a verificação em horários que ele não quer.',
        ),
    }),
    // `leadId` não está no schema: chega pelo `fixarLeadDaConversa` (graph.ts), que injeta o lead da conversa em
    // toda ferramenta. Só a trava da unidade de atendimento usa.
    func: async ({ data, turno, leadId }: { data: string; turno?: 'manha' | 'tarde'; leadId?: number }) => {
      // Marca ANTES de qualquer saída: o que interessa ao safety-net é se a agenda
      // chegou a ser olhada, mesmo que a resposta tenha sido "não há vaga".
      if (estado) estado.consultou = true;
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;

      if (!fresca.spineEnabled || !fresca.spineToken) {
        return `A agenda da clínica não está conectada. NÃO ofereça horários — ${fraseDaUnidade(fresca.slug, 'agenda-nao-conectada-horarios')}`;
      }
      if (fresca.spineAiPaused) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: 'consultar_horarios bloqueado — IA pausada pela recepção',
          payload: { motivo: fresca.spinePausedReason },
        });
        return (
          'AGENDAMENTO PAUSADO pela recepção' +
          (fresca.spinePausedReason ? ` (${fresca.spinePausedReason})` : '') +
          '. NÃO ofereça nenhum horário. Diga ao paciente que houve uma intercorrência ' +
          fraseDaUnidade(unit.slug, 'agenda-pausada-ferramenta')
        );
      }
      // A sondagem marca e desmarca na franquia, e oferecer a agenda de Petrópolis a paciente de Caxias já é o erro.
      const travado = await travaParaIa('consultar_horarios', fresca, leadId, kommo, recorder);
      if (travado) return travado;

      const LOOKAHEAD_DIAS = 30;
      const MAX_DIAS_SONDADOS = 3;
      const sonda = semSondagem ? null : await clienteDeSondagem(fresca);
      let diasSondados = 0;
      let outroTurnoNoDiaPedido: string | null = null;
      let cursor = data;
      // Cache curto da busca (lib/cache-agenda.ts, chave cache-agenda): ligado, o dia que outra conversa da unidade
      // buscou há poucos minutos responde sem ir à franquia (sem grade e sem sondagem); só no papel, mede hit/miss e
      // a busca roda igual.
      const cache = medidorDoCache(fresca, { leadId, turno });
      const ofertaDoDia = (dia: string, oferecer: string[], consultadaEm: Date) =>
        `Horários CONFIRMADOS com a clínica em ${dataPorExtenso(dia)} (${dia}): ${oferecer.join(', ')}. ` +
        (dia === data
          ? ''
          : `A data ${dataPorExtenso(data)} não tinha vaga (lotada, feriado ou sem atendimento) — ${dataPorExtenso(dia)} é o PRÓXIMO dia com horário. Ofereça esta data ao paciente com naturalidade. `) +
        'Ofereça no máximo 2 ou 3 deles. Não ofereça nenhum horário fora desta lista. ' +
        'Ao citar a data ao paciente, use EXATAMENTE o dia da semana informado aqui. ' +
        'Termine a mensagem com a linha [[botoes: …]] com os horários oferecidos, um por opção, curtos (ex.: "Seg 14h | Seg 16h30"). ' +
        // a hora da consulta, no MESMO relógio que a trava usa (fusoDaUnidade): horário oferecido de novo dias depois
        // saía vencido (Araguaína, 19/10/2026 — horario-oferecido.ts). Vinda do cache, é a hora em que a FRANQUIA foi
        // consultada, não agora — senão a validade de 3 h da consulta (VALIDADE_DA_CONSULTA_MIN) se enganaria.
        carimboDaConsulta(agoraLocalISO(fusoDaUnidade(fresca), consultadaEm));

      for (let i = 0; i <= LOOKAHEAD_DIAS; i++, cursor = somarDias(cursor, 1)) {
        const dow = new Date(`${cursor}T00:00:00Z`).getUTCDay();
        if (!fresca.spineAgendaDays.includes(dow)) continue;
        if (feriadoNacional(cursor)) continue; // clínica fechada — nem consulta a grade

        // o horário que já passou sai na leitura, no mesmo relógio da grade (gradeDoDia)
        const doCache = await cache.ler(cursor, agoraLocal(fresca));
        if (doCache?.usar && doCache.entrada) {
          const e = doCache.entrada;
          await recorder.step({
            kind: 'TOOL_RESULT',
            title:
              `consultar_horarios ${cursor}${turno ? ` (${turno})` : ''}: ` +
              `${e.oferecer.length} confirmado(s) — do cache (franquia consultada há ${doCache.idadeMin} min)` +
              (cursor === data ? '' : ` (avançou de ${data})`),
            payload: {
              pedido: data,
              data: cursor,
              turno,
              naGrade: e.todosLivres,
              noTurno: e.livres,
              sondados: e.sondados,
              oferecer: e.oferecer,
              recusados: e.recusados,
              cache: cache.rastro(doCache),
              consultadaEm: e.consultadoEm.toISOString(),
            },
          });
          cache.fim(cursor);
          return ofertaDoDia(cursor, e.oferecer, e.consultadoEm);
        }
        // o INÍCIO da busca do dia: é a hora que o cache guarda (um "apagar" no meio da busca a invalida) e a do carimbo
        const consultadaEm = new Date();

        const { erro, slots } = await gradeDoDia(fresca, cursor);
        if (erro) {
          cache.franquia(cursor, null);
          if (i === 0) {
            logger.warn({ erro, data, unit: fresca.slug }, 'consultar_horarios: agenda indisponível');
            cache.fim(null);
            return `Não consegui consultar a agenda agora (${erro}). ${fraseDaUnidade(fresca.slug, 'agenda-sem-leitura')}`;
          }
          continue;
        }

        const noTurno = (h: string) => !turno || (turno === 'manha' ? h < '12:00' : h >= '12:00');
        const todosLivres = slots.filter((s) => s.status === 'livre').map((s) => s.time);
        const livres = todosLivres.filter(noTurno);
        const vaiSondar = !!sonda && diasSondados < MAX_DIAS_SONDADOS;
        // Horário de quem desmarcou, num turno em que o fisioterapeuta atende: entra só se a sondagem for rodar — é
        // ela que diz se a franquia aceita (Bebedouro, 21/10/2026: 11:30 do dia seguinte desmarcado às 13:47, e a IA
        // dizendo "o mais próximo é 04/11").
        // UNIDADE DE DEMONSTRAÇÃO: a sondagem é desligada (a franquia de mentira já recusa horário ocupado ao agendar), então o horário desmarcado — que a franquia devolve como «incerto» — é oferecido
        // direto, em qualquer turno: sem isto ele nunca mais voltaria a ser oferecido (marcar, desmarcar e pedir de novo: «não tenho horário»).
        const demonstracao = ehUnidadeDemo(fresca.slug);
        const vagos = vaiSondar
          ? slots.filter((s) => s.status === 'incerto' && s.turnoComAtendimento).map((s) => s.time).filter(noTurno)
          : demonstracao
            ? slots.filter((s) => s.status === 'incerto').map((s) => s.time).filter(noTurno)
            : [];

        if (i === 0 && turno && livres.length === 0 && todosLivres.length > 0) {
          outroTurnoNoDiaPedido = data;
        }
        if (livres.length === 0 && vagos.length === 0) {
          cache.franquia(cursor, { livres, recusados: [], oferecer: [] });
          continue;
        }

        let oferecer = livres;
        let recusados: string[] = [];
        let sondados: string[] = [];
        let verificado = false;
        let fantasmas: string[] = [];
        if (vaiSondar && sonda) {
          diasSondados++;
          const candidatos = [...livres, ...vagos].sort();
          const r = await horariosQueAFranquiaAceita(fresca, cursor, candidatos, sonda);
          recusados = r.recusados;
          sondados = r.sondados;
          fantasmas = r.fantasmas;
          verificado = true;
          oferecer = r.aceitos;
        } else if (demonstracao) {
          oferecer = [...livres, ...vagos].sort();
        } else if (!sonda && !semSondagem) {
          logger.warn(
            { unit: fresca.slug, data: cursor, livres: livres.length },
            'consultar_horarios: sem paciente de sondagem — horários NÃO confirmados com a franquia',
          );
        }

        cache.franquia(cursor, { livres, recusados, oferecer });
        await recorder.step({
          kind: 'TOOL_RESULT',
          title:
            `consultar_horarios ${cursor}${turno ? ` (${turno})` : ''}: ` +
            `${oferecer.length} confirmado(s) de ${livres.length} livre(s) na grade` +
            (cursor === data ? '' : ` (avançou de ${data})`) +
            (verificado ? '' : ' — SEM verificação'),
          payload: { pedido: data, data: cursor, turno, naGrade: todosLivres, noTurno: livres, vagos, sondados, oferecer, recusados, sonda, cache: cache.rastro(doCache) },
        });
        // só guarda dia confirmado pela sondagem e com horário (erro e lista vazia nunca entram). Sondagem que deixou
        // agendamento fantasma também não: a próxima busca vê o horário ocupado na grade; o cache o ofereceria por 10 min.
        await cache.guardar(cursor, { todosLivres, livres, oferecer, recusados, sondados }, verificado && fantasmas.length === 0, consultadaEm);

        if (oferecer.length === 0) continue;

        cache.fim(cursor);
        return ofertaDoDia(cursor, oferecer, consultadaEm);
      }

      cache.fim(null);
      return (
        (outroTurnoNoDiaPedido
          ? `Em ${outroTurnoNoDiaPedido} não há vaga no período pedido, mas pode haver no outro turno — pergunte se ele aceita. `
          : '') +
        `Não encontrei horário livre de ${data} até ${cursor} (varri os próximos ${LOOKAHEAD_DIAS} dias). ` +
        'Registre a preferência e diga que a equipe confirma o encaixe assim que abrir vaga — NÃO cite nenhum horário. ' +
        carimboDaConsulta(agoraLocalISO(fusoDaUnidade(fresca)))
      );
    },
  });
}

export async function telefoneDoLead(
  kommo: KommoClient | undefined,
  leadId: number | undefined,
): Promise<string | null> {
  if (!kommo || !leadId) return null;
  try {
    const lead = await kommo.getLead(leadId);
    const contactId = lead?._embedded?.contacts?.[0]?.id;
    if (!contactId) return null;
    return await kommo.getContactPhone(contactId);
  } catch {
    return null;
  }
}

export function buildBuscarPaciente({ unit, recorder, kommo, telefoneDaConversa, semGravar }: Contexto) {
  return new DynamicStructuredTool({
    name: 'buscar_paciente',
    description:
      'Procura o paciente já cadastrado no sistema da clínica, para agendar no ' +
      'cadastro certo. EXIGE o nome COMPLETO (nome e sobrenome) — buscar só pelo ' +
      'primeiro nome traz xarás e a tool recusa. Se não encontrar, use ' +
      'cadastrar_paciente. NUNCA invente idClient.',
    schema: z.object({
      nome: z
        .string()
        .min(2)
        .max(120)
        .describe('Nome COMPLETO do paciente: nome e sobrenome. Só o primeiro nome é recusado.'),
      telefone: z
        .string()
        .max(30)
        .optional()
        .describe(
          'Telefone do paciente com DDD, se ele já disse. É o que confirma que o ' +
          'cadastro encontrado é dele mesmo, e não de um xará.',
        ),
      leadId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Lead do Kommo desta conversa — permite conferir o telefone sozinho.'),
    }),
    func: async (args: { nome: string; telefone?: string; leadId?: number }) => {
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;
      if (!fresca.spineEnabled || !fresca.spineToken) {
        return 'Sistema da clínica não conectado. Transfira para a equipe.';
      }

      const partes = args.nome.trim().split(/\s+/).filter((x) => x.length >= 2);
      if (partes.length < 2) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `buscar_paciente recusado — "${args.nome}" é só o primeiro nome`,
          payload: { nome: args.nome },
        });
        return (
          `RECUSADO: "${args.nome}" é só o primeiro nome, e buscar assim traz o cadastro ` +
          'de outra pessoa com o mesmo nome. Pergunte o NOME COMPLETO ao paciente ' +
          '(e o telefone com DDD, se ainda não tiver) e chame esta tool de novo.'
        );
      }

      const r = await SpineService.searchClients(fresca, args.nome);
      if (!r.ok || !r.data) return `Não consegui consultar o cadastro (${r.error}).`;

      const achados = r.data.clients.slice(0, 5);
      if (achados.length === 0) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `buscar_paciente "${args.nome}": 0 resultado(s)`,
          payload: { nome: args.nome, achados },
        });
        return (
          `Nenhum cadastro encontrado para "${args.nome}". ` +
          'Peça o telefone com DDD (se ainda não tiver) e use cadastrar_paciente — ' +
          'depois disso dá pra agendar normalmente.'
        );
      }

      const foneInformado = args.telefone ? SpineService.normalizarWhatsapp(args.telefone) : null;
      const fone = foneInformado ?? (await telefoneDoLead(kommo, args.leadId)) ?? SpineService.normalizarWhatsapp(telefoneDaConversa ?? '') ?? null;
      const alvo = fim8(fone);
      const batem = alvo ? achados.filter((c) => fim8(c.whatsapp) === alvo) : [];

      await recorder.step({
        kind: 'TOOL_RESULT',
        title: `buscar_paciente "${args.nome}": ${achados.length} achado(s), ${batem.length} com telefone batendo`,
        payload: { nome: args.nome, achados, telefoneConferido: fone, batem },
      });

      if (!alvo) {
        return (
          `Encontrei ${achados.length} cadastro(s) com esse nome, mas NÃO tenho telefone ` +
          'pra confirmar que é o dele. NÃO agende ainda. Peça o telefone com DDD ao ' +
          'paciente e chame buscar_paciente de novo passando `telefone`.'
        );
      }

      if (batem.length === 0) {
        return (
          `ATENÇÃO: existe(m) ${achados.length} cadastro(s) com o nome "${args.nome}", mas ` +
          'NENHUM tem o telefone deste paciente. É XARÁ, não é ele. NÃO use esses cadastros. ' +
          'Pergunte ao paciente se ele já se consultou aqui antes: se disser que NÃO, ' +
          'chame cadastrar_paciente e siga; se disser que SIM, NÃO agende — diga que a ' +
          fraseDaUnidade(unit.slug, 'cadastro-xara')
        );
      }

      if (batem.length === 1) {
        if (!semGravar) await guardarPaciente(fresca.id, args.leadId, batem[0].idClient);

        // Achar o cadastro não basta: o texto antigo mandava agendar, e a Sofia
        // agendava — inclusive para quem já tinha horário marcado (caso real,
        // 15/09/2026). Antes de liberar, olhar o que ele já tem.
        const idClient = batem[0].idClient;
        if (idClient !== null) {
          const det = await SpineService.getClient(fresca, idClient);
          const marcadas = consultasFuturas(det.data?.client?.schedules ?? [], new Date());
          if (marcadas.length > 0) {
            await recorder.step({
              kind: 'TOOL_RESULT',
              title: `${batem[0].name ?? args.nome} JÁ TEM ${marcadas.length} consulta(s) marcada(s) — confirmar/remarcar, não agendar`,
              payload: { idClient, marcadas },
            });
            return avisoDeConsultaExistente(
              batem[0].name ?? args.nome,
              idClient,
              marcadas,
              fresca.spineTimezone ?? 'America/Sao_Paulo',
            );
          }
        }
      }

      return (
        `Confirmado pelo telefone: ${batem
          .map((c) => `idClient ${c.idClient} — ${c.name}`)
          .join(' | ')}. Nenhuma consulta futura no cadastro dele. Use este idClient em agendar_consulta.`
      );
    },
  });
}

/**
 * Confere se o horário que a IA diz que o paciente aceitou é um horário de
 * verdade: existe no calendário e ainda não passou.
 *
 * Aceita só o formato pedido no schema. Deixar solto ("amanhã de manhã",
 * "semana que vem") devolveria o problema pro lugar de onde ele veio: a IA
 * escreveria qualquer coisa pra satisfazer o campo obrigatório e cadastraria
 * o paciente do mesmo jeito.
 */
export function interpretarHorarioEscolhido(
  bruto: string | undefined,
  agora: Date = new Date(),
): { ok: true; quando: Date } | { ok: false; motivo: string } {
  const texto = (bruto ?? '').trim();
  if (!texto) return { ok: false, motivo: 'não veio o horário escolhido pelo paciente.' };

  const m = texto.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) {
    return {
      ok: false,
      motivo: `"${texto.slice(0, 40)}" não é um horário concreto (esperado AAAA-MM-DD HH:MM).`,
    };
  }

  const [, ano, mes, dia, hora, min] = m.map(Number) as unknown as number[];
  const quando = new Date(ano, mes - 1, dia, hora, min, 0, 0);
  // O Date do JS transborda em silêncio: 2026-13-45 vira fevereiro de 2027 e
  // passaria como "futuro". Só aceita se a data que saiu for a que entrou.
  const bateu =
    quando.getFullYear() === ano &&
    quando.getMonth() === mes - 1 &&
    quando.getDate() === dia &&
    quando.getHours() === hora &&
    quando.getMinutes() === min;
  if (!bateu) {
    return { ok: false, motivo: `"${texto.slice(0, 40)}" não é uma data válida.` };
  }
  // Uma folga de 5 min pro relógio do modelo não brigar com o do servidor.
  if (quando.getTime() < agora.getTime() - 5 * 60_000) {
    return { ok: false, motivo: `${texto.slice(0, 16)} já passou.` };
  }
  return { ok: true, quando };
}

export function buildCadastrarPaciente({ unit, recorder, kommo, avisoSemKommo }: Contexto) {
  return new DynamicStructuredTool({
    name: 'cadastrar_paciente',
    description:
      'Cadastra o paciente no sistema da clínica quando buscar_paciente não achou ninguém. ' +
      'Exige NOME COMPLETO (nome e sobrenome) e telefone com DDD. Devolve o idClient ' +
      'para usar em agendar_consulta. Se recusar, peça ao paciente o que faltou.',
    schema: z.object({
      nome: z.string().min(3).max(120).describe('Nome COMPLETO: nome e sobrenome.'),
      telefone: z.string().min(8).max(30).describe('Telefone com DDD.'),
      cidade: z.string().max(80).optional().describe('Cidade, se o paciente disse.'),
      uf: z.string().max(30).optional().describe('Estado ou sigla, se o paciente disse.'),
      leadId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Lead do Kommo desta conversa — liga o cadastro ao contato já existente.'),
      horarioEscolhido: z
        .string()
        .describe(
          'OBRIGATÓRIO: a data e hora que o paciente JÁ ACEITOU, no formato ' +
            'AAAA-MM-DD HH:MM. Só cadastre quem vai agendar agora. Se ele ainda ' +
            'não escolheu horário, ofereça os horários primeiro — não cadastre.',
        ),
    }),
    func: async (args: {
      nome: string;
      telefone: string;
      cidade?: string;
      uf?: string;
      leadId?: number;
      horarioEscolhido: string;
    }) => {
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;
      if (!fresca.spineEnabled || !fresca.spineToken) {
        return 'Sistema da clínica não conectado. Transfira para a equipe.';
      }
      const travado = await travaParaIa('cadastrar_paciente', fresca, args.leadId, kommo, recorder);
      if (travado) return travado;

      const partes = args.nome.trim().split(/\s+/).filter((x) => x.length >= 2);
      if (partes.length < 2) {
        return 'RECUSADO: falta o sobrenome. Pergunte o nome completo antes de cadastrar.';
      }

      // Paciente na franquia é só quem agenda. Em 30 dias, 6 dos 22 cadastros
      // feitos pela IA foram de gente que nunca marcou nada — vira paciente
      // fantasma no sistema da clínica. O cadastro acontece ANTES do
      // agendamento por desenho do fluxo, então a única forma de amarrar os
      // dois é exigir aqui o horário que o paciente já aceitou.
      const quando = interpretarHorarioEscolhido(args.horarioEscolhido);
      if (!quando.ok) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `cadastrar_paciente RECUSADO: ${quando.motivo}`,
          payload: { nome: args.nome, horarioEscolhido: args.horarioEscolhido },
        });
        return `RECUSADO: ${quando.motivo} Só cadastre quem já escolheu o horário — ofereça os horários primeiro.`;
      }

      const fone = SpineService.normalizarWhatsapp(args.telefone);
      if (!fone || fone.replace(/\D/g, '').length < 12) {
        return 'RECUSADO: telefone incompleto. Peça o número com DDD.';
      }

      // O horário aceito ainda está livre? Se a franquia recusar, o agendamento logo abaixo ia
      // falhar e o paciente já teria sido criado — o fantasma que enche o CRM da clínica.
      const dq = quando.quando;
      const p2 = (n: number) => String(n).padStart(2, '0');
      const diaEscolhido = `${dq.getFullYear()}-${p2(dq.getMonth() + 1)}-${p2(dq.getDate())}`;
      const horaEscolhida = `${p2(dq.getHours())}:${p2(dq.getMinutes())}`;
      const livre = await horarioAindaLivre(fresca, `${diaEscolhido}T${horaEscolhida}:00`).catch(() => null);
      if (livre === false) {
        // a busca guardada do dia ficou velha: a próxima consulta vai à franquia
        await apagarDoCache(fresca, diaEscolhido, 'cadastrar_paciente: a franquia não aceita o horário escolhido');
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `cadastrar_paciente RECUSADO: a franquia não aceita ${diaEscolhido} ${horaEscolhida}`,
          payload: { nome: args.nome, horarioEscolhido: args.horarioEscolhido },
        });
        return (
          `RECUSADO: o horário ${horaEscolhida} de ${diaEscolhido} não está mais livre na clínica. ` +
          'NÃO cadastrei o paciente. Chame consultar_horarios de novo e ofereça os horários que voltarem.'
        );
      }

      // Regra de 16/10 (chave casamento-jornada): antes de criar outro paciente, a mesma busca do robô —
      // idClient (cartão/vínculo) → telefone (franquia e cartões irmãos) → nome.
      const estado1610 = estadoCasamentoJornada(fresca.slug);
      if (estado1610 !== 'desligado' && args.leadId) {
        const existente = await procurarExistente(fresca, args.leadId, args.nome, fone, kommo, estado1610 === 'seco');
        if (existente?.tipo === 'achou') {
          if (estado1610 === 'ligado') {
            await recorder.step({
              kind: 'TOOL_RESULT',
              title: `cadastrar_paciente: já existia (${existente.idClient}, achado por ${existente.por})`,
              payload: { nome: args.nome, idClient: existente.idClient, por: existente.por },
            });
            await guardarPaciente(fresca.id, args.leadId, existente.idClient);
            return `Já existia. idClient ${existente.idClient}. Use este para agendar.`;
          }
          registrarSimulacao(fresca, AUTOMACAO_1610, { leadId: args.leadId, acao: 'pularia', alvo: 'cadastro do paciente na franquia', valor: existente.idClient, motivo: `paciente já existe (achado por ${existente.por})` });
        } else if (existente?.tipo === 'conflito') {
          const motivo = existente.outroNome
            ? `o telefone (ou o cartão) é de outro paciente da clínica, com outro nome (idClient ${existente.ids.join(', ')})`
            : 'o telefone é de mais de um paciente da clínica';
          if (estado1610 === 'ligado') {
            await recorder.step({
              kind: 'TOOL_RESULT',
              title: `cadastrar_paciente RECUSADO: ${motivo}`,
              payload: { nome: args.nome, idsClient: existente.ids, outroNome: existente.outroNome === true },
            });
            await avisarCadastroRecusado(fresca, kommo, args.leadId, args.nome, existente.ids, existente.outroNome === true, avisoSemKommo);
            return existente.outroNome
              ? 'NÃO cadastrei: este telefone já é de outro paciente da clínica, com outro nome (pode ser alguém da família ' +
                  fraseDaUnidade(unit.slug, 'cadastro-recusado-outro-nome')
              : 'NÃO cadastrei: este telefone já pertence a mais de um paciente cadastrado na clínica. NÃO agende — ' +
                  fraseDaUnidade(unit.slug, 'cadastro-recusado-varios');
          }
          registrarSimulacao(fresca, AUTOMACAO_1610, { leadId: args.leadId, acao: 'pularia', alvo: 'cadastro do paciente na franquia', valor: existente.ids.join(', '), motivo });
        }
      }

      const jaTem = await SpineService.searchClients(fresca, args.nome);
      const igual = jaTem.ok
        ? (jaTem.data?.clients ?? []).find(
            (c) => (c.whatsapp ?? '').replace(/\D/g, '').slice(-8) === fone.replace(/\D/g, '').slice(-8),
          )
        : undefined;
      if (igual) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `cadastrar_paciente: já existia (${igual.idClient})`,
          payload: { nome: args.nome, idClient: igual.idClient },
        });
        await guardarPaciente(fresca.id, args.leadId, igual.idClient);
        return `Já existia. idClient ${igual.idClient} — ${igual.name}. Use este para agendar.`;
      }

      const vinculo = args.leadId
        ? await prisma.spineLeadLink.findFirst({
            where: { unitId: fresca.id, kommoLeadId: args.leadId },
          })
        : null;

      let idClient: number | null = null;
      let via: 'convert' | 'create' = 'create';
      // Quem a Sofia cadastra aqui vai agendar agora → origem "IA SOFIA" na franquia,
      // quando a unidade tiver essa origem configurada.
      const origem = SpineService.origemDaSofia(fresca);

      // O lead que o vínculo guarda como SEU (criado por nós para este cartão). O lead que o 1º contato apenas ACHOU pelo telefone nunca está
      // em `spineIdLead`: o nome do cartão vem do perfil do WhatsApp, e a filha que escreve do aparelho da mãe chega com o nome da mãe. Esse
      // só é convertido aqui, na hora de agendar, se o nome que o paciente DEU para a consulta bate (nome e sobrenome) com o do lead achado;
      // senão cria o paciente novo, como sempre foi.
      const { id: idLeadParaConverter, achadoDescartado } = leadParaConverter(vinculo, args.nome);
      if (achadoDescartado) {
        logger.info({ unit: fresca.slug, idLeadAchado: achadoDescartado, leadId: args.leadId }, 'agenda-tools: lead achado pelo telefone NÃO convertido — o nome da consulta não bate com o do lead (ou o lead está sem nome): paciente novo');
      }

      if (idLeadParaConverter) {
        const c = await SpineService.convertLead(fresca, {
          idLead: idLeadParaConverter,
          name: args.nome.trim(),
          idSource: origem,
          whatsapp: fone,
        });
        if (c.ok && c.data?.idClient) {
          idClient = c.data.idClient;
          via = 'convert';
        } else {
          logger.warn(
            { unit: fresca.slug, idLead: idLeadParaConverter, erro: c.error },
            'agenda-tools: conversão do lead falhou — caindo para cadastro novo',
          );
        }
      }

      if (idClient === null) {
        const r = await SpineService.createClient(fresca, {
          name: args.nome.trim(),
          whatsapp: fone,
          idSource: origem,
          idLead: idLeadParaConverter,
          addressCity: args.cidade?.trim().toUpperCase() ?? null,
          addressUf: SpineService.resolverUf(args.uf ?? null),
        });
        if (!r.ok || !r.data?.idClient) {
          await recorder.step({
            kind: 'ERROR',
            title: `cadastrar_paciente "${args.nome}": falhou`,
            payload: { nome: args.nome, telefone: fone, resultado: r },
          });
          logger.warn({ unit: fresca.slug, erro: r.error }, 'agenda-tools: falha ao cadastrar paciente');
          return `Não consegui concluir o cadastro (${r.error}). Avise que a equipe vai finalizar.`;
        }
        idClient = r.data.idClient;
      }

      await recorder.step({
        kind: 'TOOL_RESULT',
        title: `cadastrar_paciente "${args.nome}": ok via ${via} (idClient ${idClient}, origem ${SpineService.nomeDaOrigem(origem)})`,
        payload: { nome: args.nome, telefone: fone, idClient, via, idLead: idLeadParaConverter, idSource: origem },
      });
      await guardarPaciente(fresca.id, args.leadId, idClient);
      return `Cadastrado. idClient ${idClient} — use este número em agendar_consulta.`;
    },
  });
}

/**
 * A Sofia recusou o cadastro por conflito (regra de 16/10, chave ligada): UMA nota no cartão para a equipe saber o que
 * conferir — a Sofia só diz ao paciente que a equipe confirma. Falha de rede não derruba a ferramenta.
 */
async function avisarCadastroRecusado(unit: Unit, kommo: KommoClient | undefined, leadId: number, nome: string, ids: number[], outroNome: boolean, avisoSemKommo?: Contexto['avisoSemKommo']): Promise<void> {
  if (!kommo && !avisoSemKommo) return;
  const chave = `cadastro-recusado:${[...new Set(ids)].sort((a, b) => a - b).join(',')}`;
  try {
    if (await avisoRecente(unit.id, leadId, chave, PARA_SEMPRE_MS)) return;
    const texto = outroNome
      ? `⚠ A Sofia NÃO cadastrou «${nome.trim()}» na franquia nem marcou consulta: o telefone (ou este cartão) é do paciente idClient ${ids.join(', ')}, com outro nome — pode ser alguém da família usando o mesmo WhatsApp. Confira com o paciente: se é outra pessoa, cadastre e marque na franquia; se é o mesmo paciente, marque no cadastro dele.`
      : `⚠ A Sofia NÃO cadastrou «${nome.trim()}» na franquia nem marcou consulta: o telefone é de mais de um paciente (idClient ${ids.join(', ')}). Escolha no widget qual é o paciente deste cartão e marque pela agenda.`;
    if (kommo) await kommo.addLeadNote(leadId, texto);
    else await avisoSemKommo!('cadastro_recusado', texto);
    await marcarAviso(unit.id, leadId, chave);
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'agenda-tools: não consegui avisar o cadastro recusado no cartão');
  }
}

/** `pacienteQueJaExiste` com o `⚙ idClient` do cartão; falha (franquia ou Kommo fora) = segue o cadastro de sempre. */
async function procurarExistente(unit: Unit, leadId: number, nome: string, fone: string, kommo: KommoClient | undefined, seco: boolean) {
  let idDoCartao: number | null = null;
  if (kommo) {
    try {
      const [lead, esquema] = await Promise.all([kommo.getLead(leadId), esquemaDaUnidade(unit, kommo)]);
      const campo = esquema.campoPorNome(CAMPO_ID_CLIENT);
      const n = campo ? Number(lead.custom_fields_values?.find((f) => f.field_id === campo)?.values?.[0]?.value) : NaN;
      idDoCartao = Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      idDoCartao = null;
    }
  }
  return pacienteQueJaExiste(unit, leadId, { nome, telefone: fone, idDoCartao, kommo, avisarDuplicado: { seco } }).catch((err) => {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'agenda-tools: não consegui procurar o paciente existente — sigo o cadastro de sempre');
    return null;
  });
}

export async function consultaAtual(unit: Unit, leadId: number | undefined) {
  const c = await AgendaReconcileService.consultaDoLead(unit, leadId);
  if (!c || !c.idSchedule || c.estado === 'cancelada') return null;
  return { idSchedule: c.idSchedule, quando: c.quando, confirmada: c.estado === 'confirmada' };
}

const porExtenso = AgendaReconcileService.porExtenso;

/**
 * Confere se o `idClient` que o modelo mandou é o paciente DESTA conversa.
 *
 * `buscar_paciente` já é rigorosa — só confirma cadastro cujo telefone bate, e
 * grava o vínculo lead↔paciente em `spineLeadLink.spineIdClient`. Mas o número
 * que chega em `agendar_consulta`, `cancelar_consulta` e `remarcar_consulta` é o
 * que o MODELO escreveu, e ninguém compara com o vínculo guardado.
 *
 * O estrago aqui é maior que uma tag errada: marcar, remarcar ou CANCELAR a
 * consulta de outro paciente. E é invisível — a resposta ao paciente parece
 * perfeitamente normal, então o guardrail de saída não pega.
 *
 * Só bloqueia quando existe vínculo gravado E ele diverge. Lead sem vínculo
 * (paciente novo, primeiro agendamento) passa: aí o `idClient` acabou de sair do
 * `cadastrar_paciente` e não há com o que comparar.
 */
export type ConfereePaciente = { ok: true } | { ok: false; idClientCerto: number };

/** A decisão, separada da leitura do banco pra poder ser testada sozinha. */
export function pacienteConfere(
  guardado: number | null | undefined,
  pedido: number,
): ConfereePaciente {
  if (!guardado) return { ok: true };
  if (guardado === pedido) return { ok: true };
  return { ok: false, idClientCerto: guardado };
}

async function conferirPacienteDoLead(
  unitId: string,
  leadId: number | undefined,
  idClient: number,
): Promise<ConfereePaciente> {
  if (!leadId) return { ok: true };
  const vinculo = await prisma.spineLeadLink
    .findUnique({
      where: { unitId_kommoLeadId: { unitId, kommoLeadId: leadId } },
      select: { spineIdClient: true },
    })
    .catch(() => null);
  return pacienteConfere(vinculo?.spineIdClient, idClient);
}

async function guardarPaciente(
  unitId: string,
  leadId: number | undefined,
  idClient: number | null | undefined,
): Promise<void> {
  if (!leadId || !idClient) return;
  // upsert, não update: em unidade sem espelhamento de leads (Boa Vista) a linha nunca
  // existia e o update era um no-op silencioso — sem vínculo, sem sondagem, sem
  // reconciliação. 60 dias sem uma consulta marcada lá (achado de 04/09/2026).
  await prisma.spineLeadLink
    .upsert({
      where: { unitId_kommoLeadId: { unitId, kommoLeadId: leadId } },
      update: { spineIdClient: idClient },
      create: { unitId, kommoLeadId: leadId, spineIdClient: idClient },
    })
    .catch((err) => logger.warn({ err, unitId, leadId, idClient }, 'agenda: falha ao gravar vínculo lead↔paciente'));
  AgendaReconcileService.esqueceConsulta(unitId, leadId);
}

export function buildCancelarConsulta({ unit, recorder }: Contexto) {
  return new DynamicStructuredTool({
    name: 'cancelar_consulta',
    description:
      'Cancela a consulta do paciente na clínica. Chame PRIMEIRO sem confirmado ' +
      '(ou confirmado=false) para receber a pergunta de confirmação e fazê-la ao ' +
      'paciente. Só chame com confirmado=true depois de ele responder que sim.',
    schema: z.object({
      leadId: z.number().int().positive().describe('Lead do Kommo desta conversa.'),
      confirmado: z
        .boolean()
        .optional()
        .describe('true SOMENTE depois de o paciente confirmar que quer cancelar.'),
    }),
    func: async (args: { leadId: number; confirmado?: boolean }) => {
      // handoff-calado (#393): turno que mexe na agenda nunca tem o aviso calado (do lado seguro: marca já na tentativa)
      if (args.confirmado) marcarAgendaMexidaNoTurno(recorder.traceId);
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;
      const atual = await consultaAtual(fresca, args.leadId);
      if (!atual) return 'Este paciente não tem consulta marcada por aqui. Não há o que cancelar.';

      if (!atual.confirmada) {
        return (
          'NÃO CANCELEI: não consegui confirmar na clínica qual é a consulta dele agora. ' +
          fraseDaUnidade(unit.slug, 'agendamento-nao-confirmado')
        );
      }

      if (!args.confirmado) {
        return (
          'AINDA NÃO CANCELEI. Pergunte ao paciente, com estas palavras: ' +
          `"Você tem certeza que deseja cancelar seu agendamento de ${porExtenso(atual.quando)}? ` +
          'Se cancelar, a vaga volta para a fila e pode ser ocupada por outra pessoa. ' +
          'Me confirma: cancelar ou manter?" ' +
          'Só chame de novo com confirmado=true se ele responder que quer MESMO cancelar. ' +
          'Se ele quiser outro dia ou horário, use remarcar_consulta em vez de cancelar.'
        );
      }

      const r = await SpineService.cancelSchedule(fresca, atual.idSchedule);
      await recorder.step({
        kind: r.ok ? 'TOOL_RESULT' : 'ERROR',
        title: `cancelar_consulta ${atual.idSchedule}: ${r.ok ? 'cancelada' : r.error}`,
        payload: { leadId: args.leadId, idSchedule: atual.idSchedule, quando: atual.quando },
      });
      if (!r.ok) {
        return `Não consegui cancelar (${r.error}). NÃO diga que foi cancelado — avise que a equipe confirma.`;
      }
      // a vaga voltou: a busca guardada daquele dia (ou da unidade, sem o dia) não vale mais
      await apagarDoCache(fresca, atual.quando, 'cancelar_consulta: cancelou');

      await prisma.spineLeadLink
        .updateMany({
          where: { unitId: fresca.id, kommoLeadId: args.leadId },
          data: { spineIdSchedule: null, agendadoPara: null },
        })
        .catch((err) => logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao limpar vínculo após cancelar'));
      AgendaReconcileService.esqueceConsulta(fresca.id, args.leadId);
      // Só agora, com o cancelamento CONFIRMADO pela franquia: a marcação deste turno (confirmacao-padrao.ts) deixou de valer.
      esquecerConfirmacaoDoTurno(recorder.traceId);

      return `Consulta de ${porExtenso(atual.quando)} cancelada. Confirme ao paciente e pergunte se ele quer remarcar para outro dia.`;
    },
  });
}

export function buildConfirmarPresenca({ unit, recorder }: Contexto) {
  return new DynamicStructuredTool({
    name: 'confirmar_presenca',
    description:
      'Registra na clínica que o paciente CONFIRMOU que vai comparecer. Use quando ' +
      'ele disser que confirma, que estará lá, ou responder "confirmo" ao lembrete. ' +
      'Não use para marcar consulta nova — isso é agendar_consulta.',
    schema: z.object({
      leadId: z.number().int().positive().describe('Lead do Kommo desta conversa.'),
    }),
    func: async (args: { leadId: number }) => {
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;
      if (!fresca.spineEnabled || !fresca.spineToken) {
        return 'Agenda não conectada. Agradeça a confirmação e diga que a equipe registra.';
      }

      const atual = await consultaAtual(fresca, args.leadId);
      if (!atual) {
        return (
          'Este paciente não tem consulta marcada por aqui — não há presença a confirmar. ' +
          'Se ele quer marcar, use consultar_horarios e agende.'
        );
      }
      if (!atual.confirmada) {
        return (
          'NÃO confirmei: não consegui checar a consulta dele na clínica agora. ' +
          `NÃO cite dia nem hora. ${fraseDaUnidade(unit.slug, 'presenca-nao-confirmada')}`
        );
      }

      const r = await SpineService.confirmSchedule(fresca, atual.idSchedule);
      await recorder.step({
        kind: r.ok ? 'TOOL_RESULT' : 'ERROR',
        title: `confirmar_presenca ${atual.idSchedule}: ${r.ok ? 'confirmada' : r.error}`,
        payload: { leadId: args.leadId, idSchedule: atual.idSchedule, quando: atual.quando },
      });
      if (!r.ok) {
        return (
          `Não consegui registrar a confirmação (${r.error}). Agradeça mesmo assim e diga ` +
          'que está tudo certo para o horário — NÃO invente problema para o paciente.'
        );
      }
      AgendaReconcileService.esqueceConsulta(fresca.id, args.leadId);
      return (
        `Presença confirmada para ${porExtenso(atual.quando)}. Agradeça, confirme o dia e a ` +
        'hora e lembre de chegar 15 minutos antes.'
      );
    },
  });
}

/**
 * Qual consulta o paciente quer mudar.
 *
 * Primeiro o vínculo local — rápido, e é o caso de quem a IA marcou. Se não houver,
 * pergunta à franquia: é o caso de quem a RECEPÇÃO marcou, que é a maioria
 * esmagadora. `spineIdSchedule` só é gravado por `agendar_consulta`, e existem 54
 * leads com ele na rede inteira — nenhum em Mossoró. Sem essa segunda tentativa,
 * `remarcar_consulta` virava "agendar de novo" e o paciente terminava com dois
 * horários marcados.
 */
async function consultaParaRemarcar(
  unit: Unit,
  leadId: number | undefined,
  idClient: number,
): Promise<{ tipo: 'achei'; idSchedule: number; quando: string | null } | SemAlvo> {
  // Só aceito o vínculo local quando a franquia CONFIRMOU que ele ainda existe.
  // `nao_confirmada` quer dizer que não achei o agendamento lá — pode ter sido
  // movido ou cancelado pela recepção. `cancelar_consulta` já se recusa a agir
  // nesse estado; remarcar cancelava assim mesmo, por um id que talvez nem valha.
  const local = await consultaAtual(unit, leadId);
  if (local?.confirmada) {
    return { tipo: 'achei', idSchedule: local.idSchedule, quando: local.quando };
  }

  const det = await SpineService.getClient(unit, idClient).catch(() => null);
  // Franquia fora do ar é "não sei", nunca "não tem".
  if (!det?.ok) return { tipo: 'nao_sei' };

  const escolha = escolherAlvo(consultasFuturas(det.data?.client?.schedules ?? [], new Date()));
  if (escolha.tipo !== 'achei') return escolha;

  const c = escolha.consulta;
  const tz = unit.spineTimezone || TZ_PADRAO;
  return {
    tipo: 'achei',
    idSchedule: c.idSchedule as number,
    // Cortado em 16: `instanteNoFuso` devolve segundos e `porExtenso` só quebra no
    // "T" — sem isto o paciente lia "remarcada para 25/09 às 08:00:00".
    quando: SpineService.instanteNoFuso(new Date(c.quandoMs), tz).slice(0, 16),
  };
}

export function buildRemarcarConsulta(ctx: Contexto) {
  const { unit, recorder, kommo, avisoSemKommo } = ctx;
  const agendar = buildAgendarConsulta(ctx);
  return new DynamicStructuredTool({
    name: 'remarcar_consulta',
    description:
      'Troca a consulta do paciente para outro dia/horário. Use quando ele já tem ' +
      'consulta marcada e quer mudar — NÃO cancele e agende separadamente. ' +
      'Consulte os horários antes e use um da lista.',
    schema: z.object({
      leadId: z.number().int().positive(),
      idClient: z.number().int().positive().describe('idClient do paciente.'),
      data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Nova data AAAA-MM-DD.'),
      hora: z.string().regex(/^\d{2}:\d{2}$/).describe('Novo horário HH:mm.'),
    }),
    func: async (args: { leadId: number; idClient: number; data: string; hora: string }) => comMarcacaoEmCurso(recorder.traceId, async () => {
      // handoff-calado (#393): turno que mexe na agenda nunca tem o aviso calado (do lado seguro: marca já na tentativa)
      marcarAgendaMexidaNoTurno(recorder.traceId);
      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;
      // Sem a divisão gravada: a trava da unidade de atendimento (#56) — Caxias e cartão sem unidade recusam.
      const travado = await travaParaIa('remarcar_consulta', fresca, args.leadId, kommo, recorder);
      if (travado) return travado;

      // O idClient é o que o MODELO escreveu. Aqui ele passou a mandar numa busca
      // na franquia cujo resultado vai ser CANCELADO no passo 2 — se vier o
      // cadastro de outra pessoa, a gente cancela a consulta dela. `agendar` já
      // confere; esta porta abriu antes dela.
      const dono = await conferirPacienteDoLead(fresca.id, args.leadId, args.idClient);
      if (!dono.ok) {
        await recorder.step({
          kind: 'ERROR',
          title: `🛡 remarcar_consulta tentou mexer no paciente ${args.idClient} — este lead é do ${dono.idClientCerto}`,
          payload: { ...args, idClientCerto: dono.idClientCerto },
        });
        return (
          `RECUSADO: o idClient ${args.idClient} não é o paciente desta conversa. ` +
          `Use ${dono.idClientCerto}, que é o cadastro confirmado deste lead.`
        );
      }

      // Passo 0 — QUAL consulta. Antes disso não existia: sem vínculo local a
      // ferramenta seguia em frente e criava a segunda.
      const alvo = await consultaParaRemarcar(fresca, args.leadId, args.idClient);
      if (alvo.tipo !== 'achei') {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `remarcar: recusado (${alvo.tipo})`,
          payload: { leadId: args.leadId, idClient: args.idClient, alvo },
        });
        return recadoSemAlvo(alvo, fresca.slug);
      }

      // Passo 1 — criar a nova. Nesta ordem de propósito: cancelar primeiro e falhar
      // ao criar deixaria o paciente SEM consulta nenhuma por causa de um erro nosso.
      // Errar para o lado de "duas" é recuperável; "nenhuma" não é.
      const nova = await (agendar as unknown as { func: (a: unknown) => Promise<string> }).func({
        leadId: args.leadId,
        idClient: args.idClient,
        data: args.data,
        hora: args.hora,
        remarcando: true,
      });
      if (!agendamentoDeuCerto(nova)) {
        return `A consulta antiga CONTINUA valendo — não consegui marcar a nova. ${nova}`;
      }

      // Passo 2 — apagar a velha. É aqui que a remarcação pode parar no meio.
      const c = await SpineService.cancelSchedule(fresca, alvo.idSchedule);
      // a nova já apagou o dia dela (agendar_consulta); a vaga da antiga voltou
      if (c.ok) await apagarDoCache(fresca, alvo.quando, 'remarcar_consulta: cancelou a antiga');
      const desfecho = desfechoDaRemarcacao({
        cancelou: c.ok,
        idScheduleAntiga: alvo.idSchedule,
        quandoAntiga: alvo.quando,
        agoraNaClinica: agoraLocal(fresca),
      });
      await recorder.step({
        kind: desfecho.tipo === 'vaga_presa' ? 'ERROR' : 'TOOL_RESULT',
        title: `remarcar: ${desfecho.tipo} (antiga ${alvo.idSchedule})`,
        payload: {
          leadId: args.leadId,
          antiga: alvo.idSchedule,
          nova: `${args.data} ${args.hora}`,
          erro: c.ok ? null : c.error,
        },
      });
      AgendaReconcileService.esqueceConsulta(fresca.id, args.leadId);

      const antigaPorExtenso = porExtenso(alvo.quando);
      const novaPorExtenso = porExtenso(`${args.data}T${args.hora}`);

      if (desfecho.tipo === 'vaga_presa') {
        // A recepção é quem consegue desfazer isso na tela da franquia. A tarefa vai
        // para ela; o aviso vai para o João porque vaga presa some da vista de todo
        // mundo — ninguém procura um horário que o sistema diz estar ocupado.
        const texto = tarefaDaVagaPresa({
          slug: fresca.slug,
          antigaPorExtenso,
          novaPorExtenso,
          idSchedule: desfecho.idSchedule,
          erro: c.ok ? null : c.error ?? null,
        });
        if (kommo) {
          await kommo
            .createTask({
              leadId: args.leadId,
              text: texto,
              completeAt: Math.floor(Date.now() / 1000) + 60 * 60,
            })
            .catch((err) =>
              logger.warn({ err, leadId: args.leadId }, 'remarcar: falha ao abrir tarefa da vaga presa'),
            );
        } else if (avisoSemKommo) {
          await avisoSemKommo('vaga_presa', texto).catch(() => false);
        }
        void avisarJoao(
          `⚠️ *${fresca.name}* — vaga presa na agenda\n\n${texto}`,
          `vagapresa:${fresca.slug}:${desfecho.idSchedule}`,
          24 * 60 * 60_000,
        ).catch(() => undefined);
      }

      return recadoDaRemarcacao({ desfecho, antigaPorExtenso, novaPorExtenso, daNova: nova });
    }),
  });
}

/**
 * `sinal_pix` é INTERNO: na unidade com sinal por Pix (Sofia 2.0) o modelo manda `pix_antecipado` (o prompt da Sofia 2.0 usa esse valor) e
 * a ferramenta o traduz para `sinal_pix` — R$ 50 agora por um Pix gerado pela Sofia + o resto no dia —, que NÃO é pagamento já feito.
 */
export type FormaPagamento = 'pix_antecipado' | 'na_clinica' | 'sinal_pix';

/**
 * Porta do agendamento. Nas 60 desistências lidas em 11/09/2026 a IA marcava
 * no primeiro "ok" (00:44, sem saber se o dia servia) e a régua de Pix vinha
 * em cima de quem ia pagar na clínica. A reserva só sai com as duas respostas.
 * Remarcação não passa por aqui: o paciente já escolheu tudo isso antes.
 */
export function porQueNaoReservar(args: {
  remarcando?: boolean;
  diaConfirmado?: boolean;
  formaPagamento?: string;
  /** Unidade sem pagamento antecipado (`unidadeSemAntecipado`): só se paga na clínica, então a forma nunca é perguntada. */
  semAntecipado?: boolean;
  /** Taxa de reserva obrigatória (Boa Vista): a forma é sempre pix_antecipado; nunca perguntar nem dar o botão "Na clínica". */
  taxaObrigatoria?: boolean;
  /** Sinal por Pix (Sofia 2.0): a pergunta é "sinal de R$ 50 agora ou tudo no dia", e a resposta chega como `pix_antecipado` (= o sinal, que a ferramenta traduz para `sinal_pix`) ou `na_clinica`. */
  sinal?: SinalDaUnidade | null;
  /** Chave `pix-depois-de-marcar`: a forma de pagamento NÃO é pré-requisito (vem depois de marcar); a confirmação do dia continua. */
  pixDepois?: boolean;
}): string | null {
  if (args.remarcando) return null;
  const faltaDia = args.diaConfirmado !== true;
  const faltaPagamento =
    !args.pixDepois &&
    !args.semAntecipado &&
    !args.taxaObrigatoria &&
    args.formaPagamento !== 'pix_antecipado' &&
    args.formaPagamento !== 'na_clinica' &&
    !(args.sinal && args.formaPagamento === 'sinal_pix');
  if (!faltaDia && !faltaPagamento) return null;
  const pendencias: string[] = [];
  if (faltaDia) {
    pendencias.push(
      'confirmar com o paciente que ele CONSEGUE ir nesse dia e horário (algo como "esse dia funciona pra você, sem imprevisto?")',
    );
  }
  if (faltaPagamento) {
    pendencias.push(
      args.sinal
        ? `perguntar como ele prefere garantir a consulta: sinal de R$ ${fmtBRL(args.sinal.sinal)} agora por Pix (a consulta fica R$ ${fmtBRL(args.sinal.comSinal)}, com R$ ${fmtBRL(args.sinal.restoNoDia)} no dia) ou pagar tudo no dia (R$ ${fmtBRL(args.sinal.noDia)})`
        : 'perguntar como ele prefere pagar: Pix antecipado (valor antecipado) ou na clínica no dia',
    );
  }
  // Unidade que só recebe na clínica: sem `formaPagamento`, sem botões e sem pergunta de pagamento.
  const fecho = args.semAntecipado
    ? ' NÃO pergunte nada sobre pagamento: nesta clínica a consulta é paga no dia.'
    : args.pixDepois
      ? FECHO_RECUSA_SEM_PAGAMENTO
      : args.taxaObrigatoria
      ? ' NÃO pergunte forma de pagamento e NUNCA ofereça pagar na clínica: nesta unidade a taxa de reserva é obrigatória.'
      : args.sinal
        ? ` Se a pergunta for só a forma de pagamento, termine a mensagem com a linha [[botoes: Sinal de R$ ${fmtBRL(args.sinal.sinal)} | Pagar no dia]]. Formas: pix_antecipado (= o sinal) ou na_clinica (tudo no dia).`
        : ' Se a pergunta for só a forma de pagamento, termine a mensagem com a linha [[botoes: Pix antecipado | Na clínica]].';
  return (
    `Consulta NÃO marcada ainda. Antes de reservar falta: ${pendencias.map((p, i) => `${i + 1}) ${p}`).join('; ')}. ` +
    'Pergunte isso em UMA mensagem curta e chame agendar_consulta de novo com diaConfirmado=true' +
    (args.semAntecipado || args.taxaObrigatoria || args.pixDepois ? '.' : ' e formaPagamento preenchido.') +
    fecho
  );
}

/**
 * Unidade sem antecipado: a data da mensagem de confirmação já pronta ("Sexta-feira 06/11", sem ano), para o modelo copiar em
 * vez de calcular o dia da semana. Outras unidades: '' (a tool devolve o mesmo texto de sempre).
 */
export function linhaProntaDaData(dataISO: string, semAntecipado: boolean): string {
  const pronta = semAntecipado ? dataDaConfirmacao(dataISO) : '';
  return pronta ? ` Linha pronta da data para a confirmação (copie exatamente, sem ano): ${pronta}.` : '';
}

/**
 * O que a IA faz depois de marcar, conforme a forma de pagamento escolhida.
 *
 * A chave e o valor vêm INTERPOLADOS aqui, nunca por referência. Em 16/09/2026
 * a versão que mandava "envie a chave Pix da unidade (das Fontes Oficiais, com
 * o nome do titular) e o valor antecipado" fez a Sofia de Rio Verde escrever
 * para o Renilson, letra por letra: "a chave Pix da clínica é [chave das Fontes
 * Oficiais] ... O valor antecipado fica R$ [valor]". O modelo transcreveu a
 * instrução em vez de procurar o dado — e esta instrução chega como observação
 * de tool, o texto mais fresco do contexto, logo o mais copiável.
 *
 * Regra: instrução que aponta para outro lugar do prompt vira lacuna na
 * mensagem; instrução que já traz o dado, não. Se o dado não existe na unidade,
 * mandamos NÃO escrever nada — nunca inventar, nunca deixar colchete.
 */
export function orientacaoDePagamento(
  forma: string | undefined,
  unit?: Pick<Unit, 'pixKey' | 'pixHolder' | 'sourceProdutos' | 'systemPrompt'> & FlagsDePagamento & { slug?: string | null },
  /** A decisão de quem chama (o handler decide uma vez por turno, com a mesma unidade da porta); padrão: lê a unidade. */
  semAntecipado: boolean = unidadeSemAntecipado(unit),
  /** Sinal por Pix (Sofia 2.0): decidido uma vez por turno, como `semAntecipado`; padrão lê a unidade. */
  sinal: SinalDaUnidade | null = unit ? sinalDaUnidade(unit) : null,
  /** Chave `pix-depois-de-marcar`: a forma não foi perguntada (`forma` ausente) — a oferta do sinal vem DEPOIS de marcar. */
  pixDepois: boolean = false,
): string {
  // Unidade que só recebe no dia: qualquer forma (ou nenhuma, na remarcação) vira "paga na clínica". Nunca chave, nunca valor antecipado.
  if (semAntecipado) {
    return (
      ` ${PAGAMENTO_NO_DIA} O Pix só existe aqui como forma de pagar NA clínica, no dia: NÃO ofereça Pix para reservar a vaga, ` +
      'NÃO envie chave Pix, NÃO fale em pagar antes da consulta nem em desconto. ' +
      'Na mensagem de confirmação a forma de pagamento já vai DENTRO da linha ✨ Valor: não repita esta frase num parágrafo à parte.'
    );
  }
  // Chave `pix-depois-de-marcar`, forma não perguntada: com sinal, oferta única do sinal; sem sinal, só marca e vale pagar na clínica.
  if (pixDepois && !forma) {
    if (sinal) return orientacaoPixDepoisComSinal(sinal);
    // sem sinal: com chave Pix fixa e os dois preços, a oferta do antecipado vem depois de marcar; sem isso, só marca e vale na clínica
    const precos = unit ? precosDaConsulta(unit) : null;
    const chave = unit?.pixKey?.trim();
    return precos && chave ? orientacaoPixDepoisComChave(precos, chave, unit?.pixHolder?.trim()) : orientacaoPixDepoisSemSinal(unit?.slug);
  }
  // Sofia 2.0: nesta unidade NUNCA a chave fixa nem "a equipe envia a chave": o Pix do sinal é o link de gerar_sinal_pix.
  if (sinal) {
    if (forma === 'sinal_pix') {
      return (
        ' Ele escolheu o SINAL: chame gerar_sinal_pix AGORA, antes de escrever a confirmação, e use o link que ela devolver. ' +
        `Na confirmação diga que a consulta fica R$ ${fmtBRL(sinal.comSinal)}: R$ ${fmtBRL(sinal.sinal)} de sinal pelo Pix agora (o código do Pix copia e cola vai numa mensagem separada) + R$ ${fmtBRL(sinal.restoNoDia)} no dia. ` +
        'NUNCA envie chave Pix nem diga que a equipe envia a chave; NÃO peça comprovante. Se a ferramenta não gerar o link, siga o que ela mandar.'
      );
    }
    if (forma === 'na_clinica') {
      return (
        ` Ele escolheu PAGAR TUDO NO DIA: R$ ${fmtBRL(sinal.noDia)} na clínica. NÃO gere Pix, NÃO mencione sinal nem chave Pix, e omita da confirmação o parágrafo do Pix. ` +
        'Se ele quiser o sinal depois (consulta por R$ ' + fmtBRL(sinal.comSinal) + '), aí sim chame gerar_sinal_pix.'
      );
    }
    return '';
  }
  if (forma === 'pix_antecipado') {
    const chave = unit?.pixKey?.trim();
    const titular = unit?.pixHolder?.trim();
    const precos = unit ? precosDaConsulta(unit) : null;

    const dados: string[] = [];
    if (chave) {
      dados.push(
        `A chave Pix é ${chave} — copie caractere por caractere, sem reescrever nem formatar` +
          (titular ? `, no nome de ${titular}` : '') +
          '.',
      );
    }
    if (precos) dados.push(`O valor antecipado é R$ ${fmtBRL(precos.antecipado)}.`);

    const falta = !chave || !precos;
    return (
      ' Ele escolheu PIX ANTECIPADO: na mesma mensagem de confirmação, envie a chave Pix e o valor ' +
      'antecipado, e diga que pode pagar até a véspera — depois disso vale o valor na clínica. ' +
      'NÃO peça comprovante agora.' +
      (dados.length > 0 ? ' ' + dados.join(' ') : '') +
      ' PROIBIDO escrever colchete, chave ou lacuna do tipo "[chave]", "R$ [valor]", "XXX": ' +
      (falta
        ? `o dado que não estiver escrito nesta instrução você NÃO manda — ${fraseDaUnidade(unit?.slug, 'dado-faltando-na-instrucao')}`
        : 'use exatamente os dados escritos acima.')
    );
  }
  if (forma === 'na_clinica') {
    return (
      ' Ele escolheu PAGAR NA CLÍNICA: NÃO mencione Pix nem valor antecipado daqui em diante. ' +
      'Diga o valor na clínica só se ele perguntar.'
    );
  }
  return '';
}

/**
 * Recusas SEGUIDAS da franquia ao marcar (horário ocupado, quase sempre), por unidade e cartão, na memória do processo: a 1ª manda oferecer outro horário; a 2ª, dentro de
 * 3 h, passa a conversa. Marcar com sucesso zera. Reiniciar o servidor zera também (o pior caso é oferecer mais uma vez um horário, nunca pausar sem motivo).
 */
const JANELA_DAS_RECUSAS_MS = 3 * 60 * 60 * 1000;
const recusasDaFranquia = new Map<string, number>();
const chaveDaRecusa = (slug: string, leadId: number | string): string => `${slug}:${leadId}`;

/**
 * Anota a recusa e diz se JÁ havia outra recente (= esta é a 2ª seguida). Sem cartão (`leadId` ausente) NÃO conta: a chave seria a mesma para todos os pacientes da unidade e
 * a recusa de um passaria a conversa do próximo; sem cartão, toda recusa é tratada como a 1ª.
 */
export function registrarRecusaDaFranquia(slug: string, leadId: number | string | null | undefined, agora: number = Date.now()): boolean {
  if (leadId === null || leadId === undefined) return false;
  for (const [k, t] of recusasDaFranquia) if (agora - t >= JANELA_DAS_RECUSAS_MS) recusasDaFranquia.delete(k);
  const chave = chaveDaRecusa(slug, leadId);
  const jaHavia = recusasDaFranquia.has(chave);
  recusasDaFranquia.set(chave, agora);
  return jaHavia;
}

export function esquecerRecusasDaFranquia(slug: string, leadId: number | string | null | undefined): void {
  if (leadId === null || leadId === undefined) return;
  recusasDaFranquia.delete(chaveDaRecusa(slug, leadId));
}

export function buildAgendarConsulta({ unit, recorder, kommo, telefoneDaConversa, avisoSemKommo }: Contexto) {
  // Decidido uma vez por turno, com a unidade do contexto: descrição, esquema e porta enxergam a mesma coisa. De propósito NÃO
  // vem de `fresca`: se a porta pedisse `formaPagamento` e o esquema já não o tivesse, a recusa se repetiria até o fim do turno.
  const semAntecipado = unidadeSemAntecipado(unit);
  // Taxa de reserva obrigatória (Boa Vista): não existe "na clínica" — a forma é sempre pix_antecipado e a Sofia não pergunta.
  const taxaObrigatoria = !semAntecipado && !!unit?.spineBookingRequiresPayment;
  // Sinal por Pix (Sofia 2.0): a pergunta vira "sinal de R$ 50 agora ou tudo no dia"; decidido aqui, uma vez por turno, como as duas acima.
  const sinal = sinalDaUnidade(unit);
  // Chave `pix-depois-de-marcar`: a forma de pagamento deixa de ser pré-requisito (a confirmação do dia continua). Decidido aqui, uma vez
  // por turno, como as três acima — a descrição, o esquema e a porta enxergam a mesma coisa.
  const pixDepois = pixDepoisDeMarcar(unit, { semAntecipado, taxaObrigatoria });
  return new DynamicStructuredTool({
    name: 'agendar_consulta',
    description: pixDepois
      ? 'Marca a consulta no sistema da clínica. Só use DEPOIS de consultar_horarios, ' +
        'de o paciente escolher um horário da lista, de ele confirmar que CONSEGUE ir ' +
        'nesse dia, e com o idClient obtido em buscar_paciente. Sem diaConfirmado=true a tool recusa. ' +
        'NÃO pergunte a forma de pagamento antes de marcar: ela vem DEPOIS (a resposta desta tool diz o que fazer). ' +
        'Se a tool recusar, NÃO tente outro horário por conta própria: explique ao paciente e ofereça consultar de novo.'
      : sinal
      ? 'Marca a consulta no sistema da clínica. Só use DEPOIS de consultar_horarios, ' +
        'de o paciente escolher um horário da lista, de ele confirmar que CONSEGUE ir ' +
        `nesse dia e de escolher como garantir a consulta (sinal de R$ ${fmtBRL(sinal.sinal)} agora por Pix, ou pagar tudo no dia), ` +
        'e com o idClient obtido em buscar_paciente. Sem diaConfirmado=true e ' +
        'formaPagamento a tool recusa. Se escolheu o sinal, chame gerar_sinal_pix logo depois de marcar. ' +
        'Se a tool recusar, NÃO tente outro horário por conta própria: explique ao paciente e ofereça consultar de novo.'
      : semAntecipado
      ? 'Marca a consulta no sistema da clínica. Só use DEPOIS de consultar_horarios, ' +
        'de o paciente escolher um horário da lista, de ele confirmar que CONSEGUE ir ' +
        'nesse dia, e com o idClient obtido em buscar_paciente. Sem diaConfirmado=true ' +
        'a tool recusa. Esta clínica recebe a consulta no dia, na clínica: NÃO pergunte ' +
        'nem fale de forma de pagamento. Se a tool recusar, NÃO tente outro horário por ' +
        'conta própria: explique ao paciente e ofereça consultar de novo.'
      : taxaObrigatoria
      ? 'Marca a consulta no sistema da clínica. Só use DEPOIS de consultar_horarios, ' +
        'de o paciente escolher um horário da lista, de ele confirmar que CONSEGUE ir ' +
        'nesse dia e de o COMPROVANTE da taxa de reserva estar na conversa (a tool confere), ' +
        'e com o idClient obtido em buscar_paciente. Nesta unidade a taxa é OBRIGATÓRIA: NÃO pergunte ' +
        'forma de pagamento e NUNCA ofereça pagar na clínica. Sem diaConfirmado=true a tool recusa. ' +
        'Se a tool recusar, NÃO tente outro horário por conta própria: diga ao paciente só o que ela mandar.'
      : 'Marca a consulta no sistema da clínica. Só use DEPOIS de consultar_horarios, ' +
        'de o paciente escolher um horário da lista, de ele confirmar que CONSEGUE ir ' +
        'nesse dia e de escolher a forma de pagamento (Pix antecipado ou na clínica), ' +
        'e com o idClient obtido em buscar_paciente. Sem diaConfirmado=true e ' +
        'formaPagamento a tool recusa. Se a tool recusar, NÃO tente outro horário por ' +
        'conta própria: explique ao paciente e ofereça consultar de novo.',
    schema: z.object({
      idClient: z.number().int().positive().describe('idClient do paciente (de buscar_paciente).'),
      // `remarcando` NÃO está no schema: o modelo não pode ligá-lo (ele pula a confirmação de dia/pagamento, a recusa de
      // Boa Vista e a trava do comprovante). Só `remarcar_consulta` o passa, chamando `func` direto — o zod do
      // invoke descarta qualquer `remarcando` que o modelo escrever.
      data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Data AAAA-MM-DD.'),
      hora: z.string().regex(/^\d{2}:\d{2}$/).describe('Hora HH:mm do fuso da clínica.'),
      diaConfirmado: z
        .boolean()
        .optional()
        .describe(
          'true SOMENTE se o paciente disse, com as palavras dele, que consegue ir nesse dia e horário ' +
          '(sem viagem, trabalho ou imprevisto). Também vale: ele mesmo escreveu o dia/hora que escolheu ' +
          '("terça às 11:30"). ' +
          // Unidade sem antecipado não tem Pix para reservar: a descrição nem o cita.
          (semAntecipado
            ? ''
            : 'Comprovante do Pix NÃO vale como confirmação do dia (só onde a unidade exige a ' +
              'taxa de reserva ele libera marcar; a ferramenta decide). ') +
          '"ok" para o horário não conta.',
        ),
      // Unidade sem pagamento antecipado: o parâmetro nem existe para o modelo (o zod descarta o que ele escrever).
      ...(semAntecipado
        ? {}
        : {
            formaPagamento: z
              .enum(['pix_antecipado', 'na_clinica'])
              .optional()
              .describe(
                taxaObrigatoria
                  ? 'Nesta unidade a taxa de reserva é obrigatória: é sempre pix_antecipado (o sistema preenche). NÃO pergunte.'
                  : pixDepois
                    ? 'Deixe VAZIO. Só preencha se o paciente, POR CONTA PRÓPRIA e antes de você perguntar, disser que quer pagar antes por Pix (pix_antecipado) ou que paga no dia (na_clinica). NÃO pergunte antes de marcar.'
                  : sinal
                    ? `Como o paciente prefere garantir a consulta: pix_antecipado (= o SINAL de R$ ${fmtBRL(sinal.sinal)} agora por Pix; a consulta fica R$ ${fmtBRL(sinal.comSinal)}) ` +
                      `ou na_clinica (paga tudo no dia, R$ ${fmtBRL(sinal.noDia)}). Pergunte antes de marcar.`
                    : 'Como o paciente disse que prefere pagar: pix_antecipado (paga antes, valor antecipado) ' +
                      'ou na_clinica (paga no dia). Pergunte antes de marcar.',
              ),
          }),
      // Unidade com modelo fixo de confirmação (`units.confirmation_template`): o valor que vai na mensagem é o COMBINADO com o paciente.
      // Nas demais o parâmetro nem existe para o modelo (o zod descarta o que ele escrever) — a ferramenta fica como sempre.
      ...(modeloDaConfirmacao(unit)
        ? {
            valorCombinado: z
              .number()
              .positive()
              .optional()
              .describe(
                'Valor da avaliação combinado com o paciente NESTA conversa, em reais (ex.: 250). Tem de bater com a forma de pagamento: ' +
                  'o valor NO DIA se ele paga na clínica; o valor ANTECIPADO se escolheu Pix antecipado (ou o valor de conveniado, se for o caso). ' +
                  'Na dúvida deixe vazio (o sistema usa o valor da forma). NUNCA invente.',
              ),
          }
        : {}),
      idCategory: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Categoria do atendimento. Padrão 1 (consulta).'),
      leadId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('ID do lead no Kommo — use o leadId desta conversa.'),
      telefone: z
        .string()
        .max(30)
        .optional()
        .describe(
          'Telefone que o paciente informou, se ele disse um diferente do WhatsApp ' +
          'desta conversa. Use o MESMO que você passou em buscar_paciente ou cadastrar_paciente.',
        ),
    }),
    // `comMarcacaoEmCurso`: enquanto isto roda, a gravação avulsa de "feito por = IA" (captura de campos, em
    // paralelo) espera o desfecho — ver marcacao-da-ia-no-turno.ts.
    func: async (args: {
      idClient: number;
      remarcando?: boolean;
      data: string;
      hora: string;
      idCategory?: number;
      leadId?: number;
      telefone?: string;
      diaConfirmado?: boolean;
      formaPagamento?: FormaPagamento;
      /**
       * Só a trava do grafo escreve (`comprovante-da-taxa.ts`, Boa Vista): o comprovante de Pix da taxa foi aceito pelo código. O modelo não
       * a vê no schema e o zod descarta o que ele escrever. Muda só o texto devolvido: a chave Pix não é mais mandada a quem já pagou.
       */
      pagoPorComprovante?: boolean;
      /** Só existe em unidade com modelo fixo de confirmação: o valor combinado (conferido contra as fontes por `valorDaMarcacao`). */
      valorCombinado?: number;
    }) => comMarcacaoEmCurso(recorder.traceId, async () => {
      const feriado = feriadoNacional(args.data);
      if (feriado) {
        return `${dataPorExtenso(args.data)} é feriado nacional (${feriado}) — a clínica não abre. NÃO marque nesse dia; consulte horários em outro dia útil.`;
      }

      // Unidade sem pagamento antecipado: a forma é "na clínica", implícita — vale mesmo se o modelo mandar outra.
      // (Remarcação não passa pela porta de pagamento e não grava a escolha.)
      if (semAntecipado && !args.remarcando) args = { ...args, formaPagamento: 'na_clinica' };
      if (taxaObrigatoria && !args.remarcando) args = { ...args, formaPagamento: 'pix_antecipado' };
      // Sinal por Pix (Sofia 2.0): aqui "pix_antecipado" é o SINAL (R$ 50 agora, o resto no dia), não o Pix inteiro já pago. Por dentro vira
      // `sinal_pix`: o carimbo do cartão fica "Não" até o Asaas confirmar, a conversa guarda a escolha e a régua da chave fixa não roda.
      if (sinal && !args.remarcando && args.formaPagamento === 'pix_antecipado') args = { ...args, formaPagamento: 'sinal_pix' };
      // Chave `pix-depois-de-marcar`, forma não dita pelo paciente: SEM sinal, vale pagar na clínica e isso fica gravado (senão a régua AGENDADO
      // cobraria Pix de quem nunca escolheu). COM sinal, nada é gravado: a oferta vem depois de marcar e o Pix do sinal segue disponível.
      // Um `na_clinica` que já está na conversa é de uma marcação ANTERIOR (a conversa não guarda quando foi gravado): não vale para esta e não bloqueia a
      // oferta do sinal. A forma que conta é a DITA agora (capturada abaixo) ou, sem ela, o padrão da chave.
      const formaDitaAgora = args.formaPagamento;
      const formaNaoDita = pixDepois && !args.remarcando && !args.formaPagamento;
      // Sem sinal: COM chave Pix fixa e os dois preços, a oferta do antecipado vem depois de marcar (e o marcador da oferta é gravado, como no sinal);
      // SEM chave ou sem preços não há o que oferecer: vale na clínica, e isso fica gravado (senão a régua cobraria Pix de quem nunca escolheu).
      const ofertaDoAntecipado = !sinal && !!unit.pixKey?.trim() && !!precosDaConsulta(unit);
      if (formaNaoDita && !sinal && !ofertaDoAntecipado) args = { ...args, formaPagamento: 'na_clinica' };

      const pendencia = porQueNaoReservar({ ...args, semAntecipado, taxaObrigatoria, sinal, pixDepois });
      if (pendencia) {
        await recorder.step({
          kind: 'ERROR',
          title: semAntecipado || pixDepois
            ? 'agendar_consulta recusado — faltou confirmar o dia'
            : 'agendar_consulta recusado — faltou confirmar o dia ou a forma de pagamento',
          payload: { data: args.data, hora: args.hora, diaConfirmado: args.diaConfirmado ?? null, formaPagamento: args.formaPagamento ?? null },
        });
        return pendencia;
      }

      const fresca = (await unidadeFresca(unit.id)) ?? unit;
      // Kommo dividido (Petrópolis + Caxias): a agenda pela IA ainda não separa as unidades — não lê nem escreve.
      const contaDividida = await travaDaAgendaDaIa(fresca);
      if (contaDividida) return contaDividida;

      if (!fresca.spineEnabled || !fresca.spineToken) {
        return `Agenda não conectada. NÃO confirme nada — ${fraseDaUnidade(fresca.slug, 'agenda-nao-conectada-agendar')}`;
      }
      const travado = await travaParaIa('agendar_consulta', fresca, args.leadId, kommo, recorder);
      if (travado) return travado;

      if (fresca.spineAiPaused) {
        await recorder.step({
          kind: 'ERROR',
          title: 'agendar_consulta recusado — IA pausada pela recepção',
          payload: { ...args, motivo: fresca.spinePausedReason },
        });
        return (
          'AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que ' +
          fraseDaUnidade(fresca.slug, 'agendar-agenda-pausada') +
          'NÃO diga que está agendado.'
        );
      }

      // Unidade com taxa de reserva (Boa Vista): a IA só marca depois que o CÓDIGO aceita o comprovante da taxa (favorecido, valor, E2E,
      // data, autenticidade — lib/comprovante-pix.ts). Essa trava mora no grafo (`travarAgendamentoPorComprovante`,
      // confirmacao-so-com-crm.ts; ganchos em comprovante-da-taxa.ts), onde a conversa está à mão.

      const dono = await conferirPacienteDoLead(fresca.id, args.leadId, args.idClient);
      if (!dono.ok) {
        await recorder.step({
          kind: 'ERROR',
          title: `🛡 agendar_consulta tentou marcar para o paciente ${args.idClient} — este lead é do ${dono.idClientCerto}`,
          payload: { ...args, idClientCerto: dono.idClientCerto },
        });
        return (
          `RECUSADO: o idClient ${args.idClient} não é o paciente desta conversa. ` +
          `Use ${dono.idClientCerto}, que é o cadastro confirmado deste lead. ` +
          'NÃO diga ao paciente que houve erro — apenas refaça com o número certo.'
        );
      }

      // O cadastro lido UMA vez (o `idClient` que o modelo mandou) e o telefone do lead, que a conferência de baixo reaproveita.
      let leituraDoCadastro: Awaited<ReturnType<typeof SpineService.getClient>> | null = null;
      const lerCadastro = async () =>
        (leituraDoCadastro ??= await SpineService.getClient(fresca, args.idClient).catch((err: unknown) => ({ ok: false as const, error: String(err) })));
      const foneLead = (await telefoneDoLead(kommo, args.leadId)) ?? (telefoneDaConversa ? SpineService.normalizarWhatsapp(telefoneDaConversa) : null);
      const foneInformado = args.telefone ? SpineService.normalizarWhatsapp(args.telefone) : null;
      // O telefone do cadastro tem de ser o deste paciente (o do cartão ou o que ele informou); se não for, o cadastro é de outra pessoa.
      const aceitos = [fim8(foneLead), fim8(foneInformado)].filter((x): x is string => x !== null);
      const deOutraPessoa = (c: { whatsapp?: string | null } | null): boolean => {
        const b = fim8(c?.whatsapp);
        return !!b && aceitos.length > 0 && !aceitos.includes(b);
      };
      // Tarefa para a equipe no Kommo (uma por cartão, motivo e `chaveExtra` a cada 24 h). `false` = o aviso NÃO saiu: quem
      // responde ao paciente não pode prometer retorno da equipe. «Repetida» vale como saiu: já está na mão da equipe.
      const avisarEquipe = async (motivo: 'cadastro_duplicado' | 'agenda_sem_conferir' | 'agenda_recusada', detalhe: string, chaveExtra?: string): Promise<boolean> => {
        if (!kommo || !args.leadId) {
          // conversa do Chatwoot: o aviso vira etiqueta + nota lá (a chave extra, o horário, entra no texto)
          if (!kommo && avisoSemKommo) return avisoSemKommo(motivo, chaveExtra ? `${detalhe} (horário ${chaveExtra})` : detalhe).catch(() => false);
          logger.warn({ unit: fresca.slug, leadId: args.leadId ?? null, motivo }, 'agendar_consulta: sem cartão/Kommo para abrir a tarefa da equipe');
          return false;
        }
        const r = await abrirTarefaParaEquipe({ slug: fresca.slug, unitId: fresca.id, leadId: args.leadId, kommo, recorder, motivo, detalhe, chaveExtra });
        return r !== 'falhou';
      };

      // Quem já tem consulta de pé não ganha OUTRA, nem "esse horário acabou de ser ocupado" (o horário pode estar ocupado
      // justamente por ela). Vem ANTES da grade: Timbó, 29/10/2026 — a recepção marcou num segundo cadastro da paciente, a IA
      // tentou o mesmo horário no primeiro e ofereceu outro a quem já estava marcada.
      let semConferir = false;
      let possiveis: PossivelDuplicado[] = [];
      if (!args.remarcando) {
        const ja = await consultaAtual(fresca, args.leadId);
        if (ja) {
          return (
            `RECUSADO: este paciente já tem consulta em ${porExtenso(ja.quando)}. ` +
            'Um paciente só pode ter uma. Se ele quer OUTRO dia ou horário, chame ' +
            'remarcar_consulta; se quer desmarcar, chame cancelar_consulta. ' +
            'NÃO marque uma segunda.'
          );
        }
        const lido = await lerCadastro();
        const cadastro = lido?.ok ? lido.data?.client ?? null : null;
        if (!lido?.ok) semConferir = true; // a franquia não deixou ver o cadastro: ausência de consulta não está provada
        // Se o cadastro é de outra pessoa, a recusa de "é de outra pessoa" (abaixo) fala primeiro.
        if (cadastro && !deOutraPessoa(cadastro)) {
          // A recepção marca direto na franquia e o vínculo da Sofia não fica sabendo: `consultaAtual` (acima) só vê a
          // que ela marcou. Bebedouro, 21/10/2026: a Melissa marcou a Ignêz 22/10 09:00 às 15:07; a IA marcou outra,
          // 04/11 14h, às 15:10 — no mesmo cadastro. E o cadastro em DOBRO (Timbó, 29/10): a consulta pode estar noutro.
          const conf = await conferirConsultaDePe(fresca, {
            paciente: { idClient: args.idClient, name: cadastro.name, whatsapp: cadastro.whatsapp, schedules: cadastro.schedules },
            fones: [foneLead, foneInformado],
            agoraLocal: agoraLocal(fresca),
          });
          const naClinica = conf.consulta;
          if (naClinica?.schedule.idSchedule && naClinica.schedule.dayLocal && naClinica.schedule.timeLocal) {
            const s = naClinica.schedule;
            const quando = `${s.dayLocal}T${s.timeLocal}`;
            const noutroCadastro = naClinica.idClient !== args.idClient;
            // passa a ser a consulta do lead: o prompt mostra, e remarcar/cancelar a enxergam
            if (args.leadId) {
              await prisma.spineLeadLink
                .upsert({
                  where: { unitId_kommoLeadId: { unitId: fresca.id, kommoLeadId: args.leadId } },
                  update: { spineIdSchedule: s.idSchedule, agendadoPara: quando, spineIdClient: naClinica.idClient },
                  create: { unitId: fresca.id, kommoLeadId: args.leadId, spineIdClient: naClinica.idClient, spineIdSchedule: s.idSchedule, agendadoPara: quando },
                })
                .catch((err) => logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao vincular a consulta marcada pela clínica'));
              AgendaReconcileService.esqueceConsulta(fresca.id, args.leadId);
            }
            await recorder.step({
              kind: 'ERROR',
              title:
                `agendar_consulta recusado — já tem consulta na clínica em ${quando} (${s.statusName ?? s.idStatus})` +
                (noutroCadastro ? ` no OUTRO cadastro do paciente (idClient ${naClinica.idClient}, não o ${args.idClient})` : ''),
              payload: { ...args, idSchedule: s.idSchedule, quando, idClientDaConsulta: naClinica.idClient, cadastrosDuplicados: conf.duplicados },
            });
            const pedido = `${args.data}T${args.hora}` === quando;
            const quemDaConsultaNaClinica = s.physicalTherapist ? quemAtendeNaTool(fresca.professionalTitle, comQuemVaiSerAtendido(s.physicalTherapist)) : null;
            return (
              `RECUSADO: este paciente já tem consulta marcada na clínica em ${porExtenso(quando)}` +
              (quemDaConsultaNaClinica ? ` (${quemDaConsultaNaClinica})` : '') +
              '. Esse é o horário válido — a equipe marcou direto no sistema. NÃO marque outra e NÃO ofereça outro dia. ' +
              (pedido
                ? 'É exatamente o horário que ele pediu: está marcado. Apenas CONFIRME a ele esse dia e hora; NÃO diga que o horário foi ocupado ou que não está disponível. '
                : 'Confirme esse dia e hora com o paciente; se ele quiser mudar, chame remarcar_consulta. ') +
              (noutroCadastro
                ? `(Para a equipe, NÃO comente com o paciente: a clínica tem este paciente cadastrado em mais de um cadastro — idClient ${args.idClient} e ${naClinica.idClient} —, e a consulta está no ${naClinica.idClient}. A partir de agora use o ${naClinica.idClient}.)`
                : '')
            ).trim();
          }
          semConferir = conf.incompleta;
          // Mesmo telefone e nome só PARECIDO (mãe/filha, "Christina"/"Cristina", só o primeiro nome): talvez seja a mesma pessoa
          // em dobro, talvez não. Nada é vinculado, recusado nem usado por causa dele; a equipe é quem decide. Só vira tarefa
          // quando o outro cadastro tem consulta de pé (sem ela não há o que duplicar).
          possiveis = conf.possiveisDuplicados;
          const comConsulta = possiveis.filter((x) => x.consulta);
          if (comConsulta.length > 0) {
            await recorder.step({
              kind: 'TOOL_RESULT',
              title: `agendar_consulta: possível cadastro em dobro (idClient ${comConsulta.map((x) => x.idClient).join(', ')}) — nome parecido, não igual; nada foi vinculado`,
              payload: { idClient: args.idClient, possiveis: comConsulta.map((x) => ({ idClient: x.idClient, name: x.name, consulta: x.consulta ? `${x.consulta.schedule.dayLocal}T${x.consulta.schedule.timeLocal}` : null })) },
            });
            // Esta tarefa é de CADASTRO (quem é quem): NÃO cita o horário que o paciente pediu agora, então não sustenta a promessa
            // «a equipe confirma o horário» — essa tem a sua própria tarefa, abaixo, com o horário na chave.
            await avisarEquipe(
              'cadastro_duplicado',
              `Cadastro usado pela IA: ${args.idClient} («${cadastro.name ?? '?'}»). Outro cadastro com o mesmo telefone: ` +
                comConsulta.map((x) => `${x.idClient} («${x.name ?? '?'}», consulta${x.consultas.length > 1 ? 's' : ''} ${x.consultas.map((c) => `${c.schedule.dayLocal} ${c.schedule.timeLocal}`).join(' e ')})`).join('; '),
            );
          }
        }
      }

      const { erro, slots } = await gradeDoDia(fresca, args.data);
      if (erro) {
        return `Não consegui confirmar a agenda (${erro}). NÃO diga que está marcado.`;
      }
      const slot = slots.find((s) => s.time === args.hora);
      if (!slot) {
        return `${args.hora} não é um horário de atendimento em ${args.data}. Consulte os horários de novo e ofereça um da lista.`;
      }
      // horário de quem desmarcou, num turno com atendimento: oferecido depois da sondagem; a franquia decide abaixo
      const marcavel = slot.status === 'livre' || (slot.status === 'incerto' && (!!slot.turnoComAtendimento || ehUnidadeDemo(fresca.slug))); // demonstração: o desmarcado volta a ser marcável em qualquer turno (a franquia de mentira recusa se estiver ocupado)
      if (!marcavel) {
        // oferecido como livre e já ocupado: a busca guardada do dia ficou velha
        await apagarDoCache(fresca, args.data, `agendar_consulta: ${args.hora} ${slot.status} na grade`);
        await recorder.step({
          kind: 'ERROR',
          title: `agendar_consulta recusado — ${args.hora} está ${slot.status}`,
          payload: { ...args, motivo: slot.motivo },
        });
        // O horário pode estar ocupado pela própria consulta deste paciente: porque não deu para conferir os cadastros, ou porque
        // o ocupante é um possível cadastro dele em dobro (mesmo telefone, nome parecido). Lado seguro: não se oferece outro
        // horário com base num "ocupado" que talvez seja dele, e a equipe é avisada (tarefa) para confirmar.
        // «ocupado» também vem de consulta que ENCOSTA no horário (a franquia usa blocos de DURACAO_NA_FRANQUIA_MIN): vale a que cai a menos de uma duração
        // (com duas consultas de pé no cadastro dele, qualquer uma pode ser a do horário pedido)
        const ocupadoPorPossivel = possiveis.filter((x) =>
          x.consultas.some(
            (c) =>
              c.schedule.dayLocal === args.data &&
              !!c.schedule.timeLocal &&
              Math.abs(toMinutes(c.schedule.timeLocal) - toMinutes(args.hora)) < DURACAO_NA_FRANQUIA_MIN,
          ),
        );
        // só `ocupado` pode ser a consulta do próprio paciente; bloqueio de agenda e feriado seguem como "não disponível"
        if (slot.status === 'ocupado' && (semConferir || ocupadoPorPossivel.length > 0)) {
          const porPossivel = ocupadoPorPossivel.length > 0;
          await recorder.step({
            kind: 'ERROR',
            title: porPossivel
              ? `agendar_consulta: ${args.hora} ocupado por um possível cadastro em dobro do paciente (idClient ${ocupadoPorPossivel.map((x) => x.idClient).join(', ')}) — não ofereci outro horário`
              : `agendar_consulta: ${args.hora} ocupado e não consegui conferir os cadastros do paciente — não ofereci outro horário`,
            payload: { ...args, motivo: slot.motivo },
          });
          // A promessa "a equipe confirma" só sai se existe uma tarefa que cita ESTE horário (chave = data+hora): a de cadastro,
          // ou a de outro horário, não vale. Pedido repetido do MESMO horário é tarefa repetida e vale (já está com a equipe).
          const equipeAvisada = await avisarEquipe(
            'agenda_sem_conferir',
            `Cadastro usado pela IA: ${args.idClient}; horário pedido: ${args.data} ${args.hora}`,
            `${args.data}T${args.hora}`,
          );
          return (
            (porPossivel
              ? `${args.hora} aparece ocupado por uma consulta de outro cadastro com o MESMO telefone e nome parecido (pode ser o próprio paciente em dobro, pode ser um parente): `
              : `${args.hora} aparece ocupado, mas NÃO consegui conferir na clínica se esse horário é do próprio paciente (ele pode já estar marcado por outro cadastro): `) +
            'a consulta NÃO foi marcada. NÃO diga que o horário foi ocupado por outra pessoa, NÃO ofereça outro horário e NÃO afirme que ele está marcado. ' +
            (equipeAvisada
              ? fraseDaUnidade(unit.slug, 'agendar-equipe-avisada')
              : fraseDaUnidade(unit.slug, 'agenda-sem-conferir-sem-aviso'))
          );
        }
        return (
          `${args.hora} não está mais disponível (${slot.motivo ?? slot.status}). ` +
          'A consulta NÃO foi marcada. Peça desculpas, consulte os horários de novo e ofereça outro.'
        );
      }

      const conf = await lerCadastro();
      if (conf.ok && !conf.data?.client) {
        await recorder.step({
          kind: 'ERROR',
          title: `agendar_consulta recusado — idClient ${args.idClient} não existe`,
          payload: { ...args },
        });
        return (
          `RECUSADO: o cadastro ${args.idClient} não existe na clínica. NÃO diga que marcou. ` +
          'Use buscar_paciente com o nome completo, ou cadastrar_paciente se ele for novo.'
        );
      }
      const paciente = conf.ok ? conf.data?.client ?? null : null;
      if (paciente) {
        if (deOutraPessoa(paciente)) {
          await recorder.step({
            kind: 'ERROR',
            title: `agendar_consulta recusado — idClient ${args.idClient} é de outra pessoa`,
            payload: { ...args, cadastro: paciente.name, foneCadastro: paciente.whatsapp, foneLead, foneInformado },
          });
          return (
            `RECUSADO: o cadastro ${args.idClient} é de "${paciente.name}", e o telefone dele ` +
            'NÃO é o deste paciente. Marcar aqui poria a consulta no prontuário de outra ' +
            'pessoa. NÃO diga que marcou. Confirme o nome completo e use buscar_paciente ' +
            'de novo; se ele nunca se consultou aí, use cadastrar_paciente.'
          );
        }
      }

      const r = await SpineService.createSchedule(fresca, {
        idClient: args.idClient,
        dateAttendanceLocal: `${args.data}T${args.hora}:00`,
        idCategory: args.idCategory ?? 1,
      });

      // marcou ou a franquia recusou (horário ocupado, quase sempre): a busca guardada do dia não vale mais
      await apagarDoCache(fresca, args.data, r.ok ? 'agendar_consulta: marcou' : `agendar_consulta: a franquia recusou (${r.error})`);

      if (!r.ok) {
        await recorder.step({
          kind: 'ERROR',
          title: `agendar_consulta falhou: ${r.error}`,
          payload: { ...args, error: r.error },
        });
        // Dentro da regra do «não prometer retorno» (as 9 da Suzanne e gêmeas): a 1ª recusa seguida manda consultar de novo e oferecer OUTRO horário, sem promessa e sem pausar;
        // só a 2ª passa a conversa, e então a equipe é avisada por tarefa (como no ramo «agenda sem conferir»). Fora dela, o texto de antes e nada de tarefa nova.
        const naRegra = semPromessaDeRetorno(fresca.slug);
        // «ocupado» = recusa CERTA (a franquia não criou a consulta) POR CONFLITO DE HORÁRIO (409/422, como a franquia responde). Qualquer outro erro — timeout, queda de rede, 5xx, 408, 429
        // (a consulta pode ter sido criada antes do erro) e 4xx que não é de horário (401, 403, 400…: o problema não é o horário) — não diz «ocupado», não oferece outro horário e não conta.
        const certa = recusaCertaDaFranquia(r.error);
        const ocupado = certa && recusaDeHorarioOcupado(r.error);
        const incerta = naRegra && !certa; // rede, servidor, 408/429: a consulta pode ter sido criada
        const foraDoHorario = naRegra && certa && !ocupado; // 4xx que não é de horário (token, permissão, dado inválido): a consulta NÃO foi criada
        // quem recusou: o cartão; sem cartão (CRM sem lead), a conversa (o telefone dela). Sem nenhum dos dois, não conta (a chave seria de todos os pacientes da unidade).
        const quem = args.leadId ?? (fim8(foneInformado ?? foneLead) ? `tel:${fim8(foneInformado ?? foneLead)}` : null);
        const segundaVez = naRegra && ocupado && registrarRecusaDaFranquia(fresca.slug, quem);
        const equipeAvisada =
          segundaVez || incerta || foraDoHorario
            ? await avisarEquipe(
                'agenda_recusada',
                foraDoHorario
                  ? `a clínica recusou a marcação por um motivo que NÃO é o horário (${r.error}); a consulta NÃO foi criada. Último horário pedido: ${args.data} ${args.hora}. A IA não disse que marcou nem que estava ocupado e passou a conversa para a equipe`
                  : incerta
                  ? `a clínica NÃO confirmou a marcação (${r.error}): se o erro foi de rede ou do servidor, a consulta PODE ter sido criada. Último horário pedido: ${args.data} ${args.hora}. A IA não disse que marcou nem que estava ocupado e passou a conversa para a equipe`
                  : `a clínica recusou a marcação DUAS VEZES seguidas (${r.error}). Último horário pedido: ${args.data} ${args.hora}. A IA passou a conversa para a equipe`,
                `${args.data}T${args.hora}`,
              )
            : true;
        return (
          (incerta ? `Não consegui confirmar se a consulta das ${args.hora} foi marcada (${r.error}). ` : `Não consegui marcar às ${args.hora} (${r.error}). `) +
          textoDaRecusaDaFranquia(fresca.slug, { segundaVez, incerta, foraDoHorario, equipeAvisada })
        );
      }
      esquecerRecusasDaFranquia(fresca.slug, args.leadId ?? (fim8(foneInformado ?? foneLead) ? `tel:${fim8(foneInformado ?? foneLead)}` : null));

      let especialista: string | null = null;
      try {
        const conf = await SpineService.searchSchedules(fresca, {
          initialDate: args.data,
          endDate: args.data,
        });
        const meu = (conf.data?.schedules ?? []).find(
          (x) => x.idSchedule === r.data?.idSchedule,
        );
        // A franquia devolve "DR. FULANO"; quem atende é fisioterapeuta.
        especialista = comQuemVaiSerAtendido(meu?.physicalTherapist);
      } catch {
        especialista = null;
      }

      await recorder.step({
        kind: 'TOOL_RESULT',
        title: `Consulta marcada: ${args.data} ${args.hora} (idSchedule ${r.data?.idSchedule})`,
        payload: { ...args, idSchedule: r.data?.idSchedule, especialista },
      });

      // Aviso à RECEPÇÃO (grupo de WhatsApp da unidade) no instante em que a consulta é gravada na franquia — chave
      // aviso-clinica-agendamento (nasce desligada). Sem esperar e sem lançar: falha no WhatsApp nunca derruba o agendamento.
      if (avisoClinicaAtivo(fresca.slug)) {
        void avisarClinicaMarcou({
          unit: fresca,
          leadId: args.leadId,
          idClient: args.idClient,
          nome: paciente?.name,
          // a franquia não devolveu um nome de gente: tenta o do cartão do Kommo antes de «paciente (sem nome)»
          nomeDoCartao: kommo && args.leadId ? () => kommo.getLead(args.leadId!).then((l) => l?.name ?? null) : undefined,
          data: args.data,
          hora: args.hora,
          idCategory: args.idCategory,
          remarcando: args.remarcando,
          idSchedule: r.data?.idSchedule ?? null,
        }).catch(() => undefined);
      }

      if (args.leadId) {
        await prisma.spineLeadLink
          .upsert({
            where: { unitId_kommoLeadId: { unitId: fresca.id, kommoLeadId: args.leadId } },
            update: { spineIdSchedule: r.data?.idSchedule ?? null, agendadoPara: `${args.data}T${args.hora}`, spineIdClient: args.idClient },
            create: {
              unitId: fresca.id,
              kommoLeadId: args.leadId,
              spineIdClient: args.idClient,
              spineIdSchedule: r.data?.idSchedule ?? null,
              agendadoPara: `${args.data}T${args.hora}`,
            },
          })
          .catch((err) => logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao gravar vínculo após agendar'));
        AgendaReconcileService.esqueceConsulta(fresca.id, args.leadId);
        // Sofia 2.0: remarcar não é consulta nova — o sinal (pendente ou pago) acompanha a data nova. Só nas unidades com sinal.
        if (sinal && args.remarcando) {
          await acompanharRemarcacao(fresca, args.leadId, `${args.data}T${args.hora}`).catch((err) =>
            logger.warn({ err: String(err), leadId: args.leadId }, 'sinal-pix: não consegui mover o sinal para a consulta remarcada'),
          );
        }
      }

      if (kommo && args.leadId) {
        void (async () => {
          const esquema = await esquemaDaUnidade(unit, kommo);
          const idDe = (nome: string) => esquema.campoPorNome(nome);
          const stRetorno = esquema.statusPorNome('COMERCIAL', NOME_ST_RETORNO);

          const leadAtual = await kommo.getLead(args.leadId!).catch(() => null);
          const ehRetorno = stRetorno !== null && leadAtual?.status_id === stRetorno;
          const consultaEm = `${args.data}T${args.hora}:00`;
          const agendadoEm = Math.floor(Date.now() / 1000);

          // "¤ Pagamento antecipado" sai do sinal real (forma escolhida / pagamento comprovado),
          // não mais "Sim" fixo — 06/10/2026, lead 28088906 pagava no dia e ficou Sim.
          const idPagamento = idDe(NOME_PAGAMENTO_ANTECIPADO);
          // Chave `pix-depois-de-marcar` com sinal e a forma NÃO dita: a escolha guardada na conversa é de uma marcação ANTERIOR e não vale
          // para esta (carimbaria "¤ Pagamento antecipado" com a decisão velha); ela é limpa mais abaixo.
          const escolhaSalva = args.formaPagamento || formaNaoDita
            ? null
            : await prisma.conversation
                .findFirst({ where: { unitId: fresca.id, leadId: String(args.leadId) }, select: { pagamentoEscolhido: true } })
                .then((c) => c?.pagamentoEscolhido ?? null)
                .catch(() => null);
          const pagamento = decidirPagamentoAntecipado({
            // Unidade sem antecipado: uma escolha `pix_antecipado` gravada na conversa ANTES da correção (#166) não vale mais.
            semAntecipado,
            preservarSim: pixDepois,
            ehRetorno,
            // Chegou até aqui numa unidade com taxa de reserva = o grafo liberou pelo comprovante da taxa lido na conversa
            // (a conferência do dinheiro continua sendo da equipe, que ganha a tarefa no mesmo turno).
            pagamentoComprovado: Boolean(fresca.spineBookingRequiresPayment) && !args.remarcando,
            // Só a forma DITA agora entra como `formaPagamento`. O `na_clinica` PADRÃO da chave (unidade sem sinal) entra como `escolhaSalva`: assim
            // `preservarSim` mantém o "Sim" que a equipe pôs no cartão, em vez de carimbar "Não" por cima.
            ...formaParaOCarimbo({ pixDepois, formaDitaAgora, formaFinal: args.formaPagamento, escolhaSalva }),
            valorAtual: leadAtual ? valorDoCampo(leadAtual, idPagamento) : undefined,
          });

          // ¤ Valor da Consulta ANTES de a forma de pagamento: o modelo "consulta prepagamento" do Kommo lê este campo assim que a forma vira
          // Sim. Só unidade com preço antecipado nas fontes e com a chave `valor-consulta` ligada/seca; falhar aqui não derruba o agendamento.
          await valorDaConsultaAoAgendar({
            unit: fresca, kommo, leadId: args.leadId!, leadAtual, data: args.data, hora: args.hora, pagamento: pagamento.valor, ehRetorno, ehAvaliacao: (args.idCategory ?? 1) === 1,
          }).catch((err) => logger.warn({ err, leadId: args.leadId, unit: unit.slug }, 'valor-consulta: falhou ao agendar — a varredura da franquia tenta de novo'));

          const carimbos: Array<{ campo: string; id: number | null; fn: (id: number) => Promise<void> }> = [
            { campo: NOME_AGENDOU, id: idDe(NOME_AGENDOU), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'select', 'Sim') },
            { campo: NOME_DATA_AGENDAMENTO, id: idDe(NOME_DATA_AGENDAMENTO), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'date', agendadoEm) },
            { campo: NOME_FEITO_POR, id: idDe(NOME_FEITO_POR), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'select', 'IA') },
            { campo: NOME_DATA_CONSULTA, id: idDe(NOME_DATA_CONSULTA), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'date', consultaEm) },
            { campo: NOME_RESPONSAVEL, id: idDe(NOME_RESPONSAVEL), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'select', RESPONSAVEL_IA) },
            { campo: NOME_SITUACAO_CONSULTA, id: idDe(NOME_SITUACAO_CONSULTA), fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'select', 'Agendado') },
          ];
          const valorPagamento = pagamento.valor;
          if (valorPagamento !== null) {
            carimbos.push({ campo: NOME_PAGAMENTO_ANTECIPADO, id: idPagamento, fn: (id) => kommo.setLeadCustomFieldValue(args.leadId!, id, 'select', valorPagamento) });
          }

          const falhas: string[] = [];
          for (const c of carimbos) {
            if (c.id === null) {
              falhas.push(`${c.campo} (não existe nesta conta)`);
              logger.warn({ leadId: args.leadId, campo: c.campo, unit: unit.slug }, 'agenda: campo nao encontrado na conta');
              continue;
            }
            try {
              await c.fn(c.id);
            } catch (err) {
              falhas.push(c.campo);
              logger.warn({ err, leadId: args.leadId, campo: c.campo }, 'agenda: falha ao carimbar campo no Kommo');
            }
          }

          // Quem agenda é QUENTE (regra do João, 06/10/2026). Sem isso o campo ficava vazio,
          // o evento Lead do CAPI não saía e o alerta "Agendou sem qualificação" disparava.
          let qualificacao: Awaited<ReturnType<typeof carimbarQuenteAoAgendar>> | null = null;
          try {
            qualificacao = await carimbarQuenteAoAgendar({ unit: fresca, kommo, leadId: args.leadId!, lead: leadAtual });
            if (qualificacao.motivo) {
              falhas.push(`Qualificação (${qualificacao.motivo})`);
              logger.warn({ leadId: args.leadId, unit: unit.slug, motivo: qualificacao.motivo }, 'agenda: não deu pra marcar Quente');
            }
          } catch (err) {
            falhas.push(qualificacao?.campo ?? 'Qualificação');
            logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao marcar Qualificação = Quente');
          }

          await recorder.step({
            kind: falhas.length > 0 ? 'ERROR' : 'KOMMO_ACTION',
            title:
              falhas.length > 0
                ? `⚠️ Agendamento gravado com ${falhas.length} campo(s) em branco: ${falhas.join(', ')}`
                : `Campos de agendamento preenchidos (Agendou, Agendado em, Data da Consulta, Responsável, Situação=Agendado, Pré-pag=${pagamento.valor ?? 'mantido'}, Qualificação=Quente)`,
            payload: { leadId: args.leadId, consultaEm, agendadoEm, falhas, responsavel: RESPONSAVEL_IA, pagamento, qualificacao },
          });

          await registrarTempoAteAgendamento(fresca, kommo, args.leadId!).catch((err) =>
            logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao registrar tempo até agendamento'),
          );

          // Marca a conversa como convertida no momento em que a consulta é
          // marcada. Antes isso só acontecia quando o lead chegava em
          // "GANHO/CONCLUÍDO" — o fim do tratamento, meses depois — e o
          // resultado é que `converted_at` estava nulo em 3.869 conversas de 30
          // dias: o sistema não tinha registro de nenhuma vitória da IA.
          //
          // Sem isso, a reflexão semanal só consegue aprender com o que deu
          // errado; não há como perguntar "o que eu fiz nas conversas que
          // fecharam". `updateMany` não falha se a conversa ainda não existir.
          await prisma.conversation
            .updateMany({
              where: { unitId: fresca.id, leadId: String(args.leadId), convertedAt: null },
              data: { convertedAt: new Date() },
            })
            .catch((err) =>
              logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao marcar conversão — segue'),
            );

          // Avisa o grupo de que foi a IA que marcou. Sem esta tarefa a equipe
          // só descobria abrindo o cartão: o único alerta com a palavra
          // "AGENDADO" que chegava no grupo era o do vigia de cards ("card em
          // AGENDADO com campo vazio") — que o roteador rotulava como "consulta
          // agendada" e dizia à equipe o oposto do que tinha acontecido.
          // O texto é fixo de propósito: é ele que o roteador reconhece como
          // agendamento da IA, então não pode depender do que o LLM escrever.
          try {
            const quando = `${args.data.slice(8, 10)}/${args.data.slice(5, 7)} às ${args.hora}`;
            // 21/09/2026: vira NOTA, não tarefa. O cartão já carrega Data da Consulta e
            // "Agendamento feito por = IA"; a tarefa só duplicava informação e tampava o chat.
            await kommo.addLeadNote(
              args.leadId!,
              `🤖 CONSULTA AGENDADA PELA I.A Sofia — ${quando}` +
                `${especialista ? ` com ${especialista}` : ''}. [Contato: ${leadAtual?.name ?? 'paciente'}]`,
            );
          } catch (err) {
            logger.warn({ err, leadId: args.leadId }, 'agenda: falha ao registrar a nota do agendamento — agendamento segue valendo');
          }
        })();
      }

      // Marca o turno: depois que a confirmação em texto chegar, sai o cartão de
      // chegada (foto da fachada + endereço + mapa) numa mensagem à parte.
      marcarConsultaNoTurno(recorder.traceId);
      registrarMarcacaoDaIa(recorder.traceId);

      // A escolha de pagamento fica na conversa: a régua de Pix só sai para quem
      // escolheu Pix, e quem vai pagar na clínica nunca mais ouve falar disso.
      if (!args.remarcando && args.formaPagamento && args.leadId) {
        await prisma.conversation
          .updateMany({
            where: { unitId: fresca.id, leadId: String(args.leadId) },
            data: { pagamentoEscolhido: args.formaPagamento },
          })
          .catch(() => undefined);
      } else if (formaNaoDita && args.leadId) {
        // Chave `pix-depois-de-marcar` com sinal: marca a OFERTA (prova de que ela saiu) e troca a escolha de uma marcação ANTERIOR (`sinal_pix`,
        // `pix_antecipado` ou `na_clinica`), que não vale para esta. Aqui a forma NÃO foi dita agora, então qualquer escolha guardada é velha —
        // inclusive um `na_clinica`: se ficasse, a troca do `gerar_sinal_pix` não casaria e a pessoa sumiria da lista «agendados sem Pix» (sênior, 28/11).
        await prisma.conversation
          .updateMany({
            where: { unitId: fresca.id, leadId: String(args.leadId) },
            data: { pagamentoEscolhido: OFERTA_DO_SINAL_FEITA },
          })
          .catch(() => undefined);
      }

      // Aviso no WhatsApp do João, nas unidades da lista. Nos primeiros dias de
      // uma unidade nova, saber que ela marcou vale mais que o relatório das 20h.
      // Falha aqui NUNCA derruba o agendamento: a consulta já está na franquia.
      if (avisoLigadoPara(fresca.slug)) {
        // Fire-and-forget: o nome vem de uma busca a mais na franquia, e o
        // agendamento não pode esperar por um aviso. Se falhar, o paciente já
        // está marcado do mesmo jeito — o aviso é conveniência, não parte do fluxo.
        void (async () => {
          const det = await SpineService.getClient(fresca, args.idClient).catch(() => null);
          const nome = det?.data?.client?.name ?? null;
          await avisarJoao(
            textoDoAviso({
              unidade: fresca.name,
              paciente: nome,
              dia: dataPorExtenso(args.data),
              hora: args.hora,
              especialista,
              // Chave `pix-depois-de-marcar`: o aviso diz o que ELE escolheu, não o padrão da ferramenta ("na clínica" que ninguém escolheu).
              formaPagamento: pixDepois ? formaDitaAgora : args.formaPagamento,
              remarcando: args.remarcando,
            }),
            chaveDoAviso(fresca.slug, args.leadId, args.data, args.hora),
            // A chave já carrega lead + dia + hora, então remarcar para outro
            // horário avisa de novo. O que esta janela cala é a REPETIÇÃO do
            // mesmo agendamento — retry da tool, reprocessamento do webhook —
            // que chegava duas vezes no WhatsApp do João com debounce 0.
            6 * 60 * 60_000,
          );
        })().catch(() => undefined);
      }

      // Unidade sem antecipado: a confirmação não cita o profissional nem o ano, e a data vem pronta — o retorno não pode mandar o
      // contrário ("Atendimento com…", "este dia da semana e data" por extenso, com ano). Outras unidades: o texto de sempre.
      const quemEQuando = semAntecipado
        ? `${especialista ? ` (Profissional: ${quemAtendeNaTool(fresca.professionalTitle, especialista)} — só se o paciente perguntar; NÃO entra na confirmação.)` : ''}${linhaProntaDaData(args.data, semAntecipado)}`
        : `${atendimentoCom(fresca.professionalTitle, especialista)} Confirme ao paciente com EXATAMENTE este dia da semana e data.`;
      // Quem escolheu o sinal chama gerar_sinal_pix em seguida, sem argumentos: o cartão é este.
      if (sinal && args.formaPagamento === 'sinal_pix' && args.leadId && !args.remarcando) registrarLeadDoSinal(recorder.traceId, args.leadId);
      // Modelo fixo da unidade (confirmacao-padrao.ts): o código monta a mensagem com o que acabou de ser gravado. O retorno não pode mandar
      // o contrário (resumo, profissional, chave Pix). Unidade sem modelo: nada disto roda e o retorno é o de sempre, byte a byte.
      const mensagemPadrao = await guardarConfirmacaoPadrao(fresca, args, recorder);
      if (mensagemPadrao) return `Consulta marcada para ${dataPorExtenso(args.data)} às ${args.hora}. ${avisoDaConfirmacaoPadrao(mensagemPadrao)}`;
      return `Consulta marcada para ${dataPorExtenso(args.data)} às ${args.hora}.${quemEQuando}${args.pagoPorComprovante && !args.remarcando ? '' : orientacaoDePagamento(formaNaoDita ? undefined : args.formaPagamento, fresca, semAntecipado, sinal, formaNaoDita)}`;
    }),
  });
}

/**
 * O que a ferramenta diz ao modelo quando a unidade tem modelo fixo: a mensagem JÁ MONTADA (dia, hora e valor certos, com o modelo lido do
 * banco agora) e a ordem de copiá-la exatamente. Quem não copia é corrigido pelo grafo (`aplicarConfirmacaoNaSaida`), mas o modelo que copia
 * já entrega a mensagem completa — inclusive num turno de aviso urgente, em que o grafo não troca o texto.
 */
export function avisoDaConfirmacaoPadrao(mensagem: string): string {
  return (
    'A confirmação desta clínica tem texto FIXO. Envie ao paciente EXATAMENTE o texto entre as linhas «---», sem mudar uma letra e sem ' +
    'acrescentar nada (nenhum resumo, profissional, Pix, chave ou frase antes ou depois):\n---\n' +
    mensagem +
    '\n---'
  );
}

/**
 * O valor da avaliação que vai na confirmação padronizada: SEGUE A FORMA DE PAGAMENTO (precos-da-confirmacao.ts) — na clínica ou forma não
 * dita = o valor do dia; Pix antecipado = o valor antecipado. O `valorCombinado` do modelo só vale se bate com a forma ou é o de conveniado;
 * senão null e a linha do valor sai. `precosDaConsulta` entra só como reserva para fontes escritas de outro jeito.
 */
export function valorDaMarcacao(
  unit: Pick<Unit, 'sourceProdutos' | 'systemPrompt'> & FlagsDePagamento,
  forma: FormaPagamento | undefined,
  valorCombinado: number | undefined,
): number | null {
  const fontes = [unit.sourceProdutos, unit.systemPrompt].filter(Boolean).join('\n');
  const p = precosDaConsulta(unit);
  const noDiaDasFontes = valorDaConsultaNoDia(unit.sourceProdutos);
  return valorDaConfirmacao(fontes, forma, valorCombinado, {
    noDia: p?.noDia ?? (noDiaDasFontes ? Number(noDiaDasFontes.replace(',', '.')) : null),
    antecipado: p?.antecipado ?? null,
  });
}

/**
 * Unidade com modelo fixo e a avaliação acabou de ser MARCADA (não remarcada): monta a mensagem e a guarda para o grafo. Devolve a mensagem, ou null
 * (sem modelo, sessão, remarcação, ou montagem impossível — e a confirmação segue como sempre). Unidade com sinal/taxa nem tem modelo (`modeloDaConfirmacao`).
 * Remarcação com sucesso apaga a marcação anterior do turno (a nova consulta existe; o dia velho não pode sair).
 */
async function guardarConfirmacaoPadrao(
  unit: Unit,
  args: { data: string; hora: string; idCategory?: number; remarcando?: boolean; formaPagamento?: FormaPagamento; valorCombinado?: number },
  recorder: TraceRecorder,
): Promise<string | null> {
  // Chegou aqui = a marcação deu certo. Remarcação ou SESSÃO (idCategory ≠ 1) marcada depois da avaliação no mesmo turno: a mensagem guardada da avaliação
  // já não é tudo o que o paciente precisa ouvir (a resposta fala também da sessão) — apaga, e o modelo escreve o que ficou combinado.
  if (args.remarcando || (args.idCategory ?? 1) !== 1) esquecerConfirmacaoDoTurno(recorder.traceId);
  const modelo = modeloDaConfirmacao(unit);
  if (!modelo || args.remarcando || (args.idCategory ?? 1) !== 1) return null;
  const valorReais = valorDaMarcacao(unit, args.formaPagamento, args.valorCombinado);
  // Só promete ao modelo «copie esta mensagem» se ela existe: senão a confirmação segue como sempre (e o modelo escreve dia e hora).
  const mensagem = montarConfirmacao(modelo, { data: args.data, hora: args.hora, valorReais });
  if (!mensagem) return null;
  registrarConfirmacaoDoTurno(recorder.traceId, mensagem);
  await recorder.step({
    kind: 'THINKING',
    title: valorReais === null ? '📝 Confirmação padronizada: sem valor confiável para esta forma de pagamento — a linha do valor sai' : '📝 Confirmação padronizada da unidade montada pela ferramenta',
    payload: { data: args.data, hora: args.hora, valorReais, forma: args.formaPagamento ?? null, informado: args.valorCombinado ?? null },
  });
  return mensagem;
}

/**
 * Quem atende, na fala da ferramenta. Unidade com tratamento próprio (`units.professional_title`, Salto: «a doutora
 * especialista em coluna e nervo ciático») usa o tratamento, sem o nome da pessoa — a ferramenta não pode devolver
 * «a fisioterapeuta Fulana» e mandar copiar, contra o que o prompt pede. Sem tratamento (NULL, '' ou só espaços): o texto
 * de sempre, `especialista`, byte a byte.
 */
export function quemAtendeNaTool(professionalTitle: string | null | undefined, especialista: string | null): string | null {
  return tratamentoDeQuemAtende(professionalTitle) ?? especialista;
}

/** A frase « Atendimento com X.» do retorno do agendamento (com o espaço na frente), ou '' se não há quem citar. */
export function atendimentoCom(professionalTitle: string | null | undefined, especialista: string | null): string {
  const quem = quemAtendeNaTool(professionalTitle, especialista);
  return quem ? ` Atendimento com ${quem}.` : '';
}

export function buildAgendaTools(ctx: Contexto): DynamicStructuredTool[] {
  if (!ctx.unit.spineEnabled) return [];
  return [
    buildConsultarHorarios(ctx),
    buildBuscarPaciente(ctx),
    buildCadastrarPaciente(ctx),
    buildAgendarConsulta(ctx),
    // Sofia 2.0: só existe para a unidade com sinal por Pix; nas demais a lista é a de sempre.
    ...(sinalDaUnidade(ctx.unit) ? [buildGerarSinalPix(ctx)] : []),
    buildRemarcarConsulta(ctx),
    buildCancelarConsulta(ctx),
    buildConfirmarPresenca(ctx),
  ] as unknown as DynamicStructuredTool[];
}
