/**
 * Fila de lote da Anthropic (Message Batches API: 50 % do preço, resposta assíncrona) para TESTES e ROTINAS INTERNAS.
 *
 * Por que existe: o simulador da clínica (a bateria da madrugada) e o Promptfoo diário da Sofia respondem a perguntas que podem esperar
 * minutos; medido em 15–21/12/2026 só o simulador gastou US$ 27/semana e o Promptfoo ~US$ 15/semana (US$ 2,12 por rodada, 43 casos), tudo a preço cheio.
 * A produção (paciente de verdade), o aquecedor de cache e a Sofia do CRM Atende NÃO passam por aqui: precisam da resposta na hora.
 *
 * Como encaixa sem mexer no grafo: o cliente da Anthropic aceita um `fetch` próprio. Este módulo entrega um `fetch` que, para uma chamada
 * `POST /v1/messages` comum (sem streaming), põe o pedido numa FILA, manda a fila como UM lote, espera o lote terminar e devolve ao SDK uma
 * `Response` 200 com a mensagem do resultado. Para quem chama (LangChain, o grafo, o runner do eval) nada muda: o pedido é o mesmo, a resposta é a mesma.
 * Tudo que não é `POST /v1/messages` simples (streaming, `anthropic-beta`, `speed`, `fallbacks`) segue em tempo real, a preço cheio.
 *
 * O que NÃO é: não liga sozinho. Quem decide é `loteAtivoAgora()`: só dentro de uma simulação que pediu lote (`rodarNaSimulacao(..., { lote: true })`)
 * ou num processo que declarou `ativarLoteNoProcesso()` (o eval do Promptfoo). Uma variável de ambiente sozinha NUNCA põe o atendimento em lote.
 *
 * Cuidados que o desenho já carrega:
 *  - o resultado se casa pelo `custom_id`, nunca pela posição (a Anthropic devolve em qualquer ordem);
 *  - uma chave de API = um lote (o cache e a cobrança são por chave/unidade);
 *  - o preço do lote só ajuda se o cache de prompt acertar: uma leitura de cache em tempo real custa 0,1× e uma entrada em lote custa 0,5×.
 *    Por isso o PRIMEIRO pedido de cada prefixo ainda frio (mesma chave, modelo, ferramentas e system) vai sozinho num lote «primer», e os
 *    irmãos só saem depois que ele terminou (aí leem o cache). Sem isto, N pedidos paralelos do mesmo prompt gravam N vezes (1 h = 2× a entrada) e a conta SOBE;
 *  - prazo: passou de `prazoMs` o lote é cancelado e o que não terminou cai para tempo real (preço cheio), em vez de o teste ficar pendurado;
 *  - o marcador `usage.service_tier = "batch"` volta na mensagem: é por ele que o `recordLlmCall` cobra metade e separa o custo do lote.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { contextoDaSimulacao } from '../simulacao/contexto.js';
import { logger } from './logger.js';

// ── o que a fila precisa do mundo (trocável nos testes) ───────────────────────────────────────────

export type ResultadoDoItem =
  | { type: 'succeeded'; message: Record<string, unknown> }
  | { type: 'errored'; error: { error?: { type?: string; message?: string } } }
  | { type: 'canceled' }
  | { type: 'expired' };

export interface ItemDoResultado {
  custom_id: string;
  result: ResultadoDoItem;
}

export interface ClienteDeLote {
  criar(requisicoes: Array<{ custom_id: string; params: Record<string, unknown> }>): Promise<{ id: string }>;
  consultar(id: string): Promise<{ processing_status: string }>;
  resultados(id: string): Promise<AsyncIterable<ItemDoResultado>>;
  cancelar(id: string): Promise<void>;
}

/** Prazo de UMA chamada HTTP de consulta/cancelamento/resultados ao lote. */
export const PRAZO_HTTP_DO_LOTE_MS = 45_000;
/** Prazo do envio (`create`) do lote: leva o corpo de todos os pedidos. */
export const PRAZO_DO_ENVIO_DO_LOTE_MS = 3 * 60_000;

export type FabricaDeCliente = (chaveDeApi: string) => ClienteDeLote;

/** O cliente de verdade: o SDK oficial (`client.messages.batches.*`). */
export function fabricaPadrao(extra: { baseURL?: string; timeoutMs?: number; maxRetries?: number } = {}): FabricaDeCliente {
  const { timeoutMs = PRAZO_HTTP_DO_LOTE_MS, maxRetries = 1, ...resto } = extra;
  return (chaveDeApi) => {
    // O SDK padrão espera 10 min por chamada e refaz 2 vezes (até 30 min PARADO numa consulta, e o prazo do lote só é conferido depois que ela volta): rede travada
    // estouraria o prazo do cliente do modelo com o item ainda dentro do lote, o LangChain repetiria o pedido e ele seria cobrado duas vezes.
    const sdk = new Anthropic({ apiKey: chaveDeApi, maxRetries, timeout: timeoutMs, ...resto });
    return {
      criar: async (requisicoes) => {
        // sem nova tentativa do SDK: `create` não é idempotente — se a resposta se perde com o lote já criado, repetir cria outro lote igual (cobrado em dobro).
        // Falhou = o item cai para tempo real.
        // (o corpo pode ter dezenas de MB — prompt inteiro por pedido —, então o envio tem prazo próprio, maior que o das consultas)
        const lote = await sdk.messages.batches.create({ requests: requisicoes as never }, { maxRetries: 0, timeout: PRAZO_DO_ENVIO_DO_LOTE_MS });
        return { id: lote.id };
      },
      consultar: async (id) => {
        const lote = await sdk.messages.batches.retrieve(id);
        return { processing_status: lote.processing_status };
      },
      resultados: async (id) => (await sdk.messages.batches.results(id)) as unknown as AsyncIterable<ItemDoResultado>,
      cancelar: async (id) => {
        await sdk.messages.batches.cancel(id);
      },
    };
  };
}

export interface OpcoesDoLote {
  /** Espera sem pedido novo antes de mandar o lote (junta quem chega logo em seguida: a rodada seguinte de uma conversa). */
  janelaMs: number;
  /** Teto da espera acima, contado do 1º pedido da fila. */
  janelaMaxMs: number;
  /** Pedidos por lote (a API aceita 100 mil / 256 MB; este teto é de prudência). */
  maxItens: number;
  pollMs: number;
  pollMaxMs: number;
  /** Do envio até aqui: cancela o lote e manda o que sobrou em tempo real. */
  prazoMs: number;
  /** Depois do cancelamento, quanto esperar o lote fechar para ler o que terminou. */
  esperaDoCancelamentoMs: number;
  /** Quantos pedidos voltam para tempo real AO MESMO TEMPO quando o lote falha/estoura (o Promptfoo avisa que em paralelo o provedor devolve 429). */
  tempoRealMax: number;
  /** Manda o 1º pedido de cada prefixo frio sozinho (ver o cabeçalho). Desligar só para medir. */
  aquecer: boolean;
  /** Quanto tempo um prefixo conta como quente depois de lido/gravado (o cache de 1 h é renovado a cada leitura). */
  validadeDoCacheMs: number;
}

export const OPCOES_PADRAO: OpcoesDoLote = {
  janelaMs: 5_000,
  janelaMaxMs: 30_000,
  maxItens: 500,
  pollMs: 15_000,
  pollMaxMs: 60_000,
  prazoMs: 25 * 60_000,
  esperaDoCancelamentoMs: 3 * 60_000,
  tempoRealMax: 3,
  aquecer: true,
  validadeDoCacheMs: 50 * 60_000,
};

type EnvLike = Record<string, string | undefined>;

function inteiro(v: string | undefined, padrao: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : padrao;
}

export function lerOpcoesDoLote(env: EnvLike = process.env): OpcoesDoLote {
  return {
    janelaMs: inteiro(env.ANTHROPIC_LOTE_JANELA_MS, OPCOES_PADRAO.janelaMs),
    janelaMaxMs: inteiro(env.ANTHROPIC_LOTE_JANELA_MAX_MS, OPCOES_PADRAO.janelaMaxMs),
    maxItens: inteiro(env.ANTHROPIC_LOTE_MAX_ITENS, OPCOES_PADRAO.maxItens),
    pollMs: inteiro(env.ANTHROPIC_LOTE_POLL_MS, OPCOES_PADRAO.pollMs),
    pollMaxMs: inteiro(env.ANTHROPIC_LOTE_POLL_MAX_MS, OPCOES_PADRAO.pollMaxMs),
    prazoMs: inteiro(env.ANTHROPIC_LOTE_PRAZO_MS, OPCOES_PADRAO.prazoMs),
    esperaDoCancelamentoMs: inteiro(env.ANTHROPIC_LOTE_ESPERA_CANCELAMENTO_MS, OPCOES_PADRAO.esperaDoCancelamentoMs),
    tempoRealMax: Math.floor(inteiro(env.ANTHROPIC_LOTE_TEMPO_REAL_MAX, OPCOES_PADRAO.tempoRealMax)),
    aquecer: env.ANTHROPIC_LOTE_AQUECER !== '0',
    validadeDoCacheMs: inteiro(env.ANTHROPIC_LOTE_VALIDADE_CACHE_MS, OPCOES_PADRAO.validadeDoCacheMs),
  };
}

/**
 * Quanto o cliente HTTP do modelo pode esperar por UMA chamada em lote. Um irmão espera o lote do PRIMER terminar e só então vai no seu: são DOIS ciclos de lote
 * (prazo + espera do cancelamento cada um), mais folga para o tempo real que assume o que sobrou. Sem isto o `timeout` do SDK (30 s) abortaria todo pedido
 * enquanto o lote ainda trabalha — e o lote seria cobrado do mesmo jeito, e o SDK reenviaria o pedido (pago duas vezes).
 */
export function prazoDoClienteEmLoteMs(opcoes: OpcoesDoLote = lerOpcoesDoLote()): number {
  return 2 * (opcoes.prazoMs + opcoes.esperaDoCancelamentoMs) + 5 * 60_000;
}

/**
 * Folga entre uma tentativa e a próxima do cliente do modelo (o LangChain espera 1 s, 2 s, 4 s… entre elas, mais o tempo de a fila reagrupar o pedido e de o
 * tempo real assumir o que sobrou). Larga de propósito: errar para cima só pede um prazo maior ao processo de teste; errar para baixo cobra o lote à toa.
 */
export const ESPERA_ENTRE_TENTATIVAS_EM_LOTE_MS = 60_000;

/**
 * O pior prazo de UMA chamada ao modelo em lote: o item que o lote devolve com erro (529, 500) não é cobrado e o cliente refaz o pedido (`novasTentativas`
 * vezes), e cada tentativa pode esperar dois ciclos de lote (`prazoDoClienteEmLoteMs`) — mais a espera entre elas. Timeout não repete (ver `openai.service.ts`),
 * então este é o teto do que o grafo precisa esperar sem cair no plano B enquanto o lote ainda cobra.
 */
export function prazoDeUmaChamadaEmLoteMs(novasTentativas: number, opcoes: OpcoesDoLote = lerOpcoesDoLote()): number {
  const n = Number.isFinite(novasTentativas) && novasTentativas > 0 ? Math.floor(novasTentativas) : 0;
  return (1 + n) * prazoDoClienteEmLoteMs(opcoes) + n * ESPERA_ENTRE_TENTATIVAS_EM_LOTE_MS;
}

/**
 * Os prazos do GRAFO (35 s por chamada, 20 s do plano B, 55 s da cadeia…) são menores que qualquer lote: com eles, o grafo desistiria da espera, cairia no
 * plano B e o lote seria pago à toa. Em vez de mexer neles, o simulador em lote EXIGE que o processo do teste os tenha subido (variáveis de ambiente do contêiner
 * avulso da bateria). O mínimo é o de UMA chamada COM as novas tentativas do cliente (`prazoDeUmaChamadaEmLoteMs`), não só o de uma tentativa: o item refeito
 * continua no lote e é cobrado, então o grafo não pode desistir antes. Devolve o nome do que está curto; vazio = serve.
 */
export function prazosCurtosParaLote(prazos: Record<string, number>, novasTentativas: number, opcoes: OpcoesDoLote = lerOpcoesDoLote()): string[] {
  const minimo = prazoDeUmaChamadaEmLoteMs(novasTentativas, opcoes);
  return Object.entries(prazos)
    .filter(([, ms]) => !(ms >= minimo))
    .map(([nome]) => nome);
}

// ── o pedido que cabe no lote ─────────────────────────────────────────────────────────────────────

export interface PedidoEmLote {
  /** A chave de API que o SDK usou (cabeçalho `authorization: Bearer` ou `x-api-key`). */
  chaveDeApi: string;
  params: Record<string, unknown>;
}

/** Só a chamada comum entra: POST /v1/messages, corpo JSON, sem streaming, sem beta, sem o que o lote recusa. Qualquer dúvida = tempo real. */
export function lerPedidoEmLote(url: string, init: RequestInit | undefined): PedidoEmLote | null {
  if (!init || (init.method ?? 'GET').toUpperCase() !== 'POST') return null;
  let caminho: string;
  try {
    caminho = new URL(url).pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
  if (!caminho.endsWith('/v1/messages')) return null;
  if (typeof init.body !== 'string') return null;
  const cabecalhos = new Headers(init.headers);
  if (cabecalhos.has('anthropic-beta')) return null;
  const chaveDeApi = (cabecalhos.get('x-api-key') ?? cabecalhos.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '').trim();
  if (!chaveDeApi) return null;
  let params: Record<string, unknown>;
  try {
    params = JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (params === null || typeof params !== 'object') return null;
  if (params.stream === true) return null;
  if ('speed' in params || 'fallbacks' in params || params.max_tokens === 0) return null;
  const { stream: _stream, ...semStream } = params;
  return { chaveDeApi, params: semStream };
}

/**
 * Identifica o prefixo que o cache de prompt reaproveita (ferramentas + system, na ordem da Anthropic), por chave de API e modelo.
 * `null` quando o pedido não pede cache em nenhum bloco: aí não há o que esquentar.
 */
export function prefixoDoCache(chaveDeApi: string, params: Record<string, unknown>): string | null {
  const { tools, system, model } = params;
  // O que o cache reaproveita é a lista até a ÚLTIMA marca `cache_control`: o bloco que vem depois (na Sofia, o «dinâmico»: data, status do paciente, horários
  // oferecidos) muda a cada turno e NÃO entra no prefixo — se entrasse, cada pedido teria um prefixo próprio e todos virariam primer.
  const sistemaAteAMarca = ateAUltimaMarca(system);
  const ferramentasAteAMarca = ateAUltimaMarca(tools);
  if (!sistemaAteAMarca && !ferramentasAteAMarca) return null;
  // marca no system: as ferramentas (que vêm antes) entram INTEIRAS; marca só nas ferramentas: o system não faz parte do prefixo
  const base = JSON.stringify(sistemaAteAMarca ? { tools: tools ?? null, system: sistemaAteAMarca } : { tools: ferramentasAteAMarca, system: null });
  return createHash('sha256').update(chaveDeApi).update('\0').update(String(model)).update('\0').update(base).digest('hex').slice(0, 24);
}

/** Os blocos de uma lista (`system` ou `tools`) até o último que traz `cache_control`; `null` se nenhum traz (ou se a lista não é uma lista de blocos). */
function ateAUltimaMarca(blocos: unknown): unknown[] | null {
  if (!Array.isArray(blocos)) return null;
  let ultimo = -1;
  blocos.forEach((b, i) => {
    if (b !== null && typeof b === 'object' && 'cache_control' in b) ultimo = i;
  });
  return ultimo >= 0 ? blocos.slice(0, ultimo + 1) : null;
}

// ── da resposta do lote para a Response que o SDK espera ──────────────────────────────────────────

const STATUS_DO_ERRO: Record<string, number> = {
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  overloaded_error: 529,
};

function respostaDeMensagem(mensagem: Record<string, unknown>): Response {
  const uso = (mensagem.usage ?? {}) as Record<string, unknown>;
  // o marcador que o resto do sistema lê para cobrar metade e separar o custo do lote (a API também o devolve; aqui não depende disso)
  const corpo = { ...mensagem, usage: { ...uso, service_tier: 'batch' } };
  return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } });
}

function respostaDeErro(erro: { error?: { type?: string; message?: string } } | undefined): Response {
  const tipo = erro?.error?.type ?? 'api_error';
  const status = STATUS_DO_ERRO[tipo] ?? 500;
  const corpo = { type: 'error', error: { type: tipo, message: erro?.error?.message ?? 'o item do lote falhou' } };
  return new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
}

/** Deixa no máximo `max` tarefas rodando ao mesmo tempo; as outras esperam na ordem em que chegaram. */
export function criarLimitador(max: number): <T>(tarefa: () => Promise<T>) => Promise<T> {
  let rodando = 0;
  const espera: Array<() => void> = [];
  // a vaga passa DIRETO para quem espera (sem soltar e pegar de novo): senão um chamador novo, no intervalo, ocuparia a vaga e o limite estouraria
  const liberar = () => {
    const proximo = espera.shift();
    if (proximo) proximo();
    else rodando -= 1;
  };
  return async <T>(tarefa: () => Promise<T>): Promise<T> => {
    if (rodando >= Math.max(1, max)) await new Promise<void>((ok) => espera.push(ok));
    else rodando += 1;
    try {
      return await tarefa();
    } finally {
      liberar();
    }
  };
}

// ── a fila ────────────────────────────────────────────────────────────────────────────────────────

interface Item {
  /** Roda uma função dentro do contexto assíncrono de QUEM pediu (a simulação dele), não do que armou a janela da fila. */
  noContextoDoPedido: <T>(fn: () => T) => T;
  id: string;
  url: string;
  init: RequestInit;
  chaveDeApi: string;
  params: Record<string, unknown>;
  prefixo: string | null;
  resolver: (r: Response) => void;
  rejeitar: (e: unknown) => void;
  encerrado: boolean;
  /** Já esperou o primer de outro uma vez: não espera de novo (cada pedido espera no máximo UMA volta extra, mesmo se o primer falhar). */
  jaEsperouPrimer?: boolean;
  /** O lote em que o pedido entrou (depois de criado): se algo imprevisto derrubar a fila, ele é cancelado antes de o pedido ir para tempo real. */
  loteId?: string;
}

export interface DependenciasDaFila {
  fabrica: FabricaDeCliente;
  opcoes?: Partial<OpcoesDoLote>;
  agora?: () => number;
  esperar?: (ms: number) => Promise<void>;
}

const esperarPadrao = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** O lote foi cancelado por prazo e não fechou a tempo (já cancelado: não cancela de novo). */
class LoteNaoFechou extends Error {}

function erroDeAborto(): Error {
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

export class FilaDeLote {
  private readonly opcoes: OpcoesDoLote;
  private readonly fabrica: FabricaDeCliente;
  private readonly agora: () => number;
  private readonly esperar: (ms: number) => Promise<void>;
  private pendentes: Array<Item & { fetchReal: typeof fetch }> = [];
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private primeiroEm = 0;
  private readonly aquecidos = new Map<string, number>();
  /** Prefixos cujo primer falhou: os irmãos saem juntos, sem esperar outro primer (senão a fila andaria um por vez). */
  private readonly semAquecimento = new Map<string, number>();
  /** Prefixo → o primer que o está esquentando AGORA. Pedido que chega depois (outra janela) espera este, em vez de gravar o mesmo prefixo de novo. */
  private readonly primersEmVoo = new Map<string, Promise<void>>();
  private readonly limitarTempoReal: ReturnType<typeof criarLimitador>;
  private readonly emVoo = new Set<Promise<void>>();

  constructor(deps: DependenciasDaFila) {
    this.opcoes = { ...lerOpcoesDoLote({}), ...deps.opcoes };
    this.fabrica = deps.fabrica;
    this.agora = deps.agora ?? Date.now;
    this.esperar = deps.esperar ?? esperarPadrao;
    this.limitarTempoReal = criarLimitador(this.opcoes.tempoRealMax);
  }

  /** Espera todo lote em andamento (e o que está na fila) terminar. Para o fim de um script e para os testes. */
  async drenar(): Promise<void> {
    for (;;) {
      if (this.pendentes.length > 0) this.despachar();
      if (this.emVoo.size === 0) return;
      await Promise.allSettled([...this.emVoo]);
    }
  }

  /** Põe o pedido na fila e devolve a resposta quando o lote terminar. Chamada que o lote não aceita segue direto, em tempo real. */
  pedir(url: string, init: RequestInit, fetchReal: typeof fetch): Promise<Response> {
    const lido = lerPedidoEmLote(url, init);
    if (!lido) return fetchReal(url, init);
    const sinal = init.signal ?? undefined;
    if (sinal?.aborted) return Promise.reject(erroDeAborto());

    return new Promise<Response>((resolver, rejeitar) => {
      const item: Item & { fetchReal: typeof fetch } = {
        noContextoDoPedido: AsyncLocalStorage.snapshot(),
        id: `r${++this.seq}`,
        url,
        init,
        chaveDeApi: lido.chaveDeApi,
        params: lido.params,
        prefixo: prefixoDoCache(lido.chaveDeApi, lido.params),
        resolver,
        rejeitar,
        encerrado: false,
        fetchReal,
      };
      // quem chamou desistiu: o pedido já enviado NÃO volta atrás (o lote o cobra), mas quem espera é solto
      sinal?.addEventListener(
        'abort',
        () => {
          if (item.encerrado) return;
          item.encerrado = true;
          this.pendentes = this.pendentes.filter((p) => p !== item);
          rejeitar(erroDeAborto());
        },
        { once: true },
      );
      this.pendentes.push(item);
      this.agendar();
    });
  }

  private agendar(): void {
    const t = this.agora();
    if (!this.timer) this.primeiroEm = t;
    if (this.timer) clearTimeout(this.timer);
    const espera = Math.max(0, Math.min(this.opcoes.janelaMs, this.primeiroEm + this.opcoes.janelaMaxMs - t));
    this.timer = setTimeout(() => this.despachar(), espera);
  }

  private despachar(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const fila = this.pendentes;
    this.pendentes = [];
    if (fila.length === 0) return;
    const porChave = new Map<string, typeof fila>();
    for (const item of fila) porChave.set(item.chaveDeApi, [...(porChave.get(item.chaveDeApi) ?? []), item]);
    for (const [chave, itens] of porChave) {
      for (let i = 0; i < itens.length; i += this.opcoes.maxItens) {
        const fatia = itens.slice(i, i + this.opcoes.maxItens);
        const trabalho = this.lancar(chave, fatia).catch(async (err) => {
          // exceção que ninguém previu: ninguém pode ficar esperando até o timeout do cliente (e ser reenviado e cobrado de novo) — o que sobrou vai em tempo real
          logger.error({ err: String(err) }, 'lote: falha inesperada na fila; os pedidos pendentes seguem em tempo real');
          // lote já criado continua rodando (e cobrando): para o que ainda não começou antes de mandar os mesmos pedidos em tempo real
          const criados = new Set(fatia.filter((i) => !i.encerrado && i.loteId).map((i) => i.loteId as string));
          await Promise.all([...criados].map(async (id) => { try { await this.fabrica(chave).cancelar(id); } catch { /* melhor esforço */ } }));
          await Promise.all(fatia.map((i) => this.tempoReal(i)));
        });
        this.emVoo.add(trabalho);
        void trabalho.finally(() => this.emVoo.delete(trabalho));
      }
    }
  }

  /** O primer deste prefixo falhou há pouco: os irmãos saem juntos. Vale por `validadeDoCacheMs` (depois disso o próximo pedido tenta esquentar de novo). */
  private primerFalhouHaPouco(prefixo: string): boolean {
    const ate = this.semAquecimento.get(prefixo);
    if (ate === undefined) return false;
    if (ate > this.agora()) return true;
    this.semAquecimento.delete(prefixo);
    return false;
  }

  private estaQuente(prefixo: string): boolean {
    const ate = this.aquecidos.get(prefixo);
    return ate !== undefined && ate > this.agora();
  }

  /** Separa o que sai agora do que espera o primer do seu prefixo. */
  private separar(itens: Array<Item & { fetchReal: typeof fetch }>): { agora: typeof itens; adiados: typeof itens } {
    if (!this.opcoes.aquecer) return { agora: itens, adiados: [] };
    const agora: typeof itens = [];
    const adiados: typeof itens = [];
    const primers = new Set<string>();
    for (const item of itens) {
      const p = item.prefixo;
      if (p === null || this.estaQuente(p) || this.primerFalhouHaPouco(p) || item.jaEsperouPrimer) agora.push(item);
      else if (!primers.has(p) && !this.primersEmVoo.has(p)) {
        primers.add(p);
        agora.push(item);
      } else adiados.push(item);
    }
    return { agora, adiados };
  }

  private fim(item: Item, acao: () => void): void {
    if (item.encerrado) return;
    item.encerrado = true;
    acao();
  }

  /** Manda o pedido do jeito de sempre (preço cheio) e entrega a quem espera. `true` = deu certo (esse pedido também grava o cache do prefixo dele). */
  private async tempoReal(item: Item & { fetchReal: typeof fetch }): Promise<boolean> {
    if (item.encerrado) return false;
    try {
      // poucos por vez: o que volta para tempo real (prazo estourado, lote que não nasceu) é todo o lote de uma vez, e o provedor devolve 429 em paralelo
      const r = await this.limitarTempoReal(() => item.noContextoDoPedido(() => item.fetchReal(item.url, item.init)));
      this.fim(item, () => item.resolver(r));
      return r.ok;
    } catch (err) {
      this.fim(item, () => item.rejeitar(err));
      return false;
    }
  }

  private async lancar(chave: string, itens: Array<Item & { fetchReal: typeof fetch }>): Promise<void> {
    const { agora, adiados } = this.separar(itens.filter((i) => !i.encerrado));
    if (agora.length > 0) {
      // os prefixos que ESTE lote vai esquentar: enquanto ele não terminar, quem chegar com o mesmo prefixo espera (não grava de novo)
      const meus = new Set(agora.filter((i) => i.prefixo !== null && !this.estaQuente(i.prefixo)).map((i) => i.prefixo as string));
      let liberar: () => void = () => undefined;
      const terminou = new Promise<void>((ok) => (liberar = ok));
      // só registra (e depois apaga) o prefixo que ainda NÃO tem primer em voo: quem já esperou sua volta e sai com o prefixo frio não pode pisar no primer de outro lote
      const donos = [...meus].filter((p) => !this.primersEmVoo.has(p));
      for (const p of donos) this.primersEmVoo.set(p, terminou);
      try {
        const sucessos = await this.processar(chave, agora);
        // primer que NÃO teve sucesso, por qualquer motivo (erro do item, expirado/cancelado com o tempo real também falhando, lote que nem foi criado): os irmãos saem
        // juntos por um tempo, em vez de escolher outro primer e esperar outra volta (que pode falhar de novo). Abortado por quem pediu mas lote bom conta como sucesso.
        for (const p of meus) if (!sucessos.has(p)) this.semAquecimento.set(p, this.agora() + this.opcoes.validadeDoCacheMs);
        for (const p of sucessos) this.aquecidos.set(p, this.agora() + this.opcoes.validadeDoCacheMs);
      } finally {
        for (const p of donos) if (this.primersEmVoo.get(p) === terminou) this.primersEmVoo.delete(p);
        liberar();
      }
    }
    if (adiados.length > 0) {
      // o primer terminou (o nosso ou o de outra janela): os irmãos agora leem o cache. Voltam à fila e saem já, sem nova janela.
      const dosOutros = new Set<Promise<void>>();
      for (const i of adiados) {
        const emVoo = i.prefixo ? this.primersEmVoo.get(i.prefixo) : undefined;
        if (emVoo) dosOutros.add(emVoo);
      }
      await Promise.all(dosOutros);
      for (const i of adiados) i.jaEsperouPrimer = true;
      this.pendentes.push(...adiados.filter((i) => !i.encerrado));
      this.despachar();
    }
  }

  /** Manda o lote, espera, e entrega cada item pelo `custom_id`. Devolve os prefixos que tiveram ao menos um item bem-sucedido. */
  private async processar(chave: string, itens: Array<Item & { fetchReal: typeof fetch }>): Promise<Set<string>> {
    const sucessos = new Set<string>();
    const porId = new Map(itens.map((i) => [i.id, i]));
    const cliente = this.fabrica(chave);
    const inicio = this.agora();

    let loteId: string;
    try {
      loteId = (await cliente.criar(itens.map((i) => ({ custom_id: i.id, params: i.params })))).id;
    } catch (err) {
      logger.warn({ err: String(err), itens: itens.length }, 'lote: não consegui criar; os pedidos seguem em tempo real');
      const emTempoReal = await Promise.all(itens.map(async (i) => ({ i, ok: await this.tempoReal(i) })));
      for (const { i, ok } of emTempoReal) if (ok && i.prefixo) sucessos.add(i.prefixo);
      return sucessos;
    }
    for (const i of itens) i.loteId = loteId;
    logger.info({ lote: loteId, itens: itens.length }, 'lote enviado');

    try {
      await this.esperarOFim(cliente, loteId, inicio);
    } catch (err) {
      logger.warn({ err: String(err), lote: loteId }, 'lote: falha ao acompanhar; cancelo e colho o que já terminou antes de ir para o tempo real');
      // O cancelamento é ASSÍNCRONO: o que já estava em andamento ainda termina (e é cobrado). Por isso: cancela (se o prazo ainda não o fez), ESPERA o lote fechar
      // e lê os resultados abaixo; só o que não saiu de lá vai em tempo real. Lote que nem fecha = melhor esforço (registrado), pode haver cobrança dupla.
      if (!(err instanceof LoteNaoFechou)) {
        await cliente.cancelar(loteId).catch(() => undefined);
        await this.esperarOFim(cliente, loteId, this.agora(), this.agora()).catch(() => undefined);
      }
    }
    try {
      for await (const r of await cliente.resultados(loteId)) {
        const item = porId.get(r.custom_id);
        if (!item) continue;
        const resultado = r.result;
        // quem pediu pode ter desistido, mas o item rodou e gravou o cache do prefixo: isso a fila aprende de qualquer jeito
        if (resultado.type === 'succeeded' && item.prefixo) sucessos.add(item.prefixo);
        if (item.encerrado) continue;
        if (resultado.type === 'succeeded') {
          this.fim(item, () => item.resolver(respostaDeMensagem(resultado.message)));
        } else if (resultado.type === 'errored') {
          this.fim(item, () => item.resolver(respostaDeErro(resultado.error)));
        }
        // canceled / expired: ficam para o tempo real, abaixo
      }
    } catch (err) {
      logger.warn({ err: String(err), lote: loteId }, 'lote: não consegui ler os resultados; o que não chegou segue em tempo real');
    }
    // nada fica pendurado: o que o lote não entregou (prazo, cancelamento, expirado) vai em tempo real
    const restantes = itens.filter((i) => !i.encerrado);
    if (restantes.length > 0) logger.warn({ lote: loteId, restantes: restantes.length }, 'lote: itens sem resultado; tempo real');
    const emTempoReal = await Promise.all(restantes.map(async (i) => ({ i, ok: await this.tempoReal(i) })));
    for (const { i, ok } of emTempoReal) if (ok && i.prefixo) sucessos.add(i.prefixo);
    return sucessos;
  }

  /** `jaCanceladoEm`: o lote já foi cancelado (por quem chamou): só espera ele fechar, dentro da `esperaDoCancelamentoMs`. */
  private async esperarOFim(cliente: ClienteDeLote, loteId: string, inicio: number, jaCanceladoEm: number | null = null): Promise<void> {
    let espera = this.opcoes.pollMs;
    let canceladoEm: number | null = jaCanceladoEm;
    let falhasSeguidas = 0;
    for (;;) {
      await this.esperar(espera);
      espera = Math.min(this.opcoes.pollMaxMs, Math.round(espera * 1.5));
      try {
        const { processing_status } = await cliente.consultar(loteId);
        falhasSeguidas = 0;
        if (processing_status === 'ended') return;
      } catch (err) {
        if (++falhasSeguidas >= 5) throw err;
      }
      const t = this.agora();
      if (canceladoEm === null && t - inicio > this.opcoes.prazoMs) {
        logger.warn({ lote: loteId }, 'lote: passou do prazo; cancelando (o que não terminou segue em tempo real)');
        canceladoEm = t;
        await cliente.cancelar(loteId).catch((err: unknown) => logger.warn({ err: String(err) }, 'lote: o cancelamento falhou'));
      }
      if (canceladoEm !== null && t - canceladoEm > this.opcoes.esperaDoCancelamentoMs) throw new LoteNaoFechou('lote: não fechou depois do cancelamento');
    }
  }
}

// ── o `fetch` que o cliente da Anthropic usa ──────────────────────────────────────────────────────

export function criarFetchEmLote(fila: FilaDeLote, fetchReal: typeof fetch = (...a) => globalThis.fetch(...a)): typeof fetch {
  return ((entrada: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    // O SDK chama `fetch(url, init)`. Um `Request` pronto leva cabeçalhos, corpo e sinal DENTRO dele: não dá para ler daqui sem consumir o corpo, então segue em tempo real.
    if (typeof entrada !== 'string' && !(entrada instanceof URL)) return fetchReal(entrada, init);
    return fila.pedir(typeof entrada === 'string' ? entrada : entrada.href, init ?? {}, fetchReal);
  }) as typeof fetch;
}

// ── quando o lote vale ────────────────────────────────────────────────────────────────────────────

let processoEmLote = false;
let filaDoProcessoUnica: FilaDeLote | null = null;

/** O processo inteiro é de teste/rotina (o eval do Promptfoo): todo `createChatModel` Anthropic daqui para frente vai em lote. Só liga com `ANTHROPIC_LOTE=1`. */
export function ativarLoteNoProcessoSeConfigurado(env: EnvLike = process.env): boolean {
  if (env.ANTHROPIC_LOTE !== '1') return false;
  processoEmLote = true;
  return true;
}

export function desativarLoteNoProcesso(): void {
  processoEmLote = false;
}

/** O pedido ao modelo que está sendo montado AGORA deve ir em lote? Só numa simulação que pediu lote, ou num processo que se declarou de teste. */
export function loteAtivoAgora(): boolean {
  return processoEmLote || contextoDaSimulacao()?.lote === true;
}

export function filaDoProcesso(): FilaDeLote {
  filaDoProcessoUnica ??= new FilaDeLote({ fabrica: fabricaPadrao(), opcoes: lerOpcoesDoLote() });
  return filaDoProcessoUnica;
}

/** Só para os testes. */
export function trocarFilaDoProcesso(fila: FilaDeLote | null): void {
  filaDoProcessoUnica = fila;
}
