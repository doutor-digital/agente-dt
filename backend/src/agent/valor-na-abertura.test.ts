import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { composeSystemPrompt, composeSystemPromptParts } from './prompt-composer.js';

_esquecerOBancoParaTeste();

// Bateria de 28 e 31/12: dor + preço na 1ª mensagem, o <primeiro_turno> mandava só acolher e perguntar da dor.
const unidade = (slug: string, extra: Partial<Unit> = {}): Unit =>
  ({
    id: `u-${slug}`,
    slug,
    name: slug,
    category: 'saude',
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia ou R$ 250 antecipado.',
    ...extra,
  }) as unknown as Unit;

const MARCA = /ele PERGUNTOU o valor da consulta\. Se nesta mensagem ele também contou/;

function comChave<T>(slugs: string | undefined, fn: () => T): T {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  if (slugs === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = slugs;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
    else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes;
  }
}

const primeiro = (slug: string, fala: string, extra: Partial<Unit> = {}): string =>
  composeSystemPrompt({ unit: unidade(slug, extra), isFirstTurn: true, userMessage: fala });

// falas inventadas, no formato dos quatro casos da bateria
const DOR_E_PRECO = [
  'oi tenho dor no ciatico que desce pra perna direita, quanto custa a consulta?',
  'Bom dia! Tenho bico de papagaio na coluna e dói muito. Quanto é a avaliação?',
  'boa tarde, dor na cervical com formigamento no braço, qual o preço da consulta?',
  'oi, travei a coluna semana passada e ainda dói, quanto custa pra passar aí?',
  'Qual o valor da consulta? Estou com muita dor na lombar',
];

test('1ª mensagem com dor e preço: o <primeiro_turno> manda seguir o <valor_e_horario> (nos dois compositores)', () => {
  comChave('doutor-hernia-maraba', () => {
    for (const fala of DOR_E_PRECO) {
      assert.match(primeiro('doutor-hernia-maraba', fala), MARCA, fala);
      const partes = composeSystemPromptParts({ unit: unidade('doutor-hernia-maraba'), isFirstTurn: true, userMessage: fala });
      assert.match(partes.dynamic, MARCA, fala);
    }
  });
});

test('rajada de duas mensagens antes da 1ª resposta: vale o conjunto, não só a última', () => {
  comChave('doutor-hernia-maraba', () => {
    const p = composeSystemPrompt({
      unit: unidade('doutor-hernia-maraba'),
      isFirstTurn: true,
      userMessage: 'quanto é a consulta?',
      historico: [
        { papel: 'paciente', texto: 'tenho dor na lombar faz um mês' },
        { papel: 'paciente', texto: 'quanto é a consulta?' },
      ],
    });
    assert.match(p, MARCA);
  });
});

test('só dor, só preço, pergunta sobre atender a doença, ou fora do 1º turno: prompt byte a byte igual ao sem fala', () => {
  comChave('doutor-hernia-maraba', () => {
    const unit = unidade('doutor-hernia-maraba');
    const agora = new Date('2026-12-31T15:00:00Z');
    const base = composeSystemPrompt({ unit, isFirstTurn: true, agora });
    for (const fala of ['oi, tenho dor na lombar faz 6 meses', 'bom dia, quanto custa a consulta?', 'vocês atendem hérnia de disco? qual o valor?']) {
      assert.equal(composeSystemPrompt({ unit, isFirstTurn: true, userMessage: fala, agora }), base, fala);
    }
    assert.doesNotMatch(composeSystemPrompt({ unit, isFirstTurn: false, userMessage: DOR_E_PRECO[0], agora }), MARCA);
  });
});

test('só onde a regra do valor vale: chave desligada, Salto e Tatuí ficam sem a linha', () => {
  comChave(undefined, () => assert.doesNotMatch(primeiro('doutor-hernia-maraba', DOR_E_PRECO[0]), MARCA));
  comChave('doutor-hernia-salto,doutor-hernia-tatui', () => {
    for (const slug of ['doutor-hernia-salto', 'doutor-hernia-tatui']) assert.doesNotMatch(primeiro(slug, DOR_E_PRECO[0]), MARCA);
  });
});
