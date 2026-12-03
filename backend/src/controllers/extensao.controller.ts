/**
 * Rotas da extensão «Doutor Digital no WhatsApp Web» (03/12/2026): o painel lateral que mostra, ao lado da conversa aberta, o cartão do paciente
 * e deixa pausar/religar a IA. Piloto: Parauapebas (CRM novo = Chatwoot + Kapso). Unidade do Kommo ainda não tem cartão aqui (recusa com 409).
 *
 * REGRA DA CASA (risco de banimento do número): a extensão NUNCA envia, clica ou digita no WhatsApp e NUNCA lê o texto das mensagens nem a lista
 * de conversas; só diz qual conversa está aberta (telefone ou nome do cabeçalho) e fala com ESTE servidor. Aqui também não há rota que envie mensagem.
 *
 *   POST   /api/extensao/login     { email, senha, unidade }  → { token, expiraEm, ... }   (login do CRM da clínica, ou do painel)
 *   POST   /api/extensao/logout                              → revoga o token usado
 *   GET    /api/extensao/eu                                  → quem sou e de que unidade
 *   POST   /api/extensao/conversa  { telefone? | nome? | conversa? } → o cartão (lê; não escreve)
 *   POST   /api/extensao/saude     { motivo }                → a extensão avisa que NÃO achou o cabeçalho da conversa (o WhatsApp Web mudou?); só vai para o log
 *   POST   /api/extensao/pausa     { conversa }              → pausa a IA nesta conversa (a MESMA etiqueta `ia-pausada` do CRM)
 *   DELETE /api/extensao/pausa     { conversa }              → religa
 *   GET    /api/extensao/tokens, DELETE /api/extensao/tokens/:id, POST /api/extensao/revogar { email }   (administração, sessão do painel)
 *
 * Segurança: token próprio (só o hash no banco, 7 dias, revogável) preso a UMA unidade; toda escrita passa por `conversaDaUnidade` (conversa de
 * outra clínica = 404); limite por token e por IP+e-mail no login; Origin que não seja o da extensão é recusado; a chave `extensao-whatsapp` da
 * unidade (nasce desligada) manda em tudo, e desligar a chave derruba as sessões na hora. Nada de nome/telefone de paciente no log.
 */
import type { NextFunction, Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { login as loginDoPainel } from '../services/auth.service.js';
import { contextoDoAmbiente, contextoDaUnidade, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade, unidadesConfiguradas } from '../lib/chatwoot-unidades.js';
import { contaDividida } from '../lib/extensao-conta.js';
import { nomeSeTemConta } from '../lib/funil-chatwoot.js';
import { emailDoPerfil } from '../lib/chatwoot-gestor.js';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { emPausa } from '../lib/pausa-unidade.js';
import { portaDaPausaDoChatwoot, pausar, reativar, type AutorDaPausa, type PortaDaPausa } from '../lib/chatwoot-pausa.js';
import { franquiaDoTelefone, type FranquiaDoPainel } from '../lib/extensao-franquia.js';
import { origemDaExtensaoPermitida } from '../lib/extensao-origem.js';
import { criarLimite } from '../lib/extensao-limite.js';
import { ipDoCliente } from '../lib/limite-taxa.js';
import {
  armazemDeSinaisDoBanco,
  jaMandadoPeloCrmDoBanco,
  cliqueGuardadoDoKapso,
  configDoSinal,
  ehTipoDeSinal,
  estadoDoCapiWhatsapp,
  mensagemDoSinal,
  registrarSinal,
  sinaisDaConversa,
  tokenDaMetaDaUnidade,
  type DepsDoSinal,
  type ResultadoDoSinal,
  type SinaisDaConversa,
  type TipoDeSinal,
} from '../lib/capi-whatsapp.js';
import { CAIXAS_CAPI, chatDoCapi, configDaUnidade as configDaUnidadeDoCapi, estadoDoCapi, metaDaGraph } from '../lib/chatwoot-capi.js';
import { armazemDoBanco, emitirToken, tokenDoCabecalho, validarToken, type ArmazemDeTokens, type QuemEntrou } from '../lib/extensao-token.js';
import {
  acharPorNome,
  acharPorTelefone,
  conversaDaUnidade,
  estadoDaIaNaConversa,
  montarCartao,
  nomeDaExtensao,
  portaDoChatwootDaExtensao,
  telefoneDaExtensao,
  type Caixas,
  type PortaDoCrm,
} from '../lib/extensao-conversa.js';

export const ID_EXTENSAO = 'extensao-whatsapp';
export const estadoDaExtensao = (slug: string): Estado => estadoDaAutomacao(slug, ID_EXTENSAO, process.env.EXTENSAO_WHATSAPP_SLUGS);

/** O que o login do Chatwoot devolve da pessoa (`data` do sign_in). */
export type PerfilDoLogin = { id?: unknown; name?: unknown; email?: unknown; accounts?: unknown };

export interface DepsDaExtensao {
  armazem: ArmazemDeTokens;
  agora: () => Date;
  unidadePorSlug: (slug: string) => Promise<Unit | null>;
  unidadePorId: (id: string) => Promise<Unit | null>;
  /** o Chatwoot DA CONTA da unidade; null = unidade sem CRM novo */
  contextoDaUnidade: (slug: string) => ContextoChatwoot | null;
  entrarNoChatwoot: (ctx: ContextoChatwoot, email: string, senha: string) => Promise<PerfilDoLogin | 'invalida' | 'indisponivel'>;
  entrarNoPainel: (email: string, senha: string) => Promise<{ email: string; name: string | null; role: string; unitId: string | null } | null>;
  crm: (ctx: ContextoChatwoot) => PortaDoCrm;
  porta: (ctx: ContextoChatwoot) => PortaDaPausa;
  franquia: (unit: Unit, telefone: string) => Promise<FranquiaDoPainel>;
  estadoDaChave: (slug: string) => Estado;
  estadoDaIa: (slug: string) => Estado;
  caixas: (slug: string) => Caixas;
  /** outra unidade configurada mora na MESMA conta do Chatwoot (a conta não diz de qual clínica a pessoa é) */
  contaDividida: (slug: string) => boolean;
  /** os botões «Lead qualificado» / «Agendou» (módulo `capi-whatsapp`) */
  sinal: (a: { unit: Unit; ctx: ContextoChatwoot; caixa: number; conversa: number; tipo: TipoDeSinal }) => Promise<ResultadoDoSinal>;
  /** o que os botões já fizeram nesta conversa (null = módulo fora do ar) */
  sinais: (a: { unit: Unit; caixa: number; conversa: number }) => Promise<SinaisDaConversa | null>;
}

/** As portas do módulo de sinais, em produção: o armazém é a tabela da régua; a Meta é a mesma porta do `chatwoot-capi`. */
function sinaisDeProducao(): Pick<DepsDaExtensao, 'sinal' | 'sinais'> {
  const armazem = armazemDeSinaisDoBanco();
  const meta = metaDaGraph();
  const base = { armazem, estado: estadoDoCapiWhatsapp, config: (slug: string) => configDoSinal(slug) };
  return {
    sinal: async ({ unit, ctx, caixa, conversa, tipo }) => {
      const deps: DepsDoSinal = {
        ...base,
        meta,
        estadoDoChatwootCapi: estadoDoCapi,
        token: (slug) => tokenDaMetaDaUnidade(slug), // lido só quando vai mesmo à Meta (ligado)
        datasetDaUnidade: (slug) => configDaUnidadeDoCapi(slug).datasetId, // META_DATASET_ID_<SUFIXO>: o mesmo dataset do `chatwoot-capi`
        jaMandadoPeloCrm: jaMandadoPeloCrmDoBanco,
        // o código do clique: o que o servidor guardou do Kapso; sem ele, o referral que o Chatwoot guardou nas mensagens (lido pelo SERVIDOR, não pela extensão)
        clique: async (c, cx) => (await cliqueGuardadoDoKapso(c, cx)) ?? chatDoCapi(ctx).clique(c, cx),
        agora: () => new Date(),
      };
      return registrarSinal(deps, { slug: unit.slug, caixa, conversa, tipo, waba: CAIXAS_CAPI[caixa]?.waba ?? null });
    },
    sinais: ({ unit, caixa, conversa }) => sinaisDaConversa(base, unit.slug, caixa, conversa),
  };
}

/** Entra no Chatwoot da clínica com o e-mail e a senha que a recepção já usa no CRM (devise_token_auth). Nada do que volta é guardado, só o perfil. */
export async function entrarNoChatwootDeVerdade(ctx: ContextoChatwoot, email: string, senha: string): Promise<PerfilDoLogin | 'invalida' | 'indisponivel'> {
  if (!ctx.conta) return 'indisponivel';
  let r: globalThis.Response;
  try {
    r = await ctx.fetch(`${ctx.conta.url}/auth/sign_in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password: senha }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return 'indisponivel';
  }
  if (r.status === 401 || r.status === 403 || r.status === 422 || r.status === 404) return 'invalida';
  if (!r.ok) return 'indisponivel';
  const j = (await r.json().catch(() => null)) as { data?: PerfilDoLogin } | null;
  return j?.data && typeof j.data === 'object' ? j.data : 'indisponivel';
}

export function depsDeProducao(): DepsDaExtensao {
  return {
    armazem: armazemDoBanco(),
    agora: () => new Date(),
    unidadePorSlug: (slug) => prisma.unit.findUnique({ where: { slug } }),
    unidadePorId: (id) => prisma.unit.findUnique({ where: { id } }),
    contextoDaUnidade: (slug) => {
      const base = contextoDoAmbiente();
      return base ? contextoDaUnidade(base, slug) : null;
    },
    entrarNoChatwoot: entrarNoChatwootDeVerdade,
    entrarNoPainel: async (email, senha) => {
      try {
        const u = await loginDoPainel(email, senha);
        return { email: u.email, name: u.name, role: u.role, unitId: u.unitId };
      } catch {
        return null;
      }
    },
    crm: portaDoChatwootDaExtensao,
    porta: (ctx) => portaDaPausaDoChatwoot(ctx),
    franquia: (unit, telefone) => franquiaDoTelefone(unit, telefone),
    estadoDaChave: estadoDaExtensao,
    estadoDaIa: (slug) => estadoDaAutomacao(slug, 'chatwoot-ia', process.env.CHATWOOT_IA_SLUGS),
    caixas: (slug) => ({ vale: new Set((configDaUnidade(slug)?.caixas ?? []).filter((c) => c.tipo !== 'historico').map((c) => c.id)) }),
    // conta efetiva: a própria da unidade ou, sem ela, a do ambiente (CHATWOOT_CONTA_ID) — `contaId` explícito igual à do ambiente DIVIDE a conta
    contaDividida: (slug) => contaDividida(slug, unidadesConfiguradas().map((c) => ({ slug: c.slug, contaId: c.contaId })), contextoDoAmbiente()?.conta?.conta ?? null),
    ...sinaisDeProducao(),
  };
}

const RECUSA_LOGIN = { error: 'login_invalido' } as const;
/** O id da conversa: só número inteiro (ou texto só de dígitos). `true`, '', lista ou lixo = NaN (nunca vira a conversa 1 nem a 0). */
const idDeConversa = (bruto: unknown): number => (typeof bruto === 'number' || (typeof bruto === 'string' && /^\d{1,12}$/.test(bruto)) ? Number(bruto) : NaN);
const textoCurto = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function criarExtensao(deps: DepsDaExtensao = depsDeProducao()) {
  /** pedidos por token e por minuto: o painel consulta a cada troca de conversa */
  const limiteDeLeitura = criarLimite(60_000, 90);
  const limiteDeEscrita = criarLimite(60_000, 20);
  /** o aviso «o WhatsApp mudou» de uma unidade vira no máximo um por 10 min no log (a recepção abre muitas conversas) */
  const limiteDeSaude = criarLimite(10 * 60_000, 1);
  /** tentativas de login por IP+e-mail em 10 min */
  const limiteDeLogin = criarLimite(10 * 60_000, 8);
  const limiteDeLoginPorIp = criarLimite(10 * 60_000, 40);

  /** Origem de navegador que não é a da extensão: recusa. Sem Origin (curl/servidor): passa para a checagem do token. */
  function soDaExtensao(req: Request, res: Response, next: NextFunction): void {
    const origin = req.header('Origin');
    if (origin && !origemDaExtensaoPermitida(origin)) {
      res.status(403).json({ error: 'origem_nao_permitida' });
      return;
    }
    next();
  }

  type Autenticado = { quem: QuemEntrou; unit: Unit; ctx: ContextoChatwoot };

  /** Token válido + unidade ativa + chave ligada + CRM novo. Responde o erro e devolve null quando não passa. */
  async function autenticar(req: Request, res: Response, escrita = false): Promise<Autenticado | null> {
    const quem = await validarToken(deps.armazem, tokenDoCabecalho(req.header('Authorization')), deps.agora());
    if (!quem) {
      res.status(401).json({ error: 'sessao_invalida' });
      return null;
    }
    if ((escrita ? limiteDeEscrita : limiteDeLeitura).excedeu(`${quem.tokenId}:${escrita ? 'w' : 'r'}`)) {
      res.status(429).json({ error: 'muitos_pedidos' });
      return null;
    }
    const unit = await deps.unidadePorId(quem.unitId);
    // chave desligada ou unidade inativa: a sessão cai como se o token tivesse sido revogado (a extensão pede o login de novo e vê o motivo)
    if (!unit || !unit.isActive || deps.estadoDaChave(unit.slug) !== 'ligado') {
      // desligar a chave tem de valer também para quando ela voltar a ligar: as sessões da unidade são REVOGADAS (a recepção entra de novo), não só recusadas
      if (unit && (!unit.isActive || deps.estadoDaChave(unit.slug) === 'desligado')) await deps.armazem.revogarDaUnidade(unit.id, deps.agora()).catch((err) => logger.warn({ err: String(err), unidade: unit.slug }, 'extensao: não consegui revogar as sessões da unidade desligada'));
      res.status(401).json({ error: 'sessao_invalida', motivo: 'extensao_desligada_na_unidade' });
      return null;
    }
    const ctx = deps.contextoDaUnidade(unit.slug);
    if (!ctx?.conta) {
      res.status(409).json({ error: 'unidade_sem_crm_novo' });
      return null;
    }
    return { quem, unit, ctx };
  }

  async function login(req: Request, res: Response): Promise<void> {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const email = textoCurto(b.email, 320).toLowerCase();
    const senha = typeof b.senha === 'string' ? b.senha.slice(0, 200) : '';
    const slug = textoCurto(b.unidade, 60).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || !senha || !/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(slug)) {
      res.status(400).json({ error: 'dados_invalidos' });
      return;
    }
    // o IP de verdade (atrás do Traefik `req.ip` é o do proxy, o mesmo para todo mundo)
    const ip = ipDoCliente(req);
    if (limiteDeLogin.excedeu(`${ip}|${email}`) || limiteDeLoginPorIp.excedeu(ip)) {
      res.status(429).json({ error: 'muitas_tentativas' });
      return;
    }
    const unit = await deps.unidadePorSlug(slug);
    // unidade que não existe, inativa ou sem a chave ligada: a MESMA recusa de senha errada (ninguém descobre quais unidades usam a extensão)
    if (!unit || !unit.isActive || deps.estadoDaChave(unit.slug) !== 'ligado') {
      res.status(401).json(RECUSA_LOGIN);
      return;
    }
    const ctx = deps.contextoDaUnidade(unit.slug);
    if (!ctx?.conta) {
      // unidade do Kommo (ou sem conta): a mesma recusa; o 409 só existe para quem JÁ tem sessão (autenticar)
      res.status(401).json(RECUSA_LOGIN);
      return;
    }

    let origem: 'chatwoot' | 'painel' = 'chatwoot';
    let agenteId: number | null = null;
    let nome: string | null = null;
    // 1) o login do CRM da clínica (o que a recepção já usa); 2) o usuário do painel (administração da Doutor Digital, para suporte)
    // conta dividida com outra unidade: ser membro da conta não prova ser DESTA clínica; só o login do painel vale
    const perfil = deps.contaDividida(unit.slug) ? 'invalida' : await deps.entrarNoChatwoot(ctx, email, senha);
    if (perfil === 'indisponivel') {
      res.status(502).json({ error: 'crm_indisponivel' });
      return;
    }
    if (perfil !== 'invalida') {
      const n = nomeSeTemConta(perfil, ctx.conta.conta);
      const id = Number(perfil.id);
      // login certo, mas de quem não é desta clínica: a mesma recusa (a extensão não é um jeito de descobrir quem é de qual conta)
      if (!n) {
        res.status(401).json(RECUSA_LOGIN);
        return;
      }
      nome = n;
      agenteId = Number.isInteger(id) && id > 0 ? id : null;
    } else {
      const u = await deps.entrarNoPainel(email, senha);
      // painel: o usuário da unidade (unitId igual) ou o administrador da rede; qualquer outro, não
      if (!u || !(u.role === 'SUPER_ADMIN' || u.unitId === unit.id)) {
        res.status(401).json(RECUSA_LOGIN);
        return;
      }
      origem = 'painel';
      nome = u.name;
    }

    limiteDeLogin.limpar(`${ip}|${email}`);
    limiteDeLoginPorIp.devolver(ip);
    const { token, expiraEm } = await emitirToken(deps.armazem, { unitId: unit.id, origem, agenteId, email: (perfil !== 'invalida' ? emailDoPerfil(perfil) : null) ?? email, nome }, deps.agora());
    logger.info({ unidade: unit.slug, origem, agenteId }, 'extensao: login');
    res.json({ token, expiraEm, unidade: { slug: unit.slug, nome: unit.name }, usuario: { nome } });
  }

  async function logout(req: Request, res: Response): Promise<void> {
    const quem = await validarToken(deps.armazem, tokenDoCabecalho(req.header('Authorization')), deps.agora());
    if (quem) await deps.armazem.revogar(quem.tokenId, deps.agora());
    res.status(204).end(); // sempre 204: sair de uma sessão que já caiu não é erro
  }

  async function eu(req: Request, res: Response): Promise<void> {
    const a = await autenticar(req, res);
    if (!a) return;
    res.json({ unidade: { slug: a.unit.slug, nome: a.unit.name }, usuario: { nome: a.quem.nome, origem: a.quem.origem } });
  }

  /**
   * A extensão não achou o nome da conversa no cabeçalho do WhatsApp Web (3 leituras seguidas): o DOM mudou. Só registra — sem telefone, sem nome, sem
   * conversa: unidade, motivo e quem (e-mail) para a Doutor Digital saber QUAL recepção está com o painel cego e corrigir `seletores.js`.
   */
  async function saude(req: Request, res: Response): Promise<void> {
    const a = await autenticar(req, res, true);
    if (!a) return;
    const motivo = textoCurto(req.body?.motivo, 30);
    const permitido = ['sem_cabecalho', 'sem_nome'].includes(motivo) ? motivo : 'desconhecido';
    if (!limiteDeSaude.excedeu(`${a.unit.slug}:${permitido}`)) {
      logger.warn({ unidade: a.unit.slug, motivo: permitido, quem: a.quem.email }, 'extensao: o WhatsApp Web mudou? a extensão não achou o cabeçalho da conversa — conferir seletores.js');
    }
    res.status(204).end();
  }

  async function conversa(req: Request, res: Response): Promise<void> {
    const a = await autenticar(req, res);
    if (!a) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const caixas = deps.caixas(a.unit.slug);
    const crm = deps.crm(a.ctx);
    const telefone = telefoneDaExtensao(b.telefone);
    const nome = nomeDaExtensao(b.nome);
    const id = Number(b.conversa);
    try {
      let achado;
      if (Number.isInteger(id) && id > 0) {
        // a pessoa escolheu uma conversa da lista de candidatos
        const c = await conversaDaUnidade(crm, caixas, id);
        achado = c ? ({ tipo: 'achada', conversa: c, contato: null, outras: 0 } as const) : ({ tipo: 'nada' } as const);
      } else if (telefone) {
        achado = await acharPorTelefone(crm, caixas, telefone);
        if (achado.tipo === 'nada' && nome) achado = await acharPorNome(crm, caixas, nome);
      } else if (nome) {
        achado = await acharPorNome(crm, caixas, nome);
      } else {
        res.status(400).json({ error: 'sem_telefone_nem_nome' });
        return;
      }
      if (achado.tipo === 'nada') {
        // sem conversa no CRM: ainda mostra a franquia se veio telefone (lead novo que nunca escreveu aqui, ou paciente antigo)
        const franquia = telefone ? await deps.franquia(a.unit, telefone).catch(() => null) : null;
        // sem consulta à franquia (só o nome, ou ela não respondeu) NÃO se sabe se é lead: tipo null (o painel não rotula)
        const tipo = franquia?.situacao === 'paciente' ? 'paciente' : franquia?.situacao === 'lead' || franquia?.situacao === 'nao_achou' ? 'lead' : null;
        res.json({ achado: false, tipo, franquia });
        return;
      }
      if (achado.tipo === 'candidatos') {
        res.json({ achado: false, candidatos: achado.candidatos });
        return;
      }
      // a lista de conversas do contato pode vir resumida: a conversa inteira (etiquetas, atributos) é lida de novo, e é ela que decide «IA pausada?»
      const inteira = (await crm.conversa(Number(achado.conversa.id)).catch(() => null)) ?? achado.conversa;
      const ia = estadoDaIaNaConversa(inteira, deps.estadoDaIa(a.unit.slug), emPausa(a.unit, deps.agora()));
      const cartao = montarCartao(inteira, achado.contato, ia, achado.outras);
      // o telefone da CONVERSA achada (não o digitado) é o que consulta a franquia: o contato do CRM é a fonte
      const telefoneDaConversa = telefone ?? telefoneDaExtensao(achado.conversa.meta?.sender?.phone_number);
      const franquia = telefoneDaConversa ? await deps.franquia(a.unit, telefoneDaConversa).catch(() => null) : null;
      // paciente = a franquia o conhece pelo telefone, ou a conversa já está no funil de tratamento. «Lead» só quando a franquia RESPONDEU que não o conhece:
      // franquia fora do ar / índice vencido / sem telefone não é «lead» (palpite como fato), é null e o painel mostra algo neutro
      const tipo = franquia?.situacao === 'paciente' || cartao.etapaTratamento ? 'paciente' : franquia?.situacao === 'lead' || franquia?.situacao === 'nao_achou' ? 'lead' : null;
      const sinais = cartao.conversa.caixa ? await deps.sinais({ unit: a.unit, caixa: cartao.conversa.caixa, conversa: cartao.conversa.id }).catch(() => null) : null;
      res.json({ achado: true, tipo, cartao, franquia, sinais });
    } catch (err) {
      logger.warn({ err: String(err), unidade: a.unit.slug }, 'extensao: falha ao montar o cartão');
      res.status(502).json({ error: 'crm_indisponivel' });
    }
  }

  /** Pausa/religa a IA numa conversa. `religar` = DELETE. A conversa PRECISA ser da unidade do token. */
  async function pausa(req: Request, res: Response, religar: boolean): Promise<void> {
    const a = await autenticar(req, res, true);
    if (!a) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    // DELETE com corpo é descartado por alguns proxies: aceita também `?conversa=`; só número inteiro (nada de true/''/lista virar 1/0)
    const id = idDeConversa(b.conversa ?? req.query?.conversa);
    const crm = deps.crm(a.ctx);
    try {
      const c = Number.isInteger(id) && id > 0 ? await conversaDaUnidade(crm, deps.caixas(a.unit.slug), id) : null;
      if (!c) {
        res.status(404).json({ error: 'conversa_nao_encontrada' });
        return;
      }
      const porta = deps.porta(a.ctx);
      let resultado: string;
      if (religar) {
        resultado = await reativar(id, a.quem.nome ?? 'a recepção (extensão do WhatsApp Web)', porta);
      } else {
        // com o id do agente a pausa fica no nome de quem clicou (e a conversa vai para ela, como no CRM); sem ele, vale «respondeu pelo celular»
        const autor: AutorDaPausa = a.quem.agenteId ? { tipo: 'pessoa', id: a.quem.agenteId, nome: a.quem.nome ?? 'recepção' } : { tipo: 'celular' };
        resultado = await pausar(id, autor, porta);
      }
      const depois = (await conversaDaUnidade(crm, deps.caixas(a.unit.slug), id)) ?? c;
      logger.info({ unidade: a.unit.slug, conversa: id, religar, resultado, origem: a.quem.origem }, 'extensao: pausa');
      res.json({ ok: true, resultado, ia: estadoDaIaNaConversa(depois, deps.estadoDaIa(a.unit.slug), emPausa(a.unit, deps.agora())) });
    } catch (err) {
      logger.warn({ err: String(err), unidade: a.unit.slug, conversa: id }, 'extensao: falha na pausa');
      // a etiqueta entra ANTES da atribuição/nota: se só o fim falhou, o estado pedido já vale e o painel não pode dizer «erro» (a pessoa clicaria de novo à toa)
      const relida = await conversaDaUnidade(crm, deps.caixas(a.unit.slug), id).catch(() => null);
      if (relida) {
        const ia = estadoDaIaNaConversa(relida, deps.estadoDaIa(a.unit.slug), emPausa(a.unit, deps.agora()));
        if (ia.pausadaNaConversa === !religar) {
          res.json({ ok: true, resultado: 'feito_com_aviso', ia });
          return;
        }
      }
      res.status(502).json({ error: 'crm_indisponivel' });
    }
  }

  /** `POST /api/extensao/sinal { conversa, tipo }`: «Lead qualificado» / «Agendou» → evento para o anúncio (módulo `capi-whatsapp`; nasce desligado). */
  async function sinal(req: Request, res: Response): Promise<void> {
    const a = await autenticar(req, res, true);
    if (!a) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    // o sinal é um evento PERMANENTE na Meta: id que não é número inteiro (true, '', lista) nunca vira «conversa 1»
    const id = idDeConversa(b.conversa);
    if (!ehTipoDeSinal(b.tipo)) {
      res.status(400).json({ error: 'tipo_invalido' });
      return;
    }
    try {
      const c = Number.isInteger(id) && id > 0 ? await conversaDaUnidade(deps.crm(a.ctx), deps.caixas(a.unit.slug), id) : null;
      // a caixa vem da CONVERSA que o CRM devolveu (e que é da unidade), nunca do pedido
      if (!c || !Number.isInteger(Number(c.inbox_id))) {
        res.status(404).json({ error: 'conversa_nao_encontrada' });
        return;
      }
      const caixa = Number(c.inbox_id);
      const resultado = await deps.sinal({ unit: a.unit, ctx: a.ctx, caixa, conversa: id, tipo: b.tipo });
      const sinais = await deps.sinais({ unit: a.unit, caixa, conversa: id }).catch(() => null);
      logger.info({ unidade: a.unit.slug, conversa: id, tipo: b.tipo, resultado: resultado.tipo, origem: a.quem.origem }, 'extensao: sinal');
      res.json({ resultado: resultado.tipo, mensagem: mensagemDoSinal(resultado, b.tipo), sinais });
    } catch (err) {
      logger.warn({ err: String(err), unidade: a.unit.slug, conversa: id }, 'extensao: falha no sinal');
      res.status(502).json({ error: 'crm_indisponivel' });
    }
  }

  // ── administração (sessão do painel, super-administrador) ──
  async function listarTokens(req: Request, res: Response): Promise<void> {
    const slug = textoCurto(req.query.unidade, 60);
    const unit = slug ? await deps.unidadePorSlug(slug) : null;
    if (slug && !unit) {
      res.status(404).json({ error: 'unidade_nao_encontrada' });
      return;
    }
    res.json({ tokens: await deps.armazem.ativos(unit?.id ?? null) });
  }

  async function revogarToken(req: Request, res: Response): Promise<void> {
    const ok = await deps.armazem.revogar(String(req.params.id ?? ''), deps.agora());
    logger.info({ por: req.user?.email, ok }, 'extensao: token revogado');
    res.status(ok ? 200 : 404).json({ ok });
  }

  async function revogarDoEmail(req: Request, res: Response): Promise<void> {
    const email = textoCurto(req.body?.email, 320).toLowerCase();
    const slug = textoCurto(req.body?.unidade, 60);
    // sem e-mail mas com a unidade: derruba as sessões da CLÍNICA toda (o que se faz ao desligar a chave `extensao-whatsapp`: quem não abriu o painel durante o desligamento ainda tem token)
    if (!email && slug) {
      const u = await deps.unidadePorSlug(slug);
      if (!u) {
        res.status(404).json({ error: 'unidade_nao_encontrada' });
        return;
      }
      const revogados = await deps.armazem.revogarDaUnidade(u.id, deps.agora());
      logger.info({ por: req.user?.email, unidade: u.slug, revogados }, 'extensao: sessões da unidade revogadas');
      res.json({ revogados });
      return;
    }
    if (!email) {
      res.status(400).json({ error: 'sem_email' });
      return;
    }
    const unit = slug ? await deps.unidadePorSlug(slug) : null;
    // slug digitado errado NÃO vira «todas as unidades»
    if (slug && !unit) {
      res.status(404).json({ error: 'unidade_nao_encontrada' });
      return;
    }
    const revogados = await deps.armazem.revogarDoEmail(email, unit?.id ?? null, deps.agora());
    logger.info({ por: req.user?.email, revogados }, 'extensao: tokens revogados por e-mail');
    res.json({ revogados });
  }

  return {
    soDaExtensao,
    login,
    logout,
    eu,
    conversa,
    saude,
    sinal,
    pausar: (req: Request, res: Response) => pausa(req, res, false),
    religar: (req: Request, res: Response) => pausa(req, res, true),
    listarTokens,
    revogarToken,
    revogarDoEmail,
  };
}

let padrao: ReturnType<typeof criarExtensao> | null = null;
/** Criado na 1ª chamada (e não ao importar): importar este arquivo no teste não abre o banco. */
export const extensao = (): ReturnType<typeof criarExtensao> => (padrao ??= criarExtensao());
