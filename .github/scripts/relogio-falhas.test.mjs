import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerFalhas, emMarkdown } from './relogio-falhas.mjs';

const XML = `<testsuites>
<testsuite name="grupo" tests="2" failures="1">
<testcase name="ok" classname="test"/>
<testcase name="quebra &amp;quot;aspas&amp;quot; &amp; &lt;x>" classname="test" failure="1 == 2">
<failure type="testCodeFailure" message="1 == 2">
at TestContext.&lt;anonymous> (file:///runner/work/agente-dt/agente-dt/backend/src/lib/exemplo.test.ts:215:9)
</failure></testcase></testsuite>
<testcase name="solto" classname="test" failure="x"><failure type="testCodeFailure" message="x">sem pilha</failure></testcase>
<testcase name="falha conhecida" classname="test" file="/home/runner/work/a/a/backend/src/services/x.test.ts" failure="y"><skipped type="todo" message="depois"/></testcase>
<testcase name="com atributo" classname="test" file="/home/runner/work/a/a/backend/src/lib/y.test.ts" failure="z"><failure type="testCodeFailure" message="z">pilha</failure></testcase>
</testsuites>`;

test('lê só os que falharam, com arquivo e título desescapado', () => {
  const f = lerFalhas(XML);
  assert.equal(f.length, 3); // o `todo` não entra
  assert.equal(f[0].arquivo, 'src/lib/exemplo.test.ts');
  assert.equal(f[0].titulo, 'quebra "aspas" & <x>');
  assert.equal(f[1].arquivo, '(arquivo não identificado)');
  assert.equal(f[2].arquivo, 'src/lib/y.test.ts');
});

test('relatório sem falha não inventa nada', () => {
  assert.deepEqual(lerFalhas('<testsuites><testcase name="a" classname="test"/></testsuites>'), []);
  assert.match(emMarkdown([]), /Nenhum teste com falha/);
});

test('markdown corta em 40 e diz quantos faltam', () => {
  const muitas = Array.from({ length: 45 }, (_, i) => ({ arquivo: 'src/a.test.ts', titulo: `t${i}` }));
  assert.match(emMarkdown(muitas), /e mais 5/);
});
