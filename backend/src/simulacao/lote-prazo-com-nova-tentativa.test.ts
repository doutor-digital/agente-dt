// Os prazos do grafo são lidos no import: aqui sobem para o que bastaria a UMA tentativa do cliente em lote (61 min), mas NÃO para duas (a 1ª + a nova tentativa).
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
delete process.env.OPENAI_MAX_RETRIES; // o padrão: 1 nova tentativa
const { prazoDoClienteEmLoteMs, prazoDeUmaChamadaEmLoteMs } = await import('../lib/anthropic-lote.js');
for (const nome of ['LLM_TIMEOUT_MS', 'AGENT_NODE_TIMEOUT_MS', 'AGENT_FALLBACK_TIMEOUT_MS', 'AGENT_CADEIA_PRAZO_MS']) process.env[nome] = String(prazoDoClienteEmLoteMs());

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

(globalThis as { __prisma__?: unknown }).__prisma__ = { systemLog: { create: async () => ({}) } };

const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
const { rodarSimulacaoDaClinica, esquecerSessoes } = await import('./turno.js');
const { OPENAI_MAX_RETRIES } = await import('../services/openai.service.js');
instalarGuardaDeRede();

const unidade = { id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', spineBaseUrl: null } as unknown as Unit;
const falas = [{ role: 'user' as const, content: 'Oi' }];

test('lote com prazos que cobrem só UMA tentativa FALHA FECHADO: o 529/500 refeito continua no lote e o grafo teria caído no plano B', async () => {
  esquecerSessoes();
  assert.equal(OPENAI_MAX_RETRIES, 1);
  assert.ok(prazoDeUmaChamadaEmLoteMs(OPENAI_MAX_RETRIES) > prazoDoClienteEmLoteMs());
  let montou = 0;
  const r = await rodarSimulacaoDaClinica(unidade, falas, { lote: true }, {
    agora: () => Date.now(),
    construirGrafo: async () => {
      montou += 1;
      return { invoke: async () => ({ decision: 'Oi!' }) } as never;
    },
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error, 'lote_sem_prazo');
    assert.match(String(r.message), /LLM_TIMEOUT_MS/);
  }
  assert.equal(montou, 0, 'sem montar o grafo nem gastar');
});
