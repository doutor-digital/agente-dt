/**
 * Leitura das fontes do relatório de gastos do mês. SÓ LEITURA: GET na API da Anthropic e no BCB, SELECT no banco.
 * Nunca imprime chave nem token (a chave de admin só vai no cabeçalho `x-api-key`, e erro de rede não a repete).
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import {
  type ChaveAnthropic,
  type CotacaoPtax,
  type LinhaCustoAnthropic,
  type LinhaLlm,
  type LinhaMeta,
  type UnidadeParaRelatorio,
  chaveCasaComDica,
  dataParaBcb,
} from './relatorio-gastos-mes.js';

type Buscar = typeof fetch;
const TIMEOUT_MS = 60_000;
const API = 'https://api.anthropic.com';

function diaSeguinte(iso: string): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
}

async function getJson<T>(url: string, headers: Record<string, string>, buscar: Buscar): Promise<T> {
  const res = await buscar(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    // só o status e o tipo do erro: o corpo pode ecoar parâmetros e nunca vale o risco de vazar credencial
    let tipo = '';
    try {
      tipo = String(((await res.json()) as { error?: { type?: string } })?.error?.type ?? '');
    } catch {
      /* corpo não é JSON */
    }
    throw new Error(`HTTP ${res.status}${tipo ? ` (${tipo})` : ''} em ${new URL(url).pathname}`);
  }
  return (await res.json()) as T;
}

interface PaginaCusto {
  data?: LinhaCustoAnthropic[];
  has_more?: boolean;
  next_page?: string | null;
  data_refreshed_at?: string | null;
}

/** Todas as páginas de uma consulta de custo. */
async function custoPaginado(params: Array<[string, string]>, headers: Record<string, string>, buscar: Buscar): Promise<{ data: LinhaCustoAnthropic[]; atualizadoEm: string | null }> {
  const data: LinhaCustoAnthropic[] = [];
  let page: string | null = null;
  let atualizadoEm: string | null = null;
  for (let guarda = 0; guarda < 200; guarda++) {
    const q = new URLSearchParams(page ? [...params, ['page', page]] : params);
    const r: PaginaCusto = await getJson<PaginaCusto>(`${API}/v1/organizations/analytics/cost?${q}`, headers, buscar);
    data.push(...(r.data ?? []));
    atualizadoEm = r.data_refreshed_at ?? atualizadoEm;
    if (!r.has_more || !r.next_page) return { data, atualizadoEm };
    page = r.next_page;
  }
  throw new Error('API de custo da Anthropic: paginação não terminou (200 páginas)');
}

export interface CustoAnthropicOficial {
  porChaveModelo: LinhaCustoAnthropic[];
  porDiaModelo: LinhaCustoAnthropic[];
  chaves: ChaveAnthropic[];
  atualizadoEm: string | null;
}

/** Custo oficial do mês (`de`..`ate`, dias UTC; a API limita a janela a 31 dias). */
export async function lerCustoAnthropic(a: { adminKey: string; de: string; ate: string; buscar?: Buscar }): Promise<CustoAnthropicOficial> {
  const buscar = a.buscar ?? fetch;
  const dias = (new Date(`${diaSeguinte(a.ate)}T00:00:00Z`).getTime() - new Date(`${a.de}T00:00:00Z`).getTime()) / 86_400_000;
  if (dias > 31) throw new Error('a API de custo da Anthropic aceita no máximo 31 dias por consulta');
  const headers = { 'x-api-key': a.adminKey, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'analytics-usage-cost-2026-08-24' };
  const janela: Array<[string, string]> = [['starting_at', `${a.de}T00:00:00Z`], ['ending_at', `${diaSeguinte(a.ate)}T00:00:00Z`]];
  const porChave = await custoPaginado([...janela, ['group_by[]', 'model'], ['group_by[]', 'api_key_id'], ['limit', '1000']], headers, buscar);
  const porDia = await custoPaginado([...janela, ['time_bucket_width', '1d'], ['group_by[]', 'model'], ['order_by', 'time'], ['order', 'asc'], ['limit', '1000']], headers, buscar);

  const chaves: ChaveAnthropic[] = [];
  let after: string | null = null;
  for (let guarda = 0; guarda < 100; guarda++) {
    const q = new URLSearchParams(after ? [['limit', '100'], ['after_id', after]] : [['limit', '100']]);
    const r: { data?: Array<{ id: string; name?: string | null; partial_key_hint?: string | null }>; has_more?: boolean; last_id?: string | null } =
      await getJson(`${API}/v1/organizations/api_keys?${q}`, { 'x-api-key': a.adminKey, 'anthropic-version': '2023-06-01' }, buscar);
    for (const k of r.data ?? []) chaves.push({ id: k.id, name: k.name ?? null, hint: k.partial_key_hint ?? null });
    if (!r.has_more || !r.last_id) break;
    after = r.last_id;
  }
  return { porChaveModelo: porChave.data, porDiaModelo: porDia.data, chaves, atualizadoEm: porChave.atualizadoEm };
}

/** PTAX de venda do BCB, um valor por dia útil do período. */
export async function lerPtax(de: string, ate: string, buscar: Buscar = fetch): Promise<CotacaoPtax[]> {
  const base = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)';
  const url = `${base}?@dataInicial='${dataParaBcb(de)}'&@dataFinalCotacao='${dataParaBcb(ate)}'&$format=json`;
  const r = await getJson<{ value?: CotacaoPtax[] }>(url, {}, buscar);
  return r.value ?? [];
}

// ── banco (só SELECT) ──────────────────────────────────────────────────────────────────────────────────────────

const campo = (c: string) => Prisma.sql`COALESCE((c.response_body->'llmOutput'->'usage'->>${c})::float, 0)`;
const g5 = Prisma.sql`COALESCE((c.response_body->'llmOutput'->'usage'->'cache_creation'->>'ephemeral_5m_input_tokens')::float, 0)`;
const g1 = Prisma.sql`COALESCE((c.response_body->'llmOutput'->'usage'->'cache_creation'->>'ephemeral_1h_input_tokens')::float, 0)`;
/** O provedor se decide pelo MODELO REAL da chamada: `llm_calls.provider` não é confiável. */
const modeloReal = Prisma.sql`COALESCE(NULLIF(c.response_body->'llmOutput'->>'model', ''), c.model)`;

interface LinhaSql {
  lote?: boolean;
  slug?: string;
  dia?: string;
  modelo: string;
  status: string;
  tem_uso: boolean;
  chamadas: number;
  registrado: number;
  pt: number;
  ct: number;
  u_in: number;
  u_out: number;
  u_cr: number;
  u_cw: number;
  u_5m: number;
  u_1h: number;
}
const paraLinhaLlm = (l: LinhaSql): LinhaLlm & { dia?: string } => ({
  slug: l.slug ?? '', dia: l.dia, lote: l.lote === true, modelo: l.modelo, status: l.status, chamadas: Number(l.chamadas), temUso: l.tem_uso, registrado: Number(l.registrado),
  promptTokens: Number(l.pt), completionTokens: Number(l.ct), entrada: Number(l.u_in), saida: Number(l.u_out), cacheLeitura: Number(l.u_cr),
  cacheGravado: Number(l.u_cw), cache5m: Number(l.u_5m), cache1h: Number(l.u_1h),
});

/** Janela do mês em Brasília (UTC−3): [de 03:00Z, dia seguinte a `ate` 03:00Z). */
function janelaBrasilia(de: string, ate: string): { ini: Date; fim: Date } {
  return { ini: new Date(`${de}T03:00:00.000Z`), fim: new Date(`${diaSeguinte(ate)}T03:00:00.000Z`) };
}

export async function lerLlmDoMes(de: string, ate: string): Promise<{
  porClinica: LinhaLlm[];
  porDia: Array<LinhaLlm & { dia?: string }>;
  erros: Array<{ modelo: string; erro: string; quantidade: number }>;
}> {
  const { ini, fim } = janelaBrasilia(de, ate);
  const somas = Prisma.sql`COUNT(*)::int AS chamadas, COALESCE(SUM(c.cost_usd), 0)::float AS registrado,
    COALESCE(SUM(c.prompt_tokens), 0)::float AS pt, COALESCE(SUM(c.completion_tokens), 0)::float AS ct,
    SUM(${campo('input_tokens')})::float AS u_in, SUM(${campo('output_tokens')})::float AS u_out,
    SUM(${campo('cache_read_input_tokens')})::float AS u_cr, SUM(${campo('cache_creation_input_tokens')})::float AS u_cw,
    SUM(${g5})::float AS u_5m, SUM(${g1})::float AS u_1h`;
  const temUso = Prisma.sql`(c.response_body->'llmOutput'->'usage'->>'input_tokens') IS NOT NULL`;
  const eLote = Prisma.sql`(c.provider LIKE '%:lote')`;
  const [porClinica, porDia, erros] = await Promise.all([
    prisma.$queryRaw<LinhaSql[]>(Prisma.sql`
      SELECT COALESCE(un.slug, '(sem unidade)') AS slug, ${modeloReal} AS modelo, c.status, ${temUso} AS tem_uso, ${eLote} AS lote, ${somas}
        FROM llm_calls c LEFT JOIN units un ON un.id = c.unit_id
       WHERE c.created_at >= ${ini} AND c.created_at < ${fim}
       GROUP BY 1, 2, 3, 4, 5`),
    prisma.$queryRaw<LinhaSql[]>(Prisma.sql`
      SELECT to_char(c.created_at - interval '3 hours', 'YYYY-MM-DD') AS dia, ${modeloReal} AS modelo, c.status, ${temUso} AS tem_uso, ${eLote} AS lote, ${somas}
        FROM llm_calls c
       WHERE c.created_at >= ${ini} AND c.created_at < ${fim}
       GROUP BY 1, 2, 3, 4, 5`),
    prisma.$queryRaw<Array<{ modelo: string; erro: string; quantidade: number }>>(Prisma.sql`
      SELECT ${modeloReal} AS modelo, left(regexp_replace(COALESCE(c.error_message, ''), '\\s+', ' ', 'g'), 90) AS erro, COUNT(*)::int AS quantidade
        FROM llm_calls c
       WHERE c.created_at >= ${ini} AND c.created_at < ${fim} AND c.status = 'error'
       GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 15`),
  ]);
  return { porClinica: porClinica.map(paraLinhaLlm), porDia: porDia.map(paraLinhaLlm), erros: erros.map((e) => ({ ...e, quantidade: Number(e.quantidade) })) };
}

export async function lerMetaDoMes(de: string, ate: string): Promise<LinhaMeta[]> {
  const linhas = await prisma.$queryRaw<Array<{
    slug: string; waba: string | null; dia: string; categoria: string; tipo: string; volume: number; valor: number; currency: string | null; synced_at: Date;
  }>>(Prisma.sql`
    SELECT u.slug, u.meta_waba_id AS waba, to_char(w.date, 'YYYY-MM-DD') AS dia, w.pricing_category AS categoria, w.pricing_type AS tipo,
           COALESCE(SUM(w.volume), 0)::int AS volume, COALESCE(SUM(w.cost_usd), 0)::float AS valor, w.currency, MAX(w.synced_at) AS synced_at
      FROM whatsapp_cost_daily w JOIN units u ON u.id = w.unit_id
     WHERE w.date >= ${de}::date AND w.date <= ${ate}::date
     GROUP BY 1, 2, 3, 4, 5, 8`);
  return linhas.map((l) => ({
    slug: l.slug, waba: l.waba ?? l.slug, dia: l.dia, categoria: l.categoria, tipo: l.tipo, volume: Number(l.volume), valor: Number(l.valor),
    currency: l.currency, syncedAt: new Date(l.synced_at),
  }));
}

/**
 * Unidades e a chave Anthropic de cada uma. A chave do cadastro só serve para achar o NOME dela entre as chaves da API de
 * administração (`chaves`); sai daqui só o nome, nunca o segredo.
 */
export async function lerUnidades(chaves: readonly ChaveAnthropic[]): Promise<UnidadeParaRelatorio[]> {
  // sem chave de administrador não há o que casar: nem lê o segredo do banco
  const querChave = chaves.length > 0;
  const us = await prisma.unit.findMany({ select: { slug: true, metaWabaId: true, isActive: true, anthropicApiKey: querChave } });
  return us.map((u) => {
    const propria = (u as { anthropicApiKey?: string | null }).anthropicApiKey;
    const achada = propria ? chaves.find((k) => chaveCasaComDica(propria, k.hint)) : undefined;
    return { slug: u.slug, wabaId: u.metaWabaId, ativa: u.isActive, nomeDaChave: achada ? achada.name || achada.id : null };
  });
}
