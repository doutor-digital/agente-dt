import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPromptParts } from './prompt-composer.js';
import { avisoDeExplicarConsulta, conversaJaExplicouAConsulta, explicarConsultaLigado, pacienteAceitouHorario, textoDaConsultaDaUnidade } from './explicar-consulta.js';
import type { Fala } from './repeticao.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

// Fixtures inventadas (nenhuma conversa real).
const SLUG = 'doutor-hernia-teste';
const AGORA_LOCAL = '2026-11-02T14:22';
const AGORA = new Date('2026-11-02T17:22:00Z');
const FICHA = `A CONSULTA presencial: R$ 250 antecipado ou R$ 350 no dia.

COMO É A CONSULTA: quando o paciente perguntar como é a consulta, o que é feito nela ou para que serve, responda com este texto:
"No primeiro encontro o fisioterapeuta ouve a história da sua dor com calma.
Depois faz testes de movimento e de força na coluna.
Ao final, mostra o que encontrou e o caminho de cuidado que ele recomenda para você.
Você sai sabendo o que fazer em seguida."

FORMAS DE PAGAMENTO: Pix, cartão de débito ou crédito.`;

const OFERTA = 'Tenho quarta-feira, 04/11, às 09h ou às 10h com a fisioterapeuta. Qual fica melhor pra você? 😊';
const conversa = (...falas: Array<['p' | 'i', string]>): Fala[] => falas.map(([q, texto]) => ({ papel: q === 'p' ? 'paciente' : 'ia', texto }));

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: `u-${SLUG}`,
    slug: SLUG,
    name: SLUG,
    category: 'saude',
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    systemPrompt: null,
    sourceProdutos: FICHA,
    sourcePapel: null,
    sourceNegocio: null,
    ...over,
  } as unknown as Unit;
}

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS;
  if (valor === undefined) delete process.env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS;
  else process.env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS = valor;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS;
    else process.env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

test('a chave existe no catálogo e nasce DESLIGADA', () => {
  const a = AUTOMACOES.find((x) => x.id === 'explicar-consulta-ao-marcar');
  assert.ok(a);
  assert.equal(a.chave, 'EXPLICAR_CONSULTA_AO_MARCAR_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
  comChave(undefined, () => assert.equal(explicarConsultaLigado(SLUG), false));
  comChave(SLUG, () => assert.equal(explicarConsultaLigado(SLUG), true));
});

const EXPLICACAO = 'No primeiro encontro o fisioterapeuta ouve a história da sua dor com calma, depois faz testes de movimento e de força na coluna e, ao final, mostra o que encontrou e o caminho de cuidado que ele recomenda para você.';

test('o texto «COMO É A CONSULTA» sai da ficha sem a instrução, sem as aspas e sem o rótulo seguinte', () => {
  const t = textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!;
  assert.match(t, /^No primeiro encontro o fisioterapeuta/);
  assert.match(t, /Você sai sabendo o que fazer em seguida\.$/);
  assert.doesNotMatch(t, /quando o paciente perguntar|FORMAS DE PAGAMENTO|"/);
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: 'Consulta: R$ 250.' }), null);
  assert.equal(textoDaConsultaDaUnidade({}), null);
  // texto na mesma linha do rótulo
  assert.match(textoDaConsultaDaUnidade({ systemPrompt: 'COMO É A CONSULTA: uma avaliação completa onde o profissional examina a coluna e explica o caminho de tratamento.\nOUTRA COISA: x' })!, /^uma avaliação completa/);
  // curto demais não explica nada
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA: avaliação.' }), null);
});

test('a conversa já explicou? Só a explicação de verdade conta (por proporção do texto da unidade): promessa vaga e pergunta que reusa 3 palavras NÃO', () => {
  const texto = textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!;
  const vaga = conversa(['i', 'Na consulta, o especialista vai entender exatamente de onde vem essa dor e te mostrar o melhor caminho pra tratar a causa.']);
  assert.equal(conversaJaExplicouAConsulta(vaga, texto), false);
  // uma pergunta que divide poucas palavras com o texto da unidade («a história da sua dor») não é a explicação
  assert.equal(conversaJaExplicouAConsulta(conversa(['i', 'Me conta a história da sua dor: começou quando?']), texto), false);
  assert.equal(conversaJaExplicouAConsulta(conversa(['i', 'Entendi! Desde quando a dor começou e o que você já fez para cuidar dela?']), 'Na consulta o fisioterapeuta vai conversar com você para entender desde quando a dor começou, fazer os testes e explicar o tratamento.'), false);
  assert.equal(conversaJaExplicouAConsulta(conversa(['i', EXPLICACAO]), texto), true);
  // fala do PACIENTE com as mesmas palavras não conta: quem explica é a Sofia
  assert.equal(conversaJaExplicouAConsulta(conversa(['p', EXPLICACAO]), texto), false);
  assert.equal(conversaJaExplicouAConsulta([], texto), false);
});

test('aceite de horário ESTRITO: só palavras de aceite, logo depois de uma oferta que perguntou do horário', () => {
  const aceita = (...f: Array<['p' | 'i', string]>) => pacienteAceitouHorario(conversa(...f), AGORA_LOCAL);
  assert.equal(aceita(['i', OFERTA], ['p', 'Pode ser as 9']), true);
  assert.equal(aceita(['i', OFERTA], ['p', '9h']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'Fechado']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'ok obrigado']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'Quero'], ['p', 'o das 10']), true, 'duas mensagens seguidas contam como a fala do turno');
  assert.equal(aceita(['i', OFERTA], ['p', 'Teria para semana que vem?']), false, 'pergunta não é aceite');
  assert.equal(aceita(['i', OFERTA], ['p', 'Prefiro outro dia']), false, 'recusa');
  assert.equal(aceita(['i', OFERTA], ['p', 'Não consigo nesses']), false);
  // os casos negativos do sênior
  assert.equal(aceita(['i', OFERTA], ['p', 'ok vou ver com meu marido']), false, 'adiou');
  assert.equal(aceita(['i', OFERTA], ['p', 'certo, obrigado']), false, 'agradecimento não escolhe horário');
  assert.equal(aceita(['i', OFERTA], ['p', 'pode ser as 15h']), false, 'hora que ninguém ofereceu é outra proposta');
  assert.equal(aceita(['i', 'Tenho quarta-feira, 04/11, às 09h ou às 10h. Você tem convênio?'], ['p', 'sim']), false, '«sim» a OUTRA pergunta');
  assert.equal(aceita(['i', 'Sua consulta está confirmada para quarta-feira, 04/11, às 09h, na unidade.'], ['p', 'ok obrigado']), false, 'já era a confirmação, não oferta');
  assert.equal(aceita(['i', 'Quer que eu veja os horários disponíveis pra você?'], ['p', 'Sim']), false, 'a Sofia ainda não ofereceu horário');
  assert.equal(aceita(['p', 'Pode ser as 9']), false, 'nada foi oferecido');
  assert.equal(aceita(['i', OFERTA]), false, 'sem fala do paciente');
  assert.equal(aceita(['i', OFERTA], ['p', 'Pode ser as 9, mas antes me explica o que acontece na consulta e quanto tempo dura, porque eu nunca fui a uma clínica assim e queria saber tudo antes']), false, 'fala longa não é aceite seco');
});

test('o aviso: respondeu ao horário + unidade tem o texto + conversa não explicou → traz o texto da unidade, sem afirmar que ele aceitou; qualquer outra combinação → vazio', () => {
  const u = unidade();
  const aceitou = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const aviso = avisoDeExplicarConsulta(u, aceitou, AGORA_LOCAL);
  assert.match(aviso, /> No primeiro encontro o fisioterapeuta ouve a história da sua dor com calma\./);
  assert.match(aviso, /> Depois faz testes de movimento e de força na coluna\./);
  assert.match(aviso, /1 ou 2 frases curtas/);
  assert.match(aviso, /não faça uma segunda mensagem/);
  assert.doesNotMatch(aviso, /ACEITOU|acabou de ACEITAR/, 'o código não afirma que ele aceitou');
  assert.match(aviso, /INCLUA a explicação da consulta/);
  assert.match(aviso, /Única exceção: se[^.]*NÃO escolheu o horário[^.]*ignore este aviso/);
  // já explicou
  const jaExplicou = conversa(['i', EXPLICACAO], ['p', 'Ok'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  assert.equal(avisoDeExplicarConsulta(u, jaExplicou, AGORA_LOCAL), '');
  // unidade sem o texto
  assert.equal(avisoDeExplicarConsulta(unidade({ sourceProdutos: 'Consulta: R$ 250.' }), aceitou, AGORA_LOCAL), '');
  // não aceitou
  assert.equal(avisoDeExplicarConsulta(u, conversa(['i', OFERTA], ['p', 'Quanto custa?']), AGORA_LOCAL), '');
  assert.equal(avisoDeExplicarConsulta(u, conversa(['i', OFERTA], ['p', 'ok vou ver com meu marido']), AGORA_LOCAL), '');
  assert.equal(avisoDeExplicarConsulta(u, undefined, AGORA_LOCAL), '');
});

test('no prompt do turno: chave LIGADA traz <explicar_consulta> no aceite; DESLIGADA, o prompt é o de antes', () => {
  const historico = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const monta = (chave: string | undefined) =>
    comChave(chave, () => composeSystemPromptParts({ unit: unidade(), historico, userMessage: 'Pode ser as 9', agora: AGORA }).dynamic);
  const ligada = monta(SLUG);
  assert.match(ligada, /<explicar_consulta>/);
  assert.match(ligada, /No primeiro encontro o fisioterapeuta ouve a história da sua dor/);
  assert.doesNotMatch(monta(undefined), /explicar_consulta/);
  // outro turno (o paciente só perguntou o preço): nada
  const preco = comChave(SLUG, () => composeSystemPromptParts({ unit: unidade(), historico: conversa(['i', OFERTA], ['p', 'Qual o valor?']), userMessage: 'Qual o valor?', agora: AGORA }).dynamic);
  assert.doesNotMatch(preco, /explicar_consulta/);
});

test('a chave nunca liga em Caxias nem em Petrópolis', () => {
  comChave('*', () => {
    assert.equal(explicarConsultaLigado('doutor-hernia-caxias'), false);
    assert.equal(explicarConsultaLigado('doutor-hernia-petropolis'), false);
    assert.equal(explicarConsultaLigado(SLUG), true);
  });
});

test('textoDaConsultaDaUnidade: a instrução na linha do rótulo não faz o texto virar a linha de baixo qualquer', () => {
  const entreAspas = 'COMO É A CONSULTA: quando o paciente perguntar, responda: «A consulta é uma avaliação completa e individualizada, com testes e conversa sobre a dor.»\nFORMAS DE PAGAMENTO: Pix ou cartão em até 3 vezes.';
  assert.match(textoDaConsultaDaUnidade({ sourceProdutos: entreAspas })!, /^A consulta é uma avaliação completa/);
  assert.doesNotMatch(textoDaConsultaDaUnidade({ sourceProdutos: entreAspas })!, /Pix/);
  // só a instrução e, logo abaixo, OUTRO rótulo: não há texto da consulta (nada de copiar o pagamento como se fosse a explicação)
  const semTexto = 'COMO É A CONSULTA: quando o paciente perguntar, responda com este texto:\nFORMAS DE PAGAMENTO: Pix ou cartão em até 3 vezes, sem juros nenhum.';
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: semTexto }), null);
  // frase corrida que só começa com as mesmas palavras não é rótulo
  assert.equal(textoDaConsultaDaUnidade({ systemPrompt: 'Como é a consulta? Explique com calma, em duas frases curtas, o que o paciente vai encontrar quando chegar na clínica.' }), null);
});

test('a explicação curta (1–2 frases) conta como «já explicou»; e o bloco não volta a cada novo «pode ser»', () => {
  const texto = textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!;
  const resumo = 'No primeiro encontro o fisioterapeuta ouve a história da sua dor com calma e faz testes de movimento e de força na coluna.';
  assert.equal(conversaJaExplicouAConsulta(conversa(['i', resumo]), texto), true);
  // acabou de explicar na mensagem de aceite; o paciente aceita de novo («pode ser») e a explicação NÃO é repetida, mesmo que a fala fosse parafraseada demais para o texto
  const parafraseada = 'A primeira consulta é uma conversa com o profissional e alguns testes; no fim ele te mostra o que achou.';
  const aviso = (...f: Array<['p' | 'i', string]>) => avisoDeExplicarConsulta(unidade(), conversa(...f), AGORA_LOCAL);
  assert.notEqual(aviso(['i', OFERTA], ['p', 'Pode ser as 9']), '');
  assert.equal(aviso(['i', OFERTA], ['p', 'Pode ser as 9'], ['i', `${parafraseada} Posso confirmar as 9h?`], ['p', 'pode ser']), '', 'o aceite anterior já teve o bloco');
});

test('dia da semana e turno só valem no aceite se a própria oferta os cita', () => {
  const aceita = (oferta: string, fala: string) => pacienteAceitouHorario(conversa(['i', oferta], ['p', fala]), AGORA_LOCAL);
  const dois = 'Tenho terça-feira, 03/11, às 10h ou quinta-feira, 05/11, às 16h. Qual fica melhor pra você?';
  assert.equal(aceita(dois, 'pode ser quarta'), false);
  assert.equal(aceita(dois, 'pode ser quinta'), true);
  assert.equal(aceita(dois, 'sim, de manhã'), false);
});
