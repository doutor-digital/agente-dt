/**
 * O relógio e as ligações reais da «Sofia retoma» (a regra está em `chatwoot-sofia-retomada.ts`): lê o Registro, usa as MESMAS portas e a MESMA memória da conta que o receptor
 * de eventos do Chatwoot usa (`estadoDoReceptor`) e roda a rodada normal da Sofia (`rodarSofia`) dentro deste processo. Só o processo que tem a liderança dos workers a inicia.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { caixasDaAutomacao, contaDaUnidade, sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { estadoDoReceptor, ID_IA, rodarSofia } from './chatwoot-ia.js';
import { DONO, estadoDosWorkers, quemLidera } from './worker-lease.js';
import {
  ENTRE_RETOMADAS_DA_CONVERSA_MS,
  ID_RETOMADA,
  POR_UNIDADE_POR_DIA,
  TETO_DE_EVENTOS_LIDOS,
  TIPO_DA_MARCA,
  TIPO_DA_MARCA_PAUSADA,
  TIPO_DA_MARCA_SECA,
  varrerRetomada,
  type DepsDaRetomada,
  type ResultadoDaMarca,
  type ResumoDaVarredura,
  type UnidadeDaRetomada,
} from './chatwoot-sofia-retomada.js';

/** de quanto em quanto tempo a varredura roda */
export const VARREDURA_DA_RETOMADA_MS = 5 * 60_000;
/** a primeira, depois de subir: dá tempo ao banco de automações, à configuração das caixas e à retomada da vigia «Sofia parou» (90 s) */
const PRIMEIRA_MS = 4 * 60_000;

/** O pedaço do banco que a marca usa (o teste troca por um falso). */
export interface BancoDaMarca {
  $transaction<T>(fn: (tx: TransacaoDaMarca) => Promise<T>): Promise<T>;
}
export interface TransacaoDaMarca {
  $executeRaw(strings: TemplateStringsArray, ...valores: unknown[]): Promise<unknown>;
  sofiaEvento: {
    count(a: { where: { unitSlug: string; tipo: { in: string[] }; criadoEm: { gte: Date } } }): Promise<number>;
    findFirst(a: { where: { unitSlug: string; conversa: number; tipo: { in: string[] }; criadoEm: { gte: Date } }; select: { id: true } }): Promise<{ id: string } | null>;
    create(a: { data: { unitSlug: string; conversa: number; tipo: string; nome: string; detalhe: string } }): Promise<unknown>;
  };
}

/**
 * A marca, ATÔMICA entre processos: dentro de uma transação pega `pg_advisory_xact_lock` da unidade e da (unidade, conversa), confere a marca das últimas 24 h e o teto da unidade e só então grava. Dois processos
 * varrendo juntos (lease fail-open depois de 3 erros de banco, deploy start-first, varredura que sobrevive ao `stop`) não passam os dois: o segundo espera o lock, vê a marca do primeiro e desiste.
 * No seco a marca real também barra (a conversa já retomada de verdade não é «retomaria»); a seca só barra o seco, e o teto conta o tipo do próprio modo.
 */
export async function marcarComTrava(db: BancoDaMarca, m: { slug: string; conversa: number; tipo: string; nome: string; detalhe: string }, agora: number): Promise<ResultadoDaMarca> {
  const desde = new Date(agora - ENTRE_RETOMADAS_DA_CONVERSA_MS);
  const tiposQueBarram = m.tipo === TIPO_DA_MARCA_SECA ? [TIPO_DA_MARCA, TIPO_DA_MARCA_SECA] : [TIPO_DA_MARCA];
  return db.$transaction(async (tx) => {
    // primeiro a trava da UNIDADE (duas conversas da mesma unidade, em dois processos, não passam juntas do teto de 30/dia), depois a da conversa; sempre nesta ordem, então nunca há deadlock
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ID_RETOMADA}:${m.slug}`}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ID_RETOMADA}:${m.slug}:${m.conversa}`}))`;
    if (await tx.sofiaEvento.findFirst({ where: { unitSlug: m.slug, conversa: m.conversa, tipo: { in: tiposQueBarram }, criadoEm: { gte: desde } }, select: { id: true } })) return 'ja-retomada';
    if ((await tx.sofiaEvento.count({ where: { unitSlug: m.slug, tipo: { in: [m.tipo] }, criadoEm: { gte: desde } } })) >= POR_UNIDADE_POR_DIA) return 'teto-da-unidade-por-dia';
    await tx.sofiaEvento.create({ data: { unitSlug: m.slug, conversa: m.conversa, tipo: m.tipo, nome: m.nome, detalhe: m.detalhe } });
    return 'gravada';
  });
}

/** Este processo lidera os workers AGORA? Com lease: o banco confirma que o dono sou eu e que não venceu; sem lease (banco fora de ar, fail-open) vale o que o supervisor diz. */
export async function souOLider(): Promise<boolean> {
  const e = estadoDosWorkers();
  if (!e?.lider) return false;
  if (e.modo === 'sem-lease') return true;
  const l = await quemLidera();
  return !!l && l.owner === DONO && !l.vencido;
}

/** A chave desta unidade (catálogo): desligada por padrão. */
export const estadoDaRetomada = (slug: string, env: NodeJS.ProcessEnv = process.env) => estadoDaAutomacao(slug, ID_RETOMADA, env.CHATWOOT_SOFIA_RETOMADA_SLUGS);

/** Por unidade, as caixas em que a Sofia atende E que listam a retomada (caixa com lista de automações sem ela fica de fora; caixa «só equipe» também: a Sofia não responde paciente nela). */
export function unidadesDaRetomada(): UnidadeDaRetomada[] {
  const daSofia = caixasDaAutomacao(ID_IA);
  const daRetomada = caixasDaAutomacao(ID_RETOMADA);
  const porSlug = new Map<string, Set<number>>();
  for (const [caixa, slug] of Object.entries(daRetomada)) {
    if (daSofia[Number(caixa)] !== slug) continue;
    if (sofiaSoEquipeNaCaixa(Number(caixa))) continue;
    porSlug.set(slug, (porSlug.get(slug) ?? new Set()).add(Number(caixa)));
  }
  return [...porSlug].map(([slug, caixas]) => ({ slug, caixas }));
}

export function depsReais(e: NodeJS.ProcessEnv = process.env): DepsDaRetomada {
  return {
    agora: () => Date.now(),
    unidades: unidadesDaRetomada,
    estado: (slug) => estadoDaRetomada(slug, e),
    eventos: (slugs, desde) =>
      prisma.sofiaEvento.findMany({
        where: { unitSlug: { in: slugs }, criadoEm: { gte: desde }, tipo: { notIn: ['ofereceu', 'alerta-parou', 'espera-perdida'] } },
        orderBy: { criadoEm: 'desc' },
        take: TETO_DE_EVENTOS_LIDOS,
        select: { unitSlug: true, conversa: true, tipo: true, nome: true, detalhe: true, criadoEm: true },
      }),
    // a conta de cada unidade vem da configuração dela (`null` = a do ambiente); unidade ou conta que o servidor não conhece fica de fora — nunca cai na conta de outra clínica
    conta: (slug) => {
      const daUnidade = contaDaUnidade(slug);
      if (daUnidade === undefined) return null;
      const conta = daUnidade ?? contaChatwootDoAmbiente(e)?.conta;
      const estado = conta ? estadoDoReceptor(conta, e) : null;
      return estado ? { portas: estado.portas, mem: estado.mem } : null;
    },
    marcar: (m) => marcarComTrava(prisma as unknown as BancoDaMarca, m, Date.now()),
    adiar: async (m) => {
      await prisma.sofiaEvento.create({ data: { unitSlug: m.slug, conversa: m.conversa, tipo: TIPO_DA_MARCA_PAUSADA, nome: 'unidade-pausada', detalhe: m.detalhe } });
    },
    lider: souOLider,
    rodar: (m, conta) => rodarSofia(m, conta.portas, conta.mem),
  };
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** Uma varredura (duas nunca andam ao mesmo tempo: uma rodada da Sofia leva segundos). Nunca lança. */
export async function varrerAgora(deps: DepsDaRetomada = depsReais()): Promise<ResumoDaVarredura | null> {
  if (rodando) return null;
  rodando = true;
  try {
    const r = await varrerRetomada(deps);
    // só quando houve o que contar: conversa lida (no máximo 1 vez por hora cada), retomada, «retomaria» ou Registro ilegível — nunca a cada 5 min por candidata já descartada
    if (r.lidas || r.retomadas || r.simuladas || r.semRegistro) logger.info({ ...r }, `${ID_RETOMADA}: varredura`);
    return r;
  } finally {
    rodando = false;
  }
}

export function startChatwootSofiaRetomadaWorker(): void {
  if (timer) return;
  primeira = setTimeout(() => void varrerAgora(), PRIMEIRA_MS);
  primeira.unref();
  timer = setInterval(() => void varrerAgora(), VARREDURA_DA_RETOMADA_MS);
  timer.unref();
  logger.info(`${ID_RETOMADA}: worker iniciado (a chave de cada unidade nasce desligada)`);
}

export function stopChatwootSofiaRetomadaWorker(): void {
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
