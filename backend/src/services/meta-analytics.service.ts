import axios from 'axios';
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';

const META_GRAPH_BASE = 'https://graph.facebook.com/v25.0';
const REQUEST_TIMEOUT_MS = 15_000;

export interface MetaErrorBody {
  message?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
  type?: string;
}

export interface CallEnvelope<T> {
  ok: boolean;
  data?: T;
  status?: number;
  error?: string;
  meta?: MetaErrorBody;
}

export function formatMetaError(env: { error?: string; meta?: MetaErrorBody; status?: number }): string {
  const parts: string[] = [];
  if (env.meta?.code !== undefined) {
    const sub = env.meta.error_subcode ? `/${env.meta.error_subcode}` : '';
    parts.push(`(#${env.meta.code}${sub})`);
  } else if (env.status) {
    parts.push(`HTTP ${env.status}`);
  }
  parts.push(env.error ?? env.meta?.message ?? 'erro desconhecido');
  if (env.meta?.fbtrace_id) parts.push(`[trace ${env.meta.fbtrace_id}]`);
  return parts.join(' ');
}

export interface PricingAnalyticsRow {
  start: number;
  end: number;
  pricingCategory: string;
  pricingType: string;
  country: string;
  phoneNumber: string;
  tier: string;
  volume: number;
  costUsd: number;
  currency: string;
}

export interface PricingAnalyticsResult {
  rows: PricingAnalyticsRow[];
  totalVolume: number;
  /** soma na moeda da WABA (`currency`), apesar do nome legado */
  totalCostUsd: number;
  /** moeda da WABA (ISO 4217) */
  currency: string;
}

export interface TemplateAnalyticsRow {
  start: number;
  end: number;
  templateId: string;
  templateName: string | null;
  language: string;
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  costUsd: number;
  /** `null` = a moeda da WABA não foi resolvida; o custo do template é sempre 0 (a consulta não pede COST), então não importa */
  currency: string | null;
}

export interface TemplateAnalyticsResult {
  rows: TemplateAnalyticsRow[];
  /** `true` = a Meta recusou porque os insights de modelo estão desligados na WABA (código 1/4182004): `rows` vazio NÃO quer dizer «ninguém enviou» */
  insightsDesligados?: boolean;
}

export interface MessageTemplate {
  id: string;
  name: string;
  language: string;
  category: string | null;
  status: string | null;
}

function describeAxiosError(err: unknown): { status?: number; message: string } {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const body = err.response?.data as { error?: { message?: string; code?: number } } | undefined;
    return {
      status,
      message: body?.error?.message ?? err.message,
    };
  }
  return { message: err instanceof Error ? err.message : String(err) };
}

function unitHasAnalyticsCreds(unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>): boolean {
  return !!unit.metaWabaId && !!unit.metaAccessToken;
}

function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v);
}

export interface FetchPricingArgs {
  start: number;
  end: number;
  /** moeda da WABA (de `fetchWabaCurrency`, resolvida UMA vez por unidade pelo chamador): sem ela o custo não se grava */
  currency: string;
  granularity?: 'HALF_HOUR' | 'DAILY' | 'MONTHLY';
}

export interface PricingDataPoint {
  start?: number | string;
  end?: number | string;
  country?: string | null;
  pricing_category?: string | null;
  pricing_type?: string | null;
  tier?: string | null;
  phone_number?: string | null;
  volume?: number | string;
  cost?: number | string | { value?: number; currency?: string };
}

interface PricingRoot {
  data?: Array<{
    start?: number | string;
    end?: number | string;
    granularity?: string;
    data_points?: PricingDataPoint[];
    country?: string | null;
    pricing_category?: string | null;
    pricing_type?: string | null;
    tier?: string | null;
    phone_number?: string | null;
    volume?: number | string;
    cost?: number | string | { value?: number; currency?: string };
  }>;
}

/**
 * `currency: null` = a Meta mandou o custo como número puro, sem moeda. NÃO é "USD": é a moeda da própria WABA
 * (`fetchWabaCurrency`). Assumir USD gravava real como dólar nas WABAs em BRL (Taubaté, Rio Verde, Boituva,
 * Bebedouro) e inflava o custo ~5,6× em quem convertia pelo câmbio.
 */
export function extractCost(raw: PricingDataPoint['cost']): { amount: number; currency: string | null } {
  if (raw === null || raw === undefined) return { amount: 0, currency: null };
  if (typeof raw === 'number' || typeof raw === 'string') {
    return { amount: toNum(raw), currency: null };
  }
  return { amount: toNum(raw.value), currency: normalizarMoeda(raw.currency) };
}

/** ISO 4217 em maiúsculas (3 letras) ou `null`. Nunca inventa moeda. */
export function normalizarMoeda(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = v.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(m) ? m : null;
}

const WABA_CURRENCY_TTL_MS = 6 * 60 * 60 * 1000;
const wabaCurrencyCache = new Map<string, { currency: string; expiresAt: number }>();

/** Só para teste. */
export function _limparCacheMoedaWaba(): void {
  wabaCurrencyCache.clear();
}

/**
 * Moeda em que a Meta cobra esta WABA: `GET /{waba}?fields=currency`. Uma chamada por WABA a cada 6 h (cache em
 * memória). Falhou ou veio vazio = ERRO, nunca "USD" por palpite: o chamador não grava custo sem saber a moeda.
 */
export async function fetchWabaCurrency(
  unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
): Promise<CallEnvelope<string>> {
  if (!unitHasAnalyticsCreds(unit)) {
    return { ok: false, error: 'sem metaWabaId ou metaAccessToken' };
  }
  const waba = String(unit.metaWabaId);
  const hit = wabaCurrencyCache.get(waba);
  if (hit && hit.expiresAt > Date.now()) return { ok: true, data: hit.currency };
  try {
    const res = await axios.get<{ currency?: string }>(`${META_GRAPH_BASE}/${waba}`, {
      params: { fields: 'currency', access_token: unit.metaAccessToken },
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
      const body = res.data as unknown as { error?: MetaErrorBody };
      return { ok: false, status: res.status, error: body?.error?.message ?? `HTTP ${res.status}`, meta: body?.error };
    }
    const currency = normalizarMoeda(res.data?.currency);
    if (!currency) return { ok: false, status: res.status, error: 'a Meta não informou a moeda da WABA' };
    wabaCurrencyCache.set(waba, { currency, expiresAt: Date.now() + WABA_CURRENCY_TTL_MS });
    return { ok: true, status: res.status, data: currency };
  } catch (err) {
    const { status, message } = describeAxiosError(err);
    logger.warn({ err, unitWaba: unit.metaWabaId }, 'fetchWabaCurrency falhou');
    return { ok: false, status, error: message };
  }
}

export function normalizePricingPoint(
  parentStart: number,
  parentEnd: number,
  pt: PricingDataPoint,
  wabaCurrency: string,
): PricingAnalyticsRow {
  const { amount, currency } = extractCost(pt.cost);
  return {
    start: toNum(pt.start ?? parentStart),
    end: toNum(pt.end ?? parentEnd),
    pricingCategory: toStr(pt.pricing_category ?? 'UNKNOWN'),
    pricingType: toStr(pt.pricing_type ?? 'REGULAR'),
    country: toStr(pt.country),
    phoneNumber: toStr(pt.phone_number),
    tier: toStr(pt.tier),
    volume: toNum(pt.volume),
    // `costUsd` é o NOME da coluna (legado): o valor está em `currency`, a moeda da WABA.
    costUsd: amount,
    currency: currency ?? wabaCurrency,
  };
}

export async function fetchPricingAnalytics(
  unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
  args: FetchPricingArgs,
): Promise<CallEnvelope<PricingAnalyticsResult>> {
  if (!unitHasAnalyticsCreds(unit)) {
    return { ok: false, error: 'sem metaWabaId ou metaAccessToken' };
  }
  const wabaCurrency = normalizarMoeda(args.currency);
  if (!wabaCurrency) return { ok: false, error: 'moeda da WABA não informada' };
  const granularity = args.granularity ?? 'DAILY';
  const params = {
    start: args.start,
    end: args.end,
    granularity,
    metric_types: JSON.stringify(['VOLUME', 'COST']),
    dimensions: JSON.stringify(['PRICING_CATEGORY', 'PRICING_TYPE', 'COUNTRY', 'PHONE', 'TIER']),
    access_token: unit.metaAccessToken,
  };
  try {
    const url = `${META_GRAPH_BASE}/${unit.metaWabaId}/pricing_analytics`;
    const res = await axios.get<PricingRoot>(url, {
      params,
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
      const body = res.data as unknown as { error?: MetaErrorBody };
      const errMsg = body?.error?.message ?? `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: errMsg, meta: body?.error };
    }

    const rows: PricingAnalyticsRow[] = [];
    for (const bucket of res.data?.data ?? []) {
      const parentStart = toNum(bucket.start);
      const parentEnd = toNum(bucket.end);
      if (Array.isArray(bucket.data_points) && bucket.data_points.length > 0) {
        for (const pt of bucket.data_points) {
          rows.push(normalizePricingPoint(parentStart, parentEnd, pt, wabaCurrency));
        }
        continue;
      }
      if (
        bucket.pricing_category !== undefined
        || bucket.volume !== undefined
        || bucket.cost !== undefined
      ) {
        rows.push(normalizePricingPoint(parentStart, parentEnd, bucket as PricingDataPoint, wabaCurrency));
      }
    }

    const totalVolume = rows.reduce((s, r) => s + r.volume, 0);
    const totalCostUsd = rows.reduce((s, r) => s + r.costUsd, 0);

    return { ok: true, status: res.status, data: { rows, totalVolume, totalCostUsd, currency: wabaCurrency } };
  } catch (err) {
    const { status, message } = describeAxiosError(err);
    logger.warn({ err, unitWaba: unit.metaWabaId }, 'fetchPricingAnalytics falhou');
    return { ok: false, status, error: message };
  }
}

interface TemplateDataPoint {
  start?: number | string;
  end?: number | string;
  template_id?: string | number | null;
  sent?: number | string;
  delivered?: number | string;
  read?: number | string;
  clicked?: number | string;
  cost?: number | string | { value?: number; currency?: string };
}

interface TemplateRoot {
  data?: Array<{
    start?: number | string;
    end?: number | string;
    granularity?: string;
    data_points?: TemplateDataPoint[];
    template_id?: string | number | null;
    sent?: number | string;
    delivered?: number | string;
    read?: number | string;
    clicked?: number | string;
    cost?: number | string | { value?: number; currency?: string };
  }>;
}

export interface FetchTemplateAnalyticsArgs {
  start: number;
  end: number;
  /** moeda da WABA, se já resolvida; opcional: contagens (sent/delivered/read) não dependem de moeda */
  currency?: string | null;
  granularity?: 'DAILY';
  templateIds: string[];
}

function normalizeTemplatePoint(
  parentStart: number,
  parentEnd: number,
  pt: TemplateDataPoint,
  templateMeta: Map<string, MessageTemplate>,
  wabaCurrency: string | null,
): TemplateAnalyticsRow {
  const templateId = toStr(pt.template_id);
  const { amount, currency } = extractCost(pt.cost);
  const meta = templateMeta.get(templateId);
  return {
    start: toNum(pt.start ?? parentStart),
    end: toNum(pt.end ?? parentEnd),
    templateId,
    templateName: meta?.name ?? null,
    language: meta?.language ?? '',
    sent: toNum(pt.sent),
    delivered: toNum(pt.delivered),
    read: toNum(pt.read),
    clicked: toNum(pt.clicked),
    costUsd: amount,
    currency: currency ?? wabaCurrency,
  };
}

export async function fetchTemplateAnalytics(
  unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
  args: FetchTemplateAnalyticsArgs,
  templateMeta: Map<string, MessageTemplate> = new Map(),
): Promise<CallEnvelope<TemplateAnalyticsResult>> {
  if (!unitHasAnalyticsCreds(unit)) {
    return { ok: false, error: 'sem metaWabaId ou metaAccessToken' };
  }
  if (args.templateIds.length === 0) {
    return { ok: true, data: { rows: [] } };
  }
  const wabaCurrency = normalizarMoeda(args.currency);
  const granularity = args.granularity ?? 'DAILY';
  const params: Record<string, unknown> = {
    start: args.start,
    end: args.end,
    granularity,
    metric_types: JSON.stringify(['SENT', 'DELIVERED', 'READ', 'CLICKED']),
    template_ids: JSON.stringify(args.templateIds),
    access_token: unit.metaAccessToken,
  };
  try {
    const url = `${META_GRAPH_BASE}/${unit.metaWabaId}/template_analytics`;
    const res = await axios.get<TemplateRoot>(url, {
      params,
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
      const body = res.data as unknown as { error?: MetaErrorBody };
      const code = body?.error?.code;
      const subcode = body?.error?.error_subcode;

      if (code === 1 && subcode === 4182004) {
        return { ok: true, status: res.status, data: { rows: [], insightsDesligados: true } };
      }

      const errMsg = body?.error?.message ?? `HTTP ${res.status}`;
      logger.warn(
        {
          unitWaba: unit.metaWabaId,
          status: res.status,
          metaError: body?.error,
          requestParams: {
            start: args.start,
            end: args.end,
            granularity,
            metric_types: params.metric_types,
            template_ids_count: args.templateIds.length,
            template_ids_sample: args.templateIds.slice(0, 3),
          },
        },
        'fetchTemplateAnalytics resposta Meta com erro',
      );
      return { ok: false, status: res.status, error: errMsg, meta: body?.error };
    }

    const rows: TemplateAnalyticsRow[] = [];
    for (const bucket of res.data?.data ?? []) {
      const parentStart = toNum(bucket.start);
      const parentEnd = toNum(bucket.end);
      if (Array.isArray(bucket.data_points) && bucket.data_points.length > 0) {
        for (const pt of bucket.data_points) {
          rows.push(normalizeTemplatePoint(parentStart, parentEnd, pt, templateMeta, wabaCurrency));
        }
        continue;
      }
      if (
        bucket.template_id !== undefined
        || bucket.sent !== undefined
        || bucket.delivered !== undefined
      ) {
        rows.push(normalizeTemplatePoint(parentStart, parentEnd, bucket as TemplateDataPoint, templateMeta, wabaCurrency));
      }
    }

    return { ok: true, status: res.status, data: { rows } };
  } catch (err) {
    const { status, message } = describeAxiosError(err);
    logger.warn({ err, unitWaba: unit.metaWabaId }, 'fetchTemplateAnalytics falhou');
    return { ok: false, status, error: message };
  }
}

interface MessageTemplateRoot {
  data?: Array<{
    id?: string;
    name?: string;
    language?: string;
    category?: string;
    status?: string;
  }>;
}

export async function fetchMessageTemplates(
  unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
): Promise<CallEnvelope<MessageTemplate[]>> {
  if (!unitHasAnalyticsCreds(unit)) {
    return { ok: false, error: 'sem metaWabaId ou metaAccessToken' };
  }
  try {
    const url = `${META_GRAPH_BASE}/${unit.metaWabaId}/message_templates`;
    const res = await axios.get<MessageTemplateRoot>(url, {
      params: {
        fields: 'id,name,language,category,status',
        limit: 200,
        access_token: unit.metaAccessToken,
      },
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    if (res.status < 200 || res.status >= 300) {
      const body = res.data as unknown as { error?: MetaErrorBody };
      const errMsg = body?.error?.message ?? `HTTP ${res.status}`;
      return { ok: false, status: res.status, error: errMsg, meta: body?.error };
    }
    const items: MessageTemplate[] = (res.data?.data ?? []).map((t) => ({
      id: toStr(t.id),
      name: toStr(t.name),
      language: toStr(t.language),
      category: t.category ?? null,
      status: t.status ?? null,
    }));
    return { ok: true, status: res.status, data: items };
  } catch (err) {
    const { status, message } = describeAxiosError(err);
    logger.warn({ err, unitWaba: unit.metaWabaId }, 'fetchMessageTemplates falhou');
    return { ok: false, status, error: message };
  }
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}
const cache = new Map<string, CacheEntry<unknown>>();
const TTL_MS = 60_000;

function cacheKey(prefix: string, parts: Array<string | number | undefined | null>): string {
  return `${prefix}:${parts.map((p) => p ?? 'null').join(':')}`;
}

async function cached<T>(key: string, factory: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  const value = await factory();
  cache.set(key, { expiresAt: Date.now() + TTL_MS, value });
  return value;
}

export const MetaAnalytics = {
  fetchPricingAnalytics: (
    unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
    args: FetchPricingArgs,
  ) =>
    cached(
      cacheKey('pricing', [unit.metaWabaId, args.start, args.end, args.granularity ?? 'DAILY']),
      () => fetchPricingAnalytics(unit, args),
    ),
  fetchTemplateAnalytics: (
    unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>,
    args: FetchTemplateAnalyticsArgs,
    meta?: Map<string, MessageTemplate>,
  ) =>
    cached(
      cacheKey('templates', [
        unit.metaWabaId,
        args.start,
        args.end,
        args.granularity ?? 'DAILY',
        [...args.templateIds].sort().join(','),
      ]),
      () => fetchTemplateAnalytics(unit, args, meta),
    ),
  fetchMessageTemplates: (unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>) =>
    cached(cacheKey('templates_meta', [unit.metaWabaId]), () => fetchMessageTemplates(unit)),
};

export function clearMetaAnalyticsCache(): number {
  const n = cache.size;
  cache.clear();
  return n;
}
