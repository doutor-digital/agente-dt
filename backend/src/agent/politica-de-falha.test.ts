/**
 * Tolerância a falha do nó `agent` (retryOn, timeout do nó, errorHandler) — e a compatibilidade com thread já gravado:
 * o grafo de teste usa as MESMAS opções do addNode('agent') de graph.ts e o mesmo formato de estado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Annotation, END, MemorySaver, START, StateGraph, messagesStateReducer, type NodeError } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';

import { PRAZO_DO_NO_PADRAO_MS, deveTentarDeNovo, prazoDoNoAgente } from './politica-de-falha.js';
import { LlmTimeoutError } from './llm-policy.js';
import { LlmRecusaError } from '../services/openai.service.js';
import { CircuitoDeSaldoAbertoError } from './circuito.js';
import { TITULO_DA_PASSAGEM_POR_FALHA, decidirPorFalhaDoModelo } from './passa-a-equipe-por-falha.js';

const comStatus = (status: number, msg = 'falhou'): Error => Object.assign(new Error(msg), { status });

test('repete o que passa: 5xx, timeout, rede, 429 de limite por minuto, banco instável', () => {
  assert.equal(deveTentarDeNovo(comStatus(500)), true);
  assert.equal(deveTentarDeNovo(comStatus(503)), true);
  assert.equal(deveTentarDeNovo(comStatus(529, 'overloaded_error')), true);
  assert.equal(deveTentarDeNovo(new LlmTimeoutError(35000)), true);
  assert.equal(deveTentarDeNovo(new Error('connect ECONNRESET 10.0.0.1:443')), true);
  assert.equal(deveTentarDeNovo(new Error('request timed out')), true);
  assert.equal(deveTentarDeNovo(comStatus(408)), true);
  assert.equal(deveTentarDeNovo(comStatus(429, '429 Rate limit reached: 50 requests per minute. Please retry in 12s')), true);
  assert.equal(deveTentarDeNovo(comStatus(429, '429 Too Many Requests')), true);
  assert.equal(deveTentarDeNovo(Object.assign(new Error('pool'), { code: 'P2024' })), true);
  assert.equal(deveTentarDeNovo(Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } })), true);
  assert.equal(deveTentarDeNovo(new Error('fetch failed')), true);
});

test('não repete saldo, cota, 4xx, recusa, circuito de saldo, estouro do nó nem bug nosso; o que não conhecemos segue repetindo como antes', () => {
  assert.equal(deveTentarDeNovo(comStatus(400, '400 Your credit balance is too low to access the Anthropic API')), false);
  assert.equal(deveTentarDeNovo(comStatus(429, '429 You have no credits remaining')), false);
  assert.equal(deveTentarDeNovo(comStatus(429, '429 insufficient_quota')), false);
  assert.equal(deveTentarDeNovo(comStatus(402)), false);
  assert.equal(deveTentarDeNovo(comStatus(400)), false);
  assert.equal(deveTentarDeNovo(comStatus(401)), false);
  assert.equal(deveTentarDeNovo(comStatus(404)), false);
  assert.equal(deveTentarDeNovo(comStatus(422)), false);
  assert.equal(deveTentarDeNovo(new LlmRecusaError('cyber')), false);
  assert.equal(deveTentarDeNovo(new CircuitoDeSaldoAbertoError('anthropic:x')), false);
  assert.equal(deveTentarDeNovo(new TypeError('x is not a function')), false);
  assert.equal(deveTentarDeNovo(new Error('coisa estranha')), true, 'desconhecido: comportamento de antes (o LangGraph repetia)');
  assert.equal(deveTentarDeNovo(null), false);
  assert.equal(deveTentarDeNovo(undefined), false);
});

test('prazo do nó: sem a chave ligada NÃO existe; com ela, 240 s; o ambiente muda ou desliga (0)', () => {
  assert.equal(prazoDoNoAgente(false, undefined), undefined, 'chave desligada/seco: nada muda');
  assert.equal(prazoDoNoAgente(false, ''), undefined);
  assert.equal(prazoDoNoAgente(true, undefined), PRAZO_DO_NO_PADRAO_MS);
  assert.equal(prazoDoNoAgente(true, ''), PRAZO_DO_NO_PADRAO_MS);
  assert.equal(prazoDoNoAgente(true, '90000'), 90000);
  assert.equal(prazoDoNoAgente(false, '90000'), 90000, 'pedido explícito no ambiente vale mesmo sem a chave');
  assert.equal(prazoDoNoAgente(true, '0'), undefined);
  assert.equal(prazoDoNoAgente(true, 'abc'), PRAZO_DO_NO_PADRAO_MS);
  assert.equal(prazoDoNoAgente(true, '-5'), PRAZO_DO_NO_PADRAO_MS);
  assert.equal(prazoDoNoAgente(false, 'abc'), undefined);
});

// ── o grafo de teste: mesmo formato de estado do AgentState (messages, leadId, decision), mesmas opções do nó ─────────────────
const Estado = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  leadId: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  decision: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
});

function montar(args: {
  agente: () => Promise<Partial<typeof Estado.State>>;
  runTimeout?: number;
  aoFalhar?: (e: NodeError) => Promise<Partial<typeof Estado.State>>;
  retryOn?: (e: unknown) => boolean;
}) {
  return new StateGraph(Estado)
    .addNode('agent', args.agente, {
      retryPolicy: { maxAttempts: 2, initialInterval: 1, retryOn: args.retryOn ?? deveTentarDeNovo, logWarning: false },
      ...(args.runTimeout ? { timeout: { runTimeout: args.runTimeout } } : {}),
      // como no graph.ts: o handler só existe com a chave ligada
      ...(args.aoFalhar ? { errorHandler: async (_s: typeof Estado.State, falha: NodeError) => args.aoFalhar!(falha) } : {}),
    })
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: new MemorySaver() });
}
const cfg = (id: string) => ({ configurable: { thread_id: id } });
const entrada = { leadId: 1, messages: [new HumanMessage('oi')] };

test('5xx: o nó roda de novo e a segunda tentativa vale', async () => {
  let chamadas = 0;
  const g = montar({
    agente: async () => {
      chamadas++;
      if (chamadas === 1) throw comStatus(503, 'service unavailable');
      return { decision: 'ok', messages: [new AIMessage('ok')] };
    },
  });
  const r = await g.invoke(entrada, cfg('t1'));
  assert.equal(chamadas, 2);
  assert.equal(r.decision, 'ok');
});

test('saldo/4xx: o nó roda UMA vez só e o erro original sai (nada de repetir escrita)', async () => {
  let chamadas = 0;
  const g = montar({
    agente: async () => {
      chamadas++;
      throw comStatus(400, '400 Your credit balance is too low to access the Anthropic API');
    },
  });
  await assert.rejects(() => g.invoke(entrada, cfg('t2')), /credit balance is too low/);
  assert.equal(chamadas, 1);
});

test('errorHandler que devolve texto: o turno acaba com ele e o fluxo segue para o fim', async () => {
  let chamadas = 0;
  const g = montar({
    agente: async () => {
      chamadas++;
      throw comStatus(500);
    },
    aoFalhar: async () => ({ decision: 'passou à equipe', messages: [new AIMessage('passou à equipe')] }),
  });
  const r = await g.invoke(entrada, cfg('t3'));
  assert.equal(chamadas, 2, 'as 2 tentativas foram feitas antes do handler');
  assert.equal(r.decision, 'passou à equipe');
});

test('SEM errorHandler (chave desligada): o erro original sobe e o trace segue FAILED como antes', async () => {
  const g = montar({
    agente: async () => {
      throw comStatus(500, 'boom original');
    },
  });
  await assert.rejects(() => g.invoke(entrada, cfg('t4')), /boom original/);
});

test('ARMADILHA do LangGraph 1.4.21: errorHandler que relança ENGOLE o erro (o invoke resolve como se desse certo)', async () => {
  const g = new StateGraph(Estado)
    .addNode(
      'agent',
      async () => {
        throw new Error('boom');
      },
      {
        retryPolicy: { maxAttempts: 1, logWarning: false },
        errorHandler: async (_s: typeof Estado.State, f: NodeError) => {
          throw f.error;
        },
      },
    )
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: new MemorySaver() });
  const r = await g.invoke(entrada, cfg('t4b'));
  assert.equal(r.decision, null, 'por isso o graph.ts só registra o handler com a chave ligada, e o handler SEMPRE devolve um texto');
});

test('timeout do nó: nó pendurado estoura, NÃO repete (esperar de novo o prazo inteiro) e cai no handler', async () => {
  let chamadas = 0;
  const g = montar({
    runTimeout: 50,
    agente: async () => {
      chamadas++;
      await new Promise((r) => setTimeout(r, 400));
      return { decision: 'tarde demais', messages: [new AIMessage('tarde demais')] };
    },
    aoFalhar: async (f) => ({ decision: `handler:${f.error.name}`, messages: [new AIMessage('x')] }),
  });
  const r = await g.invoke(entrada, cfg('t5'));
  assert.equal(chamadas, 1);
  assert.match(String(r.decision), /^handler:NodeTimeoutError/);
});

test('turno dentro do prazo do nó não é cortado', async () => {
  const g = montar({
    runTimeout: 2000,
    agente: async () => {
      await new Promise((r) => setTimeout(r, 30));
      return { decision: 'ok', messages: [new AIMessage('ok')] };
    },
  });
  assert.equal((await g.invoke(entrada, cfg('t6'))).decision, 'ok');
});

test('compatibilidade: thread gravado ANTES (sem as opções novas) continua no grafo novo', async () => {
  const saver = new MemorySaver();
  const antigo = new StateGraph(Estado)
    .addNode('agent', async () => ({ decision: 'primeira', messages: [new AIMessage('primeira')] }), { retryPolicy: { maxAttempts: 2 } })
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: saver });
  await antigo.invoke(entrada, cfg('velho'));

  const novo = new StateGraph(Estado)
    .addNode('agent', async () => ({ decision: 'segunda', messages: [new AIMessage('segunda')] }), {
      retryPolicy: { maxAttempts: 2, retryOn: deveTentarDeNovo },
      timeout: { runTimeout: 5000 },
      errorHandler: async (_s: typeof Estado.State, f: NodeError) => {
        throw f.error;
      },
    })
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: saver });
  const r = await novo.invoke({ leadId: 1, messages: [new HumanMessage('de novo')] }, cfg('velho'));
  assert.equal(r.decision, 'segunda');
  assert.equal(r.messages.length, 4, 'o histórico do thread antigo veio junto (oi, primeira, de novo, segunda)');
});

// ── erro-passa-a-equipe ───────────────────────────────────────────────────────────────────────────────────────────────────────
const SEMPRE = 'Opa, tive uma instabilidade';
const PASSAGEM = 'Vou te passar para uma pessoa da equipe';
const base = { origem: 'modelo-fora' as const, causa: 'o modelo não respondeu', textoDeSempre: SEMPRE, textoDaPassagem: PASSAGEM };

test('erro-passa-a-equipe desligada: texto de sempre, nenhuma pausa, nenhum passo', async () => {
  let pausou = 0;
  const d = await decidirPorFalhaDoModelo({ ...base, estado: 'desligado', pausar: async () => (pausou++, 'OK') });
  assert.equal(d.texto, SEMPRE);
  assert.equal(d.passo, null);
  assert.equal(pausou, 0);
});

test('erro-passa-a-equipe em seco: registra que teria passado e NÃO pausa (o paciente recebe o texto de sempre)', async () => {
  let pausou = 0;
  const d = await decidirPorFalhaDoModelo({ ...base, estado: 'seco', pausar: async () => (pausou++, 'OK') });
  assert.equal(d.texto, SEMPRE);
  assert.equal(d.passouAEquipe, false);
  assert.match(d.passo!.title, /teria passado à equipe/);
  assert.equal(pausou, 0);
});

test('erro-passa-a-equipe ligada: pausa pelo pausar_ia e troca o texto só se a pausa pegou', async () => {
  const motivos: string[] = [];
  const ok = await decidirPorFalhaDoModelo({ ...base, estado: 'ligado', pausar: async (m) => (motivos.push(m), 'OK — IA pausada no lead 1') });
  assert.equal(ok.texto, PASSAGEM);
  assert.equal(ok.passouAEquipe, true);
  assert.equal(motivos.length, 1);
  assert.match(motivos[0], /o modelo não respondeu/, 'o motivo da pausa diz o que falhou de verdade');
  assert.equal(ok.passo!.title, TITULO_DA_PASSAGEM_POR_FALHA, 'o vigia da rede conta por este título');

  const recusou = await decidirPorFalhaDoModelo({ ...base, estado: 'ligado', pausar: async () => 'ERRO: Unit não tem kommoPausedFieldId' });
  assert.equal(recusou.texto, SEMPRE, 'sem pausa não se promete a equipe');
  assert.equal(recusou.passo!.kind, 'ERROR');

  const lancou = await decidirPorFalhaDoModelo({
    ...base,
    estado: 'ligado',
    pausar: async () => {
      throw new Error('kommo fora');
    },
  });
  assert.equal(lancou.texto, SEMPRE);

  const semFerramenta = await decidirPorFalhaDoModelo({ ...base, estado: 'ligado', pausar: null });
  assert.equal(semFerramenta.texto, SEMPRE);
});
