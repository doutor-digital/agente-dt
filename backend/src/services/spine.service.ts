import { randomUUID } from 'node:crypto';
import axios, { type AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { lerTurnos, profissionalDoHorario } from '../lib/profissional-por-turno.js';
import { motivoParaNaoEscrever, MOTIVO_ESCRITA_SEM_CARTAO } from '../lib/trava-escrita-franquia.js';
import { comNonoDigito } from '../lib/nono-digito.js';
import { ehUnidadeDemo } from '../lib/chatwoot-unidades.js';
import { criarHttpDemo } from '../lib/agenda-demo.js';

const DEFAULT_TZ = 'America/Sao_Paulo';

const MAX_PAGES = 40;

export const SPINE_STATUS = {
  AGENDADO: 37,
  CONFIRMADO: 38,
  NAO_COMPARECEU: 40,
  REMARCADO: 41,
  ATENDIDO: 42,
  DESMARCADO: 57,
} as const;

/**
 * Horário morto: só o desmarcado (57). Não ocupa, mas também não sai "livre": a grade marca "incerto" e a IA só
 * oferece depois que a sondagem confirma com a franquia (agenda.service, agenda-tools).
 *
 * REMARCADO (41) NÃO é morto: a franquia muda a data no próprio registro e põe 41 — o paciente vem NAQUELA data.
 * Provado em Bebedouro (22/10/2026): as sessões do Júlio de 22/10, 27/10, 29/10, 03/11 e 05/11 têm id menor que
 * as de setembro (foram movidas para o fim do tratamento) e a de 22/10 08:30 virou ATENDIDO.
 */
const FREE_STATUS: number[] = [SPINE_STATUS.DESMARCADO];

/** Como o agendamento pesa na grade: ocupado é o padrão (status novo da franquia entra ocupado sozinho). */
export function pesoNaGrade(idStatus: number | null): { isBusy: boolean; requiresManualValidation: boolean } {
  const morto = idStatus !== null && FREE_STATUS.includes(idStatus);
  return { isBusy: !morto, requiresManualValidation: morto };
}

export interface SpineRawSchedule {
  idSchedule?: number;
  idTreatment?: number;
  clientName?: string;
  dateAttendance?: string;
  idCategory?: number;
  categoryName?: string;
  physicalTherapist?: string;
  idStatus?: number;
  statusName?: string;
  modified?: string;
  modifiedBy?: string;
}

interface SpineEnvelope {
  status?: string;
  data?: {
    data?: SpineRawSchedule[];
    total?: number;
    page?: number;
    rowsPerPage?: number;
    totalPages?: number;
  };
}

export interface SpineSchedule {
  idSchedule: number | null;
  idTreatment: number | null;
  idStatus: number | null;
  statusName: string | null;
  clientName: string | null;
  categoryName: string | null;
  physicalTherapist: string | null;
  dateAttendanceUtc: string | null;
  dateAttendanceLocal: string | null;
  dayLocal: string | null;
  timeLocal: string | null;
  isBusy: boolean;
  requiresManualValidation: boolean;
  /** Quem mexeu por último no agendamento na franquia. Enquanto está AGENDADO e ninguém deu baixa, é quem marcou. */
  modifiedBy?: string | null;
  /** Quando mexeram por último (ISO UTC). Enquanto está AGENDADO e ninguém deu baixa, é quando marcaram (a franquia não dá a data de criação). */
  modifiedUtc?: string | null;
}

export interface SpineResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  status?: number;
}

export type SpineUnit = Pick<Unit, 'spineBaseUrl' | 'spineToken' | 'spineTimezone'> & {
  /** Escala de profissionais por turno (`units.spine_staff_por_turno`); só o createSchedule usa. */
  spineStaffPorTurno?: unknown;
  /**
   * Quem escreve conferiu a «⌂ Unidade de atendimento» do cartão (`unidadeDoCartao`). Só importa nas unidades que
   * dividem um Kommo (Petrópolis + Caxias): lá, escrita sem esta marca é recusada — ver `trava-escrita-franquia.ts`.
   */
  escritaConferida?: boolean;
  /**
   * Identidade da unidade (a `Unit` inteira traz): é por ela que a unidade de DEMONSTRAÇÃO se reconhece (`ehUnidadeDemo`) e é a chave do que a franquia de mentira guarda.
   * OBRIGATÓRIO de propósito: quem chama sem ela nem compila — um chamador que esquecesse o slug cairia na franquia de verdade em vez da de mentira.
   */
  slug: string;
};

/** O endereço é de domínio `.invalid` (reservado, nunca resolve): a marca da franquia de mentira (`persona.ts`). */
function urlDeMentira(url: string | null | undefined): boolean {
  try {
    return new URL(String(url ?? '')).hostname.toLowerCase().endsWith('.invalid');
  } catch {
    return false;
  }
}

function client(unit: SpineUnit): AxiosInstance | null {
  // UNIDADE DE DEMONSTRAÇÃO (chave `demo: true` na configuração, `chatwoot-unidades.ts`): a franquia é de MENTIRA (`lib/agenda-demo.ts`). Vem ANTES de qualquer outra coisa: nem o token
  // nem a URL da unidade são usados, e nada sai para a franquia de verdade.
  if (ehUnidadeDemo(unit.slug)) return criarHttpDemo(unit);
  // franquia de MENTIRA que não reconheceu a unidade (configuração fora do ar ou chave `demo` perdida): o endereço `.invalid` nunca é chamado — recusa na hora, sem DNS
  if (urlDeMentira(unit.spineBaseUrl)) return null;
  if (!unit.spineToken) return null;
  const http = axios.create({
    baseURL: (unit.spineBaseUrl || '').replace(/\/$/, ''),
    timeout: 30_000,
    headers: {
      Authorization: `Bearer ${unit.spineToken}`,
      'Content-Type': 'application/json',
    },
  });
  // Guia da franquia §12: registrar request_id e retentar falhas transitórias.
  http.interceptors.request.use((cfg) => {
    cfg.headers.set('X-Request-Id', randomUUID());
    return cfg;
  });
  http.interceptors.response.use(undefined, async (err: AxiosError) => {
    const cfg = err.config as (InternalAxiosRequestConfig & { __retentou?: boolean }) | undefined;
    const idempotente = !!cfg && (cfg.method?.toUpperCase() === 'GET' || /\/search$/.test(cfg.url ?? ''));
    const transitorio = !!err.response && err.response.status >= 500;
    if (cfg && idempotente && transitorio && !cfg.__retentou) {
      cfg.__retentou = true;
      await new Promise((r) => setTimeout(r, 400));
      return http.request(cfg);
    }
    throw err;
  });
  return http;
}

function describe(err: unknown): { error: string; status?: number; requestId?: string } {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const requestId = String(err.config?.headers?.['X-Request-Id'] ?? '') || undefined;
    const body = err.response?.data as { error?: string; errors?: string[] } | undefined;
    const msg = body?.errors?.join('; ') || body?.error || err.message;
    const humano =
      status === 401
        ? 'token inválido, ausente ou expirado'
        : status === 403
          ? 'token sem permissão para este recurso'
          : status === 404
            ? 'endpoint não encontrado'
            : msg;
    return { error: `${status ?? '?'}: ${humano}`, status, requestId };
  }
  return { error: err instanceof Error ? err.message : String(err) };
}

export function instanteNoFuso(d: Date, tz: string): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  const hora = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hora}:${p.minute}:${p.second}`;
}

function offsetMs(d: Date, tz: string): number {
  return Date.parse(`${instanteNoFuso(d, tz)}Z`) - d.getTime();
}

export function localParaUtcIso(localIso: string, tz: string): string | null {
  const palpite = Date.parse(`${localIso}Z`);
  if (Number.isNaN(palpite)) return null;
  let ms = palpite - offsetMs(new Date(palpite), tz);
  ms = palpite - offsetMs(new Date(ms), tz);
  return new Date(ms).toISOString();
}

function toClinicTime(
  utcIso: string | undefined | null,
  tz: string,
): { local: string | null; day: string | null; time: string | null } {
  if (!utcIso) return { local: null, day: null, time: null };
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return { local: null, day: null, time: null };
  const local = instanteNoFuso(d, tz);
  return { local, day: local.slice(0, 10), time: local.slice(11, 16) };
}

function normalize(raw: SpineRawSchedule, tz: string): SpineSchedule {
  const { local, day, time } = toClinicTime(raw.dateAttendance, tz);
  const idStatus = typeof raw.idStatus === 'number' ? raw.idStatus : null;
  return {
    idSchedule: raw.idSchedule ?? null,
    idTreatment: raw.idTreatment ?? null,
    idStatus,
    statusName: raw.statusName ?? null,
    modifiedBy: raw.modifiedBy?.trim() || null,
    modifiedUtc: raw.modified ?? null,
    clientName: raw.clientName ?? null,
    categoryName: raw.categoryName ?? null,
    physicalTherapist: raw.physicalTherapist ?? null,
    dateAttendanceUtc: raw.dateAttendance ?? null,
    dateAttendanceLocal: local,
    dayLocal: day,
    timeLocal: time,
    ...pesoNaGrade(idStatus),
  };
}

export function somarDias(yyyymmdd: string, dias: number): string {
  const t = Date.parse(`${yyyymmdd}T00:00:00Z`);
  if (Number.isNaN(t)) return yyyymmdd;
  return new Date(t + dias * 86_400_000).toISOString().slice(0, 10);
}

export async function searchSchedules(
  unit: SpineUnit,
  params: { initialDate: string; endDate: string; rowsPerPage?: number },
): Promise<SpineResult<{ schedules: SpineSchedule[]; pages: number; total: number; /** a franquia tinha mais páginas que o teto: a lista está INCOMPLETA */ truncada?: boolean }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const rowsPerPage = Math.min(params.rowsPerPage ?? 50, 100);
  const fimExclusivo = somarDias(params.endDate, 1);
  const todos: SpineSchedule[] = [];
  let page = 1;
  let totalPages = 1;
  let total = 0;

  try {
    do {
      const { data } = await http.post<SpineEnvelope>('/api/schedules/search', {
        initialDate: params.initialDate,
        endDate: fimExclusivo,
        pagination: { page, rowsPerPage },
      });

      const corpo = data?.data;
      const tz = unit.spineTimezone || DEFAULT_TZ;
      for (const raw of corpo?.data ?? []) todos.push(normalize(raw, tz));
      totalPages = Math.max(1, Number(corpo?.totalPages) || 1);
      total = Number(corpo?.total) || todos.length;
      page++;
    } while (page <= totalPages && page <= MAX_PAGES);

    if (totalPages > MAX_PAGES) {
      logger.warn(
        { totalPages, lidas: MAX_PAGES, unit: unit.spineBaseUrl },
        'spine: busca truncada no teto de páginas',
      );
    }

    const dentro = todos.filter(
      (s) => s.dayLocal !== null && s.dayLocal >= params.initialDate && s.dayLocal <= params.endDate,
    );

    return {
      ok: true,
      data: { schedules: dentro, pages: Math.min(totalPages, MAX_PAGES), total: dentro.length, truncada: totalPages > MAX_PAGES },
    };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, requestId: d.requestId, ...params }, 'spine: falha ao buscar agendamentos');
    return { ok: false, ...d };
  }
}

export interface SpineCreateSchedule {
  idClient: number;
  dateAttendanceLocal: string;
  idCategory: number;
  idStaff?: number;
}

/**
 * O erro que `createSchedule` devolveu mostra que a franquia NÃO criou a consulta? Recusa certa: resposta 4xx (horário indisponível, cadastro
 * inválido…) e as recusas ANTES de enviar (trava de escrita, unidade sem token, data inválida). Incerta, e a consulta pode ter sido criada
 * antes do erro: timeout, queda de rede, 5xx e também 408/429. Quem reserva algo por causa da marcação (o comprovante de Pix) desfaz a
 * reserva só na recusa certa.
 */
export function recusaCertaDaFranquia(error: string | null | undefined): boolean {
  const e = String(error ?? '').trim();
  const status = /^(\d{3}): /.exec(e);
  if (status) {
    const n = Number(status[1]);
    return n >= 400 && n < 500 && n !== 408 && n !== 429;
  }
  return e === MOTIVO_ESCRITA_SEM_CARTAO || e.startsWith('unidade sem token da API Spine') || e.startsWith('dateAttendanceLocal inválida');
}

/**
 * A recusa certa é POR HORÁRIO (ocupado, no passado, bloqueado)? A franquia responde 409/422 (ver `agenda-demo.ts`, que a imita) e, na de verdade, também «400: Horário não disponível». Um
 * 400/401/403/404 de outro assunto também é recusa certa — a consulta não foi criada —, mas o problema não é o horário: oferecer «outro horário» seria dar uma explicação falsa.
 */
export function recusaDeHorarioOcupado(error: string | null | undefined): boolean {
  const e = String(error ?? '').trim();
  const status = /^(\d{3}): /.exec(e);
  if (!status) return false;
  if (status[1] === '409' || status[1] === '422') return true;
  // a franquia de verdade responde «400: Horário não disponível» (79 vezes em 48 h, medido em services/agenda-slots.test.ts): 400 só vale se a MENSAGEM fala do horário
  return status[1] === '400' && /hor[aá]rio[^.]{0,30}(?:n[ãa]o dispon|indispon|ocupad)|(?:n[ãa]o dispon|indispon|ocupad)[^.]{0,30}hor[aá]rio/i.test(e);
}

export async function createSchedule(
  unit: SpineUnit,
  input: SpineCreateSchedule,
): Promise<SpineResult<{ idSchedule?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const local = input.dateAttendanceLocal.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(local)) {
    return { ok: false, error: 'dateAttendanceLocal inválida (use AAAA-MM-DDTHH:mm:ss, sem fuso)' };
  }
  const dateAttendance = local.length === 16 ? `${local}:00` : local;
  // Sem idStaff a franquia põe a PRIMEIRA profissional da lista. Com escala por turno, manda a do horário.
  const idStaff = input.idStaff ?? profissionalDoHorario(unit.spineStaffPorTurno, local.slice(11, 16))?.idStaff;
  if (idStaff === undefined && lerTurnos(unit.spineStaffPorTurno).length > 0) {
    // A unidade tem escala, mas este horário não cai em turno nenhum: a franquia vai pôr a primeira da lista.
    // A grade de horários da IA (spine_agenda_*) tem que caber dentro dos turnos.
    logger.warn({ hora: local.slice(11, 16) }, 'spine: horário fora da escala de profissionais — vai sem idStaff');
  }

  try {
    const { data } = await http.post<{ idSchedule?: number; data?: { idSchedule?: number } }>('/api/schedules', {
      idClient: input.idClient,
      dateAttendance,
      idCategory: input.idCategory,
      ...(idStaff !== undefined ? { idStaff } : {}),
    });
    return { ok: true, data: { idSchedule: data?.data?.idSchedule ?? data?.idSchedule } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, requestId: d.requestId, input }, 'spine: falha ao criar agendamento');
    return { ok: false, ...d };
  }
}

export interface SpineClient {
  idClient: number | null;
  name: string | null;
  whatsapp: string | null;
  /** quando foi cadastrado lá (ISO, UTC), se a franquia disse */
  created?: string;
}

export async function searchClients(
  unit: SpineUnit,
  name: string,
  rowsPerPage = 20,
): Promise<SpineResult<{ clients: SpineClient[] }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.post<{
      data?: { data?: Array<{ idClient?: number; name?: string; whatsapp?: string; created?: string }> };
    }>('/api/clients/search', { name, pagination: { page: 1, rowsPerPage: Math.min(100, Math.max(1, rowsPerPage)) } });
    const clients = (data?.data?.data ?? []).map((c) => ({
      idClient: c.idClient ?? null,
      name: c.name ?? null,
      whatsapp: c.whatsapp ?? null,
      ...(typeof c.created === 'string' && c.created ? { created: c.created } : {}),
    }));
    return { ok: true, data: { clients } };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}


/**
 * A ficha COMPLETA do paciente — o que a busca por nome não devolve.
 *
 * `/api/clients/search` é resumo: idClient, name, whatsapp e pouco mais. A ficha traz o
 * que interessa pra espelhar a pessoa no cartão: `gender`, `birthdate`, endereço, origem
 * e status. Medido em 26/09/2026 na Serra.
 *
 * É uma chamada por paciente, então quem usa deve chamar só quando for gravar algo —
 * não em varredura.
 */
export interface SpineFicha {
  idClient: number | null;
  name: string | null;
  /** "M" / "F" / "Masculino" / "Feminino" — a franquia não é consistente; normalize. */
  gender: string | null;
  birthdate: string | null;
  addressCity: string | null;
  addressUf: string | null;
  address: string | null;
  email: string | null;
  source: string | null;
  status: string | null;
  /** As sessões e os tratamentos vêm na ficha e são o bloco TRATAMENTO do cartão. */
  schedules: Array<Record<string, unknown>>;
  treatments: Array<Record<string, unknown>>;
}

export async function fichaDoPaciente(
  unit: SpineUnit,
  idClient: number,
): Promise<SpineResult<{ ficha: SpineFicha }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.get<{ data?: { data?: Record<string, unknown> } | Record<string, unknown> }>(
      `/api/clients/${idClient}`,
    );
    // A franquia embrulha em `data.data` aqui e em `data` noutros lugares. Aceita os dois.
    const raw = ((data as { data?: { data?: unknown } })?.data?.data ?? (data as { data?: unknown })?.data ?? data) as Record<string, unknown>;
    const txt = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
      return s === '' ? null : s;
    };
    return {
      ok: true,
      data: {
        ficha: {
          idClient: Number(raw?.idClient) || null,
          name: txt(raw?.name),
          gender: txt(raw?.gender),
          birthdate: txt(raw?.birthdate),
          addressCity: txt(raw?.addressCity),
          addressUf: txt(raw?.addressUf),
          address: txt(raw?.address),
          email: txt(raw?.email),
          source: txt(raw?.source),
          status: txt(raw?.status),
          schedules: Array.isArray(raw?.schedules) ? (raw.schedules as Array<Record<string, unknown>>) : [],
          treatments: Array.isArray(raw?.treatments) ? (raw.treatments as Array<Record<string, unknown>>) : [],
        },
      },
    };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

export const SPINE_LEAD_CATEGORY_CONTATO = 3;

const MAPA_ORIGEM: Record<string, number> = {
  'meta-instagram': 23,
  'org-instagram': 23,
  instagram: 23,
  'meta-facebook': 22,
  'org-facebook': 22,
  facebook: 22,
  'org-whatsapp': 20,
  whatsapp: 20,
  'site oficial - franquia': 7,
  site: 7,
  indicação: 3,
  indicacao: 3,
  google: 1,
  tiktok: 10000,
  'tik tok': 10000,
};

export function resolverIdSource(origemKommo: string | null | undefined, padrao: number): number {
  if (!origemKommo) return padrao;
  const chave = origemKommo.trim().toLowerCase();
  return MAPA_ORIGEM[chave] ?? padrao;
}

export function nomeDaOrigem(id: number): string {
  const rotulos: Record<number, string> = {
    1: 'Google',
    3: 'Indicação',
    7: 'Site oficial',
    20: 'WhatsApp',
    22: 'Facebook',
    23: 'Instagram',
    10000: 'TikTok',
    10002: 'IA SOFIA',
  };
  return rotulos[id] ?? `origem #${id}`;
}

/**
 * Origem que a Sofia grava no paciente que ELA cadastra/converte para agendar.
 *
 * Pedido do João (05/09/2026), quando a franquia criou a origem "IA SOFIA":
 * "vamos colocar essa origem para todos que a IA agendar". Paciente na franquia
 * só nasce na hora de marcar (cadastrar_paciente exige o horário aceito), então
 * marcar o paciente É marcar quem a IA agendou. Sem a configuração, segue a
 * origem padrão da unidade.
 */
export function origemDaSofia(unit: { spineIaSourceId: number | null; spineDefaultSourceId: number }): number {
  return unit.spineIaSourceId ?? unit.spineDefaultSourceId;
}

export interface SpineCreateLead {
  name: string;
  whatsapp?: string | null;
  email?: string | null;
  description: string;
  idSource: number;
  addressCity?: string | null;
  addressUf?: string | null;
}

export async function createLead(
  unit: SpineUnit,
  input: SpineCreateLead,
): Promise<SpineResult<{ idLead?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const corpo: Record<string, unknown> = {
    name: input.name.trim().slice(0, 255),
    description: (input.description || '').trim().slice(0, 1000) || '-',
    idSource: input.idSource,
    idLeadsCategory: SPINE_LEAD_CATEGORY_CONTATO,
    idCategory: SPINE_LEAD_CATEGORY_CONTATO,
  };
  if (input.whatsapp) corpo.whatsapp = normalizarWhatsapp(input.whatsapp);
  if (input.email) corpo.email = input.email.trim().slice(0, 255);
  if (input.addressCity) corpo.addressCity = input.addressCity.trim().toUpperCase().slice(0, 100);
  if (input.addressUf) corpo.addressUf = input.addressUf.trim().toUpperCase().slice(0, 2);

  try {
    const { data } = await http.post<{ idLead?: number; data?: { idLead?: number } }>(
      '/api/leads',
      corpo,
    );
    return { ok: true, data: { idLead: data?.data?.idLead ?? data?.idLead } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, nome: input.name }, 'spine: falha ao criar lead');
    return { ok: false, ...d };
  }
}

export interface SpineCreateClient {
  name: string;
  whatsapp?: string | null;
  email?: string | null;
  idSource: number;
  idLead?: number | null;
  addressCity?: string | null;
  addressUf?: string | null;
}

export async function createClient(
  unit: SpineUnit,
  input: SpineCreateClient,
): Promise<SpineResult<{ idClient?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const fone = input.whatsapp ? normalizarWhatsapp(input.whatsapp) : '';
  if (!fone && !input.email) {
    return { ok: false, error: 'paciente sem telefone nem e-mail' };
  }

  const corpo: Record<string, unknown> = {
    name: input.name.trim().slice(0, 255),
    idSource: input.idSource,
  };
  if (fone) corpo.whatsapp = fone;
  if (input.email) corpo.email = input.email.trim().slice(0, 255);
  if (input.idLead) corpo.idLead = input.idLead;
  if (input.addressCity) corpo.addressCity = input.addressCity.trim().toUpperCase().slice(0, 100);
  if (input.addressUf) corpo.addressUf = input.addressUf.trim().toUpperCase().slice(0, 2);

  try {
    const { data } = await http.post<{ idClient?: number; data?: { idClient?: number } }>(
      '/api/clients',
      corpo,
    );
    return { ok: true, data: { idClient: data?.data?.idClient ?? data?.idClient } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, nome: input.name }, 'spine: falha ao criar paciente');
    return { ok: false, ...d };
  }
}

export interface SpineClientDetail {
  idClient: number | null;
  name: string | null;
  whatsapp: string | null;
  schedules: SpineSchedule[];
  /** histórico completo de tratamentos do paciente (o /treatments/search só devolve o período). 44 pendente · 45 em andamento · 46 finalizado */
  treatments: Array<{ idTreatment: number | null; idStatus: number | null; statusName: string | null; typeName: string | null }>;
}

interface SpineRawClientDetail {
  idClient?: number;
  name?: string;
  whatsapp?: string;
  schedules?: Array<{
    idSchedule?: number;
    /** A que tratamento a sessão pertence. Não confirmado que a ficha manda; se não vier, fica null. */
    idTreatment?: number;
    dateAttendance?: string;
    category?: string;
    physicalTherapist?: string;
    idStatus?: number;
    statusName?: string;
  }>;
  treatments?: Array<{ idTreatment?: number; idStatus?: number; statusName?: string; typeName?: string }>;
}

export async function getClient(
  unit: SpineUnit,
  idClient: number,
): Promise<SpineResult<{ client: SpineClientDetail | null }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  const tz = unit.spineTimezone || DEFAULT_TZ;
  try {
    const { data } = await http.get<{
      success?: boolean;
      data?: { data?: SpineRawClientDetail } | SpineRawClientDetail | null;
    }>(`/api/clients/${idClient}`);

    const envelope = data?.data as { data?: SpineRawClientDetail } | SpineRawClientDetail | null;
    const cru =
      (envelope && typeof envelope === 'object' && 'data' in envelope
        ? (envelope as { data?: SpineRawClientDetail }).data
        : (envelope as SpineRawClientDetail | null)) ?? null;

    if (!cru || cru.idClient === undefined) return { ok: true, data: { client: null } };

    return {
      ok: true,
      data: {
        client: {
          idClient: cru.idClient ?? null,
          name: cru.name ?? null,
          whatsapp: cru.whatsapp ?? null,
          schedules: (cru.schedules ?? []).map((s) =>
            normalize(
              {
                idSchedule: s.idSchedule,
                idTreatment: s.idTreatment,
                dateAttendance: s.dateAttendance,
                idStatus: s.idStatus,
                statusName: s.statusName,
                physicalTherapist: s.physicalTherapist,
                categoryName: s.category,
              },
              tz,
            ),
          ),
          treatments: (cru.treatments ?? []).map((t) => ({
            idTreatment: t.idTreatment ?? null,
            idStatus: t.idStatus ?? null,
            statusName: t.statusName ?? null,
            typeName: t.typeName ?? null,
          })),
        },
      },
    };
  } catch (err) {
    const d = describe(err);
    if (d.status === 404) return { ok: true, data: { client: null } };
    logger.warn({ erro: d.error, idClient }, 'spine: falha ao consultar paciente por id');
    return { ok: false, ...d };
  }
}

export interface SpineConvertLead {
  idLead: number;
  name: string;
  idSource: number;
  whatsapp?: string | null;
  email?: string | null;
}

export async function convertLead(
  unit: SpineUnit,
  input: SpineConvertLead,
): Promise<SpineResult<{ idClient?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const fone = input.whatsapp ? normalizarWhatsapp(input.whatsapp) : '';
  if (!fone && !input.email) {
    return { ok: false, error: 'conversão exige WhatsApp ou e-mail' };
  }

  try {
    const { data } = await http.post<{ idClient?: number; data?: { idClient?: number } }>(
      '/api/leads/convert',
      {
        idLead: input.idLead,
        name: input.name.trim().slice(0, 255),
        idSource: input.idSource,
        ...(fone ? { whatsapp: fone } : {}),
        ...(input.email ? { email: input.email.trim().slice(0, 255) } : {}),
      },
    );
    return { ok: true, data: { idClient: data?.data?.idClient ?? data?.idClient } };
  } catch (err) {
    const d = describe(err);
    logger.warn(
      { erro: d.error, idLead: input.idLead, nome: input.name },
      'spine: falha ao converter lead em paciente',
    );
    return { ok: false, ...d };
  }
}

export async function cancelSchedule(
  unit: SpineUnit,
  idSchedule: number,
): Promise<SpineResult<{ idSchedule?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.delete<{ idSchedule?: number; data?: { idSchedule?: number } }>(
      '/api/schedules',
      { data: { idSchedule } },
    );
    return { ok: true, data: { idSchedule: data?.data?.idSchedule ?? data?.idSchedule } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, idSchedule }, 'spine: falha ao cancelar agendamento');
    return { ok: false, ...d };
  }
}

export async function confirmSchedule(
  unit: SpineUnit,
  idSchedule: number,
): Promise<SpineResult<{ idSchedule?: number }>> {
  // conta do Kommo dividida entre duas unidades: sem conferir o cartão, não escreve (trava-escrita-franquia.ts)
  const trava = await motivoParaNaoEscrever(unit);
  if (trava) return { ok: false, error: trava };
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.patch<{ idSchedule?: number; data?: { idSchedule?: number } }>(
      '/api/schedules/confirm',
      { idSchedule },
    );
    return { ok: true, data: { idSchedule: data?.data?.idSchedule ?? data?.idSchedule ?? idSchedule } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, idSchedule }, 'spine: falha ao confirmar presença');
    return { ok: false, ...d };
  }
}

export interface SpineLeadSource {
  sourceName: string;
  total: number;
}

const BI_MAX_DIAS = 100;

const biCache = new Map<string, { em: number; valor: { sources: SpineLeadSource[]; total: number } }>();
const BI_TTL_MS = 60 * 60_000;

export async function biLeadsSources(
  unit: SpineUnit & { id?: string },
  params: { initialDate: string; endDate: string },
): Promise<SpineResult<{ sources: SpineLeadSource[]; total: number; cache: boolean }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };

  const dias =
    (Date.parse(`${params.endDate}T00:00:00Z`) - Date.parse(`${params.initialDate}T00:00:00Z`)) /
    86_400_000;
  if (!Number.isFinite(dias) || dias < 0) {
    return { ok: false, error: 'intervalo inválido (use AAAA-MM-DD, endDate >= initialDate)' };
  }
  if (dias > BI_MAX_DIAS) {
    return { ok: false, error: `intervalo maior que ${BI_MAX_DIAS} dias — a API da franquia recusa` };
  }

  const k = `${unit.id ?? unit.spineToken?.slice(-8)}:${params.initialDate}:${params.endDate}`;
  const hit = biCache.get(k);
  if (hit && Date.now() - hit.em < BI_TTL_MS) {
    return { ok: true, data: { ...hit.valor, cache: true } };
  }

  try {
    const { data } = await http.post<{
      data?: { sources?: Array<{ sourceName?: string; total?: number }>; total?: number };
    }>('/api/bi/leads/sources', { initialDate: params.initialDate, endDate: params.endDate });

    const sources = (data?.data?.sources ?? [])
      .map((s) => ({ sourceName: s.sourceName ?? '(sem origem)', total: s.total ?? 0 }))
      .sort((a, b) => b.total - a.total);
    const valor = { sources, total: data?.data?.total ?? sources.reduce((n, s) => n + s.total, 0) };

    biCache.set(k, { em: Date.now(), valor });
    return { ok: true, data: { ...valor, cache: false } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, ...params }, 'spine: falha no BI de origem de leads');
    return { ok: false, ...d };
  }
}

/**
 * O WhatsApp como a franquia guarda (`+55DDNNNNNNNNN`, §9.3 do contrato). Celular de 12 dígitos (55 + DDD + 8) ganha o nono
 * dígito — a mesma regra do disparo (`nono-digito.ts`): o WhatsApp entrega o número antigo sem o 9 e, sem isto, o cadastro
 * nascia diferente do que a recepção digita (Timbó, 29/10/2026: dois cadastros da mesma paciente). Fixo, estrangeiro e número
 * que já tem o 9 ficam como vieram. Cadastro antigo sem o 9 não é tocado por aqui: só o que se grava a partir de agora.
 */
export function normalizarWhatsapp(bruto: string): string {
  const digitos = bruto.replace(/\D/g, '');
  if (digitos.length === 0) return '';
  const completo = digitos.length === 10 || digitos.length === 11 ? `55${digitos}` : digitos;
  return `+${comNonoDigito(completo) ?? completo}`;
}

const UF_POR_NOME: Record<string, string> = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA',
  ceara: 'CE', 'distrito federal': 'DF', 'espirito santo': 'ES', goias: 'GO',
  maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS',
  'minas gerais': 'MG', para: 'PA', paraiba: 'PB', parana: 'PR',
  pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO',
  roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE',
  tocantins: 'TO',
};

const SIGLAS = new Set(Object.values(UF_POR_NOME));

export function resolverUf(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  const t = bruto.trim();
  if (t.length === 2 && SIGLAS.has(t.toUpperCase())) return t.toUpperCase();
  const chave = t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
  return UF_POR_NOME[chave] ?? null;
}

export interface SpineLeadResumo {
  idLead: number;
  name: string | null;
  whatsapp: string | null;
  idSource: number | null;
}

export async function searchLeads(
  unit: SpineUnit,
  params: { initialDate: string; endDate: string },
): Promise<SpineResult<{ leads: SpineLeadResumo[] }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  const leads: SpineLeadResumo[] = [];
  let page = 1;
  let totalPages = 1;
  try {
    do {
      const { data } = await http.post<{
        data?: {
          data?: Array<{ idLead?: number; name?: string; whatsapp?: string; idSource?: number }>;
          totalPages?: number;
        };
      }>('/api/leads/search', { ...params, pagination: { page, rowsPerPage: 100 } });
      for (const l of data?.data?.data ?? []) {
        if (typeof l.idLead === 'number') {
          leads.push({
            idLead: l.idLead,
            name: l.name ?? null,
            whatsapp: l.whatsapp ?? null,
            idSource: l.idSource ?? null,
          });
        }
      }
      totalPages = Math.max(1, Number(data?.data?.totalPages) || 1);
      page++;
    } while (page <= totalPages && page <= 10);
    return { ok: true, data: { leads } };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

/** Um cadastro da franquia visto só pelo telefone: o que o índice de telefones (`franquia-indice-telefones.ts`) precisa. */
export interface SpineItemTelefone {
  /** idClient (paciente) ou idLead */
  id: number | null;
  whatsapp: string | null;
  /** quando foi cadastrado lá (como a franquia devolve: ISO em UTC); null se não disse */
  created: string | null;
}

export interface SpinePaginaTelefones {
  itens: SpineItemTelefone[];
  totalPages: number | null;
  total: number | null;
}

/**
 * UMA página de pacientes (`/api/clients/search`, sem filtro: a franquia devolve do mais ANTIGO ao mais novo, 100 por página)
 * ou de leads (`/api/leads/search`, janela de datas de no máximo 100 dias). A franquia ignora filtro de telefone, então o
 * índice lê tudo, página a página, e guarda do nosso lado. Quem chama decide teto e pausa; aqui é uma chamada só.
 */
export async function paginaDeTelefones(
  unit: SpineUnit,
  e: { tipo: 'paciente' } | { tipo: 'lead'; initialDate: string; endDate: string },
  page: number,
): Promise<SpineResult<SpinePaginaTelefones>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  const paciente = e.tipo === 'paciente';
  try {
    const { data } = await http.post<{
      data?: {
        data?: Array<Record<string, unknown>>;
        totalPages?: number;
        total?: number;
      };
    }>(
      paciente ? '/api/clients/search' : '/api/leads/search',
      { ...(paciente ? {} : { initialDate: e.initialDate, endDate: e.endDate }), pagination: { page, rowsPerPage: 100 } },
    );
    const corpo = data?.data;
    const itens = (corpo?.data ?? []).map((r) => {
      const id = Number(paciente ? r.idClient : r.idLead);
      return {
        id: Number.isInteger(id) && id > 0 ? id : null,
        whatsapp: typeof r.whatsapp === 'string' ? r.whatsapp : null,
        created: typeof r.created === 'string' && r.created ? r.created : null,
      };
    });
    const totalPages = Number(corpo?.totalPages);
    const total = Number(corpo?.total);
    return {
      ok: true,
      data: {
        itens,
        totalPages: Number.isFinite(totalPages) && totalPages > 0 ? totalPages : null,
        total: Number.isFinite(total) && total >= 0 ? total : null,
      },
    };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

export async function ping(unit: SpineUnit): Promise<SpineResult<{ total: number }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.post<{ data?: { total?: number } }>('/api/clients/search', {
      pagination: { page: 1, rowsPerPage: 1 },
    });
    return { ok: true, data: { total: Number(data?.data?.total) || 0 } };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

export interface SpineTreatment {
  idTreatment: number | null;
  idClient: number | null;
  clientName: string | null;
  category: string | null;
  local: string | null;
  degree: string | null;
  staffName: string | null;
  statusName: string | null;
  price: number | null;
  /** quando o tratamento foi criado na franquia (ISO). Serve pra escolher o ciclo certo. */
  created: string | null;
  /** última alteração na franquia (ISO). Na desistência, é o dia em que o status mudou. */
  modified?: string | null;
}

/**
 * Tratamentos da unidade. `rowsPerPage` máximo 100 — 200 dá HTTP 400. Telefone não vem
 * aqui: buscar em `getClient(idClient)`.
 *
 * ATENÇÃO (24/09/2026): **sem data, a rota devolve só o MÊS CORRENTE** — é o "filtro padrão"
 * do guia §10.4. Era isso que fazia parecer que "a rota só devolve tratamento em andamento"
 * e que a Serra tinha 3 tratamentos (tem 42 desde maio). Consequência real: quem fechou
 * tratamento em mês passado nunca chegava no cartão, então o «¤ Valor do tratamento» e o
 * «✓ Fechou tratamento» só apareciam pra quem fechou no mês. Por isso mandamos a janela.
 *
 * E o filtro vai na RAIZ do corpo, não dentro de `filters` — dentro de `filters` a API
 * ignora em silêncio (mesma pegadinha do `initialDate`/`endDate` do schedules/search).
 */
export const TRATAMENTOS_MESES_PADRAO = 12;

export async function searchTreatments(
  unit: SpineUnit,
  opts: { meses?: number; de?: string; ate?: string } = {},
): Promise<SpineResult<{ treatments: SpineTreatment[]; /** a franquia tinha mais páginas que o teto: a lista está INCOMPLETA */ truncada?: boolean }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  const meses = Math.max(1, opts.meses ?? TRATAMENTOS_MESES_PADRAO);
  const hoje = new Date();
  const inicio = new Date(hoje);
  inicio.setMonth(inicio.getMonth() - meses);
  const dia = (d: Date) => d.toISOString().slice(0, 10);
  const todos: SpineTreatment[] = [];
  const vistos = new Set<number>();
  let page = 1;
  let totalPages = 1;
  try {
    do {
      const { data } = await http.post<{
        data?: { data?: Array<Record<string, unknown>>; totalPages?: number };
      }>('/api/treatments/search', {
        // `de`/`ate` (AAAA-MM-DD) mandam quando vêm: o relatório da rede pede o dia exato e manda o fim
        // como dia seguinte, porque não sabemos se este fim é exclusivo como o da agenda.
        initialCreatedDate: opts.de ?? dia(inicio),
        endCreatedDate: opts.ate ? somarDias(opts.ate, 1) : dia(hoje),
        pagination: { page, rowsPerPage: 100 },
      });
      const corpo = data?.data;
      for (const raw of corpo?.data ?? []) {
        const num = (v: unknown) => (typeof v === 'number' ? v : Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
        const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
        const id = num(raw.idTreatment);
        // a janela é maior que o mês, então a mesma página pode repetir registro entre chamadas
        if (id !== null && vistos.has(id)) continue;
        if (id !== null) vistos.add(id);
        todos.push({
          idTreatment: id,
          idClient: num(raw.idClient),
          clientName: str(raw.clientName),
          category: str(raw.category),
          local: str(raw.local),
          degree: str(raw.degree),
          staffName: str(raw.staffName),
          statusName: str(raw.statusName),
          price: num(raw.price),
          created: str(raw.created),
          modified: str(raw.modified),
        });
      }
      totalPages = Math.max(1, Number(corpo?.totalPages) || 1);
      page++;
    } while (page <= totalPages && page <= MAX_PAGES);
    return { ok: true, data: { treatments: todos, truncada: totalPages > MAX_PAGES } };
  } catch (err) {
    const d = describe(err);
    logger.warn({ erro: d.error, requestId: d.requestId }, 'spine: falha ao buscar tratamentos');
    return { ok: false, ...d };
  }
}

/** Uma origem da franquia (`GET /api/general/sources`, guia §10.6). */
export interface SpineOrigem {
  idSource: number;
  name: string;
}

/**
 * As origens que ESTA franquia cadastrou (só leitura). Serve para conferir, antes de o lead sair, que a origem "IA SOFIA"
 * (`units.spine_ia_source_id`) existe lá — o id é da franquia, não nosso. Lista que não vem no formato esperado é erro (nunca "lista vazia").
 */
export async function listarOrigens(unit: SpineUnit): Promise<SpineResult<{ origens: SpineOrigem[] }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.get<unknown>('/api/general/sources');
    const bruto = data as { data?: unknown } | unknown[] | null | undefined;
    const lista = Array.isArray(bruto) ? bruto : Array.isArray((bruto as { data?: unknown } | null | undefined)?.data) ? ((bruto as { data: unknown[] }).data) : null;
    if (!lista) return { ok: false, error: 'a franquia devolveu a lista de origens num formato inesperado' };
    const origens: SpineOrigem[] = [];
    for (const r of lista as Array<Record<string, unknown>>) {
      const id = Number(r?.idSource);
      if (Number.isInteger(id) && id > 0 && typeof r?.name === 'string') origens.push({ idSource: id, name: r.name });
    }
    return { ok: true, data: { origens } };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

/** Um tipo de consulta da agenda da franquia (`GET /api/general/schedules/categories`): Avaliação, Reavaliação, Retorno, Retorno com exames, Sessão… */
export interface SpineCategoriaDeAgenda {
  idCategory: number;
  name: string;
}

/**
 * Os tipos de consulta que ESTA franquia cadastrou na agenda (só leitura). O id é da franquia (a avaliação é o 1 em toda a rede, mas os demais variam), por isso o cartão
 * «Cadastrar e agendar» do CRM lê a lista em vez de fixar no código. O nome do campo do id não é garantido pelo guia (`idCategory` na marcação, `id`/`idScheduleCategory` em
 * listas): aceita os três; item sem id ou sem nome é ignorado, e lista que não vem no formato esperado é erro (nunca «lista vazia»).
 */
export async function listarCategoriasDeAgenda(unit: SpineUnit): Promise<SpineResult<{ categorias: SpineCategoriaDeAgenda[] }>> {
  const http = client(unit);
  if (!http) return { ok: false, error: 'unidade sem token da API Spine' };
  try {
    const { data } = await http.get<unknown>('/api/general/schedules/categories');
    const bruto = data as { data?: unknown } | unknown[] | null | undefined;
    const lista = Array.isArray(bruto) ? bruto : Array.isArray((bruto as { data?: unknown } | null | undefined)?.data) ? (bruto as { data: unknown[] }).data : null;
    if (!lista) return { ok: false, error: 'a franquia devolveu a lista de tipos de consulta num formato inesperado' };
    const categorias: SpineCategoriaDeAgenda[] = [];
    for (const r of lista as Array<Record<string, unknown>>) {
      // mais de um campo de id no mesmo item com valores diferentes: não se sabe qual vale, e o id errado marcaria o tipo errado na agenda; o item é ignorado
      const ids = [...new Set([r?.idCategory, r?.idScheduleCategory, r?.id].filter((v) => v !== undefined && v !== null).map(Number))];
      const id = ids.length === 1 ? ids[0]! : NaN;
      const nome = typeof r?.name === 'string' ? r.name.trim() : typeof r?.categoryName === 'string' ? r.categoryName.trim() : '';
      if (Number.isInteger(id) && id > 0 && nome) categorias.push({ idCategory: id, name: nome });
    }
    return { ok: true, data: { categorias } };
  } catch (err) {
    return { ok: false, ...describe(err) };
  }
}

export const SpineService = {
  searchTreatments,
  createLead,
  createClient,
  searchLeads,
  resolverIdSource,
  nomeDaOrigem,
  origemDaSofia,
  resolverUf,
  normalizarWhatsapp,
  searchClients,
  getClient,
  convertLead,
  confirmSchedule,
  biLeadsSources,
  listarOrigens,
  listarCategoriasDeAgenda,
  instanteNoFuso,
  localParaUtcIso,
  searchSchedules,
  createSchedule,
  cancelSchedule,
  ping,
  SPINE_STATUS,
};
