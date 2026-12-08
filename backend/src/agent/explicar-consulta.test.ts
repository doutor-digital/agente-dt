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
"A consulta é uma avaliação completa e individualizada.
Nela, o profissional vai:
• Conversar com você para entender desde quando a dor começou;
• Fazer testes físicos e funcionais;
• Explicar qual pode ser o melhor caminho de tratamento para o seu caso.
Essa consulta evita que você continue tentando tratamentos aleatórios."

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

test('o texto «COMO É A CONSULTA» sai da ficha sem a instrução, sem as aspas e sem o rótulo seguinte', () => {
  const t = textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!;
  assert.match(t, /^A consulta é uma avaliação completa/);
  assert.match(t, /Essa consulta evita que você continue tentando tratamentos aleatórios\.$/);
  assert.doesNotMatch(t, /quando o paciente perguntar|FORMAS DE PAGAMENTO|"/);
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: 'Consulta: R$ 250.' }), null);
  assert.equal(textoDaConsultaDaUnidade({}), null);
  // texto na mesma linha do rótulo
  assert.match(textoDaConsultaDaUnidade({ systemPrompt: 'COMO É A CONSULTA: uma avaliação completa onde o profissional examina a coluna e explica o caminho de tratamento.\nOUTRA COISA: x' })!, /^uma avaliação completa/);
  // curto demais não explica nada
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA: avaliação.' }), null);
});

test('a conversa já explicou? Só a explicação de verdade conta; «o especialista vai entender a causa» é promessa vaga', () => {
  const texto = textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!;
  const vaga = conversa(['i', 'Na consulta, o especialista vai entender exatamente de onde vem essa dor e te mostrar o melhor caminho pra tratar a causa.']);
  assert.equal(conversaJaExplicouAConsulta(vaga, texto), false);
  const copiada = conversa(['i', 'A consulta é uma avaliação completa e individualizada: o profissional vai conversar com você para entender desde quando a dor começou e fazer testes físicos e funcionais.']);
  assert.equal(conversaJaExplicouAConsulta(copiada, texto), true);
  // fala do PACIENTE com as mesmas palavras não conta: quem explica é a Sofia
  assert.equal(conversaJaExplicouAConsulta(conversa(['p', 'A consulta é uma avaliação completa e individualizada para entender desde quando a dor começou, testes físicos e funcionais']), texto), false);
  assert.equal(conversaJaExplicouAConsulta([], texto), false);
});

test('aceite de horário: fala curta, sem pergunta, logo depois de a Sofia oferecer horário', () => {
  const aceita = (...f: Array<['p' | 'i', string]>) => pacienteAceitouHorario(conversa(...f), AGORA_LOCAL);
  assert.equal(aceita(['i', OFERTA], ['p', 'Pode ser as 9']), true);
  assert.equal(aceita(['i', OFERTA], ['p', '9h']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'Fechado']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'Quero'], ['p', 'o das 10']), true, 'duas mensagens seguidas contam como a fala do turno');
  assert.equal(aceita(['i', OFERTA], ['p', 'Teria para semana que vem?']), false, 'pergunta não é aceite');
  assert.equal(aceita(['i', OFERTA], ['p', 'Prefiro outro dia']), false, 'recusa');
  assert.equal(aceita(['i', OFERTA], ['p', 'Não consigo nesses']), false);
  assert.equal(aceita(['i', 'Quer que eu veja os horários disponíveis pra você?'], ['p', 'Sim']), false, 'a Sofia ainda não ofereceu horário');
  assert.equal(aceita(['p', 'Pode ser as 9']), false, 'nada foi oferecido');
  assert.equal(aceita(['i', OFERTA]), false, 'sem fala do paciente');
  assert.equal(aceita(['i', OFERTA], ['p', 'Pode ser as 9, mas antes me explica o que acontece na consulta e quanto tempo dura, porque eu nunca fui a uma clínica assim e queria saber tudo antes']), false, 'fala longa não é aceite seco');
});

test('o aviso: aceitou + unidade tem o texto + conversa não explicou → traz o texto da unidade; qualquer outra combinação → vazio', () => {
  const u = unidade();
  const aceitou = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const aviso = avisoDeExplicarConsulta(u, aceitou, AGORA_LOCAL);
  assert.match(aviso, /ACEITAR um horário/);
  assert.match(aviso, /> A consulta é uma avaliação completa e individualizada\./);
  assert.match(aviso, /> • Fazer testes físicos e funcionais;/);
  assert.match(aviso, /1 ou 2 frases curtas/);
  assert.match(aviso, /não faça uma segunda mensagem/);
  // já explicou
  const jaExplicou = conversa(['i', 'A consulta é uma avaliação completa e individualizada: o profissional vai conversar com você para entender desde quando a dor começou e fazer testes físicos e funcionais.'], ['p', 'Ok'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  assert.equal(avisoDeExplicarConsulta(u, jaExplicou, AGORA_LOCAL), '');
  // unidade sem o texto
  assert.equal(avisoDeExplicarConsulta(unidade({ sourceProdutos: 'Consulta: R$ 250.' }), aceitou, AGORA_LOCAL), '');
  // não aceitou
  assert.equal(avisoDeExplicarConsulta(u, conversa(['i', OFERTA], ['p', 'Quanto custa?']), AGORA_LOCAL), '');
  assert.equal(avisoDeExplicarConsulta(u, undefined, AGORA_LOCAL), '');
});

test('no prompt do turno: chave LIGADA traz <explicar_consulta> no aceite; DESLIGADA, o prompt é o de antes', () => {
  const historico = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const monta = (chave: string | undefined) =>
    comChave(chave, () => composeSystemPromptParts({ unit: unidade(), historico, userMessage: 'Pode ser as 9', agora: AGORA }).dynamic);
  const ligada = monta(SLUG);
  assert.match(ligada, /<explicar_consulta>/);
  assert.match(ligada, /A consulta é uma avaliação completa e individualizada/);
  assert.doesNotMatch(monta(undefined), /explicar_consulta/);
  // outro turno (o paciente só perguntou o preço): nada
  const preco = comChave(SLUG, () => composeSystemPromptParts({ unit: unidade(), historico: conversa(['i', OFERTA], ['p', 'Qual o valor?']), userMessage: 'Qual o valor?', agora: AGORA }).dynamic);
  assert.doesNotMatch(preco, /explicar_consulta/);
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
