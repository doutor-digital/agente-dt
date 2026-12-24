import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehNaoLead, conversaNaoEhLead, temEtiquetaNaoLead, ETIQUETA_NAO_LEAD } from './nao-lead.js';
import { ETIQUETAS_DO_CODIGO } from './kit-unidade/catalogo.js';

test('não-lead: etiqueta nao-lead, curriculo ou interno (qualquer caixa/acento) tira da contagem', () => {
  for (const e of ['nao-lead', 'Não-Lead', ' NAO-LEAD ', 'curriculo', 'Currículo', 'interno']) assert.equal(ehNaoLead([e]), true, e);
  assert.equal(ehNaoLead(['quente', 'boas-vindas']), false);
  assert.equal(ehNaoLead([]), false);
  assert.equal(ehNaoLead(undefined), false);
  assert.equal(ehNaoLead('nao-lead'), false, 'string solta não é lista de etiquetas');
});

test('não-lead: contato com atributo interno=sim também sai; sem atributo, segue lead', () => {
  assert.equal(ehNaoLead([], { interno: 'sim' }), true);
  assert.equal(ehNaoLead([], { interno: true }), true);
  assert.equal(ehNaoLead([], { interno: 'não' }), false);
  assert.equal(conversaNaoEhLead({ labels: [], meta: { sender: { custom_attributes: { interno: 'true' } } } }), true);
  assert.equal(conversaNaoEhLead({ labels: ['quente'], meta: { sender: {} } }), false);
  assert.equal(conversaNaoEhLead(null), false);
});

test('não-lead: só a etiqueta nova conta como «nao-lead» genérica (curriculo/interno seguem as regras próprias)', () => {
  assert.equal(temEtiquetaNaoLead(['nao-lead']), true);
  assert.equal(temEtiquetaNaoLead(['curriculo']), false);
  assert.equal(temEtiquetaNaoLead(['interno']), false);
});

test('kit de conta nova cria a etiqueta nao-lead', () => {
  assert.ok((ETIQUETAS_DO_CODIGO as readonly string[]).includes(ETIQUETA_NAO_LEAD));
});
