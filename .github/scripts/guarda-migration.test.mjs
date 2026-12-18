import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { classificarArquivo, avaliar, limparSql, temRollback, migrationsDoDiff, montarResumo, ETIQUETA_APROVADO } from './guarda-migration.mjs';

const nivel = (sql) => classificarArquivo(sql).nivel;

test('CRÍTICO: DROP TABLE/SCHEMA/DATABASE, TRUNCATE, DELETE/UPDATE sem WHERE', () => {
  assert.equal(nivel('DROP TABLE "leads";'), 'CRÍTICO');
  assert.equal(nivel('DROP TABLE IF EXISTS "checkpoints" CASCADE;'), 'CRÍTICO');
  assert.equal(nivel('drop schema velho cascade;'), 'CRÍTICO');
  assert.equal(nivel('DROP DATABASE x;'), 'CRÍTICO');
  assert.equal(nivel('TRUNCATE TABLE "mensagens";'), 'CRÍTICO');
  assert.equal(nivel('TRUNCATE "a", "b";'), 'CRÍTICO');
  assert.equal(nivel('DELETE FROM "contatos";'), 'CRÍTICO');
  assert.equal(nivel('UPDATE "leads" SET "status" = \'x\';'), 'CRÍTICO');
  assert.equal(nivel('UPDATE leads l SET status = 1;'), 'CRÍTICO');
  // dentro de DO $$ … $$ conta: o código roda
  assert.equal(nivel('DO $$ BEGIN EXECUTE \'x\'; DROP TABLE "units"; END $$;'), 'CRÍTICO');
});

test('ALTO: DROP COLUMN, TYPE, RENAME, SET NOT NULL, ADD COLUMN NOT NULL sem DEFAULT, ADD CONSTRAINT sem NOT VALID', () => {
  assert.equal(nivel('ALTER TABLE "leads" DROP COLUMN "origem";'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" DROP "origem";'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "valor" TYPE DECIMAL(10,2);'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "valor" SET DATA TYPE BIGINT;'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" RENAME COLUMN "a" TO "b";'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" RENAME "a" TO "b";'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" RENAME TO "pacientes";'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "unit_id" SET NOT NULL;'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ADD COLUMN "x" TEXT NOT NULL;'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ADD CONSTRAINT "leads_unit_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id");'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" ADD CONSTRAINT "leads_x_key" UNIQUE ("x");'), 'ALTO');
  // várias cláusulas num ALTER só (o Prisma junta): a perigosa no meio é achada
  assert.equal(nivel('ALTER TABLE "leads" ADD COLUMN "a" TEXT,\nADD COLUMN "b" INTEGER NOT NULL,\nADD COLUMN "c" DECIMAL(10,2);'), 'ALTO');
});

test('MÉDIO: CREATE INDEX sem CONCURRENTLY, UPDATE/DELETE com WHERE, DROP INDEX/CONSTRAINT', () => {
  assert.equal(nivel('CREATE INDEX "leads_x_idx" ON "leads"("x");'), 'MÉDIO');
  assert.equal(nivel('CREATE UNIQUE INDEX "leads_x_key" ON "leads"("x");'), 'MÉDIO');
  assert.equal(nivel('UPDATE "units" SET "ativo" = true WHERE "id" = 3;'), 'MÉDIO');
  assert.equal(nivel('DELETE FROM "lixo" WHERE "criado_em" < now();'), 'MÉDIO');
  assert.equal(nivel('DROP INDEX "leads_x_idx";'), 'MÉDIO');
  assert.equal(nivel('ALTER TABLE "leads" DROP CONSTRAINT "leads_x_key";'), 'MÉDIO');
});

test('BAIXO: só acrescentar (o caminho seguro passa)', () => {
  assert.equal(nivel('ALTER TABLE "leads" ADD COLUMN "x" TEXT;'), 'BAIXO');
  assert.equal(nivel('ALTER TABLE "leads" ADD COLUMN "x" BOOLEAN NOT NULL DEFAULT false;'), 'BAIXO');
  assert.equal(nivel('ALTER TABLE "leads" ADD COLUMN "id2" SERIAL NOT NULL;'), 'BAIXO');
  assert.equal(nivel('CREATE INDEX CONCURRENTLY "leads_x_idx" ON "leads"("x");'), 'BAIXO');
  assert.equal(nivel('ALTER TABLE "leads" ADD CONSTRAINT "leads_unit_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") NOT VALID;'), 'BAIXO');
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "x" SET DEFAULT 0;'), 'BAIXO');
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "x" DROP NOT NULL;'), 'BAIXO');
  assert.equal(nivel('ALTER TYPE "Status" ADD VALUE \'novo\';'), 'BAIXO');
  assert.equal(nivel('ALTER INDEX "a" RENAME TO "b";'), 'BAIXO');
  assert.equal(nivel(''), 'BAIXO');
});

test('tabela criada no mesmo arquivo: FK, índice e NOT NULL nela são BAIXO (nasce vazia)', () => {
  const sql = `-- CreateTable
CREATE TABLE "lembretes" ("id" SERIAL NOT NULL, "lead_id" INTEGER, CONSTRAINT "lembretes_pkey" PRIMARY KEY ("id"));
CREATE INDEX "lembretes_lead_idx" ON "lembretes"("lead_id");
ALTER TABLE "lembretes" ADD CONSTRAINT "lembretes_lead_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "lembretes" ADD COLUMN "texto" TEXT NOT NULL;`;
  assert.equal(nivel(sql), 'BAIXO');
  // mas a FK na tabela VELHA continua ALTO
  assert.equal(nivel(sql + '\nALTER TABLE "leads" ADD CONSTRAINT "leads_l_fkey" FOREIGN KEY ("l") REFERENCES "lembretes"("id");'), 'ALTO');
});

test('comentário e texto entre aspas NÃO contam', () => {
  assert.equal(nivel('-- antes a gente fazia DROP TABLE "leads";\nALTER TABLE "leads" ADD COLUMN "x" TEXT;'), 'BAIXO');
  assert.equal(nivel('/* TRUNCATE "mensagens"; /* aninhado DROP TABLE x */ */ SELECT 1;'), 'BAIXO');
  assert.equal(nivel('INSERT INTO "notas" ("texto") VALUES (\'DELETE FROM contatos; DROP TABLE leads\');'), 'BAIXO');
  assert.equal(nivel("INSERT INTO t VALUES ('it''s DROP TABLE x');"), 'BAIXO');
  assert.equal(limparSql("a -- DROP\nb 'x'"), "a \nb ''");
});

test('bloco -- rollback: precisa ter conteúdo', () => {
  assert.equal(temRollback('DROP TABLE x;\n-- rollback: restaurar zz_bkp_x (pg_restore -t x)'), true);
  assert.equal(temRollback('-- Rollback:\n--   CREATE TABLE x (id int);\n--   INSERT INTO x SELECT * FROM zz_bkp_x;'), true);
  assert.equal(temRollback('-- rollback:\nDROP TABLE x;'), false);
  assert.equal(temRollback('-- rollback: -'), false);
  assert.equal(temRollback('DROP TABLE x; -- sem volta'), false);
});

test('gate: ALTO/CRÍTICO barra sem etiqueta E rollback; passa só com os dois', () => {
  const perigoso = [{ caminho: 'backend/prisma/migrations/1_x/migration.sql', status: 'A', sql: 'DROP TABLE "x";' }];
  const comRb = [{ ...perigoso[0], sql: 'DROP TABLE "x";\n-- rollback: pg_restore -t x do backup de antes' }];
  assert.equal(avaliar(perigoso).barra, true);
  assert.equal(avaliar(perigoso, [ETIQUETA_APROVADO]).barra, true); // etiqueta sem rollback
  assert.equal(avaliar(comRb).barra, true); // rollback sem etiqueta
  assert.equal(avaliar(comRb, ['outra']).barra, true);
  assert.equal(avaliar(comRb, [ETIQUETA_APROVADO]).barra, false);
  // MÉDIO e BAIXO nunca barram
  assert.equal(avaliar([{ ...perigoso[0], sql: 'CREATE INDEX i ON t(x);' }]).barra, false);
  assert.equal(avaliar([{ ...perigoso[0], sql: 'ALTER TABLE t ADD COLUMN x TEXT;' }]).barra, false);
  assert.equal(avaliar([]).barra, false);
  // nível geral = pior arquivo; resumo traz o nível por arquivo
  const av = avaliar([...perigoso, { caminho: 'backend/prisma/migrations/2_y/migration.sql', status: 'A', sql: 'CREATE INDEX i ON t(x);' }]);
  assert.equal(av.nivelGeral, 'CRÍTICO');
  const resumo = montarResumo(av);
  assert.match(resumo, /1_x\/migration\.sql` \| CRÍTICO/);
  assert.match(resumo, /2_y\/migration\.sql` \| MÉDIO/);
  assert.match(resumo, /BARRADO/);
});

test('git: lê SÓ migration.sql novo/alterado no diff (as antigas não entram)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guarda-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  const escreve = (c, t) => { mkdirSync(join(dir, dirname(c)), { recursive: true }); writeFileSync(join(dir, c), t); };
  try {
    g('init', '-q');
    g('config', 'user.email', 't@t');
    g('config', 'user.name', 't');
    escreve('backend/prisma/migrations/1_velha/migration.sql', 'DROP TABLE "velha";'); // antiga perigosa: não pode travar
    escreve('README.md', 'x');
    g('add', '.');
    g('commit', '-qm', 'base');
    const base = g('rev-parse', 'HEAD').trim();
    escreve('backend/prisma/migrations/2_nova/migration.sql', 'ALTER TABLE "t" ADD COLUMN "x" TEXT;');
    escreve('backend/prisma/migrations/2_nova/notas.sql', 'DROP TABLE x;'); // não é migration.sql
    escreve('backend/src/x.sql', 'TRUNCATE x;'); // fora da pasta
    g('add', '.');
    g('commit', '-qm', 'pr');
    const prev = process.cwd();
    process.chdir(dir);
    try {
      const arqs = migrationsDoDiff(base, 'HEAD');
      assert.deepEqual(arqs.map((a) => a.caminho), ['backend/prisma/migrations/2_nova/migration.sql']);
      assert.equal(avaliar(arqs).barra, false);
    } finally {
      process.chdir(prev);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('revisão do sênior (#832): DO $$, subquery/CTE, acento, SET SCHEMA, enum, $$texto$$ e E\'…\'', () => {
  // comando dentro de DO $$ … $$ conta como qualquer outro
  assert.equal(nivel('DO $$ BEGIN ALTER TABLE "leads" DROP COLUMN "x"; END $$;'), 'ALTO');
  assert.equal(nivel('DO $$ BEGIN IF EXISTS (SELECT 1 FROM t WHERE a) THEN UPDATE "leads" SET "x" = 1; END IF; END $$;'), 'CRÍTICO');
  assert.equal(nivel(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'f') THEN
    ALTER TABLE "execution_traces" ADD CONSTRAINT "f" FOREIGN KEY ("unit_id") REFERENCES "units"("id"); END IF; END $$;`), 'ALTO');
  assert.equal(nivel('DO $$ BEGIN CREATE INDEX "i" ON "leads"("x"); END $$;'), 'MÉDIO');
  // WHERE de subquery ou CTE não é o WHERE do comando
  assert.equal(nivel('UPDATE "leads" SET "unit_id" = (SELECT id FROM "units" WHERE slug = \'pbas\');'), 'CRÍTICO');
  assert.equal(nivel('WITH u AS (SELECT id FROM units WHERE ativo) DELETE FROM "leads";'), 'CRÍTICO');
  assert.equal(nivel('UPDATE t SET x = CASE WHEN a THEN 1 ELSE 2 END WHERE id = 1;'), 'MÉDIO');
  assert.equal(nivel('UPDATE t SET x = s.y FROM (SELECT * FROM s WHERE z) s WHERE t.id = s.id;'), 'MÉDIO');
  // nome com acento, SET SCHEMA, RENAME em enum
  assert.equal(nivel('ALTER TABLE "leads" ALTER COLUMN "preço" TYPE BIGINT;'), 'ALTO');
  assert.equal(nivel('ALTER TABLE "leads" SET SCHEMA arquivo;'), 'ALTO');
  assert.equal(nivel('ALTER TYPE "Status" RENAME VALUE \'novo\' TO \'aberto\';'), 'ALTO');
  // texto em $$…$$ e E'…' não esconde o comando que vem depois
  assert.equal(nivel("INSERT INTO t VALUES ($$it's$$); DROP TABLE leads; SELECT 'x';"), 'CRÍTICO');
  assert.equal(nivel("SELECT E'\\''; DROP TABLE leads; SELECT 'x';"), 'CRÍTICO');
  // $tag$…$tag$ é lido como código (não dá para saber se é corpo de DO ou texto): erra para o lado seguro
  assert.equal(nivel('INSERT INTO notas VALUES ($t$DROP TABLE leads$t$);'), 'CRÍTICO');
});
