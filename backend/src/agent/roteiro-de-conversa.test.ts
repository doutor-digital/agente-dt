/**
 * Chave `roteiro-conversao` (04/12/2026): a ordem e o tamanho da conversa, sem nenhum fato novo.
 * O que estes testes seguram: (1) desligada, o prompt é o de sempre, letra por letra; (2) ligada, a ÚNICA diferença é o bloco;
 * (3) o bloco não carrega valor, hora nem endereço, e os fatos do prompt (todo «R$ …») ficam idênticos; (4) Caxias e Petrópolis nunca.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPrompt, composeFlattenedPrompt } from './prompt-composer.js';
import {
  ID_ROTEIRO_CONVERSAO,
  renderRoteiroDeConversa,
  roteiroDeConversaDaUnidade,
  roteiroDeConversaLigado,
} from './roteiro-de-conversa.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

const CHAVE = 'ROTEIRO_CONVERSAO_SLUGS';

function unidade(slug: string, extra: Partial<Unit> = {}): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: slug,
    category: null,
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.',
    ...extra,
  } as unknown as Unit;
}

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env[CHAVE];
  if (valor === undefined) delete process.env[CHAVE];
  else process.env[CHAVE] = valor;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = antes;
    _esquecerOBancoParaTeste();
  }
}

const reais = (t: string) => (t.match(/R\$\s?\d[\d.,]*/g) ?? []).sort();

test('desligada (o padrão): nenhum bloco, e o prompt é o mesmo de uma unidade que a chave nem conhece', () => {
  const u = unidade('doutor-hernia-taubate');
  const p = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  assert.doesNotMatch(p, /<roteiro_de_conversa>/);
  assert.equal(roteiroDeConversaLigado('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), false);
  assert.equal(roteiroDeConversaDaUnidade(u, {} as NodeJS.ProcessEnv), '');
});

test('ligada: a ÚNICA diferença no prompt é o bloco do roteiro (tirando ele, sobra o prompt de antes, byte a byte)', () => {
  const u = unidade('doutor-hernia-taubate');
  const antes = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  const depois = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  assert.match(depois, /<roteiro_de_conversa>/);
  const bloco = renderRoteiroDeConversa();
  assert.ok(depois.includes(`\n\n${bloco}`), 'o bloco entra inteiro, separado por linha em branco');
  assert.equal(depois.replace(`\n\n${bloco}`, ''), antes);
});

test('ligada: vale também no prompt achatado (Chatwoot/playground) e no prompt único escrito à mão', () => {
  const u = unidade('doutor-hernia-taubate');
  assert.match(comChave('doutor-hernia-taubate', () => composeFlattenedPrompt({ unit: u })), /<roteiro_de_conversa>/);
  const unico = unidade('doutor-hernia-taubate', { singlePromptMode: true, systemPrompt: 'PROMPT ÚNICO DA UNIDADE. Consulta R$ 350.' } as Partial<Unit>);
  const p = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: unico }));
  assert.match(p, /<roteiro_de_conversa>/);
  assert.ok(p.indexOf('PROMPT ÚNICO DA UNIDADE') < p.indexOf('<roteiro_de_conversa>'), 'depois do prompt da unidade, para valer mais');
});

test('INFORMAÇÃO INTACTA: o bloco não traz valor, hora, endereço nem link; todo «R$» do prompt é o mesmo com e sem a chave', () => {
  const bloco = renderRoteiroDeConversa();
  assert.doesNotMatch(bloco, /R\$/);
  assert.doesNotMatch(bloco, /\d{1,2}\s*[:h]\s*\d{2}/, 'nenhuma hora escrita');
  assert.doesNotMatch(bloco, /\b\d{1,2}\/\d{1,2}\b/, 'nenhuma data escrita');
  assert.doesNotMatch(bloco, /https?:|www\.|@|\bCEP\b|\bRua\b|\bAv\./i);
  assert.doesNotMatch(bloco, /\d{4,}/, 'nenhum número longo (telefone, CEP, chave)');
  // os únicos números do bloco são os passos da lista, «3 linhas» e «três mensagens»
  const numeros = (bloco.match(/\d+/g) ?? []).filter((n) => !['1', '2', '3', '4', '5', '6', '7'].includes(n));
  assert.deepEqual(numeros, []);
  for (const m of ['{valor da unidade}', '{horário 1}', '{horário 2}', '{endereço da unidade}', '{nome da IA}', '{clínica}']) assert.ok(bloco.includes(m), `marcador ${m}`);

  const u = unidade('doutor-hernia-taubate');
  const antes = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  const depois = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  assert.ok(reais(antes).length > 0, 'o prompt de teste tem valores');
  assert.deepEqual(reais(depois), reais(antes), 'os valores em reais do prompt não mudam');
});

test('o bloco diz que fato (valor, sinal, convênio, endereço, profissional, regra clínica) NÃO muda e que a segurança segue inteira', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /NÃO vale sobre FATO/);
  assert.match(b, /valor da consulta, o sinal e a forma de pagar, o convênio, o endereço, o horário de funcionamento, o profissional, as regras clínicas e a <sinal_de_alerta>/);
  assert.match(b, /Nunca invente, arredonde, dê desconto/);
  assert.match(b, /As perguntas que a unidade EXIGE antes de marcar \(cidade, convênio, <falta_para_agendar>, segurança clínica\) continuam/);
  assert.match(b, /menos que <conversa_direta>/);
  assert.match(b, /Não diga que deixou nada reservado/);
  assert.doesNotMatch(b, /diagnostic|cura\b|garant/i, 'nada de promessa clínica no roteiro');
});

test('o roteiro tem os sete passos, na ordem, e a regra «valor e horário nunca separados»', () => {
  const b = renderRoteiroDeConversa();
  const ordem = ['1. ABERTURA', '2. DOR', '3. VALOR E HORÁRIOS JUNTOS', '4. HORÁRIOS', '5. OBJEÇÕES', '6. FECHAMENTO', '7. RETOMADA'].map((s) => b.indexOf(s));
  assert.ok(ordem.every((i) => i >= 0), 'todos os passos existem');
  assert.deepEqual([...ordem].sort((a, c) => a - c), ordem, 'na ordem');
  assert.match(b, /O valor nunca vai sozinho e o horário nunca vai sem o valor/);
  assert.match(b, /nunca "manhã ou tarde\?"/);
  assert.match(b, /o valor da consulta é a PRIMEIRA frase da resposta/);
});

test('ligada junto de <conversa_direta>: o roteiro vem ANTES (o que está por último pesa mais) e o próprio texto manda a conversa direta valer mais', () => {
  const u = unidade('doutor-hernia-timbo');
  const antes = process.env.CONDUZIR_DIRETO_SLUGS;
  process.env.CONDUZIR_DIRETO_SLUGS = 'doutor-hernia-timbo';
  try {
    const p = comChave('doutor-hernia-timbo', () => composeSystemPrompt({ unit: u }));
    assert.ok(p.includes('\n<conversa_direta>\n'), 'a conversa direta está no prompt');
    assert.ok(p.indexOf('\n<conversa_direta>\n') > p.indexOf('</roteiro_de_conversa>'), 'e vem depois do roteiro');
  } finally {
    if (antes === undefined) delete process.env.CONDUZIR_DIRETO_SLUGS;
    else process.env.CONDUZIR_DIRETO_SLUGS = antes;
  }
});

test('unidade SEM agenda integrada não recebe: o roteiro manda oferecer horário e a regra de sem-agenda manda NÃO oferecer', () => {
  const semAgenda = unidade('doutor-hernia-taubate', { spineEnabled: false } as Partial<Unit>);
  comChave('doutor-hernia-taubate', () => {
    assert.equal(roteiroDeConversaDaUnidade(semAgenda), '');
    assert.doesNotMatch(composeSystemPrompt({ unit: semAgenda }), /<roteiro_de_conversa>/);
    assert.match(roteiroDeConversaDaUnidade(unidade('doutor-hernia-taubate', { spineEnabled: true } as Partial<Unit>)), /<roteiro_de_conversa>/);
  });
});

test('as perguntas obrigatórias da unidade e a de sinal de alerta vêm ANTES do valor + horários; marcador {…} nunca vai ao paciente', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /\(cidade, convênio, <falta_para_agendar>, segurança clínica\) continuam e vêm ANTES do passo 3/);
  assert.match(b, /A pergunta de sinal de alerta da unidade, quando ela existe, continua e vem antes dos horários/);
  assert.match(b, /Chave \{entre chaves\} NUNCA aparece na mensagem ao paciente \(nem com o nome dele dentro\)/);
  assert.doesNotMatch(b, /\{nome\}|\{tempo\}|\{onde\}/, 'sem marcador de dado do paciente: o modelo copiava «{Fulano}»');
  assert.match(b, /mais que o «só consulte a agenda quando ele pedir» e o «não solte o valor antes da queixa»/, 'vence essas duas linhas, só nas etapas acolher, qualificar e oferecer');
  assert.match(b, /chama consultar_horarios por iniciativa sua/);
  assert.match(b, /confirmação do agendamento e os modelos de mensagem fixos da unidade ficam como a unidade os escreveu/);
});

test('só a unidade ligada recebe; outra unidade e unidade que não é clínica ficam como estavam', () => {
  comChave('doutor-hernia-taubate', () => {
    assert.equal(roteiroDeConversaLigado('doutor-hernia-taubate'), true);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-araguaina'), false);
    assert.doesNotMatch(composeSystemPrompt({ unit: unidade('doutor-hernia-araguaina') }), /<roteiro_de_conversa>/);
  });
  comChave('magalhaes-advocacia', () => {
    assert.equal(roteiroDeConversaDaUnidade(unidade('magalhaes-advocacia', { category: 'juridico' } as Partial<Unit>)), '');
  });
});

test('Caxias e Petrópolis NUNCA: nem com «*», nem com linha gravada na tela', () => {
  try {
    for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
      assert.equal(roteiroDeConversaLigado(slug, { [CHAVE]: '*' } as NodeJS.ProcessEnv), false, `${slug} com *`);
      _semearParaTeste([{ slug, automacao: ID_ROTEIRO_CONVERSAO, estado: 'ligado' }]);
      assert.equal(roteiroDeConversaLigado(slug, { [CHAVE]: '*' } as NodeJS.ProcessEnv), false, `${slug} com linha gravada`);
      assert.doesNotMatch(composeSystemPrompt({ unit: unidade(slug) }), /<roteiro_de_conversa>/);
    }
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('liga pela tela (linha gravada) sem variável de ambiente, e desliga pela tela mesmo com a variável', () => {
  try {
    _semearParaTeste([{ slug: 'doutor-hernia-boa-vista', automacao: ID_ROTEIRO_CONVERSAO, estado: 'ligado' }]);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-boa-vista', {} as NodeJS.ProcessEnv), true);
    _semearParaTeste([{ slug: 'doutor-hernia-boa-vista', automacao: ID_ROTEIRO_CONVERSAO, estado: 'desligado' }]);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-boa-vista', { [CHAVE]: '*' } as NodeJS.ProcessEnv), false);
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('o roteiro só vale para quem ainda não tem consulta: em agendado, pagar, paciente e pós-consulta mandam a etapa e as regras dela', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /Vale para quem AINDA NÃO tem consulta marcada nem é paciente \(etapas acolher, qualificar e oferecer\)/);
  assert.match(b, /Em agendado, pagar, paciente e pós-consulta \(ou se ele já tem consulta marcada\), o roteiro NÃO vale/);
  assert.match(b, /Depois de agendar_consulta dar certo, nunca "a secretária vai confirmar"/);
  assert.match(b, /Se a agenda estiver pausada ou desconectada, ou se a etapa mandar a equipe conferir \(comprovante\)/);
  assert.match(b, /Se ainda falta uma pergunta exigida \(cidade, convênio, sinal de alerta\), o valor vai em UMA frase/);
  assert.match(b, /o valor sai COMPLETO \(sinal, antecipado, abatimento\)/);
  assert.match(b, /\(salvo <conversa_direta> mandar não perguntar\)/);
});

test('catálogo: nasce desligada, sem modo seco, recusa Caxias e Petrópolis e o catálogo segue sem problema', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_ROTEIRO_CONVERSAO);
  assert.ok(a);
  assert.equal(a.chave, CHAVE);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, false);
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});
