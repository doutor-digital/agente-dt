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

test('a clínica de demonstração fica DESLIGADA (não «seco») na demora, na demora da equipe e na menção — com o nome antigo E depois de a persona renomeá-la', async () => {
  const U = await import('../chatwoot-unidades.js');
  const { modoDaDemora, modoDaDemoraEquipe, modoDaMencao } = await import('./gerente.js');
  const base = { contaId: 2, subdominio: 'demo', prefixoModelos: 'demo_', usuarioCelularId: null, gerenteId: null, metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, envSufixo: 'DEMO', caixas: [{ id: 6, tipo: 'evolution' as const, instanciaEvolution: 'demo-hortolandia' }] };
  const dados = { nome: 'x', cidade: 'x', endereco: 'x', mapa: 'https://x.exemplo' };
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, { ...base, slug: 'demo-hortolandia', dadosModelos: { ...dados, demo: true } }, { ...base, slug: 'outra-conta-2', contaId: 9, prefixoModelos: 'outr_', caixas: [{ id: 99, tipo: 'cloud' as const }], dadosModelos: dados }]);
  try {
    const env = { CHATWOOT_DEMORA_SLUGS: '*', CHATWOOT_DEMORA_EQUIPE_SLUGS: '*', CHATWOOT_AVISO_MENCAO_SLUGS: '*' };
    for (const slug of ['clinica-demonstracao', 'demo-hortolandia', 'demo-sem-configuracao']) {
      assert.equal(modoDaDemora(slug, env), 'desligado', slug);
      assert.equal(modoDaDemoraEquipe(slug, env), 'desligado', slug);
      assert.equal(modoDaMencao(slug, env), 'desligado', slug);
    }
    assert.equal(modoDaDemora('outra-conta-2', env), 'ligado', 'unidade de verdade não é afetada');
  } finally {
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});
