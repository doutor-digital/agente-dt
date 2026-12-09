import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as modulo from './frase-repetida.js';
import {
  analiseDoSeco,
  conferirFrasesRepetidas,
  fraseRepetidaEstado,
  fraseRepetidaRegistra,
  frasesRepetidas,
  marcadoresDeAgenda,
  pacientePerguntou,
  semAsFrases,
  similaridade,
} from './frase-repetida.js';
import type { Fala } from './repeticao.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

// Fixtures inventadas: nenhum paciente, nenhum texto de conversa real.
const SLUG = 'doutor-hernia-teste';
const ia = (texto: string): Fala => ({ papel: 'ia', texto });
const pa = (texto: string): Fala => ({ papel: 'paciente', texto });
const OFERTA = 'Posso seguir e marcar a consulta pra terça-feira, 10h ou 16h?';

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

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a chave existe no catálogo com modo seco, nasce DESLIGADA e Caxias/Petrópolis nunca registram', () => {
  const a = AUTOMACOES.find((x) => x.id === 'frase-repetida');
  assert.ok(a, 'automação cadastrada');
  assert.equal(a.chave, 'FRASE_REPETIDA_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.risco, 'comportamento');
  assert.deepEqual(verificarCatalogo(), []);
  comChave(undefined, () => {
    assert.equal(fraseRepetidaEstado(SLUG), 'desligado');
    assert.equal(fraseRepetidaRegistra(SLUG), false);
  });
  comChave('*', () => {
    assert.equal(fraseRepetidaEstado(SLUG), 'ligado');
    assert.equal(fraseRepetidaRegistra(SLUG), true);
    assert.equal(fraseRepetidaEstado('doutor-hernia-caxias'), 'desligado');
    assert.equal(fraseRepetidaRegistra('doutor-hernia-petropolis'), false);
  });
  // estado gravado na tela como «seco»: registra
  _semearParaTeste([{ slug: SLUG, automacao: 'frase-repetida', estado: 'seco' }]);
  try {
    assert.equal(fraseRepetidaEstado(SLUG), 'seco');
    assert.equal(fraseRepetidaRegistra(SLUG), true);
  } finally {
    _esquecerOBancoParaTeste();
  }
});

// ── o caso real: o fecho que volta ────────────────────────────────────────────────────────────────────────────────────

const FALAS_DO_FECHO: Fala[] = [
  ia(`Entendi, a dor atrapalha bastante. ${OFERTA}`),
  pa('depois eu vejo'),
  ia('Sem pressa! Me conta há quanto tempo você sente essa dor nas costas?'),
  pa('uns dois meses'),
];

test('o fecho que volta depois de outras trocas é detectado, e o passo do rastro não leva texto de ninguém', () => {
  const texto = `Dois meses é bastante tempo, vale cuidar. ${OFERTA}\n[[botoes: Terça 10h | Terça 16h]]`;
  const a = analiseDoSeco({ texto, falas: FALAS_DO_FECHO });
  assert.ok(a);
  assert.equal(a.motivo, 'pergunta repetida');
  assert.equal(a.frases, 1);
  assert.ok(a.palavrasQueSairiam > 0 && a.palavrasQueSairiam < a.palavrasNoTotal);
  assert.ok(a.similaridadeMaxima >= 0.8);
  assert.match(a.titulo, /^🔁 seco: repetiria — pergunta repetida \(1 frase\); cortaria \d+ de \d+ palavras$/);
  const registro = JSON.stringify(a);
  for (const pedaco of ['terça', 'Terça', 'consulta', 'dor', 'meses', 'marcar']) assert.ok(!registro.includes(pedaco), `o registro não pode citar «${pedaco}»`);
});

test('o resto sem conteúdo é dito como tal (não como «resposta toda»)', () => {
  const a = analiseDoSeco({ texto: `${OFERTA} Ok!`, falas: FALAS_DO_FECHO });
  assert.ok(a);
  assert.equal(a.palavrasQueSairiam, 0);
  assert.match(a.titulo, /o resto ficaria sem conteúdo/);
});

test('resposta toda repetida: registra que «ficaria como veio» (0 palavras cortadas)', () => {
  const a = analiseDoSeco({ texto: OFERTA, falas: FALAS_DO_FECHO });
  assert.ok(a);
  assert.equal(a.palavrasQueSairiam, 0);
  assert.match(a.titulo, /ficaria como veio/);
});

test('sem repetição (frase nova) não há o que registrar', () => {
  assert.equal(analiseDoSeco({ texto: 'Dois meses é bastante tempo. A dor piora quando você fica sentado por muito tempo ou levanta da cadeira?', falas: FALAS_DO_FECHO }), null);
  assert.equal(analiseDoSeco({ texto: '', falas: FALAS_DO_FECHO }), null);
  assert.equal(analiseDoSeco({ texto: OFERTA, falas: [] }), null);
});

// ── as exceções do sênior (rodada 3), uma a uma ───────────────────────────────────────────────────────────────────────

test('(:126) a MESMA oferta com outro dia ou outra hora NÃO é repetição', () => {
  const falas = [ia(`Entendi, a dor atrapalha bastante. ${OFERTA}`), pa('terça não consigo, trabalho o dia todo')];
  // outro DIA, mesmas horas (similaridade das palavras passa de 0,8: é o caso do sênior)
  const quinta = 'Sem problema, entendo que a semana está corrida por causa do trabalho! Posso seguir e marcar a consulta pra quinta-feira, 10h ou 16h?\n[[botoes: Quinta 10h | Quinta 16h]]';
  assert.ok(similaridade('Posso seguir e marcar a consulta pra quinta-feira, 10h ou 16h?', OFERTA) >= 0.8, 'a conta de palavras sozinha acharia repetição');
  assert.deepEqual(frasesRepetidas({ texto: quinta, falas }), []);
  assert.equal(analiseDoSeco({ texto: quinta, falas }), null);
  // outra HORA (uma hora nova), mesmo dia
  const f2 = [ia(`Que bom! ${OFERTA}`), pa('16h')];
  assert.deepEqual(frasesRepetidas({ texto: 'Poxa, o horário das 16h acabou de ser preenchido por outra pessoa agora há pouco. Posso seguir e marcar a consulta pra terça-feira, 10h ou 17h?', falas: f2 }), []);
  // a MESMA oferta, com os mesmos dia e horas, segue sendo repetição
  assert.equal(frasesRepetidas({ texto: `Posso seguir e marcar a consulta pra TERÇA-FEIRA, às 10h ou às 16h?`, falas }).length, 1);
  assert.deepEqual([...marcadoresDeAgenda('terça-feira, 10h ou 16h30, dia 04/11')].sort(), ['04/11', '10:00', '16:30', 'terca']);
  assert.deepEqual([...marcadoresDeAgenda('dia 4/11 às 10h 16h')].sort(), ['04/11', '10:00', '16:00']);
});

test('(:120) pergunta do paciente SEM «?» conta como pergunta: a explicação repetida não é registrada, só a pergunta da Sofia', () => {
  const expl = 'A consulta dura cerca de 40 minutos e é feita com o especialista da unidade.';
  const falas = [ia(`${expl} Prefere de manhã ou à tarde?`), pa('manhã'), ia('Tenho terça às 9h ou quarta às 10h, qual fica melhor pra você?'), pa('quanto tempo dura mesmo a consulta')];
  assert.equal(pacientePerguntou('quanto tempo dura mesmo a consulta'), true);
  assert.deepEqual(frasesRepetidas({ texto: `Boa pergunta! ${expl} Consegue vir na terça às 9h?`, falas }), []);
  // sem «?» e sem palavra interrogativa («pode ser às 9» é aceite, não pergunta): a conferência segue valendo
  assert.equal(pacientePerguntou('pode ser às 9'), false);
  assert.equal(pacientePerguntou('aceita cartão'), true);
  assert.equal(pacientePerguntou('Tem sim, terça fica bom'), false, 'resposta, não pergunta');
  assert.equal(pacientePerguntou('Como falei, terça'), false);
  assert.equal(pacientePerguntou('Sim, e como é a consulta'), true);
  // a pergunta REPETIDA da Sofia ainda é registrada mesmo quando ele perguntou outra coisa (só a explicação, que é resposta, fica de fora)
  assert.deepEqual(frasesRepetidas({ texto: `${expl} Prefere de manhã ou à tarde?`, falas }), ['Prefere de manhã ou à tarde?']);
});

test('(:70) pedido de NOME em qualquer redação é isento; o de outra pessoa também', () => {
  for (const pedido of [
    'Pra eu deixar reservado, me diz o nome de quem vai fazer a consulta?',
    'Pra eu deixar o horário reservado, qual o nome do paciente que vai ser atendido?',
    'Para eu reservar o horário certinho, como posso te chamar por aqui?',
    'Para fazer a reserva do horário, qual é o seu nome completo mesmo?',
  ]) {
    const falas = [ia('Tenho terça às 10h ou às 16h. Qual fica melhor?'), pa('10h'), ia(pedido), pa('aceita cartão')];
    assert.deepEqual(frasesRepetidas({ texto: `Aceitamos cartão de crédito e débito, sim! ${pedido}`, falas }), [], pedido);
  }
});

test('(:61) «sua sessão» e o comparecimento são isentos como «sua consulta» (lembretes automáticos)', () => {
  const lembrete = 'Olá! A sua sessão é na segunda-feira.\nHorário: 14:30\nEstá tudo certo para o seu comparecimento?';
  for (const f of ['A sua sessão é na segunda-feira, dia de atendimento.', 'Está tudo certo para o seu comparecimento hoje?', 'A sua consulta de hoje é às 14:30 horas no consultório.']) {
    const falas = [ia(`${f} Qualquer coisa me avise por aqui.`), pa('Sim'), ia('Combinado, até logo então!'), pa('Bom dia')];
    assert.deepEqual(frasesRepetidas({ texto: f, falas }), [], f);
  }
  assert.deepEqual(frasesRepetidas({ texto: lembrete, falas: [ia(lembrete), pa('Ok')] }), []);
});

// ── o que já era isento segue isento ─────────────────────────────────────────────────────────────────────────────────

test('turno que marcou, valor, endereço, link, botões, urgência e pedido para repetir: nada a registrar', () => {
  const falas = (frase: string): Fala[] => [ia(frase), pa('hum'), ia('Certo, me conta mais sobre a sua dor nas costas, por favor.'), pa('ainda não sei')];
  const casos = [
    'A consulta sai por R$ 250 se você antecipar o sinal pelo Pix agora mesmo.',
    'A clínica fica na Rua das Flores, 123, centro, perto da praça principal da cidade.',
    'Segue o link para você ver a localização https://maps.exemplo.test/clinica no mapa.',
    'Se aparecer perda de força nas pernas procure o pronto-socorro mais próximo agora.',
  ];
  for (const c of casos) assert.deepEqual(frasesRepetidas({ texto: c, falas: falas(c) }), [], c);
  assert.deepEqual(frasesRepetidas({ texto: OFERTA, falas: falas(OFERTA), consultaMarcada: true }), []);
  assert.deepEqual(frasesRepetidas({ texto: OFERTA, falas: [ia(OFERTA), pa('não entendi, pode repetir?')] }), []);
  assert.deepEqual(frasesRepetidas({ texto: `Claro! ${OFERTA}`, falas: [ia(`Que bom! ${OFERTA}`), pa('quais eram os horários mesmo')] }), [], 'pediu a oferta de novo (sem «?»)');
  assert.deepEqual(frasesRepetidas({ texto: '[[botoes: Terça 10h | Terça 16h]]', falas: falas('[[botoes: Terça 10h | Terça 16h]]') }), []);
  assert.deepEqual(frasesRepetidas({ texto: 'Perfeito, Ana!', falas: falas('Perfeito, Ana!') }), []);
});

test('conferirFrasesRepetidas devolve a similaridade e frasesRepetidas só o texto; semAsFrases devolve o texto como veio quando tudo era repetição', () => {
  const r = conferirFrasesRepetidas({ texto: OFERTA, falas: FALAS_DO_FECHO });
  assert.equal(r.length, 1);
  assert.equal(r[0]!.similaridade, 1);
  assert.deepEqual(frasesRepetidas({ texto: OFERTA, falas: FALAS_DO_FECHO }), [OFERTA]);
  assert.equal(semAsFrases(OFERTA, [OFERTA]), OFERTA);
  assert.equal(semAsFrases('Texto qualquer.', []), 'Texto qualquer.');
});

// ── SECO: a resposta é a de hoje, byte a byte ──────────────────────────────────────────────────────────────────────────

test('SECO não muda nada: a análise não altera o texto nem as falas, e este módulo não tem como cortar ou refazer', () => {
  const falas = JSON.parse(JSON.stringify(FALAS_DO_FECHO)) as Fala[];
  const texto = `Dois meses é bastante tempo, vale cuidar. ${OFERTA}\n[[botoes: Terça 10h | Terça 16h]]`;
  const antes = { texto, falas: JSON.stringify(falas) };
  Object.freeze(falas);
  for (const f of falas) Object.freeze(f);
  const a = analiseDoSeco({ texto, falas });
  assert.ok(a);
  assert.equal(texto, antes.texto);
  assert.equal(JSON.stringify(falas), antes.falas);
  // nenhuma função do módulo refaz com o modelo: a versão que cortava e refazia (`resolverFraseRepetida`) NÃO está aqui
  assert.equal('resolverFraseRepetida' in modulo, false);
  assert.equal('instrucaoRefazerSemFraseRepetida' in modulo, false);
  assert.equal('fraseRepetidaLigada' in modulo, false);
});

test('SECO no grafo: o bloco só registra um passo — não escreve em textoFinal nem em response.content, não refaz com o modelo e não solta a declaração', () => {
  const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  const ini = graph.indexOf('// Frase repetida, SÓ EM SECO');
  const fim = graph.indexOf('// Mandou só um áudio, foto ou arquivo');
  assert.ok(ini > 0 && fim > ini, 'o bloco da frase repetida está no grafo');
  const bloco = graph.slice(ini, fim);
  assert.match(bloco, /analiseDoSeco\(/);
  assert.match(bloco, /recorder\.step\(/);
  for (const proibido of [/textoFinal\s*=[^=]/, /response\.content\s*=[^=]/, /refazerComInstrucao/, /\badotar\(/, /soltarDeclaracao/, /\.invoke\(/, /resolverFraseRepetida/, /semAsFrases/]) {
    assert.doesNotMatch(bloco, proibido, `o bloco seco não pode conter ${proibido}`);
  }
  // com o mesmo portão das outras travas de repetição e com a chave
  assert.match(bloco, /fraseRepetidaRegistra\(unit\.slug\) && !trava && !passouPorSinal && !candidatoNoTurno && !respostaFixa && repetidas\.length === 0/);
  // e uma falha da conferência nunca derruba a resposta
  assert.match(bloco, /try \{[\s\S]*\} catch \(err\)/);
});

test('chave DESLIGADA = main: nada é registrado, em nenhuma entrada', () => {
  comChave(undefined, () => {
    assert.equal(fraseRepetidaRegistra(SLUG), false);
  });
  // o portão que o grafo usa é `fraseRepetidaRegistra`: desligado, a conferência nem roda
  const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  assert.equal((graph.match(/analiseDoSeco\(/g) ?? []).length, 1, 'um único ponto de chamada, atrás do portão');
});
