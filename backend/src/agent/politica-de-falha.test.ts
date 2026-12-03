/**
 * Tolerância a falha do nó `agent` (retryOn, timeout do nó, errorHandler) — e a compatibilidade com thread já gravado:
 * o grafo de teste usa as MESMAS opções do addNode('agent') de graph.ts e o mesmo formato de estado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { AxiosError } from 'axios';
import { Annotation, END, MemorySaver, NodeTimeoutError, START, StateGraph, messagesStateReducer, type NodeError } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';

import { deveTentarDeNovo } from './politica-de-falha.js';
import { LlmTimeoutError } from './llm-policy.js';
import { LlmRecusaError } from '../services/openai.service.js';
import { CircuitoDeSaldoAbertoError } from './circuito.js';
import { KommoApiError } from '../services/kommo.service.js';
import { MOTIVO_DA_PASSAGEM_POR_FALHA, TITULO_DA_PASSAGEM_POR_FALHA, decidirPorFalhaDoModelo, textoQuandoAIANaoRespondeu } from './passa-a-equipe-por-falha.js';
import { passarPorSinalNoTurno } from './passe-por-sinal.js';
import { chamadasDoTurno, pausaDoTurno } from './sinal-de-alerta.js';
import { FALLBACK_INDISPONIVEL } from './llm-policy.js';
import { classificarMotivoHandoff } from '../lib/motivo-handoff.js';
import { CONDICAO_SINAL_DE_ALERTA, ehHandoffPorSinalDeAlerta } from './sinal-de-alerta.js';
import { MOTIVO_ALEGA_FALTA_DE_VAGA } from './tools.js';

const comStatus = (status: number, msg = 'falhou'): Error => Object.assign(new Error(msg), { status });

// Os SDKs reais (não são dependências diretas: resolvidos a partir do pacote do LangChain que os traz).
const req = createRequire(import.meta.url);
function sdk(pacote: string, de: string): any {
  try {
    return createRequire(req.resolve(de))(pacote);
  } catch {
    return null;
  }
}
const Anthropic = sdk('@anthropic-ai/sdk', '@langchain/anthropic');
const OpenAI = sdk('openai', '@langchain/openai');
const h = new Headers();

/** Quantas vezes o nó roda com a política dada (maxAttempts 2): 1 = não repetiu, 2 = repetiu. É o LangGraph de verdade que responde. */
async function tentativas(erro: unknown, comRetryOn: boolean): Promise<number> {
  let n = 0;
  const E = Annotation.Root({ messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }) });
  const g = new StateGraph(E)
    .addNode(
      'agent',
      async () => {
        n++;
        throw erro;
      },
      { retryPolicy: { maxAttempts: 2, initialInterval: 1, logWarning: false, ...(comRetryOn ? { retryOn: deveTentarDeNovo } : {}) } },
    )
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile();
  await g.invoke({ messages: [] }).catch(() => undefined);
  return n;
}

function casosReais(): Array<[string, unknown, 'igual' | 'deixa-de-repetir']> {
  const c: Array<[string, unknown, 'igual' | 'deixa-de-repetir']> = [
    ['undici terminated', new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) }), 'igual'],
    ['undici fetch failed', new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }), 'igual'],
    ['TypeError bug nosso (como era: repete)', new TypeError("Cannot read properties of undefined (reading 'x')"), 'igual'],
    ['DOMException AbortError', new DOMException('This operation was aborted', 'AbortError'), 'igual'],
    ['DOMException TimeoutError', new DOMException('The operation was aborted due to timeout', 'TimeoutError'), 'igual'],
    ['axios timeout ECONNABORTED', new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED'), 'igual'],
    ['axios ECONNRESET', new AxiosError('socket hang up', 'ECONNRESET'), 'igual'],
    ['Kommo 503', new KommoApiError('kommo 503', 503, null), 'igual'],
    ['Kommo 429', new KommoApiError('kommo 429', 429, null), 'igual'],
    ['Kommo 404', new KommoApiError('kommo 404', 404, null), 'igual'],
    ['Kommo sem status (rede)', new KommoApiError('kommo rede', undefined, null), 'igual'],
    ['Prisma P1001', Object.assign(new Error("Can't reach database server"), { name: 'PrismaClientKnownRequestError', code: 'P1001' }), 'igual'],
    ['GraphValueError', Object.assign(new Error('Invalid update'), { name: 'GraphValueError' }), 'igual'],
    ['410 Gone', comStatus(410), 'igual'],
    ['413 grande demais', comStatus(413), 'igual'],
    ['422', comStatus(422), 'igual'],
    ['400', comStatus(400), 'igual'],
    ['401', comStatus(401), 'igual'],
    ['500', comStatus(500), 'igual'],
    ['LlmTimeoutError', new LlmTimeoutError(35000), 'igual'],
    // as exclusões NOVAS
    ['recusa do modelo', new LlmRecusaError('cyber'), 'deixa-de-repetir'],
    ['circuito de saldo aberto', new CircuitoDeSaldoAbertoError('anthropic:x'), 'deixa-de-repetir'],
    ['estouro do prazo do nó', new NodeTimeoutError({ node: 'agent', elapsed: 1, kind: 'run', runTimeout: 1 }), 'deixa-de-repetir'],
    ['429 sem crédito (texto de saldo, sem o campo do OpenAI)', comStatus(429, '429 You have no credits remaining'), 'deixa-de-repetir'],
    ['saldo da Anthropic em 429', comStatus(429, '429 Your credit balance is too low to access the Anthropic API'), 'deixa-de-repetir'],
  ];
  if (Anthropic) {
    const A = Anthropic.default ?? Anthropic;
    const b = (status: number, type: string, message: string) => A.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, h);
    c.push(
      ['anthropic 429 concorrência', b(429, 'rate_limit_error', 'Number of concurrent connections has exceeded your rate limit.'), 'igual'],
      ['anthropic 429 tokens/min', b(429, 'rate_limit_error', 'This request would exceed the rate limit for your organization of 400,000 input tokens per minute.'), 'igual'],
      ['anthropic 529 overloaded', b(529, 'overloaded_error', 'Overloaded'), 'igual'],
      ['anthropic 500', b(500, 'api_error', 'Internal server error'), 'igual'],
      ['anthropic conexão', new A.APIConnectionError({ message: 'Connection error.', cause: new TypeError('fetch failed') }), 'igual'],
      ['anthropic timeout', new A.APIConnectionTimeoutError(), 'igual'],
      ['anthropic 400 saldo (400 já não repetia)', b(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 'igual'],
      ['anthropic 413', b(413, 'request_too_large', 'Request exceeds the maximum allowed number of bytes.'), 'igual'],
    );
  }
  if (OpenAI) {
    const O = OpenAI.default ?? OpenAI;
    c.push(
      ['openai 429 tpm', O.APIError.generate(429, { message: 'Rate limit reached for gpt-4o-mini on tokens per min (TPM). Please try again in 1.2s.', type: 'tokens', code: 'rate_limit_exceeded' }, undefined, h), 'igual'],
      ['openai 429 quota (já não repetia)', O.APIError.generate(429, { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' }, undefined, h), 'igual'],
      ['openai conexão', new O.APIConnectionError({ message: 'Connection error.' }), 'igual'],
      ['openai 503', O.APIError.generate(503, { message: 'The server is overloaded or not ready yet.' }, undefined, h), 'igual'],
    );
  }
  return c;
}

test('retryOn novo = padrão REAL do LangGraph E NÃO as exclusões novas (erros reais dos SDKs, medido no próprio LangGraph)', async () => {
  assert.ok(Anthropic && OpenAI, 'os SDKs reais precisam ter sido resolvidos (senão o teste não prova nada)');
  const casos = casosReais();
  assert.ok(casos.length >= 37);
  const divergencias: string[] = [];
  for (const [nome, erro, esperado] of casos) {
    const antes = await tentativas(erro, false);
    const depois = await tentativas(erro, true);
    const ok = esperado === 'igual' ? antes === depois : depois === 1 && antes === 2;
    if (!ok) divergencias.push(`${nome}: antes=${antes} depois=${depois} esperado=${esperado}`);
  }
  assert.deepEqual(divergencias, []);
});

test('o 429 de saldo/cota nunca repete; o de limite por minuto repete como antes', () => {
  assert.equal(deveTentarDeNovo(comStatus(429, '429 insufficient_quota')), false);
  assert.equal(deveTentarDeNovo(comStatus(429, '429 Rate limit reached: 50 requests per minute. Please retry in 12s')), true);
  assert.equal(deveTentarDeNovo(null), false);
});

test('o motivo da pausa por falha cai em «IA não soube», não é alerta e não alega falta de vaga', () => {
  assert.equal(classificarMotivoHandoff(MOTIVO_DA_PASSAGEM_POR_FALHA), 'IA não soube');
  assert.equal(ehHandoffPorSinalDeAlerta(MOTIVO_DA_PASSAGEM_POR_FALHA, undefined), false);
  assert.equal(CONDICAO_SINAL_DE_ALERTA.test(MOTIVO_DA_PASSAGEM_POR_FALHA), false);
  assert.equal(MOTIVO_ALEGA_FALTA_DE_VAGA.test(MOTIVO_DA_PASSAGEM_POR_FALHA), false);
});

// ── o grafo de teste: mesmo formato de estado do AgentState (messages, leadId, decision), mesmas opções do nó ─────────────────
const Estado = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  leadId: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  decision: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
});

function montar(args: {
  agente: () => Promise<Partial<typeof Estado.State>>;
  aoFalhar?: (e: NodeError) => Promise<Partial<typeof Estado.State>>;
  retryOn?: (e: unknown) => boolean;
}) {
  return new StateGraph(Estado)
    .addNode('agent', args.agente, {
      retryPolicy: { maxAttempts: 2, initialInterval: 1, retryOn: args.retryOn ?? deveTentarDeNovo, logWarning: false },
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
  assert.equal(motivos[0], MOTIVO_DA_PASSAGEM_POR_FALHA, 'a causa (texto livre) fica no rastro; o motivo é fixo para cair em «IA não soube»');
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

test('a equipe já atende (cartão pausado durante o turno): não pausa e não manda a frase de passagem', async () => {
  let pausou = 0;
  const d = await decidirPorFalhaDoModelo({ ...base, estado: 'ligado', pausar: async () => (pausou++, 'OK'), equipeJaAtende: async () => true });
  assert.equal(d.texto, SEMPRE);
  assert.equal(d.passouAEquipe, false);
  assert.equal(pausou, 0);
  assert.match(d.passo!.title, /a equipe já está atendendo/);
  // leitura da caixinha que falha: segue e pausa (pausar_ia é idempotente)
  const falhou = await decidirPorFalhaDoModelo({
    ...base,
    estado: 'ligado',
    pausar: async () => (pausou++, 'OK — pausada'),
    equipeJaAtende: async () => {
      throw new Error('kommo fora');
    },
  });
  assert.equal(falhou.passouAEquipe, true);
  assert.equal(pausou, 1);
});

// ── a ordem do texto quando a IA cai: sinal de alerta primeiro (achado 1 do #559) ───────────────────────────────────────────
const FRASE_DO_PASSE = 'Sinto muito que você esteja passando por isso. A situação segue com a nossa equipe.';
const decidirPassando = (passouAEquipe: boolean, chamadas: { n: number }) => async () => {
  chamadas.n++;
  return { texto: PASSAGEM, passouAEquipe, passo: null };
};

test('chave DESLIGADA + sinal de alerta cuja pausa falhou 2x (avisou:false): a frase do passe FICA, não vira a de instabilidade', async () => {
  const c = { n: 0 };
  const texto = await textoQuandoAIANaoRespondeu({
    textoDeSempre: SEMPRE,
    modeloJaPausou: false,
    passe: async () => ({ texto: FRASE_DO_PASSE, avisou: false }),
    decidir: async () => {
      c.n++;
      return decidirPorFalhaDoModelo({ ...base, estado: 'desligado', pausar: null });
    },
  });
  assert.equal(texto, FRASE_DO_PASSE);
});

test('só troca o texto quando a conversa de fato passou à equipe; se o passe/modelo já pausou, nem pergunta', async () => {
  const c = { n: 0 };
  const so = (over: Partial<Parameters<typeof textoQuandoAIANaoRespondeu>[0]>) =>
    textoQuandoAIANaoRespondeu({ textoDeSempre: SEMPRE, modeloJaPausou: false, passe: async () => ({ texto: SEMPRE, avisou: false }), decidir: decidirPassando(true, c), ...over });
  assert.equal(await so({}), PASSAGEM);
  assert.equal(await so({ decidir: decidirPassando(false, c) }), SEMPRE, 'pausa que não pegou: texto de sempre');
  const antes = c.n;
  assert.equal(await so({ modeloJaPausou: true }), SEMPRE, 'o modelo já pausou antes de cair');
  assert.equal(await so({ passe: async () => ({ texto: FRASE_DO_PASSE, avisou: true }) }), FRASE_DO_PASSE, 'o alerta já pausou e vale a frase do passe');
  assert.equal(c.n, antes, 'nenhuma segunda pausa');
  let erro = 0;
  assert.equal(
    await so({
      passe: async () => {
        throw new Error('x');
      },
      aoFalharOPasse: () => erro++,
    }),
    PASSAGEM,
  );
  assert.equal(erro, 1);
});

test('o caso do sênior com o passe REAL: sinal de alerta, pausar_ia que falha 2x, chave desligada → a frase do passe, não a de instabilidade', async () => {
  const unit: any = { id: 'u', slug: 'teste', name: 'Teste', category: 'saude', spineEnabled: false };
  const msgs = [new HumanMessage('estou perdendo o controle do xixi desde ontem')];
  const tools: any[] = [{ name: 'pausar_ia', invoke: async () => 'ERRO: Unit não tem kommoPausedFieldId configurado — pausa não pode ser persistida.' }];
  const recorder = { step: async () => undefined };
  const texto = await textoQuandoAIANaoRespondeu({
    textoDeSempre: FALLBACK_INDISPONIVEL,
    modeloJaPausou: pausaDoTurno(chamadasDoTurno(msgs)).pausou,
    passe: () =>
      passarPorSinalNoTurno({ unit, leadId: 123, mensagens: msgs, falasDoPaciente: ['estou perdendo o controle do xixi desde ontem'], tools, recorder, textoFinal: FALLBACK_INDISPONIVEL } as any),
    decidir: () => decidirPorFalhaDoModelo({ estado: 'desligado', origem: 'modelo-fora', causa: 'x', textoDeSempre: FALLBACK_INDISPONIVEL, textoDaPassagem: 'PASSAGEM', pausar: null }),
  });
  assert.notEqual(texto, FALLBACK_INDISPONIVEL);
  assert.match(texto, /equipe/i);
});

test('chave LIGADA: alerta cuja pausa falhou 2x e pausa comum que pegou depois NÃO troca a frase do alerta pela de passagem (lig_alertaFalhou)', async () => {
  const unit: any = { id: 'u', slug: 'teste', name: 'Teste', category: 'saude', spineEnabled: false };
  const msgs = [new HumanMessage('estou perdendo o controle do xixi desde ontem')];
  let pausas = 0;
  // a ferramenta falha nas 2 primeiras (as do alerta) e pega na 3ª (a comum)
  const tools: any[] = [{ name: 'pausar_ia', invoke: async () => (++pausas <= 2 ? 'ERRO: falhou' : 'OK — IA pausada no lead 123') }];
  const recorder = { step: async () => undefined };
  const texto = await textoQuandoAIANaoRespondeu({
    textoDeSempre: FALLBACK_INDISPONIVEL,
    modeloJaPausou: false,
    passe: () =>
      passarPorSinalNoTurno({ unit, leadId: 123, mensagens: msgs, falasDoPaciente: ['estou perdendo o controle do xixi desde ontem'], tools, recorder, textoFinal: FALLBACK_INDISPONIVEL } as any),
    decidir: () => decidirPorFalhaDoModelo({ estado: 'ligado', origem: 'modelo-fora', causa: 'x', textoDeSempre: FALLBACK_INDISPONIVEL, textoDaPassagem: 'PASSAGEM', pausar: async (m) => String(await tools[0].invoke({ motivo: m })) }),
  });
  assert.equal(pausas, 3, 'duas do alerta + uma comum');
  assert.notEqual(texto, 'PASSAGEM');
  assert.notEqual(texto, FALLBACK_INDISPONIVEL);
  assert.match(texto, /equipe/i, 'sai a frase do alerta');
});
