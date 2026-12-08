/**
 * A lista da equipe que se preenche sozinha (RH/Caixa). Todos os telefones e nomes aqui são INVENTADOS; nenhum número real mora no código.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPRESA_DA_REDE,
  ESPERA_APOS_FALHA_MS,
  VALIDADE_MS,
  _esquecerEquipeParaTeste,
  equipeDoRhConhecida,
  chaveComDdd,
  ehEquipeNaLista,
  lerEquipeDoRh,
  montarListaDaEquipe,
  telefoneDaEquipeDoRh,
  type LinhaDoRh,
} from './equipe-rh.js';

const TAUBATE = 'doutor-hernia-taubate';
const ARAGUAINA = 'doutor-hernia-araguaina';
const linhas: LinhaDoRh[] = [
  { telefone: '(11) 90000-1111', status: 'ativo', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: '+55 63 98000-2222', status: 'Ativo', slug: ARAGUAINA, unidade: 'Araguaína' },
  { telefone: '11 95555-3333', status: 'desligado', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: '11 94444-4444', status: 'ativo', slug: null, unidade: 'Unidade sem CRM' },
  { telefone: '11 93333-5555', status: 'ativo', slug: null, unidade: 'Doutor Digital' },
  { telefone: '', status: 'ativo', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: '123', status: 'ativo', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: '11 92222-6666', status: 'afastado', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: '11 96666-7777', status: 'prestador', slug: TAUBATE, unidade: 'Taubaté' },
  { telefone: null, status: 'ativo', slug: TAUBATE, unidade: 'Taubaté' },
];

beforeEach(() => _esquecerEquipeParaTeste());

test('monta a lista: só quem trabalha na casa agora (ativo, prestador) e tem telefone de verdade; a empresa da rede vale em toda unidade', () => {
  const l = montarListaDaEquipe(linhas);
  assert.equal(l.total, 5, 'ativo de Taubaté, ativo de Araguaína, unidade sem CRM, rede, prestador de Taubaté (a sem CRM conta, mas não está em nenhuma unidade do CRM)');
  assert.equal([...l.porUnidade.values()].reduce((n, c) => n + c.size, 0) + l.rede.size, 4, 'e só 4 podem de fato calar alguém');
  assert.equal(l.porUnidade.get(TAUBATE)?.size, 2, 'o ativo e o prestador');
  assert.equal(l.porUnidade.get(ARAGUAINA)?.size, 1);
  assert.equal(l.rede.size, 1);
  assert.equal(EMPRESA_DA_REDE, 'doutor digital');
});

test('o desligado e o AFASTADO não são equipe (afastado pode escrever como paciente); telefone vazio ou curto demais não entra', () => {
  const l = montarListaDaEquipe(linhas);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511922226666'), false, 'afastado');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511966667777'), true, 'prestador');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511955553333'), false, 'desligado');
  assert.equal(ehEquipeNaLista(l, TAUBATE, ''), false);
  assert.equal(ehEquipeNaLista(l, TAUBATE, null), false);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '123'), false);
});

test('compara pelos últimos 8 dígitos: +55 e nono dígito não atrapalham', () => {
  const l = montarListaDaEquipe(linhas);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511900001111'), true, 'com 55');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '+55 (11) 9 0000-1111'), true, 'formatado');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '1100001111'), true, 'sem o nono dígito');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511900001112'), false, 'outro número');
});

test('equipe de uma unidade NÃO vale na outra; a da rede vale em todas', () => {
  const l = montarListaDaEquipe(linhas);
  assert.equal(ehEquipeNaLista(l, ARAGUAINA, '5511900001111'), false, 'é de Taubaté');
  assert.equal(ehEquipeNaLista(l, ARAGUAINA, '5563980002222'), true);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5563980002222'), false);
  assert.equal(ehEquipeNaLista(l, ARAGUAINA, '5511933335555'), true, 'rede');
  assert.equal(ehEquipeNaLista(l, 'doutor-hernia-boa-vista', '5511933335555'), true, 'rede em qualquer unidade');
});

test('lerEquipeDoRh usa a leitura trocada do teste (sem rede)', async () => {
  const l = await lerEquipeDoRh(async () => linhas);
  assert.equal(l.total, 5);
});

test('sem a chave dos tipos ligada nem pergunta ao RH', async () => {
  let chamou = 0;
  const r = await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', { ligada: false, leitor: async () => { chamou++; return montarListaDaEquipe(linhas); } });
  assert.equal(r, false);
  assert.equal(chamou, 0);
});

test('ligada: reconhece a equipe e guarda a lista em memória (uma leitura só dentro da validade)', async () => {
  let chamou = 0;
  const leitor = async () => { chamou++; return montarListaDaEquipe(linhas); };
  let t = 1_000_000;
  const o = { ligada: true, leitor, agora: () => t };
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511977770000', o), false);
  assert.equal(chamou, 1, 'memória');
  t += VALIDADE_MS + 1;
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  assert.equal(chamou, 2, 'venceu: lê de novo');
});

test('RH fora do ar: NINGUÉM é calado por erro, e não espera o RH a cada mensagem', async () => {
  let chamou = 0;
  const leitor = async (): Promise<never> => { chamou++; throw new Error('RH fora do ar'); };
  let t = 5_000_000;
  const o = { ligada: true, leitor, agora: () => t };
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), false);
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), false);
  assert.equal(chamou, 1, 'depois da falha, uma lista vazia vale por um tempo');
  t += ESPERA_APOS_FALHA_MS + 1;
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), false);
  assert.equal(chamou, 2, 'passada a espera, tenta de novo');
});

test('«lista conhecida» só depois de o RH responder DE VERDADE: falha na 1ª leitura deixa lista vazia mas NÃO conhecida; a lista velha continua conhecida', async () => {
  assert.equal(equipeDoRhConhecida(), false, 'nada lido ainda');
  let t = 7_000_000;
  let falha = true;
  const leitor = async () => {
    if (falha) throw new Error('RH fora do ar');
    return montarListaDaEquipe(linhas);
  };
  const o = { ligada: true, leitor, agora: () => t };
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), false);
  assert.equal(equipeDoRhConhecida(), false, 'a lista vazia de reserva não é «o RH disse que não é da equipe»');
  falha = false;
  t += ESPERA_APOS_FALHA_MS + 1;
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), false, 'a lista nova chega por trás; esta rodada ainda usa a vazia');
  await new Promise((r) => setImmediate(r));
  assert.equal(equipeDoRhConhecida(), true, 'o RH respondeu');
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  falha = true;
  t += VALIDADE_MS + 1;
  await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o);
  await new Promise((r) => setImmediate(r));
  assert.equal(equipeDoRhConhecida(), true, 'RH cai depois de já ter lista: a velha segue conhecida');
});

test('RH cai DEPOIS de já ter uma lista: a lista velha segue valendo (não apaga a equipe) e a rodada não espera o RH', async () => {
  let t = 9_000_000;
  let falha = false;
  let chamou = 0;
  const leitor = async () => {
    chamou++;
    if (falha) throw new Error('RH fora do ar');
    return montarListaDaEquipe(linhas);
  };
  const o = { ligada: true, leitor, agora: () => t };
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  falha = true;
  t += VALIDADE_MS + 1; // a lista venceu e o RH está fora
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true, 'responde com a lista velha na hora');
  await new Promise((r) => setImmediate(r)); // a leitura por trás falha
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true, 'e a lista velha continua depois da falha');
  const depoisDaFalha = chamou;
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  assert.equal(chamou, depoisDaFalha, 'sem tentar o RH de novo antes da espera');
  t += ESPERA_APOS_FALHA_MS + 1;
  falha = false;
  assert.equal(await telefoneDaEquipeDoRh(TAUBATE, '5511900001111', o), true);
  await new Promise((r) => setImmediate(r));
  assert.ok(chamou > depoisDaFalha, 'passada a espera, o RH é lido de novo');
});

test('telefone sem 8 dígitos nem chega ao RH', async () => {
  let chamou = 0;
  const r = await telefoneDaEquipeDoRh(TAUBATE, '12345', { ligada: true, leitor: async () => { chamou++; return montarListaDaEquipe([]); } });
  assert.equal(r, false);
  assert.equal(chamou, 0);
});

test('o DDD conta: o MESMO final em outro DDD NÃO é a equipe (a rede toda é lida junto; só os 8 dígitos calavam paciente de outro estado)', () => {
  const l = montarListaDaEquipe(linhas);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511900001111'), true, 'o da equipe');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5563900001111'), false, 'mesmos 8 dígitos, DDD 63');
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5563900003333'), false);
  // a empresa da rede vale em toda unidade, mas também com o DDD dela
  assert.equal(ehEquipeNaLista(l, ARAGUAINA, '5511933335555'), true, 'rede, DDD certo');
  assert.equal(ehEquipeNaLista(l, ARAGUAINA, '5594933335555'), false, 'rede, DDD de outro lugar');
});

test('chaveComDdd: +55, máscara, 0 na frente e nono dígito dão a mesma chave; sem DDD (8 ou 9 dígitos) não há chave', () => {
  const k = chaveComDdd('1100001111');
  assert.equal(k, '1100001111');
  for (const t of ['5511900001111', '+55 (11) 9 0000-1111', '011900001111', '11900001111', '551100001111']) assert.equal(chaveComDdd(t), k, t);
  for (const t of ['900001111', '00001111', '', null, undefined, '123', '5511900001111999']) assert.equal(chaveComDdd(t), null, String(t));
});

test('telefone do RH sem DDD não entra na lista (só conta no log), e ninguém é calado por ele', () => {
  const l = montarListaDaEquipe([{ telefone: '90000-1111', status: 'ativo', slug: TAUBATE, unidade: 'Taubaté' }]);
  assert.equal(l.total, 0);
  assert.equal(l.semDdd, 1);
  assert.equal(ehEquipeNaLista(l, TAUBATE, '5511900001111'), false);
});
