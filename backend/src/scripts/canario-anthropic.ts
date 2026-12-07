// Canário da subida do @langchain/anthropic 1.6.7 / @anthropic-ai/sdk 1.x: UMA chamada real por modelo (centavos), pelo mesmo caminho da Sofia.
// O que ele prova que o teste local não prova: a Anthropic aceita `Authorization: Bearer <chave>` + `anthropic-version: 2026-10-21`
// (o SDK 1.x troca os dois; o SDK antigo mandava `x-api-key` + `2023-06-01`), com ferramenta, prompt em blocos com cache de 1 h e o raciocínio da família.
// Uso (de dentro de backend/): ANTHROPIC_API_KEY=sk-ant-... pnpm exec tsx src/scripts/canario-anthropic.ts   (precisa do .env de sempre: o openai.service lê o env)
import { ChatAnthropic } from '@langchain/anthropic';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { configurarRaciocinioAnthropic, maxTokensComFolga } from '../services/openai.service.js';

const chave = process.env.ANTHROPIC_API_KEY;
if (!chave) throw new Error('defina ANTHROPIC_API_KEY');
const tool = new DynamicStructuredTool({ name: 'consultar_horarios', description: 'Consulta horários livres de um dia', schema: z.object({ data: z.string() }), func: async () => '09:00' });
const cabecalhos: Record<string, string> = {};
const fetchEspiao = (async (url: string, init: RequestInit) => {
  new Headers(init.headers).forEach((v, k) => { if (['anthropic-version', 'x-api-key', 'authorization'].includes(k)) cabecalhos[k] = k === 'anthropic-version' ? v : '(presente)'; });
  return fetch(url, init);
}) as unknown as typeof fetch;

// Os modelos que a produção usa hoje (03/12/2026: sonnet-5 nas unidades, haiku-5-5 nas reescritas). Para a família 5.5 (adaptive/between_tools):
// CANARIO_MODELOS=claude-sonnet-5-5,claude-opus-5-5
const modelos = (process.env.CANARIO_MODELOS ?? 'claude-sonnet-5,claude-haiku-5-5').split(',').map((x) => x.trim()).filter(Boolean);
for (const modelo of modelos) {
  const m = new ChatAnthropic({ apiKey: chave, model: modelo, maxTokens: maxTokensComFolga(modelo, 256), maxRetries: 0, clientOptions: { timeout: 30_000, fetch: fetchEspiao }, ...configurarRaciocinioAnthropic(modelo, null) });
  let llmOutput: unknown;
  const r = await (m as unknown as { bindTools: (t: unknown[]) => { invoke: (x: unknown, o: unknown) => Promise<{ content: unknown; tool_calls?: unknown[]; usage_metadata?: unknown; additional_kwargs?: { stop_reason?: string } }> } })
    .bindTools([tool])
    .invoke(
      [new SystemMessage({ content: [{ type: 'text', text: 'Você é a Sofia. Responda em uma frase.', cache_control: { type: 'ephemeral', ttl: '1h' } }] as never }), new HumanMessage('Tem horário amanhã (2026-12-04)? Use a ferramenta.')],
      { callbacks: [{ handleLLMEnd: (o: { llmOutput?: unknown }) => { llmOutput = o.llmOutput; } }] },
    );
  console.log(modelo, JSON.stringify({ cabecalhos, stop_reason: r.additional_kwargs?.stop_reason, tool_calls: r.tool_calls?.length, usage_metadata: r.usage_metadata, cache_creation: (llmOutput as { usage?: { cache_creation?: unknown } })?.usage?.cache_creation }));
}
