/**
 * O que o grafo de produção recebe para rodar como simulação (`buildAgentGraph(..., { simulacao })`). Só o que muda: onde a conversa fica guardada
 * e como as ferramentas tocam o mundo. Tudo o mais — prompt, chaves da unidade, guardrails, travas, `validar`, `situar` — é o código de produção.
 */
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { DynamicStructuredTool } from '@langchain/core/tools';

export interface AmbienteDaSimulacao {
  /** A conversa vive aqui (memória do processo), nunca no Postgres do atendimento real. */
  checkpointer: BaseCheckpointSaver;
  /** Troca o que toca o mundo nas ferramentas JÁ construídas; chamada antes de qualquer embrulho do grafo (lead fixo, travas, fatos). */
  simularFerramentas: (tools: DynamicStructuredTool[]) => DynamicStructuredTool[];
  /** Recebe o prompt completo do turno (a página barra resposta que repete o prompt). */
  aoMontarPrompt?: (prompt: string) => void;
}

export interface OpcoesDoGrafo {
  simulacao?: AmbienteDaSimulacao;
}
