import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comChavesDoCaso } from './chaves-do-caso.js';
import { BANCO } from './banco.js';
import { tiposNaoPacienteLigado } from '../lib/nao-paciente-tipos.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

const VAR = 'NAO_PACIENTE_TIPOS_SLUGS';

test('liga a chave só na unidade do caso, DURANTE o caso, e devolve a variável como estava (com casos em paralelo, só ao fim do último)', async () => {
  const antes = process.env[VAR];
  delete process.env[VAR];
  try {
    assert.equal(tiposNaoPacienteLigado('doutor-hernia-taubate'), false);
    let dentro = false;
    let outraDentro = false;
    let solta: () => void = () => undefined;
    const espera = new Promise<void>((r) => (solta = r));
    const a = comChavesDoCaso({ unidade: 'doutor-hernia-taubate', chaves: ['nao-paciente-tipos'] }, async () => {
      dentro = tiposNaoPacienteLigado('doutor-hernia-taubate') && !tiposNaoPacienteLigado('doutor-hernia-araguaina');
      await espera;
    });
    const b = comChavesDoCaso({ unidade: 'doutor-hernia-araguaina', chaves: ['nao-paciente-tipos'] }, async () => {
      outraDentro = tiposNaoPacienteLigado('doutor-hernia-araguaina') && tiposNaoPacienteLigado('doutor-hernia-taubate');
    });
    await b;
    assert.equal(tiposNaoPacienteLigado('doutor-hernia-taubate'), true, 'o caso em paralelo ainda está rodando: a chave dele segue');
    solta();
    await a;
    assert.equal(dentro, true);
    assert.equal(outraDentro, true);
    assert.equal(process.env[VAR], undefined, 'ao fim do último caso a variável volta a não existir');
    // caso sem chaves não mexe em nada
    await comChavesDoCaso({ unidade: 'doutor-hernia-taubate' }, async () => assert.equal(process.env[VAR], undefined));
    // Caxias nunca, mesmo pedida (a lista fechada está no código)
    await comChavesDoCaso({ unidade: 'doutor-hernia-caxias', chaves: ['nao-paciente-tipos'] }, async () => assert.equal(tiposNaoPacienteLigado('doutor-hernia-caxias'), false));
  } finally {
    if (antes === undefined) delete process.env[VAR];
    else process.env[VAR] = antes;
  }
});

test('o valor que a pessoa já exportou à mão é preservado e volta ao fim', async () => {
  const antes = process.env[VAR];
  process.env[VAR] = 'doutor-hernia-boa-vista';
  try {
    await comChavesDoCaso({ unidade: 'doutor-hernia-taubate', chaves: ['nao-paciente-tipos'] }, async () => {
      assert.ok(tiposNaoPacienteLigado('doutor-hernia-boa-vista'));
      assert.ok(tiposNaoPacienteLigado('doutor-hernia-taubate'));
    });
    assert.equal(process.env[VAR], 'doutor-hernia-boa-vista');
  } finally {
    if (antes === undefined) delete process.env[VAR];
    else process.env[VAR] = antes;
  }
});

test('chave desconhecida falha alto (não roda o caso com a chave que não existe)', async () => {
  await assert.rejects(() => comChavesDoCaso({ unidade: 'x', chaves: ['nao-existe'] }, async () => 1), /não existe no catálogo/);
});

test('os 6 casos de «não é paciente» do banco pedem a chave e são de Taubaté (pilota)', () => {
  const ids = BANCO.filter((c) => c.chaves?.includes('nao-paciente-tipos')).map((c) => c.id);
  assert.equal(ids.length, 6);
  for (const c of BANCO.filter((c) => c.chaves)) assert.equal(c.unidade, 'doutor-hernia-taubate');
});

test('estado GRAVADO na tela vence a variável: se a unidade do caso tem «desligado» gravado, o caso falha claro em vez de rodar com o recurso desligado', async () => {
  try {
    _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'nao-paciente-tipos', estado: 'desligado' }]);
    let rodou = false;
    await assert.rejects(
      () => comChavesDoCaso({ unidade: 'doutor-hernia-taubate', chaves: ['nao-paciente-tipos'] }, async () => { rodou = true; }),
      /desligado.*vence a variável/,
    );
    assert.equal(rodou, false);
    assert.equal(process.env[VAR], undefined, 'falhou antes de mexer na variável');
    // linha «ligado» gravada: roda normal
    _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'nao-paciente-tipos', estado: 'ligado' }]);
    await comChavesDoCaso({ unidade: 'doutor-hernia-taubate', chaves: ['nao-paciente-tipos'] }, async () => { rodou = true; });
    assert.equal(rodou, true);
  } finally {
    _esquecerOBancoParaTeste();
  }
});
