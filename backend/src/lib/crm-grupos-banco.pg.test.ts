/**
 * O banco REAL dos Grupos (Postgres de verdade): a migration, as consultas em SQL puro (última por grupo, não lidas por pessoa, autores sem foto, leitura que nunca volta atrás) e as chaves únicas.
 * Só roda com `GRUPOS_TESTE_PG=1` e um `DATABASE_URL` que aponta para um Postgres com a migration `20261215120000_crm_grupos` aplicada (o passo «Postgres de verdade» do CI faz `migrate deploy` antes).
 * Cada rodada usa uma CONTA própria (número aleatório) e apaga só as linhas dela no fim. Tudo INVENTADO (o repositório é público).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const LIGADO = process.env.GRUPOS_TESTE_PG === '1';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { bancoDosGrupos: B } = await import('./crm-grupos-banco.js');
const { prisma } = await import('./prisma.js');
const opcoes = { skip: LIGADO ? false : 'GRUPOS_TESTE_PG!=1 (precisa de Postgres de verdade)' };

const CONTA = 900_000 + Math.floor(Math.random() * 90_000);
const U = 'unidade-de-teste';
const G1 = '120363000000000001@g.us';
const G2 = '120363000000000002@g.us';
const agora = Date.now();
const msg = (g: string, id: string, segAtras: number, extra: Record<string, unknown> = {}) => ({
  waId: id, grupoJid: g, deMim: false, autorChave: '5594900000001', autorNome: 'Maria', tipo: 'texto' as const, texto: `t ${id}`, arquivoNome: null, mime: null, tamanho: null, citada: null, enviadaEm: new Date(agora - segAtras * 1000), ...extra,
});

after(async () => {
  if (LIGADO) {
    for (const t of ['crmGrupoMensagem', 'crmGrupoLeitura', 'crmGrupoFoto', 'crmGrupoMidia', 'crmGrupo'] as const) await (prisma[t] as unknown as { deleteMany(a: unknown): Promise<unknown> }).deleteMany({ where: { contaId: CONTA } });
  }
  await prisma.$disconnect();
});

test('PG: grupo — liga, desliga, lista os ligados (de todas as contas) e a chave é conta+unidade+jid', opcoes, async () => {
  const g = await B.salvarGrupo({ contaId: CONTA, unidade: U, jid: G1, nome: 'Um', participantes: 5 }, { ligado: true, por: 'Ana (1)', agora: new Date(agora - 86_400_000) });
  assert.equal(g.ligado, true);
  await B.salvarGrupo({ contaId: CONTA, unidade: U, jid: G2, nome: 'Dois', participantes: 7 }, null);
  assert.deepEqual((await B.todosLigados()).filter((x) => x.contaId === CONTA).map((x) => x.jid), [G1]);
  const des = await B.salvarGrupo({ contaId: CONTA, unidade: U, jid: G1, nome: 'Um', participantes: 6 }, { ligado: false, por: 'Ana (1)', agora: new Date(agora) });
  assert.equal(des.ligado, false);
  assert.equal(des.participantes, 6);
  await B.salvarGrupo({ contaId: CONTA, unidade: U, jid: G1, nome: 'Um', participantes: 6 }, { ligado: true, por: 'Ana (1)', agora: new Date(agora - 86_400_000) });
  assert.equal((await B.grupos(CONTA, U)).length, 2);
  await B.marcarImportado(CONTA, U, G1, new Date());
  assert.ok((await B.grupos(CONTA, U)).find((x) => x.jid === G1)!.importadoEm);
});

test('PG: mensagens — gravar sem duplicar, ordem, antes/depois, última por grupo, mensagem enviada pelo CRM', opcoes, async () => {
  const n1 = await B.gravarMensagens(CONTA, U, [msg(G1, 'm1', 300), msg(G1, 'm2', 200), msg(G1, 'm3', 100, { citada: { autor: '5594900000002', texto: 'oi' } }), msg(G2, 'x1', 50)]);
  assert.equal(n1, 4);
  assert.equal(await B.gravarMensagens(CONTA, U, [msg(G1, 'm2', 200), msg(G1, 'm4', 10, { deMim: true, autorChave: null, autorNome: null })]), 1, 'o id repetido não entra; o novo entra');
  const todas = await B.mensagens(CONTA, U, G1, { limite: 10 });
  assert.deepEqual(todas.map((m) => m.waId), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(todas[2]!.citada, { autor: '5594900000002', texto: 'oi' });
  assert.deepEqual((await B.mensagens(CONTA, U, G1, { limite: 2 })).map((m) => m.waId), ['m3', 'm4'], 'sem filtro: as 2 mais NOVAS, em ordem de tempo');
  assert.deepEqual((await B.mensagens(CONTA, U, G1, { antes: todas[2]!.enviadaEm, limite: 10 })).map((m) => m.waId), ['m1', 'm2', 'm3'], 'antes = inclui o segundo da fronteira (a tela tira a repetida)');
  assert.deepEqual((await B.mensagens(CONTA, U, G1, { depois: todas[1]!.enviadaEm, limite: 10 })).map((m) => m.waId), ['m3', 'm4']);
  assert.deepEqual((await B.mensagens(CONTA, U, G1, { depois: todas[0]!.enviadaEm, limite: 2 })).map((m) => m.waId), ['m2', 'm3'], 'com depois: as mais ANTIGAS depois do ponto');
  const ult = await B.ultimaPorGrupo(CONTA, U, [G1, G2, '120363000000000099@g.us']);
  assert.equal(ult.get(G1)!.waId, 'm4');
  assert.equal(ult.get(G2)!.waId, 'x1');
  assert.equal(ult.size, 2);
  assert.equal((await B.ultimaPorGrupo(CONTA, U, [])).size, 0);
  assert.equal((await B.ultimaPorGrupo(CONTA + 1, U, [G1])).size, 0, 'outra conta não enxerga');
  // a equipe responde: grava; o eco da Evolution chegando antes ou depois só acrescenta quem mandou
  await B.gravarEnviada(CONTA, U, msg(G1, 'env1', 5, { deMim: true, autorChave: null, autorNome: null }), { id: 2, nome: 'Bia' });
  await B.gravarMensagens(CONTA, U, [msg(G1, 'env1', 5, { deMim: true, autorChave: null, autorNome: null })]);
  await B.gravarMensagens(CONTA, U, [msg(G1, 'eco1', 4, { deMim: true, autorChave: null, autorNome: null })]);
  await B.gravarEnviada(CONTA, U, msg(G1, 'eco1', 4, { deMim: true, autorChave: null, autorNome: null }), { id: 5, nome: 'Cida' });
  const m = await B.mensagens(CONTA, U, G1, { limite: 20 });
  assert.equal(m.filter((x) => x.waId === 'env1').length, 1);
  assert.deepEqual([m.find((x) => x.waId === 'env1')!.porNome, m.find((x) => x.waId === 'env1')!.origem], ['Bia', 'crm']);
  assert.deepEqual([m.find((x) => x.waId === 'eco1')!.porNome, m.find((x) => x.waId === 'eco1')!.origem], ['Cida', 'crm']);
  assert.equal((await B.mensagem(CONTA, U, G1, 'm1'))!.waId, 'm1');
  assert.equal(await B.mensagem(CONTA, U, G1, 'nao-existe'), null);
});

test('PG: não lidas por PESSOA — a base é «ligado em» (a história antiga não conta), nossa mensagem não conta, grupo desligado não conta, e marcar como lido nunca volta atrás', opcoes, async () => {
  // G1 foi ligado há 1 dia: todas as mensagens acima são mais novas que isso. Dos outros (não deMim): m1, m2, m3 (m4, env1 e eco1 são nossas)
  assert.equal((await B.naoLidas(CONTA, U, 1)).get(G1), 3);
  assert.equal((await B.naoLidas(CONTA, U, 1)).get(G2), undefined, 'G2 não está ligado');
  const m2 = (await B.mensagem(CONTA, U, G1, 'm2'))!;
  await B.marcarLida(CONTA, U, 1, G1, m2.enviadaEm);
  assert.equal((await B.naoLidas(CONTA, U, 1)).get(G1), 1, 'só m3 depois de m2');
  assert.equal((await B.naoLidas(CONTA, U, 2)).get(G1), 3, 'a leitura é de cada pessoa');
  await B.marcarLida(CONTA, U, 1, G1, new Date(agora - 400_000));
  assert.equal((await B.naoLidas(CONTA, U, 1)).get(G1), 1, 'uma leitura mais velha NÃO volta atrás (GREATEST)');
  await B.marcarLida(CONTA, U, 1, G1, new Date(agora));
  assert.equal((await B.naoLidas(CONTA, U, 1)).get(G1), undefined);
  assert.equal((await B.naoLidas(CONTA + 1, U, 1)).size, 0);
});

test('PG: fotos — grava com bytes, «sem foto» e «falha» vencem em prazos diferentes, e a lista de autores sem foto só traz grupo ligado e telefone (não lid, não nossa)', opcoes, async () => {
  await B.gravarMensagens(CONTA, U, [msg(G1, 'f1', 20, { autorChave: '5594900000007' }), msg(G1, 'f2', 19, { autorChave: '5594900000008' }), msg(G1, 'f3', 18, { autorChave: 'lid:123456789012' }), msg(G2, 'f4', 17, { autorChave: '5594900000009' })]);
  const dia = 86_400_000;
  const sem = async () => (await B.autoresSemFoto(CONTA, U, new Date(agora), 7 * dia, dia, 50)).sort();
  assert.deepEqual(await sem(), ['p:5594900000001', 'p:5594900000007', 'p:5594900000008'], 'G2 está desligado; lid não tem foto; a de outra pessoa não conta');
  await B.gravarFoto(CONTA, 'p:5594900000007', { estado: 'ok', bytes: Buffer.from([1, 2, 3]), mime: 'image/jpeg', consultadaEm: new Date(agora) });
  await B.gravarFoto(CONTA, 'p:5594900000008', { estado: 'sem', bytes: null, mime: null, consultadaEm: new Date(agora - 3 * dia) });
  await B.gravarFoto(CONTA, 'p:5594900000001', { estado: 'falha', bytes: null, mime: null, consultadaEm: new Date(agora - 2 * dia) });
  assert.deepEqual(await sem(), ['p:5594900000001'], '«falha» de 2 dias venceu (1 dia); «sem foto» de 3 dias ainda vale (7)');
  const f = await B.foto(CONTA, 'p:5594900000007');
  assert.deepEqual([f!.estado, [...f!.bytes!], f!.mime], ['ok', [1, 2, 3], 'image/jpeg']);
  assert.deepEqual([...(await B.fotosComBytes(CONTA, ['p:5594900000007', 'p:5594900000008', 'p:5594900000001']))], ['p:5594900000007'], 'só quem tem foto de verdade');
  await B.gravarFoto(CONTA, 'p:5594900000007', { estado: 'ok', bytes: Buffer.from([9]), mime: 'image/png', consultadaEm: new Date(agora) });
  assert.deepEqual([...(await B.foto(CONTA, 'p:5594900000007'))!.bytes!], [9], 'regravar troca (upsert)');
  assert.equal(await B.foto(CONTA + 1, 'p:5594900000007'), null);
});

test('PG: mídia — grava e regrava o mesmo arquivo sem duplicar', opcoes, async () => {
  assert.equal(await B.midia(CONTA, U, G1, 'm1'), null);
  await B.gravarMidia(CONTA, U, G1, 'm1', { mime: 'image/jpeg', nome: 'a.jpg', bytes: Buffer.from('abc') });
  await B.gravarMidia(CONTA, U, G1, 'm1', { mime: 'image/png', nome: 'b.png', bytes: Buffer.from('abcd') });
  const m = await B.midia(CONTA, U, G1, 'm1');
  assert.deepEqual([m!.mime, m!.nome, m!.bytes.toString()], ['image/png', 'b.png', 'abcd']);
  assert.equal(await prisma.crmGrupoMidia.count({ where: { contaId: CONTA } }), 1);
});
