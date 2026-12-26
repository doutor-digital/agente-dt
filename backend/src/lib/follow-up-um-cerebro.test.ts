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
  estadoDoPortaoDoFollowUp,
  motivoParaEvitar,
  passarPeloPortaoDoDegrau,
  registrarDecisaoDoDegrau,
  semAVespera,
  semHorarioDeFuncionamento,
  semHorasDoPaciente,
  semOfertaDeVerAAgenda,
  type Decisao,
  type DependenciasDoPortao,
} from './follow-up-um-cerebro.js';
import { esquecerRecusasDaConversa, esquecerTodasAsRecusas, motivoDaRecusaAnterior } from './follow-up-um-cerebro-recusas.js';
import { instrucaoParaEvitar } from '../agent/follow-up.js';
import { addMessage } from '../services/conversations.service.js';
import type { UnidadeDaRede } from '../agent/rede-doutor-hernia.js';

const gravadas: Array<{ kommoLeadId: number; automacao: string; alvo: string; acao: string; valor: string | null; noCartao: string | null; motivo: string | null }> = [];
Object.defineProperty(prisma, 'automacaoSimulacao', {
  value: { upsert: async (a: { create: (typeof gravadas)[number] }) => void gravadas.push(a.create), deleteMany: async () => ({}) },
  configurable: true,
});

Object.defineProperty(prisma, 'message', { value: { create: async () => ({ id: 'm1' }) }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { update: async () => ({}) }, configurable: true });

const rede: UnidadeDaRede[] = [
  { id: '1', slug: 'doutor-hernia-araguaina', cidade: 'Araguaína/TO', kommoSubdomain: null, contaDoCrm: null, whatsapp: null, endereco: 'Rua das Flores, 123, Centro, Araguaína/TO' },
  { id: '2', slug: 'doutor-hernia-balsas', cidade: 'Balsas/MA', kommoSubdomain: null, contaDoCrm: null, whatsapp: null, endereco: 'Avenida Central, 50, Balsas/MA' },
];
const unit = { id: 'u1', slug: 'doutor-hernia-araguaina', spineTimezone: 'America/Araguaina' };
// Relógio fixo: quem lê a recusa guardada (que vale 1 h a partir de AGORA) tem de ler com AGORA, não com o relógio de verdade,
// senão o teste cai depois das 16:00 UTC de 10/12/2026 (foi o que aconteceu).
const AGORA = new Date('2026-12-10T15:00:00Z');
const ctx = (consulta: string | null = null, falasDoPaciente: string[] = []) => ({ slug: unit.slug, consulta, rede, agora: AGORA, falasDoPaciente });

const BOM = 'Oi! Vi que a gente conversou sobre a dor na coluna. Quer que eu veja os horários para você?';
const DATA_INVENTADA = 'Oi! Tenho um horário no dia 15/12 às 14h para você.';
const OUTRA_CIDADE = 'Oi! Nossa clínica fica em Balsas, perto do centro. Posso te ajudar com o horário?';

function deps(estado: 'desligado' | 'seco' | 'ligado', extra: Partial<DependenciasDoPortao> = {}) {
  const chamadas = { vinculo: 0, rede: 0, falas: 0, registrar: [] as Decisao[], onde: [] as Array<{ indice: number; tentativa: number }> };
  const d: DependenciasDoPortao = {
    estado: () => estado,
    vinculo: async () => (chamadas.vinculo++, null),
    rede: async () => (chamadas.rede++, rede),
    falasDoPaciente: async () => (chamadas.falas++, []),
    registrar: (_u, _l, dec, onde) => void (chamadas.registrar.push(dec), chamadas.onde.push(onde)),
    agora: () => AGORA,
    ...extra,
  };
  return { d, chamadas };
}
const passar = (texto: string, d: DependenciasDoPortao, conversationId = 'c1', indice = 0) =>
  passarPeloPortaoDoDegrau({ unit, leadId: 28000001, conversationId, indice, texto }, d);

beforeEach(() => {
  gravadas.length = 0;
  esquecerTodasAsRecusas();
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
  assert.equal(decidirDoDegrau('Oi! Sua consulta é na terça às 14:30, combinado?', ctx('2026-12-18T14:30'), 0).tipo, 'calar'); // 18/12/2026 é sexta
  assert.equal(decidirDoDegrau('Oi! Sua consulta é na sexta às 14:30, combinado?', ctx('2026-12-18T14:30'), 0).tipo, 'mandar');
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
  assert.deepEqual([chamadas.vinculo, chamadas.rede, chamadas.falas, chamadas.registrar.length], [0, 0, 0, 0]);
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
test('o registro guarda o TIPO em campo próprio (`valor`), o desfecho em `noCartao`, o degrau e a tentativa no `alvo` — contável por tipo', () => {
  registrarDecisaoDoDegrau(unit, 1, { tipo: 'mandar', motivo: 'ok' }, { indice: 0, tentativa: 1 });
  registrarDecisaoDoDegrau(unit, 2, { tipo: 'calar', motivo: 'texto-recusado:data-errada', tentarDeNovo: true }, { indice: 1, tentativa: 1 });
  registrarDecisaoDoDegrau(unit, 2, { tipo: 'calar', motivo: 'texto-recusado:data-errada', tentarDeNovo: false }, { indice: 1, tentativa: 2 });
  assert.deepEqual(
    gravadas.map((g) => [g.kommoLeadId, g.automacao, g.alvo, g.acao, g.valor, g.noCartao, g.motivo]),
    [
      [1, 'follow-up-um-cerebro', 'follow-up:d1:t1', 'mandaria', 'mandar', 'envia', 'ok'],
      [2, 'follow-up-um-cerebro', 'follow-up:d2:t1', 'pularia', 'calar', 'reescreve', 'texto-recusado:data-errada'],
      [2, 'follow-up-um-cerebro', 'follow-up:d2:t2', 'pularia', 'calar', 'pula', 'texto-recusado:data-errada'],
    ],
  );
});

test('o papel NÃO perde recusas: o «mandaria» do degrau seguinte não sobrescreve o «pularia» do anterior (uma linha por degrau)', () => {
  registrarDecisaoDoDegrau(unit, 7, { tipo: 'calar', motivo: 'texto-recusado:hora-errada', tentarDeNovo: true }, { indice: 0, tentativa: 1 });
  registrarDecisaoDoDegrau(unit, 7, { tipo: 'mandar', motivo: 'ok' }, { indice: 1, tentativa: 1 });
  assert.equal(new Set(gravadas.map((g) => g.alvo)).size, 2);
  assert.deepEqual(gravadas.map((g) => g.valor), ['calar', 'mandar']);
});

test('passando pelo portão, o papel registra o degrau e a tentativa de cada decisão; a recusa que a reescrita resolveu continua contável (ligada)', async () => {
  const { d, chamadas } = deps('ligado');
  await passar(DATA_INVENTADA, d, 'c3', 2); // t1 recusada
  await passar(BOM, d, 'c3', 2); // t2 passou
  assert.deepEqual(chamadas.onde, [{ indice: 2, tentativa: 1 }, { indice: 2, tentativa: 2 }]);
  assert.deepEqual(chamadas.registrar.map((x) => x.tipo), ['calar', 'mandar']);
});

// ── 1. a OFERTA de ver a agenda não é promessa de vaga ─────────────────────────────────────────────
test('oferta de CONSULTAR a agenda passa, em vários fraseados (é o que o prompt da régua pede)', () => {
  for (const f of [
    'Oi! Consigo ver os horários desta semana pra você?',
    'Oi! Posso ver os horários desta semana pra você?',
    'Oi! Vou verificar a disponibilidade na agenda e já te falo, pode ser?',
    'Oi! Consigo olhar os horários disponíveis para você ainda esta semana?',
    'Oi! Conseguimos ver uma vaga para você nos próximos dias?',
    'Oi! Posso consultar a agenda e ver se tem horário livre para você?',
    'Oi! Consigo checar os melhores horários para você?',
  ]) {
    assert.equal(decidirDoDegrau(f, ctx(), 0).tipo, 'mandar', f);
  }
});

test('AFIRMAR vaga ou horário continua recusado, mesmo ao lado de uma oferta de ver a agenda', () => {
  for (const f of [
    'Oi! Tenho uma vaga amanhã para você.',
    'Oi! Consigo uma vaga ainda esta semana para você, quer?',
    'Oi! Posso ver os horários, e já reservei uma vaga para você.',
    'Oi! Posso ver os horários: tenho às 14h disponível.',
  ]) {
    assert.equal(decidirDoDegrau(f, ctx(), 0).tipo, 'calar', f);
  }
  assert.equal(semOfertaDeVerAAgenda('Posso ver os horários?').includes('horários'), false);
});

// ── 2. hora de funcionamento e hora que o paciente disse ────────────────────────────────────────────
test('horário de FUNCIONAMENTO passa; hora oferecida como horário de consulta, não', () => {
  assert.equal(decidirDoDegrau('Oi! Atendemos das 8h às 18h, de segunda a sexta. Quer que eu veja os horários?', ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Estamos abertos de 08:00 às 18:00. Posso ver os horários?', ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Atendemos até as 18h, posso ver os horários?', ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Tenho horário às 14h para você.', ctx(), 0).tipo, 'calar');
  assert.equal(semHorarioDeFuncionamento('das 8h às 18h').trim(), '');
});

test('a hora que o PRÓPRIO paciente disse passa (sem consulta); outra hora, não', () => {
  const falas = ['Só posso depois das 17h', 'moro longe'];
  assert.equal(decidirDoDegrau('Oi! Entendi, depois das 17h fica melhor para você? Posso ver os horários.', ctx(null, falas), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Entendi, depois das 15h fica melhor para você?', ctx(null, falas), 0).tipo, 'calar');
  assert.equal(semHorasDoPaciente('às 17h30 e às 17h', ['17h30']).includes('17h30'), false);
  assert.equal(semHorasDoPaciente('às 17h30 e às 17h', ['17h30']).includes('17h'), true);
});

// ── 3. a VÉSPERA da consulta é lastro (cobrança do Pix) ─────────────────────────────────────────────
test('cobrança do Pix: o prazo «até a véspera da consulta» passa; outra data, não', () => {
  const consulta = '2026-12-15T14:30'; // terça; a véspera é segunda 14/12
  assert.equal(decidirDoDegrau('Oi! Para garantir sua consulta do dia 15/12 às 14:30, o Pix pode ser feito até segunda, 14/12.', ctx(consulta), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 15/12 às 14:30 e o prazo do Pix é dia 14 de dezembro.', ctx(consulta), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 15/12 às 14:30 e o prazo do Pix é até 13/12.', ctx(consulta), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 16/12 às 14:30 e o Pix vai até 14/12.', ctx(consulta), 0).tipo, 'calar');
  assert.equal(semAVespera('até segunda, 14/12', consulta, AGORA).replace(/[\s,]+/g, ' ').trim(), 'até');
});

test('a véspera que é «amanhã»/«hoje» também passa (relativa ao dia real)', () => {
  // AGORA = 10/12 12:00 em Belém; consulta dia 12 → véspera = 11/12 = amanhã
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 12/12 às 09:00; o Pix vai até amanhã.', ctx('2026-12-12T09:00'), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 20/12 às 09:00; o Pix vai até amanhã.', ctx('2026-12-20T09:00'), 0).tipo, 'calar');
});

test('degrau de PAGAMENTO sem consulta no vínculo: data, hora e dia do prazo não têm como ser conferidos e passam; vaga e endereço de outra unidade, não', () => {
  const pix = (consulta: string | null = null) => ({ ...ctx(consulta), pagamento: true });
  assert.equal(decidirDoDegrau('Oi! Para garantir sua consulta de quinta, 17/12, às 14h, o Pix vai até quarta, 16/12.', pix(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Tenho uma vaga amanhã, faça o Pix e eu reservo.', pix(), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é em Balsas, faça o Pix até amanhã.', pix(), 0).tipo, 'calar');
  // COM consulta no vínculo continua conferido
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 20/12 às 14:30, Pix até 19/12.', pix('2026-12-20T14:30'), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Sua consulta é dia 22/12 às 14:30, Pix até 21/12.', pix('2026-12-20T14:30'), 0).tipo, 'calar');
  // a mesma frase em degrau que NÃO é de pagamento, sem consulta, é recusada (data concreta)
  assert.equal(decidirDoDegrau('Oi! Para garantir sua consulta de quinta, 17/12, às 14h, o Pix vai até quarta, 16/12.', ctx(), 0).tipo, 'calar');
});

// ── 4. a escada recomeçou: a contagem de recusas não sobrevive ───────────────────────────────────────
test('a escada recomeça (o paciente escreveu: addMessage): a recusa antiga é esquecida — o degrau novo tem a nova tentativa e o «evitar» antigo some', async () => {
  const { d } = deps('ligado');
  await passar(DATA_INVENTADA, d, 'c7', 0);
  assert.ok(motivoDaRecusaAnterior('c7', 0, AGORA.getTime()));
  esquecerRecusasDaConversa('c7');
  assert.equal(motivoDaRecusaAnterior('c7', 0, AGORA.getTime()), null);
  const r = (await passar(DATA_INVENTADA, d, 'c7', 0)).aplicar;
  assert.equal(r.tipo === 'calar' && r.tentarDeNovo, true);
  // só a conversa que recomeçou é esquecida
  await passar(DATA_INVENTADA, d, 'c8', 0);
  esquecerRecusasDaConversa('c7');
  assert.ok(motivoDaRecusaAnterior('c8', 0, AGORA.getTime()));
});

// ── 5. a frase da nova tentativa depende do motivo e do tipo de escada ──────────────────────────────
test('instrução da nova tentativa: depende do motivo, do último degrau e da escada de pagamento', () => {
  const comum = instrucaoParaEvitar('texto-recusado:hora-errada');
  assert.match(comum, /afirmava um horário/);
  assert.match(comum, /pergunte se ele quer que você veja os horários/);
  const ultimo = instrucaoParaEvitar('texto-recusado:data-errada', { ultimoDegrau: true });
  assert.match(ultimo, /afirmava uma data/);
  assert.match(ultimo, /NÃO faça pergunta/);
  assert.doesNotMatch(ultimo, /veja os horários/);
  const pix = instrucaoParaEvitar('texto-recusado:dia-da-semana', { escadaDePagamento: true });
  assert.match(pix, /JÁ está marcada: não ofereça ver horários/);
  assert.match(pix, /prazo para pagar \(a véspera da consulta\)/);
  assert.doesNotMatch(pix, /pergunte se ele quer/);
  assert.match(instrucaoParaEvitar('texto-recusado:data-errada', { escadaDePagamento: true, ultimoDegrau: true }), /Não faça pergunta/);
});

test('sem consulta, a data CONCRETA continua recusada (só o dia da semana solto e «amanhã» passam); «24/7» não é data', () => {
  assert.equal(decidirDoDegrau('Oi! Sua avaliação ficou para o dia 15/12, tudo certo?', ctx(), 0).tipo, 'calar');
  assert.equal(decidirDoDegrau('Oi! Posso ver os horários de amanhã para você?', ctx(), 0).tipo, 'mandar');
  assert.equal(decidirDoDegrau('Oi! Nosso atendimento por WhatsApp é 24/7, posso ver os horários?', ctx(), 0).tipo, 'mandar');
});

test('a leitura do estado falhar também não para a régua', async () => {
  const { d } = deps('ligado', { estado: () => { throw new Error('estado fora'); } });
  assert.equal((await passar(DATA_INVENTADA, d)).aplicar.tipo, 'mandar');
});

test('nova tentativa: o agente recebe o motivo da recusa anterior — só no LIGADO; desligada e papel não deixam rastro', async () => {
  await passar(DATA_INVENTADA, deps('desligado').d, 'c5', 0);
  await passar(DATA_INVENTADA, deps('seco').d, 'c5', 0);
  assert.equal(motivoDaRecusaAnterior('c5', 0, AGORA.getTime()), null);
  await passar(DATA_INVENTADA, deps('ligado').d, 'c5', 0);
  const m = motivoDaRecusaAnterior('c5', 0, AGORA.getTime());
  assert.match(m ?? '', /^texto-recusado:/);
  assert.equal(motivoDaRecusaAnterior('c5', 1, AGORA.getTime()), null);
});

test('o paciente escreveu (addMessage, o ponto onde a escada volta ao degrau 0): a recusa da conversa é esquecida; fala da Sofia não esquece', async () => {
  await passar(DATA_INVENTADA, deps('ligado').d, 'c11', 0);
  assert.ok(motivoDaRecusaAnterior('c11', 0, AGORA.getTime()));
  await addMessage({ conversationId: 'c11', role: 'assistant', content: 'Oi!' });
  assert.ok(motivoDaRecusaAnterior('c11', 0, AGORA.getTime()));
  await addMessage({ conversationId: 'c11', role: 'user', content: 'Oi, tudo bem?' });
  assert.equal(motivoDaRecusaAnterior('c11', 0, AGORA.getTime()), null);
});

test('«há vaga» COM e SEM acento é afirmação de vaga (o \\b do JS não trata «á» como letra)', () => {
  for (const f of ['Oi! Fui ver aqui e há vaga para você amanhã.', 'Oi! Fui ver aqui e ha vaga para voce amanha.', 'Oi! Vi a agenda: há horário livre amanhã, quer?']) {
    assert.equal(decidirDoDegrau(f, ctx(), 0).tipo, 'calar', f);
  }
  // e a oferta de consultar continua passando, com acento
  assert.equal(decidirDoDegrau('Oi! Posso ver se há horário para você?', ctx(), 0).tipo, 'mandar');
});

test('o «evitar» só vai ao agente com a chave LIGADA: desligada (ou em papel) com recusa guardada no mapa = prompt da main', async () => {
  await passar(DATA_INVENTADA, deps('ligado').d, 'c12', 0);
  assert.ok(motivoDaRecusaAnterior('c12', 0, AGORA.getTime())); // a recusa está guardada
  _esquecerOBancoParaTeste();
  assert.equal(motivoParaEvitar(unit.slug, 'c12', 0, AGORA.getTime()), null); // desligada (o padrão)
  _semearParaTeste([{ slug: unit.slug, automacao: 'follow-up-um-cerebro', estado: 'seco' }]);
  assert.equal(motivoParaEvitar(unit.slug, 'c12', 0, AGORA.getTime()), null); // só no papel: o envio não muda
  _semearParaTeste([{ slug: unit.slug, automacao: 'follow-up-um-cerebro', estado: 'ligado' }]);
  assert.match(motivoParaEvitar(unit.slug, 'c12', 0, AGORA.getTime()) ?? '', /^texto-recusado:/);
});

// ── a cidade que o PACIENTE citou (26/12: as 3 recusas medidas nas unidades em teste eram falso alarme) ───────────────
const comCidade = (slug: string, cidade: string): UnidadeDaRede => ({ id: slug, slug, cidade, kommoSubdomain: null, contaDoCrm: null, whatsapp: null, endereco: `Avenida Central, 50, Centro, ${cidade}` });
const redeVizinha = [comCidade('acailandia', 'Açailândia/MA'), comCidade('maraba', 'Marabá/PA'), comCidade('balsas', 'Balsas/MA'), comCidade('araguaina', 'Araguaína/TO')];
const ctxVizinho = (slug: string, falasDoPaciente: string[]) => ({ slug, consulta: null, rede: redeVizinha, agora: AGORA, falasDoPaciente });

test('a paciente perguntou de Marabá e o degrau responde «Açailândia ou Marabá»: MANDAR (mesmo sem acento na fala dela)', () => {
  const texto = 'Oi! Você prefere ser atendida em Açailândia ou Marabá?';
  assert.equal(decidirDoDegrau(texto, ctxVizinho('acailandia', ['voces atendem em maraba?']), 0).tipo, 'mandar');
});

test('o paciente disse que ia para Araguaína e o degrau fala de Araguaína: MANDAR', () => {
  const texto = 'Oi! Conseguiu se organizar para a ida a Araguaína?';
  assert.equal(decidirDoDegrau(texto, ctxVizinho('balsas', ['semana que vem eu vou pra Araguaína']), 0).tipo, 'mandar');
});

test('cidade que o paciente NÃO citou continua recusada, mesmo que ele tenha citado outra', () => {
  const d = decidirDoDegrau('Oi! Nossa clínica fica em Marabá.', ctxVizinho('balsas', ['vou pra Araguaína']), 0);
  assert.deepEqual([d.tipo, d.motivo], ['calar', 'texto-recusado:endereco-outro']);
});

test('citar a cidade não libera rua nem CEP que não são da unidade', () => {
  for (const texto of ['Em Marabá ficamos na Rua dos Cravos, 9.', 'Em Marabá, CEP 68500-111.']) {
    assert.equal(decidirDoDegrau(texto, ctxVizinho('acailandia', ['e em Marabá?']), 0).motivo, 'texto-recusado:endereco-outro', texto);
  }
});

test('o portão lê as falas do paciente da conversa: a cidade citada nelas passa', async () => {
  const { d } = deps('ligado', { falasDoPaciente: async () => ['e em Balsas, tem clínica?'] });
  assert.equal((await passar('Temos uma unidade em Balsas. Quer o contato de lá?', d, 'conversa-cidade')).aplicar.tipo, 'mandar');
});

test('citar a cidade não libera dizer que a clínica ou a consulta é LÁ', () => {
  const c = ctxVizinho('balsas', ['vocês ficam em Araguaína?']);
  for (const texto of [
    'Sim, nossa clínica fica em Araguaína.',
    'Ficamos em Araguaína, posso ajudar?',
    'A clínica fica na cidade de Araguaína.',
    'Sua consulta é amanhã em Araguaína.',
    'Sua avaliação pode ser na nossa unidade de Araguaína.',
  ]) {
    assert.equal(decidirDoDegrau(texto, c, 0).motivo, 'texto-recusado:endereco-outro', texto);
  }
  for (const texto of ['Não ficamos em Araguaína, e sim em Balsas.', 'Temos uma unidade em Araguaína. Quer o contato de lá?']) {
    assert.equal(decidirDoDegrau(texto, c, 0).tipo, 'mandar', texto);
  }
});
