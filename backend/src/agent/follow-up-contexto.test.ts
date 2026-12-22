/**
 * O follow-up com contexto (bateria de 21/12/2026: 3 de 15 follow-ups da amostra erravam). Os três casos reais viram teste.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextoDoFollowUp, correcaoDoDeslize, deslizeDoFollowUp, regrasDoContexto } from './follow-up.js';
import { agoraLocalISO } from './consulta-que-passou.js';

const FUSO = 'America/Sao_Paulo';
// segunda 21/12/2026 08:03 em Brasília = 11:03 UTC
const MANHA = new Date('2026-12-21T11:03:00Z');
const NOITE = new Date('2026-12-21T22:10:00Z');

test('Rio Verde 08:03: a hora local entra na regra e «ótima noite» é deslize; «bom dia» não', () => {
  const c = contextoDoFollowUp('VOCÊ: Qualquer dúvida sobre a consulta de quarta, estou aqui.\nPACIENTE: Sim.', MANHA, FUSO);
  assert.equal(c.horaLocal, '08:03');
  assert.equal(c.cumprimento, 'bom dia');
  assert.match(regrasDoContexto(c), /AGORA são 08:03/);
  const agora = agoraLocalISO(FUSO, MANHA);
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Te desejo uma ótima noite!', c, agora), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Bom dia, Jean! Qualquer coisa me chama. Tenha um ótimo dia!', c, agora), null);
  assert.match(correcaoDoDeslize('periodo-errado', c), /08:03.*bom dia/);
});

test('à noite: «boa noite» serve, «bom dia» não', () => {
  const c = contextoDoFollowUp('PACIENTE: oi', NOITE, FUSO);
  const agora = agoraLocalISO(FUSO, NOITE);
  assert.equal(c.cumprimento, 'boa noite');
  assert.equal(deslizeDoFollowUp('Boa noite, Maria! Tudo bem?', c, agora), null);
  assert.equal(deslizeDoFollowUp('Bom dia, Maria! Tudo bem?', c, agora), 'periodo-errado');
});

test('Rio Verde (Jean): já ofereceu 07:00 ou 14:30 → «manhã ou tarde?» de novo é deslize', () => {
  const conversa = 'PACIENTE: tenho dor na lombar\nVOCÊ: Entendi! Tenho terça às 07:00 ou às 14:30. Qual fica melhor?\nPACIENTE: vou ver';
  const c = contextoDoFollowUp(conversa, MANHA, FUSO);
  const agora = agoraLocalISO(FUSO, MANHA);
  assert.equal(c.jaOfereceuHorarios, true);
  assert.match(regrasDoContexto(c), /JÁ ofereceu horários/);
  assert.equal(deslizeDoFollowUp('Oi, Jean! Pra sua consulta, você prefere de manhã ou à tarde?', c, agora), 'turno-de-novo');
  assert.equal(deslizeDoFollowUp('Oi, Jean! Algum daqueles horários fica bom pra você, ou prefere que eu veja outros?', c, agora), null);
});

test('sem horário oferecido antes, «manhã ou tarde?» não é deslize desta regra (o resto da régua decide)', () => {
  const c = contextoDoFollowUp('PACIENTE: tenho dor na lombar\nVOCÊ: Sinto muito! Há quanto tempo?', MANHA, FUSO);
  assert.equal(c.jaOfereceuHorarios, false);
  assert.doesNotMatch(regrasDoContexto(c), /JÁ ofereceu horários/);
  assert.equal(deslizeDoFollowUp('Oi! Você prefere de manhã ou à tarde?', c, agoraLocalISO(FUSO, MANHA)), null);
});

test('Balsas: áudio não ouvido e pedido para escrever → retomar o pedido; perguntar turno é deslize', () => {
  const conversa = 'PACIENTE: [áudio do cliente]\nVOCÊ: Desculpa, não consegui ouvir o seu áudio. Consegue me escrever?';
  const c = contextoDoFollowUp(conversa, MANHA, FUSO);
  assert.equal(c.pedidoDeAudioPendente, true);
  assert.match(regrasDoContexto(c), /retome ESSE pedido/);
  assert.equal(deslizeDoFollowUp('Oi! Você prefere manhã ou tarde?', c, agoraLocalISO(FUSO, MANHA)), 'turno-de-novo');
  assert.match(correcaoDoDeslize('turno-de-novo', c), /áudio/);
});

test('fala da Sofia sem áudio não é pedido pendente', () => {
  const c = contextoDoFollowUp('PACIENTE: oi\nVOCÊ: Pode me escrever onde dói?', MANHA, FUSO);
  assert.equal(c.pedidoDeAudioPendente, false);
});

test('(sênior) despedida e agenda à tarde não são deslize; «boa noite» de manhã é; abertura fora da hora é', () => {
  const tarde = new Date('2026-12-21T17:00:00Z'); // 14:00 em Brasília
  const c14 = contextoDoFollowUp('PACIENTE: oi', tarde, FUSO);
  const a14 = agoraLocalISO(FUSO, tarde);
  for (const t of ['Tenha um ótimo dia!', 'Tenha um bom dia!', 'Terça seria um bom dia pra você?', 'Fica ótimo dia 23 às 9h?', 'Boa tarde! Tenha uma ótima noite.']) {
    assert.equal(deslizeDoFollowUp(t, c14, a14), null, t);
  }
  assert.equal(deslizeDoFollowUp('Bom dia, Maria! Tudo bem?', c14, a14), 'periodo-errado');
  const c08 = contextoDoFollowUp('PACIENTE: oi', MANHA, FUSO);
  assert.equal(deslizeDoFollowUp('Bom dia! Tenha uma boa tarde.', c08, agoraLocalISO(FUSO, MANHA)), null);
  assert.equal(deslizeDoFollowUp('Tenha uma boa noite!', c08, agoraLocalISO(FUSO, MANHA)), 'periodo-errado');
  const onze40 = new Date('2026-12-21T14:40:00Z'); // 11:40
  assert.equal(deslizeDoFollowUp('Boa tarde! Tudo bem?', contextoDoFollowUp('PACIENTE: oi', onze40, FUSO), agoraLocalISO(FUSO, onze40)), null);
});

test('(sênior) horário oferecido que já passou não conta como «já ofereci» (reativação dias depois)', () => {
  const c = contextoDoFollowUp('VOCÊ: Tenho 15/12 às 07:00 ou 15/12 às 14:30. Qual fica melhor?', MANHA, FUSO);
  assert.equal(c.jaOfereceuHorarios, false);
});

test('saudação com preâmbulo curto (mesmo detector da revisora): «Oi, Maria! Bom dia!» e «Olá! Boa noite!» à noite/manhã são deslize; saudação certa e não-saudação não', () => {
  const noite = contextoDoFollowUp('PACIENTE: oi', NOITE, FUSO);
  const agoraNoite = agoraLocalISO(FUSO, NOITE);
  assert.equal(deslizeDoFollowUp('Oi, Maria! Bom dia! Tudo bem por aí?', noite, agoraNoite), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Bom dia, tudo bem?', noite, agoraNoite), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Oi, Maria! Boa noite! Tudo bem por aí?', noite, agoraNoite), null);

  const manha = contextoDoFollowUp('PACIENTE: oi', MANHA, FUSO);
  const agoraManha = agoraLocalISO(FUSO, MANHA);
  assert.equal(deslizeDoFollowUp('Olá! Boa noite! Passando pra saber da sua consulta.', manha, agoraManha), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Oi, Maria! Bom dia! Passando pra saber da sua consulta.', manha, agoraManha), null);
  assert.equal(deslizeDoFollowUp('Bom dia, tudo bem?', manha, agoraManha), null);

  // NÃO é saudação: desejo de despedida e menção no meio da frase longa («bom dia» à noite, mas dito como despedida/citação)
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Tenha um bom dia amanhã!', noite, agoraNoite), null);
  assert.equal(deslizeDoFollowUp('Sua consulta é amanhã, e o doutor atende bem cedo, então chegue com calma e bom dia pra você', noite, agoraNoite), null);
});
