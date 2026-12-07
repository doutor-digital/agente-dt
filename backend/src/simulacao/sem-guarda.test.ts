/**
 * Falha fechada: sem a guarda de rede instalada (server.ts a instala no boot), o simulador NÃO roda — o Kommo de mentira e os curtos-circuitos
 * não cobrem Asaas, Evolution nem a franquia. Arquivo próprio: cada arquivo de teste é um processo, e este nunca instala a guarda.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { guardaInstalada } from './guarda-de-rede.js';
import { rodarSimulacaoDaClinica } from './turno.js';

test('sem a guarda de rede o turno recusa rodar e nem monta o grafo', async () => {
  assert.equal(guardaInstalada(), false);
  let montou = false;
  const r = await rodarSimulacaoDaClinica({ slug: 'x', id: 'u' } as Unit, [{ role: 'user', content: 'oi' }], {}, {
    construirGrafo: (async () => {
      montou = true;
      throw new Error('não devia montar');
    }) as never,
    agora: () => Date.now(),
  });
  assert.deepEqual([r.ok, (r as { error?: string }).error], [false, 'guarda_de_rede_nao_instalada']);
  assert.equal(montou, false);
});
