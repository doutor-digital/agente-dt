/**
 * Assistente em tempo real da atendente no Chatwoot — as rotas (a lógica está em `lib/chatwoot-assistente.ts`, a tela em
 * `lib/chatwoot-assistente-ui.ts`). Versão 1: só LÊ e sugere. Nada é enviado ao paciente, nada é gravado no Chatwoot ou no Kommo.
 *   GET  /assistente                              a página do painel (iframe do botão que entra pelo `menu.js`)
 *   GET  /api/public/assistente/estado            { ligada } — o botão só aparece se for true
 *   POST /api/public/assistente/sugerir           { conversaId } — uma resposta proposta, para a atendente revisar
 *   POST /api/public/assistente/perguntar         { pergunta, conversaId?, historico? } — tirar dúvida
 *
 * Segurança (mesmo esquema do funil): só o login do Chatwoot da PRÓPRIA pessoa (X-CW-Token/Client/Uid), conferido no /profile;
 * a conversa e as caixas são lidas COM esse login, então ela só alcança o que já vê no Chatwoot. Sem login = 401. A unidade
 * vem da caixa da conversa (`CAIXAS_REGUA`), nunca do pedido. Teto de chamadas ao modelo por pessoa por dia, em memória.
 * Desligada por padrão: só vale para as unidades de `CHATWOOT_ASSISTENTE_SLUGS` (lista separada por vírgula, ou `*`).
 */
import { conversaDaPausaDeRaw, estadoDaPausa, ETIQUETA_PAUSA, pausar, portaDaPausaDoChatwoot, reativar } from '../lib/chatwoot-pausa.js';
import { decisaoQueVale, decisoesQueImportam, porQueASofiaFicaCalada, type SofiaCalada } from '../lib/chatwoot-sofia-responde.js';
import { avaliacaoMuda, bancoDeAvaliacoes, ehNota, limparTextoDaAvaliacao, decisoesDaSofia, ultimaRespostaEmDaSofia } from '../lib/sofia-avaliacoes.js';
import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { chamar, contaChatwootDoAmbiente, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import type { SessaoChatwoot } from '../lib/funil-chatwoot.js';
import { conversaLidaDoChatwoot, type ConversaLida } from '../lib/chatwoot-porta.js';
import { etapasDoContexto } from '../lib/chatwoot-etapas.js';
import { CAIXAS_REGUA } from '../lib/chatwoot-regua.js';
import { dadosDaUnidadeDaRegua } from '../lib/chatwoot-regua-worker.js';
import { preencherModelo, type Preenchimento } from '../lib/modelo-preenchido.js';
import { modeloPreenchidoLigado } from '../lib/chatwoot-modelo-preenchido-ui.js';
import { caixasDaAutomacao, unidadeDaCaixa, unidadesDaConta } from '../lib/chatwoot-unidades.js';
import { diaEmBelem } from '../lib/chatwoot-hoje.js';
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { gradeDoDia, hojeLocal } from '../agent/agenda-tools.js';
import { travaDaAgendaDaIa } from '../lib/crm-compartilhado.js';
import { rodarTesteDaSofia } from './playground.controller.js';
import { paginaDaAssistente } from '../lib/chatwoot-assistente-ui.js';
import { sessaoDaAtendente, type Atendente } from './funil.controller.js';
import { podeVerGestao } from '../lib/chatwoot-gestor.js';
import { ctxEhDoAmbiente } from '../lib/conta-da-requisicao.js';
import {
  artigosPublicados,
  criarTeto,
  linhasDaConversa,
  sugerirResposta,
  tirarDuvida,
  type Artigo,
  type DepsDaAssistente,
  type LinhaDaConversa,
  type ResultadoDaAssistente,
  type Teto,
} from '../lib/chatwoot-assistente.js';

// ── o Chatwoot, SÓ LEITURA, com o login da atendente ───────────────────────────────────────────────

export interface PortaDeLeitura {
  /** A conversa e a caixa dela. LANÇA (com `status`) se o Chatwoot recusar: ela não vê esta conversa. */
  conversa(id: number): Promise<{ lida: ConversaLida; caixa: number | null; /** a conversa como o Chatwoot mandou (para quem precisa de mais campos sem ler de novo) */ bruta: unknown }>;
  /** As mensagens da conversa (payload cru do Chatwoot). */
  mensagens(id: number): Promise<unknown>;
  /** Os ids das caixas que ELA vê. */
  caixas(): Promise<number[]>;
}

const MENSAGENS_POR_PAGINA = 20;
const MENSAGENS_PAGINAS = 2;

export function leituraComLogin(c: ContextoChatwoot, sessao: SessaoChatwoot): PortaDeLeitura {
  return {
    async conversa(id) {
      const raw = (await chamar(c, 'GET', `conversations/${id}`, { sessao })) as { inbox_id?: unknown } | null;
      // a etapa chega em PAPEL (o copiloto conhece o nome do molde; a conta pode chamá-la de outro jeito)
      const lida = conversaLidaDoChatwoot(raw, etapasDoContexto(c));
      if (!lida) throw Object.assign(new Error('conversa não encontrada'), { status: 404 });
      const caixa = Number(raw?.inbox_id);
      return { lida, caixa: Number.isInteger(caixa) && caixa > 0 ? caixa : null, bruta: raw };
    },
    // O Chatwoot devolve as 20 mais recentes por vez; `before` pede as anteriores a uma mensagem. Até 2 páginas (40), para a
    // queixa, a cidade e o horário que o paciente deu no começo não ficarem de fora numa conversa longa.
    async mensagens(id) {
      let todas: unknown[] = [];
      let antes: string | undefined;
      for (let pagina = 0; pagina < MENSAGENS_PAGINAS; pagina++) {
        const r = (await chamar(c, 'GET', `conversations/${id}/messages`, { sessao, query: antes ? { before: antes } : {} })) as { payload?: unknown } | null;
        const lote = Array.isArray(r?.payload) ? r!.payload : [];
        todas = [...lote, ...todas];
        const menor = Math.min(...lote.map((m: any) => Number(m?.id)).filter((n: number) => Number.isInteger(n) && n > 0));
        if (lote.length < MENSAGENS_POR_PAGINA || !Number.isFinite(menor)) break;
        antes = String(menor);
      }
      return { payload: todas };
    },
    async caixas() {
      const r = (await chamar(c, 'GET', 'inboxes', { sessao })) as { payload?: unknown } | null;
      return (Array.isArray(r?.payload) ? r!.payload : []).map((i: any) => Number(i?.id)).filter((n: number) => Number.isInteger(n) && n > 0);
    },
  };
}

// ── Central de Ajuda (portal `ajuda`), lida com o token da conta: é conteúdo de ajuda, não conversa de paciente ──

const PORTAL_AJUDA = 'ajuda';
const AJUDA_VALE_MS = 10 * 60_000;
const AJUDA_MAX_PAGINAS = 4;
const AJUDA_FALHA_VALE_MS = 60_000;

export function ajudaDoPortal(c: ContextoChatwoot): () => Promise<Artigo[]> {
  let cache: { em: number; artigos: Artigo[] } | null = null;
  let lendo: Promise<Artigo[]> | null = null;
  let falhou: { em: number; erro: unknown } | null = null;
  const ler = async (): Promise<Artigo[]> => {
    const vistos = new Map<number, Artigo>();
    for (let pagina = 1; pagina <= AJUDA_MAX_PAGINAS; pagina++) {
      const r = await chamar(c, 'GET', `portals/${PORTAL_AJUDA}/articles`, { query: { page: String(pagina) } });
      const novos = artigosPublicados(r).filter((a) => !vistos.has(a.id));
      if (!novos.length) break; // acabou (ou o Chatwoot repetiu a mesma página)
      novos.forEach((a) => vistos.set(a.id, a));
    }
    return [...vistos.values()];
  };
  return async () => {
    if (cache && Date.now() - cache.em < AJUDA_VALE_MS) return cache.artigos;
    // portal fora do ar: não refaz 4 chamadas de 60 s a cada pergunta; a falha vale por 1 minuto (e a pergunta SABE que falhou)
    if (falhou && Date.now() - falhou.em < AJUDA_FALHA_VALE_MS) throw falhou.erro;
    lendo ??= ler()
      .then((artigos) => {
        cache = { em: Date.now(), artigos };
        falhou = null;
        return artigos;
      })
      .catch((erro) => {
        falhou = { em: Date.now(), erro };
        throw erro;
      })
      .finally(() => {
        lendo = null;
      });
    return lendo;
  };
}

// ── quem está ligado ───────────────────────────────────────────────────────────────────────────────

export function assistenteLigadaPara(slug: string, lista = process.env.CHATWOOT_ASSISTENTE_SLUGS): boolean {
  const slugs = (lista ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return slugs.includes('*') || slugs.includes(slug);
}

// ── os handlers ────────────────────────────────────────────────────────────────────────────────────

export interface DepsDosHandlers {
  autenticar: (req: Request, res: Response) => Promise<Pick<Atendente, 'nome' | 'id' | 'sessao'> & { leitura: PortaDeLeitura } | null>;
  unidade: (slug: string) => Promise<Unit | null>;
  assistente: DepsDaAssistente;
  teto: Teto;
  /** o dia (AAAA-MM-DD, Belém) em que o teto conta */
  dia: () => string;
  ligadaPara: (slug: string) => boolean;
}

const sugerirSchema = z.object({ conversaId: z.number().int().positive() });
const perguntarSchema = z.object({
  pergunta: z.string().trim().min(2).max(1000),
  conversaId: z.number().int().positive().nullish(),
  historico: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(3000) }))
    .max(10)
    .optional(),
});

const statusDoErro = (e: unknown): number | undefined => (e as { status?: number })?.status;

type Resolvida = { ok: true; unit: Unit; linhas: LinhaDaConversa[]; lida: ConversaLida | null } | { ok: false; status: number; error: string };

export function criarHandlersDoAssistente(d: DepsDosHandlers) {
  /**
   * Qual unidade vale: a da caixa da conversa (lida com o login dela) ou, sem conversa, a única ligada entre as caixas que ela vê.
   * `sugerir` PRECISA da conversa (e da unidade dela). `perguntar` usa a conversa só como contexto: se a caixa dela não tem a
   * assistente, a dúvida ("como marco perdido?") ainda vale, e cai para as caixas que ela vê.
   */
  async function resolver(quem: { leitura: PortaDeLeitura }, conversaId: number | null | undefined, modo: 'sugerir' | 'perguntar'): Promise<Resolvida> {
    if (conversaId) {
      let c: Awaited<ReturnType<PortaDeLeitura['conversa']>> | null;
      try {
        c = await quem.leitura.conversa(conversaId);
      } catch (e) {
        if (![401, 403, 404].includes(statusDoErro(e) ?? 0)) throw e;
        // o Chatwoot nega com 401 (sem permissão), 403 ou 404 (não existe): para SUGERIR é recusa; a DÚVIDA não depende da conversa
        if (modo === 'sugerir') return { ok: false, status: 403, error: 'você não tem acesso a esta conversa (ou ela não existe mais)' };
        c = null;
      }
      const slug = c?.caixa ? CAIXAS_REGUA[c.caixa] : undefined;
      const unit = c && slug && d.ligadaPara(slug) ? await d.unidade(slug) : null;
      if (c && unit) {
        const linhas = !c.lida.interno && !c.lida.grupo ? linhasDaConversa(await quem.leitura.mensagens(conversaId)) : [];
        return { ok: true, unit, linhas, lida: c.lida };
      }
      if (modo === 'sugerir') {
        return { ok: false, status: 422, error: slug ? 'a assistente ainda não está ligada para esta unidade' : 'a assistente ainda não atende a caixa desta conversa' };
      }
    }
    const slugs = [...new Set((await quem.leitura.caixas()).map((c) => CAIXAS_REGUA[c]).filter((s): s is string => !!s && d.ligadaPara(s)))];
    if (slugs.length !== 1) {
      return { ok: false, status: 422, error: slugs.length ? 'abra uma conversa para eu saber de qual unidade você fala' : 'a assistente ainda não está ligada para as suas caixas' };
    }
    const unit = await d.unidade(slugs[0]!);
    if (!unit) return { ok: false, status: 422, error: 'não achei a unidade' };
    return { ok: true, unit, linhas: [], lida: null };
  }

  /** Gasta uma chamada do dia da pessoa e devolve a chave dela (para devolver depois); se acabou, responde 429 e devolve null. */
  function gastar(quem: Pick<Atendente, 'id' | 'sessao'>, res: Response): string | null {
    const chave = String(quem.id ?? quem.sessao.uid);
    const dia = d.dia();
    if (!d.teto.gastar(chave, dia).ok) {
      res.status(429).json({ error: 'você já usou todas as perguntas de hoje à assistente — volte amanhã ou peça à gerente' });
      return null;
    }
    return chave;
  }

  /** Quem já usou tudo hoje nem chega a ler a conversa no Chatwoot. */
  function esgotou(quem: Pick<Atendente, 'id' | 'sessao'>, res: Response): boolean {
    if (!d.teto.esgotado(String(quem.id ?? quem.sessao.uid), d.dia())) return false;
    res.status(429).json({ error: 'você já usou todas as perguntas de hoje à assistente — volte amanhã ou peça à gerente' });
    return true;
  }

  /** Falha ao LER o Chatwoot (antes de gastar o modelo). 401 aqui = o login dela venceu. */
  const falhaGeral = (res: Response, e: unknown, acao: string, extra: Record<string, unknown>) => {
    // nunca o conteúdo do paciente: só o erro e onde
    logger.warn({ err: String(e).slice(0, 300), acao, ...extra }, 'assistente: falhou');
    if (statusDoErro(e) === 401) res.status(401).json({ error: 'entre no CRM de novo (sessão expirada)', sessao: 'invalida' });
    else res.status(502).json({ error: 'não consegui falar com o CRM agora' });
  };

  return {
    async estado(req: Request, res: Response): Promise<void> {
      const quem = await d.autenticar(req, res);
      if (!quem) return;
      try {
        const slugs = (await quem.leitura.caixas()).map((c) => CAIXAS_REGUA[c]).filter((s): s is string => !!s && d.ligadaPara(s));
        res.json({ ligada: slugs.length > 0 });
      } catch (e) {
        falhaGeral(res, e, 'estado', {});
      }
    },

    async sugerir(req: Request, res: Response): Promise<void> {
      const quem = await d.autenticar(req, res);
      if (!quem) return;
      const p = sugerirSchema.safeParse(req.body);
      if (!p.success) {
        res.status(400).json({ error: 'conversa inválida' });
        return;
      }
      if (esgotou(quem, res)) return;
      const t0 = Date.now();
      try {
        const r = await resolver(quem, p.data.conversaId, 'sugerir');
        if (!r.ok) {
          res.status(r.status).json({ error: r.error });
          return;
        }
        // contato interno (a equipe falando com o número da unidade) e grupo não são paciente: sem sugestão, sem gastar modelo
        if (r.lida?.interno || r.lida?.grupo) {
          res.json({
            semSugestao: r.lida.interno ? 'interno' : 'grupo',
            aviso: r.lida.interno
              ? 'Esta conversa tem a etiqueta "interno" (a equipe falando com o número da unidade). Não é um paciente, então não sugiro resposta.'
              : 'Esta conversa é um grupo, não um paciente. Não sugiro resposta.',
          });
          return;
        }
        if (!r.linhas.length) {
          res.json({ semSugestao: 'vazia', aviso: 'Esta conversa ainda não tem mensagens para eu ler.' });
          return;
        }
        const chave = gastar(quem, res);
        if (!chave) return;
        const out = await comModelo(chave, 'sugerir', r.unit, p.data.conversaId, () => sugerirResposta(d.assistente, { unit: r.unit, linhas: r.linhas, nomeDoPaciente: r.lida?.nome ?? '' }));
        responder(res, out, chave, 'sugerir', r.unit, p.data.conversaId, t0, (o) => ({ sugestao: o.texto, nota: o.nota, avisos: o.avisos, fontes: o.fontes }));
      } catch (e) {
        falhaGeral(res, e, 'sugerir', { conversa: p.data.conversaId });
      }
    },

    async perguntar(req: Request, res: Response): Promise<void> {
      const quem = await d.autenticar(req, res);
      if (!quem) return;
      const p = perguntarSchema.safeParse(req.body);
      if (!p.success) {
        res.status(400).json({ error: 'escreva a sua dúvida (até 1000 letras)' });
        return;
      }
      if (esgotou(quem, res)) return;
      const t0 = Date.now();
      try {
        const r = await resolver(quem, p.data.conversaId, 'perguntar');
        if (!r.ok) {
          res.status(r.status).json({ error: r.error });
          return;
        }
        const chave = gastar(quem, res);
        if (!chave) return;
        // a conversa de antes entra de cabeça para baixo se começar por fala da assistente: o modelo exige começar pela pessoa
        const antes = (p.data.historico ?? []).slice(-8);
        while (antes.length && antes[0]!.role !== 'user') antes.shift();
        const out = await comModelo(chave, 'perguntar', r.unit, p.data.conversaId ?? null, () => tirarDuvida(d.assistente, { unit: r.unit, falas: [...antes, { role: 'user', content: p.data.pergunta }], linhas: r.linhas }));
        responder(res, out, chave, 'perguntar', r.unit, p.data.conversaId ?? null, t0, (o) => ({ resposta: o.texto, fontes: o.fontes }));
      } catch (e) {
        falhaGeral(res, e, 'perguntar', { conversa: p.data.conversaId ?? null });
      }
    },
  };

  /** O modelo (ou o que ele usa: banco, base de conhecimento) lançou: a pessoa não perde a chamada e a culpa não é do Chatwoot. */
  async function comModelo(chave: string, acao: string, unit: Unit, conversa: number | null, f: () => Promise<ResultadoDaAssistente>): Promise<ResultadoDaAssistente> {
    try {
      return await f();
    } catch (e) {
      logger.warn({ err: String(e).slice(0, 300), acao, unidade: unit.slug, conversa }, 'assistente: o modelo lançou');
      return { ok: false, status: 502, error: 'a assistente não conseguiu responder agora — tente de novo em instantes' };
    }
  }

  function responder(
    res: Response,
    out: ResultadoDaAssistente,
    chave: string,
    acao: string,
    unit: Unit,
    conversa: number | null,
    t0: number,
    corpo: (o: Extract<ResultadoDaAssistente, { ok: true }>) => Record<string, unknown>,
  ): void {
    if (!out.ok) {
      // o modelo não foi usado: a chamada volta para a pessoa
      d.teto.devolver(chave, d.dia());
      logger.warn({ acao, unidade: unit.slug, conversa, quem: chave, status: out.status, erro: out.error }, 'assistente: sem resposta');
      res.status(out.status).json({ error: out.error });
      return;
    }
    // sem o texto: só quem, onde, quanto custou e de onde veio
    logger.info({ acao, unidade: unit.slug, conversa, quem: chave, ms: Date.now() - t0, modelo: out.modelo, tokens: out.tokens, fontes: out.fontes.length, avisos: out.avisos.length }, 'assistente: respondeu');
    res.json(corpo(out));
  }
}

// ── a ligação com o mundo real ─────────────────────────────────────────────────────────────────────

let reais: ReturnType<typeof criarHandlersDoAssistente> | null = null;
const tetoReal = criarTeto();

function handlersReais() {
  if (reais) return reais;
  let lerAjuda: (() => Promise<Artigo[]>) | null | undefined;
  reais = criarHandlersDoAssistente({
    async autenticar(req, res) {
      const a = await sessaoDaAtendente(req, res);
      return a ? { nome: a.nome, id: a.id, sessao: a.sessao, leitura: leituraComLogin(a.c, a.sessao) } : null;
    },
    unidade: (slug) => prisma.unit.findUnique({ where: { slug } }),
    assistente: {
      rodarTeste: rodarTesteDaSofia,
      grade: gradeDoDia as unknown as DepsDaAssistente['grade'],
      contaDividida: (unit) => travaDaAgendaDaIa(unit),
      // a Central de Ajuda é lida com o token da conta (uma vez a cada 10 min), não com o login de quem perguntou
      ajuda: async () => {
        if (lerAjuda === undefined) {
          const conta = contaChatwootDoAmbiente();
          lerAjuda = conta ? ajudaDoPortal(criarContextoChatwoot(conta)) : null;
        }
        return lerAjuda ? lerAjuda() : [];
      },
      hoje: hojeLocal,
    },
    teto: tetoReal,
    dia: () => diaEmBelem(Date.now()),
    ligadaPara: (slug) => assistenteLigadaPara(slug),
  });
  return reais;
}

export const assistenteEstadoHandler = (req: Request, res: Response) => handlersReais().estado(req, res);
export const assistenteSugerirHandler = (req: Request, res: Response) => handlersReais().sugerir(req, res);
export const assistentePerguntarHandler = (req: Request, res: Response) => handlersReais().perguntar(req, res);

export function paginaAssistenteHandler(_req: Request, res: Response): void {
  const origem = contaChatwootDoAmbiente()?.url;
  if (!origem) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Assistente desligada.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDaAssistente(new URL(origem).origin));
}

/**
 * CORS do botão: ele roda na página do Chatwoot e chama poucas rotas com o login da pessoa em cabeçalhos próprios. Só estas rotas,
 * só desta origem (a do Chatwoot), sem credenciais. O painel e as demais rotas são chamados de dentro do iframe, na mesma origem
 * do servidor: não precisam de CORS. `null` = não é com este módulo.
 *  - GET  /api/public/assistente/estado    — o botão aparece?
 *  - GET  /api/public/funil/gestao         — o menu mostra «Marketing» e «Gestor»?
 *  - GET  /api/public/assistente/respostas — quais balões da conversa são da Sofia (👍/👎 no balão, 13/11)
 *  - GET/POST /api/public/assistente/pausa — o botão «Pausar Sofia» da conversa (menu.js, chatwoot-botao-pausar.ts)
 *  - POST /api/public/assistente/avaliar   — o 👍/👎 do balão
 *  - POST /api/public/assistente/modelo-preenchido — os parâmetros sugeridos do modelo do WhatsApp mandado à mão
 */
const ROTAS_DO_BOTAO: Readonly<Record<string, readonly string[]>> = {
  '/api/public/assistente/estado': ['GET'],
  '/api/public/funil/gestao': ['GET'],
  '/api/public/assistente/respostas': ['GET'],
  '/api/public/assistente/pausa': ['GET', 'POST'],
  '/api/public/assistente/avaliar': ['POST'],
  '/api/public/assistente/modelo-preenchido': ['POST'],
  // o histórico antigo do paciente acima das mensagens da conversa (só leitura, com o login de quem abriu a conversa)
  '/api/public/historico/conversa': ['GET'],
  // a seção «Paciente» dos dados do contato (franquia + Caixa, só leitura, com o login de quem abriu a conversa)
  '/api/public/paciente/conversa': ['GET'],
  // o «digitando…» e o «online» das conversas do número não oficial (só leitura do que o servidor guarda em memória, com o login de quem está na tela)
  '/api/public/wa/presenca': ['GET'],
  // o seletor «Em qual clínica entrar?» (só leitura: as contas da pessoa e o estado dos selos; só e-mail de CHATWOOT_SELETOR_CONTA_EMAILS)
  '/api/public/funil/contas-status': ['GET'],
  // fase B: «parou de digitar» invisível ao abrir a conversa (inscreve o número na presença do paciente); só com o login de quem está na tela
  '/api/public/wa/presenca/inscrever': ['POST'],
  // «Cadastrar e agendar» (o 📅 da caixa de texto): estado, listas, horários livres e o agendamento, com o login de quem abriu a conversa
  '/api/public/agendar/estado': ['GET'],
  '/api/public/agendar/dados': ['GET'],
  '/api/public/agendar/horarios': ['GET'],
  '/api/public/agendar': ['POST'],
  // o SINO de avisos (menu.js, chatwoot-sino-avisos.ts): a lista da pessoa e o «lido», com o login de quem está na tela
  '/api/public/avisos': ['GET'],
  '/api/public/avisos/lido': ['POST'],
  // o chip «Esperando atendimento» (menu.js, chatwoot-aparencia-filtros.ts): quem escreveu e ficou sem resposta, lido no servidor com o login de quem está na tela.
  // Faltava aqui desde o #848: o navegador barrava o pedido (o OPTIONS não liberava X-CW-*) e o chip ficava só com o que a Sofia passou.
  '/api/public/funil/esperando': ['GET'],
  // o atalho «Resgate» da barra de baixo e do ☰ só para quem tem acesso (menu.js): responde só {ok} ou 403, sem dado de paciente
  '/api/public/funil/resgate/acesso': ['GET'],
};

/**
 * `chatwoot`: a URL do Chatwoot OU a lista de origens aceitas (a principal + o subdomínio de cada clínica cadastrada: `origensDoChatwoot()`). Sem a lista, o botão
 * e a consulta de gestão do menu param de funcionar na página do subdomínio da clínica.
 */
export function corsDoAssistente(path: string, origem: string, chatwoot: string | string[] | undefined): { origin: true; credentials: false; allowedHeaders: string[]; methods: string[] } | null {
  const metodos = ROTAS_DO_BOTAO[path];
  const aceitas = (Array.isArray(chatwoot) ? chatwoot : chatwoot ? [chatwoot] : []).flatMap((u) => {
    try {
      return [new URL(u).origin];
    } catch {
      return [];
    }
  });
  if (!metodos || !aceitas.includes(origem)) return null;
  const comCorpo = metodos.includes('POST');
  return {
    origin: true,
    credentials: false,
    allowedHeaders: comCorpo ? ['X-CW-Token', 'X-CW-Client', 'X-CW-Uid', 'Content-Type'] : ['X-CW-Token', 'X-CW-Client', 'X-CW-Uid'],
    methods: [...metodos, 'OPTIONS'],
  };
}

// ── pausa da IA na conversa (painel da assistente): estado, «Pausar IA (eu assumo)», «Reativar IA» ─────────────────────
// Com o login de quem clicou: a atribuição e as notas saem no nome dela. Só conversa que ela enxerga e de caixa do mapa.

async function conversaDaAtendente(req: Request, res: Response, idBruto: unknown) {
  const a = await sessaoDaAtendente(req, res);
  if (!a) return null;
  const conversa = Number(idBruto);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.status(400).json({ error: 'conversa inválida' });
    return null;
  }
  let slug: string;
  let lida: ConversaLida;
  let bruta: unknown;
  let caixa: number | null = null;
  const leitura = leituraComLogin(a.c, a.sessao);
  try {
    const lido = await leitura.conversa(conversa);
    // a pausa vale em toda caixa em que a Sofia RODA: as da régua e a que tem lista com `chatwoot-ia` (o 0153, caixa 10, fica fora de CAIXAS_REGUA; sem isto «Pausar IA»/«Reativar IA»/estado respondiam 422 justo onde a equipe precisa reativar)
    const daCaixa = lido.caixa ? (CAIXAS_REGUA[lido.caixa] ?? caixasDaAutomacao('chatwoot-ia')[lido.caixa]) : undefined;
    if (!daCaixa) {
      res.status(422).json({ error: 'esta conversa não é de uma caixa com IA' });
      return null;
    }
    slug = daCaixa;
    lida = lido.lida;
    bruta = lido.bruta;
    caixa = lido.caixa;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    res.status(status === 401 || status === 403 || status === 404 ? 404 : 502).json({ error: 'não consegui abrir esta conversa' });
    return null;
  }
  // `lida` e `bruta` vêm da MESMA leitura que achou a caixa: o estado da pausa e o «a Sofia responde aqui?» não leem a conversa de novo
  return { a, conversa, slug, lida, bruta, caixa, porta: portaDaPausaDoChatwoot(a.c, a.sessao) };
}

/** A Sofia (IA do CRM) está LIGADA para esta unidade? O botão «Pausar Sofia» da conversa só aparece com ela (o painel ignora o campo). «Só no papel» NÃO conta: ela não responde, então pausar não faz sentido (e reatribuiria a conversa à toa). */
export const sofiaDoCrmAtiva = (slug: string, env: NodeJS.ProcessEnv = process.env): boolean => estadoDaAutomacao(slug, 'chatwoot-ia', env.CHATWOOT_IA_SLUGS) === 'ligado';

/**
 * A Sofia ficou calada por algo que só o Kommo ou a franquia sabem (cartão ativo no Kommo, Kommo fora do ar, teto do dia, tratamento na franquia), e isso ainda vale? Vale até a Sofia
 * RESPONDER depois (`sofia_mensagem`) ou uma rodada mais nova PASSAR pela consulta ao Kommo (`decisaoQueVale`). O paciente escrever de novo NÃO desfaz: a Sofia consulta o Kommo outra
 * vez e, com o cartão ainda ativo, cala outra vez — a faixa verde nesse intervalo (1 a 2,5 min) era falsa. Duas consultas ao banco do agente, nenhuma ao Chatwoot nem ao Kommo.
 * Falha = sem motivo (a faixa não some por causa disto).
 */
async function calouPelaUltimaDecisao(r: { slug: string; conversa: number }): Promise<SofiaCalada | null> {
  try {
    if (!sofiaDoCrmAtiva(r.slug)) return null; // sem Sofia ligada a faixa nem aparece: não gasta a consulta
    const [decisoes, respondeuEm] = await Promise.all([decisoesDaSofia(r.slug, r.conversa, decisoesQueImportam()), ultimaRespostaEmDaSofia(r.slug, r.conversa)]);
    return decisaoQueVale(decisoes, respondeuEm);
  } catch (e) {
    logger.warn({ err: String(e), conversa: r.conversa }, 'assistente: não consegui ler as decisões da Sofia');
    return null;
  }
}

/** A pessoa é administradora (ou gerente da lista `CHATWOOT_GESTORES`, só na conta do ambiente)? É a MESMA regra de quem pode pausar a Sofia da clínica toda (`agente-pausa.controller.ts`): a faixa da conversa só mostra o atalho para a tela da pausa geral a quem pode usá-la. */
export const gestoraDaConta = (a: Pick<Atendente, 'papel' | 'email' | 'c'>, env: NodeJS.ProcessEnv = process.env): boolean => podeVerGestao(a.papel, a.email, ctxEhDoAmbiente(a.c) ? env.CHATWOOT_GESTORES : undefined);

export async function assistentePausaEstadoHandler(req: Request, res: Response): Promise<void> {
  const r = await conversaDaAtendente(req, res, req.query.conversa);
  if (!r) return;
  try {
    const c = conversaDaPausaDeRaw(r.bruta);
    // a Sofia responderia este paciente AGORA? As mesmas peças da produção (chatwoot-sofia-responde.ts); a faixa verde só vale com `calada: null`
    const unit = await prisma.unit.findUnique({ where: { slug: r.slug } });
    // 1º as regras vivas (as mesmas funções da Sofia); se nenhuma cala, a decisão gravada (Kommo, franquia, teto) que ainda vale: a Sofia não respondeu nem passou pelo Kommo depois dela
    const calada = porQueASofiaFicaCalada(unit, r.lida, new Date(), r.caixa) ?? (await calouPelaUltimaDecisao(r));
    res.json({ ...estadoDaPausa(c), resolvida: c.status === 'resolved', gestora: gestoraDaConta(r.a), sofia: sofiaDoCrmAtiva(r.slug), calada });
  } catch (e) {
    logger.warn({ err: String(e), conversa: r.conversa }, 'assistente: estado da pausa falhou');
    res.status(502).json({ error: 'não consegui ler a conversa' });
  }
}

export async function assistentePausaAcaoHandler(req: Request, res: Response): Promise<void> {
  const acao = String((req.body as { acao?: unknown })?.acao ?? '');
  if (acao !== 'pausar' && acao !== 'reativar') {
    res.status(400).json({ error: 'ação inválida' });
    return;
  }
  const r = await conversaDaAtendente(req, res, (req.body as { conversa?: unknown })?.conversa);
  if (!r) return;
  const eu = r.a.id;
  if (acao === 'pausar' && !eu) {
    res.status(403).json({ error: 'não consegui saber quem é você no CRM: entre de novo' });
    return;
  }
  // pausar com a Sofia desligada reatribuiria a conversa à toa (ela não responde mesmo): só `pausar` é recusado; `reativar` segue livre (tirar uma pausa antiga nunca faz mal)
  if (acao === 'pausar' && !sofiaDoCrmAtiva(r.slug)) {
    res.status(409).json({ error: 'a Sofia não está ligada nesta clínica: não há o que pausar', sofia: false });
    return;
  }
  let feito: 'pausou' | 'ja-pausada' | 'reativou' | 'nao-estava-pausada' | 'segue-pausada'; // «segue-pausada» só na conversa resolvida (sem quem): aqui nunca
  try {
    feito =
      acao === 'pausar'
        ? await pausar(r.conversa, { tipo: 'pessoa', id: eu!, nome: r.a.nome }, r.porta)
        : await reativar(r.conversa, r.a.nome, r.porta);
  } catch (e) {
    logger.warn({ err: String(e), conversa: r.conversa, acao }, 'assistente: pausa da IA falhou');
    // a escrita pode ter ficado pela metade (a etiqueta entrou e a atribuição falhou): se a conversa já está como a pessoa pediu, a tela diz «pode ter pausado», não «não consegui»
    let ficouPelaMetade = false;
    try {
      const depois = estadoDaPausa(await r.porta.conversa(r.conversa)).pausada;
      ficouPelaMetade = acao === 'pausar' ? depois : depois === false && r.lida.etiquetas.includes(ETIQUETA_PAUSA);
    } catch {
      /* sem leitura: segue como falha simples */
    }
    res.status(502).json(ficouPelaMetade ? { error: 'a pausa foi pedida, mas não consegui terminar', feito: true } : { error: 'não consegui mudar a pausa agora' });
    return;
  }
  logger.info({ conversa: r.conversa, acao, feito, quem: r.a.id }, 'assistente: pausa da IA');
  try {
    const c = await r.porta.conversa(r.conversa);
    res.json({ ok: true, feito, ...estadoDaPausa(c), resolvida: c.status === 'resolved', gestora: gestoraDaConta(r.a), sofia: sofiaDoCrmAtiva(r.slug) });
  } catch (e) {
    // a escrita FOI feita (ou ficou pela metade): só a releitura falhou. `feito: true` deixa a tela dizer «pode ter pausado» em vez de «não consegui»
    logger.warn({ err: String(e), conversa: r.conversa, acao }, 'assistente: pausa da IA feita, mas a releitura falhou');
    res.status(502).json({ error: 'a pausa foi pedida, mas não consegui conferir agora', feito: true });
  }
}

// ── avaliar uma resposta da Sofia (👍/👎) ─────────────────────────────────────────────────────────────────
// Pelo balão da mensagem (com `mensagem` = id da resposta) ou pelo painel (sem ela: a ÚLTIMA resposta gravada da Sofia na conversa).
// Grava em `sofia_avaliacao` (uma por pessoa e mensagem) e alimenta a tela Agente. 👎 nova (ou que mudou) deixa NOTA PRIVADA na
// conversa no nome de quem avaliou — ANTES de gravar: se a nota falhar, nada fica gravado e a nova tentativa manda de novo.
export async function assistenteAvaliarHandler(req: Request, res: Response): Promise<void> {
  const corpo = (req.body ?? {}) as { conversa?: unknown; nota?: unknown; texto?: unknown; mensagem?: unknown };
  const nota = corpo.nota;
  const texto = limparTextoDaAvaliacao(typeof corpo.texto === 'string' ? corpo.texto : '');
  if (!ehNota(nota)) {
    res.status(400).json({ error: 'avaliação inválida' });
    return;
  }
  if (nota === 'ruim' && (texto ?? '').length < 5) {
    res.status(400).json({ error: 'escreva o que estava errado' });
    return;
  }
  const idPedido = corpo.mensagem == null ? null : Number(corpo.mensagem);
  if (idPedido !== null && !(Number.isInteger(idPedido) && idPedido > 0)) {
    res.status(400).json({ error: 'mensagem inválida' });
    return;
  }
  const r = await conversaDaAtendente(req, res, corpo.conversa);
  if (!r) return;
  try {
    let mensagem = idPedido;
    if (mensagem !== null) {
      if (!(await bancoDeAvaliacoes.respostaDaSofia(mensagem, r.conversa, r.slug))) {
        res.status(404).json({ error: 'esta mensagem não é uma resposta da Sofia nesta conversa' });
        return;
      }
    } else mensagem = await bancoDeAvaliacoes.ultimaRespostaDaSofia(r.slug, r.conversa);
    const quemId = r.a.id ?? null;
    if (mensagem === null && nota === 'boa') {
      // 👍 do painel sem resposta da Sofia gravada (conversa de antes do registro): não há o que juntar, só o log
      logger.info({ conversa: r.conversa, nota, quem: quemId }, 'assistente: 👍 sem resposta gravada — só no log');
      res.json({ ok: true });
      return;
    }
    const ja = !quemId
      ? null
      : mensagem !== null
        ? await bancoDeAvaliacoes.minhaAvaliacao(mensagem, quemId)
        : await bancoDeAvaliacoes.minhaRuimSemMensagem(r.slug, r.conversa, quemId); // 👎 do painel sem resposta gravada: junta com a aberta
    const muda = avaliacaoMuda(ja, nota, texto);
    if (nota === 'ruim' && muda) await r.porta.nota(r.conversa, `👎 Resposta da Sofia avaliada como ruim por ${r.a.nome}: ${texto}`);
    if (muda) await bancoDeAvaliacoes.gravarAvaliacao({ slug: r.slug, conversa: r.conversa, mensagem, nota, texto, quemId, quemNome: r.a.nome || 'atendente' }, ja);
    logger.info({ conversa: r.conversa, mensagem, nota, quem: quemId, tam: (texto ?? '').length, muda }, 'assistente: avaliação da Sofia');
    res.json({ ok: true });
  } catch (e) {
    logger.warn({ err: String(e), conversa: r.conversa }, 'assistente: não consegui gravar a avaliação');
    res.status(502).json({ error: 'não consegui registrar agora' });
  }
}

/** As respostas da Sofia na conversa aberta (ids dos balões) e o que cada uma já recebeu — para o 👍/👎 no balão. */
export async function assistenteRespostasHandler(req: Request, res: Response): Promise<void> {
  const r = await conversaDaAtendente(req, res, req.query.conversa);
  if (!r) return;
  try {
    res.set('Cache-Control', 'no-store').json({ respostas: await bancoDeAvaliacoes.respostasDaSofiaNaConversa(r.slug, r.conversa, r.a.id ?? null) });
  } catch (e) {
    logger.warn({ err: String(e), conversa: r.conversa }, 'assistente: não consegui ler as respostas da Sofia');
    res.status(502).json({ error: 'não consegui ler agora' });
  }
}

/**
 * Os parâmetros sugeridos de um MODELO do WhatsApp que a atendente vai mandar à mão (o seletor de modelos do Chatwoot). Só LÊ: nada é enviado nem gravado. Com o login da PRÓPRIA pessoa
 * (a conversa é lida com ele: só alcança o que já vê). A unidade vem da caixa da conversa (`CAIXAS_REGUA`) ou, na conta de uma clínica sem caixa mapeada (Timbó, conta 3), da
 * única unidade da conta; nunca do pedido. A regra dos valores está em `lib/modelo-preenchido.ts` (modelo do CRM = a mesma da régua; modelo de fora = lido pelo texto).
 * Sem dado ou sem unidade: resposta vazia (`valores: {}`), nunca erro para a tela.
 */
export async function assistenteModeloPreenchidoHandler(req: Request, res: Response): Promise<void> {
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  const vazio: Preenchimento = { origem: 'nenhuma', valores: {} };
  if (!modeloPreenchidoLigado()) {
    res.set('Cache-Control', 'no-store').json(vazio);
    return;
  }
  const corpo = (req.body ?? {}) as { conversa?: unknown; modelo?: unknown; corpo?: unknown };
  const conversa = Number(corpo.conversa);
  if (!Number.isInteger(conversa) || conversa <= 0 || typeof corpo.modelo !== 'string' || corpo.modelo.length > 200) {
    res.status(400).json({ error: 'pedido inválido' });
    return;
  }
  try {
    const { lida, caixa } = await leituraComLogin(a.c, a.sessao).conversa(conversa);
    const r = await preenchimentoDaConversa({ modelo: corpo.modelo, corpo: typeof corpo.corpo === 'string' ? corpo.corpo : undefined, lida, caixa, conta: a.c.conta?.conta, atendente: a.nome }, { unidade: (slug) => prisma.unit.findUnique({ where: { slug } }) });
    res.set('Cache-Control', 'no-store').json(r);
    return;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    if (status === 401 || status === 403 || status === 404) {
      res.status(404).json({ error: 'não consegui abrir esta conversa' });
      return;
    }
    logger.warn({ err: String(e), conversa }, 'assistente: modelo preenchido falhou');
    res.status(502).json({ error: 'não consegui ler agora' });
  }
}

/** A unidade da conversa (a da caixa; na conta de clínica sem caixa mapeada, a única da conta) + a regra dos valores. Separado do handler para testar sem Chatwoot nem banco. */
export async function preenchimentoDaConversa(
  p: { modelo: string; corpo?: string; lida: ConversaLida; caixa: number | null; conta: number | undefined; /** o nome de quem está logada: «Aqui é {{atendente}}» dos modelos da SDR */ atendente?: string | null; agora?: Date },
  deps: { unidade: (slug: string) => Promise<(Parameters<typeof dadosDaUnidadeDaRegua>[0]) | null> },
): Promise<Preenchimento> {
  // a unidade é a da CAIXA; sem caixa mapeada, só vale quando a conta tem UMA unidade (com duas, qualquer escolha seria palpite)
  const daConta = p.conta !== undefined ? unidadesDaConta(p.conta) : [];
  // `unidadeDaCaixa` (e não `CAIXAS_REGUA`): a caixa com lista de automações (o 0153) fica fora da régua, mas a clínica dela é conhecida — sem isso, numa conta com 2 unidades o modelo sairia vazio
  const slug = (p.caixa ? unidadeDaCaixa(p.caixa) : undefined) ?? (daConta.length === 1 ? daConta[0] : undefined);
  const unit = slug ? await deps.unidade(slug) : null;
  if (!slug || !unit) return { origem: 'nenhuma', valores: {} };
  const c = { id: p.lida.id, nome: p.lida.nome, etiquetas: p.lida.etiquetas, attrs: p.lida.attrs, criadaEm: new Date(0), atendente: p.atendente?.trim() || null, ultima: null };
  return preencherModelo({ modelo: p.modelo, corpo: p.corpo }, c, dadosDaUnidadeDaRegua(unit, slug, p.caixa), p.agora);
}
