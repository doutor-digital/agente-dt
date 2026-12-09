// Os «dados» abaixo são MONTADOS em tempo de teste (CPF gerado por conta, telefone por pedaços) para não deixar no repositório público nada
// com cara de dado real. Nenhum valor aqui existe de verdade.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpfValido, acharNaLinha, analisar, linhasAdicionadas, mascarar, lerPermitidos, MARCADOR } from './dado-pessoal-no-diff.mjs';

function cpfDe(base9) {
  const dv = (d, n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d = base9.split('').map(Number);
  d.push(dv(d, 9));
  d.push(dv(d, 10));
  return d.join('');
}
const comMascara = (c) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
const diffDe = (arquivo, linhas) =>
  [`diff --git a/${arquivo} b/${arquivo}`, `--- a/${arquivo}`, `+++ b/${arquivo}`, `@@ -1,0 +10,${linhas.length} @@`, ...linhas.map((l) => `+${l}`)].join('\n');

test('cpfValido confere os dois dígitos e recusa sequência repetida', () => {
  const c = cpfDe('284719365');
  assert.equal(cpfValido(c), true);
  assert.equal(cpfValido(c.slice(0, 10) + String((Number(c[10]) + 1) % 10)), false);
  assert.equal(cpfValido('11111111111'), false);
  assert.equal(cpfValido('1234567'), false);
});

test('CPF com máscara válido é achado; com dígito errado, não', () => {
  const c = cpfDe('284719365');
  assert.deepEqual(acharNaLinha(`paciente ${comMascara(c)} chegou`).map((a) => a.tipo), ['cpf']);
  const errado = c.slice(0, 10) + String((Number(c[10]) + 1) % 10);
  assert.deepEqual(acharNaLinha(`paciente ${comMascara(errado)}`), []);
});

test('11 dígitos soltos só viram CPF se a linha fala de CPF', () => {
  const c = cpfDe('284719365');
  assert.deepEqual(acharNaLinha(`const id = ${c};`), []);
  assert.deepEqual(acharNaLinha(`cpf: "${c}"`).map((a) => a.tipo), ['cpf']);
});

test('telefone com máscara em vários formatos', () => {
  const resto = ['9', '4817', '2530'];
  const formatos = [
    `(63) ${resto[0]}${resto[1]}-${resto[2]}`,
    `63 ${resto[0]}${resto[1]}-${resto[2]}`,
    `+55 63 ${resto[0]}${resto[1]}-${resto[2]}`,
    `63-${resto[0]}${resto[1]}-${resto[2]}`,
    `(63)${resto[0]}${resto[1]}-${resto[2]}`,
    `+55 (63) ${resto[0]} ${resto[1]}-${resto[2]}`,
  ];
  for (const f of formatos) assert.deepEqual(acharNaLinha(`ligar ${f} agora`).map((a) => a.tipo), ['telefone'], f);
});

test('telefone sem máscara: 55 na frente vale sempre; 11 dígitos nus só com palavra de telefone', () => {
  const nu = '63' + '9' + '48172530';
  assert.deepEqual(acharNaLinha(`id=55${nu}`).map((a) => a.tipo), ['telefone']);
  assert.deepEqual(acharNaLinha(`const lead = ${nu};`), []);
  assert.deepEqual(acharNaLinha(`telefone: "${nu}"`).map((a) => a.tipo), ['telefone']);
});

test('telefone obviamente fictício não conta', () => {
  for (const oito of ['99999999', '00000000', '12345678', '98765432', '12341234', '11112222', '48170000', '91112233']) {
    assert.deepEqual(acharNaLinha(`(63) 9${oito.slice(0, 4)}-${oito.slice(4)}`), [], oito);
  }
});

test('DDD que não existe não conta', () => {
  assert.deepEqual(acharNaLinha(`(10) 94817-2530`), []);
});

test('número comprido (timestamp, id) não vira telefone', () => {
  assert.deepEqual(acharNaLinha('const t = 1796872346000;'), []);
  assert.deepEqual(acharNaLinha('"id": "a8b7c6d5e4f3-63948172530-xyz"'), []);
});

test('e-mail de domínio pessoal é achado; nome de exemplo e domínio de empresa não', () => {
  assert.deepEqual(acharNaLinha('contato maria.souza82@gmail.com').map((a) => a.tipo), ['email']); // dado-ficticio
  assert.deepEqual(acharNaLinha('user@gmail.com'), []); // dado-ficticio
  assert.deepEqual(acharNaLinha('teste@hotmail.com'), []);
  assert.deepEqual(acharNaLinha('suporte@doutordigital.com.br'), []);
  assert.deepEqual(acharNaLinha('noreply@anthropic.com'), []);
});

test('máscara: 2 primeiros e 2 últimos; e-mail mostra 2 letras e o domínio', () => {
  assert.equal(mascarar('cpf', '28471936505'), '28*******05');
  assert.equal(mascarar('telefone', '63948172530'), '63*******30'); // dado-ficticio
  assert.equal(mascarar('email', 'maria.souza82@gmail.com'), 'ma***@gmail.com'); // dado-ficticio
});

test('o valor achado nunca aparece no achado', () => {
  const c = cpfDe('284719365');
  const a = analisar(diffDe('src/a.ts', [`const x = "${comMascara(c)}";`]));
  assert.equal(a.length, 1);
  assert.equal(JSON.stringify(a).includes(c), false);
  assert.equal(JSON.stringify(a).includes(comMascara(c)), false);
});

test('só linhas ADICIONADAS e com número de linha certo', () => {
  const c = cpfDe('284719365');
  const diff = [
    'diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts',
    '@@ -3,1 +20,3 @@',
    '+linha limpa',
    `+cpf ${comMascara(c)}`,
    '+outra limpa',
    '@@ -30,1 +40,0 @@',
    `-cpf antigo removido ${comMascara(c)}`,
  ].join('\n');
  const a = analisar(diff);
  assert.equal(a.length, 1);
  assert.equal(a[0].linha, 21);
  assert.equal(linhasAdicionadas(diff).length, 3);
});

test('marcador dado-ficticio na linha ou na linha de cima libera', () => {
  const c = cpfDe('284719365');
  assert.deepEqual(analisar(diffDe('a.ts', [`x = "${comMascara(c)}" // ${MARCADOR}`])), []);
  assert.deepEqual(analisar(diffDe('a.ts', [`// ${MARCADOR}`, `x = "${comMascara(c)}"`])), []);
  assert.equal(analisar(diffDe('a.ts', [`// outra coisa`, `x = "${comMascara(c)}"`])).length, 1);
});

test('lista de permitidos: valor e caminho', () => {
  const c = cpfDe('284719365');
  const p = lerPermitidos(`# comentário\ncpf ${comMascara(c)}  # exemplo público\ncaminho docs/**/*.md\nemail Ana.Lima@Gmail.com\n`); // dado-ficticio
  assert.deepEqual(analisar(diffDe('src/a.ts', [`x = "${comMascara(c)}"`]), p), []);
  assert.deepEqual(analisar(diffDe('docs/a/b.md', [`x ${comMascara(cpfDe('193846275'))}`]), p), []);
  assert.deepEqual(analisar(diffDe('src/a.ts', ['ana.lima@gmail.com']), p), []); // dado-ficticio
  assert.equal(analisar(diffDe('src/b.ts', [`x ${comMascara(cpfDe('193846275'))}`]), p).length, 1);
});

test('lockfile e arquivo de permitidos não são lidos', () => {
  const c = cpfDe('284719365');
  assert.deepEqual(analisar(diffDe('pnpm-lock.yaml', [comMascara(c)])), []);
  assert.deepEqual(analisar(diffDe('.github/dado-pessoal-permitidos.txt', [`cpf ${comMascara(c)}`])), []);
});
