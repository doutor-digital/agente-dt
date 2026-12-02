/**
 * Decisão do João (02/12/2026): quem pergunta se é robô/IA/pessoa ouve a verdade — "Sou a Sofia, assistente virtual da clínica" — e a
 * conversa segue no mesmo passo. A regra mora no bloco ESTÁVEL (`cacheable`, regras_gerais): na parte dinâmica ela quebraria o cache.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { composeFollowUpSystemPrompt, composeSystemPromptEmPartes } from './prompt-composer.js';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', category: 'saude', systemPrompt: null, personaResponseLength: 'normal',
    personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem', sourceProdutos: null, llmProvider: 'anthropic', anthropicApiKey: 'x',
    ...over,
  } as unknown as Unit;
}

const MARCA = 'SER ROBÔ OU PESSOA';
const junto = (t: string) => t.replace(/\s+/g, ' ');

for (const [rotulo, over, de] of [
  ['clínica da rede', {}, 'da clínica'],
  ['advocacia (escritório, não clínica)', { category: 'advocacia', slug: 'escritorio-x' }, 'do escritório'],
  ['empresa com nome cadastrado', { personaCompanyName: 'Doutor Hérnia Porto' }, 'da Doutor Hérnia Porto'],
  ['sem categoria nem empresa', { category: null }, 'da empresa'],
  ['prompt único (singlePromptMode)', { singlePromptMode: true }, 'da clínica'],
] as const) {
  test(`${rotulo}: a regra está no prefixo estável (não no dinâmico) com o substantivo certo (${de})`, () => {
    const { estavel, resto } = composeSystemPromptEmPartes({ unit: unidade(over as Partial<Unit>), agentConfigPrompt: 'Manual escrito à mão.' });
    assert.ok(estavel.includes(MARCA), 'a regra tem de estar no bloco cacheável');
    assert.ok(!resto.includes(MARCA), 'no bloco dinâmico ela quebraria o cache');
    assert.ok(junto(estavel).includes(`assistente virtual ${de}`), `esperava "assistente virtual ${de}"`);
    if (de !== 'da clínica') assert.ok(!junto(estavel).includes('assistente virtual da clínica'), 'substantivo errado para este ramo');
  });
}

test('pedido de pessoa: a regra NÃO manda pausar nem avisar — remete à regra de passagem DESTA unidade (Salto/Tatuí, handoff desligado, pausa não aplicada, resumo)', () => {
  const { estavel } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.' });
  const t = junto(estavel);
  assert.match(t, /Pedido de pessoa não é pergunta sobre o que você é/);
  assert.match(t, /siga a regra de passar para a equipe DESTA unidade/);
  assert.match(t, /NUNCA negue e NUNCA diga que é humana/);
  // o trecho da regra de identidade não pode mandar chamar ferramenta nem avisar: isso brigava com regras existentes
  const regra = t.slice(t.indexOf('SER ROBÔ OU PESSOA'), t.indexOf('SER ROBÔ OU PESSOA') + 900);
  const soIdentidade = regra.slice(0, regra.indexOf('DESTA unidade') + 14);
  assert.doesNotMatch(soIdentidade, /pausar_ia/);
  assert.doesNotMatch(soIdentidade, /avise que a equipe/);
});

test('1º turno: o bloco que proíbe anunciar que é virtual vale SÓ sem ser perguntada (não briga com "oi, vc é robô?")', () => {
  const { estavel, resto } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: true, userMessage: 'oi, vc é robô?' });
  const t = junto(`${estavel} ${resto}`);
  assert.match(t, /NUNCA anuncie que é virtual SEM SER PERGUNTADA/);
  assert.match(t, /responda a pergunta conforme as regras gerais/);
  assert.match(t, /SER ROBÔ OU PESSOA/);
});

test('o prefixo estável é idêntico entre dois turnos, também no prompt único (nada da regra muda por turno)', () => {
  const u = unidade({ singlePromptMode: true } as Partial<Unit>);
  const a = composeSystemPromptEmPartes({ unit: u, agentConfigPrompt: 'Manual.', userMessage: 'oi' });
  const b = composeSystemPromptEmPartes({ unit: u, agentConfigPrompt: 'Manual.', userMessage: 'vc é robô?', isFirstTurn: true });
  assert.equal(a.estavel, b.estavel);
});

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

test('o follow-up (mensagem de saída enxuta) NÃO leva a regra: a resposta do paciente cai no prompt normal', () => {
  assert.ok(!composeFollowUpSystemPrompt(unidade()).includes(MARCA));
});
