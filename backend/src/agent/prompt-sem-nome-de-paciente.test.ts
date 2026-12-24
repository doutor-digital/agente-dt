import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { composeSystemPromptParts } from './prompt-composer.js';

/**
 * S4 (22/12/2026): a regra de EM ESPERA do `<pipeline_intents>` carregava uma anedota com o nome de uma paciente real e o caso dela (221 caracteres, nas
 * 25 unidades com `waiting_deferred`), em toda chamada. O nome sai do prompt; a regra e a CONSEQUÊNCIA do erro (cobrada 3 vezes em 23 min) ficam, sem nome — é o que dá peso à regra.
 */
const unidade = {
  id: 'u', slug: 'x', name: 'X', category: 'saude', systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [],
  handoffKeywords: [], pipelineIntents: { waiting_deferred: 98765 }, spineEnabled: true, spineAgendaDays: [1, 2, 3, 4, 5],
  businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', sourceProdutos: 'Avaliação: R$ 250 ou R$ 200.',
} as unknown as Unit;

test('a regra de EM ESPERA segue no prompt com a consequência do erro, sem o nome da paciente', () => {
  const { cacheable } = composeSystemPromptParts({ unit: unidade, agentConfigPrompt: '', agora: new Date('2026-12-22T15:00:00Z') });
  assert.match(cacheable, /EM ESPERA \(statusId 98765\)/);
  assert.match(cacheable, /DATA EXPLÍCITA É O CASO MAIS FORTE DE TODOS/);
  assert.match(cacheable, /Prometer a volta e NÃO mover é o\s+pior erro desta regra: uma paciente pediu/);
  assert.match(cacheable, /foi cobrada três vezes nos 23 minutos seguintes/);
  assert.doesNotMatch(cacheable, /a paciente [A-ZÁÉÍÓÚ]/);
});
