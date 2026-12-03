// O que o ChatAnthropic de fato manda para a Anthropic (corpo HTTP), com o cliente real e um fetch de mentira.
// Fixado na subida @langchain/anthropic 1.3.29 -> 1.6.7 (que traz @anthropic-ai/sdk 0.91 -> 1.x e a versão de API 2026-10-21):
//  1. as 1.5.4+ DESCARTAM em silêncio ferramenta cujo input_schema tem oneOf/anyOf/allOf na raiz — ferramenta sumindo do
//     pedido é a Sofia perdendo uma capacidade sem erro nenhum;
//  2. na versão de API 2026-10-21 `temperature`/`top_p`/`top_k` dão 400 em QUALQUER modelo: o corpo não pode levá-los;
//  3. o prompt do sistema em blocos com `cache_control` (ttl 1h) e o `providerToolDefinition` (com `strict`) chegam crus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatAnthropic } from '@langchain/anthropic';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import type { KommoClient } from '../services/kommo.service.js';
import type { TraceRecorder } from './trace-recorder.js';
import { buildTools } from './tools.js';
import { limparSchemaDoModelo } from './graph.js';
import { configurarRaciocinioAnthropic, maxTokensComFolga } from '../services/openai.service.js';

// Este arquivo mede o caminho PADRÃO (sem modo estrito): com ANTHROPIC_STRICT_TOOLS=1 no ambiente `limparSchemaDoModelo` sai cedo e não
// grava o `providerToolDefinition` que os testes leem. Cada arquivo roda no seu próprio processo, então fixar aqui não vaza para outros.
// O envio de `strict:true` ao corpo tem o teste próprio mais abaixo, que monta a definição à mão.
delete process.env.ANTHROPIC_STRICT_TOOLS;

const unit = { id: 'u1', slug: 'doutor-hernia-tatui', kommoSubdomain: 'tatui', spineEnabled: false } as unknown as Unit;
const recorder = { step: async () => undefined } as unknown as TraceRecorder;

type Corpo = { tools?: Array<{ name: string; strict?: boolean; input_schema: Record<string, unknown> }>; [k: string]: unknown };

async function pedido(modelo: string, effort: 'low' | 'high' | null, tools: ReturnType<typeof buildTools>): Promise<{ corpo: Corpo; cabecalhos: Headers }> {
  let corpo: Corpo = {};
  let cabecalhos = new Headers();
  const fetchFalso = (async (_url: unknown, init: { body?: string; headers?: ConstructorParameters<typeof Headers>[0] }) => {
    corpo = JSON.parse(init.body ?? '{}');
    cabecalhos = new Headers(init.headers);
    return new Response(
      JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: modelo, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const m = new ChatAnthropic({
    apiKey: 'sk-ant-falso', model: modelo, maxTokens: maxTokensComFolga(modelo, 1024), maxRetries: 0,
    clientOptions: { timeout: 5000, fetch: fetchFalso },
    ...configurarRaciocinioAnthropic(modelo, effort),
  });
  const ligado = (m as unknown as { bindTools: (t: unknown[]) => { invoke: (x: unknown) => Promise<AIMessage> } }).bindTools(tools);
  await ligado.invoke([
    new SystemMessage({ content: [{ type: 'text', text: 'PROMPT FIXO', cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'PARTE VARIÁVEL' }] as never }),
    new HumanMessage('oi'),
    new AIMessage({ content: '', tool_calls: [{ id: 'toolu_1', name: 'consultar_horarios', args: { data: '2026-12-04' } }] }),
    new ToolMessage({ content: '09:00', tool_call_id: 'toolu_1', name: 'consultar_horarios' }),
    new HumanMessage({ content: [{ type: 'text', text: 'serve', cache_control: { type: 'ephemeral' } }] as never }),
  ]);
  return { corpo, cabecalhos };
}

const MODELOS = ['claude-opus-4-8', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];

test('nenhuma ferramenta da Sofia tem oneOf/anyOf/allOf na raiz (o ChatAnthropic descartaria em silêncio)', () => {
  const tools = buildTools({ recorder, kommo: {} as unknown as KommoClient, unit });
  limparSchemaDoModelo(tools);
  assert.ok(tools.length >= 10, 'esperava o conjunto inteiro de ferramentas');
  for (const t of tools) {
    const def = (t as unknown as { extras?: { providerToolDefinition?: { input_schema?: Record<string, unknown> } } }).extras?.providerToolDefinition;
    assert.ok(def?.input_schema, `${t.name}: sem providerToolDefinition`);
    for (const k of ['oneOf', 'anyOf', 'allOf']) assert.ok(!(k in def.input_schema), `${t.name}: ${k} na raiz do schema — o ChatAnthropic ≥1.5.4 descartaria esta ferramenta`);
  }
});

test('o pedido leva TODAS as ferramentas, o cache_control cru e nenhum parâmetro de amostragem, em cada família de modelo', async () => {
  for (const modelo of MODELOS) {
    for (const effort of [null, 'high'] as const) {
      const tools = buildTools({ recorder, kommo: {} as unknown as KommoClient, unit });
      limparSchemaDoModelo(tools);
      const { corpo } = await pedido(modelo, effort, tools);
      const quem = `${modelo} effort=${effort}`;
      assert.deepEqual((corpo.tools ?? []).map((t) => t.name), tools.map((t) => t.name), `${quem}: ferramenta sumiu do pedido`);
      for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in corpo), `${quem}: ${k} no corpo — dá 400 na versão de API 2026-10-21`);
      const sistema = corpo.system as Array<{ cache_control?: unknown }>;
      assert.deepEqual(sistema[0].cache_control, { type: 'ephemeral', ttl: '1h' }, `${quem}: perdeu o cache de 1 h do prompt fixo`);
      const msgs = corpo.messages as Array<{ role: string; content: Array<{ cache_control?: unknown }> | string }>;
      const ultima = msgs.at(-1)!.content as Array<{ cache_control?: unknown }>;
      assert.deepEqual(ultima.at(-1)?.cache_control, { type: 'ephemeral' }, `${quem}: perdeu a marca de cache da conversa`);
    }
  }
});

test('raciocínio por família: o corpo traz exatamente o que configurarRaciocinioAnthropic pede', async () => {
  const esperado: Record<string, unknown> = {
    'claude-opus-4-8': { type: 'disabled' },
    'claude-sonnet-5': { type: 'disabled' },
    'claude-sonnet-4-6': { type: 'disabled' },
    'claude-haiku-4-5': { type: 'disabled' },
    'claude-haiku-5-5': { type: 'disabled' },
    'claude-sonnet-5-5': { type: 'between_tools' },
    'claude-opus-5-5': { type: 'adaptive' },
  };
  for (const modelo of MODELOS) {
    const { corpo } = await pedido(modelo, 'low', buildTools({ recorder, kommo: {} as unknown as KommoClient, unit }));
    assert.deepEqual(corpo.thinking, esperado[modelo], modelo);
    assert.deepEqual(corpo.output_config, { effort: 'low' }, modelo);
  }
});

test('strict: o providerToolDefinition com strict:true chega ao pedido (e some quando não pedido)', async () => {
  const tools = buildTools({ recorder, kommo: {} as unknown as KommoClient, unit });
  limparSchemaDoModelo(tools);
  const alvo = tools[0] as unknown as { extras: { providerToolDefinition: Record<string, unknown> } };
  alvo.extras.providerToolDefinition = { ...alvo.extras.providerToolDefinition, strict: true };
  const { corpo } = await pedido('claude-opus-4-8', null, tools);
  assert.equal(corpo.tools![0].strict, true);
  assert.ok(corpo.tools!.slice(1).every((t) => !('strict' in t)));
});

test('Joaoof: o modelo é criado com o raciocínio explícito de cada família (o LangChain novo omitiria e o Sonnet 5 passaria a pensar)', async () => {
  const { criarModelo } = await import('../joaoof/producao.js');
  const original = globalThis.fetch;
  try {
    for (const nome of MODELOS) {
      let corpo: Record<string, unknown> = {};
      globalThis.fetch = (async (_u: unknown, init: { body?: string }) => {
        corpo = JSON.parse(init.body ?? '{}');
        return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: nome, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch;
      const m = criarModelo(nome, { JOAOOF_ANTHROPIC_API_KEY: 'sk-ant-falso' } as NodeJS.ProcessEnv);
      await m.bindTools([]).invoke([new HumanMessage('oi')], {} as never);
      assert.deepEqual(corpo.thinking, configurarRaciocinioAnthropic(nome, null).invocationKwargs?.thinking ?? configurarRaciocinioAnthropic(nome, null).thinking, nome);
      for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in corpo), `${nome}: ${k} no corpo`);
    }
  } finally {
    globalThis.fetch = original;
  }
});
