/** A chamada ao modelo (OpenAI, chave própria do Copiloto). Só fala com a API; todo o resto é testado sem rede. */
import type { ChamarModelo } from './responder.js';

export const MODELO_PADRAO_DO_COPILOTO = 'gpt-4.1-mini';

/** Modelos de raciocínio (o1/o3/o4…, gpt-5…): a API recusa `temperature` e `max_tokens` neles (400) — pedem `max_completion_tokens`, que inclui o raciocínio. */
export const ehModeloDeRaciocinio = (modelo: string): boolean => /^(o\d|gpt-5)/i.test(modelo.trim());

/** O corpo do pedido; separado para o teste ver o que vai à API sem rede. */
export function corpoDoPedido(modelo: string, system: string, user: string): Record<string, unknown> {
  const base = { model: modelo, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  return ehModeloDeRaciocinio(modelo) ? { ...base, max_completion_tokens: 4000 } : { ...base, temperature: 0.2, max_tokens: 600 };
}

export function chamarOpenAi(chave: string, modelo: string = MODELO_PADRAO_DO_COPILOTO): ChamarModelo {
  return async ({ system, user }) => {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${chave}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpoDoPedido(modelo, system, user)),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: unknown;
    };
    if (!resp.ok || data.error) throw new Error(`OpenAI ${resp.status}: ${JSON.stringify(data.error ?? '').slice(0, 160)}`);
    return {
      texto: data.choices?.[0]?.message?.content ?? '',
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
    };
  };
}
