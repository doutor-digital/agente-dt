/**
 * A marca da «espera perdida» (`marcarEspera`) contra um Postgres de verdade — descartável. Mesmo molde de `chatwoot-sofia-retomada.pg.test.ts`: com um banco falso em memória a corrida não existe;
 * só dois pools de verdade disputando provam que o `pg_advisory_xact_lock` + leitura + gravação na MESMA transação seguram. Sem docker, ou com SEM_DOCKER=1, o arquivo é pulado — e diz que pulou.
 * O relógio é o do BANCO (`select now()`), nunca o do Node.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { NOME_ATENDIDA, TIPO_DA_ESPERA_PERDIDA } from './chatwoot-espera-perdida.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): a trava da marca da espera perdida não foi provada contra um Postgres de verdade';

const nome = `pg-espera-${randomUUID().slice(0, 8)}`;
let a: PrismaClient;
let b: PrismaClient;
let marcarEspera: typeof import('./chatwoot-espera-perdida-worker.js').marcarEspera;
type Banco = Parameters<typeof import('./chatwoot-espera-perdida-worker.js').marcarEspera>[0];
let indisponivel: string | null = null;

before(async () => {
  if (PULAR) return;
  try {
    execFileSync('docker', ['run', '-d', '--rm', '--name', nome, '-e', 'POSTGRES_PASSWORD=x', '-p', '127.0.0.1::5432', 'postgres:16-alpine'], { stdio: 'ignore' });
    const porta = execFileSync('docker', ['port', nome, '5432/tcp']).toString().trim().split('\n')[0].split(':').pop();
    for (let i = 0; ; i++) {
      const r = spawnSync('docker', ['exec', nome, 'psql', '-U', 'postgres', '-tAc', 'select 1'], { stdio: 'ignore' });
      if (r.status === 0) break;
      if (i > 60) throw new Error('postgres descartável não subiu em 30 s');
      await new Promise((r2) => setTimeout(r2, 500));
    }
    const url = `postgresql://postgres:x@127.0.0.1:${porta}/postgres`;
    process.env.DATABASE_URL = url;
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], { cwd: BACKEND, env: process.env, stdio: 'ignore' });
    const opcoes = { datasourceUrl: url, transactionOptions: { maxWait: 30_000, timeout: 60_000 } };
    a = new PrismaClient(opcoes);
    b = new PrismaClient(opcoes);
    ({ marcarEspera } = await import('./chatwoot-espera-perdida-worker.js'));
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): a trava da marca da espera perdida NÃO foi provada contra um banco de verdade`;
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  }
});

after(async () => {
  if (PULAR) return;
  await a?.$disconnect().catch(() => undefined);
  await b?.$disconnect().catch(() => undefined);
  spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
});

const agoraDoBanco = async () => (await a.$queryRaw<Array<{ agora: Date }>>`select now() as agora`)[0]!.agora.getTime();
const marca = (slug: string, conversa: number, desde: Date) => ({ slug, conversa, nome: NOME_ATENDIDA, detalhe: '501|3min|cx10', desde });

test('marcarEspera contra Postgres: 8 disputas por conversa (2 pools) → UMA marca gravada, nunca duas', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  for (let conversa = 1; conversa <= 15; conversa++) {
    const desde = new Date((await agoraDoBanco()) - 3 * 60_000);
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => marcarEspera((i % 2 ? a : b) as unknown as Banco, marca('unidade-pg-espera', conversa, desde))));
    assert.equal(rs.filter((r) => r === 'gravada').length, 1, `conversa ${conversa}: ${JSON.stringify(rs)}`);
    assert.equal(rs.filter((r) => r === 'ja-houve').length, 7);
    assert.equal(await a.sofiaEvento.count({ where: { unitSlug: 'unidade-pg-espera', conversa, tipo: TIPO_DA_ESPERA_PERDIDA } }), 1);
  }
});

test('marcarEspera contra Postgres: linha de OUTRA rodada (evento ou resposta) depois da mensagem barra; a de antes da mensagem não', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const agora = await agoraDoBanco();
  const desde = new Date(agora - 2 * 60_000);
  // evento DEPOIS da mensagem (a rodada de outro processo) barra
  await a.sofiaEvento.create({ data: { unitSlug: 'unidade-pg-linha', conversa: 1, tipo: 'decisao', nome: 'calada', criadoEm: new Date(agora - 30_000) } });
  assert.equal(await marcarEspera(b as unknown as Banco, marca('unidade-pg-linha', 1, desde)), 'ja-houve');
  // resposta gravada DEPOIS da mensagem barra
  await a.sofiaMensagem.create({ data: { messageId: 910001, conversa: 2, unitSlug: 'unidade-pg-linha', texto: 'resposta inventada', criadoEm: new Date(agora - 30_000) } });
  assert.equal(await marcarEspera(b as unknown as Banco, marca('unidade-pg-linha', 2, desde)), 'ja-houve');
  // linha de ANTES da mensagem (outra mensagem, outra rodada) não barra
  await a.sofiaEvento.create({ data: { unitSlug: 'unidade-pg-linha', conversa: 3, tipo: 'decisao', nome: 'calada', criadoEm: new Date(agora - 10 * 60_000) } });
  assert.equal(await marcarEspera(b as unknown as Banco, marca('unidade-pg-linha', 3, desde)), 'gravada');
  // a conversa de OUTRA unidade com o mesmo número não conta
  assert.equal(await marcarEspera(a as unknown as Banco, marca('unidade-pg-outra', 1, desde)), 'gravada');
});
