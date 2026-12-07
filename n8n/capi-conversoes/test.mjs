// node --test n8n/capi-conversoes/test.mjs
// Roda o CÓDIGO REAL dos nós (o que vai para o n8n), com um lead no formato da API da Kommo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODIGO_V2, CODIGO_V3, DESCARTE_V2, DESCARTE_V3, REPL_V2, REPL_V3, MAPA, aplicarLote, corrigirFluxo, prepararLote, reverterFluxo, unidadeDoFluxo } from './aplicar.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const requerer = createRequire(import.meta.url);
const fixture = JSON.parse(readFileSync(resolve(aqui, 'fixtures/canaa-5-nos.json'), 'utf8'));
const corrigido = corrigirFluxo(fixture, 'canaa');
const U = MAPA.canaa; // Canaã: COMERCIAL 13795955 · TRATAMENTO 14304439 (EM TRATAMENTO 110469619; ALTA = 142, que NÃO emite)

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

test('ALTA (142 do funil TRATAMENTO) NÃO emite: ex-paciente vai para a ALTA de propósito, sem GANHO, e não pode virar Purchase', () => {
  // mesmo com cartão recente e com clique: a ALTA não está na cadeia
  assert.deepEqual(classificar(corrigido, [lead({ pipeline: U.pipelineTratamento, status: 142, criadoHa: 1 })]), []);
  // o 142 do COMERCIAL (GANHO) continua emitindo; o do TRATAMENTO nunca cai na cadeia do COMERCIAL
  assert.equal(classificar(corrigido, [lead({ pipeline: U.pipelineComercial, status: 142 })]).length, 5);
  assert.deepEqual(configDe(corrigido).tratamento.cadeia, { [U.emTratamento]: ['quente', 'agendado', 'compareceu', 'ganho'] });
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

test('Montar evento: pipeline_id indefinido nunca passa (com ou sem o bloco `tratamento`), como na v2', () => {
  const base = { event_name: 'Purchase', event_id: 'ganho-1', event_time: Math.floor(Date.now() / 1000), ctwa_clid: CLID, kommo_lead_id: '1', telefone: '5594999999999' };
  const rodar = (wf, cfg, d) => rodarNo(codigoDe(wf, 'Montar evento'), { cfg, itens: [{ json: d }] })[0].json;
  const cfgCom = { ...configDe(corrigido), wabaId: '1', dataset: '2', janelaDias: 7, valorPurchase: 3500, unidade: 'canaa', testEventCode: '' };
  const { tratamento, ...cfgSem } = cfgCom;
  for (const cfg of [cfgCom, cfgSem]) {
    for (const d of [{ ...base }, { ...base, pipeline_id: undefined }, { ...base, pipeline_id: null }, { ...base, pipeline_id: 'undefined' }]) {
      const r = rodar(corrigido, cfg, d);
      assert.equal(r._aprovado, false);
      assert.equal(r.motivo, 'unidade_fora_do_mapa');
    }
  }
  // sem o bloco, o funil TRATAMENTO é descartado como na v2
  assert.equal(rodar(corrigido, cfgSem, { ...base, pipeline_id: U.pipelineTratamento })._aprovado, false);
});

test('v2 do repositório é idêntico ao que está no ar (rollback = devolver este código)', () => {
  assert.equal(CODIGO_V2, codigoDe(fixture, 'Classificar etapa'));
});

test('corrigirFluxo: idempotente (rodar duas vezes dá o mesmo fluxo)', () => {
  assert.deepEqual(corrigirFluxo(corrigido, 'canaa'), corrigido);
});

test('corrigirFluxo: só toca nos 4 nós (o Reservar envio é só conferido) e não altera o original', () => {
  const antes = JSON.stringify(fixture);
  const novo = corrigirFluxo(fixture, 'canaa');
  assert.equal(JSON.stringify(fixture), antes);
  assert.equal(codigoDe(novo, 'Classificar etapa'), CODIGO_V3);
  assert.ok(codigoDe(novo, 'Config').includes('"pipelineId": "14304439"'));
  assert.equal(unidadeDoFluxo(novo), 'canaa');
  const mudou = novo.nodes.filter((n, i) => JSON.stringify(n) !== JSON.stringify(fixture.nodes[i])).map((n) => n.name).sort();
  assert.deepEqual(mudou, ['Classificar etapa', 'Config', 'Montar evento', 'Registrar descarte']);
});

test('corrigirFluxo: recusa fluxo cujo COMERCIAL não bate com o mapa, ou nó mexido na mão', () => {
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const trocado = clone(fixture);
  const c = trocado.nodes.find((n) => n.name === 'Config');
  c.parameters.jsCode = c.parameters.jsCode.replace("pipelineId: '13795955'", "pipelineId: '1'");
  assert.throws(() => corrigirFluxo(trocado, 'canaa'), /não bate com o mapa/);

  const mexido = clone(fixture);
  mexido.nodes.find((n) => n.name === 'Classificar etapa').parameters.jsCode = 'return [];';
  assert.throws(() => corrigirFluxo(mexido, 'canaa'), /não sobrescrevo/);
  // cabeçalho da v2 + um ajuste por unidade: também recusa (a guarda é igualdade exata, não o título)
  const ajustado = clone(fixture);
  const no = ajustado.nodes.find((n) => n.name === 'Classificar etapa');
  no.parameters.jsCode = `${no.parameters.jsCode}\n// ajuste local`;
  assert.throws(() => corrigirFluxo(ajustado, 'canaa'), /não sobrescrevo/);
  // Registrar descarte editado na mão
  const descarte = clone(fixture);
  descarte.nodes.find((n) => n.name === 'Registrar descarte').parameters.query += '\n-- meu ajuste';
  assert.throws(() => corrigirFluxo(descarte, 'canaa'), /Registrar descarte.*não sobrescrevo/);
  // Reservar envio editado (por exemplo devolvendo `descartado`): o descarte que reserva deixaria de valer, então recusa
  const reservar = clone(fixture);
  reservar.nodes.find((n) => n.name === 'Reservar envio').parameters.query = reservar.nodes.find((n) => n.name === 'Reservar envio').parameters.query.replace("capi_envios.status = 'falhou'", "capi_envios.status <> 'enviado'");
  assert.throws(() => corrigirFluxo(reservar, 'canaa'), /Reservar envio.*não aplico/);
  assert.throws(() => corrigirFluxo(fixture, 'inexistente'), /sem mapa/);
});

test('guarda do bloco `tratamento`: editar a LINHA (não só o comentário) é recusado, e o valor editado não é sobrescrito', () => {
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const cfgDe = (wf) => wf.nodes.find((n) => n.name === 'Config').parameters;
  // a) maxIdadeDias 21 -> 30 editado na mão: SEM pedido explícito o valor do operador é mantido (nunca volta a 21 em silêncio)
  const idade = clone(corrigido);
  cfgDe(idade).jsCode = cfgDe(idade).jsCode.replace('"maxIdadeDias": 21', '"maxIdadeDias": 30');
  assert.equal(configDe(corrigirFluxo(idade, 'canaa')).tratamento.maxIdadeDias, 30);
  assert.equal(configDe(corrigirFluxo(idade, 'canaa', { maxIdadeDias: 45 })).tratamento.maxIdadeDias, 45); // pedido explícito muda
  assert.equal(configDe(corrigirFluxo(corrigido, 'canaa')).tratamento.maxIdadeDias, 21);
  assert.throws(() => corrigirFluxo(corrigido, 'canaa', { maxIdadeDias: 0 }), /inválido/);
  assert.throws(() => corrigirFluxo(corrigido, 'canaa', { maxIdadeDias: 500 }), /inválido/);
  assert.deepEqual(reverterFluxo(corrigirFluxo(corrigido, 'canaa', { maxIdadeDias: 30 }), 'canaa'), fixture); // e o rollback remove com qualquer valor
  // a2) editar a LINHA de outro jeito (pipelineId do funil) é recusado e a entrada fica como estava
  const pipe = clone(corrigido);
  cfgDe(pipe).jsCode = cfgDe(pipe).jsCode.replace(`"pipelineId": "${U.pipelineTratamento}"`, '"pipelineId": "1"');
  assert.throws(() => corrigirFluxo(pipe, 'canaa'), /bloco `tratamento` do Config é diferente do gerado/);
  assert.ok(cfgDe(pipe).jsCode.includes('"pipelineId": "1"'));
  // b) só o comentário editado
  const comentario = clone(corrigido);
  cfgDe(comentario).jsCode = cfgDe(comentario).jsCode.replace('// v3: funil TRATAMENTO', '// ajuste do operador');
  assert.throws(() => corrigirFluxo(comentario, 'canaa'), /diferente do gerado/);
  // c) cadeia editada (por exemplo alguém recolocou a ALTA)
  const alta = clone(corrigido);
  cfgDe(alta).jsCode = cfgDe(alta).jsCode.replace(`"cadeia": {"${U.emTratamento}"`, `"cadeia": {"142":["ganho"],"${U.emTratamento}"`);
  assert.throws(() => corrigirFluxo(alta, 'canaa'), /diferente do gerado/);
  // d) o bloco idêntico ao gerado passa (idempotente)
  assert.doesNotThrow(() => corrigirFluxo(corrigido, 'canaa'));
});

test('Registrar descarte v3: Purchase sem clique também reserva o event_id; os 8 parâmetros batem com o SQL', () => {
  const descarte = corrigido.nodes.find((n) => n.name === 'Registrar descarte').parameters;
  assert.equal(descarte.query, DESCARTE_V3);
  assert.equal(descarte.options.queryReplacement, REPL_V3);
  assert.equal(fixture.nodes.find((n) => n.name === 'Registrar descarte').parameters.query, DESCARTE_V2); // = o que está no ar
  assert.equal(fixture.nodes.find((n) => n.name === 'Registrar descarte').parameters.options.queryReplacement, REPL_V2);
  const maxParam = Math.max(...[...DESCARTE_V3.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
  assert.equal(maxParam, 8);
  const expr = REPL_V3.replace(/^=\{\{/, '').replace(/\}\}$/, '');
  const item = { motivo: 'sem_ctwa_clid', event_name: 'Purchase', event_id: 'ganho-777', kommo_lead_id: '777', telefone: null, pipeline_id: '1', wamid: null };
  const valores = new Function('$json', '$', `return ${expr}`)(item, () => ({ first: () => ({ json: { cfg: { unidade: 'canaa' } } }) }));
  assert.equal(valores.length, 8);
  assert.equal(valores[6], 'ganho-777');
  assert.equal(valores[7], 'canaa');
  // só reserva Purchase por falta de clique (o resto do SQL é o INSERT original do descarte)
  assert.match(DESCARTE_V3, /\$1::text = 'sem_ctwa_clid'/);
  assert.match(DESCARTE_V3, /\$2::text = 'Purchase'/);
  assert.match(DESCARTE_V3, /ON CONFLICT \(event_id\) DO NOTHING/);
  assert.match(DESCARTE_V3, /'descartado'/);
});

test('reverterFluxo: devolve os 4 nós ao que está no ar, inclusive o filtro do Montar evento', () => {
  const volta = reverterFluxo(corrigido, 'canaa');
  assert.deepEqual(volta, fixture);
  assert.ok(!codigoDe(volta, 'Montar evento').includes('cfg.tratamento'));
  assert.ok(!codigoDe(volta, 'Config').includes('tratamento'));
  assert.deepEqual(reverterFluxo(fixture, 'canaa'), fixture); // idempotente sobre o que já é v2
  // ida e volta e ida: mesmo fluxo
  assert.deepEqual(corrigirFluxo(volta, 'canaa'), corrigido);
  // bloco editado na mão: não remove
  const editado = JSON.parse(JSON.stringify(corrigido));
  const c = editado.nodes.find((n) => n.name === 'Config');
  c.parameters.jsCode = c.parameters.jsCode.replace(`"cadeia": {"${U.emTratamento}"`, `"cadeia": {"142":["ganho"],"${U.emTratamento}"`);
  assert.throws(() => reverterFluxo(editado, 'canaa'), /diferente do gerado/);
  // depois do rollback o funil TRATAMENTO e o pipeline indefinido são descartados como na v2
  const cfg = { ...configDe(volta), wabaId: '1', dataset: '2', janelaDias: 7, valorPurchase: 3500, unidade: 'canaa', testEventCode: '' };
  const d = { event_name: 'Purchase', event_id: 'ganho-1', event_time: Math.floor(Date.now() / 1000), ctwa_clid: CLID, kommo_lead_id: '1' };
  for (const pipeline_id of [undefined, U.pipelineTratamento]) {
    assert.equal(rodarNo(codigoDe(volta, 'Montar evento'), { cfg, itens: [{ json: { ...d, pipeline_id } }] })[0].json._aprovado, false);
  }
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

test('lote: valida tudo antes de escrever/aplicar (um fluxo estranho aborta), recusa id repetido e unidade fora do mapa', () => {
  const doFluxo = (id) => ({ ...JSON.parse(JSON.stringify(fixture)), id });
  const ok = prepararLote([{ arquivo: 'a.json', original: doFluxo('a') }]);
  assert.equal(ok[0].unidade, 'canaa');
  assert.throws(() => prepararLote([{ arquivo: 'a.json', original: doFluxo('a') }, { arquivo: 'b.json', original: doFluxo('a') }]), /repetido/);
  const estranho = doFluxo('x');
  estranho.nodes.find((n) => n.name === 'Config').parameters.jsCode = estranho.nodes.find((n) => n.name === 'Config').parameters.jsCode.replace("unidade: 'canaa'", "unidade: 'caxias'");
  assert.throws(() => prepararLote([{ arquivo: 'a.json', original: doFluxo('a') }, { arquivo: 'x.json', original: estranho }]), /fora do mapa dos 17/);
});

test('--put: entrega à lib original (com updatedAt) e novo, e repassa --incluir-parados', async () => {
  const chamadas = [];
  const lib = { aplicarNoN8n: async (fluxos, opcoes) => { chamadas.push({ fluxos, opcoes }); return fluxos.map((f) => f.novo.id); } };
  const lote = prepararLote([{ arquivo: 'a.json', original: { ...JSON.parse(JSON.stringify(fixture)), id: 'a', updatedAt: '2026-10-30T18:40:47.994Z' } }]);
  assert.deepEqual(await aplicarLote(lote, { lib, incluirParados: true }), ['a']);
  assert.equal(chamadas[0].fluxos[0].original.updatedAt, '2026-10-30T18:40:47.994Z');
  assert.equal(codigoDe(chamadas[0].fluxos[0].novo, 'Classificar etapa'), CODIGO_V3);
  assert.equal(chamadas[0].opcoes.incluirParados, true);
});

test('--put: fluxo que já está como deveria não é reenviado (PUT repetido depois de erro no meio do lote)', async () => {
  const chamadas = [];
  const lib = { aplicarNoN8n: async (fluxos) => { chamadas.push(fluxos.map((f) => f.original.id)); return fluxos.map((f) => f.novo.id); } };
  const aplicado = { ...corrigirFluxo(fixture, 'canaa'), id: 'ja' };
  const pendente = { ...JSON.parse(JSON.stringify(fixture)), id: 'falta' };
  const lote = prepararLote([{ arquivo: 'ja.json', original: aplicado }, { arquivo: 'falta.json', original: pendente }]);
  assert.deepEqual(await aplicarLote(lote, { lib }), ['falta']);
  assert.deepEqual(chamadas, [['falta']]);
  assert.deepEqual(await aplicarLote(prepararLote([{ arquivo: 'ja.json', original: aplicado }]), { lib }), []);
  assert.equal(chamadas.length, 1); // nada novo para aplicar: a lib nem é chamada
});

test('CLI: --reverter com --max-idade-dias é recusado (não ignora calado); --max-idade-dias sem número também', () => {
  const raiz = mkdtempSync(resolve(tmpdir(), 'capi-rev-'));
  const entrada = resolve(raiz, 'exp'); mkdirSync(entrada);
  writeFileSync(resolve(entrada, 'a.json'), JSON.stringify({ ...fixture, id: 'a' }));
  const cli = (...args) => execFileSync(process.execPath, [resolve(aqui, 'aplicar.mjs'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.throws(() => cli('--reverter', '--max-idade-dias', '30', '--entrada', entrada, '--saida', resolve(raiz, 's1')), (e) => /não faz sentido com --reverter/.test(String(e.stderr)));
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 's2'), '--max-idade-dias'), (e) => /precisa de um número/.test(String(e.stderr)));
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 's3'), '--max-idade-dias', '999'), (e) => /inválido/.test(String(e.stderr)));
  cli('--entrada', entrada, '--saida', resolve(raiz, 's4'), '--max-idade-dias', '30'); // o caminho normal continua funcionando
});

test('CLI: --excluir segura a unidade; flag desconhecida ou --flag=valor é recusada (nada ignorado calado)', () => {
  const raiz = mkdtempSync(resolve(tmpdir(), 'capi-exc-'));
  const entrada = resolve(raiz, 'exp'); mkdirSync(entrada);
  const outra = JSON.parse(JSON.stringify(fixture)); // outra unidade: troca o `unidade` e o funil COMERCIAL pelos do Bebedouro
  const c = outra.nodes.find((n) => n.name === 'Config');
  c.parameters.jsCode = c.parameters.jsCode.replace("unidade: 'canaa'", "unidade: 'bebedouro'").replace("pipelineId: '13795955'", `pipelineId: '${MAPA.bebedouro.pipelineComercial}'`);
  writeFileSync(resolve(entrada, 'canaa.json'), JSON.stringify({ ...fixture, id: 'a' }));
  writeFileSync(resolve(entrada, 'bebedouro.json'), JSON.stringify({ ...outra, id: 'b' }));
  const cli = (...args) => execFileSync(process.execPath, [resolve(aqui, 'aplicar.mjs'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const saida = resolve(raiz, 's1');
  cli('--entrada', entrada, '--saida', saida, '--excluir', 'bebedouro');
  assert.deepEqual(readdirSync(saida), ['canaa.json']);
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 's2'), '--excluir', 'caxias'), (e) => /fora do mapa/.test(String(e.stderr)));
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 's3'), '--excluir'), (e) => /precisa de uma unidade/.test(String(e.stderr)));
  for (const ruim of ['--revert', '--max-idade-dias=30', '--excluir=bebedouro']) {
    assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'x' + ruim.length), ruim), (e) => /argumento desconhecido/.test(String(e.stderr)));
  }
});
