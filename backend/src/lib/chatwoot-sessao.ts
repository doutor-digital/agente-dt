/**
 * A SESSÃO do Chatwoot (o login da pessoa: cabeçalhos `X-CW-Token/Client/Uid`) e a CONTA pedida, conferidas no servidor.
 *
 * Mora aqui (e não mais dentro de `controllers/funil.controller.ts`) para quem PRECISA saber «quem é e de que conta» possa usar a mesma
 * conferência sem importar um controller de 2.000 linhas: o funil, a assistente, o Agente e a API `/api/v1` de métricas. O comportamento é
 * exatamente o que estava no controller (cache de 5 min do `/profile`, teto global de consultas, mesma resposta para «conta que não existe»
 * e «conta de que a pessoa não é membro»); o que mudou é só o endereço do código.
 */
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { contextoDoAmbiente, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { MENSAGEM_SEM_CONTA, contextoDaRequisicao, ctxEhDoAmbiente } from './conta-da-requisicao.js';
import { emailDoPerfil, papelNaConta, podeVerGestao } from './chatwoot-gestor.js';
import { nomeSeTemConta, type SessaoChatwoot } from './funil-chatwoot.js';

// Login do Chatwoot já conferido: hash da sessão → nome (5 min). Consequência aceita: quem sai do Chatwoot (ou é tirado da
// conta) ainda vê o funil por até 5 min nesta aba.
export type PerfilDoChatwoot = { id?: unknown; name?: unknown; email?: unknown; accounts?: unknown };
// O PERFIL da sessão (não «é membro da conta X»): o /profile é da pessoa, vale para todas as contas dela. A conta entra DEPOIS (`naConta`),
// a cada pedido, sobre o perfil guardado — assim «é da conta 1» nunca vale para a conta 2.
const sessoes = new Map<string, { perfil: PerfilDoChatwoot; ate: number }>();
const SESSAO_VALE_MS = 5 * 60_000;
// Teto GLOBAL de consultas ao /profile do Chatwoot (sessão ainda não conferida). Não é por ip: sem `trust proxy`, atrás do
// Traefik, o ip é o mesmo para todo mundo. Sessão já conferida (no cache) nunca esbarra nele.
const MAX_CONFERENCIAS_POR_MIN = 120;
let conferencias = { n: 0, desde: 0 };

export type QuemEsta = { nome: string; id: number | null; papel: string | null; email: string | null };
export type Conferencia = QuemEsta | 'invalida' | 'sem-conta' | 'indisponivel' | 'excesso';

/** Só para teste: esquece as sessões conferidas e zera o teto de consultas. */
export function _esquecerSessoesConferidas(): void {
  sessoes.clear();
  conferencias = { n: 0, desde: 0 };
}

/** O perfil do login no Chatwoot (independe da conta pedida), ou o motivo de não valer. */
async function perfilDaSessao(c: ContextoChatwoot, s: SessaoChatwoot): Promise<PerfilDoChatwoot | Exclude<Conferencia, QuemEsta | 'sem-conta'>> {
  const k = createHash('sha256').update(`${s.token}|${s.client}|${s.uid}`).digest('hex');
  const t = sessoes.get(k);
  if (t && t.ate > Date.now()) return t.perfil;
  if (Date.now() - conferencias.desde > 60_000) conferencias = { n: 0, desde: Date.now() };
  if (++conferencias.n > MAX_CONFERENCIAS_POR_MIN) return 'excesso';
  let r: globalThis.Response;
  try {
    r = await c.fetch(`${c.conta!.url}/api/v1/profile`, {
      headers: { 'access-token': s.token, client: s.client, uid: s.uid, 'token-type': 'Bearer', Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return 'indisponivel';
  }
  // só "o Chatwoot recusou o login" é sessão inválida; queda, timeout e 5xx não são culpa de quem está usando
  if (r.status === 401 || r.status === 403) return 'invalida';
  if (!r.ok) return 'indisponivel';
  const perfil = (await r.json().catch(() => null)) as PerfilDoChatwoot | null;
  if (!perfil || typeof perfil !== 'object') return 'indisponivel';
  if (sessoes.size > 500) sessoes.clear();
  sessoes.set(k, { perfil, ate: Date.now() + SESSAO_VALE_MS });
  return perfil;
}

/** O perfil visto desta conta: quem é, o papel DELA nesta conta; 'sem-conta' se a pessoa não é membro dela. */
function naConta(perfil: PerfilDoChatwoot, conta: number): QuemEsta | 'sem-conta' {
  const nome = nomeSeTemConta(perfil, conta);
  // login válido, mas de quem não é desta conta: não é sessão vencida ("entre de novo" nunca resolveria)
  if (!nome) return 'sem-conta';
  const id = Number(perfil.id);
  return { nome, id: Number.isInteger(id) && id > 0 ? id : null, papel: papelNaConta(perfil, conta), email: emailDoPerfil(perfil) };
}

/**
 * Confere a sessão (login do Chatwoot) E a conta pedida, NESTA ordem: primeiro a credencial, que não depende da conta; só depois a conta.
 * Conta que não existe e conta de que a pessoa não é membro dão a MESMA resposta (e sessão sem credencial válida dá a mesma resposta para
 * qualquer `conta`): ninguém descobre quais contas são clínicas sem uma credencial válida.
 */
export async function conferirSessao(req: Request, res: Response, sessao: SessaoChatwoot, statusInvalida: 401 | 403): Promise<{ ctx: ContextoChatwoot; quem: QuemEsta } | null> {
  const base = contextoDoAmbiente();
  const perfil = base ? await perfilDaSessao(base, sessao) : 'indisponivel';
  if (typeof perfil === 'string') {
    recusarSessao(res, perfil, statusInvalida);
    return null;
  }
  const alvo = contextoDaRequisicao(req);
  const quem = 'ctx' in alvo && alvo.ctx.conta ? naConta(perfil, alvo.ctx.conta.conta) : 'sem-conta';
  if (typeof quem === 'string' || !('ctx' in alvo)) {
    recusarSessao(res, 'sem-conta', statusInvalida);
    return null;
  }
  return { ctx: alvo.ctx, quem };
}

/**
 * Só a PESSOA (o perfil da sessão), sem conta pedida: para a tela que lista TODAS as contas dela (o seletor de clínica). Mesma conferência, o mesmo cache de 5 min
 * e o mesmo teto de consultas de `conferirSessao`; quem chama decide o que fazer com cada conta (a lista vem do perfil, nunca do pedido).
 */
export async function conferirPerfil(res: Response, sessao: SessaoChatwoot, statusInvalida: 401 | 403): Promise<PerfilDoChatwoot | null> {
  const base = contextoDoAmbiente();
  const perfil = base ? await perfilDaSessao(base, sessao) : 'indisponivel';
  if (typeof perfil === 'string') {
    recusarSessao(res, perfil, statusInvalida);
    return null;
  }
  return perfil;
}

/** A resposta para uma sessão que não passou. O funil recusa login inválido com 403; a assistente, com 401. */
export function recusarSessao(res: Response, r: Exclude<Conferencia, object>, statusInvalida: 401 | 403): void {
  if (r === 'invalida') res.status(statusInvalida).json({ error: 'entre no CRM de novo (sessão expirada)', sessao: 'invalida' });
  else if (r === 'sem-conta') res.status(403).json({ error: MENSAGEM_SEM_CONTA, sessao: 'sem-conta' });
  else if (r === 'excesso') res.status(429).json({ error: 'muitos acessos agora — tente em 1 minuto' });
  else res.status(502).json({ error: 'não consegui falar com o CRM agora' });
}

/**
 * A pessoa pode ver a GESTÃO desta conta (Marketing, Gestor, métricas)? Administrador da conta, ou e-mail em `CHATWOOT_GESTORES`.
 * A lista de e-mails é a de Parauapebas: noutra conta só vale o papel de administrador DELA.
 */
export function podeVerGestaoNaConta(ctx: ContextoChatwoot, quem: { papel?: string | null; email?: string | null }, e: NodeJS.ProcessEnv = process.env): boolean {
  return podeVerGestao(quem.papel, quem.email, ctxEhDoAmbiente(ctx, e) ? e.CHATWOOT_GESTORES : undefined);
}
