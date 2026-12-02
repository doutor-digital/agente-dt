/**
 * Qual conta de anúncios a unidade usa (`meta-ads-conta.ts`): tabela > ambiente > nada; a lista que o token enxerga e a recusa de id arbitrário.
 */
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ListaDeContas } from './meta-ads-conta.js';

const { acessoAmplo, contasDoToken, ehIdDeConta, nomeDeQuemEscolheu, resolverCredencialDeAnuncio, tokenDeAnuncioDaUnidadeEnv, validarEscolha } = await import('./meta-ads-conta.js');

const SLUG = 'doutor-hernia-parauapebas';
const TOKEN = 'EAAG-segredo-do-token-1234567890';

test('ordem de resolução: a conta da TABELA vale mais que a do ambiente; sem as duas, a gestão escolhe; sem token, a Doutor Digital conecta', () => {
  const env = { META_ADS_CONTA_PARAUAPEBAS: 'act_1111111111' };
  assert.deepEqual(resolverCredencialDeAnuncio(SLUG, env, TOKEN, '2222222222'), { token: TOKEN, conta: '2222222222', origem: 'tabela' });
  assert.deepEqual(resolverCredencialDeAnuncio(SLUG, env, TOKEN, null), { token: TOKEN, conta: '1111111111', origem: 'ambiente' });
  assert.deepEqual(resolverCredencialDeAnuncio(SLUG, {}, TOKEN, null), { falta: ['META_ADS_CONTA_PARAUAPEBAS'], estado: 'escolher' });
  assert.deepEqual(resolverCredencialDeAnuncio(SLUG, {}, null, null), { falta: ['META_ADS_TOKEN_PARAUAPEBAS', 'META_ADS_CONTA_PARAUAPEBAS'], estado: 'sem_token' });
  // o token do ambiente vale mais que o do banco (o jeito de sempre)
  assert.equal((resolverCredencialDeAnuncio(SLUG, { META_ADS_TOKEN_PARAUAPEBAS: 'tokEnv' }, 'tokBanco', '2222222222') as { token: string }).token, 'tokEnv');
  // conta da tabela que não é número (lixo no banco) não vale: cai para o ambiente
  assert.deepEqual(resolverCredencialDeAnuncio(SLUG, env, TOKEN, 'abc'), { token: TOKEN, conta: '1111111111', origem: 'ambiente' });
  // aceita o prefixo act_ na tabela
  assert.equal((resolverCredencialDeAnuncio(SLUG, {}, TOKEN, 'act_3333333333') as { conta: string }).conta, '3333333333');
});

test('token de anúncios: o do ambiente, senão o do banco, senão null; nome de quem escolheu sem o e-mail', () => {
  assert.equal(tokenDeAnuncioDaUnidadeEnv(SLUG, { META_ADS_TOKEN_PARAUAPEBAS: ' env ' }, 'banco'), 'env');
  assert.equal(tokenDeAnuncioDaUnidadeEnv(SLUG, {}, ' banco '), 'banco');
  assert.equal(tokenDeAnuncioDaUnidadeEnv(SLUG, {}, null), null);
  assert.equal(nomeDeQuemEscolheu('Suzanne Silva <s@dd.com>'), 'Suzanne Silva');
  assert.equal(nomeDeQuemEscolheu('Bia'), 'Bia');
  assert.ok(ehIdDeConta('123456') && !ehIdDeConta('12') && !ehIdDeConta('act_123456') && !ehIdDeConta(123456 as never));
});

const lista = (contas: Array<{ id: string; nome: string }>): (t: string) => Promise<ListaDeContas> => async () => ({ ok: true, parcial: false, contas: contas.map((c) => ({ ...c, moeda: 'BRL', situacao: 'ativa', ativa: true })) });

test('escolha: só vale id que o token DA CLÍNICA enxerga; id arbitrário (de outra clínica, inventado, malformado) é recusado', async () => {
  const minhas = lista([{ id: '1111111111', nome: 'Clínica A' }, { id: '2222222222', nome: 'Clínica B' }]);
  const ok = await validarEscolha('act_2222222222', TOKEN, minhas);
  assert.ok(ok.ok);
  assert.equal(ok.ok && ok.conta.nome, 'Clínica B');
  const alheia = await validarEscolha('9999999999', TOKEN, minhas);
  assert.ok(!alheia.ok);
  assert.equal(!alheia.ok && alheia.status, 404);
  for (const ruim of [undefined, null, '', 'abc', '12', 2222222222, { id: '1111111111' }, ['1111111111'], '1111111111; drop']) {
    const r = await validarEscolha(ruim, TOKEN, minhas);
    assert.ok(!r.ok && r.status === 400, JSON.stringify(ruim));
  }
  const semMeta = await validarEscolha('1111111111', TOKEN, async () => ({ ok: false, motivo: 'a Meta recusou o token', codigo: 'token' }));
  assert.ok(!semMeta.ok && semMeta.status === 502, 'se a Meta não responde, não grava no escuro');
});

test('token que enxerga contas DEMAIS (agência ou token dividido entre clínicas) não serve para escolher: a lista não é oferecida e a escolha é recusada (409)', async () => {
  const muitas = Array.from({ length: 11 }, (_, i) => ({ id: String(1000000000 + i), nome: `Conta ${i}` }));
  assert.equal(acessoAmplo({ contas: muitas, parcial: false }), true);
  assert.equal(acessoAmplo({ contas: muitas.slice(0, 10), parcial: false }), false, 'até 10 contas ainda é normal (o medido em produção vai de 0 a 3)');
  assert.equal(acessoAmplo({ contas: [], parcial: true }), true, 'lista cortada = acesso amplo');
  const r = await validarEscolha('1000000003', TOKEN, lista(muitas));
  assert.ok(!r.ok && r.status === 409);
  const cortada = await validarEscolha('1000000003', TOKEN, async () => ({ ok: true, parcial: true, contas: [] }));
  assert.ok(!cortada.ok && cortada.status === 409, 'sem o falso «não está na lista» quando a lista foi cortada');
});

test('lista de contas do token: nome, moeda, situação em palavras; ativas primeiro; token só no cabeçalho; lixo descartado', async () => {
  const chamadas: Array<{ url: string; h: Record<string, string> }> = [];
  const buscar = async (url: string, init: { headers: Record<string, string> }) => {
    chamadas.push({ url, h: init.headers });
    return {
      ok: true, status: 200,
      json: async () => ({ data: [
        { account_id: '3333333333', name: 'Fechada', currency: 'BRL', account_status: 101 },
        { account_id: '1111111111', name: '  Clínica   A ', currency: 'BRL', account_status: 1 },
        { account_id: 'x', name: 'sem id', currency: 'BRL', account_status: 1 },
        { id: 'act_2222222222', name: 'Dólar', currency: 'USD', account_status: 3 },
      ] }),
    };
  };
  const r = await contasDoToken(TOKEN, buscar as never);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.contas.map((c) => [c.id, c.nome, c.moeda, c.situacao, c.ativa]), [
    ['1111111111', 'Clínica A', 'BRL', 'ativa', true],
    ['2222222222', 'Dólar', 'USD', 'com pagamento pendente', false],
    ['3333333333', 'Fechada', 'BRL', 'fechada', false],
  ]);
  assert.ok(!chamadas[0]!.url.includes(TOKEN));
  assert.equal(chamadas[0]!.h.Authorization, `Bearer ${TOKEN}`);
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test('a Meta diz que há mais contas mas o link da próxima página é de outro host: a lista conta como CORTADA (parcial), não como completa', async () => {
  const buscar = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ account_id: '1111111111', name: 'A', currency: 'BRL', account_status: 1 }], paging: { next: 'https://outro-host.exemplo/proxima' } }) });
  const r = await contasDoToken(TOKEN, buscar as never);
  assert.ok(r.ok && r.parcial && r.contas.length === 1);
  assert.equal(acessoAmplo(r as never), true);
});

test('lista de contas: token recusado e rede viram motivo, sem o token', async () => {
  const recusa = await contasDoToken(TOKEN, (async () => ({ ok: false, status: 401, json: async () => ({ error: { message: `token ${TOKEN}` } }) })) as never);
  assert.ok(!recusa.ok && recusa.codigo === 'token');
  assert.ok(!JSON.stringify(recusa).includes(TOKEN));
  const rede = await contasDoToken(TOKEN, (async () => { throw new Error(`caiu ${TOKEN}`); }) as never);
  assert.ok(!rede.ok && rede.codigo === 'meta');
  assert.ok(!JSON.stringify(rede).includes(TOKEN));
});
