/**
 * As PENDÊNCIAS «antes de ligar» a trava do valor em Boa Vista (depois do #899): a chave Pix numa fonte só (a trava da chave deixa de olhar só a última resposta), o nome antes do comprovante e o anexo que
 * não foi possível ler. A regra do sinal na REMARCAÇÃO saiu para PR próprio (2 reprovações): aqui NÃO há `sinalJaPago` nem `faltouPassada`.
 * A mudança da trava vale SÓ em Boa Vista (Caxias fica como estava); com a chave já enviada o nome antes do comprovante vira o lembrete do comprovante.
 * Dados de teste fictícios (a chave é inventada).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { chaveParaATrava, CONVERSA_PADRAO, jeitoDaConversa, PASSO_DA_TAXA_DEPOIS_DO_HORARIO, situacaoDaTaxa } from './conversa-direta.js';
import { MARCA_ANEXO_NAO_LIDO_DO_TURNO } from './midia-nao-lida.js';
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
const EXAME_LIDO = P('[imagem do cliente]: ressonância magnética da coluna lombar, laudo com hérnia L4-L5');
const ANEXO_NAO_LIDO = P(MARCA_ANEXO_NAO_LIDO_DO_TURNO);
const REMARCAR = [IA('Consulta marcada para quinta 9h!'), P('preciso remarcar'), IA('Sem problema, tenho sexta, 09/01, às 10h ou às 15h. Qual fica melhor?'), P('sexta 10h')];
const NADA = { chavePixJaEnviada: false, anexoDepoisDaChave: false, sinalJaPago: false, faltouPassada: false };
const SEM_CONTEUDO_LEGIVEL = P('[imagem do cliente]: [imagem sem conteúdo legível]');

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

// ── 1. a janela da chave e o passo da taxa (sem a regra do sinal na remarcação) ─────────────────────

test('situacaoDaTaxa: só a chave dita depois da última oferta de horários DIFERENTES conta; comprovante no texto não muda nada aqui (o sinal pago vem do código, ver boa-vista-sinal-na-remarcacao.test.ts)', () => {
  assert.equal(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE], CHAVE, HOJE).chavePixJaEnviada, true);
  assert.deepEqual(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, P('desisti'), ...REMARCAR], CHAVE, HOJE), NADA, 'oferta nova reabre a janela');
  assert.deepEqual(situacaoDaTaxa([OFERTA, P('quinta 9h'), COM_A_CHAVE, COMPROVANTE], CHAVE, HOJE), { ...NADA, chavePixJaEnviada: true }, 'o comprovante é lido por quem decide o aceite, não por esta conta');
  assert.equal(situacaoDaTaxa([OFERTA, COM_A_CHAVE], CHAVE, HOJE).sinalJaPago, false, 'só o código (grafo) diz que o sinal está pago, nunca o texto');
});

test('o passo da taxa fica como na main: sem a oração «se o comprovante JÁ está na conversa (remarcação), vale o sinal que ele já pagou» (a Sofia julgaria por qualquer comprovante, inclusive gasto ou recusado)', () => {
  assert.doesNotMatch(PASSO_DA_TAXA_DEPOIS_DO_HORARIO, /vale o sinal|remarcação|JÁ está na conversa/);
  assert.match(PASSO_DA_TAXA_DEPOIS_DO_HORARIO, /o nome completo só vem depois do comprovante \(ver <agendamento>\)'?$|o nome completo só vem depois do comprovante \(ver <agendamento>\)$/);
  const naoPagou = etapaDe({});
  assert.match(naoPagou, /a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
  assert.doesNotMatch(naoPagou, /vale o sinal que ele já pagou/);
  const lista = renderFaltaParaAgendar(FATOS, { ...ligada(() => jeitoDaConversa(unidade())) });
  assert.match(lista, /Você já tem tudo para pedir a taxa/);
  assert.doesNotMatch(lista, /sinal já pago|FALTOU/);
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
  // a outra marca de leitura que falhou: «[imagem sem conteúdo legível]»
  assert.deepEqual(situacaoDaTaxa([...base, SEM_CONTEUDO_LEGIVEL], CHAVE, HOJE), { ...NADA, chavePixJaEnviada: true, anexoDepoisDaChave: true });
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
  const t = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false, chavePixJaEnviada: true, anexoDepoisDaChave: true } as never, 'k', undefined, false, undefined, BOA_VISTA, CONVERSA_PADRAO);
  assert.match(t, /junte o que falta \(nome, forma de pagamento\)/);
  assert.doesNotMatch(t, /anexo|não conseguiu abrir/);
});
