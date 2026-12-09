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
  SEM_PERFIL_DE_EMOJI,
  tirarEmojiNaoAutorizado,
  unidadeProibeEmoji,
  unidadeTemAberturaFixa,
} from './emoji-da-unidade.js';
import { calcularEtapa, textoDaEtapaNoPrompt } from './etapa-da-conversa.js';
import { composeSystemPrompt, composeSystemPromptParts, renderSemEmoji } from './prompt-composer.js';
import { renderRoteiroDeConversa } from './roteiro-de-conversa.js';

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

// ── o que é «proibir emoji» ─────────────────────────────────────────────────────────────────────────────────────────
test('proíbe emoji: papel com «não use emoji» / «sem emoji», com acento e caixa à vontade', () => {
  for (const papel of ['- NÃO use emoji.', '- Sem emoji.', 'Nao quero que use emojis nas respostas', 'NUNCA mande emoji', 'Nenhum emoji, por favor', 'Tom sem emojis']) {
    assert.equal(unidadeProibeEmoji({ sourcePapel: papel, personaTone: 'friendly' }), true, papel);
  }
});

test('NÃO proíbe emoji: limite, condição ou ordem de usar', () => {
  for (const papel of [
    'Não use muitos emojis',
    'Nunca deixe de usar emoji no cumprimento',
    'Não esqueça de usar emojis 😊',
    'Não precisa usar emoji toda hora',
    'Use emoji com moderação, nunca use emoji em assunto de dor',
    'Sem emoji quando o paciente falar de dor',
    'Sem emojis a não ser que o cliente use primeiro',
    'Não use emoji demais.',
    'Não use emojis excessivos',
    'Não use emoji, exceto no cumprimento.',
    'Nunca use emoji nas mensagens de dor',
  ]) {
    assert.equal(unidadeProibeEmoji({ sourcePapel: papel, personaTone: 'friendly' }), false, papel);
  }
});

test('proíbe emoji: tom formal sem paleta; com paleta cadastrada ou outro tom, não', () => {
  assert.equal(unidadeProibeEmoji({ personaTone: 'formal', personaEmojis: [] }), true);
  assert.equal(unidadeProibeEmoji({ personaTone: 'formal', personaEmojis: ['🙏'] }), false);
  assert.equal(unidadeProibeEmoji({ personaTone: 'formal', personaEmojis: [], sourcePapel: 'Use um 🙏 ao se despedir.' }), false, 'o papel manda usar: o tom formal sozinho não prova proibição');
  assert.equal(unidadeProibeEmoji({ personaTone: 'friendly', personaEmojis: [] }), false);
  assert.equal(unidadeProibeEmoji({ personaTone: 'casual', sourcePapel: 'Use emojis com moderação.' }), false);
});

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

test('chave desligada: perfil vazio, nada muda em lugar nenhum', () => {
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade(), false), SEM_PERFIL_DE_EMOJI);
  assert.deepEqual(perfilDeEmojiDaUnidade(unidade(), true), { semEmoji: true, aberturaFixa: true });
  assert.deepEqual(perfilDeEmojiDaUnidade(AMIGAVEL, true), { semEmoji: false, aberturaFixa: false });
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

test('a unidade friendly com paleta continua com emoji (o texto passa inteiro)', () => {
  const r = semEmojiDaUnidade(SAIDA_DO_MODELO, AMIGAVEL, perfilDeEmojiDaUnidade(AMIGAVEL, true));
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

test('©, ™, dígitos e numerais em keycap (1️⃣ 2️⃣) não são emoji de enfeite: ficam', () => {
  assert.equal(tirarEmojiNaoAutorizado('Doutor Digital™ © 2026 - 10 vagas, 3x').texto, 'Doutor Digital™ © 2026 - 10 vagas, 3x');
  assert.equal(tirarEmojiNaoAutorizado('1️⃣ Opção A\n2️⃣ Opção B 😊').texto, '1️⃣ Opção A\n2️⃣ Opção B');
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

test('<primeiro_turno>: a unidade friendly com a chave ligada continua pedindo emoji', () => {
  const prompt = comChave('clinica-de-teste', () => composeSystemPrompt({ unit: AMIGAVEL, agentConfigPrompt: 'Manual.', isFirstTurn: true, telefone: null }));
  const bloco = /<primeiro_turno>[\s\S]*?<\/primeiro_turno>/.exec(prompt)?.[0] ?? '';
  assert.match(bloco, /Use 2-3 emojis da sua paleta/);
  assert.match(bloco, /\+ emoji/);
});

test('<sem_emoji>: fecha o prompt da unidade que proíbe emoji (e só dela, e só com a chave ligada)', () => {
  const entrada = { unit: unidade(), agentConfigPrompt: 'Manual.', isFirstTurn: false, telefone: null };
  const ligado = comChave('clinica-de-teste', () => composeSystemPromptParts(entrada));
  assert.match(ligado.dynamic, /<sem_emoji>[\s\S]*NÃO usa emoji[\s\S]*<\/sem_emoji>\s*$/);
  assert.doesNotMatch(composeSystemPromptParts(entrada).dynamic, /sem_emoji/, 'chave desligada: nada muda');
  assert.equal(comChave('clinica-de-teste', () => renderSemEmoji(AMIGAVEL)), '', 'unidade que usa emoji: nada muda');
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
  assert.match(lerFonte('./follow-up.ts'), /semEmojiDaUnidade\(guard\.rewritten \? guard\.text : tratado, unit\)/);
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
