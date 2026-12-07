/**
 * A escada do follow-up e a chave `ja-e-paciente` (Acailândia 26/11/2026: «valor promocional de R$250» ao paciente que tinha acabado de ser
 * atendido; Tatuí 02/12: Pix antecipado a quem já estava EM TRATAMENTO).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import { pacienteNoCartao } from './ja-e-paciente.js';
import { travaDePaciente } from './follow-up-worker.js';

const atualizacoes: Array<{ where: { id: string }; data: { followUpStoppedReason?: string } }> = [];
Object.defineProperty(prisma, 'conversation', {
  value: { update: async (a: (typeof atualizacoes)[number]) => void atualizacoes.push(a) },
  configurable: true,
});
const simulacoes: Array<{ kommoLeadId: number; acao: string; alvo: string; motivo: string | null }> = [];
Object.defineProperty(prisma, 'automacaoSimulacao', {
  value: { upsert: async (a: { create: (typeof simulacoes)[number] }) => void simulacoes.push(a.create), deleteMany: async () => ({}) },
  configurable: true,
});

const unit = { id: 'u1', slug: 'doutor-hernia-acailandia' };
const conv = { id: 'c1', leadId: '28000001' };
const atendido = pacienteNoCartao({ custom_fields_values: [{ field_id: 1, field_name: '✓ Situação da consulta', values: [{ value: 'Atendido' }] }] as never });

beforeEach(() => {
  atualizacoes.length = 0;
  simulacoes.length = 0;
  _esquecerOBancoParaTeste();
});

test('desligada (o padrão): a escada segue como sempre e nada é gravado — o bug de hoje', async () => {
  assert.equal(await travaDePaciente(unit, conv, atendido), 'segue');
  assert.deepEqual(atualizacoes, []);
});

test('ligada: o paciente atendido PARA a escada e o motivo fica na conversa', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'ja-e-paciente', estado: 'ligado' }]);
  assert.equal(await travaDePaciente(unit, conv, atendido), 'parou');
  assert.equal(atualizacoes.length, 1);
  assert.equal(atualizacoes[0].where.id, 'c1');
  assert.match(atualizacoes[0].data.followUpStoppedReason ?? '', /^paciente: a consulta já foi feita/);
});

test('ligada, mas o cartão não mostra paciente (lead de verdade): a escada segue', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'ja-e-paciente', estado: 'ligado' }]);
  assert.equal(await travaDePaciente(unit, conv, null), 'segue');
  assert.deepEqual(atualizacoes, []);
});

test('só no papel: o degrau sai como hoje e a tela ganha «pularia»', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'ja-e-paciente', estado: 'seco' }]);
  assert.equal(await travaDePaciente(unit, conv, atendido), 'segue');
  assert.deepEqual(atualizacoes, []);
  assert.equal(simulacoes[0]?.acao, 'pularia');
  assert.equal(simulacoes[0]?.alvo, 'follow-up');
});

test('Petrópolis e Caxias: a chave não vale nunca (nem com linha gravada)', async () => {
  for (const slug of ['doutor-hernia-petropolis', 'doutor-hernia-caxias']) {
    _semearParaTeste([{ slug, automacao: 'ja-e-paciente', estado: 'ligado' }]);
    assert.equal(await travaDePaciente({ id: 'x', slug }, conv, atendido), 'segue', slug);
  }
  assert.deepEqual(atualizacoes, []);
});
