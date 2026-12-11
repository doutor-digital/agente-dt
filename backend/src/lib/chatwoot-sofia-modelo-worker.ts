/**
 * O relógio e as ligações reais da «Sofia escolhe o modelo» (a regra está em `chatwoot-sofia-modelo.ts`): lê o Registro, usa as MESMAS portas e a MESMA memória da conta que o receptor
 * do Chatwoot usa, lê os modelos aprovados da caixa pelo mesmo caminho da régua e manda o modelo pelo mesmo formato (`template_params`) da régua. Só o processo que lidera os workers a inicia.
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { caixasCloudDaAutomacao, caixasDaAutomacao, contaDaUnidade } from './chatwoot-unidades.js';
import { leitorDoCrmDoAmbiente } from './instagram-credencial.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { estadoDoReceptor, ID_IA } from './chatwoot-ia.js';
import { DONO, estadoDosWorkers, quemLidera } from './worker-lease.js';
import { chatDoChatwoot, dadosDaUnidadeDaRegua, paramsDoTemplate } from './chatwoot-regua-worker.js';
import { IDIOMA_TEMPLATE } from './chatwoot-regua.js';
import { ultimoPedidoDeSaidaDoContato } from './disparo/chatwoot/mensagens.js';
import { chamarAnthropic } from './cadastro-triagem-ia.js';
import { calculateCost } from '../services/openai.service.js';
import {
  ID_MODELO,
  POR_UNIDADE_POR_DIA,
  ENTRE_ENVIOS_DA_CONVERSA_MS,
  JANELA_DO_TETO_DA_CLINICA_MS,
  TETO_DE_EVENTOS_LIDOS,
  TIPOS_DESTA_AUTOMACAO,
  TIPO_DO_REGISTRO,
  TIPO_DO_REGISTRO_SECO,
  modeloChegouNaMeta,
  DIAS_DO_MES_DO_PACIENTE,
  DIAS_ENTRE_MODELOS_DO_PACIENTE,
  varrerModelo,
  type DepsDoModelo,
  type ResultadoDaReserva,
  type ResumoDaVarredura,
  type UnidadeDoModelo,
} from './chatwoot-sofia-modelo.js';
import { TIPOS_DA_RODADA } from './chatwoot-sofia-retomada.js';

/** de quanto em quanto tempo a varredura roda */
export const VARREDURA_DO_MODELO_MS = 10 * 60_000;
/** a primeira, depois de subir: dá tempo ao banco de automações e à configuração das caixas */
const PRIMEIRA_MS = 5 * 60_000;

/** Haiku 5.5: escolher UM nome de uma lista de ≤ 6 é trabalho de classificação; o mesmo modelo barato da triagem e da perda-ia. */
export const MODELO_DA_ESCOLHA = process.env.SOFIA_MODELO_ESCOLHA_MODELO?.trim() || 'claude-haiku-5-5';
export const MAX_TOKENS_DA_ESCOLHA = 250;
export const TIMEOUT_DA_ESCOLHA_MS = 25_000;

/** O pedaço do banco que a reserva usa (o teste troca por um falso). */
export interface BancoDaReserva {
  $transaction<T>(fn: (tx: TransacaoDaReserva) => Promise<T>): Promise<T>;
}
export interface TransacaoDaReserva {
  $executeRaw(strings: TemplateStringsArray, ...valores: unknown[]): Promise<unknown>;
  sofiaEvento: {
    count(a: { where: { unitSlug: string; tipo: string; nome: string; criadoEm: { gte: Date } } }): Promise<number>;
    findFirst(a: { where: { unitSlug: string; conversa: number; tipo: string; nome: string; criadoEm: { gte: Date } }; select: { id: true } }): Promise<{ id: string } | null>;
    create(a: { data: { unitSlug: string; conversa: number; tipo: string; nome: string; detalhe: string } }): Promise<unknown>;
  };
}

/**
 * A reserva, ATÔMICA entre processos: dentro de uma transação pega `pg_advisory_xact_lock` da unidade e da (unidade, conversa), confere o `enviar` dos últimos 3 dias da conversa e o teto
 * da clínica nas últimas 24 h e só então grava. Dois processos varrendo juntos não passam os dois. O seco só barra o seco (e o real já mandado também o barra); o real só conta o real.
 */
export async function reservarComTrava(db: BancoDaReserva, m: { slug: string; conversa: number; tipo: string; nome: string; detalhe: string }, agora: number): Promise<ResultadoDaReserva> {
  const desdeDaConversa = new Date(agora - ENTRE_ENVIOS_DA_CONVERSA_MS); // 1 modelo por paciente a cada 3 dias (aqui, por conversa: o Registro)
  const desdeDoDia = new Date(agora - JANELA_DO_TETO_DA_CLINICA_MS); // o teto da clínica é por dia (as últimas 24 h)
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ID_MODELO}:${m.slug}`}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ID_MODELO}:${m.slug}:${m.conversa}`}))`;
    const tiposQueBarram = m.tipo === TIPO_DO_REGISTRO_SECO ? [TIPO_DO_REGISTRO, TIPO_DO_REGISTRO_SECO] : [TIPO_DO_REGISTRO];
    for (const tipo of tiposQueBarram) {
      if (await tx.sofiaEvento.findFirst({ where: { unitSlug: m.slug, conversa: m.conversa, tipo, nome: 'enviar', criadoEm: { gte: desdeDaConversa } }, select: { id: true } })) return 'ja-decidida';
    }
    if ((await tx.sofiaEvento.count({ where: { unitSlug: m.slug, tipo: m.tipo, nome: 'enviar', criadoEm: { gte: desdeDoDia } } })) >= POR_UNIDADE_POR_DIA) return 'teto-da-unidade-por-dia';
    await tx.sofiaEvento.create({ data: { unitSlug: m.slug, conversa: m.conversa, tipo: m.tipo, nome: m.nome, detalhe: m.detalhe } });
    return 'gravada';
  });
}

/** Este processo lidera os workers AGORA? (a mesma conferência da retomada: o banco confirma que o dono sou eu e que não venceu) */
export async function souOLider(): Promise<boolean> {
  const e = estadoDosWorkers();
  if (!e?.lider) return false;
  if (e.modo === 'sem-lease') return true;
  const l = await quemLidera();
  return !!l && l.owner === DONO && !l.vencido;
}

/** A chave desta unidade (catálogo): desligada por padrão. */
export const estadoDoModelo = (slug: string, env: NodeJS.ProcessEnv = process.env) => estadoDaAutomacao(slug, ID_MODELO, env.CHATWOOT_SOFIA_MODELO_SLUGS);

/** Por unidade, as caixas CLOUD (a Evolution não tem janela) em que a Sofia atende E que listam esta automação (caixa com lista de automações sem ela fica de fora). */
export function unidadesDoModelo(): UnidadeDoModelo[] {
  const daSofia = caixasDaAutomacao(ID_IA);
  const doModelo = caixasDaAutomacao(ID_MODELO);
  const cloud = caixasCloudDaAutomacao(ID_MODELO);
  const porSlug = new Map<string, Set<number>>();
  for (const [caixa, slug] of Object.entries(doModelo)) {
    if (daSofia[Number(caixa)] !== slug || !cloud.has(Number(caixa))) continue;
    porSlug.set(slug, (porSlug.get(slug) ?? new Set()).add(Number(caixa)));
  }
  return [...porSlug].map(([slug, caixas]) => ({ slug, caixas }));
}

let contextoBase: ContextoChatwoot | null = null;
function contextoDaCaixaReal(caixa: number, e: NodeJS.ProcessEnv = process.env): ContextoChatwoot | null {
  if (!contextoBase) {
    const conta = contaChatwootDoAmbiente(e);
    if (!conta) return null;
    contextoBase = criarContextoChatwoot(conta);
  }
  return contextoDaCaixa(contextoBase, caixa);
}

export function depsReais(e: NodeJS.ProcessEnv = process.env): DepsDoModelo {
  return {
    agora: () => Date.now(),
    unidades: unidadesDoModelo,
    estado: (slug) => estadoDoModelo(slug, e),
    eventos: (slugs, desde) =>
      prisma.sofiaEvento.findMany({
        where: { unitSlug: { in: slugs }, criadoEm: { gte: desde }, tipo: { in: [...TIPOS_DA_RODADA, ...TIPOS_DESTA_AUTOMACAO] } },
        orderBy: { criadoEm: 'desc' },
        take: TETO_DE_EVENTOS_LIDOS,
        select: { unitSlug: true, conversa: true, tipo: true, nome: true, detalhe: true, criadoEm: true },
      }),
    conta: (slug) => {
      const daUnidade = contaDaUnidade(slug);
      if (daUnidade === undefined) return null; // unidade ou conta que o servidor não conhece: nunca cai na conta de outra clínica
      const conta = daUnidade ?? contaChatwootDoAmbiente(e)?.conta;
      const estado = conta ? estadoDoReceptor(conta, e) : null;
      return estado ? { portas: estado.portas, mem: estado.mem } : null;
    },
    // a MESMA leitura da régua: aprovados no idioma da régua, nome → nº de variáveis do corpo
    aprovados: async (caixa) => {
      const ctx = contextoDaCaixaReal(caixa, e);
      if (!ctx) throw new Error(`a caixa ${caixa} não tem conta do Chatwoot válida`);
      return chatDoChatwoot(ctx).templatesAprovados(caixa);
    },
    dados: (unit: Unit, caixa) => dadosDaUnidadeDaRegua(unit, unit.slug, caixa),
    idioma: IDIOMA_TEMPLATE,
    reguaMandou: async (caixa, conversa, desde) => {
      // a régua só registra o que mandou ou anotou; a nota («🛑 segurada no Kommo», «🤖 … não enviei») não é mensagem
      const n = await prisma.chatwootReguaDisparo.count({
        where: { caixa, conversationId: conversa, modo: 'ligado', criadoEm: { gte: new Date(desde) }, NOT: [{ texto: { startsWith: '🛑' } }, { texto: { startsWith: '🤖' } }] },
      });
      return n > 0;
    },
    // o limite do paciente: TODO modelo que saiu para o contato, em qualquer conversa, caixa ou origem. Pelo BANCO do CRM (usuário só-leitura, função `modelos_do_contato`): a API do
    // Chatwoot 4.19.1 não devolve o `additional_attributes` (onde mora o `template_params`), então contar por ela dava sempre zero. Sem leitura, sem função, sem conta ou com erro = LANÇA = não manda.
    modelosDoPaciente: async (slug, contatoId, agora) => {
      if (!Number.isInteger(contatoId) || contatoId <= 0) throw new Error('contato inválido');
      const leitor = leitorDoCrmDoAmbiente(e);
      if (!leitor?.modelosDoContato) throw new Error('a leitura do banco do CRM não está ligada (CHATWOOT_DB_LEITURA_URL): não dá para contar os modelos do paciente');
      const daUnidade = contaDaUnidade(slug);
      if (daUnidade === undefined) throw new Error(`a unidade ${slug} não tem conta do Chatwoot conhecida`);
      const conta = daUnidade ?? contaChatwootDoAmbiente(e)?.conta;
      if (!conta) throw new Error(`a unidade ${slug} não tem conta do Chatwoot`);
      const r = await leitor.modelosDoContato(conta, contatoId, new Date(agora - DIAS_ENTRE_MODELOS_DO_PACIENTE * 86_400_000), new Date(agora - DIAS_DO_MES_DO_PACIENTE * 86_400_000));
      if (!r || !Number.isInteger(r.emCurto) || !Number.isInteger(r.emLongo) || r.emCurto < 0 || r.emLongo < r.emCurto) throw new Error('a contagem do banco do CRM não confere');
      return { em3dias: r.emCurto, em30dias: r.emLongo };
    },
    pediuSair: async (caixa, conversa, contatoId) => {
      const ctx = contextoDaCaixaReal(caixa, e);
      if (!ctx) throw new Error(`a caixa ${caixa} não tem conta do Chatwoot válida`);
      return (await ultimoPedidoDeSaidaDoContato(ctx, conversa, contatoId, 3)) !== null;
    },
    escolher: async (unit, p) => {
      const r = await chamarAnthropic(unit, { modelo: MODELO_DA_ESCOLHA, maxTokens: MAX_TOKENS_DA_ESCOLHA, timeoutMs: TIMEOUT_DA_ESCOLHA_MS, system: p.system, user: p.user });
      if (r.ok) {
        logger.debug({ unit: unit.slug, custoUsd: calculateCost(MODELO_DA_ESCOLHA, r.entrada, r.saida) }, `${ID_MODELO}: a IA escolheu`);
        return r.texto;
      }
      logger.warn({ unit: unit.slug, motivo: r.motivo }, `${ID_MODELO}: a IA não respondeu à escolha — tento mais tarde`);
      return null;
    },
    entregue: async (conta, conversa, mensagem) => modeloChegouNaMeta(await conta.portas.mensagens(conversa), mensagem),
    reservar: (m) => reservarComTrava(prisma as unknown as BancoDaReserva, m, Date.now()),
    gravar: async (m) => {
      await prisma.sofiaEvento.create({ data: { unitSlug: m.slug, conversa: m.conversa, tipo: m.tipo, nome: m.nome, detalhe: m.detalhe } });
    },
    enviar: async (caixa, conversa, texto, template) => {
      const ctx = contextoDaCaixaReal(caixa, e);
      if (!ctx) throw new Error(`a caixa ${caixa} não tem conta do Chatwoot válida`);
      // mensagem PÚBLICA com `template_params` (formato do Chatwoot 4.19.1, o mesmo da régua); a marca `dd_sofia` faz o CRM rotular «✨ Sofia (IA)»
      const r = (await chamar(ctx, 'POST', `conversations/${conversa}/messages`, {
        corpo: { content: texto, message_type: 'outgoing', private: false, content_attributes: { dd_sofia: true, dd_sofia_modelo: true }, template_params: paramsDoTemplate(template) },
      })) as { id?: unknown } | null;
      const id = Number(r?.id);
      return { mensagem: Number.isInteger(id) && id > 0 ? id : null };
    },
    lider: souOLider,
  };
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** Uma varredura (duas nunca andam ao mesmo tempo). Nunca lança. */
export async function varrerAgora(deps: DepsDoModelo = depsReais()): Promise<ResumoDaVarredura | null> {
  if (rodando) return null;
  rodando = true;
  try {
    const r = await varrerModelo(deps);
    if (r.lidas || r.enviados || r.simulados || r.naoMandou || r.semRegistro) logger.info({ ...r }, `${ID_MODELO}: varredura`);
    return r;
  } finally {
    rodando = false;
  }
}

export function startChatwootSofiaModeloWorker(): void {
  if (timer) return;
  primeira = setTimeout(() => void varrerAgora(), PRIMEIRA_MS);
  primeira.unref();
  timer = setInterval(() => void varrerAgora(), VARREDURA_DO_MODELO_MS);
  timer.unref();
  logger.info(`${ID_MODELO}: worker iniciado (a chave de cada unidade nasce desligada)`);
}

export function stopChatwootSofiaModeloWorker(): void {
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
