/**
 * Tatuí (doutor-hernia-tatui), 12–19/11/2026: o papel manda abrir com "Olá, [bom dia/boa tarde/boa noite]" e assinar Sara
 * (00h00–13h29) ou Cíntia (13h30–23h59), mas o prompt não leva a hora — de propósito, por causa do cache. Medido em 7 dias:
 * 27 aberturas, 14 com «Cíntia» antes das 13h30, 2 com «Sara» depois.
 *
 * O que estes testes prendem:
 *  - a hora chega pelo bloco do TURNO (`dynamic`), nunca pelo prefixo cacheado: o `cacheable` é byte a byte o mesmo em duas horas;
 *  - sem a chave `hora-no-turno`, nada muda em lugar nenhum (nem `cacheable` nem `dynamic`);
 *  - dia da semana e hora saem do fuso da unidade, calculados em código.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Unit } from '@prisma/client';

import { renderAgoraDoTurno } from '../lib/feriados.js';
import { _esquecerOBancoParaTeste, _semearParaTeste, automacaoLigada } from '../lib/automacoes-estado.js';
import { composeSystemPrompt, composeSystemPromptParts, renderAgoraNoTurno } from './prompt-composer.js';
import { cumprimentoForaDeHora } from '../lib/revisora-de-saida.js';

function tatui(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-tatui', slug: 'doutor-hernia-tatui', name: 'Doutor Hérnia Tatuí', category: 'saude',
    systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [],
    pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', sourceProdutos: null,
    sourcePapel: 'Olá, [bom dia/boa tarde/boa noite] {nome}! Me chamo [Sara/Cíntia, conforme o turno]',
    ...over,
  } as unknown as Unit;
}

// quinta-feira 19/11/2026: 12:12 UTC = 09:12 em São Paulo; 17:44 UTC = 14:44
const MANHA = new Date('2026-11-19T12:12:00Z');
const TARDE = new Date('2026-11-19T17:44:00Z');

test('renderAgoraDoTurno: dia da semana, data e hora no fuso da unidade', () => {
  assert.equal(renderAgoraDoTurno(TARDE, 'America/Sao_Paulo'), 'Agora: quinta-feira 19/11, 14:44 (horário da clínica).');
  assert.equal(renderAgoraDoTurno(MANHA, 'America/Sao_Paulo'), 'Agora: quinta-feira 19/11, 09:12 (horário da clínica).');
});

test('renderAgoraDoTurno: a virada do dia segue o fuso, não o UTC', () => {
  // 02:30 UTC de sexta 20/11 ainda é quinta 19/11 23:30 em São Paulo
  assert.equal(renderAgoraDoTurno(new Date('2026-11-20T02:30:00Z'), 'America/Sao_Paulo'), 'Agora: quinta-feira 19/11, 23:30 (horário da clínica).');
  // meia-noite local: «00:05», nunca «24:05»
  assert.equal(renderAgoraDoTurno(new Date('2026-11-20T03:05:00Z'), 'America/Sao_Paulo'), 'Agora: sexta-feira 20/11, 00:05 (horário da clínica).');
  // fuso de outra unidade (Manaus, UTC-4)
  assert.equal(renderAgoraDoTurno(TARDE, 'America/Manaus'), 'Agora: quinta-feira 19/11, 13:44 (horário da clínica).');
});

test('renderAgoraDoTurno: fuso inválido cai em São Paulo em vez de derrubar o atendimento', () => {
  assert.equal(renderAgoraDoTurno(TARDE, 'America Sao Paulo'), 'Agora: quinta-feira 19/11, 14:44 (horário da clínica).');
});

test('com a chave ligada, a hora vai no bloco do turno e o prefixo cacheado não muda entre turnos', () => {
  const manha = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: MANHA, userMessage: 'oi' });
  const tarde = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: TARDE, userMessage: 'oi' });

  assert.equal(manha.cacheable, tarde.cacheable, 'o que o Anthropic cacheia é idêntico em duas horas do mesmo dia');
  assert.doesNotMatch(manha.cacheable, /<agora>|Agora:|09:12|14:44/, 'hora nenhuma no prefixo cacheado');
  assert.match(manha.dynamic, /<agora>\nAgora: quinta-feira 19\/11, 09:12 \(horário da clínica\)\./);
  assert.match(tarde.dynamic, /<agora>\nAgora: quinta-feira 19\/11, 14:44 \(horário da clínica\)\./);
  assert.notEqual(manha.dynamic, tarde.dynamic);
  assert.ok(manha.dynamic.startsWith('<agora>'), 'primeiro do bloco do turno');
});

test('sem a chave, nada muda: nem prefixo nem bloco do turno trazem hora', () => {
  const manha = composeSystemPromptParts({ unit: tatui(), leadId: 1, agora: MANHA, userMessage: 'oi' });
  const tarde = composeSystemPromptParts({ unit: tatui(), leadId: 1, agora: TARDE, userMessage: 'oi' });
  const desligada = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: false, agora: TARDE, userMessage: 'oi' });

  assert.deepEqual(manha, tarde, 'a hora passada não vaza sem a chave');
  assert.deepEqual(manha, desligada);
  assert.doesNotMatch(manha.cacheable + manha.dynamic, /<agora>|Agora:/);
});

test('prompt único escrito à mão: a hora também vai no bloco do turno, não no prefixo', () => {
  const u = tatui({ singlePromptMode: true, systemPrompt: 'Você é a Sofia.' } as Partial<Unit>);
  const manha = composeSystemPromptParts({ unit: u, leadId: 1, horaNoTurno: true, agora: MANHA });
  const tarde = composeSystemPromptParts({ unit: u, leadId: 1, horaNoTurno: true, agora: TARDE });
  assert.equal(manha.cacheable, tarde.cacheable);
  assert.doesNotMatch(manha.cacheable, /Agora:/);
  assert.match(tarde.dynamic, /Agora: quinta-feira 19\/11, 14:44/);
});

test('caminho de um texto só (modelo que não é Anthropic): a hora entra com a chave, só com ela, e SÓ no fim do texto', () => {
  const ligado = composeSystemPrompt({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: TARDE });
  const desligado = composeSystemPrompt({ unit: tatui(), leadId: 1, agora: TARDE });
  assert.match(ligado, /<agora>\nAgora: quinta-feira 19\/11, 14:44/);
  assert.doesNotMatch(desligado, /Agora:/);
  // o texto ligado = o desligado + o bloco: tirando o bloco, sobra o desligado byte a byte, e ele está no FIM (o prefixo que o
  // cache da OpenAI reaproveita é todo o resto)
  const SEM_BLOCO = /\n\n<agora>[\s\S]*?<\/agora>(?=\n\n|$)/;
  assert.equal(ligado.replace(SEM_BLOCO, ''), desligado);
  assert.ok(ligado.indexOf('<agora>') > ligado.length * 0.95, 'no fim do texto, não no meio');
  // e duas horas diferentes só diferem dentro do bloco
  const outra = composeSystemPrompt({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: MANHA });
  assert.equal(outra.slice(0, outra.indexOf('<agora>')), ligado.slice(0, ligado.indexOf('<agora>')));

  const u = tatui({ singlePromptMode: true, systemPrompt: 'Você é a Sofia.' } as Partial<Unit>);
  const uLigado = composeSystemPrompt({ unit: u, leadId: 1, horaNoTurno: true, agora: TARDE });
  const uDesligado = composeSystemPrompt({ unit: u, leadId: 1, agora: TARDE });
  assert.match(uLigado, /Agora: quinta-feira 19\/11, 14:44/);
  assert.doesNotMatch(uDesligado, /Agora:/);
  assert.equal(uLigado.replace(SEM_BLOCO, ''), uDesligado, 'prompt único: só difere pelo bloco, e ele está no fim');
  assert.ok(uLigado.indexOf('<agora>') > uLigado.length * 0.5);
});

test('a regra do texto: nome pelo turno em que a conversa COMEÇOU, cumprimento sempre pela hora de agora', () => {
  const { dynamic } = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: TARDE });
  assert.match(dynamic, /O NOME da atendente segue o turno em que a conversa COMEÇOU/);
  assert.match(dynamic, /O CUMPRIMENTO \(bom dia, boa tarde, boa noite\) é sempre pela hora de agora/);
  assert.doesNotMatch(dynamic, /o jeito que usou/);
});

test('um relógio só: o calendário e o resto do prompt leem o instante do turno, não o relógio da parede', () => {
  // 20/11 02:30 UTC ainda é quinta 19/11 em São Paulo; o calendário do prompt tem que partir de 19/11 mesmo com agora = outro dia
  const { cacheable } = composeSystemPromptParts({ unit: tatui(), leadId: 1, agora: new Date('2026-03-04T15:00:00Z') });
  assert.match(cacheable, /Hoje é quarta-feira, 04\/03\/2026/);
  const texto = composeSystemPrompt({ unit: tatui(), leadId: 1, agora: new Date('2026-03-04T15:00:00Z') });
  assert.match(texto, /Hoje é quarta-feira, 04\/03\/2026/);
});

// quinta-feira 19/11/2026, 20:00 em São Paulo (23:00 UTC) — depois das 18h, já é "boa noite".
const NOITE = new Date('2026-11-19T23:00:00Z');

/**
 * Salto (doutor-hernia-salto), sandbox do playground, 05/12/2026 ~11h5x BRT: SEM a chave, a IA chutou
 * "boa noite" numa rodada e "boa tarde" na outra — nos dois casos era "bom dia". Com a chave ligada, o
 * texto do bloco `<agora>` já diz qual é o cumprimento certo, nos três turnos, e manda não copiar o do
 * paciente quando ele errar.
 */
test('o bloco do turno diz qual cumprimento usar, nos três turnos (bom dia / boa tarde / boa noite)', () => {
  const manha = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: MANHA });
  const tarde = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: TARDE });
  const noite = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: NOITE });

  assert.match(manha.dynamic, /agora é "bom dia"/, '09:12 tinha que ser "bom dia"');
  assert.match(tarde.dynamic, /agora é "boa tarde"/, '14:44 tinha que ser "boa tarde"');
  assert.match(noite.dynamic, /agora é "boa noite"/, '20:00 tinha que ser "boa noite"');

  // o prefixo cacheado (o que o Anthropic reaproveita por 1h) é idêntico nos três turnos — a correção não pode
  // derrubar o cache, senão troca um custo (chutar o cumprimento) por outro (recomputar o prefixo todo turno).
  // (o fixture da unidade TEM "bom dia/boa tarde/boa noite" no <papel>, de propósito — é o roteiro da própria
  // clínica; o que não pode vazar pro prefixo é o cumprimento JÁ ESCOLHIDO, que só existe dentro de `agora é "…"`)
  assert.equal(manha.cacheable, tarde.cacheable);
  assert.equal(tarde.cacheable, noite.cacheable);
  assert.doesNotMatch(manha.cacheable, /agora é "/);
});

test('manda não copiar o cumprimento do paciente quando ele está errado para a hora de agora', () => {
  const { dynamic } = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: MANHA });
  assert.match(dynamic, /NÃO copie o cumprimento que o paciente usou/);
  assert.match(dynamic, /nunca com o dele/);
});

test('o turno segue o fuso da unidade, não o de São Paulo — Boa Vista (UTC-4) discorda de São Paulo no mesmo instante', () => {
  const boaVista = tatui({ businessHoursTimezone: 'America/Boa_Vista', spineTimezone: 'America/Boa_Vista' });
  // 21:30 UTC = 18:30 em São Paulo (boa noite) = 17:30 em Boa Vista (boa tarde): mesmo instante, turno diferente.
  const instante = new Date('2026-11-19T21:30:00Z');
  const emSaoPaulo = composeSystemPromptParts({ unit: tatui(), leadId: 1, horaNoTurno: true, agora: instante });
  const emBoaVista = composeSystemPromptParts({ unit: boaVista, leadId: 1, horaNoTurno: true, agora: instante });

  assert.match(emSaoPaulo.dynamic, /agora é "boa noite"/);
  assert.match(emBoaVista.dynamic, /agora é "boa tarde"/);
  assert.match(emBoaVista.dynamic, /17:30 \(horário da clínica\)/);
});

test('a chave nasce desligada na rede toda e liga por unidade (HORA_NO_TURNO_SLUGS)', () => {
  assert.equal(automacaoLigada('doutor-hernia-tatui', 'hora-no-turno', undefined), false, 'sem a variável, ninguém');
  assert.equal(automacaoLigada('doutor-hernia-tatui', 'hora-no-turno', ''), false);
  assert.equal(automacaoLigada('doutor-hernia-tatui', 'hora-no-turno', 'doutor-hernia-tatui'), true);
  assert.equal(automacaoLigada('doutor-hernia-salto', 'hora-no-turno', 'doutor-hernia-tatui'), false, 'Salto fica de fora');
});

// O fio entre a chave e o prompt só existe em código que precisa de banco para rodar (loadComposeInput) e no grafo: confere o texto,
// como faz robos-automacoes.test.ts. Se alguém tirar um dos dois, a hora some do prompt de Tatuí sem nenhum outro teste ficar vermelho.
const fonte = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

test('o fio: a chave HORA_NO_TURNO_SLUGS vira horaNoTurno, e o grafo fixa UMA hora por turno nos dois caminhos', () => {
  const composer = fonte('./prompt-composer.ts');
  assert.match(composer, /horaNoTurno: automacaoLigada\(input\.unit\.slug, 'hora-no-turno', process\.env\.HORA_NO_TURNO_SLUGS\)/);
  const grafo = fonte('./graph.ts');
  // Entre a hora e o nó só podem vir comentários, linhas em branco e outras declarações do MESMO nível (2 espaços): o #668
  // fixou ali também o `isFirstTurnCalculado`, pela mesma razão. O que não pode é a hora ir para DENTRO do nó.
  assert.match(
    grafo,
    /\n  const agoraDoTurno = new Date\(\);\n(?:  (?:\/\/|let |const )[^\n]*\n|\n)*  const agentNode = async/,
    'fixada fora do nó: ele roda de novo a cada volta de ferramenta',
  );
  assert.equal(grafo.match(/agora: agoraDoTurno,/g)?.length, 3, 'caminho Anthropic, caminho de texto único e o guardrail principal (amanhã-que-é-hoje)');
});

test('com a chave saudacao-pela-hora LIGADA: o cumprimento que o prompt manda usar NUNCA é o que a revisora de saída acusaria (madrugada = boa noite), em todas as horas do dia', () => {
  const u = tatui();
  for (let h = 0; h < 24; h++) {
    for (const min of [0, 59]) {
      // São Paulo é UTC-3: a hora local h:min é h+3 em UTC
      const instante = new Date(Date.UTC(2026, 10, 19, h + 3, min));
      const bloco = renderAgoraNoTurno({ unit: u, horaNoTurno: true, saudacaoPelaHora: true, agora: instante });
      const dito = /agora é "([^"]+)"/.exec(bloco)?.[1];
      assert.ok(dito, `${h}:${min}`);
      assert.equal(cumprimentoForaDeHora(`${dito}! Tudo bem?`, { hora: h, min }), null, `${h}:${min} → ${dito}`);
    }
  }
  assert.match(renderAgoraNoTurno({ unit: u, horaNoTurno: true, saudacaoPelaHora: true, agora: new Date('2026-11-19T05:30:00Z') }), /agora é "boa noite"/, '02:30 local');
  assert.match(renderAgoraNoTurno({ unit: u, horaNoTurno: true, saudacaoPelaHora: true, agora: new Date('2026-11-19T07:00:00Z') }), /agora é "bom dia"/, '04:00 local');
});

// A regra que a MAIN usa hoje, escrita aqui à mão (não importada): é a referência de «chave desligada = main».
function cumprimentoDaMain(hora: number): string {
  if (hora < 12) return 'bom dia';
  if (hora < 18) return 'boa tarde';
  return 'boa noite';
}

test('chave saudacao-pela-hora DESLIGADA ou em seco: o texto do prompt é IDÊNTICO ao da main em todas as horas (madrugada continua «bom dia»)', () => {
  const u = tatui();
  for (let h = 0; h < 24; h++) {
    for (const min of [0, 30, 59]) {
      const instante = new Date(Date.UTC(2026, 10, 19, h + 3, min));
      const semChave = renderAgoraNoTurno({ unit: u, horaNoTurno: true, agora: instante });
      const chaveFalsa = renderAgoraNoTurno({ unit: u, horaNoTurno: true, saudacaoPelaHora: false, agora: instante });
      assert.equal(chaveFalsa, semChave, `${h}:${min}: omitir a chave e passar false é a mesma coisa`);
      assert.equal(/agora é "([^"]+)"/.exec(semChave)?.[1], cumprimentoDaMain(h), `${h}:${min}: sem a chave vale a regra da main`);
    }
  }
  const madrugada = renderAgoraNoTurno({ unit: u, horaNoTurno: true, agora: new Date('2026-11-19T05:30:00Z') });
  assert.match(madrugada, /agora é "bom dia"/, '02:30 local, chave desligada: a main dizia «bom dia» e continua');
  assert.doesNotMatch(madrugada, /boa noite"/);
});

test('a chave ligada só muda a madrugada (00:00–03:59): das 04:00 em diante o texto é o mesmo com e sem ela', () => {
  const u = tatui();
  for (let h = 0; h < 24; h++) {
    const instante = new Date(Date.UTC(2026, 10, 19, h + 3, 15));
    const sem = renderAgoraNoTurno({ unit: u, horaNoTurno: true, agora: instante });
    const com = renderAgoraNoTurno({ unit: u, horaNoTurno: true, saudacaoPelaHora: true, agora: instante });
    if (h < 4) assert.notEqual(com, sem, `${h}:15 muda`);
    else assert.equal(com, sem, `${h}:15 não muda`);
  }
});

test('o fio: SAUDACAO_PELA_HORA_SLUGS só vira saudacaoPelaHora quando está LIGADA (seco não), e o estado seco/desligado não é ligado', () => {
  const composer = fonte('./prompt-composer.ts');
  assert.match(composer, /saudacaoPelaHora: automacaoLigada\(input\.unit\.slug, 'saudacao-pela-hora', process\.env\.SAUDACAO_PELA_HORA_SLUGS\)/);
  _semearParaTeste([
    { slug: 'u-seco', automacao: 'saudacao-pela-hora', estado: 'seco' },
    { slug: 'u-ligada', automacao: 'saudacao-pela-hora', estado: 'ligado' },
    { slug: 'u-off', automacao: 'saudacao-pela-hora', estado: 'desligado' },
  ]);
  try {
    assert.equal(automacaoLigada('u-seco', 'saudacao-pela-hora', undefined), false);
    assert.equal(automacaoLigada('u-off', 'saudacao-pela-hora', undefined), false);
    assert.equal(automacaoLigada('u-ligada', 'saudacao-pela-hora', undefined), true);
  } finally {
    _esquecerOBancoParaTeste();
  }
});
