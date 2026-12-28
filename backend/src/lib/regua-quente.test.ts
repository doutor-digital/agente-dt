import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarQuente, type PassoDaRegua, type TurnoDaRegua } from './regua-quente.js';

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

test('não há prova por fala livre: pedido escrito e valor depois da dor ficam Morno', () => {
  const preco = turno('Qual o valor da consulta?');
  for (const fala of [
    'não tenho dor',
    'to sem dor',
    'a dor já passou',
    'é pra minha mãe',
    'só quero saber',
    'vocês tratam hérnia?',
    'Dói a lombar há 2 anos',
  ])
    assert.equal(avalia([abre, turno(fala, 'Entendi.'), preco]).quente, false, fala);
  for (const depois of ['to só pesquisando', 'vou ver com meu marido', 'não vou marcar agora'])
    assert.equal(avalia([abre, turno('dói a lombar', 'Entendi.'), { ...preco, falas: [...preco.falas, depois] }]).quente, false, depois);
  for (const pede of ['Quero marcar uma consulta', 'não sei se quero marcar ainda', 'quero marcar, mas não agora', 'vou verificar minha agenda'])
    assert.equal(avalia([abre, turno(pede)]).quente, false, pede);
});

test('depois de uma oferta só o aceite estrito vale: dia, turno ou hora soltos não escolhem', () => {
  const oferta = turno('é na lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?');
  assert.equal(avalia([abre, oferta, turno('pode ser às 15h')]).quente, true);
  for (const nao of ['amanhã te respondo', 'sexta eu te falo', 'te aviso amanhã', 'dói mais de manhã quando acordo', 'faz 2 horas que está doendo', 'desde segunda', 'obrigado, boa noite', 'vou ver com meu marido'])
    assert.equal(avalia([abre, oferta, turno(nao)]).quente, false, nao);
  assert.equal(avalia([abre, turno('lombar', 'Faz tempo que dói?'), turno('sim')]).quente, false);
  const botoes = turno('lombar', 'Posso te explicar antes de agendar?\n[[botoes: Sim | Agora não]]');
  assert.equal(avalia([abre, botoes, turno('sim')]).quente, false);
  const uma = turno('lombar', 'Tenho amanhã às 9h. Posso reservar pra você?');
  assert.equal(avalia([abre, uma, turno('pode sim')]).quente, true);
  assert.equal(avalia([abre, uma, turno('ok, obrigada')]).quente, false);
});

test('marcação feita é Quente mesmo com fala nenhuma', () => {
  assert.equal(avalia([turno(ANUNCIO, null, [passo('Consulta marcada: 29/12 09:00')])]).quente, true);
});

const OFERTA = turno('lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?');

test('outra região veta; cidade vizinha sem clínica não', () => {
  const pede = (p: PassoDaRegua) => avalia([abre, OFERTA, turno('pode ser às 15h', null, [p])]);
  assert.equal(pede(passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', 'Indaiatuba')).quente, true);
  assert.equal(pede(passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', 'Moro em Marabá')).quente, false);
  assert.equal(pede(passo('Decisão: registra_motivo_perda(leadId=1) → "⊘"', 'Outra cidade')).quente, false);
});

test('conta gêmea -resgate é a mesma clínica: a própria cidade não é outra região', () => {
  for (const [slug, cidade] of [['doutor-hernia-salto-resgate', 'Salto'], ['doutor-hernia-tatui-resgate', 'Tatuí'], ['imperatriz-resgate', 'Imperatriz']] as const) {
    const r = avalia([abre, OFERTA, turno('pode ser às 15h', null, [passo('Decisão: registra_cidade(leadId=1) → "⌂ Cidade"', cidade)])], slug);
    assert.equal(r.quente, true, slug);
  }
});
