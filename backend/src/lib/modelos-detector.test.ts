import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarCatalogo, type ModeloDaUnidade } from './modelos-catalogo.js';
import { detectar, gatilhoNaFala, semelhancaComOModelo, SEMELHANCA_MINIMA } from './modelos-detector.js';

const CURA: ModeloDaUnidade = {
  id: 'c1',
  name: 'Tem cura',
  triggerKeywords: ['tem cura', 'resolve mesmo'],
  response: 'Quem vai poder te dizer isso com segurança é o fisioterapeuta, na avaliação, pela conversa e pelos exames.',
};
const PRECO: ModeloDaUnidade = { id: 'p1', name: 'Preço da avaliação', triggerKeywords: ['quanto custa', 'preço'], response: 'A avaliação custa R$ 200 antecipado ou R$ 350 no dia da consulta.' };
const disponiveis = montarCatalogo({ modelosDaUnidade: [CURA, PRECO] });

test('semelhança: fração das palavras do modelo que a resposta contém, sem acento nem pontuação', () => {
  assert.equal(semelhancaComOModelo(CURA.response, CURA.response), 1);
  assert.equal(semelhancaComOModelo(CURA.response, CURA.response.toUpperCase().replace('É', 'E')), 1);
  assert.ok(semelhancaComOModelo(CURA.response, 'Oi, tudo bem? Posso te ajudar com a sua dor.') < 0.3);
  assert.equal(semelhancaComOModelo('Atende sim!', 'Atende sim! Pode vir.'), 0, 'modelo curto demais não prova nada');
});

test('usou-modelo: a resposta traz o texto do modelo (com um cumprimento e o nome na frente)', () => {
  const v = detectar({ resposta: `Maria, ${CURA.response} Posso te ajudar com mais alguma coisa?`, fala: 'isso tem cura?', disponiveis, consultou: true });
  assert.equal(v.decisao, 'usou-modelo');
  assert.equal(v.modeloId, 'unidade:c1');
  assert.ok((v.semelhanca ?? 0) >= SEMELHANCA_MINIMA);
});

test('livre-com-modelo-disponivel: escreveu por conta própria e o gatilho do modelo estava na fala do paciente', () => {
  const v = detectar({ resposta: 'Entendo a sua dúvida. Só o fisioterapeuta consegue avaliar o seu caso, vamos marcar?', fala: 'Isso tem cura mesmo?', disponiveis, consultou: false });
  assert.equal(v.decisao, 'livre-com-modelo-disponivel');
  assert.deepEqual(v.candidatos, ['unidade:c1']);
  assert.equal(v.modeloId, null);
});

test('o gatilho é palavra inteira: «preço» não casa com «apreçar»', () => {
  assert.equal(gatilhoNaFala('qual o preço?', ['preço']), true);
  assert.equal(gatilhoNaFala('qual o PRECO', ['preço']), true);
  assert.equal(gatilhoNaFala('vou apreçar isso', ['preço']), false);
  assert.equal(gatilhoNaFala('qualquer coisa', []), false);
});

test('nenhum-serve: consultou e nada cobria a situação; livre-sem-modelo: nem consultou', () => {
  const resposta = 'Claro! Qual dia fica melhor para você?';
  const fala = 'Quero marcar para sexta';
  assert.equal(detectar({ resposta, fala, disponiveis, consultou: true }).decisao, 'nenhum-serve');
  assert.equal(detectar({ resposta, fala, disponiveis, consultou: false }).decisao, 'livre-sem-modelo');
  assert.equal(detectar({ resposta, fala, disponiveis: [], consultou: false }).decisao, 'livre-sem-modelo');
});

test('consultou, viu o modelo cujo gatilho estava na fala e escreveu livre: é «nenhum serve» (escolha dela), com o candidato gravado; sem consultar seria «livre com modelo»', () => {
  const resposta = 'Cada caso é um caso, só na avaliação dá para dizer.';
  const v = detectar({ resposta, fala: 'tem cura?', disponiveis, consultou: true });
  assert.equal(v.decisao, 'nenhum-serve');
  assert.deepEqual(v.candidatos, ['unidade:c1']);
  assert.equal(detectar({ resposta, fala: 'tem cura?', disponiveis, consultou: false }).decisao, 'livre-com-modelo-disponivel');
});
