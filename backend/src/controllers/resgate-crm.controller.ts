/**
 * «Resgate de leads» no menu do CRM (Chatwoot «Doutor Digital Atende»). As regras do modelo estão em `lib/resgate-crm.ts`, a porta do banco RH em `lib/resgate-crm-rh.ts`, a página em
 * `lib/resgate-crm-pagina.ts` e a chave por unidade em `lib/resgate-crm-chave.ts`. Rotas (todas com `?conta=<id>` e o login do Chatwoot de quem usa):
 *   GET  /api/public/funil/resgate         a lista da unidade da conta, com o que já foi feito em cada lead
 *   POST /api/public/funil/resgate/acao    { k, resultado, observacao?, agendaEm?, retornoEm? }  — grava UMA linha `resgate_acao`
 *   POST /api/public/funil/resgate/lead    { nome, telefone?, g?, descricao? }                     — grava UMA linha `resgate_lead`
 *   GET  /funil/resgate                    a moldura da tela (não traz dado nenhum)
 *
 * SEGURANÇA
 *  - Login do Chatwoot da PRÓPRIA pessoa (X-CW-Token/Client/Uid), conferido no perfil; qualquer papel da conta (as atendentes) usa. Sem login = 401.
 *  - A UNIDADE sai da CONTA do login, no servidor: a conta → as unidades dela com a chave LIGADA → exatamente uma. O pedido não tem campo de unidade, e nome e telefone do lead vêm
 *    do que está gravado (a tela só diz QUAL lead), nunca do corpo. Mais de uma unidade ligada na conta = recusa (não chuto).
 *  - Chave desligada (padrão) = 404 «desligado» em tudo.
 *  - A tela NUNCA manda mensagem nem liga: só lê e acrescenta linhas em `pac_contato` (nada é apagado nem editado).
 *  - Nada de nome, telefone ou texto de paciente em log.
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { contaChatwootDoAmbiente, unidadesDaContaDoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade } from '../lib/chatwoot-unidades.js';
import { resgateLigadoNaUnidade } from '../lib/resgate-crm-chave.js';
import {
  ErroDeEntrada,
  autorDoCrm,
  hojeNoFuso,
  linhaDaAcao,
  linhaDoLead,
  lerPedidoDeAcao,
  lerPedidoDeLead,
  montarResgate,
  type LeadDaTela,
} from '../lib/resgate-crm.js';
import { GravacaoIncerta, LeituraIncompleta, rhDoResgate, type RhDoResgate } from '../lib/resgate-crm-rh.js';
import { paginaDoResgate } from '../lib/resgate-crm-pagina.js';
import { sessaoDaAtendente } from './funil.controller.js';
import { leituraComLogin } from './assistente.controller.js';
import { caixasDaUnidadeNoCrm, conferirCaixas, _esquecerCaixasDasPessoas } from '../lib/chatwoot-caixas-da-pessoa.js';

/** O mundo de fora (o RH), numa porta que o teste troca. */
export const portas: {
  rh: () => Promise<RhDoResgate | null>;
  /** as caixas que a PESSOA atende (GET /inboxes com o login dela; administrador vê todas) */
  caixasDaPessoa: (a: NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>) => Promise<number[]>;
} = { rh: () => rhDoResgate(), caixasDaPessoa: (a) => leituraComLogin(a.c, a.sessao).caixas() };

const VALE_MS = 10_000;
const leituras = new Map<string, { ate: number; v: Promise<Leitura> }>();
const unidadesDoCaixa = new Map<string, { ate: number; v: string | null }>();
const UNIDADE_VALE_MS = 10 * 60_000;
export function _esquecerResgate(): void {
  leituras.clear();
  unidadesDoCaixa.clear();
  escritas.clear();
  _esquecerCaixasDasPessoas();
}

/** Teto de gravações por pessoa (um clique a cada 2 s é muito mais do que a rotina de ligação precisa). */
const escritas = new Map<string, number[]>();
const TETO_POR_MINUTO = 30;
function passouDoTeto(quem: string, agora = Date.now()): boolean {
  const l = (escritas.get(quem) ?? []).filter((t) => agora - t < 60_000);
  if (l.length >= TETO_POR_MINUTO) {
    escritas.set(quem, l);
    return true;
  }
  l.push(agora);
  escritas.set(quem, l);
  if (escritas.size > 500) for (const [k, v] of escritas) if (!v.some((t) => agora - t < 60_000)) escritas.delete(k);
  return false;
}

interface Leitura {
  leads: LeadDaTela[];
  meta: { titulo: string; meta_dia: number };
}

interface Ctx {
  a: NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>;
  slug: string;
  unidade: string;
  rh: RhDoResgate;
}

function nomeDaUnidade(slug: string): string {
  const d = configDaUnidade(slug)?.dadosModelos;
  return (d?.cidade || d?.nome || slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')).trim().slice(0, 80);
}

/** Confere TUDO antes de qualquer dado e responde sozinho quando algo falha (devolve null). */
async function abrir(req: Request, res: Response, soAcesso = false): Promise<Ctx | null> {
  res.set('Cache-Control', 'private, no-store');
  const a = await sessaoDaAtendente(req, res);
  if (!a) return null;
  const conta = a.c.conta?.conta;
  const ligadas = typeof conta === 'number' ? unidadesDaContaDoChatwoot(conta).filter((s) => resgateLigadoNaUnidade(s)) : [];
  if (!ligadas.length) {
    res.status(404).json({ error: 'desligado', ligado: false });
    return null;
  }
  if (ligadas.length > 1) {
    logger.warn({ conta, unidades: ligadas.length }, 'resgate-crm: a conta tem mais de uma unidade com a tela ligada — recusado (a unidade seria um palpite)');
    res.status(409).json({ error: 'esta conta tem mais de uma unidade com o Resgate ligado: peça à Doutor Digital para acertar' });
    return null;
  }
  const slug = ligadas[0]!;
  if (typeof a.id !== 'number' || !Number.isInteger(a.id) || a.id <= 0) {
    res.status(401).json({ error: 'não consegui saber quem é você: entre no CRM de novo' });
    return null;
  }
  // A CONTA não basta: a pessoa tem que atender uma caixa DESTA unidade (o login de treinamento, agente só da caixa de vídeos, lia os 829 pacientes). Mesma regra de `atendenteDaUnidade`; falha FECHADA
  const caixas = await conferirCaixas(`${conta}:${a.id}`, () => portas.caixasDaPessoa(a), caixasDaUnidadeNoCrm(slug));
  if (caixas === 'falha') {
    res.status(502).json({ error: 'não consegui conferir as suas caixas no CRM agora — tente de novo em instantes' });
    return null;
  }
  if (caixas === 'nao-atende') {
    res.status(403).json({ error: 'Seu usuário ainda não tem acesso ao Resgate desta clínica. Fale com o suporte da Doutor Digital.', semPermissao: true });
    return null;
  }
  // só quer saber se a pessoa PODE abrir (o atalho do celular): passou por tudo que decide acesso, e nada do RH é lido
  if (soAcesso) return { a, slug, unidade: '', rh: null as unknown as RhDoResgate };
  const rh = await portas.rh().catch(() => null);
  if (!rh) {
    res.status(503).json({ error: 'o histórico do resgate (RH) está indisponível agora — tente de novo em instantes' });
    return null;
  }
  let unidade: string | null;
  try {
    const g = unidadesDoCaixa.get(slug);
    if (g && g.ate > Date.now()) unidade = g.v;
    else {
      unidade = await rh.unidadeDoCaixa(slug);
      // só guarda o que achou: a falta de cadastro pode ser corrigida em minutos e não deve ficar 10 min recusando
      if (unidade) unidadesDoCaixa.set(slug, { ate: Date.now() + UNIDADE_VALE_MS, v: unidade });
    }
  } catch (e) {
    logger.warn({ err: String(e).slice(0, 200), slug }, 'resgate-crm: não consegui ler o cadastro do Caixa');
    res.status(502).json({ error: 'não consegui falar com o RH agora — tente de novo em instantes' });
    return null;
  }
  if (!unidade) {
    res.status(404).json({ error: 'esta unidade não está cadastrada no Caixa: o Resgate não tem onde ler' });
    return null;
  }
  return { a, slug, unidade, rh };
}

function lerDaUnidade(c: Ctx, fresca: boolean): Promise<Leitura> {
  const g = leituras.get(c.unidade);
  if (!fresca && g && g.ate > Date.now()) return g.v;
  const v = c.rh.ler(c.unidade).then((linhas) => {
    const m = montarResgate(linhas);
    return { leads: m.leads, meta: m.meta };
  });
  const entrada = { ate: Date.now() + VALE_MS, v };
  leituras.set(c.unidade, entrada);
  // falha NÃO fica guardada
  v.catch(() => {
    if (leituras.get(c.unidade)?.v === v) leituras.delete(c.unidade);
  });
  return v;
}

function falhou(res: Response, e: unknown, oQue: string): void {
  if (e instanceof ErroDeEntrada) {
    res.status(400).json({ error: e.message });
    return;
  }
  if (e instanceof GravacaoIncerta) {
    logger.warn({ err: e.message.slice(0, 200) }, `resgate-crm: ${oQue} sem resposta certa`);
    res.status(502).json({ error: 'não sei se salvou (o RH não respondeu direito). Recarregue a lista e confira antes de registrar de novo.', incerto: true });
    return;
  }
  const incompleta = e instanceof LeituraIncompleta;
  logger.warn({ err: String(e).slice(0, 300) }, `resgate-crm: ${oQue} falhou`);
  res.status(502).json({ error: incompleta ? 'a lista veio incompleta do RH: não mostro pela metade. Tente de novo em instantes.' : 'não consegui falar com o RH agora — tente de novo em instantes' });
}

/** Retornar hoje = quem tem retorno marcado até hoje; agendados hoje = ações «agendou» gravadas hoje (dia da clínica). */
function contadores(leads: LeadDaTela[], hoje: string): { agendadosHoje: number; retornarHoje: number } {
  const dia = (iso: string): string => hojeNoFuso(new Date(iso));
  let agendadosHoje = 0;
  let retornarHoje = 0;
  for (const l of leads) {
    if (l.s.ag && l.g !== 'CONF' && !Number.isNaN(Date.parse(l.s.ag.criado_em)) && dia(l.s.ag.criado_em) === hoje) agendadosHoje++;
    if (l.s.st === 'ret' && l.s.ret && l.s.ret.slice(0, 10) <= hoje) retornarHoje++;
  }
  return { agendadosHoje, retornarHoje };
}

/** «Posso abrir o Resgate?» — a MESMA conferência da lista (login, conta, chave da unidade, caixas da pessoa), sem ler nada do RH nem devolver paciente. 200 {ok:true} ou o mesmo 401/403/404/409/502 da lista; o menu esconde o atalho no 403. */
export async function resgateAcessoHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res, true);
  if (!c) return;
  res.json({ ok: true });
}

export async function resgateLerHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  try {
    const l = await lerDaUnidade(c, false);
    const hoje = hojeNoFuso();
    res.json({ ligado: true, unidade: nomeDaUnidade(c.slug), eu: c.a.nome, hoje, meta: l.meta, ...contadores(l.leads, hoje), leads: l.leads, lidoEm: new Date().toISOString() });
  } catch (e) {
    falhou(res, e, 'leitura');
  }
}

async function gravar(req: Request, res: Response, fazer: (c: Ctx, autor: string) => Promise<{ linha: Parameters<RhDoResgate['gravar']>[0] } | { recusa: string; status: number }>): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  const autor = autorDoCrm(c.a.nome);
  try {
    const r = await fazer(c, autor);
    if ('recusa' in r) {
      res.status(r.status).json({ error: r.recusa });
      return;
    }
    // o teto conta só o que está VÁLIDO e vai ao RH (pedido ruim ou RH fora do ar não gastam a cota da atendente)
    if (passouDoTeto(`${c.a.c.conta?.conta ?? 0}|${c.a.id ?? autor}`)) {
      res.status(429).json({ error: 'muitos registros seguidos — espere um instante' });
      return;
    }
    const resultado = await c.rh.gravar(r.linha);
    leituras.delete(c.unidade); // a próxima leitura já traz o que foi gravado
    logger.info({ slug: c.slug, tipo: r.linha.tipo, resultado: r.linha.resultado ?? null, jaGravado: resultado === 'ja-gravado' }, 'resgate-crm: registro');
    res.json({ ok: true, jaGravado: resultado === 'ja-gravado' });
  } catch (e) {
    falhou(res, e, 'gravação');
  }
}

export function resgateAcaoHandler(req: Request, res: Response): Promise<void> {
  return gravar(req, res, async (c, autor) => {
    const p = lerPedidoDeAcao(req.body);
    // o lead é o que está GRAVADO: nome e telefone nunca vêm do corpo, e um `k` inventado não grava nada. Acha primeiro na leitura guardada (≤10 s: não relê o histórico a cada clique);
    // só se não achar lê de novo (lead recém-cadastrado)
    let l = (await lerDaUnidade(c, false)).leads.find((x) => x.k === p.k);
    if (!l) l = (await lerDaUnidade(c, true)).leads.find((x) => x.k === p.k);
    if (!l) return { recusa: 'esse paciente não está na lista da sua unidade: recarregue a página', status: 404 };
    return { linha: linhaDaAcao(c.unidade, l, p, autor) };
  });
}

export function resgateLeadHandler(req: Request, res: Response): Promise<void> {
  return gravar(req, res, async (c, autor) => ({ linha: linhaDoLead(c.unidade, lerPedidoDeLead(req.body), autor) }));
}

/** A moldura da tela. Fora do CRM (sem sessão) ela fica no aviso «abra pelo menu»; quem manda no dado são as rotas acima. */
export function paginaResgateHandler(_req: Request, res: Response): void {
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">CRM não configurado.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDoResgate(new URL(conta.url).origin));
}
