import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';
import { ChatAnthropic } from '@langchain/anthropic';

// O prisma é criado no import e respeita globalThis.__prisma__: um falso no lugar dele evita banco no teste.
const llmCallGravadas: Array<Record<string, unknown>> = [];
(globalThis as { __prisma__?: unknown }).__prisma__ = {
  llmCall: {
    create: async (a: { data: Record<string, unknown> }) => {
      llmCallGravadas.push(a.data);
      return {};
    },
  },
};

const {
  calculateCost,
  configurarRaciocinioAnthropic,
  createChatModel,
  detectarRecusa,
  invokeChatModel,
  LlmRecusaError,
  maxTokensComFolga,
  PISO_MAX_TOKENS_OPUS_5_5,
  resolveAnthropicEffort,
} =
  await import('./openai.service.js');
const { ehFalhaDeInfra } = await import('../agent/circuito.js');
const { ehFalhaDeChave } = await import('../agent/chave-reserva.js');
const { gastoDaConversa } = await import('../agent/teto-conversa.js');
const { logger } = await import('../lib/logger.js');

// ---------------------------------------------------------------- raciocínio

test('modelos de hoje seguem EXATAMENTE como estavam: thinking disabled, sem invocationKwargs', () => {
  for (const m of ['claude-opus-4-8', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'claude-opus-5']) {
    assert.deepEqual(configurarRaciocinioAnthropic(m, null), { thinking: { type: 'disabled' } }, m);
    assert.deepEqual(
      configurarRaciocinioAnthropic(m, 'medium'),
      { thinking: { type: 'disabled' }, outputConfig: { effort: 'medium' } },
      m,
    );
  }
});

test('sonnet 5.5: between_tools por invocationKwargs; effort só se a unidade tem', () => {
  assert.deepEqual(configurarRaciocinioAnthropic('claude-sonnet-5-5', null), {
    thinking: { type: 'adaptive' },
    invocationKwargs: { thinking: { type: 'between_tools' } },
  });
  assert.deepEqual(configurarRaciocinioAnthropic('claude-sonnet-5-5', 'high').outputConfig, { effort: 'high' });
});

test('opus 5.5: nunca disabled; sem effort na unidade manda low (padrão da API seria medium)', () => {
  const r = configurarRaciocinioAnthropic('claude-opus-5-5', null);
  assert.deepEqual(r.thinking, { type: 'adaptive' });
  assert.equal(r.invocationKwargs, undefined);
  assert.deepEqual(r.outputConfig, { effort: 'low' });
  assert.deepEqual(configurarRaciocinioAnthropic('claude-opus-5-5', 'high').outputConfig, { effort: 'high' });
});

test('haiku 5.5: disabled (vale com effort <= high), effort só se a unidade tem', () => {
  assert.deepEqual(configurarRaciocinioAnthropic('claude-haiku-5-5', null), { thinking: { type: 'disabled' } });
  assert.deepEqual(configurarRaciocinioAnthropic('claude-haiku-5-5', 'low').outputConfig, { effort: 'low' });
});

function unidadeAnthropic(modelo: string, effort: string | null) {
  return { llmProvider: 'anthropic', anthropicApiKey: 'sk-teste', anthropicModel: modelo, anthropicEffort: effort } as never;
}

test('payload final por família (invocationParams do LangChain)', () => {
  const casos: Array<[string, string | null, unknown, unknown]> = [
    ['claude-opus-4-8', null, { type: 'disabled' }, undefined],
    ['claude-sonnet-5', 'low', { type: 'disabled' }, { effort: 'low' }],
    ['claude-sonnet-5-5', null, { type: 'between_tools' }, undefined],
    ['claude-sonnet-5-5', 'medium', { type: 'between_tools' }, { effort: 'medium' }],
    ['claude-opus-5-5', null, { type: 'adaptive' }, { effort: 'low' }],
    ['claude-haiku-5-5', null, { type: 'disabled' }, undefined],
  ];
  for (const [modelo, effort, thinking, output] of casos) {
    const m = createChatModel(unidadeAnthropic(modelo, effort)) as ChatAnthropic;
    const p = m.invocationParams({}) as Record<string, unknown>;
    assert.deepEqual(p.thinking, thinking, `${modelo} thinking`);
    assert.deepEqual(p.output_config, output, `${modelo} output_config`);
    // sem temperature/top_p/top_k no payload (a 5.5 recusa sampling manual)
    for (const k of ['temperature', 'top_p', 'top_k']) {
      assert.ok(p[k] === undefined || p[k] === null, `${modelo} não leva ${k}`);
    }
  }
});

// ---------------------------------------------------------------- max_tokens

test('piso de max_tokens só na Opus 5.5; os outros modelos ficam com o valor pedido', () => {
  assert.equal(PISO_MAX_TOKENS_OPUS_5_5, 4096);
  assert.equal(maxTokensComFolga('claude-opus-5-5', 1), 4096); // keepalive
  assert.equal(maxTokensComFolga('claude-opus-5-5', 300), 4096); // follow-up
  assert.equal(maxTokensComFolga('claude-opus-5-5', 1024), 4096);
  assert.equal(maxTokensComFolga('claude-opus-5-5', 8000), 8000); // nunca reduz
  assert.equal(maxTokensComFolga('claude-opus-5-5-latest', 400), 4096);
  for (const m of ['claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5']) {
    assert.equal(maxTokensComFolga(m, 1), 1, m);
    assert.equal(maxTokensComFolga(m, 300), 300, m);
  }
});

test('createChatModel: max_tokens do payload sobe na Opus 5.5 e fica idêntico nos modelos de hoje', () => {
  const max = (modelo: string, pedido?: number) =>
    (createChatModel(unidadeAnthropic(modelo, null), pedido === undefined ? {} : { maxTokens: pedido }) as ChatAnthropic).invocationParams(
      {},
    ).max_tokens;
  assert.equal(max('claude-opus-5-5', 1), 4096);
  assert.equal(max('claude-opus-5-5'), 4096);
  assert.equal(max('claude-opus-4-8', 1), 1);
  assert.equal(max('claude-opus-4-8', 300), 300);
  assert.equal(max('claude-opus-4-8'), 1024);
  assert.equal(max('claude-sonnet-5-5', 400), 400);
});

// ---------------------------------------------------------------- preço

test('família 5.5 está na tabela: sonnet 2/10, opus 4/20, haiku 0,10/0,50', () => {
  assert.equal(calculateCost('claude-sonnet-5-5', 1_000_000, 1_000_000), 12);
  assert.equal(calculateCost('claude-opus-5-5', 1_000_000, 1_000_000), 24);
  assert.equal(calculateCost('claude-haiku-5-5', 100_000, 100_000), 0.06);
});

test('opus 5.5: leitura de cache a 0,05x da entrada (US$ 0,20/MTok); os demais seguem 0,1x', () => {
  assert.equal(calculateCost('claude-opus-5-5', 1_000_000, 0, 1_000_000), 0.2);
  assert.equal(calculateCost('claude-opus-4-8', 1_000_000, 0, 1_000_000), 0.5); // 5 x 0,1
});

test('sonnet 5.5: leitura de cache a US$ 0,10/MTok (0,05x); o Sonnet 5 segue a US$ 0,20 — o resto do preço é igual', () => {
  assert.equal(calculateCost('claude-sonnet-5-5', 1_000_000, 0, 1_000_000), 0.1);
  assert.equal(calculateCost('claude-sonnet-5', 1_000_000, 0, 1_000_000), 0.2);
  // entrada, saída e gravação (5 min a 1,25x, 1 h a 2x) NÃO mudam entre os dois
  for (const [lido, g5, g1] of [[0, 0, 0], [0, 1_000_000, 0], [0, 0, 1_000_000]] as const) {
    assert.equal(calculateCost('claude-sonnet-5-5', 1_000_000, 1_000_000, lido, g5, g1), calculateCost('claude-sonnet-5', 1_000_000, 1_000_000, lido, g5, g1));
  }
  assert.equal(calculateCost('claude-sonnet-5-5', 1_000_000, 0, 0, 0, 1_000_000), 4); // gravação de 1 h = 2x a entrada
  assert.equal(calculateCost('claude-sonnet-5-5', 1_000_000, 0, 0, 1_000_000, 0), 2.5); // gravação de 5 min = 1,25x
  // um turno real da Sofia (60 mil lidos do cache + 3 mil gravados em 5 min + 300 de saída): metade da leitura, o resto igual
  const turno = (m: string) => calculateCost(m, 63_400, 300, 60_000, 3_000, 0);
  assert.equal(turno('claude-sonnet-5'), 0.0233); // 400 sem cache 0,0008 + leitura 0,012 + gravação 0,0075 + saída 0,003
  assert.equal(turno('claude-sonnet-5-5'), 0.0173); // a leitura cai de 0,012 para 0,006
  // com sufixo de data o preço é o mesmo modelo (e NÃO o do sonnet-5)
  assert.equal(calculateCost('claude-sonnet-5-5-20270101', 1_000_000, 0, 1_000_000), 0.1);
});

test('Sonnet 5 continua byte a byte igual: payload, max_tokens e raciocínio de hoje', () => {
  const m = createChatModel(unidadeAnthropic('claude-sonnet-5', null)) as ChatAnthropic;
  const p = m.invocationParams({}) as Record<string, unknown>;
  assert.deepEqual(p.thinking, { type: 'disabled' });
  assert.equal(p.output_config, undefined);
  assert.equal(p.max_tokens, 1024);
  assert.equal(JSON.stringify(configurarRaciocinioAnthropic('claude-sonnet-5', null)), '{"thinking":{"type":"disabled"}}');
  assert.equal(JSON.stringify(configurarRaciocinioAnthropic('claude-sonnet-5', 'low')), '{"thinking":{"type":"disabled"},"outputConfig":{"effort":"low"}}');
  // e o mesmo id com sufixo de data não vira 5.5
  assert.deepEqual(configurarRaciocinioAnthropic('claude-sonnet-5-20261001', null), { thinking: { type: 'disabled' } });
});

test('sonnet 5.5 com effort xhigh/max não é aceito pela unidade (só low/medium/high): nunca chega ao between_tools com xhigh', () => {
  // between_tools só vale com effort ≤ high: a unidade só pode guardar low/medium/high (resolveAnthropicEffort descarta o resto)
  assert.equal(resolveAnthropicEffort('xhigh'), null);
  assert.equal(resolveAnthropicEffort('max'), null);
  const p = (createChatModel(unidadeAnthropic('claude-sonnet-5-5', 'max')) as ChatAnthropic).invocationParams({}) as Record<string, unknown>;
  assert.deepEqual(p.thinking, { type: 'between_tools' });
  assert.equal(p.output_config, undefined);
});

test('haiku 5.5: prompt acima de 100 mil tokens é cobrado inteiro a 0,50/2,50', () => {
  assert.equal(calculateCost('claude-haiku-5-5', 100_000, 1_000_000), 0.01 + 0.5);
  assert.equal(calculateCost('claude-haiku-5-5', 100_001, 1_000_000), Math.round((100_001 / 1e6) * 0.5 * 1e6) / 1e6 + 2.5);
});

test('claude-* desconhecido: avisa UMA vez e estima pelo Anthropic mais caro (não devolve 0)', (t) => {
  const aviso = t.mock.method(logger, 'warn', () => undefined);
  const custo = calculateCost('claude-modelo-do-futuro', 1_000_000, 1_000_000);
  assert.equal(custo, 30); // opus 4.x: 5 + 25
  calculateCost('claude-modelo-do-futuro', 10, 10);
  assert.equal(aviso.mock.callCount(), 1);
  calculateCost('claude-outro-do-futuro', 10, 10);
  assert.equal(aviso.mock.callCount(), 2);
});

test('id com sufixo de data ou -latest usa o preço do mesmo modelo, sem aviso nem estimativa cara', (t) => {
  const aviso = t.mock.method(logger, 'warn', () => undefined);
  assert.equal(calculateCost('claude-haiku-5-5-latest', 100_000, 100_000), 0.06);
  assert.equal(calculateCost('claude-sonnet-5-5-20261001', 1_000_000, 0), 2);
  assert.equal(calculateCost('claude-haiku-4-5-20251001', 1_000_000, 0), 1);
  assert.equal(aviso.mock.callCount(), 0);
});

test('outro número de versão NÃO herda o preço do anterior: sonnet-5-6 e opus-5-6 caem no fallback com aviso', (t) => {
  const aviso = t.mock.method(logger, 'warn', () => undefined);
  // fallback = maior entrada (5) + maior saída (25) entre os Anthropic da tabela
  assert.equal(calculateCost('claude-sonnet-5-6', 1_000_000, 1_000_000), 30);
  assert.equal(calculateCost('claude-opus-5-6', 1_000_000, 1_000_000), 30);
  assert.equal(aviso.mock.callCount(), 2);
});

test('o fallback é o maior preço entre os claude-* — um modelo mais caro de outro provedor não entra', (t) => {
  t.mock.method(logger, 'warn', () => undefined);
  // gpt-4 custa 30/60 na tabela e gpt-5 5/15: nenhum deles pode puxar o fallback do claude
  assert.equal(calculateCost('claude-qualquer-novo', 1_000_000, 0), 5);
  assert.equal(calculateCost('claude-qualquer-novo', 0, 1_000_000), 25);
});

test('modelo não-Anthropic desconhecido segue custando zero', () => {
  assert.equal(calculateCost('modelo-inexistente', 1000, 1000), 0);
});

// ---------------------------------------------------------------- recusa

test('detectarRecusa lê stop_reason e a categoria onde o LangChain colocar', () => {
  assert.equal(detectarRecusa({ additional_kwargs: { stop_reason: 'end_turn' } }), null);
  assert.equal(detectarRecusa(null), null);
  assert.deepEqual(detectarRecusa({ additional_kwargs: { stop_reason: 'refusal' } }), { categoria: null });
  assert.deepEqual(
    detectarRecusa({ additional_kwargs: { stop_reason: 'refusal', stop_details: { category: 'cyber' } } }),
    { categoria: 'cyber' },
  );
  assert.deepEqual(
    detectarRecusa({ response_metadata: { stop_reason: 'refusal', stop_details: { category: 'bio' } } }),
    { categoria: 'bio' },
  );
});

test('LlmRecusaError não é falha de infra nem de chave (não abre circuito nem aciona chave reserva)', () => {
  const e = new LlmRecusaError('cyber');
  assert.equal(e.name, 'LlmRecusaError');
  assert.equal(ehFalhaDeInfra(e), false);
  assert.equal(ehFalhaDeChave(e), null);
});

test('invokeChatModel: refusal vira LlmRecusaError, grava o gasto UMA vez (como erro, para aparecer no painel) e nunca devolve a resposta', async (t) => {
  llmCallGravadas.length = 0;
  t.mock.method(logger, 'warn', () => undefined);
  const resposta = new AIMessage({
    content: '',
    additional_kwargs: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: null } },
    usage_metadata: { input_tokens: 1_000_000, output_tokens: 0, total_tokens: 1_000_000 },
  });
  const conversaId = 'conv-recusa-teste';
  await assert.rejects(
    invokeChatModel({
      model: { invoke: async () => resposta },
      messages: [],
      unitId: null,
      traceId: 't1',
      modelName: 'claude-sonnet-5-5',
      provider: 'anthropic',
      conversaId,
    }),
    (err: unknown) => err instanceof LlmRecusaError && err.categoria === 'cyber',
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(llmCallGravadas.length, 1);
  assert.equal(llmCallGravadas[0]!.status, 'error');
  assert.match(String(llmCallGravadas[0]!.errorMessage), /refusal.*cyber/);
  assert.equal(Number(llmCallGravadas[0]!.promptTokens), 1_000_000);
  assert.equal(gastoDaConversa(conversaId).usd, 2); // a recusa consumiu token e entra no teto
});

test('invokeChatModel: resposta normal passa direto', async () => {
  const resposta = new AIMessage({ content: 'oi', additional_kwargs: { stop_reason: 'end_turn' } });
  const r = await invokeChatModel({
    model: { invoke: async () => resposta },
    messages: [],
    unitId: null,
    traceId: 't2',
    modelName: 'claude-sonnet-5-5',
    provider: 'anthropic',
  });
  assert.equal(r, resposta);
});

test('invokeChatModel: o sinal de quem chamou chega ao modelo (o prazo cancela a chamada, não só a gravação que vem depois)', async () => {
  const ac = new AbortController();
  let recebido: AbortSignal | undefined;
  const resposta = new AIMessage({ content: 'oi', additional_kwargs: { stop_reason: 'end_turn' } });
  await invokeChatModel({
    model: {
      invoke: async (_m, opcoes) => {
        recebido = opcoes?.signal;
        return resposta;
      },
    },
    messages: [],
    unitId: null,
    traceId: 't3',
    modelName: 'claude-sonnet-5-5',
    provider: 'anthropic',
    signal: ac.signal,
  });
  assert.equal(recebido, ac.signal);
  // sem sinal, nada muda para quem já chamava assim
  let semSinal: AbortSignal | undefined | 'nao-chamou' = 'nao-chamou';
  await invokeChatModel({
    model: {
      invoke: async (_m, opcoes) => {
        semSinal = opcoes?.signal;
        return resposta;
      },
    },
    messages: [],
    unitId: null,
    traceId: 't4',
    modelName: 'claude-sonnet-5-5',
    provider: 'anthropic',
  });
  assert.equal(semSinal, undefined);
});
