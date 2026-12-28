import { test } from 'node:test';
import assert from 'node:assert/strict';

import { modeloDoTeste } from './runner.js';

// `EVAL_MODELO_ANTHROPIC` troca SÓ o modelo que responde o caso (comparar Sonnet 5 × 5.5 nos mesmos casos); sem ela, é o da unidade.
test('modeloDoTeste: sem a variável (ou vazia) o modelo é o da unidade, byte a byte', () => {
  assert.equal(modeloDoTeste('claude-sonnet-5', {}), 'claude-sonnet-5');
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: '' }), 'claude-sonnet-5');
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: '  ' }), 'claude-sonnet-5');
});

test('modeloDoTeste: com a variável vale o pedido, mas só `claude-*` (outro provedor seria 404 na chave da unidade)', () => {
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: 'claude-sonnet-5-5' }), 'claude-sonnet-5-5');
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: ' claude-haiku-5-5 ' }), 'claude-haiku-5-5');
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: 'gpt-4o' }), 'claude-sonnet-5');
  assert.equal(modeloDoTeste('claude-sonnet-5', { EVAL_MODELO_ANTHROPIC: 'claude-x; rm' }), 'claude-sonnet-5');
});
