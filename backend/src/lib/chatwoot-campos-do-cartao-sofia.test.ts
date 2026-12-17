import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMPOS_DO_CARTAO_DA_SOFIA, definicoesQueFaltam } from './chatwoot-campos-do-cartao-sofia.js';
import { CARTAO_PADRAO } from './chatwoot-cartao-enxuto.js';

const vazio = new Set<string>();

test('conta sem nenhum: criam-se os três, no modelo certo (cidade e idade no contato, queixa na conversa)', () => {
  const r = definicoesQueFaltam({ contato: vazio, conversa: vazio });
  assert.deepEqual(r.map((d) => `${d.attribute_model}:${d.attribute_key}:${d.attribute_display_type}`), ['contact_attribute:cidade:text', 'contact_attribute:idade:number', 'conversation_attribute:queixa:text']);
  assert.ok(r.every((d) => d.attribute_values.length === 0 && d.attribute_display_name && d.attribute_description));
});

test('idempotente: o que a conta já tem não é criado de novo (o Trauma já tem `cidade` no contato); tudo existindo = nada a fazer', () => {
  assert.deepEqual(definicoesQueFaltam({ contato: new Set(['cidade', 'bairro']), conversa: vazio }).map((d) => d.attribute_key), ['idade', 'queixa']);
  assert.deepEqual(definicoesQueFaltam({ contato: new Set(['cidade', 'idade']), conversa: new Set(['queixa']) }), []);
  // a mesma chave no OUTRO modelo não conta (`cidade` de conversa não é `cidade` de contato)
  assert.deepEqual(definicoesQueFaltam({ contato: vazio, conversa: new Set(['cidade', 'idade']) }).map((d) => d.attribute_key), ['cidade', 'idade', 'queixa']);
});

test('a queixa é a chave que o «cartão enxuto» já mostra na etapa «Sofia qualifica»; as chaves são só [a-z_]', () => {
  assert.ok(CARTAO_PADRAO.etapas['Sofia qualifica']!.includes('queixa'));
  for (const c of CAMPOS_DO_CARTAO_DA_SOFIA) assert.match(c.chave, /^[a-z_]+$/);
});
