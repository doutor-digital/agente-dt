/**
 * A porta do webhook (Kommo) quando só a chave `nao-paciente-tipos` está ligada: a Sofia cala para a EQUIPE (RH) e para o telefone já marcado como
 * não-paciente, e NUNCA consulta a franquia nem cala «paciente em tratamento» (a chave de tratamento segue desligada). Kommo e banco são de mentira;
 * os telefones são inventados.
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import type { KommoClient } from '../services/kommo.service.js';
import { _definirEquipeParaTeste, _esquecerEquipeParaTeste, montarListaDaEquipe } from './equipe-rh.js';
import { portaPacienteEmTratamento } from './paciente-em-tratamento-porta.js';

logger.warn = (() => undefined) as never;
logger.info = (() => undefined) as never;

const unit = (slug: string) => ({ id: 'u1', slug }) as unknown as Unit;
const kommoFalso = (notas: string[] = []) =>
  ({
    getLead: async (id: number) => ({ id, pipeline_id: 0, status_id: 0, _embedded: { contacts: [{ id: 9, is_main: true }] } }),
    getContactPhone: async () => '+5511900001111',
    addLeadNote: async (_id: number, t: string) => {
      notas.push(t);
      return { id: 1 };
    },
  }) as unknown as KommoClient;

let franquiaConsultada = 0;
let marcado = false;
const delegado = (prisma as any);
const originais = { link: delegado.spineLeadLink, conv: delegado.conversation, alerta: delegado.cardAlert };
beforeEach(() => {
  franquiaConsultada = 0;
  marcado = false;
  delegado.spineLeadLink = { findFirst: async () => { franquiaConsultada++; return null; }, findUnique: async () => null };
  delegado.conversation = { findFirst: async () => (marcado ? { id: 'c1' } : null) };
  delegado.cardAlert = { findUnique: async () => null, upsert: async () => ({}), create: async () => ({}) };
  _esquecerEquipeParaTeste();
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'ativo', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  delete process.env.CALAR_PACIENTE_EM_TRATAMENTO_SLUGS;
  process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-taubate';
});
after(() => {
  delegado.spineLeadLink = originais.link;
  delegado.conversation = originais.conv;
  delegado.cardAlert = originais.alerta;
  delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
});

const rodar = (slug: string, notas: string[] = []) => portaPacienteEmTratamento({ unit: unit(slug), leadId: 5, contactId: '9', humanMessage: 'oi, posso folgar sexta?', cliente: kommoFalso(notas) });

test('telefone de colaborador ativo do RH da unidade: a Sofia CALA (número interno) e deixa a nota', async () => {
  const notas: string[] = [];
  const r = await rodar('doutor-hernia-taubate', notas);
  assert.ok(r);
  assert.equal(r!.decisao.calar, true);
  assert.equal(r!.decisao.motivo, 'numero_interno');
  assert.equal(r!.estado, 'ligado');
  assert.equal(r!.sinal, null, 'a franquia NÃO é consultada');
  assert.equal(notas.length, 1);
  assert.match(notas[0]!, /Número interno da rede/);
});

test('telefone que NÃO é da equipe: a Sofia segue, e a franquia não é consultada nem «paciente em tratamento» cala (a chave de tratamento está desligada)', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '11 98888-7777', status: 'ativo', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  const r = await rodar('doutor-hernia-taubate');
  assert.ok(r);
  assert.equal(r!.decisao.calar, false);
  assert.equal(r!.sinal, null);
});

test('colaborador de OUTRA unidade não cala esta; o desligado também não', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'ativo', slug: 'doutor-hernia-araguaina', unidade: 'Araguaína' }]));
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false);
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(11) 90000-1111', status: 'desligado', slug: 'doutor-hernia-taubate', unidade: 'Taubaté' }]));
  assert.equal((await rodar('doutor-hernia-taubate'))!.decisao.calar, false);
});

test('telefone já marcado como não-paciente (fornecedor/equipe/currículo de antes): a Sofia cala na conversa nova do mesmo número', async () => {
  _definirEquipeParaTeste(montarListaDaEquipe([]));
  marcado = true;
  const r = await rodar('doutor-hernia-taubate');
  assert.ok(r);
  assert.equal(r!.decisao.calar, true);
  assert.equal(r!.decisao.motivo, 'nao_paciente');
});

test('sem a chave (ou em Caxias, mesmo com «*»): a porta devolve null e nem chama o Kommo', async () => {
  process.env.NAO_PACIENTE_TIPOS_SLUGS = '';
  assert.equal(await rodar('doutor-hernia-taubate'), null);
  process.env.NAO_PACIENTE_TIPOS_SLUGS = '*';
  assert.equal(await rodar('doutor-hernia-caxias'), null);
  assert.equal(await rodar('doutor-hernia-petropolis'), null);
});
