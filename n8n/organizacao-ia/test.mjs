// node --test n8n/organizacao-ia/test.mjs   (o código REAL dos nós, com a Config e o «Classificar etapa» como estão no ar em 22/12/2026)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { aplicarFluxo, reverterFluxo, diffDoConfig, UNIDADES } from './so-quente.mjs';

const CLASSIFICAR = readFileSync(new URL('../capi-conversoes/classificar-etapa.v2.js', import.meta.url), 'utf8');
const CLASSIFICAR_V3 = readFileSync(new URL('../capi-conversoes/classificar-etapa.v3.js', import.meta.url), 'utf8');
const config = (u, enumMorno) => `const cfg = {
  kommoSubdomain: 'doutorhernia${u}',
  unidade: '${u}',

  // Campos personalizados de LEAD
  cfCtwaClid: 218832,               // ⌂ ctwa_clid  (quem grava é o rastreio)
  cfQualificacao: 218668,           // ★ Qualificação (Quente/Morno/Frio)
  enumQuente: 175124,               // opção "Quente"
${enumMorno}
  statusQualificacao: '113199863',   // EM QUALIFICAÇÃO
  cadeia: {"113199875": ["quente", "agendado"]},
  preAgendado: ["113199739", "113199863", "113199867", "113199871"],
};
return $input.all().map((item) => ({ json: { ...item.json, cfg } }));`;
const MORNO = '  enumMorno: 175126,                // opção "Morno" (também gera Lead, desde 2026-10-30)';
const fluxo = (u, classificar = CLASSIFICAR) => ({
  id: `f-${u}`, name: UNIDADES[u],
  nodes: [{ name: 'Config', parameters: { jsCode: config(u, MORNO) } }, { name: 'Classificar etapa', parameters: { jsCode: classificar } }],
});

/** roda o «Classificar etapa» de verdade para um lead com a ★ Qualificação dada */
function eventosPara(wf, qualificacaoEnum, status = '113199863') {
  const cfg = vm.runInNewContext(`(function(){ ${wf.nodes[0].parameters.jsCode.replace(/return \$input[\s\S]*$/, 'return cfg;')} })()`, {});
  const lead = { id: 1, status_id: Number(status), pipeline_id: 14650675, created_at: 1, custom_fields_values: [{ field_id: 218832, values: [{ value: 'clid' }] }, { field_id: 218668, values: [{ enum_id: qualificacaoEnum }] }] };
  const codigo = wf.nodes[1].parameters.jsCode;
  const fn = new Function('$', '$input', codigo);
  const out = fn(() => ({ first: () => ({ json: { cfg } }) }), { all: () => [{ json: lead }] });
  return out.map((x) => x.json.event_name);
}
// o nó usa `$('Config').first().json.cfg`: o stub acima devolve a cfg real do fluxo

test('hoje (v2 e v3): Quente E Morno geram LeadSubmitted; Frio não', () => {
  for (const c of [CLASSIFICAR, CLASSIFICAR_V3]) {
    const wf = fluxo('salto', c);
    assert.deepEqual(eventosPara(wf, 175124), ['LeadSubmitted', 'QualifiedLead']);
    assert.deepEqual(eventosPara(wf, 175126), ['LeadSubmitted']);
    assert.deepEqual(eventosPara(wf, 175128), []);
  }
});

test('depois do patch: SÓ Quente gera LeadSubmitted (e QualifiedLead); Morno e Frio não; etapas seguem iguais', () => {
  for (const c of [CLASSIFICAR, CLASSIFICAR_V3]) {
    const novo = aplicarFluxo(fluxo('salto', c));
    assert.deepEqual(eventosPara(novo, 175124), ['LeadSubmitted', 'QualifiedLead']);
    assert.deepEqual(eventosPara(novo, 175126), []);
    assert.deepEqual(eventosPara(novo, 175128), []);
    // o lead já AGENDADO continua gerando a cadeia (Lead + AddToCart) com qualquer temperatura: a regra de etapa não mudou
    assert.deepEqual(eventosPara(novo, 175126, '113199875'), ['LeadSubmitted', 'QualifiedLead', 'AddToCart']);
  }
});

test('só a linha do Morno muda; aplicar duas vezes é igual a uma; reverter devolve o fluxo IDÊNTICO ao original', () => {
  const wf = fluxo('tatui');
  const novo = aplicarFluxo(wf);
  assert.deepEqual(novo.nodes[1], wf.nodes[1], '«Classificar etapa» intacto');
  assert.match(diffDoConfig(wf, novo), /^- +enumMorno: 175126,.*\n\+ +enumMorno: null,.*era 175126/);
  assert.equal(diffDoConfig(wf, novo).split('\n').length, 2);
  assert.deepEqual(aplicarFluxo(novo), novo);
  assert.deepEqual(reverterFluxo(novo), wf);
  assert.deepEqual(reverterFluxo(wf), wf);
});

test('recusa: fluxo de outra unidade, nome trocado, linha diferente da conhecida, classificador que não trata enumMorno nulo', () => {
  assert.throws(() => aplicarFluxo({ ...fluxo('salto'), name: 'DD · CTWA → Meta CAPI · Conversões (Serra)' }), /nome/);
  const outra = fluxo('salto');
  outra.nodes[0].parameters.jsCode = outra.nodes[0].parameters.jsCode.replace("unidade: 'salto'", "unidade: 'serra'");
  assert.throws(() => aplicarFluxo(outra), /fora de Salto\/Tatuí/);
  const mexido = fluxo('salto');
  mexido.nodes[0].parameters.jsCode = mexido.nodes[0].parameters.jsCode.replace('enumMorno: 175126,', 'enumMorno: 175126, // alguém mexeu');
  assert.throws(() => aplicarFluxo(mexido), /não é a conhecida/);
  const velho = fluxo('salto');
  velho.nodes[1].parameters.jsCode = '// v1\nreturn [];';
  assert.throws(() => aplicarFluxo(velho), /não trata enumMorno nulo/);
  assert.throws(() => reverterFluxo(mexido), /não é a gerada por este patch/);
});
