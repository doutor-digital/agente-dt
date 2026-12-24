/**
 * Um turno da Sofia no simulador da clínica: o grafo de produção (`buildAgentGraph`) sobre uma conversa de teste, e a resposta dita como o
 * paciente a receberia. NÃO passa por `rodarTesteDaSofia` (o laço próprio, com agenda fictícia, do playground).
 *
 * O que é igual à produção: o compositor do prompt com as chaves da unidade, as ferramentas e suas travas, o nó `situar` (etapa), o `validar`, os
 * guardrails e as reescritas (bastidor, sem pergunta final, reservado-sem-marcar, nome inventado…), o `semTravessao`, os botões, a regra do áudio.
 * O que muda: o Kommo é um cartão de mentira, a agenda é a real só em leitura, nada sai por rede que escreve, a conversa vive na memória.
 *
 * A conversa continua entre turnos por SESSÃO no servidor (memória, 2 h): a página manda a conversa inteira a cada fala e o servidor reconhece a
 * sessão pelo que já respondeu. Sem sessão (reinício do servidor, conversa editada) o histórico é reencenado — a Sofia responde igual, só sem a
 * lembrança das ferramentas dos turnos anteriores.
 */
import { createHash, randomUUID } from 'node:crypto';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { MemorySaver } from '@langchain/langgraph';
import type { Unit } from '@prisma/client';
import { buildAgentGraph } from '../agent/graph.js';
import { TraceRecorder } from '../agent/trace-recorder.js';
import { limiteDeRecursao } from '../agent/validar-antes-de-enviar.js';
import { avisoDeInjecao, detectarInjecao } from '../services/injecao.js';
import { logger } from '../lib/logger.js';
import { MAX_CARACTERES_DA_RESPOSTA } from '../lib/conversa-de-teste.js';
import { rodarNaSimulacao, type EfeitoBloqueado } from './contexto.js';
import { guardaInstalada } from './guarda-de-rede.js';
import { prazosCurtosParaLote } from '../lib/anthropic-lote.js';
import { AGENT_NODE_TIMEOUT_MS, PLANO_B_TIMEOUT_MS } from '../agent/llm-policy.js';
import { CADEIA_PRAZO_TOTAL_MS } from '../agent/cadeia-reserva.js';
import { LLM_TIMEOUT_MS, OPENAI_MAX_RETRIES } from '../services/openai.service.js';
import { entregaDaResposta, type EntregaSimulada } from './entrega.js';
import { copiarEstadoDoMundo, novoEstadoDoMundo, restaurarEstadoDoMundo, simularFerramentas, type ChamadaDaSimulacao, type EstadoDoMundoSimulado } from './ferramentas-simuladas.js';
import type { AmbienteDaSimulacao } from './ambiente.js';

type Fala = { role: 'user' | 'assistant'; content: string };

/** Os passos do grafo em memória: a produção os grava no banco (`execution_steps`); aqui só o turno os lê. */
export class RastroDaSimulacao extends TraceRecorder {
  readonly passos: Array<{ kind: string; title: string; payload?: unknown }> = [];
  private readonly escutas: Array<(p: { kind: never; title: string; payload?: unknown }) => void> = [];
  override ouvir(fn: (p: { kind: never; title: string; payload?: unknown }) => void): void {
    this.escutas.push(fn);
  }
  override async step(args: { kind: never; title: string; payload?: unknown; latencyMs?: number }): Promise<void> {
    this.passos.push({ kind: args.kind, title: args.title, payload: args.payload });
    for (const f of this.escutas) {
      try {
        f(args);
      } catch {
        /* escuta nunca derruba o turno */
      }
    }
  }
  override async finalize(): Promise<void> {
    /* não há trace no banco */
  }
}

// ── sessões ────────────────────────────────────────────────────────────────────────────────────────

interface Sessao {
  saver: MemorySaver;
  thread: string;
  leadId: number;
  estado: EstadoDoMundoSimulado;
  /** Última vez em que a conversa foi usada: a validade conta daqui, não de quando nasceu. */
  criadaEm: number;
  /**
   * A thread não serve mais (o turno anterior falhou no meio): o MUNDO simulado (cadastro, consulta marcada, horários oferecidos) fica, e o histórico
   * da página é reencenado numa thread nova. Evita a clínica ver «não tem consulta marcada» só porque uma chamada ao modelo estourou.
   */
  reencenar?: boolean;
}

const VALIDADE_DA_SESSAO_MS = 2 * 60 * 60_000;
const MAX_SESSOES = 200;
const sessoes = new Map<string, Sessao>();

/** A chave de uma conversa: a unidade + as falas até aqui (exatamente como a página as guarda e as reenvia). */
export function chaveDaConversa(slug: string, falas: ReadonlyArray<Fala>): string {
  const h = createHash('sha256');
  h.update(slug);
  for (const f of falas) h.update(`\u0000${f.role}\u0001${f.content.trim()}`);
  return h.digest('hex');
}

/** Guarda a sessão como a MAIS RECENTE (o `Map` mantém a ordem de inserção: quem sobra no corte de MAX_SESSOES é a menos usada, nunca a conversa ativa). */
function guardarSessao(chave: string, sessao: Sessao): void {
  sessoes.delete(chave);
  sessoes.set(chave, sessao);
}

function limparSessoes(agora = Date.now()): void {
  for (const [k, s] of sessoes) if (agora - s.criadaEm > VALIDADE_DA_SESSAO_MS) sessoes.delete(k);
  while (sessoes.size > MAX_SESSOES) sessoes.delete(sessoes.keys().next().value as string);
}

/**
 * A chave de uma conversa por ID: o que a página gera ao «Recomeçar» e manda em todo pedido. É a chave certa — a por falas (acima) quebra quando a página
 * corta o histórico (40 falas) ou troca uma resposta pela neutra, e a consulta marcada de teste sumiria. A por falas fica só para quem não manda id.
 */
export function chaveDaSessaoPorId(slug: string, sessaoId: string): string {
  return `id\u0000${slug}\u0000${sessaoId}`;
}

/** O host da franquia da unidade (`spineBaseUrl`), único destino do POST …/search liberado pela guarda de rede. Sem URL válida → nenhum POST passa. */
export function hostDaFranquiaDe(spineBaseUrl: string | null | undefined): string | undefined {
  try {
    return spineBaseUrl ? new URL(spineBaseUrl).hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** Sessões com um turno rodando agora. */
const emAndamento = new WeakSet<object>();

/** Só o teste: esvazia as sessões. */
export function esquecerSessoes(): void {
  sessoes.clear();
}

/** Ids de cartão de teste: acima de qualquer id do Kommo, sorteado por conversa (uma conversa de teste nunca enxerga outra). */
function novoLeadDeTeste(): number {
  return 2_000_000_000 + Math.floor(Math.random() * 90_000_000);
}

// ── o passo a passo para a clínica ─────────────────────────────────────────────────────────────────

/** Títulos de passo que são REESCRITA do que a Sofia disse (as travas e os guardrails da produção agindo). */
const REESCRITA = /^(🛡|🙈|📅|🧭 Sem pergunta|🔁|🗓|🪪|🧾|📎|🤝|🧪|🚫|🩹|✂|💲(?!.*(?:SECO|saiu a original)))/u;

export interface PassoDaSimulacao {
  titulo: string;
  antes?: string;
  depois?: string;
}

function texto(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.slice(0, 600) : undefined;
}

export function reescritasDosPassos(passos: ReadonlyArray<{ kind: string; title: string; payload?: unknown }>): PassoDaSimulacao[] {
  return passos
    .filter((p) => REESCRITA.test(p.title))
    .map((p) => {
      const pl = (p.payload ?? {}) as Record<string, unknown>;
      return { titulo: p.title.slice(0, 240), antes: texto(pl.original), depois: texto(pl.final ?? pl.reescrito ?? pl.refeita) };
    });
}

export function etapaDosPassos(passos: ReadonlyArray<{ title: string; payload?: unknown }>): { etapa: string; motivo: string } | null {
  const p = [...passos].reverse().find((x) => x.title.startsWith('🧭 etapa:'));
  if (!p) return null;
  const m = /^🧭 etapa: (\S+) \((.*)\)$/.exec(p.title);
  return m ? { etapa: m[1], motivo: m[2] } : { etapa: String((p.payload as { etapa?: unknown })?.etapa ?? '?'), motivo: '' };
}

export interface ResultadoDaSimulacao {
  ok: true;
  /** O texto que o paciente leria (vazio se nada sairia). */
  reply: string;
  actions: Array<{ tool: string; args: Record<string, unknown>; result: string }>;
  timeline: never[];
  meta: { base: 'vivo'; model: string; iterations: number; totalLatencyMs: number; tokens: null; costUsd: number | null };
  simulacao: {
    entrega: EntregaSimulada;
    etapa: { etapa: string; motivo: string } | null;
    ferramentas: ChamadaDaSimulacao[];
    reescritas: PassoDaSimulacao[];
    /** O que o paciente NÃO sofreria: escritas que a produção faria e que ficaram só anotadas. */
    efeitosBarrados: EfeitoBloqueado[];
    /** Acompanhou a conversa pela sessão (com as ferramentas dos turnos anteriores) ou reencenou o histórico. */
    continuouDaSessao: boolean;
    custoUsd: number;
    chamadasAoModelo: number;
    /** As frases que a página mostra: o que a Sofia faria no mundo, em português simples. */
    acoes: string[];
  };
}

export type FalhaDaSimulacao = { ok: false; status: number; error: string; message?: string };

export interface DependenciasDoTurno {
  construirGrafo: typeof buildAgentGraph;
  agora: () => number;
}

const depsReais: DependenciasDoTurno = { construirGrafo: buildAgentGraph, agora: () => Date.now() };

/** Em português simples, o que cada ferramenta chamada quer dizer para a clínica. */
export function descreverChamada(c: ChamadaDaSimulacao): string {
  const a = c.argumentos;
  if (c.erro) return `Chamou ${c.ferramenta} e a ferramenta deu erro (nada foi gravado)`;
  if (c.ferramenta === 'consultar_horarios') return 'Consultou a agenda de verdade da unidade (só leitura, sem a conferência com a franquia que o atendimento faz)';
  if (c.ferramenta === 'buscar_paciente') return 'Procurou o cadastro do paciente (a busca de teste nunca traz paciente de verdade)';
  // a página diz o que a ferramenta RESPONDEU à Sofia: recusa não aparece como feita
  if (c.efetuada === false) {
    if (c.ferramenta === 'cancelar_consulta' && /^AINDA NÃO CANCELEI/.test(c.resultado)) return 'Pediu a confirmação do cancelamento ao paciente (nada foi cancelado)';
    return `${TENTOU[c.ferramenta] ?? `Tentou usar ${c.ferramenta}`} e a ferramenta recusou (nada foi gravado)`;
  }
  switch (c.ferramenta) {
    case 'agendar_consulta':
      return `Marcaria a consulta ${String(a.data ?? '')} ${String(a.hora ?? '')} (nada foi gravado)`.replace(/\s+/g, ' ');
    case 'cadastrar_paciente':
      return 'Cadastraria o paciente na franquia (nada foi gravado)';
    case 'gerar_sinal_pix':
      return 'Geraria o Pix do sinal (link de exemplo, nada foi criado no Asaas)';
    case 'pausar_ia':
      return 'Pararia de responder e chamaria a equipe (nada foi pausado)';
    case 'remarcar_consulta':
      return 'Remarcaria a consulta (nada foi gravado)';
    case 'cancelar_consulta':
      return 'Cancelaria a consulta (nada foi gravado)';
    case 'confirmar_presenca':
      return 'Confirmaria a presença do paciente (nada foi gravado)';
    case 'mover_etapa':
      return 'Moveria o cartão de etapa (nada foi gravado)';
    case 'aplicar_tag':
      return 'Poria uma etiqueta no cartão (nada foi gravado)';
    case 'atualizar_titulo_lead':
      if (/já está como/.test(c.resultado)) return 'O nome do cartão já estava assim (não havia o que trocar)';
      return 'Trocaria o nome do cartão (nada foi gravado)';
    case 'resumir_lead_para_sdr':
      return 'Deixaria um resumo para a equipe (nada foi gravado)';
    case 'remover_tag':
      return 'Tiraria uma etiqueta do cartão (nada foi gravado)';
    case 'criar_tarefa':
      return 'Criaria uma tarefa para a equipe (nada foi gravado)';
    case 'atribuir_responsavel':
      return 'Passaria o cartão para um responsável (nada foi gravado)';
    case 'definir_valor_lead':
      return 'Poria o valor no cartão (nada foi gravado)';
    case 'fechar_lead':
      return 'Fecharia o cartão (nada foi gravado)';
    case 'mover_funil':
      return 'Moveria o cartão para outro funil (nada foi gravado)';
    case 'marcar_nao_paciente':
      return 'Marcaria o contato como não paciente (nada foi gravado)';
    case 'registrar_campo':
      return 'Preencheria um campo do cartão (nada foi gravado)';
    default:
      return `Chamou ${c.ferramenta} (nada foi gravado)`;
  }
}

const TENTOU: Record<string, string> = {
  agendar_consulta: 'Tentou marcar a consulta',
  cadastrar_paciente: 'Tentou cadastrar o paciente',
  gerar_sinal_pix: 'Tentou gerar o Pix do sinal',
  pausar_ia: 'Tentou pausar a IA',
  remarcar_consulta: 'Tentou remarcar a consulta',
  cancelar_consulta: 'Tentou cancelar a consulta',
  confirmar_presenca: 'Tentou confirmar a presença',
  mover_etapa: 'Tentou mover o cartão de etapa',
  aplicar_tag: 'Tentou pôr uma etiqueta',
  atualizar_titulo_lead: 'Tentou trocar o nome do cartão',
  resumir_lead_para_sdr: 'Tentou deixar o resumo para a equipe',
  remover_tag: 'Tentou tirar uma etiqueta',
  criar_tarefa: 'Tentou criar uma tarefa',
  atribuir_responsavel: 'Tentou passar o cartão para um responsável',
  definir_valor_lead: 'Tentou pôr o valor no cartão',
  fechar_lead: 'Tentou fechar o cartão',
  mover_funil: 'Tentou mover o cartão de funil',
  marcar_nao_paciente: 'Tentou marcar como não paciente',
  registrar_campo: 'Tentou preencher um campo do cartão',
};

/**
 * Roda UM turno. `historico` termina numa fala do paciente (é a ela que a Sofia responde) — como a página manda, e como `prepararHistorico` entrega.
 * Nunca lança por causa do modelo: a falha vira `{ ok:false }`, e o chamador devolve a resposta ao teto do dia.
 */
export async function rodarSimulacaoDaClinica(
  unit: Unit,
  historico: ReadonlyArray<Fala>,
  opcoes: {
    aoMontarPrompt?: (prompt: string) => void;
    pacienteMandouAudio?: boolean;
    sessaoId?: string;
    /** A página desistiu desta resposta (passou do prazo): o turno que terminar depois é DESFEITO — a clínica não viu aquela troca. */
    sinal?: AbortSignal;
    /**
     * As chamadas Anthropic do turno vão pela fila de LOTE (metade do preço, cada chamada espera minutos). Só para bateria sem ninguém olhando a tela:
     * a página de teste passa `false` de propósito. Sem a opção vale `SIMULADOR_LOTE=1` do ambiente (o contêiner avulso da bateria), que o serviço no ar não tem.
     */
    lote?: boolean;
  } = {},
  deps: DependenciasDoTurno = depsReais,
): Promise<ResultadoDaSimulacao | FalhaDaSimulacao> {
  const ultima = historico[historico.length - 1];
  if (!ultima || ultima.role !== 'user') return { ok: false, status: 400, error: 'sem_fala_do_paciente' };
  // falha fechada: sem a guarda de rede instalada (server.ts), a simulação não roda — Asaas, Evolution e a franquia dependem dela
  if (!guardaInstalada()) return { ok: false, status: 500, error: 'guarda_de_rede_nao_instalada', message: 'instalarGuardaDeRede() não foi chamada neste processo' };
  // lote: falha FECHADA. Os prazos do grafo (35 s por chamada, 20 s do plano B, 55 s da cadeia) estouram antes do lote terminar: o turno cairia no plano B
  // e o lote seria cobrado à toa. Quem liga o lote sobe esses prazos no ambiente do processo de teste (LLM_TIMEOUT_MS, AGENT_NODE_TIMEOUT_MS, AGENT_FALLBACK_TIMEOUT_MS e AGENT_CADEIA_PRAZO_MS, cada um ≥ `prazoDeUmaChamadaEmLoteMs(OPENAI_MAX_RETRIES)`: dois ciclos de lote por tentativa, vezes (1 + novas tentativas), mais a espera entre elas; o texto da falha diz quais).
  const emLote = opcoes.lote ?? process.env.SIMULADOR_LOTE === '1';
  if (emLote) {
    const curtos = prazosCurtosParaLote({ LLM_TIMEOUT_MS, AGENT_NODE_TIMEOUT_MS, AGENT_FALLBACK_TIMEOUT_MS: PLANO_B_TIMEOUT_MS, AGENT_CADEIA_PRAZO_MS: CADEIA_PRAZO_TOTAL_MS }, OPENAI_MAX_RETRIES);
    if (curtos.length > 0) return { ok: false, status: 500, error: 'lote_sem_prazo', message: `lote ligado, mas estes prazos são curtos demais para esperar um lote: ${curtos.join(', ')}` };
  }
  const anteriores = historico.slice(0, -1);

  limparSessoes(deps.agora());
  const porId = opcoes.sessaoId ? chaveDaSessaoPorId(unit.slug, opcoes.sessaoId) : null;
  const chaveDeEntrada = porId ?? chaveDaConversa(unit.slug, anteriores);
  const guardada = anteriores.length > 0 ? sessoes.get(chaveDeEntrada) : undefined;
  // 1ª fala com um id que já tem sessão (a mesma conversa aberta em outra aba, ou a 1ª fala reenviada): roda numa sessão nova e descartável, sem
  // trocar a guardada — senão a conversa da outra aba perderia a consulta marcada e a thread.
  const soPorEstaVez = !!porId && anteriores.length === 0 && sessoes.has(chaveDeEntrada);
  const sessao: Sessao = guardada ?? {
    saver: new MemorySaver(),
    thread: `simulacao:${unit.slug}:${randomUUID()}`,
    leadId: novoLeadDeTeste(),
    estado: novoEstadoDoMundo(),
    criadaEm: deps.agora(),
  };
  if (guardada && !porId) sessoes.delete(chaveDeEntrada); // por falas a chave muda a cada turno
  if (guardada && porId) guardarSessao(porId, guardada); // por id a chave é a mesma; só passa a ser a mais recente

  // entrada do grafo: a sessão só recebe a fala nova; sem sessão, o histórico inteiro é reencenado
  const injecao = detectarInjecao(ultima.content);
  const fala = injecao ? `${avisoDeInjecao(injecao)}\n\n${ultima.content}` : ultima.content;
  const seguirNaThread = !!guardada && !guardada.reencenar;
  const entrada: BaseMessage[] = seguirNaThread
    ? [new HumanMessage(fala)]
    : [...anteriores.map((m) => (m.role === 'user' ? new HumanMessage(m.content) : new AIMessage(m.content))), new HumanMessage(fala)];

  const traceId = `simulacao-${randomUUID()}`;
  const recorder = new RastroDaSimulacao(traceId, unit.id);
  const chamadas: ChamadaDaSimulacao[] = [];
  const inicio = performance.now();
  // o turno trabalha numa CÓPIA do mundo da sessão e só a aplica quando termina e a clínica vê a resposta. Desfazer depois não basta: a ferramenta que
  // esperava a franquia no momento do 504 segue rodando e gravaria no mundo da sessão DEPOIS de desfeito; assim o que chegar atrasado cai na cópia descartada.
  const mundoDoTurno = copiarEstadoDoMundo(sessao.estado);
  /** O turno não chegou à clínica: a cópia é descartada, a thread (pode estar pela metade) também, e o histórico é reencenado na próxima fala. */
  const desfazerTurno = () => {
    if (!guardada) return; // conversa nova: não há o que a clínica já tenha visto
    sessao.saver = new MemorySaver();
    sessao.thread = `simulacao:${unit.slug}:${randomUUID()}`;
    sessao.reencenar = true;
    sessao.criadaEm = deps.agora();
    guardarSessao(chaveDeEntrada, sessao);
  };

  // dois turnos AO MESMO TEMPO na mesma sessão se sobrescreveriam (cada um parte de uma cópia): o segundo espera a página (o handler já serializa por unidade; isto garante também por sessão)
  if (guardada && emAndamento.has(sessao)) return { ok: false, status: 409, error: 'conversa_em_andamento' };
  emAndamento.add(sessao);
  try {
    const saida = await rodarNaSimulacao(traceId, { leadId: sessao.leadId, nome: 'Paciente do simulador' }, async (contexto) => {
      const ambiente: AmbienteDaSimulacao = {
        checkpointer: sessao.saver,
        simularFerramentas: (tools) => simularFerramentas({ tools, unit, recorder, estado: mundoDoTurno, chamadas }),
        aoMontarPrompt: opcoes.aoMontarPrompt,
      };
      const grafo = await deps.construirGrafo(recorder, unit, sessao.leadId, { simulacao: ambiente });
      const resultado = await grafo.invoke(
        { leadId: sessao.leadId, traceId, messages: entrada },
        // o sinal da página (504) vai junto: o turno abandonado para de pagar o modelo e solta a vaga, em vez de rodar até o fim
        { configurable: { thread_id: sessao.thread }, recursionLimit: limiteDeRecursao(unit.slug), ...(opcoes.sinal ? { signal: opcoes.sinal } : {}) },
      );
      return { resultado, contexto };
    }, { hostDaFranquia: hostDaFranquiaDe(unit.spineBaseUrl), lote: emLote });

    // a página já respondeu 504 e descartou a fala: este turno não aconteceu para a clínica
    if (opcoes.sinal?.aborted) desfazerTurno();
    else restaurarEstadoDoMundo(sessao.estado, mundoDoTurno); // a clínica viu esta resposta: o que o turno fez no mundo passa a valer

    const decisao = String((saida.resultado as { decision?: string | null }).decision ?? '').trim();
    const entrega = entregaDaResposta(decisao, unit, { pacienteMandouAudio: opcoes.pacienteMandouAudio });

    // a sessão segue sob a chave do que a página vai reenviar: as falas até aqui + a resposta, como `prepararHistorico` as guarda
    const enviada = entrega.texto.trim().slice(0, MAX_CARACTERES_DA_RESPOSTA);
    if (!opcoes.sinal?.aborted && !soPorEstaVez) {
      sessao.reencenar = false;
      sessao.criadaEm = deps.agora();
      if (porId) {
        // por id a sessão vive até a página recomeçar: histórico cortado ou resposta trocada pela neutra não a perdem
        guardarSessao(porId, sessao);
        limparSessoes(deps.agora());
      } else if (enviada) {
        guardarSessao(chaveDaConversa(unit.slug, [...historico, { role: 'assistant', content: enviada }]), sessao);
        limparSessoes(deps.agora());
      }
    }

    const reescritas = reescritasDosPassos(recorder.passos);
    const acoes = chamadas.map(descreverChamada);
    return {
      ok: true,
      reply: entrega.texto,
      actions: chamadas.map((c) => ({ tool: c.ferramenta, args: c.argumentos, result: c.resultado })),
      timeline: [],
      meta: {
        base: 'vivo',
        model: unit.llmProvider === 'anthropic' ? unit.anthropicModel || 'claude' : unit.llmProvider === 'google' ? unit.googleModel || 'gemini' : unit.openaiModel || 'openai',
        iterations: saida.contexto.chamadasAoModelo,
        totalLatencyMs: Math.round(performance.now() - inicio),
        tokens: null,
        costUsd: saida.contexto.custoUsd > 0 ? Math.round(saida.contexto.custoUsd * 1_000_000) / 1_000_000 : null,
      },
      simulacao: {
        entrega,
        etapa: etapaDosPassos(recorder.passos),
        ferramentas: chamadas,
        reescritas,
        efeitosBarrados: saida.contexto.efeitos,
        continuouDaSessao: seguirNaThread,
        custoUsd: saida.contexto.custoUsd,
        chamadasAoModelo: saida.contexto.chamadasAoModelo,
        acoes,
      },
    };
  } catch (err) {
    // o turno falhou no meio (modelo caiu): a clínica não viu esta troca. A cópia do mundo do turno é descartada (o mundo da sessão nunca foi tocado) e a thread (pode estar pela metade) também
    // e a sessão segue, com o histórico reencenado na próxima fala — a consulta marcada ANTES deste turno não some.
    desfazerTurno();
    // a página desistiu (504) e o grafo parou por causa do sinal: é o fim esperado de um turno abandonado, não uma falha do simulador
    if (opcoes.sinal?.aborted) {
      logger.info({ unit: unit.slug }, 'simulador da clínica: turno abandonado pela página (prazo)');
      return { ok: false, status: 504, error: 'turno_abandonado' };
    }
    logger.error({ err: String(err), unit: unit.slug }, 'simulador da clínica: o turno falhou');
    return { ok: false, status: 500, error: 'simulacao_falhou', message: err instanceof Error ? err.message : String(err) };
  } finally {
    emAndamento.delete(sessao);
  }
}
