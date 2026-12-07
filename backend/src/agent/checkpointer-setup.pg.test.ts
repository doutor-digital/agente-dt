/**
 * O `setup()` do checkpointer no boot não pode esperar por lock de tabela: com `lock_timeout = 0` (produção) um pg_dump segurando
 * `checkpoint_writes` deixaria o ALTER da migration v5 na fila, e toda a Sofia parada atrás dele. Aqui um Postgres de verdade, uma
 * transação segurando a tabela, e o boot tem que FALHAR RÁPIDO (55P03) em vez de esperar — e fechar o Pool que abriu.
 * Sem docker (ou com SEM_DOCKER=1) os testes de banco são pulados e dizem que pularam.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { subirPostgresDescartavel, type PostgresDescartavel } from '../lib/pg-descartavel.js';
import { LOCK_TIMEOUT_SETUP_MS, aplicarMigrationsDoCheckpointer, urlComLockTimeout } from './checkpointer-setup.js';

const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): o teto de lock do setup() não foi provado contra um Postgres de verdade';

let pg: PostgresDescartavel;
let indisponivel: string | null = null;
let seq = 0;

before(async () => {
  if (PULAR) return;
  try {
    pg = await subirPostgresDescartavel('pg-setup');
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): o teto de lock do setup() NÃO foi provado`;
  }
});

after(() => {
  if (!PULAR && pg) spawnSync('docker', ['rm', '-f', pg.nome], { stdio: 'ignore' });
});

test('o teto é de 5 s e vai na URL como opção de startup, preservando o resto da URL', () => {
  assert.equal(LOCK_TIMEOUT_SETUP_MS, 5000);
  const u = new URL(urlComLockTimeout('postgresql://u:p%40ss@db:5432/agente?schema=public&sslmode=disable', 5000));
  assert.equal(u.searchParams.get('options'), '-c lock_timeout=5000');
  assert.equal(u.searchParams.get('schema'), 'public');
  assert.equal(u.searchParams.get('sslmode'), 'disable');
  assert.equal(u.username, 'u');
  assert.equal(decodeURIComponent(u.password), 'p@ss');
  assert.equal(u.hostname, 'db');
  assert.equal(u.pathname, '/agente');
});

test('options que já existem na URL são preservadas (o teto é acrescentado)', () => {
  const u = new URL(urlComLockTimeout('postgresql://u:p@db:5432/agente?options=-c%20search_path%3Dx', 5000));
  assert.equal(u.searchParams.get('options'), '-c search_path=x -c lock_timeout=5000');
});

/** Banco novo, já com as tabelas e a migration v5 "por aplicar" (como produção antes do deploy). */
async function bancoComV5Pendente(): Promise<{ banco: string; psql: (sql: string) => string; url: string }> {
  assert.equal(indisponivel, null, indisponivel ?? '');
  const banco = `l${++seq}`;
  pg.psql(`CREATE DATABASE ${banco}`);
  const saver = PostgresSaver.fromConnString(pg.url(banco));
  try {
    await saver.setup();
  } finally {
    await saver.end();
  }
  const psql = (sql: string) => pg.psql(sql, banco);
  psql('DELETE FROM checkpoint_migrations WHERE v = 5');
  return { banco, psql, url: pg.url(banco) };
}

/** Outra sessão com a tabela travada (ACCESS SHARE numa transação aberta — o que o pg_dump faz), até `liberar()`. */
async function segurarTabela(banco: string): Promise<{ liberar: () => void }> {
  const filho: ChildProcess = spawn(
    'docker',
    ['exec', '-i', '-e', 'PGPASSWORD=x', pg.nome, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', banco, '-qAt', '-c', 'BEGIN; LOCK TABLE checkpoint_writes IN ACCESS SHARE MODE; SELECT pg_sleep(120);'],
    { stdio: 'ignore' },
  );
  for (let i = 0; ; i++) {
    const n = pg.psql("SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'checkpoint_writes' AND l.mode = 'AccessShareLock' AND l.pid <> pg_backend_pid()", banco);
    if (n !== '0') break;
    if (i > 40) throw new Error('a transação que segura a tabela não subiu');
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    liberar: () => {
      pg.psql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%pg_sleep(120)%'", banco);
      filho.kill();
    },
  };
}

test('com a tabela segurada por outra transação, o setup() do boot FALHA em ~lock_timeout, não espera', { skip: PULAR }, async () => {
  const { banco, psql, url } = await bancoComV5Pendente();
  const trava = await segurarTabela(banco);
  try {
    const t0 = Date.now();
    await assert.rejects(
      () => aplicarMigrationsDoCheckpointer(url, 1000),
      (err: { code?: string }) => {
        assert.equal(err.code, '55P03', 'o erro tem que ser lock_not_available');
        return true;
      },
    );
    const gasto = Date.now() - t0;
    assert.ok(gasto >= 900 && gasto < 5000, `falhou em ${gasto} ms; o esperado é ~1000 (o teto), não os 120 s da transação`);
    assert.equal(psql('SELECT max(v) FROM checkpoint_migrations'), '4', 'a migration não pode ficar marcada se o ALTER não rodou');
  } finally {
    trava.liberar();
  }
  // Liberada a tabela, o mesmo boot passa e fecha o Pool que abriu (nenhuma conexão sobra no banco).
  await aplicarMigrationsDoCheckpointer(url, 1000);
  assert.equal(psql("SELECT string_agg(v::text, ',' ORDER BY v) FROM checkpoint_migrations"), '0,1,2,3,4,5');
  assert.equal(psql("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()"), '0', 'o Pool do setup() ficou aberto');
});

test('sem ninguém segurando a tabela o setup() com teto migra normalmente e é idempotente', { skip: PULAR }, async () => {
  const { psql, url } = await bancoComV5Pendente();
  await aplicarMigrationsDoCheckpointer(url);
  await aplicarMigrationsDoCheckpointer(url);
  assert.equal(psql("SELECT string_agg(v::text, ',' ORDER BY v) FROM checkpoint_migrations"), '0,1,2,3,4,5');
});
