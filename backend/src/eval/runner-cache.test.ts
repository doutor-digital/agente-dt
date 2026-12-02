import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { somarUso, type UsoDoCaso } from './runner.js';

const novo = (): UsoDoCaso => ({ modelo: 'claude-opus-4-8', chamadas: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0, usd: 0 });

test('somarUso: soma as chamadas do caso (voltas incluídas) com o cache em separado', () => {
  const u = novo();
  somarUso(u, { usage_metadata: { input_tokens: 17000, output_tokens: 100, input_token_details: { cache_creation: 12000 } } });
  somarUso(u, { usage_metadata: { input_tokens: 17100, output_tokens: 50, input_token_details: { cache_read: 12000 } } });
  somarUso(u, {}); // sem a contagem do provedor não inventa
  assert.equal(u.chamadas, 2);
  assert.equal(u.entrada, 34100);
  assert.equal(u.saida, 150);
  assert.equal(u.cacheEscrita, 12000);
  assert.equal(u.cacheLeitura, 12000);
  assert.ok(u.usd > 0);
});

test('runner: o prompt do Anthropic leva cache_control de 1 h no prefixo estável, como o graph.ts (guarda contra voltar ao texto solto)', () => {
  const fonte = readFileSync(new URL('./runner.ts', import.meta.url), 'utf8');
  assert.match(fonte, /cache_control: \{ type: 'ephemeral', ttl: '1h' \}/);
  assert.doesNotMatch(fonte, /new SystemMessage\(\[cacheable, dynamic\]/, 'voltou a juntar o prompt em texto: o cache some e o caso paga a entrada cheia');
});
