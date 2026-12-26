import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { renderFollowUp } from './prompt-composer.js';

const unidade = (extra: Partial<Unit>) => ({ followUpEnabled: true, followUpAfterHours: 24, followUpMessage: null, ...extra } as Unit);

test('sem mensagem própria, o exemplo não traz texto do código nem promete hora', () => {
  const b = renderFollowUp(unidade({ followUpAfterHours: 48 }));
  assert.match(b, /Te chamo depois pra ver se posso ajudar/);
  // Boa Vista e Bebedouro recebiam «${unit.followUpAfterHours}h» ao pé da letra até 24/12/2026
  assert.doesNotMatch(b, /\$\{/);
  // nenhum envio usa followUpAfterHours: prometer «daqui 48h» seria falso
  assert.doesNotMatch(b, /\d+\s*h\b/);
});

test('com mensagem própria, vale a da unidade', () => {
  const b = renderFollowUp(unidade({ followUpMessage: 'Te chamo amanhã, tá?' }));
  assert.match(b, /"Te chamo amanhã, tá\?"/);
  assert.doesNotMatch(b, /Te chamo depois/);
});

test('follow-up desligado: o bloco não existe', () => {
  assert.equal(renderFollowUp(unidade({ followUpEnabled: false })), '');
});
