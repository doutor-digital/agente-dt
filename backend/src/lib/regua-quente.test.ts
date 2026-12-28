import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarQuente, pedeParaMarcar, type PassoDaRegua, type TurnoDaRegua } from './regua-quente.js';

const ANUNCIO = 'Olá, tenho dor na coluna e quero agendar uma avaliação particular!';
const turno = (fala: string, resposta: string | null = null, passos: PassoDaRegua[] = []): TurnoDaRegua => ({
  falas: fala ? [fala] : [],
  resposta,
  passos,
  quando: '2026-12-28T10:00',
});
const abre = turno(ANUNCIO, 'Olá! Em qual parte da coluna o senhor sente a dor?');
const avalia = (turnos: TurnoDaRegua[], slug = 'doutor-hernia-salto') => avaliarQuente(slug, turnos);
const passo = (title: string, valor?: string, kind = 'TOOL_RESULT'): PassoDaRegua => ({ kind, title, valor });

test('o texto pronto do anúncio não faz Quente (o caso do Sonnet 5.5 em Salto)', () => {
  assert.equal(avalia([turno(ANUNCIO)]).quente, false);
  assert.equal(avalia([abre, turno(ANUNCIO)]).quente, false);
});

test('contar a dor, sem pedir nada, é Morno', () => {
  assert.equal(avalia([abre, turno('Dói a lombar há 2 anos e desce pra perna')]).quente, false);
});

test('a Sofia consultar horários por conta própria não prova nada', () => {
  assert.equal(avalia([abre, turno('lombar', 'Entendi.', [passo('consultar_horarios 2026-12-29: 3 confirmado(s)')])]).quente, false);
});

test('pedir para marcar faz Quente; recusar ou adiar não', () => {
  for (const sim of ['Quero marcar', 'como faço pra agendar?', 'Tem horário sexta?', 'Quero uma consulta com esse médico', 'qual os horários disponíveis'])
    assert.equal(pedeParaMarcar(sim), true, sim);
  for (const nao of ['não quero marcar agora', 'depois eu vejo pra marcar', 'vou pensar e marco', 'quanto tempo dura?', 'vocês atendem plano?'])
    assert.equal(pedeParaMarcar(nao), false, nao);
  assert.equal(avalia([abre, turno('Quero marcar uma consulta')]).quente, true);
});

test('escolher entre os horários oferecidos faz Quente; «sim» a outra pergunta não', () => {
  const oferta = turno('é na lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?');
  assert.equal(avalia([abre, oferta, turno('pode ser às 15h')]).quente, true);
  assert.equal(avalia([abre, oferta, turno('quinta de manhã')]).quente, true);
  assert.equal(avalia([abre, oferta, turno('vou ver com meu marido')]).quente, false);
  assert.equal(avalia([abre, turno('lombar', 'Faz tempo que dói?'), turno('sim')]).quente, false);
});

test('cumprimento e rotina depois da oferta não são escolha; «depois de amanhã» não é adiar; recusa educada não é pedido', () => {
  const oferta = turno('lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?');
  for (const nao of ['obrigado, boa noite', 'trabalho de segunda a sexta']) assert.equal(avalia([abre, oferta, turno(nao)]).quente, false, nao);
  assert.equal(avalia([abre, oferta, turno('pode ser depois das 14h')]).quente, true);
  assert.equal(pedeParaMarcar('quero marcar para depois de amanhã'), true);
  for (const nao of ['não gostaria de marcar, obrigado', 'não preciso agendar']) assert.equal(pedeParaMarcar(nao), false, nao);
});

test('valor depois da dor faz Quente; valor sem contar a dor não', () => {
  assert.equal(avalia([abre, turno('Qual o valor da consulta?')]).quente, false);
  assert.equal(avalia([abre, turno('Dói a lombar', 'Entendi.'), turno('Qual o valor da consulta?')]).quente, true);
});

test('marcação feita é Quente mesmo com fala nenhuma', () => {
  assert.equal(avalia([turno(ANUNCIO, null, [passo('Consulta marcada: 29/12 09:00')])]).quente, true);
});

test('outra região veta; cidade vizinha sem clínica não', () => {
  const pede = (p: PassoDaRegua) => avalia([abre, turno('quero marcar', null, [p])]);
  assert.equal(pede(passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', 'Indaiatuba')).quente, true);
  assert.equal(pede(passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', 'Moro em Marabá')).quente, false);
  assert.equal(pede(passo('Decisão: registra_motivo_perda(leadId=1) → "⊘"', 'Outra cidade')).quente, false);
});
