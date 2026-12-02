/**
 * A leitura AO VIVO dos anúncios da Meta para a API `/api/v1/anuncios` (Graph `GET /act_<conta>/insights`). Só leitura.
 *
 * Regras (desenho «API de Métricas da Meta», §4):
 *  - o token vai SEMPRE no cabeçalho Authorization (nunca na URL) e nunca entra em log nem em resposta;
 *  - cache por conta + nível + período: 10 min quando o período ainda pode mudar (hoje e ontem), 6 h quando já fechou;
 *  - a Meta diz quanto do limite de uso já foi gasto (`x-business-use-case-usage`, `x-ad-account-usage`): passou de 75% a gente RECUA (serve a leitura
 *    guardada, mesmo vencida, e avisa); a partir de 95% (ou erro de limite da Meta) não faz pedido novo até o fim da espera;
 *  - ALCANCE nunca é somado entre dias nem entre contas: quem soma alcance erra (a mesma pessoa vista em dois dias conta duas vezes). Cada nível pede o
 *    alcance DO PRÓPRIO período à Meta, que já tira as repetições; aqui nada soma alcance.
 * Esta camada só LÊ e guarda. As contas (CTR, custo por conversa…) ficam em `metricas-v1-anuncios.ts`.
 */
import { logger } from './logger.js';
import { diaEmBelem, somar } from './chatwoot-hoje.js';

const GRAPH = `${process.env.META_GRAPH_URL || 'https://graph.facebook.com'}/${process.env.META_GRAPH_VERSION || 'v23.0'}`;
const ORIGEM_GRAPH = new URL(GRAPH).origin;
export const VALE_HOJE_MS = 10 * 60_000;
export const VALE_FECHADO_MS = 6 * 3_600_000;
/** A leitura vencida ainda serve (avisando) quando a Meta pede para a gente recuar: guardada até 24 h. */
const GUARDA_MS = 24 * 3_600_000;
export const LIMITE_PARA_RECUAR = 75;
export const LIMITE_PARA_PARAR = 95;
const MAX_PAGINAS = 8;
const MAX_ENTRADAS = 300;
/** Quanto tempo vale a leitura do uso da Meta (e a espera quando a Meta não diz). */
const VALE_USO_MS = 10 * 60_000;

export type Nivel = 'account' | 'campaign' | 'ad';
export interface PedidoDeInsights {
  conta: string;
  token: string;
  nivel: Nivel;
  de: string;
  ate: string;
  /** uma linha por dia (`time_increment=1`) */
  porDia?: boolean;
}
export type CodigoDeFalha = 'token' | 'limite' | 'pedido' | 'meta' | 'rede';
export interface LinhaBruta {
  [campo: string]: unknown;
}
export type LeituraDeInsights =
  | { ok: true; linhas: LinhaBruta[]; /** a leitura parou no limite de páginas: faltam linhas */ parcial: boolean; lidoEm: number; /** servida do cache vencido porque a Meta pediu para recuar */ desatualizada: boolean }
  | { ok: false; motivo: string; codigo: CodigoDeFalha };

export type Buscar = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; headers?: { get(n: string): string | null } }>;

const CAMPOS_BASE = 'spend,impressions,reach,clicks,inline_link_clicks,actions,account_currency,date_start,date_stop';
const CAMPOS_DO_NIVEL: Record<Nivel, string> = {
  account: CAMPOS_BASE,
  campaign: `campaign_id,campaign_name,objective,${CAMPOS_BASE}`,
  ad: `ad_id,ad_name,campaign_id,campaign_name,objective,${CAMPOS_BASE}`,
};

// ── o uso da Meta ────────────────────────────────────────────────────────────────────────────────

const usoPorConta = new Map<string, { pct: number; ate: number }>();

/** O maior percentual de uso que a Meta informou nos cabeçalhos desta resposta (0 se ela não informou). Aceita os dois cabeçalhos. */
export function usoDosCabecalhos(h: { get(n: string): string | null } | undefined): { pct: number; esperaMs: number } {
  let pct = 0;
  let esperaMs = 0;
  const ler = (nome: string) => {
    const t = h?.get(nome);
    if (!t) return null;
    try {
      return JSON.parse(t) as unknown;
    } catch {
      return null;
    }
  };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const acc = ler('x-ad-account-usage');
  if (acc && typeof acc === 'object') pct = Math.max(pct, num((acc as Record<string, unknown>).acc_id_util_pct));
  const buc = ler('x-business-use-case-usage');
  if (buc && typeof buc === 'object') {
    for (const lista of Object.values(buc as Record<string, unknown>)) {
      for (const x of Array.isArray(lista) ? (lista as Array<Record<string, unknown>>) : []) {
        pct = Math.max(pct, num(x.call_count), num(x.total_cputime), num(x.total_time));
        esperaMs = Math.max(esperaMs, num(x.estimated_time_to_regain_access) * 60_000);
      }
    }
  }
  return { pct, esperaMs };
}

/** Códigos de erro da Meta que querem dizer «você passou do limite de uso». */
export const ehErroDeLimite = (codigo: unknown): boolean => [4, 17, 32, 341, 613].includes(Number(codigo)) || (Number(codigo) >= 80000 && Number(codigo) <= 80014);

/** Quanto do limite da Meta esta conta já gastou (o último que a Meta informou, enquanto vale). */
export function usoDaConta(conta: string, agora: number = Date.now()): number {
  const u = usoPorConta.get(conta);
  return u && u.ate > agora ? u.pct : 0;
}

// ── cache ────────────────────────────────────────────────────────────────────────────────────────

const cache = new Map<string, { vaiAte: number; guardaAte: number; v: Extract<LeituraDeInsights, { ok: true }> }>();
/** Recusa da Meta que não é limite (token vencido, conta errada): fica 1 min guardada, para a tela não virar rajada de pedido que já se sabe que falha. */
const falhas = new Map<string, { ate: number; v: Extract<LeituraDeInsights, { ok: false }> }>();
const VALE_FALHA_MS = 60_000;
/** Meta fora do ar ou lenta (5xx, rede): guarda poucos segundos, para as 4 leituras da tela não esperarem 25 s cada uma a cada abertura. */
const VALE_FALHA_DA_META_MS = 15_000;
/** O mesmo pedido já em andamento: quem chega junto espera a mesma resposta (a tela dispara 4 endpoints de uma vez). */
const emAndamento = new Map<string, Promise<unknown>>();
function umSoPedido<T>(chave: string, fazer: () => Promise<T>): Promise<T> {
  const p = emAndamento.get(chave) as Promise<T> | undefined;
  if (p) return p;
  const novo = fazer().finally(() => emAndamento.delete(chave));
  emAndamento.set(chave, novo);
  return novo;
}
export function limparCacheDeInsights(): void {
  cache.clear();
  falhas.clear();
  emAndamento.clear();
  infos.clear();
  usoPorConta.clear();
  miniaturas.clear();
}

/** Período que ainda pode mudar (hoje e ontem: a Meta fecha o dia depois, e o fuso da conta pode atrasar um dia) = 10 min; fechado = 6 h. */
export function validadeDoPeriodo(ate: string, agora: number): number {
  return ate >= somar(diaEmBelem(agora), -1) ? VALE_HOJE_MS : VALE_FECHADO_MS;
}

const chaveDe = (p: PedidoDeInsights) => `${p.conta}|${p.nivel}|${p.porDia ? 'dia' : 'total'}|${p.de}|${p.ate}`;

function motivoDoErro(status: number, codigo: unknown): { motivo: string; codigo: CodigoDeFalha } {
  if (ehErroDeLimite(codigo)) return { motivo: 'a Meta pediu para esperar um pouco (limite de uso). Tente de novo em alguns minutos', codigo: 'limite' };
  if (status === 401 || status === 403 || Number(codigo) === 190) return { motivo: 'a Meta recusou o acesso desta clínica (token vencido ou sem permissão)', codigo: 'token' };
  if (status === 400) return { motivo: 'a Meta não aceitou o pedido: confira a conta de anúncios', codigo: 'pedido' };
  return { motivo: 'a Meta não respondeu direito agora', codigo: 'meta' };
}

/**
 * Lê os insights de uma conta, com cache e recuo. Nunca lança: falha vira `{ ok: false, motivo, codigo }` (a tela explica; um nível que falha
 * não derruba os outros). Erro de «não» da Meta (token, pedido) fica 1 min guardado; pedidos iguais ao mesmo tempo viram um só.
 */
export function lerInsights(p: PedidoDeInsights, buscar: Buscar = fetch as unknown as Buscar, agora: () => number = Date.now): Promise<LeituraDeInsights> {
  return umSoPedido(`insights|${chaveDe(p)}`, () => lerInsightsAgora(p, buscar, agora));
}

async function lerInsightsAgora(p: PedidoDeInsights, buscar: Buscar, agora: () => number): Promise<LeituraDeInsights> {
  const k = chaveDe(p);
  const hit = cache.get(k);
  const t0 = agora();
  if (hit && hit.vaiAte > t0) return hit.v;
  const recusada = falhas.get(k);
  if (recusada && recusada.ate > t0) return recusada.v;
  const uso = usoDaConta(p.conta, t0);
  const velha = hit && hit.guardaAte > t0 ? ({ ...hit.v, desatualizada: true } as const) : null;
  // a Meta pediu para recuar: serve o que tem guardado (vencido) em vez de pedir de novo
  if (uso > LIMITE_PARA_RECUAR && velha) return velha;
  if (uso >= LIMITE_PARA_PARAR) return { ok: false, motivo: 'a Meta pediu para esperar um pouco (limite de uso). Tente de novo em alguns minutos', codigo: 'limite' };

  const params = new URLSearchParams({ level: p.nivel, fields: CAMPOS_DO_NIVEL[p.nivel], time_range: JSON.stringify({ since: p.de, until: p.ate }), limit: '200' });
  if (p.porDia) params.set('time_increment', '1');
  let url: string | null = `${GRAPH}/act_${p.conta}/insights?${params}`;
  const linhas: LinhaBruta[] = [];
  try {
    for (let n = 0; n < MAX_PAGINAS && url; n++) {
      const r = await buscar(url, { headers: { Authorization: `Bearer ${p.token}` }, signal: AbortSignal.timeout(25_000) });
      const j = (await r.json().catch(() => null)) as { data?: unknown; paging?: { next?: unknown }; error?: { code?: unknown } } | null;
      const u = usoDosCabecalhos(r.headers);
      if (u.pct > 0) usoPorConta.set(p.conta, { pct: u.pct, ate: agora() + (u.pct >= LIMITE_PARA_PARAR && u.esperaMs ? Math.max(u.esperaMs, VALE_USO_MS) : VALE_USO_MS) });
      if (!r.ok) {
        const e = motivoDoErro(r.status, j?.error?.code);
        logger.warn({ conta: p.conta, nivel: p.nivel, status: r.status, codigoMeta: j?.error?.code }, 'meta-insights: a Meta recusou a leitura');
        if (e.codigo === 'limite') usoPorConta.set(p.conta, { pct: 100, ate: agora() + VALE_USO_MS });
        if (e.codigo === 'limite' && velha) return velha;
        const falha = { ok: false as const, ...e };
        if (e.codigo !== 'limite') falhas.set(k, { ate: agora() + (e.codigo === 'meta' ? VALE_FALHA_DA_META_MS : VALE_FALHA_MS), v: falha });
        return falha;
      }
      for (const x of Array.isArray(j?.data) ? (j!.data as LinhaBruta[]) : []) linhas.push(x);
      const prox = typeof j?.paging?.next === 'string' ? j.paging.next : null;
      // a próxima página só vale se for do próprio Graph (o token vai junto no cabeçalho)
      url = prox && prox.startsWith(`${ORIGEM_GRAPH}/`) ? prox : null;
    }
  } catch (err) {
    logger.warn({ conta: p.conta, nivel: p.nivel, err: String(err).replace(p.token, '***') }, 'meta-insights: falha ao ler');
    if (velha) return velha;
    const falha = { ok: false as const, motivo: 'não consegui falar com a Meta agora', codigo: 'rede' as const };
    falhas.set(k, { ate: agora() + VALE_FALHA_DA_META_MS, v: falha });
    return falha;
  }
  const v = { ok: true as const, linhas, parcial: !!url, lidoEm: agora(), desatualizada: false };
  const fim = agora();
  cache.set(k, { vaiAte: fim + validadeDoPeriodo(p.ate, fim), guardaAte: fim + GUARDA_MS, v });
  if (cache.size > MAX_ENTRADAS) for (const [kk, x] of cache) if (x.guardaAte < fim) cache.delete(kk);
  if (cache.size > MAX_ENTRADAS) cache.clear();
  return v;
}

// ── a conta (moeda, nome, situação) ──────────────────────────────────────────────────────────────

export interface InfoDaConta {
  nome: string | null;
  moeda: string | null;
  situacao: number | null;
}
const infos = new Map<string, { ate: number; v: InfoDaConta }>();

/** Nome, moeda e situação da conta (cache 6 h). Serve para dar a moeda mesmo no período sem gasto. Falhou = tudo `null` (o chamador usa a moeda das linhas). */
export function infoDaConta(conta: string, token: string, buscar: Buscar = fetch as unknown as Buscar, agora: () => number = Date.now): Promise<InfoDaConta> {
  return umSoPedido(`info|${conta}`, () => infoDaContaAgora(conta, token, buscar, agora));
}

async function infoDaContaAgora(conta: string, token: string, buscar: Buscar, agora: () => number): Promise<InfoDaConta> {
  const hit = infos.get(conta);
  if (hit && hit.ate > agora()) return hit.v;
  const vazio: InfoDaConta = { nome: null, moeda: null, situacao: null };
  if (usoDaConta(conta, agora()) >= LIMITE_PARA_PARAR) return hit?.v ?? vazio;
  try {
    const r = await buscar(`${GRAPH}/act_${conta}?${new URLSearchParams({ fields: 'name,currency,account_status' })}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !j) {
      infos.set(conta, { ate: agora() + VALE_FALHA_MS, v: hit?.v ?? vazio }); // a falha também fica 1 min guardada
      return hit?.v ?? vazio;
    }
    const v: InfoDaConta = {
      nome: typeof j.name === 'string' ? j.name.replace(/\s+/g, ' ').trim().slice(0, 120) || null : null,
      moeda: typeof j.currency === 'string' && /^[A-Z]{3}$/.test(j.currency) ? j.currency : null,
      situacao: Number.isFinite(Number(j.account_status)) ? Number(j.account_status) : null,
    };
    infos.set(conta, { ate: agora() + VALE_FECHADO_MS, v });
    if (infos.size > 200) infos.clear();
    return v;
  } catch (err) {
    logger.warn({ conta, err: String(err).replace(token, '***') }, 'meta-insights: falha ao ler a conta');
    return hit?.v ?? vazio;
  }
}

// ── miniaturas dos anúncios ──────────────────────────────────────────────────────────────────────

export interface Miniatura {
  url: string;
  /** quando o link da imagem deixa de funcionar (o `oe=` da própria URL da Meta); null se a URL não diz */
  expiraEm: string | null;
}
const miniaturas = new Map<string, { ate: number; v: Miniatura | null }>();
const VALE_MINIATURA_MS = 60 * 60_000;
/** Só imagens servidas pela própria Meta entram na tela (o endereço vai num `<img src>`: nada de `javascript:` nem de site de terceiro). */
const HOST_DE_IMAGEM = /(^|\.)(fbcdn\.net|facebook\.com|fbsbx\.com|cdninstagram\.com)$/i;

export function miniaturaDaUrl(bruta: unknown): Miniatura | null {
  if (typeof bruta !== 'string' || bruta.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(bruta);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !HOST_DE_IMAGEM.test(u.hostname)) return null;
  const oe = /^[0-9a-f]{6,10}$/i.test(u.searchParams.get('oe') ?? '') ? parseInt(u.searchParams.get('oe')!, 16) * 1000 : NaN;
  return { url: u.toString(), expiraEm: Number.isFinite(oe) && oe > 946_684_800_000 ? new Date(oe).toISOString() : null };
}

/**
 * A miniatura (`creative.thumbnail_url`) dos anúncios pedidos, em UMA chamada (`?ids=a,b,c`). Guarda 1 h ou até o link vencer. Se a Meta não der, o anúncio
 * sai sem miniatura (a tela mostra o nome): nunca derruba a lista.
 */
export async function miniaturasDosAnuncios(ids: string[], token: string, buscar: Buscar = fetch as unknown as Buscar, agora: () => number = Date.now, conta?: string): Promise<Map<string, Miniatura | null>> {
  const saida = new Map<string, Miniatura | null>();
  const faltam: string[] = [];
  for (const id of [...new Set(ids)].filter((x) => /^\d{5,30}$/.test(x))) {
    const h = miniaturas.get(id);
    if (h && h.ate > agora()) saida.set(id, h.v);
    else faltam.push(id);
  }
  // a Meta pediu para recuar: as miniaturas são enfeite, a lista sai sem elas
  if (!faltam.length || (conta ? usoDaConta(conta, agora()) : usoMaximoGlobal(agora())) > LIMITE_PARA_RECUAR) return saida;
  // 50 por chamada (o teto do `?ids=` da Meta); a lista de anúncios pode ter até 200 por página
  for (let i = 0; i < faltam.length; i += 50) {
    const lote = faltam.slice(i, i + 50);
    try {
      // 160×160 (sem os modificadores a Meta devolve 64×64, pequena demais; medido em produção em 02/12)
      const r = await buscar(`${GRAPH}/?${new URLSearchParams({ ids: lote.join(','), fields: 'creative.thumbnail_width(160).thumbnail_height(160){thumbnail_url}' })}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const j = (await r.json().catch(() => null)) as Record<string, { creative?: { thumbnail_url?: unknown } } | undefined> | null;
      if (!r.ok || !j || typeof j !== 'object') {
        for (const id of lote) miniaturas.set(id, { ate: agora() + VALE_FALHA_MS, v: null }); // não repete a chamada que falhou a cada abertura da tela
        continue;
      }
      for (const id of lote) {
        const m = miniaturaDaUrl(j[id]?.creative?.thumbnail_url);
        saida.set(id, m);
        const vence = m?.expiraEm ? Date.parse(m.expiraEm) - 60_000 : Infinity;
        miniaturas.set(id, { ate: Math.min(agora() + VALE_MINIATURA_MS, vence), v: m });
      }
    } catch (err) {
      logger.warn({ err: String(err).replace(token, '***') }, 'meta-insights: falha ao ler as miniaturas');
      for (const id of lote) miniaturas.set(id, { ate: agora() + VALE_FALHA_MS, v: null });
    }
  }
  if (miniaturas.size > 1000) miniaturas.clear();
  return saida;
}

function usoMaximoGlobal(agora: number): number {
  let m = 0;
  for (const u of usoPorConta.values()) if (u.ate > agora) m = Math.max(m, u.pct);
  return m;
}
