/** O banco do sino com o Prisma trocado por um falso: a lista (lido por aviso e «marcar tudo»), a bolinha contada no banco, «lido» só do que a pessoa vê, e o «tudo» da Doutor Digital. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { prisma } = await import('./prisma.js');
const B = await import('./crm-avisos-banco.js');
const p = prisma as unknown as { crmAviso: Record<string, (a: any) => Promise<any>>; crmAvisoLido: Record<string, (a: any) => Promise<any>>; crmAvisoMarca: Record<string, (a: any) => Promise<any>> };

const AGORA = Date.parse('2026-12-17T15:00:00Z');
const linha = (id: string, extra: Record<string, unknown> = {}) => ({ id, contaId: 1, caixaId: 10, conversaId: 5, atribuidoId: null, tipo: 'esperando', grupo: 'pacientes', alcance: 'equipe', urgente: true, titulo: 't', texto: 'x', contatoNome: 'Ana', chave: id, ocorridoEm: new Date(AGORA), criadoEm: new Date(AGORA - 60_000), lidos: [], ...extra });
const ATENDENTE = { papel: 'atendente' as const, usuarioId: 7, caixas: [10] };

function trocar<T extends Record<string, any>>(alvo: T, novos: Partial<Record<keyof T, any>>) {
  const orig = { ...alvo }; Object.assign(alvo, novos); return () => Object.assign(alvo, orig);
}

test('listarAvisos: «lido» = ela leu ESTE ou nasceu até o «marcar tudo» dela; a bolinha vem de uma contagem no banco (não dos 100 da lista); o where respeita o papel', async () => {
  const wheres: any[] = [];
  const volta = [
    trocar(p.crmAviso, {
      findMany: async (a: any) => { wheres.push(['lista', a.where, a.take]); return [linha('a1'), linha('a2', { lidos: [{ avisoId: 'a2' }] }), linha('a3', { criadoEm: new Date(AGORA - 3_600_000) })]; },
      count: async (a: any) => { wheres.push(['conta', a.where]); return 42; },
    }),
    trocar(p.crmAvisoMarca, { findMany: async () => [{ contaId: 1, usuarioId: 7, lidoAte: new Date(AGORA - 1_800_000) }] }),
  ];
  try {
    const r = await B.listarAvisos(1, ATENDENTE, AGORA);
    assert.deepEqual(r.avisos.map((a) => [a.id, a.lido]), [['a1', false], ['a2', true], ['a3', true]], 'a3 nasceu antes do «marcar tudo»');
    assert.equal(r.naoLidos, 42, 'a bolinha é a contagem do banco');
    assert.equal(wheres[0][2], B.MAX_NA_LISTA);
    const contagem = JSON.stringify(wheres[1][1]);
    assert.ok(contagem.includes('"none":{"usuarioId":7}') && contagem.includes('"gt":"' + new Date(AGORA - 1_800_000).toISOString() + '"'), contagem);
    assert.ok(JSON.stringify(wheres[0][1]).includes('"atribuidoId":7') && JSON.stringify(wheres[0][1]).includes('"caixaId":{"in":[10]}'), 'where da atendente');
    assert.ok(r.avisos.every((a) => !('atribuidoId' in a) && !JSON.stringify(a).includes('chave')), 'a resposta não leva dono nem chave interna');
  } finally { volta.forEach((v) => v()); }
});

test('marcarLidos: só entram os ids que a pessoa PODE ver (interseção com o where dela), sem repetir e no teto; nada visível = nada gravado', async () => {
  let gravados: any[] = [], consultado: any = null;
  const volta = [
    trocar(p.crmAviso, { findMany: async (a: any) => { consultado = a.where; return [{ id: 'a1' }]; } }),
    trocar(p.crmAvisoLido, { createMany: async (a: any) => { gravados = a.data; return { count: a.data.length }; } }),
  ];
  try {
    assert.equal(await B.marcarLidos(1, ATENDENTE, ['a1', 'a1', 'de-outra-clinica', '', 5 as never, 'x'.repeat(50)], AGORA), 1);
    assert.deepEqual(gravados, [{ avisoId: 'a1', usuarioId: 7 }]);
    assert.deepEqual(consultado.AND[1], { id: { in: ['a1', 'de-outra-clinica'] } }, 'lixo, vazio e id gigante nem chegam ao banco');
    assert.equal(await B.marcarLidos(1, ATENDENTE, [], AGORA), 0);
    p.crmAviso.findMany = async () => []; gravados = [];
    assert.equal(await B.marcarLidos(1, ATENDENTE, ['qualquer'], AGORA), 0); assert.deepEqual(gravados, []);
  } finally { volta.forEach((v) => v()); }
});

test('marcarTudoComoLido: a pessoa comum marca a conta aberta; a Doutor Digital marca TAMBÉM as outras contas cujo Sistema ela vê', async () => {
  const upserts: any[] = [];
  const volta = [
    trocar(p.crmAvisoMarca, { upsert: async (a: any) => { upserts.push([a.where.contaId_usuarioId.contaId, a.where.contaId_usuarioId.usuarioId, a.update.lidoAte.toISOString()]); return {}; } }),
    trocar(p.crmAviso, { findMany: async () => [{ contaId: 1 }, { contaId: 3 }] }),
  ];
  try {
    const t = new Date(AGORA);
    await B.marcarTudoComoLido(1, ATENDENTE, t);
    assert.deepEqual(upserts, [[1, 7, t.toISOString()]]);
    upserts.length = 0; await B.marcarTudoComoLido(1, { papel: 'dd', usuarioId: 9, caixas: [] }, t);
    assert.deepEqual(upserts.map((u) => [u[0], u[1]]), [[1, 9], [3, 9]]);
  } finally { volta.forEach((v) => v()); }
});
