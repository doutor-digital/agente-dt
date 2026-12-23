import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import {
  composeSystemPrompt,
  composeFlattenedPrompt,
  composeSystemPromptParts,
  tabelaDeEstadosDoInicio,
  TROCAS_DO_CONDUZIR_DIRETO,
  trocasDoValorEHorario,
} from './prompt-composer.js';
import { renderRajada } from './rajada.js';
import type { Fala } from './repeticao.js';
import { renderSinalDeAlerta } from './sinal-de-alerta.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { CONVERSA_PADRAO, jeitoDaConversa, nomeDepoisDoHorario, renderConversaDireta, renderValorEHorario } from './conversa-direta.js';

// Pedido da dona de Timbó (10/11/2026) e decisões do João (11/11/2026): três chaves por unidade para tirar o "rodeio".
const CHAVES = ['SEM_PERGUNTA_DE_ALERTA_SLUGS', 'NOME_NA_HORA_DE_MARCAR_SLUGS', 'CONDUZIR_DIRETO_SLUGS'] as const;

function unidade(slug: string, extra: Partial<Unit> = {}): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: slug,
    category: null,
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    sourceProdutos: 'Consulta com o especialista: R$ 250, paga no dia.',
    ...extra,
  } as unknown as Unit;
}

function comChaves<T>(valores: Partial<Record<(typeof CHAVES)[number], string>>, fn: () => T): T {
  const antes = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));
  for (const k of CHAVES) {
    if (valores[k] === undefined) delete process.env[k];
    else process.env[k] = valores[k];
  }
  try {
    return fn();
  } finally {
    for (const k of CHAVES) {
      if (antes[k] === undefined) delete process.env[k];
      else process.env[k] = antes[k];
    }
  }
}

const TODAS = {
  SEM_PERGUNTA_DE_ALERTA_SLUGS: 'doutor-hernia-timbo',
  NOME_NA_HORA_DE_MARCAR_SLUGS: 'doutor-hernia-timbo',
  CONDUZIR_DIRETO_SLUGS: 'doutor-hernia-timbo',
};

test('chaves desligadas: o bloco <conversa_direta> não existe e o prompt da rede fica igual', () => {
  assert.equal(renderConversaDireta(CONVERSA_PADRAO, { clinica: true }), '');
  const p = comChaves({}, () => composeSystemPrompt({ unit: unidade('doutor-hernia-timbo') }));
  assert.doesNotMatch(p, /<conversa_direta>/);
  assert.match(p, /faça UMA pergunta com UM sinal só/);
  assert.match(p, /APROFUNDAR O IMPACTO/);
  assert.match(p, /PREÇO NÃO SE ENTREGA DE CARA/);
  assert.match(p, /acolher e pedir o nome\. Só isso\./);
  assert.match(p, /sua PRIMEIRA mensagem deve abrir com saudação calorosa/);
});

test('chaves ligadas só em Timbó: outra unidade não muda', () => {
  comChaves(TODAS, () => {
    assert.deepEqual(jeitoDaConversa(unidade('doutor-hernia-timbo')), {
      semPerguntaDeAlerta: true,
      nomeNaHoraDeMarcar: true,
      conduzirDireto: true,
      valorEHorario: false,
      semAgenda: false,
    });
    assert.deepEqual(jeitoDaConversa(unidade('doutor-hernia-outra')), CONVERSA_PADRAO);
    const outra = composeSystemPrompt({ unit: unidade('doutor-hernia-outra') });
    assert.doesNotMatch(outra, /<conversa_direta>/);
    assert.match(outra, /faça UMA pergunta com UM sinal só/);
  });
});

test('sem-pergunta-de-alerta: some a pergunta, fica a parada quando o paciente CONTA o sinal', () => {
  const b = renderSinalDeAlerta({ category: null }, { semPerguntar: true });
  assert.doesNotMatch(b, /faça UMA pergunta com UM sinal só/);
  assert.doesNotMatch(b, /faça a pergunta de UM sinal/);
  assert.doesNotMatch(b, /fica dormente, adormecida\?/);
  assert.match(b, /VOCÊ NÃO PERGUNTA SINAL NENHUM/);
  // o que é sinal, a parada e o pronto-socorro continuam
  assert.match(b, /CONFIRMADO O SINAL, A IA PARA NA HORA/);
  assert.match(b, /pausar_ia com sinalDeAlerta: true/);
  assert.match(b, /QUANDO A FALA É CLARA/);
  assert.match(b, /você NUNCA sugere pronto-socorro/);
  // sem a opção, texto de sempre
  assert.match(renderSinalDeAlerta({ category: null }), /faça UMA pergunta com UM sinal só/);
  assert.match(renderSinalDeAlerta({ category: null }), /LINGUAGEM DO DIA A DIA/);

  // <falta_para_agendar> deixa de mandar "ANTES DE QUALQUER COISA" perguntar força/xixi
  const fatos = { nome: 'Carol', queixa: 'hérnia com fraqueza na perna' };
  assert.match(renderFaltaParaAgendar(fatos), /ANTES DE QUALQUER COISA/);
  assert.doesNotMatch(renderFaltaParaAgendar(fatos, { semPerguntaDeAlerta: true }), /ANTES DE QUALQUER COISA/);

  const p = comChaves({ SEM_PERGUNTA_DE_ALERTA_SLUGS: 'doutor-hernia-timbo' }, () =>
    composeSystemPrompt({ unit: unidade('doutor-hernia-timbo') }),
  );
  assert.match(p, /<conversa_direta>[\s\S]*SEM PERGUNTA DE SEGURANÇA/);
  assert.doesNotMatch(p, /faça UMA pergunta com UM sinal só/);
  // fora de clínica a chave não tem o que mudar
  assert.equal(
    renderConversaDireta({ ...CONVERSA_PADRAO, semPerguntaDeAlerta: true }, { clinica: false }),
    '',
  );
});

test('nome-na-hora-de-marcar: sem pedido de nome no começo; o nome vai junto do horário', () => {
  const p = comChaves({ NOME_NA_HORA_DE_MARCAR_SLUGS: 'doutor-hernia-timbo' }, () =>
    composeSystemPrompt({ unit: unidade('doutor-hernia-timbo'), isFirstTurn: true }),
  );
  assert.doesNotMatch(p, /sua PRIMEIRA mensagem deve abrir com saudação calorosa/);
  assert.doesNotMatch(p, /Pergunta natural pelo nome do paciente/);
  assert.doesNotMatch(p, /acolher e pedir o nome\. Só isso\./);
  assert.match(p, /NOME SÓ NA HORA DE MARCAR/);

  // checklist: o nome sai da frente; o pedido vai no horário
  const semNome = { queixa: 'lombar', tempo_dor: '1 ano', cidade: 'Timbó' };
  assert.match(renderFaltaParaAgendar(semNome), /Próximo passo: pergunte como pode chamá-lo/);
  const r = renderFaltaParaAgendar(semNome, { nomeNaHoraDeMarcar: true });
  assert.doesNotMatch(r, /como pode chamá-lo/);
  assert.match(r, /quando ele escolher, peça o nome completo/);
  // já escolheu o horário e ainda não tem nome: não diz "já tem tudo"
  const tudoMenosNome = { ...semNome, horario_escolhido: 'amanhã 9h' };
  assert.match(renderFaltaParaAgendar(tudoMenosNome, { nomeNaHoraDeMarcar: true }), /menos o nome/);
});

test('conduzir-direto: valor na hora, sem perguntas de impacto, sem "há quanto tempo" na lista', () => {
  const p = comChaves({ CONDUZIR_DIRETO_SLUGS: 'doutor-hernia-timbo' }, () =>
    composeSystemPrompt({ unit: unidade('doutor-hernia-timbo') }),
  );
  assert.doesNotMatch(p, /PREÇO NÃO SE ENTREGA DE CARA/);
  assert.doesNotMatch(p, /APROFUNDAR O IMPACTO/);
  assert.doesNotMatch(p, /Tem te tirado o sono/);
  assert.match(p, /PERGUNTOU O PREÇO, O VALOR VAI NA HORA/);
  assert.match(p, /é exatamente o que tratamos aqui/);
  assert.match(p, /CONDUZIR DIRETO/);
  // as proibições de sempre ficam
  assert.match(p, /VOCÊ NUNCA DIAGNOSTICA/);

  const fatos = { nome: 'Carol', queixa: 'hérnia' };
  assert.match(renderFaltaParaAgendar(fatos), /tempo de dor/);
  assert.doesNotMatch(renderFaltaParaAgendar(fatos, { conduzirDireto: true }), /tempo de dor/);
});

test('o bloco entra nos três caminhos do compositor e no prompt único escrito à mão', () => {
  comChaves(TODAS, () => {
    const u = unidade('doutor-hernia-timbo');
    assert.match(composeSystemPrompt({ unit: u }), /<conversa_direta>/);
    assert.match(composeFlattenedPrompt({ unit: u }), /<conversa_direta>/);
    const partes = composeSystemPromptParts({ unit: u });
    assert.match(JSON.stringify(partes), /<conversa_direta>/);
    const unico = composeSystemPrompt({
      unit: unidade('doutor-hernia-timbo', { singlePromptMode: true, systemPrompt: 'Pergunte sempre o nome primeiro.' }),
    });
    assert.match(unico, /Pergunte sempre o nome primeiro\.\n\n<conversa_direta>/);
  });
});

// ── Achados do review (11/11/2026) ──────────────────────────────────────────────────────────────────────────────

test('review: prompt único no caminho de produção (composeSystemPromptParts) também recebe o bloco', () => {
  comChaves(TODAS, () => {
    const u = unidade('doutor-hernia-timbo', { singlePromptMode: true, systemPrompt: 'Pergunte sempre o nome primeiro.' });
    const partes = composeSystemPromptParts({ unit: u });
    assert.match(partes.cacheable, /Pergunte sempre o nome primeiro\.\n\n<conversa_direta>/);
  });
  const semChave = comChaves({}, () =>
    composeSystemPromptParts({ unit: unidade('doutor-hernia-timbo', { singlePromptMode: true, systemPrompt: 'X.' }) }),
  );
  assert.doesNotMatch(semChave.cacheable, /<conversa_direta>/);
});

test('review: <rajada_sem_resposta> não manda perguntar sinal com a chave; perna que falhou vira o sinal', () => {
  const falas: Fala[] = [
    { papel: 'ia', texto: 'Oi! Como posso ajudar?' },
    { papel: 'paciente', texto: 'me faltou a perna ontem' },
    { papel: 'paciente', texto: 'Boa noite' },
  ];
  const rede = renderRajada(falas, { clinica: true });
  assert.match(rede, /faça a pergunta de sinais de alerta/);
  const timbo = renderRajada(falas, { clinica: true, semPerguntaDeAlerta: true });
  assert.doesNotMatch(timbo, /faça a pergunta de sinais de alerta/);
  assert.doesNotMatch(timbo, /a perna ficou fraca, sem força\?/);
  assert.match(timbo, /isso JÁ é sinal de alerta/);
});

test('review: sem a pergunta, fala do dia a dia de perna falhando conta como sinal (lado seguro)', () => {
  const b = renderSinalDeAlerta({ category: null }, { semPerguntar: true });
  assert.match(b, /"a perna\s+bambeou"[\s\S]*isso JÁ é o sinal \(a\): pare como acima/);
  assert.match(b, /"travei" de dor \(sem a perna falhar\)/);
  assert.doesNotMatch(b, /a perna ficou fraca, sem força\?"\. Se ele confirmar/);
});

test('review: primeiro turno sem nenhum pedido de nome com a chave (nem no exemplo)', () => {
  comChaves({ NOME_NA_HORA_DE_MARCAR_SLUGS: 'doutor-hernia-timbo' }, () => {
    const p = composeSystemPrompt({ unit: unidade('doutor-hernia-timbo'), isFirstTurn: true });
    const primeiro = p.slice(p.lastIndexOf('<primeiro_turno>'), p.lastIndexOf('</primeiro_turno>'));
    assert.ok(primeiro.length > 0);
    assert.doesNotMatch(primeiro, /como posso te chamar/);
    assert.doesNotMatch(primeiro, /ANTES de pedir o nome/);
    assert.match(primeiro, /o que você está sentindo\?/);
  });
  const rede = comChaves({}, () => composeSystemPrompt({ unit: unidade('doutor-hernia-timbo'), isFirstTurn: true }));
  assert.match(rede, /Antes de tudo, como posso te chamar\? 😊/);
  assert.match(rede, /reconheça com empatia ANTES de pedir o nome/);
});

test('review: conduzir-direto troca TODOS os trechos que seguram o preço (convênio, sequência, etapas)', () => {
  const rede = comChaves({}, () => composeSystemPrompt({ unit: unidade('doutor-hernia-timbo') }));
  for (const [de] of TROCAS_DO_CONDUZIR_DIRETO) assert.ok(rede.includes(de), `o texto da rede mudou, a troca não acha: ${de.slice(0, 60)}`);
  const timbo = comChaves({ CONDUZIR_DIRETO_SLUGS: 'doutor-hernia-timbo' }, () =>
    composeSystemPrompt({ unit: unidade('doutor-hernia-timbo') }),
  );
  for (const [de, para] of TROCAS_DO_CONDUZIR_DIRETO) {
    assert.ok(!timbo.includes(de), `sobrou: ${de.slice(0, 60)}`);
    assert.ok(timbo.includes(para));
  }
  assert.doesNotMatch(timbo, /NÃO emende o valor/);
  assert.doesNotMatch(timbo, /onde dói e há\s+quanto tempo/);
  assert.doesNotMatch(timbo, /Não pule etapas/);
});

test('review: tabela de estados — cada chave sozinha cobre "disse só o nome"; sem cópia da tabela da rede', () => {
  const so = (j: Partial<typeof CONVERSA_PADRAO>) => tabelaDeEstadosDoInicio({ ...CONVERSA_PADRAO, ...j });
  assert.match(so({}), /disse o nome {17}→ {2}investigar: onde dói, há quanto tempo/);
  assert.match(so({ conduzirDireto: true }), /disse o nome {17}→ {2}perguntar o que ele está sentindo/);
  assert.match(so({ conduzirDireto: true }), /acolher e pedir o nome\. Só isso\./);
  assert.doesNotMatch(so({ conduzirDireto: true, nomeNaHoraDeMarcar: true }), /disse o nome/);
  assert.match(so({ nomeNaHoraDeMarcar: true }), /disse o que sente {12}→ {2}investigar/);
  assert.match(so({ nomeNaHoraDeMarcar: true }), /valor construído/);
});

test('review: nome já pedido 2 vezes (semPedirNome) — a chave não volta a pedir junto do horário', () => {
  const semNome = { queixa: 'lombar', tempo_dor: '1 ano', cidade: 'Timbó' };
  const r = renderFaltaParaAgendar(semNome, { nomeNaHoraDeMarcar: true, semPedirNome: true });
  assert.doesNotMatch(r, /nome completo/);
  const tudo = renderFaltaParaAgendar({ ...semNome, horario_escolhido: 'amanhã 9h' }, { nomeNaHoraDeMarcar: true, semPedirNome: true });
  assert.doesNotMatch(tudo, /menos o nome/);
  assert.match(tudo, /Você já tem tudo para marcar/);
});

// ── <valor_e_horario>: a regra da Suzanne (João 21/12/2026: dor → valor + 2 horários) ─────────────

test('<valor_e_horario>: só com a chave do valor ligada e numa unidade da lista; Salto/Tatuí e outras ficam fora', () => {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = 'doutor-hernia-maraba,doutor-hernia-salto,doutor-hernia-timbo';
  try {
    assert.equal(jeitoDaConversa(unidade('doutor-hernia-maraba')).valorEHorario, true);
    // Salto (regra da Dra. Luana) e Timbó estão fora da lista: o .env sozinho não liga
    assert.equal(jeitoDaConversa(unidade('doutor-hernia-salto')).valorEHorario, false);
    assert.equal(jeitoDaConversa(unidade('doutor-hernia-timbo')).valorEHorario, false);
    const p = composeSystemPrompt({ unit: unidade('doutor-hernia-maraba') });
    assert.match(p, /<valor_e_horario>/);
    assert.match(p, /DOIS horários reais/);
    assert.match(p, /SEM PERGUNTA DE IMPACTO depois da queixa/);
    assert.doesNotMatch(p, /APROFUNDAR O IMPACTO/);
    const salto = composeSystemPrompt({ unit: unidade('doutor-hernia-salto') });
    assert.doesNotMatch(salto, /<valor_e_horario>/);
  } finally {
    if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
    else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes;
  }
});

test('<valor_e_horario>: desligado = vazio; com conduzir-direto = vazio (o valor já vai na hora, de outro jeito)', () => {
  assert.equal(renderValorEHorario(CONVERSA_PADRAO), '');
  assert.equal(renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, conduzirDireto: true }), '');
  const b = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true });
  assert.match(b, /na MESMA mensagem em que pergunta o preço/);
  assert.match(b, /consultar_horarios/);
  // a cidade, quando ainda não é conhecida, vai na MESMA mensagem dos horários e não os bloqueia
  assert.match(b, /cidade ele mora NESTA mesma mensagem/);
  assert.match(b, /a cidade não bloqueia os horários/);
  assert.match(b, /<sinal_de_alerta>/);
  assert.doesNotMatch(b, /R\$\s?\d/);
});

test('<valor_e_horario> sem agenda (gêmeas -resgate, spine_enabled falso): só o valor depois da dor, sem instrução de horário', () => {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = 'acailandia-resgate,doutor-hernia-maraba';
  try {
    const gemea = unidade('acailandia-resgate', { spineEnabled: false } as Partial<Unit>);
    const j = jeitoDaConversa(gemea);
    assert.equal(j.valorEHorario, true);
    assert.equal(j.semAgenda, true);
    const p = composeSystemPrompt({ unit: gemea });
    assert.match(p, /<valor_e_horario>/);
    assert.match(p, /NUNCA ofereça dia nem\s+horário/);
    assert.doesNotMatch(p, /DOIS horários reais/);
    assert.doesNotMatch(p, /2 horários reais/);
    assert.doesNotMatch(p, /consultar_horarios antes/);
    assert.doesNotMatch(p, /qual fica melhor/);
    assert.match(p, /sem oferecer dia nem horário/);
    assert.match(p, /valor da consulta, sem horário/);
    assert.doesNotMatch(p, /APROFUNDAR O IMPACTO/);

    // com agenda ligada, na mesma chave: a instrução de horários continua (a regra da Suzanne)
    const comAgenda = composeSystemPrompt({ unit: unidade('doutor-hernia-maraba', { spineEnabled: true } as Partial<Unit>) });
    assert.match(comAgenda, /DOIS horários reais/);
    assert.match(comAgenda, /valor da consulta \+ 2 horários reais/);

    // agenda ligada mas o canal sem a ferramenta de horários: também sem instrução de horário
    const semFerramenta = jeitoDaConversa(unidade('doutor-hernia-maraba', { spineEnabled: true } as Partial<Unit>), new Set(['pausar_ia']));
    assert.equal(semFerramenta.semAgenda, true);
    assert.doesNotMatch(renderValorEHorario(semFerramenta), /DOIS horários reais|consultar_horarios/);
    const comFerramenta = jeitoDaConversa(unidade('doutor-hernia-maraba', { spineEnabled: true } as Partial<Unit>), new Set(['consultar_horarios']));
    assert.equal(comFerramenta.semAgenda, false);
  } finally {
    if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
    else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes;
  }
});

// ── <valor_e_horario> alinhado com as regras vizinhas (acerto do sênior no #862, 22/12/2026) ─────────────

function comValorEHorario<T>(slugs: string, fn: () => T): T {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = slugs;
  _esquecerOBancoParaTeste(); // `automacaoLigada` guarda o estado: sem isto o resultado depende da ordem dos testes
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
    else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

test('<valor_e_horario>: as exceções (2ª pergunta, «só quero o valor», «não quero contar») levam o valor na 1ª frase, e «há quanto tempo» sai uma vez só', () => {
  const com = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true });
  assert.match(com, /EXCEÇÕES — 2ª pergunta do preço, ou ele pediu só o valor \("só quero o\s+valor", "não quero contar"\): valor na 1ª frase \(siga <preco_insistido>\), depois os 2 horários/);
  assert.equal((com.match(/há quanto\s+tempo/g) ?? []).length, 1, '«há quanto tempo» pedido duas vezes');
  assert.match(com, /O nome completo você pede DEPOIS que\s+ele escolher o horário/);
  const sem = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, semAgenda: true });
  assert.match(sem, /EXCEÇÕES — 2ª pergunta do preço.*\s.*valor na 1ª frase \(siga <preco_insistido>\), sem horário/);
});

test('<valor_e_horario>: fala vaga de sinal de alerta — a pergunta de UM sinal vem ANTES do valor (a não ser com `sem-pergunta-de-alerta`)', () => {
  const com = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true });
  assert.match(com, /fala for vaga \("dormência", "formigamento"\)[\s\S]*pergunta de UM sinal[\s\S]*vem ANTES do valor/);
  const semPergunta = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, semPerguntaDeAlerta: true });
  assert.doesNotMatch(semPergunta, /vem ANTES do valor/);
  assert.match(semPergunta, /esta unidade não pergunta sinal/);
  assert.match(com, /menos na 2ª pergunta do preço ou no «só quero o valor», em que o valor vai primeiro/);
  assert.match(renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, semAgenda: true }), /vem ANTES do valor/);
});

test('<valor_e_horario> × tabela de estados: com agenda o nome sai do «chegou agora»; sem agenda e sem a chave fica como era', () => {
  const so = (j: Partial<typeof CONVERSA_PADRAO>) => tabelaDeEstadosDoInicio({ ...CONVERSA_PADRAO, ...j });
  const com = so({ valorEHorario: true });
  assert.doesNotMatch(com, /acolher e pedir o nome\. Só isso\./, 'a troca não pegou (texto da rede mudou?)');
  assert.match(com, /chegou agora {17}→ {2}acolher e perguntar o que ele está sentindo \(o nome, só depois do horário\)/);
  // «disse o que sente → investigar: onde dói, há quanto tempo» SAI: a dor já leva ao valor + 2 horários (linha «contou a queixa») e a UMA pergunta da dor está em «chegou agora» (sênior, #882)
  assert.doesNotMatch(com, /disse o que sente|investigar|há quanto tempo/);
  assert.match(com, /valor da consulta \+ 2 horários reais/);
  // o funil «impacto → objetivo → construir valor → valor construído» sai da tabela (a regra já entregou o valor); sem a chave ele continua
  for (const linha of [/contou o impacto/, /objetivo claro/, /valor construído/]) {
    assert.doesNotMatch(com, linha);
    assert.doesNotMatch(so({ valorEHorario: true, semAgenda: true }), linha);
    assert.match(so({}), linha);
  }
  const semAgenda = so({ valorEHorario: true, semAgenda: true });
  assert.match(semAgenda, /acolher e pedir o nome\. Só isso\./);
  assert.match(semAgenda, /disse o nome {17}→ {2}investigar/);
  assert.match(so({}), /acolher e pedir o nome\. Só isso\./);
  // a chave do nome vence (o texto dela não muda)
  assert.match(so({ valorEHorario: true, nomeNaHoraDeMarcar: true }), /o nome, só na hora de marcar/);
});

test('<valor_e_horario>: «A SEQUÊNCIA QUE CONVERTE… só então preço» e «Não pule etapas» existem na rede e são trocados com a chave (com e sem agenda)', () => {
  const rede = composeSystemPrompt({ unit: unidade('doutor-hernia-maraba', { spineEnabled: true } as Partial<Unit>) });
  for (const semAgenda of [false, true]) {
    for (const [de] of trocasDoValorEHorario(semAgenda)) assert.ok(rede.includes(de), `o texto da rede mudou, a troca não acha: ${de.slice(0, 60)}`);
  }
  comValorEHorario('doutor-hernia-maraba,acailandia-resgate', () => {
    const com = composeSystemPrompt({ unit: unidade('doutor-hernia-maraba', { spineEnabled: true } as Partial<Unit>) });
    for (const [de, para] of trocasDoValorEHorario(false)) {
      assert.ok(!com.includes(de), `sobrou: ${de.slice(0, 60)}`);
      assert.ok(com.includes(para));
    }
    assert.doesNotMatch(com, /só então preço e logística/);
    assert.doesNotMatch(com, /o que essa dor\s+já te impediu de fazer/, 'o exemplo da objeção ainda manda a pergunta de impacto');
    assert.doesNotMatch(com, /Não pule etapas/);
    assert.match(com, /nome completo só DEPOIS que ele escolher o horário/);
    const gemea = composeSystemPrompt({ unit: unidade('acailandia-resgate', { spineEnabled: false } as Partial<Unit>) });
    for (const [de, para] of trocasDoValorEHorario(true)) {
      assert.ok(!gemea.includes(de), `sobrou na gêmea: ${de.slice(0, 60)}`);
      assert.ok(gemea.includes(para));
    }
    assert.doesNotMatch(gemea, /DOIS horários reais, na MESMA mensagem/);
  });
  // chave desligada = o prompt da rede inteiro como era
  assert.ok(rede.includes(trocasDoValorEHorario(false)[0][0]));
});

test('<falta_para_agendar> com <valor_e_horario>: o nome sai da lista e é pedido DEPOIS do horário escolhido; sem agenda e com conduzir-direto não muda', () => {
  const semNome = { queixa: 'lombar', cidade: 'Marabá' };
  const com = renderFaltaParaAgendar(semNome, { valorEHorario: true });
  assert.doesNotMatch(com, /falta, nesta ordem:[^\n]*nome/);
  assert.match(com, /ofereça DOIS horários reais; quando ele escolher, peça o nome completo para deixar reservado/);
  assert.doesNotMatch(com, /2 ou 3 horários/);
  assert.match(renderFaltaParaAgendar({ ...semNome, horario_escolhido: 'amanhã 9h' }, { valorEHorario: true }), /menos o nome: feche o horário e peça o nome completo/);
  // nome já pedido 2 vezes: não volta a pedir
  assert.doesNotMatch(renderFaltaParaAgendar(semNome, { valorEHorario: true, semPedirNome: true }), /nome completo/);
  // sem agenda (a equipe marca): o nome continua na lista, como era
  assert.match(renderFaltaParaAgendar(semNome, { valorEHorario: true, semAgenda: true }), /falta, nesta ordem: nome/);
  // sem a chave: igual a antes
  assert.match(renderFaltaParaAgendar(semNome, {}), /falta, nesta ordem: nome/);
  assert.match(renderFaltaParaAgendar({ nome: 'Ana', queixa: 'lombar', tempo_dor: '1 ano', cidade: 'Marabá' }, {}), /2 ou 3 horários/);
});

test('<valor_e_horario> com agenda: <coleta_nome> e <primeiro_turno> também não pedem o nome antes do valor (nenhum bloco manda o contrário); sem agenda e sem a chave ficam como eram', () => {
  const maraba = (extra: Partial<Unit> = {}): Unit => unidade('doutor-hernia-maraba', { spineEnabled: true, ...extra } as Partial<Unit>);
  const sem = composeSystemPrompt({ unit: maraba(), isFirstTurn: true });
  assert.match(sem, /<coleta_nome>/);
  assert.match(sem, /Antes de tudo, como posso te chamar\? 😊/);
  comValorEHorario('doutor-hernia-maraba,acailandia-resgate', () => {
    assert.equal(nomeDepoisDoHorario(jeitoDaConversa(maraba())), true);
    const com = composeSystemPrompt({ unit: maraba(), isFirstTurn: true });
    assert.doesNotMatch(com, /<coleta_nome>/);
    assert.doesNotMatch(com, /Antes de tudo, como posso te chamar/);
    assert.doesNotMatch(com, /ANTES de pedir o nome/);
    assert.match(com, /NÃO pergunte o nome \(só na hora de marcar\)/);
    assert.match(com, /o nome, só depois do horário/);
    assert.match(com, /O nome completo você pede DEPOIS que\s+ele escolher o horário/);
    // gêmea sem agenda: a equipe marca, o nome segue como era
    const gemea = unidade('acailandia-resgate', { spineEnabled: false } as Partial<Unit>);
    assert.equal(nomeDepoisDoHorario(jeitoDaConversa(gemea)), false);
    assert.match(composeSystemPrompt({ unit: gemea, isFirstTurn: true }), /<coleta_nome>/);
    // canal sem a ferramenta de horários (CRM sem agenda): também como era
    assert.equal(nomeDepoisDoHorario(jeitoDaConversa(maraba(), new Set(['pausar_ia']))), false);
  });
});
