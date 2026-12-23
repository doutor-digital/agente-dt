/**
 * «Sexta-feira, 05/12» quando 05/12 é sábado: a DATA manda e o dia da semana é trocado. Textos SINTÉTICOS (nenhum dado de paciente); as formas e os erros vêm dos 6 casos reais
 * de 30 dias (Bebedouro 02/12: «terça, dia 09/12» e «terça, 17/12»; Imperatriz 04/12: «sexta-feira, 05/12», «sexta, 05/12», «05/12 é sexta-feira»).
 * Cada grupo vale nos dois sentidos: o que DEVE ser trocado e o que NÃO pode ser mexido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';

import {
  corrigirDiaDaSemana,
  diaDaSemanaNaDeclaracao,
  diaDaSemanaPelaDataEstado,
  diaSegueNoTexto,
  ID_AUTOMACAO_DIA_DA_SEMANA,
  registrarDoDia,
} from './dia-da-semana-pela-data.js';
import { aplicarGuardrail, type ContextoDoGuardrail } from './guardrail.js';
import { dataDaConsultaGravada, dataDoBlocoDaConsulta, datasDasFerramentas, lastroDoTurno } from './dia-da-semana-lastro.js';
import { mesmoTexto, validarResposta, type EntradaDaValidacao } from './validar-resposta.js';
import type { RespostaEstruturada } from './responder-tool.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { automacaoPorId } from '../lib/automacoes.js';
import { diaDaSemana } from '../lib/feriados.js';
import { rodarSofiaDoChatwoot, type ConversaLida, type PortaDoChatwoot } from '../lib/chatwoot-sofia.js';
import type { Simulacao } from '../lib/so-no-papel.js';

const SP = 'America/Sao_Paulo';
const BV = 'America/Boa_Vista';
// 02/12/2026 (quarta) 12h em São Paulo; 04/12/2026 (sexta) 12h; 28/12/2026 (segunda) 12h; 03/01/2027 (domingo) 12h
const DIA_02_12 = new Date('2026-12-02T15:00:00Z');
const DIA_04_12 = new Date('2026-12-04T15:00:00Z');
const DIA_28_12 = new Date('2026-12-28T15:00:00Z');
const DIA_03_01 = new Date('2027-01-03T15:00:00Z');
const DIA_09_12 = new Date('2026-12-09T15:00:00Z');
// 04/12/2025 (quinta) 12h: com este relógio «05/12» é 05/12/2025 (sexta); com o relógio da máquina (2026) seria sábado
const DIA_04_12_2025 = new Date('2025-12-04T15:00:00Z');

/**
 * Os testes de LEITURA (as formas lidas, o gênero, o corte de data) não são sobre o lastro: dão lastro a TODA data escrita no texto (nos três anos em volta de `agora`).
 * O lastro de verdade (quem tem, quem não tem, o caso espelho) tem os testes dele no fim do arquivo, sem este atalho.
 */
const lastroDe = (texto: string, agora: Date = DIA_02_12): string[] => {
  const ano = agora.getUTCFullYear();
  return [...texto.matchAll(/(?<![\p{N}/])(\d{2})\/(\d{2})(?![\p{N}])/gu)].flatMap((m) => [ano - 1, ano, ano + 1].map((a) => `${a}-${m[2]}-${m[1]}`));
};
const troca = (texto: string, agora = DIA_02_12, tz = SP) => corrigirDiaDaSemana(texto, agora, tz, lastroDe(texto, agora));
const motivos = (texto: string, agora = DIA_02_12) => troca(texto, agora).decisoes.map((d) => d.motivo);
const guardrail = (t: string, u: Unit, c: ContextoDoGuardrail = {}) => aplicarGuardrail(t, u, { datasComLastro: lastroDe(t, c.agora), ...c });

test('o calendário que o teste usa: 09/12/2026 é quarta, 17/12 é quinta, 05/12 é sábado, 10/12 é quinta', () => {
  assert.deepEqual(['2026-12-09', '2026-12-17', '2026-12-05', '2026-12-10'].map((d) => diaDaSemana(d)), ['quarta-feira', 'quinta-feira', 'sábado', 'quinta-feira']);
});

// ── o que deve ser trocado: os 6 casos reais, nas formas em que apareceram ───────────────────

test('os casos reais que têm a forma lida: «terça, 09/12», «terça, 17/12», «sexta-feira, 05/12», «sexta, 05/12»', () => {
  const casos: Array<[string, Date, string, string, string]> = [
    ['Perfeito! Fica então terça, 09/12, às 11h?', DIA_02_12, 'Perfeito! Fica então quarta, 09/12, às 11h?', 'terça', 'quarta'],
    ['Tenho terça, 17/12, às 15h30. Pode ser?', DIA_02_12, 'Tenho quinta, 17/12, às 15h30. Pode ser?', 'terça', 'quinta'],
    ['Sua consulta está para sexta-feira, 05/12, às 07:30.', DIA_04_12, 'Sua consulta está para sábado, 05/12, às 07:30.', 'sexta', 'sábado'],
    ['Combinado: sexta, 05/12 às 07:30 😊', DIA_04_12, 'Combinado: sábado, 05/12 às 07:30 😊', 'sexta', 'sábado'],
  ];
  for (const [entra, agora, sai, de, para] of casos) {
    const r = troca(entra, agora);
    assert.equal(r.texto, sai, entra);
    assert.equal(r.decisoes.length, 1, entra);
    assert.equal(r.decisoes[0]!.motivo, 'trocado');
    assert.deepEqual([r.decisoes[0]!.de, r.decisoes[0]!.para, r.decisoes[0]!.trocou], [de, para, true], entra);
    assert.equal(corrigirDiaDaSemana(r.texto, agora, SP).decisoes.length, 0, 'depois da troca já bate: nada mais a fazer');
  }
});

test('ALCANCE: só «<dia>, DD/MM» e «<dia> (DD/MM)» são lidos (dia e mês de dois dígitos, ano de quatro opcional)', () => {
  const t = (s: string) => troca(s).texto;
  assert.equal(t('Pode ser sexta, 10/12?'), 'Pode ser quinta, 10/12?');
  assert.equal(t('Pode ser sexta (10/12)?'), 'Pode ser quinta (10/12)?');
  assert.equal(t('Pode ser sexta(10/12)?'), 'Pode ser quinta(10/12)?');
  assert.equal(t('Pode ser sexta ( 10/12 )?'), 'Pode ser quinta ( 10/12 )?');
  assert.equal(t('Sexta-feira, 10/12/2026: confirmado.'), 'Quinta-feira, 10/12/2026: confirmado.');
});

test('ALCANCE: todo o resto NÃO é lido como par dia×data — nada muda e nada é registrado (as formas que saíram na 3ª rodada)', () => {
  const naoLidas = [
    'Pode ser sexta 10/12?', // sem vírgula
    'Pode ser sexta, dia 10/12?', // «dia»
    'Pode ser dia 10/12, sexta?', // data primeiro
    'Pode ser 10/12 (sexta)?',
    'Fica 10/12 - sexta, ok?',
    'O dia 10/12 cai numa sexta, ok?',
    'Só confirmando: 10/12 é sexta, certo?',
    'Sexta-feira - 10/12: confirmado.', // hífen
    'Sexta: 10/12 às 9h.', // dois-pontos
    'Segunda: 10/12 às 9h.', // «Segunda:» começando frase
    'Sexta, 10/12/26, às 9h.', // ano de dois dígitos
    'Sexta, 10/12/2026/3.',
    // um dígito em qualquer posição
    'Fica sexta, 5/12.',
    'Fica sexta, 05/3.',
    'Fica sexta, 5/3.',
    'Fica sexta (5/12).',
    'Fica sexta (05/3).',
    'Fica sexta 10/12), ok.', // parêntese sem abrir
    'Terça, 3/10, a gente continua.',
    // horas e códigos que a vírgula deixaria passar
    'No sábado, 8/12hrs.',
    'Sábado: 8/12:00',
    'Fica sábado, 08/12hrs.',
    'Fica sábado, 08/12hs.',
    'Fica sábado, 08/12h.',
    'Fica sábado, 08/12 h.',
    'Fica sábado, 08/12:00.',
    'Fica sábado (08/12h).',
    'Atendimento sábado 24/7 pelo WhatsApp.',
    'Caminhe quinta, 01/02 hora por dia.',
    'Protocolo sexta, 99/9999-99.',
    'Pedido sexta, 12/12/2026/3.',
    // o dia e a data em lugares separados
    'Atendemos sexta às 8h, e o dia 10/12 está livre.',
    'Sexta é o dia que atendemos. Vaga em 10/12.',
    'Sua consulta é sexta às 8h, dia 10/12.',
  ];
  for (const t of naoLidas) assert.deepEqual(troca(t, DIA_09_12), { texto: t, decisoes: [] }, t);
  // mês de um dígito numa data que cairia na janela (05/09/2026 é sábado, 4 dias depois de 01/09): se fosse lida seria trocada
  const SETEMBRO = new Date('2026-09-01T15:00:00Z');
  for (const t of ['Fica sexta, 05/9.', 'Fica sexta, 5/9.', 'Fica sexta (05/9).', 'Fica sexta (5/9).']) assert.deepEqual(troca(t, SETEMBRO), { texto: t, decisoes: [] }, t);
  assert.equal(troca('Fica sexta, 05/09.', SETEMBRO).texto, 'Fica sábado, 05/09.', 'o controle: com dois dígitos é lida');
  // o controle: sem o «h» e com dois dígitos é data e é trocada (08/12/2026 é terça)
  assert.equal(troca('Fica sábado, 08/12.', DIA_09_12).texto, 'Fica terça, 08/12.');
  // «h» que começa outra palavra («há») não é hora
  assert.equal(troca('Fica sexta, 10/12 há vaga.', DIA_09_12).texto, 'Fica quinta, 10/12 há vaga.');
});

test('«-feira» só onde existe, e a caixa do que o modelo escreveu é mantida (inclusive a do «-Feira»)', () => {
  assert.equal(troca('Sexta-feira, 05/12, às 8h.', DIA_04_12).texto, 'Sábado, 05/12, às 8h.', 'sábado não tem «-feira»');
  assert.equal(troca('sexta, 05/12, às 8h.', DIA_04_12).texto, 'sábado, 05/12, às 8h.');
  assert.equal(troca('SEXTA, 05/12.', DIA_04_12).texto, 'SÁBADO, 05/12.');
  assert.equal(troca('Sábado, 10/12, às 8h.').texto, 'Quinta, 10/12, às 8h.', 'sem «-feira» no original: não inventa');
  assert.equal(troca('Sábado-feira, 10/12.').texto, 'Quinta-feira, 10/12.', '(texto torto do modelo) com «-feira» no original e dia que tem: mantém');
  assert.equal(troca('Sábado-Feira, 10/12.').texto, 'Quinta-Feira, 10/12.', 'a caixa do «-Feira» é a do original');
  assert.equal(troca('SÁBADO-FEIRA, 10/12.').texto, 'QUINTA-FEIRA, 10/12.');
  assert.equal(troca('Domingo, 09/12, às 8h.').texto, 'Quarta, 09/12, às 8h.');
});

test('só o dia da semana muda: a data e o resto da mensagem ficam byte a byte', () => {
  const entra = 'Oi, Maria! 😊\nTenho terça-feira, 17/12/2026, às 15h30 e 16h.\nQual prefere? R$ 350 no dia.';
  const r = troca(entra);
  assert.equal(r.texto, 'Oi, Maria! 😊\nTenho quinta-feira, 17/12/2026, às 15h30 e 16h.\nQual prefere? R$ 350 no dia.');
});

test('duas frases, cada uma com o seu par errado: as duas são trocadas', () => {
  const r = troca('Tenho terça, 17/12. Ou então terça, 09/12.');
  assert.equal(r.texto, 'Tenho quinta, 17/12. Ou então quarta, 09/12.');
  assert.deepEqual(r.decisoes.map((d) => d.data), ['17/12', '09/12']);
});

// ── o ano ───────────────────────────────────────────────────────────────────────────────────

test('data com ano escrito de quatro dígitos: vale o ano escrito; ano de dois dígitos não é lido', () => {
  assert.equal(troca('Sexta-feira, 05/12/2026.', DIA_04_12).texto, 'Sábado, 05/12/2026.');
  assert.deepEqual(troca('Sexta, 05/12/26.', DIA_04_12), { texto: 'Sexta, 05/12/26.', decisoes: [] });
  // 05/12/2025 foi sexta: com o ano escrito já bate, mesmo que o dia mais perto de hoje seja outro
  assert.deepEqual(troca('Sexta, 05/12/2025.', DIA_04_12), { texto: 'Sexta, 05/12/2025.', decisoes: [] });
});

test('virada de ano: janeiro escrito em dezembro é do ano SEGUINTE; dezembro escrito em janeiro é do ano ANTERIOR', () => {
  // 05/01/2027 é terça: «terça, 05/01» escrito em 28/12/2026 já bate
  assert.equal(diaDaSemana('2027-01-05'), 'terça-feira');
  assert.deepEqual(troca('Fica terça, 05/01, às 9h.', DIA_28_12), { texto: 'Fica terça, 05/01, às 9h.', decisoes: [] });
  // «segunda, 05/01» é erro: o calendário de 2027 diz terça (e não segunda, como seria em 2026)
  assert.equal(troca('Fica segunda, 05/01, às 9h.', DIA_28_12).texto, 'Fica terça, 05/01, às 9h.');
  // 30/12/2026 é quarta; escrito em 03/01/2027 (domingo)
  assert.equal(diaDaSemana('2026-12-30'), 'quarta-feira');
  assert.deepEqual(troca('Foi quarta, 30/12.', DIA_03_01), { texto: 'Foi quarta, 30/12.', decisoes: [] });
  assert.equal(troca('Foi quinta, 30/12.', DIA_03_01).texto, 'Foi quarta, 30/12.');
});

test('data a mais de 60 dias à frente: não é «futura próxima», não mexe; o «hoje» é o do FUSO da unidade', () => {
  assert.deepEqual(motivos('Fica sexta, 05/06.', DIA_09_12), ['data_longe']);
  assert.equal(troca('Fica sexta, 05/06.', DIA_09_12).texto, 'Fica sexta, 05/06.');
  // 10/12 03:30 UTC = 10/12 00:30 em São Paulo e 09/12 23:30 em Boa Vista; 08/02/2027 fica a 60 dias de um e 61 do outro
  const virada = new Date('2026-12-10T03:30:00Z');
  const errado = diaDaSemana('2027-02-08') === 'segunda-feira' ? 'terça' : 'segunda';
  assert.equal(motivos(`Fica ${errado}, 08/02.`, virada)[0], 'trocado', 'São Paulo: 60 dias');
  assert.equal(corrigirDiaDaSemana(`Fica ${errado}, 08/02.`, virada, BV).decisoes[0]!.motivo, 'data_longe', 'Boa Vista: 61 dias');
  // 02/03 dito em dezembro fica a 83 dias
  assert.deepEqual(motivos('Fica sexta, 02/03.', DIA_09_12), ['data_longe']);
  // o mesmo vale para o ano escrito: 05/06/2027 é longe, mesmo com o ano na frase
  assert.deepEqual(motivos('Fica sexta, 05/06/2027.', DIA_09_12), ['data_longe']);
});

test('data no passado (mais de 7 dias antes de hoje): não mexe, mesmo com dois dígitos e com ano escrito', () => {
  // 03/10/2026 foi sábado: antes da regra de corte seria trocado em dezembro e estragaria a contagem
  assert.deepEqual(motivos('Sua terça (03/10) está confirmada.'), ['data_no_passado']);
  assert.equal(troca('Sua terça (03/10) está confirmada.').texto, 'Sua terça (03/10) está confirmada.');
  assert.deepEqual(motivos('Foi terça, 03/10/2026.'), ['data_no_passado'], 'com ano escrito também');
  // a borda: 7 dias atrás ainda vale (02/12 é quarta; escrito em 09/12), 8 dias atrás não
  assert.equal(troca('Foi terça, 02/12.', DIA_09_12).texto, 'Foi quarta, 02/12.');
  assert.deepEqual(motivos('Foi terça, 01/12.', DIA_09_12), []); // 01/12 é terça: já bate
  assert.deepEqual(motivos('Foi quarta, 01/12.', DIA_09_12), ['data_no_passado']);
  // data de hoje e dos próximos dias continua valendo
  assert.equal(troca('Fica sexta, 10/12.', DIA_09_12).texto, 'Fica quinta, 10/12.');
});

test('a mesma data duas vezes na mensagem: a frase está explicando o erro, nada muda', () => {
  const t = 'Você pediu sexta, 12/12, certo? Só que 12/12 é sábado.';
  const r = troca(t, DIA_09_12);
  assert.equal(r.texto, t);
  assert.ok(r.decisoes.length > 0 && r.decisoes.every((d) => d.motivo === 'data_repetida' && !d.trocou), JSON.stringify(r.decisoes));
  // a mesma data só uma vez: troca (12/12 é sábado)
  assert.equal(troca('Fica sexta, 12/12, certo?', DIA_09_12).texto, 'Fica sábado, 12/12, certo?');
  // datas diferentes não contam como repetida
  // (lastro só do dia 12: o atalho `lastroDe` daria lastro também ao 11/12, que cai na sexta escrita e seria o caso espelho)
  assert.equal(corrigirDiaDaSemana('Fica sexta, 12/12. Ou então sexta, 11/12 de tarde.', DIA_09_12, SP, ['2026-12-12']).texto, 'Fica sábado, 12/12. Ou então sexta, 11/12 de tarde.');
});

test('maiúscula e minúscula: «SEXTA-FEIRA, 10/12», «Sexta, 10/12»', () => {
  assert.equal(troca('SEXTA-FEIRA, 10/12.').texto, 'QUINTA-FEIRA, 10/12.');
  assert.equal(troca('Sexta, 10/12, às 9h.').texto, 'Quinta, 10/12, às 9h.');
});

// ── gênero: o artigo acompanha o dia ────────────────────────────────────────────────────────

test('o artigo concorda com o dia NOVO nos dois sentidos (a/o, na/no, da/do, numa/num, pela/pelo, nesta/neste, à/ao), na caixa do original', () => {
  // 05/12/2026 é sábado (masculino): a sexta (feminino) vira sábado; 10/12 é quinta (feminino): o sábado (masculino) vira quinta
  const casos: Array<[string, string]> = [
    ['Fica na sexta, 05/12, às 9h.', 'Fica no sábado, 05/12, às 9h.'],
    ['Fica Na sexta, 05/12, às 9h.', 'Fica No sábado, 05/12, às 9h.'],
    ['Sobre a consulta da sexta, 05/12, tudo certo.', 'Sobre a consulta do sábado, 05/12, tudo certo.'],
    ['Fica na sexta (05/12), ok?', 'Fica no sábado (05/12), ok?'],
    ['Confirmo pela sexta, 05/12.', 'Confirmo pelo sábado, 05/12.'],
    ['Confirmo NA SEXTA, 05/12.', 'Confirmo NO SÁBADO, 05/12.'],
    ['Vai à sexta, 05/12.', 'Vai ao sábado, 05/12.'],
  ];
  for (const [entra, sai] of casos) assert.equal(troca(entra, DIA_04_12).texto, sai, entra);
  const volta: Array<[string, string]> = [
    ['Fica no sábado, 10/12, às 9h.', 'Fica na quinta, 10/12, às 9h.'],
    ['Sobre o horário do domingo, 10/12, tudo certo.', 'Sobre o horário da quinta, 10/12, tudo certo.'],
    ['Fica no domingo (10/12), ok?', 'Fica na quinta (10/12), ok?'],
    ['Confirmo pelo sábado (10/12).', 'Confirmo pela quinta (10/12).'],
    ['Vai ao sábado, 10/12.', 'Vai à quinta, 10/12.'],
  ];
  for (const [entra, sai] of volta) assert.equal(troca(entra).texto, sai, entra);
  // sem mudança de gênero o artigo não é tocado
  assert.equal(troca('Fica na sexta, 10/12, às 9h.').texto, 'Fica na quinta, 10/12, às 9h.');
  assert.equal(troca('Fica no domingo, 05/12.', DIA_04_12).texto, 'Fica no sábado, 05/12.');
});

test('artigo que a regra não reconhece com certeza, e o gênero muda: NÃO troca e grava o motivo; se o gênero não muda, troca só o dia', () => {
  // «aquela», «toda», «outra», «uma», e um verbo que a lista não conhece («Atendemos sexta»): a regra não sabe se concorda com o dia
  for (const t of ['Pode ser naquela sexta, 05/12?', 'Vale toda sexta, 05/12.', 'Que tal outra sexta, 05/12?', 'Quero uma sexta, 05/12.', 'Atendemos sexta, 05/12.']) {
    const r = troca(t, DIA_04_12);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => [d.motivo, d.trocou]), [['artigo_desconhecido', false]], t);
  }
  // plural: «nas sextas, 05/12» não tem como ser acertado
  assert.deepEqual(motivos('Atendo nas sexta, 05/12.', DIA_04_12), ['artigo_desconhecido']);
  // o gênero não muda (sexta → quinta): só o dia, mesmo com a palavra desconhecida
  assert.equal(troca('Pode ser naquela sexta, 10/12?').texto, 'Pode ser naquela quinta, 10/12?');
  assert.equal(troca('Quero uma sexta, 10/12.').texto, 'Quero uma quinta, 10/12.');
});

test('«a/o» sozinhos antes do dia são ordinal («A segunda, 10/12»): não troca', () => {
  for (const t of ['A segunda, 10/12 às 9h.', 'Fica a sexta, 10/12.', 'Prefiro o sábado, 10/12.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['artigo_solto'], t);
  }
});

test('palavras que não concordam com o dia (verbos, «para», «de», «é», dois-pontos) deixam o gênero mudar à vontade', () => {
  for (const [entra, sai] of [
    ['Sua consulta está para sexta-feira, 05/12.', 'Sua consulta está para sábado, 05/12.'],
    ['Fica então sexta, 05/12, às 9h.', 'Fica então sábado, 05/12, às 9h.'],
    ['Combinado: sexta, 05/12 às 07:30.', 'Combinado: sábado, 05/12 às 07:30.'],
    ['Está marcada sexta, 05/12.', 'Está marcada sábado, 05/12.'],
  ] as const) {
    assert.equal(troca(entra, DIA_04_12).texto, sai, entra);
  }
});

// ── o que NÃO pode ser mexido ───────────────────────────────────────────────────────────────

test('o dia que já bate não é tocado nem registrado', () => {
  for (const t of ['Fica quinta-feira, 10/12, às 9h.', 'Quinta (10/12) às 9h', '10/12 é quinta-feira', 'Dia 10/12, quinta.']) {
    assert.deepEqual(troca(t), { texto: t, decisoes: [] }, t);
  }
});

test('mais de um dia da semana na frase («segunda a sexta», «terça, 10/12 ou sexta, 11/12», «sexta, 10/12 (quinta)»): nada muda, o motivo fica', () => {
  for (const t of ['Atendemos de segunda a sexta, 10/12, no horário comercial.', 'Posso terça, 10/12 ou sexta, 11/12.', 'Sexta, 10/12 (quinta), tudo bem?']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.ok(r.decisoes.length > 0 && r.decisoes.every((d) => d.motivo === 'mais_de_um_dia' && !d.trocou), t);
  }
});

test('mais de uma data na frase: nada muda', () => {
  const t = 'Posso sexta, 10/12 ou 11/12, qual prefere?';
  const r = troca(t);
  assert.equal(r.texto, t);
  assert.deepEqual(r.decisoes.map((d) => d.motivo), ['mais_de_uma_data']);
});

test('«hoje/amanhã/depois de amanhã/ontem» na frase: a palavra relativa ancora o dia e a data pode ser a errada, nada muda', () => {
  for (const t of ['Amanhã, sexta, 10/12, às 9h.', 'Hoje é sexta (10/12).', 'Foi ontem, sexta, 10/12.', 'Depois de amanhã, sexta-feira, 10/12.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['relativa'], t);
  }
  // a mesma frase em outra frase da mensagem não impede a troca
  assert.equal(troca('Amanhã é o dia. Fica sexta, 10/12, às 9h.').texto, 'Amanhã é o dia. Fica quinta, 10/12, às 9h.');
});

test('outras palavras que ancoram o dia («próxima sexta», «que vem», «esta sexta», «semana que vem»): nada muda, o motivo é «relativa»', () => {
  for (const t of ['Posso te encaixar na próxima sexta, 10/12?', 'Fica sexta, 10/12, que vem, às 9h.', 'Pode ser esta sexta (10/12)?', 'Na semana que vem, sexta, 10/12, tem vaga.', 'Nesta sexta-feira, 10/12, às 9h.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['relativa'], t);
  }
});

test('contagem («sessão de terça (03/10)»): sem ano escrito, a barra não é data e nada muda; com ano escrito é data', () => {
  for (const t of ['Sua sessão de terça (03/10) está confirmada.', 'Parcela de sexta (01/02) foi paga.', 'É a vez de terça, 03/10.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['contagem'], t);
  }
  // com ano a barra é data de verdade, mesmo numa frase que fala de sessão (12/12/2026 é sábado)
  assert.equal(troca('A sessão é terça, 12/12/2026.').texto, 'A sessão é sábado, 12/12/2026.');
  // «no» (preposição) não é «nº»; o artigo acompanha o dia novo
  assert.equal(troca('Fica no sexta, 10/12.').texto, 'Fica na quinta, 10/12.');
});

test('duas datas na frase: nada muda e a decisão é uma só por dia', () => {
  const r = troca('Posso sexta, 10/12 ou 11/12, qual prefere?');
  assert.equal(r.texto, 'Posso sexta, 10/12 ou 11/12, qual prefere?');
  assert.deepEqual(r.decisoes.map((d) => d.motivo), ['mais_de_uma_data']);
});

test('data que não existe: nada muda (31/02, 29/02 fora de ano bissexto, mês 13)', () => {
  for (const t of ['Fica sexta, 31/02.', 'Fica sexta, 29/02/2027.', 'Fica sexta, 10/13.', 'Fica sexta, 00/12.']) {
    assert.equal(troca(t).texto, t, t);
  }
  assert.deepEqual(motivos('Fica sexta, 31/02.'), ['data_invalida']);
  // 29/02/2028 existe (bissexto) e é terça
  assert.equal(troca('Fica sexta, 29/02/2028.', new Date('2028-02-20T15:00:00Z')).texto, 'Fica terça, 29/02/2028.');
});

test('dia da semana ou data sozinhos: nada a ler', () => {
  for (const t of ['Sexta-feira temos horário livre.', 'A data é 10/12.', 'De segunda a sexta, das 8h às 18h.']) {
    assert.deepEqual(troca(t), { texto: t, decisoes: [] }, t);
  }
});

test('texto vazio, sem barra, ou sem nenhum dos dois: devolve o mesmo objeto de texto', () => {
  assert.deepEqual(troca(''), { texto: '', decisoes: [] });
  assert.deepEqual(troca('Posso te ajudar com o agendamento?'), { texto: 'Posso te ajudar com o agendamento?', decisoes: [] });
});

// ── a decisão guardada nunca leva texto ────────────────────────────────────────────────────

test('as decisões levam só o par, a data e o motivo: nem o texto da mensagem nem o nome da paciente', () => {
  const r = troca('Maria Aparecida, sua consulta de hérnia é terça, 17/12, às 15h30.');
  assert.deepEqual(r.decisoes, [{ de: 'terça', para: 'quinta', data: '17/12', motivo: 'trocado', trocou: true }]);
  const gravado = JSON.stringify(r.decisoes);
  for (const proibido of ['Maria', 'Aparecida', 'hérnia', 'consulta']) assert.ok(!gravado.includes(proibido), proibido);
});

test('registrarDoDia grava só o par, a data e o motivo (trocaria / trocou / deixou como está)', () => {
  const chamadas: Array<{ automacao: string; s: Simulacao }> = [];
  const simular = ((_u: unknown, automacao: string, s: Simulacao) => void chamadas.push({ automacao, s })) as never;
  const u = { id: 'u1', slug: 'x' };
  registrarDoDia(u, 4321, { de: 'sexta', para: 'sábado', data: '05/12', motivo: 'trocado', trocou: false }, simular);
  registrarDoDia(u, 4321, { de: 'sexta', para: 'sábado', data: '05/12', motivo: 'trocado', trocou: true }, simular);
  registrarDoDia(u, 4322, { de: 'sexta', para: 'quinta', data: '10/12', motivo: 'relativa', trocou: false }, simular);
  assert.equal(chamadas[0]!.automacao, ID_AUTOMACAO_DIA_DA_SEMANA);
  assert.deepEqual(chamadas[0]!.s, {
    leadId: 4321,
    acao: 'gravaria',
    alvo: 'dia da semana de 05/12',
    valor: 'sexta → sábado (05/12)',
    motivo: 'dia_da_semana_nao_bate_com_a_data; trocaria: trocado',
  });
  assert.match(String(chamadas[1]!.s.motivo), /; trocou: trocado$/);
  assert.deepEqual([chamadas[2]!.s.acao, chamadas[2]!.s.valor], ['pularia', 'sexta em 10/12 (fica: relativa)']);
  assert.match(String(chamadas[2]!.s.motivo), /deixou como está: relativa$/);
});

// ── a chave e o guardrail ───────────────────────────────────────────────────────────────────

const unidade = (slug: string, tz = SP) =>
  ({ id: `id-${slug}`, slug, category: 'saude', businessHoursTimezone: tz, sourceProdutos: null, sourcePapel: null, sourceNegocio: null }) as unknown as Unit;
const TEXTO = 'Perfeito! Fica então terça, 09/12, às 11h. Posso confirmar?';
const CERTO = 'Perfeito! Fica então quarta, 09/12, às 11h. Posso confirmar?';

test('a chave nasce desligada, com modo seco e exigindo seco antes de ligar', () => {
  const a = automacaoPorId(ID_AUTOMACAO_DIA_DA_SEMANA)!;
  assert.ok(a);
  assert.equal(a.chave, 'DIA_DA_SEMANA_PELA_DATA_SLUGS');
  assert.deepEqual([a.temSeco, a.exigeSecoAntes, a.quandoVazio], [true, true, 'desligado']);
  assert.ok(a.pegadinha && a.pegadinha.length > 200, 'a pegadinha precisa estar escrita');
  assert.equal(diaDaSemanaPelaDataEstado('qualquer-unidade', undefined), 'desligado');
  assert.equal(diaDaSemanaPelaDataEstado('qualquer-unidade', 'qualquer-unidade'), 'ligado');
  assert.equal(diaDaSemanaPelaDataEstado(null, '*'), 'desligado');
});

test('DESLIGADA (o padrão): o guardrail não mexe e não devolve decisão', () => {
  _semearParaTeste([]);
  const g = guardrail(TEXTO, unidade('dia-desligada'), { agora: DIA_02_12 });
  assert.equal(g.text, TEXTO);
  assert.equal(g.diaDaSemana, undefined);
});

test('LIGADA: troca o dia, devolve a decisão, e NÃO conta como reescrita do código (o validar segue valendo)', () => {
  _semearParaTeste([{ slug: 'dia-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const g = guardrail(TEXTO, unidade('dia-ligada'), { agora: DIA_02_12 });
  assert.equal(g.text, CERTO);
  assert.deepEqual(g.diaDaSemana, { estado: 'ligado', decisoes: [{ de: 'terça', para: 'quarta', data: '09/12', motivo: 'trocado', trocou: true }] });
  assert.equal(g.rewritten, false, 'rewritten = texto do código: faria o grafo pular o validar');
  assert.deepEqual(g.triggered, [], 'triggered vazio: o grafo só refaz a chamada final quando nada disparou');
});

test('o guardrail usa o relógio que recebe (`agora`) para o ano da data sem ano, não o da máquina', () => {
  _semearParaTeste([{ slug: 'dia-relogio', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const t = 'Fica sexta-feira, 05/12, às 9h. Pode ser?';
  const g = guardrail(t, unidade('dia-relogio'), { agora: DIA_04_12_2025 });
  assert.equal(g.text, t, '05/12/2025 é sexta: já bate');
  assert.equal(g.diaDaSemana, undefined);
});

test('SECO: decide e devolve a decisão, mas o texto sai IGUAL', () => {
  _semearParaTeste([{ slug: 'dia-seca', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'seco' }]);
  const g = guardrail(TEXTO, unidade('dia-seca'), { agora: DIA_02_12 });
  assert.equal(g.text, TEXTO);
  assert.deepEqual(g.diaDaSemana, { estado: 'seco', decisoes: [{ de: 'terça', para: 'quarta', data: '09/12', motivo: 'trocado', trocou: false }] });
  assert.equal(g.rewritten, false);
});

test('LIGADA com o dia certo ou sem par: nada muda e não há decisão; com motivo para não trocar: o texto fica e a decisão diz por quê', () => {
  _semearParaTeste([{ slug: 'dia-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  for (const t of ['Fica quarta, 09/12, às 11h.', 'Posso te ajudar com o agendamento?']) {
    const g = guardrail(t, unidade('dia-ligada'), { agora: DIA_02_12 });
    assert.equal(g.text, t, t);
    assert.equal(g.diaDaSemana, undefined, t);
  }
  const g = guardrail('Amanhã, terça, 09/12, às 11h.', unidade('dia-ligada'), { agora: DIA_02_12 });
  assert.equal(g.text, 'Amanhã, terça, 09/12, às 11h.');
  assert.deepEqual(g.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['relativa', false]]);
});

test('convive com as outras travas: preço corrigido no mesmo texto leva a troca junto; lacuna sem dado devolve a frase de reserva sem decisão', () => {
  _semearParaTeste([{ slug: 'dia-preco', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const ficha = 'A CONSULTA presencial: R$ 350 no dia, ou R$ 200 com pagamento antecipado do sinal de R$ 50 (R$ 50 agora por Pix + R$ 150 no dia).';
  const u = { ...unidade('dia-preco'), sourceProdutos: ficha, spineEnabled: true, acceptsAdvancePayment: true, sinalPixCentavos: null } as unknown as Unit;
  const corrigido = guardrail('Fica terça, 09/12. O sinal é de R$ 80 para garantir o horário.', u, { agora: DIA_02_12 });
  assert.equal(corrigido.text, 'Fica quarta, 09/12. O sinal é de R$ 50 para garantir o horário.');
  assert.equal(corrigido.rewritten, true, 'o preço foi corrigido: aí sim é texto do código');
  assert.equal(corrigido.diaDaSemana?.decisoes[0]?.trocou, true);
  const reserva = guardrail('Fica terça, 09/12. Nosso endereço é [endereço da clínica].', u, { agora: DIA_02_12 });
  assert.match(reserva.text, /^Esse dado eu prefiro não te passar sem ter certeza/);
  assert.match(reserva.text, /Vou pedir pra equipe te responder/);
  assert.doesNotMatch(reserva.text, /já te retorno|confirmar/i);
  assert.equal(reserva.diaDaSemana, undefined);
});

test('o «amanhã» que é hoje e o dia da semana convivem: cada trava cuida da sua frase', () => {
  _semearParaTeste([
    { slug: 'dia-ambas', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' },
    { slug: 'dia-ambas', automacao: 'amanha-que-e-hoje', estado: 'ligado' },
  ]);
  // quarta 02/12 de manhã (7h29 em SP): «amanhã, quarta-feira» é hoje; e «terça, 09/12» está errada
  const g = guardrail('Sua presença está confirmada para amanhã, quarta-feira, às 08:30. Depois, terça, 09/12, às 10h.', unidade('dia-ambas'), { agora: new Date('2026-12-02T10:29:00Z') });
  assert.equal(g.text, 'Sua presença está confirmada para hoje, quarta-feira, às 08:30. Depois, quarta, 09/12, às 10h.');
});

// ── o validar não perde as declarações do responder ────────────────────────────────────────

const declaracao = (mensagem: string, extra: Partial<RespostaEstruturada> = {}): RespostaEstruturada => ({
  mensagem,
  afirmaMarcacao: false,
  pacientePediuPessoa: false,
  passaAEquipe: true,
  ...extra,
});
const entrada = (texto: string, resposta: RespostaEstruturada | null): EntradaDaValidacao => ({
  texto,
  fatos: null,
  resultadosDeFerramentas: [],
  falasDeFora: ['quero falar com alguém'],
  prompt: '',
  unidade: {},
  resposta,
  pausouNoTurno: false,
});
const passa = (e: EntradaDaValidacao) => validarResposta(e).map((a) => a.motivo).filter((m) => m === 'passa-sem-pausar');

test('VALIDAR: a troca de UMA palavra derrubaria a conferência da declaração (mensagem curta); com a mesma troca na declaração o validar ainda barra «passa à equipe sem pausar»', () => {
  _semearParaTeste([{ slug: 'dia-validar', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const u = unidade('dia-validar');
  for (const msg of ['Terça, 17/12? Passo à equipe.', 'Terça, 17/12! Vou à equipe.']) {
    const g = guardrail(msg, u, { agora: DIA_02_12 });
    assert.match(g.text, /^Quinta, 17\/12/, msg);
    const decl = declaracao(msg);
    assert.equal(mesmoTexto(decl.mensagem, g.text), false, `a armadilha existe para: ${msg}`);
    assert.deepEqual(passa(entrada(g.text, decl)), [], 'sem o conserto o validar não vê a declaração');
    const decl2 = diaDaSemanaNaDeclaracao(decl, DIA_02_12, SP, lastroDe(decl.mensagem))!;
    assert.match(decl2.mensagem, /^Quinta, 17\/12/);
    assert.equal(mesmoTexto(decl2.mensagem, g.text), true, msg);
    assert.deepEqual(passa(entrada(g.text, decl2)), ['passa-sem-pausar'], msg);
    assert.deepEqual(passa({ ...entrada(g.text, decl2), pausouNoTurno: true }), [], msg);
  }
});

test('VALIDAR: a marcação declarada também segue conferida depois da troca', () => {
  _semearParaTeste([{ slug: 'dia-validar', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const msg = 'Terça, 17/12 marcada!';
  const g = guardrail(msg, unidade('dia-validar'), { agora: DIA_02_12 });
  const decl = declaracao(msg, { passaAEquipe: false, afirmaMarcacao: true });
  const decl2 = diaDaSemanaNaDeclaracao(decl, DIA_02_12, SP, lastroDe(decl.mensagem))!;
  assert.ok(validarResposta(entrada(g.text, decl2)).some((a) => a.motivo === 'marcacao-sem-crm'));
});

test('diaDaSemanaNaDeclaracao: sem declaração ou sem troca devolve o que recebeu', () => {
  const d = declaracao('Quarta, 09/12, às 11h.');
  assert.equal(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP), d);
  assert.equal(diaDaSemanaNaDeclaracao(null, DIA_02_12, SP), null);
});

// ── a fiação: régua e grafo ────────────────────────────────────────────────────────────────

test('a régua aproveita o texto trocado e registra; o grafo acerta o histórico e a declaração e deixa o rastro depois da confirmação padronizada, com UMA marca para dia e saudação', () => {
  const regua = readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8');
  assert.match(regua, /for \(const d of guard\.diaDaSemana\?\.decisoes \?\? \[\]\) registrarDoDia\(unit, args\.leadId, d\);/);
  // a escolha do texto olha as TRÊS trocas (reescrita do código, saudação, dia) e o filtro de emoji envolve o resultado
  assert.match(regua, /semEmojiDaUnidade\(guard\.rewritten \|\| guard\.saudacao\?\.trocou \|\| guard\.diaDaSemana\?\.decisoes\.some\(\(d\) => d\.trocou\) \? guard\.text : tratado, unit\)\.texto;/);

  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const i = fonte.indexOf('const trocouODia = ');
  assert.ok(i > fonte.indexOf('if (guard.rewritten) {'), 'o bloco vem depois do tratamento de rewritten');
  const bloco = fonte.slice(i, i + 700);
  assert.match(bloco, /if \(!guard\.rewritten\) response\.content = guard\.text;/);
  assert.match(bloco, /respostaEstruturada = diaDaSemanaNaDeclaracao\(respostaEstruturada, agoraDoTurno, fusoDaUnidade\(unit\), lastroDoDia\);/);
  // UMA marca de «a confirmação tomou o texto», a mesma da saudação; não sobrou a marca antiga só do dia
  assert.ok(!fonte.includes('confirmacaoSubstituiuOTextoDoDia'), 'a marca só do dia saiu');
  assert.equal(fonte.match(/let confirmacao: 'nenhuma' \| 'anexada' \| 'trocada'/g)?.length, 1);
  assert.match(fonte, /confirmacao = saida\.como === 'anexada' \? 'anexada' : 'trocada';/);
  const j = fonte.indexOf('const substituida = d.motivo === ');
  assert.ok(j > fonte.indexOf("confirmacao = saida.como === 'anexada'"), 'o rastro tem de vir depois da confirmação padronizada');
  const rastro = fonte.slice(j - 300, j + 1800);
  assert.match(rastro, /const substituida = d\.motivo === 'trocado' && textoTomado\(diaSegueNoTexto\(guard\.text, d\)\);/, 'vale no seco também: o «trocaria» de um texto tomado não é anotado');
  assert.match(rastro, /if \(!substituida\) registrarDoDia\(unit, Number\(state\.leadId \|\| leadIdDaConversa \|\| 0\), d\)/);
  assert.match(fonte, /const textoTomado = \(aindaNoTexto: boolean\) => response\.content === FALLBACK_LOOP_GUARDRAIL \|\| confirmacao === 'trocada' \|\| \(confirmacao === 'anexada' && !aindaNoTexto\);/);
  // o filtro de emoji segue por último
  assert.ok(fonte.indexOf('semEmojiDaUnidade(guard.text, unit)') > j, 'o filtro de emoji vem depois do rastro do dia');
});

// ── o CRM novo ───────────────────────────────────────────────────────────────────────────────

const lida: ConversaLida = { id: 12, nome: 'Maria', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false };
const chat: PortaDoChatwoot = {
  conversa: async () => null,
  gravarAtributos: async () => {},
  adicionarEtiquetas: async () => {},
  nota: async () => {},
  publica: async () => ({ usuario: null }),
  valoresDoAtributo: async () => [],
  etiquetasDaConta: async () => [],
};
const modelo = (reply: string) =>
  (async () => ({ ok: true as const, reply, actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;

// O CRM novo só troca com lastro: nos testes de leitura o cartão traz a consulta de pé na data que o texto cita (`consulta`); o lastro de verdade tem os testes dele no fim.
const lidaComConsulta = (consulta: string): ConversaLida => ({ ...lida, attrs: { data_consulta: consulta, situacao_consulta: 'Agendado' } });
async function sofiaDoCrmNovo(slug: string, reply: string, quando: Date = DIA_02_12, consulta = '2026-12-09') {
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(slug), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida: lidaComConsulta(consulta), chat, agora: () => quando },
    { rodarTeste: modelo(reply), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_DIA_DA_SEMANA) };
}

test('CRM novo, LIGADA: a resposta sai com o dia certo e a troca fica registrada (aqui não há rastro por turno)', async () => {
  _semearParaTeste([{ slug: 'crm-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-ligada', TEXTO);
  assert.equal(resposta, CERTO);
  assert.equal(simuladas.length, 1);
  assert.deepEqual([simuladas[0]!.s.acao, simuladas[0]!.s.valor], ['gravaria', 'terça → quarta (09/12) (trocou)']);
  assert.match(String(simuladas[0]!.s.motivo), /trocou: trocado/);
  // o ano da data vem do relógio do pedido (`agora`), não da máquina: em 28/12/2026, «segunda, 05/01» é janeiro de 2027 (terça)
  const virada = await sofiaDoCrmNovo('crm-ligada', 'Fica segunda, 05/01, às 9h. Pode ser?', DIA_28_12, '2027-01-05');
  assert.equal(virada.resposta, 'Fica terça, 05/01, às 9h. Pode ser?');
  // e um relógio de outro ano muda a conta (com o da máquina, 2026, «sexta, 05/12» seria sábado e seria trocado)
  const outroAno = await sofiaDoCrmNovo('crm-ligada', 'Fica sexta-feira, 05/12, às 9h. Pode ser?', DIA_04_12_2025);
  assert.equal(outroAno.resposta, 'Fica sexta-feira, 05/12, às 9h. Pode ser?');
});

test('CRM novo, SECO: a resposta sai IGUAL e o par «de → para» vai para a tela, por cartão, sem o texto', async () => {
  _semearParaTeste([{ slug: 'crm-seca', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'seco' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-seca', TEXTO);
  assert.equal(resposta, TEXTO);
  assert.equal(simuladas.length, 1);
  assert.match(String(simuladas[0]!.s.motivo), /trocaria: trocado/);
  assert.ok(!JSON.stringify(simuladas[0]!.s).includes('confirmar'), 'o texto da mensagem não vai para o banco');
});

test('CRM novo, DESLIGADA: nada muda e nada é gravado', async () => {
  _semearParaTeste([]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-desligada', TEXTO);
  assert.equal(resposta, TEXTO);
  assert.deepEqual(simuladas, []);
});

// ── os consertos que o #706 já fez, levados para o dia da semana ─────────────────────────────

test('travas que rodam DEPOIS da troca e cortam a frase: o dia trocado some do texto, então `trocou` volta a ser falso (a medição não conta o que o paciente não recebeu)', () => {
  _semearParaTeste([{ slug: 'dia-corte', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const u = { ...unidade('dia-corte'), acceptsAdvancePayment: false, spineBookingRequiresPayment: false } as unknown as Unit;
  // a frase com o dia errado também fala de Pix antecipado: a trava do «sem antecipado» corta a frase INTEIRA
  const g = guardrail('Fica terça, 09/12 e garanta seu horário com o Pix antecipado. Qual horário prefere?', u, { agora: DIA_02_12 });
  assert.doesNotMatch(g.text, /09\/12/, 'pré-condição: a frase do dia saiu do texto');
  assert.deepEqual(g.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['trocado', false]]);
  // controle: sem corte, a troca fica e `trocou` é verdadeiro
  const ok = guardrail('Fica terça, 09/12 às 10h. Qual horário prefere?', u, { agora: DIA_02_12 });
  assert.equal(ok.text, 'Fica quarta, 09/12 às 10h. Qual horário prefere?');
  assert.deepEqual(ok.diaDaSemana?.decisoes.map((d) => d.trocou), [true]);
});

test('diaSegueNoTexto: ligado procura o dia NOVO colado à data, seco o que o modelo escreveu; a forma lida é a mesma da regra', () => {
  const ligado = { de: 'terça', para: 'quarta', data: '09/12', trocou: true };
  const seco = { ...ligado, trocou: false };
  assert.equal(diaSegueNoTexto('Aviso.\n\nQuarta, 09/12 às 10h', ligado), true);
  assert.equal(diaSegueNoTexto('Fica na quarta-feira (09/12).', ligado), true);
  assert.equal(diaSegueNoTexto('Fica terça, 09/12.', ligado), false, 'o dia velho não vale para a decisão trocada');
  assert.equal(diaSegueNoTexto('Agendado ✔ 09/12', ligado), false, 'a confirmação tomou o lugar');
  assert.equal(diaSegueNoTexto('Fica terça, 09/12.', seco), true);
  assert.equal(diaSegueNoTexto('Fica sábado, 05/12.', { de: 'sábado', para: 'sexta', data: '05/12', trocou: false }), true, 'acento não atrapalha');
});

test('registrarDoDia: cartão sem número não grava; o ligado leva «(trocou)» no valor e a trava de 1 hora não esconde o «trocou» depois de um «trocaria»', async () => {
  const chamadas: Array<unknown> = [];
  const simular = ((_u: unknown, _a: string, s: unknown) => void chamadas.push(s)) as never;
  const u = { id: 'u-sem-numero', slug: 'x' };
  const base = { de: 'sexta', para: 'sábado', data: '05/12', motivo: 'trocado' as const };
  registrarDoDia(u, 0, { ...base, trocou: true }, simular);
  registrarDoDia(u, -1, { ...base, trocou: true }, simular);
  registrarDoDia(u, Number.NaN, { ...base, trocou: true }, simular);
  assert.deepEqual(chamadas, [], 'sem número do cartão não há onde anotar');
  registrarDoDia(u, 4321, { ...base, trocou: true }, simular);
  assert.equal((chamadas[0] as Simulacao).valor, 'sexta → sábado (05/12) (trocou)');
  registrarDoDia(u, 4321, { ...base, trocou: false }, simular);
  assert.equal((chamadas[1] as Simulacao).valor, 'sexta → sábado (05/12)', 'o seco segue sem a marca');
  // com o registrarSimulacao de verdade: o mesmo cartão, seco e depois ligado dentro da hora, grava as duas
  const { prisma } = await import('../lib/prisma.js');
  const gravados: Array<{ valor: string | null }> = [];
  Object.defineProperty(prisma, 'automacaoSimulacao', {
    value: { upsert: async (a: { create: { valor: string | null } }) => void gravados.push(a.create), deleteMany: async () => ({}) },
    configurable: true,
  });
  const v = { id: 'u-trava-dia', slug: 'x-trava-dia' };
  registrarDoDia(v, 777002, { ...base, trocou: false });
  registrarDoDia(v, 777002, { ...base, trocou: false });
  registrarDoDia(v, 777002, { ...base, trocou: true });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gravados.map((g) => g.valor), ['sexta → sábado (05/12)', 'sexta → sábado (05/12) (trocou)']);
});

test('CRM novo: mensagem SEGURADA pelo preço único não anota o dia (ela não sai); sem o preço fora o mesmo texto anota', async () => {
  _semearParaTeste([{ slug: 'crm-preco', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const u = { ...unidade('crm-preco'), systemPrompt: 'A consulta de avaliação custa R$ 200.', sourceProdutos: 'Consulta de avaliação: R$ 200' } as unknown as Unit;
  const rodar = async (reply: string) => {
    const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
    const r = await rodarSofiaDoChatwoot(
      { caixa: 2, unit: u, falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida: lidaComConsulta('2026-12-09'), chat, agora: () => DIA_02_12 },
      { rodarTeste: modelo(reply), precoUnico: 'ligado', simular: ((_x: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
    );
    return { r, dia: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_DIA_DA_SEMANA) };
  };
  const certo = await rodar('Fica terça, 09/12. A consulta de avaliação custa R$ 200.');
  assert.equal(certo.r!.precoSegurado, null, 'pré-condição: preço da unidade não é segurado');
  assert.equal(certo.dia.length, 1, 'controle: com o preço certo a troca é anotada');
  const fora = await rodar('Fica terça, 09/12. A consulta de avaliação custa R$ 987.');
  assert.ok(fora.r!.precoSegurado, 'pré-condição: o preço de fora foi segurado');
  assert.deepEqual(fora.dia, []);
});

test('CRM novo em modo de observação (a mensagem não chega ao paciente): com a chave ligada anota «trocaria», nunca «trocou»', async () => {
  _semearParaTeste([{ slug: 'crm-obs', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade('crm-obs'), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'seco', lida: lidaComConsulta('2026-12-09'), chat, agora: () => DIA_02_12 },
    { rodarTeste: modelo(TEXTO), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  const s = simuladas.filter((x) => x.automacao === ID_AUTOMACAO_DIA_DA_SEMANA);
  assert.equal(s.length, 1);
  assert.equal(s[0]!.s.valor, 'terça → quarta (09/12)');
  assert.match(String(s[0]!.s.motivo), /trocaria: trocado/);
});

test('chave DESLIGADA: o guardrail devolve o texto da main byte a byte, mesmo com par errado, forma não lida e horas', () => {
  _semearParaTeste([]);
  for (const t of [TEXTO, 'Fica sexta, 10/12 às 9h. Sábado: 8/12:00. Terça, 3/10, a gente continua.', 'Sexta-Feira, 05/12, às 8h.']) {
    const g = guardrail(t, unidade('dia-desligada-main'), { agora: DIA_02_12 });
    assert.equal(g.text, t);
    assert.equal(g.diaDaSemana, undefined);
  }
});

// ── O LASTRO: a troca só vale para data que a agenda sustenta ───────────────────────────────────────────
// Os 10 casos do QA de 180 dias (histórico de 180 dias, 10 respostas em que a regra trocaria), em textos SINTÉTICOS e datas de 2026 que dão o mesmo dia da semana certo/errado de cada caso.
// 9 tinham a data certa e o dia errado; 1 (Taubaté) o dia certo e a data errada. O lastro passa pelas MESMAS funções que o grafo e o CRM novo usam (`datasDasFerramentas` etc.).

const ferramenta = (dia: string, porExtenso: string, horas = '09:00, 10:30', consultadaEm = '07/09/2026 às 10:00') =>
  `Horários CONFIRMADOS com a clínica em ${porExtenso} (${dia}): ${horas}. Ofereça no máximo 2 ou 3 deles. (Agenda consultada em ${consultadaEm}, horário da clínica. Esta lista vale para agora.)`;
const bloco = (linhas: string) => `<consulta_do_paciente>\n${linhas}\n</consulta_do_paciente>`;
const consultaDePe = (data: string) => bloco(`Consulta CONFIRMADA agora no sistema da clínica: **${data} às 11:30** — com a equipe.\n\nEste é o único horário válido.`);

interface CasoDoQA {
  nome: string;
  texto: string;
  agora: Date;
  /** de onde vem o lastro (vazio = quem chamou não tem lastro à mão, como a régua) */
  ferramentas?: string[];
  prompt?: string;
  attrs?: Record<string, unknown>;
  esperado: { motivo: string; trocou: boolean; saida: string };
}
const lastroDoCaso = (c: CasoDoQA) => lastroDoTurno({ resultados: c.ferramentas ?? [], agoraLocal: '2026-12-02T12:00', prompt: c.prompt, attrs: c.attrs });

const CASOS: CasoDoQA[] = [
  // lastro NO TURNO (4): consultar_horarios, consulta marcada, consulta remarcada
  { nome: 'Canaã 28/08: consultar_horarios do turno', texto: 'Tenho quinta, 28/08, às 9h. Pode ser?', agora: new Date('2026-08-26T15:00:00Z'), ferramentas: [ferramenta('2026-08-28', 'sexta-feira, 28/08/2026')], esperado: { motivo: 'trocado', trocou: true, saida: 'Tenho sexta, 28/08, às 9h. Pode ser?' } },
  { nome: 'Araguaína 08/09: consultar_horarios do turno', texto: 'Fica quarta, 08/09, às 14h?', agora: new Date('2026-09-07T15:00:00Z'), ferramentas: [ferramenta('2026-09-08', 'terça-feira, 08/09/2026', '14:00, 16:00')], esperado: { motivo: 'trocado', trocou: true, saida: 'Fica terça, 08/09, às 14h?' } },
  { nome: 'Serra 08/09: consulta marcada no turno', texto: 'Marcado: segunda, 08/09, às 10h30.', agora: new Date('2026-09-07T15:00:00Z'), ferramentas: ['Consulta marcada para terça-feira, 08/09/2026 às 10:30. Confirme ao paciente com EXATAMENTE este dia da semana e data.'], esperado: { motivo: 'trocado', trocou: true, saida: 'Marcado: terça, 08/09, às 10h30.' } },
  { nome: 'Bebedouro 17/12: consulta remarcada no turno', texto: 'Remarquei para terça, 17/12, às 15h30.', agora: DIA_02_12, ferramentas: ['Remarcada de quarta-feira, 09/12/2026 às 08:00 para quinta-feira, 17/12/2026 às 15:30. Confirme.'], esperado: { motivo: 'trocado', trocou: true, saida: 'Remarquei para quinta, 17/12, às 15h30.' } },
  // lastro pela consulta GRAVADA (3, Imperatriz 05/12): o bloco do prompt (Kommo) e `data_consulta` (CRM novo); sem ferramenta no turno
  { nome: 'Imperatriz 05/12 (1): bloco <consulta_do_paciente> do Kommo', texto: 'Sua consulta está para sexta-feira, 05/12, às 07:30.', agora: DIA_04_12, prompt: consultaDePe('05/12/2026'), esperado: { motivo: 'trocado', trocou: true, saida: 'Sua consulta está para sábado, 05/12, às 07:30.' } },
  { nome: 'Imperatriz 05/12 (2): próximo agendamento da recepção no bloco', texto: 'Combinado: sexta, 05/12 às 07:30.', agora: DIA_04_12, prompt: bloco('- Próximo agendamento: consulta com o nosso especialista em **05/12/2026 às 07:30**, com a equipe.'), esperado: { motivo: 'trocado', trocou: true, saida: 'Combinado: sábado, 05/12 às 07:30.' } },
  { nome: 'Imperatriz 05/12 (3): data_consulta do cartão do CRM novo', texto: 'Te espero na sexta (05/12), às 07:30.', agora: DIA_04_12, attrs: { data_consulta: '2026-12-05', situacao_consulta: 'Confirmado' }, esperado: { motivo: 'trocado', trocou: true, saida: 'Te espero no sábado (05/12), às 07:30.' } },
  // SEM lastro (2): a régua de resgate fala da data da retomada, não de consulta, e não tem lastro à mão
  { nome: 'Imperatriz-resgate 12/10: régua sem lastro', texto: 'Posso te chamar de novo terça, 12/10, sem compromisso?', agora: new Date('2026-10-08T15:00:00Z'), esperado: { motivo: 'data_sem_lastro', trocou: false, saida: 'Posso te chamar de novo terça, 12/10, sem compromisso?' } },
  { nome: 'Imperatriz-resgate 15/10: régua sem lastro', texto: 'Volto a te procurar sexta, 15/10, tudo bem?', agora: new Date('2026-10-08T15:00:00Z'), esperado: { motivo: 'data_sem_lastro', trocou: false, saida: 'Volto a te procurar sexta, 15/10, tudo bem?' } },
  // o caso espelho (1, Taubaté): o paciente pediu quarta 07/10, a agenda diz quarta 07/10, a Sofia escreveu «quarta, 08/10» (08/10 é quinta). Trocar para «quinta» levaria o paciente ao dia errado.
  { nome: 'Taubaté 07/10: dia certo, data errada, lastro no turno', texto: 'Fica quarta, 08/10, às 9h?', agora: new Date('2026-10-05T15:00:00Z'), ferramentas: [ferramenta('2026-10-07', 'quarta-feira, 07/10/2026')], esperado: { motivo: 'data_diverge_da_agenda', trocou: false, saida: 'Fica quarta, 08/10, às 9h?' } },
];

test('os 10 casos do QA de 180 dias: com lastro troca (7), sem lastro e no espelho NÃO troca e diz o motivo (3)', () => {
  assert.equal(CASOS.length, 10);
  let trocados = 0;
  for (const c of CASOS) {
    const r = corrigirDiaDaSemana(c.texto, c.agora, SP, lastroDoCaso(c));
    assert.equal(r.texto, c.esperado.saida, c.nome);
    assert.deepEqual(r.decisoes.map((d) => [d.motivo, d.trocou]), [[c.esperado.motivo, c.esperado.trocou]], c.nome);
    if (r.decisoes[0]!.trocou) trocados++;
  }
  assert.equal(trocados, 7, 'dos 10 casos a regra nova troca 7 (4 com lastro no turno + 3 pela consulta gravada) e deixa passar 3');
});

test('os mesmos 10 casos SEM lastro: nenhum troca (a regra velha trocaria os 9 de data certa e o de data errada)', () => {
  for (const c of CASOS) {
    const r = corrigirDiaDaSemana(c.texto, c.agora, SP);
    assert.equal(r.texto, c.texto, c.nome);
    assert.ok(r.decisoes.every((d) => !d.trocou), c.nome);
    assert.ok(r.decisoes.every((d) => d.motivo === 'data_sem_lastro'), `${c.nome}: sem lastro nenhum, nem o espelho se sabe`);
  }
});

test('o espelho só vale se o DIA escrito bate com o dia de uma data do lastro; senão é «sem lastro» (a mutação «espelho sempre que há lastro» cai aqui)', () => {
  const agora = new Date('2026-10-05T15:00:00Z');
  const lastro = ['2026-10-07']; // quarta
  const um = (texto: string) => corrigirDiaDaSemana(texto, agora, SP, lastro);
  // sexta, 08/10: 08/10 é quinta, e sexta não é o dia do lastro (quarta): não há como dizer qual dos dois errou
  assert.deepEqual(um('Fica sexta, 08/10, às 9h?').decisoes.map((d) => d.motivo), ['data_sem_lastro']);
  // quarta, 08/10: o dia é o do lastro, a data não
  assert.deepEqual(um('Fica quarta, 08/10, às 9h?').decisoes.map((d) => d.motivo), ['data_diverge_da_agenda']);
  // a data BATE com o lastro: troca normalmente (07/10 é quarta; «terça» sai)
  assert.deepEqual(um('Fica terça, 07/10, às 9h?').decisoes.map((d) => [d.motivo, d.trocou]), [['trocado', true]]);
  // nenhum dos dois muda o texto sem ser a troca
  assert.equal(um('Fica quarta, 08/10, às 9h?').texto, 'Fica quarta, 08/10, às 9h?');
});

test('lastro é por DATA completa: o mesmo dd/mm de outro ano não vale', () => {
  // 05/12/2026 é sábado; o lastro é 05/12/2025 (sexta): outra data
  const r = corrigirDiaDaSemana('Fica sexta, 05/12, às 9h?', DIA_04_12, SP, ['2025-12-05']);
  assert.equal(r.texto, 'Fica sexta, 05/12, às 9h?');
  assert.deepEqual(r.decisoes.map((d) => d.motivo), ['data_sem_lastro'], 'um ano de distância não é o erro de digitar a data ao lado');
});

test('as outras regras de corte vêm ANTES do lastro: com lastro e relativa, o motivo segue «relativa»; sem lastro e relativa também', () => {
  assert.deepEqual(corrigirDiaDaSemana('Amanhã, terça, 09/12, às 11h.', DIA_02_12, SP, ['2026-12-09']).decisoes.map((d) => d.motivo), ['relativa']);
  assert.deepEqual(corrigirDiaDaSemana('Amanhã, terça, 09/12, às 11h.', DIA_02_12, SP, []).decisoes.map((d) => d.motivo), ['relativa']);
});

test('datasDasFerramentas: só o dia CONFIRMADO e o da consulta marcada; nunca o carimbo da consulta nem a data pedida que não tinha vaga', () => {
  const comAvanco =
    'Horários CONFIRMADOS com a clínica em segunda-feira, 14/12/2026 (2026-12-14): 09:00, 10:30. A data sexta-feira, 11/12/2026 não tinha vaga (lotada, feriado ou sem atendimento) — ' +
    'segunda-feira, 14/12/2026 é o PRÓXIMO dia com horário. (Agenda consultada em 09/12/2026 às 08:00, horário da clínica. Esta lista vale para agora.)';
  assert.deepEqual(datasDasFerramentas([comAvanco], '2026-12-09T08:00'), ['2026-12-14']);
  // sem vaga nenhuma: nenhuma data (o carimbo é o dia DA CONSULTA, não um horário)
  assert.deepEqual(datasDasFerramentas(['Não encontrei horário livre de 2026-12-10 até 2026-01-09 (varri os próximos 30 dias). (Agenda consultada em 09/12/2026 às 08:00, horário da clínica.)'], '2026-12-09T08:00'), []);
  // bloqueado, recusado, cancelado e presença confirmada não dão data
  for (const r of ['AGENDAMENTO PAUSADO pela recepção. NÃO ofereça nenhum horário.', 'RECUSADO: este paciente já tem consulta marcada para 10/12/2026.', 'Consulta de 10/12/2026 às 08:00 cancelada.', 'Presença confirmada para 10/12/2026 às 08:00. Agradeça.', '']) {
    assert.deepEqual(datasDasFerramentas([r], '2026-12-09T08:00'), [], r);
  }
  // marcada e remarcada: a data NOVA
  assert.deepEqual(datasDasFerramentas(['Consulta marcada para quinta-feira, 10/12/2026 às 08:00.', 'Remarcada de quinta-feira, 10/12/2026 às 08:00 para sexta-feira, 11/12/2026 às 09:00.'], '2026-12-09T08:00').sort(), ['2026-12-10', '2026-12-11']);
  // texto de ferramenta que não começa pela frase da ferramenta (uma fala qualquer) não é lastro
  assert.deepEqual(datasDasFerramentas(['O paciente disse: Horários CONFIRMADOS com a clínica em sexta-feira (2026-12-11): 09:00. '], '2026-12-09T08:00'), []);
});

test('dataDoBlocoDaConsulta: só a consulta de PÉ em negrito; a já atendida, a que passou, a desmarcada e a não confirmada não entram', () => {
  assert.deepEqual(dataDoBlocoDaConsulta(consultaDePe('10/12/2026')), ['2026-12-10']);
  const comAtendida = bloco('Lido AGORA no sistema da clínica (foi a equipe que marcou, não você):\n- Já foi atendido: consulta de retorno em 03/12/2026 às 10:00.\n- Próximo agendamento: sessão de tratamento em **10/12/2026 às 14:00**, com a equipe.');
  assert.deepEqual(dataDoBlocoDaConsulta(comAtendida), ['2026-12-10'], 'a data da consulta já atendida não é lastro');
  assert.deepEqual(dataDoBlocoDaConsulta(bloco('A consulta deste paciente era 03/12/2026 às 10:00 e essa data JÁ PASSOU (hoje é quarta-feira, 09/12/2026).')), []);
  assert.deepEqual(dataDoBlocoDaConsulta(bloco('A consulta deste paciente foi DESMARCADA no sistema da clínica.')), []);
  assert.deepEqual(dataDoBlocoDaConsulta(bloco('Este paciente TEM consulta marcada, mas eu NÃO consegui confirmar o dia e a hora.')), []);
  assert.deepEqual(dataDoBlocoDaConsulta('sem bloco, mas com **10/12/2026 às 14:00** e Próximo agendamento: no meio do prompt'), [], 'só dentro do bloco');
  assert.deepEqual(dataDoBlocoDaConsulta(null), []);
});

test('dataDaConsultaGravada (CRM novo): só situação que ainda vai acontecer e data que existe', () => {
  for (const situacao of ['Agendado', 'Confirmado', 'Remarcado']) assert.deepEqual(dataDaConsultaGravada({ data_consulta: '2026-12-10', situacao_consulta: situacao }), ['2026-12-10'], situacao);
  for (const situacao of ['Cancelado', 'Não compareceu', 'Atendido', '', undefined]) assert.deepEqual(dataDaConsultaGravada({ data_consulta: '2026-12-10', situacao_consulta: situacao }), [], String(situacao));
  assert.deepEqual(dataDaConsultaGravada({ data_consulta: '2026-02-31', situacao_consulta: 'Agendado' }), []);
  assert.deepEqual(dataDaConsultaGravada({ data_consulta: '', situacao_consulta: 'Agendado' }), []);
  assert.deepEqual(dataDaConsultaGravada({ situacao_consulta: 'Agendado' }), []);
  assert.deepEqual(dataDaConsultaGravada(undefined), []);
});

test('guardrail: LIGADA sem `datasComLastro` não troca e anota «data_sem_lastro»; com o lastro troca; no SECO a decisão é a mesma e o texto sai igual', () => {
  _semearParaTeste([
    { slug: 'dia-lastro', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' },
    { slug: 'dia-lastro-seco', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'seco' },
  ]);
  const sem = aplicarGuardrail(TEXTO, unidade('dia-lastro'), { agora: DIA_02_12 });
  assert.equal(sem.text, TEXTO);
  assert.deepEqual(sem.diaDaSemana, { estado: 'ligado', decisoes: [{ de: 'terça', para: 'quarta', data: '09/12', motivo: 'data_sem_lastro', trocou: false }] });
  assert.equal(aplicarGuardrail(TEXTO, unidade('dia-lastro'), { agora: DIA_02_12, datasComLastro: [] }).text, TEXTO);
  const com = aplicarGuardrail(TEXTO, unidade('dia-lastro'), { agora: DIA_02_12, datasComLastro: ['2026-12-09'] });
  assert.equal(com.text, CERTO);
  assert.deepEqual(com.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['trocado', true]]);
  const seco = aplicarGuardrail(TEXTO, unidade('dia-lastro-seco'), { agora: DIA_02_12, datasComLastro: ['2026-12-09'] });
  assert.equal(seco.text, TEXTO);
  assert.deepEqual(seco.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['trocado', false]]);
  // o espelho pelo guardrail: lastro quarta 09/12, frase «quarta, 10/12» (10/12 é quinta)
  const espelho = aplicarGuardrail('Fica quarta, 10/12, às 9h.', unidade('dia-lastro'), { agora: DIA_02_12, datasComLastro: ['2026-12-09'] });
  assert.equal(espelho.text, 'Fica quarta, 10/12, às 9h.');
  assert.deepEqual(espelho.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['data_diverge_da_agenda', false]]);
});

test('registrarDoDia: «data_sem_lastro» e «data_diverge_da_agenda» são «pularia» (deixou como está), com o código do motivo e sem o texto', () => {
  const chamadas: Simulacao[] = [];
  const simular = ((_u: unknown, _a: string, s: Simulacao) => void chamadas.push(s)) as never;
  registrarDoDia({ id: 'u1', slug: 'x' }, 4321, { de: 'quarta', para: 'quinta', data: '08/10', motivo: 'data_diverge_da_agenda', trocou: false }, simular);
  registrarDoDia({ id: 'u1', slug: 'x' }, 4322, { de: 'terça', para: 'quarta', data: '09/12', motivo: 'data_sem_lastro', trocou: false }, simular);
  assert.deepEqual(chamadas.map((c) => [c.acao, c.valor]), [['pularia', 'quarta em 08/10 (fica: data_diverge_da_agenda)'], ['pularia', 'terça em 09/12 (fica: data_sem_lastro)']]);
  assert.match(String(chamadas[0]!.motivo), /deixou como está: data_diverge_da_agenda$/);
});

test('diaDaSemanaNaDeclaracao: a declaração leva o MESMO lastro; sem ele não troca (senão o validar veria declaração trocada e texto não)', () => {
  const d = declaracao('Terça, 17/12? Passo à equipe.');
  assert.equal(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP), d);
  assert.equal(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP, []), d);
  assert.equal(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP, ['2026-12-18']), d, 'lastro de outra data');
  assert.match(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP, ['2026-12-17'])!.mensagem, /^Quinta, 17\/12/);
});

test('fiação do grafo: o lastro sai dos resultados do turno e do bloco da consulta, vai ao guardrail e à declaração; a régua não passa nada', () => {
  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(fonte, /const lastroDoDia = lastroDoTurno\(\{ resultados: doTurno, agoraLocal: agoraLocalISO\(fusoDaUnidade\(unit\), agoraDoTurno\), prompt: promptDoTurno \}\);/);
  const g = fonte.indexOf('const guardBruto = aplicarGuardrail(');
  assert.ok(g > fonte.indexOf('const lastroDoDia'));
  assert.match(fonte.slice(g, g + 400), /datasComLastro: lastroDoDia,/);
  const regua = readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8');
  assert.ok(!regua.includes('datasComLastro'), 'a régua não tem lastro à mão: fica sem troca (data_sem_lastro)');
});

// ── o CRM novo com lastro ────────────────────────────────────────────────────────────────────────────────

async function sofiaComLastro(slug: string, reply: string, extra: { actions?: Array<{ tool: string; args: Record<string, unknown>; result: string }>; attrs?: Record<string, unknown> }) {
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const rodarTeste = (async () => ({ ok: true as const, reply, actions: extra.actions ?? [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(slug), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida: { ...lida, attrs: extra.attrs ?? {} }, chat, agora: () => DIA_02_12 },
    { rodarTeste, simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_DIA_DA_SEMANA) };
}

test('CRM novo: sem lastro (cartão vazio, sem ferramenta) a resposta sai IGUAL e o motivo é «data_sem_lastro»', async () => {
  _semearParaTeste([{ slug: 'crm-sem-lastro', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaComLastro('crm-sem-lastro', TEXTO, {});
  assert.equal(resposta, TEXTO);
  assert.equal(simuladas.length, 1);
  assert.equal(simuladas[0]!.s.valor, 'terça em 09/12 (fica: data_sem_lastro)');
});

test('CRM novo: lastro pelo consultar_horarios da rodada, pela consulta marcada na rodada e pela data_consulta do cartão; consulta cancelada no cartão não é lastro', async () => {
  _semearParaTeste([{ slug: 'crm-lastro', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const horarios = await sofiaComLastro('crm-lastro', TEXTO, { actions: [{ tool: 'consultar_horarios', args: {}, result: ferramenta('2026-12-09', 'quarta-feira, 09/12/2026', '11:00', '02/12/2026 às 12:00') }] });
  assert.equal(horarios.resposta, CERTO);
  const marcou = await sofiaComLastro('crm-lastro', TEXTO, { actions: [{ tool: 'agendar_consulta', args: {}, result: 'Consulta marcada para quarta-feira, 09/12/2026 às 11:00. Confirme.' }] });
  assert.equal(marcou.resposta, CERTO);
  const gravada = await sofiaComLastro('crm-lastro', TEXTO, { attrs: { data_consulta: '2026-12-09', situacao_consulta: 'Agendado' } });
  assert.equal(gravada.resposta, CERTO);
  const cancelada = await sofiaComLastro('crm-lastro', TEXTO, { attrs: { data_consulta: '2026-12-09', situacao_consulta: 'Cancelado' } });
  assert.equal(cancelada.resposta, TEXTO);
  // lastro de OUTRO dia: não troca (a agenda diz quarta 09/12 e a frase tem «terça, 10/12», 10/12 é quinta)
  const outroDia = await sofiaComLastro('crm-lastro', 'Fica terça, 10/12, às 11h.', { attrs: { data_consulta: '2026-12-09', situacao_consulta: 'Agendado' } });
  assert.equal(outroDia.resposta, 'Fica terça, 10/12, às 11h.');
});

test('o espelho só conta com data do lastro A ATÉ 7 DIAS da escrita (dia igual por acaso, três semanas depois, é «sem lastro»)', () => {
  const agora = new Date('2026-10-05T15:00:00Z');
  const lastro = ['2026-10-07']; // quarta
  // «quarta, 08/10»: 08/10 é quinta, a 1 dia do lastro: espelho
  assert.deepEqual(corrigirDiaDaSemana('Fica quarta, 08/10, às 9h?', agora, SP, lastro).decisoes.map((d) => d.motivo), ['data_diverge_da_agenda']);
  // «quarta, 29/10»: 29/10 é quinta, a 22 dias: outra data qualquer, não é o erro de digitar a data ao lado
  assert.deepEqual(corrigirDiaDaSemana('Fica quarta, 29/10, às 9h?', agora, SP, lastro).decisoes.map((d) => d.motivo), ['data_sem_lastro']);
  // «quarta, 15/10»: 15/10 é quinta, a 8 dias do lastro: já fora
  assert.deepEqual(corrigirDiaDaSemana('Fica quarta, 15/10, às 9h?', agora, SP, lastro).decisoes.map((d) => d.motivo), ['data_sem_lastro']);
});

test('a checagem do lastro é a ÚLTIMA: artigo que a regra não reconhece e as outras regras de corte mantêm o motivo delas, com ou sem lastro', () => {
  for (const lastro of [[], ['2026-12-09']]) {
    assert.deepEqual(corrigirDiaDaSemana('Vejo nas terça, 09/12, às 11h.', DIA_02_12, SP, lastro).decisoes.map((d) => d.motivo), ['artigo_desconhecido']);
    assert.deepEqual(corrigirDiaDaSemana('A terça, 09/12: qual horário?', DIA_02_12, SP, lastro).decisoes.map((d) => d.motivo), ['artigo_solto']);
  }
});

test('lastroDoTurno: o turno que remarca ou cancela larga a consulta de ANTES (bloco do prompt e cartão); só ficam as datas das ferramentas', () => {
  const base = { agoraLocal: '2026-12-02T12:00', prompt: consultaDePe('09/12/2026'), attrs: { data_consulta: '2026-12-09', situacao_consulta: 'Agendado' } };
  assert.deepEqual(lastroDoTurno({ ...base, resultados: [] }).sort(), ['2026-12-09', '2026-12-09'], 'sem remarcar: o bloco e o cartão valem');
  assert.deepEqual(lastroDoTurno({ ...base, resultados: ['Remarcada de quarta-feira, 09/12/2026 às 11:30 para quinta-feira, 17/12/2026 às 15:30. Confirme.'] }), ['2026-12-17']);
  assert.deepEqual(lastroDoTurno({ ...base, resultados: ['Consulta remarcada de 09/12/2026 às 11:30 para quinta-feira, 17/12/2026 às 15:30. Confirme.'] }), [], 'o texto do seco do CRM novo: a de antes sai (e a nova não se lê, é o seco)');
  assert.deepEqual(lastroDoTurno({ ...base, resultados: ['Consulta de 09/12/2026 às 11:30 cancelada.'] }), []);
  assert.deepEqual(lastroDoTurno({ ...base, resultados: [ferramenta('2026-12-10', 'quinta-feira, 10/12/2026')] }).sort(), ['2026-12-09', '2026-12-09', '2026-12-10'], 'consultar horários não larga a consulta que existe');
});

test('CRM novo: a rodada que remarcou NÃO deixa a data velha do cartão como lastro', async () => {
  _semearParaTeste([{ slug: 'crm-remarcou', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const attrs = { data_consulta: '2026-12-09', situacao_consulta: 'Agendado' };
  const remarcada = { tool: 'remarcar_consulta', args: {}, result: 'Remarcada de quarta-feira, 09/12/2026 às 11:30 para quinta-feira, 17/12/2026 às 15:30. Confirme.' };
  // a de antes (09/12) saiu da agenda: «terça, 09/12» não tem mais lastro e fica como está; a nova (17/12) tem
  assert.equal((await sofiaComLastro('crm-remarcou', TEXTO, { attrs, actions: [remarcada] })).resposta, TEXTO);
  assert.equal((await sofiaComLastro('crm-remarcou', 'Fica terça, 17/12, às 15h30.', { attrs, actions: [remarcada] })).resposta, 'Fica quinta, 17/12, às 15h30.');
});

test('turno que consultou duas datas PRÓXIMAS: «quarta, 08/10» com lastro quarta 07/10 e quinta 08/10 não troca (dia certo, data errada); com 08/10 sozinho no lastro troca para quinta', () => {
  const agora = new Date('2026-10-05T15:00:00Z');
  const texto = 'Fica quarta, 08/10, às 9h?';
  const duas = corrigirDiaDaSemana(texto, agora, SP, ['2026-10-07', '2026-10-08']);
  assert.equal(duas.texto, texto);
  assert.deepEqual(duas.decisoes.map((d) => [d.motivo, d.trocou]), [['data_diverge_da_agenda', false]]);
  // controle: só a quinta 08/10 no lastro, não há outra data que cai na quarta: a data da agenda manda e o dia vira quinta
  const so = corrigirDiaDaSemana(texto, agora, SP, ['2026-10-08']);
  assert.equal(so.texto, 'Fica quinta, 08/10, às 9h?');
  assert.deepEqual(so.decisoes.map((d) => [d.motivo, d.trocou]), [['trocado', true]]);
  // duas datas a mais de 7 dias uma da outra: a outra não é «a data ao lado», troca
  const longe = corrigirDiaDaSemana(texto, agora, SP, ['2026-10-08', '2026-10-21']);
  assert.equal(longe.texto, 'Fica quinta, 08/10, às 9h?');
  // duas datas, nenhuma no dia escrito: troca
  assert.equal(corrigirDiaDaSemana(texto, agora, SP, ['2026-10-08', '2026-10-09']).texto, 'Fica quinta, 08/10, às 9h?');
});
