import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { corrigirAmanhaQueEHoje } from './amanha-que-e-hoje.js';
import { aplicarGuardrail } from './guardrail.js';

const SP = 'America/Sao_Paulo';
// quinta-feira, 03/12/2026, 10h32 em São Paulo
const QUINTA = new Date('2026-12-03T13:32:00Z');
// quarta-feira, 02/12/2026, 7h29 em São Paulo
const QUARTA_CEDO = new Date('2026-12-02T10:29:00Z');
// quarta-feira, 02/12/2026, 19h43 em São Paulo
const QUARTA_NOITE = new Date('2026-12-02T22:43:00Z');

test('Salto 03/12: "amanhã, quinta-feira" dito na quinta vira "hoje, quinta-feira"', () => {
  const t = 'Por nada, agradecemos o contato, amanhã, quinta-feira, a partir das 8h, nossa equipe dá continuidade ao atendimento da Sra. Eliza.';
  const r = corrigirAmanhaQueEHoje(t, QUINTA, SP);
  assert.equal(r.trocas, 1);
  assert.equal(r.texto, 'Por nada, agradecemos o contato, hoje, quinta-feira, a partir das 8h, nossa equipe dá continuidade ao atendimento da Sra. Eliza.');
});

test('a mesma frase na véspera (quarta à noite) está certa e passa intacta', () => {
  const t = 'Agradeço as informações, Sra. Eliza, nossa equipe vai continuar este atendimento amanhã, quinta-feira, a partir das 8h.';
  assert.deepEqual(corrigirAmanhaQueEHoje(t, QUARTA_NOITE, SP), { texto: t, trocas: 0 });
});

test('Canaã 02/12: consulta "amanhã, quarta-feira, 02/12" dita na quarta às 7h29 vira hoje', () => {
  const t = 'Já está tudo certo, Marta! Sua presença já está confirmada para amanhã, quarta-feira, 02/12 às 08:30 😊 Te espero lá!';
  const r = corrigirAmanhaQueEHoje(t, QUARTA_CEDO, SP);
  assert.equal(r.trocas, 1);
  assert.equal(r.texto, 'Já está tudo certo, Marta! Sua presença já está confirmada para hoje, quarta-feira, 02/12 às 08:30 😊 Te espero lá!');
});

test('parênteses, sem acento e maiúscula no começo da frase', () => {
  assert.equal(corrigirAmanhaQueEHoje('Amanhã (quinta) às 9h te espero.', QUINTA, SP).texto, 'Hoje (quinta) às 9h te espero.');
  assert.equal(corrigirAmanhaQueEHoje('sua sessao de amanha quinta-feira (03/12)', QUINTA, SP).texto, 'sua sessao de hoje quinta-feira (03/12)');
});

test('despedida "até amanhã, quinta" vira "até logo mais", não "até hoje"', () => {
  assert.equal(corrigirAmanhaQueEHoje('Até amanhã, quinta-feira, às 14h!', QUINTA, SP).texto, 'Até logo mais, quinta-feira, às 14h!');
});

test('a data na frase manda: dia da semana de hoje com data que NÃO é hoje não mexe', () => {
  const t = 'Fica para amanhã, quinta-feira, 10/12, às 9h.';
  assert.equal(corrigirAmanhaQueEHoje(t, QUINTA, SP).trocas, 0);
});

test('outro dia da semana (não é hoje) não mexe', () => {
  for (const t of ['Fica para amanhã, sexta-feira, às 9h.', 'amanhã, terça-feira', 'Amanhã às 8h a equipe continua.']) {
    assert.equal(corrigirAmanhaQueEHoje(t, QUINTA, SP).trocas, 0, t);
  }
});

test('o fuso é o da unidade: 00h23 de quinta em São Paulo ainda é quarta em Boa Vista', () => {
  const t = 'nossa especialista atende amanhã, quinta-feira';
  const agora = new Date('2026-11-12T03:23:00Z'); // quinta 00h23 em SP, quarta 23h23 em Boa Vista
  assert.equal(corrigirAmanhaQueEHoje(t, agora, 'America/Boa_Vista').trocas, 0);
  assert.equal(corrigirAmanhaQueEHoje(t, agora, SP).trocas, 1);
});

test('palavra que só contém "amanhã" no meio não casa', () => {
  assert.equal(corrigirAmanhaQueEHoje('Xamanhã quinta', QUINTA, SP).trocas, 0);
});

test('aplicarGuardrail reescreve e marca o motivo', () => {
  const unit = { category: 'saude', businessHoursTimezone: SP, sourceProdutos: null, sourcePapel: null, sourceNegocio: null } as unknown as Unit;
  const g = aplicarGuardrail('Até lá! A equipe continua amanhã, quinta-feira, a partir das 8h.', unit, { agora: QUINTA });
  assert.equal(g.rewritten, true);
  assert.ok(g.triggered.includes('data:amanha_que_e_hoje'), g.triggered.join(','));
  assert.match(g.text, /continua hoje, quinta-feira/);
});
