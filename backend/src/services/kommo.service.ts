import axios, { AxiosError, type AxiosAdapter, type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { contextoDaSimulacao } from '../simulacao/contexto.js';
import { criarKommoSimulado } from '../simulacao/kommo-simulado.js';
import { semTravessao } from '../lib/sem-travessao.js';
import { ehDaConsultoria, responsavelDaTarefa, type UsuarioKommo } from '../lib/responsavel-da-tarefa.js';
import type { Unit } from '@prisma/client';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { ESPERAS_MS, jaSaiu, valeRetentar } from '../lib/reenvio-salesbot.js';
import { ESPERAS_REDE_MS, repetirNaRede } from '../lib/kommo-rede.js';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** quantas vezes a conexão já caiu nesta requisição (ver `lib/kommo-rede.ts`) */
    _quedasDeRede?: number;
    /** nunca repetir sozinho, mesmo com a conexão caindo — a fala da IA */
    semRepetirNaRede?: boolean;
    /** 403/429 desta leitura não aciona o freio global (`kommoBackoff`): ela é acessória e tem cache próprio */
    semFreio?: boolean;
  }
}
import { semCoracao } from '../lib/sem-coracao.js';
import { returnUrlDoKommoConfere } from '../lib/return-url-kommo.js';
import { preservandoSorrisoColorido, semCarinha, semCarinhaLigado } from '../lib/carinha-antiga.js';

export interface KommoCustomFieldValue {
  field_id: number;
  field_name?: string;
  field_code?: string | null;
  field_type?: string;
  /** `enum_id` só vem nos campos de lista (select, radiobutton, multiselect): é a opção que o cartão guarda. */
  values: Array<{ value: unknown; enum_id?: number | null }>;
}

export interface KommoLead {
  id: number;
  name: string;
  status_id: number;
  pipeline_id: number;
  loss_reason_id?: number | null;
  price?: number;
  responsible_user_id?: number;
  created_at?: number;
  updated_at?: number;
  /** Quando entrou em GANHO/PERDIDO (142/143). Some se o cartão sai de lá. */
  closed_at?: number | null;
  custom_fields_values?: KommoCustomFieldValue[] | null;
  _embedded?: {
    tags?: Array<{ id: number; name: string }>;
    contacts?: Array<{ id: number; is_main?: boolean }>;
  };
}

/** Um lead da caixa "Leads de entrada" (unsorted). `uid` é a chave de aceitar/vincular; `leadId` é o cartão provisório. */
export interface EntradaDoKommo {
  uid: string;
  pipelineId: number;
  /** chats, forms, sip, mail */
  categoria: string;
  /** epoch em segundos */
  criadoEm: number;
  leadId: number | null;
  contatoId: number | null;
}

/**
 * Uma conversa da caixa "Leads de entrada" como o conector a LÊ: com nome, telefone e canal (o `metadata` do Kommo).
 * Nada de texto da mensagem: isso é dado de saúde e só sai pela leitura de UM cartão.
 */
export interface ConversaNaEntrada {
  uid: string;
  /** o cartão provisório da conversa */
  leadId: number | null;
  contatoId: number | null;
  pipelineId: number;
  /** chats, forms, sip, mail */
  categoria: string;
  /** epoch em segundos */
  criadoEm: number;
  nome: string | null;
  telefone: string | null;
  /** `metadata.source_name` (ou o `source_name` da raiz) */
  origem: string | null;
  /** `metadata.service`: o canal (whatsapp, waba…) */
  canal: string | null;
}

/** Transmissão do WhatsApp (tela "Transmissões"). `filter.tag` traz os ids das etiquetas do segmento. */
export interface KommoTransmissao {
  id: number;
  name: string;
  status: string;
  scheduled_at?: number | null;
  chat_template_id?: number | null;
  filter?: { tag?: Array<string | number> } | null;
  stats?: {
    total_count?: number;
    sent?: number;
    delivered?: number;
    read?: number;
    responded?: number;
    failed?: number;
    cost?: number;
  } | null;
}

/** Modelo de mensagem (WABA ou rápida), com o status na Meta quando pedido `with=reviews`. */
export interface KommoChatTemplate {
  id: number;
  name: string;
  content?: string;
  /**
   * `waba` = modelo do WhatsApp (aprovado pela Meta); `amocrm` = modelo geral, texto livre (a "resposta pronta"
   * da Ponte). Conferido no dump de Açailândia de 07/10/2026: 47 `waba` + 40 `amocrm`.
   */
  type?: string | null;
  attachment?: unknown;
  buttons?: unknown[] | null;
  /** A API pública devolve em `_embedded.reviews` (conferido 07/10/2026); a rota /ajax, em `reviews`. */
  reviews?: Array<{ status?: string; source_id?: number }> | null;
  _embedded?: { reviews?: Array<{ status?: string; source_id?: number }> | null };
}

export interface KommoPipelineStatus {
  id: number;
  name: string;
  sort?: number;
  is_editable?: boolean;
  color?: string;
  type?: number;
}

export type KommoFieldType =
  | 'text'
  | 'textarea'
  | 'numeric'
  | 'monetary'
  | 'date'
  | 'birthday'
  | 'select'
  | 'multiselect'
  | 'radiobutton';

export const SUPPORTED_FIELD_TYPES: ReadonlySet<string> = new Set<KommoFieldType>([
  'text',
  'textarea',
  'numeric',
  'monetary',
  'date',
  'birthday',
  'select',
  'multiselect',
  'radiobutton',
]);

/** Uma tarefa como o GET /tasks devolve (só o que lemos). */
export interface KommoTarefa {
  id: number;
  text?: string | null;
  complete_till?: number | null;
  duration?: number | null;
  task_type_id?: number | null;
  entity_id?: number | null;
  entity_type?: string | null;
  responsible_user_id?: number | null;
  /** quem criou: 0 = integração/robô (alerta, guia, Sofia); id de usuário = gente. Ausente = não sabemos (tratar como gente). */
  created_by?: number | null;
  is_completed?: boolean;
  /** o resultado com que a tarefa foi concluída (só nas concluídas) */
  result?: { text?: string | null } | null;
}

export interface KommoTalk {
  talk_id: number;
  chat_id?: string | null;
  origin?: string | null;
  /** canal de entrada no Kommo (cada número de WhatsApp conectado tem o seu) */
  source_id?: number | null;
  is_read?: boolean;
  is_in_work?: boolean;
  created_at?: number;
  updated_at?: number;
  entity_id?: number;
  entity_type?: string | null;
  status?: string | null;
}

export interface KommoTalkMessage {
  id: string;
  type: 'incoming' | 'outgoing' | string;
  text?: string | null;
  created_at: number;
  author?: { type?: 'external' | 'internal' | 'bot' | string; id?: string | number; name?: string | null } | null;
  attachment?: { type?: string | null; link?: string | null; file_name?: string | null } | null;
  delivery_status?: string | null;
  message_type?: string | null;
}

export interface KommoLeadCustomField {
  id: number;
  name: string;
  type: KommoFieldType;
  code: string | null;
  enums: Array<{ id: number; value: string }>;
}

export interface KommoPipeline {
  id: number;
  name: string;
  is_main?: boolean;
  is_archive?: boolean;
  sort?: number;
  statuses: KommoPipelineStatus[];
}

export interface KommoCustomField {
  id: number;
  name: string;
  type: string;
  code?: string | null;
}

/** Uma etapa de um funil: 142/143 se repetem em todo funil, então a chave é SEMPRE o par. */
export interface EtapaDoFunil {
  pipeline_id: number;
  status_id: number;
}

/** Um campo de cartão da conta, como `listarCamposDoCartao` devolve (a Ponte usa). */
export interface CampoDoCartaoDaConta {
  id: number;
  name: string;
  type: string;
  enums: Array<{ id: number; value: string }>;
  sort?: number;
  /** "Apenas API": quem está na tela não vê nem preenche. */
  is_api_only?: boolean;
  /** Onde o Kommo exige o campo para ENTRAR na etapa pela tela (cumulativo: ver `ponte-guia.ts`). */
  required_statuses?: EtapaDoFunil[];
  /** Onde o campo fica escondido no cartão. */
  hidden_statuses?: EtapaDoFunil[];
}

export interface KommoSalesbot {
  id: number;
  name: string;
}

export interface KommoTag {
  id: number;
  name: string;
  color?: string | null;
}

export interface AddTagParams {
  leadId: number;
  tag?: string;
  tags?: string[];
}

export interface MoveStageParams {
  leadId: number;
  statusId: number;
  pipelineId?: number;
}

export interface KommoStepRecorder {
  step(args: {
    kind: 'KOMMO_ACTION' | 'ERROR';
    title: string;
    payload?: unknown;
    latencyMs?: number;
  }): Promise<void>;
}

export interface SendChatReplyParams {
  leadId: number;
  text: string;
  chatId: string | null;
  talkId: string | null;
  contactId: string | null;
  recorder?: KommoStepRecorder;
}

export type SendChatReplyVia = 'salesbot' | 'chat_message' | 'lead_note';

export interface SendChatReplyResult {
  via: SendChatReplyVia;
  detail?: unknown;
}

export class KommoApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | undefined,
    public readonly responseBody: unknown,
  ) {
    super(message);
    this.name = 'KommoApiError';
  }
}

export function temPalavra(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

export function stripEmojis(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}(‍\p{Extended_Pictographic})*[️‍]*/gu, '')
    .replace(/\p{Regional_Indicator}{2}/gu, '')
    .replace(/[️‍\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

const EMOJI_BMP_DOWNGRADE: ReadonlyMap<string, string> = new Map([
  ['🌙', '☾'], ['🌛', '☾'], ['🌜', '☾'], ['🌚', '☾'], ['🌝', '☾'],
  ['🌞', '☀'], ['🌅', '☀'], ['🌄', '☀'],
  ['😊', '☺'], ['😀', '☺'], ['😃', '☺'], ['😄', '☺'], ['🙂', '☺'], ['😁', '☺'],
  ['😢', '☹'], ['😞', '☹'], ['😔', '☹'], ['🙁', '☹'], ['😟', '☹'],
  // Coração saiu daqui: convertê-lo em ♥ era o motivo de a regra do prompt nunca
  // pegar. Quem remove agora é semCoracao(), no fim de downgradeEmoji.
  ['📞', '☎'], ['📱', '☎'], ['📲', '☎'],
  ['🏥', '⚕'], ['💊', '⚕'], ['💉', '⚕'], ['🩺', '⚕'], ['🩹', '⚕'],
  ['🌟', '★'], ['🌠', '★'], ['💫', '★'],
  ['👏', '✅'],
  ['📍', '➤'], ['🗺', '➤'],
  ['👨‍⚕️', '⚕'], ['👩‍⚕️', '⚕'], ['🧑‍⚕️', '⚕'],
  ['👍', '✔'], ['👌', '✔'], ['🙌', '✔'], ['🤝', '✔'],
  ['👎', '✖'],
  ['🕐', '⌚'], ['🕑', '⌚'], ['🕒', '⌚'],
  ['🔥', '※'], ['⚠', '⚠'],
  ['👉', '➤'], ['👈', '◀'], ['👇', '▼'], ['☝', '☝'],
  ['↗', '↗'], ['↘', '↘'],
  ['🎉', '✨'], ['🎊', '✨'], ['✨', '✨'],
  ['📅', '✎'], ['📆', '✎'], ['🗓', '✎'], ['📝', '✎'], ['✏', '✎'],
]);

/**
 * Converte o que a IA manda num campo `date`/`birthday` do Kommo pro epoch em segundos.
 *
 * BUG QUE ISTO CONSERTA (24/09/2026, caso da Cátia na Serra): a paciente pediu pra ser
 * chamada "depois do dia 05 de outubro", a IA gravou certinho `2026-10-05`, e o cartão
 * mostrou **04/10**. Motivo: `new Date('2026-10-05')` é meia-noite **UTC**, que em São Paulo
 * ainda é dia 4 às 21h — e o Kommo trunca pro início do dia no fuso da conta. Toda data que
 * a IA escrevia caía um dia antes: "Retomar em", "Data de alta", aniversário. O follow-up
 * saía um dia antes do combinado.
 *
 * Conserto: data pura (`YYYY-MM-DD`) vira **meio-dia UTC**. De UTC-11 a UTC+11 o meio-dia cai
 * sempre no mesmo dia do calendário, então o truncamento do Kommo devolve a data certa sem
 * precisar saber o fuso da unidade. Quem manda data COM hora (ISO completo) segue como antes:
 * ali a hora é informação, não ruído.
 */
export function epochDeCampoData(valor: string): number | null {
  const puro = valor.trim();
  // Só ISO. `Date.parse('05/10/2026')` não falha: devolve 01/05/2001 em silêncio, e aí o
  // cartão fica com uma data inventada — pior que campo vazio. Formato brasileiro cai fora.
  const soData = /^\d{4}-\d{2}-\d{2}$/.test(puro);
  const comHora = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(puro);
  if (!soData && !comHora) return null;
  const ms = Date.parse(soData ? `${puro}T12:00:00Z` : puro);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Caixinha (checkbox) do Kommo marcada? A API devolve `true`, `"1"`, `1` ou `"true"` conforme a conta.
 * Regra única: a Sofia (`isLeadFieldChecked`) e o painel da Ponte decidem "IA pausada" pela mesma função.
 */
export function caixinhaMarcada(raw: unknown): boolean {
  if (raw === true) return true;
  if (typeof raw === 'string') return raw === 'true' || raw === '1';
  if (typeof raw === 'number') return raw === 1;
  return false;
}

/**
 * Lê um valor em dinheiro do jeito que o modelo escreve.
 *
 * A IA transcreve o valor do comprovante como o paciente mandou: às vezes
 * `200`, às vezes `"R$ 200,00"`, às vezes `"1.250,50"`. O Kommo só aceita
 * número puro no PATCH. Devolve `null` quando não dá pra ler — quem chama
 * decide o que fazer, porque inventar um valor de pagamento é pior que falhar.
 */
export function paraNumero(value: string | number | string[]): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return null;
  const limpo = String(value)
    .replace(/R\$/gi, '')
    .replace(/\s/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '') // separador de milhar: 1.250,50 -> 1250,50
    .replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(limpo)) return null;
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

export function downgradeEmoji(text: string, slug?: string | null): string {
  // O ☺️ do fecho da confirmação (só onde a unidade o liga) atravessa o saneador inteiro — ver carinha-antiga.ts.
  return preservandoSorrisoColorido(slug, text, (t) => downgradeEmojiSaneado(t, slug));
}

function downgradeEmojiSaneado(text: string, slug?: string | null): string {
  // Onde a carinha antiga está desligada, o 😊 some em vez de virar ☺ — ver
  // carinha-antiga.ts. Antes do mapa, senão o ☺ já teria sido criado.
  let out = semCoracao(semCarinhaLigado(slug) ? semCarinha(text) : text);
  for (const [from, to] of EMOJI_BMP_DOWNGRADE) {
    if (out.includes(from)) out = out.replaceAll(from, to);
  }
  out = out.replace(/[\u{10000}-\u{10FFFF}]/gu, '');
  out = out.replace(/[︎️]/g, '');
  return semCarinhaLigado(slug) ? semCarinha(out) : out;
}

/**
 * O WhatsApp só renderiza nota de voz com este mime. Com `audio/ogg` puro o
 * arquivo chega como documento, mesmo que o handler diga `voice`.
 */
export const MIME_VOZ = 'audio/ogg; codecs=opus';

const INTER_CHUNK_DELAY_MS = Number(process.env.KOMMO_INTER_CHUNK_MS) || 1600;

/** Teto do Kommo pro `value` de cada handler `show` no continue do Salesbot. */
const WIDGET_SHOW_MAX_LEN = 80;

/**
 * Handler de áudio do Salesbot. Não está na documentação pública — foi lido do
 * "ver código" de um passo de áudio montado no designer do Kommo.
 *
 * DUAS COISAS PRECISAM ESTAR CERTAS, E AS DUAS SÃO SILENCIOSAS
 * -----------------------------------------------------------
 * 1. `text` VAZIO: com texto ou botão no mesmo passo, o Kommo manda o arquivo
 *    como anexo para download em vez de mensagem de voz.
 * 2. `type: 'voice'`, NÃO 'audio'. Com 'audio' o WhatsApp entrega um documento
 *    com ícone de arquivo e o paciente precisa baixar para ouvir. Medido em
 *    02/09/2026 com sete envios ao número do João: os que foram como 'voice'
 *    voltaram com status `played` (que só existe para nota de voz); os 'audio'
 *    pararam em `read`.
 *
 * O upload também importa: o arquivo tem de subir com
 * `audio/ogg; codecs=opus` — ver MIME_VOZ.
 *
 * E O HANDLER MUDA CONFORME O CAMINHO
 * -----------------------------------
 * Num passo de bot GUARDADO, o handler é `send_message` — provado em
 * 02/09/2026 com nota de voz entregue pelo número real da Imperatriz.
 * Já na resposta ao `return_url` do widget, o Kommo recusa esse mesmo
 * handler com `400 Unsupported handler code`, e o áudio caía em texto
 * sem ninguém perceber. Ali o handler é `send_external_message`.
 */
function montarHandlerDeAudio(audio: { uuid: string; name: string }): Record<string, unknown> {
  return {
    handler: 'send_external_message',
    params: {
      type: 'external',
      text: '',
      send_to_all_chat_sources: true,
      recipient: { type: 'all_contacts', way_of_communication: 'over_all' },
      attachments: [{ value: audio.uuid, type: 'voice', is_external: true, name: audio.name }],
      on_error: null,
    },
  };
}

/**
 * Com o teto de 80 o corte às vezes cai depois de uma palavrinha de ligação e o
 * balão termina em "…me contar, em", com o "português" indo pro balão seguinte.
 * Empurra essa órfã pro próximo balão quando couber.
 */
const PALAVRAS_ORFAS = new Set([
  'a', 'o', 'e', 'de', 'da', 'do', 'em', 'no', 'na', 'um', 'uma', 'os', 'as',
  'que', 'com', 'por', 'pra', 'para', 'ao', 'à', 'se', 'ou', 'meu', 'sua',
]);

function evitarOrfas(chunks: string[]): string[] {
  const out = [...chunks];
  for (let i = 0; i < out.length - 1; i++) {
    const palavras = out[i].split(' ');
    const ultima = palavras[palavras.length - 1]?.toLowerCase().replace(/[.,!?;:]$/, '') ?? '';
    if (palavras.length < 2 || !PALAVRAS_ORFAS.has(ultima)) continue;
    const movida = palavras.pop() as string;
    const candidato = `${movida} ${out[i + 1]}`;
    if (candidato.length > WIDGET_SHOW_MAX_LEN) continue;
    out[i] = palavras.join(' ').replace(/[,;]$/, '');
    out[i + 1] = candidato;
  }
  return out.filter((c) => c.trim().length > 0);
}

/**
 * Com o teto de 80 o corte às vezes deixa um resto minúsculo (um emoji, uma
 * palavra) sozinho num balão. Cola esse resto no balão anterior quando couber.
 */
function juntarSobras(chunks: string[]): string[] {
  const out: string[] = [];
  for (const chunk of chunks) {
    const anterior = out[out.length - 1];
    const cabe = anterior && `${anterior} ${chunk}`.length <= WIDGET_SHOW_MAX_LEN;
    if (chunk.length <= 12 && cabe) {
      out[out.length - 1] = `${anterior} ${chunk}`;
    } else {
      out.push(chunk);
    }
  }
  return out;
}

export function splitIntoChunks(text: string, maxLen: number): string[] {
  const clean = text.trim();
  if (clean.length === 0) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  let remaining = clean;

  while (remaining.length > maxLen) {
    let cut = maxLen;
    const slice = remaining.slice(0, maxLen);

    const candidatos: Array<{ em: number; inclui: number }> = [
      { em: slice.lastIndexOf('\n\n'), inclui: 0 },
      { em: slice.lastIndexOf('\n'), inclui: 0 },
      { em: slice.lastIndexOf('. '), inclui: 1 },
      { em: slice.lastIndexOf('? '), inclui: 1 },
      { em: slice.lastIndexOf('! '), inclui: 1 },
    ];
    const melhor = candidatos
      .filter((c) => c.em > maxLen * 0.12)
      .sort((a, b) => b.em - a.em)[0];

    if (melhor) {
      cut = melhor.em + melhor.inclui;
    } else {
      const lastSpace = slice.lastIndexOf(' ');
      if (lastSpace > maxLen * 0.35) cut = lastSpace;
    }
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return colarPedacosSemPalavra(chunks, maxLen);
}

function colarPedacosSemPalavra(chunks: string[], maxLen: number): string[] {
  if (chunks.length < 2) return chunks;
  const out: string[] = [];
  for (const pedaco of chunks) {
    const anterior = out[out.length - 1];
    if (anterior !== undefined && !temPalavra(pedaco)) {
      const junto = `${anterior} ${pedaco}`.trim();
      if (junto.length <= maxLen) out[out.length - 1] = junto;
      continue;
    }
    out.push(pedaco);
  }
  if (out.length > 1 && !temPalavra(out[0])) {
    const junto = `${out[0]} ${out[1]}`.trim();
    out.shift();
    if (junto.length <= maxLen) out[0] = junto;
  }
  return out;
}

const ENTREGA_DEDUP_TTL_MS = 10 * 60_000;
const entregasRecentes = new Map<string, number>();
function chaveEntrega(leadId: number, text: string): string {
  return `${leadId}|${text.trim().slice(0, 200)}`;
}
function entregaDuplicada(leadId: number, text: string): boolean {
  const agora = Date.now();
  if (entregasRecentes.size > 500) {
    for (const [k, t] of entregasRecentes) if (agora - t > ENTREGA_DEDUP_TTL_MS) entregasRecentes.delete(k);
  }
  const anterior = entregasRecentes.get(chaveEntrega(leadId, text));
  return !!anterior && agora - anterior < ENTREGA_DEDUP_TTL_MS;
}
function registrarEntrega(leadId: number, text: string): void {
  entregasRecentes.set(chaveEntrega(leadId, text), Date.now());
}

function normalizeEnumLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveEnumId(
  label: string,
  enums: ReadonlyArray<{ id: number; value: string }>,
): number | null {
  if (enums.length === 0) return null;
  const exact = enums.find((e) => e.value === label);
  if (exact) return exact.id;
  const norm = normalizeEnumLabel(label);
  const fuzzy = enums.find((e) => normalizeEnumLabel(e.value) === norm);
  return fuzzy ? fuzzy.id : null;
}

interface KommoCreds {
  /** Só pra decidir coisas por unidade na hora do envio (ex.: tirar a carinha ☺). */
  slug: string | null;
  subdomain: string;
  accessToken: string;
  salesbotId: number | null;
  replyFieldId: number | null;
  bypassSalesbot: boolean;
  salesbotExecuteEnabled: boolean;
}

function credsFromUnit(
  unit: Partial<Pick<Unit, 'slug'>> &
    Pick<
      Unit,
      | 'kommoSubdomain'
      | 'kommoAccessToken'
      | 'kommoSalesbotId'
      | 'kommoReplyFieldId'
      | 'kommoBypassSalesbot'
      | 'kommoSalesbotExecuteEnabled'
    >,
): KommoCreds {
  if (!unit.kommoSubdomain || !unit.kommoAccessToken) {
    throw new Error('Unit sem credenciais Kommo configuradas');
  }
  return {
    slug: unit.slug ?? null,
    subdomain: unit.kommoSubdomain,
    accessToken: unit.kommoAccessToken,
    salesbotId: unit.kommoSalesbotId,
    replyFieldId: unit.kommoReplyFieldId,
    bypassSalesbot: unit.kommoBypassSalesbot ?? false,
    salesbotExecuteEnabled: unit.kommoSalesbotExecuteEnabled ?? false,
  };
}

function credsFromEnv(): KommoCreds {
  return {
    slug: null,
    subdomain: env.KOMMO_SUBDOMAIN,
    accessToken: env.KOMMO_ACCESS_TOKEN,
    salesbotId: env.KOMMO_SALESBOT_ID ?? null,
    replyFieldId: env.KOMMO_REPLY_FIELD_ID ?? null,
    bypassSalesbot: false,
    salesbotExecuteEnabled: false,
  };
}

const KOMMO_MIN_GAP_MS = 180;
let kommoNextSlot = 0;

async function kommoAcquireSlot(): Promise<void> {
  const now = Date.now();
  const slot = kommoNextSlot > now ? kommoNextSlot : now;
  kommoNextSlot = slot + KOMMO_MIN_GAP_MS;
  const wait = slot - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

/**
 * Quanto uma chamada nova ao Kommo esperaria AGORA na fila única (todas as contas dividem o mesmo relógio de 180 ms). Só leitura:
 * serve para os logs dizerem se a fila está saturada (centenas de ms = folga; dezenas de segundos = backlog).
 */
export function kommoAtrasoDaFilaMs(agora: number = Date.now()): number {
  return Math.max(0, kommoNextSlot - agora);
}

/** O corpo do 403 diz que falta escopo/permissão no token (não é bloqueio por excesso de chamadas). */
export function eh403DeEscopo(corpo: unknown): boolean {
  if (corpo == null) return false;
  const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
  return /invalid scope|insufficient scope|scope/i.test(texto);
}

function kommoBackoff(retryAfterSec?: number): void {
  const ms = Math.min(Math.max((retryAfterSec ?? 5) * 1000, 2000), 60_000);
  const alvo = Date.now() + ms;
  if (alvo > kommoNextSlot) kommoNextSlot = alvo;
}

/** Para a gravação da fala da IA: quem decide repetir é o próprio `runSalesbot` (que confere a conversa antes). */
const SEM_REPETIR_NA_REDE: AxiosRequestConfig = { semRepetirNaRede: true };

/** `adapter` e `esperar` existem só para o teste simular a queda de conexão sem rede de verdade. */
export function buildHttp(
  creds: KommoCreds,
  opcoes: { adapter?: AxiosAdapter; esperar?: (ms: number) => Promise<void> } = {},
): AxiosInstance {
  const esperar = opcoes.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const http = axios.create({
    baseURL: `https://${creds.subdomain}.kommo.com/api/v4`,
    timeout: 15_000,
    ...(opcoes.adapter ? { adapter: opcoes.adapter } : {}),
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'application/json',
      'Accept-Charset': 'utf-8',
    },
    responseType: 'json',
  });

  http.interceptors.request.use(async (config) => {
    await kommoAcquireSlot();
    (config as { metadata?: { start: number } }).metadata = { start: performance.now() };
    if (config.data && typeof config.data === 'object') {
      const json = JSON.stringify(config.data);
      const hasEmoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(json);
      if (hasEmoji) {
        const bytes = Buffer.byteLength(json, 'utf8');
        logger.debug(
          {
            url: config.url,
            method: config.method,
            jsonLen: json.length,
            bytes,
            preview: json.slice(0, 200),
          },
          'kommo http: payload contém emoji, mandando como UTF-8',
        );
      }
    }
    return config;
  });
  http.interceptors.response.use(
    (response) => {
      const meta = (response.config as { metadata?: { start: number } }).metadata;
      if (meta) {
        logger.debug(
          { method: response.config.method, url: response.config.url, ms: Math.round(performance.now() - meta.start) },
          'kommo http ok',
        );
      }
      return response;
    },
    async (error: AxiosError) => {
      const status = error.response?.status;
      // Conexão caiu (keep-alive que o Kommo já tinha fechado, timeout): repete na hora, só GET/PATCH/PUT/DELETE.
      // A nova tentativa passa pelo interceptor de novo — se falhar de vez, é ela que registra o erro, uma vez só.
      const cfg = error.config;
      const feitas = cfg?._quedasDeRede ?? 0;
      if (cfg && !cfg.semRepetirNaRede && repetirNaRede({ method: cfg.method, status, code: error.code, message: error.message }, feitas)) {
        cfg._quedasDeRede = feitas + 1;
        logger.info(
          { method: cfg.method, url: cfg.url, code: error.code, tentativa: feitas + 1 },
          'kommo http: conexão caiu — repetindo',
        );
        await esperar(ESPERAS_REDE_MS[feitas]);
        return http.request(cfg);
      }
      // 403 de ESCOPO ("Invalid scope": o token não tem permissão para aquela rota) é da conta, não é o Kommo pedindo
      // para frear — não pode congelar as outras unidades. 403 sem essa marca (bloqueio por excesso) e 429 seguem freando.
      if ((status === 429 || (status === 403 && !eh403DeEscopo(error.response?.data))) && !cfg?.semFreio) {
        const ra = Number((error.response?.data as { retry_after?: number } | undefined)?.retry_after);
        kommoBackoff(Number.isFinite(ra) ? ra : status === 403 ? 30 : undefined);
      }
      logger.warn(
        {
          method: error.config?.method,
          url: error.config?.url,
          status,
          body: error.response?.data,
        },
        'kommo http error',
      );
      return Promise.reject(error);
    },
  );
  return http;
}

function wrapAxiosError(err: unknown, context: string): never {
  if (axios.isAxiosError(err)) {
    throw new KommoApiError(`${context}: ${err.message}`, err.response?.status, err.response?.data);
  }
  throw err;
}

/** Uma mudança de coluna (`lead_status_changed`) já lida. `por` 0 = integração/robô. */
export interface MudancaDeEtapaDoKommo {
  id: string;
  leadId: number;
  nome: string | null;
  por: number;
  em: number;
  de: { pipelineId: number; statusId: number } | null;
  para: { pipelineId: number; statusId: number } | null;
}

/** Nota do cartão como a API v4 devolve. `created_by` 0 = integração/robô. */
export interface NotaKommo {
  id: number;
  note_type: string;
  created_by: number;
  created_at: number;
  params?: { text?: string; service?: string; phone?: string; duration?: number; original_name?: string } | null;
}

const USUARIOS_VALIDADE_MS = 6 * 60 * 60_000;
/** Conta cujo token não lista usuários (403 em Parauapebas/Imperatriz): não tenta de novo a cada tarefa. */
const USUARIOS_FALHA_MS = 60 * 60_000;
const usuariosPorConta = new Map<string, { usuarios: Promise<UsuarioKommo[] | null>; ate: number }>();

export class KommoClient {
  constructor(private readonly creds: KommoCreds, private readonly http: AxiosInstance) {}

  private driveUrl: string | null = null;

  get subdomain(): string {
    return this.creds.subdomain;
  }

  /** O host do Drive varia por conta (drive-b, drive-c…), então vem da API. */
  private async getDriveUrl(): Promise<string> {
    if (this.driveUrl) return this.driveUrl;
    const { data } = await this.http.get<{ drive_url?: string }>('/account', {
      params: { with: 'drive_url' },
    });
    if (!data?.drive_url) throw new Error('conta Kommo sem drive_url');
    this.driveUrl = data.drive_url;
    return this.driveUrl;
  }

  /**
   * Sobe um arquivo pro Drive do Kommo e devolve o uuid, que é o que o handler
   * `send_message` espera em `attachments[].value`.
   *
   * São dois passos: abre uma sessão de upload (autenticada) e joga os bytes na
   * `upload_url` que ela devolve — essa segunda chamada NÃO leva Authorization,
   * o token já vai embutido na própria URL.
   */
  async uploadToDrive(bytes: Buffer, fileName: string, contentType: string): Promise<string> {
    return (await this.uploadToDriveDetalhado(bytes, fileName, contentType)).uuid;
  }

  /**
   * Igual ao `uploadToDrive`, mas devolve também o `version_uuid` — o serviço de chat
   * do Kommo (amojo) exige os dois para anexar o arquivo a uma mensagem de voz.
   */
  async uploadToDriveDetalhado(
    bytes: Buffer,
    fileName: string,
    contentType: string,
  ): Promise<{ uuid: string; versionUuid: string | null; download: string | null; size: number }> {
    const t0 = performance.now();
    try {
      const driveUrl = await this.getDriveUrl();
      const { data: session } = await axios.post<{ upload_url: string }>(
        `${driveUrl}/v1.0/sessions`,
        { file_name: fileName, file_size: bytes.length, content_type: contentType },
        {
          headers: { Authorization: `Bearer ${this.creds.accessToken}` },
          timeout: 20_000,
        },
      );
      const { data: file } = await axios.post<{
        uuid?: string;
        version_uuid?: string;
        size?: number;
        _links?: { download?: { href?: string } };
      }>(session.upload_url, bytes, {
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 60_000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });
      if (!file?.uuid) throw new Error('upload sem uuid na resposta');
      logger.info(
        { fileName, bytes: bytes.length, uuid: file.uuid, ms: Math.round(performance.now() - t0) },
        'kommo drive: arquivo enviado',
      );
      return {
        uuid: file.uuid,
        versionUuid: file.version_uuid ?? null,
        download: file._links?.download?.href ?? null,
        size: file.size ?? bytes.length,
      };
    } catch (err) {
      wrapAxiosError(err, `uploadToDrive(${fileName})`);
    }
  }

  /**
   * Telefone de vários contatos de uma vez (`filter[id][]`), em vez de um GET por contato: o limitador
   * do Kommo é um só pro processo, e cada chamada a mais atrasa a Sofia. Lotes de 50 porque o filtro
   * vai na URL (250 ids passam de 7 mil caracteres; proxy recusa) — mesmo motivo do `listLeadsPorIds`.
   * Contato sem telefone simplesmente não aparece no mapa.
   */
  async telefonesDosContatos(ids: number[]): Promise<Map<number, string>> {
    const m = new Map<number, string>();
    const unicos = [...new Set(ids.filter((n) => Number.isFinite(n) && n > 0))];
    for (let i = 0; i < unicos.length; i += 50) {
      const lote = unicos.slice(i, i + 50);
      try {
        const { data } = await this.http.get<
          { _embedded?: { contacts?: Array<{ id: number; custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: string }> }> | null }> } } | ''
        >('/contacts', { params: { 'filter[id]': lote, limit: 50 } });
        for (const c of (data && data._embedded?.contacts) || []) {
          const tel = c.custom_fields_values?.find((f) => f.field_code === 'PHONE')?.values?.[0]?.value;
          if (typeof tel === 'string' && tel.trim()) m.set(c.id, tel.trim());
        }
      } catch (err) {
        wrapAxiosError(err, `telefonesDosContatos(${lote.length})`);
      }
    }
    return m;
  }

  /** Nome e telefone de vários contatos de uma vez — mesmos lotes de 50 do `telefonesDosContatos`. */
  async contatosBasicos(ids: number[]): Promise<Map<number, { nome: string | null; telefone: string | null }>> {
    const m = new Map<number, { nome: string | null; telefone: string | null }>();
    const unicos = [...new Set(ids.filter((n) => Number.isFinite(n) && n > 0))];
    for (let i = 0; i < unicos.length; i += 50) {
      const lote = unicos.slice(i, i + 50);
      try {
        const { data } = await this.http.get<
          | {
              _embedded?: {
                contacts?: Array<{ id: number; name?: string; custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: string }> }> | null }>;
              };
            }
          | ''
        >('/contacts', { params: { 'filter[id]': lote, limit: 50 } });
        for (const c of (data && data._embedded?.contacts) || []) {
          const tel = c.custom_fields_values?.find((f) => f.field_code === 'PHONE')?.values?.[0]?.value;
          m.set(c.id, {
            nome: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : null,
            telefone: typeof tel === 'string' && tel.trim() ? tel.trim() : null,
          });
        }
      } catch (err) {
        wrapAxiosError(err, `contatosBasicos(${lote.length})`);
      }
    }
    return m;
  }

  /**
   * Cartões com uma etiqueta, com os contatos. A v4 ignora `filter[tags]`, então a busca vai por `query` (que
   * acha o nome da etiqueta) e o filtro exato é feito aqui — `query` também casa nome e campo de texto.
   */
  async listLeadsComEtiqueta(etiqueta: string, maxPaginas = 10): Promise<KommoLead[]> {
    const out: KommoLead[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } } | ''>('/leads', {
          params: { query: etiqueta, limit: 250, page, with: 'contacts' },
        });
        const lote = (data && data._embedded?.leads) || [];
        out.push(...lote.filter((l) => (l._embedded?.tags ?? []).some((t) => t.name === etiqueta)));
        if (lote.length < 250) break;
      } catch (err) {
        wrapAxiosError(err, `listLeadsComEtiqueta(${etiqueta}, p${page})`);
      }
    }
    return out;
  }

  /**
   * As transmissões (envio em massa pelo WhatsApp) — a mesma lista da tela "Transmissões", com o relatório
   * que a Meta devolve (enviadas, entregues, lidas, respondidas, falhas, custo em US$). Devolve null quando a
   * conta não deixa ler com o token: aí quem chama usa outra fonte, em vez de mostrar zero.
   */
  async listTransmissoes(): Promise<KommoTransmissao[] | null> {
    const out: KommoTransmissao[] = [];
    for (const status of ['completed', 'in_progress', 'scheduled', 'stopped']) {
      try {
        const { data } = await this.http.get<{ _embedded?: { broadcasting?: KommoTransmissao[] } } | ''>('/broadcasting', {
          params: { status, limit: 250 },
        });
        out.push(...((data && data._embedded?.broadcasting) || []));
      } catch (err) {
        const st = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (st === 401 || st === 403 || st === 404) return null;
        wrapAxiosError(err, `listTransmissoes(${status})`);
      }
    }
    return out;
  }

  /**
   * Mensagens de chat (entrada e saída) de vários contatos desde `desdeUnix`. O chat mora no CONTATO — por
   * lead a API devolve 204 —, mas cada evento volta com o `entity_id` do CARTÃO. `por` = id do usuário do
   * Kommo que escreveu; 0 = robô, Sofia ou transmissão.
   */
  async eventosDeChat(contatos: number[], desdeUnix: number): Promise<Array<{ leadId: number; tipo: 'entrada' | 'saida'; em: number; por: number }>> {
    const out: Array<{ leadId: number; tipo: 'entrada' | 'saida'; em: number; por: number }> = [];
    const unicos = [...new Set(contatos.filter((n) => Number.isFinite(n) && n > 0))];
    for (let i = 0; i < unicos.length; i += 10) {
      const lote = unicos.slice(i, i + 10);
      for (let page = 1; page <= 20; page++) {
        try {
          const { data } = await this.http.get<
            { _embedded?: { events?: Array<{ type?: string; entity_id?: number; created_at?: number; created_by?: number }> } } | ''
          >('/events', {
            params: {
              'filter[entity]': 'contact',
              'filter[entity_id]': lote,
              'filter[type]': ['incoming_chat_message', 'outgoing_chat_message'],
              'filter[created_at][from]': desdeUnix,
              limit: 100,
              page,
            },
          });
          const evs = (data && data._embedded?.events) || [];
          for (const e of evs) {
            if (typeof e.entity_id !== 'number' || typeof e.created_at !== 'number') continue;
            out.push({ leadId: e.entity_id, tipo: e.type === 'incoming_chat_message' ? 'entrada' : 'saida', em: e.created_at, por: e.created_by ?? 0 });
          }
          if (evs.length < 100) break;
        } catch (err) {
          wrapAxiosError(err, `eventosDeChat(${lote.length}, p${page})`);
        }
      }
    }
    return out;
  }

  /**
   * Quais cartões tiveram mensagem de chat desde `desdeUnix`, com a hora da última de cada lado (UMA consulta de eventos da conta,
   * sem filtrar por contato). Só leitura. LANÇA se o Kommo falhar ou se passar de `maxPaginas` (leitura pela metade nunca vira «sem
   * mensagem nova»): quem chama precisa de lista completa para dizer que uma conversa não mudou.
   */
  async leadsComMensagemDesde(desdeUnix: number, maxPaginas = 60): Promise<Map<number, { entradaEm: number; saidaEm: number }>> {
    const out = new Map<number, { entradaEm: number; saidaEm: number }>();
    for (let page = 1; ; page++) {
      if (page > maxPaginas) throw new Error(`leadsComMensagemDesde: mais de ${maxPaginas} páginas de eventos — leitura incompleta`);
      try {
        const { data, status } = await this.http.get<
          { _embedded?: { events?: Array<{ type?: string; entity_id?: number; entity_type?: string; created_at?: number }> } } | ''
        >('/events', {
          params: {
            'filter[type]': ['incoming_chat_message', 'outgoing_chat_message'],
            'filter[created_at][from]': desdeUnix,
            limit: 100,
            page,
          },
          semFreio: true,
        });
        if (status === 204 || !data) break;
        const evs = data._embedded?.events ?? [];
        for (const e of evs) {
          if (e.entity_type !== 'lead' || typeof e.entity_id !== 'number' || typeof e.created_at !== 'number') continue;
          const at = out.get(e.entity_id) ?? { entradaEm: 0, saidaEm: 0 };
          if (e.type === 'incoming_chat_message') at.entradaEm = Math.max(at.entradaEm, e.created_at);
          else at.saidaEm = Math.max(at.saidaEm, e.created_at);
          out.set(e.entity_id, at);
        }
        if (evs.length < 100) break;
      } catch (err) {
        wrapAxiosError(err, `leadsComMensagemDesde(p${page})`);
      }
    }
    return out;
  }

  /** Modelos de mensagem da conta, com o status de aprovação na Meta. */
  async listChatTemplates(maxPaginas = 4): Promise<KommoChatTemplate[]> {
    const out: KommoChatTemplate[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<
          { _embedded?: { chat_templates?: KommoChatTemplate[] }; _links?: { next?: unknown } } | ''
        >('/chats/templates', { params: { limit: 250, page, with: 'reviews' } });
        out.push(...((data && data._embedded?.chat_templates) || []));
        // O tamanho da página é do Kommo, não nosso: só para quando ele disser que não há próxima.
        if (!data || !data._links?.next) break;
      } catch (err) {
        wrapAxiosError(err, `listChatTemplates(p${page})`);
      }
    }
    return out;
  }

  /**
   * Nome, telefones e cartões de um contato numa chamada só (`with=leads`) — para a Ponte: a franquia (nome e
   * telefone), o primeiro nome das respostas prontas e o aviso de cartão duplicado. `null` = não consegui
   * perguntar (não é "contato sem nada").
   */
  async contatoComCartoes(
    contactId: number,
  ): Promise<{ id: number; nome: string | null; telefone: string | null; telefones: string[]; leadIds: number[] } | null> {
    try {
      const { data } = await this.http.get<
        | {
            id?: number;
            name?: string;
            custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: string }> }> | null;
            _embedded?: { leads?: Array<{ id?: number }> };
          }
        | ''
      >(`/contacts/${contactId}`, { params: { with: 'leads' } });
      if (!data) return null;
      const campo = data.custom_fields_values?.find((f) => f.field_code === 'PHONE');
      const telefones = (campo?.values ?? []).map((v) => (typeof v.value === 'string' ? v.value.trim() : '')).filter(Boolean);
      return {
        id: contactId,
        nome: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : null,
        telefone: telefones[0] ?? null,
        telefones,
        leadIds: (data._embedded?.leads ?? []).map((l) => l.id).filter((id): id is number => typeof id === 'number'),
      };
    } catch {
      return null;
    }
  }

  /** Ids de todos os cartões de um contato. `null` = não consegui perguntar (não é "nenhum"). */
  async leadsDoContato(contactId: number): Promise<number[] | null> {
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: Array<{ id?: number }> } } | ''>(`/contacts/${contactId}`, {
        params: { with: 'leads' },
      });
      return ((data && data._embedded?.leads) || []).map((l) => l.id).filter((id): id is number => typeof id === 'number');
    } catch {
      return null;
    }
  }

  async getContactPhone(contactId: number): Promise<string | null> {
    return (await this.getContactBasico(contactId)).telefone;
  }

  /**
   * Telefone do contato, FALHANDO de verdade quando o Kommo não responde (`getContactBasico` devolve `null` nos dois casos: «sem telefone» e «não li»).
   * Quem decide se o contato é paciente (o robô do convite ao WhatsApp) não pode tomar «não li» por «contato sem telefone».
   */
  async getContactPhoneOuErro(contactId: number): Promise<string | null> {
    try {
      const { data } = await this.http.get<{ custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: string }> }> }>(`/contacts/${contactId}`);
      const tel = data?.custom_fields_values?.find((f) => f.field_code === 'PHONE')?.values?.[0]?.value;
      return typeof tel === 'string' && tel.trim() ? tel.trim() : null;
    } catch (err) {
      wrapAxiosError(err, `getContactPhoneOuErro(${contactId})`);
    }
  }

  /**
   * Contatos que a busca do Kommo devolve para um texto, com os leads deles junto.
   *
   * ATENÇÃO a quem for usar isto para casar paciente: o `query` do Kommo é busca TEXTUAL
   * e difusa — ela casa pedaço de nome, de telefone, de e-mail, e devolve gente que só
   * se parece com o que você pediu. Ela SUGERE; ela não confirma. Quem chama precisa
   * conferir o telefone devolvido contra o que procurava antes de tratar como a mesma
   * pessoa. Apontar o cartão errado é pior do que não achar cartão nenhum.
   *
   * Devolve `[]` quando o Kommo respondeu e não achou nada (204), e **`null` quando a
   * consulta falhou** — token vencido, 429, rede. A diferença importa: quem chama usa
   * isto pra dizer "este paciente não tem cartão", e confundir "o Kommo disse que não
   * existe" com "não consegui perguntar" é como se afirma com confiança uma coisa que
   * ninguém verificou. Foi exatamente esse erro que criou o bug de 25/09.
   */
  async buscarContatos(
    texto: string,
    limite = 10,
  ): Promise<Array<{ id: number; nome: string | null; telefone: string | null; telefones: string[]; leadIds: number[] }> | null> {
    const termo = texto.trim();
    if (!termo) return [];
    try {
      const { data } = await this.http.get<{
        _embedded?: {
          contacts?: Array<{
            id?: number;
            name?: string;
            custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: string }> }>;
            _embedded?: { leads?: Array<{ id?: number }> };
          }>;
        };
      }>('/contacts', { params: { query: termo, limit: Math.min(50, Math.max(1, limite)), with: 'leads' } });
      return (data?._embedded?.contacts ?? []).flatMap((c) => {
        if (typeof c.id !== 'number') return [];
        const campo = c.custom_fields_values?.find((f) => f.field_code === 'PHONE');
        const tel = campo?.values?.[0]?.value;
        // todos os números do contato: quem confere o telefone (Ponte) não pode olhar só o primeiro
        const telefones = (campo?.values ?? [])
          .map((v) => (typeof v.value === 'string' ? v.value.trim() : ''))
          .filter(Boolean);
        return [
          {
            id: c.id,
            nome: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : null,
            telefone: typeof tel === 'string' && tel.trim() ? tel.trim() : null,
            telefones,
            leadIds: (c._embedded?.leads ?? []).map((l) => l.id).filter((id): id is number => typeof id === 'number'),
          },
        ];
      });
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status ?? null;
      // 204 é "procurei e não achei", e o axios não trata como erro — se chegar aqui
      // como erro em alguma versão, continua sendo resposta, não falha.
      if (status === 204) return [];
      logger.warn(
        { status, subdominio: this.creds.subdomain },
        'kommo: busca de contatos falhou — quem chamou não pode concluir "sem cartão"',
      );
      return null;
    }
  }

  /**
   * Nome e telefone do contato numa chamada só. O NOME aqui é o do perfil do WhatsApp, e é o que
   * salva o cadastro na franquia quando o título do cartão ainda é "Lead 22261987": medido em
   * 22/09/2026, 2.462 dos 3.083 leads barrados por falta de nome tinham nome de gente aqui.
   */
  async getContactBasico(contactId: number): Promise<{ nome: string | null; telefone: string | null }> {
    try {
      const { data } = await this.http.get<{
        name?: string;
        custom_fields_values?: Array<{
          field_code?: string;
          values?: Array<{ value?: string }>;
        }>;
      }>(`/contacts/${contactId}`);
      const campo = data?.custom_fields_values?.find((f) => f.field_code === 'PHONE');
      const tel = campo?.values?.[0]?.value;
      return {
        nome: typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : null,
        telefone: typeof tel === 'string' && tel.trim() ? tel.trim() : null,
      };
    } catch {
      return { nome: null, telefone: null };
    }
  }

  /**
   * Nome do contato, falhando DE VERDADE quando o Kommo não responde. O `getContactBasico` acima
   * devolve `null` nos dois casos, e para decidir se sobrescreve o nome "não li" não pode virar
   * "contato sem nome".
   */
  async getContactNome(contactId: number): Promise<string> {
    try {
      const { data } = await this.http.get<{ name?: string }>(`/contacts/${contactId}`);
      return typeof data?.name === 'string' ? data.name : '';
    } catch (err) {
      wrapAxiosError(err, `getContactNome(${contactId})`);
    }
  }

  /**
   * Contatos que casam com um texto — usado para achar OUTROS cartões do mesmo
   * telefone. Buscar pelos últimos 8 dígitos é o que atravessa as duas formas do
   * número (com e sem o nono dígito): confirmado em Rio Verde, `query=92135721`
   * devolve os dois cartões do mesmo paciente. Ver `cadastro-duplicado.ts`.
   */
  async buscarContatosPorTexto(
    texto: string,
    limite = 10,
  ): Promise<Array<{ id: number; name?: string; _embedded?: { leads?: Array<{ id: number }> } }>> {
    if (!texto.trim()) return [];
    try {
      const { data, status } = await this.http.get<{
        _embedded?: { contacts?: Array<{ id: number; name?: string; _embedded?: { leads?: Array<{ id: number }> } }> };
      }>('/contacts', { params: { query: texto, with: 'leads', limit: limite } });
      // 204 = nenhum resultado; o Kommo devolve corpo vazio, não lista vazia
      if (status === 204) return [];
      return data?._embedded?.contacts ?? [];
    } catch (err) {
      wrapAxiosError(err, `buscarContatosPorTexto(${texto})`);
    }
  }

  // ─── "Leads de entrada" (unsorted) ─────────────────────────────────────────────────────────────────────────────
  // Ver `lib/entrada-automatica.ts`. Aqui só a rede: nenhuma regra mora neste bloco.

  /**
   * A caixa "Leads de entrada" (`GET /leads/unsorted`), do mais novo ao mais velho. Só o que a API devolve: `uid` (chave de
   * `aceitar`/`vincular`), o funil onde o lead está, a categoria (chats, forms, sip, mail), quando entrou, e o cartão e o
   * contato embutidos. Erro do Kommo LANÇA: "não consegui ler" nunca pode virar "a caixa está vazia".
   * `completa: false` = parou no teto de páginas e ainda havia mais.
   */
  async listarEntrada(opcoes: { categoria?: string; maxPaginas?: number } = {}): Promise<{ itens: EntradaDoKommo[]; completa: boolean }> {
    const maxPaginas = opcoes.maxPaginas ?? 4;
    const itens: EntradaDoKommo[] = [];
    let completa = false;
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data, status } = await this.http.get<{
          _embedded?: {
            unsorted?: Array<{
              uid?: string;
              pipeline_id?: number;
              category?: string;
              created_at?: number;
              _embedded?: { leads?: Array<{ id?: number }>; contacts?: Array<{ id?: number }> };
            }>;
          };
        }>('/leads/unsorted', {
          params: {
            limit: 250,
            page,
            ...(opcoes.categoria ? { 'filter[category][]': opcoes.categoria } : {}),
            'order[created_at]': 'desc',
          },
        });
        const lote = status === 204 ? [] : (data?._embedded?.unsorted ?? []);
        for (const u of lote) {
          if (typeof u.uid !== 'string' || !u.uid || typeof u.created_at !== 'number') continue;
          itens.push({
            uid: u.uid,
            pipelineId: typeof u.pipeline_id === 'number' ? u.pipeline_id : 0,
            categoria: typeof u.category === 'string' ? u.category : '',
            criadoEm: u.created_at,
            leadId: u._embedded?.leads?.[0]?.id ?? null,
            contatoId: u._embedded?.contacts?.[0]?.id ?? null,
          });
        }
        if (lote.length < 250) {
          completa = true;
          break;
        }
      } catch (err) {
        wrapAxiosError(err, `listarEntrada(${page})`);
      }
    }
    return { itens, completa };
  }

  /**
   * A caixa "Leads de entrada" para LEITURA do conector: do mais novo ao mais velho, só o que cai em [`deUnix`, `ateUnix`]
   * (o Kommo não filtra a caixa por data, então a leitura pára assim que uma página passa do início da janela).
   * `truncado` = bateu no teto de páginas sem chegar ao início da janela: o que ficou de fora é o mais ANTIGO, e o total é um mínimo.
   * Erro do Kommo LANÇA. Não escreve nada.
   */
  async lerEntrada(deUnix: number, ateUnix: number, maxPaginas = 4): Promise<{ itens: ConversaNaEntrada[]; truncado: boolean }> {
    type Bruto = {
      uid?: string;
      pipeline_id?: number;
      category?: string;
      created_at?: number;
      source_name?: unknown;
      metadata?: { from?: unknown; service?: unknown; source_name?: unknown; client?: { name?: unknown } | null } | null;
      _embedded?: { leads?: Array<{ id?: number }>; contacts?: Array<{ id?: number }> };
    };
    const texto = (v: unknown): string | null => (typeof v === 'string' ? v.trim() || null : typeof v === 'number' ? String(v) : null);
    const itens: ConversaNaEntrada[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data, status } = await this.http.get<{ _embedded?: { unsorted?: Bruto[] }; _links?: { next?: unknown } } | ''>('/leads/unsorted', {
          params: { limit: 250, page, 'order[created_at]': 'desc' },
        });
        const lote = status === 204 || !data ? [] : (data._embedded?.unsorted ?? []);
        let maisAntigo = Infinity;
        for (const u of lote) {
          if (typeof u.uid !== 'string' || !u.uid || typeof u.created_at !== 'number') continue;
          maisAntigo = Math.min(maisAntigo, u.created_at);
          if (u.created_at < deUnix || u.created_at > ateUnix) continue;
          itens.push({
            uid: u.uid,
            leadId: u._embedded?.leads?.[0]?.id ?? null,
            contatoId: u._embedded?.contacts?.[0]?.id ?? null,
            pipelineId: typeof u.pipeline_id === 'number' ? u.pipeline_id : 0,
            categoria: typeof u.category === 'string' ? u.category : '',
            criadoEm: u.created_at,
            nome: texto(u.metadata?.client?.name),
            telefone: texto(u.metadata?.from),
            origem: texto(u.metadata?.source_name) ?? texto(u.source_name),
            canal: texto(u.metadata?.service),
          });
        }
        // fim da lista: página vazia, ou curta e sem `_links.next` (se o Kommo limitar a página abaixo de 250, o `next` segue a leitura)
        const temProxima = !!(data && data._links?.next);
        if (lote.length === 0 || (lote.length < 250 && !temProxima)) return { itens, truncado: false };
        if (maisAntigo < deUnix) return { itens, truncado: false };
      } catch (err) {
        wrapAxiosError(err, `lerEntrada(p${page})`);
      }
    }
    return { itens, truncado: true };
  }

  /** Os telefones do contato (campo PHONE), na forma como estão gravados. Erro do Kommo LANÇA (contato sem telefone = `[]`). */
  async telefonesDoContato(contactId: number): Promise<string[]> {
    try {
      const { data } = await this.http.get<{ custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: unknown }> }> | null } | ''>(
        `/contacts/${contactId}`,
      );
      if (!data) return [];
      const campo = data.custom_fields_values?.find((f) => f.field_code === 'PHONE');
      return (campo?.values ?? []).map((v) => (typeof v.value === 'string' ? v.value.trim() : '')).filter(Boolean);
    } catch (err) {
      wrapAxiosError(err, `telefonesDoContato(${contactId})`);
    }
  }

  /**
   * Contatos que casam com um texto (telefone), com os leads deles — como `buscarContatos`, mas o erro do Kommo LANÇA em vez de
   * virar `null` (quem decide "sem cartão" precisa do status: 403 é token sem escopo e não passa em 5 minutos). 204 = `[]`.
   */
  async buscarContatosPorTelefone(
    texto: string,
    limite = 50,
    pagina = 1,
  ): Promise<Array<{ id: number; telefones: string[]; leadIds: number[] }>> {
    const termo = texto.trim();
    if (!termo) return [];
    try {
      const { data, status } = await this.http.get<{
        _embedded?: {
          contacts?: Array<{
            id?: number;
            custom_fields_values?: Array<{ field_code?: string; values?: Array<{ value?: unknown }> }> | null;
            _embedded?: { leads?: Array<{ id?: number }> };
          }>;
        };
      }>('/contacts', { params: { query: termo, limit: Math.min(50, Math.max(1, limite)), with: 'leads', ...(pagina > 1 ? { page: Math.floor(pagina) } : {}) } });
      if (status === 204) return [];
      return (data?._embedded?.contacts ?? []).flatMap((c) => {
        if (typeof c.id !== 'number') return [];
        const campo = c.custom_fields_values?.find((f) => f.field_code === 'PHONE');
        return [
          {
            id: c.id,
            telefones: (campo?.values ?? []).map((v) => (typeof v.value === 'string' ? v.value.trim() : '')).filter(Boolean),
            leadIds: (c._embedded?.leads ?? []).map((l) => l.id).filter((id): id is number => typeof id === 'number'),
          },
        ];
      });
    } catch (err) {
      wrapAxiosError(err, `buscarContatosPorTelefone(${termo})`);
    }
  }

  /**
   * Vincula o lead de entrada (chat) a um cartão que já existe: o mesmo botão "vincular" da tela. A conversa passa a cair
   * no cartão e o lead de entrada some. NÃO muda a etapa do cartão, NÃO cria cartão, NÃO une os contatos. Só chats; só admin.
   * Erro do Kommo LANÇA (o chamador decide se tenta de novo).
   */
  async vincularEntrada(uid: string, leadId: number): Promise<void> {
    try {
      await this.http.post(`/leads/unsorted/${encodeURIComponent(uid)}/link`, { link: { entity_id: leadId, entity_type: 'leads' } });
    } catch (err) {
      wrapAxiosError(err, `vincularEntrada(${leadId})`);
    }
  }

  /**
   * Aceita o lead de entrada: vira um cartão de verdade, na etapa `statusId`. ATENÇÃO: é uma mudança de etapa — os robôs de
   * "entra na etapa" do destino (boas-vindas, primeiro contato) podem disparar. Devolve o id do cartão criado (ou `null`).
   */
  async aceitarEntrada(uid: string, statusId: number): Promise<{ leadId: number | null }> {
    try {
      const { data } = await this.http.post<{ _embedded?: { leads?: Array<{ id?: number }> } } | ''>(
        `/leads/unsorted/${encodeURIComponent(uid)}/accept`,
        { status_id: statusId },
      );
      return { leadId: (data && data._embedded?.leads?.[0]?.id) || null };
    } catch (err) {
      wrapAxiosError(err, `aceitarEntrada(${statusId})`);
    }
  }

  async getLead(leadId: number): Promise<KommoLead> {
    try {
      const { data } = await this.http.get<KommoLead>(`/leads/${leadId}`, {
        params: { with: 'contacts' },
      });
      return data;
    } catch (err) {
      wrapAxiosError(err, `getLead(${leadId})`);
    }
  }

  /**
   * Rota oficial das conversas: as "talks" do lead e as mensagens de cada uma,
   * dos dois lados (paciente, Sofia via Salesbot, equipe humana), com anexo e
   * status de entrega. É o que a Sofia NÃO enxergava: a resposta da SDR.
   */
  async listTalks(leadId: number): Promise<KommoTalk[]> {
    try {
      // semFreio: leitura acessória. Conta sem o escopo de chats (Imperatriz, Parauapebas) responde 403 sempre, e cada 403
      // congelava o Kommo da REDE inteira por 30 s — 04/11/2026, mediana das respostas foi de 20 s para 63 s.
      const { data, status } = await this.http.get<{ _embedded?: { talks?: KommoTalk[] } }>('/talks', {
        params: { 'filter[entity_id][]': leadId, 'filter[entity_type]': 'lead' },
        semFreio: true,
      });
      if (status === 204 || !data) return [];
      return data._embedded?.talks ?? [];
    } catch (err) {
      wrapAxiosError(err, `listTalks(${leadId})`);
    }
  }

  /**
   * Todas as conversas EM ABERTO da conta, paginadas.
   *
   * O teto de páginas existe porque `/talks` não tem filtro de "aberta" na API — vem
   * tudo e a separação é nossa. Numa conta como a de Divinópolis (827 abertas dentro de
   * um histórico bem maior) sem teto isto varreria a conta inteira a cada rodada.
   */
  async listarConversasAbertas(maxPaginas = 20): Promise<KommoTalk[]> {
    const todas: KommoTalk[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      const { data, status } = await this.http.get<{ _embedded?: { talks?: KommoTalk[] } }>('/talks', {
        params: { limit: 250, page },
      });
      if (status === 204 || !data) break;
      const lote = data._embedded?.talks ?? [];
      if (!lote.length) break;
      for (const t of lote) if (t.is_in_work) todas.push(t);
      if (lote.length < 250) break;
    }
    return todas;
  }

  /**
   * As conversas da conta, das mais novas para as mais antigas (todas, abertas ou não), até `maxPaginas`
   * páginas de 250. Usado para saber por qual número de WhatsApp cada cartão entrou.
   */
  async listarConversas(maxPaginas = 4): Promise<KommoTalk[]> {
    const todas: KommoTalk[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      // a ordem é pedida explícita: sem ela, o teto de páginas pode pegar sempre as MAIS ANTIGAS
      const { data, status } = await this.http.get<{ _embedded?: { talks?: KommoTalk[] } }>('/talks', {
        params: { limit: 250, page, 'order[updated_at]': 'desc' },
      });
      if (status === 204 || !data) break;
      const lote = data._embedded?.talks ?? [];
      todas.push(...lote);
      if (lote.length < 250) break;
    }
    return todas;
  }

  /**
   * As conversas da conta mexidas desde `desdeEpoch`, das mais novas para as mais antigas, até `maxPaginas`
   * páginas de 250 — para a fila da Ponte ("sem resposta" e "negociação parada"). Para assim que a página
   * passa de `desdeEpoch`: numa conta movimentada, 7 dias cabem em 1–3 páginas. `completa` = chegou até
   * `desdeEpoch` (falso = parou no teto de páginas e pode faltar conversa). Erro de API lança.
   */
  async listarConversasDesde(desdeEpoch: number, maxPaginas = 4): Promise<{ conversas: KommoTalk[]; completa: boolean }> {
    const conversas: KommoTalk[] = [];
    try {
      for (let page = 1; page <= maxPaginas; page++) {
        const { data, status } = await this.http.get<{ _embedded?: { talks?: KommoTalk[] } }>('/talks', {
          params: { limit: 250, page, 'order[updated_at]': 'desc' },
        });
        if (status === 204 || !data) return { conversas, completa: true };
        const lote = data._embedded?.talks ?? [];
        for (const t of lote) if ((t.updated_at ?? 0) >= desdeEpoch) conversas.push(t);
        if (lote.length < 250 || (lote[lote.length - 1]?.updated_at ?? 0) < desdeEpoch) return { conversas, completa: true };
      }
    } catch (err) {
      wrapAxiosError(err, 'listarConversasDesde');
    }
    return { conversas, completa: false };
  }

  /**
   * Cartões que ENTRARAM numa etapa desde `desdeEpoch` (evento `lead_status_changed` com `value_after` na
   * etapa), para a conta toda, numa consulta paginada — em vez de um `leadMudouEtapaDesde` por cartão. É o
   * "acabou de chegar na etapa" da fila da Ponte. `completa` falso = parou no teto de páginas. Erro lança.
   */
  async cartoesQueEntraramNaEtapaDesde(
    desdeEpoch: number,
    para: { pipelineId: number; statusId: number },
    maxPaginas = 3,
  ): Promise<{ ids: Set<number>; completa: boolean }> {
    const ids = new Set<number>();
    try {
      for (let page = 1; page <= maxPaginas; page++) {
        const { data, status } = await this.http.get<
          { _embedded?: { events?: Array<{ entity_id?: number }> }; _links?: { next?: unknown } } | ''
        >('/events', {
          params: {
            'filter[entity]': 'lead',
            'filter[type][]': 'lead_status_changed',
            'filter[created_at][from]': desdeEpoch,
            'filter[value_after][leads_statuses][0][pipeline_id]': para.pipelineId,
            'filter[value_after][leads_statuses][0][status_id]': para.statusId,
            limit: 100,
            page,
          },
        });
        if (status === 204 || !data) return { ids, completa: true };
        const lote = data._embedded?.events ?? [];
        for (const e of lote) {
          const id = Number(e.entity_id);
          if (Number.isInteger(id) && id > 0) ids.add(id);
        }
        if (lote.length < 100 || !data._links?.next) return { ids, completa: true };
      }
    } catch (err) {
      wrapAxiosError(err, 'cartoesQueEntraramNaEtapaDesde');
    }
    return { ids, completa: false };
  }

  /**
   * Quando (epoch s) o cartão mudou de etapa pela última vez — o "há quanto tempo nesta etapa" do resumo da
   * Ponte. `null` = nunca mudou (ou não deu para ler: o resumo só não mostra o tempo). Pega o maior
   * `created_at` em vez de confiar na ordem da lista, que a API não garante.
   */
  async ultimaMudancaDeEtapa(leadId: number): Promise<number | null> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ created_at?: number }> } } | ''>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[type][]': 'lead_status_changed',
          limit: 100,
        },
      });
      const quando = ((data && data._embedded?.events) || []).map((e) => Number(e.created_at ?? 0)).filter((t) => t > 0);
      return quando.length ? Math.max(...quando) : null;
    } catch {
      return null;
    }
  }

  /** Cartões por id, com campos e etiquetas (lotes de 50 — o filtro vai na URL). `contatos` traz os ids dos contatos. */
  async listLeadsPorIds(ids: number[], opcoes: { contatos?: boolean } = {}): Promise<KommoLead[]> {
    const out: KommoLead[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const lote = ids.slice(i, i + 50);
      try {
        const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
          params: { limit: 250, with: opcoes.contatos ? 'tags,contacts' : 'tags', 'filter[id]': lote },
        });
        out.push(...(data?._embedded?.leads ?? []));
      } catch (err) {
        wrapAxiosError(err, `listLeadsPorIds(${lote.length})`);
      }
    }
    return out;
  }

  /**
   * Fecha uma conversa — o mesmo "concluir" do botão da tela.
   *
   * Devolve `false` em vez de lançar: a faxina roda sobre centenas de conversas e uma
   * que já foi fechada por uma pessoa no meio do caminho não pode derrubar a rodada.
   * Quem chama conta as falhas e relata.
   */
  async fecharConversa(talkId: number): Promise<boolean> {
    try {
      await this.http.post(`/talks/${talkId}/close`, { force_close: true });
      return true;
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status ?? null;
      logger.warn({ talkId, status, subdominio: this.creds.subdomain }, 'kommo: não consegui fechar a conversa');
      return false;
    }
  }

  async listTalkMessages(talkId: number, limit = 40, page?: number): Promise<KommoTalkMessage[]> {
    try {
      const { data, status } = await this.http.get<{ _embedded?: { messages?: KommoTalkMessage[] } }>(
        `/talks/${talkId}/messages`,
        { params: page ? { limit, page } : { limit }, semFreio: true },
      );
      if (status === 204 || !data) return [];
      return data._embedded?.messages ?? [];
    } catch (err) {
      wrapAxiosError(err, `listTalkMessages(${talkId})`);
    }
  }

  async listLeadCustomFields(): Promise<unknown> {
    try {
      const { data } = await this.http.get('/leads/custom_fields', { params: { limit: 250 } });
      return data;
    } catch (err) {
      wrapAxiosError(err, 'listLeadCustomFields');
    }
  }

  /**
   * TODOS os campos de cartão da conta, de TODOS os tipos (inclusive `date_time`, `url`, `checkbox`), com as
   * opções dos selects — paginado (a conta de Açailândia tinha 217 campos em 07/10/2026, perto da página de
   * 250 do `listLeadCustomFields`). Para a Ponte achar os campos ☎ pelo NOME. Erro lança.
   *
   * Ponte 0.4.0: vem também onde cada campo é OBRIGATÓRIO (`required_statuses`) e ESCONDIDO (`hidden_statuses`),
   * os dois como (funil, etapa), e se é "Apenas API" (`is_api_only`) — o guia "O que eu faço agora?" usa.
   */
  async listarCamposDoCartao(maxPaginas = 4): Promise<CampoDoCartaoDaConta[]> {
    const out: CampoDoCartaoDaConta[] = [];
    const etapas = (l: Array<{ pipeline_id?: number; status_id?: number }> | null | undefined) =>
      (l ?? [])
        .filter((r) => Number.isInteger(r?.pipeline_id) && Number.isInteger(r?.status_id))
        .map((r) => ({ pipeline_id: Number(r.pipeline_id), status_id: Number(r.status_id) }));
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<
          | {
              _embedded?: {
                custom_fields?: Array<{
                  id: number;
                  name: string;
                  type: string;
                  sort?: number;
                  is_api_only?: boolean;
                  enums?: Array<{ id: number; value: string }> | null;
                  required_statuses?: Array<{ pipeline_id?: number; status_id?: number }> | null;
                  hidden_statuses?: Array<{ pipeline_id?: number; status_id?: number }> | null;
                }>;
              };
              _links?: { next?: unknown };
            }
          | ''
        >('/leads/custom_fields', { params: { limit: 250, page } });
        const lote = (data && data._embedded?.custom_fields) || [];
        for (const f of lote) {
          out.push({
            id: f.id,
            name: f.name,
            type: f.type,
            enums: (f.enums ?? []).map((e) => ({ id: e.id, value: e.value })),
            sort: typeof f.sort === 'number' ? f.sort : undefined,
            is_api_only: f.is_api_only === true,
            required_statuses: etapas(f.required_statuses),
            hidden_statuses: etapas(f.hidden_statuses),
          });
        }
        if (!data || !data._links?.next || lote.length === 0) break;
      } catch (err) {
        wrapAxiosError(err, `listarCamposDoCartao(p${page})`);
      }
    }
    return out;
  }

  /**
   * Grava vários campos do cartão num PATCH só, com os `values` já no formato do Kommo (`[{ value }]`,
   * `[{ enum_id }]`, ou `null` para esvaziar). Quem chama monta os valores — aqui não há conversão.
   */
  async gravarCamposDoLead(leadId: number, campos: Array<{ field_id: number; values: Array<Record<string, unknown>> | null }>): Promise<void> {
    if (!campos.length) return;
    try {
      await this.http.patch(`/leads/${leadId}`, { custom_fields_values: campos });
    } catch (err) {
      wrapAxiosError(err, `gravarCamposDoLead(${leadId}, ${campos.length} campos)`);
    }
  }

  async listLeadCustomFieldsTyped(): Promise<KommoLeadCustomField[]> {
    const raw = (await this.listLeadCustomFields()) as {
      _embedded?: {
        custom_fields?: Array<{
          id: number;
          name: string;
          type: string;
          code?: string | null;
          enums?: Array<{ id: number; value: string; sort?: number }> | null;
        }>;
      };
    };
    const all = raw?._embedded?.custom_fields ?? [];
    return all
      .filter((f) => SUPPORTED_FIELD_TYPES.has(f.type))
      .map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type as KommoLeadCustomField['type'],
        code: f.code ?? null,
        enums: (f.enums ?? [])
          .slice()
          .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
          .map((e) => ({ id: e.id, value: e.value })),
      }));
  }

  async setLeadCustomFieldValue(
    leadId: number,
    fieldId: number,
    fieldType: KommoFieldType,
    value: string | number | string[],
    enums: ReadonlyArray<{ id: number; value: string }> = [],
  ): Promise<void> {
    const values = valoresDoCampo(fieldId, fieldType, value, enums);

    try {
      await this.http.patch(`/leads/${leadId}`, {
        custom_fields_values: [{ field_id: fieldId, values }],
      });
    } catch (err) {
      wrapAxiosError(
        err,
        `setLeadCustomFieldValue(${leadId}, field=${fieldId}, type=${fieldType})`,
      );
    }
  }

  async listSalesbots(): Promise<unknown> {
    try {
      const { data } = await this.http.get('/salesbots');
      return data;
    } catch (errPlural) {
      const pluralStatus = axios.isAxiosError(errPlural) ? errPlural.response?.status : undefined;
      if (pluralStatus === 404) {
        try {
          const { data } = await this.http.get('/salesbot');
          return data;
        } catch (errSingular) {
          wrapAxiosError(errSingular, 'listSalesbots (fallback singular)');
        }
      }
      wrapAxiosError(errPlural, 'listSalesbots');
    }
  }

  /** Os nomes das etiquetas que o cartão tem AGORA (o que o Kommo guardou, não o que mandamos). */
  async tagsDoLead(leadId: number): Promise<string[]> {
    try {
      const { data } = await this.http.get<KommoLead>(`/leads/${leadId}`, { params: { with: 'tags' } });
      return (data._embedded?.tags ?? []).map((t) => t.name);
    } catch (err) {
      wrapAxiosError(err, `tagsDoLead(${leadId})`);
    }
  }

  async addTag({ leadId, tag, tags }: AddTagParams): Promise<void> {
    const all = [
      ...(tag ? [tag] : []),
      ...(Array.isArray(tags) ? tags : []),
    ]
      .map((t) => t?.trim())
      .filter((t): t is string => !!t);
    if (all.length === 0) return;
    const seen = new Set<string>();
    const unique = all.filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
    try {
      await this.http.patch(`/leads/${leadId}`, {
        tags_to_add: unique.map((name) => ({ name })),
      });
    } catch (err) {
      wrapAxiosError(err, `addTag(${leadId}, [${unique.join(', ')}])`);
    }
  }

  /** Limpa um campo customizado do lead (a Kommo só esvazia com `values: null`). */
  async clearLeadCustomField(leadId: number, fieldId: number): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, {
        custom_fields_values: [{ field_id: fieldId, values: null }],
      });
    } catch (err) {
      wrapAxiosError(err, `clearLeadCustomField(${leadId}, ${fieldId})`);
    }
  }

  async removeTag(leadId: number, tag: string): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, {
        tags_to_delete: [{ name: tag }],
      });
    } catch (err) {
      wrapAxiosError(err, `removeTag(${leadId}, ${tag})`);
    }
  }

  async moveStage({ leadId, statusId, pipelineId }: MoveStageParams): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, {
        status_id: statusId,
        ...(pipelineId ? { pipeline_id: pipelineId } : {}),
      });
    } catch (err) {
      wrapAxiosError(err, `moveStage(${leadId}, status=${statusId})`);
    }
  }

  /**
   * Ponte 0.4.0: muda a etapa e grava os campos que faltavam NUM PATCH só — se o Kommo recusar um valor, o cartão
   * não anda sem o campo. `lossReasonId` só no PERDIDO (o motivo de perda do cabeçalho do Kommo). Os `campos` vão no
   * formato do Kommo, já montados por quem chama (como em `gravarCamposDoLead`).
   */
  async moverCartao(
    leadId: number,
    p: { statusId: number; pipelineId: number; campos?: Array<{ field_id: number; values: Array<Record<string, unknown>> | null }>; lossReasonId?: number | null },
  ): Promise<void> {
    const corpo: Record<string, unknown> = { status_id: p.statusId, pipeline_id: p.pipelineId };
    if (p.campos?.length) corpo.custom_fields_values = p.campos;
    if (p.lossReasonId) corpo.loss_reason_id = p.lossReasonId;
    try {
      await this.http.patch(`/leads/${leadId}`, corpo);
    } catch (err) {
      wrapAxiosError(err, `moverCartao(${leadId}, status=${p.statusId}, ${p.campos?.length ?? 0} campos)`);
    }
  }

  /**
   * Cria lead e contato de uma vez, já na etapa final.
   *
   * O sistema nunca criou lead — eles sempre chegaram do WhatsApp e do anúncio. Isto existe para a
   * carga de implantação, que traz para o Kommo os pacientes que só existem na franquia.
   *
   * `/leads/complex` é o único jeito de nascer com contato junto; criar o lead e depois o contato
   * deixa uma janela em que o cartão existe sem telefone. E a etapa vai no corpo de propósito: cartão
   * que nasce na etapa certa nunca passa por uma intermediária, e é isso que impede o gatilho de
   * disparar mensagem para paciente antigo.
   */
  async criarLeadComContato(args: {
    nome: string;
    telefone: string;
    pipelineId: number;
    statusId: number;
    customFields?: Array<{ field_id: number; values: Array<{ value: string | number }> }>;
  }): Promise<number | null> {
    const lead: Record<string, unknown> = {
      name: args.nome,
      pipeline_id: args.pipelineId,
      status_id: args.statusId,
      _embedded: {
        contacts: [
          {
            first_name: args.nome,
            custom_fields_values: [{ field_code: 'PHONE', values: [{ value: args.telefone, enum_code: 'WORK' }] }],
          },
        ],
      },
    };
    if (args.customFields?.length) lead.custom_fields_values = args.customFields;
    try {
      const { data } = await this.http.post('/leads/complex', [lead]);
      const criado = Array.isArray(data) ? data[0] : data?._embedded?.leads?.[0];
      const id = Number(criado?.id);
      return Number.isFinite(id) && id > 0 ? id : null;
    } catch (err) {
      wrapAxiosError(err, `criarLeadComContato(${args.nome})`);
      return null;
    }
  }

  async setLeadResponsible(leadId: number, userId: number): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, { responsible_user_id: userId });
    } catch (err) {
      wrapAxiosError(err, `setLeadResponsible(${leadId}, user=${userId})`);
    }
  }

  async setLeadPrice(leadId: number, price: number): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, { price });
    } catch (err) {
      wrapAxiosError(err, `setLeadPrice(${leadId}, price=${price})`);
    }
  }

  async setLeadStatus(
    leadId: number,
    options: { won: boolean; lossReasonId?: number },
  ): Promise<void> {
    const statusId = options.won ? 142 : 143;
    const body: Record<string, unknown> = { status_id: statusId };
    if (!options.won && options.lossReasonId) body.loss_reason_id = options.lossReasonId;
    try {
      await this.http.patch(`/leads/${leadId}`, body);
    } catch (err) {
      wrapAxiosError(err, `setLeadStatus(${leadId}, won=${options.won})`);
    }
  }

  async setLeadPipeline(
    leadId: number,
    pipelineId: number,
    statusId?: number,
  ): Promise<void> {
    const body: Record<string, unknown> = { pipeline_id: pipelineId };
    if (statusId) body.status_id = statusId;
    try {
      await this.http.patch(`/leads/${leadId}`, body);
    } catch (err) {
      wrapAxiosError(err, `setLeadPipeline(${leadId}, pipeline=${pipelineId})`);
    }
  }

  /**
   * Grava vários cartões num PATCH só (até 50): etapa/funil, responsável, campos e etiquetas (`tags_to_add`/
   * `tags_to_delete` na RAIZ de cada cartão — dentro de `_embedded` o Kommo ignora). Erro de validação lança
   * com o corpo do Kommo, que diz qual cartão e qual campo.
   */
  async atualizarLeadsEmLote(
    lote: Array<{
      id: number;
      status_id?: number;
      pipeline_id?: number;
      responsible_user_id?: number;
      /** motivo da perda do cabeçalho (só em cartão PERDIDO) */
      loss_reason_id?: number;
      custom_fields_values?: Array<{ field_id: number; values: Array<Record<string, unknown>> | null }>;
      tags_to_add?: Array<{ name: string }>;
      tags_to_delete?: Array<{ name: string }>;
    }>,
  ): Promise<number[]> {
    if (lote.length === 0) return [];
    if (lote.length > 50) throw new Error('atualizarLeadsEmLote: no máximo 50 cartões por vez');
    try {
      const { data } = await this.http.patch<{ _embedded?: { leads?: Array<{ id: number }> } }>('/leads', lote);
      return (data?._embedded?.leads ?? []).map((l) => l.id);
    } catch (err) {
      wrapAxiosError(err, `atualizarLeadsEmLote(${lote.length})`);
    }
  }

  async createTask(args: {
    /** sem `leadId` a tarefa nasce solta (sem entidade) — aparece no calendário, mas não em cartão nenhum */
    leadId?: number | null;
    text: string;
    completeAt: number;
    /** duração em segundos (o calendário do Kommo desenha o bloco) */
    durationSec?: number;
    responsibleUserId?: number;
    taskTypeId?: number;
    /** quem pediu escolheu o responsável (o João no conector, a ação configurada no console): não troca */
    manterResponsavel?: boolean;
  }): Promise<{ id?: number } | null> {
    const pedido = args.responsibleUserId;
    const responsavel = args.manterResponsavel ? pedido : await this.responsavelDaTarefa(pedido);
    const postar = async (quem: number | undefined) => {
      const body = [
        {
          ...(args.leadId ? { entity_id: args.leadId, entity_type: 'leads' } : {}),
          text: downgradeEmoji(args.text),
          complete_till: args.completeAt,
          ...(args.durationSec ? { duration: args.durationSec } : {}),
          ...(quem ? { responsible_user_id: quem } : {}),
          ...(args.taskTypeId ? { task_type_id: args.taskTypeId } : {}),
        },
      ];
      const { data } = await this.http.post<{ _embedded?: { tasks?: Array<{ id: number }> } }>('/tasks', body);
      const id = data?._embedded?.tasks?.[0]?.id;
      return id ? { id } : null;
    };
    try {
      return await postar(responsavel);
    } catch (err) {
      // Só recusa de verdade (400/404/422): num timeout a tarefa pode já ter nascido, e repetir a duplicaria.
      const recusou = axios.isAxiosError(err) && [400, 404, 422].includes(err.response?.status ?? 0);
      if (responsavel === pedido || !recusou) wrapAxiosError(err, `createTask(${args.leadId})`);
      // o usuário da clínica pode ter sido desativado depois do cache: a tarefa (LIGAR AGORA…) não pode se perder
      logger.warn({ err: String(err), leadId: args.leadId, trocado: responsavel, pedido }, 'tarefa: o Kommo recusou o usuário da clínica — repito com o responsável do lead');
      try {
        return await postar(pedido);
      } catch (err2) {
        wrapAxiosError(err2, `createTask(${args.leadId})`);
      }
    }
  }

  /**
   * Tarefas da conta de um tipo (ou de todos), abertas ou concluídas, paginadas de 250. `completa` = leu até o fim:
   * lista cortada no teto de páginas NÃO pode servir de base para "essa tarefa não existe" (criaria duplicada).
   * `completeTillDe/Ate` (epoch, segundos) limitam pelo prazo da tarefa — as concluídas se acumulam para sempre,
   * as abertas não. Erro de API lança.
   */
  async listarTarefas(
    args: { concluidas?: boolean; taskTypeId?: number; completeTillDe?: number; completeTillAte?: number; maxPaginas?: number } = {},
  ): Promise<{ tarefas: KommoTarefa[]; completa: boolean }> {
    const tarefas: KommoTarefa[] = [];
    const maxPaginas = args.maxPaginas ?? 40;
    try {
      for (let page = 1; page <= maxPaginas; page++) {
        const { data, status } = await this.http.get<{ _embedded?: { tasks?: KommoTarefa[] } } | ''>('/tasks', {
          params: {
            'filter[is_completed]': args.concluidas ? 1 : 0,
            ...(args.taskTypeId ? { 'filter[task_type][]': args.taskTypeId } : {}),
            ...(args.completeTillDe !== undefined ? { 'filter[complete_till][from]': args.completeTillDe } : {}),
            ...(args.completeTillAte !== undefined ? { 'filter[complete_till][to]': args.completeTillAte } : {}),
            'order[complete_till]': 'asc',
            limit: 250,
            page,
          },
        });
        // 204 = nenhuma; o Kommo devolve corpo vazio, não lista vazia
        if (status === 204 || !data) return { tarefas, completa: true };
        const lote = data._embedded?.tasks ?? [];
        tarefas.push(...lote);
        if (lote.length < 250) return { tarefas, completa: true };
      }
      return { tarefas, completa: false };
    } catch (err) {
      wrapAxiosError(err, 'listarTarefas');
    }
  }

  /** Muda texto, horário e/ou duração de uma tarefa. */
  async atualizarTarefa(taskId: number, args: { text?: string; completeAt?: number; durationSec?: number }): Promise<void> {
    const body: Record<string, unknown> = {};
    if (args.text !== undefined) body.text = downgradeEmoji(args.text);
    if (args.completeAt !== undefined) body.complete_till = args.completeAt;
    if (args.durationSec) body.duration = args.durationSec;
    try {
      await this.http.patch(`/tasks/${taskId}`, body);
    } catch (err) {
      wrapAxiosError(err, `atualizarTarefa(${taskId})`);
    }
  }

  /** Conclui a tarefa com um resultado (o texto que o Kommo mostra no histórico). Nunca apaga. */
  async fecharTarefa(taskId: number, resultado: string): Promise<void> {
    try {
      await this.http.patch(`/tasks/${taskId}`, { is_completed: true, result: { text: downgradeEmoji(resultado) } });
    } catch (err) {
      wrapAxiosError(err, `fecharTarefa(${taskId})`);
    }
  }

  /** Os tipos de tarefa da conta (Follow-up, Reunião, Consulta…). */
  async listarTiposDeTarefa(): Promise<Array<{ id: number; name: string }>> {
    try {
      const { data } = await this.http.get<{ _embedded?: { task_types?: Array<{ id: number; name: string }> } }>('/account', {
        params: { with: 'task_types' },
      });
      return data?._embedded?.task_types ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listarTiposDeTarefa');
    }
  }

  /** Os usuários da conta, do cache de 6 h (`null` = o Kommo não deixou listar). Uma leitura só para várias tarefas juntas. */
  private async usuariosDaConta(): Promise<UsuarioKommo[] | null> {
    const chave = this.creds.subdomain;
    const agora = Date.now();
    let cache = usuariosPorConta.get(chave);
    if (!cache || cache.ate < agora) {
      // a promessa vai para o cache na hora: várias tarefas juntas fazem uma leitura só
      const usuarios = this.http
        .get<{ _embedded?: { users?: UsuarioKommo[] } }>('/users', { params: { page: 1, limit: 250 }, semFreio: true })
        .then(({ data }) => data?._embedded?.users ?? [])
        .catch((err: unknown) => {
          logger.warn({ err: String(err), subdominio: chave }, 'tarefa: sem a lista de usuários — fica o responsável pedido por 1 h');
          const c = usuariosPorConta.get(chave);
          if (c) c.ate = Date.now() + USUARIOS_FALHA_MS;
          return null;
        });
      cache = { usuarios, ate: agora + USUARIOS_VALIDADE_MS };
      usuariosPorConta.set(chave, cache);
    }
    return cache.usuarios;
  }

  /**
   * Quantos usuários da clínica (ativos, fora o login da consultoria) a conta tem; `null` = não deu para listar. A tarefa sem dono só
   * vai para a clínica quando é UM só (ver `responsavelDaTarefa`): o calendário avisa quando não é.
   */
  async usuariosDaClinica(): Promise<number | null> {
    const lista = await this.usuariosDaConta();
    return lista ? lista.filter((u) => u.rights?.is_active !== false && !ehDaConsultoria(u)).length : null;
  }

  /** Tarefa do "Doutor Digital" (ou sem dono) vai para o usuário da clínica — ver lib/responsavel-da-tarefa.ts. */
  private async responsavelDaTarefa(pedido?: number): Promise<number | undefined> {
    const chave = this.creds.subdomain;
    const lista = await this.usuariosDaConta();
    if (!lista) return pedido;
    const escolhido = responsavelDaTarefa(lista, pedido);
    if (escolhido !== pedido) {
      logger.info({ subdominio: chave, pedido: pedido ?? null, escolhido }, 'tarefa: responsável trocado do Doutor Digital para o usuário da clínica');
    }
    return escolhido;
  }

  /** Só para teste. */
  static _limparUsuariosDasContas(): void {
    usuariosPorConta.clear();
  }

  async listUsers(): Promise<Array<{ id: number; name: string; email?: string; rights?: { is_active?: boolean } }>> {
    try {
      const { data } = await this.http.get<{
        _embedded?: { users?: Array<{ id: number; name: string; email?: string; rights?: { is_active?: boolean } }> };
      }>('/users', { params: { page: 1, limit: 250 } });
      return data?._embedded?.users ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listUsers');
    }
  }

  async eventosDoLead(
    leadId: number,
    desdeUnix: number,
  ): Promise<Array<{ type?: string; created_by?: number; created_at?: number }>> {
    try {
      const { data } = await this.http.get<{
        _embedded?: { events?: Array<{ type?: string; created_by?: number; created_at?: number }> };
      }>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[created_at][from]': desdeUnix,
          limit: 100,
        },
      });
      return data?._embedded?.events ?? [];
    } catch {
      return [];
    }
  }

  /**
   * Troca, num PATCH só, um campo select (pelo id da opção) e as etiquetas — ou tudo grava, ou nada:
   * em três PATCHes separados, uma falha no meio deixava duas cidades etiquetadas no mesmo cartão.
   */
  async atualizarCampoEEtiquetas(
    leadId: number,
    args: { campo?: { fieldId: number; enumId: number }; adicionar?: string[]; remover?: string[] },
  ): Promise<void> {
    const corpo: Record<string, unknown> = {};
    if (args.campo) corpo.custom_fields_values = [{ field_id: args.campo.fieldId, values: [{ enum_id: args.campo.enumId }] }];
    if (args.adicionar?.length) corpo.tags_to_add = args.adicionar.map((name) => ({ name }));
    if (args.remover?.length) corpo.tags_to_delete = args.remover.map((name) => ({ name }));
    if (Object.keys(corpo).length === 0) return;
    try {
      await this.http.patch(`/leads/${leadId}`, corpo);
    } catch (err) {
      wrapAxiosError(err, `atualizarCampoEEtiquetas(${leadId})`);
    }
  }

  /**
   * Quem mudou por último um campo do cartão: o `created_by` do evento mais recente (0 = API, ou seja, um robô).
   * `undefined` = nenhuma mudança registrada ou não consegui perguntar — quem chama não deve tratar como robô.
   */
  async autorDaUltimaMudancaDoCampo(leadId: number, fieldId: number): Promise<number | undefined> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ created_by?: number; created_at?: number }> } } | ''>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[type][]': `custom_field_${fieldId}_value_changed`,
          limit: 100,
        },
      });
      const eventos = (data && data._embedded?.events) || [];
      if (eventos.length === 0) return undefined;
      const ultimo = eventos.reduce((a, b) => ((b.created_at ?? 0) > (a.created_at ?? 0) ? b : a));
      return typeof ultimo.created_by === 'number' ? ultimo.created_by : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Alguém (gente, robô ou nós) mexeu neste campo do cartão desde `desdeUnix`? Qualquer valor, qualquer autor.
   * Lança quando não deu para perguntar — quem chama decide o lado seguro.
   */
  async campoMudouDesde(leadId: number, fieldId: number, desdeUnix: number): Promise<boolean> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ created_at?: number }> } } | ''>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[type][]': `custom_field_${fieldId}_value_changed`,
          'filter[created_at][from]': desdeUnix,
          limit: 10,
        },
      });
      const eventos = (data && data._embedded?.events) || [];
      return eventos.some((e) => Number(e.created_at ?? 0) >= desdeUnix);
    } catch (err) {
      wrapAxiosError(err, `campoMudouDesde(${leadId}, ${fieldId})`);
    }
  }

  /**
   * Quando este campo do cartão mudou pela ÚLTIMA vez (`em`, epoch em segundos; qualquer valor) e por quem (`porUsuario`: 0 = sistema, > 0 = pessoa), olhando só `desdeUnix` para cá; null = nenhum evento
   * nessa janela. Para saber desde quando uma caixinha está marcada (a última mudança de uma caixinha marcada É o marcar). Lança quando não deu para perguntar.
   */
  async ultimaMudancaDoCampo(leadId: number, fieldId: number, desdeUnix: number): Promise<{ em: number; porUsuario: number } | null> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ created_at?: number; created_by?: number; value_after?: Array<{ custom_field_value?: { text?: unknown } }> }> } } | ''>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[type][]': `custom_field_${fieldId}_value_changed`,
          'filter[created_at][from]': desdeUnix,
          limit: 100,
        },
      });
      // só os eventos que MARCARAM a caixinha (`value_after` com texto; desmarcar vem sem texto): é a hora em que a pausa de agora começou, e quem a pôs
      const eventos = ((data && data._embedded?.events) || []).filter((e) => Number(e.created_at ?? 0) >= desdeUnix && e.value_after?.[0]?.custom_field_value?.text);
      if (!eventos.length) return null;
      const ultimo = eventos.reduce((a, b) => (Number(b.created_at ?? 0) > Number(a.created_at ?? 0) ? b : a));
      // `created_by` 0 = o sistema (API do agente, Salesbot); > 0 = uma PESSOA mexendo no cartão (medido 15/12: Salto/Tatuí/Canaã/Balsas, as marcas do sistema são todas 0)
      return { em: Number(ultimo.created_at), porUsuario: Number(ultimo.created_by ?? 0) };
    } catch (err) {
      wrapAxiosError(err, `ultimaMudancaDoCampo(${leadId}, ${fieldId})`);
    }
  }

  async atividadeHumanaDesde(
    leadId: number,
    desdeUnix: number,
  ): Promise<{ houve: boolean; quando: number | null; tipo: string | null; porUsuario: number | null }> {
    const vazio = { houve: false, quando: null, tipo: null, porUsuario: null };
    try {
      const { data } = await this.http.get<{
        _embedded?: {
          events?: Array<{ type?: string; created_by?: number; created_at?: number }>;
        };
      }>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[created_at][from]': desdeUnix,
          limit: 100,
        },
      });
      const eventos = data?._embedded?.events ?? [];
      // Responder pelo chat NÃO gera evento com autor: o Kommo grava
      // `outgoing_chat_message` com created_by=0, igual ao que o robô manda. Só
      // com o filtro de autor, a equipe respondia e o alerta disparava mesmo
      // assim ("ninguém respondeu" com o áudio da atendente na tela).
      //
      // Depois do handoff a IA está pausada, então mensagem que sai dali em
      // diante é de gente. A folga cobre a própria despedida da IA, que sai
      // no mesmo instante do handoff.
      const FOLGA_S = 90;
      const humano = eventos
        .filter(
          (e) =>
            Number(e.created_by ?? 0) > 0 ||
            (e.type === 'outgoing_chat_message' && Number(e.created_at ?? 0) > desdeUnix + FOLGA_S),
        )
        .sort((a, b) => Number(a.created_at ?? 0) - Number(b.created_at ?? 0))[0];
      if (!humano) return vazio;
      return {
        houve: true,
        quando: Number(humano.created_at ?? 0) || null,
        tipo: humano.type ?? null,
        porUsuario: Number(humano.created_by ?? 0) || null,
      };
    } catch {
      return vazio;
    }
  }

  /**
   * O CONTATO recebeu mensagem do paciente desde `desdeEpoch`? O chat mora no CONTATO: pedir
   * `incoming_chat_message` por lead devolve 204. Pergunta com janela (filter created_at from) e
   * limit 1: não depende da ordem que a API devolve. Erro de API LANÇA — quem decide prazo por
   * isto não pode confundir "API caiu" com "paciente nunca escreveu".
   */
  async contatoEscreveuDesde(contactId: number, desdeEpoch: number): Promise<boolean> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ id?: string }> } }>('/events', {
        params: {
          'filter[entity]': 'contact',
          'filter[entity_id][]': contactId,
          'filter[type][]': 'incoming_chat_message',
          'filter[created_at][from]': desdeEpoch,
          limit: 1,
        },
      });
      return (data?._embedded?.events ?? []).length > 0;
    } catch (err) {
      wrapAxiosError(err, `contatoEscreveuDesde(${contactId})`);
    }
  }

  /**
   * Hora (epoch s) da mensagem MAIS RECENTE do paciente no chat desde `desdeEpoch`, ou null se ele não
   * escreveu. É o "ele respondeu ao 'Posso te ligar agora?'" da ligação pelo WhatsApp. Mesma consulta de
   * `contatoEscreveuDesde` (o chat mora no CONTATO). Erro lança: "não consegui ler" não é "não escreveu".
   */
  async ultimaMensagemDoContatoDesde(contactId: number, desdeEpoch: number): Promise<number | null> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ created_at?: number }> } } | ''>('/events', {
        params: {
          'filter[entity]': 'contact',
          'filter[entity_id][]': contactId,
          'filter[type][]': 'incoming_chat_message',
          'filter[created_at][from]': desdeEpoch,
          limit: 50,
        },
      });
      const quando = ((data && data._embedded?.events) || [])
        .map((e) => Number(e.created_at ?? 0))
        .filter((t) => t >= desdeEpoch);
      return quando.length ? Math.max(...quando) : null;
    } catch (err) {
      wrapAxiosError(err, `ultimaMensagemDoContatoDesde(${contactId})`);
    }
  }

  /**
   * Registra ligações no histórico (`POST /api/v4/calls`) — o mesmo caminho da 3C. O Kommo acha o contato
   * pelo TELEFONE e põe a ligação lá (nota de ligação no contato e no cartão). Devolve os ids criados e os
   * erros que o Kommo listou (telefone que não casou com ninguém aparece em `errors`, com 200).
   */
  async registrarChamadas(chamadas: Array<Record<string, unknown>>): Promise<{ ids: number[]; erros: unknown[] }> {
    try {
      const { data } = await this.http.post<{
        errors?: unknown[];
        _embedded?: { calls?: Array<{ id?: number }>; errors?: unknown[] };
      }>('/calls', chamadas);
      const ids = (data?._embedded?.calls ?? []).map((c) => Number(c.id)).filter((n) => Number.isFinite(n) && n > 0);
      const erros = [...(data?.errors ?? []), ...(data?._embedded?.errors ?? [])];
      return { ids, erros };
    } catch (err) {
      wrapAxiosError(err, 'registrarChamadas');
    }
  }

  /** O cartão mudou de etapa desde `desdeEpoch`? (acabou de chegar onde está). Erro lança. */
  async leadMudouEtapaDesde(leadId: number, desdeEpoch: number): Promise<boolean> {
    try {
      const { data } = await this.http.get<{ _embedded?: { events?: Array<{ id?: string }> } }>('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[entity_id][]': leadId,
          'filter[type][]': 'lead_status_changed',
          'filter[created_at][from]': desdeEpoch,
          limit: 1,
        },
      });
      return (data?._embedded?.events ?? []).length > 0;
    } catch (err) {
      wrapAxiosError(err, `leadMudouEtapaDesde(${leadId})`);
    }
  }

  async createLossReason(name: string): Promise<{ id: number; name: string } | null> {
    try {
      const { data } = await this.http.post<{
        _embedded?: { loss_reasons?: Array<{ id: number; name: string }> };
      }>('/leads/loss_reasons', [{ name }]);
      return data?._embedded?.loss_reasons?.[0] ?? null;
    } catch (err) {
      wrapAxiosError(err, `createLossReason(${name})`);
    }
  }

  /** Todas as páginas: quem cria motivo que "falta" não pode deixar de ver um que está na página 2. */
  async listLossReasons(): Promise<Array<{ id: number; name: string }>> {
    const todos: Array<{ id: number; name: string }> = [];
    try {
      for (let page = 1; page <= 20; page++) {
        const { data } = await this.http.get<{
          _embedded?: { loss_reasons?: Array<{ id: number; name: string }> };
        }>('/leads/loss_reasons', { params: { page, limit: 250 } });
        const lote = data?._embedded?.loss_reasons ?? [];
        todos.push(...lote);
        if (lote.length < 250) break;
      }
      return todos;
    } catch (err) {
      wrapAxiosError(err, 'listLossReasons');
    }
  }

  /**
   * Só `name`: medido na conta de laboratório (19/10/2026), o PATCH com `name` troca o nome e ZERA
   * `first_name`/`last_name` — não sobra pedaço do nome do perfil ("Gomes" / "Kamylla") pendurado.
   */
  async updateContactName(contactId: number, name: string): Promise<void> {
    try {
      await this.http.patch(`/contacts/${contactId}`, { name });
    } catch (err) {
      wrapAxiosError(err, `updateContactName(${contactId}, ${name})`);
    }
  }

  /** Contato novo com um ou mais telefones (telefone-de-familiar.ts grava com e sem o nono dígito). */
  async criarContato(args: { nome: string; telefones: string[] }): Promise<number | null> {
    try {
      const { data } = await this.http.post<{ _embedded?: { contacts?: Array<{ id: number }> } }>('/contacts', [
        {
          name: args.nome,
          custom_fields_values: [{ field_code: 'PHONE', values: args.telefones.map((value) => ({ value, enum_code: 'MOB' })) }],
        },
      ]);
      const id = Number(data?._embedded?.contacts?.[0]?.id);
      return Number.isFinite(id) && id > 0 ? id : null;
    } catch (err) {
      wrapAxiosError(err, `criarContato(${args.nome})`);
      return null;
    }
  }

  /** Liga um contato que já existe a mais um cartão (o contato continua nos cartões dele). */
  async vincularContatoAoLead(leadId: number, contactId: number): Promise<void> {
    try {
      await this.http.post(`/leads/${leadId}/link`, [{ to_entity_id: contactId, to_entity_type: 'contacts' }]);
    } catch (err) {
      wrapAxiosError(err, `vincularContatoAoLead(${leadId}, ${contactId})`);
    }
  }

  async updateLeadName(leadId: number, name: string): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, { name });
    } catch (err) {
      wrapAxiosError(err, `updateLeadName(${leadId}, ${name})`);
    }
  }

  /** Leads criados no intervalo (epoch em segundos), até 4 páginas de 250 — o título padrão conta os "Lead N dd/mm/aaaa" do dia. */
  async listLeadsCriadosEntre(deUnix: number, ateUnix: number): Promise<KommoLead[]> {
    const all: KommoLead[] = [];
    for (let page = 1; page <= 4; page++) {
      try {
        const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
          params: { limit: 250, page, 'filter[created_at][from]': deUnix, 'filter[created_at][to]': ateUnix, 'order[created_at]': 'asc' },
        });
        const leads = data?._embedded?.leads ?? [];
        all.push(...leads);
        if (leads.length < 250) break;
      } catch (err) {
        wrapAxiosError(err, `listLeadsCriadosEntre(${deUnix}, ${ateUnix})`);
      }
    }
    return all;
  }

  /**
   * Leads criados OU mexidos numa janela (epoch em segundos), com os campos. Diferente de
   * `listLeadsCriadosEntre`, avisa quando bateu no teto de páginas (`truncado`), porque quem soma
   * precisa saber que a lista veio cortada — senão o número sai menor e parece resultado.
   * O Kommo não filtra por campo personalizado (testado: `filter[custom_fields_values]` dá 400);
   * por isso "consulta nos últimos 7 dias" vem de "mexido nos últimos 7 dias" + filtro local.
   */
  async listLeadsNaJanela(
    /** `closed_at` = quando entrou em GANHO/PERDIDO (142/143) — use com `etapa` */
    campo: 'created_at' | 'updated_at' | 'closed_at',
    deUnix: number,
    ateUnix: number,
    maxPaginas = 8,
    /** traz os ids dos contatos de cada lead (`with=contacts`), pra buscar o telefone em lote depois */
    comContatos = false,
    /** só cartões nesta etapa (ex.: COMERCIAL/142 pra "entrou em GANHO") */
    etapa?: { pipelineId: number; statusId: number },
  ): Promise<{ leads: KommoLead[]; truncado: boolean }> {
    const leads: KommoLead[] = [];
    // A API só ordena por id, created_at e updated_at; por closed_at, o id mais novo vem primeiro.
    const ordem = campo === 'closed_at' ? 'id' : campo;
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } } | ''>('/leads', {
          // mais recente primeiro: se bater no teto, o corte leva o mais antigo, nunca o de hoje
          params: {
            limit: 250,
            page,
            [`filter[${campo}][from]`]: deUnix,
            [`filter[${campo}][to]`]: ateUnix,
            [`order[${ordem}]`]: 'desc',
            ...(etapa
              ? { 'filter[statuses][0][pipeline_id]': etapa.pipelineId, 'filter[statuses][0][status_id]': etapa.statusId }
              : {}),
            ...(comContatos ? { with: 'contacts' } : {}),
          },
        });
        const lote = (data && data._embedded?.leads) || [];
        leads.push(...lote);
        if (lote.length < 250) return { leads, truncado: false };
      } catch (err) {
        wrapAxiosError(err, `listLeadsNaJanela(${campo}, ${deUnix}, ${ateUnix}, p${page})`);
      }
    }
    return { leads, truncado: true };
  }

  /**
   * `contatoId` = contato principal do cartão, que já vem no mesmo GET — é onde mora o nome que os
   * modelos do WhatsApp usam ("Olá, {{contact.name}}"). Ver `lib/nome-no-contato.ts`.
   */
  async updateLeadTitleWithDate(
    leadId: number,
    nome: string,
    tz: string = 'America/Sao_Paulo',
  ): Promise<{ previous: string | null; desired: string; changed: boolean; contatoId: number | null }> {
    const lead = await this.getLead(leadId);
    const contatos = lead._embedded?.contacts ?? [];
    const contatoId = (contatos.find((c) => c.is_main) ?? contatos[0])?.id ?? null;
    const createdAtMs = (lead.created_at ?? Math.floor(Date.now() / 1000)) * 1000;
    const dateBR = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(createdAtMs));
    const desired = `${nome.trim()} ${dateBR}`;
    const previous = lead.name ?? null;
    if (previous === desired) {
      return { previous, desired, changed: false, contatoId };
    }
    await this.updateLeadName(leadId, desired);
    return { previous, desired, changed: true, contatoId };
  }

  /**
   * Notas do cartão, das mais recentes para as mais antigas (o conector `kommo_notas` lê por aqui). Sem nota o Kommo
   * devolve 204 sem corpo. `periodo` em epoch (s), pelo `created_at` da nota.
   */
  async listarNotasDoLead(
    leadId: number,
    limite: number,
    periodo: { desde?: number; ate?: number } = {},
  ): Promise<{ notas: NotaKommo[]; truncado: boolean }> {
    const notas: NotaKommo[] = [];
    for (let page = 1; page <= 4; page++) {
      let lote: NotaKommo[];
      try {
        const { data } = await this.http.get<{ _embedded?: { notes?: NotaKommo[] } } | ''>(`/leads/${leadId}/notes`, {
          params: { page, limit: 250, 'order[id]': 'desc' },
        });
        lote = (data || undefined)?._embedded?.notes ?? [];
      } catch (err) {
        wrapAxiosError(err, `listarNotasDoLead(${leadId})`);
      }
      for (const n of lote) {
        if (periodo.ate !== undefined && n.created_at > periodo.ate) continue;
        if (periodo.desde !== undefined && n.created_at < periodo.desde) return { notas, truncado: false };
        notas.push(n);
        if (notas.length >= limite) return { notas, truncado: true };
      }
      if (lote.length < 250) return { notas, truncado: false };
    }
    return { notas, truncado: true };
  }

  async addLeadNote(leadId: number, text: string): Promise<{ id?: number } | null> {
    try {
      const { data } = await this.http.post<{
        _embedded?: { notes?: Array<{ id: number }> };
      }>(`/leads/${leadId}/notes`, [
        { note_type: 'common', params: { text: downgradeEmoji(text) } },
      ]);
      const id = data?._embedded?.notes?.[0]?.id;
      return id ? { id } : null;
    } catch (err) {
      wrapAxiosError(err, `addLeadNote(${leadId})`);
    }
  }

  async listLeads(maxPages: number = 4): Promise<KommoLead[]> {
    const all: KommoLead[] = [];
    for (let page = 1; page <= maxPages; page++) {
      try {
        const { data } = await this.http.get<{
          _embedded?: { leads?: KommoLead[] };
          _links?: { next?: { href: string } };
        }>('/leads', { params: { page, limit: 250 } });
        const leads = data?._embedded?.leads ?? [];
        all.push(...leads);
        if (!data?._links?.next || leads.length === 0) break;
      } catch (err) {
        if (page === 1) wrapAxiosError(err, 'listLeads');
        break;
      }
    }
    return all;
  }

  async listLeadsDesde(desdeEpochSeg: number, limite = 100): Promise<KommoLead[]> {
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
        params: {
          limit: Math.min(limite, 250),
          'filter[created_at][from]': desdeEpochSeg,
          order: { created_at: 'desc' },
        },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listLeadsDesde');
      return [];
    }
  }

  async listLeadsAtualizadosDesde(
    desdeEpochSeg: number,
    limite = 250,
  ): Promise<Array<{ id: number; status_id?: number; loss_reason_id?: number | null }>> {
    try {
      const { data } = await this.http.get<{
        _embedded?: { leads?: Array<{ id: number; status_id?: number; loss_reason_id?: number | null }> };
      }>('/leads', {
        params: {
          limit: Math.min(limite, 250),
          'filter[updated_at][from]': desdeEpochSeg,
          order: { updated_at: 'desc' },
        },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listLeadsAtualizadosDesde');
      return [];
    }
  }

  async listLeadsAtualizadosComCampos(desdeEpochSeg: number, limite = 250): Promise<KommoLead[]> {
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
        params: {
          limit: Math.min(limite, 250),
          'filter[updated_at][from]': desdeEpochSeg,
          order: { updated_at: 'desc' },
          with: 'tags', // o vigia de cartão reconcilia a etiqueta "⚠ Revisar cartão" pelo estado real
        },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listLeadsAtualizadosComCampos');
      return [];
    }
  }

  /**
   * Leads cujo contato tem este telefone. O `query` do Kommo procura em
   * telefone/e-mail/nome; mandamos só dígitos (sem o 55) e o chamador confere o
   * número do contato quando houver mais de um candidato.
   */
  /** Leads parados numa etapa (até `limite`, mais recentes primeiro). Usado pelo sincronizador pra regra das 48 h em COMPARECEU. */
  async listLeadsPorEtapa(
    pipelineId: number,
    statusId: number,
    limite = 250,
    page = 1,
    comContatos = false,
    /** `desc` = os cartões mais novos primeiro (a fila da Ponte: com teto de páginas, corta os mais velhos). */
    ordem: 'asc' | 'desc' = 'asc',
  ): Promise<KommoLead[]> {
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
        params: {
          limit: Math.min(limite, 250),
          page,
          'filter[statuses][0][pipeline_id]': pipelineId,
          'filter[statuses][0][status_id]': statusId,
          'order[id]': ordem,
          ...(comContatos ? { with: 'contacts' } : {}),
        },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, `listLeadsPorEtapa(${pipelineId}, ${statusId})`);
      return [];
    }
  }

  /**
   * Uma página de 250 cartões com os campos, para quem varre a conta inteira (o robô do ⌂ Unidade). Sem
   * `atualizadosDesde`: do id mais novo ao mais velho — cartão novo entra no topo e só empurra a lista, então
   * andar página a página nunca pula ninguém. Com: os que mexeram desde então, os mais recentes primeiro.
   * LANÇA se o Kommo falhar: aqui página vazia quer dizer "acabou", nunca "deu erro".
   */
  async listLeadsPagina(page: number, opcoes: { atualizadosDesde?: number } = {}): Promise<KommoLead[]> {
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
        params: {
          limit: 250,
          page,
          ...(opcoes.atualizadosDesde !== undefined
            ? { 'filter[updated_at][from]': opcoes.atualizadosDesde, 'order[updated_at]': 'desc' }
            : { 'order[id]': 'desc' }),
        },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, `listLeadsPagina(${page})`);
    }
  }

  /**
   * Cartões nestas etapas que mexeram desde `desdeEpochSeg`, os MAIS ANTIGOS primeiro (uma página de 250): quem varre
   * a janela anda por ela pela data do último cartão lido, sem ficar preso nas primeiras páginas. Junta etapas de
   * funis diferentes numa chamada (ex.: o 143 do COMERCIAL e o do TRATAMENTO). LANÇA se o Kommo falhar.
   */
  async listLeadsDasEtapasDesde(
    etapas: ReadonlyArray<{ pipelineId: number; statusId: number }>,
    desdeEpochSeg: number,
    page = 1,
  ): Promise<KommoLead[]> {
    const params: Record<string, unknown> = { limit: 250, page, 'filter[updated_at][from]': desdeEpochSeg, 'order[updated_at]': 'asc' };
    etapas.forEach((e, i) => {
      params[`filter[statuses][${i}][pipeline_id]`] = e.pipelineId;
      params[`filter[statuses][${i}][status_id]`] = e.statusId;
    });
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', { params });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, `listLeadsDasEtapasDesde(${page})`);
    }
  }

  /**
   * UMA página (250) dos cartões ABERTOS nestas etapas, do id mais novo ao mais velho — a página `/ia/:slug` conta
   * as colunas com isto. Sem filtro de data: cartão novo entra no topo e só empurra a lista. LANÇA se o Kommo falhar
   * (página vazia quer dizer "acabou", nunca "deu erro"). Quem chama decide o teto de páginas.
   */
  async listLeadsAbertosPagina(etapas: ReadonlyArray<{ pipelineId: number; statusId: number }>, page = 1): Promise<KommoLead[]> {
    const params: Record<string, unknown> = { limit: 250, page, 'order[id]': 'desc' };
    etapas.forEach((e, i) => {
      params[`filter[statuses][${i}][pipeline_id]`] = e.pipelineId;
      params[`filter[statuses][${i}][status_id]`] = e.statusId;
    });
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } } | ''>('/leads', { params });
      return (data && data._embedded?.leads) || [];
    } catch (err) {
      wrapAxiosError(err, `listLeadsAbertosPagina(${page})`);
    }
  }

  /**
   * Mudanças de coluna desde `desdeEpoch` (uma página de 100), com o NOME do cartão que o Kommo já devolve junto
   * (`_embedded.entity`) e quem fez (`created_by`: 0 = integração/robô). LANÇA se o Kommo falhar; `temMais` diz que
   * existe página seguinte.
   */
  async mudancasDeEtapaDesde(desdeEpoch: number, page = 1): Promise<{ eventos: MudancaDeEtapaDoKommo[]; temMais: boolean }> {
    try {
      const { data, status } = await this.http.get<
        | {
            _embedded?: {
              events?: Array<{
                id?: string;
                entity_id?: number;
                created_by?: number;
                created_at?: number;
                value_before?: Array<{ lead_status?: { id?: number; pipeline_id?: number } }>;
                value_after?: Array<{ lead_status?: { id?: number; pipeline_id?: number } }>;
                _embedded?: { entity?: { name?: string } };
              }>;
            };
            _links?: { next?: unknown };
          }
        | ''
      >('/events', {
        params: {
          'filter[entity]': 'lead',
          'filter[type]': 'lead_status_changed',
          'filter[created_at][from]': desdeEpoch,
          // sem `with=lead_name` o Kommo manda só o id do cartão em `_embedded.entity` (medido em Timbó, 04/11/2026)
          with: 'lead_name',
          'order[created_at]': 'desc',
          limit: 100,
          page,
        },
      });
      if (status === 204 || !data) return { eventos: [], temMais: false };
      const lote = data._embedded?.events ?? [];
      const etapa = (v?: Array<{ lead_status?: { id?: number; pipeline_id?: number } }>) => {
        const s = v?.[0]?.lead_status;
        return s && Number.isInteger(s.id) && Number.isInteger(s.pipeline_id) ? { statusId: Number(s.id), pipelineId: Number(s.pipeline_id) } : null;
      };
      const eventos: MudancaDeEtapaDoKommo[] = [];
      for (const e of lote) {
        const leadId = Number(e.entity_id);
        if (!Number.isInteger(leadId) || leadId <= 0) continue;
        eventos.push({
          id: String(e.id ?? `${leadId}:${e.created_at}`),
          leadId,
          nome: typeof e._embedded?.entity?.name === 'string' ? e._embedded.entity.name : null,
          por: Number(e.created_by ?? 0) || 0,
          em: Number(e.created_at ?? 0) || 0,
          de: etapa(e.value_before),
          para: etapa(e.value_after),
        });
      }
      return { eventos, temMais: lote.length >= 100 && !!data._links?.next };
    } catch (err) {
      wrapAxiosError(err, `mudancasDeEtapaDesde(${page})`);
    }
  }

  async listLeadsPorTelefone(telefone: string, limite = 50): Promise<KommoLead[]> {
    let digitos = telefone.replace(/\D+/g, '');
    if (digitos.length >= 12 && digitos.startsWith('55')) digitos = digitos.slice(2);
    if (digitos.length < 8) return [];
    try {
      const { data } = await this.http.get<{ _embedded?: { leads?: KommoLead[] } }>('/leads', {
        params: { query: digitos, limit: Math.min(limite, 250), with: 'contacts' },
      });
      return data?._embedded?.leads ?? [];
    } catch (err) {
      wrapAxiosError(err, 'listLeadsPorTelefone');
      return [];
    }
  }

  async listPipelines(): Promise<KommoPipeline[]> {
    try {
      const { data } = await this.http.get<{
        _embedded?: {
          pipelines?: Array<{
            id: number;
            name: string;
            is_main?: boolean;
            is_archive?: boolean;
            sort?: number;
            _embedded?: { statuses?: KommoPipelineStatus[] };
          }>;
        };
      }>('/leads/pipelines');
      const pipelines = data?._embedded?.pipelines ?? [];
      return pipelines.map((p) => ({
        id: p.id,
        name: p.name,
        is_main: p.is_main,
        is_archive: p.is_archive,
        sort: p.sort,
        statuses: p._embedded?.statuses ?? [],
      }));
    } catch (err) {
      wrapAxiosError(err, 'listPipelines');
    }
  }

  async isLeadFieldChecked(leadId: number, fieldId: number): Promise<boolean> {
    let lead: KommoLead;
    try {
      lead = (await this.http.get<KommoLead>(`/leads/${leadId}`)).data;
    } catch (err) {
      wrapAxiosError(err, `isLeadFieldChecked:getLead(${leadId})`);
    }
    return caixinhaMarcada(lead.custom_fields_values?.find((f) => f.field_id === fieldId)?.values?.[0]?.value);
  }

  async setLeadFieldFlag(leadId: number, fieldId: number, value: boolean): Promise<void> {
    try {
      await this.http.patch(`/leads/${leadId}`, {
        custom_fields_values: [{ field_id: fieldId, values: [{ value }] }],
      });
    } catch (err) {
      wrapAxiosError(err, `setLeadFieldFlag(${leadId}, ${fieldId}, ${value})`);
    }
  }

  async getCustomField(fieldId: number): Promise<KommoCustomField> {
    try {
      const { data } = await this.http.get<KommoCustomField>(`/leads/custom_fields/${fieldId}`);
      return data;
    } catch (err) {
      wrapAxiosError(err, `getCustomField(${fieldId})`);
    }
  }

  /**
   * Etiquetas cujo nome contém `texto`. Listar todas não serve em conta com milhares de etiquetas de
   * importação: em Imperatriz (4 unidades num Kommo só) as da campanha nem chegavam nas 12 primeiras páginas.
   */
  async buscarEtiquetas(texto: string, maxPaginas = 4): Promise<KommoTag[]> {
    const out: KommoTag[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<{ _embedded?: { tags?: KommoTag[] }; _links?: { next?: unknown } } | ''>('/leads/tags', {
          params: { query: texto, page, limit: 250 },
        });
        const tags = (data && data._embedded?.tags) || [];
        out.push(...tags);
        if (!data || !data._links?.next || tags.length === 0) break;
      } catch (err) {
        wrapAxiosError(err, `buscarEtiquetas(${texto}, p${page})`);
      }
    }
    return out;
  }

  async listLeadTags(maxPaginas = 4): Promise<KommoTag[]> {
    const all: KommoTag[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      try {
        const { data } = await this.http.get<{
          _embedded?: { tags?: KommoTag[] };
          _links?: { next?: { href: string } };
        }>('/leads/tags', { params: { page, limit: 250 } });
        const tags = data?._embedded?.tags ?? [];
        all.push(...tags);
        if (!data?._links?.next || tags.length === 0) break;
      } catch (err) {
        if (page === 1) wrapAxiosError(err, 'listLeadTags');
        break;
      }
    }
    return all;
  }

  async getSalesbot(salesbotId: number): Promise<KommoSalesbot> {
    try {
      const { data } = await this.http.get<KommoSalesbot>(`/salesbot/${salesbotId}`);
      return data;
    } catch (err) {
      wrapAxiosError(err, `getSalesbot(${salesbotId})`);
    }
  }

  async triggerSalesbot(
    salesbotId: number,
    leadId: number,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.http.post(`/bots/${salesbotId}/run`, {
        entity_id: leadId,
        entity_type: 'leads',
      });
      return { ok: true };
    } catch (err) {
      const status = axios.isAxiosError(err) ? err.response?.status : undefined;
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `${status ?? '?'}: ${msg}` };
    }
  }

  async runSalesbot({
    leadId,
    salesbotId,
    replyFieldId,
    text,
    talkId,
    recorder,
  }: {
    leadId: number;
    salesbotId: number;
    replyFieldId: number;
    text: string;
    /** Conversa oficial, usada pra conferir se a fala já saiu antes de retentar. */
    talkId?: number;
    recorder?: KommoStepRecorder;
  }): Promise<unknown> {
    if (entregaDuplicada(leadId, text)) {
      logger.warn({ leadId, salesbotId }, 'runSalesbot: MESMO texto ja enviado a este lead — PULANDO (anti-duplicata)');
      await recorder?.step({
        kind: 'KOMMO_ACTION',
        title: '🛑 Anti-duplicata: mesmo texto já enviado a este lead — envio pulado',
        payload: { leadId, salesbotId, mode: 'skipped_duplicate' },
      });
      return { via: 'skipped_duplicate' };
    }

    const t0Patch = performance.now();
    try {
      // fala ao paciente: sem travessão (João 18/11: "fica parecendo IA")
      const safeText = downgradeEmoji(semTravessao(text), this.creds.slug);
      const wasDowngraded = safeText !== text;
      const sentBytes = Buffer.byteLength(safeText, 'utf8');
      const hasEmoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(safeText);
      await this.http.patch(
        `/leads/${leadId}`,
        { custom_fields_values: [{ field_id: replyFieldId, values: [{ value: safeText }] }] },
        SEM_REPETIR_NA_REDE, // regravar a fala dispararia o envio de novo nas contas que mandam pelo gatilho do campo
      );
      registrarEntrega(leadId, text);
      const patchMs = Math.round(performance.now() - t0Patch);
      logger.info(
        {
          leadId,
          replyFieldId,
          route: 'patch_field',
          sentText: safeText,
          originalText: wasDowngraded ? text : undefined,
          sentLen: safeText.length,
          sentBytes,
          hasEmoji,
          wasDowngraded,
        },
        'runSalesbot: PATCH no campo Resposta IA enviado',
      );
      await recorder?.step({
        kind: 'KOMMO_ACTION',
        title: `📤 PATCH "Resposta IA" — ${safeText.length} chars, ${sentBytes} bytes${hasEmoji ? ' (emoji BMP)' : ''}${wasDowngraded ? ' [downgrade]' : ''}`,
        payload: {
          leadId,
          replyFieldId,
          sentText: safeText,
          originalText: wasDowngraded ? text : undefined,
          sentLen: safeText.length,
          sentBytes,
          hasEmoji,
          wasDowngraded,
        },
        latencyMs: patchMs,
      });

      if (hasEmoji || wasDowngraded) {
        const t0Read = performance.now();
        try {
          const { data: lead } = await this.http.get<KommoLead>(`/leads/${leadId}`);
          const readMs = Math.round(performance.now() - t0Read);
          const stored = lead.custom_fields_values?.find((f) => f.field_id === replyFieldId);
          const storedValue = stored?.values?.[0]?.value;
          const storedStr =
            typeof storedValue === 'string' ? storedValue : JSON.stringify(storedValue);
          const storedHasEmoji =
            typeof storedStr === 'string'
              ? /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(storedStr)
              : false;
          const match = storedStr === safeText;
          logger.info(
            { leadId, replyFieldId, storedValue: storedStr, storedHasEmoji, match, wasDowngraded },
            match
              ? '🟢 Kommo armazenou idêntico ao enviado (downgrade efetivo)'
              : '🔴 Storage do Kommo divergiu mesmo após downgrade — investigar',
          );
          await recorder?.step({
            kind: 'KOMMO_ACTION',
            title: match
              ? `🟢 Readback: Kommo armazenou idêntico (${storedStr.length} chars)`
              : '🔴 Readback: divergência mesmo após downgrade',
            payload: {
              sentText: safeText,
              originalText: wasDowngraded ? text : undefined,
              storedValue: storedStr,
              storedHasEmoji,
              match,
              wasDowngraded,
              diagnostico: match
                ? 'Downgrade resolveu — mensagem chegou íntegra ao Kommo.'
                : 'Mesmo com chars BMP houve perda — Kommo pode estar aplicando outro filtro de sanitização.',
            },
            latencyMs: readMs,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.warn({ err, leadId }, 'readback falhou — não conseguimos ler o campo de volta');
          await recorder?.step({
            kind: 'ERROR',
            title: `Readback falhou: ${msg}`,
            payload: { leadId, error: msg },
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Guardar o corpo da resposta do Kommo, não só o status. Sem ele, um 400
      // recorrente vira adivinhação: testei tamanho (400 chars passam) e emoji
      // fora do BMP (passam) sem descobrir a causa, porque o erro só dizia
      // "status code 400". O `detail` do Kommo diz qual campo ele recusou.
      const status = axios.isAxiosError(err) ? err.response?.status : undefined;
      const corpo = axios.isAxiosError(err) ? err.response?.data : undefined;
      await recorder?.step({
        kind: 'ERROR',
        title: `❌ PATCH no campo "Resposta IA" falhou: ${msg}`,
        payload: {
          leadId,
          replyFieldId,
          error: msg,
          status,
          respostaKommo: corpo ? JSON.stringify(corpo).slice(0, 700) : undefined,
          tamanhoTexto: text?.length,
        },
      });
      wrapAxiosError(err, `runSalesbot:setField(${leadId}, field=${replyFieldId})`);
    }

    if (this.creds.salesbotExecuteEnabled) {
      const t0Run = performance.now();
      try {
        // Retentativa só pra erro de rede. `socket hang up` derrubou a primeira
        // conversa que a IA de Mossoró atendeu (19/09/2026) e o mesmo endpoint
        // respondeu 202 na repetição manual. Antes de repetir, confiro se a fala
        // já saiu — disparar o bot duas vezes manda a mensagem duas vezes.
        let tentativa = 0;
        for (;;) {
          try {
            await this.http.post(`/bots/${salesbotId}/run`, {
              entity_id: leadId,
              entity_type: 'leads',
            });
            break;
          } catch (err) {
            const status = axios.isAxiosError(err) ? err.response?.status : undefined;
            const code = axios.isAxiosError(err) ? err.code : undefined;
            const msg = err instanceof Error ? err.message : String(err);
            // Sem `talkId` não há como conferir se a fala já saiu, e aí a
            // retentativa seria no escuro. O caminho de fora-do-horário
            // (webhook.controller) chama daqui sem conversa em mãos: nele vale a
            // regra antiga, uma tentativa só. Mandar a mesma mensagem duas vezes
            // é pior do que não recuperar de um soluço de rede.
            if (
              tentativa >= ESPERAS_MS.length ||
              !talkId ||
              !valeRetentar({ status, code, message: msg })
            ) {
              throw err;
            }

            await new Promise((r) => setTimeout(r, ESPERAS_MS[tentativa]));
            const vistas = await this.listTalkMessages(talkId, 15).catch(() => null);
            // Leitura falhou: continuo sem saber se saiu, então não arrisco.
            if (vistas === null) throw err;
            if (jaSaiu(vistas, text, Math.floor(Date.now() / 1000))) {
              logger.info(
                { leadId, salesbotId, tentativa },
                'runSalesbot: a fala já tinha saído — não disparo de novo',
              );
              await recorder?.step({
                kind: 'KOMMO_ACTION',
                title: `🤖 /execute: ${msg} na tentativa ${tentativa + 1}, mas a mensagem já tinha saído`,
                payload: { leadId, salesbotId, tentativa: tentativa + 1, erro: msg },
              });
              return { runApi: 'execute', triggeredBy: 'execute_api', salesbotId, jaEntregue: true };
            }
            tentativa += 1;
            logger.warn(
              { leadId, salesbotId, tentativa, erro: msg },
              'runSalesbot: falha de rede no disparo — retentando',
            );
          }
        }
        const runMs = Math.round(performance.now() - t0Run);
        logger.info(
          { leadId, salesbotId, route: 'bots_run', tentativas: tentativa + 1 },
          'runSalesbot: POST /bots/{id}/run (modo /execute) enviado',
        );
        await recorder?.step({
          kind: 'KOMMO_ACTION',
          title: `🤖 /execute: POST /bots/${salesbotId}/run (entity_type=leads)`,
          payload: {
            leadId,
            salesbotId,
            triggeredBy: 'execute_api',
            endpoint: `/api/v4/bots/${salesbotId}/run`,
            nota: 'Modo /execute: o gatilho de "campo mudou" do Digital Pipeline DEVE estar DESLIGADO nesta unidade pra não duplicar.',
          },
          latencyMs: runMs,
        });
        return { runApi: 'execute', triggeredBy: 'execute_api', salesbotId };
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        const msg = err instanceof Error ? err.message : String(err);
        await recorder?.step({
          kind: 'ERROR',
          title: `❌ /execute POST /bots/${salesbotId}/run falhou (${status ?? '?'}): ${msg}`,
          payload: { leadId, salesbotId, status, error: msg },
        });
        wrapAxiosError(err, `runSalesbot:execute(${leadId}, bot=${salesbotId})`);
      }
    }

    await recorder?.step({
      kind: 'KOMMO_ACTION',
      title: '✅ PATCH-only: Digital Pipeline aciona o Salesbot ao mudar o campo',
      payload: {
        leadId,
        salesbotId,
        triggeredBy: 'field_change',
        nota: 'O envio depende do gatilho "Digital Pipeline → Quando o campo Resposta IA mudar → rodar Salesbot" configurado no Kommo desta conta.',
      },
    });
    return { runApi: 'patch_only', triggeredBy: 'field_change', salesbotId };
  }

  async sendChatReply({
    leadId,
    text,
    chatId,
    talkId,
    contactId,
    recorder,
  }: SendChatReplyParams): Promise<SendChatReplyResult> {
    if (this.creds.bypassSalesbot && this.creds.replyFieldId) {
      const t0 = performance.now();
      try {
        const chunks = splitIntoChunks(downgradeEmoji(semTravessao(text), this.creds.slug), 240);
        for (let i = 0; i < chunks.length; i++) {
          await this.http.patch(
            `/leads/${leadId}`,
            { custom_fields_values: [{ field_id: this.creds.replyFieldId, values: [{ value: chunks[i] }] }] },
            SEM_REPETIR_NA_REDE, // o gatilho do campo manda a fala — regravar mandaria duas vezes
          );
          if (i < chunks.length - 1) {
            await new Promise((r) => setTimeout(r, INTER_CHUNK_DELAY_MS));
          }
        }
        const ms = Math.round(performance.now() - t0);
        logger.info(
          { leadId, replyFieldId: this.creds.replyFieldId, chunks: chunks.length, mode: 'patch_only' },
          'kommo bypass: PATCH-only no campo Resposta IA (Digital Pipeline cuida do envio)',
        );
        await recorder?.step({
          kind: 'KOMMO_ACTION',
          title: `📤 Modo "edição manual" — PATCH ${chunks.length}× no campo, Digital Pipeline cuida do envio`,
          payload: {
            mode: 'patch_only',
            chunks: chunks.length,
            sentText: text,
            leadId,
            replyFieldId: this.creds.replyFieldId,
          },
          latencyMs: ms,
        });
        return { via: 'salesbot', detail: { mode: 'patch_only', chunks: chunks.length } };
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn({ err, leadId, status }, 'kommo bypass: PATCH falhou, tentando outros caminhos');
        await recorder?.step({
          kind: 'ERROR',
          title: `❌ Bypass PATCH falhou (${status ?? '?'}): ${msg}`,
          payload: { leadId, status, error: msg },
          latencyMs: Math.round(performance.now() - t0),
        });
      }
    } else if (this.creds.salesbotId && this.creds.replyFieldId) {
      try {
        logger.debug({ leadId, originalText: text }, 'kommo salesbot: enviando resposta da IA');
        const data = await this.runSalesbot({
          leadId,
          salesbotId: this.creds.salesbotId,
          replyFieldId: this.creds.replyFieldId,
          text,
          talkId: Number(talkId) || undefined,
          recorder,
        });
        logger.info(
          { leadId, salesbotId: this.creds.salesbotId, len: text.length },
          'kommo salesbot disparado',
        );
        return { via: 'salesbot', detail: data };
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        logger.warn({ err, leadId, status }, 'salesbot falhou, tentando outros caminhos');
      }
    }

    if (chatId) {
      const t0 = performance.now();
      // sem o slug de propósito (o caminho nunca aplicou sem-carinha); só o ☺️ da confirmação, onde a unidade o liga, é protegido
      const safeText = preservandoSorrisoColorido(this.creds.slug, semTravessao(text), (t) => downgradeEmoji(t));
      const wasDowngraded = safeText !== text;
      try {
        const { data } = await this.http.post(`/chats/${chatId}/messages`, {
          text: safeText,
          ...(talkId ? { talk_id: talkId } : {}),
          ...(contactId ? { contact_id: contactId } : {}),
        });
        const ms = Math.round(performance.now() - t0);
        logger.info({ leadId, chatId, talkId, wasDowngraded }, 'kommo chat message enviada');
        await recorder?.step({
          kind: 'KOMMO_ACTION',
          title: `📨 Mensagem enviada via /chats/${chatId}/messages${wasDowngraded ? ' [downgrade]' : ''}`,
          payload: {
            leadId,
            chatId,
            talkId,
            sentText: safeText,
            originalText: wasDowngraded ? text : undefined,
            wasDowngraded,
          },
          latencyMs: ms,
        });
        return { via: 'chat_message', detail: data };
      } catch (err) {
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        const body = axios.isAxiosError(err) ? err.response?.data : undefined;
        logger.warn(
          { leadId, chatId, talkId, status, body },
          'kommo /chats/{id}/messages falhou — caindo pra nota interna (mensagem NÃO vai pro paciente)',
        );
        await recorder?.step({
          kind: 'ERROR',
          title: `⚠️ /chats/${chatId}/messages falhou (${status ?? '?'}) — caindo pra nota interna`,
          payload: {
            leadId,
            chatId,
            status,
            body,
            atencao:
              'Sua conta Kommo não suporta esse endpoint. Mensagem vai virar nota interna (paciente NÃO recebe).',
          },
          latencyMs: Math.round(performance.now() - t0),
        });
      }
    }

    const t0Note = performance.now();
    try {
      const { data } = await this.http.post(`/leads/${leadId}/notes`, [
        { note_type: 'common', params: { text: `🤖 IA: ${text}` } },
      ]);
      const ms = Math.round(performance.now() - t0Note);
      logger.info({ leadId }, 'kommo nota criada com resposta da IA');
      await recorder?.step({
        kind: 'KOMMO_ACTION',
        title: `📝 Caiu no fallback: nota interna criada (paciente NÃO recebe)`,
        payload: {
          leadId,
          sentText: text,
          atencao:
            'Esta é a última camada de fallback. O paciente NÃO recebeu a mensagem — só ficou registrada como nota no lead pra revisão.',
        },
        latencyMs: ms,
      });
      return { via: 'lead_note', detail: data };
    } catch (err) {
      wrapAxiosError(err, `sendChatReply(${leadId})`);
    }
  }

  /**
   * Lança um Salesbot num lead. Usado no modo widget porque o Kommo só oferece
   * gatilho de "chat iniciado" — que não dispara da 2ª mensagem em diante. Aqui
   * quem decide a hora de rodar somos nós, a cada mensagem recebida.
   */
  async runBot(botId: number, entityId: number, entityType: 'leads' | 'contacts'): Promise<void> {
    const t0 = performance.now();
    try {
      await this.http.post(`/bots/${botId}/run`, { entity_id: entityId, entity_type: entityType });
      logger.info(
        { botId, entityId, entityType, ms: Math.round(performance.now() - t0) },
        'widget: Salesbot lançado por API',
      );
    } catch (err) {
      wrapAxiosError(err, `runBot(${botId}, ${entityType}=${entityId})`);
    }
  }

  /**
   * Descobre o contato do chat de um lead.
   *
   * Importa MUITO no modo widget: lançar o bot com `entity_type: leads` faz o
   * Kommo rodar em contexto de MARKETINGBOT — o `show` é aceito com 200 e
   * descartado em silêncio, porque não há conversa. Com o contato, o bot roda
   * como SALESBOT e a resposta chega no WhatsApp.
   */
  async getFirstContactId(leadId: number): Promise<number | null> {
    try {
      const lead = await this.getLead(leadId);
      const contatos = (lead as { _embedded?: { contacts?: Array<{ id?: number }> } })._embedded?.contacts;
      const id = contatos?.find((c) => typeof c.id === 'number')?.id;
      return typeof id === 'number' ? id : null;
    } catch {
      return null;
    }
  }

  /**
   * Encerra o bot sem falar nada com o paciente.
   *
   * Precisa existir porque há caminhos em que o agente decide NÃO responder (IA
   * pausada por humano, fora do escopo, handoff). Sem isso o bot fica pendurado
   * pra sempre naquele contato — e como só roda um bot por contato, a próxima
   * mensagem dele não dispara nada. As sessões ativas só crescem.
   *
   * `execute_handlers` vazio não serve (400 TooFew), então mandamos `stop`. Se
   * o Kommo recusar esse handler também, engolimos o erro: pendurado é ruim,
   * mas quebrar o fluxo de quem NÃO ia receber resposta seria pior.
   */
  async finalizarSalesbotWidget(returnUrl: string): Promise<boolean> {
    // o `return_url` vem do corpo de uma chamada de fora e o cliente manda o token da unidade a qualquer URL absoluta: só a conta Kommo da própria unidade
    if (!returnUrlDoKommoConfere(returnUrl, this.creds.subdomain)) {
      logger.warn({ unit: this.creds.subdomain }, 'widget: return_url fora da conta Kommo da unidade — recusado, nenhuma chamada saiu');
      return false;
    }
    try {
      await this.http.post(returnUrl, {
        data: { status: 'success' },
        execute_handlers: [{ handler: 'stop', params: {} }],
      });
      logger.info({ returnUrl }, 'widget: bot encerrado sem resposta (IA não respondeu)');
      return true;
    } catch (err) {
      const detalhe = axios.isAxiosError(err)
        ? JSON.stringify(err.response?.data)?.slice(0, 200)
        : String(err);
      logger.warn({ returnUrl, detalhe }, 'widget: não consegui encerrar o bot — vai expirar sozinho');
      return false;
    }
  }

  async continueSalesbotWidget(
    returnUrl: string,
    args: {
      text: string;
      audio?: { uuid: string; name: string } | null;
      data?: Record<string, unknown>;
      recorder?: KommoStepRecorder;
    },
  ): Promise<{ via: 'widget_continue'; chunks: number; detail: unknown }> {
    if (!returnUrlDoKommoConfere(returnUrl, this.creds.subdomain)) {
      logger.warn({ unit: this.creds.subdomain }, 'widget: return_url fora da conta Kommo da unidade — recusado, nenhuma chamada saiu');
      throw new Error('return_url fora da conta Kommo da unidade');
    }
    const t0 = performance.now();
    // O Kommo valida cada balão do `show` em 80 chars — passar disso derruba a
    // chamada inteira com 400 TooLong (execute_handlers.params.value) e o
    // paciente não recebe NADA. Não é limite nosso, é do lado deles.
    const chunks = evitarOrfas(juntarSobras(splitIntoChunks(args.text, WIDGET_SHOW_MAX_LEN)));
    // Sem `goto` no fim: `{type:'finish'}` sem `step` é inválido pro Kommo, e o
    // bot termina sozinho quando acaba o passo.
    // Blindagem: `execute_handlers` vazio é 400 TooFew e deixa o bot pendurado
    // (e bot pendurado bloqueia a próxima mensagem, porque só roda um por
    // contato). Se não sobrou texto, manda ao menos uma linha.
    const seguros = chunks.length > 0 ? chunks : ['Pode me contar um pouco mais? 🙏'];
    const handlersDeTexto = seguros.map((value) => ({
      handler: 'show',
      params: { type: 'text', value },
    }));
    const data = args.data ?? { status: 'success' };

    // Tenta áudio primeiro quando houver, mas NUNCA deixa o paciente sem
    // resposta: se o Kommo recusar o handler, reenvia em texto na hora.
    if (args.audio) {
      try {
        const resp = await this.http.post(returnUrl, {
          data,
          execute_handlers: [montarHandlerDeAudio(args.audio)],
        });
        const ms = Math.round(performance.now() - t0);
        logger.info({ returnUrl, uuid: args.audio.uuid }, 'widget continue: resposta entregue em ÁUDIO');
        await args.recorder?.step({
          kind: 'KOMMO_ACTION',
          title: '🔊 Widget continue: resposta entregue como mensagem de voz',
          payload: { returnUrl, uuid: args.audio.uuid, sentText: args.text },
          latencyMs: ms,
        });
        return { via: 'widget_continue', chunks: 1, detail: resp.data };
      } catch (err) {
        const detalhe = axios.isAxiosError(err)
          ? JSON.stringify(err.response?.data)?.slice(0, 200)
          : String(err);
        logger.warn({ returnUrl, detalhe }, 'widget continue: áudio recusado pelo Kommo — caindo pra texto');
        await args.recorder?.step({
          kind: 'ERROR',
          title: '🔊 Kommo recusou o áudio — reenviando em texto',
          payload: { returnUrl, detalhe },
        });
      }
    }

    try {
      const resp = await this.http.post(returnUrl, { data, execute_handlers: handlersDeTexto });
      const ms = Math.round(performance.now() - t0);
      logger.info(
        { returnUrl, chunks: seguros.length, semTextoOriginal: chunks.length === 0 },
        'widget continue: Salesbot retomado via return_url',
      );
      await args.recorder?.step({
        kind: 'KOMMO_ACTION',
        title:
          chunks.length === 0
            ? '📤 Widget continue: bot finalizado sem mensagem'
            : `📤 Widget continue: ${chunks.length} balão(ões) via execute_handlers [show]`,
        payload: { returnUrl, chunks: chunks.length, sentText: args.text },
        latencyMs: ms,
      });
      return { via: 'widget_continue', chunks: chunks.length, detail: resp.data };
    } catch (err) {
      wrapAxiosError(err, `continueSalesbotWidget(${returnUrl})`);
    }
  }
}

export function createKommoClient(
  unit: Pick<
    Unit,
    | 'kommoSubdomain'
    | 'kommoAccessToken'
    | 'kommoSalesbotId'
    | 'kommoReplyFieldId'
    | 'kommoBypassSalesbot'
    | 'kommoSalesbotExecuteEnabled'
  >,
): KommoClient {
  const creds = credsFromUnit(unit);
  const real = new KommoClient(creds, buildHttp(creds));
  // Simulador da clínica: quem pede um cliente do Kommo dentro da simulação recebe o cartão de mentira (escrita só anotada, metadados reais).
  const simulacao = contextoDaSimulacao();
  return simulacao ? criarKommoSimulado(real, simulacao.cartao) : real;
}

/**
 * Cliente para leituras ACESSÓRIAS (a página `/ia/:slug`): igual ao `createKommoClient`, mas nenhum 403/429 desta
 * instância aciona o freio global (`kommoBackoff`) — uma leitura de painel nunca pode congelar o Kommo da Sofia.
 * As chamadas continuam passando pelo limitador de 180 ms (a ordem na fila é a mesma da Sofia).
 */
export function createKommoClientSemFreio(
  unit: Parameters<typeof createKommoClient>[0],
  /** só o teste usa: troca a rede por um Kommo falso */
  opcoes: Parameters<typeof buildHttp>[1] = {},
): KommoClient {
  const creds = credsFromUnit(unit);
  const http = buildHttp(creds, opcoes);
  http.defaults.semFreio = true;
  return new KommoClient(creds, http);
}

export async function isLeadPaused(
  unit: Pick<
    Unit,
    | 'kommoSubdomain'
    | 'kommoAccessToken'
    | 'kommoSalesbotId'
    | 'kommoReplyFieldId'
    | 'kommoPausedFieldId'
    | 'kommoBypassSalesbot'
    | 'kommoSalesbotExecuteEnabled'
  >,
  leadId: number,
): Promise<boolean> {
  if (!unit.kommoPausedFieldId) return false;
  try {
    const client = createKommoClient(unit);
    return await client.isLeadFieldChecked(leadId, unit.kommoPausedFieldId);
  } catch (err) {
    logger.warn({ err, leadId, unit: unit.kommoSubdomain }, 'isLeadPaused: falha — assumindo não pausado');
    return false;
  }
}

let envClient: KommoClient | null = null;

export function getEnvKommoClient(): KommoClient {
  if (!envClient) {
    const creds = credsFromEnv();
    envClient = new KommoClient(creds, buildHttp(creds));
  }
  return envClient;
}

export const KommoService = {
  getLead: (leadId: number) => getEnvKommoClient().getLead(leadId),
  listLeadCustomFields: () => getEnvKommoClient().listLeadCustomFields(),
  listSalesbots: () => getEnvKommoClient().listSalesbots(),
  addTag: (p: AddTagParams) => getEnvKommoClient().addTag(p),
  moveStage: (p: MoveStageParams) => getEnvKommoClient().moveStage(p),
  sendChatReply: (p: SendChatReplyParams) => getEnvKommoClient().sendChatReply(p),
  runSalesbot: (p: {
    leadId: number;
    salesbotId: number;
    replyFieldId: number;
    text: string;
  }) => getEnvKommoClient().runSalesbot(p),
};

export type KommoServiceType = typeof KommoService;

/**
 * O valor de um campo de cartão no formato do PATCH do Kommo (`[{ value }]`, `[{ enum_id }]`…), a partir do tipo do campo. Lança para valor que o tipo
 * não aceita. É o que `setLeadCustomFieldValue` usa, separado para quem grava vários campos num PATCH só (`gravarCamposDoLead`).
 */
export function valoresDoCampo(
  fieldId: number,
  fieldType: KommoFieldType,
  value: string | number | string[],
  enums: ReadonlyArray<{ id: number; value: string }> = [],
): Array<Record<string, unknown>> {
  let values: Array<Record<string, unknown>>;
  if (fieldType === 'text' || fieldType === 'textarea') {
    if (typeof value !== 'string') {
      throw new Error(`field ${fieldId} (${fieldType}) requer string, recebeu ${typeof value}`);
    }
    values = [{ value: downgradeEmoji(value) }];
  } else if (fieldType === 'numeric' || fieldType === 'monetary') {
    // `monetary` aceita o mesmo formato do `numeric` no PATCH — só o número,
    // sem "R$" e sem separador de milhar. Ficou de fora até 01/09/2026, e o
    // efeito era a IA não conseguir gravar "Valor pago / entrada" quando o
    // paciente mandava o comprovante: a tool estourava com "tipo não
    // suportado" e o campo ficava vazio no cartão.
    const num = paraNumero(value);
    if (num == null) {
      throw new Error(`field ${fieldId} (${fieldType}) recebeu valor não-numérico: ${value}`);
    }
    values = [{ value: num }];
  } else if (fieldType === 'date' || fieldType === 'birthday') {
    let unixSec: number;
    if (typeof value === 'number') {
      unixSec = value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
    } else if (typeof value === 'string') {
      const parsed = epochDeCampoData(value);
      if (parsed == null) {
        throw new Error(`field ${fieldId} (${fieldType}) ISO inválido: ${value}`);
      }
      unixSec = parsed;
    } else {
      throw new Error(`field ${fieldId} (${fieldType}) requer ISO string ou number`);
    }
    values = [{ value: unixSec }];
  } else if (fieldType === 'select' || fieldType === 'radiobutton') {
    if (typeof value !== 'string') {
      throw new Error(`field ${fieldId} (${fieldType}) requer string (label da opção)`);
    }
    const enumId = resolveEnumId(value, enums);
    values = enumId != null ? [{ enum_id: enumId }] : [{ value: downgradeEmoji(value) }];
  } else if (fieldType === 'multiselect') {
    const arr = Array.isArray(value) ? value : [value];
    values = arr.map((v) => {
      const label = String(v);
      const enumId = resolveEnumId(label, enums);
      return enumId != null ? { enum_id: enumId } : { value: downgradeEmoji(label) };
    });
  } else {
    throw new Error(`field ${fieldId} tipo não suportado: ${fieldType}`);
  }

  return values;
}
