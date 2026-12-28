/**
 * O relógio e as portas reais da REVISÃO DIÁRIA e dos SINAIS DE ERRO (`revisao-diaria.ts`, `sinal-de-erro.ts`). Roda só no líder (`server.ts`).
 *
 * Liga/desliga: automação `chatwoot-sinais-de-erro` (lista `CHATWOOT_SINAIS_SLUGS`, SÓ Parauapebas, nasce DESLIGADA).
 *   - seco:   lê o Chatwoot, acha os sinais, o juiz revisa e TUDO fica no banco (tela de leitura). Não manda zap nenhum.
 *   - ligado: o mesmo, e o resumo vai ao WhatsApp do João SE `REVISAO_DIARIA_WHATSAPP=ligado` (chave à parte, de propósito: ligar a revisão não
 *             liga o zap). O envio usa o MESMO caminho dos avisos do Joaoof (`joaoof/whatsapp-joao.ts`: só o número do João, nunca grupo, e só com
 *             `JOAOOF_LIGADO` e `JOAOOF_WHATSAPP` ligados). Sem eles, o resumo fica só na tela.
 *
 * Uma vez por dia: entre 7h e 12h de Belém, com um lease por dia, unidade E caixa (`revisao-diaria:AAAA-MM-DD:<slug>:<caixa>`; Parauapebas tem a caixa 2 e a 3). O lease do PASSO é curto (45 min):
 * se o processo morre no meio (deploy, reinício), o dono morto não segura o dia por 36 h — o próximo passo (10 min) retoma quando ele vence. Só depois
 * de o passo terminar o lease é renovado para 36 h (o dia está feito). Se o passo falha antes de mandar, o lease é solto e o próximo passo tenta de
 * novo; se o juiz deixou mais de 20% das mensagens sem veredito (revisão INCOMPLETA), solta o lease e tenta de novo (até 3 vezes no dia, só as
 * mensagens que faltam) e só na última manda o resumo, que diz «INCOMPLETA». Depois de mandar, não repete nunca (no máximo um resumo por dia).
 *
 * POR QUAL NÚMERO SAI O ZAP: pelo caminho do Joaoof (`joaoof/whatsapp-joao.ts` → `EVOLUTION_ALERT_URL`). Em produção isso hoje é a instância
 * «Suzanne - Relatorios», NÃO o 9103. Quem decide a instância é o João: `REVISAO_DIARIA_EVOLUTION_URL` (opcional, e `_VALUE` se a chave for outra) troca
 * só a instância desta revisão, sem mexer nos avisos do Joaoof; sem elas nada muda.
 *
 * Só LÊ o Chatwoot (listar conversas e mensagens, com o freio de fundo `baixa`). Não escreve em conversa, cartão, etiqueta nem etapa.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { env } from './env.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contextoDaCaixa, contextoDoAmbiente, contaChatwootDoAmbiente, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { classificarMensagem } from './crm-demora/regras.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { CAIXAS_REGUA } from './chatwoot-regua.js';
import { robosDaContaDaRegua } from './chatwoot-regua-worker.js';
import { tokenDoRobo } from './chatwoot-sofia-bot.js';
import { reivindicarLease, liberarLease } from './worker-lease.js';
import { chamarOpenAi } from './copiloto/openai.js';
import { enviarPelosCanais } from '../joaoof/whatsapp-joao.js';
import {
  estaNaHoraDaRevisao,
  hojeEmBelem,
  passoDaRevisao,
  type ConversaLida,
  type DepsDaRevisao,
  type ResultadoDoPasso,
} from './revisao-diaria.js';
import type { MensagemDaConversa } from './sinal-de-erro.js';

export const ID_SINAIS = 'chatwoot-sinais-de-erro';
/** Só o piloto: o catálogo (`automacoes.ts`) também diz `soNasUnidades`, mas aqui é a trava de verdade. */
export const UNIDADES_DA_REVISAO: readonly string[] = ['doutor-hernia-parauapebas'];
const PASSO_MS = 10 * 60_000;
/** o lease enquanto o passo roda: curto, para o dono morto não segurar o dia */
const TTL_DO_PASSO_MS = 45 * 60_000;
/** o lease depois de o dia estar feito */
const TTL_DO_LEASE_MS = 36 * 3_600_000;
/** Teto de conversas lidas por passo e de páginas da listagem (25 por página): a revisão não pode virar a maior consumidora do Chatwoot. */
export const MAX_CONVERSAS = 400;
const MAX_PAGINAS = 20;
const MAX_PAGINAS_DE_MENSAGENS = 6;
const PAUSA_ENTRE_LEITURAS_MS = 120;
/** o conector grava o disparo e manda a mensagem quase juntos; passou disso, não é a mesma */
const FOLGA_DA_REGRA_MS = 120_000;
const MODELO_PADRAO = 'gpt-4o-mini';

/**
 * A regra da régua cuja decisão está mais perto (até `FOLGA_DA_REGRA_MS`) da hora da mensagem. Ignora o registro do PORTÃO (`cerebro:<regra>`, o
 * `chatwoot-um-cerebro` grava na mesma tabela a decisão dele): ele não é a mensagem que o paciente recebeu e, mais perto no tempo, roubaria a regra.
 */
export function regraMaisProxima(lista: ReadonlyArray<{ em: number; regra: string }> | undefined, emMs: number): string | null {
  if (!lista) return null;
  let melhor: { d: number; regra: string } | null = null;
  for (const r of lista) {
    if (r.regra.startsWith('cerebro:')) continue;
    const d = Math.abs(r.em - emMs);
    if (d <= FOLGA_DA_REGRA_MS && (!melhor || d < melhor.d)) melhor = { d, regra: r.regra };
  }
  return melhor?.regra ?? null;
}

export function estadoDaRevisao(slug: string, e: NodeJS.ProcessEnv = process.env): Estado {
  if (!UNIDADES_DA_REVISAO.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_SINAIS, e.CHATWOOT_SINAIS_SLUGS);
}

/** O zap ao João é uma chave à parte: só `ligado` (ou 1/true/sim) liga. */
export function zapDaRevisaoLigado(e: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(e.REVISAO_DIARIA_WHATSAPP ?? '').trim().toLowerCase();
  return v === 'ligado' || v === '1' || v === 'true' || v === 'sim';
}

/** O modelo do juiz: o `JUDGE_MODEL` da rede, desde que seja um modelo da OpenAI (esta revisão chama a API da OpenAI). */
export function modeloDoJuiz(e: NodeJS.ProcessEnv = process.env): string {
  const m = String(e.REVISAO_DIARIA_MODELO ?? e.JUDGE_MODEL ?? '').trim();
  // só nomes da OpenAI (gpt-…, o1/o3…, chatgpt-…): «claude-…», «gemini-…» na API deles é 404 e deixaria o juiz mudo o dia inteiro
  return /^(gpt-|chatgpt-|o\d)/i.test(m) ? m : MODELO_PADRAO;
}

const pausa = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const epoch = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** As mensagens públicas de uma conversa, classificadas (quem é quem), em ordem de tempo, para trás até `desdeSeg`. Até 6 páginas de 20; bateu no teto, avisa no log. */
async function mensagensDaConversa(ctx: ContextoChatwoot, conversa: number, robos: ReadonlySet<number>, conectorEhSofia: boolean, desdeSeg: number): Promise<MensagemDaConversa[]> {
  const cruas: unknown[] = [];
  let antes: number | null = null;
  for (let pagina = 0; pagina < MAX_PAGINAS_DE_MENSAGENS; pagina++) {
    const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`, { query: antes ? { before: String(antes) } : {}, baixa: true, origem: 'revisao-diaria' })) as { payload?: unknown[] } | null;
    const lote = Array.isArray(r?.payload) ? r.payload : [];
    if (lote.length === 0) break;
    cruas.push(...lote);
    const maisAntiga = Math.min(...lote.map((m) => epoch((m as { created_at?: unknown }).created_at)).filter((x) => x > 0));
    antes = Math.min(...lote.map((m) => Number((m as { id?: unknown }).id)).filter((x) => Number.isFinite(x)));
    if (!Number.isFinite(maisAntiga) || maisAntiga <= desdeSeg || !Number.isFinite(antes)) break;
    if (pagina === MAX_PAGINAS_DE_MENSAGENS - 1) logger.warn({ conversa }, 'revisao-diaria: a conversa tem mais mensagens que o teto de leitura — as mais antigas ficam de fora');
  }
  const saida: MensagemDaConversa[] = [];
  const vistos = new Set<number>();
  for (const m of cruas as Array<{ id?: unknown; content?: unknown }>) {
    const id = Number(m.id);
    if (!Number.isInteger(id) || vistos.has(id)) continue;
    const c = classificarMensagem(m, robos, conectorEhSofia);
    if (!c || c.papel === 'passagem') continue;
    vistos.add(id);
    saida.push({ id, papel: c.papel, em: c.em, texto: typeof m.content === 'string' ? m.content.trim() : '' });
  }
  return saida.sort((a, b) => a.em.getTime() - b.em.getTime());
}

/** As portas reais de UMA caixa. `regras` é preenchido na leitura (a decisão da régua mais próxima da hora da mensagem). */
export function depsReaisDaCaixa(p: { slug: string; caixa: number; ctx: ContextoChatwoot }): DepsDaRevisao {
  const regras = new Map<number, Array<{ em: number; regra: string }>>();
  /** conversas ativas que a última leitura NÃO leu (teto ou erro): o resumo não pode dizer «✅» com elas de fora */
  let naoLidas = 0;
  const modelo = modeloDoJuiz();
  const chamarModelo = chamarOpenAi(env.OPENAI_API_KEY, modelo);
  return {
    async lerConversas({ ativasDesde, mensagensDesde }) {
      const lidas = await paginasDaCaixa(p.ctx, p.caixa, { maxPaginas: MAX_PAGINAS, validadeMs: 5 * 60_000, origem: 'revisao-diaria' });
      const ativas = lidas.paginas
        .flat()
        .map((c) => c as { id?: unknown; last_activity_at?: unknown; timestamp?: unknown; custom_attributes?: Record<string, unknown> })
        .filter((c) => Number.isInteger(Number(c.id)) && epoch(c.last_activity_at ?? c.timestamp) * 1000 >= ativasDesde.getTime());
      // listagem VAZIA numa caixa de atendimento não é «dia sem conversa»: é leitura que falhou (Chatwoot fora, resposta nula). Falha o passo, que tenta de novo.
      if (lidas.paginas.flat().length === 0 && !lidas.historicoFora) throw new Error('a listagem de conversas do Chatwoot veio vazia');
      naoLidas = Math.max(0, ativas.length - MAX_CONVERSAS);
      // a listagem parou no teto de páginas E tudo o que ela trouxe ainda é ativo desde ontem: há conversa ativa depois do corte (conta ao menos 1)
      if (lidas.truncada && ativas.length === lidas.paginas.flat().length) naoLidas += 1;
      if (lidas.truncada || ativas.length > MAX_CONVERSAS) {
        logger.warn({ lidas: lidas.paginas.flat().length, ativas: ativas.length, teto: MAX_CONVERSAS, truncada: lidas.truncada }, 'revisao-diaria: mais conversas ativas que o teto — as de atividade mais antiga ficam de fora hoje');
      }
      ativas.splice(MAX_CONVERSAS);
      // a decisão da régua de cada mensagem do conector: uma consulta só para a caixa inteira
      const disparos = await prisma.chatwootReguaDisparo.findMany({
        where: { caixa: p.caixa, modo: 'ligado', criadoEm: { gte: new Date(mensagensDesde.getTime() - 3_600_000) }, NOT: { regra: { startsWith: 'cerebro:' } } },
        select: { conversationId: true, regra: true, criadoEm: true },
      });
      for (const d of disparos) {
        const lista = regras.get(d.conversationId) ?? [];
        lista.push({ em: d.criadoEm.getTime(), regra: d.regra });
        regras.set(d.conversationId, lista);
      }
      const robos = await robosDaContaDaRegua(p.ctx);
      const conectorEhSofia = estadoDaAutomacao(p.slug, 'chatwoot-ia', process.env.CHATWOOT_IA_SLUGS) === 'ligado' && !tokenDoRobo();
      const saida: ConversaLida[] = [];
      for (const c of ativas) {
        const id = Number(c.id);
        try {
          const mensagens = await mensagensDaConversa(p.ctx, id, robos, conectorEhSofia, Math.floor(mensagensDesde.getTime() / 1000));
          const ca = c.custom_attributes ?? {};
          const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
          saida.push({ id, mensagens, fatos: { data_consulta: txt(ca.data_consulta), hora_consulta: txt(ca.hora_consulta), situacao_consulta: txt(ca.situacao_consulta) } });
        } catch (err) {
          naoLidas += 1;
          logger.warn({ err: String(err), conversa: id }, 'revisao-diaria: não consegui ler a conversa — pulo');
        }
        await pausa(PAUSA_ENTRE_LEITURAS_MS);
      }
      return saida;
    },
    conversasNaoLidas: () => naoLidas,
    regraDaMensagem(conversationId, em) {
      return regraMaisProxima(regras.get(conversationId), em.getTime());
    },
    async julgar(pedido) {
      return (await chamarModelo({ system: pedido.system, user: pedido.user })).texto;
    },
    async gravarSinais(sinais) {
      const r = await prisma.chatwootSinalDeErro.createMany({
        skipDuplicates: true,
        data: sinais.map((s) => ({
          caixa: p.caixa,
          conversationId: s.conversationId,
          respostaId: s.respostaId,
          respostaEm: s.respostaEm,
          textoResposta: s.textoResposta.slice(0, 2000),
          categorias: s.categorias,
          automaticaId: s.automaticaId,
          automaticaPapel: s.automaticaPapel,
          regra: s.regra,
          textoAutomatico: s.textoAutomatico.slice(0, 2000),
          minutosDepois: s.minutosDepois,
        })),
      });
      return r.count;
    },
    async gravarRevisoes(dia, linhas) {
      await prisma.chatwootRevisaoDiaria.createMany({
        skipDuplicates: true,
        data: linhas.map((l) => ({
          dia,
          caixa: p.caixa,
          conversationId: l.conversationId,
          mensagemId: l.mensagemId,
          mensagemEm: l.mensagemEm,
          papel: l.papel,
          regra: l.regra,
          textoAutomatico: l.texto.slice(0, 2000),
          veredito: l.v.veredito,
          motivos: l.v.motivos,
          explicacao: l.v.explicacao,
        })),
      });
    },
    linkDaConversa(conversationId) {
      const c = p.ctx.conta;
      return c ? `${c.url}/app/accounts/${c.conta}/conversations/${conversationId}` : null;
    },
    async revisoesDoDia(dia) {
      const linhas = await prisma.chatwootRevisaoDiaria.findMany({ where: { caixa: p.caixa, dia }, select: { conversationId: true, regra: true, veredito: true, motivos: true } });
      return linhas.map((l) => ({ conversationId: l.conversationId, regra: l.regra, veredito: l.veredito, motivos: l.motivos }));
    },
    async jaRevisadas(ids) {
      if (ids.length === 0) return new Set();
      const feitas = await prisma.chatwootRevisaoDiaria.findMany({ where: { caixa: p.caixa, conversationId: { in: ids } }, select: { conversationId: true, mensagemId: true } });
      return new Set(feitas.map((f) => `${f.conversationId}:${f.mensagemId}`));
    },
  };
}

export interface DepsDoRelogio {
  agora: () => Date;
  unidades: () => Array<{ slug: string; caixa: number }>;
  estado: (slug: string) => Estado;
  depsDaCaixa: (slug: string, caixa: number) => DepsDaRevisao | null;
  reivindicar: (nome: string, ttlMs: number) => Promise<'minha' | 'de-outro' | 'erro'>;
  liberar: (nome: string) => Promise<void>;
  enviarAoJoao: (texto: string) => Promise<boolean>;
  zapLigado: () => boolean;
}

export type DesfechoDaUnidade = 'fora-da-hora' | 'desligado' | 'sem-lease' | 'lease-com-erro' | 'revisada' | 'revisada-e-enviada' | 'incompleta' | 'falhou';

/** A unidade pode ter MAIS DE UMA caixa (Parauapebas: a 2 de Evolution quase parada e a 3 de Cloud, a real). Tudo do passo é por unidade E caixa. */
export const chaveDaCaixa = (u: { slug: string; caixa: number }): string => `${u.slug}:${u.caixa}`;

/** Um passo do relógio para uma unidade e caixa. Exportado e com as portas injetadas para o teste. */
export async function passoDaUnidade(d: DepsDoRelogio, u: { slug: string; caixa: number }, o: { ultimaTentativa?: boolean; haOutrasCaixas?: boolean } = {}): Promise<{ desfecho: DesfechoDaUnidade; resultado?: ResultadoDoPasso }> {
  const agora = d.agora();
  if (!estaNaHoraDaRevisao(agora)) return { desfecho: 'fora-da-hora' };
  const modo = d.estado(u.slug);
  if (modo === 'desligado') return { desfecho: 'desligado' };
  const deps = d.depsDaCaixa(u.slug, u.caixa);
  if (!deps) return { desfecho: 'falhou' };
  const nome = `revisao-diaria:${hojeEmBelem(agora)}:${chaveDaCaixa(u)}`;
  const lease = await d.reivindicar(nome, TTL_DO_PASSO_MS);
  // 'de-outro' = outro processo cuida do dia; 'erro' = o banco falhou agora: NÃO é «resolvido», o próximo passo (10 min) tenta de novo
  if (lease === 'erro') return { desfecho: 'lease-com-erro' };
  if (lease !== 'minha') return { desfecho: 'sem-lease' };
  let resultado: ResultadoDoPasso;
  try {
    resultado = await passoDaRevisao(deps, { agora, unidade: `${u.slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')} · caixa ${u.caixa}` });
  } catch (err) {
    logger.error({ err: String(err), slug: u.slug, caixa: u.caixa }, 'revisao-diaria: o passo falhou antes de terminar — libero o lease e tento no próximo');
    await d.liberar(nome);
    return { desfecho: 'falhou' };
  }
  // o juiz deixou mais de 20% sem veredito: ainda não dá para dizer «sem erro». Solta o lease e o próximo passo refaz SÓ o que falta; na última
  // tentativa do dia o resumo sai mesmo, dizendo «INCOMPLETA»
  if (resultado.incompleta && !o.ultimaTentativa) {
    logger.warn({ slug: u.slug, caixa: u.caixa, revisadas: resultado.revisadas, semVeredito: resultado.semVeredito }, 'revisao-diaria: revisão incompleta (juiz sem resposta em mais de 20%) — solto o lease e tento de novo');
    await d.liberar(nome);
    return { desfecho: 'incompleta', resultado };
  }
  // o dia está feito: segura-o por 36 h (o lease do passo era curto de propósito)
  let renovado = await d.reivindicar(nome, TTL_DO_LEASE_MS);
  // erro de banco na renovação: tenta mais uma vez. Se ainda assim falhar, o resumo sai (perdê-lo é pior); o `resolvido` em memória impede este processo de repetir
  if (renovado === 'erro') renovado = await d.reivindicar(nome, TTL_DO_LEASE_MS);
  if (renovado === 'erro') logger.error({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: não consegui renovar o lease do dia (banco) — mando o resumo mesmo assim');
  // o passo passou dos 45 min e outro processo assumiu o lease vencido: ele manda o resumo, este não manda um segundo
  if (renovado === 'de-outro') {
    logger.warn({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: o lease do dia passou para outro processo durante o passo — não envio o resumo');
    return { desfecho: 'sem-lease', resultado };
  }
  // a caixa SEM NADA (0 conversas lidas, 0 mensagens, 0 sinais) quando a unidade tem outra caixa: não manda um «✅» vazio por ela, a caixa real fala por si
  if (o.haOutrasCaixas && !resultado.incompleta && resultado.conversasLidas === 0 && resultado.candidatas === 0 && resultado.sinaisNovos === 0 && resultado.suspeitas === 0) {
    logger.info({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: caixa sem conversa ativa ontem — sem resumo próprio (a outra caixa da unidade fala por ela)');
    return { desfecho: 'revisada', resultado };
  }
  if (modo === 'ligado' && d.zapLigado()) {
    const ok = await d.enviarAoJoao(resultado.texto).catch(() => false);
    if (!ok) logger.warn({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: o resumo não saiu pelo WhatsApp do João (Joaoof/WhatsApp desligado ou sem destino) — fica só na tela');
    return { desfecho: ok ? 'revisada-e-enviada' : 'revisada', resultado };
  }
  return { desfecho: 'revisada', resultado };
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;
/** unidade:caixa → dia já resolvido (em memória; o lease cobre reinício e outro processo) */
const resolvido = new Map<string, string>();
/** `unidade:caixa|dia` → quantas vezes o passo falhou hoje (3 e desiste até amanhã: um erro fixo não pode gastar o modelo o dia todo) */
const falhas = new Map<string, number>();
const MAX_FALHAS_POR_DIA = 3;
const semLeaseAvisado = new Set<string>();
/** `unidade:caixa` → só tenta de novo depois deste instante (as 3 tentativas do dia não podem se esgotar em 20 min por uma indisponibilidade passageira) */
const esperarAte = new Map<string, number>();
export const ESPERA_ENTRE_TENTATIVAS_MS = 30 * 60_000;

/**
 * O ambiente que o envio enxerga: igual ao do processo, com a URL da instância trocada se `REVISAO_DIARIA_EVOLUTION_URL` estiver definida (e a chave
 * dela, `REVISAO_DIARIA_EVOLUTION_VALUE`, se a instância nova não usar a mesma). Sem as variáveis, devolve o ambiente como está.
 */
export function envDoZap(e: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const url = String(e.REVISAO_DIARIA_EVOLUTION_URL ?? '').trim();
  if (!url) return e;
  const valor = String(e.REVISAO_DIARIA_EVOLUTION_VALUE ?? '').trim();
  return { ...e, EVOLUTION_ALERT_URL: url, ...(valor ? { EVOLUTION_ALERT_VALUE: valor } : {}) };
}

function relogioReal(): DepsDoRelogio {
  const ctx = contextoDoAmbiente();
  return {
    agora: () => new Date(),
    unidades: () =>
      Object.entries(CAIXAS_REGUA)
        .filter(([, slug]) => UNIDADES_DA_REVISAO.includes(slug))
        .map(([caixa, slug]) => ({ slug, caixa: Number(caixa) })),
    estado: (slug) => estadoDaRevisao(slug),
    depsDaCaixa: (_slug, caixa) => {
      const c = ctx ? contextoDaCaixa(ctx, caixa) : null;
      return c ? depsReaisDaCaixa({ slug: _slug, caixa, ctx: c }) : null;
    },
    reivindicar: (nome, ttl) => reivindicarLease(nome, undefined, ttl),
    liberar: (nome) => liberarLease(nome),
    // o MESMO caminho dos avisos do Joaoof; o Telegram fica de fora (o pedido é o WhatsApp do João)
    // a instância do zap pode ser trocada só para esta revisão (`REVISAO_DIARIA_EVOLUTION_URL`); sem ela, o mesmo caminho dos avisos do Joaoof
    enviarAoJoao: (texto) => enviarPelosCanais(texto, { telegram: async () => false, env: envDoZap() }),
    zapLigado: () => zapDaRevisaoLigado(),
  };
}

export async function talvezRevisar(d: DepsDoRelogio = relogioReal()): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const hoje = hojeEmBelem(d.agora());
    for (const u of d.unidades()) {
      const caixaKey = chaveDaCaixa(u);
      if (resolvido.get(caixaKey) === hoje) continue;
      const chaveDaFalha = `${caixaKey}|${hoje}`;
      if ((falhas.get(chaveDaFalha) ?? 0) >= MAX_FALHAS_POR_DIA) continue;
      if ((esperarAte.get(chaveDaFalha) ?? 0) > d.agora().getTime()) continue;
      const tentativas = falhas.get(chaveDaFalha) ?? 0;
      const r = await passoDaUnidade(d, u, { ultimaTentativa: tentativas >= MAX_FALHAS_POR_DIA - 1, haOutrasCaixas: d.unidades().filter((x) => x.slug === u.slug).length > 1 });
      if (r.desfecho === 'falhou' || r.desfecho === 'incompleta') {
        falhas.set(chaveDaFalha, tentativas + 1);
        esperarAte.set(chaveDaFalha, d.agora().getTime() + ESPERA_ENTRE_TENTATIVAS_MS);
      }
      // «sem-lease» NÃO é «resolvido»: o dono do lease pode ter morrido no meio do passo, e o lease dele vence em 45 min — o próximo passo retoma
      if (r.desfecho === 'sem-lease' && !semLeaseAvisado.has(chaveDaFalha)) {
        semLeaseAvisado.add(chaveDaFalha);
        logger.info({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: o lease do dia é de outro processo — espero (se ele morreu, assumo quando vencer)');
      }
      if (r.desfecho === 'revisada' || r.desfecho === 'revisada-e-enviada') resolvido.set(caixaKey, hoje);
      if (r.desfecho === 'falhou' && tentativas + 1 >= MAX_FALHAS_POR_DIA) {
        logger.error({ slug: u.slug, caixa: u.caixa }, 'revisao-diaria: o passo falhou 3 vezes hoje — desisto até amanhã');
        // o silêncio não pode parecer «dia limpo»: avisa o João (só se a revisão está ligada e o zap também)
        if (d.estado(u.slug) === 'ligado' && d.zapLigado()) {
          await d.enviarAoJoao(`A revisão de ontem NÃO rodou (${u.slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')} · caixa ${u.caixa}): o passo falhou 3 vezes hoje. Isto NÃO quer dizer que ontem não teve erro. Olhe o log do servidor.`).catch(() => false);
        }
      }
      if (r.resultado) logger.info({ slug: u.slug, desfecho: r.desfecho, ...{ ...r.resultado, texto: undefined } }, 'revisao-diaria: passo concluído');
    }
  } catch (err) {
    logger.error({ err: String(err) }, 'revisao-diaria: passo falhou');
  } finally {
    rodando = false;
  }
}

export function startRevisaoDiariaWorker(): void {
  if (timer) return;
  if (!contaChatwootDoAmbiente()) {
    logger.info('revisao-diaria: sem conta do Chatwoot no ambiente — worker não iniciado');
    return;
  }
  timer = setInterval(() => void talvezRevisar(), PASSO_MS);
  timer.unref?.();
  logger.info({ passoMs: PASSO_MS, zap: zapDaRevisaoLigado() }, 'revisao-diaria: worker ligado (cada unidade só roda se a automação estiver em seco/ligado)');
}

export function stopRevisaoDiariaWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
