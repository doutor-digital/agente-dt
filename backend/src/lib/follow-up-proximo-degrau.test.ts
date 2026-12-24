/**
 * A régua da Sofia no Kommo manda o PRÓXIMO degrau, nunca pula (24/12/2026).
 *
 * Caso real (30 dias, nosso banco): 1.660 de 3.727 envios (45%) saíram pulando degrau, 1.183 deles na abertura das 08h BRT, depois do silêncio noturno
 * (21h–8h). A escada de qualificação é 5/60/180/540 min: às 08h os quatro degraus já venceram e a varredura antiga ficava com o ÚLTIMO vencido — a despedida
 * («encerramento») saía sem nenhum toque antes. Resultado: o degrau 4 era 35% de tudo o que a régua mandava (1.325 de 3.727).
 * No código antigo `proximoDegrau` nem existe, e o laço que ele substitui (reproduzido em `comoEraAntes`) devolve o último vencido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proximoDegrau } from './follow-up-worker.js';

const ESCADA = [{ aposMin: 5 }, { aposMin: 60 }, { aposMin: 180 }, { aposMin: 540 }];
const DOZE_HORAS = 12 * 60;

/** o laço da main antes deste PR, só para o teste mostrar a diferença */
function comoEraAntes(escada: ReadonlyArray<{ aposMin: number }>, passo: number, paradoMin: number, minimoApos = 0): number {
  let alvo = -1;
  for (let i = passo; i < escada.length; i++) {
    if (escada[i].aposMin < minimoApos) continue;
    if (paradoMin >= escada[i].aposMin) alvo = i;
  }
  return alvo;
}

test('caso das 08h: a conversa ficou parada a noite toda — sai o degrau 1, não a despedida', () => {
  assert.equal(comoEraAntes(ESCADA, 0, DOZE_HORAS), 3, 'antes: pulava para o 4º (índice 3)');
  assert.equal(proximoDegrau(ESCADA, 0, DOZE_HORAS), 0);
});

test('depois de sair um degrau, o seguinte é o seguinte — mesmo com todos vencidos', () => {
  assert.equal(proximoDegrau(ESCADA, 1, DOZE_HORAS), 1);
  assert.equal(proximoDegrau(ESCADA, 2, DOZE_HORAS), 2);
  assert.equal(proximoDegrau(ESCADA, 3, DOZE_HORAS), 3);
});

test('o próximo ainda não venceu: não sai nada (e um mais adiante também não)', () => {
  assert.equal(proximoDegrau(ESCADA, 0, 4), -1);
  assert.equal(proximoDegrau(ESCADA, 1, 59), -1);
  assert.equal(proximoDegrau(ESCADA, 3, 539), -1);
});

test('venceu na hora certa: sai o degrau, no minuto exato inclusive', () => {
  assert.equal(proximoDegrau(ESCADA, 0, 5), 0);
  assert.equal(proximoDegrau(ESCADA, 1, 60), 1);
  assert.equal(proximoDegrau(ESCADA, 3, 540), 3);
});

test('escada acabou: -1', () => {
  assert.equal(proximoDegrau(ESCADA, 4, DOZE_HORAS), -1);
  assert.equal(proximoDegrau([], 0, DOZE_HORAS), -1);
});

test('quem pediu tempo perde os degraus CURTOS de propósito: o próximo é o primeiro que sobra', () => {
  const escada = [{ aposMin: 5 }, { aposMin: 30 }, { aposMin: 120 }, { aposMin: 360 }, { aposMin: 1200 }];
  const DOZE = 12 * 60;
  // 20 h parado: o único que sobra é o de 1.200 min (o «encerramento educado, sem pedir resposta»)
  assert.equal(proximoDegrau(escada, 0, 20 * 60, DOZE), 4);
  // 10 h parado: o de 1.200 ainda não venceu — nada sai (antes também não saía; os curtos continuam fora)
  assert.equal(proximoDegrau(escada, 0, 10 * 60, DOZE), -1);
});

test('a escada do Pix (5 min e 24 h) segue a mesma regra', () => {
  const pix = [{ aposMin: 5 }, { aposMin: 1440 }];
  assert.equal(proximoDegrau(pix, 0, 1500), 0);
  assert.equal(proximoDegrau(pix, 1, 1500), 1);
});

test('o worker usa a função (o laço antigo saiu da varredura)', () => {
  const fonte = readFileSync(new URL('./follow-up-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /proximoDegrau\(ESCADA_DA_REGRA, conv\.followUpStep, paradoMin, minimoApos\)/);
  assert.doesNotMatch(fonte, /if \(paradoMin >= ESCADA_DA_REGRA\[i\]\.aposMin\) alvo = i;/);
});
