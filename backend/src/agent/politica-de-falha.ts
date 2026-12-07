/**
 * Tolerância a falha do nó `agent`: o `retryOn` da RetryPolicy.
 *
 * REGRA: o que o LangGraph 1.4.21 já repetia (`DEFAULT_RETRY_ON_HANDLER`, copiado abaixo) E NÃO as exclusões novas: saldo/cota (não passa com o
 * tempo), recusa do modelo, circuito de saldo aberto e o estouro do prazo do próprio nó. Nada que repetia deixa de repetir por outro motivo, e
 * nada que não repetia (AbortError, ECONNABORTED do axios do Kommo, GraphValueError, 400-407/409) passa a repetir.
 *
 * O QUE ESTE ARQUIVO NÃO FAZ (decisão medida, 02/12/2026):
 *  - NÃO troca o `withTimeout` por chamada ao modelo (AGENT_NODE_TIMEOUT_MS, 35 s): é ele que faz o turno CAIR para o plano B e a cadeia de
 *    reservas dentro do mesmo nó.
 *  - NÃO usa `timeout.runTimeout` no nó: o `agentNode` não honra o `AbortSignal`, então o estouro descartaria as escritas do nó e deixaria o
 *    nó rodando (ferramentas, Kommo, envio) por baixo da passagem à equipe.
 *  - Em 7 dias de produção (19.461 turnos) nenhum trace ficou pendurado e só 6 falharam (todos reinício de deploy): a exceção quase nunca escapa
 *    do nó, que já a converte em «IA indisponível». O ganho de verdade está em `passarEmFalhaDoModelo` (graph.ts, chave `erro-passa-a-equipe`).
 */
import { isGraphBubbleUp, isNodeTimeoutError } from '@langchain/langgraph';
import { ehErroDeSaldoOuCota } from './erro-de-saldo.js';

/** Cópia literal de `DEFAULT_STATUS_NO_RETRY` do @langchain/langgraph 1.4.21 (dist/pregel/retry.js) — conferida idêntica no 1.7.7. */
const STATUS_QUE_O_LANGGRAPH_NAO_REPETE = [400, 401, 402, 403, 404, 405, 406, 407, 409];

/** Cópia literal do `DEFAULT_RETRY_ON_HANDLER` do @langchain/langgraph 1.4.21 (idêntico no 1.7.7) — o comportamento de HOJE, que não pode mudar sem querer. */
export function repeticaoPadraoDoLangGraph(error: unknown): boolean {
  const e = error as { message?: unknown; name?: unknown; code?: unknown; status?: unknown; response?: { status?: unknown }; error?: { code?: unknown } } | null;
  const message = typeof e?.message === 'string' ? e.message : '';
  if (message.startsWith('Cancel') || message.startsWith('AbortError') || e?.name === 'AbortError') return false;
  if (e?.name === 'GraphValueError') return false;
  if (e?.code === 'ECONNABORTED') return false;
  const status = e?.response?.status ?? e?.status;
  if (status && STATUS_QUE_O_LANGGRAPH_NAO_REPETE.includes(Number(status))) return false;
  if (e?.error?.code === 'insufficient_quota') return false;
  return true;
}

/** As exclusões NOVAS: repetir não adianta (saldo/cota, recusa, circuito de saldo) ou só atrasa o paciente (estouro do prazo do nó). */
export function repetirNaoAdianta(error: unknown): boolean {
  if (isGraphBubbleUp(error) || isNodeTimeoutError(error)) return true;
  if (error instanceof Error && (error.name === 'LlmRecusaError' || error.name === 'CircuitoDeSaldoAbertoError')) return true;
  return ehErroDeSaldoOuCota(error);
}

/** `retryOn` do nó `agent`: o padrão do LangGraph E NÃO as exclusões novas. */
export function deveTentarDeNovo(error: unknown): boolean {
  if (error == null) return false;
  return repeticaoPadraoDoLangGraph(error) && !repetirNaoAdianta(error);
}
