import { test } from 'node:test';
import assert from 'node:assert/strict';
import { semRestoDeMarcacao } from './resto-de-marcacao.js';

const FALA = 'Aqui não atendemos pelo plano, o atendimento é particular. Me conta: onde dói e há quanto tempo?';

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

test('texto que COMEÇA com tag de fechamento (ou de abertura) é limpo, e a fala legítima depois de uma tag no MEIO fica', () => {
  assert.equal(semRestoDeMarcacao(`</parameter>\n${FALA}`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`</invoke></function_calls> ${FALA}`).texto, FALA);
  assert.equal(semRestoDeMarcacao(`</parameter> <parameter name="mensagem">${FALA}</parameter></invoke>`).texto, FALA);
  // a tag no meio: nada da fala depois dela é cortado
  const meio = semRestoDeMarcacao('Oi! Temos horário amanhã.</parameter>\n<parameter name="mensagem">Às 10h ou 16h?');
  assert.equal(meio.texto, 'Oi! Temos horário amanhã.\nÀs 10h ou 16h?');
  assert.equal(meio.limpou, true);
  // argumento que não é a fala sai INTEIRO, e o que vem depois dele (outra fala) fica
  assert.equal(semRestoDeMarcacao(`${FALA}<parameter name="afirmaMarcacao">false</parameter> Qualquer dúvida, me chama.`).texto, `${FALA} Qualquer dúvida, me chama.`);
});

test('não mexe no que não é resto de fala: «< que», «parameter» como palavra, «<3», e a chamada INTEIRA de outra ferramenta (fica para o detector de vazamento)', () => {
  for (const t of [
    'Pode chegar 10 min antes, < que isso é arriscado.',
    'O parameter da coluna é avaliado na consulta.',
    'Até amanhã <3',
    '<invoke name="marcar_consulta"><parameter name="data">2026-12-09</parameter></invoke>',
    '<invoke name="agendar_consulta"><parameter name="idClient">1</parameter>',
  ]) {
    assert.deepEqual(semRestoDeMarcacao(t), { texto: t, limpou: false }, t);
  }
});

test('só marcação da própria resposta (sem fala) vira vazio: quem chama (o grafo) NÃO troca o texto nesse caso', () => {
  const so = '<invoke name="responder"><parameter name="mensagem"></parameter></invoke>';
  assert.equal(semRestoDeMarcacao(so).texto, '');
});

test('o argumento sem fecha-tag sai (o booleano ou o parágrafo), e a fala em OUTRO parágrafo fica', () => {
  assert.equal(semRestoDeMarcacao(`${FALA} <parameter name="afirmaMarcacao">false Qual horário prefere, 10h ou 16h?`).texto, `${FALA} Qual horário prefere, 10h ou 16h?`);
  assert.equal(semRestoDeMarcacao(`${FALA}<parameter name="x">dado interno\n\nQual seu nome completo?`).texto, `${FALA} Qual seu nome completo?`);
  assert.equal(semRestoDeMarcacao(`${FALA}<parameter name="x">dado interno\n[[botoes: Seg 9h | Seg 14h]]`).texto, `${FALA}\n[[botoes: Seg 9h | Seg 14h]]`);
});

test('uma tag que nunca fecha com «>» não engole a fala inteira que vem depois', () => {
  const longo = `Sua consulta é na sexta. <parameter name="x" ${'a'.repeat(300)}`;
  const r = semRestoDeMarcacao(longo);
  assert.match(r.texto, /^Sua consulta é na sexta\./);
});
