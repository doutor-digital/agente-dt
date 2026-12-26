// Marcador de NOME fora do roteiro de conversa (bateria 26/12, Imperatriz): «{nome não sei ainda}» saía como recusa inteira das lacunas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { semMarcadorDeNome } from './sem-marcador-do-roteiro.js';

const u = {
  id: 'u-doutor-hernia-imperatriz',
  slug: 'doutor-hernia-imperatriz',
  name: 'Imperatriz',
  category: null,
  personaEmojis: [],
  handoffKeywords: [],
  collectNameEnabled: true,
  spineEnabled: true,
  sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 com sinal.',
} as unknown as Unit;

test('marcador só de nome sai com a vírgula; o resto da fala fica', () => {
  assert.equal(
    semMarcadorDeNome('Entendo, {nome não sei ainda}... um ano com dor na lombar não é pouco tempo, viu 💙'),
    'Entendo... um ano com dor na lombar não é pouco tempo, viu 💙',
  );
  assert.equal(semMarcadorDeNome('Há quanto tempo, {nome}? Atrapalha o sono?'), 'Há quanto tempo? Atrapalha o sono?');
  assert.equal(semMarcadorDeNome('Oi, {Fulano}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(semMarcadorDeNome('Certo, {nome desconhecido}, vou ver a agenda.'), 'Certo, vou ver a agenda.');
});

test('sem marcador, ou com marcador de outro dado, não mexe (devolve null e as lacunas cuidam)', () => {
  assert.equal(semMarcadorDeNome('Tenho terça às 9h ou quarta às 15h. Qual fica melhor?'), null);
  assert.equal(semMarcadorDeNome('Tenho {horário 1} ou {horário 2}, {nome}.'), null);
  assert.equal(semMarcadorDeNome('Aqui é a {nome da clínica}.'), null);
  assert.equal(semMarcadorDeNome('O valor é {preço}.'), null);
  // sem a palavra «nome», a falta pode ser do preço ou do endereço: não é marcador de nome (sênior #906)
  assert.equal(semMarcadorDeNome('O valor da consulta é {não sei}.'), null);
  assert.equal(semMarcadorDeNome('O endereço é {desconhecido}, te confirmo já.'), null);
  assert.equal(semMarcadorDeNome('O preço é {não informado}.'), null);
});

test('guardrail fora do roteiro: a fala com {nome não sei ainda} não vira «prefiro não te passar»', () => {
  const r = aplicarGuardrail('Entendo, {nome não sei ainda}... um ano com dor na lombar não é pouco tempo, viu 💙 Isso tem atrapalhado seu sono?', u);
  assert.equal(r.text, 'Entendo... um ano com dor na lombar não é pouco tempo, viu 💙 Isso tem atrapalhado seu sono?');
  assert.ok(r.triggered.includes('marcador_de_nome'));
  assert.ok(!r.triggered.some((t) => t.startsWith('lacuna:')));
  // marcador de outro dado continua recusado como antes
  const h = aplicarGuardrail('Tenho {horário 1} ou {horário 2}. Qual fica melhor?', u);
  assert.ok(h.triggered.some((t) => t.startsWith('lacuna')), JSON.stringify(h.triggered));
  // fala normal: byte a byte
  assert.equal(aplicarGuardrail('Tenho terça às 9h ou quarta às 15h. Qual fica melhor?', u).text, 'Tenho terça às 9h ou quarta às 15h. Qual fica melhor?');
});
