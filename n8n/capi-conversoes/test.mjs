// node --test n8n/capi-conversoes/test.mjs
// Roda o CÓDIGO REAL dos nós (o que vai para o n8n), com um lead no formato da API da Kommo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODIGO_V2, CODIGO_V3, MAPA, corrigirFluxo, unidadeDoFluxo } from './aplicar.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const requerer = createRequire(import.meta.url);
const fixture = JSON.parse(readFileSync(resolve(aqui, 'fixtures/canaa-3-nos.json'), 'utf8'));
const corrigido = corrigirFluxo(fixture, 'canaa');
const U = MAPA.canaa; // Canaã: COMERCIAL 13795955 · TRATAMENTO 14304439 (EM TRATAMENTO 110469619, ALTA 142)

const codigoDe = (wf, nome) => wf.nodes.find((n) => n.name === nome).parameters.jsCode;

/** Executa um nó Code do n8n: `$('Config').first().json.cfg`, `$input.all()` e `$env`. */
function rodarNo(codigo, { cfg, itens }) {
  const dolar = () => ({ first: () => ({ json: { cfg } }), all: () => [{ json: { cfg } }] });
  const entrada = { all: () => itens };
  return new Function('$', '$input', '$env', 'require', codigo)(dolar, entrada, {}, requerer);
}

function configDe(wf) {
  const saida = rodarNo(codigoDe(wf, 'Config'), { cfg: {}, itens: [{ json: {} }] });
  return saida[0].json.cfg;
}

const CLID = 'AfjClidDeTeste';
const diasAtras = (d) => Math.floor(Date.now() / 1000) - d * 86400;
function lead({ id = 777, pipeline, status, criadoHa = 3, price = 0 }) {
  return {
    json: {
      id, pipeline_id: Number(pipeline), status_id: Number(status), price, created_at: diasAtras(criadoHa),
      custom_fields_values: [{ field_id: 2445570, values: [{ value: CLID }] }],
    },
  };
}
const classificar = (wf, itens) => {
  const cfg = configDe(wf);
  return rodarNo(codigoDe(wf, 'Classificar etapa'), { cfg, itens }).map((s) => s.json);
};
const nomes = (eventos) => eventos.map((e) => e.event_name);
const CINCO = ['LeadSubmitted', 'QualifiedLead', 'AddToCart', 'InitiateCheckout', 'Purchase'];

test('GANHO no funil COMERCIAL continua emitindo a cadeia inteira (não regrediu)', () => {
  const ev = classificar(corrigido, [lead({ pipeline: U.pipelineComercial, status: 142 })]);
  assert.deepEqual(nomes(ev), CINCO);
  assert.equal(ev.at(-1).event_id, 'ganho-777');
});

test('EM TRATAMENTO sem ter passado pelo GANHO emite o Purchase (caso Edson, Parauapebas 04/12)', () => {
  const ev = classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: U.emTratamento })]);
  assert.deepEqual(nomes(ev), CINCO);
  const compra = ev.find((e) => e.event_name === 'Purchase');
  assert.equal(compra.event_id, 'ganho-777');
  assert.equal(compra.ctwa_clid, CLID);
  assert.equal(compra.pipeline_id, U.pipelineTratamento);
});

test('ALTA (status 142 do funil TRATAMENTO) também emite Purchase, sem usar a cadeia do COMERCIAL', () => {
  const ev = classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: 142 })]);
  assert.deepEqual(nomes(ev), CINCO);
});

test('TRATAMENTO CANCELADO e a etapa de entrada do funil TRATAMENTO não emitem nada', () => {
  assert.deepEqual(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: 143 })]), []);
  assert.deepEqual(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: 110469615 })]), []);
});

test('trava de idade: paciente antigo mexido pelo sincronizador não vira rajada de Purchase', () => {
  assert.deepEqual(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: U.emTratamento, criadoHa: 60 })]), []);
  // no limite (21 dias) ainda emite; um dia além, não
  assert.equal(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: U.emTratamento, criadoHa: 20.9 })]).length, 5);
  assert.deepEqual(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: U.emTratamento, criadoHa: 21.2 })]), []);
});

test('cartão sem created_at válido não emite (não dá para provar que é recente)', () => {
  const l = lead({ pipeline: U.pipelineTratamento, status: U.emTratamento });
  delete l.json.created_at;
  assert.deepEqual(classificar(corrigido, [l]), []);
});

test('unidade sem o bloco `tratamento` (v2 pura): o funil TRATAMENTO é descartado pelo Montar evento, como antes', () => {
  const semBloco = JSON.parse(JSON.stringify(corrigido));
  const cfgNo = semBloco.nodes.find((n) => n.name === 'Config');
  cfgNo.parameters.jsCode = cfgNo.parameters.jsCode.replace(/\n\s*\/\/ v3: funil TRATAMENTO[^\n]*\n\s*tratamento:[^\n]*/, '');
  assert.ok(!cfgNo.parameters.jsCode.includes('tratamento:'));
  const cfg = configDe(semBloco);
  const ev = rodarNo(codigoDe(semBloco, 'Classificar etapa'), { cfg, itens: [lead({ pipeline: U.pipelineTratamento, status: U.emTratamento })] });
  assert.deepEqual(ev, []); // 110469619 não está em cfg.cadeia do COMERCIAL
});

test('Montar evento: aceita o funil TRATAMENTO, recusa funil de fora', () => {
  const cfg = { ...configDe(corrigido), wabaId: '1', dataset: '2', janelaDias: 7, valorPurchase: 3500, unidade: 'canaa', testEventCode: '' };
  const base = { event_name: 'Purchase', event_id: 'ganho-777', event_time: Math.floor(Date.now() / 1000), ctwa_clid: CLID, kommo_lead_id: '777', telefone: '5594999999999', nome: 'Fulana de Tal' };
  const rodar = (pipeline_id) => rodarNo(codigoDe(corrigido, 'Montar evento'), { cfg, itens: [{ json: { ...base, pipeline_id } }] })[0].json;
  assert.equal(rodar(U.pipelineComercial)._aprovado, true);
  assert.equal(rodar(U.pipelineTratamento)._aprovado, true);
  const fora = rodar('99999');
  assert.equal(fora._aprovado, false);
  assert.equal(fora.motivo, 'unidade_fora_do_mapa');
});

test('Montar evento: sem clique continua descartado mesmo no funil TRATAMENTO', () => {
  const cfg = { ...configDe(corrigido), wabaId: '1', dataset: '2', janelaDias: 7, valorPurchase: 3500, unidade: 'canaa', testEventCode: '' };
  const item = { json: { event_name: 'Purchase', event_id: 'ganho-1', event_time: Math.floor(Date.now() / 1000), ctwa_clid: null, pipeline_id: U.pipelineTratamento } };
  const r = rodarNo(codigoDe(corrigido, 'Montar evento'), { cfg, itens: [item] })[0].json;
  assert.equal(r.motivo, 'sem_ctwa_clid');
});

test('v2 do repositório é idêntico ao que está no ar (rollback = devolver este código)', () => {
  assert.equal(CODIGO_V2, codigoDe(fixture, 'Classificar etapa'));
});

test('corrigirFluxo: idempotente (rodar duas vezes dá o mesmo fluxo)', () => {
  assert.deepEqual(corrigirFluxo(corrigido, 'canaa'), corrigido);
});

test('corrigirFluxo: só toca nos 3 nós e não altera o original', () => {
  const antes = JSON.stringify(fixture);
  const novo = corrigirFluxo(fixture, 'canaa');
  assert.equal(JSON.stringify(fixture), antes);
  assert.equal(codigoDe(novo, 'Classificar etapa'), CODIGO_V3);
  assert.ok(codigoDe(novo, 'Config').includes('"pipelineId": "14304439"'));
  assert.equal(unidadeDoFluxo(novo), 'canaa');
});

test('corrigirFluxo: recusa fluxo cujo COMERCIAL não bate com o mapa, ou Classificar mexido na mão', () => {
  const trocado = JSON.parse(JSON.stringify(fixture));
  const c = trocado.nodes.find((n) => n.name === 'Config');
  c.parameters.jsCode = c.parameters.jsCode.replace("pipelineId: '13795955'", "pipelineId: '1'");
  assert.throws(() => corrigirFluxo(trocado, 'canaa'), /não bate com o mapa/);

  const mexido = JSON.parse(JSON.stringify(fixture));
  mexido.nodes.find((n) => n.name === 'Classificar etapa').parameters.jsCode = 'return [];';
  assert.throws(() => corrigirFluxo(mexido, 'canaa'), /não sobrescrevo/);
  // cabeçalho da v2 + um ajuste por unidade: também recusa (a guarda é igualdade exata, não o título)
  const ajustado = JSON.parse(JSON.stringify(fixture));
  const no = ajustado.nodes.find((n) => n.name === 'Classificar etapa');
  no.parameters.jsCode = `${no.parameters.jsCode}\n// ajuste local`;
  assert.throws(() => corrigirFluxo(ajustado, 'canaa'), /não sobrescrevo/);
  // bloco `tratamento` do Config editado na mão (comentário diferente) não é sobrescrito em silêncio
  const cfgMexido = JSON.parse(JSON.stringify(corrigido));
  const c2 = cfgMexido.nodes.find((n) => n.name === 'Config');
  c2.parameters.jsCode = c2.parameters.jsCode.replace('// v3: funil TRATAMENTO', '// ajuste do operador');
  assert.throws(() => corrigirFluxo(cfgMexido, 'canaa'), /editado na mão/);
  assert.throws(() => corrigirFluxo(fixture, 'inexistente'), /sem mapa/);
});

test('mapa: 17 unidades, funis distintos, EM TRATAMENTO ≠ ALTA e ALTA = 142', () => {
  const unidades = Object.keys(MAPA);
  assert.equal(unidades.length, 17);
  assert.equal(new Set(unidades.map((u) => MAPA[u].pipelineTratamento)).size, 17);
  for (const u of unidades) {
    assert.equal(MAPA[u].alta, '142', u);
    assert.notEqual(MAPA[u].emTratamento, MAPA[u].alta, u);
    assert.notEqual(MAPA[u].pipelineTratamento, MAPA[u].pipelineComercial, u);
  }
  assert.ok(!('caxias' in MAPA) && !('petropolis' in MAPA)); // fora do escopo
});
