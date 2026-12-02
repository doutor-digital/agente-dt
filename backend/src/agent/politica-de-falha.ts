/**
 * Tolerância a falha do nó `agent` com o que o LangGraph já traz (1.4.x): `retryOn`, `timeout` e `errorHandler`.
 *
 * O QUE ESTE ARQUIVO NÃO FAZ (decisão medida, 02/12/2026):
 *  - NÃO troca o `withTimeout` por chamada ao modelo (AGENT_NODE_TIMEOUT_MS, 35 s). Esse prazo é o que faz o turno CAIR para o
 *    plano B e para a cadeia de reservas dentro do mesmo nó: um timeout do nó inteiro mataria o turno antes da reserva responder.
 *    O `timeout` do nó é só a REDE DE SEGURANÇA de cima (nó pendurado em algo sem prazo próprio, como Kommo ou banco).
 *  - Em 7 dias de produção (19.461 turnos) nenhum trace ficou pendurado e só 6 falharam (todos reinício de deploy): a exceção
 *    quase nunca escapa do nó, porque o nó já a converte em "IA indisponível". Por isso o `errorHandler` e o `retryOn` são
 *    seguro-de-vida; o ganho de verdade está em `passarEmFalhaDoModelo` (graph.ts, chave `erro-passa-a-equipe`).
 */
import { isNodeTimeoutError, isGraphBubbleUp } from '@langchain/langgraph';
import { ehErroDeSaldoOuCota } from './erro-de-saldo.js';
import { statusDe } from './chave-reserva.js';

/**
 * Teto de UMA tentativa do nó `agent`. O maior turno inteiro (várias voltas de ferramenta) visto em 7 dias levou 195 s e o p99
 * 70 s, então 240 s só pega nó pendurado de verdade.
 *
 * Só vale com a chave `erro-passa-a-equipe` LIGADA (é ela que traz o errorHandler: sem handler, o estouro faria `graph.invoke` falhar
 * DEPOIS de o nó já ter gravado no Kommo — o LangGraph descarta as escritas do nó, não os efeitos que ele já fez). Sem a chave, só com
 * `AGENT_NODE_RUN_TIMEOUT_MS` explícito (>0). `AGENT_NODE_RUN_TIMEOUT_MS=0` desliga também com a chave ligada.
 */
export const PRAZO_DO_NO_PADRAO_MS = 240_000;

export function prazoDoNoAgente(chaveLigada: boolean, raw: string | undefined = process.env.AGENT_NODE_RUN_TIMEOUT_MS): number | undefined {
  const pedido = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  if (Number.isFinite(pedido) && pedido >= 0) return pedido === 0 ? undefined : pedido;
  return chaveLigada ? PRAZO_DO_NO_PADRAO_MS : undefined;
}

/**
 * Vale repetir o nó `agent`? Como o LangGraph já fazia, MENOS o que repetir não adianta: saldo/cota (não passa com o tempo), 4xx (a
 * mesma chamada falha igual; só 408 e 429 de limite por minuto passam), recusa do modelo, circuito de saldo aberto, bug nosso
 * (TypeError/ReferenceError/SyntaxError) e o estouro do `timeout` do próprio nó (repetir seria esperar o prazo inteiro de novo,
 * com o paciente na frente). Erro que não reconhecemos continua repetindo (comportamento de antes): em 7 dias de produção
 * nenhuma exceção escapou do nó, então a lista só tira o que é certo que não passa.
 */
export function deveTentarDeNovo(err: unknown): boolean {
  if (err == null) return false;
  if (isGraphBubbleUp(err)) return false;
  if (isNodeTimeoutError(err)) return false;
  if (err instanceof Error && (err.name === 'LlmRecusaError' || err.name === 'CircuitoDeSaldoAbertoError')) return false;
  if (err instanceof TypeError || err instanceof ReferenceError || err instanceof SyntaxError) {
    // `fetch failed` é um TypeError do undici: queda de rede, passa.
    return /^fetch failed$/i.test(err.message);
  }
  if (ehErroDeSaldoOuCota(err)) return false;

  const status = statusDe(err);
  if (status === 429 || status === 408) return true;
  if (status !== null && status >= 400 && status < 500) return false;
  return true;
}
