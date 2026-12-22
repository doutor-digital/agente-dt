import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMPOS_DO_CARTAO_DA_SOFIA, definicoesQueFaltam } from './chatwoot-campos-do-cartao-sofia.js';
import { CARTAO_PADRAO } from './chatwoot-cartao-enxuto.js';

const vazio = new Set<string>();

test('conta sem nenhum: criam-se os cinco, no modelo certo (cidade e idade no contato e como cópia na conversa, queixa na conversa)', () => {
  const r = definicoesQueFaltam({ contato: vazio, conversa: vazio });
  assert.deepEqual(r.map((d) => `${d.attribute_model}:${d.attribute_key}:${d.attribute_display_type}`), ['contact_attribute:cidade:text', 'contact_attribute:idade:number', 'conversation_attribute:cidade:text', 'conversation_attribute:idade:number', 'conversation_attribute:queixa:text']);
  assert.ok(r.every((d) => d.attribute_values.length === 0 && d.attribute_display_name && d.attribute_description));
});

test('idempotente: o que a conta já tem não é criado de novo (o Trauma já tem `cidade` no contato); tudo existindo = nada a fazer', () => {
  assert.deepEqual(definicoesQueFaltam({ contato: new Set(['cidade', 'bairro']), conversa: vazio }).map((d) => `${d.attribute_model}:${d.attribute_key}`), ['contact_attribute:idade', 'conversation_attribute:cidade', 'conversation_attribute:idade', 'conversation_attribute:queixa']);
  assert.deepEqual(definicoesQueFaltam({ contato: new Set(['cidade', 'idade']), conversa: new Set(['cidade', 'idade', 'queixa']) }), []);
  // a mesma chave no OUTRO modelo não conta (`cidade` de conversa não é `cidade` de contato)
  assert.deepEqual(definicoesQueFaltam({ contato: vazio, conversa: new Set(['cidade', 'idade']) }).map((d) => `${d.attribute_model}:${d.attribute_key}`), ['contact_attribute:cidade', 'contact_attribute:idade', 'conversation_attribute:queixa']);
});

test('a queixa é a chave que o «cartão enxuto» já mostra na etapa «Sofia qualifica»; as chaves são só [a-z_]', () => {
  for (const etapa of ['Novo lead', 'Sofia qualifica', 'Esperando humano']) for (const k of ['queixa', 'cidade', 'idade']) assert.ok(CARTAO_PADRAO.etapas[etapa]!.includes(k), `${etapa} mostra ${k}`);
  for (const c of CAMPOS_DO_CARTAO_DA_SOFIA) assert.match(c.chave, /^[a-z_]+$/);
});
