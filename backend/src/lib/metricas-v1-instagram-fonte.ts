/**
 * A fonte `instagram` de uma unidade para `/api/v1/fontes` e para as respostas de `/api/v1/instagram/*`: sem falar com a Meta (só a credencial, que fica
 * 10 min na memória, a foto diária mais recente e o último desfecho já conhecido dos insights).
 */
import { createHash } from 'node:crypto';
import { prisma } from './prisma.js';
import { contaDaUnidade, unidadesConfiguradas } from './chatwoot-unidades.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { credencialDoInstagram, type CredencialInstagram } from './instagram-credencial.js';
import { invalidarConexaoPropria, lerConexaoPropria } from './instagram-conexao.js';
import { ultimoDesfechoDosInsights } from './instagram-graph.js';
import { fonteDoInstagram, type CodigoDoInstagram } from './metricas-v1-instagram.js';
import type { FonteDeUnidade } from './metricas-v1.js';

/** O número da conta do CRM da unidade (Parauapebas = a do ambiente). `null` = a unidade não tem conta no CRM. */
export function contaDoCrmDaUnidade(slug: string, e: NodeJS.ProcessEnv = process.env): number | null {
  const c = contaDaUnidade(slug);
  if (c === undefined) return null;
  if (c !== null) return c;
  return contaChatwootDoAmbiente(e)?.conta ?? null;
}

/**
 * O Instagram do CRM é da CONTA, não da unidade: se a conta atende mais de uma unidade ATIVA, não há como saber de quem é (cada uma veria os números da
 * outra, e o worker gravaria a mesma foto nas duas). Nesse caso nenhuma recebe a credencial. Conta com uma unidade só nem consulta o banco.
 */
export async function contaTemVariasUnidadesAtivas(conta: number, e: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const slugs = unidadesConfiguradas().map((c) => c.slug).filter((s) => contaDoCrmDaUnidade(s, e) === conta);
  if (slugs.length < 2) return false;
  return (await prisma.unit.count({ where: { slug: { in: slugs }, isActive: true } })) > 1;
}

export interface SituacaoDoInstagram {
  conta: number | null;
  /** a unidade, quando quem chamou a informou (a conexão própria é por unidade) */
  unitId?: string;
  credencial: CredencialInstagram;
  /** o rótulo do cache da Meta desta conta e desta origem de token (a troca de token troca a chave) */
  chaveDoCache: string;
}

/**
 * A credencial do Instagram da unidade. A conexão PRÓPRIA (feita na tela Métricas, com a permissão de alcance: `instagram_conexao`) vem primeiro: é por unidade, então
 * a regra de «conta com várias unidades» não a alcança. Sem ela (ou vencida), vale a da caixa do CRM.
 */
export async function situacaoDoInstagram(slug: string, e: NodeJS.ProcessEnv = process.env, unitId?: string): Promise<SituacaoDoInstagram> {
  const conta = contaDoCrmDaUnidade(slug, e);
  const propria = unitId ? await lerConexaoPropria(unitId) : null;
  if (propria?.ok) {
    const digital = createHash('sha256').update(propria.token).digest('hex').slice(0, 8);
    return { conta, unitId, credencial: { ok: true, token: propria.token, instagramId: propria.instagramId, expiraEm: propria.expiraEm, origem: 'proprio' }, chaveDoCache: `ig:${unitId}:proprio:${digital}` };
  }
  if (conta === null) return { conta, credencial: { ok: false, codigo: 'falta_credencial' }, chaveDoCache: '' };
  if (await contaTemVariasUnidadesAtivas(conta, e)) return { conta, credencial: { ok: false, codigo: 'conta_com_varias_unidades' }, chaveDoCache: '' };
  const credencial = await credencialDoInstagram(conta);
  // a impressão curta do token (nunca o token) entra na chave: reconectar o Instagram (outro token, ou o mesmo com a permissão nova) começa o cache do zero
  const digital = credencial.ok ? createHash('sha256').update(credencial.token).digest('hex').slice(0, 8) : 'sem';
  return { conta, credencial, chaveDoCache: `ig:${conta}:${credencial.ok ? credencial.origem : 'sem'}:${digital}` };
}

/**
 * A Meta recusou (190) o token da conexão PRÓPRIA no uso? Marca «reconectar» e devolve `true`: quem chamou lê a situação de novo e cai no token do CRM (a tela passa a pedir
 * a religação). Para token do CRM, ou outro erro, não faz nada e devolve `false`.
 */
export async function reagirAoTokenRecusado(s: SituacaoDoInstagram, codigoDaMeta: string): Promise<boolean> {
  if (codigoDaMeta !== 'token_invalido' || !s.credencial.ok || s.credencial.origem !== 'proprio' || !s.unitId) return false;
  return invalidarConexaoPropria(s.unitId, s.credencial.token);
}

/** O código da fonte só pelo que já se sabe, sem consultar a Meta. `null` = tudo certo. */
export function codigoSemConsultar(s: SituacaoDoInstagram): CodigoDoInstagram | null {
  if (!s.credencial.ok) return s.credencial.codigo;
  const conhecido = ultimoDesfechoDosInsights(s.chaveDoCache);
  // o token da caixa do CRM NUNCA tem a permissão de alcance: sem resultado conhecido (cache vazio, a cada deploy e a cada 10 min) vale o que se sabe, não «ok».
  // Só um resultado de insights que deu certo desmente isso.
  if (s.credencial.origem === 'crm') return conhecido === 'ok' ? null : 'instagram_sem_permissao_insights';
  return conhecido === 'sem_permissao' ? 'instagram_sem_permissao_insights' : null;
}

export async function fonteInstagramDaUnidade(u: { id: string; slug: string }): Promise<FonteDeUnidade> {
  try {
    const s = await situacaoDoInstagram(u.slug, process.env, u.id);
    const ultima = s.credencial.ok ? await prisma.instagramFotoDiaria.findFirst({ where: { unitId: u.id }, orderBy: { date: 'desc' }, select: { coletadoEm: true } }) : null;
    return { ...fonteDoInstagram(codigoSemConsultar(s), ultima?.coletadoEm ?? null), naApi: true };
  } catch {
    // uma fonte secundária nunca derruba o /v1/fontes inteiro (ex.: a tabela da foto diária ainda sem migrar)
    return { ...fonteDoInstagram('crm_indisponivel', null), naApi: true };
  }
}
