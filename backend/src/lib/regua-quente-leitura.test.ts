import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { LeadFieldRule, Unit } from '@prisma/client';
import { _semearParaTeste } from './automacoes-estado.js';
import { _limparTurnosParaTeste, registrarMarcacaoDaIa } from './marcacao-da-ia-no-turno.js';
import { prisma } from './prisma.js';
import { avaliarQuente } from './regua-quente.js';
import { aplicarReguaNaEscrita, montarTurnos, PASSO_SECO_ACEITA, PASSO_SECO_SEGURA, PASSO_SEGUROU, PASSO_SUBIU, subirQuemProvouDepois } from './regua-quente-leitura.js';

const unit = { id: 'u1', slug: 'doutor-hernia-salto' } as Unit;
const rule = {
  kommoFieldId: 7,
  kommoFieldName: '★ Qualificação (Quente/Morno/Frio)',
  kommoFieldType: 'select',
  kommoFieldEnums: [{ id: 1, value: 'Quente' }, { id: 2, value: 'Morno' }, { id: 3, value: 'Frio' }],
} as unknown as LeadFieldRule;

let linhas: unknown[] = [];
let leituras = 0;
const trace = (fala: string, resposta: string | null, titulos: string[] = []) => ({
  input: { message: { add: [{ text: fala, type: 'incoming' }] } },
  iaDecision: resposta,
  createdAt: new Date('2026-12-28T13:00:00Z'),
  steps: titulos.map((title) => ({ kind: 'THINKING', title, payload: null })),
});
(prisma.executionTrace as unknown as { findMany: unknown }).findMany = async () => {
  leituras++;
  return linhas;
};
// a consulta curta: há passo «segurou» em algum rastro?
(prisma.executionStep as unknown as { findFirst: unknown }).findFirst = async () =>
  (linhas as Array<{ steps: Array<{ title: string }> }>).some((l) => l.steps.some((s) => s.title.startsWith(PASSO_SEGUROU))) ? { id: 'p' } : null;
(prisma.leadFieldRule as unknown as { findMany: unknown }).findMany = async () => [rule];

let cartao = '';
let gravado: unknown[] = [];
let passos: string[] = [];
const kommo = {
  getLead: async () => ({ custom_fields_values: cartao ? [{ field_id: 7, values: [{ value: cartao }] }] : [] }),
  setLeadCustomFieldValue: async (...a: unknown[]) => void gravado.push(a[3]),
} as never;
const recorder = { step: async (s: { title: string }) => void passos.push(s.title) } as never;
// a prova: aceitou um dos horários oferecidos
const PROVA = [trace('dói a lombar', 'Tenho amanhã às 9h ou às 15h. Qual fica melhor?'), trace('pode ser às 15h', null)];
const escrever = () => aplicarReguaNaEscrita({ unit, rule, value: 'Quente', leadId: 1, kommo, recorder });

beforeEach(() => {
  process.env.REGUA_QUENTE_SLUGS = 'doutor-hernia-salto';
  linhas = [trace('Quero agendar uma avaliação', null)];
  cartao = '';
  gravado = [];
  passos = [];
  leituras = 0;
  _semearParaTeste([]);
  _limparTurnosParaTeste();
});

test('chave desligada: grava o que o modelo pediu e não lê nada', async () => {
  process.env.REGUA_QUENTE_SLUGS = '';
  assert.deepEqual(await escrever(), { acao: 'gravar', valor: 'Quente' });
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
  assert.equal(leituras, 0);
});

test('sem prova: grava Morno e deixa o motivo no histórico', async () => {
  const d = await escrever();
  assert.equal(d.acao, 'segurar');
  assert.equal(d.acao === 'segurar' && d.valor, 'Morno');
  assert.ok(passos[0]!.startsWith(PASSO_SEGUROU));
});

test('modo seco: grava o que o modelo pediu, só anota, e o fim do turno não sobe nada', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'regua-quente', estado: 'seco' }]);
  cartao = 'Morno';
  assert.deepEqual(await escrever(), { acao: 'gravar', valor: 'Quente' });
  assert.equal(passos.length, 1);
  assert.ok(passos[0]!.startsWith(PASSO_SECO_SEGURA));
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
  assert.deepEqual(gravado, []);
});

test('marcação da IA no mesmo turno: não rebaixa', async () => {
  registrarMarcacaoDaIa('t-marcou');
  const d = await aplicarReguaNaEscrita({ unit, rule, value: 'Quente', leadId: 1, kommo, recorder: { traceId: 't-marcou', step: async () => {} } as never });
  assert.deepEqual(d, { acao: 'gravar', valor: 'Quente' });
});

test('cartão que já está Quente não desce', async () => {
  cartao = 'Quente';
  assert.equal((await escrever()).acao, 'nao-gravar');
});

test('modo seco anota também o aceite, com a prova', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'regua-quente', estado: 'seco' }]);
  linhas = PROVA;
  assert.deepEqual(await escrever(), { acao: 'gravar', valor: 'Quente' });
  assert.deepEqual(passos, [`${PASSO_SECO_ACEITA} (escolheu entre os horários oferecidos)`]);
});

test('«sim» dito à equipe (IA pausada) não aceita a oferta antiga da Sofia', () => {
  const base = { createdAt: new Date('2026-12-28T13:00:00Z'), steps: [] };
  const oferta = { ...base, input: { message: 'lombar' }, iaDecision: 'Tenho amanhã às 9h. Posso reservar pra você?' };
  const sim = { ...base, input: { message: 'sim' } };
  const com = (iaDecision: string | null) => avaliarQuente(unit.slug, montarTurnos([oferta, { ...sim, iaDecision }], 'America/Sao_Paulo')).quente;
  assert.equal(com(null), true);
  assert.equal(com('__paused__'), false);
});

test('modo seco não conta como segurado quem já está Quente', async () => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'regua-quente', estado: 'seco' }]);
  cartao = 'Quente';
  assert.deepEqual(await escrever(), { acao: 'gravar', valor: 'Quente' });
  assert.deepEqual(passos, []);
});

test('quem nunca foi segurado sai na consulta curta, sem ler o histórico', async () => {
  linhas = PROVA;
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
  assert.equal(leituras, 0);
});

test('falha ao ler a conversa: vale o do modelo', async () => {
  linhas = null as never;
  assert.deepEqual(await escrever(), { acao: 'gravar', valor: 'Quente' });
});

test('resposta segurada não conta como oferta', () => {
  const [t] = montarTurnos([{ input: { message: 'oi' }, iaDecision: 'Tenho amanhã às 9h.', createdAt: new Date(), steps: [{ kind: 'THINKING', title: '⏭ Resposta segurada — outra mensagem', payload: null }] }], 'America/Sao_Paulo');
  assert.equal(t!.resposta, null);
});

test('rajada, marcador de pausa, áudio em sequência e salesbot', () => {
  const t = montarTurnos(
    [
      { id: 'a', input: { message: 'oi' }, iaDecision: 'Tenho amanhã às 9h.', createdAt: new Date(), steps: [{ kind: 'THINKING', title: 'Áudio 1/2 transcrito (9ms)', payload: { transcript: 'quero marcar' } }] },
      { id: 'b', input: { textos: ['pode ser'] }, iaDecision: '__coalesced_into__:a', createdAt: new Date(), steps: [] },
      { id: 'c', input: { message: { add: [{ text: 'alô' }] } }, iaDecision: '__paused__', createdAt: new Date(), steps: [] },
    ],
    'America/Sao_Paulo',
  );
  assert.deepEqual(t.map((x) => x.falas), [['oi', 'quero marcar', 'pode ser'], [], ['alô']]);
  assert.deepEqual(t.map((x) => x.resposta), ['Tenho amanhã às 9h.', null, null]);
});

test('quem foi segurado e depois dá a prova sobe uma vez', async () => {
  linhas = [trace('anúncio', 'Onde dói?', [`${PASSO_SEGUROU} (x)`]), ...PROVA];
  cartao = 'Morno';
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), true);
  assert.deepEqual(gravado, ['Quente']);
  linhas = [...linhas, trace('ok', null, [`${PASSO_SUBIU} (x)`])];
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
});

test('não sobe quem a equipe pôs em Frio nem quem a régua nunca segurou', async () => {
  linhas = [trace('anúncio', 'Onde dói?', [`${PASSO_SEGUROU} (x)`]), ...PROVA];
  cartao = 'Frio';
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
  cartao = 'Morno';
  linhas = [trace('anúncio', 'Onde dói?'), ...PROVA];
  assert.equal(await subirQuemProvouDepois({ unit, leadId: 1, kommo, recorder }), false);
});
