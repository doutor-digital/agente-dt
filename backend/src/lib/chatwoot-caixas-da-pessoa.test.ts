// As caixas que a pessoa atende (telas Grupos e Resgate): tudo com a leitura FALSA e o relógio na mão.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { conferirCaixas, caixasDaPessoa, caixasDaUnidadeNoCrm, _esquecerCaixasDasPessoas } = await import('./chatwoot-caixas-da-pessoa.js');

beforeEach(() => _esquecerCaixasDasPessoas());

test('CAIXAS da pessoa: passa se atende ao menos uma caixa da unidade; treinamento (só a 5) não passa; unidade sem caixa não deixa ninguém passar', async () => {
  const alvo = [2, 3, 10];
  assert.equal(await conferirCaixas('1:2', async () => [2, 3, 10], alvo), 'ok');
  assert.equal(await conferirCaixas('1:3', async () => [10, 7, 8], alvo), 'ok', 'basta uma');
  assert.equal(await conferirCaixas('1:20', async () => [5], alvo), 'nao-atende');
  assert.equal(await conferirCaixas('1:21', async () => [], alvo), 'nao-atende');
  assert.equal(await conferirCaixas('1:1', async () => [2, 3, 5, 10], []), 'nao-atende', 'sem caixa conhecida: nem a administradora (não chuto)');
});

test('CAIXAS da pessoa: falha de leitura = «falha» (fechado) e NÃO fica guardada; lixo na lista é ignorado', async () => {
  let n = 0; const instavel = async () => { if (++n === 1) throw new Error('fora'); return [2]; };
  assert.equal(await conferirCaixas('1:2', instavel, [2]), 'falha');
  assert.equal(await conferirCaixas('1:2', instavel, [2]), 'ok'); assert.equal(n, 2);
  assert.deepEqual([...(await caixasDaPessoa('1:9', async () => [2, -1, 0, 1.5, Number.NaN, 7]))].sort(), [2, 7]);
});

test('CAIXAS da pessoa: vale 60 s por pessoa e conta (outra pessoa lê de novo); passou o minuto, lê de novo', async () => {
  let t = 1_000_000, lidas = 0; const ler = async () => { lidas++; return [2]; };
  await conferirCaixas('1:2', ler, [2], () => t); await conferirCaixas('1:2', ler, [2], () => t + 59_000); assert.equal(lidas, 1);
  await conferirCaixas('1:3', ler, [2], () => t + 1000); assert.equal(lidas, 2, 'outra pessoa');
  await conferirCaixas('2:2', ler, [2], () => t + 1000); assert.equal(lidas, 3, 'mesmo id em outra conta');
  await conferirCaixas('1:2', ler, [2], () => t + 61_000); assert.equal(lidas, 4, 'depois de 60 s');
});

test('CAIXAS da unidade: só as caixas que falam com paciente daquela unidade (mapa caixa → unidade)', () => {
  const mapa = { 2: 'a', 3: 'a', 10: 'a', 11: 'b' };
  assert.deepEqual(caixasDaUnidadeNoCrm('a', mapa), [2, 3, 10]); assert.deepEqual(caixasDaUnidadeNoCrm('b', mapa), [11]); assert.deepEqual(caixasDaUnidadeNoCrm('c', mapa), []);
});
