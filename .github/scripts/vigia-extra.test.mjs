import { test } from 'node:test';
import assert from 'node:assert/strict';
import { julgarEvolution, julgarKapso, julgarBatimento, dentroDaJanela, decidir, conferirTudo, LEMBRETE_MS } from './vigia-extra.mjs';

const H = (hBrasilia) => Date.UTC(2026, 11, 17, hBrasilia + 3, 0, 0); // hora de Brasília → ms

test('Evolution: só «open» é ok', () => {
  assert.equal(julgarEvolution(200, { instance: { state: 'open' } }).estado, 'ok');
  assert.equal(julgarEvolution(200, { instance: { state: 'close' } }).estado, 'falha');
  assert.equal(julgarEvolution(200, { instance: { state: 'connecting' } }).estado, 'falha');
  assert.equal(julgarEvolution(401, null).estado, 'falha');
  assert.equal(julgarEvolution(null, null).estado, 'falha');
});

test('Kapso: CONNECTED e qualidade ≠ RED', () => {
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'GREEN' }).estado, 'ok');
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'YELLOW' }).estado, 'ok');
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'RED' }).estado, 'falha');
  assert.equal(julgarKapso(200, { status: 'FLAGGED' }).estado, 'falha');
  assert.equal(julgarKapso(500, null).estado, 'falha');
});

test('batimento: janela de Brasília, pausado e atraso', () => {
  assert.equal(dentroDaJanela(H(9)), true);
  assert.equal(dentroDaJanela(H(21)), false);
  assert.equal(dentroDaJanela(H(23), '22-06'), true);
  const agora = H(10);
  assert.equal(julgarBatimento(String(agora / 1000 - 5 * 60), agora, '08-20').estado, 'ok');
  assert.equal(julgarBatimento(String(agora / 1000 - 40 * 60), agora, '08-20').estado, 'falha');
  assert.equal(julgarBatimento(String(H(21) / 1000 - 90 * 60), H(21), '08-20').estado, 'desligado'); // PC desliga 20h
  assert.equal(julgarBatimento('pausado', agora, '08-20').estado, 'desligado');
  assert.equal(julgarBatimento('', agora, '08-20').estado, 'desligado');
});

test('decidir: 1 falha não avisa, 2 avisa, lembrete em 2 h, voltou ao normal, desligado zera', () => {
  const t0 = H(10);
  const falha = { evolution9103: { estado: 'falha', resumo: 'estado «close»' } };
  let r = decidir({}, falha, t0);
  assert.equal(r.avisos.length, 0);
  r = decidir(r.estado, falha, t0 + 600_000);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].tipo, 'alerta');
  assert.match(r.avisos[0].texto, /9103/);
  r = decidir(r.estado, falha, t0 + 1_200_000);
  assert.equal(r.avisos.length, 0); // dentro das 2 h
  r = decidir(r.estado, falha, t0 + 600_000 + LEMBRETE_MS);
  assert.equal(r.avisos[0].tipo, 'lembrete');
  r = decidir(r.estado, { evolution9103: { estado: 'ok' } }, t0 + 3 * LEMBRETE_MS);
  assert.equal(r.avisos[0].tipo, 'voltou');
  // ok sem aviso anterior não manda nada; desligado zera em silêncio
  assert.equal(decidir({}, { kapso: { estado: 'ok' } }, t0).avisos.length, 0);
  assert.deepEqual(decidir({ vigia: { falhas: 5, avisadoEm: t0 } }, { vigia: { estado: 'desligado' } }, t0).estado.vigia, { falhas: 0, avisadoEm: null });
});

test('sem segredo nenhum: tudo desligado e nenhuma chamada de rede', async () => {
  const orig = globalThis.fetch;
  let chamadas = 0;
  globalThis.fetch = async () => { chamadas++; throw new Error('não devia chamar'); };
  try {
    const r = await conferirTudo(() => '', H(10));
    assert.deepEqual(Object.values(r).map((x) => x.estado), ['desligado', 'desligado', 'desligado']);
    assert.equal(chamadas, 0);
  } finally {
    globalThis.fetch = orig;
  }
});
