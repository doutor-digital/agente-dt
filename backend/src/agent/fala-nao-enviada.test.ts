import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

import { semFalaNaoEnviada } from './fala-nao-enviada.js';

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
