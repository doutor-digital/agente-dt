/**
 * Chave `emoji-da-unidade` (09/12/2026): a unidade que proíbe emoji não recebe emoji do código nem do modelo, e a que tem a abertura escrita no papel
 * não recebe o bloco genérico de primeira mensagem. Frases FICTÍCIAS; o caso real (Salto, 09/12 05:41 UTC) é citado só pelo id da conversa:
 * cmxfp94uu0005pc0139ka8iqz.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';

import {
  emojisDaUnidade,
  perfilDeEmojiDaUnidade,
  semEmojiDaUnidade,
  semEmojiNoTextoDoCodigo,
  SEM_PERFIL_DE_EMOJI,
  tirarEmojiNaoAutorizado,
  unidadeTemAberturaFixa,
} from './emoji-da-unidade.js';
import { calcularEtapa, textoDaEtapaNoPrompt } from './etapa-da-conversa.js';
import { composeSystemPrompt, composeSystemPromptParts, renderSemEmoji } from './prompt-composer.js';
import { renderRoteiroDeConversa } from './roteiro-de-conversa.js';
import { legendaDoCartao } from '../lib/cartao-de-chegada.js';
import { textoConfirmacaoD1, textoDaRespostaD1 } from '../lib/confirmacao-d1.js';
import { textoConfirmacaoIncerta, textoRepeticao, textoRespostaAoLembrete } from '../lib/resposta-ao-lembrete.js';

const ROTEIRO = 'Olá, bom dia! Tudo bem? Qual é o seu nome? Me chamo Sofia. *Temos o melhor tratamento do mundo! ✨* Onde são essas dores?';
const PAPEL_DA_LUANA = `- NÃO use emoji.\n\nPRIMEIRA MENSAGEM (use palavra por palavra):\n${ROTEIRO}\n\n- Fale sempre de forma educada.`;

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u-teste', slug: 'clinica-de-teste', name: 'Clínica de Teste', category: 'saude', personaCompanyName: 'Clínica de Teste',
    systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [],
    pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5], businessHoursTimezone: 'America/Sao_Paulo',
    spineTimezone: 'America/Sao_Paulo', sourceProdutos: null, llmProvider: 'anthropic', anthropicApiKey: 'chave-de-teste',
    personaTone: 'formal', sourcePapel: PAPEL_DA_LUANA, collectNameEnabled: true,
    ...over,
  } as unknown as Unit;
}

const AMIGAVEL = unidade({ personaTone: 'friendly', sourcePapel: 'Você é a Sofia. Seja simpática.', personaEmojis: ['😊', '🙏'] });

/** Liga a chave por variável de ambiente durante `fn` (como a tela faria para a unidade). */
function comChave<T>(slug: string, fn: () => T): T {
  const antes = process.env.EMOJI_DA_UNIDADE_SLUGS;
  process.env.EMOJI_DA_UNIDADE_SLUGS = slug;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.EMOJI_DA_UNIDADE_SLUGS;
    else process.env.EMOJI_DA_UNIDADE_SLUGS = antes;
  }
}

test('abertura fixa: só um TÍTULO «PRIMEIRA MENSAGEM» no começo de linha; citar a expressão no meio da frase não conta', () => {
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: PAPEL_DA_LUANA }), true);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: '## Primeira mensagem\nOlá!' }), true);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: 'Na primeira mensagem, seja breve.' }), false);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: null }), false);
  // só o título, ou uma regra de comportamento sem texto para copiar, não é abertura escrita
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: 'Primeira mensagem: pergunte o nome do paciente' }), false);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: '1. Primeira mensagem da conversa deve ser curta.\n2. Seja educada.' }), false);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: '- Primeira mensagem: cumprimente com bom dia e peça o nome' }), false);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: 'Primeira mensagem: "Olá, bom dia! Tudo bem?"' }), true);
});

test('chave desligada: perfil vazio, nada muda em lugar nenhum; ligada: a unidade não usa emoji, sem adivinhar pelo papel', () => {
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade(), false), SEM_PERFIL_DE_EMOJI);
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade(), true), { semEmoji: true, aberturaFixa: true });
  // papel que NÃO fala de emoji, e papel que só limita («sem emoji no cumprimento»): ligar a chave É a decisão
  assert.deepEqual(perfilDeEmojiDaUnidade(AMIGAVEL, true), { semEmoji: true, aberturaFixa: false });
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade({ sourcePapel: 'Sem emoji no cumprimento, só na despedida.', personaTone: 'casual' }), true), { semEmoji: true, aberturaFixa: false });
});

// ── a saída ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const SAIDA_DO_MODELO =
  'Bom dia! 😊 Que bom seu interesse! Me chamo Sofia, sou secretária da Clínica de Teste. *Temos o melhor tratamento do mundo! ✨* Para eu te ajudar melhor, qual é o seu nome e onde é a sua dor?';

test('o 😊 sai e o ✨ do roteiro da unidade fica (negrito intacto)', () => {
  const r = semEmojiDaUnidade(SAIDA_DO_MODELO, unidade(), perfilDeEmojiDaUnidade(unidade(), true));
  assert.equal(
    r.texto,
    'Bom dia! Que bom seu interesse! Me chamo Sofia, sou secretária da Clínica de Teste. *Temos o melhor tratamento do mundo! ✨* Para eu te ajudar melhor, qual é o seu nome e onde é a sua dor?',
  );
  assert.deepEqual(r.removidos, ['😊']);
});

test('a unidade friendly com paleta, com a chave DESLIGADA, continua com emoji (o texto passa inteiro)', () => {
  const r = semEmojiDaUnidade(SAIDA_DO_MODELO, AMIGAVEL, perfilDeEmojiDaUnidade(AMIGAVEL, false));
  assert.equal(r.texto, SAIDA_DO_MODELO);
  assert.deepEqual(r.removidos, []);
});

test('chave desligada na unidade que proíbe: o texto passa inteiro', () => {
  const r = semEmojiDaUnidade(SAIDA_DO_MODELO, unidade(), perfilDeEmojiDaUnidade(unidade(), false));
  assert.equal(r.texto, SAIDA_DO_MODELO);
});

test('o roteiro com emoji passa intacto, mesmo variando o seletor de variação do ☺', () => {
  const u = unidade({ sourcePapel: '- Sem emoji.\n\nFecho da confirmação: Até breve! ☺️' });
  assert.equal(semEmojiDaUnidade('Consulta marcada. Até breve! ☺', u, { semEmoji: true, aberturaFixa: false }).texto, 'Consulta marcada. Até breve! ☺');
  assert.equal(semEmojiDaUnidade(ROTEIRO, unidade(), { semEmoji: true, aberturaFixa: true }).texto, ROTEIRO);
});

test('os emojis do modelo de confirmação da unidade (confirmation_template) também são autorizados', () => {
  const u = unidade({ confirmationTemplate: 'Avaliação confirmada ✅\n{data} às {hora}' });
  assert.ok(emojisDaUnidade(u).has('✅'));
  assert.equal(semEmojiDaUnidade('Avaliação confirmada ✅ Obrigada! 🙏', u, { semEmoji: true, aberturaFixa: false }).texto, 'Avaliação confirmada ✅ Obrigada!');
});

test('a linha que PROÍBE emoji e cita exemplos («não use 😊») não autoriza esses exemplos', () => {
  const u = unidade({ sourcePapel: '- NÃO use emoji (nada de 😊 nem 🙏).' });
  assert.equal(emojisDaUnidade(u).size, 0);
  assert.equal(semEmojiDaUnidade('Oi! 🙏', u, { semEmoji: true, aberturaFixa: false }).texto, 'Oi!');
});

test('emoji citado como exemplo do que evitar, em outra linha, também não autoriza', () => {
  const u = unidade({ sourcePapel: 'NÃO use emoji.\nEvite 😊 e 🙏 em qualquer mensagem.' });
  assert.equal(emojisDaUnidade(u).size, 0);
});

test('bloco de exemplos ruins («Exemplo ruim:» e as linhas seguintes) não autoriza o emoji que traz', () => {
  const u = unidade({ sourcePapel: 'NÃO use emoji.\n\nExemplo ruim:\n"Oi! 😊 Tudo bem?"\n"Obrigada 🙏"\n\nTexto do roteiro: Até breve ✨' });
  assert.deepEqual([...emojisDaUnidade(u)], ['✨']);
});

test('bandeira de subdivisão (sequência de tags) sai inteira, sem deixar caractere invisível', () => {
  assert.equal(tirarEmojiNaoAutorizado('Oi 🏴󠁧󠁢󠁥󠁮󠁧󠁿 tudo').texto, 'Oi tudo');
});

test('quebra de linha do Windows: não sobra espaço no fim da linha', () => {
  assert.equal(tirarEmojiNaoAutorizado('Oi 😊\r\nTudo bem?').texto, 'Oi\r\nTudo bem?');
});

test('espaço, quebra de linha e negrito: nada fica colado, duplo nem solto', () => {
  const t = (x: string) => tirarEmojiNaoAutorizado(x).texto;
  assert.equal(t('Oi 😊, tudo bem?'), 'Oi, tudo bem?');
  assert.equal(t('Oi😊 tudo bem?'), 'Oi tudo bem?');
  assert.equal(t('Oi 😊tudo bem?'), 'Oi tudo bem?');
  assert.equal(t('Oi😊tudo'), 'Oi tudo');
  assert.equal(t('😊 Olá!'), 'Olá!');
  assert.equal(t('Olá! 😊'), 'Olá!');
  assert.equal(t('Olá! 😊😊 🙏 Tudo bem?'), 'Olá! Tudo bem?');
  assert.equal(t('Primeira linha 😊\nSegunda linha'), 'Primeira linha\nSegunda linha');
  assert.equal(t('Linha um\n😊\nLinha dois'), 'Linha um\nLinha dois');
  assert.equal(t('Linha um\n\n🙏\n\nLinha dois'), 'Linha um\n\nLinha dois');
  assert.equal(t('*Atenção 😊* chegou'), '*Atenção* chegou');
  assert.equal(t('*😊 Atenção* chegou'), '*Atenção* chegou');
  assert.equal(t('Veja *isto* 😊 agora'), 'Veja *isto* agora');
});

test('emoji composto sai inteiro: ZWJ, tom de pele e bandeira', () => {
  assert.equal(tirarEmojiNaoAutorizado('Olá 👩‍⚕️ doutora 👍🏽 ok 🇧🇷').texto, 'Olá doutora ok');
});

test('©, ™ e dígitos não são emoji; numeral em keycap (1️⃣ 2️⃣) perde o enfeite e fica o número', () => {
  assert.equal(tirarEmojiNaoAutorizado('Doutor Digital™ © 2026 - 10 vagas, 3x').texto, 'Doutor Digital™ © 2026 - 10 vagas, 3x');
  assert.equal(tirarEmojiNaoAutorizado('1️⃣ Opção A\n2️⃣ Opção B 😊').texto, '1 Opção A\n2 Opção B');
  assert.equal(tirarEmojiNaoAutorizado('Escolha 1️⃣ ou 2️⃣ ok').texto, 'Escolha 1 ou 2 ok');
  assert.equal(tirarEmojiNaoAutorizado('Escolha 1️⃣ ok', new Set(['1⃣'])).texto, 'Escolha 1️⃣ ok');
});

test('mensagem que é só emoji não vira texto vazio: volta como veio (quem entrega a descarta)', () => {
  assert.equal(tirarEmojiNaoAutorizado('😊').texto, '😊');
  assert.deepEqual(tirarEmojiNaoAutorizado('😊 🙏').removidos, []);
});

// ── o prompt ────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEM_ETAPA = calcularEtapa({ mensagens: [{ tipo: 'human', texto: 'oi' }], consultaDeHorarios: null, agoraLocal: '2026-12-09T09:00', agora: new Date('2026-12-09T12:00:00Z') });
const EMOJI_QUALQUER = /\p{Extended_Pictographic}/u;

test('exemplos da etapa: sem perfil seguem com o 😊 de sempre (regressão)', () => {
  const t = textoDaEtapaNoPrompt({ ...SEM_ETAPA, etapa: 'qualificar' }, 'lead-1', { situacao: 'desconhecida' }, false);
  assert.match(t, /<exemplos_desta_etapa>/);
  assert.match(t, EMOJI_QUALQUER);
});

test('exemplos da etapa: unidade que proíbe emoji recebe os exemplos SEM emoji e com o aviso', () => {
  const perfil = { semEmoji: true, aberturaFixa: false };
  for (const etapa of ['acolher', 'qualificar', 'confirmar', 'pagar'] as const) {
    const t = textoDaEtapaNoPrompt({ ...SEM_ETAPA, etapa }, 'lead-1', { situacao: 'desconhecida' }, false, perfil);
    assert.match(t, /<exemplos_desta_etapa>/, etapa);
    const exemplos = t.slice(t.indexOf('<exemplos_desta_etapa>'));
    assert.match(exemplos, /NÃO usa emoji/, etapa);
    assert.doesNotMatch(exemplos.replace(/NÃO usa emoji[^\n]*/, ''), EMOJI_QUALQUER, etapa);
  }
});

test('exemplos da etapa: com a abertura escrita no papel, os exemplos de acolher não entram (os das outras etapas sim)', () => {
  const perfil = { semEmoji: true, aberturaFixa: true };
  const acolher = textoDaEtapaNoPrompt({ ...SEM_ETAPA, etapa: 'acolher' }, 'lead-1', { situacao: 'desconhecida' }, false, perfil);
  assert.doesNotMatch(acolher, /exemplos_desta_etapa/);
  assert.match(acolher, /<etapa_da_conversa>/);
  const qualificar = textoDaEtapaNoPrompt({ ...SEM_ETAPA, etapa: 'qualificar' }, 'lead-1', { situacao: 'desconhecida' }, false, perfil);
  assert.match(qualificar, /exemplos_desta_etapa/);
});

test('<primeiro_turno>: unidade com abertura no papel e chave ligada recebe o bloco que manda seguir o papel, sem emoji nem «Que bom te receber»', () => {
  const prompt = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /PRIMEIRA MENSAGEM DA CONVERSA/);
  assert.match(bloco, /palavra por palavra/);
  assert.doesNotMatch(bloco, /PRIORIDADE MÁXIMA|Que bom te receber por aqui na|Use 2-3 emojis|\+ emoji/);
  assert.doesNotMatch(bloco, EMOJI_QUALQUER);
});

test('<primeiro_turno>: sem a chave, o bloco é o de sempre (pede emoji)', () => {
  const prompt = composeSystemPrompt({ unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null });
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /PRIORIDADE MÁXIMA/);
  assert.match(bloco, /\+ emoji/);
  assert.match(bloco, /Use 2-3 emojis/);
});

test('<primeiro_turno>: unidade que proíbe emoji mas sem abertura escrita mantém a ordem do bloco, sem emoji', () => {
  const u = unidade({ sourcePapel: '- Sem emoji.' });
  const prompt = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: u, agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /PRIORIDADE MÁXIMA/);
  assert.match(bloco, /Antes de tudo, como posso te chamar\?/);
  assert.match(bloco, /NÃO usa emoji/);
  assert.doesNotMatch(bloco.replace(/❌/g, ''), EMOJI_QUALQUER);
});

test('<primeiro_turno>: a unidade friendly com a chave desligada continua pedindo emoji', () => {
  const prompt = composeSystemPrompt({ unit: AMIGAVEL, agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null });
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /Use 2-3 emojis da sua paleta/);
  assert.match(bloco, /\+ emoji/);
});

test('<sem_emoji>: fecha o prompt da unidade que proíbe emoji (e só dela, e só com a chave ligada)', () => {
  const entrada = { unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: false, telefone: null };
  const ligado = comChave('clinica-de-teste', () => composeSystemPromptParts(entrada));
  assert.match(ligado.dynamic, /<sem_emoji>[\s\S]*NÃO usa emoji[\s\S]*<\/sem_emoji>\s*$/);
  assert.doesNotMatch(composeSystemPromptParts(entrada).dynamic, /sem_emoji/, 'chave desligada: nada muda');
  assert.equal(renderSemEmoji(AMIGAVEL), '', 'chave desligada: unidade que usa emoji, nada muda');
  const prompt = comChave('clinica-de-teste', () => composeSystemPrompt(entrada));
  assert.match(prompt, /<sem_emoji>/);
});

test('a paleta «DEVE usar» não é mandada a quem proíbe emoji', () => {
  const comPaleta = unidade({ sourcePapel: '- NÃO use emoji.', personaEmojis: ['😊'] });
  const entrada = { unit: comPaleta, agentConfigPrompt: 'Manual.', isFirstTurn: false, telefone: null };
  assert.match(composeSystemPrompt(entrada), /você TEM uma paleta autorizada e DEVE usar/);
  assert.doesNotMatch(comChave('clinica-de-teste', () => composeSystemPrompt(entrada)), /você TEM uma paleta autorizada e DEVE usar/);
});

test('o roteiro de conversa diz «No máximo um emoji.» (a troca para quem proíbe depende desta frase exata)', () => {
  assert.ok(renderRoteiroDeConversa().includes('No máximo um emoji.'));
});

test('fiação: o grafo filtra a resposta final depois da confirmação padronizada, a régua filtra o degrau, a simulação usa o mesmo perfil', () => {
  const lerFonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const g = lerFonte('./graph.ts');
  const iConfirmacao = g.indexOf('aplicarConfirmacaoNaSaida(guard.text');
  const iFiltro = g.indexOf('semEmojiDaUnidade(guard.text, unit)');
  assert.ok(iConfirmacao > 0 && iFiltro > iConfirmacao, 'o filtro vem DEPOIS da confirmação padronizada');
  assert.match(g, /decision: guard\.text,/);
  // a régua escolhe o texto (reescrito pelo guardrail, ou só a saudação trocada pela hora, ou só o dia da semana trocado pela data) e o filtro de emoji envolve o que sair, sempre
  assert.match(lerFonte('./follow-up.ts'), /semEmojiDaUnidade\(guard\.rewritten \|\| guard\.saudacao\?\.trocou \|\| guard\.diaDaSemana\?\.decisoes\.some\(\(d\) => d\.trocou\) \? guard\.text : tratado, unit\)/);
  assert.match(lerFonte('../eval/simulacao/real.ts'), /semEmojiDaUnidade\(g\.text, unit\)/);
});

// Os dois formatos REAIS de abertura escrita (Salto e Tatuí), com texto FICTÍCIO no mesmo desenho.
const PAPEL_NO_FORMATO_DE_SALTO = `- NÃO use emoji.

PRIMEIRA MENSAGEM (roteiro da recepção): cumprimente pelo turno da HORA DE AGORA: "bom dia" até 11h59, "boa tarde" de 12h a 17h59. Mande a saudação COMPLETA, palavra por palavra, sem resumir.
- Mulher: "Olá, bom dia {nome}! Tudo bem com a senhora? Me chamo Ana, sou secretária da Clínica Modelo. *Atendemos o melhor tratamento do mundo! ✨* Onde são as dores?"
- Homem: igual, com "o senhor".

ENTENDER A DOR (nesta ordem): sente dor e onde?`;

const PAPEL_NO_FORMATO_DE_TATUI = `- Sem emoji. Sem diminutivo.

FLUXO DA CONVERSA:

1. SAUDAÇÃO — sempre a primeira mensagem, mesmo se o paciente chegou perguntando algo ou dizendo "quero agendar":\\
   "Olá, \\[bom dia/boa tarde/boa noite\\] {nome}! Tudo bem com o(a) senhor(a)? Me chamo Ana, sou secretária da Clínica Modelo."\\
   "Vi que se interessou pelos nossos tratamentos. Onde são essas dores?"\\
2. DOR — nesta ordem, uma pergunta por mensagem:`;

test('abertura fixa: reconhece o formato de Salto (título + instrução, saudação literal nas linhas de baixo) e o de Tatuí («1. SAUDAÇÃO —» + fala entre aspas)', () => {
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: PAPEL_NO_FORMATO_DE_SALTO }), true);
  assert.equal(unidadeTemAberturaFixa({ sourcePapel: PAPEL_NO_FORMATO_DE_TATUI }), true);
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade({ sourcePapel: PAPEL_NO_FORMATO_DE_SALTO }), true), { semEmoji: true, aberturaFixa: true });
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade({ sourcePapel: PAPEL_NO_FORMATO_DE_TATUI, personaTone: 'friendly' }), true), { semEmoji: true, aberturaFixa: true });
});

test('abertura fixa: papel sem roteiro fixo não casa (instrução sem texto, saudação sem título, fala curta, título longe da fala)', () => {
  const sem = (papel: string) => unidadeTemAberturaFixa({ sourcePapel: papel });
  assert.equal(sem('PRIMEIRA MENSAGEM: cumprimente pelo turno e pergunte o nome. Seja breve.\n- Tom educado.'), false);
  assert.equal(sem('1. SAUDAÇÃO — cumprimente e se apresente.\n2. DOR — pergunte onde dói.'), false);
  assert.equal(sem('Exemplo de tom: "Olá, bom dia {nome}! Tudo bem com a senhora? Me chamo Ana, da Clínica Modelo."'), false);
  assert.equal(sem('PRIMEIRA MENSAGEM: responda com "Oi!"'), false);
  const longe = `PRIMEIRA MENSAGEM: cumprimente.\n${Array.from({ length: 8 }, (_, k) => `- regra ${k}`).join('\n')}\n- Exemplo: "Olá, bom dia {nome}! Tudo bem com a senhora? Me chamo Ana."`;
  assert.equal(sem(longe), false);
});

test('papel no formato de Salto: o ✨ da saudação fica autorizado, o 😊 e o 🙏 do modelo saem; Tatuí (sem emoji no texto) autoriza nenhum', () => {
  const salto = unidade({ sourcePapel: PAPEL_NO_FORMATO_DE_SALTO });
  assert.deepEqual([...emojisDaUnidade(salto)], ['✨']);
  assert.equal(
    semEmojiDaUnidade('Olá, bom dia! 😊 *Atendemos o melhor tratamento do mundo! ✨* Qual o seu nome? 🙏', salto, perfilDeEmojiDaUnidade(salto, true)).texto,
    'Olá, bom dia! *Atendemos o melhor tratamento do mundo! ✨* Qual o seu nome?',
  );
  assert.equal(emojisDaUnidade(unidade({ sourcePapel: PAPEL_NO_FORMATO_DE_TATUI })).size, 0);
});

// ── a revisão do sênior (#698) ─────────────────────────────────────────────────────────────────────────────────────────
test('abertura fixa: «Saudação: sempre cordial» + um exemplo entre aspas NÃO é abertura escrita (regra de tom)', () => {
  const sem = (papel: string) => unidadeTemAberturaFixa({ sourcePapel: papel });
  assert.equal(sem('Saudação: sempre cordial.\n- Exemplo: "Olá, tudo bem? Me chamo Ana, secretária da Clínica Modelo. Como posso ajudar?"'), false);
  assert.equal(sem('1. SAUDAÇÃO — seja cordial e se apresente.\n   "Olá, tudo bem? Me chamo Ana, secretária da Clínica Modelo. Como posso ajudar?"'), false);
  assert.equal(sem('PRIMEIRA MENSAGEM: seja cordial.\n- Exemplo: "Olá, tudo bem? Me chamo Ana, secretária da Clínica Modelo."'), false);
  // os formatos reais continuam (título que diz que o texto é fixo)
  assert.equal(sem(PAPEL_NO_FORMATO_DE_SALTO), true);
  assert.equal(sem(PAPEL_NO_FORMATO_DE_TATUI), true);
});

test('<primeiro_turno>: a abertura escrita não cita o nome do bloco do papel (em Tatuí ele se chama «1. SAUDAÇÃO»)', () => {
  const prompt = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /saudação desta unidade está escrita nas instruções dela/);
  assert.doesNotMatch(bloco.replace('PRIMEIRA MENSAGEM DA CONVERSA.', ''), /PRIMEIRA MENSAGEM|bloco/);
});

test('<coleta_nome>: com a abertura escrita sai a linha «saudação calorosa + 1-2 emojis… Que bom te receber!»; sem ela, a linha fica, sem emoji; chave desligada, a de sempre', () => {
  const entrada = (u: Unit) => ({ unit: u, agentConfigPrompt: 'Manual.', isFirstTurn: false, telefone: null });
  const bloco = (prompt: string) => /<coleta_nome>[\s\S]*?<\/coleta_nome>/.exec(prompt)?.[0] ?? '';
  const comAbertura = unidade({ collectNameEnabled: true });
  const semAbertura = unidade({ collectNameEnabled: true, sourcePapel: '- Sem emoji.' });
  const a = bloco(comChave('clinica-de-teste', () => composeSystemPrompt(entrada(comAbertura))));
  assert.match(a, /<coleta_nome>/);
  assert.doesNotMatch(a, /Que bom te receber|1-2 emojis|saudação calorosa/);
  assert.match(a, /Assim que o paciente disser o nome/);
  const b = bloco(comChave('clinica-de-teste', () => composeSystemPrompt(entrada(semAbertura))));
  assert.match(b, /Oiê! Que bom te receber! Como posso te chamar\?/);
  assert.doesNotMatch(b, EMOJI_QUALQUER);
  const c = bloco(composeSystemPrompt(entrada(semAbertura)));
  assert.match(c, /1-2 emojis \+ pergunta pelo nome/);
});

test('<coleta_origem>: sem emoji e com os exemplos sem emoji na unidade que não usa; a de sempre com a chave desligada', () => {
  const u = unidade({ collectSourceEnabled: true, sourcePapel: '- Sem emoji.' });
  const entrada = { unit: u, agentConfigPrompt: 'Manual.', isFirstTurn: false, telefone: null };
  const bloco = (prompt: string) => /<coleta_origem>[\s\S]*?<\/coleta_origem>/.exec(prompt)?.[0] ?? '';
  const ligado = bloco(comChave('clinica-de-teste', () => composeSystemPrompt(entrada)));
  assert.match(ligado, /Sem emoji\./);
  assert.doesNotMatch(ligado, EMOJI_QUALQUER);
  assert.match(bloco(composeSystemPrompt(entrada)), /Sempre com 1-2 emojis/);
});

test('ordem: com abertura escrita no papel E o roteiro-conversao ligado, vale a abertura do papel (o roteiro não retorna antes)', () => {
  const antes = process.env.ROTEIRO_CONVERSAO_SLUGS;
  process.env.ROTEIRO_CONVERSAO_SLUGS = 'clinica-de-teste';
  try {
    const u = unidade({ spineEnabled: true });
    const prompt = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: u, agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
    const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
    assert.match(bloco, /saudação desta unidade está escrita nas instruções dela/);
    // sem a abertura escrita, o roteiro continua mandando (e sem emoji)
    const sem = unidade({ spineEnabled: true, sourcePapel: '- Sem emoji.' });
    const p2 = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: sem, agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
    const b2 = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(p2)?.[0] ?? '';
    assert.match(b2, /passo 1 \(ABERTURA\)/);
    assert.match(b2, /sem emoji \(esta unidade não usa\)/);
  } finally {
    if (antes === undefined) delete process.env.ROTEIRO_CONVERSAO_SLUGS;
    else process.env.ROTEIRO_CONVERSAO_SLUGS = antes;
  }
});

test('detalhes do corte: «Olá!😊Tudo» → «Olá! Tudo»; linha só de emoji com \\r\\n não deixa \\r solto; abertura de parêntese e negrito não ganham espaço', () => {
  const t = (x: string) => tirarEmojiNaoAutorizado(x).texto;
  assert.equal(t('Olá!😊Tudo bem?'), 'Olá! Tudo bem?');
  assert.equal(t('Linha um\r\n😊\r\nLinha dois'), 'Linha um\r\nLinha dois');
  assert.equal(t('Linha um\r\n\r\n🙏\r\n\r\nLinha dois'), 'Linha um\r\n\r\nLinha dois');
  assert.equal(t('Veja (😊isto) e *😊aquilo*'), 'Veja (isto) e *aquilo*');
});

// ── mensagens montadas pelo CÓDIGO ──────────────────────────────────────────────────────────────────────────────────────
test('cartão de chegada: sem 📍 🗺️ 💙 na unidade que não usa emoji; o endereço e o link ficam; chave desligada = o cartão de sempre', () => {
  const u = unidade({ clinicAddress: 'Rua Modelo, 100', clinicMapUrl: 'https://maps.example/modelo' });
  const de_sempre = legendaDoCartao(u);
  assert.equal(de_sempre, '📍 Rua Modelo, 100\n🗺️ Como chegar: https://maps.example/modelo\n\nChega uns 15 minutos antes, tá? Te esperamos! 💙');
  assert.equal(
    comChave('clinica-de-teste', () => legendaDoCartao(u)),
    'Rua Modelo, 100\nComo chegar: https://maps.example/modelo\n\nChega uns 15 minutos antes, tá? Te esperamos!',
  );
});

test('confirmação D-1 (texto do código): sem 📍 e sem 😊 na unidade que não usa emoji; chave desligada = o texto de sempre', () => {
  const args = { nome: 'Maria', quando: '2026-12-10T09:00:00', especialista: null, endereco: 'Rua Modelo, 100' };
  const bruto = textoConfirmacaoD1(args);
  assert.match(bruto, /📍 Rua Modelo, 100/);
  assert.match(bruto, /remarcar\. 😊$/);
  const sem = comChave('clinica-de-teste', () => semEmojiDaUnidade(bruto, unidade()).texto);
  assert.doesNotMatch(sem, EMOJI_QUALQUER);
  assert.match(sem, /\nRua Modelo, 100\n\nResponda \*1\* para confirmar ou \*2\* se precisar remarcar\.$/);
  // o botão do lembrete troca esta frase: com ou sem o 😊 ela tem de continuar casando
  const re = /Responda \*1\* para confirmar ou \*2\* se precisar remarcar\.(?: 😊)?/;
  assert.match(bruto, re);
  assert.match(sem, re);
});

test('respostas do código ao «1»/«2» da véspera: sem 💙 e 🙏 na unidade que não usa emoji; chave desligada = o texto de sempre', () => {
  const nome = ', Maria';
  assert.match(textoDaRespostaD1('confirmou', { nome, quandoCurto: 'quinta, 10/12', hora: '09:00' }, unidade()), /^Confirmado, Maria! 💙 Te esperamos quinta, 10\/12 às 09:00\./);
  assert.equal(textoDaRespostaD1('espera', { nome }, unidade()), 'Recebi, Maria! Já te respondo por aqui 🙏');
  comChave('clinica-de-teste', () => {
    assert.equal(textoDaRespostaD1('confirmou', { nome, quandoCurto: 'quinta, 10/12', hora: '09:00' }, unidade()), 'Confirmado, Maria! Te esperamos quinta, 10/12 às 09:00. Chegue uns 15 minutos antes, tá? Qualquer coisa é só me chamar por aqui.');
    assert.equal(textoDaRespostaD1('espera', { nome }, unidade()), 'Recebi, Maria! Já te respondo por aqui.');
    assert.match(textoDaRespostaD1('remarcar', { nome }, unidade()), /^Sem problema, Maria! Vou pedir para a equipe/);
  });
});

test('fiação dos caminhos do código: lembrete (texto do código, não o modelo da unidade), respostas do D-1 e cartão usam o mesmo filtro', () => {
  const lerFonte = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const lembrete = lerFonte('../lib/reminder-worker.ts');
  assert.match(lembrete, /const doCodigoSemEmoji = \(t: string\): string => \(modeloDaUnidade \? t : semEmojiNoTextoDoCodigo\(t, unit\)\);/);
  assert.match(lembrete, /const texto = doCodigoSemEmoji\(/);
  assert.match(lembrete, /: doCodigoSemEmoji\(texto\.replace\(/);
  const d1 = lerFonte('../lib/confirmacao-d1.ts');
  assert.equal((d1.match(/textoDaRespostaD1\('(?:confirmou|espera|remarcar)'/g) ?? []).length, 3);
  assert.match(lerFonte('../lib/cartao-de-chegada.ts'), /return semEmojiDaUnidade\(linhas\.join\('\\n'\), unit\)\.texto;/);
});

test('respostas ao lembrete (resposta-ao-lembrete.ts): os textos do código passam pelo mesmo filtro', () => {
  const fonte = readFileSync(new URL('../lib/resposta-ao-lembrete.ts', import.meta.url), 'utf8');
  assert.equal((fonte.match(/semEmojiNoTextoDoCodigo\(/g) ?? []).length, 3);
  assert.doesNotMatch(fonte, /semEmojiDaUnidade\(/);
  assert.match(fonte, /const texto = semEmojiNoTextoDoCodigo\(textoRepeticao\(/);
  assert.match(fonte, /const resp = semEmojiNoTextoDoCodigo\(textoRespostaAoLembrete\(/);
  const u = unidade();
  const saida = comChave('clinica-de-teste', () => semEmojiNoTextoDoCodigo(textoRespostaAoLembrete({ tipo: 'consulta', resposta: 'confirmou', nome: 'Maria', quando: null }), u));
  assert.doesNotMatch(saida, EMOJI_QUALQUER);
  assert.match(saida, /^Confirmado, Maria! Te esperamos/);
});

// ── 2ª rodada do sênior ─────────────────────────────────────────────────────────────────────────────────────────────────
test('texto que a unidade escreveu para o PACIENTE (molde, saudação, fora do horário): a regra de «linha de aviso» não vale, todo emoji dele fica', () => {
  const molde = 'Agendado ✔\nAvaliação: *{data} às {hora}*\nEvite atrasos ⏰: tolerância de 10 min\n❌ Falta sem aviso será cobrada';
  const u = unidade({ sourcePapel: 'NÃO use emoji.', confirmationTemplate: molde });
  assert.deepEqual([...emojisDaUnidade(u)].sort(), ['⏰', '✔', '❌'].sort());
  const msg = molde.replace('{data}', '10/12').replace('{hora}', '09:00');
  const r = semEmojiDaUnidade(msg, u, { semEmoji: true, aberturaFixa: false });
  assert.equal(r.texto, msg);
  assert.deepEqual(r.removidos, []);
  const g = unidade({ sourcePapel: 'NÃO use emoji.', personaGreeting: 'Nunca esperamos você sem avisar 🙏', outOfHoursMessage: 'Evite ligar fora do horário ☎️' });
  assert.deepEqual([...emojisDaUnidade(g)].sort(), ['☎', '🙏'].sort());
  // fichas de produtos/negócio são instrução: «❌ não incluso» não autoriza
  assert.equal(emojisDaUnidade(unidade({ sourcePapel: 'NÃO use emoji.', sourceProdutos: '❌ Não atendemos convênio\nEvite 😊 nas respostas' })).size, 0);
  // no papel, a mesma linha de aviso continua NÃO autorizando
  assert.equal(emojisDaUnidade(unidade({ sourcePapel: 'NÃO use emoji.\nEvite atrasos ⏰\n❌ Nunca prometa cura' })).size, 0);
});

test('«(😊)» sai inteiro, sem sobrar «()»; só quando TODO o conteúdo é emoji a tirar', () => {
  const t = (x: string, a: ReadonlySet<string> = new Set()) => tirarEmojiNaoAutorizado(x, a).texto;
  assert.equal(t('Até logo (😊) e boa semana'), 'Até logo e boa semana');
  assert.equal(t('Até logo (😊🙏).'), 'Até logo.');
  assert.equal(t('Veja (👍 aqui)'), 'Veja (aqui)');
  assert.equal(t('Até logo (😊)', new Set(['😊'])), 'Até logo (😊)');
  assert.equal(t('(😊)'), '(😊)', 'mensagem só de emoji volta como veio');
});

test('mensagem do código que terminava no emoji não fica sem ponto final; a que já tinha pontuação não ganha outra', () => {
  const u = unidade();
  comChave('clinica-de-teste', () => {
    assert.equal(semEmojiNoTextoDoCodigo('Recebi, Maria! Já te respondo por aqui 🙏', u), 'Recebi, Maria! Já te respondo por aqui.');
    assert.equal(semEmojiNoTextoDoCodigo('Toca no botão aqui embaixo pra me avisar 😊', u), 'Toca no botão aqui embaixo pra me avisar.');
    assert.equal(semEmojiNoTextoDoCodigo('Responda *1* para confirmar ou *2* se precisar remarcar. 😊', u), 'Responda *1* para confirmar ou *2* se precisar remarcar.');
    assert.equal(semEmojiNoTextoDoCodigo('Te esperamos! 💙', u), 'Te esperamos!');
    assert.equal(semEmojiNoTextoDoCodigo('Sem emoji nenhum', u), 'Sem emoji nenhum');
    assert.equal(semEmojiNoTextoDoCodigo('Já te respondo por aqui 👍🏽', u), 'Já te respondo por aqui.');
  });
  assert.equal(semEmojiNoTextoDoCodigo('Recebi, Maria! Já te respondo por aqui 🙏', u), 'Recebi, Maria! Já te respondo por aqui 🙏', 'chave desligada: igual');
});

test('catálogo: a chave lista o que fica fora do filtro (teto, «IA fora do ar», sinal Pix)', () => {
  const fonte = readFileSync(new URL('../lib/automacoes.ts', import.meta.url), 'utf8');
  assert.match(fonte, /aviso de teto e o texto de «IA fora do ar» \(resolverQueda e errorHandler do graph\.ts\); o sinal Pix \(sinal-confirmacao-paciente\.ts\)/);
});

// ── fronteira de frase (PR seguinte) ────────────────────────────────────────────────────────────────────────────────────
const AS_10_DO_SENIOR = [
  'Sua consulta ficou para 📅 Quinta-feira, 12/12, às 9h.',
  'Nosso endereço fica na 📍 Rua Barão do Rio Branco, 425, Centro.',
  'A avaliação é com a 👩‍⚕️ Dra. Michele, especialista em coluna.',
  'Me chamo Sofia, sou secretária da Clínica 😊 Doutor Hérnia de Tatuí.',
  'Trabalhamos com o método 🌟 Doutor Hérnia, que é conservador.',
  'Pode pagar via 💳 Pix ou cartão.',
  'Temos um encaixe para o senhor na 🗓️ Segunda às 14h.',
  'Seja bem-vinda à clínica 🏥 Doutor Hérnia de Salto!',
  'O valor da avaliação 💰 R$ 250,00 pode ser pago no dia.',
  'Consulta com o Dr. Asaph 👨‍⚕️ Ele é especialista em coluna.',
];

test('RESPOSTA DA IA: o emoji removido nunca vira ponto («para 📅 Quinta-feira» → «para Quinta-feira»)', () => {
  const u = unidade();
  comChave('clinica-de-teste', () => {
    for (const f of AS_10_DO_SENIOR) {
      const r = semEmojiDaUnidade(f, u).texto;
      assert.doesNotMatch(r, EMOJI_QUALQUER);
      // nenhum ponto novo: os pontos que sobram são os do original
      assert.equal(r.split('.').length, f.split('.').length, f);
      assert.equal(r, f.replace(/ \p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}]* /gu, ' '));
    }
    assert.equal(semEmojiDaUnidade('Sua consulta ficou para 📅 Quinta-feira, 12/12, às 9h.', u).texto, 'Sua consulta ficou para Quinta-feira, 12/12, às 9h.');
    assert.equal(semEmojiDaUnidade('Pode pagar via 💳 Pix ou cartão.', u).texto, 'Pode pagar via Pix ou cartão.');
  });
  // nem pelo tirarEmojiNaoAutorizado de uso direto
  assert.equal(tirarEmojiNaoAutorizado('A avaliação é com a 👩‍⚕️ Dra. Michele').texto, 'A avaliação é com a Dra. Michele');
});

test('TEXTO DO CÓDIGO (semEmojiNoTextoDoCodigo): «Maria 🙏 Eles» vira «Maria. Eles»; só em frase com corpo; a contagem olha o que já saiu', () => {
  const u = unidade();
  comChave('clinica-de-teste', () => {
    const t = (x: string) => semEmojiNoTextoDoCodigo(x, u);
    assert.equal(t('Já pedi para a equipe combinar um novo horário com você, Maria 🙏 Eles te chamam por aqui.'), 'Já pedi para a equipe combinar um novo horário com você, Maria. Eles te chamam por aqui.');
    assert.equal(t('Confirmado! Sua sessão é dia 10 💙 Te esperamos'), 'Confirmado! Sua sessão é dia 10. Te esperamos');
    assert.equal(t('Já pedi à equipe, Maria🙏Eles te chamam'), 'Já pedi à equipe, Maria. Eles te chamam');
    assert.equal(t('Já pedi à equipe, *Maria* 🙏 Eles te chamam'), 'Já pedi à equipe, *Maria*. Eles te chamam');
    assert.equal(t('Já pedi à equipe, Maria 🙏 🙏 Eles'), 'Já pedi à equipe, Maria. Eles');
    // sem maiúscula depois, com pontuação antes, ou frase curta: nada de ponto
    assert.equal(t('Já pedi à equipe, com você 🙏 e eles te chamam'), 'Já pedi à equipe, com você e eles te chamam');
    assert.equal(t('Tudo certo! 🙏 Eles te chamam'), 'Tudo certo! Eles te chamam');
    assert.equal(t('Olá 👋 Maria, tudo bem?'), 'Olá Maria, tudo bem?');
    assert.equal(t('Endereço 📍 Rua das Flores, 10'), 'Endereço Rua das Flores, 10');
    assert.equal(t('Sua consulta é com o Doutor 🩺 Silva'), 'Sua consulta é com o Doutor Silva');
    assert.equal(t('Já pedi à equipe, tudo certo, 🙏 Eles'), 'Já pedi à equipe, tudo certo, Eles');
    assert.equal(t('Consulta com 🩺 Dr. João'), 'Consulta com Dr. João');
    assert.equal(t('Sua consulta ficou marcada às 📅 Quinta-feira'), 'Sua consulta ficou marcada às Quinta-feira');
    // palavras que PODEM fechar frase («dia», «por», «sua») não travam o ponto
    assert.equal(t('Tenha um ótimo dia 😊 Qualquer dúvida estou aqui'), 'Tenha um ótimo dia. Qualquer dúvida estou aqui');
    assert.equal(t('A escolha é sua 🙏 Nós vamos te avisar'), 'A escolha é sua. Nós vamos te avisar');
    assert.equal(t('Quem te atende é a Dra. Ana, com uma 👩‍⚕️ Fisioterapeuta'), 'Quem te atende é a Dra. Ana, com uma Fisioterapeuta');
    assert.equal(t('Pode ir até 🏥 Salto'), 'Pode ir até Salto');
    assert.equal(t('Fale conosco por 📱 WhatsApp'), 'Fale conosco por WhatsApp');
    assert.equal(t('Obrigada por sua 🙏 Nós vamos te avisar'), 'Obrigada por sua. Nós vamos te avisar'); // possessivo pode fechar frase
    // 2 emojis: a 2ª frase («Eles te») só tem 2 palavras desde o ponto que acabou de entrar
    assert.equal(t('Já pedi à equipe, tudo bem 🙏 Eles te 💙 Nós vamos'), 'Já pedi à equipe, tudo bem. Eles te Nós vamos');
  });
});

test('o ponto da fronteira só liga pela opção: sem opção (resposta da IA) e com a opção desligada, nunca; emoji autorizado fica', () => {
  const f = 'Já pedi para a equipe combinar um novo horário com você, Maria 🙏 Eles te chamam';
  assert.equal(tirarEmojiNaoAutorizado(f).texto, 'Já pedi para a equipe combinar um novo horário com você, Maria Eles te chamam');
  assert.equal(tirarEmojiNaoAutorizado(f, new Set(), { fronteiraDeFrase: false }).texto, 'Já pedi para a equipe combinar um novo horário com você, Maria Eles te chamam');
  assert.equal(tirarEmojiNaoAutorizado(f, new Set(), { fronteiraDeFrase: true }).texto, 'Já pedi para a equipe combinar um novo horário com você, Maria. Eles te chamam');
  assert.equal(tirarEmojiNaoAutorizado(f, new Set(['🙏']), { fronteiraDeFrase: true }).texto, f);
});

test('a resposta ao lembrete: ligada põe o ponto; chave desligada, a saída é a do código, byte a byte', () => {
  const u = unidade();
  const casos = [
    textoRepeticao({ resposta: 'remarcar', tipo: 'consulta', nome: 'Maria', quando: null }),
    textoRepeticao({ resposta: 'confirmou', tipo: 'sessao', nome: 'Maria', quando: null }),
    textoConfirmacaoIncerta('Maria'),
    textoRespostaAoLembrete({ tipo: 'consulta', resposta: 'remarcar', nome: 'Maria', quando: null }),
    textoRespostaAoLembrete({ tipo: 'sessao', resposta: 'confirmou', nome: 'Maria', quando: '2026-12-10T09:00' }),
  ];
  assert.match(casos[0], /Maria 🙏 Eles te chamam por aqui\./);
  for (const c of casos) assert.equal(semEmojiNoTextoDoCodigo(c, u), c, 'chave desligada: igual ao código, byte a byte');
  comChave('clinica-de-teste', () => {
    assert.match(semEmojiNoTextoDoCodigo(casos[0], u), /com você, Maria\. Eles te chamam por aqui\.$/);
    for (const c of casos) assert.doesNotMatch(semEmojiNoTextoDoCodigo(c, u), EMOJI_QUALQUER);
  });
});

test('o ponto final antes da quebra de linha só entra se o emoji estava na MESMA linha do texto, e nunca colado em endereço', () => {
  const u = unidade();
  comChave('clinica-de-teste', () => {
    assert.equal(semEmojiNoTextoDoCodigo('Já te respondo por aqui 🙏\n', u), 'Já te respondo por aqui.\n');
    assert.equal(semEmojiNoTextoDoCodigo('Já te respondo por aqui 🙏\r\n\n', u), 'Já te respondo por aqui.\r\n\n');
    assert.equal(semEmojiNoTextoDoCodigo('Já te respondo por aqui!\n', u), 'Já te respondo por aqui!\n');
    // o emoji numa linha só dele: nenhum ponto
    assert.equal(semEmojiNoTextoDoCodigo('Como chegar: https://maps.example/abc\n\n💙', u), 'Como chegar: https://maps.example/abc\n');
    assert.equal(semEmojiNoTextoDoCodigo('Te esperamos\n💙\n', u), 'Te esperamos\n');
    // emoji na mesma linha do endereço: sem ponto colado nele
    assert.equal(semEmojiNoTextoDoCodigo('Como chegar: https://maps.example/abc 💙', u), 'Como chegar: https://maps.example/abc');
  });
});

test('parênteses que só tinham emoji saem inteiros, mesmo em linhas diferentes; aspas, colchetes e negrito: mesma lista de quem abre nos dois ramos', () => {
  const t = (x: string) => tirarEmojiNaoAutorizado(x, new Set()).texto;
  assert.equal(t('Até logo (\n😊\n)\nAbraço'), 'Até logo\nAbraço');
  assert.equal(t('Veja (\n😊\n) agora'), 'Veja agora');
  assert.equal(t('Veja (\u00A0😊\u00A0) agora'), 'Veja agora');
  assert.equal(t('Ela disse “😊 aqui”'), 'Ela disse “aqui”');
  assert.equal(t('Ela disse «😊 aqui»'), 'Ela disse «aqui»');
  assert.equal(t('Ela disse [😊 aqui]'), 'Ela disse [aqui]');
  assert.equal(t('Ela disse “aqui 😊”'), 'Ela disse “aqui”');
  // colado: a mesma lista nos dois ramos («“😊Oi”» não ganha espaço; aspa reta é ambígua e fica como a frase pede)
  assert.equal(t('Ela disse “😊Oi”'), 'Ela disse “Oi”');
  assert.equal(t('Ela disse [😊Oi]'), 'Ela disse [Oi]');
  assert.equal(t('Disse "oi"😊 Depois'), 'Disse "oi" Depois');
  assert.equal(t('Ela disse "😊Oi"'), 'Ela disse "Oi"');
  assert.equal(t('Ela disse "Oi 😊"'), 'Ela disse "Oi"');
  assert.equal(t('Ela disse "Oi 😊" e saiu'), 'Ela disse "Oi" e saiu');
  // aspa reta colada ao emoji e seguida de letra/número ABRE a citação: o espaço antes dela fica
  assert.equal(t('Responda 👉"SIM" para confirmar'), 'Responda "SIM" para confirmar');
  assert.equal(t('Ele disse 😊"Tudo bem" ontem'), 'Ele disse "Tudo bem" ontem');
  assert.equal(t('Digite 😊"1"'), 'Digite "1"');
  assert.equal(t('Olá 😊"Maria"'), 'Olá "Maria"');
  // o que vem depois da aspa e também ABRE (`*`, `_`, `(`, `[`, `@`, `#`, `¿`, reticência): o espaço antes dela fica
  assert.equal(t('Responda 👉"*SIM*" para confirmar'), 'Responda "*SIM*" para confirmar');
  assert.equal(t('Digite 👉"#1"'), 'Digite "#1"');
  assert.equal(t('Responda 👉"_sim_"'), 'Responda "_sim_"');
  assert.equal(t('Siga 👉"@clinica" no Instagram'), 'Siga "@clinica" no Instagram');
  assert.equal(t('Responda 👉"(1) Sim"'), 'Responda "(1) Sim"');
  assert.equal(t('Clique 👉"[aqui]"'), 'Clique "[aqui]"');
  assert.equal(t('Ele disse 😊"...e foi"'), 'Ele disse "...e foi"');
  assert.equal(t('Responda 👉"¿Sí?"'), 'Responda "¿Sí?"');
  // e a que FECHA, seguida de pontuação de fechar, continua colada ao que veio antes
  assert.equal(t('Ela disse "Oi 😊".'), 'Ela disse "Oi".');
  assert.equal(t('Ela disse "Oi 😊", e saiu'), 'Ela disse "Oi", e saiu');
  // fechamento seguido de negrito, reticência, travessão ou apóstrofo: fecha igual (a aspa já estava aberta na linha)
  // limite aceito: igual ao #698 (espaço dentro da aspa quando a aspa que fecha é seguida de * _ -)
  assert.equal(t('*"Confirmar 😊"* agora'), '*"Confirmar "* agora');
  assert.equal(t('_"Oi 😊"_ ok'), '_"Oi "_ ok');
  // reticência depois da aspa pode abrir a fala: limite aceito, igual ao #698
  assert.equal(t('Ele disse "Tudo bem 😊"...'), 'Ele disse "Tudo bem "...');
  assert.equal(t('Ele disse "Tudo bem 😊"… e saiu'), 'Ele disse "Tudo bem "… e saiu');
  assert.equal(t('Ele mede 5" de tela 😊"...'), 'Ele mede 5" de tela "...');
  assert.equal(t('Ela disse "Oi 😊"-'), 'Ela disse "Oi "-'); // limite aceito: igual ao #698
  // aspa que ABRE (contagem de aspas da linha par) precedida de * _ : - e emoji colado depois: sem espaço dentro da aspa, igual ao #698
  assert.equal(t('Responda *"😊Confirmar"*'), 'Responda *"Confirmar"*');
  assert.equal(t('Responda _"😊sim"_'), 'Responda _"sim"_');
  assert.equal(t('Responda:"😊Sim"'), 'Responda:"Sim"');
  assert.equal(t('Digite -"😊1"'), 'Digite -"1"');
  assert.equal(t('Ela disse "oi"😊Depois'), 'Ela disse "oi" Depois'); // aqui a aspa FECHA (contagem ímpar): espaço
  // aspa depois de espaço/abertura sempre ABRE, mesmo com aspa solta antes na linha (igual ao #698)
  assert.equal(t('Tem 5" de altura, responda "😊Sim"'), 'Tem 5" de altura, responda "Sim"');
  assert.equal(t('"Linha 1\nlinha 2" e responda "😊Sim"'), '"Linha 1\nlinha 2" e responda "Sim"');
  // limite declarado (polegada antes): com aspa solta antes na mesma linha a contagem inverte e a aspa que ABRE, seguida de emoji colado, ganha
  // espaço dentro; o #698 dava `*"Sim"*`, `:"Sim"`, `_"sim"_`, `-"1"`. Travado só para o limite ficar visível: se a heurística melhorar, atualizar aqui.
  assert.equal(t('Tem 5" de altura, responda *"😊Sim"*'), 'Tem 5" de altura, responda *" Sim"*');
  assert.equal(t('Tem 5" de altura, responda:"😊Sim"'), 'Tem 5" de altura, responda:" Sim"');
  assert.equal(t('Tem 5" de altura, responda _"😊sim"_'), 'Tem 5" de altura, responda _" sim"_');
  assert.equal(t('Tem 5" de altura, digite -"😊1"'), 'Tem 5" de altura, digite -" 1"');
  // limite declarado: aspa solta (polegada) antes inverte a contagem e a aspa depois do emoji vira «fecha» (#698 mantinha o espaço antes dela)
  assert.equal(t('Tela de 5" e ela disse 😊" ok'), 'Tela de 5" e ela disse" ok');
  // aspa solta ANTES, na mesma linha ou em linha anterior: a contagem não inverte, a aspa colada ao emoji continua ABRINDO (igual ao #698)
  assert.equal(t('Tem 5" de altura, responda 👉"*SIM*"'), 'Tem 5" de altura, responda "*SIM*"');
  assert.equal(t('"Linha 1\nlinha 2" e responda 👉"*NÃO*"'), '"Linha 1\nlinha 2" e responda "*NÃO*"');
  assert.equal(t('Use 5" 😊"#1"'), 'Use 5" "#1"');
  // a aspa «aberta» é por linha: uma aspa solta numa linha anterior não vira fechamento na seguinte
  assert.equal(t('Tem 5" de altura\nResponda 👉"*SIM*"'), 'Tem 5" de altura\nResponda "*SIM*"');
});
