/**
 * O avaliador automático («judge») NÃO escolhe conversa de UNIDADE DESLIGADA (`units.is_active` falso): a avaliação é uma chamada paga ao modelo.
 * Contra um Postgres de verdade (a escolha é um SQL com JOIN, que um dublê não prova). Cada caso: conversa elegível (parada há mais de 6 h, 4+
 * mensagens, sem avaliação, dentro de 30 dias) numa unidade ligada e noutra desligada. Sem docker, ou com SEM_DOCKER=1, o arquivo é pulado e diz que pulou.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { protegerContainer } from './pg-descartavel.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): a escolha do avaliador não foi provada contra um Postgres de verdade';

const nome = `pg-judge-${randomUUID().slice(0, 8)}`;
let prisma: typeof import('./prisma.js').prisma;
let candidatas: typeof import('./judge-worker.js').candidatas;
let indisponivel: string | null = null;

const horasAtras = (h: number) => new Date(Date.now() - h * 3_600_000);

before(async () => {
  if (PULAR) return;
  try {
    execFileSync('docker', ['run', '-d', '--rm', '--name', nome, '-e', 'POSTGRES_PASSWORD=x', '-p', '127.0.0.1::5432', 'postgres:16-alpine'], { stdio: 'ignore' });
    protegerContainer(nome);
    const porta = execFileSync('docker', ['port', nome, '5432/tcp']).toString().trim().split('\n')[0].split(':').pop();
    for (let i = 0; ; i++) {
      const r = spawnSync('docker', ['exec', nome, 'psql', '-U', 'postgres', '-tAc', 'select 1'], { stdio: 'ignore' });
      if (r.status === 0) break;
      if (i > 60) throw new Error('postgres descartável não subiu em 30 s');
      await new Promise((r2) => setTimeout(r2, 500));
    }
    process.env.DATABASE_URL = `postgresql://postgres:x@127.0.0.1:${porta}/postgres`;
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], { cwd: BACKEND, env: process.env, stdio: 'ignore' });
    ({ prisma } = await import('./prisma.js'));
    ({ candidatas } = await import('./judge-worker.js'));
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): a escolha do avaliador NÃO foi provada`;
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  }
});

after(async () => {
  if (PULAR) return;
  await prisma?.$disconnect().catch(() => undefined);
  spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
});

/** Banco descartável: cada caso começa sem conversa nenhuma, para não depender da ordem dos outros. */
const comecarLimpo = () => prisma.conversation.deleteMany();

async function unidade(sufixo: string, isActive: boolean) {
  return prisma.unit.create({ data: { slug: `u-${sufixo}-${randomUUID().slice(0, 6)}`, name: `u-${sufixo}`, kommoSubdomain: sufixo, isActive } });
}

/** Conversa elegível pelos critérios do avaliador: parada há `paradaHaH` horas, com 4 mensagens e sem avaliação. */
async function conversaElegivel(unitId: string, paradaHaH: number) {
  const c = await prisma.conversation.create({ data: { unitId, leadId: String(Math.floor(Math.random() * 1e9)), lastMessageAt: horasAtras(paradaHaH) } });
  await prisma.message.createMany({
    data: ['user', 'assistant', 'user', 'assistant'].map((role) => ({ conversationId: c.id, role, content: 'texto de teste' })),
  });
  return c.id;
}

test('unidade DESLIGADA não é avaliada: a conversa dela fica fora, a da unidade ligada entra', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  await comecarLimpo();
  const ligada = await unidade('ligada', true);
  const desligada = await unidade('desligada', false);
  const daLigada = await conversaElegivel(ligada.id, 8);
  const daDesligada = await conversaElegivel(desligada.id, 8);

  const ids = (await candidatas(50)).map((c) => c.id);
  assert.ok(ids.includes(daLigada), 'a unidade ligada segue sendo avaliada (o filtro não pode esvaziar a fila)');
  assert.ok(!ids.includes(daDesligada), 'a unidade desligada NÃO pode ser avaliada');
});

test('a unidade desligada não ocupa as vagas da varredura: o LIMIT vale para quem pode ser avaliada', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  await comecarLimpo();
  const ligada = await unidade('ligada2', true);
  const desligada = await unidade('desligada2', false);
  // a desligada tem as conversas MAIS RECENTES (a consulta ordena da mais nova para a mais antiga) e são mais que o teto; a da ligada é a mais antiga
  for (let i = 0; i < 3; i++) await conversaElegivel(desligada.id, 7);
  const daLigada = await conversaElegivel(ligada.id, 20);

  const ids = (await candidatas(1)).map((c) => c.id);
  assert.deepEqual(ids, [daLigada], 'com teto 1 a vaga é da unidade ligada, mesmo sendo a conversa mais antiga');
});

test('ligar a unidade de novo devolve as conversas dela à fila', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  await comecarLimpo();
  const u = await unidade('volta', false);
  const c = await conversaElegivel(u.id, 9);
  assert.ok(!(await candidatas(500)).some((x) => x.id === c));
  await prisma.unit.update({ where: { id: u.id }, data: { isActive: true } });
  assert.ok((await candidatas(500)).some((x) => x.id === c));
});
