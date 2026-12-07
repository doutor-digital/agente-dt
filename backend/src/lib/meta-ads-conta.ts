/**
 * Qual conta de anúncios (Meta) uma unidade usa — e como a gestão a escolhe pela própria tela, sem mexer no .env (pedido do João, 02/12/2026: «plug and play»).
 *
 * Ordem de resolução (a mesma para a tela «Métricas», «Marketing» e «Gestor»):
 *   1. a tabela `unit_meta_ads_conta` (a gestão escolheu pela tela);
 *   2. `META_ADS_CONTA_<SUF>` do ambiente (o jeito antigo: só Parauapebas tem);
 *   3. nada → a tela mostra «Escolher a conta de anúncio desta clínica».
 * O TOKEN não muda: `META_ADS_TOKEN_<SUF>` do ambiente ou `units.meta_access_token`. Sem token não há o que listar nem ler: «a Doutor Digital precisa conectar».
 *
 * A lista de contas oferecidas vem do próprio token da unidade (`GET me/adaccounts`) e SÓ ela vale na hora de gravar: a gestão não consegue gravar um id
 * que o token da unidade não enxerga (não aceita id arbitrário). O token vai no cabeçalho Authorization (nunca na URL) e nunca é devolvido nem logado.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { credenciaisDeAnuncio, sufixoDaUnidade } from './chatwoot-gestor.js';
import { unidadesConfiguradas } from './chatwoot-unidades.js';

const GRAPH = `${process.env.META_GRAPH_URL || 'https://graph.facebook.com'}/${process.env.META_GRAPH_VERSION || 'v23.0'}`;
const MAX_PAGINAS = 5;
const MAX_CONTAS = 500;
/** Só dígitos, 5 a 25 (o id de conta de anúncios da Meta; o prefixo `act_` é tirado). */
export const ehIdDeConta = (v: unknown): v is string => typeof v === 'string' && /^\d{5,25}$/.test(v);
export const semPrefixo = (v: string): string => v.trim().replace(/^act_/i, '');

export type OrigemDaConta = 'tabela' | 'ambiente';
export type CredencialDeAnuncio = { token: string; conta: string; origem: OrigemDaConta } | { falta: string[]; estado: 'sem_token' | 'escolher' };

/**
 * PURA. A credencial de uma unidade: a conta da tabela vale mais que a do ambiente. `falta` + `estado`: `sem_token` (a Doutor Digital precisa conectar)
 * ou `escolher` (tem token, falta a conta: a gestão escolhe pela tela).
 */
export function resolverCredencialDeAnuncio(
  slug: string,
  env: Record<string, string | undefined>,
  tokenDaUnidade: string | null,
  contaDaTabela: string | null,
): CredencialDeAnuncio {
  const suf = sufixoDaUnidade(slug);
  const vinculo = contaDaTabela && ehIdDeConta(semPrefixo(contaDaTabela)) ? semPrefixo(contaDaTabela) : null;
  const r = credenciaisDeAnuncio(slug, vinculo ? { ...env, [`META_ADS_CONTA_${suf}`]: vinculo } : env, tokenDaUnidade);
  if ('token' in r) return { token: r.token, conta: r.conta, origem: vinculo ? 'tabela' : 'ambiente' };
  const semToken = r.falta.includes(`META_ADS_TOKEN_${suf}`);
  return { falta: r.falta, estado: semToken ? 'sem_token' : 'escolher' };
}

/**
 * Esta conta de anúncios já está ligada a OUTRA unidade? (a escolhida pela tela, na tabela, ou a do ambiente `META_ADS_CONTA_<SUF>` de outra unidade configurada.)
 * Uma conta de anúncios é de uma clínica só: ligar a mesma a duas faria uma ver o gasto da outra e dobraria o total.
 */
export async function contaJaLigadaAOutra(unitId: string, slug: string, conta: string, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const outroDaTabela = await prisma.unitMetaAdsConta.findFirst({ where: { adAccountId: conta, unitId: { not: unitId } }, select: { unitId: true } });
  if (outroDaTabela) return true;
  for (const c of unidadesConfiguradas()) {
    if (c.slug === slug || semPrefixo(env[`META_ADS_CONTA_${sufixoDaUnidade(c.slug)}`] ?? '') !== conta) continue;
    // a tabela vale mais que o ambiente: se a outra unidade já escolheu pela tela (outra conta), a do ambiente dela não está mais em uso e não bloqueia
    const trocou = await prisma.unitMetaAdsConta.findFirst({ where: { unit: { slug: c.slug } }, select: { unitId: true } });
    if (!trocou) return true;
  }
  return false;
}

/** O token de anúncios da unidade: o do ambiente (`META_ADS_TOKEN_<SUF>`) ou o do banco (`units.meta_access_token`); `null` = não há. */
export function tokenDeAnuncioDaUnidadeEnv(slug: string, env: Record<string, string | undefined>, tokenDaUnidade: string | null): string | null {
  return (env[`META_ADS_TOKEN_${sufixoDaUnidade(slug)}`] ?? '').trim() || (tokenDaUnidade ?? '').trim() || null;
}

/** «Nome <e-mail>» (como fica gravado) → só o nome, que é o que a tela e a API mostram. */
export const nomeDeQuemEscolheu = (guardado: string): string => guardado.replace(/\s*<[^>]*>\s*$/, '').trim() || 'gestão';

/** A conta escolhida na tabela para cada unidade (por id da unidade). Falha de banco = ninguém escolheu ainda (a leitura nunca derruba a tela). */
export async function vinculosDasUnidades(unitIds: string[]): Promise<Map<string, { adAccountId: string; nome: string | null; moeda: string | null; escolhidoPor: string; escolhidoEm: Date }>> {
  if (!unitIds.length) return new Map();
  try {
    const l = await prisma.unitMetaAdsConta.findMany({ where: { unitId: { in: unitIds } }, select: { unitId: true, adAccountId: true, nome: true, moeda: true, escolhidoPor: true, escolhidoEm: true } });
    return new Map(l.map((x) => [x.unitId, x]));
  } catch (err) {
    logger.warn({ err: String(err) }, 'meta-ads-conta: não consegui ler a conta escolhida (tabela)');
    return new Map();
  }
}

/**
 * A credencial de anúncios de uma unidade PELO SLUG, lendo o token e a conta escolhida do banco: é o que as telas «Marketing» e «Gestor» usam
 * (no lugar de `credenciaisDeAnuncio(slug, process.env, token)`), para a conta escolhida na tela «Métricas» valer nelas também.
 * Mesma forma de resposta de `credenciaisDeAnuncio`: `{ token, conta }` ou `{ falta }`.
 */
export async function credencialDeAnuncioDaUnidade(slug: string, env: Record<string, string | undefined> = process.env): Promise<{ token: string; conta: string } | { falta: string[] }> {
  const u = await prisma.unit.findUnique({ where: { slug }, select: { metaAccessToken: true, metaAdsConta: { select: { adAccountId: true } } } }).catch(() => null);
  const r = resolverCredencialDeAnuncio(slug, env, u?.metaAccessToken?.trim() || null, u?.metaAdsConta?.adAccountId ?? null);
  return 'token' in r ? { token: r.token, conta: r.conta } : { falta: r.falta };
}

// ── as contas que o token enxerga ────────────────────────────────────────────────────────────────

/** `account_status` da Meta → frase de gente e se dá para ler anúncios. */
const STATUS_DA_CONTA: Record<number, { rotulo: string; ativa: boolean }> = {
  1: { rotulo: 'ativa', ativa: true },
  2: { rotulo: 'desativada', ativa: false },
  3: { rotulo: 'com pagamento pendente', ativa: false },
  7: { rotulo: 'em análise de risco', ativa: false },
  8: { rotulo: 'aguardando liquidação', ativa: false },
  9: { rotulo: 'em período de carência', ativa: false },
  100: { rotulo: 'em fechamento', ativa: false },
  101: { rotulo: 'fechada', ativa: false },
  201: { rotulo: 'ativa', ativa: true },
  202: { rotulo: 'fechada', ativa: false },
};
export const statusDaConta = (n: unknown): { rotulo: string; ativa: boolean } => STATUS_DA_CONTA[Number(n)] ?? { rotulo: 'situação desconhecida', ativa: false };

export interface ContaOferecida {
  id: string;
  nome: string;
  moeda: string | null;
  situacao: string;
  ativa: boolean;
}
export type ListaDeContas = { ok: true; contas: ContaOferecida[]; parcial: boolean } | { ok: false; motivo: string; codigo: 'token' | 'meta' };

type Buscar = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** As contas de anúncios que o TOKEN da unidade enxerga (nome, moeda, situação). É a lista de onde a gestão escolhe e a única que vale para gravar. */
export async function contasDoToken(token: string, buscar: Buscar = fetch as unknown as Buscar): Promise<ListaDeContas> {
  const contas: ContaOferecida[] = [];
  let cortada = false;
  let url: string | null = `${GRAPH}/me/adaccounts?${new URLSearchParams({ fields: 'account_id,name,currency,account_status', limit: '100' })}`;
  try {
    for (let p = 0; p < MAX_PAGINAS && url; p++) {
      const r = await buscar(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const j = (await r.json().catch(() => null)) as { data?: unknown; paging?: { next?: unknown } } | null;
      if (!r.ok) {
        logger.warn({ status: r.status }, 'meta-ads-conta: a Meta recusou a lista de contas do token');
        return r.status === 401 || r.status === 403 || r.status === 400 ? { ok: false, motivo: 'a Meta recusou o token desta clínica (venceu ou perdeu o acesso)', codigo: 'token' } : { ok: false, motivo: 'a Meta não respondeu direito agora', codigo: 'meta' };
      }
      for (const x of Array.isArray(j?.data) ? (j!.data as Array<Record<string, unknown>>) : []) {
        const id = semPrefixo(String(x.account_id ?? x.id ?? ''));
        if (!ehIdDeConta(id) || contas.length >= MAX_CONTAS) continue;
        const s = statusDaConta(x.account_status);
        contas.push({ id, nome: String(x.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Conta sem nome', moeda: typeof x.currency === 'string' && /^[A-Z]{3}$/.test(x.currency) ? x.currency : null, situacao: s.rotulo, ativa: s.ativa });
      }
      const prox = typeof j?.paging?.next === 'string' ? j.paging.next : null;
      url = prox && prox.startsWith(`${new URL(GRAPH).origin}/`) ? prox : null;
      // a Meta disse que há mais e não dá para seguir (link de outro host): a lista está cortada, e quem decide pela lista precisa saber
      if (prox && !url) cortada = true;
    }
  } catch (err) {
    logger.warn({ err: String(err).replace(token, '***') }, 'meta-ads-conta: falha ao listar as contas do token');
    return { ok: false, motivo: 'não consegui falar com a Meta agora', codigo: 'meta' };
  }
  // ativas primeiro, depois por nome
  contas.sort((a, b) => Number(b.ativa) - Number(a.ativa) || a.nome.localeCompare(b.nome, 'pt-BR'));
  return { ok: true, contas, parcial: !!url || cortada };
}

/**
 * Um token que enxerga MUITAS contas de anúncios (token de agência, ou um só token dividido entre clínicas) não serve para a gestão escolher sozinha: a lista traria
 * as contas de OUTRAS clínicas e a escolha mostraria o gasto delas. Medido em produção (02/12/2026): 17 unidades, 17 tokens, cada um enxerga de 0 a 3 contas.
 * Acima disto a lista não é oferecida nem a escolha é aceita — a Doutor Digital liga a conta da clínica.
 */
export const MAX_CONTAS_PARA_ESCOLHER = 10;
export const acessoAmplo = (l: { contas: readonly unknown[]; parcial: boolean }): boolean => l.parcial || l.contas.length > MAX_CONTAS_PARA_ESCOLHER;
export const MOTIVO_ACESSO_AMPLO = 'o acesso desta clínica enxerga contas de anúncio demais (parece um acesso compartilhado): a Doutor Digital liga a conta certa da clínica';

export type ResultadoDaEscolha = { ok: true; conta: ContaOferecida } | { ok: false; status: 400 | 404 | 409 | 502; motivo: string };

/**
 * Valida a escolha: o id tem de estar na lista que o token da unidade enxerga (recusa id arbitrário). Não grava; quem chama grava depois.
 * `lista` é injetável para teste; em produção é `contasDoToken`.
 */
export async function validarEscolha(idPedido: unknown, token: string, lista: (t: string) => Promise<ListaDeContas> = contasDoToken): Promise<ResultadoDaEscolha> {
  const id = typeof idPedido === 'string' ? semPrefixo(idPedido) : '';
  if (!ehIdDeConta(id)) return { ok: false, status: 400, motivo: 'conta de anúncios inválida' };
  const l = await lista(token);
  if (!l.ok) return { ok: false, status: 502, motivo: l.motivo };
  if (acessoAmplo(l)) return { ok: false, status: 409, motivo: MOTIVO_ACESSO_AMPLO };
  const achou = l.contas.find((c) => c.id === id);
  if (!achou) return { ok: false, status: 404, motivo: 'esta conta de anúncios não está entre as que o acesso desta clínica enxerga' };
  return { ok: true, conta: achou };
}
