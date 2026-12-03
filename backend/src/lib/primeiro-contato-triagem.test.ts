/**
 * Chave `primeiro-contato-triagem` (03/12/2026): dentro do cadastro no 1º contato, barra só o "não é lead" CLARO
 * (fornecedor, equipe, outra unidade, engano) — pela leitura da IA ou pelo nome de um profissional da escala da unidade.
 * Olímpia: "ALEMÃO AR-CONDICIONADO", o próprio fisioterapeuta (idStaff 980) e o contato de outra unidade viraram lead.
 */
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { _semearParaTeste } from './automacoes-estado.js';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { deveCriarNaFranquia } from './cadastro-na-franquia.js';
import {
  _limparCacheParaTeste,
  decidirCadastroDoLead,
  profissionalPeloNome,
  type DepsDoCadastro,
} from './cadastro-todo-lead.js';
import { verificarCatalogo, automacaoPorId } from './automacoes.js';
import type { DecisaoDaIa } from './cadastro-triagem-ia.js';

const OLIMPIA = { id: 'u-olimpia', slug: 'doutor-hernia-olimpia' };
const PACIENTE = '5517988887777';
const SEM_AGENDAR = deveCriarNaFranquia({ ferramentas: ['registrar_campo'] });
const AGENDOU = deveCriarNaFranquia({ ferramentas: ['agendar_consulta'] });
const ESCALA = [{ inicio: '07:00', fim: '19:00', idStaff: 980, nome: 'Dr. Mateus Massoneto' }];

interface Opcoes {
  veredito?: DecisaoDaIa | 'lanca';
  falas?: string[];
  anuncio?: { titulo: string; anuncio: string; campanha: string; plataforma: string; origem: string } | null;
  contato?: string | null;
  escala?: unknown;
}

function deps(o: Opcoes = {}): DepsDoCadastro & { chamadas: string[] } {
  const chamadas: string[] = [];
  return {
    chamadas,
    async situacaoNaFranquia() { return 'nova'; },
    async telefoneDaConversa() { return PACIENTE; },
    casamentoLigado: () => false,
    async unidadesDoTelefone() { return [OLIMPIA.slug]; },
    async anuncioDoLead() { chamadas.push('anuncio'); return o.anuncio ?? null; },
    async falasDoPaciente() { chamadas.push('falas'); return o.falas ?? ['Boa tarde, sou da Alemão Ar Condicionado, vim fazer a manutenção']; },
    async avaliarPelaIa() {
      chamadas.push('ia');
      if (o.veredito === 'lanca') throw new Error('API fora do ar');
      return o.veredito ?? { decisao: 'nao_lead', motivo: 'fornecedor de ar-condicionado' };
    },
    async profissionalComEsteNome() {
      chamadas.push('nome');
      return profissionalPeloNome(o.contato ?? null, o.escala === undefined ? ESCALA : o.escala);
    },
  };
}

const ligar = (pc: 'ligado' | 'seco' | null, triagem: 'ligado' | 'seco' | null) =>
  _semearParaTeste([
    ...(pc ? [{ slug: OLIMPIA.slug, automacao: 'cadastro-lead-primeiro-contato', estado: pc }] : []),
    ...(triagem ? [{ slug: OLIMPIA.slug, automacao: 'primeiro-contato-triagem', estado: triagem }] : []),
  ]);

let simulacoes: Array<Record<string, unknown>> = [];
let leadSeq = 100;

beforeEach(() => {
  _semearParaTeste([]);
  _limparCacheParaTeste();
  process.env.NUMEROS_INTERNOS = 'joao:98999999464';
  simulacoes = [];
  for (const nivel of ['info', 'warn'] as const) mock.method(logger, nivel, (() => undefined) as never);
  Object.defineProperty(prisma, 'automacaoSimulacao', {
    value: { upsert: async (a: { create: Record<string, unknown> }) => { simulacoes.push(a.create); }, deleteMany: async () => ({ count: 0 }) },
    configurable: true,
  });
});
afterEach(() => mock.restoreAll());

const decidir = (d: DepsDoCadastro, legado = SEM_AGENDAR) => decidirCadastroDoLead({ unit: OLIMPIA, leadId: ++leadSeq, legado }, d);

test('catálogo: a chave nova existe, tem seco, nasce desligada e o catálogo segue válido', () => {
  const a = automacaoPorId('primeiro-contato-triagem');
  assert.equal(a?.chave, 'PRIMEIRO_CONTATO_TRIAGEM_SLUGS');
  assert.equal(a?.temSeco, true);
  assert.equal(a?.quandoVazio, 'desligado');
  assert.ok(a?.oQueFaz && a.pegadinha);
  assert.deepEqual(verificarCatalogo(), []);
});

test('LIGADA: fornecedor ("não é lead" pela IA) NÃO é cadastrado', async () => {
  ligar('ligado', 'ligado');
  const d = deps();
  const r = await decidir(d);
  assert.equal(r.criar, false);
  assert.equal(r.silenciosa, true);
  assert.match(r.motivo, /nao-lead/);
  assert.ok(d.chamadas.includes('ia'));
});

test('LIGADA: lead de verdade continua cadastrando (1º contato, origem IA SOFIA)', async () => {
  ligar('ligado', 'ligado');
  const r = await decidir(deps({ veredito: { decisao: 'lead', motivo: 'dor na lombar' }, falas: ['Estou com dor na coluna, quanto custa?'] }));
  assert.equal(r.criar, true);
  assert.equal(r.soLead, true);
  assert.equal(r.primeiroContato, true);
});

test('LIGADA: dúvida da IA ("oi") CADASTRA — o pedido da franquia é cadastrar todo possível paciente', async () => {
  ligar('ligado', 'ligado');
  const r = await decidir(deps({ veredito: { decisao: 'duvida', motivo: 'só disse oi' }, falas: ['oi'] }));
  assert.equal(r.criar, true);
  assert.equal(r.primeiroContato, true);
});

test('LIGADA: FALHA da IA (resposta ilegível, sem chave, exceção) CADASTRA — erro da IA nunca derruba o cadastro', async () => {
  ligar('ligado', 'ligado');
  for (const veredito of [{ decisao: 'duvida' as const, motivo: 'a IA não respondeu', falhou: true }, 'lanca' as const]) {
    const r = await decidir(deps({ veredito }));
    assert.equal(r.criar, true, JSON.stringify(veredito));
    assert.equal(r.primeiroContato, true);
  }
});

test('LIGADA: lead de ANÚNCIO cadastra sem leitura — a IA nem é chamada', async () => {
  ligar('ligado', 'ligado');
  const d = deps({ anuncio: { titulo: 'Hérnia de disco', anuncio: 'AD 1', campanha: 'Hernia Olimpia', plataforma: 'Facebook', origem: 'Meta-Facebook' } });
  const r = await decidir(d);
  assert.equal(r.criar, true);
  assert.ok(!d.chamadas.includes('ia'), 'sem leitura');
  assert.ok(!d.chamadas.includes('falas'));
});

test('LIGADA: o nome do contato é o do fisioterapeuta da escala → barra SEM gastar IA', async () => {
  ligar('ligado', 'ligado');
  const d = deps({ contato: 'MATEUS MASSONETO', veredito: { decisao: 'lead', motivo: 'x' } });
  const r = await decidir(d);
  assert.equal(r.criar, false);
  assert.ok(!d.chamadas.includes('ia'));
  assert.ok(!d.chamadas.includes('falas'));
});

test('LIGADA: quem agendou não passa pela triagem (segue como segue hoje)', async () => {
  ligar('ligado', 'ligado');
  const d = deps();
  const r = await decidir(d, AGENDOU);
  assert.equal(r.criar, true);
  assert.equal(r.soLead, false);
  assert.deepEqual(d.chamadas, []);
});

test('LIGADA: número interno e telefone em 3+ unidades continuam barrados, antes de qualquer leitura', async () => {
  ligar('ligado', 'ligado');
  const d = { ...deps(), async telefoneDaConversa() { return '5598999999464'; } };
  assert.equal((await decidir(d)).criar, false);
  assert.ok(!d.chamadas.includes('ia'));
});

test('LIGADA: o teto da triagem vale — a leitura repetida (mesma fala, ou antes de 10 min) não chama a IA de novo', async () => {
  ligar('ligado', 'ligado');
  const d = deps();
  const leadId = 555;
  await decidirCadastroDoLead({ unit: OLIMPIA, leadId, legado: SEM_AGENDAR }, d);
  await decidirCadastroDoLead({ unit: OLIMPIA, leadId, legado: SEM_AGENDAR }, d);
  await decidirCadastroDoLead({ unit: OLIMPIA, leadId, legado: SEM_AGENDAR }, d);
  assert.equal(d.chamadas.filter((c) => c === 'ia').length, 1);
});

test('SECO (chave nova) com o 1º contato LIGADO: lê, registra "barraria", mas CADASTRA como hoje', async () => {
  ligar('ligado', 'seco');
  const d = deps();
  const r = await decidir(d);
  assert.equal(r.criar, true);
  assert.equal(r.primeiroContato, true);
  assert.ok(d.chamadas.includes('ia'));
  const s = simulacoes.find((x) => x.automacao === 'primeiro-contato-triagem');
  assert.ok(s, 'aparece na lista "o que ela faria" da chave nova');
  assert.equal(s!.acao, 'pularia');
  assert.equal(s!.valor, 'nao-lead-pela-ia');
});

test('SECO pelo nome: registra "nao-lead-pelo-nome" e cadastra', async () => {
  ligar('ligado', 'seco');
  const r = await decidir(deps({ contato: 'Mateus Massoneto' }));
  assert.equal(r.criar, true);
  assert.equal(simulacoes.find((x) => x.automacao === 'primeiro-contato-triagem')!.valor, 'nao-lead-pelo-nome');
});

test('1º contato em "só no papel" + chave nova LIGADA: nada é criado (a regra de 26/09 decide) e o log diz "barraria"', async () => {
  ligar('seco', 'ligado');
  const r = await decidir(deps());
  assert.deepEqual(r, SEM_AGENDAR);
  assert.ok(simulacoes.some((x) => x.automacao === 'cadastro-lead-primeiro-contato' && x.valor === 'nao-lead-pela-ia'));
});

test('DESLIGADA: o 1º contato é o de hoje, byte a byte — "oi" ou fornecedor, cadastra sem ler nada', async () => {
  ligar('ligado', null);
  const d = deps();
  const r = await decidir(d);
  assert.deepEqual(r, { criar: true, motivo: 'primeiro contato real do paciente com a unidade — lead novo na franquia', soLead: true, primeiroContato: true, telefone: PACIENTE });
  assert.deepEqual(d.chamadas, [], 'nem anúncio, nem falas, nem IA, nem nome');
});

test('chave nova LIGADA sem a chave do 1º contato: não faz nada (vale a regra de 26/09)', async () => {
  ligar(null, 'ligado');
  const d = deps();
  assert.deepEqual(await decidir(d), SEM_AGENDAR);
  assert.deepEqual(d.chamadas, []);
});

test('LIGADA: homônimo do profissional que veio de ANÚNCIO é paciente — o anúncio vale antes do nome, sem leitura', async () => {
  ligar('ligado', 'ligado');
  const d = deps({ contato: 'Mateus Massoneto', anuncio: { titulo: 'Hérnia de disco', anuncio: 'AD 1', campanha: 'Hernia Olimpia', plataforma: 'Facebook', origem: 'Meta-Facebook' } });
  const r = await decidir(d);
  assert.equal(r.criar, true);
  assert.ok(!d.chamadas.includes('nome') && !d.chamadas.includes('ia'));
});

test('1º contato em "só no papel" + chave nova em "só no papel": o "barraria" cai na lista da chave nova e nada é criado', async () => {
  ligar('seco', 'seco');
  const r = await decidir(deps());
  assert.deepEqual(r, SEM_AGENDAR);
  assert.ok(simulacoes.some((x) => x.automacao === 'primeiro-contato-triagem' && x.valor === 'nao-lead-pela-ia'));
});

test('LIGADA: a IA que falha cadastra E avisa (warn) uma vez por lead — a triagem parada não pode ficar invisível', async () => {
  ligar('ligado', 'ligado');
  mock.restoreAll();
  const avisos: string[] = [];
  mock.method(logger, 'info', (() => undefined) as never);
  mock.method(logger, 'warn', ((_o: unknown, msg?: string) => { avisos.push(String(msg)); }) as never);
  const d = deps({ veredito: { decisao: 'duvida', motivo: 'a IA não respondeu', falhou: true } });
  const leadId = 777;
  for (let i = 0; i < 2; i++) assert.equal((await decidirCadastroDoLead({ unit: OLIMPIA, leadId, legado: SEM_AGENDAR }, d)).criar, true);
  assert.equal(avisos.filter((m) => /a triagem do 1º contato não está protegendo/.test(m)).length, 1);
});

test('LIGADA: falha ao conferir o nome não derruba nada — segue para a IA', async () => {
  ligar('ligado', 'ligado');
  const d = { ...deps(), async profissionalComEsteNome(): Promise<string | null> { throw new Error('banco fora'); } };
  const r = await decidir(d);
  assert.equal(r.criar, false, 'a IA ainda barra o fornecedor');
  assert.ok(d.chamadas.includes('ia'));
});

test('profissionalPeloNome: igualdade de palavras sem título, acento nem ordem; nunca por 1 palavra nem por subconjunto', () => {
  assert.equal(profissionalPeloNome('MATEUS MASSONETO', ESCALA), 'Dr. Mateus Massoneto');
  assert.equal(profissionalPeloNome('Dr Massoneto, Mateus', ESCALA), 'Dr. Mateus Massoneto');
  assert.equal(profissionalPeloNome('Mateus', ESCALA), null, 'um nome só não prova nada');
  assert.equal(profissionalPeloNome('Maria Maria', [{ inicio: '07:00', fim: '19:00', idStaff: 3, nome: 'Dra. Maria Maria' }]), null, 'palavra repetida não faz 2 palavras');
  assert.equal(profissionalPeloNome('Mateus Massoneto Junior', ESCALA), null, 'mais palavras = pode ser outra pessoa');
  assert.equal(profissionalPeloNome('Mateus Silva', ESCALA), null);
  assert.equal(profissionalPeloNome(null, ESCALA), null);
  assert.equal(profissionalPeloNome('Mateus Massoneto', null), null);
  assert.equal(profissionalPeloNome('Mateus Massoneto', 'lixo'), null);
  assert.equal(profissionalPeloNome('Maria da Silva', [{ inicio: '07:00', fim: '19:00', idStaff: 1, nome: 'Dra. Maria Silva' }]), 'Dra. Maria Silva', 'ligação "da" não conta');
  assert.equal(profissionalPeloNome('Joao Conceicao', [{ inicio: '07:00', fim: '19:00', idStaff: 2, nome: 'João Conceição' }]), 'João Conceição', 'acento não conta');
});
