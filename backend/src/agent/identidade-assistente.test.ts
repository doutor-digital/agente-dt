/**
 * Decisão do João (02/12/2026): quem pergunta se é robô/IA/pessoa ouve a verdade — "Sou a Sofia, assistente virtual da clínica" — e a
 * conversa segue no mesmo passo. A regra mora no bloco ESTÁVEL (`cacheable`, regras_gerais): na parte dinâmica ela quebraria o cache.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { composeSystemPromptEmPartes } from './prompt-composer.js';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', category: 'saude', systemPrompt: null, personaResponseLength: 'normal',
    personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem', sourceProdutos: null, llmProvider: 'anthropic', anthropicApiKey: 'x',
    ...over,
  } as unknown as Unit;
}

for (const [rotulo, over] of [
  ['clínica da rede', {}],
  ['advocacia', { category: 'advocacia', slug: 'escritorio-x' }],
  ['unidade com nome próprio da IA', { personaAgentName: 'Sophia' }],
] as const) {
  test(`${rotulo}: a regra "ser robô ou pessoa" está no prefixo estável e NÃO no dinâmico`, () => {
    const { estavel, resto } = composeSystemPromptEmPartes({ unit: unidade(over as Partial<Unit>), agentConfigPrompt: 'Manual.' });
    assert.match(estavel, /SER ROBÔ OU PESSOA/);
    assert.match(estavel, /assistente\s+virtual da \[clínica\]/);
    assert.match(estavel, /NUNCA negue e NUNCA diga que é\s+humana/);
    assert.match(estavel, /pausar_ia/);
    assert.doesNotMatch(resto, /SER ROBÔ OU PESSOA/);
  });
}

test('o prefixo estável com a regra é idêntico entre dois turnos (a regra não vaza para o que muda por turno)', () => {
  const a = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'oi' });
  const b = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'vc é robô?', isFirstTurn: true });
  assert.equal(a.estavel, b.estavel);
});

test('a regra continua compatível com a linha da persona: sem ser perguntada a Sofia não anuncia que é virtual', () => {
  const { estavel } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.' });
  assert.match(estavel, /não diga isso na saudação/);
  assert.match(estavel, /Sem ser perguntada, não anuncie isso/);
});
