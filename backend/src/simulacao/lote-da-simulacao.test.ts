// Os prazos do grafo são lidos no import: aqui sobem para o que um lote exige (é o que o contêiner avulso da bateria faz).
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
for (const nome of ['LLM_TIMEOUT_MS', 'AGENT_NODE_TIMEOUT_MS', 'AGENT_FALLBACK_TIMEOUT_MS', 'AGENT_CADEIA_PRAZO_MS']) process.env[nome] = '36000000'; // 10 h: acima do mínimo de uma chamada com nova tentativa (~2 h 3 min)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

(globalThis as { __prisma__?: unknown }).__prisma__ = { systemLog: { create: async () => ({}) } };

const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
const { rodarSimulacaoDaClinica, esquecerSessoes } = await import('./turno.js');
const { contextoDaSimulacao } = await import('./contexto.js');
const { loteAtivoAgora } = await import('../lib/anthropic-lote.js');
instalarGuardaDeRede();

const unidade = { id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', spineBaseUrl: null } as unknown as Unit;
const falas = [{ role: 'user' as const, content: 'Oi' }];

function deps(visto: { lote?: boolean; ativo?: boolean }) {
  return {
    agora: () => Date.now(),
    construirGrafo: async () =>
      ({
        invoke: async () => {
          visto.lote = contextoDaSimulacao()?.lote;
          visto.ativo = loteAtivoAgora();
          return { decision: 'Oi!' };
        },
      }) as never,
  };
}

test('com os prazos altos, lote:true chega ao contexto da simulação (e só ele)', async () => {
  esquecerSessoes();
  const visto: { lote?: boolean; ativo?: boolean } = {};
  await rodarSimulacaoDaClinica(unidade, falas, { lote: true }, deps(visto));
  assert.equal(visto.lote, true);
  assert.equal(visto.ativo, true);
});

test('lote:false e sem a opção nem a variável: tempo real', async () => {
  esquecerSessoes();
  delete process.env.SIMULADOR_LOTE;
  for (const opcoes of [{ lote: false }, {}]) {
    const visto: { lote?: boolean; ativo?: boolean } = {};
    await rodarSimulacaoDaClinica(unidade, falas, opcoes, deps(visto));
    assert.equal(visto.lote, undefined);
    assert.equal(visto.ativo, false);
  }
});

test('sem a opção, SIMULADOR_LOTE=1 do ambiente (o contêiner da bateria) liga o lote; lote:false (a página) vence a variável', async () => {
  esquecerSessoes();
  process.env.SIMULADOR_LOTE = '1';
  try {
    const daBateria: { lote?: boolean } = {};
    await rodarSimulacaoDaClinica(unidade, falas, {}, deps(daBateria));
    assert.equal(daBateria.lote, true);
    const daPagina: { lote?: boolean } = {};
    await rodarSimulacaoDaClinica(unidade, falas, { lote: false }, deps(daPagina));
    assert.equal(daPagina.lote, undefined);
  } finally {
    delete process.env.SIMULADOR_LOTE;
  }
});
