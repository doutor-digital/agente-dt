import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mascararArgumentos } from './mascarar-argumentos.js';

test('telefone, CPF, CNPJ, e-mail e chave Pix saem; nome, etapa, tag, data e valor ficam', () => {
  assert.deepEqual(
    mascararArgumentos({
      telefone: '+55 (63) 90000-0000',
      cpf: '000.000.000-00',
      obs: 'pix 00.000.000/0001-00, fulano@exemplo.invalid e 123e4567-e89b-12d3-a456-426614174000',
      numero: 5563900000000,
      nome: 'Marta',
      statusId: 1234567,
      tag: 'Quente',
      data: '2026-12-29',
      quando: '2026-12-29 09:00',
      dataBr: '29/12/2026',
      valor: 'R$ 350',
      lista: ['63900000000'],
    }),
    {
      telefone: '***',
      cpf: '***',
      obs: 'pix ***, ***@*** e ***',
      numero: '***',
      nome: 'Marta',
      statusId: 1234567,
      tag: 'Quente',
      data: '2026-12-29',
      quando: '2026-12-29 09:00',
      dataBr: '29/12/2026',
      valor: 'R$ 350',
      lista: ['***'],
    },
  );
});
