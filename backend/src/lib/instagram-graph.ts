/**
 * Leitura do Instagram pela «API do Instagram com login do Instagram» (`graph.instagram.com`) — SÓ GET, SÓ números agregados e posts públicos da clínica.
 *
 * O token chega de quem chama (`instagram-credencial.ts`) e vai SÓ no cabeçalho `Authorization: Bearer`: nunca na URL, nunca no log, nunca na resposta.
 * Cada consulta devolve `{ ok: true, dados }` ou `{ ok: false, codigo }` com um código fixo (a tela decide por ele, não pelo texto da Meta):
 *   - `token_invalido`  : a Meta recusou o token (190): a conexão venceu ou foi revogada → reconectar no CRM
 *   - `sem_permissao`   : o token não tem a permissão do que foi pedido (10/200/299) → hoje é o caso dos insights com o token do CRM
 *   - `limite`          : limite de uso da Meta (4/17/32/613/80002) → esperar
 *   - `indisponivel`    : rede, timeout, 5xx ou resposta que não é JSON
 *
 * Cache em memória por conta (cada pedido da tela NÃO vira uma chamada à Meta): perfil e insights 10 min, posts 30 min; pedidos simultâneos da mesma
 * chave compartilham a mesma consulta; falha guarda 1 min (não martelar a Meta com erro).
 */

const BASE = `${process.env.META_INSTAGRAM_GRAPH_URL || 'https://graph.instagram.com'}/${process.env.META_GRAPH_VERSION || 'v23.0'}`;
const TIMEOUT_MS = 15_000;

export type CodigoDeErroIg = 'token_invalido' | 'sem_permissao' | 'limite' | 'indisponivel';
export type ResultadoIg<T> = { ok: true; dados: T } | { ok: false; codigo: CodigoDeErroIg; metaCodigo: number | null };

export interface PerfilIg {
  seguidores: number | null;
  seguindo: number | null;
  posts: number | null;
  tipoDaConta: string | null;
}
export interface MidiaIg {
  id: string;
  tipo: string;
  tipoDoProduto: string | null;
  quando: string | null;
  curtidas: number | null;
  comentarios: number | null;
  link: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
}
/** As métricas do período, já com o nome estável da API (a Meta chama de reach, views…). Métrica que a Meta não devolveu fica `null`. */
export interface InsightsIg {
  alcance: number | null;
  visualizacoes: number | null;
  contasEngajadas: number | null;
  interacoes: number | null;
  cliquesNoPerfil: number | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** O código da Meta (`error.code`) → o código fixo da API. */
export function codigoDoErro(status: number, metaCodigo: number | null): CodigoDeErroIg {
  if (metaCodigo === 190 || status === 401) return 'token_invalido';
  if (metaCodigo === 10 || metaCodigo === 200 || metaCodigo === 299) return 'sem_permissao';
  if (metaCodigo === 4 || metaCodigo === 17 || metaCodigo === 32 || metaCodigo === 613 || metaCodigo === 80002 || status === 429) return 'limite';
  return 'indisponivel';
}

async function pegar(caminho: string, params: Record<string, string>, token: string): Promise<ResultadoIg<Record<string, unknown>>> {
  const url = new URL(`${BASE}/${caminho}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const r = await globalThis.fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !j || typeof j !== 'object') {
      const e = j && typeof j.error === 'object' && j.error ? (j.error as Record<string, unknown>) : null;
      const c = num(e?.code);
      return { ok: false, codigo: codigoDoErro(r.status, c), metaCodigo: c };
    }
    return { ok: true, dados: j };
  } catch {
    return { ok: false, codigo: 'indisponivel', metaCodigo: null };
  }
}

export async function lerPerfil(token: string): Promise<ResultadoIg<PerfilIg>> {
  const r = await pegar('me', { fields: 'followers_count,follows_count,media_count,account_type' }, token);
  if (!r.ok) return r;
  return { ok: true, dados: { seguidores: num(r.dados.followers_count), seguindo: num(r.dados.follows_count), posts: num(r.dados.media_count), tipoDaConta: txt(r.dados.account_type) } };
}

/** Os últimos `limite` posts (1 chamada; a Meta aceita até 100, aqui no máximo 50). */
export async function lerMidias(token: string, limite = 50): Promise<ResultadoIg<MidiaIg[]>> {
  const r = await pegar(
    'me/media',
    { fields: 'id,media_type,media_product_type,timestamp,like_count,comments_count,permalink,media_url,thumbnail_url', limit: String(Math.min(50, Math.max(1, limite))) },
    token,
  );
  if (!r.ok) return r;
  const lista = Array.isArray(r.dados.data) ? (r.dados.data as Array<Record<string, unknown>>) : [];
  return {
    ok: true,
    dados: lista
      .filter((m) => txt(m.id))
      .map((m) => ({
        id: String(m.id), tipo: txt(m.media_type) ?? 'DESCONHECIDO', tipoDoProduto: txt(m.media_product_type), quando: txt(m.timestamp),
        curtidas: num(m.like_count), comentarios: num(m.comments_count), link: txt(m.permalink), mediaUrl: txt(m.media_url), thumbnailUrl: txt(m.thumbnail_url),
      })),
  };
}

const METRICAS_IG = 'reach,views,accounts_engaged,total_interactions,profile_links_taps';
/**
 * Alcance, visualizações, contas engajadas, interações e cliques no perfil do período (`since`/`until` em segundos). Com o token do CRM (sem
 * `instagram_business_manage_insights`) a Meta responde 403 código 10: devolve `sem_permissao`, que a tela explica em português.
 */
export async function lerInsights(token: string, desdeSeg: number, ateSeg: number): Promise<ResultadoIg<InsightsIg>> {
  const r = await pegar('me/insights', { metric: METRICAS_IG, period: 'day', metric_type: 'total_value', since: String(desdeSeg), until: String(ateSeg) }, token);
  if (!r.ok) return r;
  const lista = Array.isArray(r.dados.data) ? (r.dados.data as Array<Record<string, unknown>>) : [];
  const v = (nome: string): number | null => {
    const m = lista.find((x) => x.name === nome);
    const t = m && typeof m.total_value === 'object' && m.total_value ? (m.total_value as Record<string, unknown>) : null;
    return num(t?.value);
  };
  return { ok: true, dados: { alcance: v('reach'), visualizacoes: v('views'), contasEngajadas: v('accounts_engaged'), interacoes: v('total_interactions'), cliquesNoPerfil: v('profile_links_taps') } };
}

// ── cache ────────────────────────────────────────────────────────────────────────────────────────

const VALE_MS = { perfil: 10 * 60_000, insights: 10 * 60_000, midias: 30 * 60_000 } as const;
const VALE_FALHA_MS = 60_000;
const guardado = new Map<string, { ate: number; v: ResultadoIg<unknown> }>();
const emAndamento = new Map<string, Promise<ResultadoIg<unknown>>>();

/** Só para teste. */
export const _tamanhoDoCache = (): number => guardado.size;
/** Só para teste. */
export function _esquecerCacheInstagram(): void {
  guardado.clear();
  emAndamento.clear();
}

async function cacheado<T>(chave: string, valeMs: number, buscar: () => Promise<ResultadoIg<T>>, agora: () => number): Promise<ResultadoIg<T>> {
  const g = guardado.get(chave);
  if (g && g.ate > agora()) return g.v as ResultadoIg<T>;
  const andando = emAndamento.get(chave);
  if (andando) return andando as Promise<ResultadoIg<T>>;
  if (guardado.size > 200) {
    // as janelas de insights mudam a cada hora: sem poda o mapa só cresceria. A partir de 200 entradas poda as vencidas; o teto DURO é 500 (se ainda passar, sai a mais antiga).
    for (const [k, x] of guardado) if (x.ate <= agora()) guardado.delete(k);
    for (const k of guardado.keys()) {
      if (guardado.size <= 500) break;
      guardado.delete(k);
    }
  }
  const p = buscar()
    .then((v) => {
      // «sem permissão» não passa sozinho em 1 min: guarda pelo tempo inteiro (a permissão nova vem com outro token, e a chave do cache muda com ele)
      guardado.set(chave, { ate: agora() + (v.ok || v.codigo === 'sem_permissao' ? valeMs : VALE_FALHA_MS), v });
      return v;
    })
    .finally(() => emAndamento.delete(chave));
  emAndamento.set(chave, p as Promise<ResultadoIg<unknown>>);
  return p;
}

/** A chave do cache nunca leva o token: leva a conta do CRM (ou um rótulo) e o que foi pedido. */
export const perfilCacheado = (chave: string, token: string, agora: () => number = Date.now): Promise<ResultadoIg<PerfilIg>> =>
  cacheado(`${chave}|perfil`, VALE_MS.perfil, () => lerPerfil(token), agora);
export const midiasCacheadas = (chave: string, token: string, agora: () => number = Date.now): Promise<ResultadoIg<MidiaIg[]>> =>
  cacheado(`${chave}|midias`, VALE_MS.midias, () => lerMidias(token), agora);
export const insightsCacheados = (chave: string, token: string, desdeSeg: number, ateSeg: number, agora: () => number = Date.now): Promise<ResultadoIg<InsightsIg>> =>
  cacheado(`${chave}|insights|${desdeSeg}|${ateSeg}`, VALE_MS.insights, () => lerInsights(token, desdeSeg, ateSeg), agora);

/** O último desfecho conhecido dos insights desta conta (sem consultar a Meta): `/v1/fontes` usa para dizer «parcial» sem custo. */
export function ultimoDesfechoDosInsights(chave: string, agora: () => number = Date.now): 'sem_permissao' | 'ok' | null {
  let achado: 'sem_permissao' | 'ok' | null = null;
  for (const [k, g] of guardado) {
    if (!k.startsWith(`${chave}|insights|`) || g.ate <= agora()) continue;
    if (g.v.ok) return 'ok';
    if (g.v.codigo === 'sem_permissao') achado = 'sem_permissao';
  }
  return achado;
}
