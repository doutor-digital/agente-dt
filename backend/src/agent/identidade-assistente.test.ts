/**
 * Decisão do João (02/12/2026): quem pergunta se é robô/IA/pessoa ouve a verdade — "Sou a Sofia, assistente virtual da clínica" — e a
 * conversa segue no mesmo passo. A regra mora no bloco ESTÁVEL (`cacheable`, regras_gerais): na parte dinâmica ela quebraria o cache.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { composeFollowUpSystemPrompt, composeSystemPromptEmPartes, composeSystemPromptParts, type ComposeInput } from './prompt-composer.js';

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
  ['sem categoria nem empresa (fora da rede)', { category: null, slug: 'outra-coisa' }, 'da empresa'],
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

test('pedido de pessoa (handoff LIGADO): a regra NÃO manda pausar nem avisar — remete à regra de passagem DESTA unidade', () => {
  const { estavel } = composeSystemPromptEmPartes({ unit: unidade({ handoffEnabled: true } as Partial<Unit>), agentConfigPrompt: 'Manual.' });
  const t = junto(estavel);
  assert.match(t, /Pedido de pessoa não é pergunta sobre o que você é/);
  assert.match(t, /siga a regra de passar para a equipe DESTA unidade/);
  assert.match(t, /NUNCA negue e NUNCA diga que é humana/);
  // o trecho da regra de identidade não pode mandar chamar ferramenta nem avisar: isso brigava com regras existentes
  const ini = t.indexOf('SER ROBÔ OU PESSOA');
  const fim = t.indexOf('DESTA unidade');
  assert.ok(ini >= 0 && fim > ini, 'a regra e a frase do pedido de pessoa têm de existir');
  const soIdentidade = t.slice(ini, fim + 14);
  assert.doesNotMatch(soIdentidade, /pausar_ia/);
  assert.doesNotMatch(soIdentidade, /avise que a equipe/);
});

test('handoff DESLIGADO (Caxias fora do plantão e mais 7): a frase do pedido de pessoa NÃO entra — não há regra da unidade para apontar', () => {
  const { estavel } = composeSystemPromptEmPartes({ unit: unidade({ handoffEnabled: false } as Partial<Unit>), agentConfigPrompt: 'Manual.' });
  const t = junto(estavel);
  assert.ok(t.includes('SER ROBÔ OU PESSOA'), 'a identidade continua');
  assert.doesNotMatch(t, /Pedido de pessoa não é pergunta/);
  assert.doesNotMatch(t, /DESTA unidade/);
});

test('Caxias/Cerquilho/Capivari (rede Doutor Hérnia com category NULO e sem empresa): "da clínica", nunca "da empresa"', () => {
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-cerquilho', 'doutor-hernia-capivari']) {
    const { estavel } = composeSystemPromptEmPartes({ unit: unidade({ slug, category: null, personaCompanyName: null } as Partial<Unit>), agentConfigPrompt: 'Manual.' });
    const t = junto(estavel);
    assert.ok(t.includes('assistente virtual da clínica'), `${slug}: esperava "da clínica"`);
    assert.ok(!t.includes('assistente virtual da empresa'), `${slug}: "da empresa" numa clínica`);
  }
  const fora = composeSystemPromptEmPartes({ unit: unidade({ slug: 'outra-coisa', category: null } as Partial<Unit>), agentConfigPrompt: 'Manual.' });
  assert.ok(junto(fora.estavel).includes('assistente virtual da empresa'), 'fora da rede e sem categoria continua "da empresa"');
});

test('emoji do exemplo: o 1º da paleta da unidade; unidade sem paleta fica sem emoji (mesmo critério do renderEmojiStyle)', () => {
  const com = junto(composeSystemPromptEmPartes({ unit: unidade({ personaEmojis: ['🌷', '🙏'] } as Partial<Unit>), agentConfigPrompt: 'Manual.' }).estavel);
  assert.ok(com.includes('assistente virtual da clínica 🌷"'), 'usa o 1º emoji da paleta: ' + com.slice(com.indexOf('SER ROBÔ'), com.indexOf('SER ROBÔ') + 420));
  assert.ok(!com.includes('assistente virtual da clínica 😊"'));
  const sem = junto(composeSystemPromptEmPartes({ unit: unidade({ personaEmojis: [] } as Partial<Unit>), agentConfigPrompt: 'Manual.' }).estavel);
  assert.ok(sem.includes('assistente virtual da clínica"'), 'sem paleta, sem emoji no exemplo: ' + sem.slice(sem.indexOf('SER ROBÔ'), sem.indexOf('SER ROBÔ') + 420));
  assert.ok(!sem.includes('assistente virtual da clínica 😊"'), 'nenhum 😊 fixo no exemplo');
});

test('gênero: o exemplo não fixa "a Sofia" — o artigo e a concordância seguem o nome (Sou a Sofia / Sou o João)', () => {
  const t = junto(composeSystemPromptEmPartes({ unit: unidade({ personaAgentName: 'João' } as Partial<Unit>), agentConfigPrompt: 'Manual.' }).estavel);
  assert.match(t, /com o artigo e a concordância dele: "Sou a Sofia", "Sou o João"/);
});

test('prompt único COM memória do lead: a regra de identidade continua no prefixo CACHEÁVEL (antes do corte), e a memória fica na parte viva', () => {
  const u = unidade({ singlePromptMode: true } as Partial<Unit>);
  const memoria = { summary: 'Paciente com dor lombar', facts: { queixa: 'dor lombar' } } as unknown as ComposeInput['leadMemory'];
  const { cacheable, dynamic } = composeSystemPromptParts({ unit: u, agentConfigPrompt: 'Manual.', leadMemory: memoria });
  assert.ok(cacheable.includes('SER ROBÔ OU PESSOA'), 'saiu do cacheável');
  assert.ok(!dynamic.includes('SER ROBÔ OU PESSOA'));
  assert.ok(dynamic.includes('dor lombar'), 'o bloco da memória é o que fica na parte viva');
  assert.ok(!cacheable.includes('dor lombar'));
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
