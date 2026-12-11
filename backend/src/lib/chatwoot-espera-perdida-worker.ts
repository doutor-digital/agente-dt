/**
 * O relógio e as ligações reais da «espera perdida» (a regra está em `chatwoot-espera-perdida.ts`): lê o Chatwoot e o Registro, usa as MESMAS portas e a MESMA memória da conta que o receptor
 * de eventos do Chatwoot usa (`estadoDoReceptor`) e roda a rodada normal da Sofia (`rodarSofia`) dentro deste processo. Só o processo que tem a liderança dos workers a inicia.
 *
 * Sem chave de automação (o desenho pediu): vale onde a Sofia está LIGADA e o «Sofia atendendo» está ativo. Só há o freio de emergência `CHATWOOT_ESPERA_PERDIDA=0` (lido a cada varredura), no
 * molde do `CHATWOOT_SOFIA_ATENDENDO=0`.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { caixasDaAutomacao, contaDaUnidade, sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { estadoDoReceptor, ID_IA, rodarSofia } from './chatwoot-ia.js';
import { souOLider } from './chatwoot-sofia-retomada-worker.js';
import { comTurnoEmAndamento } from './turnos-em-andamento.js';
import { ID_ESPERA_PERDIDA, TIPO_DA_ESPERA_PERDIDA, varrerEsperaPerdida, type DepsDaEsperaPerdida, type ResultadoDaMarca, type ResumoDaEspera, type UnidadeDaEspera } from './chatwoot-espera-perdida.js';

/** de quanto em quanto tempo a varredura roda (a janela da mensagem é de 2 a 15 min: cabem 6 varreduras) */
export const VARREDURA_DA_ESPERA_MS = 2 * 60_000;
/** a primeira, depois de subir (ou de assumir a liderança): a idade mínima da mensagem é a mesma */
const PRIMEIRA_MS = 2 * 60_000;

/** `CHATWOOT_ESPERA_PERDIDA=0` desliga (freio de emergência); qualquer outro valor, ou ausente, liga */
export const esperaPerdidaLigada = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_ESPERA_PERDIDA ?? '').trim() !== '0';

/** O pedaço do banco que a marca usa (o teste troca por um falso). */
export interface BancoDaEspera {
  $transaction<T>(fn: (tx: TransacaoDaEspera) => Promise<T>): Promise<T>;
}
export interface TransacaoDaEspera {
  $executeRaw(strings: TemplateStringsArray, ...valores: unknown[]): Promise<unknown>;
  sofiaEvento: {
    findFirst(a: { where: { unitSlug: string; conversa: number; criadoEm: { gte: Date } }; select: { id: true } }): Promise<{ id: string } | null>;
    create(a: { data: { unitSlug: string; conversa: number; tipo: string; nome: string; detalhe: string } }): Promise<unknown>;
  };
  sofiaMensagem: {
    findFirst(a: { where: { unitSlug: string; conversa: number; criadoEm: { gte: Date } }; select: { messageId: true } }): Promise<{ messageId: number } | null>;
  };
}

/**
 * A marca, ATÔMICA entre processos: dentro de uma transação pega `pg_advisory_xact_lock` da (unidade, conversa), confere DE NOVO se há linha em `sofia_evento` ou `sofia_mensagem` depois da mensagem
 * (a rodada de outro processo, a marca de outra varredura, a da retomada) e só então grava. Dois processos varrendo juntos (lease fail-open, deploy start-first) não passam os dois: o segundo espera o
 * lock, vê a linha do primeiro e desiste. A própria marca é a «linha depois da mensagem» que tira a conversa da lista nas varreduras seguintes.
 */
export async function marcarEspera(db: BancoDaEspera, m: { slug: string; conversa: number; nome: string; detalhe: string; desde: Date }): Promise<ResultadoDaMarca> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ID_ESPERA_PERDIDA}:${m.slug}:${m.conversa}`}))`;
    const onde = { unitSlug: m.slug, conversa: m.conversa, criadoEm: { gte: m.desde } };
    if (await tx.sofiaEvento.findFirst({ where: onde, select: { id: true } })) return 'ja-houve';
    if (await tx.sofiaMensagem.findFirst({ where: onde, select: { messageId: true } })) return 'ja-houve';
    await tx.sofiaEvento.create({ data: { unitSlug: m.slug, conversa: m.conversa, tipo: TIPO_DA_ESPERA_PERDIDA, nome: m.nome, detalhe: m.detalhe } });
    return 'gravada';
  });
}

/** Por unidade, as caixas em que a Sofia atende (`chatwoot-ia`); a caixa «só equipe» não entra (a Sofia não responde paciente nela). */
export function unidadesDaEspera(): UnidadeDaEspera[] {
  const porSlug = new Map<string, Set<number>>();
  for (const [caixa, slug] of Object.entries(caixasDaAutomacao(ID_IA))) if (!sofiaSoEquipeNaCaixa(Number(caixa))) porSlug.set(slug, (porSlug.get(slug) ?? new Set()).add(Number(caixa)));
  return [...porSlug].map(([slug, caixas]) => ({ slug, caixas }));
}

export function depsReais(e: NodeJS.ProcessEnv = process.env): DepsDaEsperaPerdida {
  return {
    agora: () => Date.now(),
    unidades: unidadesDaEspera,
    // a conta de cada unidade vem da configuração dela (`null` = a do ambiente); unidade ou conta que o servidor não conhece fica de fora — nunca cai na conta de outra clínica
    conta: (slug) => {
      const daUnidade = contaDaUnidade(slug);
      if (daUnidade === undefined) return null;
      const conta = daUnidade ?? contaChatwootDoAmbiente(e)?.conta;
      const estado = conta ? estadoDoReceptor(conta, e) : null;
      return estado ? { portas: estado.portas, mem: estado.mem } : null;
    },
    houveRodadaDepois: async (slug, conversa, desde) => {
      const onde = { unitSlug: slug, conversa, criadoEm: { gte: desde } };
      const [evento, mensagem] = await Promise.all([prisma.sofiaEvento.findFirst({ where: onde, select: { id: true } }), prisma.sofiaMensagem.findFirst({ where: onde, select: { messageId: true } })]);
      return !!evento || !!mensagem;
    },
    marcar: (m) => marcarEspera(prisma as unknown as BancoDaEspera, m),
    // depois do `stop` (perdeu a liderança ou o servidor está saindo) a varredura em andamento não começa conversa nova
    lider: async () => !parando && (await souOLider()),
    rodar: (m, conta) => rodarSofia(m, conta.portas, conta.mem),
    parando: () => parando,
  };
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;
/** `stop` foi chamado: a varredura que ainda anda não atende mais ninguém */
let parando = false;

/** só para os testes: tira a parada que o `stop` deixou */
export const esquecerAParada = (): void => {
  parando = false;
};

/** Uma varredura (duas nunca andam ao mesmo tempo: uma rodada da Sofia leva segundos). Nunca lança. */
export async function varrerAgora(deps: DepsDaEsperaPerdida = depsReais()): Promise<ResumoDaEspera | null> {
  if (rodando) return null;
  if (!esperaPerdidaLigada()) return null;
  rodando = true;
  try {
    // a varredura inteira conta como turno em andamento (turnos-em-andamento.ts): o desligamento espera a que já começou, e não há instante entre a marca e a rodada em que o contador esteja em 0.
    // Depois do `stop` ela não começa conversa nova (`parando`), então a espera é de uma rodada no máximo.
    const r = await comTurnoEmAndamento(() => varrerEsperaPerdida(deps));
    // só quando houve o que contar: nunca a cada 2 min por conversa já conferida
    if (r.atendidas || r.velhas || r.puladas['lista-falhou'] || r.puladas['registro-falhou'] || r.puladas['marca-nao-gravou']) logger.info({ ...r }, `${ID_ESPERA_PERDIDA}: varredura`);
    return r;
  } finally {
    rodando = false;
  }
}

export function startChatwootEsperaPerdidaWorker(): void {
  if (timer) return;
  parando = false;
  primeira = setTimeout(() => void varrerAgora(), PRIMEIRA_MS);
  primeira.unref();
  timer = setInterval(() => void varrerAgora(), VARREDURA_DA_ESPERA_MS);
  timer.unref();
  logger.info(`${ID_ESPERA_PERDIDA}: worker iniciado`);
}

export function stopChatwootEsperaPerdidaWorker(): void {
  parando = true;
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
