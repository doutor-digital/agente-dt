process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { BaseMessage } from '@langchain/core/messages';

// A ponte do Promptfoo importa o prisma e o compositor; o prisma falso evita qualquer conexão (nada aqui lê o banco).
(globalThis as { __prisma__?: unknown }).__prisma__ = { systemLog: { create: async () => ({}) } };

const { chamarClassificador, foraDoLote } = await import('./promptfoo-sofia.js');
const { ativarLoteNoProcessoSeConfigurado, desativarLoteNoProcesso } = await import('../lib/anthropic-lote.js');

afterEach(() => desativarLoteNoProcesso());

/** Um «modelo» que conta quantas chamadas estão no ar ao mesmo tempo. */
function modeloQueConta() {
  const estado = { agora: 0, maximo: 0, total: 0 };
  const invocar = async (_m: BaseMessage[]) => {
    estado.agora += 1;
    estado.total += 1;
    estado.maximo = Math.max(estado.maximo, estado.agora);
    await new Promise((r) => setTimeout(r, 5));
    estado.agora -= 1;
    return { content: 'ok' };
  };
  return { estado, invocar };
}

const CINQUENTA = Array.from({ length: 50 }, () => [] as BaseMessage[]);

test('lote ligado + juíza que NÃO é Anthropic: o classificador vai ao provedor UM por vez (50 de uma vez dariam 429)', async () => {
  ativarLoteNoProcessoSeConfigurado({ ANTHROPIC_LOTE: '1' });
  const { estado, invocar } = modeloQueConta();
  const classificar = chamarClassificador(invocar, false);
  await Promise.all(CINQUENTA.map((m) => classificar(m)));
  assert.equal(estado.total, 50);
  assert.equal(estado.maximo, 1);
});

test('lote ligado + juíza Anthropic: o classificador NÃO é limitado (a fila de lote é quem junta as chamadas)', async () => {
  ativarLoteNoProcessoSeConfigurado({ ANTHROPIC_LOTE: '1' });
  const { estado, invocar } = modeloQueConta();
  const classificar = chamarClassificador(invocar, true);
  await Promise.all(CINQUENTA.map((m) => classificar(m)));
  assert.equal(estado.maximo, 50);
});

test('sem lote: o classificador segue como sempre, sem limite, mesmo com juíza não-Anthropic', async () => {
  const { estado, invocar } = modeloQueConta();
  const classificar = chamarClassificador(invocar, false);
  await Promise.all(CINQUENTA.map((m) => classificar(m)));
  assert.equal(estado.maximo, 50);
});

test('o classificador não trava quando é chamado de DENTRO de um caso que já segura a vaga REAL de «fora do lote» (vaga própria)', async () => {
  ativarLoteNoProcessoSeConfigurado({ ANTHROPIC_LOTE: '1' });
  const { estado, invocar } = modeloQueConta();
  const classificar = chamarClassificador(invocar, false);
  // o caso de uma unidade não-Anthropic roda dentro do `foraDoLote` REAL (o de `rodarCaso`, exportado) e chama o classificador dali: as duas vagas não podem ser a mesma.
  // Se alguém trocar o limitador do classificador por este, o 1º caso segura a vaga e espera o classificador, que espera a mesma vaga: o teste cai por «travou».
  const rs = await Promise.race([
    Promise.all([1, 2, 3].map(() => foraDoLote(() => classificar([])))),
    new Promise<'travou'>((ok) => setTimeout(() => ok('travou'), 2_000)),
  ]);
  assert.notEqual(rs, 'travou');
  assert.equal(estado.total, 3);
  assert.equal(estado.maximo, 1, 'e o classificador segue UM por vez (a vaga própria dele)');
});
