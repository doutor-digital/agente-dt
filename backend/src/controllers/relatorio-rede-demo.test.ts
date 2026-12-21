/** A clínica de DEMONSTRAÇÃO (franquia de mentira) nunca entra no relatório da rede, mesmo ativa e com franquia (a persona a grava com spineEnabled e token de mentira). */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const { prisma } = await import('../lib/prisma.js');
const U = await import('../lib/chatwoot-unidades.js');
const { unidadesDoRelatorio } = await import('./relatorio-rede.controller.js');

const linha = (slug: string, spineBaseUrl = 'https://franquia.exemplo.com.br') => ({ slug, name: slug, isActive: true, spineEnabled: true, spineToken: `token-${slug}`, spineBaseUrl, kommoSubdomain: slug, kommoAccessToken: 'x' });

test('unidadesDoRelatorio: a unidade com demo:true fica de fora do relatório da rede; a de verdade segue', async () => {
  const base = { subdominio: null, prefixoModelos: 'ab_', usuarioCelularId: null, gerenteId: null, metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, envSufixo: 'AB', caixas: [{ id: 6, tipo: 'evolution' as const, instanciaEvolution: 'demo' }] };
  const dados = { nome: 'x', cidade: 'x', endereco: 'x', mapa: 'https://x.exemplo' };
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, { ...base, slug: 'demo-hortolandia', contaId: 2, dadosModelos: { ...dados, demo: true } }]);
  const original = prisma.unit.findMany;
  (prisma.unit as any).findMany = async () => [linha('demo-hortolandia'), linha('doutor-hernia-teste')];
  try {
    const r = await unidadesDoRelatorio(null);
    const slugs = [...r.escolhidas, ...r.semFranquia].map((u: any) => u.slug);
    assert.ok(slugs.includes('doutor-hernia-teste'));
    assert.equal(slugs.includes('demo-hortolandia'), false);
  } finally {
    (prisma.unit as any).findMany = original;
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});

test('a trava não depende da configuração em memória: slug «demo-…» ou franquia «.invalid» também ficam de fora (configuração vazia, fora do ar ou sem demo:true)', async () => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]); // nenhuma unidade de demonstração carregada
  const original = prisma.unit.findMany;
  (prisma.unit as any).findMany = async () => [
    linha('demo-hortolandia'),
    linha('clinica-demonstracao'),
    linha('qualquer-nome', 'https://agenda-demonstracao.invalid'),
    linha('clinica-demo'),
    linha('doutor-hernia-teste'),
  ];
  try {
    const r = await unidadesDoRelatorio(null);
    const slugs = [...r.escolhidas, ...r.semFranquia].map((u: any) => u.slug);
    assert.deepEqual(slugs, ['doutor-hernia-teste']);
  } finally {
    (prisma.unit as any).findMany = original;
  }
});

test('ehDemonstracaoPeloCadastro: só os três sinais; clínica de verdade e URL quebrada não', () => {
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: 'demo-x' }), true);
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: 'x-demo' }), true);
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: 'a', spineBaseUrl: 'https://agenda.INVALID' }), true);
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: 'doutor-hernia-salto', spineBaseUrl: 'https://app-api-prod.doutorhernia.com.br' }), false);
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: 'demonstracao-real-ltda', spineBaseUrl: 'não é url' }), false);
  assert.equal(U.ehDemonstracaoPeloCadastro({ slug: null, spineBaseUrl: null }), false);
});
