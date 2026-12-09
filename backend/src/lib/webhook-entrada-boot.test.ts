/**
 * O estado da chave no BOOT e na falha do banco (processo novo: o mapa de automações ainda não foi lido). Arquivo próprio porque o estado do mapa vive no processo.
 * Comportamento: o portão ESPERA a primeira leitura do banco antes de decidir; uma releitura que falha mantém o mapa antigo; com o banco de automações mudo desde o boot vale o `.env`
 * (por isso o procedimento de virada manda espelhar o «ligado» no `.env`) — e a consulta de irmãs só acontece quando alguma unidade tem a chave em uso.
 */
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { invalidarAutomacoes, recarregarAutomacoes, bancoJaRespondeu } from './automacoes-estado.js';
import { estadoDoCanal, portaoDeEntrada } from './webhook-entrada.js';

const p = prisma as unknown as Record<string, Record<string, unknown>>;
const originais: Array<[Record<string, unknown>, string, unknown]> = [];
function trocar(modelo: string, nome: string, fn: unknown) {
  originais.push([p[modelo]!, nome, p[modelo]![nome]]);
  p[modelo]![nome] = fn;
}
const envOriginal = process.env.WEBHOOK_EXIGE_SEGREDO_SLUGS;
mock.method(logger, 'warn', () => undefined);
mock.method(logger, 'info', () => undefined);
mock.method(logger, 'error', () => undefined);
after(() => {
  for (const [alvo, nome, original] of originais.reverse()) alvo[nome] = original;
  if (envOriginal === undefined) delete process.env.WEBHOOK_EXIGE_SEGREDO_SLUGS;
  else process.env.WEBHOOK_EXIGE_SEGREDO_SLUGS = envOriginal;
  mock.restoreAll();
});

const req = () => ({ headers: {}, socket: { remoteAddress: '203.0.113.5' }, query: {}, header: () => undefined }) as unknown as Request;
function res() {
  const r = { codigo: 0, status(c: number) { r.codigo = c; return r; }, json() { return r; }, setHeader() { return r; } };
  return r;
}

let consultasDeIrmas = 0;
let falhar = false;
const U = { slug: 'u-boot', kommoSubdomain: 'conta-boot' };

trocar('unit', 'findMany', async () => { consultasDeIrmas += 1; return [{ slug: 'u-boot' }, { slug: 'irma-boot' }]; });
trocar('unitAutomacao', 'findMany', async () => {
  if (falhar) throw new Error('banco fora');
  await new Promise((ok) => setTimeout(ok, 30)); // a primeira leitura demora: o portão tem de esperar por ela
  return [{ automacao: 'webhook-exige-segredo', estado: 'ligado', unit: { slug: 'u-boot' } }];
});

test('BOOT: o portão espera a primeira leitura do banco — um «ligado» só gravado na tela vale desde a primeira chamada', async () => {
  delete process.env.WEBHOOK_EXIGE_SEGREDO_SLUGS;
  assert.equal(bancoJaRespondeu(), false);
  assert.equal(estadoDoCanal('u-boot', 'kommo'), 'desligado', 'antes da leitura o estado é desconhecido (cai no .env vazio)');
  const r = res();
  assert.equal(await portaoDeEntrada(req(), r as unknown as Response, U, 'kommo', 'sem_segredo'), false);
  assert.equal(r.codigo, 401);
  assert.equal(bancoJaRespondeu(), true);
});

test('releitura que FALHA mantém o mapa antigo: o «ligado» conhecido não vira «desligado»', async () => {
  falhar = true;
  invalidarAutomacoes();
  await recarregarAutomacoes();
  const r = res();
  assert.equal(await portaoDeEntrada(req(), r as unknown as Response, U, 'kommo', 'sem_segredo'), false);
  assert.equal(r.codigo, 401);
  assert.equal(estadoDoCanal('u-boot', 'kommo'), 'ligado');
  falhar = false;
});

test('a consulta de irmãs só acontece quando alguma unidade tem a chave em uso', async () => {
  // há uma unidade ligada (do teste anterior): consulta
  const antes = consultasDeIrmas;
  await portaoDeEntrada(req(), res() as unknown as Response, { slug: 'irma-boot', kommoSubdomain: 'conta-boot' }, 'kommo', null);
  assert.equal(consultasDeIrmas, antes + 1);
});
