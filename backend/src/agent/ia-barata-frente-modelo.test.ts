/**
 * Teste de 2 semanas (João 14/12/2026): o MODELO da frente por unidade. Sem chave = Haiku (Araguaína não muda); `ia-barata-frente-luna` = Luna pela
 * OpenAI; `ia-barata-frente-deepseek` = DeepSeek pelo OpenRouter com retenção zero em TODA chamada. O corpo das requisições é conferido com um
 * `fetch` falso (nenhuma chamada sai da máquina).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { ChatOpenAICompletions } from '@langchain/openai';
import { z } from 'zod';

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
  ID_FRENTE_DEEPSEEK,
  ID_FRENTE_LUNA,
  MODELOS_DA_FRENTE,
  MODELO_DA_FRENTE,
  PROVEDOR_OPENROUTER,
  UNIDADES_DO_PILOTO_IA_BARATA,
  atenderPelaFrente,
  comMensagensParaOpenAI,
  criarModeloDaFrenteForaDaAnthropic,
  ferramentaPassarTurno,
  ferramentasParaOpenAI,
  frenteHaikuLigadaNaUnidade,
  iaBarataNaFrenteEstado,
  mensagensParaOpenAI,
  modeloDaFrenteDaUnidade,
} = await import('./ia-barata-na-frente.js');
const { decidirDaFrente } = await import('./ia-barata-na-frente.js');
const { calculateCost, invokeChatModel, usoNoFormatoDaAnthropic } = await import('../services/openai.service.js');
const { AUTOMACOES } = await import('../lib/automacoes.js');

const IMPERATRIZ = 'doutor-hernia-imperatriz';
const SEIS_DE_14_12 = ['doutor-hernia-maraba', 'doutor-hernia-acailandia', 'doutor-hernia-rioverde', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-porto'];
const ARAGUAINA = 'doutor-hernia-araguaina';
const CHAVES = { openai: 'sk-teste-openai', openrouter: 'sk-or-teste' };

// ——— a escolha por unidade ———

test('sem chave de modelo = Haiku (Araguaína e Imperatriz sem linha gravada não mudam)', () => {
  for (const slug of [ARAGUAINA, IMPERATRIZ]) assert.deepEqual(modeloDaFrenteDaUnidade(slug, CHAVES, {}), MODELOS_DA_FRENTE.haiku);
  assert.equal(MODELOS_DA_FRENTE.haiku.modelo, MODELO_DA_FRENTE);
});

test('ia-barata-frente-luna ligada = Luna pela OpenAI; ia-barata-frente-deepseek = DeepSeek pelo OpenRouter', () => {
  assert.deepEqual(modeloDaFrenteDaUnidade(IMPERATRIZ, CHAVES, { luna: IMPERATRIZ }), { id: 'luna', modelo: 'gpt-5.6-luna', provedor: 'openai' });
  assert.deepEqual(modeloDaFrenteDaUnidade(IMPERATRIZ, CHAVES, { deepseek: IMPERATRIZ }).provedor, 'openrouter');
  // a linha de uma unidade não vale para a outra
  assert.equal(modeloDaFrenteDaUnidade(ARAGUAINA, CHAVES, { luna: IMPERATRIZ }).id, 'haiku');
});

test('sem a chave de API do provedor, ou com as duas chaves de modelo ligadas, a frente fica no Haiku', () => {
  assert.equal(modeloDaFrenteDaUnidade(IMPERATRIZ, { openai: 'sk-x' }, { deepseek: IMPERATRIZ }).id, 'haiku', 'DeepSeek sem OPENROUTER_API_KEY');
  assert.equal(modeloDaFrenteDaUnidade(IMPERATRIZ, { openrouter: 'sk-or' }, { luna: IMPERATRIZ }).id, 'haiku', 'Luna sem OPENAI_API_KEY');
  assert.equal(modeloDaFrenteDaUnidade(IMPERATRIZ, CHAVES, { luna: IMPERATRIZ, deepseek: IMPERATRIZ }).id, 'haiku', 'as duas = ambígua');
});

test('fora do piloto do Kommo a chave de modelo não vale (Salto, Parauapebas = CRM)', () => {
  for (const slug of ['doutor-hernia-salto', 'doutor-hernia-parauapebas']) {
    assert.equal(modeloDaFrenteDaUnidade(slug, CHAVES, { luna: '*', deepseek: '' }).id, 'haiku');
  }
  assert.deepEqual([...UNIDADES_DO_PILOTO_IA_BARATA], [ARAGUAINA, IMPERATRIZ, ...SEIS_DE_14_12]);
});

// 14/12 17:07 (João: «Pode ligar até janeiro»): as 6 unidades entram na lista; estar na lista NÃO liga nada — só a linha da unidade liga.
test('as 6 unidades novas: sem linha = frente desligada e Sonnet só; com a linha = frente ligada e o modelo escolhido', () => {
  for (const slug of SEIS_DE_14_12) {
    assert.equal(iaBarataNaFrenteEstado(slug, undefined), 'desligado', `${slug} sem nada`);
    assert.equal(iaBarataNaFrenteEstado(slug, ''), 'desligado', `${slug} vazio`);
    assert.equal(iaBarataNaFrenteEstado(slug, IMPERATRIZ), 'desligado', `${slug} com a linha de outra unidade`);
    assert.equal(iaBarataNaFrenteEstado(slug, slug), 'ligado', `${slug} com a sua linha`);
    assert.deepEqual(modeloDaFrenteDaUnidade(slug, CHAVES, {}), MODELOS_DA_FRENTE.haiku, `${slug} sem chave de modelo = Haiku`);
    assert.equal(modeloDaFrenteDaUnidade(slug, CHAVES, { luna: slug }).id, 'luna', `${slug} com a Luna`);
    assert.equal(modeloDaFrenteDaUnidade(slug, CHAVES, { luna: IMPERATRIZ }).id, 'haiku', `${slug}: a Luna de Imperatriz não vaza`);
  }
  // quem não entrou segue de fora, mesmo com a linha gravada
  for (const fora of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-parauapebas']) {
    assert.equal(iaBarataNaFrenteEstado(fora, fora), 'desligado', fora);
    assert.equal(iaBarataNaFrenteEstado(fora, '*'), 'desligado', fora);
  }
});

test('o aquecedor só aquece a frente Haiku (com a Luna a unidade aquece como sempre)', () => {
  const antes = { f: process.env.IA_BARATA_NA_FRENTE_SLUGS, l: process.env.IA_BARATA_FRENTE_LUNA_SLUGS, k: process.env.OPENAI_API_KEY };
  try {
    process.env.IA_BARATA_NA_FRENTE_SLUGS = IMPERATRIZ;
    process.env.OPENAI_API_KEY = 'sk-teste-openai-0123';
    delete process.env.IA_BARATA_FRENTE_LUNA_SLUGS;
    assert.equal(frenteHaikuLigadaNaUnidade(IMPERATRIZ, true, 'claude-sonnet-5'), true);
    process.env.IA_BARATA_FRENTE_LUNA_SLUGS = IMPERATRIZ;
    assert.equal(frenteHaikuLigadaNaUnidade(IMPERATRIZ, true, 'claude-sonnet-5'), false);
  } finally {
    for (const [k, v] of [['IA_BARATA_NA_FRENTE_SLUGS', antes.f], ['IA_BARATA_FRENTE_LUNA_SLUGS', antes.l], ['OPENAI_API_KEY', antes.k]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('catálogo: as duas chaves de modelo existem, nascem desligadas, sem modo seco e só nas unidades do piloto do Kommo', () => {
  for (const id of [ID_FRENTE_LUNA, ID_FRENTE_DEEPSEEK]) {
    const a = AUTOMACOES.find((x) => x.id === id);
    assert.ok(a, id);
    assert.equal(a.quandoVazio, 'desligado');
    assert.equal(a.temSeco, false);
    assert.deepEqual([...(a.soNasUnidades ?? [])], [...UNIDADES_DO_PILOTO_IA_BARATA]);
  }
  assert.ok(AUTOMACOES.find((x) => x.id === 'ia-barata-na-frente')?.soNasUnidades?.includes(IMPERATRIZ));
});

// ——— o que vai à OpenAI / ao OpenRouter ———

/** Histórico como o Kommo monta para a Anthropic: sistema em blocos com cache_control, Sonnet com tool_use, Haiku com raciocínio. */
function historicoDaAnthropic(): BaseMessage[] {
  return [
    new SystemMessage({ content: [{ type: 'text', text: 'REGRAS FIXAS', cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'dinâmico' }] } as never),
    new HumanMessage('oi, tenho dor nas costas'),
    new AIMessage({
      content: [
        { type: 'thinking', thinking: 'pensando', signature: 'assinatura-da-anthropic' },
        { type: 'text', text: 'Vou registrar.' },
        { type: 'tool_use', id: 'toolu_01', name: 'registrar_campo', input: { campo: 'queixa' } },
      ] as never,
      tool_calls: [{ id: 'toolu_01', name: 'registrar_campo', args: { campo: 'queixa' }, type: 'tool_call' }],
    }),
    new ToolMessage({ content: [{ type: 'text', text: 'ok' }] as never, tool_call_id: 'toolu_01' }),
    new HumanMessage({ content: [{ type: 'text', text: 'quanto custa?', cache_control: { type: 'ephemeral' } }] } as never),
  ];
}

const ferramentaStrict = (): DynamicStructuredTool => {
  const t = new DynamicStructuredTool({ name: 'registrar_campo', description: 'registra', schema: z.object({ campo: z.string() }), func: async () => 'ok' });
  // como o `aplicarStrictAnthropic` do grafo deixa: o formato da Anthropic em extras (a ChatOpenAI o mandaria tal e qual)
  (t as { extras?: Record<string, unknown> }).extras = { providerToolDefinition: { name: t.name, description: t.description, input_schema: {}, strict: true } };
  return t;
};

/**
 * Imita a OpenAI/OpenRouter: Chat Completions com `reasoning_effort` E ferramentas = 400, como a OpenAI responde à família gpt-5.6 (o defeito de
 * Imperatriz, 14/12/2026: 100% das chamadas da Luna); Responses API = 200 no formato dela (raciocínio + texto, cache lido em `input_tokens_details`).
 * `ferramenta` = a Responses devolve uma chamada de ferramenta em vez de texto.
 */
function fetchFalso(corpos: Array<{ url: string; body: Record<string, unknown> }>, falhar = false, ferramenta?: { name: string; args: Record<string, unknown> }): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    corpos.push({ url: String(url), body });
    const json = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (falhar) return json(500, { error: { message: 'servidor fora', type: 'server_error' } });
    if (String(url).endsWith('/responses')) {
      const saida = ferramenta
        ? { type: 'function_call', id: 'fc_0abc', call_id: 'call_Luna1', name: ferramenta.name, arguments: JSON.stringify(ferramenta.args), status: 'completed' }
        : { type: 'message', id: 'msg_0abc', role: 'assistant', status: 'completed', phase: 'final_answer', content: [{ type: 'output_text', text: 'A consulta custa R$ 150.', annotations: [] }] };
      return json(200, {
        id: 'resp_1',
        object: 'response',
        created_at: 1,
        status: 'completed',
        model: 'gpt-5.6-luna',
        output: [{ type: 'reasoning', id: 'rs_0abc', summary: [] }, saida],
        usage: { input_tokens: 2000, input_tokens_details: { cached_tokens: 1500 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 10 }, total_tokens: 2050 },
      });
    }
    if (body.reasoning_effort !== undefined && Array.isArray(body.tools) && body.tools.length > 0) {
      return json(400, { error: { message: "Function tools with reasoning_effort are not supported for gpt-5.6-luna in /v1/chat/completions. Please use /v1/responses instead.", type: 'invalid_request_error', param: 'reasoning_effort' } });
    }
    return json(200, {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 1,
      model: String(body.model),
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'A consulta custa R$ 150.' } }],
      usage: { prompt_tokens: 2000, completion_tokens: 50, total_tokens: 2050, prompt_tokens_details: { cached_tokens: 1500 } },
    });
  }) as typeof fetch;
}

function montar(espec: (typeof MODELOS_DA_FRENTE)['luna'], corpos: Array<{ url: string; body: Record<string, unknown> }>, falhar = false, ferramenta?: { name: string; args: Record<string, unknown> }) {
  const base = criarModeloDaFrenteForaDaAnthropic(espec, CHAVES, IMPERATRIZ, fetchFalso(corpos, falhar, ferramenta));
  return comMensagensParaOpenAI(base.bindTools(ferramentasParaOpenAI([ferramentaStrict(), ferramentaPassarTurno()])) as never);
}

test('Luna: Responses API com raciocínio baixo E ferramentas (200), chave e retenção do cache da unidade, store false; sem cache_control nem raciocínio da Anthropic', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const r = (await montar(MODELOS_DA_FRENTE.luna, corpos).invoke(historicoDaAnthropic())) as AIMessage;
  assert.equal(r.content, 'A consulta custa R$ 150.', 'o texto chega corrido (sem os blocos da Responses API)');
  assert.equal(corpos.length, 1);
  const { url, body } = corpos[0]!;
  assert.equal(url, 'https://api.openai.com/v1/responses', 'a Luna vai pela Responses API (o Chat Completions recusa raciocínio com ferramentas)');
  assert.equal(body.model, 'gpt-5.6-luna');
  assert.deepEqual(body.reasoning, { effort: 'low' });
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.prompt_cache_key, `sofia-frente-${IMPERATRIZ}`);
  assert.equal(body.prompt_cache_retention, '24h');
  assert.equal(body.store, false, 'a OpenAI não guarda a resposta');
  assert.equal(body.max_output_tokens, 4096);
  const texto = JSON.stringify(body);
  for (const proibido of ['cache_control', 'thinking', 'assinatura-da-anthropic', 'tool_use', 'input_schema', 'providerToolDefinition']) {
    assert.ok(!texto.includes(proibido), `não pode ir à OpenAI: ${proibido}`);
  }
  const input = body.input as Array<{ type?: string; role?: string; content?: unknown; call_id?: string; id?: string; name?: string; output?: unknown }>;
  // o prefixo estável primeiro: as regras fixas abrem o sistema, a parte dinâmica vem depois
  assert.equal(input[0]!.content, 'REGRAS FIXAS\n\ndinâmico', 'o sistema vira texto corrido, com as regras fixas na frente');
  assert.ok(['system', 'developer'].includes(String(input[0]!.role)));
  const chamada = input.find((x) => x.type === 'function_call')!;
  assert.equal(chamada.call_id, 'toolu_01');
  assert.equal(chamada.name, 'registrar_campo');
  assert.equal(chamada.id, undefined, 'sem id fc_* (exigiria o raciocínio junto)');
  const saida = input.find((x) => x.type === 'function_call_output')!;
  assert.equal(saida.call_id, 'toolu_01');
  assert.equal(saida.output, 'ok');
  const tools = body.tools as Array<{ type: string; name: string }>;
  assert.deepEqual(tools.map((t) => [t.type, t.name]), [['function', 'registrar_campo'], ['function', 'chamar_especialista']]);
  assert.equal(body.provider, undefined, 'o corpo da OpenAI não leva o provider do OpenRouter');
});

test('Luna no formato antigo (Chat Completions com reasoning_effort + ferramentas) = 400 — o defeito de Imperatriz; no formato novo a mesma chamada passa', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const antigo = new ChatOpenAICompletions({
    model: 'gpt-5.6-luna',
    apiKey: CHAVES.openai,
    maxRetries: 0,
    reasoning: { effort: 'low' },
    configuration: { fetch: fetchFalso(corpos) },
  }).bindTools(ferramentasParaOpenAI([ferramentaStrict(), ferramentaPassarTurno()]));
  await assert.rejects(antigo.invoke(mensagensParaOpenAI(historicoDaAnthropic())), /reasoning_effort|400/);
  assert.match(corpos[0]!.url, /\/chat\/completions$/);
  const novo = (await montar(MODELOS_DA_FRENTE.luna, corpos).invoke(historicoDaAnthropic())) as AIMessage;
  assert.equal(novo.content, 'A consulta custa R$ 150.');
});

test('Luna chama ferramenta: vira tool_call com o call_id; a resposta limpa não leva raciocínio, saída crua nem ids fc_* ao histórico', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const r = (await montar(MODELOS_DA_FRENTE.luna, corpos, false, { name: 'registrar_campo', args: { campo: 'queixa' } }).invoke(historicoDaAnthropic())) as AIMessage;
  assert.deepEqual(r.tool_calls?.map((c) => [c.id, c.name, c.args]), [['call_Luna1', 'registrar_campo', { campo: 'queixa' }]]);
  assert.equal(r.content, '');
  assert.deepEqual(r.additional_kwargs, {});
  const meta = JSON.stringify(r.response_metadata);
  for (const proibido of ['rs_0abc', 'fc_0abc', '"output"']) assert.ok(!meta.includes(proibido), `não fica no histórico: ${proibido}`);
  assert.equal(r.usage_metadata?.input_token_details?.cache_read, 1500);
  assert.equal(decidirDaFrente(r).tipo, 'responde', 'registrar_campo está na lista da frente');
});

test('DeepSeek: OpenRouter com provider {zdr: true, data_collection: deny} em TODA chamada', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const m = montar(MODELOS_DA_FRENTE.deepseek, corpos);
  await m.invoke(historicoDaAnthropic());
  await m.invoke([new HumanMessage('de novo')]);
  assert.equal(corpos.length, 2);
  for (const { url, body } of corpos) {
    assert.match(url, /^https:\/\/openrouter\.ai\/api\/v1\//);
    assert.equal(body.model, 'deepseek/deepseek-v4.1-flash-1017');
    assert.deepEqual(body.provider, PROVEDOR_OPENROUTER);
    assert.equal((body.provider as { zdr: boolean }).zdr, true);
    assert.equal((body.provider as { data_collection: string }).data_collection, 'deny');
  }
});

test('mensagensParaOpenAI não altera as mensagens recebidas (o histórico do Sonnet segue intacto)', () => {
  const h = historicoDaAnthropic();
  const antes = JSON.stringify(h);
  mensagensParaOpenAI(h);
  assert.equal(JSON.stringify(h), antes);
});

// ——— custo e registro ———

test('llm_calls: modelo e provedor de quem respondeu, com o cache lido da OpenAI e o preço da Luna', async () => {
  llmCallGravadas.length = 0;
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  await invokeChatModel({
    model: montar(MODELOS_DA_FRENTE.luna, corpos) as never,
    messages: historicoDaAnthropic(),
    unitId: 'u1',
    traceId: 't1',
    modelName: MODELOS_DA_FRENTE.luna.modelo,
    provider: MODELOS_DA_FRENTE.luna.provedor,
  });
  await new Promise((r) => setImmediate(r));
  const g = llmCallGravadas[0]!;
  assert.equal(g.model, 'gpt-5.6-luna');
  assert.equal(g.provider, 'openai');
  assert.equal(g.promptTokens, 2000);
  // o cache lido da Responses API (`input_tokens_details.cached_tokens`) vai ao bloco que o gráfico de custo lê, no formato da Anthropic
  const uso = (g.responseBody as { llmOutput?: { usage?: Record<string, number> } }).llmOutput?.usage;
  assert.deepEqual(uso, { input_tokens: 500, output_tokens: 50, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0 });
  // 500 sem cache × 0,20 + 1500 lidos × 0,02 + 50 de saída × 1,20 (US$ por milhão)
  assert.equal(Number(g.costUsd), 0.00019);
  assert.equal(calculateCost('gpt-5.6-luna', 2000, 50, 1500), 0.00019);
  // a 1ª chamada da conversa (prova real de Imperatriz, 14/12): 36.732 de entrada, 36.729 gravados no cache, nada lido — o gravado paga entrada cheia
  assert.equal(calculateCost('gpt-5.6-luna', 36732, 181, 0, 0, 36729), Math.round((36732 * 0.2 + 181 * 1.2) / 1e6 * 1e6) / 1e6);
  assert.ok(Math.abs(calculateCost('deepseek/deepseek-v4.1-flash-1017', 2000, 100, 1000) - (1000 * 0.045 + 1000 * 0.0025 + 100 * 0.25) / 1e6) <= 1e-6);
});

test('usoNoFormatoDaAnthropic: Anthropic passa intacta; sem contagem do provedor não inventa', () => {
  const anthropic = { llmOutput: { usage: { input_tokens: 10, cache_read_input_tokens: 90 } } };
  assert.equal(usoNoFormatoDaAnthropic(anthropic, { promptTokens: 100, completionTokens: 5, cacheReadTokens: 90, cacheWriteTokens: 0 }), anthropic);
  const semContagem = { llmOutput: { id: 'resp_1' } };
  assert.equal(usoNoFormatoDaAnthropic(semContagem, { promptTokens: undefined, completionTokens: undefined, cacheReadTokens: 0, cacheWriteTokens: 0 }), semContagem);
  assert.equal(usoNoFormatoDaAnthropic(null, { promptTokens: 1, completionTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }), null);
});

test('erro do provedor da frente = o modelo da unidade responde o turno (sem silêncio ao paciente), passo com o modelo da frente', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const luna = montar(MODELOS_DA_FRENTE.luna, corpos, true);
  const passos: Array<{ kind: string; title: string; payload: Record<string, unknown> }> = [];
  const frente = { subiu: false };
  const resposta = await atenderPelaFrente({
    frente,
    mensagens: historicoDaAnthropic(),
    invocarFrente: async (m) => (await luna.invoke(m)) as AIMessage,
    principal: async () => new AIMessage('resposta do Sonnet'),
    registrar: async (p) => passos.push(p),
    modeloDaUnidade: 'claude-sonnet-5',
    modeloDaFrente: MODELOS_DA_FRENTE.luna.modelo,
  });
  assert.equal((resposta as AIMessage).content, 'resposta do Sonnet');
  assert.equal(frente.subiu, true);
  assert.equal(corpos.length, 1, 'sem nova tentativa na frente');
  assert.equal(passos[0]!.kind, 'ERROR');
  assert.equal(passos[0]!.payload.modelo, 'gpt-5.6-luna');
});

test('a Luna respondeu: o passo leva o nome dela (o gráfico conta por modelo)', async () => {
  const corpos: Array<{ url: string; body: Record<string, unknown> }> = [];
  const luna = montar(MODELOS_DA_FRENTE.luna, corpos);
  const passos: Array<{ kind: string; title: string; payload: Record<string, unknown> }> = [];
  const r = await atenderPelaFrente({
    frente: { subiu: false },
    mensagens: historicoDaAnthropic(),
    invocarFrente: async (m) => (await luna.invoke(m)) as AIMessage,
    principal: async () => assert.fail('não devia subir'),
    registrar: async (p) => passos.push(p),
    modeloDaUnidade: 'claude-sonnet-5',
    modeloDaFrente: MODELOS_DA_FRENTE.luna.modelo,
  });
  assert.equal((r as AIMessage).content, 'A consulta custa R$ 150.');
  assert.match(passos[0]!.title, /^🪶 IA da frente \(gpt-5\.6-luna\) respondeu/);
});

test('resposta da OpenAI cortada no limite (finish_reason length; na Responses API, status incomplete) sobe', () => {
  const d = decidirDaFrente({ content: 'meia frase', tool_calls: [], response_metadata: { finish_reason: 'length' } });
  assert.equal(d.tipo, 'sobe');
  assert.equal(decidirDaFrente({ content: 'meia frase', tool_calls: [], response_metadata: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } }).tipo, 'sobe');
  assert.equal(decidirDaFrente({ content: 'frase inteira', tool_calls: [], response_metadata: { status: 'completed' } }).tipo, 'responde');
  assert.equal(decidirDaFrente({ content: 'frase inteira', tool_calls: [], response_metadata: { finish_reason: 'stop' } }).tipo, 'responde');
});

test('volta: a resposta da Luna (id call_*, texto vazio com ferramenta) segue para o Sonnet no turno seguinte sem erro', async () => {
  const { ChatAnthropic } = await import('@langchain/anthropic');
  const corpos: Array<Record<string, unknown>> = [];
  const fetchAnthropic = (async (_url: string | URL | Request, init?: RequestInit) => {
    corpos.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(
      JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 2 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;
  const sonnet = new ChatAnthropic({ apiKey: 'sk-ant-teste', model: 'claude-sonnet-5', maxRetries: 0, clientOptions: { fetch: fetchAnthropic } });
  // como a ChatOpenAICompletions devolve uma volta com ferramenta: texto vazio, id call_*, extras da OpenAI
  const daLuna = new AIMessage({
    content: '',
    tool_calls: [{ id: 'call_AbC123', name: 'registrar_campo', args: { campo: 'queixa' }, type: 'tool_call' }],
    additional_kwargs: { tool_calls: [{ id: 'call_AbC123', type: 'function', function: { name: 'registrar_campo', arguments: '{"campo":"queixa"}' } }] },
    response_metadata: { finish_reason: 'tool_calls', model_name: 'gpt-5.6-luna' },
  });
  const r = (await sonnet.invoke([
    new SystemMessage('regras'),
    new HumanMessage('dor nas costas'),
    daLuna,
    new ToolMessage({ content: 'ok', tool_call_id: 'call_AbC123' }),
    new HumanMessage('e agora?'),
  ])) as AIMessage;
  assert.equal(r.content, 'ok');
  const msgs = corpos[0]!.messages as Array<{ role: string; content: Array<{ type: string; id?: string; tool_use_id?: string }> }>;
  const ia = msgs.find((m) => m.role === 'assistant')!;
  assert.deepEqual(ia.content.map((b) => [b.type, b.id]), [['tool_use', 'call_AbC123']], 'texto vazio não vira bloco; o id da OpenAI vai como tool_use');
  assert.equal(msgs.flatMap((m) => m.content).find((b) => b.type === 'tool_result')?.tool_use_id, 'call_AbC123');
});
