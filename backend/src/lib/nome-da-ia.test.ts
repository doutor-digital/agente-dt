/**
 * Nome da IA por faixa de horário (pedido da Dra. Luana, Tatuí, 08/12/2026: «00h–13h30 Sara / 13h30–23h59 Cíntia»).
 * Os nomes aqui são dados de teste: o código não conhece nenhum.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { prisma } from './prisma.js';
import {
  aplicarNomeDaIa,
  lerConfigNomePorTurno,
  minutoLocal,
  nomeAplicadoNaUnidade,
  nomeDaFaixa,
  inicioDaCadeia,
  nomeNaIntencao,
  nomeParaTextoFixo,
  nomePorTurnoLigado,
  reescreverNome,
  resolverNomeDaIa,
} from './nome-da-ia.js';
import { unidadeComNomeDoTurno } from './nome-da-ia-conversa.js';
import { composeFollowUpSystemPrompt, composeSystemPrompt } from '../agent/prompt-composer.js';
import { instrucaoDaCutucada } from '../agent/cutucada.js';
import { conversaParaOModelo } from './cutucada-apos-equipe.js';
import { AUTOMACOES, automacaoPorId, verificarCatalogo } from './automacoes.js';

const CONFIG = {
  faixas: [
    { das: '00:00', ate: '13:30', nome: 'Sara' },
    { das: '13:30', ate: '24:00', nome: 'Cíntia' },
  ],
  continuidadeMin: 120,
  reescreverFontes: true,
};

const SLUG = 'doutor-hernia-tatui';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-tatui', slug: SLUG, name: 'Doutor Hérnia Tatuí', category: 'saude', systemPrompt: '', personaResponseLength: 'normal',
    personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', llmProvider: 'anthropic', anthropicApiKey: 'x',
    personaCompanyName: 'Doutor Hérnia Tatuí', personaAgentName: 'Sara', personaAgentTurnos: CONFIG,
    sourcePapel: 'QUEM VOCÊ É: Sara, secretária da Doutor Hérnia Tatuí. Se perguntarem, diga "sou a Sara".',
    sourceProdutos: null, sourceNegocio: 'A Sara agenda as consultas.', sourceDemografia: null,
    personaGreeting: 'Oi! Aqui é a Sara, da Doutor Hérnia Tatuí.',
    ...over,
  } as unknown as Unit;
}

/** Troca `prisma.conversation.findUnique` (acha a conversa) e `prisma.message.findMany` (as falas) durante o corpo. */
async function comBusca<T>(fn: (arg: unknown) => Promise<unknown>, corpo: (chamadas: unknown[]) => Promise<T>): Promise<T> {
  const m = prisma.message as unknown as { findMany: unknown };
  const c = prisma.conversation as unknown as { findUnique: unknown };
  const originalM = m.findMany;
  const originalC = c.findUnique;
  const chamadas: unknown[] = [];
  c.findUnique = async () => ({ id: 'conv-1' });
  m.findMany = async (arg: unknown) => { chamadas.push(arg); return fn(arg); };
  try {
    return await corpo(chamadas);
  } finally {
    m.findMany = originalM;
    c.findUnique = originalC;
  }
}

// Instantes em UTC; Brasília é UTC−3 o ano todo (sem horário de verão desde 2019).
const brt = (hhmm: string, dia = '2026-12-09') => new Date(`${dia}T${hhmm}:00-03:00`);
const brtS = (hhmm: string, seg: string) => new Date(`2026-12-09T${hhmm}:${seg}-03:00`);

// ── as faixas e as bordas ─────────────────────────────────────────────────────────────────────

test('bordas: 00:00 e 13:29 são da primeira; 13:30 e 23:59 da segunda', () => {
  const cfg = lerConfigNomePorTurno(CONFIG)!;
  const tz = 'America/Sao_Paulo';
  assert.equal(nomeDaFaixa(cfg, brt('00:00'), tz), 'Sara');
  assert.equal(nomeDaFaixa(cfg, brt('13:29'), tz), 'Sara');
  assert.equal(nomeDaFaixa(cfg, brtS('13:29', '59'), tz), 'Sara');
  assert.equal(nomeDaFaixa(cfg, brt('13:30'), tz), 'Cíntia');
  assert.equal(nomeDaFaixa(cfg, brt('23:59'), tz), 'Cíntia');
  assert.equal(nomeDaFaixa(cfg, brtS('23:59', '59'), tz), 'Cíntia');
  // o segundo seguinte à meia-noite volta para a primeira
  assert.equal(nomeDaFaixa(cfg, brt('00:00', '2026-12-10'), tz), 'Sara');
});

test('fuso: a hora é a da unidade, não a do servidor nem a de Brasília', () => {
  const cfg = lerConfigNomePorTurno(CONFIG)!;
  const instante = new Date('2026-12-09T16:30:00Z'); // 13:30 em Brasília = 12:30 em Manaus
  assert.equal(nomeDaFaixa(cfg, instante, 'America/Sao_Paulo'), 'Cíntia');
  assert.equal(nomeDaFaixa(cfg, instante, 'America/Manaus'), 'Sara');
  assert.equal(minutoLocal(instante, 'America/Manaus'), 12 * 60 + 30);
  // 02:59Z do dia seguinte = 23:59 em Brasília, ainda a segunda faixa
  assert.equal(nomeDaFaixa(cfg, new Date('2026-12-10T02:59:00Z'), 'America/Sao_Paulo'), 'Cíntia');
});

test('resolverNomeDaIa usa o fuso da unidade (Manaus: 13:30 de Brasília ainda é a manhã)', () => {
  const u = unidade({ businessHoursTimezone: 'America/Manaus', spineTimezone: 'America/Manaus' });
  assert.equal(resolverNomeDaIa(u, new Date('2026-12-09T16:30:00Z'), null, SLUG)?.nome, 'Sara');
  assert.equal(resolverNomeDaIa(unidade(), new Date('2026-12-09T16:30:00Z'), null, SLUG)?.nome, 'Cíntia');
});

test('faixa que atravessa a meia-noite, buraco e faixa vazia', () => {
  const cfg = lerConfigNomePorTurno({
    faixas: [{ das: '22:00', ate: '06:00', nome: 'Noturna' }, { das: '08:00', ate: '08:00', nome: 'Vazia' }, { das: '09:00', ate: '12:00', nome: 'Manhã' }],
  })!;
  const tz = 'America/Sao_Paulo';
  assert.equal(nomeDaFaixa(cfg, brt('23:00'), tz), 'Noturna');
  assert.equal(nomeDaFaixa(cfg, brt('05:59'), tz), 'Noturna');
  assert.equal(nomeDaFaixa(cfg, brt('06:00'), tz), null, 'buraco: sem nome por turno');
  assert.equal(nomeDaFaixa(cfg, brt('08:00'), tz), null, 'faixa com das = ate não cobre nada');
  assert.equal(nomeDaFaixa(cfg, brt('10:00'), tz), 'Manhã');
});

test('configuração inválida é ignorada (nunca lança)', () => {
  for (const ruim of [null, undefined, {}, [], 'x', { faixas: [] }, { faixas: [{ das: '25:00', ate: '10:00', nome: 'A' }] }, { faixas: [{ das: '00:00', ate: '10:00', nome: '' }] }, { faixas: 'não' }]) {
    assert.equal(lerConfigNomePorTurno(ruim), null);
  }
  const u = unidade({ personaAgentTurnos: { faixas: [{ das: 'ontem', ate: '10:00', nome: 'A' }] } as never });
  assert.equal(resolverNomeDaIa(u, brt('10:00'), null, SLUG), null);
});

// ── a chave: nasce desligada ──────────────────────────────────────────────────────────────────

test('a chave nasce DESLIGADA e está no catálogo com pegadinha', () => {
  const a = automacaoPorId('nome-por-turno');
  assert.ok(a, 'a automação precisa estar no catálogo');
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.chave, 'NOME_POR_TURNO_SLUGS');
  assert.ok((a!.pegadinha ?? '').length > 80, 'a pegadinha tem de estar escrita');
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
  assert.equal(nomePorTurnoLigado(SLUG, undefined), false);
  assert.equal(nomePorTurnoLigado(SLUG, ''), false);
  assert.equal(nomePorTurnoLigado(SLUG, 'outra-unidade'), false);
  assert.equal(nomePorTurnoLigado(SLUG, SLUG), true);
});

test('chave desligada: a MESMA unidade volta (mesma referência) e o prompt sai igual ao de uma unidade sem faixas', async () => {
  delete process.env.NOME_POR_TURNO_SLUGS;
  const u = unidade();
  assert.equal(await unidadeComNomeDoTurno(u, { leadId: 123, agora: brt('15:00') }), u);
  const semFaixas = unidade({ personaAgentTurnos: null });
  assert.equal(composeSystemPrompt({ unit: u }), composeSystemPrompt({ unit: semFaixas }));
  assert.equal(composeFollowUpSystemPrompt(u, brt('15:00')), composeFollowUpSystemPrompt(semFaixas, brt('15:00')));
  // e, com a chave desligada, não há NENHUMA consulta ao banco
  await comBusca(async () => { throw new Error('não podia consultar'); }, async (chamadas) => {
    assert.equal(await unidadeComNomeDoTurno(u, { leadId: 123, agora: brt('15:00') }), u);
    assert.equal(chamadas.length, 0);
  });
});

test('chave ligada mas sem faixas gravadas: nada muda', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    const u = unidade({ personaAgentTurnos: null });
    assert.equal(await unidadeComNomeDoTurno(u, { agora: brt('15:00') }), u);
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

// ── o prompt: nenhum bloco fixo sobrescreve o nome ────────────────────────────────────────────

const comoNome = (n: string) => new RegExp(`(?<![\\p{L}\\p{N}])${n}(?![\\p{L}\\p{N}])`, 'iu');

for (const [hora, certo, errado] of [['10:00', 'Sara', 'Cíntia'], ['13:29', 'Sara', 'Cíntia'], ['13:30', 'Cíntia', 'Sara'], ['23:59', 'Cíntia', 'Sara'], ['00:00', 'Sara', 'Cíntia']] as const) {
  test(`${hora}: persona, bloco da rede, fontes e saudação dizem só «${certo}» (nenhum «${errado}», nenhuma «Dra. Sofia»)`, async () => {
    process.env.NOME_POR_TURNO_SLUGS = SLUG;
    try {
      const u = await unidadeComNomeDoTurno(unidade(), { agora: brt(hora) });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, certo);
      for (const [rotulo, prompt] of [
        ['conversa', composeSystemPrompt({ unit: u, agentConfigPrompt: 'Manual da unidade. Quando perguntarem, diga "sou a Sara".', agora: brt(hora) })],
        ['régua', composeFollowUpSystemPrompt(u, brt(hora))],
      ] as const) {
        // a régua usa o bloco curto da rede (sem o «SEU NOME»); a conversa leva o bloco inteiro
        if (rotulo === 'conversa') assert.match(prompt, new RegExp(`SEU NOME: você é a ${certo}`), `${rotulo}: o bloco da rede tem de dizer o nome do turno`);
        assert.match(prompt, new RegExp(`Você é ${certo}, quem atende`), `${rotulo}: a persona tem de abrir com o nome do turno`);
        assert.match(prompt, new RegExp(`NOME: neste momento você se chama ${certo}`), `${rotulo}: a regra do nome tem de estar na persona`);
        assert.doesNotMatch(prompt, /Dra\. Sofia/, `${rotulo}: o preset da categoria não pode voltar`);
        assert.doesNotMatch(prompt, /você é a Sofia/i, `${rotulo}: «você é a Sofia» não pode sobrar`);
        // o outro nome só pode aparecer na frase que MANDA ignorá-lo («se um trecho … citar outro nome (X), vale ESTE»)
        const resto = prompt.replace(/\(([^)]*)\), vale ESTE/, '(…), vale ESTE');
        assert.doesNotMatch(resto, comoNome(errado), `${rotulo}: «${errado}» sobrou no prompt`);
      }
      // as fontes e a saudação foram reescritas, não só ganharam uma regra por cima
      assert.match(u.sourcePapel ?? '', new RegExp(`QUEM VOCÊ É: ${certo},`));
      assert.match(u.sourcePapel ?? '', new RegExp(`"sou a ${certo}"`));
      assert.match(u.personaGreeting ?? '', new RegExp(`Aqui é a ${certo},`));
      assert.match(u.sourceNegocio ?? '', new RegExp(`A ${certo} agenda`));
      assert.equal(u.personaAgentName, certo);
    } finally {
      delete process.env.NOME_POR_TURNO_SLUGS;
    }
  });
}

test('prompt único (singlePromptMode): o manual da unidade também é reescrito', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    const u = await unidadeComNomeDoTurno(unidade({ singlePromptMode: true, systemPrompt: 'Você é a Sara, da Doutor Hérnia Tatuí.' }), { agora: brt('15:00') });
    const p = composeSystemPrompt({ unit: u });
    assert.match(p, /Você é a Cíntia, da Doutor Hérnia Tatuí\./);
    assert.doesNotMatch(p, comoNome('Sara'));
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

test('a cutucada (régua depois da equipe) assina com o nome do turno; sem ele segue «Sofia» como sempre', () => {
  const base = { conversa: 'PACIENTE: oi', sofiaJaFalou: false, ultimaDaEquipeSemTexto: false, nome: null, clinica: 'Doutor Hérnia Tatuí' };
  const com = instrucaoDaCutucada({ ...base, nomeIa: 'Cíntia' });
  assert.match(com, /nome Cíntia, da Doutor Hérnia Tatuí/);
  assert.match(com, /"Aqui é a Cíntia, da Doutor Hérnia Tatuí"/);
  assert.match(com, /quem escreve é a Cíntia\./);
  assert.doesNotMatch(com, /Sofia/);
  const sem = instrucaoDaCutucada(base);
  assert.match(sem, /nome Sofia, da Doutor Hérnia Tatuí/);
  assert.equal(sem, instrucaoDaCutucada({ ...base, nomeIa: undefined }));
});

// ── reescrita ─────────────────────────────────────────────────────────────────────────────────

test('reescreverNome troca só a palavra inteira e respeita reescreverFontes=false', () => {
  const n = { nome: 'Cíntia', nomes: ['Sara', 'Cíntia'], reescreverFontes: true };
  assert.equal(reescreverNome('Sara e SARA, mas não Sarah nem Nasara nem (Sara).', n), 'Cíntia e Cíntia, mas não Sarah nem Nasara nem (Cíntia).');
  assert.equal(reescreverNome('Cíntia já está certo', n), 'Cíntia já está certo');
  // palavra comum que coincide com um nome não é trocada (só inicial maiúscula ou tudo maiúsculo); acento não importa
  const rosa = { nome: 'Rosa', nomes: ['Flor', 'Rosa'], reescreverFontes: true };
  assert.equal(reescreverNome('a flor da pele, a Flor atende, FLOR também', rosa), 'a flor da pele, a Rosa atende, ROSA também'.replace('ROSA', 'Rosa'));
  assert.equal(reescreverNome('Aqui é a Cintia e a CÍNTIA', { nome: 'Sara', nomes: ['Cíntia', 'Sara'], reescreverFontes: true }), 'Aqui é a Sara e a Sara');
  assert.equal(reescreverNome('Dra. Sara é a fisio', { ...n, reescreverFontes: false }), 'Dra. Sara é a fisio');
  assert.equal(reescreverNome('Sara', null), 'Sara');
  assert.equal(reescreverNome('', n), '');
});

test('aplicarNomeDaIa(null) devolve a mesma unidade; com nome, não altera a original', () => {
  const u = unidade();
  assert.equal(aplicarNomeDaIa(u, null), u);
  const n = { nome: 'Cíntia', nomes: ['Sara', 'Cíntia'], reescreverFontes: true };
  const c = aplicarNomeDaIa(u, n);
  assert.notEqual(c, u);
  assert.equal(u.personaAgentName, 'Sara');
  assert.match(u.sourcePapel ?? '', /Sara/);
  assert.equal(c.personaAgentName, 'Cíntia');
  // o nome aplicado sobrevive a um spread posterior (um refactor que copie a unidade não pode perdê-lo)
  assert.equal(nomeAplicadoNaUnidade({ ...c, id: 'outro' })?.nome, 'Cíntia');
  assert.equal(nomeAplicadoNaUnidade(u), null);
});

// ── a conversa que atravessa 13h30 ────────────────────────────────────────────────────────────

test('inicioDaCadeia: a cadeia viva começa na 1ª fala da IA sem pausa maior que a janela', () => {
  // 13:00, 14:00, 14:50 (da mais nova para a mais antiga) e o paciente volta às 15:10: pausas de 70 e 50 min, nenhuma quebra
  const falas = [brt('14:50'), brt('14:00'), brt('13:00')];
  assert.equal(inicioDaCadeia(falas, brt('15:10'), 120)?.getTime(), brt('13:00').getTime());
  // a conversa esfriou (a última fala tem 3 h): não há cadeia
  assert.equal(inicioDaCadeia(falas, brt('18:00'), 120), null);
  // pausa maior que a janela no MEIO quebra a cadeia: a de antes é outro atendimento
  assert.equal(inicioDaCadeia([brt('16:00'), brt('09:00')], brt('16:30'), 120)?.getTime(), brt('16:00').getTime());
  assert.equal(inicioDaCadeia([], brt('13:40'), 120), null);
  assert.equal(inicioDaCadeia(falas, brt('15:10'), 0), null, 'continuidadeMin=0 desliga a regra');
});

test('conversa que começou às 13:20 (Sara) segue Sara às 14:50, mesmo sem a IA ter dito o nome de novo', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    // falas da IA às 13:20 e às 14:30; o paciente volta às 14:50 (a faixa de agora é a da Cíntia)
    await comBusca(async () => [{ createdAt: brt('14:30'), meta: null }, { createdAt: brt('13:20'), meta: null }], async (chamadas) => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 55, agora: brt('14:50') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Sara');
      assert.match(composeFollowUpSystemPrompt(u, brt('14:50')), /Você é Sara, quem atende/);
      const filtro = chamadas[0] as { where: { conversationId: string; role: string; createdAt: { gte: Date; lte: Date } }; select: Record<string, boolean> };
      assert.equal(filtro.where.conversationId, 'conv-1', 'a busca é pelo índice da conversa');
      assert.equal(filtro.where.role, 'assistant');
      assert.equal(filtro.where.createdAt.lte.getTime(), brt('14:50').getTime());
      assert.equal(filtro.where.createdAt.gte.getTime(), brt('14:50').getTime() - 24 * 3_600_000, 'limite de 24 h');
      assert.equal(filtro.select.content, undefined, 'não lê o texto das falas: decide por horário');
    });
    // conversa nova (ninguém falou antes): vale a hora de agora
    await comBusca(async () => [], async () => {
      const nova = await unidadeComNomeDoTurno(unidade(), { leadId: 56, agora: brt('14:50') });
      assert.equal(nomeAplicadoNaUnidade(nova)?.nome, 'Cíntia');
    });
    // conversa esfriada (última fala da IA às 11:00): vale a hora de agora
    await comBusca(async () => [{ createdAt: brt('11:00'), meta: null }], async () => {
      const fria = await unidadeComNomeDoTurno(unidade(), { leadId: 57, agora: brt('14:50') });
      assert.equal(nomeAplicadoNaUnidade(fria)?.nome, 'Cíntia');
    });
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

// Falas que NÃO são da IA mas o banco grava como `assistant` (lib/conversa-oficial.ts, lib/juiz-da-ia.ts `autorDaFala`)
// e frases que um reconhecedor de «apresentação» fixaria errado: nada disto pode mexer no nome.
test('a recepção, o robô do Kommo e a automação NÃO começam nem seguram a cadeia da IA', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    const equipe = { origem: 'kommo_talks', autor: 'equipe', nome: 'Recepção' };
    const robo = { origem: 'kommo_talks', autor: 'robo' };
    const lembrete = { origem: 'confirmacao_d1' };
    // 14:10 a recepção escreve «Aqui é a Sara» (faixa da Cíntia): quem fala é gente, não a IA
    await comBusca(async () => [
      { createdAt: brt('14:12'), meta: equipe },
      { createdAt: brt('14:10'), meta: robo },
      { createdAt: brt('14:05'), meta: lembrete },
    ], async () => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 58, agora: brt('14:15') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Cíntia', 'sem fala da IA não há cadeia: vale a hora de agora');
    });
    // a IA começou às 13:20; a recepção falou às 14:10; a IA volta às 14:15: a cadeia da IA é 13:20 -> segue Sara
    await comBusca(async () => [
      { createdAt: brt('14:10'), meta: equipe },
      { createdAt: brt('13:20'), meta: null },
    ], async () => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 59, agora: brt('14:15') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Sara');
    });
    // a fala da equipe no meio NÃO prolonga a cadeia: a IA falou às 11:00 e a recepção às 13:50 — a cadeia da IA esfriou
    await comBusca(async () => [
      { createdAt: brt('13:50'), meta: equipe },
      { createdAt: brt('11:00'), meta: null },
    ], async () => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 60, agora: brt('14:15') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Cíntia');
    });
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

test('o TEXTO das falas não decide o nome: citar o nome (paciente Sara, recepção, «aqui é a Cíntia») não fixa nada', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    // a única fala da IA é das 14:00 (faixa da Cíntia) e cita «Sara» de todo jeito; o nome continua o da faixa em que a conversa começou
    for (const texto of ['Oi Sara aqui está o endereço', 'Prontinho, Sara aqui na agenda você tem terça às 9h', 'Quem atende aqui é a Cíntia', 'A Sara aqui da recepção vai te ligar', 'Aqui é a Sara']) {
      await comBusca(async () => [{ createdAt: brt('14:00'), meta: null, content: texto }], async () => {
        const u = await unidadeComNomeDoTurno(unidade(), { leadId: 61, agora: brt('14:20') });
        assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Cíntia', texto);
      });
    }
    // o contrário: conversa que começou às 13:00 (Sara) e cujas falas dizem «Cíntia»
    await comBusca(async () => [{ createdAt: brt('13:25'), meta: null, content: 'Quem atende aqui é a Cíntia' }, { createdAt: brt('13:00'), meta: null, content: 'Oi!' }], async () => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 62, agora: brt('13:40') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Sara');
    });
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

test('falha ao ler a conversa: vale o relógio, sem lançar', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    await comBusca(async () => { throw new Error('banco fora'); }, async () => {
      const u = await unidadeComNomeDoTurno(unidade(), { leadId: 77, agora: brt('15:00') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Cíntia');
    });
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

test('sem leadId nem conversa não há o que ler: vale o relógio, sem consulta', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    await comBusca(async () => { throw new Error('não podia consultar'); }, async (chamadas) => {
      const u = await unidadeComNomeDoTurno(unidade(), { agora: brt('15:00') });
      assert.equal(nomeAplicadoNaUnidade(u)?.nome, 'Cíntia');
      assert.equal(chamadas.length, 0);
    });
  } finally {
    delete process.env.NOME_POR_TURNO_SLUGS;
  }
});

test('nomeNaIntencao e nomeParaTextoFixo: sem nome, o texto de sempre', () => {
  const ex = 'Ex: "Oi {nome}, aqui é a Sofia 😊 não quero te deixar sem sua consulta"';
  assert.equal(nomeNaIntencao(ex, undefined), ex);
  assert.equal(nomeNaIntencao(ex, 'Cíntia'), ex.replace('Sofia', 'Cíntia'));
  assert.equal(nomeNaIntencao('Sofiane é outro nome', 'Cíntia'), 'Sofiane é outro nome');
  const u = { slug: SLUG, name: 'Doutor Hérnia Tatuí', personaCompanyName: null, kommoSubdomain: null, personaAgentName: ' Sara ' };
  assert.equal(nomeParaTextoFixo(u, null, ''), undefined, 'chave desligada: o texto de sempre');
  assert.equal(nomeParaTextoFixo(u, null, SLUG), 'Sara', 'ligada mas hora fora das faixas: o nome da unidade, igual ao prompt de sistema');
  assert.equal(nomeParaTextoFixo(u, { nome: 'Cíntia', nomes: ['Sara', 'Cíntia'], reescreverFontes: true }, SLUG), 'Cíntia');
  const fora = { slug: 'escritorio-x', name: 'Escritório X', personaCompanyName: null, kommoSubdomain: null };
  assert.equal(nomeParaTextoFixo({ ...fora, personaAgentName: null }, null, 'escritorio-x'), undefined, 'fora da rede, sem nome cadastrado: o texto de sempre');
  assert.equal(nomeParaTextoFixo({ ...fora, personaAgentName: ' Ana ' }, null, 'escritorio-x'), 'Ana');
  assert.equal(nomeParaTextoFixo({ slug: SLUG, name: 'Doutor Hérnia Tatuí', personaCompanyName: null, kommoSubdomain: null, personaAgentName: null }, null, SLUG), 'Sofia', 'sem nome cadastrado a rede é Sofia, igual ao prompt');
  assert.equal(nomeParaTextoFixo({ slug: SLUG, name: 'Doutor Hérnia Tatuí', personaCompanyName: null, kommoSubdomain: null, personaAgentName: 'Dra. Sara' }, null, SLUG), 'Sara', 'sem título de doutora, igual ao prompt');
});

test('o rótulo da IA na conversa da cutucada: neutro com nome do turno (falas antigas podem ter outro nome), «Sofia» sem ele', () => {
  const falas = [{ autor: 'sofia', texto: 'Oi! Aqui é a Sara.' }, { autor: 'paciente', texto: 'oi' }] as never;
  assert.match(conversaParaOModelo(falas, undefined, true), /^VOCÊ: Oi! Aqui é a Sara\./);
  assert.match(conversaParaOModelo(falas), /^VOCÊ \(Sofia\): Oi!/);
  assert.equal(conversaParaOModelo(falas), conversaParaOModelo(falas, 14, false));
});
