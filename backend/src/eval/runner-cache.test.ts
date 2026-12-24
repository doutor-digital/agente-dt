import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { dataDeHojeNoFuso, somarUso, type UsoDoCaso } from './runner.js';
import { calculateCost } from '../services/openai.service.js';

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
  // a marca de 1 h mora no helper compartilhado com o atendimento (S1, 22/12/2026: 2 marcas, base + bloco por unidade); o runner tem de usá-lo
  assert.match(fonte, /sistemaDoAtendimentoAnthropic\(\{ cacheable, corteDaUnidade, dinamico: dynamic \}\)/);
  const helper = readFileSync(new URL('../lib/system-com-cache.ts', import.meta.url), 'utf8');
  assert.match(helper, /cache_control: marca/);
  assert.match(helper, /const marca = \{ type: 'ephemeral', ttl: '1h' \} as const/);
  assert.doesNotMatch(fonte, /new SystemMessage\(\[cacheable, dynamic\]/, 'voltou a juntar o prompt em texto: o cache some e o caso paga a entrada cheia');
});

test('somarUso: o custo é o de PRODUÇÃO (calculateCost) — sonnet-5 a US$ 2/10, com leitura e gravação de cache', () => {
  const u: UsoDoCaso = { modelo: 'claude-sonnet-5', chamadas: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0, usd: 0 };
  somarUso(u, { usage_metadata: { input_tokens: 17000, output_tokens: 100, input_token_details: { cache_creation: 12000 } } });
  somarUso(u, { usage_metadata: { input_tokens: 17100, output_tokens: 50, input_token_details: { cache_read: 12000 } } });
  const esperado = calculateCost('claude-sonnet-5', 17000, 100, 0, 0, 12000) + calculateCost('claude-sonnet-5', 17100, 50, 12000, 0, 0);
  assert.ok(Math.abs(u.usd - esperado) < 1e-9, `${u.usd} ≠ ${esperado}`);
  // e NÃO o pior caso (Opus 5/25) de antes: 2,5× menor
  const comoOpus = calculateCost('claude-opus-4-8', 17000, 100, 0, 0, 12000) + calculateCost('claude-opus-4-8', 17100, 50, 12000, 0, 0);
  assert.ok(u.usd < comoOpus / 2);
});

test('a data de «hoje» da agenda emulada é a do fuso da UNIDADE (02h30 UTC: Brasília ainda é o dia anterior; Boa Vista, também; Manaus idem)', () => {
  const t = new Date('2026-12-04T03:30:00Z');
  assert.equal(dataDeHojeNoFuso('America/Sao_Paulo', t), '2026-12-04');
  assert.equal(dataDeHojeNoFuso('America/Boa_Vista', t), '2026-12-03');
  assert.equal(dataDeHojeNoFuso('America/Sao_Paulo', new Date('2026-12-04T02:59:00Z')), '2026-12-03');
  assert.equal(dataDeHojeNoFuso('Fuso/Invalido', new Date('2026-12-04T02:59:00Z')), '2026-12-03', 'fuso inválido cai em Brasília');
  assert.equal(dataDeHojeNoFuso(null, t), '2026-12-04');
});
