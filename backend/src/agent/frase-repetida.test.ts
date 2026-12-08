import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ULTIMAS_FALAS_DA_SOFIA,
  frasesRepetidas,
  fraseIsenta,
  fraseRepetidaLigada,
  resolverFraseRepetida,
  semAsFrases,
  similaridade,
} from './frase-repetida.js';
import type { Fala } from './repeticao.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

// Fixtures inventadas (nenhuma conversa real).
const FECHO = 'Quer que eu reserve o atendimento para sexta-feira, às 8h ou às 15h?';
const conversa = (...falas: Array<['p' | 'i', string]>): Fala[] => falas.map(([q, texto]) => ({ papel: q === 'p' ? 'paciente' : 'ia', texto }));

/** O caso real, sem o texto real: o fecho foi dito, vieram outras trocas, e o modelo escreve o fecho de novo. */
const COM_FECHO_ANTES = conversa(
  ['p', 'Dor na lombar faz um ano'],
  ['i', `Imagino o quanto isso pesa no dia a dia. A consulta com o especialista é o próximo passo. ${FECHO}`],
  ['p', 'Quanto custa o tratamento?'],
  ['i', 'O valor do tratamento só é definido depois da avaliação, conforme o caso. Posso te ajudar com mais alguma dúvida?'],
  ['p', 'Ele é parecido com fisioterapia?'],
);
const RESPOSTA_REPETIDA = `Sim, o método é conservador, sem operação, e trata a origem do problema. ${FECHO}`;

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env.FRASE_REPETIDA_SLUGS;
  if (valor === undefined) delete process.env.FRASE_REPETIDA_SLUGS;
  else process.env.FRASE_REPETIDA_SLUGS = valor;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.FRASE_REPETIDA_SLUGS;
    else process.env.FRASE_REPETIDA_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

test('a chave existe no catálogo e nasce DESLIGADA', () => {
  const a = AUTOMACOES.find((x) => x.id === 'frase-repetida');
  assert.ok(a);
  assert.equal(a.chave, 'FRASE_REPETIDA_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
  comChave(undefined, () => assert.equal(fraseRepetidaLigada('doutor-hernia-teste'), false));
  comChave('doutor-hernia-teste', () => assert.equal(fraseRepetidaLigada('doutor-hernia-teste'), true));
});

test('similaridade: igual = 1; sem acento/caixa/emoji também; uma palavra trocada passa de 0,8; outra frase não', () => {
  assert.equal(similaridade(FECHO, FECHO), 1);
  assert.equal(similaridade(FECHO, 'QUER QUE EU RESERVE O ATENDIMENTO PARA SEXTA-FEIRA, ÀS 8H OU ÀS 15H? 😊'), 1);
  assert.ok(similaridade(FECHO, 'Quer que eu reserve o atendimento dela para sexta-feira, às 8h ou às 15h?') >= 0.8);
  assert.ok(similaridade(FECHO, 'Quer que eu reserve o atendimento para segunda-feira, às 9h ou às 11h?') < 0.8, 'horário e dia diferentes não são a mesma oferta');
  assert.ok(similaridade(FECHO, 'Me conta há quanto tempo você sente essa dor.') < 0.3);
});

test('o caso real: o fecho volta igual depois de outras trocas → é a frase repetida (e só ela)', () => {
  const r = frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES });
  assert.deepEqual(r, [FECHO]);
});

test('sem repetição: resposta nova, conversa sem fala da Sofia, ou texto vazio → nada', () => {
  assert.deepEqual(frasesRepetidas({ texto: 'Sim, é uma abordagem conservadora. Quer que eu veja os horários de quarta?', falas: COM_FECHO_ANTES }), []);
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: conversa(['p', 'Oi']) }), []);
  assert.deepEqual(frasesRepetidas({ texto: '', falas: COM_FECHO_ANTES }), []);
});

test('só as últimas ULTIMAS_FALAS_DA_SOFIA falas contam: o fecho dito há muito tempo não é «repetição»', () => {
  const enchimento: Array<['p' | 'i', string]> = [];
  for (let i = 0; i < ULTIMAS_FALAS_DA_SOFIA; i++) enchimento.push(['p', `mensagem ${i}`], ['i', `Resposta número ${i} com palavras bem diferentes sobre assunto ${i * 7} da conversa.`]);
  const longa = conversa(['i', FECHO], ...enchimento, ['p', 'Ele é parecido com fisioterapia?']);
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: longa }), []);
  // dentro da janela, conta
  const curta = conversa(['i', FECHO], ...enchimento.slice(0, 2 * (ULTIMAS_FALAS_DA_SOFIA - 1)), ['p', 'Ele é parecido com fisioterapia?']);
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: curta }), [FECHO]);
});

// ── exceções: o que volta igual por boa razão ────────────────────────────────────────────────────────────────────────

test('EXCEÇÃO: turno que marcou/confirmou consulta — a confirmação traz dia, hora, valor e endereço de novo', () => {
  const confirmacao = 'Sua consulta está confirmada para quarta-feira, 04/11, às 09h, na Rua das Flores, 100. O valor é R$ 250 no Pix. Quer que eu reserve o atendimento para sexta-feira, às 8h ou às 15h?';
  assert.deepEqual(frasesRepetidas({ texto: confirmacao, falas: COM_FECHO_ANTES, consultaMarcada: true }), []);
  assert.notDeepEqual(frasesRepetidas({ texto: confirmacao, falas: COM_FECHO_ANTES, consultaMarcada: false }), [], 'sem o turno de marcação, o fecho dentro dela seria pego');
});

test('EXCEÇÃO: endereço, valores, link, telefone/chave e consulta que ele já tem voltam quantas vezes forem pedidas', () => {
  for (const f of [
    'Nossa clínica fica na Rua das Flores, 100, Centro, em frente ao hospital regional.',
    'A consulta com o especialista custa R$ 350 no dia ou R$ 250 pagando antes pelo Pix.',
    'Aqui está o mapa da clínica para você chegar direitinho: https://maps.example.com/abc123',
    'Pode fazer o Pix para o número 11 99999 0000 em nome da clínica.',
    'Sua consulta está marcada para quarta-feira às 9h e a gente te espera por aqui.',
    'Se tiver fraqueza na perna ou perder o controle do xixi, procure o pronto-socorro agora mesmo.',
  ]) {
    assert.equal(fraseIsenta(f), true, f);
    const falas = conversa(['i', f], ['p', 'ok'], ['i', 'Entendi, qualquer dúvida me chama por aqui.'], ['p', 'e então?']);
    assert.deepEqual(frasesRepetidas({ texto: `${f} Qualquer coisa estou por aqui.`, falas }), [], f);
  }
});

test('EXCEÇÃO: frase curta e os botões não contam', () => {
  const falas = conversa(['i', 'Perfeito, combinado!'], ['p', 'ok'], ['i', '[[botoes: Seg 9h | Seg 14h]]'], ['p', 'e então?']);
  assert.deepEqual(frasesRepetidas({ texto: 'Perfeito, combinado!\n[[botoes: Seg 9h | Seg 14h]]', falas }), []);
});

test('EXCEÇÃO: o paciente PERGUNTOU de novo — a afirmação que responde fica; só a pergunta da Sofia repetida é conferida', () => {
  const resposta = 'O tratamento é conservador e trabalha a causa da dor, sem cirurgia e sem remédio.';
  const falas = conversa(['i', resposta], ['p', 'ok'], ['i', 'Entendi, vamos com calma.'], ['p', 'Como é o tratamento mesmo?']);
  assert.deepEqual(frasesRepetidas({ texto: resposta, falas }), [], 'ele perguntou: explicar de novo é resposta');
  const semPergunta = conversa(['i', resposta], ['p', 'ok'], ['i', 'Entendi, vamos com calma.'], ['p', 'tá bom']);
  assert.deepEqual(frasesRepetidas({ texto: resposta, falas: semPergunta }), [resposta], 'sem pergunta dele, a afirmação repetida é vício');
  // mas a PERGUNTA da Sofia repetida continua sendo pega mesmo quando ele perguntou algo
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES }), [FECHO]);
});

test('rascunho da Sofia DEPOIS da fala do paciente (antes de uma ferramenta, ainda não enviado) não conta como «já disse»', () => {
  const falas = conversa(['p', 'Dor na lombar faz um ano'], ['i', `Imagino o quanto isso pesa. ${FECHO}`], ['p', 'Ele é parecido com fisioterapia?'], ['i', `Deixa eu ver os horários. ${FECHO}`]);
  // o fecho do 1º turno conta (ele leu); o do rascunho de agora (depois da pergunta dele) não
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas }), [FECHO]);
  const soRascunho = conversa(['p', 'Ele é parecido com fisioterapia?'], ['i', `Deixa eu ver os horários. ${FECHO}`]);
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas: soRascunho }), []);
});

test('EXCEÇÃO: o paciente pede para repetir', () => {
  const falas = conversa(['i', RESPOSTA_REPETIDA], ['p', 'não entendi, pode repetir?']);
  assert.deepEqual(frasesRepetidas({ texto: RESPOSTA_REPETIDA, falas }), []);
});

// ── tirar a frase ────────────────────────────────────────────────────────────────────────────────────────────────────

test('semAsFrases: a frase sai, o resto fica; os botões com os horários saem junto da oferta repetida; tudo repetido → como veio', () => {
  assert.equal(semAsFrases(RESPOSTA_REPETIDA, [FECHO]), 'Sim, o método é conservador, sem operação, e trata a origem do problema.');
  assert.equal(semAsFrases(`${RESPOSTA_REPETIDA}\n[[botoes: Sex 8h | Sex 15h]]`, [FECHO]), 'Sim, o método é conservador, sem operação, e trata a origem do problema.');
  assert.equal(semAsFrases(FECHO, [FECHO]), FECHO, 'se tudo era repetido o texto fica como veio (nunca mensagem vazia)');
  assert.equal(semAsFrases('Qualquer texto.', []), 'Qualquer texto.');
});

// ── o fluxo: refaz 1×, depois corta ─────────────────────────────────────────────────────────────────────────────────

test('fluxo: sem repetição, o modelo nem é chamado', async () => {
  let chamadas = 0;
  const r = await resolverFraseRepetida({ texto: 'Sim, é conservador. Quer ver horários de quarta?', falas: COM_FECHO_ANTES }, { refazer: async () => (chamadas++, 'x') });
  assert.equal(r.acao, 'nada');
  assert.equal(chamadas, 0);
});

test('fluxo: a refeita sem a frase vale — UMA chamada só', async () => {
  const instrucoes: string[] = [];
  const r = await resolverFraseRepetida(
    { texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES },
    { refazer: async (i) => (instrucoes.push(i), 'Sim, é conservador e trabalha a causa da dor. Me conta se a dor desce para a perna?') },
  );
  assert.equal(r.acao, 'refeita');
  assert.equal(r.texto, 'Sim, é conservador e trabalha a causa da dor. Me conta se a dor desce para a perna?');
  assert.equal(instrucoes.length, 1);
  assert.match(instrucoes[0]!, /Quer que eu reserve o atendimento para sexta-feira/);
  assert.match(instrucoes[0]!, /SEM essas frases/);
});

test('fluxo: a refeita repete de novo → a frase repetida SAI da refeita', async () => {
  let chamadas = 0;
  const r = await resolverFraseRepetida(
    { texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES },
    { refazer: async () => (chamadas++, `Claro, é bem parecido com fisioterapia, só que focado na causa. ${FECHO}`) },
  );
  assert.equal(chamadas, 1, 'refaz UMA vez, não duas');
  assert.equal(r.acao, 'cortada');
  assert.equal(r.texto, 'Claro, é bem parecido com fisioterapia, só que focado na causa.');
});

test('fluxo: a refeita que não serve (falhou, veio vazia ou reprovada pelas travas do turno) → corta a original', async () => {
  const corte = 'Sim, o método é conservador, sem operação, e trata a origem do problema.';
  for (const refazer of [async () => null, async () => '   ']) {
    const r = await resolverFraseRepetida({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES }, { refazer });
    assert.equal(r.acao, 'cortada');
    assert.equal(r.texto, corte);
  }
  const reprovada = await resolverFraseRepetida({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES }, { refazer: async () => 'Texto novo mas vencido para o turno.', serve: () => false });
  assert.equal(reprovada.acao, 'cortada');
  assert.equal(reprovada.texto, corte);
});

test('fluxo: sem modelo (plano B respondendo) corta direto; resposta inteira repetida fica como veio', async () => {
  const semModelo = await resolverFraseRepetida({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES });
  assert.equal(semModelo.acao, 'cortada');
  const tudo = await resolverFraseRepetida({ texto: FECHO, falas: COM_FECHO_ANTES }, { refazer: async () => FECHO });
  assert.equal(tudo.acao, 'mantida');
  assert.equal(tudo.texto, FECHO);
});

test('fluxo: a refeita repete TUDO de novo → «mantida» devolve a ORIGINAL, nunca a refeita; e corta a original se ela tem mais que a frase', async () => {
  const r = await resolverFraseRepetida({ texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES }, { refazer: async () => FECHO });
  assert.equal(r.acao, 'cortada');
  assert.equal(r.texto, 'Sim, o método é conservador, sem operação, e trata a origem do problema.');
  // sobraria só «Entendi.» (sem conteúdo): não é resposta — sai a original como veio
  const soFecho = await resolverFraseRepetida({ texto: FECHO, falas: COM_FECHO_ANTES }, { refazer: async () => `Entendi. ${FECHO}` });
  assert.equal(soFecho.acao, 'mantida');
  assert.equal(soFecho.texto, FECHO);
  const tudo = await resolverFraseRepetida({ texto: FECHO, falas: COM_FECHO_ANTES }, { refazer: async () => FECHO });
  assert.equal(tudo.acao, 'mantida');
  assert.equal(tudo.texto, FECHO);
});

test('fluxo: a refeita cortada que as travas do turno reprovam não vai — corta a original', async () => {
  const vistas: string[] = [];
  const r = await resolverFraseRepetida(
    { texto: RESPOSTA_REPETIDA, falas: COM_FECHO_ANTES },
    { refazer: async () => `Claro, é bem parecido com fisioterapia. ${FECHO}`, serve: (t) => (vistas.push(t), t.includes('Quer que eu reserve')) }, // a refeita inteira serve; já sem o fecho, não
  );
  assert.equal(r.acao, 'cortada');
  assert.equal(r.texto, 'Sim, o método é conservador, sem operação, e trata a origem do problema.');
  assert.ok(vistas.length >= 2);
});

// ── os casos do sênior (#672) ───────────────────────────────────────────────────────────────────────────────────────

const PEDIDO_DE_NOME = 'Pra eu reservar a sexta às 8h, me passa seu nome completo, por favor?';
const FALAS_NOME = conversa(
  ['i', 'Tenho sexta às 8h ou às 15h. Qual fica melhor?'],
  ['p', '8h'],
  ['i', PEDIDO_DE_NOME],
  ['p', 'vocês aceitam cartão?'],
);

test('pedido de dado da marcação (nome, nascimento, CPF, e-mail, telefone) NUNCA é frase repetida: cortá-lo trava a marcação', async () => {
  const texto = `Aceitamos cartão sim! ${PEDIDO_DE_NOME}`;
  assert.deepEqual(frasesRepetidas({ texto, falas: FALAS_NOME }), []);
  const r = await resolverFraseRepetida({ texto, falas: FALAS_NOME });
  assert.equal(r.acao, 'nada');
  assert.equal(r.texto, texto);
  for (const pedido of ['Me passa a sua data de nascimento para eu fazer o cadastro, por favor?', 'Qual é o seu CPF para eu concluir o cadastro, por favor?', 'Pode me mandar o seu e-mail para eu enviar a confirmação, por favor?']) {
    assert.equal(fraseIsenta(pedido), true, pedido);
  }
});

test('depois do corte, sobrar só os botões ou uma frase sem conteúdo NUNCA vira a resposta: fica a original', async () => {
  const oferta = FECHO;
  const falas = conversa(
    ['i', `Entendi, a dor atrapalha bastante. ${oferta}`],
    ['p', 'minha dor é antiga'],
    ['i', `Isso é comum e dá pra tratar. ${oferta}`],
    ['p', 'entendi'],
  );
  const resposta = `Que bom! ${oferta}\n[[botoes: Sex 8h | Sex 15h]]`;
  assert.deepEqual(semAsFrases(resposta, [oferta]), resposta, 'sobraria só «Que bom!» (+ botões soltos)');
  const r = await resolverFraseRepetida({ texto: resposta, falas });
  assert.equal(r.acao, 'mantida');
  assert.equal(r.texto, resposta);
  const soBotoes = `${oferta}\n[[botoes: Sex 8h | Sex 15h]]`;
  assert.equal(semAsFrases(soBotoes, [oferta]), soBotoes);
});

test('a chave nunca liga em Caxias nem em Petrópolis', () => {
  comChave('*', () => {
    assert.equal(fraseRepetidaLigada('doutor-hernia-caxias'), false);
    assert.equal(fraseRepetidaLigada('doutor-hernia-petropolis'), false);
    assert.equal(fraseRepetidaLigada('doutor-hernia-teste'), true);
  });
});

test('só some o botão de horário quando a frase cortada tinha hora de RELÓGIO («10h», «9h30»), não «2 horas»', () => {
  const duracao = 'A sessão dura cerca de 2 horas no total, com tempo para tirar dúvidas.';
  const resposta = `${duracao} Quer ver os horários de sexta?\n[[botoes: Sex 8h | Sex 15h]]`;
  assert.match(semAsFrases(resposta, [duracao]), /\[\[botoes: Sex 8h \| Sex 15h\]\]/);
});
