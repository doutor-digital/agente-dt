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

test('pedido explícito de marcação faz Quente', () => {
  for (const sim of ['Quero marcar', 'como faço pra agendar?', 'Tem horário sexta?', 'tem horário pra mim?', 'Quero uma consulta com esse médico', 'Sim, pode marcar', 'marca pra mim', 'Agendar', 'quero marcar para depois de amanhã'])
    assert.equal(pedeParaMarcar(sim), true, sim);
  assert.equal(avalia([abre, turno('Quero marcar uma consulta')]).quente, true);
});

test('dúvida, recusa, adiamento e o substantivo «agenda» NÃO são pedido', () => {
  for (const nao of [
    'vou verificar minha agenda',
    'preciso ver minha agenda primeiro',
    'não sei se quero marcar ainda',
    'ainda estou pensando se vou marcar',
    'quero saber se precisa agendar',
    'não quero marcar agora',
    'não gostaria de marcar, obrigado',
    'não preciso agendar',
    'depois eu vejo pra marcar',
    'vou pensar e marco',
    'quero marcar, mas preciso ver com meu marido',
    'quanto tempo dura?',
    'vocês atendem plano?',
  ]) {
    assert.equal(pedeParaMarcar(nao), false, nao);
    assert.equal(avalia([abre, turno(nao)]).quente, false, nao);
  }
});

test('depois de uma oferta só o aceite estrito vale: dia, turno ou hora soltos não escolhem', () => {
  const oferta = turno('é na lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?');
  assert.equal(avalia([abre, oferta, turno('pode ser às 15h')]).quente, true);
  for (const nao of ['amanhã te respondo', 'sexta eu te falo', 'te aviso amanhã', 'dói mais de manhã quando acordo', 'faz 2 horas que está doendo', 'desde segunda', 'obrigado, boa noite', 'vou ver com meu marido'])
    assert.equal(avalia([abre, oferta, turno(nao)]).quente, false, nao);
  assert.equal(avalia([abre, turno('lombar', 'Faz tempo que dói?'), turno('sim')]).quente, false);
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

test('conta gêmea -resgate é a mesma clínica: a própria cidade não é outra região', () => {
  for (const [slug, cidade] of [['doutor-hernia-salto-resgate', 'Salto'], ['doutor-hernia-tatui-resgate', 'Tatuí'], ['imperatriz-resgate', 'Imperatriz']] as const) {
    const r = avalia([abre, turno('quero marcar', null, [passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', cidade)])], slug);
    assert.equal(r.quente, true, slug);
  }
});
