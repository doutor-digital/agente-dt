/**
 * Fatos do turno gravados pelas ferramentas (Command) e compatibilidade do estado com thread gravado ANTES dos campos novos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { Annotation, END, MemorySaver, START, StateGraph, messagesStateReducer } from '@langchain/langgraph';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { z } from 'zod';

import { AgentState } from './state.js';
import { TraceRecorder } from './trace-recorder.js';
import { FLOW_VERSION_ATUAL, fatosDoResultado, fatosDoTurnoAtual, gravarFatosDasFerramentas, horariosDoResultado, mesclarFatos } from './fatos-do-turno.js';

const AGENDA = 'Horários CONFIRMADOS com a clínica em quinta-feira, 3 de dezembro (2026-12-03): 08:00, 10:30, 13:30. Ofereça no máximo 3.';

test('horários do resultado de consultar_horarios', () => {
  assert.deepEqual(horariosDoResultado(AGENDA), ['2026-12-03 08:00', '2026-12-03 10:30', '2026-12-03 13:30']);
  assert.deepEqual(horariosDoResultado('Nenhum horário livre.'), []);
});

test('fatos de cada ferramenta: só o que o RESULTADO prova', () => {
  assert.deepEqual(fatosDoResultado('consultar_horarios', AGENDA)?.horariosOferecidos?.length, 3);
  const marcou = fatosDoResultado('agendar_consulta', 'Consulta marcada para quinta às 10:30.', { idSchedule: 77, data: '2026-12-03', hora: '10:30' });
  assert.deepEqual(marcou?.marcouNoCrm, { via: 'agendar_consulta', idSchedule: 77, data: '2026-12-03', hora: '10:30' });
  assert.equal(fatosDoResultado('agendar_consulta', 'Não consegui marcar às 10:30 (ocupado).'), null, 'falha não é fato de marcação');
  assert.equal(fatosDoResultado('agendar_consulta', 'RECUSADO: o cadastro não existe. NÃO diga que marcou.'), null);
  assert.equal(fatosDoResultado('remarcar_consulta', 'Remarcada de quarta para quinta às 15:00.')?.marcouNoCrm?.hora, '15:00', 'a hora do remarcar vem do texto');
  assert.deepEqual(fatosDoResultado('gerar_sinal_pix', 'Pix do sinal de R$ 50 gerado (copia e cola). O sistema manda…')?.sinalGerado, { valorReais: 50 });
  assert.equal(fatosDoResultado('gerar_sinal_pix', 'NÃO consegui gerar o pagamento do sinal agora.'), null);
  assert.equal(fatosDoResultado('buscar_paciente', 'achei'), null);
});

test('mesclar: mesmo turno junta (horários sem repetir); outro turno substitui', () => {
  const a = mesclarFatos(null, { traceId: 't1', horariosOferecidos: ['2026-12-03 08:00'] });
  const b = mesclarFatos(a, { traceId: 't1', horariosOferecidos: ['2026-12-03 08:00', '2026-12-04 09:00'], marcouNoCrm: { via: 'agendar_consulta', idSchedule: 1, data: null, hora: null } });
  assert.deepEqual(b?.horariosOferecidos, ['2026-12-03 08:00', '2026-12-04 09:00']);
  assert.ok(b?.marcouNoCrm);
  const c = mesclarFatos(b, { traceId: 't2', sinalGerado: { valorReais: 50 } });
  assert.equal(c?.marcouNoCrm, undefined, 'fato de outro turno não vale');
  assert.equal(fatosDoTurnoAtual(c, 't1'), null);
  assert.ok(fatosDoTurnoAtual(c, 't2'));
});

function ferramenta(nome: string, resposta: string) {
  return new DynamicStructuredTool({ name: nome, description: 't', schema: z.object({ data: z.string().optional() }), func: async () => resposta });
}

test('ToolNode: a ferramenta devolve Command e o estado ganha os fatos + a ToolMessage; chamada direta continua string', async () => {
  const recorder = new TraceRecorder('trace-1', null);
  const tools = gravarFatosDasFerramentas([ferramenta('consultar_horarios', AGENDA), ferramenta('buscar_paciente', 'achei')], recorder);
  let passou = 0;
  const g = new StateGraph(AgentState)
    .addNode('agent', async () => {
      passou++;
      return passou === 1
        ? { messages: [new AIMessage({ content: '', tool_calls: [{ id: 'c1', name: 'consultar_horarios', args: { data: '2026-12-03' } }, { id: 'c2', name: 'buscar_paciente', args: {} }] })] }
        : { messages: [new AIMessage('Tenho 08:00 e 10:30. Qual prefere?')], decision: 'Tenho 08:00 e 10:30. Qual prefere?' };
    })
    .addNode('tools', new ToolNode(tools))
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', (s) => ((s.messages.at(-1) as AIMessage).tool_calls?.length ? 'tools' : END), { tools: 'tools', [END]: END })
    .addEdge('tools', 'agent')
    .compile({ checkpointer: new MemorySaver() });
  const r = await g.invoke({ leadId: 1, traceId: 'trace-1', messages: [new HumanMessage('oi')] }, { configurable: { thread_id: 'a' } });
  assert.deepEqual(r.fatosDoTurno?.horariosOferecidos, ['2026-12-03 08:00', '2026-12-03 10:30', '2026-12-03 13:30']);
  assert.equal(r.flowVersion, FLOW_VERSION_ATUAL);
  // PR 4: a consulta de horários deixa o CARIMBO (quando + o que devolveu) num canal que sobrevive ao turno: é por ele que a lista envelhece
  assert.deepEqual(r.consultaDeHorarios?.horarios, ['2026-12-03 08:00', '2026-12-03 10:30', '2026-12-03 13:30']);
  assert.ok(Math.abs(Date.now() - Date.parse(r.consultaDeHorarios!.em)) < 60_000, 'o carimbo é o instante da consulta');
  const tool = r.messages.filter((m) => m.getType() === 'tool');
  assert.equal(tool.length, 2, 'as duas ToolMessages entraram (a do Command e a da ferramenta comum)');
  assert.ok(tool.some((m) => String(m.content).startsWith('Horários CONFIRMADOS')));
  // chamada direta (reconsulta de agenda pelo código): a string de sempre
  const direto = await tools[0].invoke({ data: '2026-12-03' });
  assert.equal(direto, AGENDA);
});

test('COMPATIBILIDADE: thread gravado com o estado ANTIGO (sem fatosDoTurno/flowVersion) continua no estado novo', async () => {
  const Antigo = Annotation.Root({
    messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
    leadId: Annotation<number>({ reducer: (_p, n) => n, default: () => 0 }),
    leadSnapshot: Annotation<Record<string, unknown> | null>({ reducer: (_p, n) => n, default: () => null }),
    decision: Annotation<string | null>({ reducer: (_p, n) => n, default: () => null }),
    traceId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  });
  const saver = new MemorySaver();
  const velho = new StateGraph(Antigo)
    .addNode('agent', async () => ({ decision: 'antiga', messages: [new AIMessage('antiga')] }))
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: saver });
  await velho.invoke({ leadId: 7, traceId: 'x1', messages: [new HumanMessage('oi')] }, { configurable: { thread_id: 'velho' } });

  const novo = new StateGraph(AgentState)
    .addNode('agent', async (s) => ({ decision: 'nova', messages: [new AIMessage('nova')], fatosDoTurno: { traceId: s.traceId, horariosOferecidos: ['2026-12-03 08:00'] }, flowVersion: FLOW_VERSION_ATUAL }))
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: saver });
  const antes = await novo.getState({ configurable: { thread_id: 'velho' } });
  assert.equal(antes.values.fatosDoTurno, null, 'campo ausente no checkpoint antigo = default null');
  assert.equal(antes.values.flowVersion, 0, 'thread antigo = flowVersion 0');
  const r = await novo.invoke({ leadId: 7, traceId: 'x2', messages: [new HumanMessage('de novo')] }, { configurable: { thread_id: 'velho' } });
  assert.equal(r.messages.length, 4);
  assert.equal(r.flowVersion, FLOW_VERSION_ATUAL, 'o thread entrou no fluxo novo e fica marcado');
});
