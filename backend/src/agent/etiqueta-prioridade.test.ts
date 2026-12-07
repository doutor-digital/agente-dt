import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ETIQUETA_PRIORIDADE, ETIQUETA_PRIORIDADE_SEM_EMOJI, temEtiquetaDePrioridade } from './sinal-de-alerta.js';

test('reconhece a etiqueta de sinal de alerta nas grafias que o Kommo devolve', () => {
  assert.equal(temEtiquetaDePrioridade([ETIQUETA_PRIORIDADE]), true);
  assert.equal(temEtiquetaDePrioridade([ETIQUETA_PRIORIDADE_SEM_EMOJI]), true);
  // Araguaína 30463676 (03/12/2026): o Kommo devolveu " PRIORIDADE", com o emoji engolido
  assert.equal(temEtiquetaDePrioridade([' PRIORIDADE']), true);
  assert.equal(temEtiquetaDePrioridade(['Origem · Anúncio', 'prioridade']), true);
});

test('não confunde outras etiquetas com sinal de alerta', () => {
  assert.equal(temEtiquetaDePrioridade([]), false);
  assert.equal(temEtiquetaDePrioridade(['Quente', '▶ Retomada', null, undefined]), false);
  assert.equal(temEtiquetaDePrioridade(['SEMPRIORIDADE']), false);
});
