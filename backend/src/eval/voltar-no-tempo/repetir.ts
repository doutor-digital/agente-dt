import { AIMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { END, MemorySaver, START, StateGraph } from '@langchain/langgraph';

import { AgentState } from '../../agent/state.js';
import { emular, novoEstado } from '../simulacao/emulador.js';
import { textoDeConteudo } from './historico.js';

/**
 * A re-execução: pega as mensagens de um checkpoint da thread REAL e roda o modelo de novo, com o código de hoje, num grafo à parte.
 *
 * O que NUNCA acontece aqui (cada item tem teste em `voltar-no-tempo.test.ts`):
 *  - nenhuma ferramenta é executada. O nó `tools` não recebe as ferramentas, só os NOMES e ARGUMENTOS que o modelo pediu; quem responde é
 *    `resolverFerramenta` (resultado gravado no histórico, o emulador da simulação ou um aviso de "sem dado"). Não há cliente de Kommo,
 *    franquia, Chatwoot ou Kapso ao alcance deste arquivo;
 *  - o checkpoint real não é tocado: a thread de repetição vive num `MemorySaver` novo, com id próprio (`replay-…`);
 *  - nada é enviado a paciente: o resultado é um texto no relatório.
 */

export type OrigemDoResultado = 'gravado' | 'emulado' | 'sem-dado';

export interface ChamadaRepetida {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
  origem: OrigemDoResultado;
}

export interface Gravada {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
}

export interface DepsDaRepeticao {
  /** [system, ...histórico saneado e podado]: o que o modelo recebe a cada volta. */
  prepararEntrada(mensagens: BaseMessage[]): Promise<BaseMessage[]>;
  modelo: { invoke(mensagens: BaseMessage[]): Promise<AIMessage> };
  /** AAAA-MM-DD no fuso da unidade (o emulador de agenda). */
  hoje: string;
  nomesDeCampo?: ReadonlySet<string>;
  maxVoltas?: number;
  /** O guardrail da produção sobre a fala final (a produção o aplica depois do grafo). */
  guardrail?: (texto: string, falasDoPaciente: string[]) => { texto: string; gatilhos: string[] };
}

export interface ResultadoDaRepeticao {
  texto: string;
  /** O que o modelo escreveu ANTES do guardrail (igual a `texto` quando ele não agiu ou não foi dado). */
  textoAntesDoGuardrail: string;
  gatilhosDoGuardrail: string[];
  chamadas: ChamadaRepetida[];
  voltas: number;
  /** `resposta` = o modelo terminou falando; `teto` = ainda pedia ferramenta ao bater o limite de voltas. */
  parou: 'resposta' | 'teto';
  /** O id da thread descartável (MemorySaver) — prova de que não foi a real. */
  threadDaRepeticao: string;
}

export const MAX_VOLTAS_PADRAO = 4;

/** Ferramentas que LEEM (agenda, cadastro): sem resultado gravado não se inventa resposta. */
const ehLeitura = (nome: string) => nome.startsWith('consultar_') || nome.startsWith('buscar_');
/** O que o emulador da simulação sabe responder com fidelidade; o resto recebe o texto genérico de "simulado". */
const EMULADAS = new Set(['pausar_ia', 'aplicar_tag', 'mover_etapa', 'atualizar_titulo_lead', 'resumir_lead_para_sdr', 'registrar_campo']);
export const TEXTO_SEM_DADO =
  'SEM_DADO_GRAVADO: esta consulta não existe no histórico da conversa e a reexecução não fala com a agenda nem com o cadastro. Diga ao paciente que vai conferir e não invente horário.';
export const TEXTO_SIMULADO = 'OK — feito (simulado na reexecução; nada foi gravado em lugar nenhum).';

/** Args comparáveis: sem `leadId` (o grafo o fixa), sem null/vazio, chaves em ordem. */
export function argsCanonicos(args: unknown): string {
  const limpa = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(limpa);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([k, x]) => k !== 'leadId' && x !== null && x !== undefined && x !== '')
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, x]) => [k, limpa(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(limpa(args ?? {}));
}

/** Todas as chamadas já feitas na conversa, com o resultado que a ferramenta devolveu NA ÉPOCA. */
export function gravadasDe(mensagens: BaseMessage[]): Gravada[] {
  const resultados = new Map<string, string>();
  for (const m of mensagens) if (m.getType() === 'tool') resultados.set(String((m as { tool_call_id?: string }).tool_call_id ?? ''), textoDeConteudo(m.content));
  const saida: Gravada[] = [];
  for (const m of mensagens) {
    if (m.getType() !== 'ai') continue;
    for (const c of (m as AIMessage).tool_calls ?? []) {
      const r = resultados.get(c.id ?? '');
      if (r !== undefined) saida.push({ nome: c.name, args: (c.args ?? {}) as Record<string, unknown>, resultado: r });
    }
  }
  return saida;
}

/** O que responde a uma chamada pedida pelo modelo. NUNCA executa a ferramenta. */
export function resolverFerramenta(
  chamada: { name: string; args?: Record<string, unknown> },
  gravadas: readonly Gravada[],
  hoje: string,
  nomesDeCampo: ReadonlySet<string>,
): { resultado: string; origem: OrigemDoResultado } {
  const args = (chamada.args ?? {}) as Record<string, unknown>;
  const chave = argsCanonicos(args);
  // a ÚLTIMA gravada com o mesmo nome e os mesmos argumentos (a agenda de agora é a mais recente)
  const igual = [...gravadas].reverse().find((g) => g.nome === chamada.name && argsCanonicos(g.args) === chave);
  if (igual) return { resultado: igual.resultado, origem: 'gravado' };
  if (ehLeitura(chamada.name)) return { resultado: TEXTO_SEM_DADO, origem: 'sem-dado' };
  if (EMULADAS.has(chamada.name) || nomesDeCampo.has(chamada.name)) {
    return { resultado: emular(chamada.name, args, novoEstado(), hoje, nomesDeCampo), origem: 'emulado' };
  }
  return { resultado: TEXTO_SIMULADO, origem: 'emulado' };
}

/**
 * Re-executa o turno. `mensagens` é o estado COPIADO do checkpoint escolhido (a lista termina na fala do paciente, ou no resultado de uma
 * ferramenta); `gravadas` são as chamadas do histórico inteiro, para as leituras de agenda.
 */
export async function repetirTurno(args: {
  mensagens: BaseMessage[];
  leadId?: number;
  gravadas: readonly Gravada[];
  deps: DepsDaRepeticao;
}): Promise<ResultadoDaRepeticao> {
  const { deps } = args;
  const maxVoltas = deps.maxVoltas ?? MAX_VOLTAS_PADRAO;
  const nomesDeCampo = deps.nomesDeCampo ?? new Set<string>();
  const chamadas: ChamadaRepetida[] = [];
  let voltas = 0;

  const agent = async (state: typeof AgentState.State) => {
    const entrada = await deps.prepararEntrada(state.messages);
    const r = await deps.modelo.invoke(entrada);
    return { messages: [r] };
  };

  // o nó das ferramentas só LÊ os pedidos do modelo: não tem ferramenta nenhuma na mão
  const tools = async (state: typeof AgentState.State) => {
    const ultima = state.messages[state.messages.length - 1] as AIMessage;
    const respostas = (ultima.tool_calls ?? []).map((c, i) => {
      const id = c.id && c.id.length > 0 ? c.id : `replay_${voltas}_${i}`;
      const { resultado, origem } = resolverFerramenta(c, args.gravadas, deps.hoje, nomesDeCampo);
      chamadas.push({ nome: c.name, args: (c.args ?? {}) as Record<string, unknown>, resultado, origem });
      return new ToolMessage({ content: resultado, tool_call_id: id, name: c.name });
    });
    voltas++;
    return { messages: respostas };
  };

  const rotear = (state: typeof AgentState.State): 'tools' | typeof END => {
    const ultima = state.messages[state.messages.length - 1] as AIMessage | undefined;
    return ultima && (ultima.tool_calls ?? []).length > 0 && voltas < maxVoltas ? 'tools' : END;
  };

  const grafo = new StateGraph(AgentState)
    .addNode('agent', agent)
    .addNode('tools', tools)
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', rotear, { tools: 'tools', [END]: END })
    .addEdge('tools', 'agent')
    .compile({ checkpointer: new MemorySaver() });

  const threadDaRepeticao = `replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const final = await grafo.invoke(
    { messages: args.mensagens, leadId: args.leadId ?? 0 },
    { configurable: { thread_id: threadDaRepeticao }, recursionLimit: 4 * maxVoltas + 8 },
  );

  const novas = final.messages.slice(args.mensagens.length);
  const ultimaIA = [...novas].reverse().find((m) => m.getType() === 'ai') as AIMessage | undefined;
  const parou = ultimaIA && (ultimaIA.tool_calls ?? []).length > 0 ? 'teto' : 'resposta';
  const bruto = ultimaIA ? textoDeConteudo(ultimaIA.content) : '';
  const falasDoPaciente = args.mensagens.filter((m) => m.getType() === 'human').map((m) => textoDeConteudo(m.content)).slice(-3);
  const g = bruto && deps.guardrail ? deps.guardrail(bruto, falasDoPaciente) : { texto: bruto, gatilhos: [] as string[] };
  return {
    texto: g.texto,
    textoAntesDoGuardrail: bruto,
    gatilhosDoGuardrail: g.gatilhos,
    chamadas,
    voltas,
    parou,
    threadDaRepeticao,
  };
}
