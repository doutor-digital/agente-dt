process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-tamanho-suficiente-123456';

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { grupoDaDemora } = await import('./gerente.js');

test('grupoDaDemora: lê o grupo da unidade de CRM_DEMORA_GRUPOS (várias unidades, separadas por ; ou ,)', () => {
  const env = { CRM_DEMORA_GRUPOS: 'uni-a=111-222@g.us; uni-b = 333@g.us,uni-c=444@g.us' };
  assert.equal(grupoDaDemora('uni-a', env), '111-222@g.us');
  assert.equal(grupoDaDemora('uni-b', env), '333@g.us');
  assert.equal(grupoDaDemora('uni-c', env), '444@g.us');
});

test('grupoDaDemora: sem entrada, variável vazia ou id que não é de grupo = null (vale o caminho de sempre)', () => {
  assert.equal(grupoDaDemora('uni-a', {}), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: '' }), null);
  assert.equal(grupoDaDemora('uni-x', { CRM_DEMORA_GRUPOS: 'uni-a=111@g.us' }), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: 'uni-a=5594999990000' }), null, 'telefone não vale como grupo');
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: 'uni-a=111@s.whatsapp.net' }), null);
  assert.equal(grupoDaDemora('uni-a', { CRM_DEMORA_GRUPOS: 'uni-a' }), null);
});
