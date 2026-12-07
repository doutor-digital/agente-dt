/**
 * Taubaté, 04/12/2026 (trace cmx8qt27n107bld0126c19b5o): áudio em português, transcrição «Pardon, me pasadina.», Sofia respondeu em espanhol por voz.
 * Áudio nunca muda o idioma; TEXTO digitado em outro idioma continua mudando (feature de 03/12).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import type { Unit } from '@prisma/client';

import { AVISO_IDIOMA_DO_AUDIO, avisoDeIdiomaDoTurno, marcarFalaTranscritaDoTurno } from './idioma-do-audio.js';
import { oQueEleEscreveu } from './midia-nao-lida.js';
import { composeFollowUpSystemPrompt, composeSystemPromptEmPartes } from './prompt-composer.js';

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', category: 'saude', systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR',
    personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5],
    businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem', sourceProdutos: null, llmProvider: 'anthropic', anthropicApiKey: 'x', ...over,
  } as unknown as Unit;
}

test('prompt estável pt-BR: áudio nunca muda o idioma (transcrição em outra língua é erro) e só TEXTO digitado muda — sem perder a regra de 03/12', () => {
  const { estavel } = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.' });
  const t = estavel.replace(/\s+/g, ' ');
  assert.match(t, /ÁUDIO nunca muda o idioma/);
  assert.match(t, /ERRO DA TRANSCRIÇÃO, não idioma do paciente — siga em português/);
  assert.match(t, /peça em português, em uma frase, que ele repita ou escreva/);
  assert.match(t, /Só TEXTO digitado em outro idioma muda o idioma\./);
  // a feature de 03/12 segue de pé: mensagem de verdade em espanhol/inglês → resposta nesse idioma, em todas as falas
  assert.match(t, /Se o paciente escrever uma MENSAGEM de verdade em OUTRO idioma \(espanhol, inglês…\), responda NESSE idioma em TODAS as falas/);
  assert.match(t, /Valores, endereço e nomes da clínica continuam os mesmos/);
});

test('o prefixo estável não depende da fala: áudio com lixo latino e texto em espanhol geram o MESMO prefixo (cache preservado)', () => {
  const a = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: '[áudio do cliente]: Pardon, me pasadina.' });
  const b = composeSystemPromptEmPartes({ unit: unidade(), agentConfigPrompt: 'Manual.', userMessage: 'Hola, tengo dolor de espalda' });
  assert.equal(a.estavel, b.estavel);
});

test('follow-up (saída) e unidades em outro idioma não ganham a frase do áudio', () => {
  assert.ok(!composeFollowUpSystemPrompt(unidade()).includes('ÁUDIO nunca muda'));
  for (const lang of ['en-US', 'es-ES', 'fr-FR']) {
    const t = composeSystemPromptEmPartes({ unit: unidade({ personaLanguage: lang } as Partial<Unit>), agentConfigPrompt: 'Manual.' }).estavel;
    assert.ok(!t.includes('ÁUDIO nunca muda'), lang);
  }
});

test('áudio transcrito como lixo latino («Pardon, me pasadina.»): o turno marcado leva o aviso de idioma', () => {
  marcarFalaTranscritaDoTurno('trace-taubate');
  const aviso = avisoDeIdiomaDoTurno('trace-taubate', 'pt-BR');
  assert.equal(aviso, AVISO_IDIOMA_DO_AUDIO);
  assert.match(aviso, /áudio NUNCA muda o idioma da resposta/);
  assert.match(aviso, /Responda em português do Brasil/);
  assert.match(aviso, /peça em português/);
  assert.match(aviso, /siga o idioma da última mensagem digitada/);
  for (const lang of [null, '', 'pt']) assert.equal(avisoDeIdiomaDoTurno('trace-taubate', lang), AVISO_IDIOMA_DO_AUDIO, `idioma «${lang}» cai na linha pt-BR do prompt, como lá`);
});

test('TEXTO digitado em espanhol de verdade (turno sem fala transcrita): nenhum aviso — a Sofia continua respondendo em espanhol', () => {
  assert.equal(avisoDeIdiomaDoTurno('trace-texto-es', 'pt-BR'), '');
  assert.equal(avisoDeIdiomaDoTurno(null, 'pt-BR'), '');
  assert.equal(avisoDeIdiomaDoTurno(undefined, 'pt-BR'), '');
});

test('o aviso é por turno: outro traceId não o herda, ele expira em 10 min e ler não consome (o nó do modelo roda a cada volta das ferramentas)', () => {
  const t0 = 1_000_000;
  marcarFalaTranscritaDoTurno('trace-a', t0);
  assert.equal(avisoDeIdiomaDoTurno('trace-b', 'pt-BR', t0), '');
  assert.equal(avisoDeIdiomaDoTurno('trace-a', 'pt-BR', t0 + 9 * 60_000), AVISO_IDIOMA_DO_AUDIO);
  assert.equal(avisoDeIdiomaDoTurno('trace-a', 'pt-BR', t0), AVISO_IDIOMA_DO_AUDIO);
  assert.equal(avisoDeIdiomaDoTurno('trace-a', 'pt-BR', t0 + 11 * 60_000), '');
});

test('unidade configurada em outro idioma não recebe o aviso (ele mandaria responder em português)', () => {
  marcarFalaTranscritaDoTurno('trace-en');
  for (const lang of ['en-US', 'es-ES', 'fr-FR']) assert.equal(avisoDeIdiomaDoTurno('trace-en', lang), '', lang);
});

test('fiação: o webhook marca o turno só com fala transcrita de verdade, a fala do paciente segue intacta, e o grafo põe o aviso no bloco DINÂMICO', () => {
  const web = readFileSync(new URL('../controllers/webhook.controller.ts', import.meta.url), 'utf8');
  assert.match(web, /if \(t\.text\?\.trim\(\)\) algumAudioTranscrito = true;/);
  assert.match(web, /const digitouNoTurno = oQueEleEscreveu\(humanMessage\)\.length > 0;/);
  assert.match(web, /if \(!digitouNoTurno && \(algumAudioTranscrito \|\| \(conversaLida\.transcritos\?\.size \?\? 0\) > 0\)\) marcarFalaTranscritaDoTurno\(traceId\);/);
  assert.match(web, /const entradaDoModelo = \[blocoOficial, anexosDaRotaOficial\.texto, mensagemParaIa, marcaDeAudioLite\]\.filter\(Boolean\)\.join/);
  const grafo = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(grafo, /avisoDeIdiomaDoTurno\(state\.traceId \|\| recorder\.traceId, unit\.personaLanguage\)/);
  assert.match(grafo, /\[dynamic, avisoDeIdioma\]\.filter\(Boolean\)\.join/);
  assert.match(grafo, /\$\{dynamicPrompt\}\\n\\n\$\{avisoDeIdioma\}/);
});

test('o que conta como «digitou neste turno»: aviso de mídia do Lite e turno vazio não; espanhol/inglês digitado (mesmo junto de áudio antigo) sim', () => {
  assert.equal(oQueEleEscreveu('').length, 0);
  assert.equal(oQueEleEscreveu("Você recebeu uma mensagem de mídia (ID: 3EB0A1)").length, 0);
  assert.ok(oQueEleEscreveu('Hola, quiero agendar una consulta').length > 0);
  assert.ok(oQueEleEscreveu('Hello! Can I get more info on this?').length > 0);
});
