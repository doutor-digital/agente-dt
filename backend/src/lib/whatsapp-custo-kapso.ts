/**
 * O custo do WhatsApp de uma clínica cujo número está na KAPSO (as caixas de WhatsApp Cloud do CRM). Decisão de 02/12: para essas clínicas o custo mostra SÓ o número que está na
 * Kapso (o do CRM), nunca o `units.meta_waba_id` antigo.
 *
 * Por que estimativa: a WABA da Kapso não deixa ler `pricing_analytics` (o token de nenhuma unidade a alcança; o proxy da Kapso responde «Unsupported endpoint»), e o uso da Kapso
 * (`get_whatsapp_usage`) é do projeto inteiro, sem separar por número. O que existe por número é a lista de mensagens: cada mensagem de saída traz `kapso.statuses[].pricing
 * { billable, category, pricing_model }`, a classificação que a Meta devolveu. Então: custo do dia = nº de mensagens COBRÁVEIS (`billable = true`) por categoria × a tarifa
 * pública da Meta para o Brasil (`whatsapp-tarifas.ts`), a mesma conta que a Kapso faz quando cobra em créditos. É uma ESTIMATIVA pela tarifa pública, não a fatura.
 *
 * Contagem sem duplicar: uma mensagem = um `id`, mesmo que ela tenha 3 status (sent, delivered, read) com o mesmo preço. O dia é o dia UTC da mensagem (o mesmo balde da Meta).
 * A janela é relida a cada sync e cada dia é REGRAVADO inteiro (nunca soma por cima). Lista paginada por cursor, 100 por página, com teto de páginas: janela que não cabe no teto
 * não grava nada (o dia incompleto não pode virar um custo «baixo»).
 *
 * A chave é a `KAPSO_API_KEY` do ambiente (a mesma `api_key` das caixas do CRM); vai só no cabeçalho `X-API-Key` e nunca em log nem em resposta.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { configDaUnidade } from './chatwoot-unidades.js';
import { tarifaDe } from './whatsapp-tarifas.js';

const BASE = process.env.KAPSO_API_URL || 'https://api.kapso.ai';
const POR_PAGINA = 100;
export const MAX_PAGINAS = 250;
const TIMEOUT_MS = 30_000;

/** A clínica tem o número na Kapso (caixa do CRM com o `phone_number_id` da Kapso)? Então o custo vem de lá e o Meta antigo não conta. */
export const unidadeUsaKapso = (slug: string): boolean => !!configDaUnidade(slug)?.kapsoPhoneNumberId;
export const numeroDaKapso = (slug: string): string | null => configDaUnidade(slug)?.kapsoPhoneNumberId ?? null;

export interface MensagemKapso {
  id?: unknown;
  timestamp?: unknown;
  kapso?: { statuses?: Array<{ pricing?: { billable?: unknown; category?: unknown } | null }> | null } | null;
}
export interface PaginaKapso {
  data: MensagemKapso[];
  proxima: string | null;
}
/** A porta de rede (o teste põe uma falsa): uma página de mensagens de SAÍDA desde `desdeISO`. */
export type LerPagina = (o: { numero: string; desdeISO: string; depois: string | null }) => Promise<PaginaKapso | null>;

export const lerPaginaDaKapso = (chave: string): LerPagina => async (o) => {
  const url = new URL(`${BASE}/platform/v1/whatsapp/messages`);
  url.searchParams.set('phone_number_id', o.numero);
  url.searchParams.set('direction', 'outbound');
  url.searchParams.set('since', o.desdeISO);
  url.searchParams.set('limit', String(POR_PAGINA));
  url.searchParams.set('fields', 'kapso(default,statuses)');
  if (o.depois) url.searchParams.set('after', o.depois);
  try {
    const r = await globalThis.fetch(url, { method: 'GET', headers: { 'X-API-Key': chave }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    const j = (await r.json().catch(() => null)) as { data?: unknown; paging?: { next?: unknown; cursors?: { after?: unknown } } } | null;
    if (!j || !Array.isArray(j.data)) return null;
    const depois = typeof j.paging?.cursors?.after === 'string' ? j.paging.cursors.after : null;
    return { data: j.data as MensagemKapso[], proxima: j.paging?.next && depois ? depois : null };
  } catch {
    return null;
  }
};

export interface LinhaDoDia {
  dia: string;
  categoria: string;
  volume: number;
}

/** Conta as mensagens COBRÁVEIS por dia (UTC) e categoria, uma por id. `categoriasSemId` conta quantas vieram sem id (descartadas: não dá para não repetir). */
export function contarCobraveis(mensagens: readonly MensagemKapso[]): { linhas: LinhaDoDia[]; semId: number } {
  const vistos = new Set<string>();
  const por = new Map<string, LinhaDoDia>();
  let semId = 0;
  for (const m of mensagens) {
    const id = typeof m.id === 'string' && m.id ? m.id : null;
    if (!id) {
      semId += 1;
      continue;
    }
    if (vistos.has(id)) continue;
    vistos.add(id);
    const cobravel = (m.kapso?.statuses ?? []).map((s) => s.pricing).find((p) => p && p.billable === true);
    if (!cobravel || typeof cobravel.category !== 'string' || !cobravel.category) continue;
    const ts = Number(m.timestamp);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const dia = new Date(ts * 1000).toISOString().slice(0, 10);
    const categoria = cobravel.category.toLowerCase();
    const k = `${dia}|${categoria}`;
    const l = por.get(k) ?? { dia, categoria, volume: 0 };
    l.volume += 1;
    por.set(k, l);
  }
  return { linhas: [...por.values()].sort((a, b) => a.dia.localeCompare(b.dia) || a.categoria.localeCompare(b.categoria)), semId };
}

/** Lê TODAS as páginas desde `desdeISO` (ou `null` se estourou o teto de páginas ou a Kapso falhou no meio: nada de custo parcial). */
export async function lerMensagensDesde(numero: string, desdeISO: string, ler: LerPagina): Promise<MensagemKapso[] | null> {
  const todas: MensagemKapso[] = [];
  let depois: string | null = null;
  for (let p = 0; p < MAX_PAGINAS; p++) {
    const pagina = await ler({ numero, desdeISO, depois });
    if (!pagina) return null;
    todas.push(...pagina.data);
    if (!pagina.proxima) return todas;
    depois = pagina.proxima;
  }
  return null;
}

export interface ResultadoKapso {
  unidade: string;
  ok: boolean;
  mensagens: number;
  linhasGravadas: number;
  motivo: string | null;
}

type Gravar = (unitId: string, dia: string, categoria: string, volume: number, tarifa: number | null) => Promise<void>;

/**
 * Sincroniza o custo estimado de uma unidade: relê os últimos `diasDeJanela` dias (inclui hoje) e regrava cada dia/categoria. Só grava se leu a janela INTEIRA.
 * Dia sem nenhuma mensagem cobrável NÃO ganha linha (ausente = 0 cobrável).
 */
export async function sincronizarCustoKapso(
  u: { id: string; slug: string },
  o: { diasDeJanela?: number; ler?: LerPagina; agora?: () => number; gravar?: Gravar } = {},
): Promise<ResultadoKapso> {
  const base: ResultadoKapso = { unidade: u.slug, ok: false, mensagens: 0, linhasGravadas: 0, motivo: null };
  const numero = numeroDaKapso(u.slug);
  if (!numero) return { ...base, motivo: 'sem_numero_da_kapso' };
  const chave = process.env.KAPSO_API_KEY?.trim();
  const ler = o.ler ?? (chave ? lerPaginaDaKapso(chave) : null);
  if (!ler) return { ...base, motivo: 'falta_chave_da_kapso' };
  const agora = (o.agora ?? Date.now)();
  // 1ª vez da unidade: lê 14 dias para trás (o histórico que a tela vai mostrar); depois só relê os últimos 3 (os status chegam com atraso)
  const primeiraVez = o.diasDeJanela === undefined ? await prisma.whatsappCostKapsoDaily.count({ where: { unitId: u.id } }).then((n) => n === 0, () => false) : false;
  const dias = o.diasDeJanela ?? (primeiraVez ? 14 : 3);
  const inicio = new Date(Date.UTC(new Date(agora).getUTCFullYear(), new Date(agora).getUTCMonth(), new Date(agora).getUTCDate() - (dias - 1)));
  const mensagens = await lerMensagensDesde(numero, inicio.toISOString(), ler);
  if (!mensagens) {
    logger.warn({ unidade: u.slug }, 'whatsapp-custo-kapso: não consegui ler a janela inteira; nada foi gravado');
    return { ...base, motivo: 'kapso_indisponivel' };
  }
  const { linhas, semId } = contarCobraveis(mensagens);
  if (semId > 0) logger.warn({ unidade: u.slug, semId }, 'whatsapp-custo-kapso: mensagens sem id foram ignoradas');
  const gravar =
    o.gravar ??
    (async (unitId, dia, categoria, volume, tarifa) => {
      const date = new Date(`${dia}T00:00:00Z`);
      const dados = { volume, tarifaUsd: tarifa, costUsd: tarifa === null ? null : Math.round(volume * tarifa * 1e6) / 1e6, syncedAt: new Date() };
      await prisma.whatsappCostKapsoDaily.upsert({ where: { unitId_date_category: { unitId, date, category: categoria } }, create: { unitId, date, category: categoria, ...dados }, update: dados });
    });
  for (const l of linhas) {
    await gravar(u.id, l.dia, l.categoria, l.volume, tarifaDe(l.categoria, l.dia));
  }
  return { ...base, ok: true, mensagens: mensagens.length, linhasGravadas: linhas.length };
}
