import test from 'node:test';
import assert from 'node:assert/strict';
import { chamarOpenAi, corpoDoPedido, ehModeloDeRaciocinio } from './openai.js';

test('modelo comum (gpt-4.1-mini, gpt-4o-mini): continua com temperature e max_tokens, como sempre foi', () => {
  for (const m of ['gpt-4.1-mini', 'gpt-4o-mini', 'chatgpt-4o-latest']) {
    const c = corpoDoPedido(m, 's', 'u');
    assert.equal(c.temperature, 0.2, m);
    assert.equal(c.max_tokens, 600, m);
    assert.equal('max_completion_tokens' in c, false, m);
  }
});

test('modelo de raciocínio (o1/o3/o4-mini, gpt-5…): NÃO manda temperature nem max_tokens (a API devolve 400), manda max_completion_tokens', () => {
  for (const m of ['o3-mini', 'o1', 'o4-mini', 'gpt-5', 'gpt-5-mini', 'GPT-5.1']) {
    assert.equal(ehModeloDeRaciocinio(m), true, m);
    const c = corpoDoPedido(m, 's', 'u');
    assert.equal('temperature' in c, false, m);
    assert.equal('max_tokens' in c, false, m);
    assert.equal(c.max_completion_tokens, 4000, m);
  }
});

test('chamarOpenAi manda o corpo certo à API (fetch falso) e devolve o texto', async () => {
  const original = globalThis.fetch;
  let corpo: Record<string, unknown> = {};
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    corpo = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 });
  }) as typeof fetch;
  try {
    const r = await chamarOpenAi('chave-de-teste', 'o3-mini')({ system: 's', user: 'u' });
    assert.equal(r.texto, '{"ok":true}');
    assert.equal('temperature' in corpo, false);
    assert.equal(corpo.max_completion_tokens, 4000);
  } finally {
    globalThis.fetch = original;
  }
});
