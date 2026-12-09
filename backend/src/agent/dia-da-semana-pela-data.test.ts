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
  ID_AUTOMACAO_DIA_DA_SEMANA,
  registrarDoDia,
} from './dia-da-semana-pela-data.js';
import { aplicarGuardrail } from './guardrail.js';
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

const troca = (texto: string, agora = DIA_02_12, tz = SP) => corrigirDiaDaSemana(texto, agora, tz);
const motivos = (texto: string, agora = DIA_02_12) => troca(texto, agora).decisoes.map((d) => d.motivo);

test('o calendário que o teste usa: 09/12/2026 é quarta, 17/12 é quinta, 05/12 é sábado, 10/12 é quinta', () => {
  assert.deepEqual(['2026-12-09', '2026-12-17', '2026-12-05', '2026-12-10'].map((d) => diaDaSemana(d)), ['quarta-feira', 'quinta-feira', 'sábado', 'quinta-feira']);
});

// ── o que deve ser trocado: os 6 casos reais, nas formas em que apareceram ───────────────────

test('os casos reais: «terça, dia 09/12», «terça, 17/12», «sexta-feira, 05/12», «sexta, 05/12», «05/12 é sexta-feira»', () => {
  const casos: Array<[string, Date, string, string, string]> = [
    ['Perfeito! Fica então terça, dia 09/12, às 11h?', DIA_02_12, 'Perfeito! Fica então quarta, dia 09/12, às 11h?', 'terça', 'quarta'],
    ['Tenho terça, 17/12, às 15h30. Pode ser?', DIA_02_12, 'Tenho quinta, 17/12, às 15h30. Pode ser?', 'terça', 'quinta'],
    ['Sua consulta está para sexta-feira, 05/12, às 07:30.', DIA_04_12, 'Sua consulta está para sábado, 05/12, às 07:30.', 'sexta', 'sábado'],
    ['Combinado: sexta, 05/12 às 07:30 😊', DIA_04_12, 'Combinado: sábado, 05/12 às 07:30 😊', 'sexta', 'sábado'],
    ['Só confirmando: 05/12 é sexta-feira, certo?', DIA_04_12, 'Só confirmando: 05/12 é sábado, certo?', 'sexta', 'sábado'],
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

test('todas as formas coladas: parênteses, sem vírgula, «dia», data primeiro, «cai numa»', () => {
  const t = (s: string) => troca(s).texto;
  assert.equal(t('Pode ser sexta (10/12)?'), 'Pode ser quinta (10/12)?');
  assert.equal(t('Pode ser sexta 10/12?'), 'Pode ser quinta 10/12?');
  assert.equal(t('Pode ser sexta, dia 10/12?'), 'Pode ser quinta, dia 10/12?');
  assert.equal(t('Pode ser dia 10/12, sexta?'), 'Pode ser dia 10/12, quinta?');
  assert.equal(t('Pode ser 10/12 (sexta)?'), 'Pode ser 10/12 (quinta)?');
  assert.equal(t('Fica 10/12 - sexta, ok?'), 'Fica 10/12 - quinta, ok?');
  assert.equal(t('O dia 10/12 cai numa sexta, ok?'), 'O dia 10/12 cai numa quinta, ok?');
  assert.equal(t('Sexta-feira - 10/12: confirmado.'), 'Quinta-feira - 10/12: confirmado.');
});

test('«-feira» só onde existe, e a caixa do que o modelo escreveu é mantida', () => {
  assert.equal(troca('Sexta-feira, 05/12, às 8h.', DIA_04_12).texto, 'Sábado, 05/12, às 8h.', 'sábado não tem «-feira»');
  assert.equal(troca('sexta, 05/12, às 8h.', DIA_04_12).texto, 'sábado, 05/12, às 8h.');
  assert.equal(troca('SEXTA 05/12.', DIA_04_12).texto, 'SÁBADO 05/12.');
  assert.equal(troca('Sábado, 10/12, às 8h.').texto, 'Quinta, 10/12, às 8h.', 'sem «-feira» no original: não inventa');
  assert.equal(troca('Sábado-feira, 10/12.').texto, 'Quinta-feira, 10/12.', '(texto torto do modelo) com «-feira» no original e dia que tem: mantém');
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

test('data com ano escrito: vale o ano escrito (4 ou 2 dígitos)', () => {
  assert.equal(troca('Sexta-feira, 05/12/2026.', DIA_04_12).texto, 'Sábado, 05/12/2026.');
  assert.equal(troca('Sexta, 05/12/26.', DIA_04_12).texto, 'Sábado, 05/12/26.');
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
  // «2/3, sexta» (fração ou código) dito em dezembro: 02/03 fica a 83 dias, longe demais para ser tratado como data
  assert.deepEqual(motivos('Fica 2/3, sexta.', DIA_09_12), ['data_longe']);
  // o mesmo vale para o ano escrito: 05/06/2027 é longe, mesmo com o ano na frase
  assert.deepEqual(motivos('Fica sexta, 05/06/2027.', DIA_09_12), ['data_longe']);
});

test('data no passado (mais de 7 dias antes de hoje): não mexe — «terça (3/10)» dita em dezembro, «sábado 24/7», datas antigas com ano', () => {
  // 03/10/2026 foi sábado: antes da regra de corte seria trocado em dezembro («terça (3/10)» → «sábado (3/10)») e estragaria a contagem
  assert.deepEqual(motivos('Sua terça (3/10) está confirmada.'), ['data_no_passado']);
  assert.equal(troca('Sua terça (3/10) está confirmada.').texto, 'Sua terça (3/10) está confirmada.');
  // «sábado 24/7»: 24/07/2026 foi sexta; sem a regra viraria «sexta 24/7» em dezembro
  assert.deepEqual(motivos('Atendimento sábado 24/7 pelo WhatsApp.'), ['data_no_passado']);
  assert.equal(troca('Atendimento sábado 24/7 pelo WhatsApp.').texto, 'Atendimento sábado 24/7 pelo WhatsApp.');
  assert.deepEqual(motivos('Foi terça, 03/10/2026.'), ['data_no_passado'], 'com ano escrito também');
  // a borda: 7 dias atrás ainda vale (02/12 é quarta; escrito em 09/12), 8 dias atrás não
  assert.equal(troca('Foi terça, 02/12.', DIA_09_12).texto, 'Foi quarta, 02/12.');
  assert.deepEqual(motivos('Foi terça, 01/12.', DIA_09_12), []); // 01/12 é terça: já bate
  assert.deepEqual(motivos('Foi quarta, 01/12.', DIA_09_12), ['data_no_passado']);
  // data de hoje e dos próximos dias continua valendo
  assert.equal(troca('Fica sexta, 10/12.', DIA_09_12).texto, 'Fica quinta, 10/12.');
});

test('número seguido de «h» é intervalo de horas, não data: «sábado 8/12h» fica como está', () => {
  for (const t of ['Fica sábado 8/12h.', 'Fica sábado, 8/12h, sem fechar.', 'Fica sábado (8/12h) o plantão.']) {
    assert.deepEqual(troca(t, DIA_09_12), { texto: t, decisoes: [] }, t);
  }
  assert.deepEqual(troca('Fica sábado 8/12 h.', DIA_09_12), { texto: 'Fica sábado 8/12 h.', decisoes: [] });
  // sem o «h» é data (08/12/2026 é terça, 1 dia antes de 09/12): troca
  assert.equal(troca('Fica sábado 8/12.', DIA_09_12).texto, 'Fica terça 8/12.');
  // «h» que começa outra palavra («há») não é hora
  assert.equal(troca('Fica sexta, 10/12 há vaga.', DIA_09_12).texto, 'Fica quinta, 10/12 há vaga.');
});

test('a mesma data duas vezes na mensagem: a frase está explicando o erro, nada muda', () => {
  const t = 'Você pediu sexta, 12/12, certo? Só que 12/12 é sábado.';
  const r = troca(t, DIA_09_12);
  assert.equal(r.texto, t);
  assert.ok(r.decisoes.length > 0 && r.decisoes.every((d) => d.motivo === 'data_repetida' && !d.trocou), JSON.stringify(r.decisoes));
  // a mesma data só uma vez: troca (12/12 é sábado)
  assert.equal(troca('Fica sexta, 12/12, certo?', DIA_09_12).texto, 'Fica sábado, 12/12, certo?');
  // datas diferentes não contam como repetida
  assert.equal(troca('Fica sexta, 12/12. Ou então sexta, 11/12 de tarde.', DIA_09_12).texto, 'Fica sábado, 12/12. Ou então sexta, 11/12 de tarde.');
});

test('maiúscula e minúscula: «Dia 10/12», «É sexta», «CAI NUMA SEXTA»', () => {
  assert.equal(troca('Sexta, Dia 10/12, às 9h.').texto, 'Quinta, Dia 10/12, às 9h.');
  assert.equal(troca('10/12 É sexta, certo?').texto, '10/12 É quinta, certo?');
  assert.equal(troca('O dia 10/12 Cai Numa sexta, ok?').texto, 'O dia 10/12 Cai Numa quinta, ok?');
});

// ── gênero: o artigo acompanha o dia ────────────────────────────────────────────────────────

test('o artigo concorda com o dia NOVO nos dois sentidos (a/o, na/no, da/do, numa/num, pela/pelo, nesta/neste, à/ao), na caixa do original', () => {
  // 05/12/2026 é sábado (masculino): a sexta (feminino) vira sábado; 10/12 é quinta (feminino): o sábado (masculino) vira quinta
  const casos: Array<[string, string]> = [
    ['Fica na sexta, 05/12, às 9h.', 'Fica no sábado, 05/12, às 9h.'],
    ['Fica Na sexta, 05/12, às 9h.', 'Fica No sábado, 05/12, às 9h.'],
    ['Sobre a consulta da sexta, 05/12, tudo certo.', 'Sobre a consulta do sábado, 05/12, tudo certo.'],
    ['O dia 05/12 cai numa sexta, ok?', 'O dia 05/12 cai num sábado, ok?'],
    ['Confirmo pela sexta, 05/12.', 'Confirmo pelo sábado, 05/12.'],
    ['Confirmo NA SEXTA, 05/12.', 'Confirmo NO SÁBADO, 05/12.'],
    ['Vai à sexta, 05/12.', 'Vai ao sábado, 05/12.'],
    ['05/12 cai na sexta, ok?', '05/12 cai no sábado, ok?'],
  ];
  for (const [entra, sai] of casos) assert.equal(troca(entra, DIA_04_12).texto, sai, entra);
  const volta: Array<[string, string]> = [
    ['Fica no sábado, 10/12, às 9h.', 'Fica na quinta, 10/12, às 9h.'],
    ['Sobre o horário do domingo, 10/12, tudo certo.', 'Sobre o horário da quinta, 10/12, tudo certo.'],
    ['O dia 10/12 cai num domingo, ok?', 'O dia 10/12 cai numa quinta, ok?'],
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

test('«a/o» sozinhos antes do dia são ordinal («A segunda: 10/12»): não troca', () => {
  for (const t of ['A segunda: 10/12 às 9h.', 'Fica a sexta, 10/12.', 'Prefiro o sábado, 10/12.']) {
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
    ['Só confirmando: 05/12 é sexta-feira, certo?', 'Só confirmando: 05/12 é sábado, certo?'],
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

test('outras palavras que ancoram o dia («próxima sexta», «sexta que vem», «esta sexta», «semana que vem»): nada muda, o motivo é «relativa»', () => {
  for (const t of ['Posso te encaixar na próxima sexta, 10/12?', 'Fica 10/12, sexta que vem, às 9h.', 'Pode ser esta sexta (10/12)?', 'Na semana que vem, sexta, 10/12, tem vaga.', 'Nesta sexta-feira, 10/12, às 9h.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['relativa'], t);
  }
});

test('contagem («sessão 3/10», «terça (3/10)»): sem ano escrito, a barra não é data e nada muda; com ano escrito é data', () => {
  for (const t of ['Sua sessão de terça (3/10) está confirmada.', 'Parcela de sexta 1/2 foi paga.', 'Etapa 5/12, sexta, concluída.', 'É a vez de terça, 3/10.']) {
    const r = troca(t);
    assert.equal(r.texto, t, t);
    assert.deepEqual(r.decisoes.map((d) => d.motivo), ['contagem'], t);
  }
  // com ano a barra é data de verdade, mesmo numa frase que fala de sessão (03/10/2026 é sábado)
  assert.equal(troca('A sessão é terça, 12/12/2026.').texto, 'A sessão é sábado, 12/12/2026.');
  // «no» (preposição) não é «nº»; o artigo acompanha o dia novo
  assert.equal(troca('Fica no sexta 10/12.').texto, 'Fica na quinta 10/12.');
});

test('«e» (conjunção) não é o «é» de «10/12 é quinta»: «Tenho 10/12 e sexta» oferece dois dias e não é mexido', () => {
  const t = 'Tenho 10/12 e sexta à tarde, qual prefere?';
  assert.deepEqual(troca(t), { texto: t, decisoes: [] });
  // com o acento é a afirmação «10/12 é sexta»
  assert.equal(troca('Tenho 10/12 é sexta à tarde.').texto, 'Tenho 10/12 é quinta à tarde.');
});

test('um dia da semana colado a duas datas vale UMA decisão (a contagem do seco não infla)', () => {
  const r = troca('Pode 10/12 sexta 12/12 ou 13/12?');
  assert.equal(r.texto, 'Pode 10/12 sexta 12/12 ou 13/12?');
  assert.equal(r.decisoes.length, 1, JSON.stringify(r.decisoes));
  assert.equal(r.decisoes[0]!.motivo, 'mais_de_uma_data');
});

test('data que não existe: nada muda (31/02, 29/02 fora de ano bissexto, mês 13)', () => {
  for (const t of ['Fica sexta, 31/02.', 'Fica sexta, 29/02/2027.', 'Fica sexta, 10/13.', 'Fica sexta, 00/12.']) {
    assert.equal(troca(t).texto, t, t);
  }
  assert.deepEqual(motivos('Fica sexta, 31/02.'), ['data_invalida']);
  // 29/02/2028 existe (bissexto) e é terça
  assert.equal(troca('Fica sexta, 29/02/2028.', new Date('2028-02-20T15:00:00Z')).texto, 'Fica terça, 29/02/2028.');
});

test('dia da semana e data em lugares separados, ou só um deles: não são lidos', () => {
  for (const t of [
    'Atendemos quinta às 8h, e o dia 10/12 está livre.',
    'Quinta é o dia que atendemos. Vaga em 10/12.',
    'Sua consulta é quinta às 8h, dia 10/12.',
    'Sexta-feira temos horário livre.',
    'A data é 10/12.',
    'De segunda a sexta, das 8h às 18h.',
  ]) {
    assert.deepEqual(troca(t), { texto: t, decisoes: [] }, t);
  }
  // os mesmos lugares separados, mas com o dia da semana que NÃO bate com a data (10/12/2026 é quinta): só o «colado» é lido
  for (const t of ['Atendemos sexta às 8h, e o dia 10/12 está livre.', 'Sexta é o dia que atendemos. Vaga em 10/12.', 'Sua consulta é sexta às 8h, dia 10/12.']) {
    assert.deepEqual(troca(t), { texto: t, decisoes: [] }, t);
  }
});

test('o que parece data e não é: fração («1/2 hora»), código e número com barra', () => {
  for (const t of ['Caminhe quinta 1/2 hora por dia.', 'Tome sexta 1/2 dose.', 'Protocolo sexta 99/9999-99.', 'Pedido sexta 12/12/2026/3.']) {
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
const TEXTO = 'Perfeito! Fica então terça, dia 09/12, às 11h. Posso confirmar?';
const CERTO = 'Perfeito! Fica então quarta, dia 09/12, às 11h. Posso confirmar?';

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
  const g = aplicarGuardrail(TEXTO, unidade('dia-desligada'), { agora: DIA_02_12 });
  assert.equal(g.text, TEXTO);
  assert.equal(g.diaDaSemana, undefined);
});

test('LIGADA: troca o dia, devolve a decisão, e NÃO conta como reescrita do código (o validar segue valendo)', () => {
  _semearParaTeste([{ slug: 'dia-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const g = aplicarGuardrail(TEXTO, unidade('dia-ligada'), { agora: DIA_02_12 });
  assert.equal(g.text, CERTO);
  assert.deepEqual(g.diaDaSemana, { estado: 'ligado', decisoes: [{ de: 'terça', para: 'quarta', data: '09/12', motivo: 'trocado', trocou: true }] });
  assert.equal(g.rewritten, false, 'rewritten = texto do código: faria o grafo pular o validar');
  assert.deepEqual(g.triggered, [], 'triggered vazio: o grafo só refaz a chamada final quando nada disparou');
});

test('o guardrail usa o relógio que recebe (`agora`) para o ano da data sem ano, não o da máquina', () => {
  _semearParaTeste([{ slug: 'dia-relogio', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const t = 'Fica sexta-feira, 05/12, às 9h. Pode ser?';
  const g = aplicarGuardrail(t, unidade('dia-relogio'), { agora: DIA_04_12_2025 });
  assert.equal(g.text, t, '05/12/2025 é sexta: já bate');
  assert.equal(g.diaDaSemana, undefined);
});

test('SECO: decide e devolve a decisão, mas o texto sai IGUAL', () => {
  _semearParaTeste([{ slug: 'dia-seca', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'seco' }]);
  const g = aplicarGuardrail(TEXTO, unidade('dia-seca'), { agora: DIA_02_12 });
  assert.equal(g.text, TEXTO);
  assert.deepEqual(g.diaDaSemana, { estado: 'seco', decisoes: [{ de: 'terça', para: 'quarta', data: '09/12', motivo: 'trocado', trocou: false }] });
  assert.equal(g.rewritten, false);
});

test('LIGADA com o dia certo ou sem par: nada muda e não há decisão; com motivo para não trocar: o texto fica e a decisão diz por quê', () => {
  _semearParaTeste([{ slug: 'dia-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  for (const t of ['Fica quarta, 09/12, às 11h.', 'Posso te ajudar com o agendamento?']) {
    const g = aplicarGuardrail(t, unidade('dia-ligada'), { agora: DIA_02_12 });
    assert.equal(g.text, t, t);
    assert.equal(g.diaDaSemana, undefined, t);
  }
  const g = aplicarGuardrail('Amanhã, terça, 09/12, às 11h.', unidade('dia-ligada'), { agora: DIA_02_12 });
  assert.equal(g.text, 'Amanhã, terça, 09/12, às 11h.');
  assert.deepEqual(g.diaDaSemana?.decisoes.map((d) => [d.motivo, d.trocou]), [['relativa', false]]);
});

test('convive com as outras travas: preço corrigido no mesmo texto leva a troca junto; lacuna sem dado devolve a frase de reserva sem decisão', () => {
  _semearParaTeste([{ slug: 'dia-preco', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const ficha = 'A CONSULTA presencial: R$ 350 no dia, ou R$ 200 com pagamento antecipado do sinal de R$ 50 (R$ 50 agora por Pix + R$ 150 no dia).';
  const u = { ...unidade('dia-preco'), sourceProdutos: ficha, spineEnabled: true, acceptsAdvancePayment: true, sinalPixCentavos: null } as unknown as Unit;
  const corrigido = aplicarGuardrail('Fica terça, 09/12. O sinal é de R$ 80 para garantir o horário.', u, { agora: DIA_02_12 });
  assert.equal(corrigido.text, 'Fica quarta, 09/12. O sinal é de R$ 50 para garantir o horário.');
  assert.equal(corrigido.rewritten, true, 'o preço foi corrigido: aí sim é texto do código');
  assert.equal(corrigido.diaDaSemana?.decisoes[0]?.trocou, true);
  const reserva = aplicarGuardrail('Fica terça, 09/12. Nosso endereço é [endereço da clínica].', u, { agora: DIA_02_12 });
  assert.match(reserva.text, /^Deixa eu confirmar esse dado/);
  assert.equal(reserva.diaDaSemana, undefined);
});

test('o «amanhã» que é hoje e o dia da semana convivem: cada trava cuida da sua frase', () => {
  _semearParaTeste([
    { slug: 'dia-ambas', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' },
    { slug: 'dia-ambas', automacao: 'amanha-que-e-hoje', estado: 'ligado' },
  ]);
  // quarta 02/12 de manhã (7h29 em SP): «amanhã, quarta-feira» é hoje; e «terça, 09/12» está errada
  const g = aplicarGuardrail('Sua presença está confirmada para amanhã, quarta-feira, às 08:30. Depois, terça, 09/12, às 10h.', unidade('dia-ambas'), { agora: new Date('2026-12-02T10:29:00Z') });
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
    const g = aplicarGuardrail(msg, u, { agora: DIA_02_12 });
    assert.match(g.text, /^Quinta, 17\/12/, msg);
    const decl = declaracao(msg);
    assert.equal(mesmoTexto(decl.mensagem, g.text), false, `a armadilha existe para: ${msg}`);
    assert.deepEqual(passa(entrada(g.text, decl)), [], 'sem o conserto o validar não vê a declaração');
    const decl2 = diaDaSemanaNaDeclaracao(decl, DIA_02_12, SP)!;
    assert.match(decl2.mensagem, /^Quinta, 17\/12/);
    assert.equal(mesmoTexto(decl2.mensagem, g.text), true, msg);
    assert.deepEqual(passa(entrada(g.text, decl2)), ['passa-sem-pausar'], msg);
    assert.deepEqual(passa({ ...entrada(g.text, decl2), pausouNoTurno: true }), [], msg);
  }
});

test('VALIDAR: a marcação declarada também segue conferida depois da troca', () => {
  _semearParaTeste([{ slug: 'dia-validar', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const msg = 'Terça, 17/12 marcada!';
  const g = aplicarGuardrail(msg, unidade('dia-validar'), { agora: DIA_02_12 });
  const decl = declaracao(msg, { passaAEquipe: false, afirmaMarcacao: true });
  const decl2 = diaDaSemanaNaDeclaracao(decl, DIA_02_12, SP)!;
  assert.ok(validarResposta(entrada(g.text, decl2)).some((a) => a.motivo === 'marcacao-sem-crm'));
});

test('diaDaSemanaNaDeclaracao: sem declaração ou sem troca devolve o que recebeu', () => {
  const d = declaracao('Quarta, 09/12, às 11h.');
  assert.equal(diaDaSemanaNaDeclaracao(d, DIA_02_12, SP), d);
  assert.equal(diaDaSemanaNaDeclaracao(null, DIA_02_12, SP), null);
});

// ── a fiação: régua e grafo ────────────────────────────────────────────────────────────────

test('a régua aproveita o texto trocado e registra; o grafo acerta o histórico e a declaração e deixa o rastro depois da confirmação padronizada', () => {
  const regua = readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8');
  assert.match(regua, /for \(const d of guard\.diaDaSemana\?\.decisoes \?\? \[\]\) registrarDoDia\(unit, args\.leadId, d\);/);
  assert.match(regua, /return guard\.rewritten \|\| guard\.diaDaSemana\?\.decisoes\.some\(\(d\) => d\.trocou\) \? guard\.text : tratado;/);

  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const i = fonte.indexOf('const trocouODia = ');
  assert.ok(i > fonte.indexOf('if (guard.rewritten) {'), 'o bloco vem depois do tratamento de rewritten');
  const bloco = fonte.slice(i, i + 700);
  assert.match(bloco, /if \(!guard\.rewritten\) response\.content = guard\.text;/);
  assert.match(bloco, /respostaEstruturada = diaDaSemanaNaDeclaracao\(respostaEstruturada, agoraDoTurno, fusoDaUnidade\(unit\)\);/);
  const j = fonte.indexOf('const substituida = trocouODia');
  assert.ok(j > fonte.indexOf('confirmacaoSubstituiuOTextoDoDia = true;'), 'o rastro tem de vir depois da confirmação padronizada');
  const rastro = fonte.slice(j, j + 1500);
  assert.match(rastro, /response\.content === FALLBACK_LOOP_GUARDRAIL \|\| confirmacaoSubstituiuOTextoDoDia/);
  assert.match(rastro, /if \(!\(substituida && d\.trocou\)\) registrarDoDia\(unit, Number\(state\.leadId \|\| leadIdDaConversa \|\| 0\), d\)/);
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

async function sofiaDoCrmNovo(slug: string, reply: string, quando: Date = DIA_02_12) {
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const r = await rodarSofiaDoChatwoot(
    { unit: unidade(slug), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida, chat, agora: () => quando },
    { rodarTeste: modelo(reply), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_DIA_DA_SEMANA) };
}

test('CRM novo, LIGADA: a resposta sai com o dia certo e a troca fica registrada (aqui não há rastro por turno)', async () => {
  _semearParaTeste([{ slug: 'crm-ligada', automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-ligada', TEXTO);
  assert.equal(resposta, CERTO);
  assert.equal(simuladas.length, 1);
  assert.deepEqual([simuladas[0]!.s.acao, simuladas[0]!.s.valor], ['gravaria', 'terça → quarta (09/12)']);
  assert.match(String(simuladas[0]!.s.motivo), /trocou: trocado/);
  // o ano da data vem do relógio do pedido (`agora`), não da máquina: em 28/12/2026, «segunda, 05/01» é janeiro de 2027 (terça)
  const virada = await sofiaDoCrmNovo('crm-ligada', 'Fica segunda, 05/01, às 9h. Pode ser?', DIA_28_12);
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
