process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-tamanho-suficiente-123456';

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { grupoDaDemora } = await import('./gerente.js');

test('grupoDaDemora: lê o grupo da unidade de CRM_DEMORA_GRUPOS (JSON {"<slug>":"<id>@g.us"}, como as outras automações por unidade)', () => {
  const env = { CRM_DEMORA_GRUPOS: '{"uni-a":"111-222@g.us","uni-c":" 444@g.us "}' };
  assert.equal(grupoDaDemora('uni-a', env), '111-222@g.us');
  assert.equal(grupoDaDemora('uni-c', env), '444@g.us', 'espaços ao redor do id não atrapalham');
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '\'{"uni-a":"111@g.us"}\'' }), '111@g.us', 'aspas simples em volta (como vem do .env) também');
});

test('grupoDaDemora: sem entrada ou variável vazia = null, sem alarde (vale o caminho de sempre)', () => {
  assert.equal(grupoDaDemora('uni-a', {}), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '' }), null);
  assert.equal(grupoDaDemora('uni-x', { CRM_DEMORA_GRUPOS: '{"uni-a":"111@g.us"}' }), null);
});

test('grupoDaDemora: entrada que existe mas não vale (telefone, JSON quebrado, formato antigo) = null — o log avisa, o caminho de sempre segue', () => {
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '{"uni-a":"5594999990000"}' }), null, 'telefone não vale como grupo');
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '{"uni-a":"111@s.whatsapp.net"}' }), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '{"uni-a":123}' }), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: 'uni-a=111@g.us' }), null, 'não é JSON');
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '["uni-a"]' }), null);
});
