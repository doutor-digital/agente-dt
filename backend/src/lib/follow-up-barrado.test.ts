/**
 * `enviarDegrau` e `runAgentFollowUp` de VERDADE (banco e modelo falsos): o teto do texto barrado na escada.
 * Sem ele o degrau barrado voltava a cada varredura (60 s), com 1 ou 2 chamadas de IA por volta.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { runAgentFollowUp } from '../agent/follow-up.js';
import { enviarDegrau, MAX_BARRADOS_POR_DEGRAU } from './follow-up-worker.js';
import { esquecerRecusasDaConversa, esquecerTodasAsRecusas } from './follow-up-um-cerebro-recusas.js';

const unit = { id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', llmProvider: 'openai', llmModel: 'gpt-4o-mini', openaiApiKey: null, spineTimezone: 'America/Sao_Paulo', kommoSubdomain: 'teste', kommoAccessToken: 'token-falso-de-teste' };
const falso = (nome: string, valor: unknown) => Object.defineProperty(prisma, nome, { value: valor, configurable: true });

let contactName = 'Maria';
/** A conversa como o banco a guarda. */
const banco = { followUpStep: 0, followUpLastAt: null as Date | null, followUpStoppedReason: null as string | null };
falso('unit', { findUnique: async () => unit, findMany: async () => [] });
falso('message', { findMany: async () => [{ role: 'user', content: 'Quero marcar a consulta', createdAt: new Date() }], findFirst: async () => null });
falso('conversation', {
  findUnique: async () => ({ contactName, ...banco }),
  update: async ({ data }: { data: Partial<typeof banco> }) => Object.assign(banco, data),
  updateMany: async ({ where, data }: { where: Partial<typeof banco>; data: Partial<typeof banco> }) => {
    const bate = where.followUpStep === banco.followUpStep && where.followUpStoppedReason === banco.followUpStoppedReason;
    if (bate) Object.assign(banco, data);
    return { count: bate ? 1 : 0 };
  },
});
falso('leadMemory', { findUnique: async () => null, upsert: async () => ({}) });

let chamadasDeIa = 0;
let respostaDaIa: () => Response;
const fetchDeVerdade = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  if (!String(url instanceof Request ? url.url : url).includes('/chat/completions')) throw new Error('Kommo fora do ar (teste)');
  chamadasDeIa++;
  return respostaDaIa();
}) as typeof fetch;
after(() => void (globalThis.fetch = fetchDeVerdade));

const completa = (content: string) => () =>
  new Response(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4o-mini', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }), {
    headers: { 'content-type': 'application/json' },
  });
const BARRADO = completa('Oi! '.repeat(200)); // longo demais: a trava da régua barra
const BOM = completa('Oi Maria, posso te ajudar?');
const VAZIO = completa('');
const FORA_DO_AR = () => new Response(JSON.stringify({ error: { message: 'fora do ar' } }), { status: 400, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  Object.assign(banco, { followUpStep: 0, followUpLastAt: null, followUpStoppedReason: null });
  chamadasDeIa = 0;
  esquecerTodasAsRecusas();
});

/** Uma volta da varredura no degrau 1: só enquanto ele não foi queimado, reserva o passo e envia (como o `varrer`). */
async function varredura(resposta: () => Response, totalDegraus = 3): Promise<void> {
  if (banco.followUpStep !== 0 || banco.followUpStoppedReason) return;
  respostaDaIa = resposta;
  const lido = { id: 'c1', leadId: '555', followUpStep: banco.followUpStep, followUpLastAt: banco.followUpLastAt };
  const reservadoEm = new Date();
  Object.assign(banco, { followUpStep: 1, followUpLastAt: reservadoEm });
  await enviarDegrau(unit, lido, { aposMin: 5, intencao: 'Reabra o contato.' }, 0, totalDegraus, 'Maria', 1, reservadoEm, 0);
}

test('3 textos barrados seguidos: o degrau é pulado, com 3 chamadas de IA no máximo, e a escada segue', async () => {
  for (let i = 1; i < MAX_BARRADOS_POR_DEGRAU; i++) {
    await varredura(BARRADO);
    assert.equal(banco.followUpStep, 0, `na ${i}ª o degrau volta`);
  }
  for (let i = 0; i < 4; i++) await varredura(BARRADO);
  assert.deepEqual([banco.followUpStep, banco.followUpStoppedReason, chamadasDeIa], [1, null, 3]);
});

const ENVIO_ANTERIOR = new Date('2026-12-26T12:00:00Z');

test('no ÚLTIMO degrau, com cobrança já enviada antes: a 3ª barrada encerra a escada (o mesmo que o portão do um-cérebro faz)', async () => {
  banco.followUpLastAt = ENVIO_ANTERIOR;
  for (let i = 0; i < 6; i++) await varredura(BARRADO, 1);
  assert.deepEqual([banco.followUpStep, banco.followUpStoppedReason, chamadasDeIa], [1, 'escada concluída', 3]);
  assert.equal(banco.followUpLastAt, ENVIO_ANTERIOR, 'o degrau pulado não conta como envio');
});

test('nunca saiu nada: o degrau é pulado sem virar envio e sem «escada concluída» (ninguém vai para PERDIDO sem ter sido cobrado)', async () => {
  for (let i = 0; i < 6; i++) await varredura(BARRADO, 1);
  assert.deepEqual([banco.followUpStep, banco.followUpStoppedReason, banco.followUpLastAt, chamadasDeIa], [1, null, null, 3]);
});

test('outra trava parou a escada enquanto a IA escrevia: o motivo dela não é sobrescrito', async () => {
  banco.followUpLastAt = ENVIO_ANTERIOR;
  for (const r of [BARRADO, BARRADO]) await varredura(r, 1);
  await varredura(() => {
    banco.followUpStoppedReason = 'não é paciente';
    return BARRADO();
  }, 1);
  assert.equal(banco.followUpStoppedReason, 'não é paciente');
});

test('resposta vazia conta como barrada', async () => {
  for (let i = 0; i < 5; i++) await varredura(VAZIO);
  assert.deepEqual([banco.followUpStep, chamadasDeIa], [1, 3]);
});

test('modelo fora do ar 5 vezes: nada é pulado', async () => {
  for (let i = 0; i < 5; i++) await varredura(FORA_DO_AR);
  assert.equal(banco.followUpStep, 0);
  assert.ok(chamadasDeIa >= 5);
});

test('modelo fora do ar no meio não soma nem zera', async () => {
  for (const r of [BARRADO, BARRADO, FORA_DO_AR]) await varredura(r);
  assert.equal(banco.followUpStep, 0);
  await varredura(BARRADO);
  assert.equal(banco.followUpStep, 1);
});

test('texto barrado e depois texto bom (segurado no último portão): a conta zera', async () => {
  // o Kommo do teste está fora do ar: o texto bom é escrito, mas o último portão manda esperar e devolve o degrau
  for (const r of [BARRADO, BARRADO, BOM, BARRADO, BARRADO, BOM]) await varredura(r);
  assert.equal(banco.followUpStep, 0);
  assert.equal(chamadasDeIa, 6);
});

test('paciente escreveu (a escada recomeça): a conta antiga não vale', async () => {
  for (const r of [BARRADO, BARRADO]) await varredura(r);
  esquecerRecusasDaConversa('c1');
  for (const r of [BARRADO, BARRADO]) await varredura(r);
  assert.equal(banco.followUpStep, 0);
});

test('texto que as travas esvaziam (sobra só o nome de perfil) é null E aoBarrar — vale para a reativação e a escada', async () => {
  contactName = 'Tricolor'; // nome de perfil que não é nome: `semNomeDoPerfil` tira, e não sobra nada
  try {
    respostaDaIa = completa(', Tricolor');
    let barrados = 0;
    const texto = await runAgentFollowUp({ unitId: 'u1', leadId: 555, conversationId: 'c1', intencao: 'Reabra o contato.', ultimoDegrau: false, tituloDoCartao: 'Maria', aoBarrar: () => void barrados++ });
    assert.deepEqual([texto, barrados], [null, 1]);
  } finally {
    contactName = 'Maria';
  }
});
