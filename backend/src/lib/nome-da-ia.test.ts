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
  nomeJaEmUso,
  nomeNaIntencao,
  nomeParaTextoFixo,
  seApresentouComo,
  nomePorTurnoLigado,
  reescreverNome,
  resolverNomeDaIa,
} from './nome-da-ia.js';
import { unidadeComNomeDoTurno } from './nome-da-ia-conversa.js';
import { composeFollowUpSystemPrompt, composeSystemPrompt } from '../agent/prompt-composer.js';
import { instrucaoDaCutucada } from '../agent/cutucada.js';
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

/** Troca `prisma.message.findMany` durante o corpo (mesmo padrão dos outros testes: o delegate não aceita mock.method). */
async function comBusca<T>(fn: (arg: unknown) => Promise<unknown>, corpo: (chamadas: unknown[]) => Promise<T>): Promise<T> {
  const m = prisma.message as unknown as { findMany: unknown };
  const original = m.findMany;
  const chamadas: unknown[] = [];
  m.findMany = async (arg: unknown) => { chamadas.push(arg); return fn(arg); };
  try {
    return await corpo(chamadas);
  } finally {
    m.findMany = original;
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

test('seApresentouComo: só quem assina vale, não quem cita (paciente chamada Sara)', () => {
  for (const ok of ['Oi! Aqui é a Sara, da Doutor Hérnia Tatuí.', 'aqui e a SARA', 'Sou a Sara', 'Me chamo Sara 😊', 'meu nome é Sara', 'Aqui quem fala é a Sara', 'Sara aqui, tudo bem?', 'Eu sou a Sara'])
    assert.equal(seApresentouComo(ok, 'Sara'), true, ok);
  for (const nao of ['Oi, Sara! Tudo bem?', 'Sara, qual o melhor horário?', 'Obrigada, Sara.', 'Aqui é a Sarah', 'sou a Nasara', 'A Sara agenda as consultas'])
    assert.equal(seApresentouComo(nao, 'Sara'), false, nao);
  assert.equal(seApresentouComo('Aqui é a Cintia, da clínica', 'Cíntia'), true, 'sem acento também vale');
  assert.equal(seApresentouComo('Aqui é a CÍNTIA', 'Cíntia'), true);
});

test('nomeJaEmUso: a janela conta da ÚLTIMA fala da IA, não da apresentação', () => {
  const cfg = lerConfigNomePorTurno(CONFIG)!;
  // 13:00 apresentou-se; 14:00 respondeu sem citar o nome; 15:10 o paciente volta (a apresentação tem 130 min, a última fala 70)
  const falas = [
    { content: 'Tenho terça às 9h ou quarta às 14h.', createdAt: brt('14:00') },
    { content: 'Oi! Aqui é a Sara, da Doutor Hérnia Tatuí.', createdAt: brt('13:00') },
  ];
  assert.equal(nomeJaEmUso(cfg, falas, brt('15:10')), 'Sara');
  // a conversa esfriou (a última fala tem 3 h): vale o relógio
  assert.equal(nomeJaEmUso(cfg, falas, brt('17:00')), null);
  // pausa maior que a janela no MEIO da cadeia a quebra: a apresentação de antes é de outro atendimento
  const quebrada = [
    { content: 'Tem horário sim.', createdAt: brt('16:00') },
    { content: 'Aqui é a Sara', createdAt: brt('09:00') },
  ];
  assert.equal(nomeJaEmUso(cfg, quebrada, brt('16:30')), null);
});

test('nomeJaEmUso: a apresentação mais recente da cadeia manda; sem janela ou sem fala, relógio', () => {
  const cfg = lerConfigNomePorTurno(CONFIG)!;
  const agora = brt('13:40');
  const falas = [
    { content: 'Posso te ajudar com um horário?', createdAt: brt('13:35') },
    { content: 'Oi, Sara! Aqui é a Cíntia.', createdAt: brt('13:30') },
    { content: 'Aqui é a Sara.', createdAt: brt('13:20') },
  ];
  assert.equal(nomeJaEmUso(cfg, falas, agora), 'Cíntia');
  assert.equal(nomeJaEmUso(cfg, [], agora), null);
  assert.equal(nomeJaEmUso({ ...cfg, continuidadeMin: 0 }, falas, agora), null, 'continuidadeMin=0 desliga a regra');
  assert.equal(nomeJaEmUso(cfg, [{ content: 'Oi, Sara! Tudo bem?', createdAt: brt('13:35') }], agora), null, 'citar o paciente não é se apresentar');
});

test('nomeNaIntencao e nomeParaTextoFixo: sem nome, o texto de sempre', () => {
  const ex = 'Ex: "Oi {nome}, aqui é a Sofia 😊 não quero te deixar sem sua consulta"';
  assert.equal(nomeNaIntencao(ex, undefined), ex);
  assert.equal(nomeNaIntencao(ex, 'Cíntia'), ex.replace('Sofia', 'Cíntia'));
  assert.equal(nomeNaIntencao('Sofiane é outro nome', 'Cíntia'), 'Sofiane é outro nome');
  const u = { slug: SLUG, personaAgentName: ' Sara ' };
  assert.equal(nomeParaTextoFixo(u, null, ''), undefined, 'chave desligada: o texto de sempre');
  assert.equal(nomeParaTextoFixo(u, null, SLUG), 'Sara', 'ligada mas hora fora das faixas: o nome da unidade, igual ao prompt de sistema');
  assert.equal(nomeParaTextoFixo(u, { nome: 'Cíntia', nomes: ['Sara', 'Cíntia'], reescreverFontes: true }, SLUG), 'Cíntia');
  assert.equal(nomeParaTextoFixo({ slug: SLUG, personaAgentName: null }, null, SLUG), undefined);
});

test('conversa que começou com Sara às 13:20 e continua às 13:40 segue Sara; a conversa nova das 13:40 é Cíntia', async () => {
  process.env.NOME_POR_TURNO_SLUGS = SLUG;
  try {
    const agora = brt('13:40');
    await comBusca(async () => [{ content: 'Oi! Aqui é a Sara, da Doutor Hérnia Tatuí.', createdAt: brt('13:20') }], async (chamadas) => {
      const continuada = await unidadeComNomeDoTurno(unidade(), { leadId: 55, agora });
      assert.equal(nomeAplicadoNaUnidade(continuada)?.nome, 'Sara');
      assert.match(composeFollowUpSystemPrompt(continuada, agora), /Você é Sara, quem atende/);
      const filtro = chamadas[0] as { where: { role: string; createdAt: { lte: Date }; conversation: { unitId: string; leadId: string } } };
      assert.equal(filtro.where.role, 'assistant');
      assert.deepEqual(filtro.where.conversation, { unitId: 'u-tatui', leadId: '55' });
      assert.equal(filtro.where.createdAt.lte.getTime(), agora.getTime(), 'só falas até a hora do turno');
    });
    await comBusca(async () => [], async () => {
      const nova = await unidadeComNomeDoTurno(unidade(), { leadId: 56, agora });
      assert.equal(nomeAplicadoNaUnidade(nova)?.nome, 'Cíntia');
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
