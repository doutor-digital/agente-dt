/**
 * As PENDÊNCIAS «antes de ligar» a trava do valor em Boa Vista (depois do #899): remarcação com o sinal já pago, a chave Pix numa fonte só (a trava da chave deixa de olhar só a última resposta) e o comprovante
 * que chegou e ainda não foi lido. Decisão do João (26/12/2026): na REMARCAÇÃO vale o sinal que o paciente já pagou; a Sofia NÃO pede outro Pix de R$ 100.
 * Dados de teste fictícios (a chave é inventada).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPromptParts } from './prompt-composer.js';
import { CONVERSA_PADRAO, jeitoDaConversa, situacaoDaTaxa } from './conversa-direta.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { textoDaEtapaNoPrompt } from './etapa-da-conversa.js';
import { dadosDaTaxa, travaDaTaxaDeReserva, type ContextoDaTaxa } from './taxa-de-reserva.js';
import type { Fala } from './repeticao.js';

const BOA_VISTA = 'doutor-hernia-boa-vista';
const CHAVE = '12.345.678/0001-90';
const HOJE = '2026-12-26T10:00:00';
const AGORA = new Date('2026-12-26T13:00:00Z');
const P = (texto: string): Fala => ({ papel: 'paciente', texto });
const IA = (texto: string): Fala => ({ papel: 'ia', texto });

const OFERTA = IA('Tenho quinta, 08/01, às 9h ou às 14h. Qual fica melhor?');
const COM_A_CHAVE = IA(`Pra garantir, a taxa é R$ 100 por Pix. A chave é ${CHAVE} (CNPJ). Me manda o comprovante?`);
const COMPROVANTE = P('[imagem do cliente]: COMPROVANTE: R$ 100,00 Pix recebido de Fulano para Clinica Teste Ltda em 08/01/2026');
const FOTO_SEM_LEITURA = P('[imagem do cliente]: foto de uma tela de celular');
const REMARCAR = [IA('Consulta marcada para quinta 9h!'), P('preciso remarcar'), IA('Sem problema, tenho sexta, 09/01, às 10h ou às 15h. Qual fica melhor?'), P('sexta 10h')];

function unidade(extra: Record<string, unknown> = {}): Unit {
  return {
    id: 'u-bv', slug: BOA_VISTA, name: 'Doutor Hérnia Boa Vista', category: 'saude', personaEmojis: [], handoffKeywords: [], collectNameEnabled: true, spineEnabled: true,
    spineBookingRequiresPayment: true, acceptsAdvancePayment: true, pixKey: CHAVE, pixHolder: 'Clinica Teste Ltda',
    sourceProdutos: 'A CONSULTA: R$ 350 no total, pagos em duas partes — R$ 100 antecipados para garantir o horário e R$ 250 no dia da consulta.',
    systemPrompt: 'Prompt da unidade.', ...extra,
  } as unknown as Unit;
}
function ligada<T>(fn: () => T): T {
  const antes = { v: process.env.PRECO_DEPOIS_DA_DOR_SLUGS, r: process.env.ROTEIRO_CONVERSAO_SLUGS };
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = BOA_VISTA;
  process.env.ROTEIRO_CONVERSAO_SLUGS = BOA_VISTA;
  try {
    return fn();
  } finally {
    if (antes.v === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS; else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes.v;
    if (antes.r === undefined) delete process.env.ROTEIRO_CONVERSAO_SLUGS; else process.env.ROTEIRO_CONVERSAO_SLUGS = antes.r;
  }
}
const FATOS = { queixa: 'dor lombar', cidade: 'Boa Vista', horario_escolhido: 'sexta 10h' };

// ── 1. remarcação: vale o sinal já pago ───────────────────────────────────────────────────────

test('situacaoDaTaxa: comprovante lido na conversa = sinal já pago (de qualquer data); a chave e o anexo deixam de contar; sem comprovante a janela da chave segue como era', () => {
  const pago = situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, COMPROVANTE, ...REMARCAR], CHAVE, HOJE);
  assert.deepEqual(pago, { sinalJaPago: true, chavePixJaEnviada: false, anexoDepoisDaChave: false });
  // não pagou + oferta nova: a chave antiga não vale (a janela reabre) e nada está pago
  const naoPagou = situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, P('desisti'), ...REMARCAR], CHAVE, HOJE);
  assert.deepEqual(naoPagou, { sinalJaPago: false, chavePixJaEnviada: false, anexoDepoisDaChave: false });
  // não pagou e a chave foi enviada depois da última oferta
  assert.equal(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE], CHAVE, HOJE).chavePixJaEnviada, true);
  // foto que NÃO é comprovante lido não conta como pagamento
  assert.equal(situacaoDaTaxa([OFERTA, COM_A_CHAVE, FOTO_SEM_LEITURA], CHAVE, HOJE).sinalJaPago, false);
});

test('etapa «confirmar» de quem JÁ PAGOU (remarcação): vale o sinal, nenhuma taxa nem chave, exemplos sem chave; quem não pagou continua pedindo a taxa', () => {
  const jeito = ligada(() => jeitoDaConversa(unidade()));
  for (const comRoteiro of [true, false]) {
    const pago = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, sinalJaPago: true } as never, 'k', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(pago, /vale o sinal que ele já pagou; NÃO peça outra taxa e NÃO mande a chave Pix/);
    assert.doesNotMatch(pago, /a PRÓXIMA mensagem é só sobre a taxa de agendamento \(o antecipado no Pix, a chave Pix e o pedido do comprovante\), sem pedir nome/);
    assert.match(pago, /Como você já pagou o sinal, ele vale pro novo horário/);
    assert.doesNotMatch(pago, /passa a chave Pix da unidade/);
    const naoPagou = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false } as never, 'k', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(naoPagou, /a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
    assert.match(naoPagou, /passa a chave Pix da unidade/);
  }
});

test('<falta_para_agendar>: pagou + remarca (oferta nova) = nenhum pedido de taxa nem de chave; não pagou + oferta nova = pede a taxa', () => {
  const jeito = ligada(() => jeitoDaConversa(unidade()));
  const pago = renderFaltaParaAgendar(FATOS, { ...jeito, sinalJaPago: true });
  assert.match(pago, /Você já tem tudo para marcar com o sinal já pago: o comprovante do sinal JÁ está nesta conversa/);
  assert.match(pago, /NÃO peça outra taxa e NÃO mande a chave Pix/);
  assert.doesNotMatch(pago, /pedir a taxa|esperar o comprovante/);
  const faltandoHorario = renderFaltaParaAgendar({ queixa: 'dor lombar', cidade: 'Boa Vista' }, { ...jeito, sinalJaPago: true });
  assert.match(faltandoHorario, /escolhido o horário, o comprovante do sinal JÁ está nesta conversa/);
  const naoPagou = renderFaltaParaAgendar(FATOS, { ...jeito });
  assert.match(naoPagou, /Você já tem tudo para pedir a taxa/);
  assert.doesNotMatch(naoPagou, /sinal já pago/);
});

test('pelo compositor: o paciente já pagou e remarca → a lista não pede taxa nem chave; não pagou e a oferta é nova → pede a taxa', () => {
  const comPago = [P('quero'), OFERTA, P('quinta 9h'), COM_A_CHAVE, COMPROVANTE, ...REMARCAR];
  const semPago = [P('quero'), OFERTA, P('quinta 9h'), COM_A_CHAVE, P('desisti'), ...REMARCAR];
  const montar = (historico: Fala[]) => {
    const partes = ligada(() => composeSystemPromptParts({ unit: unidade(), agora: AGORA, historico, leadMemory: { facts: FATOS } as never }));
    const prompt = `${partes.cacheable}\n${partes.dynamic}`;
    return prompt.slice(prompt.lastIndexOf('<falta_para_agendar>\n'));
  };
  const pago = montar(comPago);
  assert.match(pago, /Você já tem tudo para marcar com o sinal já pago/);
  assert.doesNotMatch(pago, /pedir a taxa/);
  const nao = montar(semPago);
  assert.match(nao, /Você já tem tudo para pedir a taxa/);
  assert.doesNotMatch(nao, /sinal já pago/);
});

// ── 2. a chave Pix numa fonte só (a trava da chave) ───────────────────────────────────────────────

const DADOS = dadosDaTaxa(unidade())!;
const SEM_PROVA: ContextoDaTaxa = { falasDoPaciente: [], consultaDePe: false, emTratamento: false, respostaAnterior: '', comprovanteLido: false, jaMandouComprovante: false, insistenciaJaEncaminhada: false };

test('trava da chave: a chave foi enviada 2 turnos antes (a última resposta da Sofia não a traz) → usa a MESMA fonte da etapa e não cola a taxa + chave de novo; sem a fonte nova o comportamento é o antigo', () => {
  const ctx = { ...SEM_PROVA, falasDoPaciente: ['só pago na clínica mesmo'], respostaAnterior: 'Fica na Av. Exemplo, 100, centro.' };
  const antigo = travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, ctx);
  const novo = travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, { ...ctx, chaveJaEnviada: true });
  assert.ok(antigo, 'a conta antiga trata como se a chave nunca tivesse saído');
  assert.match(antigo!.texto, new RegExp(CHAVE.replace(/[./]/g, '\\$&')), 'a conta antiga cola a chave de novo');
  assert.ok(novo, 'com a chave já enviada, insistir em pagar na clínica vai para a equipe');
  assert.doesNotMatch(novo!.texto, new RegExp(CHAVE.replace(/[./]/g, '\\$&')), 'não cola a chave de novo');
  assert.notEqual(antigo!.motivo, novo!.motivo);
  // chaveJaEnviada: false explícito (a fonte única diz que NÃO foi enviada nesta negociação) = pede a chave como sempre
  const naoEnviada = travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, { ...ctx, chaveJaEnviada: false });
  assert.match(naoEnviada!.texto, new RegExp(CHAVE.replace(/[./]/g, '\\$&')));
  // a janela da fonte única: chave de um agendamento antigo + oferta nova = não enviada
  assert.equal(situacaoDaTaxa([OFERTA, COM_A_CHAVE, P('ok'), IA('Consulta marcada!'), P('remarcar'), IA('Tenho sexta, 09/01, às 10h ou às 15h.')], CHAVE, HOJE).chavePixJaEnviada, false);
});

// ── 3. comprovante que chegou e ainda não foi lido ───────────────────────────────────────────────

test('anexo (foto/PDF) depois da chave, ainda não lido como comprovante: a etapa «confirmar» e a lista NÃO pedem a taxa de novo e dizem que vai conferir', () => {
  const sit = situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, FOTO_SEM_LEITURA], CHAVE, HOJE);
  assert.deepEqual(sit, { sinalJaPago: false, chavePixJaEnviada: true, anexoDepoisDaChave: true });
  // anexo ANTES da chave não conta; sem anexo, não
  assert.equal(situacaoDaTaxa([OFERTA, FOTO_SEM_LEITURA, COM_A_CHAVE], CHAVE, HOJE).anexoDepoisDaChave, false);
  assert.equal(situacaoDaTaxa([OFERTA, COM_A_CHAVE, P('qual o endereço?')], CHAVE, HOJE).anexoDepoisDaChave, false);
  const jeito = ligada(() => jeitoDaConversa(unidade()));
  for (const comRoteiro of [true, false]) {
    const etapa = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, ...sit } as never, 'k', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(etapa, /DEPOIS dela chegou um anexo \(foto\/PDF\) que pode ser o comprovante e ainda não foi conferido: NÃO peça a taxa de novo e NÃO reenvie a chave/);
    assert.match(etapa, /diga em UMA frase que vai conferir o comprovante/);
    assert.match(etapa, /Vou conferir o comprovante aqui e te falo/);
    assert.doesNotMatch(etapa, /passa a chave Pix da unidade|a PRÓXIMA mensagem é só sobre a taxa de agendamento \(o antecipado/);
  }
  const lista = renderFaltaParaAgendar(FATOS, { ...ligada(() => jeitoDaConversa(unidade())), ...sit });
  assert.match(lista, /Você já tem tudo para esperar o comprovante: a chave Pix JÁ foi enviada e DEPOIS dela chegou um anexo/);
  assert.doesNotMatch(lista, /pedir a taxa/);
});

test('chave desligada: nada disto aparece (a etapa «confirmar» é a da main); as outras unidades não ganham texto de taxa', () => {
  const t = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, sinalJaPago: true, chavePixJaEnviada: true, anexoDepoisDaChave: true } as never, 'k', undefined, false, undefined, BOA_VISTA, CONVERSA_PADRAO);
  assert.match(t, /junte o que falta \(nome, forma de pagamento\)/);
  assert.doesNotMatch(t, /sinal que ele já pagou|anexo/);
});
