/**
 * «Ligar alcance do Instagram»: o login do Instagram (Instagram Business Login, `instagram.com/oauth/authorize`) com as permissões `instagram_business_basic` e
 * `instagram_business_manage_insights`. O token da caixa do CRM nunca terá a segunda (o Chatwoot pede só `…_basic` e `…_manage_messages`), então o alcance e as
 * visualizações só vêm de uma conexão feita aqui, por quem administra a conta do CRM da clínica.
 *
 * Este arquivo é a mecânica: o `state`, a URL de autorização e as 3 chamadas à Meta (trocar o `code`, trocar pelo token de 60 dias, renovar). Nada aqui lê nem grava
 * banco, e NENHUMA função devolve ou loga a URL de uma chamada (o `client_secret` e os tokens vão na query do que a Meta exige): erro vira só um código fixo.
 *
 * O `state` é ASSINADO (HMAC-SHA256 com uma chave derivada do segredo de sessão do servidor) e leva a conta do CRM, a unidade, quem pediu (id do usuário no Chatwoot), um
 * número de uso único e o vencimento (10 min). Quem forjar, alterar, deixar vencer ou reusar o `state` é recusado ANTES de qualquer chamada à Meta.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** O endereço de retorno é FIXO: é o que o app da Meta tem cadastrado, e tem que bater byte a byte. */
export const INSTAGRAM_REDIRECT_URI = 'https://agente-vps.doutordigitalconsultoria.com/api/v1/instagram/conectar/retorno';
export const INSTAGRAM_SCOPES = ['instagram_business_basic', 'instagram_business_manage_insights'] as const;
export const ESTADO_VALE_MS = 10 * 60_000;

export interface AppDoInstagram {
  appId: string;
  appSecret: string;
}
/** O app da Meta vem de `INSTAGRAM_APP_ID` + `INSTAGRAM_APP_SECRET`; sem as duas, a conexão fica desligada (o botão nem aparece). */
export function appDoInstagram(e: NodeJS.ProcessEnv = process.env): AppDoInstagram | null {
  const appId = e.INSTAGRAM_APP_ID?.trim();
  const appSecret = e.INSTAGRAM_APP_SECRET?.trim();
  return appId && appSecret && /^\d{5,25}$/.test(appId) ? { appId, appSecret } : null;
}

// ── state assinado ───────────────────────────────────────────────────────────────────────────────

export interface EstadoDaConexao {
  /** a conta do CRM */
  c: number;
  /** a unidade (slug) */
  s: string;
  /** quem pediu: o id do usuário no Chatwoot */
  u: number;
  /** uso único */
  n: string;
  /** vencimento (ms) */
  e: number;
}

const chaveDoEstado = (segredo: string): Buffer => createHash('sha256').update(`instagram-conexao-state:${segredo}`).digest();
const b64 = (b: Buffer): string => b.toString('base64url');

export function assinarEstado(o: { conta: number; unidade: string; usuario: number }, segredo: string, agora = Date.now()): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString('hex');
  const corpo: EstadoDaConexao = { c: o.conta, s: o.unidade, u: o.usuario, n: nonce, e: agora + ESTADO_VALE_MS };
  const p = b64(Buffer.from(JSON.stringify(corpo), 'utf8'));
  return { state: `${p}.${b64(createHmac('sha256', chaveDoEstado(segredo)).update(p).digest())}`, nonce };
}

/** O estado, se a assinatura confere, não venceu e tem a forma certa; senão `null` (nenhum motivo é dito a quem tentou). */
export function verificarEstado(state: unknown, segredo: string, agora = Date.now()): EstadoDaConexao | null {
  if (typeof state !== 'string' || state.length > 600) return null;
  const [p, a, resto] = state.split('.');
  if (!p || !a || resto !== undefined) return null;
  const esperado = createHmac('sha256', chaveDoEstado(segredo)).update(p).digest();
  let dado: Buffer;
  try {
    dado = Buffer.from(a, 'base64url');
  } catch {
    return null;
  }
  if (dado.length !== esperado.length || !timingSafeEqual(dado, esperado)) return null;
  try {
    const x = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Partial<EstadoDaConexao>;
    if (!Number.isInteger(x.c) || !Number.isInteger(x.u) || typeof x.s !== 'string' || typeof x.n !== 'string' || !/^[0-9a-f]{32}$/.test(x.n) || typeof x.e !== 'number') return null;
    if (x.e < agora || x.e > agora + ESTADO_VALE_MS + 60_000) return null;
    return { c: x.c as number, s: x.s, u: x.u as number, n: x.n, e: x.e };
  } catch {
    return null;
  }
}

/** A URL para onde a administradora é mandada (abre numa janela nova: o login do Instagram não roda dentro do iframe do CRM). `force_reauth` pede a senha de novo. */
export function urlDeAutorizacao(app: AppDoInstagram, state: string): string {
  const u = new URL('https://www.instagram.com/oauth/authorize');
  u.searchParams.set('client_id', app.appId);
  u.searchParams.set('redirect_uri', INSTAGRAM_REDIRECT_URI);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', INSTAGRAM_SCOPES.join(','));
  u.searchParams.set('state', state);
  u.searchParams.set('force_reauth', 'true');
  return u.toString();
}

// ── as chamadas à Meta ───────────────────────────────────────────────────────────────────────────

export type CodigoDeErroDaConexao = 'recusado' | 'meta_indisponivel' | 'sem_permissao_de_alcance' | 'resposta_invalida';
export type Resultado<T> = { ok: true; dados: T } | { ok: false; codigo: CodigoDeErroDaConexao };

const TIMEOUT_MS = 15_000;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

async function chamar(url: URL, init: RequestInit): Promise<{ status: number; corpo: Record<string, unknown> | null } | null> {
  try {
    const r = await globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const corpo = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: r.status, corpo: corpo && typeof corpo === 'object' ? corpo : null };
  } catch {
    return null;
  }
}
const falha = (r: { status: number } | null): CodigoDeErroDaConexao => (r === null || r.status >= 500 || r.status === 429 ? 'meta_indisponivel' : 'recusado');

/** Troca o `code` (uso único) pelo token CURTO. A Meta devolve `{ data: [{ access_token, user_id, permissions }] }` (ou, em versões antigas, o objeto solto). */
export async function trocarCodePeloTokenCurto(app: AppDoInstagram, code: string): Promise<Resultado<{ token: string; permissoes: string[] | null }>> {
  const corpo = new URLSearchParams({ client_id: app.appId, client_secret: app.appSecret, grant_type: 'authorization_code', redirect_uri: INSTAGRAM_REDIRECT_URI, code });
  const r = await chamar(new URL('https://api.instagram.com/oauth/access_token'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo });
  if (!r || r.status < 200 || r.status >= 300 || !r.corpo) return { ok: false, codigo: falha(r) };
  const primeiro = Array.isArray(r.corpo.data) ? (r.corpo.data[0] as Record<string, unknown> | undefined) : r.corpo;
  const token = primeiro && typeof primeiro.access_token === 'string' ? primeiro.access_token : null;
  if (!token) return { ok: false, codigo: 'resposta_invalida' };
  const p = primeiro?.permissions;
  const permissoes = Array.isArray(p) ? p.map(String) : typeof p === 'string' ? p.split(',').map((x) => x.trim()).filter(Boolean) : null;
  return { ok: true, dados: { token, permissoes } };
}

/** Troca o token curto pelo de 60 dias (`ig_exchange_token`). */
export async function trocarPeloTokenLongo(app: AppDoInstagram, tokenCurto: string): Promise<Resultado<{ token: string; expiraEmSegundos: number }>> {
  const u = new URL('https://graph.instagram.com/access_token');
  u.searchParams.set('grant_type', 'ig_exchange_token');
  u.searchParams.set('client_secret', app.appSecret);
  u.searchParams.set('access_token', tokenCurto);
  const r = await chamar(u, { method: 'GET' });
  if (!r || r.status < 200 || r.status >= 300 || !r.corpo) return { ok: false, codigo: falha(r) };
  const token = typeof r.corpo.access_token === 'string' ? r.corpo.access_token : null;
  const exp = num(r.corpo.expires_in);
  if (!token || exp === null || exp <= 0) return { ok: false, codigo: 'resposta_invalida' };
  return { ok: true, dados: { token, expiraEmSegundos: exp } };
}

/** Renova o token de 60 dias (só vale com 24 h ou mais de vida e ainda não vencido). */
export async function renovarToken(token: string): Promise<Resultado<{ token: string; expiraEmSegundos: number }>> {
  const u = new URL('https://graph.instagram.com/refresh_access_token');
  u.searchParams.set('grant_type', 'ig_refresh_token');
  u.searchParams.set('access_token', token);
  const r = await chamar(u, { method: 'GET' });
  if (!r || r.status < 200 || r.status >= 300 || !r.corpo) {
    // «recusado» (a conexão precisa ser ligada de novo) SÓ para erro de TOKEN: 190 (inválido/vencido/revogado), 102 (sessão) ou 401. Limite de uso (4, 17, 32, 613), erro passageiro (1, 2)
    // e o resto, mesmo com HTTP 400, são «tente depois»: uma passada durante um limite da Meta nunca pode derrubar a conexão.
    const erro = r?.corpo && typeof r.corpo.error === 'object' && r.corpo.error ? (r.corpo.error as Record<string, unknown>) : null;
    const codigo = erro ? Number(erro.code) : NaN;
    return { ok: false, codigo: r && (codigo === 190 || codigo === 102 || r.status === 401) ? 'recusado' : 'meta_indisponivel' };
  }
  const novo = typeof r.corpo.access_token === 'string' ? r.corpo.access_token : null;
  const exp = num(r.corpo.expires_in);
  if (!novo || exp === null || exp <= 0) return { ok: false, codigo: 'resposta_invalida' };
  return { ok: true, dados: { token: novo, expiraEmSegundos: exp } };
}

/** Quem é o dono do token: o `user_id` (id profissional do Instagram, o MESMO que o Chatwoot guarda em `instagram_id`; o `id` da Meta é outro) e o tipo da conta. */
export async function quemEDono(token: string): Promise<Resultado<{ userId: string; tipoDaConta: string | null }>> {
  const u = new URL(`https://graph.instagram.com/${process.env.META_GRAPH_VERSION || 'v23.0'}/me`);
  u.searchParams.set('fields', 'user_id,account_type');
  const r = await chamar(u, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
  if (!r || r.status < 200 || r.status >= 300 || !r.corpo) return { ok: false, codigo: falha(r) };
  const userId = r.corpo.user_id !== undefined && r.corpo.user_id !== null ? String(r.corpo.user_id) : null;
  if (!userId) return { ok: false, codigo: 'resposta_invalida' };
  return { ok: true, dados: { userId, tipoDaConta: typeof r.corpo.account_type === 'string' ? r.corpo.account_type : null } };
}

/** A permissão de alcance foi mesmo concedida? (`permissions` vem na troca do `code`; sem a lista não dá para afirmar, e a conexão segue: os insights dirão.) */
export const temPermissaoDeAlcance = (permissoes: string[] | null): boolean => permissoes === null || permissoes.includes('instagram_business_manage_insights');
