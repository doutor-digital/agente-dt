/**
 * Cache de prompt da Anthropic quebrado em novembro/2026 (llm_calls, claude-sonnet-5, chamadas com input_tokens >= 5.000, ou seja,
 * texto grande FORA do cache): 5.246 chamadas da régua de follow-up e 572 do Chatwoot/playground, ~US$ 118. O atendimento do Kommo,
 * que já separava `cacheable` e `dynamic`, teve 0 em 36.963 chamadas.
 *
 * O que estes testes prendem:
 *  - `composeSystemPromptEmPartes` devolve o MESMO texto de `composeSystemPrompt` (`estavel + '\n\n' + resto`): o modelo lê o que lia;
 *  - dois turnos com dado volátil diferente (base de conhecimento buscada pela fala, memória do lead, hora do turno) têm o `estavel`
 *    idêntico byte a byte, que é o prefixo que o cache reaproveita;
 *  - `sistemaComCache` põe a marca só no bloco estável, em Anthropic; nos outros provedores continua uma string só.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { composeSystemPrompt, composeSystemPromptEmPartes, type ComposeInput } from './prompt-composer.js';
import { sistemaComCache, ttlDoPromptDeTeste } from '../lib/system-com-cache.js';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-parauapebas', slug: 'doutor-hernia-parauapebas', name: 'Doutor Hérnia Parauapebas', category: 'saude',
    systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [],
    pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem', sourceProdutos: null,
    llmProvider: 'anthropic', anthropicApiKey: 'chave-de-teste',
    ...over,
  } as unknown as Unit;
}

const conhecimento = (pergunta: string, resposta: string) => [{ question: pergunta, answer: resposta, score: 0.9 }] as unknown as ComposeInput['knowledge'];
const memoria = (resumo: string) => ({ summary: resumo, facts: { queixa: 'dor lombar' } }) as unknown as ComposeInput['leadMemory'];

const BASE = 'Manual da unidade: falar de hérnia com calma. '.repeat(40);

for (const singlePromptMode of [false, true]) {
  const u = () => unidade({ singlePromptMode } as Partial<Unit>);
  const rotulo = singlePromptMode ? 'prompt único' : 'prompt montado';

  test(`${rotulo}: estavel + resto é, byte a byte, o texto de composeSystemPrompt`, () => {
    const entradas: ComposeInput[] = [
      { unit: u(), agentConfigPrompt: BASE },
      { unit: u(), agentConfigPrompt: BASE, knowledge: conhecimento('quanto custa?', 'R$ 350') },
      { unit: u(), agentConfigPrompt: BASE, isFirstTurn: true, telefone: '5594999990000' },
      { unit: u(), agentConfigPrompt: BASE, horaNoTurno: true, agora: new Date('2026-12-01T15:00:00Z'), flaggedExamples: [{ content: 'exemplo ruim' }] },
    ];
    for (const e of entradas) {
      const { estavel, resto } = composeSystemPromptEmPartes(e);
      assert.equal(resto ? `${estavel}\n\n${resto}` : estavel, composeSystemPrompt(e));
    }
  });

  test(`${rotulo}: dois turnos com dado volátil diferente têm o mesmo prefixo estável`, () => {
    const agora = new Date('2026-12-01T15:00:00Z');
    const turno1 = composeSystemPromptEmPartes({
      unit: u(), agentConfigPrompt: BASE, agora, knowledge: conhecimento('quanto custa?', 'R$ 350'), isFirstTurn: true,
    });
    const turno2 = composeSystemPromptEmPartes({
      unit: u(), agentConfigPrompt: BASE, agora, knowledge: conhecimento('onde fica?', 'Rua das Flores, 10'), horaNoTurno: true,
      flaggedExamples: [{ content: 'exemplo ruim' }],
    });
    // sem base de conhecimento neste turno (a fala foi um "ok"): o corte NÃO anda, senão cada turno seria um prefixo diferente
    const turno3 = composeSystemPromptEmPartes({ unit: u(), agentConfigPrompt: BASE, agora });
    assert.equal(turno3.estavel, turno1.estavel);
    assert.ok(turno1.estavel.length > 2000, 'o prefixo estável tem que ser a maior parte do prompt');
    assert.equal(turno1.estavel, turno2.estavel);
    assert.notEqual(turno1.resto, turno2.resto);
    assert.match(turno1.resto, /quanto custa/);
    assert.match(turno2.resto, /onde fica/);
    // o volátil não vaza para o prefixo
    assert.doesNotMatch(turno1.estavel, /quanto custa|onde fica/);
  });
}

test('o que a unidade configura (modelos de resposta, aprendizados) fica no prefixo estável, antes do corte', () => {
  const modelos = [{ name: 'Preço', triggerKeywords: ['quanto'], response: 'A consulta custa R$ 350.' }] as unknown as ComposeInput['templates'];
  const { estavel, resto } = composeSystemPromptEmPartes({
    unit: unidade(), agentConfigPrompt: BASE, templates: modelos, knowledge: conhecimento('onde fica?', 'Rua das Flores, 10'),
  });
  assert.match(estavel, /respostas_prontas/);
  assert.match(estavel, /A consulta custa R\$ 350/);
  assert.match(estavel, /<rede_doutor_hernia>/);
  assert.match(resto, /onde fica/);
  assert.doesNotMatch(resto, /respostas_prontas/);
});

test('sem nada volátil, o prompt inteiro é estável e o resto fica vazio', () => {
  const { estavel, resto } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: BASE });
  assert.equal(resto, '');
  assert.equal(estavel, composeSystemPrompt({ unit: unidade(), agentConfigPrompt: BASE }));
});

test('sistemaComCache (Anthropic): a marca fica só no bloco estável e o texto somado é o de antes', () => {
  const u = unidade();
  const msg = sistemaComCache(u, { estavel: 'PREFIXO', resto: '\n\nVOLATIL' }, { ttl: '1h' });
  const blocos = msg.content as Array<{ type: string; text: string; cache_control?: unknown }>;
  assert.equal(blocos.length, 2);
  assert.deepEqual(blocos[0].cache_control, { type: 'ephemeral', ttl: '1h' });
  assert.equal(blocos[1].cache_control, undefined);
  assert.equal(blocos.map((b) => b.text).join(''), 'PREFIXO\n\nVOLATIL');
});

test('sistemaComCache (Anthropic) sem resto: um bloco só, marca padrão de 5 min', () => {
  const msg = sistemaComCache(unidade(), { estavel: 'SO O PREFIXO' });
  assert.deepEqual(msg.content, [{ type: 'text', text: 'SO O PREFIXO', cache_control: { type: 'ephemeral' } }]);
});

test('sistemaComCache: fora da Anthropic (ou sem chave) volta a string simples, sem cache_control', () => {
  for (const u of [unidade({ llmProvider: 'openai' } as Partial<Unit>), unidade({ anthropicApiKey: null } as Partial<Unit>)]) {
    assert.equal(sistemaComCache(u, { estavel: 'A', resto: '\n\nB' }).content, 'A\n\nB');
  }
});

test('ttlDoPromptDeTeste: 1 h só para o prompt que se repete; prompt de teste e prévia com regras extras ficam em 5 min', () => {
  assert.equal(ttlDoPromptDeTeste({}), '1h');
  assert.equal(ttlDoPromptDeTeste({ aprendizadosExtras: [] }), '1h');
  assert.equal(ttlDoPromptDeTeste({ promptDeTeste: 'texto digitado agora' }), '5m');
  assert.equal(ttlDoPromptDeTeste({ aprendizadosExtras: ['regra nova'] }), '5m');
});

test('composeSystemPromptEmPartes recusa prompt com lead: a garantia byte a byte e o corte fixo só valem sem leadId', () => {
  assert.throws(() => composeSystemPromptEmPartes({ unit: unidade(), leadId: 123, telefone: null }), /com lead/);
  assert.throws(() => composeSystemPromptEmPartes({ unit: unidade(), leadMemory: memoria('Paciente com dor lombar') }), /com lead/);
});
