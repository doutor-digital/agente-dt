import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import type { Unit, UnitLesson } from '@prisma/client';

import { composeSystemPromptParts } from './prompt-composer.js';
import { mensagensParaOpenAI } from './ia-barata-na-frente.js';
import { mensagensParaPlanoB } from './raciocinio-plano-b.js';
import { blocosDoSistemaAnthropic, juntarBlocosDoSistema, sistemaDoAtendimentoAnthropic } from '../lib/system-com-cache.js';

/**
 * S1 (22/12/2026): o prefixo de 1 h da Sofia (Kommo) tinha `<calendario>` com a data do dia dentro do bloco único; a virada do dia regravava
 * ~45 mil tokens por unidade (140 de 142 dias-unidade medidos). Agora são DOIS blocos de 1 h — base e por unidade — com o MESMO texto.
 */
function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-x',
    slug: 'x',
    name: 'Doutor Hérnia X',
    category: 'saude',
    systemPrompt: null,
    personaResponseLength: 'normal',
    personaLanguage: 'pt-BR',
    personaEmojis: [],
    handoffKeywords: [],
    pipelineIntents: null,
    spineEnabled: true,
    spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Sao_Paulo',
    spineTimezone: 'America/Sao_Paulo',
    sourceProdutos: 'Avaliação: R$ 250 ou R$ 200.',
    clinicAddress: 'Rua A, 1 — Salto/SP',
    ...over,
  } as unknown as Unit;
}
const licao = (content: string, i: number) => ({ id: `l${i}`, unitId: 'u-x', content, enabled: true, createdAt: new Date(0), updatedAt: new Date(0) }) as unknown as UnitLesson;

const SALTO = unidade({ slug: 'salto', clinicAddress: 'Rua A, 1 — Salto/SP' });
const ARAGUAINA = unidade({ slug: 'araguaina', clinicAddress: 'Av. B, 2 — Araguaína/TO', clinicMapUrl: 'https://maps.example/x', businessHoursTimezone: 'America/Araguaina' });
const DIA1 = new Date('2026-12-22T15:00:00Z');
const DIA2 = new Date('2026-12-23T15:00:00Z');
const LICOES = [licao('Confirme o agendamento repetindo a data e a hora.', 1), licao('Não prometa cura.', 2)];

function partes(unit: Unit, agora: Date, lessons: UnitLesson[] = LICOES) {
  return composeSystemPromptParts({ unit, agentConfigPrompt: 'Manual da clínica.', lessons, agora, userMessage: 'oi' });
}
const marcados = (blocos: ReturnType<typeof blocosDoSistemaAnthropic>) => blocos.filter((b) => b.cache_control);

for (const [nome, unit] of [['Salto', SALTO], ['Araguaína', ARAGUAINA]] as const) {
  test(`${nome}: o sistema sai em 2 blocos de 1 h + o dinâmico sem marca, e os 2 primeiros juntos são o texto de antes`, () => {
    const p = partes(unit, DIA1);
    const blocos = blocosDoSistemaAnthropic({ ...p, dinamico: p.dynamic });
    assert.equal(blocos.length, 3);
    assert.deepEqual(blocos[0]!.cache_control, { type: 'ephemeral', ttl: '1h' });
    assert.deepEqual(blocos[1]!.cache_control, { type: 'ephemeral', ttl: '1h' });
    assert.equal(blocos[2]!.cache_control, undefined, 'o dinâmico muda por turno: sem marca');
    assert.equal(blocos[2]!.text, p.dynamic);
    assert.equal(blocos[0]!.text + blocos[1]!.text, p.cacheable, 'byte a byte o mesmo texto do bloco único de antes');
    // o que vai em cada bloco
    assert.doesNotMatch(blocos[0]!.text, /^<(calendario|onde_fica|aprendizados)>$/m, 'o base não abre nenhum dos 3 blocos que mudam por unidade/dia');
    assert.doesNotMatch(blocos[0]!.text, /Hoje é (segunda|terça|quarta|quinta|sexta|sábado|domingo)/, 'a data de hoje não pode estar no base (senão a virada do dia o regrava)');
    assert.match(blocos[1]!.text, /Hoje é (segunda|terça|quarta|quinta|sexta|sábado|domingo)/);
    assert.match(blocos[1]!.text, /^\n\n<calendario>/);
    assert.match(blocos[1]!.text, /^<onde_fica>$/m);
    assert.match(blocos[1]!.text, /^<aprendizados>$/m);
    assert.ok(blocos[0]!.text.length > blocos[1]!.text.length, 'o base é a parte grande; a de cada dia é a menor');
  });

  test(`${nome}: virar a data muda só o 2º bloco — o base (que seria regravado) fica byte a byte igual`, () => {
    const a = blocosDoSistemaAnthropic({ ...partes(unit, DIA1), dinamico: '' });
    const b = blocosDoSistemaAnthropic({ ...partes(unit, DIA2), dinamico: '' });
    assert.equal(a[0]!.text, b[0]!.text);
    assert.notEqual(a[1]!.text, b[1]!.text);
    // e dentro do mesmo dia nada muda em nenhum dos dois (hora do turno não entra no prefixo)
    const c = blocosDoSistemaAnthropic({ ...partes(unit, new Date('2026-12-22T18:45:00Z')), dinamico: '' });
    assert.deepEqual(c, a);
  });
}

test('o aquecedor e o turno montam os MESMOS blocos marcados (o dinâmico e o aviso de idioma ficam depois, sem marca)', () => {
  const p = partes(SALTO, DIA1);
  const aquecedor = sistemaDoAtendimentoAnthropic({ cacheable: p.cacheable, corteDaUnidade: p.corteDaUnidade, dinamico: p.dynamic }).content as ReturnType<typeof blocosDoSistemaAnthropic>;
  const turno = sistemaDoAtendimentoAnthropic({ ...p, dinamico: [p.dynamic, 'Aviso de idioma.'].filter(Boolean).join('\n\n') }).content as ReturnType<typeof blocosDoSistemaAnthropic>;
  assert.deepEqual(marcados(aquecedor), marcados(turno));
  assert.equal(marcados(aquecedor).length, 2);
});

test('sem bloco por unidade no prefixo (prompt único: o calendário vai no dinâmico), sai uma marca só, como sempre', () => {
  const unico = unidade({ slug: 'unico', singlePromptMode: true, systemPrompt: 'Prompt escrito à mão.' } as Partial<Unit>);
  const p = partes(unico, DIA1);
  assert.equal(p.corteDaUnidade, p.cacheable.length);
  assert.doesNotMatch(p.cacheable, /<calendario>/);
  assert.match(p.dynamic, /<calendario>/);
  const blocos = blocosDoSistemaAnthropic({ ...p, dinamico: p.dynamic });
  assert.equal(marcados(blocos).length, 1);
  assert.equal(blocos[0]!.text, p.cacheable);
});

test('corte inválido nunca gera bloco vazio, nem corta no meio de uma frase, nem perde texto', () => {
  for (const corte of [0, -1, 5.5, 99, Number.NaN, 2]) {
    const blocos = blocosDoSistemaAnthropic({ cacheable: 'ab\n\ncde', corteDaUnidade: corte === 2 ? 3 : corte });
    assert.equal(blocos.length, 1, `corte ${corte}`);
    assert.equal(blocos[0]!.text, 'ab\n\ncde');
  }
  const dois = blocosDoSistemaAnthropic({ cacheable: 'ab\n\ncde', corteDaUnidade: 2 });
  assert.deepEqual(dois.map((b) => b.text), ['ab', '\n\ncde']);
});

test('pontos de cache por chamada: no máximo 4 (2 no sistema + 1 da chave cache-conversa no nível da chamada; ferramentas sem marca)', () => {
  const p = partes(SALTO, DIA1);
  const sistema = marcados(blocosDoSistemaAnthropic({ ...p, dinamico: p.dynamic })).length;
  const conversaLigada = 1; // `convoCache` (bindTools): `cache_control` no nível da chamada = 1 ponto automático
  const ferramentas = 0;
  assert.equal(sistema, 2);
  assert.ok(sistema + conversaLigada + ferramentas <= 4);

  // nada no grafo marca cache por fora destes dois lugares: o sistema (helper) e o `convoCache` (2 definições: aquecedor e atendimento)
  const grafo = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const codigo = grafo.split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*'));
  const literais = codigo.filter((l) => l.includes('cache_control'));
  assert.equal(literais.length, 2, `só os 2 \`convoCache\` marcam no grafo; achei: ${literais.join(' | ')}`);
  assert.ok(literais.every((l) => l.includes("{ type: 'ephemeral' as const }")), 'e são os de 5 min do nível da chamada');
  assert.equal(codigo.filter((l) => l.includes('sistemaDoAtendimentoAnthropic(')).length, 2, 'atendimento e aquecedor usam o mesmo helper');
  assert.ok(codigo.some((l) => l.includes('sistemaDoAtendimentoAnthropic({ cacheable, corteDaUnidade, dinamico: dynamic })')), 'o aquecedor manda o mesmo desenho de 2 blocos');
});

test('OpenAI/plano B: o sistema vira o MESMO texto de antes (sem linha em branco a mais entre o base e o bloco por unidade)', () => {
  const p = partes(SALTO, DIA1);
  const antes = `${p.cacheable}\n\n${p.dynamic}`;
  const msg = sistemaDoAtendimentoAnthropic({ ...p, dinamico: p.dynamic });
  const [paraOpenAI] = mensagensParaOpenAI([msg]);
  assert.equal(paraOpenAI!.content, antes);
  const [planoB] = mensagensParaPlanoB('openai', [msg, new HumanMessage('oi')]);
  assert.equal(planoB!.content, antes);
  // e a mensagem original segue intacta (com as marcas)
  assert.equal(marcados(msg.content as ReturnType<typeof blocosDoSistemaAnthropic>).length, 2);
});

test('juntarBlocosDoSistema: linha em branco entre os blocos, salvo onde o próximo já a traz', () => {
  assert.equal(juntarBlocosDoSistema(['a', 'b', 'c']), 'a\n\nb\n\nc');
  assert.equal(juntarBlocosDoSistema(['a', '\n\nb', 'c']), 'a\n\nb\n\nc');
  assert.equal(juntarBlocosDoSistema(['a']), 'a');
  assert.equal(juntarBlocosDoSistema([]), '');
});

test('o sistema como string (OpenAI/Google direto) não muda: SystemMessage de texto passa como está', () => {
  const m = new SystemMessage('texto simples');
  assert.equal(mensagensParaOpenAI([m])[0], m);
});
