/**
 * «É sempre a saudação em primeiro» (Dra. Luana, Salto+Tatuí, cobrado 2× em 08/12).
 *
 * Dois caminhos provados em produção que fazem a 1ª resposta da Sofia saber sem saudação.
 *
 * CAMINHO A — mensagens agrupadas (debounce): `isFirstTurn` em graph.ts exigia EXATAMENTE uma
 * mensagem humana (`humanCount === 1 && aiCount === 0`). Quando o paciente manda duas mensagens
 * antes de qualquer resposta — muito comum, o debounce as agrupa num turno só — `humanCount`
 * vira 2 e o turno deixa de ser tratado como "primeira mensagem", perdendo o bloco
 * `renderFirstTurnBoost` (prompt-composer.ts) que obriga saudação + apresentação. A resposta sai
 * com cara de continuação de uma conversa que nunca começou.
 *
 * Caso real, conversa cmxe0gm510d1buu012wvd0y04 (+5515997459586, Salto): 22:18 paciente "Qual é
 * o custo da consulta particular?", 22:19 paciente "Boa noite", 22:19 Sofia "Fico no aguardo,
 * viu: me conta onde é a sua dor..." — sem saudação. Só 3 mensagens na conversa inteira.
 *
 * O que importa para "é a primeira resposta" é a IA nunca ter falado ainda (`aiCount === 0`),
 * não quantas vezes o paciente falou antes dela.
 *
 * CAMINHO B — "só um cumprimento" atropelando o primeiro turno: ver o comentário antes do teste
 * (c), mais abaixo. Caso real, conversa cmxevm5e300srpo01mrrclvp5 (+5511914556711, Salto, 08/12
 * 15:50 UTC).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import { END, START, StateGraph, MessagesAnnotation } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

import { isFirstTurnDaConversa } from './graph.js';
import { composeSystemPrompt, composeSystemPromptParts, type ComposeInput } from './prompt-composer.js';

import type { Unit } from '@prisma/client';

const h = (t: string) => new HumanMessage(t);
const a = (t: string) => new AIMessage(t);
const s = (t: string) => new SystemMessage(t);

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-salto', slug: 'doutor-hernia-salto', name: 'Doutor Hérnia Salto', category: 'saude',
    systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [],
    pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', sourceProdutos: null,
    llmProvider: 'anthropic', anthropicApiKey: 'chave-de-teste',
    ...over,
  } as unknown as Unit;
}

test('duas mensagens do paciente antes de qualquer resposta ainda é a PRIMEIRA resposta da IA', () => {
  // caso real: "Qual é o custo..." e "Boa noite" chegaram as duas antes da Sofia responder
  const msgs: BaseMessage[] = [h('Qual é o custo da consulta particular?'), h('Boa noite')];
  assert.equal(isFirstTurnDaConversa(msgs), true);
});

test('uma única mensagem do paciente (caso comum) continua sendo a primeira resposta', () => {
  assert.equal(isFirstTurnDaConversa([h('Oi, quero agendar uma consulta')]), true);
});

test('depois que a IA já respondeu uma vez, não é mais a primeira resposta — mesmo com várias falas acumuladas depois', () => {
  const msgs: BaseMessage[] = [h('oi'), a('Olá! Sou a Sofia...'), h('quanto custa?'), h('e local?')];
  assert.equal(isFirstTurnDaConversa(msgs), false);
});

test('sem nenhuma mensagem humana ainda, não é turno de resposta nenhum', () => {
  assert.equal(isFirstTurnDaConversa([]), false);
  assert.equal(isFirstTurnDaConversa([s('nota interna')]), false);
});

test('mensagens de sistema não contam para o cálculo (a chamada já manda sem elas, mas a função é defensiva)', () => {
  const msgs: BaseMessage[] = [s('nota'), h('msg 1'), h('msg 2'), s('outra nota')];
  assert.equal(isFirstTurnDaConversa(msgs), true);
});

test('(a) com o isFirstTurn corrigido, o bloco "PRIMEIRA MENSAGEM DA CONVERSA" entra no prompt mesmo com 2 falas acumuladas', () => {
  const msgs: BaseMessage[] = [h('Qual é o custo da consulta particular?'), h('Boa noite')];
  const isFirstTurn = isFirstTurnDaConversa(msgs);
  const entrada: ComposeInput = { unit: unidade(), agentConfigPrompt: 'Manual da unidade.', isFirstTurn, telefone: null };
  const prompt = composeSystemPrompt(entrada);
  assert.match(prompt, /PRIMEIRA MENSAGEM DA CONVERSA/);
});

test('(b) depois que a IA já respondeu, o bloco de primeira mensagem não entra mais no prompt', () => {
  const msgs: BaseMessage[] = [h('oi'), a('Olá! Sou a Sofia, da clínica...'), h('quanto custa?')];
  const isFirstTurn = isFirstTurnDaConversa(msgs);
  const entrada: ComposeInput = { unit: unidade(), agentConfigPrompt: 'Manual da unidade.', isFirstTurn, telefone: null };
  const prompt = composeSystemPrompt(entrada);
  assert.doesNotMatch(prompt, /PRIMEIRA MENSAGEM DA CONVERSA/);
});

/**
 * CAMINHO B — "só um cumprimento" atropelando o primeiro turno.
 *
 * Causa: `renderSoCumprimento` emitia o bloco `<so_um_cumprimento>` ("responda o cumprimento,
 * diga que está à disposição e PARE... duas linhas no máximo") sempre que a fala do turno é só
 * um cumprimento — INCLUSIVE no primeiro turno, junto com `<primeiro_turno>` no mesmo `dynamic`.
 *
 * Caso real, conversa cmxevm5e300srpo01mrrclvp5 (+5511914556711, Patrícia S. Fabricio, Salto,
 * 08/12 15:50 UTC): paciente mandou só "Boa tarde" como PRIMEIRA mensagem da conversa (isFirstTurn
 * = true) e a Sofia respondeu "Boa tarde! Estou à disposição por aqui, como posso te ajudar?" —
 * sem apresentação da clínica, porque o modelo seguiu `<so_um_cumprimento>` em vez de
 * `<primeiro_turno>`.
 *
 * O conserto: no primeiro turno, `<so_um_cumprimento>` nunca entra — quem manda ali é
 * `<primeiro_turno>`. Fora do primeiro turno, nada muda (é o comportamento de sempre, válido
 * para a rede toda, Anthropic é o único provedor que monta os dois blocos juntos).
 */
test('(c) CAMINHO B: "Boa tarde" como PRIMEIRA mensagem da conversa não entra em so_um_cumprimento — primeiro_turno manda', () => {
  // caso real: Patrícia, Salto, 08/12 — só "Boa tarde", nenhuma resposta da IA ainda
  const isFirstTurn = isFirstTurnDaConversa([h('Boa tarde')]);
  assert.equal(isFirstTurn, true);
  const entrada: ComposeInput = {
    unit: unidade(),
    agentConfigPrompt: 'Manual da unidade.',
    isFirstTurn,
    userMessage: 'Boa tarde',
    telefone: null,
  };
  const { dynamic } = composeSystemPromptParts(entrada);
  assert.match(dynamic, /<primeiro_turno>/, 'o primeiro turno tem que entrar');
  assert.doesNotMatch(dynamic, /<so_um_cumprimento>/, 'o cumprimento solto NUNCA pode atropelar o primeiro turno');
});

test('(d) CAMINHO B, fora do primeiro turno: "Boa tarde" sozinho continua emitindo so_um_cumprimento (comportamento de sempre)', () => {
  // mesma fala, mas a IA já respondeu antes — conversa em andamento, não é a primeira mensagem
  const msgs: BaseMessage[] = [h('oi'), a('Olá! Sou a Sofia, da clínica...'), h('Boa tarde')];
  const isFirstTurn = isFirstTurnDaConversa(msgs);
  assert.equal(isFirstTurn, false);
  const entrada: ComposeInput = {
    unit: unidade(),
    agentConfigPrompt: 'Manual da unidade.',
    isFirstTurn,
    userMessage: 'Boa tarde',
    telefone: null,
  };
  const { dynamic } = composeSystemPromptParts(entrada);
  assert.doesNotMatch(dynamic, /<primeiro_turno>/);
  assert.match(dynamic, /<so_um_cumprimento>/, 'fora do primeiro turno o bloco continua existindo — não é para sumir da rede toda');
});

test('(e) CAMINHO B: no primeiro turno, uma fala com ASSUNTO (não só cumprimento) nunca emitia so_um_cumprimento mesmo antes do fix — garante que o teste (c) testa o caso certo', () => {
  const isFirstTurn = isFirstTurnDaConversa([h('Qual é o custo da consulta particular?')]);
  const entrada: ComposeInput = {
    unit: unidade(),
    agentConfigPrompt: 'Manual da unidade.',
    isFirstTurn,
    userMessage: 'Qual é o custo da consulta particular?',
    telefone: null,
  };
  const { dynamic } = composeSystemPromptParts(entrada);
  assert.doesNotMatch(dynamic, /<so_um_cumprimento>/);
  assert.match(dynamic, /<primeiro_turno>/);
});

/**
 * CAMINHO C — achado do `/code-review high` deste PR, ANTES de abrir o PR (confirmado, não especulativo):
 * `isFirstTurn` não pode ser recalculado a cada passagem do nó do agente, porque o grafo roda o MESMO nó de
 * novo depois de cada ferramenta (`.addEdge('tools', 'agent')` em graph.ts) — e a 1ª passagem do turno, ao
 * decidir chamar uma ferramenta antes de responder (ex.: "Tem vaga pra amanhã às 14h?" consulta a agenda
 * primeiro), empilha no estado uma AIMessage SEM texto para o paciente. Recalcular `aiCount` nessa hora
 * reabriria o CAMINHO A — a resposta que o paciente de fato lê (a da 2ª passagem, depois da ferramenta)
 * perderia a saudação, porque `aiCount` já não seria mais 0.
 *
 * O conserto de graph.ts: `isFirstTurn` é calculado UMA VEZ, na 1ª passagem do turno, e fica fixo
 * (`isFirstTurnCalculado`, igual ao `agoraDoTurno` já fixado por motivo parecido) — não se recalcula nas
 * voltas seguintes do mesmo turno.
 *
 * Os dois testes abaixo montam um grafo mínimo (agente → ferramenta → agente), nos mesmos moldes de
 * `reserva-sem-marcar-grafo.test.ts`, e comparam o jeito ERRADO (recalcula a cada passagem) com o jeito
 * FIXADO (como está em graph.ts) — usando a função real `isFirstTurnDaConversa` e o `composeSystemPromptParts`
 * real para provar que o bloco `<primeiro_turno>` sobrevive à volta da ferramenta.
 */
function montarGrafoDeTeste(fixarIsFirstTurn: boolean) {
  const promptsMontados: string[] = [];
  let isFirstTurnCalculado: boolean | null = null;
  const consultarAgenda = new DynamicStructuredTool({
    name: 'consultar_agenda',
    description: 'teste: devolve um horário livre',
    schema: z.object({}),
    func: async () => 'Tem vaga amanhã às 14h.',
  });
  const agente = async (state: typeof MessagesAnnotation.State) => {
    const nonSystemMessages = state.messages.filter((m) => m.getType() !== 'system');
    // o jeito ERRADO recalcula aqui todo turno; o jeito FIXADO (graph.ts de verdade) calcula uma vez só
    if (!fixarIsFirstTurn || isFirstTurnCalculado === null) isFirstTurnCalculado = isFirstTurnDaConversa(nonSystemMessages);
    const isFirstTurn = isFirstTurnCalculado;
    const ultima = state.messages[state.messages.length - 1];
    if (ultima.getType() === 'tool') {
      // 2ª passagem, depois da ferramenta: monta o prompt de verdade (composeSystemPromptParts real) com o isFirstTurn desta passagem
      const { dynamic } = composeSystemPromptParts({
        unit: unidade(),
        agentConfigPrompt: 'Manual da unidade.',
        isFirstTurn,
        userMessage: 'Tem vaga pra amanhã às 14h?',
        telefone: null,
      });
      promptsMontados.push(dynamic);
      return { messages: [new AIMessage(dynamic.includes('<primeiro_turno>') ? 'Boa tarde! Sou a Sofia, da clínica...' : 'Tem vaga amanhã às 14h, confirma?')] };
    }
    // 1ª passagem: decide chamar a ferramenta ANTES de responder ao paciente (empilha AIMessage sem texto)
    return { messages: [new AIMessage({ content: '', tool_calls: [{ id: 't1', name: 'consultar_agenda', args: {} }] })] };
  };
  const continuar = (state: typeof MessagesAnnotation.State) => {
    const last = state.messages[state.messages.length - 1] as AIMessage;
    return Array.isArray(last.tool_calls) && last.tool_calls.length > 0 ? 'tools' : END;
  };
  const grafo = new StateGraph(MessagesAnnotation)
    .addNode('agent', agente)
    .addNode('tools', new ToolNode([consultarAgenda]))
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', continuar, { tools: 'tools', [END]: END })
    .addEdge('tools', 'agent')
    .compile();
  return { grafo, promptsMontados };
}

test('(f) CAMINHO C, sem o fix: recalcular isFirstTurn a cada volta do agente faz o 1º turno com ferramenta perder a saudação', async () => {
  const { grafo, promptsMontados } = montarGrafoDeTeste(false);
  const fim = await grafo.invoke({ messages: [new HumanMessage('Tem vaga pra amanhã às 14h?')] });
  assert.equal(promptsMontados.length, 1);
  assert.doesNotMatch(promptsMontados[0], /<primeiro_turno>/, 'sem fixar, a AIMessage de tool-call da 1ª passagem já conta como "a IA respondeu" e isFirstTurn vira false');
  const textoFinal = String(fim.messages[fim.messages.length - 1].content);
  assert.doesNotMatch(textoFinal, /Boa tarde! Sou a Sofia/, 'a resposta que o paciente lê sai sem saudação — o bug que o CAMINHO C descreve');
});

test('(g) CAMINHO C, com o fix (como está em graph.ts): isFirstTurn fixado na 1ª passagem sobrevive à volta da ferramenta e a saudação chega', async () => {
  const { grafo, promptsMontados } = montarGrafoDeTeste(true);
  const fim = await grafo.invoke({ messages: [new HumanMessage('Tem vaga pra amanhã às 14h?')] });
  assert.equal(promptsMontados.length, 1);
  assert.match(promptsMontados[0], /<primeiro_turno>/, 'fixado, isFirstTurn continua true na 2ª passagem (depois da ferramenta)');
  const textoFinal = String(fim.messages[fim.messages.length - 1].content);
  assert.match(textoFinal, /Boa tarde! Sou a Sofia/, 'a resposta que o paciente lê, depois da ferramenta, ainda traz a saudação + apresentação');
});

// O fio: se alguém tirar o `isFirstTurnCalculado` de graph.ts (ou parar de checar `=== null` antes de calcular),
// os testes (f)/(g) acima não detectam sozinhos — eles montam um grafo PARALELO, não o real. Este teste lê o
// código-fonte, igual ao "fio" de hora-no-turno.test.ts, para travar que o padrão de fixação continua no arquivo de verdade.
const fonte = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('(h) o fio: graph.ts fixa isFirstTurn fora do agentNode e só calcula de novo se ainda for null', () => {
  const grafo = fonte('./graph.ts');
  assert.match(grafo, /let isFirstTurnCalculado: boolean \| null = null;\n\n {2}const agentNode/, 'fixado fora do nó, igual ao agoraDoTurno — o nó roda de novo a cada volta de ferramenta');
  assert.match(
    grafo,
    /if \(isFirstTurnCalculado === null\) isFirstTurnCalculado = isFirstTurnDaConversa\(nonSystemMessages\);\n {4}const isFirstTurn = isFirstTurnCalculado;/,
    'só calcula na 1ª passagem; nas voltas seguintes do mesmo turno usa o valor já fixado',
  );
});
