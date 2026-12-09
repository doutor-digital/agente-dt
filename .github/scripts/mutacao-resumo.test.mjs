import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumir, emMarkdown } from './mutacao-resumo.mjs';

const REL = {
  files: {
    'src/lib/x.ts': {
      mutants: [
        { status: 'Killed', mutatorName: 'ConditionalExpression', replacement: 'false', location: { start: { line: 3 } } },
        { status: 'Timeout', mutatorName: 'BlockStatement', replacement: '{}', location: { start: { line: 4 } } },
        { status: 'Survived', mutatorName: 'EqualityOperator', replacement: 'a !== "desligado"', location: { start: { line: 10 } } },
        { status: 'NoCoverage', mutatorName: 'StringLiteral', replacement: '""', location: { start: { line: 2 } } },
        { status: 'CompileError', mutatorName: 'X', replacement: 'y', location: { start: { line: 1 } } },
        { status: 'Ignored', mutatorName: 'X', replacement: 'y', location: { start: { line: 1 } } },
      ],
    },
  },
};

test('nota = (mortos+timeout) / (mortos+timeout+vivos+sem cobertura); compilação e ignorados ficam fora', () => {
  const r = resumir(REL);
  assert.equal(r.mortos, 2);
  assert.equal(r.vivos, 2);
  assert.equal(r.nota, 50);
});

test('sobreviventes ordenados por arquivo e linha, com o que foi trocado', () => {
  const r = resumir(REL);
  assert.deepEqual(r.sobreviventes.map((s) => s.linha), [2, 10]);
  assert.equal(r.sobreviventes[1].trocado, 'a !== "desligado"');
});

test('mostra o trecho original a partir do source e da posição', () => {
  const rel = { files: { 'a.ts': { source: 'const a = 1;\nif (x === "ligado") {}\n', mutants: [{ status: 'Survived', mutatorName: 'EqualityOperator', replacement: 'x !== "ligado"', location: { start: { line: 2, column: 5 }, end: { line: 2, column: 19 } } }] } } };
  const r = resumir(rel);
  assert.equal(r.sobreviventes[0].original, 'x === "ligado"');
  assert.match(emMarkdown('m', r), /`x === "ligado"` \| `x !== "ligado"`/);
});

test('relatório vazio não divide por zero', () => {
  const r = resumir({ files: {} });
  assert.equal(r.nota, null);
  assert.match(emMarkdown('x', r), /Nenhum mutante válido/);
});

test('markdown traz arquivo:linha e escapa a barra vertical', () => {
  const md = emMarkdown('dedup', resumir({ files: { 'a.ts': { mutants: [{ status: 'Survived', mutatorName: 'Regex', replacement: 'a|b', location: { start: { line: 7 } } }] } } }));
  assert.match(md, /`a\.ts:7`/);
  assert.match(md, /a\\\|b/);
});
