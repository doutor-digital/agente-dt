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

test('CAIXAS da unidade: inclui a caixa com lista de automações (o 0153 de anúncios, fora de CAIXAS_REGUA) e deixa de fora só as de histórico', () => {
  const caixas = [{ id: 2, tipo: 'evolution' }, { id: 3, tipo: 'cloud' }, { id: 4, tipo: 'historico' }, { id: 10, tipo: 'cloud' }];
  assert.deepEqual(caixasDaUnidadeNoCrm('qualquer', caixas), [2, 3, 10]); assert.deepEqual(caixasDaUnidadeNoCrm('sem-config', []), []);
  assert.deepEqual(caixasDaUnidadeNoCrm('parauapebas-de-verdade'), [], 'unidade que não está configurada: lista vazia (e a tela recusa)');
});

test('CAIXAS da pessoa: leituras ao mesmo tempo dividem UMA ida ao CRM; depois de terminar (ou falhar) a próxima lê de novo quando preciso', async () => {
  let lidas = 0; let solta!: (v: number[]) => void; const preso = new Promise<number[]>((r) => { solta = r; });
  const ler = () => { lidas++; return preso; };
  const tres = Promise.all([conferirCaixas('1:2', ler, [2]), conferirCaixas('1:2', ler, [2]), conferirCaixas('1:2', ler, [2])]);
  solta([2]); assert.deepEqual(await tres, ['ok', 'ok', 'ok']); assert.equal(lidas, 1);
  _esquecerCaixasDasPessoas(); let n = 0; const quebra = async () => { n++; throw new Error('fora'); };
  assert.deepEqual(await Promise.all([conferirCaixas('1:3', quebra, [2]), conferirCaixas('1:3', quebra, [2])]), ['falha', 'falha']); assert.equal(n, 1, 'a falha das duas veio da mesma ida');
  assert.equal(await conferirCaixas('1:3', async () => [2], [2]), 'ok', 'a falha não ficou guardada');
});
