import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

import { semFalaNaoEnviada } from './fala-nao-enviada.js';
import { rodarLacoDoModelo } from './laco-do-modelo.js';

const chamada = { name: 'aplicar_tag', id: 't1', args: { tag: 'x' } };

test('texto escrito junto da ferramenta sai da cópia que vai ao modelo; a ferramenta e o original ficam', () => {
  const comTexto = new AIMessage({
    content: [
      { type: 'text', text: 'Oi, Luiz!' },
      { type: 'tool_use', id: 't1', name: 'aplicar_tag', input: { tag: 'x' } },
    ],
    tool_calls: [chamada],
    id: 'm1',
  });
  const [, limpa] = semFalaNaoEnviada([new HumanMessage('oi, me chamo luiz'), comTexto]) as AIMessage[];
  assert.deepEqual(limpa.content, [{ type: 'tool_use', id: 't1', name: 'aplicar_tag', input: { tag: 'x' } }]);
  assert.equal(limpa.tool_calls?.[0]?.id, 't1');
  assert.equal(limpa.id, 'm1');
  assert.match(JSON.stringify(comTexto.content), /Oi, Luiz/);
});

test('conteúdo em texto corrido (OpenAI) com ferramenta vira vazio', () => {
  const [limpa] = semFalaNaoEnviada([new AIMessage({ content: 'Oi, Luiz!', tool_calls: [chamada] })]) as AIMessage[];
  assert.equal(limpa.content, '');
  assert.equal(limpa.tool_calls?.length, 1);
});

test('a resposta que o paciente recebeu, a fala dele e o resultado da ferramenta não mudam', () => {
  const originais: BaseMessage[] = [new HumanMessage('oi'), new AIMessage('Oi, Luiz!'), new ToolMessage({ content: 'OK', tool_call_id: 't1' })];
  semFalaNaoEnviada(originais).forEach((m, i) => assert.equal(m, originais[i]));
});

test('raciocínio depois do texto: a mensagem passa como está', () => {
  const m = new AIMessage({
    content: [
      { type: 'text', text: 'um' },
      { type: 'thinking', thinking: 'x', signature: 's' },
      { type: 'tool_use', id: 't1', name: 'aplicar_tag', input: {} },
    ],
    tool_calls: [chamada],
  });
  assert.equal(semFalaNaoEnviada([m])[0], m);
});

test('a pergunta escrita junto da ferramenta e repetida na resposta final conta UMA vez (senão a IA passava para a equipe cedo demais)', () => {
  const historico: BaseMessage[] = [
    new HumanMessage('dor nas costas'),
    new AIMessage({ content: 'Há quanto tempo dói?', tool_calls: [chamada] }),
    new ToolMessage({ content: 'OK', tool_call_id: 't1' }),
    new AIMessage('Há quanto tempo dói?'),
  ];
  const falasDaIa = semFalaNaoEnviada(historico).filter((m) => m.getType() === 'ai' && String(m.content).includes('Há quanto tempo'));
  assert.equal(falasDaIa.length, 1);
});

test('laço do CRM: a volta depois da ferramenta não relê o texto que o paciente não recebeu', async () => {
  const vistas: string[] = [];
  let n = 0;
  const r = await rodarLacoDoModelo({
    historico: [new HumanMessage('oi, me chamo luiz')],
    tools: [],
    maxVoltas: 3,
    invocar: async (h) => {
      vistas.push(JSON.stringify(h.map((m) => m.content)));
      return n++ === 0 ? new AIMessage({ content: 'Oi, Luiz!', tool_calls: [chamada] }) : new AIMessage('Oi, Luiz! Há quanto tempo dói?');
    },
  });
  assert.doesNotMatch(vistas[1]!, /Oi, Luiz/);
  assert.equal(r.resposta, 'Oi, Luiz! Há quanto tempo dói?');
});
