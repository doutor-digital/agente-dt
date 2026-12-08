import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { semRestoDeMarcacao } from './resto-de-marcacao.js';
import { aplicarGuardrail } from './guardrail.js';

const FALA = 'Aqui não atendemos pelo plano, o atendimento é particular. Me conta: onde dói e há quanto tempo?';

const unidade = (): Unit =>
  ({ id: 'u-1', slug: 'doutor-hernia-teste', name: 'teste', category: 'saude', personaEmojis: [], handoffKeywords: [], sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado.' }) as unknown as Unit;

test('o caso medido: a cauda de argumentos da ferramenta colada no fim da fala sai, a fala fica', () => {
  const sujo = `${FALA}</parameter> <parameter name="afirmaMarcacao">false`;
  const r = semRestoDeMarcacao(sujo);
  assert.equal(r.texto, FALA);
  assert.equal(r.limpou, true);
});

test('variações do mesmo vício: invoke, function_calls, antml:, e abertura colada no começo', () => {
  assert.equal(semRestoDeMarcacao(`${FALA}\n</invoke>\n</function_calls>`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`${FALA}</parameter>\n<parameter name="leadId">123</parameter>`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`${FALA}<parameter name="x">y`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`<parameter name="mensagem">${FALA}</parameter>`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`<invoke name="responder"><parameter name="mensagem">${FALA}</parameter> <parameter name="afirmaMarcacao">false`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`${FALA}</PARAMETER>`).texto, FALA);
});

test('texto limpo volta IGUAL (mesma referência de conteúdo, limpou=false); «<3», emoji e menor-que não são marcação', () => {
  for (const t of [FALA, 'Obrigada pela confiança <3', 'Se a dor for < 3 dias, me conta 😊', 'Parâmetro e invocação são palavras comuns, sem tag.', '[[botoes: Seg 9h | Seg 14h]]']) {
    const r = semRestoDeMarcacao(t);
    assert.equal(r.texto, t);
    assert.equal(r.limpou, false);
  }
  assert.deepEqual(semRestoDeMarcacao(''), { texto: '', limpou: false });
});

test('os botões antes da cauda ficam', () => {
  const r = semRestoDeMarcacao(`Qual horário fica melhor?\n[[botoes: Seg 9h | Seg 14h]]</parameter> <parameter name="afirmaMarcacao">false`);
  assert.equal(r.texto, 'Qual horário fica melhor?\n[[botoes: Seg 9h | Seg 14h]]');
});

test('no guardrail (sempre ligado, sem chave): a cauda sai do texto que vai ao paciente e o rastro registra', () => {
  const r = aplicarGuardrail(`${FALA}</parameter> <parameter name="afirmaMarcacao">false`, unidade());
  assert.equal(r.text, FALA);
  assert.equal(r.rewritten, true);
  assert.ok(r.triggered.includes('resto_de_marcacao'));
  // texto limpo: nada muda
  const limpo = aplicarGuardrail(FALA, unidade());
  assert.equal(limpo.text, FALA);
  assert.equal(limpo.rewritten, false);
  assert.ok(!limpo.triggered.includes('resto_de_marcacao'));
});

test('no guardrail: se só havia marcação (nada para o paciente), o texto NÃO é trocado por frase inventada — quem barra é o detector de vazamento do grafo', () => {
  const so = '<invoke name="agendar_consulta"><parameter name="idClient">1</parameter>';
  const r = aplicarGuardrail(so, unidade());
  assert.equal(r.text, so);
  assert.ok(!r.triggered.includes('resto_de_marcacao'));
});
