/**
 * O servidor sobe: nenhum import do `follow-up-worker` fecha ciclo com ele (24/12/2026, reprovação do #897).
 *
 * A 1ª versão do #897 importava `funisDaConta` de `rotina-nucleo.ts`, e isso fechava `follow-up-worker → rotina-nucleo → nao-paciente → trava-perda → follow-up-worker`
 * (`trava-perda.ts` importa `pagouOAntecipado` do worker). Pelo caminho `api.routes → webhook.controller → captura-silenciosa` o resultado era
 * `ReferenceError: Cannot access 'ETIQUETA_CURRICULO' before initialization` (rotina-nucleo.ts) e `node dist/server.js` saía com rc=1; o CI derrubou 13 arquivos de teste.
 * Este teste carrega os mesmos módulos, nas duas ordens, e falha com o ciclo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('o controlador do webhook (caminho do servidor) carrega sem ReferenceError', async () => {
  const m = await import('../controllers/webhook.controller.js');
  assert.ok(m);
});

test('o worker da régua e a reativação carregam, e a rotina também (ordem inversa)', async () => {
  const rotina = await import('./rotina-nucleo.js');
  const worker = await import('./follow-up-worker.js');
  const reativacao = await import('./reactivation-worker.js');
  assert.equal(typeof rotina.funisDaConta, 'function');
  assert.equal(typeof worker.regraPara, 'function');
  assert.equal(typeof reativacao.reabrirContato, 'function');
});
