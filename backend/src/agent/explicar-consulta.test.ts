import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPromptParts } from './prompt-composer.js';
import { analiseSecaDoExplicarConsulta, avisoDeExplicarConsulta, conversaJaExplicouAConsulta, explicarConsultaEstado, explicarConsultaLigado, explicarConsultaSeco, pacienteAceitouHorario, promptTemExplicarConsulta, temNumeroQueNaoEDuracao, textoDaConsultaDaUnidade } from './explicar-consulta.js';
import type { Fala } from './repeticao.js';
import { ACEITE, AGORA_LOCAL as AGORA_DA_TABELA, FICHAS, FICHAS_COM_DINHEIRO, FICHAS_COM_ROTULO_SEGUINTE } from './explicar-consulta.casos.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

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
  assert.equal(aceita(['i', OFERTA], ['p', 'o primeiro']), true);
  assert.equal(aceita(['i', OFERTA], ['p', 'Fechado, as 10h']), true);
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
  assert.equal(aceita(dois, 'sim, de manhã'), true, 'o turno vale pela hora oferecida: 10h é de manhã');
  assert.equal(aceita(dois, 'sim, à noite'), false);
});

// ── achados do sênior (rodada 3) ─────────────────────────────────────────────────────────────────────────────────────

test('(7) com DOIS ou mais horários na oferta, «ok», «sim», «beleza», «ok obrigada» NÃO escolhem nenhum: só vale a hora, a posição, o dia ou o turno', () => {
  const aceita = (oferta: string, fala: string) => pacienteAceitouHorario(conversa(['i', oferta], ['p', fala]), AGORA_LOCAL);
  for (const fala of ['ok', 'Ok obrigada', 'beleza', 'sim', 'Fechado', 'pode ser', 'perfeito', 'isso', 'combinado']) {
    assert.equal(aceita(OFERTA, fala), false, fala);
  }
  // escolher: a hora, a posição, o dia ou o turno
  for (const fala of ['9h', 'pode ser às 10', 'o primeiro', 'o último', 'ok, às 9', 'ok obrigada, o das 10']) {
    assert.equal(aceita(OFERTA, fala), true, fala);
  }
  const doisDias = 'Tenho terça-feira, 03/11, às 10h ou quinta-feira, 05/11, às 16h. Qual fica melhor pra você?';
  assert.equal(aceita(doisDias, 'quinta'), true);
  assert.equal(aceita(doisDias, 'pode ser terça'), true);
  assert.equal(aceita(doisDias, 'beleza'), false);
  assert.equal(aceita(doisDias, 'ok obrigada'), false);
  const turnos = 'Tenho quarta-feira, 04/11, às 09h de manhã ou às 15h à tarde. Qual fica melhor pra você?';
  assert.equal(aceita(turnos, 'à tarde'), true, 'o turno que a oferta citou escolhe');
  assert.equal(aceita(turnos, 'à noite'), false, 'turno que a oferta não citou é outra proposta');
  assert.equal(aceita(turnos, 'de manhã, pode ser'), true);
  // oferta de UM horário só: «ok», «sim» e «pode ser» seguem valendo (não há o que escolher)
  const um = 'Posso reservar quarta-feira, 04/11, às 09h pra você?';
  for (const fala of ['ok', 'sim', 'beleza', 'ok obrigada', 'pode ser', 'fechado']) assert.equal(aceita(um, fala), true, fala);
  // botões com dois horários: o «ok» também não escolhe
  const botoes = 'Qual horário fica melhor?\n[[botoes: Quarta 9h | Quarta 10h]]';
  assert.equal(aceita(botoes, 'ok'), false);
  assert.equal(aceita(botoes, 'Quarta 10h'), true);
  // botões de sim/não sobre UM horário não contam como duas opções
  assert.equal(aceita('Posso reservar quarta-feira, 04/11, às 09h?\n[[botoes: Sim | Não]]', 'sim'), true);
});

test('(7) o bloco <explicar_consulta> não entra no «ok obrigada» a uma oferta de dois horários', () => {
  const u = unidade();
  assert.equal(avisoDeExplicarConsulta(u, conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'ok obrigada']), AGORA_LOCAL), '');
  assert.equal(avisoDeExplicarConsulta(u, conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'beleza']), AGORA_LOCAL), '');
  assert.notEqual(avisoDeExplicarConsulta(u, conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'pode ser as 9']), AGORA_LOCAL), '');
});

test('(8) rótulo com a instrução na mesma linha NUNCA devolve o texto do rótulo seguinte (nem em minúsculas)', () => {
  const pagamento = 'Formas de pagamento: Pix, cartão em até 3x ou dinheiro, e o sinal de R$ 50 é obrigatório para reservar o horário.';
  // a instrução traz o conteúdo («explique que …»): o texto é ele, e o pagamento fica de fora
  const explique = `COMO É A CONSULTA: quando o paciente perguntar, explique que a avaliação dura 1 hora, com exame físico e plano de tratamento.\n${pagamento}\n`;
  const t = textoDaConsultaDaUnidade({ sourceProdutos: explique })!;
  assert.equal(t, 'a avaliação dura 1 hora, com exame físico e plano de tratamento.');
  assert.doesNotMatch(t, /Pix|pagamento|sinal/);
  // a instrução NÃO traz o conteúdo e não termina em dois-pontos: não há texto (nada de pegar a linha de baixo)
  const semConteudo = `COMO É A CONSULTA: quando o paciente perguntar, explique com calma.\n${pagamento}\n`;
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: semConteudo }), null);
  // termina em dois-pontos mas a linha de baixo é OUTRO rótulo (minúsculas ou maiúsculas): nada
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: `COMO É A CONSULTA: quando o paciente perguntar, responda com este texto:\n${pagamento}\n` }), null);
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: `COMO É A CONSULTA: quando o paciente perguntar, responda com este texto:\nFORMAS DE PAGAMENTO: ${pagamento.slice(22)}\n` }), null);
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: `COMO É A CONSULTA: quando o paciente perguntar, responda com este texto:\nValores e sinal: R$ 250 antecipado ou R$ 350 no dia, com sinal de R$ 50 no Pix.\n` }), null);
  // rótulo sozinho na linha, texto embaixo e, depois, outro rótulo em minúsculas: o texto para ali
  const embaixo = `COMO É A CONSULTA:\nA avaliação dura cerca de 1 hora: conversa sobre a dor, exame físico, testes e, no fim, o plano de tratamento.\nFormas de pagamento: Pix ou cartão em até 3x, com sinal de R$ 50.\n`;
  const e = textoDaConsultaDaUnidade({ sourceProdutos: embaixo })!;
  assert.match(e, /^A avaliação dura cerca de 1 hora/);
  assert.doesNotMatch(e, /Pix|pagamento|sinal/);
  // e a ficha de sempre segue lendo: instrução terminando em dois-pontos + texto entre aspas embaixo
  assert.match(textoDaConsultaDaUnidade({ sourceProdutos: FICHA })!, /^No primeiro encontro o fisioterapeuta/);
  // o texto da consulta não é derrubado por uma linha comum sem dois-pontos
  assert.match(textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA:\nA avaliação dura cerca de 1 hora, com exame físico e plano de tratamento.\nO especialista explica o caso em linguagem simples.' })!, /linguagem simples\.$/);
});

test('rastro: o bloco <explicar_consulta> é reconhecido no prompt do turno só com a chave ligada (o grafo registra o passo quando é)', () => {
  const historico = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const parts = (chave: string | undefined) => comChave(chave, () => composeSystemPromptParts({ unit: unidade(), historico, userMessage: 'Pode ser as 9', agora: AGORA }));
  const ligada = parts(SLUG);
  assert.equal(promptTemExplicarConsulta(`${ligada.cacheable}\n${ligada.dynamic ?? ''}`), true);
  const desligada = parts(undefined);
  assert.equal(promptTemExplicarConsulta(`${desligada.cacheable}\n${desligada.dynamic ?? ''}`), false);
});

test('chave DESLIGADA = main: o prompt do turno é idêntico ao de uma unidade sem o texto da consulta, aceite ou não', () => {
  const historico = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const monta = (u: Unit, chave: string | undefined) => comChave(chave, () => composeSystemPromptParts({ unit: u, historico, userMessage: 'Pode ser as 9', agora: AGORA }));
  const semTexto = monta(unidade({ sourceProdutos: 'A CONSULTA presencial: R$ 250 antecipado ou R$ 350 no dia.' }), SLUG);
  const desligada = monta(unidade(), undefined);
  // a diferença entre ligada e desligada é só o bloco; chave desligada com a ficha COMPLETA = unidade sem o texto
  assert.doesNotMatch(desligada.dynamic ?? '', /explicar_consulta/);
  assert.doesNotMatch(semTexto.dynamic ?? '', /explicar_consulta/);
  const ligada = monta(unidade(), SLUG);
  assert.equal(`${ligada.dynamic}`.replace(/\n*<explicar_consulta>[\s\S]*?<\/explicar_consulta>/, ''), `${desligada.dynamic}`);
});

// ── achados do /code-review no próprio diff ────────────────────────────────────────────────────────────────────────────

test('UM horário citado duas vezes (frase + botão, ou repetido na pergunta) continua sendo um só: «sim» e «ok» valem', () => {
  const aceita = (oferta: string, fala: string) => pacienteAceitouHorario(conversa(['i', oferta], ['p', fala]), AGORA_LOCAL);
  const comBotao = 'Tenho quarta-feira, 04/11, às 09h. Posso reservar às 09h pra você?\n[[botoes: Sim, às 09h | Não]]';
  const repetido = 'Tenho quarta-feira, 04/11, às 09h. Posso reservar quarta-feira, 04/11, às 09h pra você?';
  for (const oferta of [comBotao, repetido]) for (const fala of ['sim', 'ok', 'pode ser']) assert.equal(aceita(oferta, fala), true, `${fala} / ${oferta.slice(0, 30)}`);
});

test('botões sem número («Terça | Quinta», «Manhã | Tarde») são duas opções: «ok» não escolhe; o nome de uma escolhe', () => {
  const aceita = (oferta: string, fala: string) => pacienteAceitouHorario(conversa(['i', oferta], ['p', fala]), AGORA_LOCAL);
  const dias = 'Qual dia fica melhor pra marcar?\n[[botoes: Terça | Quinta]]';
  assert.equal(aceita(dias, 'ok'), false);
  assert.equal(aceita(dias, 'terça'), true);
  assert.equal(aceita(dias, 'pode ser quinta'), true);
});

test('«9 e 10» (duas opções) e «Boa tarde» da saudação não escolhem; o turno vale pela hora dos horários', () => {
  const aceita = (oferta: string, fala: string) => pacienteAceitouHorario(conversa(['i', oferta], ['p', fala]), AGORA_LOCAL);
  assert.equal(aceita(OFERTA, '9 e 10'), false);
  assert.equal(aceita(OFERTA, 'as 9'), true);
  const saudacao = 'Boa tarde! Tenho quarta-feira, 04/11, às 09h ou às 10h. Qual fica melhor pra você?';
  assert.equal(aceita(saudacao, 'à tarde'), false, 'a oferta é toda de manhã');
  assert.equal(aceita(saudacao, 'de manhã'), false, 'as DUAS opções são de manhã: o turno não separa nenhuma (sênior, 09/12)');
  assert.equal(aceita(saudacao, 'às 10'), true);
  assert.equal(aceita('Tenho terça-feira, 03/11, às 10h ou quinta-feira, 05/11, às 16h. Qual fica melhor pra você?', 'terça e quinta'), false);
});

test('(8) o texto da consulta não é cortado por uma frase dele com dois-pontos, e a instrução com dois-pontos no fim lê o texto de baixo', () => {
  // frase do próprio texto («A avaliação dura 1 hora: …») não é rótulo
  const t = textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA:\nA avaliação dura 1 hora: conversa sobre a dor, exame físico e plano de tratamento.\nO especialista explica tudo em linguagem simples.\n\nFormas de pagamento: Pix.' })!;
  assert.match(t, /^A avaliação dura 1 hora: conversa sobre a dor/);
  assert.match(t, /linguagem simples\.$/);
  assert.doesNotMatch(t, /Pix/);
  assert.match(textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA:\nNo primeiro encontro: o fisioterapeuta avalia a dor com calma e explica o caminho do cuidado.\n' })!, /^No primeiro encontro: o fisioterapeuta/);
  // «explique que …:» com o texto embaixo: o texto é o de baixo, não o resto da instrução
  const ficha = 'COMO É A CONSULTA: explique que a avaliação inicial funciona da seguinte forma, em linhas gerais e sem pressa:\nA avaliação dura 1 hora, com exame físico e plano de tratamento para o caso do paciente.\n';
  assert.match(textoDaConsultaDaUnidade({ sourceProdutos: ficha })!, /^A avaliação dura 1 hora, com exame físico/);
  // palavra de instrução NO MEIO do texto da mesma linha não faz dele instrução
  const meio = textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA: A avaliação dura 1 hora; o fisioterapeuta conte com você para contar a história da dor e do tratamento.' })!;
  assert.match(meio, /^A avaliação dura 1 hora; o fisioterapeuta conte/);
});

// ── as TABELAS de frases nas duas direções (revisão de 09/12) ─────────────────────────────────────────────────────────────

test('TABELA do aceite: dia, turno e hora só ESCOLHEM quando sobra UMA opção; «ok», «sim», «a segunda», «qualquer um» não escolhem entre duas; com UMA opção valem', () => {
  const ia = (texto: string): Fala => ({ papel: 'ia', texto });
  const pa = (texto: string): Fala => ({ papel: 'paciente', texto });
  const erradas = ACEITE.filter(([oferta, fala, espera]) => pacienteAceitouHorario([ia(oferta), pa(fala)], AGORA_DA_TABELA) !== espera).map(([oferta, fala, espera]) => `«${fala}» ← «${oferta.slice(0, 50)}» (esperava ${espera})`);
  assert.deepEqual(erradas, []);
  assert.ok(ACEITE.length >= 50 && ACEITE.some((c) => c[2]) && ACEITE.some((c) => !c[2]), 'a tabela tem as duas direções');
});

test('TABELA da ficha: o texto da consulta não leva o pagamento (rótulo no meio da linha, frase de pagamento, rótulo novo) e não perde o texto legítimo', () => {
  const erradas = FICHAS.filter(([, ficha, espera]) => textoDaConsultaDaUnidade({ sourceProdutos: ficha }) !== espera).map(([nome]) => nome);
  assert.deepEqual(erradas, []);
  assert.ok(FICHAS.length >= 20 && FICHAS.some((c) => c[2] === null) && FICHAS.some((c) => c[2] !== null));
});

test('(09/12) dia ou turno que NÃO separa as opções não escolhe: o bloco <explicar_consulta> não entra', () => {
  const u = unidade();
  const aviso = (fala: string): string => avisoDeExplicarConsulta(u, conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', fala]), AGORA_LOCAL);
  for (const fala of ['quarta', 'de manhã', 'ok, de manhã', 'à tarde']) assert.equal(aviso(fala), '', fala);
  assert.notEqual(aviso('às 10'), '');
});

test('(09/12) a instrução cortada no próximo rótulo da MESMA linha: «explique que …; FORMAS DE PAGAMENTO: …» devolve só a explicação', () => {
  const ficha = 'COMO É A CONSULTA: se o paciente perguntar, explique que a avaliação dura 1 hora, com exame físico, testes de movimento e plano de tratamento; FORMAS DE PAGAMENTO: Pix ou cartão, sinal de R$ 50.\n';
  const t = textoDaConsultaDaUnidade({ sourceProdutos: ficha })!;
  assert.equal(t, 'a avaliação dura 1 hora, com exame físico, testes de movimento e plano de tratamento');
  assert.doesNotMatch(t, /Pix|pagamento|sinal|R\$/i);
  // e com a explicação curta demais depois do corte, não há texto (a ficha da sonda do sênior)
  assert.equal(textoDaConsultaDaUnidade({ sourceProdutos: 'COMO É A CONSULTA: se o paciente perguntar, explique que a avaliação dura 1 hora com exame físico; FORMAS DE PAGAMENTO: Pix ou cartão, sinal de R$ 50.\n' }), null);
});

test('(5ª rodada) TABELA do dinheiro: qualquer menção a dinheiro derruba a frase onde está; o texto da consulta sai SEM dinheiro ou não sai', () => {
  const DINHEIRO = /R\$|duzent|trezent|conto|\b(?:pix|cart[ãa]o|sinal|parcel|boleto|dinheiro|valor|valores|pre[çc]o|custa|custo|pagamento|pagar|investimento|reais|vista|entrada|desconto|taxa|d[ée]bito|cr[ée]dito|antecipad|barato)/i;
  const com: string[] = [];
  for (const [nome, ficha] of FICHAS_COM_DINHEIRO) {
    const t = textoDaConsultaDaUnidade({ sourceProdutos: ficha });
    if (t !== null && (DINHEIRO.test(t) || temNumeroQueNaoEDuracao(t))) com.push(`${nome} → ${t}`);
  }
  assert.deepEqual(com, []);
  assert.ok(FICHAS_COM_DINHEIRO.length >= 65);
});

test('(5ª rodada) TABELA do rótulo seguinte: o corte é no PRIMEIRO rótulo depois do começo (matchAll); casos legítimos que se perdem estão marcados', () => {
  const erradas = FICHAS_COM_ROTULO_SEGUINTE.filter(([, ficha, espera]) => textoDaConsultaDaUnidade({ sourceProdutos: ficha }) !== espera).map(([nome]) => nome);
  assert.deepEqual(erradas, []);
});

test('(5ª rodada) a posição («o último», «o primeiro») que contradiz dia, turno ou hora da mesma fala NÃO é aceite', () => {
  const ia = (texto: string): Fala => ({ papel: 'ia', texto });
  const pa = (texto: string): Fala => ({ papel: 'paciente', texto });
  const oferta = 'Tenho quarta-feira, 04/11, às 09h ou às 15h. Qual fica melhor pra você?';
  assert.equal(pacienteAceitouHorario([ia(oferta), pa('o último, de manhã')], AGORA_DA_TABELA), false);
  assert.equal(pacienteAceitouHorario([ia(oferta), pa('o primeiro, à tarde')], AGORA_DA_TABELA), false);
  assert.equal(pacienteAceitouHorario([ia(oferta), pa('o último, à tarde')], AGORA_DA_TABELA), true);
  assert.equal(pacienteAceitouHorario([ia(oferta), pa('o primeiro')], AGORA_DA_TABELA), true);
});

// ── modo seco ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: a chave tem três estados; só `ligado` põe o bloco no prompt, `seco` só registra, Caxias e Petrópolis nunca', () => {
  comChave(undefined, () => {
    assert.equal(explicarConsultaEstado(SLUG), 'desligado');
    assert.equal(explicarConsultaLigado(SLUG), false);
    assert.equal(explicarConsultaSeco(SLUG), false);
  });
  comChave(SLUG, () => {
    assert.equal(explicarConsultaEstado(SLUG), 'ligado');
    assert.equal(explicarConsultaLigado(SLUG), true);
    assert.equal(explicarConsultaSeco(SLUG), false);
  });
  assert.equal(AUTOMACOES.find((a) => a.id === 'explicar-consulta-ao-marcar')?.temSeco, true);
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
});

test('SECO: a análise diz «entraria» pela MESMA função que monta o bloco, sem texto de paciente nem da ficha', () => {
  const u = unidade();
  const aceitou = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'às 10']);
  const a = analiseSecaDoExplicarConsulta(u, aceitou, AGORA_LOCAL);
  assert.ok(a);
  assert.ok(a.palavrasDoTexto > 10);
  const registro = JSON.stringify(a);
  assert.doesNotMatch(registro, /lombar|às 10|fisioterapeuta|testes de movimento/);
  // quando o bloco NÃO entraria, a análise é null: nunca divergem
  for (const fala of ['quarta', 'de manhã', 'ok, vou ver com meu marido']) {
    const h = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', fala]);
    assert.equal(avisoDeExplicarConsulta(u, h, AGORA_LOCAL), '');
    assert.equal(analiseSecaDoExplicarConsulta(u, h, AGORA_LOCAL), null, fala);
  }
  assert.equal(analiseSecaDoExplicarConsulta(unidade({ sourceProdutos: 'sem o texto da consulta' }), aceitou, AGORA_LOCAL), null);
});

test('SECO no grafo: o passo seco não escreve no prompt nem na resposta, e só roda em `seco`', () => {
  const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  const ini = graph.indexOf('} else if (!meioDoTurno && explicarConsultaSeco(unit.slug)) {');
  assert.ok(ini > 0, 'o ramo seco está no grafo');
  const bloco = graph.slice(ini, graph.indexOf('promptDoTurnoParaNome = promptDoTurno;', ini));
  assert.match(bloco, /analiseSecaDoExplicarConsulta\(/);
  assert.match(bloco, /recorder\.step\(/);
  for (const proibido of [/promptDoTurno\s*=[^=]/, /systemMessage\s*=[^=]/, /textoFinal\s*=[^=]/, /response\.content\s*=[^=]/, /\.invoke\(/]) assert.doesNotMatch(bloco, proibido, `o ramo seco não pode conter ${proibido}`);
  assert.match(bloco, /try \{[\s\S]*\} catch \(err\)/);
  // o prompt-composer só põe o bloco com `explicarConsultaLigado` (nunca em seco)
  const composer = readFileSync(fileURLToPath(new URL('./prompt-composer.ts', import.meta.url)), 'utf8');
  assert.match(composer, /if \(explicarConsultaLigado\(unit\.slug\)\) \{\s*const explicar = avisoDeExplicarConsulta/);
});

test('chave em SECO: o prompt do turno é IDÊNTICO ao da chave desligada (nenhum bloco), e o seco ainda diria «entraria»', () => {
  const u = unidade();
  const historico = conversa(['p', 'Dói na lombar'], ['i', OFERTA], ['p', 'Pode ser as 9']);
  const monta = (): string => composeSystemPromptParts({ unit: u, historico, userMessage: 'Pode ser as 9', agora: AGORA }).dynamic;
  const desligada = comChave(undefined, monta);
  _semearParaTeste([{ slug: SLUG, automacao: 'explicar-consulta-ao-marcar', estado: 'seco' }]);
  try {
    assert.equal(explicarConsultaEstado(SLUG), 'seco');
    assert.equal(explicarConsultaLigado(SLUG), false);
    assert.equal(monta(), desligada);
    assert.doesNotMatch(monta(), /explicar_consulta/);
    assert.ok(analiseSecaDoExplicarConsulta(u, historico, AGORA_LOCAL), 'o seco diria «entraria»');
  } finally {
    _esquecerOBancoParaTeste();
  }
});
