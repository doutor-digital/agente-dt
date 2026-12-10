/**
 * `follow-up-um-cerebro`: o texto que o agente escreveu para o degrau da escada do Kommo é conferido antes de sair.
 * Os três estados da chave (desligada = a main; só no papel = decide e registra; ligada = aplica) e os desfechos (mandar / calar com nova tentativa / calar e pular).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import {
  decidirDoDegrau,
  esquecerRecusasDoDegrau,
  motivoDaRecusaAnterior,
  estadoDoPortaoDoFollowUp,
  passarPeloPortaoDoDegrau,
  registrarDecisaoDoDegrau,
  type Decisao,
  type DependenciasDoPortao,
} from './follow-up-um-cerebro.js';
import { instrucaoParaEvitar } from '../agent/follow-up.js';
import type { UnidadeDaRede } from '../agent/rede-doutor-hernia.js';

const gravadas: Array<{ kommoLeadId: number; automacao: string; alvo: string; acao: string; valor: string | null; motivo: string | null }> = [];
Object.defineProperty(prisma, 'automacaoSimulacao', {
  value: { upsert: async (a: { create: (typeof gravadas)[number] }) => void gravadas.push(a.create), deleteMany: async () => ({}) },
  configurable: true,
});

const rede: UnidadeDaRede[] = [
  { id: '1', slug: 'doutor-hernia-araguaina', cidade: 'Araguaína/TO', kommoSubdomain: null, contaDoCrm: null, whatsapp: null, endereco: 'Rua das Flores, 123, Centro, Araguaína/TO' },
  { id: '2', slug: 'doutor-hernia-balsas', cidade: 'Balsas/MA', kommoSubdomain: null, contaDoCrm: null, whatsapp: null, endereco: 'Avenida Central, 50, Balsas/MA' },
];
const unit = { id: 'u1', slug: 'doutor-hernia-araguaina', businessHoursTimezone: null, spineTimezone: 'America/Araguaina' };
const AGORA = new Date('2026-12-10T15:00:00Z');
const ctx = (consulta: string | null = null) => ({ slug: unit.slug, consulta, rede, agora: AGORA });

const BOM = 'Oi! Vi que a gente conversou sobre a dor na coluna. Quer que eu veja os horários para você?';
const DATA_INVENTADA = 'Oi! Tenho um horário no dia 15/12 às 14h para você.';
const OUTRA_CIDADE = 'Oi! Nossa clínica fica em Balsas, perto do centro. Posso te ajudar com o horário?';

function deps(estado: 'desligado' | 'seco' | 'ligado', extra: Partial<DependenciasDoPortao> = {}) {
  const chamadas = { vinculo: 0, rede: 0, registrar: [] as Decisao[] };
  const d: DependenciasDoPortao = {
    estado: () => estado,
    vinculo: async () => (chamadas.vinculo++, null),
    rede: async () => (chamadas.rede++, rede),
    registrar: (_u, _l, dec) => void chamadas.registrar.push(dec),
    agora: () => AGORA,
    ...extra,
  };
  return { d, chamadas };
}
const passar = (texto: string, d: DependenciasDoPortao, conversationId = 'c1', indice = 0) =>
  passarPeloPortaoDoDegrau({ unit, leadId: 28000001, conversationId, indice, texto }, d);

beforeEach(() => {
  gravadas.length = 0;
  esquecerRecusasDoDegrau();
  _esquecerOBancoParaTeste();
});

// ── a decisão ─────────────────────────────────────────────────────────────────────────────────────
test('texto que só oferece ver os horários: MANDAR', () => {
  assert.equal(decidirDoDegrau(BOM, ctx(), 0).tipo, 'mandar');
});

test('data e hora inventadas, sem consulta marcada: CALAR, com o motivo', () => {
  const d = decidirDoDegrau(DATA_INVENTADA, ctx(), 0);
  assert.equal(d.tipo, 'calar');
  assert.match(d.motivo, /^texto-recusado:/);
});

test('cidade de outra unidade da rede: CALAR (endereço de outra unidade)', () => {
  const d = decidirDoDegrau(OUTRA_CIDADE, ctx(), 0);
  assert.deepEqual([d.tipo, d.motivo], ['calar', 'texto-recusado:endereco-outro']);
});

test('a consulta que a franquia tem, citada certa: MANDAR; errada: CALAR', () => {
  assert.equal(decidirDoDegrau('Lembrando da sua consulta no dia 15/12 às 14:30.', ctx('2026-12-15T14:30'), 0).tipo, 'mandar');
  const errada = decidirDoDegrau('Lembrando da sua consulta no dia 16/12 às 14:30.', ctx('2026-12-15T14:30'), 0);
  assert.equal(errada.tipo, 'calar');
});

test('o endereço da PRÓPRIA unidade, certo, passa; o de outra rua, não', () => {
  assert.equal(decidirDoDegrau('Ficamos na Rua das Flores, 123. Posso te ajudar?', ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Ficamos na Rua dos Cravos, 9. Posso te ajudar?', ctx(), 0).tipo, 'calar');
});

test('link escrito pelo modelo: CALAR; valor em reais NÃO é conferido aqui (o guardrail da régua o faz)', () => {
  assert.equal(decidirDoDegrau('Veja em https://exemplo.com/clinica se quiser.', ctx(), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('A avaliação custa R$ 150, posso ver um horário?', ctx(), 0).tipo, 'mandar');
});

test('sem consulta, «ver os horários de quinta» é oferta de olhar a agenda e SAI; com consulta em outro dia, não', () => {
  const oferta = 'Oi! Quer que eu veja os horários de quinta para você?';
  assert.equal(decidirDoDegrau(oferta, ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é na quinta às 14:30, combinado?', ctx('2026-12-11T14:30'), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é na sexta às 14:30, combinado?', ctx('2026-12-11T14:30'), 0).tipo, 'mandar');
});

test('1ª recusa tenta de novo; a 2ª deixa o degrau pulado', () => {
  assert.equal((decidirDoDegrau(DATA_INVENTADA, ctx(), 0) as Extract<Decisao, { tipo: 'calar' }>).tentarDeNovo, true);
  assert.equal((decidirDoDegrau(DATA_INVENTADA, ctx(), 1) as Extract<Decisao, { tipo: 'calar' }>).tentarDeNovo, false);
});

// ── os três estados da chave ───────────────────────────────────────────────────────────────────────
test('DESLIGADA (o padrão): nada é lido, nada é registrado, o texto sai como na main', async () => {
  assert.equal(estadoDoPortaoDoFollowUp(unit.slug), 'desligado');
  const { d, chamadas } = deps('desligado');
  const r = await passar(DATA_INVENTADA, d);
  assert.equal(r.aplicar.tipo, 'mandar');
  assert.deepEqual([chamadas.vinculo, chamadas.rede, chamadas.registrar.length], [0, 0, 0]);
});

test('SÓ NO PAPEL: decide «calar» e REGISTRA, mas o que se aplica é «mandar» (o envio não muda), em todas as vezes', async () => {
  const { d, chamadas } = deps('seco');
  for (let i = 0; i < 3; i++) {
    const r = await passar(DATA_INVENTADA, d);
    assert.equal(r.decisao.tipo, 'calar');
    assert.equal(r.aplicar.tipo, 'mandar');
  }
  assert.equal(chamadas.registrar.length, 3);
  // o papel não conta recusa: ligar depois começa do zero (1ª recusa = tenta de novo)
  const { d: ligado } = deps('ligado');
  const r = await passar(DATA_INVENTADA, ligado);
  assert.deepEqual(r.aplicar.tipo === 'calar' && r.aplicar.tentarDeNovo, true);
});

test('SÓ NO PAPEL com texto bom: «mandar» registrado', async () => {
  const { d, chamadas } = deps('seco');
  const r = await passar(BOM, d);
  assert.equal(r.aplicar.tipo, 'mandar');
  assert.deepEqual(chamadas.registrar.map((x) => x.tipo), ['mandar']);
});

test('LIGADA: texto bom sai; texto recusado não sai, tenta de novo uma vez e depois o degrau fica pulado', async () => {
  const { d } = deps('ligado');
  assert.equal((await passar(BOM, d, 'c9', 0)).aplicar.tipo, 'mandar');
  const um = (await passar(DATA_INVENTADA, d, 'c1', 1)).aplicar;
  assert.deepEqual([um.tipo, um.tipo === 'calar' && um.tentarDeNovo], ['calar', true]);
  const dois = (await passar(DATA_INVENTADA, d, 'c1', 1)).aplicar;
  assert.deepEqual([dois.tipo, dois.tipo === 'calar' && dois.tentarDeNovo], ['calar', false]);
  // outro degrau da mesma conversa começa do zero
  const outro = (await passar(DATA_INVENTADA, d, 'c1', 2)).aplicar;
  assert.equal(outro.tipo === 'calar' && outro.tentarDeNovo, true);
});

test('LIGADA: um texto bom depois de uma recusa zera a conta do degrau', async () => {
  const { d } = deps('ligado');
  await passar(DATA_INVENTADA, d, 'c2', 0);
  await passar(BOM, d, 'c2', 0);
  const r = (await passar(DATA_INVENTADA, d, 'c2', 0)).aplicar;
  assert.equal(r.tipo === 'calar' && r.tentarDeNovo, true);
});

test('o portão FALHOU (franquia/rede/banco): o texto sai como sempre — a régua não para por causa dele', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { d, chamadas } = deps(estado, { vinculo: async () => { throw new Error('banco fora'); } });
    const r = await passar(DATA_INVENTADA, d);
    assert.equal(r.aplicar.tipo, 'mandar', estado);
    assert.equal(chamadas.registrar.length, 0);
  }
});

test('Caxias e Petrópolis: a chave não vale nunca (nem com linha gravada)', () => {
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    _semearParaTeste([{ slug, automacao: 'follow-up-um-cerebro', estado: 'ligado' }]);
    assert.equal(estadoDoPortaoDoFollowUp(slug), 'desligado', slug);
  }
});

// ── o registro ─────────────────────────────────────────────────────────────────────────────────────
test('o registro guarda o TIPO em campo próprio (`valor`) e o motivo em `motivo` — contável por tipo', () => {
  registrarDecisaoDoDegrau(unit, 1, { tipo: 'mandar', motivo: 'ok' });
  registrarDecisaoDoDegrau(unit, 2, { tipo: 'calar', motivo: 'texto-recusado:data-errada', tentarDeNovo: true });
  assert.deepEqual(
    gravadas.map((g) => [g.kommoLeadId, g.automacao, g.alvo, g.acao, g.valor, g.motivo]),
    [
      [1, 'follow-up-um-cerebro', 'follow-up', 'mandaria', 'mandar', 'ok'],
      [2, 'follow-up-um-cerebro', 'follow-up', 'pularia', 'calar', 'texto-recusado:data-errada'],
    ],
  );
});

test('sem consulta, a data CONCRETA continua recusada (só o dia da semana solto e «amanhã» passam)', () => {
  assert.equal(decidirDoDegrau('Oi! Sua avaliação ficou para o dia 15/12, tudo certo?', ctx(), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('Oi! Posso ver os horários de amanhã para você?', ctx(), 0).tipo, 'mandar');
});

test('a leitura do estado falhar também não para a régua', async () => {
  const { d } = deps('ligado', { estado: () => { throw new Error('estado fora'); } });
  assert.equal((await passar(DATA_INVENTADA, d)).aplicar.tipo, 'mandar');
});

test('nova tentativa: o agente recebe o motivo da recusa anterior — só no LIGADO; desligada e papel não deixam rastro', async () => {
  await passar(DATA_INVENTADA, deps('desligado').d, 'c5', 0);
  await passar(DATA_INVENTADA, deps('seco').d, 'c5', 0);
  assert.equal(motivoDaRecusaAnterior('c5', 0), null);
  await passar(DATA_INVENTADA, deps('ligado').d, 'c5', 0);
  const m = motivoDaRecusaAnterior('c5', 0);
  assert.match(m ?? '', /^texto-recusado:/);
  assert.match(instrucaoParaEvitar(m!), /Não cite data, horário, dia da semana, endereço, link nem vaga/);
  assert.equal(motivoDaRecusaAnterior('c5', 1), null);
});
