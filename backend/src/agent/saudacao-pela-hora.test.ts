/**
 * «Saudação pela hora»: «Bom dia» dito à tarde. Textos SINTÉTICOS (nenhum dado de paciente); os formatos vêm da medição de 14 dias em produção (34 mensagens,
 * todas com o cumprimento na abertura: «Bom dia! 😊 …», «Oi, bom dia! …», «Boa tarde, <nome>! …»).
 * Cada grupo vale nos dois sentidos: o que DEVE ser trocado e o que NÃO pode ser mexido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';

import { corrigirSaudacaoPelaHora, registrarSecoDaSaudacao, saudacaoPelaHoraEstado, ID_AUTOMACAO_SAUDACAO } from './saudacao-pela-hora.js';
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

// ── a decisão guardada nunca leva texto ────────────────────────────────────────────────────

test('a decisão leva só códigos e a hora: nem o texto da mensagem nem o nome da paciente', () => {
  const r = corrigirSaudacaoPelaHora('Bom dia, Maria Aparecida! 😊 Você pediu horário para hérnia.', h(15, 7));
  assert.deepEqual(r.decisao, { dito: 'bom dia', certo: 'boa tarde', hora: '15:07', motivo: 'trocada', trocou: true });
  const gravado = JSON.stringify(r.decisao);
  for (const proibido of ['Maria', 'Aparecida', 'hérnia', 'horário']) assert.ok(!gravado.includes(proibido), proibido);
});

test('registrarSecoDaSaudacao grava só o par, a hora local e o motivo (trocaria / deixaria como está)', () => {
  const chamadas: Array<{ automacao: string; s: Simulacao }> = [];
  const simular = ((_u: unknown, automacao: string, s: Simulacao) => {
    chamadas.push({ automacao, s });
  }) as never;
  const unidade = { id: 'u1', slug: 'x' };
  registrarSecoDaSaudacao(unidade, 4321, { dito: 'bom dia', certo: 'boa tarde', hora: '15:07', motivo: 'trocada', trocou: false }, simular);
  registrarSecoDaSaudacao(unidade, 4322, { dito: 'boa noite', certo: 'boa tarde', hora: '14:00', motivo: 'citacao', trocou: false }, simular);
  assert.equal(chamadas.length, 2);
  assert.equal(chamadas[0]!.automacao, ID_AUTOMACAO_SAUDACAO);
  assert.deepEqual(chamadas[0]!.s, {
    leadId: 4321,
    acao: 'gravaria',
    alvo: 'saudação da abertura',
    valor: 'bom dia → boa tarde',
    motivo: 'cumprimento_fora_de_hora às 15:07 (hora local); trocaria: trocada',
  });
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
  assert.match(reserva.text, /^Deixa eu confirmar esse dado/);
  assert.equal(reserva.saudacao, undefined);
});

test('a régua usa o mesmo guardrail com a mesma chave: o texto só é aproveitado se `rewritten` OU `saudacao.trocou`', () => {
  _semearParaTeste([{ slug: 'sp-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  // a chamada que a régua faz (follow-up.ts: guardrailDaRegua) — sem agora, vale a hora do envio; o instante vem do relógio, então só o formato é conferido
  const guard = aplicarGuardrail('Faz um tempinho que a gente não se fala. Ainda quer marcar?', unidade('sp-ligada'), { ofertaDaCampanha: null, regrasEnsinadas: [] });
  assert.equal(guard.saudacao, undefined, 'sem cumprimento não há decisão');
  // a ponte que leva a troca até o texto que sai: tratarTextoDaRegua não pode devolver `tratado` quando só a saudação mudou
  const fonte = readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8');
  assert.match(fonte, /return guard\.rewritten \|\| guard\.saudacao\?\.trocou \? guard\.text : tratado;/);
  assert.match(fonte, /guard\.saudacao\?\.estado === 'seco'\) registrarSecoDaSaudacao\(unit, args\.leadId, guard\.saudacao\)/);
});

test('o grafo aplica a troca ao histórico e ao rastro sem apagar a resposta do loop do guardrail', () => {
  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const i = fonte.indexOf('if (guard.saudacao) {');
  assert.ok(i > 0, 'o bloco da saudação sumiu do grafo');
  const bloco = fonte.slice(i, i + 1800);
  assert.match(bloco, /if \(!guard\.rewritten\) response\.content = guard\.text;/, 'quando houve reescrita a resposta (ou o recado do loop) já foi acertada acima');
  assert.match(bloco, /registrarSecoDaSaudacao\(unit, Number\(state\.leadId \|\| leadIdDaConversa \|\| 0\), sd\)/);
  assert.match(bloco, /response\.content !== FALLBACK_LOOP_GUARDRAIL/, 'o rastro não afirma a troca quando o recado do loop tomou o lugar da resposta');
  // e o bloco vem DEPOIS do tratamento de `guard.rewritten`
  assert.ok(i > fonte.indexOf('if (guard.rewritten) {'));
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
    { unit: unidade(slug), falas: [{ role: 'user', content: 'oi' }], conversa: 12, modo: 'ligado', lida, chat, agora: () => quando },
    { rodarTeste: modelo(reply), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO) };
}

test('CRM novo, LIGADA: a resposta sai com o cumprimento certo e nada é gravado em seco', async () => {
  _semearParaTeste([{ slug: 'crm-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaDoCrmNovo('crm-ligada', TEXTO);
  assert.equal(resposta, 'Boa tarde! 😊 Que bom te ver por aqui. Posso te ajudar com o agendamento?');
  assert.deepEqual(simuladas, []);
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
