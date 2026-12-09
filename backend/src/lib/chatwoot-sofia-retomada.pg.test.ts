/**
 * A marca da «Sofia retoma» (`marcarComTrava`) contra um Postgres de verdade — descartável.
 *
 * Por quê. A garantia «nunca duas mensagens ao mesmo paciente» e o teto de 30 por unidade a cada 24 h dependem de `pg_advisory_xact_lock` + leitura + gravação na MESMA transação.
 * Com um banco falso em memória a corrida não existe: só dois processos de verdade (dois pools) disputando provam que o lock segura.
 *
 * Como. Mesmo molde de `franquia-indice-telefones.pg.test.ts`: sobe `postgres:16-alpine` em porta aleatória, cria o esquema com `prisma db push` e derruba o contêiner no fim. Sem
 * docker, ou com SEM_DOCKER=1, o arquivo é pulado — e diz que pulou. O relógio da marca é o do BANCO (`select now()`), nunca o do Node: o teste não depende do relógio falso.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { POR_UNIDADE_POR_DIA, TIPO_DA_MARCA, TIPO_DA_MARCA_SECA } from './chatwoot-sofia-retomada.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): a trava da marca não foi provada contra um Postgres de verdade';

const nome = `pg-retomada-${randomUUID().slice(0, 8)}`;
let a: PrismaClient;
let b: PrismaClient;
let marcarComTrava: typeof import('./chatwoot-sofia-retomada-worker.js').marcarComTrava;
type Banco = Parameters<typeof import('./chatwoot-sofia-retomada-worker.js').marcarComTrava>[0];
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
    // 45 transações esperando o mesmo lock da unidade seguram conexões: espera e prazo folgados para o runner pequeno não falhar por tempo (e sim só se o lock falhar)
    const opcoes = { datasourceUrl: url, transactionOptions: { maxWait: 30_000, timeout: 60_000 } };
    a = new PrismaClient(opcoes);
    b = new PrismaClient(opcoes);
    ({ marcarComTrava } = await import('./chatwoot-sofia-retomada-worker.js'));
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): a trava da marca NÃO foi provada contra um banco de verdade`;
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  }
});

after(async () => {
  if (PULAR) return;
  await a?.$disconnect().catch(() => undefined);
  await b?.$disconnect().catch(() => undefined);
  spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
});

/** o «agora» do BANCO, que é o relógio que carimba a marca (`criado_em`) */
const agoraDoBanco = async () => (await a.$queryRaw<Array<{ agora: Date }>>`select now() as agora`)[0]!.agora.getTime();
const marca = (slug: string, conversa: number, tipo: string = TIPO_DA_MARCA) => ({ slug, conversa, tipo, nome: 'cartao-no-kommo', detalhe: '501|11min|cx10' });

test('marcarComTrava contra Postgres: 8 disputas por conversa (2 pools) → UMA marca gravada, nunca duas', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  for (let conversa = 1; conversa <= 20; conversa++) {
    const agora = await agoraDoBanco();
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => marcarComTrava((i % 2 ? a : b) as unknown as Banco, marca('unidade-pg-a', conversa), agora)));
    assert.equal(rs.filter((r) => r === 'gravada').length, 1, `conversa ${conversa}: ${JSON.stringify(rs)}`);
    assert.equal(rs.filter((r) => r === 'ja-retomada').length, 7);
    assert.equal(await a.sofiaEvento.count({ where: { unitSlug: 'unidade-pg-a', conversa } }), 1);
  }
});

test('marcarComTrava contra Postgres: o teto de 30 por unidade vale ENTRE conversas disputando em dois pools (a trava da unidade)', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const agora = await agoraDoBanco();
  // 45 conversas diferentes da MESMA unidade, todas ao mesmo tempo, metade em cada pool: sem a trava da unidade, as contagens simultâneas passariam de 30
  const rs = await Promise.all(Array.from({ length: 45 }, (_, i) => marcarComTrava((i % 2 ? a : b) as unknown as Banco, marca('unidade-pg-teto', 1000 + i), agora)));
  assert.equal(rs.filter((r) => r === 'gravada').length, POR_UNIDADE_POR_DIA, JSON.stringify(rs.reduce<Record<string, number>>((m, r) => ({ ...m, [r]: (m[r] ?? 0) + 1 }), {})));
  assert.equal(rs.filter((r) => r === 'teto-da-unidade-por-dia').length, 45 - POR_UNIDADE_POR_DIA);
  assert.equal(await a.sofiaEvento.count({ where: { unitSlug: 'unidade-pg-teto', tipo: TIPO_DA_MARCA } }), POR_UNIDADE_POR_DIA);
});

test('marcarComTrava contra Postgres: a marca real barra o seco; a seca só barra o seco; o teto conta o tipo do próprio modo', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const agora = await agoraDoBanco();
  assert.equal(await marcarComTrava(a as unknown as Banco, marca('unidade-pg-modo', 1, TIPO_DA_MARCA_SECA), agora), 'gravada');
  assert.equal(await marcarComTrava(a as unknown as Banco, marca('unidade-pg-modo', 1, TIPO_DA_MARCA_SECA), agora), 'ja-retomada', 'o seco não anota duas vezes');
  assert.equal(await marcarComTrava(a as unknown as Banco, marca('unidade-pg-modo', 1, TIPO_DA_MARCA), agora), 'gravada', 'a marca seca não barra a real');
  assert.equal(await marcarComTrava(b as unknown as Banco, marca('unidade-pg-modo', 1, TIPO_DA_MARCA_SECA), agora), 'ja-retomada', 'a real barra o seco');
});
