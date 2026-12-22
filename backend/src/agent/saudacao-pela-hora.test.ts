/**
 * «Saudação pela hora»: «Bom dia» dito à tarde. Textos SINTÉTICOS (nenhum dado de paciente); os formatos vêm da medição de 14 dias em produção (34 mensagens,
 * todas com o cumprimento na abertura: «Bom dia! 😊 …», «Oi, bom dia! …», «Boa tarde, <nome>! …»).
 * Cada grupo vale nos dois sentidos: o que DEVE ser trocado e o que NÃO pode ser mexido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';

import { corrigirSaudacaoPelaHora, registrarDaSaudacao, saudacaoNaDeclaracao, saudacaoPelaHoraEstado, saudacaoSegueNoTexto, ID_AUTOMACAO_SAUDACAO } from './saudacao-pela-hora.js';
import { mesmoTexto, validarResposta, type EntradaDaValidacao } from './validar-resposta.js';
import type { RespostaEstruturada } from './responder-tool.js';
import { aplicarGuardrail } from './guardrail.js';
import { cumprimentoForaDeHora, cumprimentoQueServeAHora } from '../lib/revisora-de-saida.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { automacaoPorId } from '../lib/automacoes.js';
import { rodarSofiaDoChatwoot, type ConversaLida, type PortaDoChatwoot } from '../lib/chatwoot-sofia.js';
import type { Simulacao } from '../lib/so-no-papel.js';

const h = (hora: number, min = 0) => ({ hora, min });

// ── a troca ───────────────────────────────────────────────────────────────────────────────

test('os formatos reais da medição: a abertura com o cumprimento errado ganha o que serve à hora (e só ele muda)', () => {
  const casos: Array<[string, ReturnType<typeof h>, string]> = [
    ['Bom dia! 😊 Que bom te ver por aqui. Posso te ajudar?', h(15, 10), 'Boa tarde! 😊 Que bom te ver por aqui. Posso te ajudar?'],
    ['Bom dia, Maria! 😊 Pra eu te ajudar melhor, qual o seu nome?', h(20, 5), 'Boa noite, Maria! 😊 Pra eu te ajudar melhor, qual o seu nome?'],
    ['Oi, bom dia! Aqui é a Sofia, da clínica.', h(14, 0), 'Oi, boa tarde! Aqui é a Sofia, da clínica.'],
    ['Olá, Bom dia! 😊 Tudo bem por aí?', h(22, 30), 'Olá, Boa noite! 😊 Tudo bem por aí?'],
    ['Boa tarde! Sou a Sofia, da clínica.', h(9, 15), 'Bom dia! Sou a Sofia, da clínica.'],
    ['Boa noite, Maria 🌙 Vi que você nos procurou.', h(10, 0), 'Bom dia, Maria 🌙 Vi que você nos procurou.'],
    ['Boa noite! 😊 Que bom que você chegou.', h(16, 40), 'Boa tarde! 😊 Que bom que você chegou.'],
  ];
  for (const [texto, hora, esperado] of casos) {
    const r = corrigirSaudacaoPelaHora(texto, hora);
    assert.equal(r.texto, esperado, texto);
    assert.equal(r.decisao?.trocou, true, texto);
    assert.equal(r.decisao?.motivo, 'trocada', texto);
    assert.equal(cumprimentoForaDeHora(r.texto, hora), null, `depois da troca o detector não acusa mais: ${texto}`);
  }
});

test('a caixa do que o modelo escreveu é mantida: BOM DIA, Bom dia, bom dia', () => {
  assert.equal(corrigirSaudacaoPelaHora('BOM DIA! Tudo bem?', h(15)).texto, 'BOA TARDE! Tudo bem?');
  assert.equal(corrigirSaudacaoPelaHora('bom dia! tudo bem?', h(15)).texto, 'boa tarde! tudo bem?');
  assert.equal(corrigirSaudacaoPelaHora('Bom dia! Tudo bem?', h(15)).texto, 'Boa tarde! Tudo bem?');
});

test('linhas em branco no começo: a abertura é a primeira linha COM texto', () => {
  assert.equal(corrigirSaudacaoPelaHora('\n\nBom dia! Posso ajudar?', h(15)).texto, '\n\nBoa tarde! Posso ajudar?');
});

test('o resto da mensagem fica intacto, até a despedida («tenha uma boa noite» no fim não é tocada)', () => {
  const r = corrigirSaudacaoPelaHora('Bom dia, Maria!\nA consulta é na quinta, 10/12, às 15h.\nTenha uma boa noite!', h(15));
  assert.equal(r.texto, 'Boa tarde, Maria!\nA consulta é na quinta, 10/12, às 15h.\nTenha uma boa noite!');
});

test('o substituto sai da MESMA tabela de janelas: nunca é um cumprimento que o detector acusaria, em nenhum minuto do dia', () => {
  for (let m = 0; m < 1440; m++) {
    const hora = h(Math.floor(m / 60), m % 60);
    const certo = cumprimentoQueServeAHora(hora);
    assert.equal(cumprimentoForaDeHora(`${certo}! Tudo bem?`, hora), null, `${m}`);
    for (const dito of ['Bom dia', 'Boa tarde', 'Boa noite']) {
      const r = corrigirSaudacaoPelaHora(`${dito}! Tudo bem?`, hora);
      const acusado = cumprimentoForaDeHora(`${dito}! Tudo bem?`, hora) !== null;
      // trocou se e só se o detector acusava; e depois da troca o detector não acusa
      assert.equal(r.decisao?.trocou ?? false, acusado, `${dito} ${m}`);
      assert.equal(cumprimentoForaDeHora(r.texto, hora), null, `${dito} ${m}`);
      if (!acusado) assert.equal(r.texto, `${dito}! Tudo bem?`, `${dito} ${m}`);
    }
  }
});

test('as fronteiras: 04:00 bom dia, 12:29 bom dia, 12:30 boa tarde, 18:29 boa tarde, 18:30 boa noite, 03:59 boa noite', () => {
  const quem = (hora: number, min: number) => cumprimentoQueServeAHora(h(hora, min));
  assert.deepEqual(
    [quem(4, 0), quem(12, 29), quem(12, 30), quem(18, 29), quem(18, 30), quem(3, 59), quem(0, 0)],
    ['bom dia', 'bom dia', 'boa tarde', 'boa tarde', 'boa noite', 'boa noite', 'boa noite'],
  );
});

test('cumprimento que serve à hora (inclusive nas faixas que se sobrepõem): nada muda e nada é registrado', () => {
  for (const [texto, hora] of [
    ['Bom dia! Tudo bem?', h(9)],
    ['Boa tarde! Tudo bem?', h(11, 40)],
    ['Bom dia! Tudo bem?', h(12, 10)],
    ['Boa tarde! Tudo bem?', h(18, 0)],
    ['Boa noite! Tudo bem?', h(18, 0)],
    ['Boa noite! Tudo bem?', h(2, 0)],
  ] as const) {
    assert.deepEqual(corrigirSaudacaoPelaHora(texto, hora), { texto, decisao: null }, `${texto} ${hora.hora}`);
  }
  assert.deepEqual(corrigirSaudacaoPelaHora('Posso te ajudar com o agendamento?', h(15)), { texto: 'Posso te ajudar com o agendamento?', decisao: null });
  assert.deepEqual(corrigirSaudacaoPelaHora('', h(15)), { texto: '', decisao: null });
});

// ── o que NÃO pode ser mexido ─────────────────────────────────────────────────────────────

test('despedida e desejo: nunca trocados (o detector já nem conta)', () => {
  for (const t of ['Combinado, Maria! Tenha um bom dia!', 'Qualquer coisa me chama. Uma boa noite pra você!', 'Te desejo uma boa tarde, até logo.', 'Tenham uma boa noite.']) {
    for (const hora of [h(3), h(9), h(15), h(21)]) assert.deepEqual(corrigirSaudacaoPelaHora(t, hora), { texto: t, decisao: null }, `${t} ${hora.hora}`);
  }
});

test('citação da fala do paciente e agradecimento ao cumprimento: nada muda, o motivo fica registrado', () => {
  const casos: Array<[string, string]> = [
    ['Você escreveu "bom dia" mais cedo, né? Já te respondo.', 'citacao'],
    ['Você me disse bom dia ontem, lembra?', 'citacao'],
    ['Obrigada pelo bom dia, Maria!', 'citacao'],
    ['Maria falou boa noite e saiu.', 'citacao'],
    ['«Bom dia» foi o que você mandou.', 'citacao'],
  ];
  for (const [texto, motivo] of casos) {
    const r = corrigirSaudacaoPelaHora(texto, h(15));
    assert.equal(r.texto, texto, texto);
    assert.equal(r.decisao?.trocou, false, texto);
    assert.equal(r.decisao?.motivo, motivo, texto);
  }
});

test('verbo de fala seguido de pontuação («disse: bom dia», «falou, boa noite») também é citação, não saudação', () => {
  const casos: Array<[string, number]> = [
    ['Você disse: bom dia, né?', 15],
    ['Ele falou, boa noite!', 15],
    ['Ela escreveu; boa tarde e sumiu.', 21],
    ['Você me respondeu - bom dia - ontem.', 15],
    ['Ele disse bom dia', 15], // o caso com espaço segue igual
  ];
  for (const [texto, hora] of casos) {
    const r = corrigirSaudacaoPelaHora(texto, h(hora, 10));
    assert.equal(r.texto, texto, texto);
    assert.equal(r.decisao?.trocou, false, texto);
    assert.equal(r.decisao?.motivo, 'citacao', texto);
  }
});

test('LIMITE DECLARADO: «pelo/pela» só vale colado no cumprimento; «Obrigada pelo seu bom dia» ainda é trocada («pelo seu boa tarde»)', () => {
  // Trava a saída ATUAL de propósito, para ninguém achar que isto é garantido. Está no corpo do PR e no texto da tela; o degrau seguinte é decidido antes de ligar.
  const r = corrigirSaudacaoPelaHora('Obrigada pelo seu bom dia', h(15, 10));
  assert.equal(r.texto, 'Obrigada pelo seu boa tarde');
  assert.equal(r.decisao?.trocou, true);
});

test('«pela clínica» antes do cumprimento NÃO é agradecimento: a saudação é trocada; «pelo» colado nele continua sendo citação', () => {
  const r = corrigirSaudacaoPelaHora('Oi, Maria! Aqui é a Sofia pela clínica, bom dia!', h(15));
  assert.equal(r.texto, 'Oi, Maria! Aqui é a Sofia pela clínica, boa tarde!');
  assert.equal(r.decisao?.trocou, true);
  assert.equal(corrigirSaudacaoPelaHora('Valeu pelo, bom dia!', h(15)).decisao?.motivo, 'citacao');
  assert.equal(corrigirSaudacaoPelaHora('Obrigada pela boa noite!', h(15)).decisao?.motivo, 'citacao');
});

test('«bom dia» numa linha que não é a primeira, ou o fecho «Boa noite!» depois do recado: nada muda', () => {
  const t = 'Olá, Maria! Posso ajudar?\nBoa noite!';
  const r = corrigirSaudacaoPelaHora(t, h(14));
  assert.equal(r.texto, t);
  assert.equal(r.decisao?.motivo, 'fora_da_abertura');
  const t2 = 'Sua consulta está confirmada.\nBom dia, Maria! Qualquer dúvida me chama.';
  assert.equal(corrigirSaudacaoPelaHora(t2, h(14)).texto, t2);
});

test('duas saudações na mesma linha: ambíguo, nada muda', () => {
  const t = 'Bom dia! Boa tarde! Tudo bem?';
  const r = corrigirSaudacaoPelaHora(t, h(20));
  assert.equal(r.texto, t);
  assert.equal(r.decisao?.motivo, 'duas_saudacoes');
});

test('o cumprimento depois de 40 caracteres do começo da linha não é saudação (regra do detector): nem acusa nem troca', () => {
  const t = 'Pode deixar que eu cuido de tudo por aqui pra você hoje, bom dia';
  assert.deepEqual(corrigirSaudacaoPelaHora(t, h(20)), { texto: t, decisao: null });
});

test('letra que o tratamento de acento muda de tamanho (jamo coreano): não arrisca trocar no lugar errado', () => {
  const t = '한 bom dia! Tudo bem?';
  const r = corrigirSaudacaoPelaHora(t, h(15));
  assert.equal(r.texto, t);
  assert.equal(r.decisao?.motivo, 'texto_com_tamanho_diferente');
});

test('cumprimento que o modelo NÃO escreveu (outra palavra parecida) não é tocado', () => {
  for (const t of ['Esse bom diagnóstico ajuda muito.', 'A boa noticia: tem vaga na quinta.', 'Um dia bom pra marcar sua consulta.']) {
    assert.deepEqual(corrigirSaudacaoPelaHora(t, h(20)), { texto: t, decisao: null }, t);
  }
});

test('«bom dia» seguido de número é o DIA DO MÊS («fica bom dia 15 às 14h?»): nada muda', () => {
  for (const t of ['Perfeito! Fica bom dia 15 às 14h pra você?', 'Fechado, boa tarde 20 então?']) {
    const r = corrigirSaudacaoPelaHora(t, h(21, 10));
    assert.equal(r.texto, t, t);
    assert.equal(r.decisao?.trocou, false, t);
    assert.equal(r.decisao?.motivo, 'seguido_de_numero', t);
  }
  // mesma frase sem número depois: é saudação e é trocada
  assert.equal(corrigirSaudacaoPelaHora('Perfeito! Bom dia, fica 15 às 14h pra você?', h(15, 10)).texto, 'Perfeito! Boa tarde, fica 15 às 14h pra você?');
});

test('nas faixas que se sobrepõem o substituto continua valendo cinco minutos depois: 18:28 vira «Boa noite», 12:28 vira «Boa tarde»', () => {
  assert.equal(corrigirSaudacaoPelaHora('Boa tarde! Tudo bem?', h(18, 28)).decisao, null, 'boa tarde ainda serve às 18:28: nada a trocar');
  assert.equal(corrigirSaudacaoPelaHora('Bom dia! Tudo bem?', h(18, 28)).texto, 'Boa noite! Tudo bem?');
  assert.equal(corrigirSaudacaoPelaHora('Boa noite! Tudo bem?', h(12, 28)).texto, 'Boa tarde! Tudo bem?');
  assert.equal(corrigirSaudacaoPelaHora('Boa noite! Tudo bem?', h(12, 10)).texto, 'Bom dia! Tudo bem?', 'longe da fronteira vale o primeiro que serve');
  assert.equal(corrigirSaudacaoPelaHora('Bom dia! Tudo bem?', h(3, 58)).texto, 'Boa noite! Tudo bem?', 'nenhum cobre os 5 minutos: vale o que serve agora');
  // a revisora olhando cinco minutos depois não acusa o que a regra escolheu, em nenhum minuto em que isso é possível
  for (let m = 0; m < 1440; m++) {
    const agora = h(Math.floor(m / 60), m % 60);
    const depois = (m + 5) % 1440;
    const certo = cumprimentoQueServeAHora(agora, 5);
    assert.equal(cumprimentoForaDeHora(`${certo}! Oi`, agora), null, `${m}`);
    const algumCobre = (['bom dia', 'boa tarde', 'boa noite'] as const).some((c) => !cumprimentoForaDeHora(`${c}! Oi`, agora) && !cumprimentoForaDeHora(`${c}! Oi`, h(Math.floor(depois / 60), depois % 60)));
    if (algumCobre) assert.equal(cumprimentoForaDeHora(`${certo}! Oi`, h(Math.floor(depois / 60), depois % 60)), null, `${m}+5`);
  }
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

test('VALIDAR: a troca de 2 palavras derrubaria a conferência da declaração (mensagem curta); com a mesma troca na declaração o validar ainda barra «passa à equipe sem pausar»', () => {
  _semearParaTeste([{ slug: 'sp-validar', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const u = unidade('sp-validar');
  for (const msg of [
    'Bom dia! Vou passar para a equipe, já já te chamam por aqui.', // 12 palavras
    'Bom dia! Vou passar para a equipe, já te chamam por aqui.', // 11
    'Bom dia! Vou passar para a equipe, já já te chamam.', // 10
  ]) {
    const g = aplicarGuardrail(msg, u, { agora: TARDE });
    assert.match(g.text, /^Boa tarde! /, msg);
    const decl = declaracao(msg);
    // a armadilha: sem acompanhar a troca, a declaração deixa de ser «o mesmo texto» e a conferência some
    assert.equal(mesmoTexto(decl.mensagem, g.text), false, `a armadilha existe para: ${msg}`);
    assert.deepEqual(passa(entrada(g.text, decl)), [], 'sem o conserto o validar não vê a declaração');
    // com a mesma troca na declaração (o que o grafo faz) o validar barra
    const decl2 = saudacaoNaDeclaracao(decl, g.saudacao!)!;
    assert.match(decl2.mensagem, /^Boa tarde! /);
    assert.equal(mesmoTexto(decl2.mensagem, g.text), true, msg);
    assert.deepEqual(passa(entrada(g.text, decl2)), ['passa-sem-pausar'], msg);
    // e com a pausa feita, não barra
    assert.deepEqual(passa({ ...entrada(g.text, decl2), pausouNoTurno: true }), [], msg);
  }
});

test('VALIDAR: a marcação declarada também segue conferida depois da troca (texto sem nada que a regra de TEXTO pegue: só a declaração acusa)', () => {
  _semearParaTeste([{ slug: 'sp-validar', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  // 10 palavras, sem «marcada», sem horário, sem preço: a regra de texto não acha nada; só `afirmaMarcacao=true` da declaração pode barrar
  const msg = 'Bom dia! Está tudo certo por aqui, qualquer coisa me chame.';
  const g = aplicarGuardrail(msg, unidade('sp-validar'), { agora: TARDE });
  assert.match(g.text, /^Boa tarde! /);
  const decl = declaracao(msg, { passaAEquipe: false, afirmaMarcacao: true });
  const motivos = (e: EntradaDaValidacao) => validarResposta(e).map((a) => a.motivo);
  assert.deepEqual(motivos(entrada(msg, { ...decl, mensagem: msg })), ['marcacao-sem-crm'], 'sem a troca a declaração é conferida (referência)');
  assert.deepEqual(motivos(entrada(g.text, null)), [], 'a regra de texto sozinha não acusa nada: a prova depende da declaração');
  // a armadilha: a troca sozinha derruba a conferência da declaração
  assert.deepEqual(motivos(entrada(g.text, decl)), [], 'sem o conserto a declaração deixa de ser conferida');
  // com a mesma troca na declaração (o que o grafo faz) a marcação sem consulta volta a ser barrada
  const decl2 = saudacaoNaDeclaracao(decl, g.saudacao!)!;
  assert.deepEqual(motivos(entrada(g.text, decl2)), ['marcacao-sem-crm']);
});

test('saudacaoNaDeclaracao: sem troca ou sem declaração devolve o que recebeu; declaração com outra abertura não é tocada', () => {
  const d = declaracao('Bom dia! Oi');
  assert.equal(saudacaoNaDeclaracao(d, { hora: '15:10', trocou: false }), d);
  assert.equal(saudacaoNaDeclaracao(null, { hora: '15:10', trocou: true }), null);
  const outra = declaracao('Olá, Maria! Tudo bem?');
  assert.equal(saudacaoNaDeclaracao(outra, { hora: '15:10', trocou: true }), outra);
});

// ── a decisão guardada nunca leva texto ────────────────────────────────────────────────────

test('a decisão leva só códigos e a hora: nem o texto da mensagem nem o nome da paciente', () => {
  const r = corrigirSaudacaoPelaHora('Bom dia, Maria Aparecida! 😊 Você pediu horário para hérnia.', h(15, 7));
  assert.deepEqual(r.decisao, { dito: 'bom dia', certo: 'boa tarde', hora: '15:07', motivo: 'trocada', trocou: true });
  const gravado = JSON.stringify(r.decisao);
  for (const proibido of ['Maria', 'Aparecida', 'hérnia', 'horário']) assert.ok(!gravado.includes(proibido), proibido);
});

test('registrarDaSaudacao grava só o par, a hora local e o motivo (trocaria / deixaria como está)', () => {
  const chamadas: Array<{ automacao: string; s: Simulacao }> = [];
  const simular = ((_u: unknown, automacao: string, s: Simulacao) => {
    chamadas.push({ automacao, s });
  }) as never;
  const unidade = { id: 'u1', slug: 'x' };
  registrarDaSaudacao(unidade, 4321, { dito: 'bom dia', certo: 'boa tarde', hora: '15:07', motivo: 'trocada', trocou: false }, simular);
  registrarDaSaudacao(unidade, 4322, { dito: 'boa noite', certo: 'boa tarde', hora: '14:00', motivo: 'citacao', trocou: false }, simular);
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[0]!.automacao, ID_AUTOMACAO_SAUDACAO);
  assert.deepEqual(chamadas[0]!.s, {
    leadId: 4321,
    acao: 'gravaria',
    alvo: 'saudação da abertura',
    valor: 'bom dia → boa tarde',
    motivo: 'cumprimento_fora_de_hora às 15:07 (hora local); trocaria: trocada',
  });
  registrarDaSaudacao(unidade, 4323, { dito: 'bom dia', certo: 'boa tarde', hora: '15:07', motivo: 'trocada', trocou: true }, simular);
  assert.match(String(chamadas[2]!.s.motivo), /; trocou: trocada$/);
  assert.equal(chamadas[0]!.s.valor, 'bom dia → boa tarde', 'seco: o par sem marca');
  assert.equal(chamadas[2]!.s.valor, 'bom dia → boa tarde (trocou)', 'ligado: o par com «(trocou)», para a trava de 1 hora não confundir os dois');
  assert.match(String(chamadas[0]!.s.motivo), /; trocaria: trocada$/);
  assert.match(String(chamadas[1]!.s.motivo), /; deixou como está: citacao$/);
  assert.equal(chamadas[1]!.s.acao, 'pularia');
  assert.equal(chamadas[1]!.s.valor, 'boa noite (fica: citacao)');
});

// ── a chave e o guardrail ───────────────────────────────────────────────────────────────────

const SP = 'America/Sao_Paulo';
const BV = 'America/Boa_Vista';
const unidade = (slug: string, tz = SP) =>
  ({ id: `id-${slug}`, slug, category: 'saude', businessHoursTimezone: tz, sourceProdutos: null, sourcePapel: null, sourceNegocio: null }) as unknown as Unit;
// quarta-feira, 09/12/2026, 15h10 em São Paulo (14h10 em Boa Vista)
const TARDE = new Date('2026-12-09T18:10:00Z');
const TEXTO = 'Bom dia! 😊 Que bom te ver por aqui. Posso te ajudar com o agendamento?';

test('a chave nasce desligada, com modo seco e exigindo seco antes de ligar', () => {
  const a = automacaoPorId(ID_AUTOMACAO_SAUDACAO)!;
  assert.ok(a);
  assert.equal(a.chave, 'SAUDACAO_PELA_HORA_SLUGS');
  assert.deepEqual([a.temSeco, a.exigeSecoAntes, a.quandoVazio], [true, true, 'desligado']);
  assert.ok(a.pegadinha && a.pegadinha.length > 200, 'a pegadinha precisa estar escrita');
  assert.equal(saudacaoPelaHoraEstado('qualquer-unidade', undefined), 'desligado');
  assert.equal(saudacaoPelaHoraEstado('qualquer-unidade', 'qualquer-unidade'), 'ligado');
  assert.equal(saudacaoPelaHoraEstado(null, '*'), 'desligado');
});

test('DESLIGADA (o padrão): o guardrail não mexe e não devolve decisão', () => {
  _semearParaTeste([]);
  const g = aplicarGuardrail(TEXTO, unidade('sp-desligada'), { agora: TARDE });
  assert.equal(g.text, TEXTO);
  assert.equal(g.saudacao, undefined);
  assert.equal(g.rewritten, false);
});

test('LIGADA: troca o cumprimento, devolve a decisão, e NÃO conta como reescrita do código (o validar segue valendo)', () => {
  _semearParaTeste([{ slug: 'sp-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const g = aplicarGuardrail(TEXTO, unidade('sp-ligada'), { agora: TARDE });
  assert.equal(g.text, 'Boa tarde! 😊 Que bom te ver por aqui. Posso te ajudar com o agendamento?');
  assert.deepEqual(g.saudacao, { dito: 'bom dia', certo: 'boa tarde', hora: '15:10', motivo: 'trocada', trocou: true, estado: 'ligado' });
  assert.equal(g.rewritten, false, 'rewritten = texto do código: faria o grafo pular o validar');
  assert.deepEqual(g.triggered, [], 'triggered vazio: o grafo só refaz a chamada final quando nada disparou');
});

test('SECO: decide e devolve a decisão, mas o texto sai IGUAL', () => {
  _semearParaTeste([{ slug: 'sp-seca', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'seco' }]);
  const g = aplicarGuardrail(TEXTO, unidade('sp-seca'), { agora: TARDE });
  assert.equal(g.text, TEXTO);
  assert.deepEqual(g.saudacao, { dito: 'bom dia', certo: 'boa tarde', hora: '15:10', motivo: 'trocada', trocou: false, estado: 'seco' });
  assert.equal(g.rewritten, false);
});

test('LIGADA com o cumprimento certo ou sem cumprimento: nada muda e não há decisão', () => {
  _semearParaTeste([{ slug: 'sp-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  for (const t of ['Boa tarde! 😊 Posso ajudar?', 'Combinado! Tenha um bom dia.', 'A consulta é na quinta às 15h.']) {
    const g = aplicarGuardrail(t, unidade('sp-ligada'), { agora: TARDE });
    assert.equal(g.text, t, t);
    assert.equal(g.saudacao, undefined, t);
  }
});

test('a hora é a do FUSO da unidade: o mesmo instante é «boa tarde» em São Paulo e ainda «bom dia» em Boa Vista', () => {
  _semearParaTeste([
    { slug: 'sp-fuso', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
    { slug: 'bv-fuso', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
  ]);
  // 14h50 UTC: 11h50 em São Paulo (boa tarde serve), 10h50 em Boa Vista (só bom dia serve)
  const instante = new Date('2026-12-09T14:50:00Z');
  const sp = aplicarGuardrail('Boa tarde! Tudo bem?', unidade('sp-fuso', SP), { agora: instante });
  const bv = aplicarGuardrail('Boa tarde! Tudo bem?', unidade('bv-fuso', BV), { agora: instante });
  assert.equal(sp.text, 'Boa tarde! Tudo bem?');
  assert.equal(bv.text, 'Bom dia! Tudo bem?');
  assert.equal(bv.saudacao?.hora, '10:50');
});

test('o guardrail não olha só o cumprimento: a troca convive com outras travas (tom) sem desfazer nem ser desfeita', () => {
  _semearParaTeste([{ slug: 'sp-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  // "já te expliquei" é reescrito pela trava de tom (tom-da-saida.ts)
  const g = aplicarGuardrail('Bom dia! Como já te expliquei, a consulta é na quinta.', unidade('sp-ligada'), { agora: TARDE });
  assert.match(g.text, /^Boa tarde! /);
  assert.ok(!/já te expliquei/i.test(g.text), 'a trava de tom continua agindo');
  assert.equal(g.saudacao?.trocou, true);
});

test('preço corrigido no mesmo texto: a troca da saudação vem junto; na resposta de reserva (lacuna sem dado) não há decisão nenhuma', () => {
  _semearParaTeste([{ slug: 'sp-preco', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const ficha = 'A CONSULTA presencial: R$ 350 no dia, ou R$ 200 com pagamento antecipado do sinal de R$ 50 (R$ 50 agora por Pix + R$ 150 no dia).';
  const u = { ...unidade('sp-preco'), sourceProdutos: ficha, spineEnabled: true, acceptsAdvancePayment: true, sinalPixCentavos: null } as unknown as Unit;
  const corrigido = aplicarGuardrail('Bom dia! O sinal é de R$ 80 para garantir o horário.', u, { agora: TARDE });
  assert.equal(corrigido.text, 'Boa tarde! O sinal é de R$ 50 para garantir o horário.');
  assert.equal(corrigido.rewritten, true, 'o preço foi corrigido: aí sim é texto do código');
  assert.equal(corrigido.saudacao?.trocou, true);
  // lacuna sem dado («[endereço da clínica]»): sai a frase de reserva, o texto do modelo não vai ao paciente e não há o que registrar
  const reserva = aplicarGuardrail('Bom dia! Nosso endereço é [endereço da clínica].', u, { agora: TARDE });
  assert.match(reserva.text, /^Esse dado eu prefiro não te passar sem ter certeza/);
  assert.match(reserva.text, /Vou pedir pra equipe te responder/);
  assert.doesNotMatch(reserva.text, /já te retorno|confirmar/i);
  assert.equal(reserva.saudacao, undefined);
});

test('a régua usa o mesmo guardrail com a mesma chave: o texto só é aproveitado se `rewritten` OU `saudacao.trocou`', () => {
  _semearParaTeste([{ slug: 'sp-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  // a chamada que a régua faz (follow-up.ts: guardrailDaRegua) — sem agora, vale a hora do envio; o instante vem do relógio, então só o formato é conferido
  const guard = aplicarGuardrail('Faz um tempinho que a gente não se fala. Ainda quer marcar?', unidade('sp-ligada'), { ofertaDaCampanha: null, regrasEnsinadas: [] });
  assert.equal(guard.saudacao, undefined, 'sem cumprimento não há decisão');
  // a ponte que leva a troca até o texto que sai: tratarTextoDaRegua não pode devolver `tratado` quando só a saudação mudou
  const fonte = readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8');
  // depois do merge com a `emoji-da-unidade`: a escolha do texto é a mesma e o filtro de emoji da unidade envolve o resultado (nunca sair daqui sem ele)
  assert.match(fonte, /return semEmojiDaUnidade\(guard\.rewritten \|\| guard\.saudacao\?\.trocou \|\| guard\.diaDaSemana\?\.decisoes\.some\(\(d\) => d\.trocou\) \? guard\.text : tratado, unit\)\.texto;/);
  assert.match(fonte, /if \(guard\.saudacao\) registrarDaSaudacao\(unit, args\.leadId, guard\.saudacao\)/, 'a régua registra no seco e no ligado');
});

test('o grafo: histórico e declaração do responder levam a troca; rastro e registro vêm depois da confirmação padronizada, sem afirmar o que o recado do loop ou a confirmação tomaram', () => {
  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const i = fonte.indexOf('if (guard.saudacao?.trocou) {');
  assert.ok(i > 0, 'o bloco da saudação sumiu do grafo');
  const bloco = fonte.slice(i, i + 400);
  assert.match(bloco, /if \(!guard\.rewritten\) response\.content = guard\.text;/, 'quando houve reescrita a resposta (ou o recado do loop) já foi acertada acima');
  assert.match(bloco, /respostaEstruturada = saudacaoNaDeclaracao\(respostaEstruturada, guard\.saudacao\);/, 'a declaração do responder precisa da mesma troca, senão o validar perde as declarações');
  assert.ok(i > fonte.indexOf('if (guard.rewritten) {'));
  // o rastro e o registro vêm DEPOIS da confirmação padronizada
  const j = fonte.indexOf('const substituida = (sd.motivo');
  assert.ok(j > fonte.indexOf("confirmacao = saida.como === 'anexada'"), 'o rastro tem de vir depois da confirmação padronizada');
  const rastro = fonte.slice(j - 200, j + 1700);
  assert.match(rastro, /\(sd\.motivo === 'trocada' \|\| sd\.motivo === 'inserida'\) && textoTomado\(saudacaoSegueNoTexto\(guard\.text, sd\)\)/, 'vale também no seco (`trocou` é falso lá): o «trocaria» de um texto que a confirmação ou o loop tomaram não é anotado');
  assert.match(fonte, /const textoTomado = \(aindaNoTexto: boolean\) => response\.content === FALLBACK_LOOP_GUARDRAIL \|\| confirmacao === 'trocada' \|\| \(confirmacao === 'anexada' && !aindaNoTexto\);/, 'na confirmação anexada o aviso (com a troca) chega ao paciente: só conta como tomado se a frase sumiu');
  assert.match(rastro, /if \(!substituida\) registrarDaSaudacao\(unit, Number\(state\.leadId \|\| leadIdDaConversa \|\| 0\), sd\)/);
  assert.match(rastro, /deixada como está/, 'também deixa rastro quando decide não trocar');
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

async function sofiaDoCrmNovo(slug: string, reply: string, quando: Date = TARDE) {
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(slug), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida, chat, agora: () => quando },
    { rodarTeste: modelo(reply), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO) };
}

test('CRM novo, LIGADA: a resposta sai com o cumprimento certo e a troca fica registrada', async () => {
  _semearParaTeste([{ slug: 'crm-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-ligada', TEXTO);
  assert.equal(resposta, 'Boa tarde! 😊 Que bom te ver por aqui. Posso te ajudar com o agendamento?');
  // o CRM novo não deixa rastro por turno: no ligado também fica o registro (par, hora, motivo «trocou»), para haver número depois de ligar
  assert.equal(simuladas.length, 1);
  assert.deepEqual([simuladas[0]!.s.acao, simuladas[0]!.s.valor], ['gravaria', 'bom dia → boa tarde (trocou)'], 'no ligado o valor diz «(trocou)»: separa do «trocaria» do seco');
  assert.match(String(simuladas[0]!.s.motivo), /trocou: trocada/);
  // a hora vem do relógio do pedido (`agora`), não do relógio da máquina: a mesma resposta, às 22h05 (São Paulo), vira «Boa noite»
  const noite = await sofiaDoCrmNovo('crm-ligada', TEXTO, new Date('2026-12-10T01:05:00Z'));
  assert.equal(noite.resposta, 'Boa noite! 😊 Que bom te ver por aqui. Posso te ajudar com o agendamento?');
});

test('CRM novo, SECO: a resposta sai IGUAL e o par «de → para» vai para a tela, por cartão, sem o texto', async () => {
  _semearParaTeste([{ slug: 'crm-seca', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'seco' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-seca', TEXTO);
  assert.equal(resposta, TEXTO);
  assert.equal(simuladas.length, 1);
  const s = simuladas[0]!.s;
  assert.deepEqual([s.acao, s.alvo, s.valor], ['gravaria', 'saudação da abertura', 'bom dia → boa tarde']);
  assert.ok(!JSON.stringify(s).includes('agendamento'), 'o texto da mensagem não vai para o banco');
});

test('CRM novo, DESLIGADA: nada muda e nada é gravado', async () => {
  _semearParaTeste([]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-desligada', TEXTO);
  assert.equal(resposta, TEXTO);
  assert.deepEqual(simuladas, []);
});

// ── achados da revisão do sênior ────────────────────────────────────────────────────────────

test('trava de 1 hora do registro: um «trocou» logo depois de um «trocaria» do MESMO cartão não some (a chave ligada no meio da hora)', async () => {
  const { prisma } = await import('../lib/prisma.js');
  const gravados: Array<{ valor: string | null; motivo: string | null }> = [];
  Object.defineProperty(prisma, 'automacaoSimulacao', {
    value: { upsert: async (a: { create: { valor: string | null; motivo: string | null } }) => void gravados.push(a.create), deleteMany: async () => ({}) },
    configurable: true,
  });
  const u = { id: 'u-trava', slug: 'x-trava' };
  const base = { dito: 'bom dia' as const, certo: 'boa tarde' as const, hora: '15:07', motivo: 'trocada' as const };
  registrarDaSaudacao(u, 777001, { ...base, trocou: false }); // seco
  registrarDaSaudacao(u, 777001, { ...base, trocou: false }); // o mesmo de novo: a trava de 1 hora o segura
  registrarDaSaudacao(u, 777001, { ...base, trocou: true }); // ligada: outra decisão, vai ao banco
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gravados.map((g) => g.valor), ['bom dia → boa tarde', 'bom dia → boa tarde (trocou)']);
  assert.match(String(gravados[1]!.motivo), /; trocou: trocada$/);
});

test('saudacaoSegueNoTexto: ligado procura o cumprimento CERTO, seco o que o modelo disse; sem decisão, não', () => {
  const ligado = { dito: 'bom dia' as const, certo: 'boa tarde' as const, trocou: true };
  const seco = { ...ligado, trocou: false };
  assert.equal(saudacaoSegueNoTexto('Boa tarde! Aviso: procure o pronto-socorro.\n\nAgendado ✔', ligado), true, 'anexada: o aviso com a troca chega');
  assert.equal(saudacaoSegueNoTexto('Agendado ✔\nQuinta, 10h', ligado), false, 'a confirmação tomou o lugar');
  assert.equal(saudacaoSegueNoTexto('Bom dia! Aviso.\n\nAgendado ✔', seco), true);
  assert.equal(saudacaoSegueNoTexto('Bom dia! Aviso.', undefined), false);
});

test('CRM novo: mensagem SEGURADA pelo preço único não anota a saudação (ela não sai); sem o preço fora o mesmo texto anota', async () => {
  _semearParaTeste([{ slug: 'crm-preco', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const u = { ...unidade('crm-preco'), systemPrompt: 'A consulta de avaliação custa R$ 200.', sourceProdutos: 'Consulta de avaliação: R$ 200' } as unknown as Unit;
  const rodar = async (reply: string) => {
    const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
    const r = await rodarSofiaDoChatwoot(
      { caixa: 2, unit: u, falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida, chat, agora: () => TARDE },
      { rodarTeste: modelo(reply), precoUnico: 'ligado', simular: ((_x: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
    );
    return { r, saudacao: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO) };
  };
  const certo = await rodar('Bom dia! 😊 A consulta de avaliação custa R$ 200 e dá para marcar hoje.');
  assert.equal(certo.r!.precoSegurado, null, 'pré-condição: preço da unidade não é segurado');
  assert.equal(certo.saudacao.length, 1, 'controle: com o preço certo a troca é anotada');
  const fora = await rodar('Bom dia! 😊 A consulta de avaliação custa R$ 987 e dá para marcar hoje.');
  assert.ok(fora.r!.precoSegurado, 'pré-condição: o preço de fora foi segurado');
  assert.deepEqual(fora.saudacao, []);
});

test('CRM novo em modo de observação (a mensagem não chega ao paciente): com a chave ligada anota «trocaria», nunca «trocou»', async () => {
  _semearParaTeste([{ slug: 'crm-obs', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade('crm-obs'), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'seco', lida, chat, agora: () => TARDE },
    { rodarTeste: modelo(TEXTO), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  const s = simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO);
  assert.equal(s.length, 1);
  assert.equal(s[0]!.s.valor, 'bom dia → boa tarde');
  assert.match(String(s[0]!.s.motivo), /trocaria: trocada/);
});
