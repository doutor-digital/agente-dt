/**
 * A Sofia perguntando de novo o que o paciente já respondeu (relatório de 27/11/2026): há quanto tempo dói, a cidade, como a
 * dor atrapalha a rotina. As conversas abaixo seguem o jeito real de escrever dos pacientes (áudio transcrito, caixa baixa,
 * sem pontuação), com nomes trocados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import {
  instrucaoRefazerSemPerguntaRepetida,
  jaRespondidas,
  perguntaJaRespondidaLigada,
  refeitaTrazHorarioNovo,
  renderJaRespondido,
  rotulosRespondidos,
  temaDaPergunta,
  temasRepetidosNaResposta,
} from './pergunta-respondida.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { composeSystemPrompt } from './prompt-composer.js';
import type { Fala } from './repeticao.js';

const p = (texto: string): Fala => ({ papel: 'paciente', texto });
const ia = (texto: string): Fala => ({ papel: 'ia', texto });
const temas = (falas: Fala[], fatos?: Record<string, unknown>) => jaRespondidas(falas, fatos).map((r) => r.tema);

test('que pergunta é: tempo, cidade e rotina, em várias formulações', () => {
  assert.equal(temaDaPergunta('E há quanto tempo você sente essa dor?'), 'tempo de dor');
  assert.equal(temaDaPergunta('Desde quando isso começou?'), 'tempo de dor');
  assert.equal(temaDaPergunta('Faz quanto tempo que dói?'), 'tempo de dor');
  assert.equal(temaDaPergunta('Você mora em Parauapebas mesmo?'), 'cidade');
  assert.equal(temaDaPergunta('Em qual cidade você mora?'), 'cidade');
  assert.equal(temaDaPergunta('De onde você é?'), 'cidade');
  assert.equal(temaDaPergunta('Essa dor atrapalha sua rotina, o trabalho ou o sono?'), 'impacto na rotina');
  assert.equal(temaDaPergunta('Como essa dor tem impactado o seu dia a dia?'), 'impacto na rotina');
  assert.equal(temaDaPergunta('Isso afeta o seu trabalho?'), 'impacto na rotina');
  // não são destes temas
  assert.equal(temaDaPergunta('Onde dói?'), null);
  assert.equal(temaDaPergunta('Qual horário fica melhor pra você?'), null);
  assert.equal(temaDaPergunta('Posso te ajudar com mais alguma coisa?'), null);
});

test('tempo de dor: o paciente diz do jeito dele, antes mesmo de a Sofia perguntar', () => {
  for (const [fala, trecho] of [
    ['Oi, tenho uma hérnia de disco, dói há 3 anos e agora piorou', 'ha 3 anos'],
    ['faz uns 2 meses que eu sinto essa dor nas costas', 'faz uns 2 meses'],
    ['[áudio do cliente]: oi boa tarde eu tô com dor na coluna já faz um bom tempo, faz tempo mesmo', 'faz tempo'],
    ['dor desde janeiro, só piora', 'desde janeiro'],
    ['sinto dor desde o ano passado', 'desde o ano passado'],
    ['a dor tem uns 6 meses', '6 meses'],
    ['ha anos eu convivo com essa dor', 'ha anos'],
  ] as const) {
    const r = jaRespondidas([p(fala)]).find((x) => x.tema === 'tempo de dor');
    assert.ok(r, `deveria contar: ${fala}`);
    assert.match(r.trecho, new RegExp(trecho), fala);
    assert.equal(r.origem, 'conversa');
  }
});

test('tempo de dor: idade, prazo que vem e "um dia" NÃO são o tempo da dor', () => {
  for (const fala of [
    'tenho 52 anos e dor na lombar',
    'tenho 40 anos',
    'só recebo daqui 15 dias, posso marcar depois?',
    'dá pra marcar em 2 semanas?',
    'um dia eu levantei um peso e senti',
    'minha mãe tem 70 anos e quer consultar',
    'quanto custa a consulta?',
  ]) {
    assert.ok(!temas([p(fala)]).includes('tempo de dor'), `não deveria contar: ${fala}`);
  }
});

test('tempo de dor: a fala logo depois da pergunta (só dela) é a resposta; outra pergunta não é', () => {
  const respondeu = [ia('Entendi, Ana. E há quanto tempo você sente isso?'), p('uns 2 anos')];
  assert.ok(temas(respondeu).includes('tempo de dor'));
  const fugiu = [ia('Entendi, Ana. E há quanto tempo você sente isso?'), p('quanto custa a consulta?')];
  assert.ok(!temas(fugiu).includes('tempo de dor'));
  // pergunta dupla: a fala curta pode ter respondido só a outra metade
  const dupla = [ia('Onde dói e há quanto tempo?'), p('lombar')];
  assert.ok(!temas(dupla).includes('tempo de dor'));
});

test('cidade: "moro em", "sou de", "aqui em" valem; "sou de confiança" e "vim do Instagram" não', () => {
  for (const fala of [
    'moro em Marabá',
    'eu moro aqui em Parauapebas mesmo',
    'moro aqui',
    'Sou de Eldorado dos Carajás',
    'venho de Curionópolis, é longe?',
    '[áudio do cliente]: bom dia eu moro na cidade de Canaã dos Carajás e queria saber',
    'Moramos em Redenção',
  ]) {
    assert.ok(temas([p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
  for (const fala of [
    'sou de confiança, pode marcar',
    'vim do Instagram, vi o anúncio',
    'moro longe, será que compensa?',
    'tenho dor na lombar',
    'Boa tarde, queria o valor',
  ]) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
});

test('cidade: "moro em casa", "no sítio", "no centro" e bairro NÃO são cidade (achado da revisão)', () => {
  for (const fala of ['moro em casa própria', 'moro no sítio', 'moro em apartamento', 'moro no centro', 'moro na fazenda']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const resp of ['no centro', 'bairro Nova Esperança', 'em casa']) {
    assert.ok(!temas([ia('Em qual cidade você mora?'), p(resp)]).includes('cidade'), `não deveria contar: ${resp}`);
  }
});

test('tempo: "desde que horas vocês abrem?" e "antes de 2 semanas" NÃO são o tempo da dor (achado da revisão)', () => {
  for (const fala of ['desde que horas vocês abrem?', 'não consigo antes de 2 semanas', 'só depois de 3 meses']) {
    assert.ok(!temas([p(fala)]).includes('tempo de dor'), `não deveria contar: ${fala}`);
  }
});

test('confirmar a cidade que ele disse ("Você mora em Marabá, né?") não é repetir a pergunta; perguntar a cidade é', () => {
  const ja = jaRespondidas([p('moro em Marabá')]);
  assert.deepEqual(temasRepetidosNaResposta('Perfeito! Você mora em Marabá, né? Tenho terça às 16h.', ja), []);
  assert.deepEqual(temasRepetidosNaResposta('Em qual cidade você mora?', ja), ['cidade']);
});

test('2ª revisão: negação, "vim do Hospital", resposta que é dor, cortesia e idade por extenso NÃO contam', () => {
  for (const fala of ['Não moro aqui', 'nunca morei em Marabá', 'não sou daqui', 'Vim do Hospital Santa Rita, o médico indicou vocês', 'Sou da Unimed']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `cidade não deveria contar: ${fala}`);
  }
  assert.ok(!temas([ia('Qual é a sua cidade?'), p('sinto dor na lombar')]).includes('cidade'));
  assert.ok(!temas([ia('Qual é a sua cidade?'), p('Meu nome é João')]).includes('cidade'));
  for (const fala of ['Boa tarde, desculpa incomodar, queria saber o preço', 'não quero atrapalhar', 'se não for incomodar']) {
    assert.ok(!temas([p(fala)]).includes('impacto na rotina'), `rotina não deveria contar: ${fala}`);
  }
  for (const fala of ['tenho quarenta anos e dor na lombar', 'tenho trinta anos', 'preciso de 2 dias para pensar']) {
    assert.ok(!temas([p(fala)]).includes('tempo de dor'), `tempo não deveria contar: ${fala}`);
  }
  // e o que é de verdade continua contando
  assert.ok(temas([p('a dor me atrapalha muito no trabalho')]).includes('impacto na rotina'));
  assert.ok(temas([p('isso atrapalha demais')]).includes('impacto na rotina'));
  assert.ok(temas([p('minha dor é de 3 anos')]).includes('tempo de dor'));
});

test('2ª revisão: o trecho do cartão cita a chave que é cidade, não a que é lixo', () => {
  const r = jaRespondidas([p('oi')], { cidade: 'lombar', municipio: 'Parauapebas' }).find((x) => x.tema === 'cidade');
  assert.equal(r?.trecho, 'Parauapebas');
});

test('cidade: resposta curta logo depois da pergunta só dela conta; sim/não, preço e fala longa não', () => {
  assert.ok(temas([ia('Você mora aqui em Parauapebas?'), p('Parauapebas mesmo')]).includes('cidade'));
  assert.ok(temas([ia('Em qual cidade você mora?'), p('Marabá')]).includes('cidade'));
  assert.ok(!temas([ia('Em qual cidade você mora?'), p('quanto é a consulta')]).includes('cidade'));
  assert.ok(!temas([ia('Em qual cidade você mora?'), p('sim')]).includes('cidade'));
  assert.ok(!temas([ia('Em qual cidade você mora?'), p('lombar')].slice(0, 1)).includes('cidade'));
  assert.ok(!temas([ia('Onde dói e em qual cidade você mora?'), p('lombar')]).includes('cidade'));
});

test('cidade: no cartão só vale se for cidade (localização é onde dói)', () => {
  assert.ok(temas([p('oi')], { cidade: 'Marabá' }).includes('cidade'));
  assert.ok(!temas([p('oi')], { localizacao: 'lombar' }).includes('cidade'));
  assert.ok(!temas([p('oi')], { cidade: 'lombar do lado direito' }).includes('cidade'));
  const doCartao = jaRespondidas([p('oi')], { cidade: 'Marabá' }).find((r) => r.tema === 'cidade');
  assert.equal(doCartao?.origem, 'cartão');
  assert.equal(doCartao?.trecho, 'Marabá');
});

test('impacto na rotina: o que ele conta do dia a dia conta, e o fato do cartão também', () => {
  for (const fala of [
    'a dor atrapalha muito meu trabalho, sou pedreiro',
    'não consigo mais dormir direito',
    'eu acordo com dor de madrugada',
    'não consigo trabalhar mais, tô afastado',
    '[áudio do cliente]: tá me impedindo de brincar com meus filhos, não aguento mais',
  ]) {
    assert.ok(temas([p(fala)]).includes('impacto na rotina'), `deveria contar: ${fala}`);
  }
  assert.ok(temas([p('oi')], { impacto: 'não dorme' }).includes('impacto na rotina'));
  assert.ok(!temas([p('tenho dor na lombar há anos')]).includes('impacto na rotina'));
});

test('caso real: Sofia pergunta o tempo 3 vezes a quem já disse "há 3 anos" no primeiro áudio', () => {
  const conversa: Fala[] = [
    p('[áudio do cliente]: oi eu tenho hérnia de disco há 3 anos e já fiz fisioterapia mas não resolveu moro em Marabá'),
    ia('Oi! Que bom falar com você 😊 Como posso te chamar?'),
    p('Marcos'),
    ia('Prazer, Marcos! E há quanto tempo você sente essa dor?'),
    p('já falei, 3 anos'),
  ];
  const ja = jaRespondidas(conversa);
  assert.deepEqual(ja.map((r) => r.tema), ['tempo de dor', 'cidade']);
  // a resposta do modelo que pergunta de novo é pega, nos dois temas
  assert.deepEqual(temasRepetidosNaResposta('Entendi, Marcos. E há quanto tempo você sente essa dor?', ja), ['tempo de dor']);
  assert.deepEqual(temasRepetidosNaResposta('Me confirma: você mora em qual cidade? E desde quando dói?', ja).sort(), ['cidade', 'tempo de dor']);
  // a que usa a resposta e segue passa
  assert.deepEqual(temasRepetidosNaResposta('Três anos é bastante, Marcos. Tenho terça às 16h ou quarta às 9h, qual fica melhor?', ja), []);
  // pergunta de outro tema não é pega
  assert.deepEqual(temasRepetidosNaResposta('E onde mais dói, só na lombar?', ja), []);
});

test('sem evidência, nada: na dúvida a Sofia ainda pergunta', () => {
  assert.deepEqual(jaRespondidas([p('oi, queria saber o valor da consulta')]), []);
  assert.deepEqual(jaRespondidas([]), []);
  assert.deepEqual(temasRepetidosNaResposta('Há quanto tempo você sente essa dor?', []), []);
});

test('o bloco do prompt cita o que ele disse e proíbe a pergunta; vazio quando não há nada', () => {
  assert.equal(renderJaRespondido([]), '');
  const bloco = renderJaRespondido(jaRespondidas([p('dói há 3 anos'), p('moro em Marabá')]));
  assert.match(bloco, /<ja_respondido>/);
  assert.match(bloco, /TEMPO DE DOR: ele JÁ respondeu \(na conversa\): "ha 3 anos"/);
  assert.match(bloco, /NÃO pergunte "há quanto tempo"/);
  assert.match(bloco, /CIDADE: ele JÁ respondeu/);
  assert.match(bloco, /NÃO pergunte a cidade/);
});

test('a instrução de refazer diz o que ele respondeu e não manda inventar pergunta', () => {
  const ja = jaRespondidas([p('dói há 3 anos')]);
  const t = instrucaoRefazerSemPerguntaRepetida(['tempo de dor'], ja);
  assert.match(t, /instrução interna, não é fala do paciente/);
  assert.match(t, /tempo de dor \("ha 3 anos"\)/);
  assert.match(t, /SEM essa\(s\) pergunta\(s\)/);
});

test('<falta_para_agendar> tira o tempo e a cidade que ele já disse na conversa', () => {
  const ja = rotulosRespondidos(jaRespondidas([p('dói há 3 anos'), p('moro em Marabá')]));
  assert.deepEqual(ja, ['tempo de dor', 'cidade']);
  const sem = renderFaltaParaAgendar({ nome: 'Marcos', queixa: 'hérnia de disco' }, { jaRespondidos: ja });
  assert.doesNotMatch(sem, /tempo de dor/);
  assert.doesNotMatch(sem, /cidade/);
  assert.match(sem, /Ainda falta, nesta ordem: horário escolhido/);
  const com = renderFaltaParaAgendar({ nome: 'Marcos', queixa: 'hérnia de disco' });
  assert.match(com, /tempo de dor → cidade → horário escolhido/);
});

// ── no prompt do turno ──────────────────────────────────────────────────────────────────────────────────

const unit = { slug: 'unidade-de-teste', name: 'T', collectNameEnabled: false, personaEmojis: [], handoffKeywords: [] } as unknown as Unit;

/** A chave nasce DESLIGADA (automacoes.ts): o teste liga a unidade de teste, como a tela faria. */
function comChaveLigada<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env.PERGUNTA_JA_RESPONDIDA_SLUGS;
  if (valor === undefined) delete process.env.PERGUNTA_JA_RESPONDIDA_SLUGS;
  else process.env.PERGUNTA_JA_RESPONDIDA_SLUGS = valor;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.PERGUNTA_JA_RESPONDIDA_SLUGS;
    else process.env.PERGUNTA_JA_RESPONDIDA_SLUGS = antes;
  }
}
const conversa: Fala[] = [
  p('oi, dor na lombar há 3 anos, moro em Marabá'),
  ia('Entendi! E há quanto tempo você sente essa dor?'),
  p('já disse, 3 anos'),
];

test('o <ja_respondido> entra no prompt do turno (conversa) e o falta_para_agendar não cobra de novo', () =>
  comChaveLigada('unidade-de-teste', () => {
    const prompt = composeSystemPrompt({
      unit,
      historico: conversa,
      leadMemory: { facts: { nome: 'Marcos', queixa: 'lombar' } } as never,
    });
    assert.match(prompt, /<ja_respondido>[\s\S]*TEMPO DE DOR/);
    const falta = prompt.slice(prompt.indexOf('<falta_para_agendar>'), prompt.indexOf('</falta_para_agendar>'));
    assert.ok(falta.length > 0);
    assert.doesNotMatch(falta, /tempo de dor/);
    assert.doesNotMatch(falta, /cidade/);
  }));

test('o fato do cartão também vale no prompt (a cidade gravada)', () =>
  comChaveLigada('unidade-de-teste', () => {
    const prompt = composeSystemPrompt({
      unit,
      historico: [p('oi, dor na lombar'), ia('Oi! Qual seu nome?'), p('Marcos')],
      leadMemory: { facts: { nome: 'Marcos', queixa: 'lombar', cidade: 'Marabá' } } as never,
    });
    assert.match(prompt, /CIDADE: ele JÁ respondeu \(está no cartão\): "Marabá"/);
  }));

test('chave nasce DESLIGADA: sem ligar, nada de bloco nem de lista enxugada; ligada por "*" ou pelo slug, liga', () => {
  comChaveLigada(undefined, () => {
    assert.equal(perguntaJaRespondidaLigada('unidade-de-teste'), false);
    const prompt = composeSystemPrompt({ unit, historico: conversa, leadMemory: { facts: { nome: 'Marcos', queixa: 'lombar' } } as never });
    assert.doesNotMatch(prompt, /<ja_respondido>/);
    assert.match(prompt, /tempo de dor/);
  });
  comChaveLigada('outra-unidade', () => assert.equal(perguntaJaRespondidaLigada('unidade-de-teste'), false));
  comChaveLigada('unidade-de-teste', () => assert.equal(perguntaJaRespondidaLigada('unidade-de-teste'), true));
  comChaveLigada('*', () => assert.equal(perguntaJaRespondidaLigada('unidade-de-teste'), true));
});

// ── reprovação do sênior (#519) ─────────────────────────────────────────────────────────────────────────

test('E: depois de "há quanto tempo?" ou "atrapalha a rotina?", "sim", "ok", um nome, o aviso do Lite e convênio sem "?" NÃO respondem', () => {
  const lite = 'Você recebeu uma mensagem de mídia (ID da mensagem: 3EB0A1B2C3D4E5F6)';
  for (const fala of ['sim', 'ok', 'Ana', 'não sei', lite, 'vocês atendem unimed', 'aceitam convênio']) {
    assert.ok(!temas([ia('E há quanto tempo você sente essa dor?'), p(fala)]).includes('tempo de dor'), `tempo: ${fala}`);
    assert.ok(!temas([ia('Essa dor atrapalha sua rotina?'), p(fala)]).includes('impacto na rotina'), `rotina: ${fala}`);
  }
  // com conteúdo, responde
  for (const fala of ['uns 2 anos', '6 meses', 'desde janeiro', 'faz tempo', 'ontem']) {
    assert.ok(temas([ia('E há quanto tempo você sente essa dor?'), p(fala)]).includes('tempo de dor'), `tempo: ${fala}`);
  }
  for (const fala of ['no trabalho principalmente', 'não consigo dormir', 'pra sentar e levantar', 'atrapalha muito']) {
    assert.ok(temas([ia('Essa dor atrapalha sua rotina?'), p(fala)]).includes('impacto na rotina'), `rotina: ${fala}`);
  }
});

test('F: "moro perto do hospital", "no Maranhão/Pará", "na mesma rua", "em local afastado" NÃO são cidade; cidade de verdade é', () => {
  for (const fala of [
    'moro perto do hospital', 'moro no Maranhão', 'moro no Pará', 'moro na mesma rua', 'moro em local afastado',
    'moro em outra cidade', 'moro na capital', 'moramos no Tocantins', 'moro em MA', 'Sou do Maranhão',
  ]) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['moro em Marabá', 'moro em marabá mesmo', 'moro em Canaã dos Carajás e trabalho aqui', 'moro no Rio de Janeiro', 'moro em São Paulo', 'Sou de Eldorado dos Carajás']) {
    assert.ok(temas([p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
  assert.equal(jaRespondidas([p('moro em Marabá e trabalho em Parauapebas')]).find((r) => r.tema === 'cidade')?.trecho, 'moro em Marabá');
});

test('G: o tempo tem de ser DA DOR — "operei há 2 anos", "trabalho aqui faz 10 anos", "minha filha de 5 anos" não contam', () => {
  for (const fala of ['operei há 2 anos', 'trabalho nessa empresa faz 10 anos', 'minha filha de 5 anos', 'sou casada há 8 anos', 'moro aqui há 4 anos', 'meu filho nasceu há 3 meses']) {
    assert.ok(!temas([p(fala)]).includes('tempo de dor'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['dói há 2 anos', 'sinto dor nas costas faz 10 anos', 'a dor começou há uns 3 meses', 'tenho hérnia de disco desde 2019', 'dor na lombar há 6 meses', 'estou com dor desde janeiro']) {
    assert.ok(temas([p(fala)]).includes('tempo de dor'), `deveria contar: ${fala}`);
  }
});

test('o cartão lê pela gaveta canônica: tempo_de_dor e localizacao=cidade de verdade contam; localizacao=lombar não', () => {
  assert.ok(temas([p('oi')], { tempo_de_dor: '2 anos' }).includes('tempo de dor'));
  assert.ok(temas([p('oi')], { localizacao: 'Imperatriz' }).includes('cidade'));
  assert.ok(!temas([p('oi')], { localizacao: 'lombar' }).includes('cidade'));
});

// ── 3ª rodada do sênior (#519) ────────────────────────────────────────────────────────────────────────

test('3: "mora" na 3ª pessoa NÃO é a cidade do paciente; só a 1ª pessoa', () => {
  for (const fala of ['minha filha mora em São Paulo', 'meu marido mora em Marabá', 'ela mora em Imperatriz', 'minha mãe está morando em Belém']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['moro em Marabá', 'estou morando em Imperatriz', 'tô morando em Parauapebas', 'resido em Canaã dos Carajás', 'moramos em Redenção']) {
    assert.ok(temas([p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
});

test('4: "Vim de Uber", "sou de Deus", "Aqui da Igreja" NÃO viram cidade', () => {
  for (const fala of ['Vim de Uber', 'sou de Deus', 'Aqui da Igreja', 'Sou de Jesus', 'Vim da Prefeitura', 'venho de Uber']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  assert.ok(temas([p('Sou de Eldorado dos Carajás')]).includes('cidade'));
});

test('5: "Ana", "Josiane", "Kelly", "Dona Maria", "Ombros" em resposta a "Em qual cidade você mora?" NÃO viram cidade', () => {
  for (const fala of ['Ana', 'Josiane', 'Kelly', 'Dona Maria', 'Seu José', 'Lombar (L4-L5)', 'João Pedro', 'joelhos', 'hérnia de disco', 'Ombros']) {
    assert.ok(!temas([ia('Em qual cidade você mora?'), p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['Marabá', 'Canaã dos Carajás', 'Lucas do Rio Verde', 'alta floresta']) {
    assert.ok(temas([ia('Em qual cidade você mora?'), p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
});

test('6: a resposta refeita não pode trazer horário novo nem vencido; repetir os do rascunho pode', () => {
  const agora = '2026-11-27T10:00';
  const rascunho = 'Tenho terça 01/12 às 16h ou quarta 02/12 às 9h. E há quanto tempo você sente essa dor?';
  assert.equal(refeitaTrazHorarioNovo(rascunho, 'Três anos é bastante. Tenho terça 01/12 às 16h ou quarta 02/12 às 9h, qual prefere?', agora), false);
  assert.equal(refeitaTrazHorarioNovo(rascunho, 'Três anos é bastante. Tenho quinta 03/12 às 14h, pode ser?', agora), true);
  assert.equal(refeitaTrazHorarioNovo(rascunho, 'Três anos é bastante. Tenho terça 01/12 às 17h, pode ser?', agora), true);
  assert.equal(refeitaTrazHorarioNovo('E há quanto tempo dói?', 'Entendi! Tenho amanhã às 8h, pode ser?', agora), true);
  assert.equal(refeitaTrazHorarioNovo('Tenho sexta 27/11 às 8h. Há quanto tempo?', 'Tenho sexta 27/11 às 8h, pode ser?', agora), true); // já passou
  assert.equal(refeitaTrazHorarioNovo('E há quanto tempo dói?', 'Entendi, três anos é bastante. Onde mais dói?', agora), false);
  assert.match(instrucaoRefazerSemPerguntaRepetida(['tempo de dor'], jaRespondidas([p('dói há 3 anos')])), /NÃO ofereça horário novo/);
});

test('nits: "a 2 anos" sem h, "há 5 anos" depois da cidade, bairro "Vila Nova"', () => {
  assert.ok(temas([p('tenho dor na coluna a 2 anos')]).includes('tempo de dor'));
  assert.ok(!temas([p('posso pagar daqui a 2 meses')]).includes('tempo de dor'));
  assert.equal(jaRespondidas([p('moro em Canaã dos Carajás há 5 anos')]).find((r) => r.tema === 'cidade')?.trecho, 'moro em Canaã dos Carajás');
  assert.ok(!temas([p('moro na Vila Nova')]).includes('cidade'));
  assert.ok(!temas([p('moro no Jardim Tropical')]).includes('cidade'));
  assert.ok(temas([p('moro em Vila Velha')]).includes('cidade'));
});

test('4ª rodada: "Sou da Assembleia de Deus" não é cidade; palavra solta que não é cidade conhecida, na dúvida, não aceita', () => {
  for (const fala of ['Sou da Assembleia de Deus', 'sou da Congregação Cristã', 'Sou da Paróquia São José']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  // uma palavra desconhecida pode ser o nome dele; com "moro em" é explícito e vale
  assert.ok(!temas([ia('Em qual cidade você mora?'), p('Xambioá')]).includes('cidade'));
  assert.ok(temas([p('moro em Xambioá')]).includes('cidade'));
  assert.ok(temas([ia('Em qual cidade você mora?'), p('Parauapebas')]).includes('cidade'));
  assert.ok(temas([ia('Em qual cidade você mora?'), p('Santa Inês')]).includes('cidade'));
});

test('4ª rodada: "moro em não informado" e placeholders no "moro em" também não valem', () => {
  for (const fala of ['moro em não sei onde', 'moro em outra cidade', 'moro no interior']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), fala);
  }
});

// ── 5ª rodada do sênior (#519) ────────────────────────────────────────────────────────────────────────

test('"sou da Vale", "sou do TJMA", "Sou da IJ CODE", "somos da Doce Amor Confeitaria", "somos de Minas" NÃO são cidade; com artigo só cidade conhecida', () => {
  for (const fala of ['Sou da Vale', 'sou do TJMA', 'Sou da IJ CODE', 'somos da Doce Amor Confeitaria', 'somos de Minas', 'Sou de IJ CODE', 'Sou do Sindicato']) {
    assert.ok(!temas([p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['Sou de Marabá', 'sou de Eldorado dos Carajás', 'Sou do Rio de Janeiro', 'Sou de Xambioá']) {
    assert.ok(temas([p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
});

test('nit: "hoje" não é "há quanto tempo"; "não quero atrapalhar seu trabalho" não é a pergunta da rotina', () => {
  assert.ok(!temas([ia('E há quanto tempo você sente essa dor?'), p('hoje')]).includes('tempo de dor'));
  assert.ok(temas([ia('E há quanto tempo você sente essa dor?'), p('desde ontem')]).includes('tempo de dor'));
  const ja = jaRespondidas([p('a dor me atrapalha muito no trabalho')]);
  assert.deepEqual(temasRepetidosNaResposta('Não quero atrapalhar seu trabalho, posso te ligar agora?', ja), []);
  assert.deepEqual(temasRepetidosNaResposta('Para não atrapalhar sua rotina, qual horário fica melhor?', ja), []);
  assert.deepEqual(temasRepetidosNaResposta('Essa dor atrapalha seu trabalho?', ja), ['impacto na rotina']);
  assert.deepEqual(temasRepetidosNaResposta('Como essa dor tem atrapalhado sua rotina?', ja).length, 1);
});

// ── 6ª rodada do sênior (#519) ────────────────────────────────────────────────────────────────────────

test('6: logo depois de "Qual sua cidade?", fala que abre com sou/somos/venho passa pelas MESMAS regras de cidade', () => {
  const pergunta = ia('Qual sua cidade?');
  for (const fala of ['Sou da Vale', 'sou do TJMA', 'somos de Minas', 'Sou do Maranhão', 'somos do Pará', 'Sou da Polícia', 'Sou do Interior', 'Sou da IJ CODE', 'não moro aqui', 'moro em casa']) {
    assert.ok(!temas([pergunta, p(fala)]).includes('cidade'), `não deveria contar: ${fala}`);
  }
  for (const fala of ['Sou de Marabá', 'moro em Parauapebas', 'somos de Canaã dos Carajás', 'Sou do Rio de Janeiro']) {
    assert.ok(temas([pergunta, p(fala)]).includes('cidade'), `deveria contar: ${fala}`);
  }
});

// ── mais temas, só no aviso do prompt: onde dói e melhor dia ou turno (vocabulário fechado) ────────────────

const oQue = (falas: Fala[], fatos?: Record<string, unknown>) => jaRespondidas(falas, fatos).filter((r) => r.tema === 'onde dói' || r.tema === 'melhor dia ou turno');

test('onde dói: a região dita com palavra de dor vale, em qualquer fala, e fica só no aviso', () => {
  const r = oQue([p('oi, tenho dor na lombar e quero saber o valor'), ia('Claro! Qual seu nome?'), p('Marcos')]);
  assert.equal(r.length, 1);
  assert.equal(r[0].tema, 'onde dói');
  assert.equal(r[0].soNoAviso, true);
  assert.equal(r[0].termo, 'lombar');
  assert.equal(r[0].via, 'solta');
  assert.equal(r[0].trecho, 'lombar');
  assert.deepEqual(oQue([p('hérnia de disco na cervical e dor no ombro')]).map((x) => x.trecho), ['cervical e ombro']);
});

test('onde dói: logo depois de "onde dói?" a região sozinha vale; sem a pergunta, a região sem palavra de dor não vale', () => {
  const r = oQue([p('oi, quero marcar'), ia('Oi! Onde você sente a dor?'), p('lombar')]);
  assert.equal(r.length, 1);
  assert.equal(r[0].via, 'direta');
  assert.deepEqual(oQue([p('a ressonância falou da lombar')]), []);
  assert.deepEqual(oQue([ia('Onde dói?'), p('lombar, e o preço?')]), []); // fala que também pergunta: na dúvida, não conta
  assert.deepEqual(oQue([ia('Onde dói?'), p('qual o valor?')]), []);
});

test('onde dói: "coluna", "costas", "perna" não dizem a região; negação, outra pessoa e cirurgia também não', () => {
  for (const fala of [
    'tenho dor na coluna',
    'dor nas costas faz tempo',
    'sinto formigamento na perna',
    'não é na lombar, é só dor de cabeça',
    'sem dor no joelho, só no quadril? não',
    'minha mãe tem dor no joelho',
    'operei a lombar em 2019 e tenho dor',
    'qual o valor da consulta?',
  ]) {
    const achou = oQue([p(fala)]).map((x) => x.termo);
    assert.ok(!achou.includes('lombar') && !achou.includes('joelho') || fala.startsWith('sem dor'), `não devia reconhecer: ${fala} -> ${achou}`);
  }
  assert.deepEqual(oQue([p('tenho dor na coluna'), p('dor nas costas'), p('formigamento na perna')]), []);
  assert.deepEqual(oQue([p('não é na lombar')]), []);
  assert.deepEqual(oQue([p('minha mãe tem dor no joelho')]), []);
  assert.deepEqual(oQue([p('operei a lombar e ainda tenho dor')]), []);
});

test('onde dói: o cartão vale só com região de verdade (localizacao=lombar sim; cidade ou diagnóstico, não)', () => {
  const r = oQue([p('oi')], { localizacao: 'cervical' });
  assert.equal(r.length, 1);
  assert.equal(r[0].origem, 'cartão');
  assert.equal(r[0].via, 'cartao');
  assert.deepEqual(oQue([p('oi')], { localizacao: 'Imperatriz' }), []);
  assert.deepEqual(oQue([p('oi')], { queixa: 'hérnia de disco' }), []);
});

test('melhor dia ou turno: só a resposta logo depois da pergunta da Sofia vale', () => {
  for (const [pergunta, resposta, termo] of [
    ['Prefere manhã ou tarde?', 'tarde', 'tarde'],
    ['Qual dia fica melhor pra você?', 'terça-feira', 'terça'],
    ['Qual o melhor turno?', 'de manhã', 'manhã'],
    ['Que dia fica melhor?', 'sábado de manhã', 'manhã'],
    ['Qual o melhor dia?', 'qualquer dia', 'qualquer'],
    ['Qual o melhor dia?', 'tanto faz', 'qualquer'],
  ] as const) {
    const r = oQue([p('quero marcar'), ia(pergunta), p(resposta)]);
    assert.equal(r.length, 1, `${pergunta} / ${resposta}`);
    assert.equal(r[0].tema, 'melhor dia ou turno');
    assert.equal(r[0].termo, termo);
    assert.equal(r[0].soNoAviso, true);
  }
});

test('melhor dia ou turno: dito solto, cumprimento, negação, trabalho, outra pessoa e "qual desses horários?" NÃO valem', () => {
  assert.deepEqual(oQue([p('boa tarde, quero marcar na terça de manhã')]), []);
  assert.deepEqual(oQue([ia('Qual dia fica melhor?'), p('boa tarde')]), []);
  assert.deepEqual(oQue([ia('Qual dia fica melhor?'), p('boa noite!')]), []);
  assert.deepEqual(oQue([ia('Prefere manhã ou tarde?'), p('não posso de manhã')]), []);
  assert.deepEqual(oQue([ia('Prefere manhã ou tarde?'), p('trabalho de tarde')]), []);
  assert.deepEqual(oQue([ia('Qual o melhor dia?'), p('minha filha só pode na quarta')]), []);
  assert.deepEqual(oQue([ia('Qual desses horários fica melhor?'), p('terça')]), []);
  assert.deepEqual(oQue([ia('Qual o melhor dia?'), p('queria uma segunda opinião')]), []);
  assert.deepEqual(oQue([ia('Qual o melhor dia?'), p('qual o valor?')]), []);
});

test('melhor dia ou turno: depois que a Sofia ofereceu horário a partir da preferência, ela já foi usada: não vale mais', () => {
  const usada = [ia('Prefere manhã ou tarde?'), p('tarde'), ia('Tenho terça às 15h ou quarta às 16:30. Qual prefere?'), p('nenhum desses')];
  assert.deepEqual(oQue(usada), []);
  assert.equal(oQue(usada.slice(0, 2)).length, 1);
  // se ele mudou de ideia, vale a mais recente
  const mudou = oQue([ia('Prefere manhã ou tarde?'), p('tarde'), ia('Certo. E qual o melhor dia?'), p('sexta')]);
  assert.equal(mudou.length, 1);
  assert.equal(mudou[0].termo, 'sexta');
});

test('a TRAVA (camada 2) não muda: onde dói e melhor dia ou turno nunca fazem a resposta ser refeita', () => {
  const ja = jaRespondidas([p('dor na lombar'), ia('Prefere manhã ou tarde?'), p('tarde')]);
  assert.deepEqual(ja.map((r) => r.tema), ['onde dói', 'melhor dia ou turno']);
  assert.deepEqual(temasRepetidosNaResposta('Onde dói? Prefere manhã ou tarde?', ja), []);
  // os 3 temas de hoje continuam sendo vistos, e só eles
  const com3 = jaRespondidas([p('dor na lombar há 3 anos'), ia('Prefere manhã ou tarde?'), p('tarde')]);
  assert.deepEqual(temasRepetidosNaResposta('Onde dói? E há quanto tempo sente essa dor?', com3), ['tempo de dor']);
  // `soNoAviso` fora da lista que a trava recebe (mesmo que a pergunta fosse reconhecida)
  assert.deepEqual(
    temasRepetidosNaResposta('Há quanto tempo?', [{ tema: 'tempo de dor', trecho: 'x', origem: 'conversa', soNoAviso: true }]),
    [],
  );
});

test('quem não tem os temas novos recebe exatamente o que recebia (a ordem e o conteúdo dos 3 antigos não mudam)', () => {
  const antes = jaRespondidas([p('dói há 3 anos'), p('moro em Marabá'), p('não consigo trabalhar')]);
  assert.deepEqual(antes, [
    { tema: 'tempo de dor', trecho: 'ha 3 anos', origem: 'conversa' },
    { tema: 'cidade', trecho: 'moro em Marabá', origem: 'conversa' },
    { tema: 'impacto na rotina', trecho: 'nao consigo trabalhar', origem: 'conversa' },
  ]);
  const comNovo = jaRespondidas([p('dói há 3 anos na lombar'), p('moro em Marabá')]);
  assert.deepEqual(comNovo.map((r) => r.tema), ['tempo de dor', 'cidade', 'onde dói']);
});

test('o aviso do prompt cita os temas novos e a lista tira a "queixa" (onde dói), sem tocar no horário', () => {
  const ja = jaRespondidas([p('dor na lombar'), ia('Prefere manhã ou tarde?'), p('tarde')]);
  const bloco = renderJaRespondido(ja);
  assert.match(bloco, /ONDE DÓI: ele JÁ respondeu \(na conversa\): "lombar"\. NÃO pergunte onde dói/);
  assert.match(bloco, /MELHOR DIA OU TURNO: ele JÁ respondeu \(na conversa\): "tarde"\. NÃO pergunte de novo o melhor dia/);
  assert.deepEqual(rotulosRespondidos(ja), ['queixa']);
  const lista = renderFaltaParaAgendar({ nome: 'Marcos' }, { jaRespondidos: rotulosRespondidos(ja) });
  assert.doesNotMatch(lista, /queixa/);
  assert.match(lista, /horário escolhido/);
});

test('CHAVE DESLIGADA: com onde dói e turno ditos, o prompt não ganha aviso nem perde item da lista; ligada, ganha', () => {
  const historico: Fala[] = [p('oi, tenho dor na lombar'), ia('Oi! Prefere manhã ou tarde?'), p('tarde')];
  const facts = { nome: 'Marcos' } as never;
  const desligado = comChaveLigada(undefined, () => composeSystemPrompt({ unit, historico, leadMemory: { facts } as never }));
  assert.doesNotMatch(desligado, /<ja_respondido>/);
  assert.doesNotMatch(desligado, /ONDE DÓI: ele JÁ respondeu/);
  assert.match(desligado, /pergunte onde dói/);
  const outraUnidade = comChaveLigada('outra-unidade', () => composeSystemPrompt({ unit, historico, leadMemory: { facts } as never }));
  assert.equal(outraUnidade, desligado);
  const ligado = comChaveLigada('unidade-de-teste', () => composeSystemPrompt({ unit, historico, leadMemory: { facts } as never }));
  assert.match(ligado, /<ja_respondido>[\s\S]*ONDE DÓI: ele JÁ respondeu[\s\S]*MELHOR DIA OU TURNO/);
  const falta = ligado.slice(ligado.indexOf('<falta_para_agendar>'), ligado.indexOf('</falta_para_agendar>'));
  assert.doesNotMatch(falta, /pergunte onde dói/);
  // a resposta do grafo: sem aviso (lista vazia) a trava não existe, qualquer que seja a resposta
  assert.deepEqual(temasRepetidosNaResposta('Onde dói? Prefere manhã ou tarde? Há quanto tempo?', []), []);
  assert.equal(renderJaRespondido([]), '');
  assert.deepEqual(rotulosRespondidos([]), []);
});

// ── achados da revisão (/code-review high) ─────────────────────────────────────────────────────────────

test('revisão: pergunta da DOR ("piora de tarde ou à noite?") e da MORADIA ("em que região você mora?") não são as perguntas dos temas novos', () => {
  assert.deepEqual(oQue([ia('A dor piora de tarde ou à noite?'), p('à noite')]), []);
  assert.deepEqual(oQue([ia('Qual período do dia a dor é pior?'), p('de manhã')]), []);
  assert.deepEqual(oQue([ia('Qual dia a dor começou?'), p('segunda')]), []);
  assert.deepEqual(oQue([ia('Em que região você mora?'), p('perto do quadril')]), []);
  assert.deepEqual(oQue([ia('Qual a região da cidade?'), p('lombar')]), []);
  // as perguntas de verdade continuam valendo
  assert.equal(oQue([ia('Qual o melhor dia pra você vir?'), p('quinta')]).length, 1);
  assert.equal(oQue([ia('Em que região da coluna é a dor?'), p('lombar')]).length, 1);
});

test('revisão: "mais tarde eu falo", "hoje à noite", "amanhã de manhã", "é tarde" e fala longa não são o turno de preferência', () => {
  for (const fala of ['mais tarde eu te falo', 'hoje à noite', 'amanhã de manhã', 'já é tarde', 'tarde demais', 'pode ser, mas só consigo ver isso na semana que vem de tarde mesmo, ok']) {
    assert.deepEqual(oQue([ia('Qual o melhor dia pra você?'), p(fala)]), [], fala);
  }
});

test('revisão: "não tenho dor na lombar, é só no ombro" tira a lombar; vale a região mais recente, não a primeira', () => {
  assert.deepEqual(oQue([p('não tenho dor na lombar, é só dor no ombro')]).map((x) => x.trecho), ['ombro']);
  assert.deepEqual(oQue([p('não sinto dor na lombar')]), []);
  const r = oQue([p('tive dor no joelho ano passado'), ia('Onde você sente a dor agora?'), p('na lombar')]);
  assert.equal(r.length, 1);
  assert.equal(r[0].trecho, 'lombar');
  assert.equal(r[0].via, 'direta');
});

test('revisão: "às 15 horas" e "às 3" também contam como horário oferecido (a preferência já foi usada)', () => {
  const base = [ia('Prefere manhã ou tarde?'), p('tarde'), ia('Tenho às 15 horas ou às 16 horas.'), p('não rola'), ia('Qual o melhor dia?')];
  assert.deepEqual(oQue(base), []);
  assert.equal(oQue(base.slice(0, 2)).length, 1);
});
