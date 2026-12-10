// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/dados/erros.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explicarErro } from './erros.ts';

const http = (status: number, error?: string) => ({ response: { status, data: error ? { error } : {} } });

test('401 e 403 são estados diferentes, cada um com a saída certa', () => {
  assert.equal(explicarErro(http(401)).tipo, 'sem_sessao');
  assert.match(explicarErro(http(401)).detalhe, /Entre de novo/);
  assert.equal(explicarErro(http(403)).tipo, 'sem_permissao');
  assert.match(explicarErro(http(403)).detalhe, /equipe/);
});

test('400 mostra QUAL parâmetro foi recusado', () => {
  const casos: Array<[string, string]> = [
    ['limite_invalido', 'limite'],
    ['unitId_obrigatorio', 'unitId'],
    ['canal_invalido', 'canal'],
    ['data_invalida', 'de, ate ou antes'],
    ['conta_invalida', 'conta'],
    ['conversa_invalida', 'conversa'],
  ];
  for (const [codigo, parametro] of casos) {
    const e = explicarErro(http(400, codigo));
    assert.equal(e.tipo, 'parametro_invalido');
    assert.equal(e.parametro, parametro);
    assert.match(e.detalhe, new RegExp(`«${parametro}»`));
  }
  // código novo que a tela não conhece: aparece cru, sem quebrar
  const novo = explicarErro(http(400, 'outro_codigo_novo'));
  assert.equal(novo.parametro, undefined);
  assert.match(novo.detalhe, /outro_codigo_novo/);
  assert.equal(explicarErro(http(400)).tipo, 'parametro_invalido');
});

test('404 do detalhe diz que o registro não existe; 404 genérico continua genérico', () => {
  assert.equal(explicarErro(http(404, 'registro_nao_encontrado')).titulo, 'Registro não encontrado');
  assert.equal(explicarErro(http(404)).titulo, 'Não encontrado');
  assert.equal(explicarErro(http(404)).tipo, 'nao_encontrado');
  // o 404 genérico vale também para uma execução: não chama de «registro» o que pode ser outra coisa
  assert.doesNotMatch(explicarErro(http(404)).detalhe, /registro/);
});

test('falha de rede, demora, servidor e erro solto', () => {
  assert.equal(explicarErro({ code: 'ERR_NETWORK' }).tipo, 'sem_conexao');
  assert.equal(explicarErro({ code: 'ECONNABORTED' }).tipo, 'demorou');
  assert.equal(explicarErro(http(503)).tipo, 'servidor');
  assert.equal(explicarErro(new Error('x')).detalhe, 'x');
  assert.equal(explicarErro(null).tipo, 'outro');
});
