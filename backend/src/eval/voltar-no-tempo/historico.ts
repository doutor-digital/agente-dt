import type { BaseMessage } from '@langchain/core/messages';
import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';

import { AgentState } from '../../agent/state.js';

/**
 * O histórico de uma thread da Sofia, lido com `graph.getStateHistory` e reduzido ao que o replay precisa:
 * cada resposta ao paciente, o checkpoint logo ANTES dela e o começo do turno.
 *
 * O grafo daqui NÃO é o da produção (`agent/graph.ts` monta o dele a cada turno, com o Kommo e o PostgresSaver de verdade dentro):
 * é uma casca com os mesmos canais (`AgentState`) e os mesmos nomes de nó, só para o LangGraph saber decodificar os snapshots.
 * Nenhum nó faz nada — e o saver que entra aqui é o somente leitura.
 */

export function grafoDeLeitura(saver: BaseCheckpointSaver) {
  return new StateGraph(AgentState)
    .addNode('agent', async () => ({}))
    .addNode('tools', async () => ({}))
    .addNode('validar', async () => ({}))
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', () => END, { tools: 'tools', validar: 'validar', [END]: END })
    .addEdge('tools', 'agent')
    .addConditionalEdges('validar', () => END, { agent: 'agent', [END]: END })
    .compile({ checkpointer: saver });
}

export interface PassoDoHistorico {
  checkpointId: string;
  step: number;
  source: string;
  criadoEm: string;
  mensagens: BaseMessage[];
  leadId: number;
  /** O canal `decision` do estado: o texto que o nó do agente declarou como a resposta do turno (o que a produção entrega, depois de `semTravessao`). */
  decisao: string | null;
  next: string[];
}

/** O histórico da thread, do mais antigo ao mais novo. */
export async function listarHistorico(saver: BaseCheckpointSaver, threadId: string): Promise<PassoDoHistorico[]> {
  const grafo = grafoDeLeitura(saver);
  const passos: PassoDoHistorico[] = [];
  for await (const s of grafo.getStateHistory({ configurable: { thread_id: threadId } })) {
    const values = s.values as { messages?: BaseMessage[]; leadId?: number; decision?: string | null };
    passos.push({
      checkpointId: String(s.config.configurable?.checkpoint_id ?? ''),
      step: Number((s.metadata as { step?: number } | undefined)?.step ?? 0),
      source: String((s.metadata as { source?: string } | undefined)?.source ?? ''),
      criadoEm: String(s.createdAt ?? ''),
      mensagens: values.messages ?? [],
      leadId: Number(values.leadId ?? 0),
      decisao: values.decision ?? null,
      next: [...s.next],
    });
  }
  return passos.reverse();
}

/** Texto de uma mensagem (string ou blocos); ignora blocos de ferramenta e de raciocínio. */
export function textoDeConteudo(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => {
      if (typeof p === 'string') return p;
      if (p && typeof p === 'object') {
        const o = p as Record<string, unknown>;
        if (o.thought) return '';
        if ('functionCall' in o || 'executableCode' in o || 'codeExecutionResult' in o) return '';
        if (o.type === 'tool_use') return '';
        if (typeof o.text === 'string') return o.text;
      }
      return '';
    })
    .join('')
    .trim();
}

type AIComChamadas = BaseMessage & { tool_calls?: Array<{ id?: string; name: string; args?: Record<string, unknown> }> };

export const ehResposta = (m: BaseMessage): boolean =>
  m.getType() === 'ai' && ((m as AIComChamadas).tool_calls ?? []).length === 0 && textoDeConteudo(m.content) !== '';

export interface RespostaDaThread {
  /** 1 = a mais antiga; o CLI conta a partir do fim. */
  numero: number;
  mensagemId: string;
  /** O texto da última fala da IA no estado (`messages`). */
  texto: string;
  /** O canal `decision` no checkpoint da resposta: o texto que o grafo entrega à produção (já com as travas de texto do grafo). Vazio em thread antiga. */
  decisao: string | null;
  /** Quando o checkpoint que a trouxe foi gravado. */
  criadoEm: string;
  /** O checkpoint em que a resposta aparece pela primeira vez. */
  checkpointDaResposta: string;
  /** O checkpoint imediatamente ANTES dele (o último sem a resposta). */
  checkpointAntes: string;
  /** O primeiro checkpoint em que a fala do paciente deste turno aparece (o começo do turno). */
  checkpointDoTurno: string;
  /** Tudo até a resposta (exclusive), com as ferramentas do próprio turno: de onde saem os resultados gravados que o replay pode reutilizar (nada do que veio DEPOIS). */
  mensagensAteAResposta: BaseMessage[];
  /** O estado antes da resposta: tudo o que o modelo tinha na mão (inclui ferramentas já executadas no turno). */
  mensagensAntes: BaseMessage[];
  /** O estado no começo do turno: termina na fala do paciente. O modelo decide de novo as ferramentas. */
  mensagensDoTurno: BaseMessage[];
  /** O que aconteceu entre a fala do paciente e a resposta (chamadas e resultados), na ordem. */
  ferramentasDoTurno: FerramentaDoTurno[];
}

/** O texto que o paciente receberia do grafo: a `decision` do checkpoint da resposta; sem ela, a fala da IA. */
export const textoEntregue = (r: Pick<RespostaDaThread, 'texto' | 'decisao'>): string => r.decisao?.trim() || r.texto;

export interface FerramentaDoTurno {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
}

/** As ferramentas (chamada + resultado) entre `de` e `ate` (índices de uma mesma lista de mensagens). */
export function ferramentasEntre(mensagens: BaseMessage[], de: number, ate: number): FerramentaDoTurno[] {
  const saida: FerramentaDoTurno[] = [];
  const resultados = new Map<string, string>();
  for (let i = de; i < ate; i++) {
    const m = mensagens[i];
    if (m.getType() === 'tool') resultados.set(String((m as { tool_call_id?: string }).tool_call_id ?? ''), textoDeConteudo(m.content));
  }
  for (let i = de; i < ate; i++) {
    const m = mensagens[i] as AIComChamadas;
    if (m.getType() !== 'ai') continue;
    for (const c of m.tool_calls ?? []) saida.push({ nome: c.name, args: c.args ?? {}, resultado: resultados.get(c.id ?? '') ?? '' });
  }
  return saida;
}

/**
 * Todas as respostas da conversa (a lista FINAL de mensagens da thread) e, para cada uma, os checkpoints ao redor.
 * Resposta = fala da IA sem chamada de ferramenta e com texto. Pura: recebe o histórico já lido.
 */
export function respostasDaThread(passos: PassoDoHistorico[]): RespostaDaThread[] {
  const ultimo = passos[passos.length - 1];
  if (!ultimo) return [];
  const finais = ultimo.mensagens;
  const respostas: RespostaDaThread[] = [];

  for (let i = 0; i < finais.length; i++) {
    const m = finais[i];
    if (!ehResposta(m) || !m.id) continue;
    const idx = passos.findIndex((p) => p.mensagens.some((x) => x.id === m.id));
    if (idx < 0) continue;
    const passo = passos[idx];
    const antes = passos[idx - 1];
    // as mensagens do checkpoint anterior (sem a resposta); sem anterior (a resposta nasceu no 1º checkpoint) não há o que repetir
    if (!antes) continue;

    const posNaLista = passo.mensagens.findIndex((x) => x.id === m.id);
    let iHumano = -1;
    for (let j = posNaLista - 1; j >= 0; j--) {
      if (passo.mensagens[j].getType() === 'human') {
        iHumano = j;
        break;
      }
    }
    if (iHumano < 0) continue;
    const humanoId = passo.mensagens[iHumano].id;
    // fala sem id (checkpoint antigo): `x.id === undefined` casaria com a 1ª mensagem sem id da thread inteira
    const doTurno = (humanoId ? passos.find((p) => p.mensagens.some((x) => x.id === humanoId)) : undefined) ?? antes;
    const antesDaResposta = antes.mensagens;
    const mensagensDoTurno = passo.mensagens.slice(0, iHumano + 1);

    respostas.push({
      numero: respostas.length + 1,
      mensagemId: m.id,
      texto: textoDeConteudo(m.content),
      decisao: passo.decisao,
      criadoEm: passo.criadoEm,
      checkpointDaResposta: passo.checkpointId,
      checkpointAntes: antes.checkpointId,
      checkpointDoTurno: doTurno.checkpointId,
      mensagensAteAResposta: passo.mensagens.slice(0, posNaLista),
      mensagensAntes: antesDaResposta,
      mensagensDoTurno,
      ferramentasDoTurno: ferramentasEntre(passo.mensagens, iHumano + 1, posNaLista),
    });
  }
  return respostas;
}

/** A resposta escolhida: `fim` (1 = a última), ou a mais próxima de `em` (ISO). Sem nenhum dos dois, a última. */
export function escolherResposta(respostas: RespostaDaThread[], escolha: { fim?: number; em?: string }): RespostaDaThread {
  if (respostas.length === 0) throw new Error('a thread não tem nenhuma resposta da IA com checkpoint anterior');
  if (escolha.em) {
    const alvo = Date.parse(escolha.em);
    if (!Number.isFinite(alvo)) throw new Error(`data inválida: ${escolha.em}`);
    return [...respostas].sort((a, b) => Math.abs(Date.parse(a.criadoEm) - alvo) - Math.abs(Date.parse(b.criadoEm) - alvo))[0];
  }
  const fim = escolha.fim ?? 1;
  const r = respostas[respostas.length - fim];
  if (!r) throw new Error(`a thread tem ${respostas.length} resposta(s); pedi a ${fim}ª a partir do fim`);
  return r;
}

/** `unit-<slug>-lead-<id>` — o mesmo formato de `buildThreadId` em agent/graph.ts (copiado: aquele módulo exige o ambiente inteiro). */
export function threadIdDe(slug: string, leadId: string | number): string {
  return `unit-${slug}-lead-${leadId}`;
}

export function unidadeDaThread(threadId: string): { slug: string; leadId: string } | null {
  const m = /^unit-(.+)-lead-(\d+)$/.exec(threadId);
  return m ? { slug: m[1], leadId: m[2] } : null;
}
