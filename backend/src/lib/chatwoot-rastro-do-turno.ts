/**
 * O RASTRO DO TURNO DA SOFIA NO CRM (Atende/Chatwoot), gravado no banco como o Kommo grava.
 *
 * Por quê: o Kommo deixa cada turno em `execution_traces` + `execution_steps` (+ `llm_calls.trace_id`), e é daí que saem a conta da IA barata
 * (`frente-por-unidade.sh medir`, `grafico-grupos.py`) e o radar de erros. O CRM só escrevia no log do serviço, que some a cada deploy: a Sofia do
 * CRM não aparecia em medida nenhuma. Este módulo grava o MESMO desenho, com `channel = 'chatwoot'`.
 *
 * REGRA DE OURO: SÓ REGISTRA. Nada do que a Sofia responde, nem de quando responde, depende daqui. Nenhuma função daqui lança: se o banco falhar ou
 * demorar, o turno segue sem rastro (e `llm_calls` fica como sempre, sem `trace_id`).
 *
 * O que fica (e o que NÃO fica):
 *  - 1 `execution_traces` por turno: unidade, conversa (`thread_id` = `cw-<conta>-<conversa>`, `lead_id` = a chave sintética da conversa), canal `chatwoot`,
 *    entrada SEM texto (conta, caixa, conversa, modo, se foi continuação), decisão em CÓDIGO (`__crm_respondeu__`…), nunca o texto da resposta.
 *  - `execution_steps`: os passos da frente («🪶 IA da frente (X) respondeu», «⬆️ IA da frente passou o turno…») do jeito que o Kommo grava, e um passo final
 *    «COMPLETED» com quem respondeu, as ferramentas (só os NOMES), o modelo da unidade e o custo da conta do turno.
 *  - As ferramentas reais da Sofia (agenda, cadastro, Pix) também escrevem passos no recorder, mas o título e o payload deles levam nome de paciente e id de
 *    cadastro: NÃO são gravados aqui (o Kommo os grava, o CRM não grava texto de paciente onde hoje não há).
 *  - `llm_calls.trace_id` aponta para o trace: o custo por modelo do turno fica ligado ao turno.
 *
 * Os leitores do Kommo que MEXEM em turno (recuperação de turno perdido, radar de erros, vigia de canais) filtram `channel = 'kommo_chat'`: o canal novo `chatwoot` e o
 * `lead_id` fora da faixa do Kommo fazem o CRM não entrar neles por engano. Os que só CONTAM por unidade sem filtrar canal (o painel «Funcionamento» e as estatísticas da
 * unidade) passam a contar também os turnos do CRM: é de propósito (são turnos da IA), e as decisões `__crm_*` não casam com nenhum marcador do Kommo.
 * Quem gravar RÁPIDO demais não atrasa a resposta: abrir espera no máximo `PRAZO_DE_ABRIR_MS`; fechar NÃO é esperado por quem envia a resposta.
 */
import type { Prisma, Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { contaDaCaixa } from './chatwoot-unidades.js';
import type { PassoDaFrente } from '../agent/ia-barata-na-frente.js';

export const CANAL_DO_CRM = 'chatwoot';
/** Tempo máximo que o turno espera pelo banco para ABRIR o rastro (depois disso segue sem). */
export const PRAZO_DE_ABRIR_MS = 800;
/** Tempo máximo que o fechamento do rastro é esperado antes de só avisar no log (ele segue por baixo; quem chama NÃO espera por ele). */
export const PRAZO_DE_FECHAR_MS = 4000;

/**
 * O que o turno decidiu, em CÓDIGO (vai em `execution_traces.ia_decision`). Nunca o texto.
 *
 * ATENÇÃO ao que cada código promete: `__crm_respondeu__` quer dizer «a RODADA da Sofia produziu uma resposta», NÃO «a resposta foi entregue ao paciente». O rastro fecha em
 * `rodarSofiaDoChatwoot` (`chatwoot-sofia.ts`), ANTES de `chatwoot-ia.ts` poder descartar a resposta (conversa pausada, equipe que entrou, chave desligada na hora do envio…). E o modo
 * seco (a mensagem nunca chega ao paciente) também fecha assim: quem conta «respondidos de verdade» olha `execution_traces.input.modo = 'ligado'` e cruza com o envio.
 */
export type DecisaoDoTurno = '__crm_respondeu__' | '__crm_passou_para_equipe__' | '__crm_segurada__' | '__crm_so_marca__' | '__crm_sem_resposta__' | '__crm_rodada_falhou__';

export interface MetaDoTurno {
  /** o modelo da unidade (Sonnet); quem respondeu na frente está nos passos */
  model: string;
  iterations: number;
  costUsd: number | null;
  totalLatencyMs: number;
}

/** O que o rastro precisa saber do resultado, sem importar o tipo da Sofia (evita ciclo). */
export interface ResumoDoResultado {
  resposta: string;
  acoes: Array<{ tool: string }>;
  passouParaEquipe: boolean;
  semResposta?: boolean;
  soMarca?: boolean;
  precoSegurado?: unknown;
}

export interface RastroDoTurno {
  /** o id do trace para `llm_calls.trace_id`; null = sem rastro no banco (as chamadas ficam sem trace, como sempre) */
  readonly traceId: string | null;
  /** um passo da frente (guardado em memória; vai ao banco ao fechar) */
  passo(passo: PassoDaFrente): void;
  /** o resumo do modelo da unidade, depois de a rodada terminar */
  meta(meta: MetaDoTurno): void;
  /** fecha o rastro. NUNCA lança. */
  fechar(a: { resultado?: ResumoDoResultado | null; erro?: unknown }): Promise<void>;
}

export interface PedidoDoRastro {
  traceId: string;
  unit: Pick<Unit, 'id' | 'slug'>;
  conversa: number;
  caixa: number;
  modo: string;
  continuacao: boolean;
}

export type AbrirRastro = (pedido: PedidoDoRastro) => Promise<RastroDoTurno>;

/** O rastro de quem não grava (testes, chave desligada, banco que falhou ao abrir). */
export const RASTRO_NULO: RastroDoTurno = {
  traceId: null,
  passo: () => undefined,
  meta: () => undefined,
  fechar: async () => undefined,
};

/** A porta do banco, para o teste trocar. */
export interface BancoDoRastro {
  criarTrace(d: { id: string; unitId: string; threadId: string; leadId: string; channel: string; input: Prisma.InputJsonValue }): Promise<void>;
  gravarPassos(passos: Array<{ traceId: string; sequence: number; kind: 'THINKING' | 'ERROR' | 'COMPLETED'; title: string; payload: Prisma.InputJsonValue; latencyMs: number }>): Promise<void>;
  fecharTrace(id: string, d: { status: 'SUCCESS' | 'FAILED'; latencyMs: number; iaDecision: string; errorMessage?: string }): Promise<void>;
}

export const bancoDoRastro: BancoDoRastro = {
  async criarTrace(d) {
    await prisma.executionTrace.create({ data: { id: d.id, unitId: d.unitId, threadId: d.threadId, leadId: d.leadId, channel: d.channel, input: d.input } });
  },
  async gravarPassos(passos) {
    if (!passos.length) return;
    await prisma.executionStep.createMany({ data: passos });
  },
  async fecharTrace(id, d) {
    await prisma.executionTrace.update({ where: { id }, data: { status: d.status, latencyMs: d.latencyMs, iaDecision: d.iaDecision, ...(d.errorMessage ? { errorMessage: d.errorMessage } : {}) } });
  },
};

/** Espera até `ms`; o que passar do prazo vira `'prazo'` (a operação segue por baixo, sem derrubar ninguém). */
async function comPrazo<T>(p: Promise<T>, ms: number): Promise<T | 'prazo'> {
  let timer: NodeJS.Timeout | undefined;
  const prazo = new Promise<'prazo'>((resolve) => {
    timer = setTimeout(() => resolve('prazo'), ms);
  });
  try {
    return await Promise.race([p, prazo]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** «Respondeu / subiu / unidade» do turno, pelos passos da frente. */
export function quemRespondeuNoTurno(passos: PassoDaFrente[]): 'frente' | 'subiu' | 'unidade' {
  if (!passos.length) return 'unidade';
  return passos.some((p) => p.payload.respondeu === false) ? 'subiu' : 'frente';
}

export function decisaoDoTurno(r: ResumoDoResultado | null | undefined): DecisaoDoTurno {
  if (!r) return '__crm_rodada_falhou__';
  if (r.semResposta) return '__crm_sem_resposta__';
  if (r.precoSegurado) return '__crm_segurada__';
  if (r.soMarca) return '__crm_so_marca__';
  if (r.passouParaEquipe) return '__crm_passou_para_equipe__';
  return '__crm_respondeu__';
}

/**
 * Abre o rastro do turno no banco. Cria o trace ANTES do turno (as chamadas ao modelo, em `llm_calls`, apontam para ele por chave estrangeira). Falhou
 * ou passou do prazo: `RASTRO_NULO` (o turno segue como se isto não existisse).
 */
export function criarAbridorDoBanco(banco: BancoDoRastro = bancoDoRastro): AbrirRastro {
  return async (pedido) => {
    try {
      const conta = contaDaCaixa(pedido.caixa);
      const threadId = `cw-${conta ?? 'amb'}-${pedido.conversa}`;
      const leadId = String(leadDaConversaChatwoot(pedido.conversa));
      const criacao = banco.criarTrace({
          id: pedido.traceId,
          unitId: pedido.unit.id,
          threadId,
          leadId,
          channel: CANAL_DO_CRM,
          // só códigos e números: nenhum texto de paciente
          input: { origem: CANAL_DO_CRM, unidade: pedido.unit.slug, conta: conta ?? null, caixa: pedido.caixa, conversa: pedido.conversa, modo: pedido.modo, continuacao: pedido.continuacao },
        });
      const aberto = await comPrazo(criacao, PRAZO_DE_ABRIR_MS);
      if (aberto === 'prazo') {
        // o INSERT segue por baixo e pode entrar depois. O turno NÃO espera por ele nem liga as chamadas ao modelo ao trace (`traceId` nulo: a chave estrangeira poderia falhar), mas o rastro
        // continua valendo: `fechar` fica ENCADEADO na promessa do INSERT, sem teto de espera. Quando ele entrar, fecha o trace com o desfecho REAL do turno (nunca um «sucesso» inventado,
        // nunca «RUNNING» para sempre, por mais que o banco demore). Quem envia a resposta não espera o fechamento; se o INSERT nunca entrar não há trace a fechar e a promessa só fica pendente.
        logger.warn({ unit: pedido.unit.slug, conversa: pedido.conversa }, 'chatwoot-rastro: o banco demorou para abrir o rastro do turno; o turno segue sem ligar o custo ao trace');
        return rastroAberto(pedido, banco, criacao);
      }
    } catch (err) {
      logger.warn({ err: String(err), unit: pedido.unit.slug, conversa: pedido.conversa }, 'chatwoot-rastro: não consegui abrir o rastro do turno; o turno segue sem rastro');
      return RASTRO_NULO;
    }
    return rastroAberto(pedido, banco);
  };
}

/** `criacaoTardia`: o INSERT do trace ainda não tinha entrado quando o turno começou; o rastro não liga `llm_calls` a ele e só grava depois que ele entrar. */
function rastroAberto(pedido: PedidoDoRastro, banco: BancoDoRastro, criacaoTardia?: Promise<void>): RastroDoTurno {
  const inicio = Date.now();
  const passos: PassoDaFrente[] = [];
  let meta: MetaDoTurno | null = null;
  let fechado = false;
  return {
    traceId: criacaoTardia ? null : pedido.traceId,
    passo: (p) => {
      // a mensagem crua do provedor (`erro`) já fica em llm_calls.error_message; aqui nunca (mesmo que quem chama esqueça de tirá-la)
      const { erro: _erro, ...payload } = p.payload;
      passos.push({ ...p, payload });
    },
    meta: (m) => {
      meta = m;
    },
    async fechar({ resultado, erro }) {
      if (fechado) return;
      fechado = true;
      try {
        // a duração é a do TURNO (do rastro aberto até aqui), medida ANTES de esperar o banco: o tempo de gravar não entra
        const duracaoDoTurnoMs = Date.now() - inicio;
        // o INSERT atrasado: espera ELE entrar, sem teto (teto aqui deixaria o trace «RUNNING» para sempre quando o INSERT entrasse depois). Falhou: não há trace a fechar.
        if (criacaoTardia && !(await criacaoTardia.then(() => true, () => false))) {
          logger.warn({ traceId: pedido.traceId, unit: pedido.unit.slug, conversa: pedido.conversa, motivo: 'o INSERT do trace falhou' }, 'chatwoot-rastro: o INSERT atrasado do trace falhou; o trace não foi fechado');
          return;
        }
        const quem = quemRespondeuNoTurno(passos);
        const decisao: DecisaoDoTurno = erro ? '__crm_rodada_falhou__' : decisaoDoTurno(resultado);
        const falhou = !!erro || decisao === '__crm_rodada_falhou__' || decisao === '__crm_sem_resposta__';
        const ferramentas = [...new Set((resultado?.acoes ?? []).map((a) => a.tool))];
        const modeloDaFrente = passos.map((p) => p.payload.modelo).find((m): m is string => typeof m === 'string') ?? null;
        const linhas: Array<Parameters<BancoDoRastro['gravarPassos']>[0][number]> = passos.map((p, i) => ({
          traceId: pedido.traceId,
          sequence: i + 1,
          kind: p.kind,
          title: p.title,
          payload: p.payload as Prisma.InputJsonValue,
          latencyMs: p.latencyMs,
        }));
        linhas.push({
          traceId: pedido.traceId,
          sequence: linhas.length + 1,
          kind: falhou ? 'ERROR' : 'COMPLETED',
          title: `Turno do CRM — ${quem === 'frente' ? 'a frente respondeu' : quem === 'subiu' ? 'a frente subiu o turno' : 'o modelo da unidade respondeu'}`,
          payload: { quem, modeloDaFrente, modeloDaUnidade: meta?.model ?? null, voltas: meta?.iterations ?? null, ferramentas, custoUsd: meta?.costUsd ?? null, decisao, modo: pedido.modo } as unknown as Prisma.InputJsonValue,
          latencyMs: meta?.totalLatencyMs ?? 0,
        });
        const gravou = await comPrazo(
          (async () => {
            // os passos e o fechamento são independentes: passo que falha não deixa o trace «RUNNING» para sempre
            await banco.gravarPassos(linhas).catch((err: unknown) => logger.warn({ err: String(err), unit: pedido.unit.slug, conversa: pedido.conversa }, 'chatwoot-rastro: não consegui gravar os passos do turno'));
            await banco.fecharTrace(pedido.traceId, {
              status: falhou ? 'FAILED' : 'SUCCESS',
              latencyMs: duracaoDoTurnoMs,
              iaDecision: decisao,
              // só a categoria do erro: a mensagem do provedor fica em llm_calls.error_message
              ...(erro ? { errorMessage: categoriaDoErro(erro) } : decisao === '__crm_rodada_falhou__' ? { errorMessage: 'a rodada falhou: o modelo não respondeu' } : decisao === '__crm_sem_resposta__' ? { errorMessage: 'sem resposta: as ferramentas agiram e o modelo falhou' } : {}),
            });
            return 'ok' as const;
          })(),
          PRAZO_DE_FECHAR_MS,
        );
        if (gravou === 'prazo') logger.warn({ unit: pedido.unit.slug, conversa: pedido.conversa }, 'chatwoot-rastro: o banco demorou para fechar o rastro do turno');
      } catch (err) {
        logger.warn({ err: String(err), unit: pedido.unit.slug, conversa: pedido.conversa }, 'chatwoot-rastro: não consegui fechar o rastro do turno');
      }
    },
  };
}

/** Chave de emergência: `CHATWOOT_RASTRO_DO_TURNO=desligado` desliga a gravação sem deploy de código (padrão: ligado). */
export function rastroDoTurnoLigado(raw: string | undefined = process.env.CHATWOOT_RASTRO_DO_TURNO): boolean {
  return !['desligado', 'off', '0', 'false', 'nao', 'não'].includes((raw ?? '').trim().toLowerCase());
}

/**
 * A categoria do erro do turno, SEM texto livre (a mensagem do provedor pode citar a conversa e já fica em `llm_calls.error_message`): prazo estourado, status HTTP, código de
 * rede/sistema (`ECONNRESET`…) ou, no fim, o nome da classe.
 */
export function categoriaDoErro(erro: unknown): string {
  if (!erro || typeof erro !== 'object') return 'erro';
  const e = erro as { name?: unknown; status?: unknown; statusCode?: unknown; code?: unknown };
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return 'prazo_estourado';
  const http = [e.status, e.statusCode].find((n): n is number => typeof n === 'number' && n >= 100 && n <= 599);
  if (http) return `http_${http}`;
  if (typeof e.code === 'string' && /^[A-Z][A-Z0-9_]{2,40}$/.test(e.code)) return e.code;
  return typeof e.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.name) ? e.name : 'erro';
}
