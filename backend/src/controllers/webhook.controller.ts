import { limiteDeRecursao } from '../agent/validar-antes-de-enviar.js';
import { semTravessao } from '../lib/sem-travessao.js';
import type { Request, Response } from 'express';
import { HumanMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { Conversation, Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ferramentasChamadas } from '../lib/cadastro-na-franquia.js';
import { cadastrarLeadDoTurno, estadoCadastroTodoLead, primeiroContatoRodaSemGrupo, type DecisaoDoLead, type DepsDoCadastro, type SincronizarLead } from '../lib/cadastro-todo-lead.js';
import { agendarCapturaSilenciosa } from '../lib/captura-silenciosa.js';
import { aplicarOrigemPorTexto } from '../lib/origem-texto-pronto.js';
import { aplicarEtiquetaDeInteresse, ehFalaDoPaciente } from '../lib/etiqueta-interesse.js';
import { aplicarEtiquetaDeResposta } from '../lib/etiqueta-resposta-disparo.js';
import { deixaMarcaDeCalada, marcarCartaoCalado, type PedidoDeTurno } from '../lib/atendimento-adiado.js';
import { logger } from '../lib/logger.js';
import { buildAgentGraph, buildThreadId } from '../agent/graph.js';
import { anotarConversaOficial, anotarFalhaDaConversaOficial, criarColetorDoKommo, gravarSemEsperar } from '../lib/registro-do-contexto.js';
import { comTurnoEmAndamento } from '../lib/turnos-em-andamento.js';
import { rodarTurnoDoBurst } from '../lib/turno-do-burst.js';
import { TraceRecorder, syncRecorderSequence } from '../agent/trace-recorder.js';
import { reguaQuenteEstado, subirQuemProvouDepois } from '../lib/regua-quente-leitura.js';
import { createKommoClient, isLeadPaused, temPalavra } from '../services/kommo.service.js';
import { leadPausadoPorJanela } from '../lib/pausa-lead.js';
import { MOTIVO_HANDOFF_CALADO, portaDaEquipe, travaAntesDeEnviar } from '../lib/pausa-equipe.js';
import { liberarPorCliqueNovo } from '../lib/equipe-entrou-clique.js';
import { pausouSozinhaDesde, segurarRespostaAtropelada } from '../lib/pausa-propria.js';
import { conferirNoInstanteDoEnvio, naoSegurarTurnoQueConfirmou, turnoConfirmouAlgo, turnoMudouEtapa } from '../lib/atropelada-no-envio.js';
import { avisarErroDoTurno, avisarSeguradaDoTurnoPulado, avisarSeguradaSemEntrega, comPrazo, motivoDoFimDoTurno } from '../lib/segurada-nao-some.js';
import { turnoTemPixPendente } from '../agent/sinal-pix-tool.js';
import { devoAvisar, esquecerAviso } from '../lib/paciente-insiste.js';
import { avisoRecente, marcarAviso } from '../lib/aviso-dedupe.js';
import { recusaDoFunilTratamento } from '../lib/guarda-funil-tratamento.js';
import { entraPelaMeta } from '../lib/canal-de-entrada.js';
import { guardarRespostaSegurada, idDaUltimaResposta, marcarNaoEntregue } from '../agent/entrega-falha.js';
import { tratarMensagemNaoRenderizada } from '../lib/mensagem-nao-renderizada.js';
import { explicarVazamento } from '../services/vazamento.js';
import { verificarSaida } from '../lib/verificar-saida.js';
import { detectarInjecao, explicarInjecao, avisoDeInjecao } from '../services/injecao.js';
import { mascararPii } from '../lib/pii.js';
import { checkBusinessHours } from '../agent/prompt-composer.js';
import { transcribeAudio } from '../services/transcription.service.js';
import { deveIrParaEquipe, ehFalhaEstrutural, limparFalhasDeAudio, registrarFalhaDeAudio } from '../lib/falha-de-audio.js';
import { describeImage } from '../services/vision.service.js';
import {
  INSTRUCAO_DO_EXAME,
  JANELA_DO_AVISO_MS,
  ehLeituraDeExame,
  exameDeImagemLigado,
  garantirPausaDoExame,
  grupoDoExame,
  linkDoCartao,
  mandarNoGrupo,
  marcarExameNoTurno,
  textoDaTarefa,
  textoDoGrupo,
  tirarExameDoTurno,
} from '../lib/exame-de-imagem.js';
import { marcarRecebimento } from '../agent/confirmacao-so-com-crm.js';
import { neutralizarMarcasDoSistema, resumoDaLeitura, semAReferencia } from '../lib/comprovante-pix.js';
import { descricaoComReferencia, fonteDaUrl, guardarLeitura } from '../lib/comprovante-lido.js';
import { ehTranscricaoDeComprovante } from '../lib/pagamento-antecipado.js';
import { tentarNotaDeVoz } from '../lib/resposta-em-voz.js';
import { marcarFalaTranscritaDoTurno } from '../agent/idioma-do-audio.js';
import { depsDaTravaDepoisDoAudio, enviarVozPreparada, prepararVozProtegida, textoFoiPulado } from '../lib/audio-protegido.js';
import { findUnitBySlug, ensureDefaultUnit } from '../services/units.service.js';
import { addMessage, upsertConversation } from '../services/conversations.service.js';
import { enviarPixDoSinal } from '../lib/pix-do-sinal-envio.js';
import { judgeConversation } from '../services/conversation-judge.service.js';
import { claimMessageId, TTL_REENTREGA_KOMMO_MS } from '../lib/dedup-cache.js';
import { motivoDoKommo, portaoDeEntrada } from '../lib/webhook-entrada.js';
import { rememberIncomingAudio } from '../lib/pending-audio.js';
import { devolverReplyGap, enforceReplyGap } from '../lib/reply-gate.js';
import { trackPendingReply, confirmDelivery } from '../lib/stale-reply-monitor.js';
import { comTurnoAvulso, scheduleAgentRun, temPendentes } from '../lib/agent-coalescer.js';
import { ehEncerramentoRepetido } from '../lib/encerramento.js';
import { janelaDaResposta, podeSerRespostaD1, tratarRespostaD1 } from '../lib/confirmacao-d1.js';
import { faltasLigadas } from '../lib/confirmacao-manha.js';
import { podeSerBotaoDoLembrete, tratarBotaoDoLembrete } from '../lib/resposta-ao-lembrete.js';
import { podeSerDuvidaDoLembrete, tratarDuvidaDoLembrete } from '../lib/duvida-no-lembrete.js';
import { listaDoKommo } from '../lib/kommo-webhook-lista.js';
import { eventoDeConversao } from '../lib/conversao-por-etapa.js';
import { blocoDaConversaOficial } from '../lib/conversa-oficial.js';
import { temMidiaSemArquivo } from '../lib/conversa-oficial.js';
import { audioDoTurnoFoiTranscrito, contarFalhaDoLite, esquecerFalhasDoLite, idsDeAudioNaoLido, liteAudioSemLeitura, midiaNaoLidaLigada, oQueEleEscreveu } from '../agent/midia-nao-lida.js';
import { avisarComprovanteComIaPausada, avisarComprovanteDoLiteComIaPausada, entregarAnexosDoTurno, lerAnexosDoTurno, type ComprovanteComIaPausada } from '../lib/anexos-do-turno.js';
import { clinicaJaFalouNaConversa, type MensagemOficial } from '../services/kommo-talks-normalizar.js';
import { extrairBotoes } from '../lib/botoes.js';
import { tentarBotoes } from '../lib/resposta-com-botoes.js';
import { agendaMexidaNoTurno, consultaMarcadaNoTurno, consultaMarcadaSemConsumir, enviarCartaoDeChegada } from '../lib/cartao-de-chegada.js';
import { agendarRevisaoDeSaida } from '../services/revisora-de-saida.service.js';
import { descreverPausa, emPausa } from '../lib/pausa-unidade.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { voltarDaEsperaSeRespondeu } from '../lib/parados-worker.js';
import { voltarDaEsperaNoTurno } from '../lib/voltar-da-espera-no-turno.js';
import type { GanchosDoController, ResultadoRetomada, TurnoPerdido } from '../lib/recuperar-turnos.js';
import { getPausedStagesGlobalSet } from '../services/actions.service.js';
import { scheduleLeadMemoryUpdate, carimbarContato } from '../services/lead-memory.service.js';
import { carimbarHumanoAssumiu, scheduleLeadMetrics } from '../services/lead-metrics.service.js';
import { aplicarCarimbosDeEtapa } from '../lib/carimbo-etapa.js';
import { contaDoKommo, grupoDaUnidade, sofiaPodeAtenderOCartao, unidadeDonaPeloCartaoId } from '../lib/crm-compartilhado.js';
import { automacaoLigada } from '../lib/automacoes-estado.js';
import { esquemaDaUnidade as esquemaKommoDaUnidade } from '../lib/kommo-schema.js';
import { etapaPermitida, precisaDoFunil, type FunisDaConta } from '../lib/etapa-permitida.js';
import { etapaCalada, notaSofiaCalada, REGRA_NOTA_CALADA, sofiaCaladaLiberada } from '../lib/sofia-calada.js';
import { portaPacienteEmTratamento } from '../lib/paciente-em-tratamento-porta.js';
import { portaRoboDoOutroLado } from '../lib/robo-do-outro-lado.js';
import { portaPerdidoReabre } from '../lib/perdido-reabre.js';
import { portaRodaNoTurno } from '../lib/paciente-em-tratamento.js';
import { portaClienteDoEscritorio } from '../lib/cliente-do-escritorio.js';
import { portaPilotoDeNumeros } from '../lib/ia-so-numeros-de-teste.js';
import { origemDeRedeSocial, portaDoCanal, sofiaCaladaPeloConvite, sofiaSoWhatsappEstado } from '../lib/sofia-so-whatsapp.js';
import { convidarParaWhatsapp } from '../lib/convite-whatsapp.js';
import { garantirTituloPadrao } from '../lib/titulo-padrao.js';
import { telefoneDeFamiliarNoCartao } from '../lib/telefone-de-familiar.js';
import { SpineSyncService } from '../services/spine-sync.service.js';
import { conversaLiberadaPelaEquipe, passadoPelaPonteAgora } from '../lib/ponte-passar-sofia-banco.js';
import { liberadaAgora } from '../lib/ponte-passar-sofia.js';
import { historicoDoWhatsappNaMemoria } from '../lib/historico-whatsapp.js';
import { z } from 'zod';

const attachmentSchema = z
  .object({
    type: z.string().optional(),
    link: z.string().url().optional(),
    file_name: z.string().optional(),
    name: z.string().optional(),
  })
  .partial();

const messageAddSchema = z.object({
  id: z.string().optional(),
  chat_id: z.string().optional(),
  talk_id: z.coerce.string().optional(),
  contact_id: z.coerce.string().optional(),
  text: z.string().optional(),
  element_id: z.coerce.number().optional(),
  entity_id: z.coerce.number().optional(),
  entity_type: z.string().optional(),
  type: z.string().optional(),
  origin: z.string().optional(),
  /** `text`, `voice`, `picture`… (o Kommo manda; o robô «convite ao WhatsApp» só descarta o que se diz comentário) */
  message_type: z.string().optional(),
  attachment: attachmentSchema.optional(),
  attachments: z.array(attachmentSchema).optional(),
  author: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
      type: z.string().optional(),
    })
    .partial()
    .optional(),
});

const leadStatusSchema = z.object({
  id: z.coerce.number(),
  status_id: z.coerce.number().optional(),
  old_status_id: z.coerce.number().optional(),
  pipeline_id: z.coerce.number().optional(),
});

// `listaDoKommo`: defesa barata se o parser um dia entregar a lista como objeto de índices (hoje o Express 5
// já entrega array). O limite real do webhook em lote é o de parâmetros — ver parser-webhook-kommo.ts.
export const webhookSchema = z.object({
  account: z.object({ id: z.coerce.number().optional() }).partial().optional(),
  leads: z
    .object({
      add: z.preprocess(listaDoKommo, z.array(z.object({ id: z.coerce.number() })).optional()),
      update: z.preprocess(listaDoKommo, z.array(z.object({ id: z.coerce.number() })).optional()),
      status: z.preprocess(listaDoKommo, z.array(leadStatusSchema).optional()),
    })
    .optional(),
  message: z
    .object({
      add: z.preprocess(listaDoKommo, z.array(messageAddSchema).optional()),
    })
    .optional(),
  leadId: z.coerce.number().optional(),
  text: z.string().optional(),
});

type ParsedWebhook = z.infer<typeof webhookSchema>;
type MessageEvent = z.infer<typeof messageAddSchema>;

function getIncomingMessage(parsed: ParsedWebhook): MessageEvent | null {
  const messages = parsed.message?.add ?? [];
  const incoming = messages.find(
    (m) => (m.type ?? 'incoming') === 'incoming' && (m.text || hasAudioAttachment(m) || hasImageAttachment(m)),
  );
  return incoming ?? null;
}

function getOutgoingMessages(parsed: ParsedWebhook): MessageEvent[] {
  return (parsed.message?.add ?? []).filter((m) => (m.type ?? 'incoming') === 'outgoing');
}

const AUDIO_TYPES = new Set(['voice', 'audio']);
const AUDIO_EXT_RE = /\.(ogg|opus|mp3|m4a|wav|aac)$/i;

/**
 * O que a Sofia "ouve" quando o áudio do paciente não pôde ser transcrito.
 *
 * Falha eventual (rede, áudio mudo) → pede pra repetir: é razoável, deve funcionar
 * na segunda. Falha ESTRUTURAL → não adianta pedir. Boa Vista está na API não
 * oficial do WhatsApp e o áudio nem chega num formato que a gente consiga baixar,
 * então a transcrição falha sempre; pedir pro paciente digitar, toda vez, é
 * empurrar pra ele um problema que é nosso. Nessa unidade a conversa vai pra
 * equipe, que ouve o áudio no aparelho.
 */
export function instrucaoAudioNaoTranscrito(handoff: boolean): string {
  // "chegou cortado", "veio ruim", "fale mais perto do microfone": culpa o paciente por um problema nosso
  // (Canaã, 18/10 — era falta de crédito na transcrição)
  const semCulpa =
    'PROIBIDO dizer que o áudio "chegou cortado", "veio ruim", "falhou", que ele falou em outro idioma, ' +
    'ou pedir pra falar mais perto do microfone — o problema é do nosso lado.';
  if (handoff) {
    return (
      '[o paciente mandou um áudio e agora a gente não consegue ouvir áudio. ' +
      'NÃO peça pra ele gravar de novo nem pra escrever — vai falhar de novo. Chame pausar_ia e ' +
      'responda apenas que alguém da equipe já vai ouvir o áudio e continuar por aqui. ' +
      `Não siga a conversa depois disso. ${semCulpa}]`
    );
  }
  return (
    '[o paciente mandou um áudio que você não conseguiu ouvir agora. Diga com gentileza que não ' +
    `conseguiu ouvir o áudio e peça pra ele escrever (ou mandar de novo, se preferir). ${semCulpa}]`
  );
}

/** O fato, na mensagem do modelo, quando o áudio do paciente não virou texto (não entra em `humanMessage`). */
export const AUDIO_NAO_OUVIDO = '[áudio do cliente — não deu pra ouvir]';

/** Tarefa no cartão pra alguém ouvir o áudio no aparelho — uma a cada 6 h por lead. Nunca lança. */
async function avisarEquipeDoAudio(unit: Unit, leadId: number, motivo: string): Promise<void> {
  if (!devoAvisar(`audio:${unit.id}:${leadId}`)) return;
  if (await avisoRecente(unit.id, leadId, 'audio_nao_ouvido', 6 * 60 * 60 * 1000)) return;
  try {
    const criada = await createKommoClient(unit).createTask({
      leadId,
      text: `ALERTA · ${unit.slug} · Ouvir o áudio do paciente: a IA não conseguiu transcrever (${motivo}). Responder por aqui.`,
      completeAt: Math.floor(Date.now() / 1000) + 15 * 60,
    });
    if (criada) await marcarAviso(unit.id, leadId, 'audio_nao_ouvido');
  } catch (err) {
    logger.warn({ err: String(err), leadId, unit: unit.slug }, 'áudio não ouvido e a tarefa pra equipe também falhou — segue');
  }
}

/**
 * Exame de imagem (lib/exame-de-imagem.ts): tarefa no cartão (o roteador leva ao grupo das SDRs) ou, se a unidade tem grupo
 * próprio para exames, mensagem direto nele e tarefa sem o prefixo do roteador. Um aviso por cartão a cada 30 min (rajada de
 * fotos da mesma ressonância). Se nada saiu, a vaga é devolvida para o próximo turno tentar de novo. Nunca lança.
 */
async function avisarEquipeDoExame(unit: Unit, leadId: number): Promise<boolean> {
  const chave = `exame:${unit.id}:${leadId}`;
  if (!devoAvisar(chave)) return false;
  if (await avisoRecente(unit.id, leadId, 'exame_de_imagem', JANELA_DO_AVISO_MS)) return false;
  const grupo = grupoDoExame(unit.slug);
  const grupoOk = grupo ? await mandarNoGrupo(grupo, textoDoGrupo({ unidade: unit.name, leadId, link: linkDoCartao(unit, leadId) })) : false;
  let tarefaOk = false;
  try {
    tarefaOk = Boolean(
      await createKommoClient(unit).createTask({
        leadId,
        // Grupo próprio recebeu: sem o prefixo, o roteador não repete o aviso. Sem grupo (ou ele falhou): o roteador leva.
        text: textoDaTarefa(unit.slug, !grupoOk),
        completeAt: Math.floor(Date.now() / 1000) + 15 * 60,
      }),
    );
  } catch (err) {
    logger.warn({ err: String(err), leadId, unit: unit.slug }, 'exame-de-imagem: a tarefa no cartão falhou');
  }
  if (grupoOk || tarefaOk) {
    await marcarAviso(unit.id, leadId, 'exame_de_imagem');
    return true;
  }
  esquecerAviso(chave);
  return false;
}

function hasAudioAttachment(msg: MessageEvent): boolean {
  return !!getAudioUrl(msg);
}

function getAudioUrl(msg: MessageEvent): string | null {
  const all = [
    ...(msg.attachment ? [msg.attachment] : []),
    ...(msg.attachments ?? []),
  ];
  for (const a of all) {
    if (!a.link) continue;
    const type = (a.type ?? '').toLowerCase();
    if (AUDIO_TYPES.has(type)) return a.link;
    const name = (a.file_name ?? a.name ?? a.link).toLowerCase();
    if (AUDIO_EXT_RE.test(name)) return a.link;
  }
  return null;
}

const IMAGE_TYPES = new Set(['image', 'picture', 'photo', 'sticker']);
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif|bmp|heic)$/i;
const DOCUMENT_TYPES = new Set(['file', 'document']);
const DOCUMENT_EXT_RE = /\.pdf$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|avi|3gp|mkv|webm)$/i;

function hasImageAttachment(msg: MessageEvent): boolean {
  return !!getImageUrl(msg);
}

/**
 * O anexo que a visão lê: foto, ou arquivo (PDF). Antes só foto — e o arquivo era descartado já aqui,
 * com a mensagem inteira: em Bebedouro (22/10/2026) a Marinês mandou o comprovante do Pix em PDF sete
 * vezes e a IA, que nem soube que chegou, pediu o comprovante de novo a cada uma. Foto tem preferência;
 * arquivo de áudio/vídeo fica de fora (o áudio já tem caminho próprio).
 */
export function getImageUrl(msg: MessageEvent): string | null {
  const all = [
    ...(msg.attachment ? [msg.attachment] : []),
    ...(msg.attachments ?? []),
  ];
  for (const a of all) {
    if (!a.link) continue;
    const type = (a.type ?? '').toLowerCase();
    if (IMAGE_TYPES.has(type)) return a.link;
    const name = (a.file_name ?? a.name ?? a.link).toLowerCase();
    if (IMAGE_EXT_RE.test(name)) return a.link;
  }
  for (const a of all) {
    if (!a.link) continue;
    const type = (a.type ?? '').toLowerCase();
    const name = (a.file_name ?? a.name ?? a.link).toLowerCase();
    if (AUDIO_TYPES.has(type) || AUDIO_EXT_RE.test(name) || VIDEO_EXT_RE.test(name)) continue;
    if (DOCUMENT_TYPES.has(type) || DOCUMENT_EXT_RE.test(name)) return a.link;
  }
  return null;
}

function extractLeadId(parsed: ParsedWebhook): number | null {
  if (parsed.leadId) return parsed.leadId;
  const msg = getIncomingMessage(parsed);
  if (msg?.entity_id) return msg.entity_id;
  if (msg?.element_id) return msg.element_id;
  const candidates = [
    parsed.leads?.add?.[0]?.id,
    parsed.leads?.update?.[0]?.id,
    parsed.leads?.status?.[0]?.id,
  ];
  return candidates.find((v): v is number => typeof v === 'number') ?? null;
}

interface ExtractedContext {
  humanMessage: string;
  audioUrl: string | null;
  imageUrl: string | null;
  chatId: string | null;
  talkId: string | null;
  contactId: string | null;
  contactName: string | null;
  /** Id (amojo) do paciente — destinatário da nota de voz. */
  authorId: string | null;
  /** Id numérico da conta Kommo que mandou o webhook. */
  accountId: number | null;
  /** De que canal veio a mensagem (`waba`, `com.amocrm.amocrmwa`, `instagram_business`, `facebook`…), como o Kommo informa; null = não veio. */
  origem: string | null;
  /** `message_type` da mensagem no Kommo (`text`, `voice`, `picture`…); null = não veio. */
  tipoDaMensagem: string | null;
  isChatMessage: boolean;
}

function extractContext(parsed: ParsedWebhook, leadId: number): ExtractedContext {
  const msg = getIncomingMessage(parsed);
  const accountId = parsed.account?.id ?? null;
  if (msg) {
    return {
      humanMessage: msg.text ?? '',
      audioUrl: getAudioUrl(msg),
      imageUrl: getImageUrl(msg),
      chatId: msg.chat_id ?? null,
      talkId: msg.talk_id ?? null,
      contactId: msg.contact_id ?? null,
      contactName: msg.author?.name ?? null,
      authorId: msg.author?.id ?? null,
      accountId,
      origem: msg.origin?.trim() || null,
      tipoDaMensagem: msg.message_type?.trim() || null,
      isChatMessage: true,
    };
  }
  return {
    humanMessage: parsed.text ?? `Webhook recebido para lead ${leadId}. Analise e tome a melhor ação.`,
    audioUrl: null,
    imageUrl: null,
    chatId: null,
    talkId: null,
    contactId: null,
    contactName: null,
    authorId: null,
    accountId,
    origem: null,
    tipoDaMensagem: null,
    isChatMessage: false,
  };
}

async function resolveUnit(req: Request): Promise<Unit | null> {
  const slug = req.params.unitSlug ? String(req.params.unitSlug) : '';
  if (slug) return findUnitBySlug(slug);
  return ensureDefaultUnit();
}

function detectedSchedulingIntent(messages: BaseMessage[]): boolean {
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] instanceof HumanMessage) {
      start = i;
      break;
    }
  }
  for (let i = start; i < messages.length; i++) {
    const calls = (messages[i] as { tool_calls?: Array<{ name?: string; args?: unknown }> })
      .tool_calls;
    if (!calls || calls.length === 0) continue;
    for (const call of calls) {
      const name = (call.name ?? '').toLowerCase();
      const args = JSON.stringify(call.args ?? {}).toLowerCase();
      if (/prefer|horari/.test(name)) return true;
      if (/inten/.test(name) && /agend|marc|consulta|avalia/.test(args)) return true;
    }
  }
  return false;
}

async function resolveOwnerUnitByStage(entryUnit: Unit, leadId: number): Promise<Unit> {
  if (!entryUnit.kommoSubdomain) return entryUnit;
  const account = await prisma.unit.findMany({
    where: { kommoSubdomain: entryUnit.kommoSubdomain, isActive: true },
  });
  const hasSiblingAllow = account.some(
    (u) => u.id !== entryUnit.id && (u.kommoAllowedStatusIds?.length ?? 0) > 0,
  );
  if (!hasSiblingAllow) return entryUnit;

  let sid: number | undefined;
  let pid: number | undefined;
  let kommo: ReturnType<typeof createKommoClient>;
  try {
    kommo = createKommoClient(entryUnit);
    const lead = await kommo.getLead(leadId);
    sid = lead.status_id ?? undefined;
    pid = lead.pipeline_id ?? undefined;
  } catch (err) {
    logger.warn(
      { err, leadId, unit: entryUnit.slug },
      'router: falha ao ler a etapa do lead — usando unidade de entrada',
    );
    return entryUnit;
  }
  if (!sid) return entryUnit;

  // 142/143 existem em TODO funil: o 143 do TRATAMENTO (CANCELADO) não é o PERDIDO do COMERCIAL
  // que a IA de resgate atende. Só nesse caso o esquema da conta é lido (cache de 30 min).
  let funis: FunisDaConta | null = null;
  if (account.some((u) => precisaDoFunil(u.kommoAllowedStatusIds ?? [], sid))) {
    try {
      funis = await esquemaKommoDaUnidade(entryUnit, kommo);
    } catch (err) {
      logger.warn(
        { err: String(err), leadId, unit: entryUnit.slug, statusId: sid },
        'router: não li os funis da conta — 142/143 seguem pelo id, sem olhar o funil',
      );
    }
  }
  const owner = account.find((u) => etapaPermitida(u.kommoAllowedStatusIds ?? [], sid, pid, funis));
  if (owner && owner.id !== entryUnit.id) {
    logger.info(
      { leadId, from: entryUnit.slug, to: owner.slug, statusId: sid, pipelineId: pid },
      'router: lead roteado por etapa pra IA dona',
    );
  }
  return owner ?? entryUnit;
}

function isMetaPrimary(unit: Unit): boolean {
  return entraPelaMeta(unit.slug);
}

async function detectAndHandleConversion(
  unit: Unit,
  parsed: ParsedWebhook,
): Promise<{ converted: boolean; leadId: number | null; statusId: number | null }> {
  const wonSet = new Set(unit.kommoWonStatusIds);
  if (wonSet.size === 0) return { converted: false, leadId: null, statusId: null };

  const events = parsed.leads?.status ?? [];
  if (!events.some((e) => e.status_id !== undefined && wonSet.has(e.status_id))) {
    return { converted: false, leadId: null, statusId: null };
  }
  // 142/143 se repetem em todo funil (o 142 do TRATAMENTO é a ALTA): o funil decide — ver conversao-por-etapa.ts.
  // Esquema em cache por unidade; falhou, só os ids próprios da conta contam. Kommo dividido: o esquema é o da conta
  // da dona (a irmã não tem credencial de Kommo própria); Kommo de uma unidade só: a própria, sem ir ao banco.
  const conta = await contaDoKommo(unit).catch(() => unit);
  const esquema = await (async () => esquemaKommoDaUnidade(conta, createKommoClient(conta)))().catch((err) => {
    logger.warn({ err: String(err), unit: unit.slug }, 'webhook: não li o esquema da conta — 142/143 não contam como conversão agora');
    return null;
  });
  const wonEvent = eventoDeConversao(events, wonSet, esquema ? (id) => esquema.nomeDoFunil(id) : null);
  if (!wonEvent) return { converted: false, leadId: null, statusId: null };

  const leadId = wonEvent.id;
  const statusId = wonEvent.status_id ?? null;

  // Kommo dividido (Petrópolis + Caxias, 20/10/2026): o webhook chega pela dona da conta, mas a conversão é da
  // unidade do CARTÃO («⌂ Unidade de atendimento»). Cartão sem unidade não conta para nenhuma das duas.
  // Kommo de uma unidade só: a própria, sem ler nada.
  const dona = await unidadeDonaPeloCartaoId(unit, leadId).catch(() => null);
  if (!dona) {
    logger.info(
      { unit: unit.slug, leadId, statusId },
      'webhook: conversão não registrada — Kommo dividido e o cartão não diz a unidade (ou não deu para ler)',
    );
    return { converted: false, leadId: null, statusId: null };
  }

  const conv = await prisma.conversation.upsert({
    where: { unitId_leadId: { unitId: dona.id, leadId: String(leadId) } },
    update: {
      convertedAt: { set: new Date() },
      convertedStatusId: statusId,
    },
    create: {
      unitId: dona.id,
      leadId: String(leadId),
      channel: 'kommo',
      convertedAt: new Date(),
      convertedStatusId: statusId,
    },
  });

  logger.info(
    { unitId: dona.id, leadId, statusId, conversationId: conv.id, ...(dona.id !== unit.id ? { chegouPor: unit.slug } : {}) },
    'webhook: conversão detectada',
  );

  carimbarContato(dona.id, leadId, { desfecho: 'agendou' });

  void judgeConversation({ conversationId: conv.id, unit: dona }).catch((err) => {
    logger.error({ err, conversationId: conv.id }, 'webhook: judge falhou em background');
  });

  return { converted: true, leadId, statusId };
}

/**
 * Guarda o WhatsApp do paciente na conversa, uma vez só.
 *
 * `conversations.phone` estava vazio em 100% das conversas até 01/09/2026:
 * só o Salesbot e o webhook da Meta gravavam, e o webhook do Kommo — que é o
 * caminho de TODAS as unidades Doutor Hérnia — nunca gravou. O efeito não era
 * cosmético: `cadastrar_paciente` exige telefone com DDD, então a IA pedia o
 * número ao paciente, e pedia na pior hora possível. Medido em teste: "me
 * manda o pix que eu pago agora" era respondido com "preciso confirmar seu
 * telefone com DDD", sem mandar a chave.
 *
 * Só busca quando ainda não tem número guardado, então é uma chamada por
 * conversa, não por mensagem. Falha aqui não pode derrubar o atendimento: se
 * o Kommo não responder, seguimos sem o telefone como era antes.
 */
async function guardarTelefoneDoContato(
  unit: Unit,
  conv: { id: string; phone: string | null },
  contactId: string | null,
): Promise<void> {
  if (conv.phone || !contactId) return;
  const id = Number(contactId);
  if (!Number.isFinite(id) || id <= 0) return;
  try {
    const phone = await createKommoClient(unit).getContactPhone(id);
    if (!phone) return;
    await prisma.conversation.update({ where: { id: conv.id }, data: { phone } });
    logger.debug({ unitId: unit.id, conversationId: conv.id }, 'telefone do contato guardado na conversa');
  } catch (err) {
    logger.warn({ err, unitId: unit.id, contactId }, 'não consegui ler o telefone do contato no Kommo');
  }
}

export async function handleKommoWebhook(req: Request, res: Response): Promise<void> {
  const requestStart = performance.now();

  let unit = await resolveUnit(req);
  if (!unit) {
    res.status(404).json({ ok: false, error: 'unit_not_found' });
    return;
  }

  // Prova de origem (segredo na URL + conta do Kommo + entrada manual só com chave de serviço) e limite de taxa. Chave por unidade, nasce desligada: webhook-entrada.ts
  if (!(await portaoDeEntrada(req, res, unit, 'kommo', motivoDoKommo(req, unit, 'kommo')))) return;

  const parsed = webhookSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ errors: parsed.error.flatten() }, 'webhook inválido');
    res.status(400).json({ ok: false, error: 'invalid payload' });
    return;
  }

  let humanTakeoverLeadId: number | null = null;
  const respondedLeadIds = new Set<number>();
  for (const out of getOutgoingMessages(parsed.data)) {
    if (!out.entity_id) continue;
    const wasOurReply = confirmDelivery({ unitId: unit.id, leadId: out.entity_id, text: out.text });
    logger.info(
      {
        unit: unit.slug,
        leadId: out.entity_id,
        autor: out.author?.type ?? '(sem autor)',
        autorNome: out.author?.name ?? null,
        texto: (out.text ?? '').slice(0, 120),
        vazio: !out.text,
        consideradaNossa: wasOurReply,
      },
      'sonda-sla: mensagem de saida recebida',
    );
    if (wasOurReply) continue;
    respondedLeadIds.add(out.entity_id);
    if ((out.author?.type ?? '').toLowerCase() === 'user') {
      humanTakeoverLeadId = out.entity_id;
    }
  }

  if (respondedLeadIds.size > 0) {
    await prisma.conversation
      .updateMany({
        where: {
          unitId: unit.id,
          leadId: { in: [...respondedLeadIds].map(String) },
          handoffAt: { not: null },
        },
        data: { handoffAt: null },
      })
      .catch(() => undefined);
  }

  // Conta dividida (Petrópolis + Caxias): a caixinha «Pausar IA» só se marca em cartão DESTA unidade — a fala da equipe de
  // Caxias não mexe em nada de Petrópolis (nem o contrário). Unidade comum: `pode` na hora, sem ler o cartão.
  // Cartão ilegível: marca mesmo assim (pausar uma Sofia que talvez nem fale ali é inofensivo; deixá-la falar por cima de gente não é).
  const daEstaUnidade = humanTakeoverLeadId && unit.kommoPausedFieldId ? await sofiaPodeAtenderOCartao(unit, humanTakeoverLeadId) : null;
  if (humanTakeoverLeadId && unit.kommoPausedFieldId && daEstaUnidade && (daEstaUnidade.pode || daEstaUnidade.tipo === 'ilegivel')) {
    try {
      const kommo = createKommoClient(unit);
      if (!(await kommo.isLeadFieldChecked(humanTakeoverLeadId, unit.kommoPausedFieldId))) {
        await kommo.setLeadFieldFlag(humanTakeoverLeadId, unit.kommoPausedFieldId, true);
        logger.info(
          { leadId: humanTakeoverLeadId, unit: unit.slug },
          'IA auto-pausada: atendente humano assumiu a conversa',
        );
        // Bloco DIGITAL: a SDR respondeu pelo Kommo → assumido por humano = Sim, status = Respondendo.
        void carimbarHumanoAssumiu(unit, kommo, humanTakeoverLeadId);
      }
    } catch (err) {
      logger.warn(
        { err, leadId: humanTakeoverLeadId, unit: unit.slug },
        'falha ao auto-pausar por takeover humano — seguindo',
      );
    }
  }

  // Mudança de etapa (webhook `status_lead`): Início/Fim do tratamento e Status da
  // conversa = Encerrada, nas unidades liberadas em CARIMBO_ETAPA_SLUGS. Fora do
  // caminho da resposta: falha aqui não atrasa nem derruba o atendimento.
  const eventosDeEtapa = parsed.data.leads?.status ?? [];
  if (eventosDeEtapa.length > 0) {
    const unidade = unit;
    void aplicarCarimbosDeEtapa(unidade, eventosDeEtapa).catch((err) =>
      logger.warn({ err: String(err), unit: unidade.slug }, 'carimbo-etapa: falha inesperada (ignorada)'),
    );
  }

  const conversion = await detectAndHandleConversion(unit, parsed.data);
  const onlyStatusEvent =
    !parsed.data.message?.add?.length &&
    !parsed.data.text &&
    (parsed.data.leads?.status?.length ?? 0) > 0 &&
    !parsed.data.leads?.add?.length;
  if (conversion.converted && onlyStatusEvent) {
    res.status(200).json({
      ok: true,
      converted: true,
      leadId: conversion.leadId,
      statusId: conversion.statusId,
      unit: unit.slug,
    });
    return;
  }

  if (isMetaPrimary(unit)) {
    logger.debug(
      { unit: unit.slug },
      'kommo webhook: Meta é canal primário, ignorando gatilho do agente',
    );
    res.status(200).json({
      ok: true,
      skipped: 'meta_is_primary',
      converted: conversion.converted,
      unit: unit.slug,
    });
    return;
  }

  if (unit.kommoWidgetReplyEnabled) {
    // O widget_request não carrega anexo — quando o paciente manda áudio, o
    // `{{message_text}}` chega vazio e o link do arquivo só existe AQUI. Guarda
    // pro /widget buscar daqui a pouco (ver lib/pending-audio).
    const msgEntrando = getIncomingMessage(parsed.data);
    const audioEntrando = msgEntrando ? getAudioUrl(msgEntrando) : null;
    if (audioEntrando && msgEntrando?.entity_id) {
      rememberIncomingAudio(unit.id, msgEntrando.entity_id, audioEntrando);
      logger.info(
        { unit: unit.slug, leadId: msgEntrando.entity_id },
        'kommo webhook: áudio de entrada guardado pro modo widget',
      );
    }

    // O Kommo só tem gatilho de "chat iniciado", que não dispara da 2ª mensagem
    // em diante — por isso a IA respondia uma vez e emudecia. Aqui a gente
    // mesmo lança o bot do widget a cada mensagem recebida.
    const widgetBotId = unit.kommoWidgetSalesbotId;
    if (widgetBotId && msgEntrando?.entity_id) {
      const unidade = unit;
      const leadDoBot = msgEntrando.entity_id;
      const chaveDedup = msgEntrando.id ?? `${leadDoBot}:${msgEntrando.text ?? ''}`;
      // Com o id da mensagem, o prazo cobre os reenvios do Kommo; sem ele a chave é o texto, e
      // 2 h calaria o paciente que repete "ok" — fica nos 10 min de sempre.
      if (await claimMessageId('widget-run', chaveDedup, msgEntrando.id ? TTL_REENTREGA_KOMMO_MS : undefined)) {
        // Tem que ser pelo CONTATO. Com `leads` o Kommo roda o bot como
        // marketingbot, sem conversa — o `show` é aceito e jogado fora.
        const doWebhook = Number(msgEntrando.contact_id);
        void (async () => {
          const kommo = createKommoClient(unidade);
          const contatoId =
            Number.isFinite(doWebhook) && doWebhook > 0
              ? doWebhook
              : await kommo.getFirstContactId(leadDoBot);
          if (!contatoId) {
            logger.warn(
              { unit: unidade.slug, leadId: leadDoBot },
              'widget: lead sem contato — não dá pra lançar o bot em contexto de chat',
            );
            return;
          }
          await kommo.runBot(widgetBotId, contatoId, 'contacts');
        })().catch((err) => {
          logger.warn(
            { err, unit: unidade.slug, leadId: leadDoBot, botId: widgetBotId },
            'widget: falha ao lançar o Salesbot por API',
          );
        });
      }
    }
    logger.debug(
      { unit: unit.slug },
      'kommo webhook: modo widget ligado, ignorando gatilho do agente (entrega via /widget)',
    );
    res.status(200).json({
      ok: true,
      skipped: 'widget_mode',
      converted: conversion.converted,
      unit: unit.slug,
    });
    return;
  }

  const incomingMsg = getIncomingMessage(parsed.data);
  const hasIncomingMessage = !!incomingMsg;
  const hasManualTestInput = !!parsed.data.leadId && !!parsed.data.text;

  // 2 h e não 10 min: cobre os reenvios do Kommo (5 + 15 + 15 + 60 min) — ver TTL_REENTREGA_KOMMO_MS.
  if (incomingMsg?.id && !(await claimMessageId('kommo', incomingMsg.id, TTL_REENTREGA_KOMMO_MS))) {
    logger.info(
      { unit: unit.slug, msgId: incomingMsg.id },
      'kommo webhook duplicado (retry) — ignorando',
    );
    res.status(200).json({ ok: true, skipped: 'duplicate_message_id', unit: unit.slug });
    return;
  }

  if (!hasIncomingMessage && !hasManualTestInput) {
    logger.debug(
      { unit: unit.slug, hasLeadsUpdate: !!parsed.data.leads?.update?.length },
      'kommo webhook: nenhuma mensagem entrante, pulando agente (provável eco da própria mutação)',
    );
    res.status(200).json({
      ok: true,
      skipped: 'no_incoming_message',
      converted: conversion.converted,
      unit: unit.slug,
    });
    return;
  }

  const leadId = extractLeadId(parsed.data);
  if (!leadId) {
    logger.warn({ body: req.body }, 'webhook sem leadId');
    res.status(400).json({ ok: false, error: 'leadId not found in payload' });
    return;
  }

  unit = await resolveOwnerUnitByStage(unit, leadId);

  // Conta do Kommo dividida entre duas unidades (Petrópolis + Caxias, decisão do João de 03/11/2026): a Sofia desta unidade só
  // lê, grava e responde cartão que o «⌂ Unidade de atendimento» diz que é DESTA unidade. Cartão da irmã, sem unidade, com valor
  // que ninguém usa ou ilegível fica com a equipe — sem trace, sem conversa, sem mensagem guardada, sem renomear, sem mover
  // etapa, sem gastar áudio/imagem. É o primeiro passo da MENSAGEM do paciente (depois do dedupe do id, dos carimbos de etapa e
  // da conversão, que já são por unidade do cartão). Não cobre o modo widget nem o Meta primário (retornam acima; Petrópolis não os usa).
  // Unidade que não divide Kommo: não lê nada (crm-compartilhado.ts).
  const permissao = await sofiaPodeAtenderOCartao(unit, leadId);
  if (!permissao.pode) {
    logger.info({ leadId, unit: unit.slug, tipo: permissao.tipo, motivo: permissao.motivo }, 'webhook: cartão não é desta unidade — a Sofia não lê nem responde (conta dividida)');
    // Sem unidade (ou cartão ilegível) o cartão AINDA pode vir a ser desta unidade (o robô unidade-por-canal marca em minutos, a SDR
    // a qualquer hora). Só uma MARCA no cartão — nada da conversa é guardado: quando a unidade chegar, a varredura do robô lê a
    // conversa oficial e atende quem ficou esperando (lib/atendimento-adiado.ts). Cartão de Caxias e valor desconhecido não deixam marca.
    // (A reivindicação do id da mensagem não é devolvida: o 200 abaixo já impede o reenvio do Kommo, e uma segunda entrada da mesma
    // mensagem depois da retomada responderia em dobro.)
    if (deixaMarcaDeCalada(permissao.tipo)) await marcarCartaoCalado(unit.id, leadId);
    res.status(200).json({ ok: true, skipped: 'conta_dividida_outra_unidade', motivo: permissao.motivo, unit: unit.slug });
    return;
  }

  const ctx = extractContext(parsed.data, leadId);

  const trace = await prisma.executionTrace.create({
    data: {
      unitId: unit.id,
      threadId: buildThreadId(unit.slug, leadId),
      leadId: String(leadId),
      channel: ctx.isChatMessage ? 'kommo_chat' : 'kommo',
      input: req.body as object,
      status: 'RUNNING',
    },
  });

  const recorder = new TraceRecorder(trace.id, unit.id);
  await recorder.step({
    kind: 'WEBHOOK_RECEIVED',
    title: ctx.isChatMessage
      ? `Mensagem de ${ctx.contactName ?? 'paciente'} (Lead ${leadId}): "${ctx.humanMessage.slice(0, 80)}"`
      : `Payload recebido do Kommo (Lead ID ${leadId})`,
    payload: req.body as object,
  });

  if (ctx.isChatMessage) {
    const conv = await upsertConversation({
      unitId: unit.id,
      leadId: String(leadId),
      contactName: ctx.contactName,
      channel: 'kommo_chat',
    });
    await guardarTelefoneDoContato(unit, conv, ctx.contactId);
    // lead sem nome ganha "Lead dd/mm/aaaa" na 1ª mensagem (unidades em TITULO_PADRAO_SLUGS); nunca segura a resposta
    void garantirTituloPadrao(unit, createKommoClient(unit), leadId).catch((err) =>
      logger.warn({ err: String(err), traceId: trace.id, leadId, unit: unit.slug }, 'titulo-padrao: falha ao renomear o lead'),
    );
    await addMessage({
      conversationId: conv.id,
      traceId: trace.id,
      role: 'user',
      content: ctx.humanMessage,
      // authorId/accountId ficam aqui para os envios proativos (confirmação de véspera)
      // conseguirem usar o chat com botões, que exige os ids do amojo.
      meta: { chatId: ctx.chatId, talkId: ctx.talkId, contactId: ctx.contactId, authorId: ctx.authorId, accountId: ctx.accountId },
    });
    // Etiqueta de interesse em outra unidade (chave `etiqueta-interesse`, lib/etiqueta-interesse.ts). Fica AQUI, e não no `processAgent`: só a
    // mensagem recebida do paciente conta, nunca texto do painel ou da Ponte. Nunca lança e nunca segura a resposta; `comTurnoEmAndamento` faz o
    // desligamento do deploy esperar (o id da mensagem já foi reservado: ninguém refaria).
    if (ehFalaDoPaciente(incomingMsg)) void comTurnoEmAndamento(() => aplicarEtiquetaDeInteresse({ unit, leadId, texto: ctx.humanMessage }));
    // Etiqueta da resposta a um disparo («Respondeu disparo» no botão, «Número errado» na mensagem automática de empresa; chave `etiqueta-resposta-disparo`).
    // Mesmo lugar e mesmo cuidado da de interesse: só fala do paciente, nunca lança, nunca segura a resposta.
    if (ehFalaDoPaciente(incomingMsg)) void comTurnoEmAndamento(() => aplicarEtiquetaDeResposta({ unit, leadId, texto: ctx.humanMessage }));
    // "esse é o número dele": o celular do paciente vira contato deste cartão (TELEFONE_FAMILIAR_SLUGS); nunca segura a resposta
    void telefoneDeFamiliarNoCartao(unit, { kommo: createKommoClient(unit), leadId, conversationId: conv.id, remetente: ctx.contactName }).catch((err) =>
      logger.warn({ err: String(err), traceId: trace.id, leadId, unit: unit.slug }, 'telefone-de-familiar: falha (ignorada)'),
    );

    // Resposta à confirmação de véspera ("1" confirmo · "2" remarcar) é tratada
    // em código: a IA não enxerga a consulta que a SDR marcou e respondia
    // "não encontrei consulta" para quem só queria confirmar presença.
    //
    // O Kommo dá 2 s para o webhook responder e REENVIA quem passa disso (5 min, +15, +15, +1 h).
    // O tratamento da véspera consulta a franquia e faz 3–4 chamadas ao Kommo antes de terminar,
    // então o 200 sai ANTES dele — o mesmo padrão do caminho da IA, que responde e segue
    // processando. Foi a reentrega do "1" que fez a Sofia mandar "Não entendi…" 23 min depois
    // (Açailândia, 06/10/2026).
    if (podeSerRespostaD1(conv, ctx.humanMessage, undefined, janelaDaResposta(unit.slug), faltasLigadas(unit.slug)) || podeSerBotaoDoLembrete(unit.slug, ctx.humanMessage) || podeSerDuvidaDoLembrete(unit.slug, ctx.humanMessage)) {
      res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug });
    }
    const respostaD1 = await tratarRespostaD1({
      unit,
      leadId,
      texto: ctx.humanMessage,
      conv,
      kommo: createKommoClient(unit),
      traceId: trace.id,
    }).catch((err) => {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'confirmação D-1: falha ao tratar resposta (segue para a IA)');
      return null;
    });
    // Toque em "Confirmar presença" / "Preciso remarcar" de um lembrete do ROBÔ DO KOMMO (véspera ou dia
    // da consulta, véspera ou dia da sessão) — chaves confirmacao-d1 e confirmar-sessao. Mesmo caminho da
    // véspera do servidor acima: responde em código e confirma na franquia. null = segue para a Sofia.
    const lembrete = respostaD1
      ? null
      : await tratarBotaoDoLembrete({
          unit,
          leadId,
          texto: ctx.humanMessage,
          conv,
          kommo: createKommoClient(unit),
        }).catch((err) => {
          logger.warn({ err: String(err), unit: unit.slug, leadId }, 'lembrete: falha ao tratar o toque (segue para a Sofia)');
          return null;
        });
    if (lembrete) {
      const oQue = lembrete.tipo === 'sessao' ? 'da sessão' : lembrete.tipo === 'consulta' ? 'da consulta' : '(agendamento incerto)';
      await recorder.step({
        kind: 'COMPLETED',
        title:
          lembrete.resposta === 'repetida'
            ? `Mesmo toque no lembrete ${oQue}, já tratado — respondido "já está", sem refazer, sem IA`
            : lembrete.tipo === 'incerto'
              ? `Toque no lembrete sem agendamento certo (${lembrete.motivo ?? '?'}) — respondido e tarefa para a equipe, nada na franquia, sem IA`
              : lembrete.resposta === 'confirmou'
                ? `Paciente tocou "Confirmar presença" no lembrete ${oQue} — respondido em código, sem IA (franquia: ${lembrete.franquia ?? '—'})`
                : `Paciente pediu para remarcar pelo lembrete ${oQue} — tarefa para a equipe, sem IA`,
        payload: { mensagem: ctx.humanMessage.slice(0, 80), tipo: lembrete.tipo, idSchedule: lembrete.idSchedule, franquia: lembrete.franquia, motivo: lembrete.motivo ?? null },
      });
      await recorder.finalize({
        status: 'SUCCESS',
        latencyMs: Date.now() - trace.createdAt.getTime(),
        iaDecision: `__lembrete_${lembrete.tipo}_${lembrete.resposta}__`,
      });
      logger.info({ unit: unit.slug, leadId, traceId: trace.id, lembrete }, 'agente pulado (resposta ao lembrete do Kommo)');
      if (!res.headersSent) res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug, skipped: 'lembrete_kommo' });
      return;
    }
    // `remarcar_sofia` (chave remarcar-oferta ligada): o pedido de remarcar segue para a Sofia, que oferece 2 horários reais.
    if (respostaD1 && respostaD1 !== 'remarcar_sofia') {
      await recorder.step({
        kind: 'COMPLETED',
        title:
          respostaD1 === 'confirmou'
            ? 'Paciente confirmou a consulta de amanhã — respondido em código, sem IA'
            : respostaD1 === 'repetida'
              ? 'Repetição exata da resposta à confirmação já tratada (provável reenvio do Kommo) — sem IA'
              : 'Paciente pediu para remarcar — tarefa aberta para a equipe, sem IA',
        payload: { mensagem: ctx.humanMessage.slice(0, 80) },
      });
      await recorder.finalize({
        status: 'SUCCESS',
        latencyMs: Date.now() - trace.createdAt.getTime(),
        iaDecision: `__confirmacao_d1_${respostaD1}__`,
      });
      logger.info({ unit: unit.slug, leadId, traceId: trace.id, respostaD1 }, 'agente pulado (confirmação D-1)');
      if (!res.headersSent) res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug, skipped: 'confirmacao_d1' });
      return;
    }

    // Toque em "Tenho uma dúvida" no lembrete do ROBÔ DO KOMMO: a conversa vai para a secretária na hora, calado — a Sofia não gera
    // resposta (chave duvida-no-lembrete; em "só no papel" decide e registra, e a mensagem segue para ela). null = segue para a Sofia.
    const duvida = await tratarDuvidaDoLembrete({
      unit,
      leadId,
      texto: ctx.humanMessage,
      conv,
      kommo: createKommoClient(unit),
    }).catch((err) => {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'dúvida no lembrete: falha ao tratar o toque (segue para a Sofia)');
      return null;
    });
    if (duvida) {
      await recorder.step({
        kind: 'COMPLETED',
        title: `Paciente tocou "Tenho uma dúvida" no lembrete — a Sofia não respondeu: "Pausar IA" marcado${duvida.tarefa ? ' e tarefa para a equipe' : ' (a tarefa falhou)'}, o paciente não foi avisado`,
        payload: { mensagem: ctx.humanMessage.slice(0, 80), pausa: duvida.pausa, tarefa: duvida.tarefa },
      });
      await recorder.finalize({
        status: 'SUCCESS',
        latencyMs: Date.now() - trace.createdAt.getTime(),
        iaDecision: '__duvida_lembrete_equipe__',
      });
      logger.info({ unit: unit.slug, leadId, traceId: trace.id, duvida }, 'agente pulado (dúvida no lembrete do Kommo → equipe)');
      if (!res.headersSent) res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug, skipped: 'duvida_lembrete_kommo' });
      return;
    }

    // "Ok obrigado" → despedida. "🙏" logo depois → silêncio. Sem isto cada
    // agradecimento virava mais uma despedida (Carlos, Parauapebas, 04/09/2026).
    const anteriores = await prisma.message.findMany({
      where: { conversationId: conv.id, traceId: { not: trace.id } },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { role: true, content: true, createdAt: true },
    });
    if (ehEncerramentoRepetido(ctx.humanMessage, anteriores)) {
      await recorder.step({
        kind: 'COMPLETED',
        title: 'Encerramento repetido — sem resposta, para não repetir a despedida',
        payload: { mensagem: ctx.humanMessage.slice(0, 80) },
      });
      await recorder.finalize({
        status: 'SUCCESS',
        latencyMs: Date.now() - trace.createdAt.getTime(),
        iaDecision: '__encerramento_repetido__',
      });
      logger.info({ unit: unit.slug, leadId, traceId: trace.id }, 'agente pulado (encerramento repetido)');
      if (!res.headersSent) res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug, skipped: 'encerramento_repetido' });
      return;
    }
  }

  // Pode já ter saído acima (resposta à véspera que, no fim, não era — segue para a IA).
  if (!res.headersSent) res.status(200).json({ ok: true, traceId: trace.id, unit: unit.slug });

  // ROBÔ «CONVITE AO WHATSAPP» (chave `convite-whatsapp`, lib/convite-whatsapp.ts): lead que escreve no Instagram/Facebook recebe UM convite para o
  // WhatsApp da clínica (não é a Sofia). Por mensagem, fora do coalescer e sem ninguém esperar: nunca lança. Chave desligada: nada é lido.
  if (ctx.isChatMessage) {
    void convidarParaWhatsapp({
      unit,
      leadId,
      origem: ctx.origem,
      tipoDaMensagem: ctx.tipoDaMensagem,
      isChatMessage: ctx.isChatMessage,
      chatId: ctx.chatId,
      talkId: ctx.talkId,
      contactId: ctx.contactId,
    }).catch((err) => logger.warn({ err: String(err), unit: unit.slug, leadId }, 'convite-whatsapp: falha inesperada (ignorada)'));
  }

  const status = scheduleAgentRun({
    unitSlug: unit.slug,
    leadId,
    traceId: trace.id,
    humanMessage: ctx.humanMessage,
    audioUrl: ctx.audioUrl,
    imageUrl: ctx.imageUrl,
    run: execucaoDoTurno(unit, leadId, ctx, requestStart),
  });

  if (status === 'joined') {
    logger.info(
      { leadId, traceId: trace.id, unit: unit.slug },
      'webhook: mensagem anexada a burst em curso',
    );
  } else if (status === 'rejected') {
    // Burst cheio: turno avulso, mas contado como "em voo" para o desligamento esperar por ele.
    void comTurnoAvulso(trace.id, () => processAgent({
      unit,
      leadId,
      traceId: trace.id,
      humanMessage: ctx.humanMessage,
      audioUrl: ctx.audioUrl,
      imageUrl: ctx.imageUrl,
      chatId: ctx.chatId,
      talkId: ctx.talkId,
      contactId: ctx.contactId,
      authorId: ctx.authorId,
      accountId: ctx.accountId,
      origem: ctx.origem,
      isChatMessage: ctx.isChatMessage,
      requestStart,
    })).catch((err) => {
      logger.error({ err, traceId: trace.id }, 'erro fatal no background do agente (fallback)');
    });
  }
}

/** O que o coalescer roda quando a janela fecha: junta o burst num turno só (ver lib/turno-do-burst.ts). */
function execucaoDoTurno(
  unit: Unit,
  leadId: number,
  ctx: ExtractedContext,
  requestStart: number,
  retomada = false,
  processar: typeof processAgent = processAgent,
) {
  return (combinedMessage: string, audioUrls: string[], imageUrls: string[], traceIds: string[]): Promise<void> =>
    rodarTurnoDoBurst(traceIds, (ownerTraceId) =>
      processar({
        unit,
        leadId,
        traceId: ownerTraceId,
        humanMessage: combinedMessage,
        audioUrl: audioUrls[0] ?? null,
        audioUrls,
        imageUrl: imageUrls[0] ?? null,
        imageUrls,
        chatId: ctx.chatId,
        talkId: ctx.talkId,
        contactId: ctx.contactId,
        authorId: ctx.authorId,
        accountId: ctx.accountId,
        origem: ctx.origem,
        isChatMessage: ctx.isChatMessage,
        requestStart,
        burstSize: traceIds.length,
        retomada,
      }),
    );
}

/** O que `retomarTurnoPerdido` lê e escreve fora da lógica de decisão (trocável no teste). */
export interface DepsRetomada {
  conversa(unitId: string, leadId: string): Promise<Conversation | null>;
  /** Só o que veio ANTES do pedido: o histórico de agora já tem a mensagem seguinte do paciente e a resposta da IA. */
  anteriores(conversationId: string, t: TurnoPerdido): Promise<Array<{ role: string; content: string; createdAt: Date }>>;
  registrar(t: TurnoPerdido, unit: Unit, leadId: number): Promise<void>;
  agendar: typeof scheduleAgentRun;
  processar: typeof processAgent;
}

const DEPS_RETOMADA_PADRAO: DepsRetomada = {
  conversa: (unitId, leadId) => prisma.conversation.findUnique({ where: { unitId_leadId: { unitId, leadId } } }),
  anteriores: (conversationId, t) =>
    prisma.message.findMany({
      where: { conversationId, traceId: { not: t.traceId }, createdAt: { lt: t.criadoEm } },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { role: true, content: true, createdAt: true },
    }),
  async registrar(t, unit, leadId) {
    const recorder = new TraceRecorder(t.traceId, unit.id);
    await syncRecorderSequence(recorder, t.traceId);
    await recorder.step({
      kind: 'THINKING',
      title: '♻ Retomado após reinício do serviço: o turno anterior morreu no deploy; esta mensagem volta para a IA (uma vez só)',
      payload: { leadId, recuperadoNoStart: true },
    });
  },
  agendar: scheduleAgentRun,
  processar: processAgent,
};

/**
 * Recuperação no start (ver lib/recuperar-turnos.ts): refaz o pedido de um trace que o deploy matou no meio, DEPOIS de
 * o orquestrador ter conferido que ninguém respondeu, que nada pausa e que o turno morto não passou do webhook.
 * `unit` é a unidade DONA do cartão agora, não a gravada no trace. Reconstrói a mensagem a partir do webhook gravado
 * e a devolve ao coalescer, marcada como retomada (não mexe na etapa). NÃO repete o que o webhook faz antes da IA.
 */
export async function retomarTurnoPerdido(t: TurnoPerdido, unit: Unit, deps: DepsRetomada = DEPS_RETOMADA_PADRAO): Promise<ResultadoRetomada> {
  if (!unit.isActive) return 'descartado:unidade_inativa';
  const leadId = Number(t.leadId);
  if (!Number.isFinite(leadId) || leadId <= 0) return 'descartado:lead_invalido';

  // Só pedido que veio do webhook do Kommo com mensagem de paciente volta para a IA. O do widget entrega por outro
  // caminho (a resposta volta pelo `return_url` da sessão do bot, que morreu junto com o processo) e qualquer outro
  // formato é desconhecido: nos dois o paciente pode estar esperando, então a recepção fica sabendo. NUNCA descartar sem
  // tarefa — o trace fecharia FAILED e não sobraria rastro nenhum de um paciente sem resposta.
  const ctx = contextoDoPedidoGravado(t);
  if (!ctx) return pedidoDoWidget(t.input) ? 'tarefa:pedido_via_widget' : 'tarefa:pedido_nao_reconhecido';

  const conv = await deps.conversa(unit.id, String(leadId));
  // Resposta à confirmação de véspera e toque no botão do lembrete têm tratador em código no webhook (idempotente). Aqui
  // não os rodo de novo: "sim"/"1" pode ser resposta a um lembrete OU conversa solta, e quem decide é a recepção.
  if (conv && (podeSerRespostaD1(conv, ctx.humanMessage, t.criadoEm, janelaDaResposta(unit.slug), faltasLigadas(unit.slug)) || podeSerBotaoDoLembrete(unit.slug, ctx.humanMessage))) {
    return 'tarefa:pode_ser_resposta_a_lembrete';
  }
  if (conv) {
    const anteriores = await deps.anteriores(conv.id, t);
    if (ehEncerramentoRepetido(ctx.humanMessage, anteriores, t.criadoEm)) return 'descartado:encerramento_repetido';
  }

  await deps.registrar(t, unit, leadId);
  logger.info({ traceId: t.traceId, leadId, unit: unit.slug }, 'recuperar-turnos: pedido perdido volta para a IA');

  const status = deps.agendar({
    unitSlug: unit.slug,
    leadId,
    traceId: t.traceId,
    humanMessage: ctx.humanMessage,
    audioUrl: ctx.audioUrl,
    imageUrl: ctx.imageUrl,
    run: execucaoDoTurno(unit, leadId, ctx, performance.now(), true, deps.processar),
    retomada: { chegouEm: t.criadoEm.getTime() },
  });
  // Burst cheio (20 mensagens) = o paciente está em plena conversa e há turnos rodando: nada de turno paralelo sobre o
  // mesmo thread (duas respostas). Mas a reivindicação já foi gasta e, se esses turnos vivos morrerem, ninguém mais volta
  // a este pedido: a recepção fica sabendo.
  if (status === 'rejected') return 'tarefa:burst_cheio';
  return 'retomado';
}

/**
 * Quem é a dona do paciente AGORA: a unidade gravada no trace pode já não ser (o cartão mudou de funil e de IA — comercial
 * ↔ resgate dividem a conta do Kommo). Mesma regra do webhook. null = unidade inativa ou lead inválido.
 */
export async function unidadeDonaDoTurno(
  t: TurnoPerdido,
  deps: { unidadeGravada(id: string): Promise<Unit | null>; donaPelaEtapa(gravada: Unit, leadId: number): Promise<Unit> } = DEPS_DONA_PADRAO,
): Promise<Unit | null> {
  const leadId = Number(t.leadId);
  if (!Number.isFinite(leadId) || leadId <= 0) return null;
  const gravada = await deps.unidadeGravada(t.unitId);
  if (!gravada || !gravada.isActive) return null;
  const dona = await deps.donaPelaEtapa(gravada, leadId);
  return dona.isActive ? dona : null;
}

const DEPS_DONA_PADRAO = {
  unidadeGravada: (id: string) => prisma.unit.findUnique({ where: { id } }),
  donaPelaEtapa: (gravada: Unit, leadId: number) => resolveOwnerUnitByStage(gravada, leadId),
};

/** O pedido gravado é do modo widget (`widget_request`), não um webhook de mensagem do Kommo? */
function pedidoDoWidget(input: unknown): input is { message?: unknown; via: 'widget_request' } {
  return !!input && typeof input === 'object' && (input as { via?: unknown }).via === 'widget_request';
}

/** Nome do contato e mensagem do pedido gravado, para o texto da tarefa. */
export function resumoDoPedido(t: TurnoPerdido): { contato: string | null; texto: string } {
  const ctx = contextoDoPedidoGravado(t);
  if (ctx) return { contato: ctx.contactName, texto: ctx.humanMessage };
  // O widget leva o texto em `message`: a recepção precisa ler o que o paciente disse.
  if (pedidoDoWidget(t.input)) return { contato: null, texto: typeof t.input.message === 'string' ? t.input.message : '' };
  return { contato: null, texto: '' };
}

/** O contexto do webhook gravado no trace, ou null quando o pedido não é uma mensagem de paciente do Kommo. */
function contextoDoPedidoGravado(t: TurnoPerdido): ExtractedContext | null {
  const parsed = webhookSchema.safeParse(t.input);
  const leadId = Number(t.leadId);
  if (!parsed.success || !getIncomingMessage(parsed.data)) return null;
  return extractContext(parsed.data, leadId); // com mensagem entrante, é sempre mensagem de chat
}

/** O que o orquestrador da recuperação pede ao controller (ver `agendarRecuperacao` em server.ts). */
export const ganchosDeRecuperacao: GanchosDoController = {
  unidadeDona: unidadeDonaDoTurno,
  retomar: (t, unit) => retomarTurnoPerdido(t, unit),
  resumoDoPedido,
};

/**
 * O cartão que estava sem unidade (conta dividida) ganhou a desta unidade e o paciente ficou esperando: faz o que o webhook teria
 * feito se a unidade já estivesse lá — conversa, telefone, a fala guardada, o trace — e entrega o turno ao coalescer, marcado como
 * retomado (não mexe na etapa do cartão). Daí em diante é o `processAgent` de sempre, com todas as travas dele. Ver `lib/atendimento-adiado.ts`.
 */
export async function iniciarTurnoAdiado(pedido: PedidoDeTurno): Promise<void> {
  const { unit, leadId } = pedido;
  const humanMessage = pedido.textos.join('\n');
  const contactId = pedido.contactId ? String(pedido.contactId) : null;
  const trace = await prisma.executionTrace.create({
    data: {
      unitId: unit.id,
      threadId: buildThreadId(unit.slug, leadId),
      leadId: String(leadId),
      channel: 'kommo_chat',
      input: { via: pedido.via ?? 'unidade_ganha', leadId, desde: pedido.desde.toISOString(), textos: pedido.textos } as object,
      status: 'RUNNING',
    },
  });
  const recorder = new TraceRecorder(trace.id, unit.id);
  await recorder.step({
    kind: 'WEBHOOK_RECEIVED',
    title:
      pedido.via === 'ponte'
        ? `🤖 A equipe passou o cartão ${leadId} para a Sofia pela Ponte: "${humanMessage.slice(0, 80)}"`
        : `⏱ Cartão ${leadId} ganhou a unidade depois de o paciente escrever (desde ${pedido.desde.toISOString()}): "${humanMessage.slice(0, 80)}"`,
    payload: { leadId, via: pedido.via ?? 'unidade_ganha', textos: pedido.textos },
  });
  const conv = await upsertConversation({ unitId: unit.id, leadId: String(leadId), phone: pedido.telefone ?? undefined, channel: 'kommo_chat' });
  await guardarTelefoneDoContato(unit, conv, contactId);
  // `createdAt: pedido.desde`: a fala é de quando o paciente escreveu, não de quando a varredura a achou — o lead-metrics tira daqui o
  // "Primeiro contato" e o "Tempo até a 1ª resposta".
  await addMessage({ conversationId: conv.id, traceId: trace.id, role: 'user', content: humanMessage, createdAt: pedido.desde, meta: { adiado: true, contactId } });
  const ctx: ExtractedContext = {
    humanMessage,
    audioUrl: null,
    imageUrl: null,
    chatId: null,
    talkId: null,
    contactId,
    contactName: null,
    authorId: null,
    accountId: null,
    origem: null, // cartão que ganhou a unidade depois: sem origem, segue como WhatsApp (fora da chave sofia-so-whatsapp)
    tipoDaMensagem: null,
    isChatMessage: true,
  };
  const status = scheduleAgentRun({
    unitSlug: unit.slug,
    leadId,
    traceId: trace.id,
    humanMessage,
    audioUrl: null,
    imageUrl: null,
    run: execucaoDoTurno(unit, leadId, ctx, performance.now(), true),
    retomada: { chegouEm: pedido.desde.getTime() },
  });
  if (status === 'rejected') {
    // Burst cheio: turno avulso, contado como "em voo" — o mesmo que o webhook faz. Não lança: a fala já está guardada e o turno vai rodar.
    void comTurnoAvulso(trace.id, () => processAgent({ unit, leadId, traceId: trace.id, humanMessage, audioUrl: null, imageUrl: null, chatId: null, talkId: null, contactId, isChatMessage: true, requestStart: performance.now(), retomada: true })).catch((err) => {
      logger.error({ err, traceId: trace.id }, 'erro fatal no turno atrasado (fallback)');
    });
  }
}

export type AgentDeliverFn = (text: string) => Promise<{ via: string; detail: unknown }>;

export interface ArgsDoTurno {
  unit: Unit;
  leadId: number;
  traceId: string;
  humanMessage: string;
  audioUrl: string | null;
  /** Todos os áudios da rajada (o coalescer junta); `audioUrl` fica por compatibilidade. */
  audioUrls?: string[];
  imageUrl: string | null;
  /** Todas as fotos/arquivos da rajada; `imageUrl` fica por compatibilidade. */
  imageUrls?: string[];
  chatId: string | null;
  talkId: string | null;
  contactId: string | null;
  authorId?: string | null;
  accountId?: number | null;
  /** O canal DESTA mensagem (origem do Kommo). Alimenta a chave `sofia-so-whatsapp`; ausente (widget, adiado, webhook sem `origin`) = segue como WhatsApp, nunca herda a origem de mensagem anterior. */
  origem?: string | null;
  isChatMessage: boolean;
  requestStart: number;
  burstSize?: number;
  /** Turno refeito pela recuperação do start (lib/recuperar-turnos.ts): não mexe na etapa do cartão. */
  retomada?: boolean;
  deliver?: AgentDeliverFn;
}

/** O turno não chegou ao modelo: horário, pausa, etapa fora da allowlist/calada ou a equipe falou. Quem o chamou decide o que fazer sem a IA. */
const TURNO_PULADO = 'pulado' as const;

/**
 * O turno da IA, mais o que sobra quando ela NÃO fala. Cadastro de lead na franquia (chave `cadastro-todo-lead`) não pode depender
 * de a IA ter falado: de dia, em Petrópolis, quem atende é a SDR e a IA só entra às 18h — quase todo lead do dia nunca chegaria
 * ao cadastro. Com a IA pulada o paciente continua sendo lead, e o cadastro roda aqui com as mesmas travas (ver `cadastrarLeadDoTurno`).
 */
export async function processAgent(args: ArgsDoTurno): Promise<void> {
  // ⚑ Origem pelo texto pronto da 1ª mensagem (chave `origem-texto-pronto`, lib/origem-texto-pronto.ts): o WhatsApp Lite não traz o anúncio.
  // Começa JUNTO com o turno e roda tanto quando a Sofia fala quanto quando a IA é pulada. Nunca lança e ninguém espera por ela aqui: o cadastro
  // na franquia (`cadastrarLeadDoTurno`, nos dois caminhos) é quem espera, até 8 s, se a origem deste lead ainda estiver sendo gravada.
  void aplicarOrigemPorTexto({ unit: args.unit, leadId: args.leadId, isChatMessage: args.isChatMessage });
  // O turno quebrou (lançou) sem entregar nada? Só a chave `resposta-segurada-nao-some` olha para isto, no `finally`.
  let turnoQuebrou = true;
  try {
    const r = await processarTurno(args);
    turnoQuebrou = false;
    // Chave `resposta-segurada-nao-some` (lib/segurada-nao-some.ts): turno pulado (pausa, equipe, etapa, fora do horário) com resposta segurada sem entrega → a equipe fica sabendo.
    if (r === TURNO_PULADO && !args.deliver) void avisarSeguradaDoTurnoPulado({ unit: args.unit, leadId: args.leadId, traceId: args.traceId, isChatMessage: args.isChatMessage });
    // Sem `await`: a decisão pode chamar a IA de triagem e a franquia, e o turno (coalescer, desligamento gracioso) não espera por isso.
    // `cadastrarQuandoIaPulada` nunca lança.
    if (r === TURNO_PULADO) void cadastrarQuandoIaPulada(args);
    // Captura silenciosa (chave `captura-silenciosa`): no mesmo ponto, espera a conversa esfriar e preenche os campos vazios da etapa
    // lendo o Kommo. Só agenda (um timer); não lê, não espera e não lança. Chave desligada: nem agenda.
    if (r === TURNO_PULADO) agendarCapturaSilenciosa(args);
  } finally {
    // Chave `resposta-segurada-nao-some`: o turno quebrou sem entregar nada; se havia resposta segurada, a equipe fica sabendo. Desligada: não faz nada.
    if (turnoQuebrou && args.isChatMessage && !args.deliver) void avisarSeguradaDoTurnoPulado({ unit: args.unit, leadId: args.leadId, traceId: args.traceId, isChatMessage: args.isChatMessage, motivo: 'erro_do_turno' });
    // Exame de imagem (lib/exame-de-imagem.ts): a pausa não fica na mão do modelo — vale também para o turno pulado (fora do
    // horário, etapa calada) e para o que falhou no meio.
    if (tirarExameDoTurno(args.unit.id, args.leadId)) {
      try {
        const kommo = createKommoClient(args.unit);
        await garantirPausaDoExame(args.unit, args.leadId, {
          caixinhaMarcada: (lead, campo) => kommo.isLeadFieldChecked(lead, campo),
          marcarCaixinha: (lead, campo) => kommo.setLeadFieldFlag(lead, campo, true).then(() => undefined),
        });
      } catch (err) {
        logger.error({ err: String(err), unit: args.unit.slug, leadId: args.leadId }, 'exame-de-imagem: a pausa do fim do turno falhou');
      }
    }
  }
}

export async function cadastrarQuandoIaPulada(
  args: Pick<ArgsDoTurno, 'unit' | 'leadId' | 'isChatMessage'>,
  sincronizar: SincronizarLead<Unit> = SpineSyncService.syncLeadToSpine,
  deps?: DepsDoCadastro,
): Promise<{ decisao: DecisaoDoLead; execucao: Promise<unknown> | null } | null> {
  const { unit, leadId } = args;
  // Só mensagem de chat de verdade (o paciente escreveu): webhook de campo/etapa traz texto sintético e não é "entrou em contato".
  if (!args.isChatMessage || !unit.spineSyncLeads || leadId <= 0) return null;
  // Conta dividida (Caxias): sempre. Kommo próprio: só com a chave `cadastro-ia-pulada` ligada na unidade (Petrópolis saiu da conta
  // dividida em 12/11 e o cadastro do dia parou junto). Chave do cadastro desligada: sai antes de qualquer leitura ou log.
  if (estadoCadastroTodoLead(unit.slug) === 'desligado') return null;
  try {
    // Chave de 27/11 (cadastrar TODO lead no 1º contato): o primeiro contato é lead com a IA falando ou não — vale sem a chave do "IA pulada".
    const ligadaSemGrupo = automacaoLigada(unit.slug, 'cadastro-ia-pulada', process.env.CADASTRO_IA_PULADA_SLUGS) || primeiroContatoRodaSemGrupo(unit.slug);
    if (!ligadaSemGrupo && !(await grupoDaUnidade(unit.id))) return null;
    // `ferramentas: []`: a IA não rodou, então não há "agendou" — é só o caminho do lead que entrou em contato (decidirCadastroDoLead).
    const r = await cadastrarLeadDoTurno({ unit, leadId, ferramentas: [] }, sincronizar, deps);
    if (!r.decisao.criar && !r.decisao.silenciosa) {
      logger.info({ leadId, unit: unit.slug, motivo: r.decisao.motivo }, 'spine-sync: não criei na franquia (IA pulada neste turno)');
    }
    return r;
  } catch (err) {
    logger.warn({ err: String(err), leadId, unit: unit.slug }, 'spine-sync: falha no cadastro com a IA pulada (segue)');
    return null;
  }
}

async function processarTurno(args: ArgsDoTurno): Promise<typeof TURNO_PULADO | void> {
  const { unit, leadId, traceId, audioUrl, imageUrl, chatId, talkId, contactId, isChatMessage, requestStart, burstSize, deliver } = args;
  const authorId = args.authorId ?? null;
  const accountId = args.accountId ?? null;
  let { humanMessage } = args;
  // Unidade com taxa de reserva: a Sofia marca pelo comprovante (lib/comprovante-pix.ts). A fala do paciente não pode trazer, escrita
  // por ele, as marcas que só nós gravamos ("[imagem do cliente]: COMPROVANTE…", dados e hora de recebimento). Vale também para o turno
  // retomado depois de um deploy: ele refaz a fala a partir do texto cru do webhook, e as imagens são lidas de novo mais abaixo.
  if (unit.spineBookingRequiresPayment) humanMessage = neutralizarMarcasDoSistema(humanMessage);
  let delivered = false;
  // A trava de antes de enviar compara com isto: pausa que a própria Sofia fez DEPOIS daqui é do turno.
  const inicioDoTurno = Date.now();
  const finishWidgetSilently = async (): Promise<void> => {
    if (deliver && !delivered) {
      delivered = true;
      try {
        await deliver('');
      } catch (e) {
        logger.warn({ err: e, traceId, leadId }, 'widget: falha ao finalizar bot sem texto');
      }
    }
  };
  const recorder = new TraceRecorder(traceId, unit.id);
  await syncRecorderSequence(recorder, traceId);

  // Pausa ligada pela recepção ("das 8h às 18h") ou pelo teto mensal de IA: a IA fica quieta e
  // volta sozinha no fim da janela. Quem escreve nesse período fica com a equipe. Conferido ANTES
  // de transcrever áudio e ler imagem — mídia de mensagem que vai ser descartada não deve ser paga.
  if (emPausa(unit)) {
    await finishWidgetSilently();
    const totalLatency = Math.round(performance.now() - requestStart);
    const desc = descreverPausa(unit, fusoDaUnidade(unit));
    await recorder.step({ kind: 'COMPLETED', title: `⏸️ ${desc} — quem atende agora é a equipe`, payload: { leadId, pausaAte: unit.pausaAte, pausaPor: unit.pausaPor }, latencyMs: totalLatency });
    await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__paused_by_unit__' });
    logger.info({ traceId, leadId, unit: unit.slug, pausaAte: unit.pausaAte }, 'agente pulado (pausa da unidade)');
    return TURNO_PULADO;
  }

  // PILOTO POR NÚMERO (IA nova): com a chave `ia-so-numeros-de-teste` ligada, a IA só fala com os telefones de IA_NUMEROS_DE_TESTE da
  // unidade (lista PRÓPRIA; `*` não abre — só a chave abre) — o webhook pode estar ligado sem a IA ir ao ar para todo mundo. Em "só no papel" só registra. Desligada, não lê nem o cartão.
  // Turno aberto pela Ponte: a equipe mandou a IA falar, o piloto não vale neste turno.
  // FICA LOGO DEPOIS DA PAUSA DA UNIDADE, antes de Whisper, visão, "paciente insistiu" e mensagem de fora do horário: quem está fora da
  // lista não pode gerar custo nem mensagem nenhuma.
  if (isChatMessage && !passadoPelaPonteAgora(unit.id, leadId)) {
    const piloto = await portaPilotoDeNumeros({ unit, leadId, contactId });
    if (piloto && !piloto.naLista) {
      if (piloto.estado === 'seco') {
        await recorder.step({
          kind: 'THINKING',
          title: '🧪 (só no papel) a IA não responderia — número fora da lista de teste',
          payload: { leadId, semTelefone: piloto.semTelefone, reason: 'ia_so_numeros_de_teste_seco' },
        });
      } else {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `IA em piloto — número fora da lista de teste, não respondeu${piloto.semTelefone ? ' (telefone não lido)' : ''}`,
          payload: { leadId, semTelefone: piloto.semTelefone, reason: 'ia_so_numeros_de_teste' },
          latencyMs: totalLatency,
        });
        await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__piloto_fora_da_lista__' });
        logger.info({ traceId, leadId, unit: unit.slug, semTelefone: piloto.semTelefone }, 'agente pulado (piloto: número fora da lista de teste)');
        return;
      }
    }
  }

  // CLIENTE DO ESCRITÓRIO (advocacia): quem já é cliente não é lead — a IA não responde. A MESMA regra do disparo (DISPARO_REGRA_CLIENTE),
  // perguntada pela PESSOA (todos os cartões dos contatos). Chave `calar-cliente-do-escritorio`; em "só no papel" só registra.
  // Desligada, não lê nem o cartão. Nunca derruba o atendimento. Turno aberto pela Ponte: a equipe mandou a IA falar, a porta não vale.
  // Sem exigir texto: quem é cliente continua sendo cliente quando manda áudio ou imagem. Antes do Whisper e da visão (pagos).
  // FALHA FECHADA: só segue quem a conferência prova `livre`; erro, 429, regra ausente e telefone ilegível calam (sem nota).
  if (isChatMessage && !passadoPelaPonteAgora(unit.id, leadId)) {
    const cliente = await portaClienteDoEscritorio({ unit, leadId, contactId, humanMessage: semAReferencia(humanMessage) });
    if (cliente?.calar) {
      if (cliente.estado === 'seco') {
        await recorder.step({
          kind: 'THINKING',
          title: `🧪 (só no papel) a IA ficaria calada — cliente do escritório ou não provado livre (${cliente.situacao})`,
          payload: { leadId, situacao: cliente.situacao, reason: 'calar_cliente_do_escritorio_seco' },
        });
        logger.info({ traceId, leadId, unit: unit.slug }, 'calar-cliente-do-escritorio (seco): calaria — segue respondendo');
      } else {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `IA calada — ${cliente.situacao === 'ja-cliente' ? 'quem escreveu já é cliente do escritório' : `não consegui provar que não é cliente (${cliente.situacao})`}${cliente.anotou ? ' (nota deixada no cartão)' : ''}`,
          payload: { leadId, situacao: cliente.situacao, anotou: cliente.anotou, reason: 'calar_cliente_do_escritorio' },
          latencyMs: totalLatency,
        });
        await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__cliente_do_escritorio__' });
        logger.info({ traceId, leadId, unit: unit.slug, anotou: cliente.anotou }, 'agente pulado (cliente do escritório)');
        return;
      }
    }
  }

  // Decisão do João (18/09/2026): paciente em EM ESPERA que escreve DE VERDADE (não "ok, obrigado")
  // volta pra EM QUALIFICAÇÃO na hora — ANTES das travas de horário/etapa, porque o cartão tem de
  // andar mesmo quando a Sofia não vai responder (21h, IA fora da etapa). Esperado, pra este turno
  // já ver a etapa nova. Nunca lança.
  await voltarDaEsperaNoTurno(args.retomada, () => voltarDaEsperaSeRespondeu(unit, leadId, humanMessage));

  if (burstSize && burstSize > 1) {
    await recorder.step({
      kind: 'THINKING',
      title: `Burst coalescido: ${burstSize} mensagens do paciente combinadas em 1 turno`,
      payload: { burstSize, combined: humanMessage.slice(0, 400) },
    });
  }

  // A SOFIA SÓ FALA NO WHATSAPP (chave `sofia-so-whatsapp`, por unidade — Salto e Tatuí, 24/11/2026): mensagem de Instagram/Facebook/Messenger fica
  // com a equipe. Antes de Whisper, visão e modelo (nada disso é pago à toa) e depois do mesmo bookkeeping do fora-do-horário (voltar da espera). Só
  // mensagem de chat, e o turno aberto pela Ponte passa (a equipe mandou a Sofia falar). Origem ausente/desconhecida e WhatsApp seguem como hoje.
  // Sem nota, sem tarefa: quem atende já está olhando o canal. Em "só no papel" registra que calaria e responde.
  if (isChatMessage && !passadoPelaPonteAgora(unit.id, leadId)) {
    const porta = await portaDoCanal(
      {
        slug: unit.slug,
        leadId,
        origem: args.origem,
        // a chave própria OU o robô «convite ao WhatsApp» ter CONVIDADO ESTE lead (marca de «recebeu», depois de esperar o robô que decide agora): só neste lead a Sofia
        // não fala. Robô que falhou, não quis convidar ou está em seco = a Sofia responde.
        estado: origemDeRedeSocial(args.origem) && (await sofiaCaladaPeloConvite(unit, leadId)) ? 'ligado' : sofiaSoWhatsappEstado(unit.slug),
        latenciaMs: () => Math.round(performance.now() - requestStart),
      },
      {
        step: (st) => recorder.step(st),
        finalizar: async (iaDecision, latencyMs) => {
          await finishWidgetSilently();
          await recorder.finalize({ status: 'SUCCESS', latencyMs, iaDecision });
        },
      },
    );
    if (porta === 'calou') {
      logger.info({ traceId, leadId, unit: unit.slug, origem: args.origem }, 'agente pulado (canal sem a Sofia: Instagram/Facebook)');
      return TURNO_PULADO;
    }
  }

  // TODOS os áudios da rajada, não só o primeiro: em 7 dias 52 áudios ficaram sem
  // transcrição porque o 2º da sequência era descartado (visto em 05/09/2026).
  const audios = (args.audioUrls?.length ? args.audioUrls : audioUrl ? [audioUrl] : []).slice(0, 6);
  let algumAudioFalhou = false;
  let algumAudioTranscrito = false;
  // O que ELE digitou neste turno (fora os avisos de mídia do Lite e as marcas): texto digitado em outro idioma continua mandando no idioma da resposta.
  const digitouNoTurno = oQueEleEscreveu(humanMessage).length > 0;
  let falhaEstrutural = false;
  for (const [i, url] of audios.entries()) {
    try {
      const t = await transcribeAudio(unit, url);
      if (t.text?.trim()) algumAudioTranscrito = true;
      const transcript = unit.spineBookingRequiresPayment ? neutralizarMarcasDoSistema(t.text || '[áudio sem fala detectada]') : t.text || '[áudio sem fala detectada]';
      humanMessage = humanMessage ? `${humanMessage}\n\n[áudio do cliente]: ${transcript}` : transcript;
      await recorder.step({
        kind: 'THINKING',
        title: `Áudio ${audios.length > 1 ? `${i + 1}/${audios.length} ` : ''}transcrito (${t.durationMs}ms${t.recuperado ? `, ${t.recuperado}` : ''}): "${transcript.slice(0, 80)}"`,
        payload: { audioUrl: url, transcript, ms: t.durationMs, modelo: t.modelo, ...(t.recuperado ? { recuperado: t.recuperado } : {}) },
        latencyMs: t.durationMs,
      });
    } catch (err) {
      algumAudioFalhou = true;
      if (ehFalhaEstrutural(err)) falhaEstrutural = true;
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn({ err, audioUrl: url, leadId }, 'falha ao transcrever áudio');
      await recorder.step({
        kind: 'ERROR',
        title: `Falha ao transcrever áudio: ${msg}`,
        payload: { audioUrl: url, error: msg },
      });
    }
  }
  const chaveDoAudio = `${unit.id}:${leadId}`;
  // A fala do paciente fica como ele mandou: as travas (horário, pausa, Sofia calada) e as notas de
  // "paciente insistiu" leem `humanMessage` e não podem tomar marcador nosso por texto dele. O fato ("áudio
  // que não deu pra ouvir") e a instrução entram só DEPOIS delas, na mensagem do modelo — e depois do
  // detector de injeção, que acusaria a nossa própria instrução ("Chame pausar_ia…").
  let instrucaoDeAudio: string | null = null;
  if (audios.length && !algumAudioFalhou) limparFalhasDeAudio(chaveDoAudio);
  if (algumAudioFalhou) {
    const falhasSeguidas = registrarFalhaDeAudio(chaveDoAudio);
    const paraEquipe = deveIrParaEquipe({ flagDaUnidade: unit.audioHandoffEnabled, estrutural: falhaEstrutural, falhasSeguidas });
    const motivo = unit.audioHandoffEnabled ? 'a unidade não ouve áudio' : falhaEstrutural ? 'falha nossa (saldo/chave)' : `${falhasSeguidas}ª falha seguida`;
    instrucaoDeAudio = instrucaoAudioNaoTranscrito(paraEquipe);
    // A tarefa sai JÁ, antes das travas: fora do horário, com o cartão pausado ou a Sofia calada o modelo
    // nem roda — e o áudio ficaria sem resposta e sem ninguém saber. Não mexe na fala do paciente.
    if (paraEquipe) void avisarEquipeDoAudio(unit, leadId, motivo);
    await recorder.step({
      kind: 'THINKING',
      title: paraEquipe ? `Áudio não ouvido → equipe (${motivo})` : 'Áudio não ouvido → pedir pra escrever',
      payload: { falhaEstrutural, falhasSeguidas, paraEquipe },
    });
  }

  // Até 3 anexos da rajada, não só o primeiro: o comprovante às vezes vem depois da foto do exame, ou
  // repetido em seguida (Bebedouro, 22/10/2026: cinco PDFs em um minuto).
  const anexos = (args.imageUrls?.length ? args.imageUrls : imageUrl ? [imageUrl] : []).slice(0, 3);
  let algumAnexoLido = false;
  // Unidade com taxa de reserva: comprovante que chegou neste turno (para avisar a equipe se a IA estiver pausada e ninguém o vir)
  const comprovantesDoTurno: ComprovanteComIaPausada[] = [];
  let anexosLidosPeloWebhook = 0;
  // Chave `exame-de-imagem-pausa-alerta` (Timbó, 11/11/2026): as leituras de exame de imagem deste turno.
  const comExame = exameDeImagemLigado(unit);
  const exames: string[] = [];
  for (const [i, url] of anexos.entries()) {
    try {
      const d = await describeImage(unit, url, { estruturarComprovante: Boolean(unit.spineBookingRequiresPayment), marcarExameDeImagem: comExame });
      // Unidade com taxa de reserva: texto escrito DENTRO da imagem e transcrito pela visão não pode se passar pelas marcas que só nós gravamos.
      const lido = unit.spineBookingRequiresPayment ? neutralizarMarcasDoSistema(d.text) : d.text;
      const desc = lido || `[${d.tipo} sem conteúdo legível]`;
      // Comprovante: carimba a hora em que chegou. O histórico não tem data por mensagem, e a espera da equipe vale só por 24 h
      // — ver confirmacao-so-com-crm.ts. Unidade com taxa de reserva: a leitura em campos (valor, favorecido, E2E…) é GUARDADA NO BANCO,
      // presa a este cartão e a esta imagem, e a fala leva só a referência a ela (lib/comprovante-lido.ts). Sem gravar, não há referência.
      const ehComprovante = ehTranscricaoDeComprovante(`[${d.tipo} do cliente]: ${desc}`);
      if (comExame && !ehComprovante && ehLeituraDeExame(desc)) exames.push(desc);
      let naConversa = ehComprovante ? marcarRecebimento(desc) : desc;
      if (ehComprovante && unit.spineBookingRequiresPayment) {
        try {
          const g = await guardarLeitura(prisma, {
            unitId: unit.id,
            leadId,
            fonte: fonteDaUrl(url),
            tipo: d.tipo,
            ehComprovante: true,
            dados: d.comprovante?.dados ?? null,
            erro: d.comprovante?.erro ?? null,
            modelo: d.comprovante?.modelo ?? null,
          });
          naConversa = descricaoComReferencia(desc, g.id, g.criadoEm);
          comprovantesDoTurno.push({ id: g.id, resumo: d.comprovante?.dados ? resumoDaLeitura(d.comprovante.dados) : 'a leitura em campos falhou' });
        } catch (err) {
          logger.error({ err: String(err), leadId, unit: unit.slug }, 'comprovante: não consegui guardar a leitura — este comprovante vai para a equipe');
        }
      }
      if (ehComprovante && d.comprovante) {
        await recorder.step({
          kind: d.comprovante.dados ? 'THINKING' : 'ERROR',
          title: d.comprovante.dados
            ? `🧾 Comprovante lido em campos (${d.comprovante.durationMs}ms, ${d.comprovante.modelo}): ${resumoDaLeitura(d.comprovante.dados).slice(0, 160)}`
            : `🧾 Comprovante: a leitura em campos falhou (${d.comprovante.erro ?? '?'}) — vai para a equipe conferir`,
          payload: { leitura: d.comprovante.dados, erro: d.comprovante.erro ?? null, modelo: d.comprovante.modelo, usage: d.comprovante.usage ?? null },
          latencyMs: d.comprovante.durationMs,
        });
      }
      humanMessage = humanMessage
        ? `${humanMessage}\n\n[${d.tipo} do cliente]: ${naConversa}`
        : `[${d.tipo} do cliente]: ${naConversa}`;
      algumAnexoLido = true;
      anexosLidosPeloWebhook++;
      await recorder.step({
        kind: 'THINKING',
        title: `${d.tipo === 'arquivo' ? 'Arquivo' : 'Imagem'} ${anexos.length > 1 ? `${i + 1}/${anexos.length} ` : ''}lido (${d.durationMs}ms): "${desc.slice(0, 80)}"`,
        payload: { imageUrl: url, tipo: d.tipo, desc, ms: d.durationMs },
        latencyMs: d.durationMs,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn({ err, imageUrl: url, leadId }, 'falha ao ler imagem/arquivo');
      await recorder.step({
        kind: 'ERROR',
        title: `Falha ao ler imagem/arquivo: ${msg}`,
        payload: { imageUrl: url, error: msg },
      });
    }
  }
  // Mesmo com texto junto: "Já paguei ontem" + PDF ilegível sem esta marca vira só "já paguei", e a IA
  // pede o comprovante que acabou de chegar.
  if (anexos.length && !algumAnexoLido) {
    const marca = '[cliente mandou uma imagem ou um arquivo, mas não foi possível ler]';
    humanMessage = humanMessage ? `${humanMessage}\n\n${marca}` : marca;
  }
  // Exame de imagem: o aviso sai JÁ, antes das travas (como o do áudio); a pausa e a frase ficam com o modelo (INSTRUCAO_DO_EXAME).
  const instrucaoDeExame = exames.length > 0 ? INSTRUCAO_DO_EXAME : null;
  if (exames.length > 0) {
    // A pausa é conferida no fim do turno, por qualquer caminho (processAgent → garantirPausaDoExame).
    marcarExameNoTurno(unit.id, leadId);
    void avisarEquipeDoExame(unit, leadId);
    await recorder.step({
      kind: 'THINKING',
      title: `📄 Exame de imagem (${exames.length}) → pausar e passar ao especialista; aviso à equipe disparado (1 a cada 30 min por cartão)`,
      payload: { exames: exames.map((e) => e.slice(0, 200)) },
    });
  }

  // O Kommo entrega um aviso de erro em inglês no lugar do conteúdo quando não
  // consegue exibir a mensagem (erro 131060). Sem trocar aqui, a IA responde ao
  // aviso achando que é fala do paciente — 81 vezes em 7 dias.
  humanMessage = tratarMensagemNaoRenderizada(humanMessage);

  // Fora do horário a IA não responde — com ou sem mensagem cadastrada.
  // Antes a trava exigia `outOfHoursMessage`: sem texto, ela era pulada inteira e a
  // IA seguia atendendo. Em Taubaté isso significava a Sofia falando no horário
  // comercial, justamente quando a equipe humana está no WhatsApp. Quem quer que a
  // unidade fique calada não deveria precisar inventar uma mensagem para isso.
  const hours = checkBusinessHours(unit);
  // A equipe passou ESTE lead para a Sofia pela Ponte ("Passar para a Sofia"): fora do horário da IA ela responde só ele.
  // E "Sofia atende todos" (Ponte): até `iaTodosAte` ela responde fora do horário para todos os pacientes da unidade.
  if (hours.enabled && !hours.isOpen && !liberadaAgora(unit.iaTodosAte) && !(await conversaLiberadaPelaEquipe(unit.id, leadId))) {
    try {
      if (!hours.outOfHoursMessage) {
        // silêncio proposital: quem atende nesse horário é gente
      } else if (deliver) {
        delivered = true;
        await deliver(hours.outOfHoursMessage);
      } else if (unit.kommoSalesbotId && unit.kommoReplyFieldId) {
        const kommo = createKommoClient(unit);
        await kommo.runSalesbot({
          leadId,
          salesbotId: unit.kommoSalesbotId,
          replyFieldId: unit.kommoReplyFieldId,
          text: hours.outOfHoursMessage,
        });
      }
    } catch (err) {
      logger.warn({ err, leadId, unit: unit.slug }, 'erro ao enviar mensagem fora-horário');
    }
    await recorder.step({
      kind: 'COMPLETED',
      title: hours.outOfHoursMessage
        ? 'Fora do horário comercial — mensagem padrão enviada'
        : 'Fora do horário comercial — IA silenciada (quem atende agora é a equipe)',
      payload: { leadId, message: hours.outOfHoursMessage ?? null },
    });
    await recorder.finalize({
      status: 'SUCCESS',
      latencyMs: Math.round(performance.now() - requestStart),
      iaDecision: '__out_of_hours__',
    });
    logger.info({ traceId, leadId, unit: unit.slug }, 'agente pulado (fora do horário comercial)');
    return TURNO_PULADO;
  }

  // Regra «a equipe entrou: a Sofia fica desligada» (equipe-entrou.ts): caixinha marcada + paciente que chegou por um ANÚNCIO NOVO depois da marcação = desmarca e segue o turno.
  const caixinhaMarcada = await isLeadPaused(unit, leadId);
  const liberadaPeloAnuncio = caixinhaMarcada && (await liberarPorCliqueNovo({ unit, leadId, recorder }));
  if ((caixinhaMarcada && !liberadaPeloAnuncio) || (await leadPausadoPorJanela(unit.id, leadId))) {
    carimbarContato(unit.id, leadId, { desfecho: 'pediu_humano' });
    await finishWidgetSilently();

    // O paciente continua escrevendo e a IA está desligada. Isso vira NOTA no cartão, não tarefa
    // (decisão do João, 22/09/2026): eram 1.390 das 3.831 tarefas abertas da rede — a tela de
    // tarefas ficou impossível de ler e o aviso não dizia nada que o chat já não mostrasse (a
    // conversa aparece com mensagem não lida, que é onde a equipe realmente olha). A nota fica no
    // histórico do cartão pra quem for conferir depois por que ninguém respondeu.
    // A trava de 24 h por lead continua (Araguaína acumulou 18 avisos iguais num lead só).
    if (humanMessage.trim() && isChatMessage && devoAvisar(`${unit.id}:${leadId}`)) {
      try {
        const kommoCli = createKommoClient(unit);
        if (await avisoRecente(unit.id, leadId, 'paciente_insistiu')) {
          logger.info({ leadId, unit: unit.slug }, 'paciente insistiu — nota já registrada nas últimas 24 h, não repete');
        } else {
          const criada = await kommoCli.addLeadNote(
            leadId,
            '⏸ O paciente continuou escrevendo com a IA pausada e ninguém respondeu. ' +
              `Última mensagem: "${semAReferencia(humanMessage).trim().slice(0, 120)}"`,
          );
          // marca SÓ depois da Kommo confirmar — falha de rede não pode calar o aviso por 24 h
          if (criada) await marcarAviso(unit.id, leadId, 'paciente_insistiu');
          logger.info({ leadId, unit: unit.slug, criada: !!criada }, 'paciente insistiu com a IA pausada — nota no cartão');
        }
      } catch (err) {
        logger.warn({ err: String(err), leadId, unit: unit.slug }, 'falha ao anotar que o paciente insistiu — segue');
      }
    }

    // Comprovante da taxa que chega com a IA pausada: a nota acima é de 1 por dia e só cita o texto; a equipe precisa de uma TAREFA, senão o
    // pagamento fica parado até alguém abrir a conversa (Boa Vista, 23/11/2026: o comprovante certo chegou 3 min depois da pausa e ninguém soube).
    if (unit.spineBookingRequiresPayment) {
      for (const c of comprovantesDoTurno) await avisarComprovanteComIaPausada(unit, leadId, recorder, c);
      // WhatsApp Lite: a foto chega só como aviso de mídia — o webhook não a trouxe, está na rota oficial
      if (comprovantesDoTurno.length === 0 && isChatMessage && temMidiaSemArquivo(humanMessage)) await avisarComprovanteDoLiteComIaPausada(unit, leadId, recorder, humanMessage);
    }

    const totalLatency = Math.round(performance.now() - requestStart);
    await recorder.step({
      kind: 'COMPLETED',
      title: 'IA pausada por humano — agente não respondeu',
      payload: { leadId, reason: 'kommo_paused_field_checked' },
      latencyMs: totalLatency,
    });
    await recorder.finalize({
      status: 'SUCCESS',
      latencyMs: totalLatency,
      iaDecision: '__paused__',
    });
    logger.info({ traceId, leadId, unit: unit.slug }, 'agente pulado (IA Pausada)');
    return TURNO_PULADO;
  }

  try {
    const allowedStatusIds = unit.kommoAllowedStatusIds ?? [];
    const pausedStages = await getPausedStagesGlobalSet();
    const caladaAtiva = sofiaCaladaLiberada(unit.slug);
    if (allowedStatusIds.length > 0 || pausedStages.size > 0 || caladaAtiva) {
      const kommo = createKommoClient(unit);
      const lead = await kommo.getLead(leadId);
      let sid = lead.status_id;
      const pid = lead.pipeline_id;

      // GANHO / ALTA / TRATAMENTO CANCELADO, pelo NOME da etapa (142/143 se repetem nos dois funis):
      // a Sofia não responde; deixa uma nota no cartão, uma vez por dia, e a equipe decide.
      // Só mensagem de chat de verdade: webhook de campo/etapa traz um texto sintético que não é do paciente.
      if (caladaAtiva && sid && pid && isChatMessage && humanMessage.trim()) {
        // falha ao ler o esquema não pode derrubar as travas de allowlist/pausa logo abaixo: só deixa de calar
        let posicao: { pipeline: string; status: string } | null = null;
        try {
          posicao = (await esquemaKommoDaUnidade(unit, kommo)).nomeDoStatus(pid, sid);
        } catch (err) {
          logger.warn({ err: String(err), traceId, leadId, unit: unit.slug }, 'sofia calada: não li o esquema da conta (segue sem calar)');
        }
        const etapa = posicao?.status ?? null;
        if (posicao && etapaCalada(etapa, { statusId: sid, pipeline: posicao.pipeline })) {
          await finishWidgetSilently();
          let anotou = false;
          if (!(await avisoRecente(unit.id, leadId, REGRA_NOTA_CALADA))) {
            try {
              const nota = await kommo.addLeadNote(leadId, notaSofiaCalada(etapa ?? 'etapa encerrada', semAReferencia(humanMessage)));
              if (nota?.id) {
                await marcarAviso(unit.id, leadId, REGRA_NOTA_CALADA);
                anotou = true;
              }
            } catch (err) {
              logger.warn({ err: String(err), traceId, leadId, unit: unit.slug }, 'sofia calada: falha ao deixar a nota (segue calada)');
            }
          }
          const totalLatency = Math.round(performance.now() - requestStart);
          await recorder.step({
            kind: 'COMPLETED',
            title: `Sofia calada — lead em ${etapa}${anotou ? ' (nota deixada no cartão)' : ''}`,
            payload: { leadId, statusId: sid, pipelineId: pid, etapa, anotou, reason: 'stage_silent_by_name' },
            latencyMs: totalLatency,
          });
          await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__stage_silent__' });
          logger.info({ traceId, leadId, unit: unit.slug, etapa, anotou }, 'agente pulado (etapa calada pelo nome)');
          // Etapa calada (GANHO/ALTA/cancelado): cartão da jornada, não lead novo — sem cadastro por aqui.
          return;
        }
      }

      // 142/143 na allowlist só valem no funil desta unidade (ver etapa-permitida.ts): o 143 do
      // TRATAMENTO é TRATAMENTO CANCELADO, onde a IA de resgate oferecia consulta (08/10/2026).
      let funis: FunisDaConta | null = null;
      if (precisaDoFunil(allowedStatusIds, sid)) {
        try {
          funis = await esquemaKommoDaUnidade(unit, kommo);
        } catch (err) {
          logger.warn({ err: String(err), traceId, leadId, unit: unit.slug }, 'allowlist: não li os funis da conta (142/143 seguem pelo id)');
        }
      }
      let foraDaAllowlist = allowedStatusIds.length > 0 && !etapaPermitida(allowedStatusIds, sid, pid, funis);
      // O paciente respondeu num cartão em PERDIDO (chave `perdido-responde-reabre`, lib/perdido-reabre.ts): o cartão volta para
      // EM QUALIFICAÇÃO e o turno SEGUE, a Sofia responde a esta mesma mensagem. Desligada: não lê nem escreve nada. Em "só no papel" decide
      // e registra, o turno é pulado como sempre. Nunca lança.
      if (foraDaAllowlist) {
        const reabertura = await portaPerdidoReabre({
          unit,
          leadId,
          lead,
          humanMessage: semAReferencia(humanMessage),
          contactId,
          isChatMessage,
          retomada: !!args.retomada,
          allowedStatusIds,
          funis,
          pausedStages,
          kommo,
        });
        if (reabertura) {
          const destino = reabertura.para?.nome ?? 'EM QUALIFICAÇÃO';
          await recorder.step({
            kind: reabertura.reabriu ? 'KOMMO_ACTION' : 'THINKING',
            title: reabertura.reabriu
              ? `↩ Cartão reaberto: o paciente respondeu em PERDIDO — movido para ${destino}, a Sofia segue`
              : reabertura.decisao === 'reabrir'
                ? reabertura.motivo === 'falha_ao_mover'
                  ? `⚠️ Respondeu em PERDIDO e o cartão devia reabrir, mas o Kommo recusou mover para ${destino} (${reabertura.detalhe ?? 'sem detalhe'})`
                  : `🧪 (só no papel) o cartão reabriria: o paciente respondeu em PERDIDO → ${destino}`
                : `PERDIDO: o paciente respondeu, mas o cartão não reabre — ${reabertura.motivo}${reabertura.detalhe ? ` (${reabertura.detalhe})` : ''}`,
            payload: { leadId, reason: reabertura.reabriu ? 'perdido_reaberto' : 'perdido_nao_reaberto', estado: reabertura.estado, decisao: reabertura.decisao, motivo: reabertura.motivo, detalhe: reabertura.detalhe ?? null, para: reabertura.para ?? null },
          });
          if (reabertura.reabriu && reabertura.para) {
            sid = reabertura.para.statusId;
            lead.status_id = reabertura.para.statusId; // o cartão lido antes do movimento não pode seguir dizendo PERDIDO
            foraDaAllowlist = false;
          }
        }
      }
      if (foraDaAllowlist) {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `IA não responde nesta etapa — lead em ${sid ?? '?'} (pipeline ${pid ?? '?'}), fora das etapas permitidas`,
          payload: {
            leadId,
            statusId: sid,
            pipelineId: pid,
            allowedStatusIds,
            reason: 'stage_not_in_allowlist',
          },
          latencyMs: totalLatency,
        });
        await recorder.finalize({
          status: 'SUCCESS',
          latencyMs: totalLatency,
          iaDecision: '__stage_not_allowed__',
        });
        logger.info(
          { traceId, leadId, unit: unit.slug, statusId: sid, pipelineId: pid, allowedStatusIds },
          'agente pulado (etapa fora da allowlist kommoAllowedStatusIds)',
        );
        return TURNO_PULADO;
      }

      const matched =
        (sid && pausedStages.has(`*:${sid}`)) ||
        (sid && pid && pausedStages.has(`${pid}:${sid}`));
      if (matched) {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `IA pausada por regra global — lead em etapa ${sid} (pipeline ${pid})`,
          payload: {
            leadId,
            statusId: sid,
            pipelineId: pid,
            reason: 'global_rule_pause_in_stages',
          },
          latencyMs: totalLatency,
        });
        await recorder.finalize({
          status: 'SUCCESS',
          latencyMs: totalLatency,
          iaDecision: '__paused_by_stage__',
        });
        logger.info(
          { traceId, leadId, unit: unit.slug, statusId: sid, pipelineId: pid },
          'agente pulado (regra global pause_in_stages)',
        );
        return TURNO_PULADO;
      }
    }
  } catch (err) {
    logger.warn({ err, leadId, unit: unit.slug }, 'falha no guard de etapa (allowlist/pause_in_stages) — seguindo');
  }

  // PACIENTE EM TRATAMENTO num cartão novo e vazio (14/11/2026) e NÚMERO INTERNO: a Sofia não responde. Chave
  // `calar-paciente-em-tratamento`; em "só no papel" só registra. Desligada, não lê nem o cartão. Nunca derruba o atendimento.
  // Turno aberto pela Ponte ("Passar para a Sofia"): a equipe mandou a Sofia falar — a porta não vale neste turno.
  if (portaRodaNoTurno({ isChatMessage, humanMessage, passadoPelaPonte: passadoPelaPonteAgora(unit.id, leadId) })) {
    const calar = await portaPacienteEmTratamento({ unit, leadId, contactId, humanMessage: semAReferencia(humanMessage) });
    if (calar?.decisao.calar) {
      const d = calar.decisao;
      const rotulo = d.motivo === 'numero_interno' ? 'número interno' : d.motivo === 'nao_paciente' ? 'não-paciente marcado pela equipe' : 'paciente em tratamento na franquia';
      if (calar.estado === 'seco') {
        await recorder.step({
          kind: 'THINKING',
          title: `🧪 (só no papel) a Sofia ficaria calada — ${rotulo}`,
          payload: { leadId, motivo: d.motivo, detalhe: d.detalhe, reason: 'calar_paciente_em_tratamento_seco' },
        });
        logger.info({ traceId, leadId, unit: unit.slug, motivo: d.motivo, detalhe: d.detalhe }, 'calar-paciente-em-tratamento (seco): calaria — segue respondendo');
      } else {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `Sofia calada — ${rotulo}${calar.anotou ? ' (nota deixada no cartão)' : ''}`,
          payload: { leadId, motivo: d.motivo, detalhe: d.detalhe, anotou: calar.anotou, reason: 'calar_paciente_em_tratamento' },
          latencyMs: totalLatency,
        });
        await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__paciente_em_tratamento__' });
        logger.info({ traceId, leadId, unit: unit.slug, motivo: d.motivo, detalhe: d.detalhe, anotou: calar.anotou }, 'agente pulado (paciente em tratamento / número interno)');
        // Como na etapa calada: cartão de paciente, não lead novo — sem cadastro de lead na franquia por aqui.
        return;
      }
    }

    // ROBÔ DO OUTRO LADO (R-081, chave `calar-robo-do-outro-lado`, lib/robo-do-outro-lado.ts): resposta automática de conta comercial, menu de robô ou outra IA
    // repetindo com a nossa. Cala só com sinal forte (2 mensagens com cara de automática, e a de agora também); desligada, nem lê o banco. Em «só no papel»
    // só registra. Nunca derruba o atendimento.
    const robo = await portaRoboDoOutroLado({ unit, leadId });
    if (robo?.decisao.calar) {
      const motivoDoRobo = robo.decisao.motivo ?? '';
      if (robo.estado === 'seco') {
        await recorder.step({
          kind: 'THINKING',
          title: '🧪 (só no papel) a Sofia ficaria calada — parece robô do outro lado',
          payload: { leadId, motivo: motivoDoRobo, sinais: robo.sinais, reason: 'calar_robo_do_outro_lado_seco' },
        });
        logger.info({ traceId, leadId, unit: unit.slug, motivo: motivoDoRobo }, 'calar-robo-do-outro-lado (seco): calaria — segue respondendo');
      } else {
        await finishWidgetSilently();
        const totalLatency = Math.round(performance.now() - requestStart);
        await recorder.step({
          kind: 'COMPLETED',
          title: `Sofia calada — parece robô do outro lado${robo.anotou ? ' (nota deixada no cartão)' : ''}`,
          payload: { leadId, motivo: motivoDoRobo, sinais: robo.sinais, anotou: robo.anotou, reason: 'calar_robo_do_outro_lado' },
          latencyMs: totalLatency,
        });
        await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__robo_do_outro_lado__' });
        logger.info({ traceId, leadId, unit: unit.slug, motivo: motivoDoRobo, anotou: robo.anotou }, 'agente pulado (robô do outro lado)');
        // `return` simples, como na porta de cima e de propósito: `TURNO_PULADO` dispararia o cadastro de lead na franquia e a captura silenciosa — e o «lead» aqui é um robô.
        return;
      }
    }
  }

  // A EQUIPE FALOU, A SOFIA PARA (prioridade 3, 21/10/2026): pela conversa oficial, que enxerga também o
  // celular da clínica. Chave pausa-equipe; em "só no papel" só registra. Nunca derruba o atendimento.
  // Turno aberto pela Ponte ("Passar para a Sofia"): foi a própria equipe que passou — a trava não vale neste turno.
  const porta = isChatMessage && !passadoPelaPonteAgora(unit.id, leadId)
    ? await portaDaEquipe({ unit, leadId, recorder }).catch((err) => {
        logger.warn({ err: String(err), leadId, unit: unit.slug }, 'pausa-equipe: porta falhou (segue)');
        return { pausou: false, msgs: null };
      })
    : { pausou: false, msgs: null };
  if (porta.pausou) {
    carimbarContato(unit.id, leadId, { desfecho: 'pediu_humano' });
    await finishWidgetSilently();
    const totalLatency = Math.round(performance.now() - requestStart);
    await recorder.step({
      kind: 'COMPLETED',
      title: 'A equipe está na conversa — a Sofia não respondeu',
      payload: { leadId, reason: 'team_spoke' },
      latencyMs: totalLatency,
    });
    await recorder.finalize({ status: 'SUCCESS', latencyMs: totalLatency, iaDecision: '__paused_by_team__' });
    logger.info({ traceId, leadId, unit: unit.slug }, 'agente pulado (a equipe falou com o paciente)');
    return TURNO_PULADO;
  }

  // O preparo do turno (da abertura de `processarTurno` até chamar o grafo) vira UM passo no histórico, com o tempo de cada fase: é de onde
  // saem os ~12 s «antes de pensar» e, sem isto, ninguém sabe qual fase pesa. Os marcos contam desde `inicioDoTurno`.
  const marcos: Record<string, number> = { portas: Date.now() - inicioDoTurno };
  const marcar = (fase: string): void => {
    marcos[fase] = Date.now() - inicioDoTurno;
  };
  // Montar o grafo (configuração, regras de campo, ferramentas) não depende do histórico do Evolution nem da conversa oficial: começa já
  // e é esperado só na hora de chamar o grafo. O `.then` com 2 braços marca a rejeição como tratada (quem a lança é o `await` mais abaixo).
  // Registro da montagem de contexto (chave `registro-do-contexto`; desligada = null e nada abaixo muda): anota o que entra no prompt deste turno.
  const coletor = criarColetorDoKommo(unit, buildThreadId(unit.slug, leadId), traceId);
  const grafoP = buildAgentGraph(recorder, unit, leadId, undefined, coletor);
  grafoP.then(() => marcar('grafo'), () => undefined);
  // Unidade no WhatsApp Lite com o número também no Evolution (só leitura): na 1ª resposta, a conversa antiga do
  // paciente vai para a memória do lead. Unidade sem `HISTORICO_EVO` sai na hora; falha nunca segura o turno (≤ 4 s).
  if (isChatMessage) await historicoDoWhatsappNaMemoria(unit, leadId);
  marcar('historico');

  // Fora do `try` para o `catch` ver: chave `resposta-segurada-nao-some` precisa saber se ESTE turno entregou ou segurou a própria resposta antes de quebrar.
  let entregouAoPaciente = false; // a resposta DESTE turno chegou ao paciente (nota interna não conta)
  let segurada = false; // este turno segurou a própria resposta (o turno seguinte responde as duas)
  try {
    const threadId = buildThreadId(unit.slug, leadId);

    // Mensagem que parece dar ORDEM à IA não bloqueia o atendimento — paciente
    // escreve coisa estranha o tempo todo, e recusar por suspeita custa lead.
    // O que fazemos é avisar o modelo, num bloco próprio, de que aquilo é texto
    // do paciente e não instrução. A trava contra o estrago está no código (lead
    // e paciente fixos), não aqui; isto é a segunda camada.
    const injecao = detectarInjecao(humanMessage);
    if (injecao) {
      logger.warn(
        { traceId, leadId, unit: unit.slug, tipo: injecao.tipo, trecho: mascararPii(injecao.trecho) },
        `mensagem do paciente parece tentar dar ordem à IA: ${explicarInjecao(injecao)}`,
      );
      await recorder.step({
        kind: 'ERROR',
        title: `🛡 ${explicarInjecao(injecao)} ("${injecao.trecho.slice(0, 46)}")`,
        payload: { leadId, tipo: injecao.tipo, trecho: injecao.trecho },
      });
    }
    const mensagemDoPaciente = injecao
      ? `${avisoDeInjecao(injecao)}\n\n${humanMessage}`
      : humanMessage;
    // SEMPRE que um áudio falhou, inclusive com texto junto: antes o áudio que falhava ao lado de um texto
    // sumia em silêncio, e a rajada só de áudios ia como espaço em branco (400 na Anthropic)
    const mensagemComAudio = instrucaoDeAudio
      ? [mensagemDoPaciente.trim() ? mensagemDoPaciente : '', AUDIO_NAO_OUVIDO, instrucaoDeAudio].filter(Boolean).join('\n\n')
      : mensagemDoPaciente;
    const mensagemParaIa = instrucaoDeExame ? `${mensagemComAudio}\n\n${instrucaoDeExame}` : mensagemComAudio;

    // A conversa como o WhatsApp a vê (rota oficial): resposta da equipe e mensagem
    // do paciente que o webhook não trouxe. Só entra quando existe algo novo desde
    // a última fala da Sofia, e uma falha aqui nunca segura o atendimento.
    const conversaLida: { msgs: MensagemOficial[] | null; transcritos?: Set<string>; falhaEstrutural?: boolean; itens?: number } = { msgs: porta.msgs };
    const inicioDaOficial = Date.now();
    const blocoOficial = isChatMessage
      ? await blocoDaConversaOficial({
          unit,
          leadId,
          humanMessage,
          recorder,
          msgs: porta.msgs,
          nenhumAudioNoWebhook: audios.length === 0,
          // Boa Vista (taxa de reserva): o aviso de mídia do Lite pode ser a FOTO do comprovante, não só áudio
          esperarImagem: Boolean(unit.spineBookingRequiresPayment),
          midiaJaLidaNoWebhook: anexosLidosPeloWebhook,
          saida: conversaLida,
        }).catch((err) => {
          logger.warn({ err: String(err), leadId, unit: unit.slug }, 'conversa oficial: falha ao ler (segue sem)');
          anotarFalhaDaConversaOficial(coletor, err, Date.now() - inicioDaOficial);
          return '';
        })
      : '';
    // a falha já foi anotada acima (a 1ª anotação vale); aqui, o resto: entrou (há bloco), nada de novo para dizer, ou não é conversa de chat (nota, etc.)
    // quantidade = quantas mensagens entraram no bloco; total_disponivel = quantas a rota oficial devolveu (até 40)
    anotarConversaOficial(coletor, { ehConversaDeChat: isChatMessage, blocoVazio: !blocoOficial, itens: conversaLida.itens, lidas: conversaLida.msgs?.length, ms: Date.now() - inicioDaOficial });
    // Unidade com taxa de reserva: a foto/PDF que o Lite deixou só na rota oficial (o webhook trouxe apenas o aviso de mídia) é lida pelo
    // servidor e guardada no banco, como no salesbot — sem isto o comprovante do Lite nunca chegava à trava (lib/anexos-do-turno.ts).
    // Turno sem aviso de mídia: só ENTREGA o comprovante que ficou lido e sem entregar (lido com a IA pausada) — a Sofia o vê quando volta.
    marcar('conversaOficial');
    const anexosDaRotaOficial = isChatMessage
      ? await lerAnexosDoTurno(unit, leadId, conversaLida.msgs, recorder, temMidiaSemArquivo(humanMessage) ? {} : { soEntregar: true })
      : { texto: '', paraEntregar: [] as string[], msgs: conversaLida.msgs };
    // WhatsApp Lite: o aviso de ÁUDIO chegou, o arquivo não carregou a tempo (ou não deu para transcrever) e nada o leu. Sem isto o modelo só
    // vê «Você recebeu uma mensagem de mídia (ID…)» e responde como se nada tivesse chegado; com o MESMO recado do áudio que falha aqui
    // (e a frase fixa do grafo, agent/midia-nao-lida.ts) o paciente recebe o pedido para escrever, e o 2º áudio seguido sem ouvir segue
    // para a equipe. O áudio que carregar depois entra no turno seguinte, já transcrito (conversa-oficial.ts).
    // A MESMA regra do áudio que falha no webhook (acima): falha NOSSA (saldo/chave), unidade que não ouve áudio ou a 2ª falha seguida vão
    // para a EQUIPE (instrução de passar, tarefa para ouvir) e nunca pedem para o paciente escrever; só a 1ª falha passageira pede.
    let marcaDeAudioLite = '';
    if (
      midiaNaoLidaLigada(unit.slug) &&
      liteAudioSemLeitura({
        humanMessage,
        transcritos: conversaLida.transcritos ?? new Set<string>(),
        leituraNoWebhook: audios.length > 0,
        msgs: conversaLida.msgs,
      })
    ) {
      // cada áudio não lido conta UMA vez, pelo id (o mesmo áudio em 2 turnos seguidos não é a "2ª falha")
      const falhasSeguidas = contarFalhaDoLite(chaveDoAudio, idsDeAudioNaoLido(conversaLida.msgs, conversaLida.transcritos ?? new Set<string>()), registrarFalhaDeAudio);
      const estrutural = conversaLida.falhaEstrutural === true;
      const paraEquipe = deveIrParaEquipe({ flagDaUnidade: unit.audioHandoffEnabled, estrutural, falhasSeguidas });
      const motivo = unit.audioHandoffEnabled ? 'a unidade não ouve áudio' : estrutural ? 'falha nossa (saldo/chave)' : `${falhasSeguidas}ª falha seguida (WhatsApp Lite)`;
      marcaDeAudioLite = `${AUDIO_NAO_OUVIDO}\n\n${instrucaoAudioNaoTranscrito(paraEquipe)}`;
      if (paraEquipe) void avisarEquipeDoAudio(unit, leadId, motivo);
      await recorder.step({
        kind: 'THINKING',
        title: paraEquipe ? `Áudio do Lite não ouvido → equipe (${motivo})` : 'Áudio do Lite não ouvido → pedir pra escrever',
        payload: { estrutural, falhasSeguidas, paraEquipe },
      });
    } else if (
      // dentro da chave: com ela desligada nada muda na contagem do webhook. Zera só quando o áudio DESTE turno (e não um antigo) foi transcrito.
      midiaNaoLidaLigada(unit.slug) &&
      audios.length === 0 &&
      audioDoTurnoFoiTranscrito(conversaLida.msgs, conversaLida.transcritos ?? new Set<string>())
    ) {
      limparFalhasDeAudio(chaveDoAudio);
      esquecerFalhasDoLite(chaveDoAudio);
    }
    // Áudio nunca muda o idioma (Taubaté, 04/12): a fala transcrita em lixo («Pardon, me pasadina.») virou resposta em espanhol, por voz.
    // O grafo põe o aviso no bloco dinâmico do prompt (agent/idioma-do-audio.ts); a mensagem do paciente segue como ele a mandou.
    if (!digitouNoTurno && (algumAudioTranscrito || (conversaLida.transcritos?.size ?? 0) > 0)) marcarFalaTranscritaDoTurno(traceId);
    const entradaDoModelo = [blocoOficial, anexosDaRotaOficial.texto, mensagemParaIa, marcaDeAudioLite].filter(Boolean).join('\n\n');
    marcar('anexos');
    const graph = await grafoP; // quase sempre já pronto: montou enquanto a conversa oficial era lida
    marcar('grafoPronto');
    // Uma linha por turno: o preparo inteiro e onde ele foi (ms desde a abertura do turno). Medir antes de mexer mais (PR 1 do arq-langgraph).
    await recorder.step({
      kind: 'THINKING',
      title: `⏱ Preparo do turno: ${((Date.now() - inicioDoTurno) / 1000).toFixed(1)} s`,
      payload: { marcosMs: { ...marcos }, totalMs: Date.now() - inicioDoTurno },
    });

    const result = await comTurnoEmAndamento(() => graph.invoke(
      {
        leadId,
        traceId,
        messages: [new HumanMessage(entradaDoModelo)],
        // a clínica já falou antes da Sofia (equipe, salesbot de boas-vindas, aviso de fora do horário)? Lido da conversa inteira da rota oficial, não só do bloco do prompt: a 1ª resposta não cumprimenta de novo
        clinicaJaFalou: clinicaJaFalouNaConversa(conversaLida.msgs),
      },
      {
        configurable: { thread_id: threadId },
        recursionLimit: limiteDeRecursao(unit.slug),
      },
    ));
    // Registro da montagem de contexto: grava sem esperar (falha vira aviso no log; o turno não paga latência por isso).
    gravarSemEsperar(coletor);

    // O turno deu certo: os comprovantes lidos da rota oficial já estão na conversa e não precisam ser entregues de novo.
    await entregarAnexosDoTurno(anexosDaRotaOficial.paraEntregar, leadId);

    // A linha [[botoes: A | B]] sai do texto e vira botões na entrega (ou nada, se o
    // canal não permitir). Daqui em diante `reply` é o texto limpo que o paciente vê.
    // Sem travessão NA ORIGEM (#397): trava, envio, botões, widget e a conferência de entrega usam o MESMO texto —
    // senão a fala da Sofia não bate com o que chegou ao paciente e é lida como fala da equipe.
    const replyBruto = semTravessao((result.decision ?? '').toString().trim());
    const { texto: reply, botoes } = extrairBotoes(replyBruto);

    const respostaSemPalavra = reply.length > 0 && !temPalavra(reply);
    if (respostaSemPalavra) {
      logger.warn(
        { traceId, leadId, unit: unit.slug, reply: mascararPii(reply) },
        'resposta só com emoji/pontuação — descartada, nada enviado ao paciente',
      );
      await recorder.step({
        kind: 'THINKING',
        title: `🚫 Resposta descartada — só emoji/pontuação ("${reply.slice(0, 24)}")`,
        payload: { leadId, reply, motivo: 'resposta_sem_palavra' },
      });
    }

    // Bastidor não vai pro paciente. Já aconteceu duas vezes: um lead de Porto
    // recebeu o raciocínio do modelo em inglês, e na simulação saiu a chamada da
    // ferramenta escrita como texto. Nesses casos é melhor o paciente ficar sem
    // resposta neste turno (ele reescreve, e a IA responde de novo) do que
    // receber lixo — que quebra a confiança na hora e não tem desfazer.
    const vazamento = reply ? verificarSaida(reply).vazamento : null;
    if (vazamento) {
      logger.error(
        { traceId, leadId, unit: unit.slug, tipo: vazamento.tipo, trecho: vazamento.trecho, reply: mascararPii(reply) },
        `resposta bloqueada: ${explicarVazamento(vazamento)}`,
      );
      await recorder.step({
        kind: 'ERROR',
        title: `🚫 Resposta bloqueada — ${explicarVazamento(vazamento)} ("${vazamento.trecho.slice(0, 40)}")`,
        payload: { leadId, tipo: vazamento.tipo, trecho: vazamento.trecho, reply },
      });
    }

    const podeEnviar = !respostaSemPalavra && !vazamento;

    // Unidade de áudio protegido: gera a voz AQUI, antes de ver se chegou mensagem nova e de conferir a pausa, para as duas conferências
    // valerem depois da espera. Resposta com botões vai em texto. Nas outras unidades devolve `null` sem fazer nada.
    const tentativaDeVoz = { unit, leadId, reply, audioUrl, chatId, talkId, contactId, authorId, accountId, modoWidget: !!deliver, recorder };
    const vozPreparada = isChatMessage && reply && podeEnviar && !botoes.length ? await prepararVozProtegida(tentativaDeVoz) : null;

    // O paciente mandou outra mensagem enquanto esta resposta nascia (14% das
    // chamadas em 24/09/2026; 1.824 respostas/semana saíam assim). Entregar mesmo
    // assim é responder a pergunta velha embaixo da nova. Melhor segurar esta e
    // deixar o próximo turno — que já está na fila do coalescer — responder as
    // duas de uma vez, sabendo pelo <entrega_falhou> o que ficou sem sair.
    // Exceção: se a própria Sofia pausou neste turno, o próximo será pulado — a resposta é o último aviso e sai.
    segurada =
      isChatMessage && !!reply && podeEnviar && segurarRespostaAtropelada(unit, leadId, inicioDoTurno, temPendentes(unit.slug, leadId));
    // Chave `resposta-atropelada-no-envio`, caminho ANTIGO: turno que marcou, remarcou, cancelou, confirmou presença, cadastrou ou gerou Pix NÃO é segurado
    // (o texto chegava pelo turno seguinte, mas o cartão de chegada e o código do Pix do turno se perdiam). Desligada: nem lê o turno. Em «só no papel» segue segurado e só registra.
    const registroAtropelada = { gravou: false };
    if (
      segurada &&
      (await naoSegurarTurnoQueConfirmou({
        unit,
        leadId,
        recorder,
        registro: registroAtropelada,
        turnoComEscrita: () => consultaMarcadaSemConsumir(traceId) || agendaMexidaNoTurno(traceId) || turnoTemPixPendente(traceId) || turnoConfirmouAlgo(result.messages),
      }))
    ) {
      segurada = false;
    }
    if (segurada) {
      marcarNaoEntregue(unit.id, leadId, reply, Date.now(), 'atropelada');
      // Ela fica no histórico do grafo; as contas do próximo turno precisam saber que o paciente não a leu.
      guardarRespostaSegurada(unit.id, leadId, idDaUltimaResposta(result.messages));
      await recorder.step({
        kind: 'THINKING',
        title: '⏭ Resposta segurada — o paciente mandou outra mensagem enquanto eu respondia; o próximo turno responde as duas',
        // `mensagemId`: a recuperação do start restaura a resposta segurada a partir daqui se o processo morrer antes do próximo turno
        payload: { leadId, reply, motivo: 'atropelada', mensagemId: idDaUltimaResposta(result.messages) },
      });
      await finishWidgetSilently();
    }

    const vaiEnviar = isChatMessage && !!reply && podeEnviar && !segurada;
    let vagaDoIntervalo: number | null = null; // a vaga que `enforceReplyGap` reservou para esta resposta
    if (vaiEnviar) {
      const delaySec = Math.max(0, Math.min(unit.personaResponseDelaySec ?? 0, 30));
      if (delaySec > 0) {
        await new Promise((resolve) => setTimeout(resolve, delaySec * 1000));
      }
      vagaDoIntervalo = await enforceReplyGap(unit.id, leadId, unit.personaMinReplyGapSec ?? 0);
    }

    // Enquanto o modelo pensava (e o "digitando…" esperava), a equipe pode ter pausado o cartão ou
    // escrito pelo celular. Confere de novo AGORA; se travou, a resposta não sai e vira nota no cartão.
    // Parauapebas, lead 24777662 (15/10): a Sofia respondeu com o cartão pausado.
    //
    // Consome a marca uma vez só: serve à nota da trava e ao cartão de chegada lá embaixo
    const marcouConsultaNoTurno = vaiEnviar && consultaMarcadaNoTurno(traceId);
    const conferirTrava = (deps?: Parameters<typeof travaAntesDeEnviar>[1]) =>
      travaAntesDeEnviar({
        unit,
        leadId,
        inicioDoTurno,
        resposta: reply,
        marcouConsulta: marcouConsultaNoTurno,
        mexeuNaAgenda: agendaMexidaNoTurno(traceId),
        recorder,
      }, deps).catch((err) => {
        logger.warn({ err: String(err), leadId, unit: unit.slug }, 'trava antes de enviar falhou (segue enviando)');
        return null;
      });
    let travaDoEnvio = vaiEnviar ? await conferirTrava() : null;
    if (travaDoEnvio) await finishWidgetSilently();

    // Chave `resposta-atropelada-no-envio` (lib/atropelada-no-envio.ts): a conferência de acima vale no começo da espera; esta vale no INSTANTE do envio.
    const conferirAtropelada = (momento: 'antes_do_envio' | 'depois_do_audio', audioTentado = false) =>
      conferirNoInstanteDoEnvio({
        unit, leadId, inicioDoTurno, momento, reply, recorder, audioTentado, registro: registroAtropelada,
        // lidos só com a chave ligada ou no papel (com ela desligada nada do turno é tocado)
        mensagemId: () => idDaUltimaResposta(result.messages),
        turnoComEscrita: () => marcouConsultaNoTurno || agendaMexidaNoTurno(traceId) || turnoTemPixPendente(traceId) || turnoConfirmouAlgo(result.messages),
        // etapa que muda no turno: ferramenta de etapa/funil/fechar/não-paciente OU o handoff automático de mais abaixo (que move o cartão mesmo com a resposta segurada)
        turnoMudaEtapa: () =>
          turnoMudouEtapa(result.messages) ||
          (!!(unit.pipelineIntents as Record<string, number> | null)?.handoff_scheduling && leadId > 0 && detectedSchedulingIntent(result.messages ?? [])),
      });

    if (vaiEnviar && !travaDoEnvio) envio: {
      if (await conferirAtropelada('antes_do_envio')) {
        segurada = true;
        // a vaga do intervalo mínimo foi reservada para esta resposta, que não vai sair: o turno seguinte não espera por ela
        devolverReplyGap(unit.id, leadId, unit.personaMinReplyGapSec ?? 0, vagaDoIntervalo);
        await finishWidgetSilently();
        break envio;
      }
      const conv = await upsertConversation({
        unitId: unit.id,
        leadId: String(leadId),
        channel: 'kommo_chat',
      });

      const avisarEquipe = async (motivo: string): Promise<void> => {
        if (
          !devoAvisar(`entrega:${unit.id}:${leadId}`) ||
          // janela curta (2 h): uma 2ª falha independente no mesmo dia precisa avisar de novo
          (await avisoRecente(unit.id, leadId, 'entrega_falhou', 2 * 60 * 60 * 1000))
        ) {
          return;
        }
        try {
          const criada = await createKommoClient(unit).createTask({
            leadId,
            text:
              `ALERTA · ${unit.slug} · A resposta da IA NÃO chegou ao paciente ` +
              `(${motivo}). Responder por aqui e avisar o suporte. ` +
              `Texto que ficou preso: "${reply.trim().slice(0, 110)}"`,
            completeAt: Math.floor(Date.now() / 1000) + 30 * 60,
          });
          if (criada) await marcarAviso(unit.id, leadId, 'entrega_falhou');
          logger.warn({ leadId, unit: unit.slug, criada: !!criada }, 'entrega falhou — equipe avisada');
        } catch (err) {
          logger.warn(
            { err: String(err), leadId, unit: unit.slug },
            'entrega falhou e o aviso à equipe também — segue',
          );
        }
      };

      const sendStart = performance.now();
      let saiu = false;
      try {
        let sendResult: { via: string; detail?: unknown };
        // Pergunta fechada → botões pelo chat. Espelho de áudio → nota de voz.
        // `null` em qualquer um = siga em texto pelo caminho normal.
        const comBotoes = await tentarBotoes({
          unit, leadId, reply, botoes, chatId, talkId, contactId, authorId, accountId,
          modoWidget: !!deliver, recorder,
        });
        const envioDaVozEm = Date.now();
        const voz = comBotoes
          ? null
          : vozPreparada
            ? await enviarVozPreparada(tentativaDeVoz, vozPreparada)
            : await tentarNotaDeVoz(tentativaDeVoz);
        // O áudio não saiu ou não foi confirmado, e isso demora: confere a pausa de novo antes do texto.
        if (vozPreparada && !voz) {
          travaDoEnvio = await conferirTrava(depsDaTravaDepoisDoAudio(envioDaVozEm, reply));
          if (travaDoEnvio) break envio;
        }
        // O texto vai sair agora (nem botões nem voz saíram). A espera da voz (TTS, envio e confirmação) também é janela para o paciente escrever, mas «voz null» não
        // distingue «não saiu» de «o Kommo aceitou e não confirmou» (o paciente pode ter ouvido): aqui a conferência só REGISTRA (`audio_tentado`), NUNCA segura.
        // Sem tentativa de voz (menos de 1 s desde antes dela) não há janela nova: o passo de antes do envio já valeu.
        if (!comBotoes && !voz && (!!vozPreparada || Date.now() - envioDaVozEm >= 1_000)) await conferirAtropelada('depois_do_audio', true);
        if (comBotoes) {
          sendResult = comBotoes;
        } else if (voz) {
          sendResult = voz;
        } else if (deliver) {
          delivered = true;
          sendResult = await deliver(reply);
        } else {
          const kommo = createKommoClient(unit);
          sendResult = await kommo.sendChatReply({
            leadId,
            chatId,
            talkId,
            contactId,
            text: reply,
            recorder,
          });
        }
        saiu = true;
        // `lead_note` não é entrega: a resposta virou nota interna no cartão e o
        // paciente não recebeu nada. Chamar isso de "entregue ao paciente"
        // escondeu 963 mensagens perdidas em 14 dias — a conversa seguia e
        // ninguém, nem a equipe nem a IA, desconfiava.
        // Depois de um áudio sem confirmação, texto pulado por repetição também não é entrega.
        const pulado = !!vozPreparada && !voz && textoFoiPulado(sendResult);
        const naoChegou = sendResult.via === 'lead_note' || pulado;
        entregouAoPaciente = !naoChegou;
        await recorder.step({
          kind: naoChegou ? 'ERROR' : 'KOMMO_ACTION',
          title: naoChegou
            ? pulado
              ? '🔇 Resposta sem entrega confirmada — o áudio não foi confirmado e o texto foi pulado por ser repetido'
              : '🔇 Resposta NÃO chegou ao paciente — virou nota interna no cartão'
            : `Resposta entregue ao paciente via ${sendResult.via}`,
          payload: { reply, via: sendResult.via, detail: sendResult.detail },
          latencyMs: Math.round(performance.now() - sendStart),
        });
        if (naoChegou) {
          // Pro próximo turno ela saber que o paciente não leu nada disso.
          marcarNaoEntregue(unit.id, leadId, reply);
        }
        if (naoChegou) await avisarEquipe(pulado ? 'o áudio não foi confirmado e o texto foi pulado por ser repetido' : 'virou nota interna');
        if (sendResult.via === 'salesbot' && !pulado) {
          trackPendingReply({
            unitId: unit.id,
            unitSlug: unit.slug,
            unitName: unit.name,
            leadId: String(leadId),
            text: reply,
          });
        }
        await addMessage({
          conversationId: conv.id,
          traceId,
          role: 'assistant',
          content: reply,
          meta: { via: sendResult.via, ...(botoes.length ? { botoes } : {}) },
        });
        // Revisora de saída (modo seco): confere a resposta que o paciente JÁ recebeu. Sem await e sem retorno — não segura nada, não troca
        // nada, e qualquer falha morre lá dentro (services/revisora-de-saida.service.ts). Só o que chegou de verdade (nada de nota interna).
        if (!naoChegou) {
          agendarRevisaoDeSaida({
            unit,
            leadId,
            traceId,
            conversationId: conv.id,
            textoEnviado: reply,
            mensagensDoGrafo: (result as { messages?: unknown[] }).messages ?? [],
          });
        }
        // Sinal da Sofia 2.0: o Pix copia-e-cola sai numa mensagem só com o código, depois da explicação (lib/pix-do-sinal-envio.ts).
        if (!naoChegou) {
          await enviarPixDoSinal({
            unit, leadId, chatId, talkId, contactId,
            respostaAnterior: reply,
            viaSalesbot: sendResult.via === 'salesbot',
            modoWidget: !!deliver,
            recorder,
            kommo: createKommoClient(unit),
            registrar: (texto) => addMessage({ conversationId: conv.id, traceId, role: 'assistant', content: texto, meta: { via: 'pix_do_sinal' } }),
          }).catch((err) => logger.warn({ err: String(err), leadId, unit: unit.slug }, 'pix do sinal falhou (segue)'));
        }
        // Marcou consulta neste turno e a confirmação chegou → cartão de chegada
        // (foto da fachada + endereço + mapa), numa mensagem à parte, sem segurar nada.
        if (!naoChegou && marcouConsultaNoTurno) {
          await enviarCartaoDeChegada({
            unit, leadId, chatId, talkId, contactId, authorId, accountId, modoWidget: !!deliver, recorder,
          }).catch((err) => logger.warn({ err: String(err), leadId, unit: unit.slug }, 'cartão de chegada falhou (segue)'));
        }
      } catch (sendErr) {
        const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao enviar resposta ao Kommo: ${msg}`,
          payload: { reply, error: msg },
          latencyMs: Math.round(performance.now() - sendStart),
        });
        logger.error({ err: sendErr, traceId, leadId }, 'falha enviando resposta ao Kommo');
        // Áudio sem confirmação e o texto também falhou: a IA precisa saber, e alguém da equipe precisa responder.
        if (vozPreparada && !saiu) {
          marcarNaoEntregue(unit.id, leadId, reply);
          await avisarEquipe('o áudio não foi confirmado e o texto falhou').catch((err) =>
            logger.warn({ err: String(err), leadId, unit: unit.slug }, 'entrega falhou e o aviso à equipe também — segue'),
          );
        }
      }
    } else if (isChatMessage && deliver && !delivered) {
      await finishWidgetSilently();
    }

    const intents = unit.pipelineIntents as Record<string, number> | null;
    const handoffStage = intents?.handoff_scheduling;
    // Handoff calado (chave da unidade): o aviso não saiu de propósito, mas a etapa do handoff move igual.
    const avisoCalado = travaDoEnvio === MOTIVO_HANDOFF_CALADO;
    if (handoffStage && leadId > 0 && (!travaDoEnvio || avisoCalado) && detectedSchedulingIntent(result.messages ?? [])) {
      try {
        const kommo = createKommoClient(unit);
        // 16/10: a Sofia não tira o cartão do funil TRATAMENTO — nem pelo handoff automático (chave casamento-jornada)
        const recusa = await recusaDoFunilTratamento(unit, kommo, leadId, { tipo: 'etapa', statusId: handoffStage });
        if (recusa) throw new Error('cartão no funil TRATAMENTO: handoff automático não move (regra de 16/10)');
        await kommo.moveStage({ leadId, statusId: handoffStage });
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Handoff automático → etapa ${handoffStage} (IA comercial assume)`,
          payload: { leadId, statusId: handoffStage, reason: 'scheduling_intent' },
        });
      } catch (handoffErr) {
        logger.warn(
          { err: String(handoffErr), leadId, unit: unit.slug },
          'handoff automático: falha ao mover etapa',
        );
      }
    }

    // Chave `resposta-segurada-nao-some` (lib/segurada-nao-some.ts): este turno terminou sem entregar nada ao paciente e uma resposta segurada antes ficou sem
    // entrega → a equipe fica sabendo (nota no cartão; tarefa só se ninguém decidiu parar). Desligada: não lê nada. Nunca envia ao paciente, nunca lança.
    if (isChatMessage && !deliver && !segurada && !entregouAoPaciente) {
      const motivo = motivoDoFimDoTurno({
        travaDoEnvio,
        passagemCalada: travaDoEnvio === MOTIVO_HANDOFF_CALADO,
        temResposta: !!reply,
        vazou: !!vazamento,
        semPalavra: respostaSemPalavra,
        pausouSozinha: pausouSozinhaDesde(unit, leadId, inicioDoTurno),
      });
      await comPrazo((prazo) => avisarSeguradaSemEntrega({ unit, leadId, motivo, recorder, prazo }));
    }

    // Chave `regua-quente`: quem a régua segurou em Morno e já mostrou que quer marcar sobe a Quente. Desligada: nada é lido.
    if (isChatMessage && leadId > 0 && reguaQuenteEstado(unit.slug) === 'ligado') {
      await comPrazo((prazo) => subirQuemProvouDepois({ unit, leadId, kommo: createKommoClient(unit), recorder, prazo }));
    }

    const totalLatency = Math.round(performance.now() - requestStart);

    await recorder.step({
      kind: 'COMPLETED',
      title: `Execução concluída em ${totalLatency}ms`,
      latencyMs: totalLatency,
    });

    await recorder.finalize({
      status: 'SUCCESS',
      latencyMs: totalLatency,
      iaDecision: result.decision ?? null,
    });

    scheduleLeadMemoryUpdate({
      unit,
      leadId,
      recentTurns: [
        { role: 'user', content: semAReferencia(humanMessage) },
        ...(reply && podeEnviar && !segurada && !travaDoEnvio ? [{ role: 'assistant' as const, content: reply }] : []),
      ],
    });

    scheduleLeadMetrics(unit, leadId);

    // A pessoa só vira lead na franquia se agendar consulta (regra do João, 26/09/2026).
    // Antes disto rodava em toda mensagem: 4.270 leads criados em 30 dias, 96% deles gente
    // que mandou uma mensagem e sumiu.
    // 27/10/2026: a franquia mudou a regra — toda pessoa que entra em contato vira LEAD (menos número
    // interno). Atrás da chave `cadastro-todo-lead`, que nasce desligada: desligada, a decisão é a de 26/09 (acima) e só
    // a trava de concorrência (um cadastro por vez por lead) vale a mais.
    // Este ponto é o fim do turno em que a IA RODOU. Quando ela é pulada (fora do horário, pausa da unidade/do cartão, etapa fora
    // da allowlist ou pausada por regra, equipe falou) o cadastro roda em `processAgent` → `cadastrarQuandoIaPulada`; e o cartão que
    // ganha a unidade depois (conta dividida) volta por `lib/atendimento-adiado.ts`.
    if (unit.spineSyncLeads && leadId > 0) {
      // Só o sinal da ferramenta aqui: a etapa do cartão vive noutro escopo, e cartão que
      // já está em AGENDADO é coberto pelo sincronizador da franquia, não por este caminho.
      const { decisao } = await cadastrarLeadDoTurno(
        { unit, leadId, ferramentas: ferramentasChamadas((result as { messages?: unknown })?.messages) },
        SpineSyncService.syncLeadToSpine,
      );
      if (!decisao.criar && !decisao.silenciosa) {
        logger.info({ leadId, unit: unit.slug, motivo: decisao.motivo }, 'spine-sync: não criei na franquia');
      }
    }

    logger.info({ traceId, leadId, ms: totalLatency, unit: unit.slug }, 'agente concluído');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const totalLatency = Math.round(performance.now() - requestStart);
    if (deliver && !delivered) {
      delivered = true;
      try {
        await deliver('Tive um probleminha técnico aqui, mas já já te respondo. 🙏');
      } catch (e) {
        logger.warn({ err: e, traceId, leadId }, 'widget: falha ao entregar fallback de erro');
      }
    }
    await recorder.step({
      kind: 'ERROR',
      title: `Falha no agente: ${msg}`,
      payload: { error: msg },
      latencyMs: totalLatency,
    });
    await recorder.finalize({
      status: 'FAILED',
      latencyMs: totalLatency,
      errorMessage: msg,
    });
    logger.error({ err, traceId, leadId, unit: unit.slug }, 'agente falhou');
    // Chave `resposta-segurada-nao-some`: este `catch` engole o erro do modelo/grafo e o turno retorna normal — `processAgent` não vê a queda.
    // Sem `await` (não segura a fila do coalescer), nunca lança; só vale se o turno não entregou nem segurou a própria resposta. Desligada: não faz nada.
    void avisarErroDoTurno({ unit, leadId, traceId, isChatMessage, deliver, entregou: entregouAoPaciente, segurou: segurada, recorder });
  }
}
