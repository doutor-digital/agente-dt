import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { renderFollowUp } from './prompt-composer.js';

const unidade = (extra: Partial<Unit>) => ({ followUpEnabled: true, followUpAfterHours: 24, followUpMessage: null, ...extra } as Unit);

test('sem mensagem própria, o exemplo traz as horas da unidade, não o texto do código', () => {
  const b = renderFollowUp(unidade({ followUpAfterHours: 48 }));
  assert.match(b, /Te chamo daqui 48h/);
  // Boa Vista e Bebedouro recebiam «${unit.followUpAfterHours}h» ao pé da letra até 24/12/2026
  assert.doesNotMatch(b, /\$\{/);
});

test('com mensagem própria, vale a da unidade', () => {
  const b = renderFollowUp(unidade({ followUpMessage: 'Te chamo amanhã, tá?' }));
  assert.match(b, /"Te chamo amanhã, tá\?"/);
  assert.doesNotMatch(b, /Te chamo daqui/);
});

test('follow-up desligado: o bloco não existe', () => {
  assert.equal(renderFollowUp(unidade({ followUpEnabled: false })), '');
});
