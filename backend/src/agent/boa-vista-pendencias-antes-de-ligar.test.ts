/**
 * As PENDÊNCIAS «antes de ligar» a trava do valor em Boa Vista (depois do #899): remarcação com o sinal já pago, a chave Pix numa fonte só (a trava da chave deixa de olhar só a última resposta) e o comprovante
 * que chegou e ainda não foi lido. Decisão do João (26/12/2026): na REMARCAÇÃO vale o sinal que o paciente já pagou; a Sofia NÃO pede outro Pix de R$ 100.
 * Rodada 2 do #904: o sinal só vale quando o CÓDIGO aceitou o comprovante desta negociação (nunca por texto); quem faltou vai para a equipe; o anexo é só a marca de leitura que falhou, na última fala; a mudança da trava
 * vale SÓ em Boa Vista (Caxias fica como estava); com a chave já enviada o nome antes do comprovante vira o lembrete do comprovante.
 * Dados de teste fictícios (a chave é inventada).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPromptParts } from './prompt-composer.js';
import { chaveParaATrava, CONVERSA_PADRAO, jeitoDaConversa, situacaoDaTaxa } from './conversa-direta.js';
import { MARCA_ANEXO_NAO_LIDO_DO_TURNO } from './midia-nao-lida.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { calcularEtapa, textoDaEtapaNoPrompt } from './etapa-da-conversa.js';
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
const EXAME_LIDO = P('[imagem do cliente]: ressonância magnética da coluna lombar, laudo com hérnia L4-L5');
const ANEXO_NAO_LIDO = P(MARCA_ANEXO_NAO_LIDO_DO_TURNO);
const REMARCAR = [IA('Consulta marcada para quinta 9h!'), P('preciso remarcar'), IA('Sem problema, tenho sexta, 09/01, às 10h ou às 15h. Qual fica melhor?'), P('sexta 10h')];
const NADA = { sinalJaPago: false, chavePixJaEnviada: false, anexoDepoisDaChave: false, faltouPassada: false };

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
const etapaDe = (r: Record<string, unknown>, comRoteiro = false) =>
  textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, ...r } as never, 'k', undefined, comRoteiro, undefined, BOA_VISTA, ligada(() => jeitoDaConversa(unidade())));

// ── 1. o sinal só vale quando o CÓDIGO aceitou o comprovante desta negociação ───────────────────────────

test('situacaoDaTaxa: o sinal só vale com o comprovante ACEITO pelo código (informado pelo grafo); comprovante no texto (recusado, digitado, de consulta já atendida) NÃO vale; quem faltou não é decidido', () => {
  const comTexto = [OFERTA, P('quinta 9h'), COM_A_CHAVE, COMPROVANTE, ...REMARCAR];
  // o texto do comprovante, sozinho, não prova nada: o código pode ter recusado (valor/recebedor errado), foi digitado, ou o sinal já foi gasto numa consulta atendida
  assert.equal(situacaoDaTaxa(comTexto, CHAVE, HOJE).sinalJaPago, false);
  assert.equal(situacaoDaTaxa([OFERTA, P('COMPROVANTE: R$ 100,00 pix para Clinica'), IA('Anotado.')], CHAVE, HOJE).sinalJaPago, false, 'texto digitado');
  assert.equal(situacaoDaTaxa(comTexto, CHAVE, HOJE, { sinalAceito: false }).sinalJaPago, false, 'o código não aceitou');
  // o código aceitou o comprovante desta negociação: vale o sinal, sem chave nem anexo
  assert.deepEqual(situacaoDaTaxa(comTexto, CHAVE, HOJE, { sinalAceito: true }), { ...NADA, sinalJaPago: true });
  // faltou à consulta passada: não decide (nem sinal, nem chave), mesmo com comprovante aceito
  assert.deepEqual(situacaoDaTaxa(comTexto, CHAVE, HOJE, { sinalAceito: true, faltouPassada: true }), { ...NADA, faltouPassada: true });
  // não pagou: a janela da chave (oferta nova reabre)
  assert.equal(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE], CHAVE, HOJE).chavePixJaEnviada, true);
  assert.deepEqual(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, P('desisti'), ...REMARCAR], CHAVE, HOJE), NADA);
});

test('etapa «confirmar»: com o sinal ACEITO vale o sinal (sem taxa nem chave); quem FALTOU passa para a equipe (nem taxa nem «vale o sinal»); quem não pagou continua pedindo a taxa', () => {
  for (const comRoteiro of [true, false]) {
    const pago = etapaDe({ sinalJaPago: true }, comRoteiro);
    assert.match(pago, /vale o sinal que ele já pagou; NÃO peça outra taxa e NÃO mande a chave Pix/);
    assert.match(pago, /Como você já pagou o sinal, ele vale pro novo horário/);
    assert.doesNotMatch(pago, /passa a chave Pix da unidade/);
    const faltou = etapaDe({ faltouPassada: true, sinalJaPago: false }, comRoteiro);
    assert.match(faltou, /ele FALTOU à consulta anterior[^]*NÃO peça taxa, NÃO diga que vale o sinal antigo e NÃO mande a chave Pix[^]*passe para a equipe \(pausar_ia/);
    assert.doesNotMatch(faltou, /vale o sinal que ele já pagou|passa a chave Pix da unidade|a PRÓXIMA mensagem é só sobre a taxa/);
    assert.doesNotMatch(faltou, /<exemplos_desta_etapa>/, 'sem exemplo de taxa para quem faltou');
    const naoPagou = etapaDe({}, comRoteiro);
    assert.match(naoPagou, /a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
    assert.match(naoPagou, /passa a chave Pix da unidade/);
  }
});

test('<falta_para_agendar>: sinal aceito = nenhum pedido de taxa nem de chave; faltou = equipe; não pagou + oferta nova = pede a taxa', () => {
  const jeito = ligada(() => jeitoDaConversa(unidade()));
  const pago = renderFaltaParaAgendar(FATOS, { ...jeito, sinalJaPago: true });
  assert.match(pago, /Você já tem tudo para marcar com o sinal já pago: o comprovante do sinal JÁ está nesta conversa/);
  assert.doesNotMatch(pago, /pedir a taxa|esperar o comprovante/);
  const faltou = renderFaltaParaAgendar(FATOS, { ...jeito, faltouPassada: true });
  assert.match(faltou, /Você já tem tudo para passar para a equipe: ele FALTOU à consulta anterior/);
  assert.doesNotMatch(faltou, /pedir a taxa|sinal já pago|Se o comprovante JÁ chegou/);
  const naoPagou = renderFaltaParaAgendar(FATOS, { ...jeito });
  assert.match(naoPagou, /Você já tem tudo para pedir a taxa/);
});

test('pelo compositor: o código aceitou o comprovante (taxaDoTurno) → a lista não pede taxa nem chave; o comprovante só no texto, ou recusado → pede a taxa; faltou → equipe', () => {
  const historico = [P('quero'), OFERTA, P('quinta 9h'), COM_A_CHAVE, COMPROVANTE, ...REMARCAR];
  const montar = (taxaDoTurno?: { sinalAceito?: boolean; faltouPassada?: boolean }) => {
    const partes = ligada(() => composeSystemPromptParts({ unit: unidade(), agora: AGORA, historico, leadMemory: { facts: FATOS } as never, ...(taxaDoTurno ? { taxaDoTurno } : {}) }));
    const prompt = `${partes.cacheable}\n${partes.dynamic}`;
    return prompt.slice(prompt.lastIndexOf('<falta_para_agendar>\n'));
  };
  assert.match(montar({ sinalAceito: true }), /Você já tem tudo para marcar com o sinal já pago/);
  assert.match(montar({ sinalAceito: false }), /Você já tem tudo para pedir a taxa/);
  assert.match(montar(), /Você já tem tudo para pedir a taxa/);
  assert.match(montar({ faltouPassada: true, sinalAceito: true }), /Você já tem tudo para passar para a equipe/);
});

// ── 2. a chave Pix numa fonte só, só em Boa Vista ──────────────────────────────────────────────────

const DADOS = dadosDaTaxa(unidade())!;
const SEM_PROVA: ContextoDaTaxa = { falasDoPaciente: [], consultaDePe: false, emTratamento: false, respostaAnterior: '', comprovanteLido: false, jaMandouComprovante: false, insistenciaJaEncaminhada: false };
const SO_NA_CLINICA = { ...SEM_PROVA, falasDoPaciente: ['só pago na clínica mesmo'], respostaAnterior: 'Fica na Av. Exemplo, 100, centro.' };
const reChave = new RegExp(CHAVE.replace(/[./]/g, '\\$&'));

test('trava da chave: a chave saiu 2 turnos antes → em Boa Vista usa a fonte única e vai para a equipe, sem colar a chave; a conta antiga (sem o campo) cola', () => {
  const antigo = travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, SO_NA_CLINICA);
  const novo = travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, { ...SO_NA_CLINICA, chaveJaEnviada: true });
  assert.match(antigo!.texto, reChave, 'a conta antiga cola a chave de novo');
  assert.doesNotMatch(novo!.texto, reChave);
  assert.notEqual(antigo!.motivo, novo!.motivo);
  assert.match(travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, { ...SO_NA_CLINICA, chaveJaEnviada: false })!.texto, reChave);
});

test('chaveParaATrava: Boa Vista = fonte única OU última resposta (chave antes de oferta reconhecida); Caxias e as outras = nada (conta antiga, idêntica à main)', () => {
  const falasComOferta = [OFERTA, P('quinta 9h'), COM_A_CHAVE, P('qual o endereço?')];
  assert.deepEqual(chaveParaATrava(BOA_VISTA, falasComOferta, CHAVE, HOJE, 'Fica na Av. Exemplo, 100.'), { chaveJaEnviada: true }, 'fonte única');
  // a chave saiu antes de qualquer oferta reconhecida: a janela não vê, a última resposta vê
  const semOferta = [P('oi'), IA(`A chave é ${CHAVE}`), P('ok')];
  assert.deepEqual(chaveParaATrava(BOA_VISTA, semOferta, CHAVE, HOJE, ''), { chaveJaEnviada: false });
  assert.deepEqual(chaveParaATrava(BOA_VISTA, semOferta, CHAVE, HOJE, `A chave é ${CHAVE}`), { chaveJaEnviada: true });
  assert.deepEqual(chaveParaATrava(BOA_VISTA, [OFERTA, P('x')], CHAVE, HOJE, 'nada'), { chaveJaEnviada: false });
  // Caxias (taxa obrigatória + chave + valor, trava ativa) e as outras: o contexto não ganha o campo
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-maraba', 'doutor-hernia-salto']) {
    assert.deepEqual(chaveParaATrava(slug, falasComOferta, CHAVE, HOJE, `A chave é ${CHAVE}`), {}, slug);
  }
  // e sem o campo a trava decide como a da main (Caxias): a mesma saída com ou sem passar pelo helper
  const ctxCaxias = { ...SO_NA_CLINICA, ...chaveParaATrava('doutor-hernia-caxias', falasComOferta, CHAVE, HOJE, SO_NA_CLINICA.respostaAnterior) };
  assert.deepEqual(travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, ctxCaxias), travaDaTaxaDeReserva('Tudo bem, então fica combinado!', DADOS, SO_NA_CLINICA));
});

test('trava da chave: com a chave JÁ enviada e a resposta pedindo o NOME antes do comprovante → o lembrete do comprovante, sem colar a chave; Caxias (sem o campo) segue como na main', () => {
  const ctx = { ...SEM_PROVA, falasDoPaciente: ['terça 9h'], respostaAnterior: 'Tenho terça às 9h ou às 14h. Qual fica melhor?' };
  const resposta = 'Perfeito, terça às 9h! Me confirma seu nome completo?';
  const bv = travaDaTaxaDeReserva(resposta, DADOS, { ...ctx, chaveJaEnviada: true });
  assert.ok(bv, 'a resposta é trocada');
  assert.match(bv!.texto, /me manda o comprovante aqui pra eu garantir o seu horário/);
  assert.doesNotMatch(bv!.texto, reChave);
  assert.doesNotMatch(bv!.texto, /nome completo/i, 'o nome só depois do comprovante');
  // sem a fonte única (Caxias) ou com a chave ainda não enviada: o comportamento da main (pede a taxa com a chave)
  const caxias = travaDaTaxaDeReserva(resposta, DADOS, ctx);
  assert.match(caxias!.texto, reChave);
  assert.match(travaDaTaxaDeReserva(resposta, DADOS, { ...ctx, chaveJaEnviada: false })!.texto, reChave);
});

// ── 3. anexo que NÃO foi possível ler ───────────────────────────────────────────────────────────

test('anexo depois da chave: só a marca «não foi possível ler», só na ÚLTIMA fala do paciente; imagem JÁ lida (exame) ou marca antiga não contam', () => {
  const base = [OFERTA, P('quinta 9h'), COM_A_CHAVE];
  assert.deepEqual(situacaoDaTaxa([...base, ANEXO_NAO_LIDO], CHAVE, HOJE), { ...NADA, chavePixJaEnviada: true, anexoDepoisDaChave: true });
  assert.equal(situacaoDaTaxa([...base, EXAME_LIDO], CHAVE, HOJE).anexoDepoisDaChave, false, 'exame já lido');
  assert.equal(situacaoDaTaxa([...base, P('[imagem do cliente]: foto de uma tela de celular')], CHAVE, HOJE).anexoDepoisDaChave, false);
  // marca que NÃO é a última fala do paciente (ele já escreveu depois): não conta
  assert.equal(situacaoDaTaxa([...base, ANEXO_NAO_LIDO, IA('Não consegui abrir.'), P('mandei de novo, viu?')], CHAVE, HOJE).anexoDepoisDaChave, false);
  // antes da chave: não conta
  assert.equal(situacaoDaTaxa([OFERTA, ANEXO_NAO_LIDO, COM_A_CHAVE, P('ok')], CHAVE, HOJE).anexoDepoisDaChave, false);
  const jeito = ligada(() => jeitoDaConversa(unidade()));
  for (const comRoteiro of [true, false]) {
    const etapa = etapaDe({ chavePixJaEnviada: true, anexoDepoisDaChave: true }, comRoteiro);
    assert.match(etapa, /o paciente mandou um anexo \(foto\/PDF\) que o sistema NÃO conseguiu abrir|DEPOIS dela o paciente mandou um anexo \(foto\/PDF\) que o sistema NÃO conseguiu abrir/);
    assert.match(etapa, /NÃO peça a taxa de novo e NÃO reenvie a chave; diga em UMA frase que ainda não conseguiu abrir o arquivo e peça para ele reenviar o comprovante/);
    assert.match(etapa, /NÃO prometa «vou conferir e te falo»/);
    assert.match(etapa, /Ainda não consegui abrir o arquivo que você mandou\. Pode reenviar o comprovante\?/);
    assert.doesNotMatch(etapa.replace(/NÃO prometa «vou conferir e te falo»/, ''), /vou conferir|te falo/i);
    assert.doesNotMatch(etapa, /passa a chave Pix da unidade/);
  }
  const lista = renderFaltaParaAgendar(FATOS, { ...jeito, chavePixJaEnviada: true, anexoDepoisDaChave: true });
  assert.match(lista, /Você já tem tudo para esperar o comprovante: a chave Pix JÁ foi enviada e DEPOIS dela o paciente mandou um anexo/);
  assert.doesNotMatch(lista, /pedir a taxa/);
});

test('chave desligada: nada disto aparece (a etapa «confirmar» é a da main)', () => {
  const t = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, sinalJaPago: true, chavePixJaEnviada: true, anexoDepoisDaChave: true, faltouPassada: true } as never, 'k', undefined, false, undefined, BOA_VISTA, CONVERSA_PADRAO);
  assert.match(t, /junte o que falta \(nome, forma de pagamento\)/);
  assert.doesNotMatch(t, /sinal que ele já pagou|anexo|FALTOU/);
});

test('calcularEtapa: «Não compareceu» com a consulta do cartão no passado marca `faltouPassada`; as outras conversas não ganham o campo', () => {
  const base = { mensagens: [], consultaDeHorarios: null, agora: new Date('2026-12-26T13:00:00Z'), agoraLocal: '2026-12-26T10:00' };
  const faltou = calcularEtapa({ ...base, cartao: { jaAgendadoOuPaciente: false, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-12-10T09:00' } });
  assert.equal(faltou.faltouPassada, true);
  const normal = calcularEtapa({ ...base, cartao: { jaAgendadoOuPaciente: false, etapaDoCartao: 'Agendado', consultaNoCartao: '2027-01-10T09:00' } });
  assert.equal('faltouPassada' in normal, false);
  assert.equal('faltouPassada' in calcularEtapa({ ...base, cartao: null }), false);
});
