/**
 * `runAgentFollowUp` de VERDADE (banco e modelo falsos): o `aoBarrar` só dispara quando o modelo escreveu e a trava da régua barrou.
 * É o que separa, para o teto da reativação, «texto barrado» de «modelo fora do ar» — os dois devolvem `null`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { runAgentFollowUp } from '../agent/follow-up.js';

const unit = { id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', llmProvider: 'openai', llmModel: 'gpt-4o-mini', openaiApiKey: null, spineTimezone: 'America/Sao_Paulo' };
const falso = (nome: string, valor: unknown) => Object.defineProperty(prisma, nome, { value: valor, configurable: true });
falso('unit', { findUnique: async () => unit, findMany: async () => [] });
falso('message', { findMany: async () => [{ role: 'user', content: 'Quero marcar a consulta', createdAt: new Date() }] });
falso('conversation', { findUnique: async () => ({ contactName: 'Maria' }) });

const fetchDeVerdade = globalThis.fetch;
after(() => void (globalThis.fetch = fetchDeVerdade));

async function rodar(resposta: () => Response): Promise<{ texto: string | null; barrados: number; chamadas: number }> {
  let barrados = 0;
  let chamadas = 0;
  globalThis.fetch = (async () => (chamadas++, resposta())) as typeof fetch;
  const texto = await runAgentFollowUp({ unitId: 'u1', leadId: 555, conversationId: 'c1', intencao: 'Reabra o contato.', ultimoDegrau: false, tituloDoCartao: 'Maria', aoBarrar: () => void barrados++ });
  return { texto, barrados, chamadas };
}
const completa = (content: string) => () =>
  new Response(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4o-mini', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }), {
    headers: { 'content-type': 'application/json' },
  });

test('o modelo escreveu um texto que a trava barra (longo demais): null E aoBarrar', async () => {
  const r = await rodar(completa('Oi! '.repeat(200)));
  assert.ok(r.chamadas >= 1, 'o modelo falso foi chamado');
  assert.deepEqual([r.texto, r.barrados], [null, 1]);
});

test('o modelo falhou (400 da API): null SEM aoBarrar', async () => {
  const r = await rodar(() => new Response(JSON.stringify({ error: { message: 'fora do ar' } }), { status: 400, headers: { 'content-type': 'application/json' } }));
  assert.ok(r.chamadas >= 1, 'o modelo falso foi chamado');
  assert.deepEqual([r.texto, r.barrados], [null, 0]);
});
