/**
 * O laço «modelo → ferramentas → modelo» do `rodarTesteDaSofia` (controllers/playground.controller.ts), tirado de lá para poder ser testado com um modelo e
 * ferramentas de mentira (o resto da função precisa de banco e de modelo de verdade). O comportamento é o de sempre; a única peça nova é a trava da resposta
 * (`travaDaResposta`, a do horário no CRM): sem ela a resposta pronta sai como veio.
 *
 * Contas (custo, linha do tempo) ficam com quem chama, em `aoVoltaDoModelo`.
 */
import { ToolMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { logger } from '../lib/logger.js';
import { passoDaRespostaPronta, type TravaDaResposta } from '../lib/chatwoot-trava-horario.js';
import { textoDe } from './nome-na-resposta.js';
import { semFalaNaoEnviada } from './fala-nao-enviada.js';

export interface PedidoDoLaco {
  /** o histórico da conversa; o laço o aumenta (respostas do modelo e resultados de ferramenta) */
  historico: BaseMessage[];
  tools: ReadonlyArray<Pick<DynamicStructuredTool, 'name'>>;
  /** quantas voltas do modelo, no máximo */
  maxVoltas: number;
  /** chama o modelo com o histórico de agora */
  invocar: (historico: BaseMessage[]) => Promise<AIMessage>;
  /** depois de cada volta do modelo (a volta é 0-based; `ms` é a duração da chamada) */
  aoVoltaDoModelo?: (ai: AIMessage, volta: number, ms: number) => void;
  /** a resposta final (a que sai) */
  aoResposta?: (texto: string) => void;
  travaDaResposta?: TravaDaResposta;
  /** só para o log da ferramenta que lançou */
  unitId?: string;
}

export interface ResultadoDoLaco {
  /** vazio = o modelo não escreveu resposta dentro do limite de voltas */
  resposta: string;
  voltas: number;
}

export async function rodarLacoDoModelo(p: PedidoDoLaco): Promise<ResultadoDoLaco> {
  let resposta = '';
  let voltas = 0;
  for (let i = 0; i < p.maxVoltas; i++) {
    const inicio = performance.now();
    // o texto escrito junto de uma ferramenta não sai (só a resposta final sai): o modelo não pode achar que já falou
    const ai = await p.invocar(semFalaNaoEnviada(p.historico));
    const ms = Math.round(performance.now() - inicio);
    voltas++;
    p.aoVoltaDoModelo?.(ai, i, ms);

    p.historico.push(ai);
    let toolCalls = ai.tool_calls ?? [];

    if (toolCalls.length === 0) {
      // a trava de quem chamou (o Chatwoot liga a do horário, por unidade): sem ela a resposta sai como sempre; com ela pode virar uma chamada de ferramenta
      const passo = passoDaRespostaPronta(p.travaDaResposta, p.historico, textoDe(ai.content), p.maxVoltas - 1 - i);
      if ('texto' in passo) {
        resposta = passo.texto;
        p.aoResposta?.(resposta);
        break;
      }
      toolCalls = passo.chamadas;
    }

    for (const tc of toolCalls) {
      const tool = p.tools.find((t) => t.name === tc.name);
      if (!tool) {
        p.historico.push(new ToolMessage({ tool_call_id: tc.id ?? '', content: `ERRO: tool ${tc.name} não existe em sandbox.` }));
        continue;
      }
      const invoker = tool as unknown as { invoke: (args: unknown) => Promise<string> };
      // ferramenta real que lança (banco, rede) não derruba o turno: o modelo recebe o erro e responde sem prometer o que não fez
      const result = await invoker.invoke(tc.args ?? {}).catch((err: unknown) => {
        logger.warn({ err: String(err), tool: tc.name, unitId: p.unitId }, 'playground: a ferramenta lançou');
        return `ERRO: a ferramenta ${tc.name} falhou (${String(err).slice(0, 200)}). NÃO diga que deu certo; diga que vai verificar e já retorna.`;
      });
      p.historico.push(new ToolMessage({ tool_call_id: tc.id ?? '', content: result }));
    }
  }
  return { resposta, voltas };
}
