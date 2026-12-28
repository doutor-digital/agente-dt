/**
 * A escada da régua do Kommo só vale para cartão do funil COMERCIAL (24/12/2026).
 *
 * `follow_up_rules` casa por (status_id, loss_reason_id) e não tem funil. Só que 142 e 143 existem em TODO funil: no COMERCIAL são GANHO e PERDIDO; no TRATAMENTO
 * são ALTA e TRATAMENTO CANCELADO. As 13 unidades com a régua ligada têm a regra «143 + Não interagiu» / «143 + Não deu continuidade» (a escada de recuperação do PERDIDO),
 * e um cartão em TRATAMENTO › TRATAMENTO CANCELADO com um desses motivos caía nela e recebia texto de lead frio. Medido hoje: 60 cartões em TRATAMENTO CANCELADO mexidos
 * em 30 dias nas contas; 1 conversa deles com degrau da régua nesse período (Bebedouro, lead 8453581: degraus 1, 2 e 4 em 28/11 — o funil NA ÉPOCA não dá para provar).
 * No código antigo `regraPara` não recebia o funil (e nem era exportada): com a mesma regra do PERDIDO, o cartão do TRATAMENTO recebia a escada.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { etapaValeNoFunil, regraPara } from './follow-up-worker.js';

const COMERCIAL = 13795955;
const TRATAMENTO = 14304439;
const NAO_INTERAGIU = 38402051;
const NAO_DEU_CONTINUIDADE = 38402071;
const EM_QUALIFICACAO = 106813979;

const ESCADA_PERDIDO = [{ aposMin: 5, intencao: 'perdido' }, { aposMin: 60, intencao: 'perdido 2' }];
const ESCADA_QUALIFICACAO = [{ aposMin: 5, intencao: 'qualificação' }];
const REGRAS = [
  { statusId: 143, lossReasonId: NAO_INTERAGIU, steps: ESCADA_PERDIDO },
  { statusId: 143, lossReasonId: NAO_DEU_CONTINUIDADE, steps: ESCADA_PERDIDO },
  { statusId: EM_QUALIFICACAO, lossReasonId: null, steps: ESCADA_QUALIFICACAO },
];

test('caso 143 do TRATAMENTO: TRATAMENTO CANCELADO com «Não interagiu» NÃO cai na regra do PERDIDO comercial', () => {
  const cartao = { pipelineId: TRATAMENTO, statusId: 143, lossReasonId: NAO_INTERAGIU };
  assert.equal(regraPara(REGRAS, cartao, COMERCIAL), null);
});

test('o PERDIDO do funil comercial com o mesmo motivo continua com a escada', () => {
  const cartao = { pipelineId: COMERCIAL, statusId: 143, lossReasonId: NAO_INTERAGIU };
  assert.deepEqual(regraPara(REGRAS, cartao, COMERCIAL), ESCADA_PERDIDO);
});

test('ALTA (142 do TRATAMENTO) também não pega regra de 142 do comercial', () => {
  const regras = [{ statusId: 142, lossReasonId: null, steps: ESCADA_QUALIFICACAO }];
  assert.equal(regraPara(regras, { pipelineId: TRATAMENTO, statusId: 142, lossReasonId: null }, COMERCIAL), null);
  assert.deepEqual(regraPara(regras, { pipelineId: COMERCIAL, statusId: 142, lossReasonId: null }, COMERCIAL), ESCADA_QUALIFICACAO);
});

test('etapa de id próprio (um funil só) não depende do funil: nada muda para ela, nem sem saber o funil comercial', () => {
  assert.deepEqual(regraPara(REGRAS, { pipelineId: COMERCIAL, statusId: EM_QUALIFICACAO, lossReasonId: null }, COMERCIAL), ESCADA_QUALIFICACAO);
  assert.deepEqual(regraPara(REGRAS, { pipelineId: COMERCIAL, statusId: EM_QUALIFICACAO, lossReasonId: null }, null), ESCADA_QUALIFICACAO);
  // regra numa etapa de OUTRO funil com id próprio continua valendo (antes e agora)
  assert.deepEqual(regraPara(REGRAS, { pipelineId: TRATAMENTO, statusId: EM_QUALIFICACAO, lossReasonId: null }, COMERCIAL), ESCADA_QUALIFICACAO);
});

test('o fallback «etapa sem motivo» e a precedência do motivo continuam como eram, dentro do comercial', () => {
  const regras = [
    { statusId: 143, lossReasonId: null, steps: ESCADA_QUALIFICACAO },
    { statusId: 143, lossReasonId: NAO_INTERAGIU, steps: ESCADA_PERDIDO },
  ];
  assert.deepEqual(regraPara(regras, { pipelineId: COMERCIAL, statusId: 143, lossReasonId: NAO_INTERAGIU }, COMERCIAL), ESCADA_PERDIDO);
  assert.deepEqual(regraPara(regras, { pipelineId: COMERCIAL, statusId: 143, lossReasonId: 1 }, COMERCIAL), ESCADA_QUALIFICACAO);
});

test('na dúvida a régua não fala em GANHO/PERDIDO: sem o funil comercial da unidade ou sem o funil do cartão, 142/143 não casam', () => {
  assert.equal(regraPara(REGRAS, { pipelineId: COMERCIAL, statusId: 143, lossReasonId: NAO_INTERAGIU }, null), null);
  assert.equal(regraPara(REGRAS, { pipelineId: null, statusId: 143, lossReasonId: NAO_INTERAGIU }, COMERCIAL), null);
  assert.equal(regraPara(REGRAS, { pipelineId: COMERCIAL, statusId: null, lossReasonId: null }, COMERCIAL), null);
});

test('regra vazia ou sem degraus não casa', () => {
  assert.equal(regraPara([{ statusId: 143, lossReasonId: NAO_INTERAGIU, steps: [] }], { pipelineId: COMERCIAL, statusId: 143, lossReasonId: NAO_INTERAGIU }, COMERCIAL), null);
});

test('a varredura lê o funil do cartão e o funil comercial da unidade (o worker não é executável no teste: confere a fiação)', () => {
  const fonte = readFileSync(new URL('./follow-up-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /pipelineId: l\.pipeline_id \?\? null/);
  // o ciclo que derrubou o boot: follow-up-worker → rotina-nucleo → nao-paciente → trava-perda → follow-up-worker. Nunca mais importa rotina-nucleo (nem estático nem dinâmico)
  assert.doesNotMatch(fonte, /from '\.\/rotina-nucleo\.js'|import\('\.\/rotina-nucleo/);
  assert.match(fonte, /const funilComercialId = await funilComercialDaUnidade\(unit, regras\);/);
  assert.match(fonte, /regraPara\(regras, estado, funilComercialId\)/);
});

test('etapaValeNoFunil: só 142/143 dependem do funil', () => {
  assert.equal(etapaValeNoFunil(143, COMERCIAL, COMERCIAL), true);
  assert.equal(etapaValeNoFunil(143, TRATAMENTO, COMERCIAL), false);
  assert.equal(etapaValeNoFunil(142, TRATAMENTO, COMERCIAL), false);
  assert.equal(etapaValeNoFunil(143, COMERCIAL, null), false);
  assert.equal(etapaValeNoFunil(EM_QUALIFICACAO, TRATAMENTO, null), true);
});
