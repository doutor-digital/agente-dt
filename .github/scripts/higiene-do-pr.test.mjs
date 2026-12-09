import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { mudancaSemTeste, arquivoProibido, migracaoPerigosa, camposDoSchema, schemaRemocoes, analisarPr, linhasAdicionadas } from './higiene-do-pr.mjs';

const f = (...caminhos) => caminhos.map((caminho) => ({ status: 'M', caminho }));

test('(a) mexeu no agente sem teste → aviso; com teste ou eval → nada', () => {
  assert.equal(mudancaSemTeste(f('backend/src/agent/graph.ts')).length, 1);
  assert.equal(mudancaSemTeste(f('backend/src/agent/prompt-composer.ts', 'backend/src/agent/sub/x.ts')).length, 2);
  assert.equal(mudancaSemTeste(f('backend/src/controllers/webhook.controller.ts')).length, 1);
  assert.equal(mudancaSemTeste(f('backend/src/agent/graph.ts', 'backend/src/agent/graph.test.ts')).length, 0);
  assert.equal(mudancaSemTeste(f('backend/src/agent/graph.ts', 'backend/src/eval/casos.ts')).length, 0);
});

test('(a) o que não é comportamento do agente não avisa; etiqueta libera', () => {
  assert.equal(mudancaSemTeste(f('backend/src/lib/algo.ts', 'frontend/src/App.tsx', 'README.md')).length, 0);
  assert.equal(mudancaSemTeste(f('backend/src/agent/README.md')).length, 0);
  assert.equal(mudancaSemTeste(f('backend/src/agent/graph.ts'), ['sem-teste-justificado']).length, 0);
  assert.equal(mudancaSemTeste(f('backend/src/agent/graph.ts'), ['outra']).length, 1);
});

test('(b) arquivos que não entram', () => {
  assert.ok(arquivoProibido('backend/src/lib/x.ts.bak'));
  assert.ok(arquivoProibido('backend/src/lib/x.bak2.ts'));
  assert.ok(arquivoProibido('.env'));
  assert.ok(arquivoProibido('backend/.env.production'));
  assert.equal(arquivoProibido('backend/.env.example'), null);
  assert.ok(arquivoProibido('certs/doutor.p12'));
  assert.ok(arquivoProibido('chave.pem'));
  assert.ok(arquivoProibido('scratchpad/a.md'));
  assert.ok(arquivoProibido('docs/graphify-out/graph.json'));
  assert.ok(arquivoProibido('docs/grande.bin', 2 * 1024 * 1024));
  assert.equal(arquivoProibido('docs/ok.md', 1000), null);
  assert.equal(arquivoProibido('backend/src/lib/ambiente.ts'), null);
});

test('(c) SQL perigoso nas linhas adicionadas', () => {
  const l = (texto) => ({ arquivo: 'backend/prisma/migrations/2026_x/migration.sql', linha: 3, texto });
  for (const t of ['DROP TABLE "A";', 'alter table "A" drop column "b";', 'ALTER TABLE "A" ALTER COLUMN "b" TYPE TEXT;', 'ALTER TABLE "A" ALTER COLUMN "b" SET NOT NULL;', 'TRUNCATE "A";', 'delete from "A" where x = 1;']) {
    assert.equal(migracaoPerigosa([l(t)]).length, 1, t);
  }
  for (const t of ['ALTER TABLE "A" ADD COLUMN "b" TEXT;', 'CREATE INDEX "i" ON "A"("b");', '-- DROP TABLE "A" (comentário)', 'ALTER TABLE "A" ALTER COLUMN "b" DROP NOT NULL;']) {
    assert.equal(migracaoPerigosa([l(t)]).length, 0, t);
  }
  assert.equal(migracaoPerigosa([{ arquivo: 'outro/x.sql', linha: 1, texto: 'DROP TABLE a;' }]).length, 0);
});

const SCHEMA_ANTES = `model Unit {
  id Int @id
  nome String
  leads Lead[]
  @@index([nome])
}
model Lead {
  id Int @id
  unitId Int
  unit Unit @relation(fields: [unitId], references: [id])
  telefone String?
  idade Int
}
`;

test('(c) schema: campo removido, tipo mudado, model removido; relação não conta', () => {
  assert.deepEqual(Object.keys(camposDoSchema(SCHEMA_ANTES).Lead), ['id', 'unitId', 'telefone', 'idade']);
  const depois = SCHEMA_ANTES.replace('  telefone String?\n', '').replace('idade Int', 'idade String').replace('  leads Lead[]\n', '');
  const a = schemaRemocoes(SCHEMA_ANTES, depois);
  assert.equal(a.length, 2);
  assert.match(a[0].texto, /Lead\.telefone REMOVIDO/);
  assert.match(a[1].texto, /Lead\.idade mudou de Int para String/);
  assert.equal(schemaRemocoes(SCHEMA_ANTES, SCHEMA_ANTES.replace('model Lead {', 'model Lead {\n  novo String?')).length, 0);
  assert.match(schemaRemocoes(SCHEMA_ANTES, SCHEMA_ANTES.split('model Lead')[0])[0].texto, /model Lead REMOVIDO/);
});

test('linhasAdicionadas dá o número da linha nova', () => {
  const d = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,0 +5,2 @@\n+a\n+b\n';
  assert.deepEqual(linhasAdicionadas(d).map((x) => x.linha), [5, 6]);
});

test('de ponta a ponta num repositório de mentira', () => {
  const dir = mkdtempSync(join(tmpdir(), 'higiene-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  const escreve = (c, t) => {
    mkdirSync(dirname(join(dir, c)), { recursive: true });
    writeFileSync(join(dir, c), t);
  };
  try {
    g('init', '-q', '-b', 'main');
    escreve('backend/prisma/schema.prisma', SCHEMA_ANTES);
    escreve('README.md', 'x');
    g('add', '-A');
    g('commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD');
    escreve('backend/prisma/schema.prisma', SCHEMA_ANTES.replace('  telefone String?\n', ''));
    escreve('backend/prisma/migrations/20261209_x/migration.sql', 'ALTER TABLE "Lead" DROP COLUMN "telefone";\n');
    escreve('backend/src/agent/graph.ts', 'export {};\n');
    escreve('backend/src/lib/velho.ts.bak', 'x');
    escreve('backend/grande.bin', 'x'.repeat(1024 * 1024 + 10));
    g('add', '-A');
    g('commit', '-q', '-m', 'pr');
    const achados = analisarPr({ base, head: 'HEAD', etiquetas: [], cwd: dir });
    const tipos = achados.map((a) => a.tipo).sort();
    assert.deepEqual(tipos, ['migracao', 'proibido', 'proibido', 'schema', 'sem-teste']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
