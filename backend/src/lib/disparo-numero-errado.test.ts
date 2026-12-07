/**
 * «Número errado» na montagem da próxima onda: o cartão com a etiqueta (em qualquer caixa ou acento) marca o telefone, e o telefone sai da lista.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chavesDeNumeroErrado, temNumeroErrado } from './disparo/publico.js';
import { chaveDaPessoa } from './disparo/regras.js';

test('temNumeroErrado: a conta da Magalhães guarda «número errado» em minúscula; qualquer caixa e acento valem', () => {
  for (const nome of ['número errado', 'Número errado', 'NUMERO ERRADO', ' numero errado ']) assert.equal(temNumeroErrado([{ name: nome }]), true, nome);
  for (const nome of ['contato errado', 'Respondeu disparo', 'número errado de novo', '']) assert.equal(temNumeroErrado([{ name: nome }]), false, nome);
  assert.equal(temNumeroErrado(undefined), false);
  assert.equal(temNumeroErrado([{ name: 123 }, {}]), false);
});

test('chavesDeNumeroErrado: só os candidatos marcados e com telefone de celular válido', () => {
  const chaves = chavesDeNumeroErrado([
    { leadId: 1, nome: 'A', telefoneBruto: '(63) 99102-1043', numeroErrado: true },
    { leadId: 2, nome: 'B', telefoneBruto: '(63) 98888-0002' },
    { leadId: 3, nome: 'C', telefoneBruto: '12345', numeroErrado: true },
  ]);
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')]);
});
