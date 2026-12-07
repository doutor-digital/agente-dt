/**
 * «Idioma errado» (Promptfoo de 03/12/2026, Porto): paciente escreve em espanhol e o prompt mandava «Idioma: português do Brasil». A regra mora no bloco
 * ESTÁVEL (persona, cacheável) e vale para o idioma-padrão da unidade; as unidades configuradas em outro idioma seguem as suas linhas.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { composeFollowUpSystemPrompt, composeSystemPromptEmPartes } from './prompt-composer.js';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', category: 'saude', systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR',
    personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem', sourceProdutos: null, llmProvider: 'anthropic', anthropicApiKey: 'x', ...over,
  } as unknown as Unit;
}

test('pt-BR: a linha de idioma manda responder NO idioma de quem escreve em outro, sem mudar preço/endereço/nomes — e está no prefixo estável', () => {
  const { estavel, resto } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.' });
  const t = estavel.replace(/\s+/g, ' ');
  assert.match(t, /Idioma: português do Brasil\. Use "você", evite "tu\/vós"\. Se o paciente escrever uma MENSAGEM de verdade em OUTRO idioma \(espanhol, inglês…\), responda NESSE idioma em TODAS as falas, também ao listar horários e ao confirmar o agendamento \(as ferramentas devolvem português: traduza\)/);
  assert.match(t, /Valores, endereço e nomes da clínica continuam os mesmos/);
  assert.ok(!resto.includes('NESSE idioma'), 'no bloco dinâmico quebraria o cache');
});

test('o prefixo estável continua idêntico entre dois turnos (a regra não depende da fala)', () => {
  const a = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'oi' });
  const b = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'Hola, tengo dolor de espalda' });
  assert.equal(a.estavel, b.estavel);
});

test('outros idiomas configurados seguem a linha própria (en-US/es-ES/fr-FR não ganham a frase em português)', () => {
  for (const lang of ['en-US', 'es-ES', 'fr-FR']) {
    const t = composeSystemPromptEmPartes({ unit: unidade({ personaLanguage: lang } as Partial<Unit>), agentConfigPrompt: 'Manual.' }).estavel;
    assert.ok(!t.includes('MENSAGEM de verdade em OUTRO idioma'), lang);
  }
});

test('o follow-up (mensagem de SAÍDA, prompt enxuto com teto) NÃO leva a frase de outro idioma, mas mantém a linha de idioma', () => {
  const t = composeFollowUpSystemPrompt(unidade());
  assert.ok(t.includes('Idioma: português do Brasil. Use "você", evite "tu/vós".'));
  assert.ok(!t.includes('OUTRO idioma'));
});

test('texto automático de anúncio da Meta («Hello! Can I get more info on this?») e saudação solta NÃO mudam o idioma; ao voltar ao português, volta', () => {
  const t = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'Hello! Can I get more info on this?' }).estavel.replace(/\s+/g, ' ');
  assert.match(t, /Texto automático de anúncio \(«Hello! Can I get more info on this\?»\), saudação solta ou palavra isolada em outro idioma NÃO conta: siga em português\./);
  assert.match(t, /Se o paciente voltar ao português, volte também\./);
  // a regra continua no bloco estável: o anúncio em inglês não muda o prefixo cacheável
  const outro = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'oi' }).estavel;
  assert.equal(composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'Hello! Can I get more info on this?' }).estavel, outro);
});
