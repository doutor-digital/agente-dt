import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matriz, paraFaketime } from './relogio-matriz.mjs';

// quarta 09/12/2026 12:00 em Brasília = 15:00 UTC
const AGORA = Date.parse('2026-12-09T15:00:00Z');
const por = (lista) => Object.fromEntries(lista.map((i) => [i.nome, i.faketime]));

test('matriz completa: 9 relógios, o primeiro sem falsear', () => {
  const m = matriz('completa', AGORA);
  assert.equal(m.length, 9);
  assert.equal(m[0].faketime, '');
});

test('instantes calculados em UTC a partir de Brasília (UTC-3)', () => {
  const m = por(matriz('completa', AGORA));
  assert.equal(m['mais-1-dia'], '2026-12-10 15:00:00');
  assert.equal(m['mais-31-dias'], '2027-01-09 15:00:00');
  assert.equal(m['virada-2340'], '2027-01-01 02:40:00'); // 31/12/2026 23:40 BRT
  assert.equal(m['virada-0010'], '2027-01-01 03:10:00'); // 01/01/2027 00:10 BRT
  assert.equal(m['segunda-0800'], '2026-12-14 11:00:00'); // segunda 14/12 08:00 BRT
  assert.equal(m['domingo-1000'], '2026-12-13 13:00:00'); // domingo 13/12 10:00 BRT
});

test('«próxima segunda» é estritamente depois de hoje, mesmo se hoje é segunda', () => {
  const segunda = Date.parse('2026-12-14T12:00:00Z'); // segunda 09:00 BRT
  assert.equal(por(matriz('completa', segunda))['segunda-0800'], '2026-12-21 11:00:00');
});

test('depois do 31/12 23:40 a virada é a do ano seguinte', () => {
  const m = por(matriz('completa', Date.parse('2027-01-01T03:00:00Z'))); // 01/01 00:00 BRT
  assert.equal(m['virada-2340'], '2028-01-01 02:40:00');
});

test('o dia em Brasília manda, não o dia em UTC (01h UTC ainda é o dia anterior lá)', () => {
  const m = por(matriz('completa', Date.parse('2026-12-14T01:00:00Z'))); // domingo 13/12 22:00 BRT
  assert.equal(m['domingo-1000'], '2026-12-20 13:00:00');
  assert.equal(m['segunda-0800'], '2026-12-14 11:00:00');
});

test('modo reduzido e entradas livres', () => {
  assert.equal(matriz('reduzida', AGORA).length, 2);
  assert.equal(matriz('hoje', AGORA)[0].faketime, '');
  assert.equal(matriz('+3d', AGORA)[0].faketime, '2026-12-12 15:00:00');
  assert.equal(matriz('2027-01-01T00:10:00-03:00', AGORA)[0].faketime, '2027-01-01 03:10:00');
});

test('instante sem fuso é recusado (resultado dependeria do runner)', () => {
  assert.throws(() => matriz('2027-01-01 00:10:00', AGORA), /relógio inválido/);
  assert.throws(() => matriz('amanhã', AGORA), /relógio inválido/);
});

test('paraFaketime formata em UTC', () => {
  assert.equal(paraFaketime(Date.parse('2027-01-01T03:10:00Z')), '2027-01-01 03:10:00');
});
