/**
 * A TRAVA DO VALOR (`preco-depois-da-dor`) em BOA VISTA (decisão do João, 24/12/2026) — a unidade NÃO é das 9 da Suzanne: tem regra de preço própria.
 *
 * O momento é o mesmo (1ª pergunta do valor: a dor primeiro; contou a dor ou insistiu: o valor sai na hora, com 2 horários), o modelo de preço é outro: taxa de reserva
 * obrigatória (`spineBookingRequiresPayment`), «R$ 350 no total: R$ 100 antecipado no Pix + R$ 250 no dia», e a vaga só existe depois da taxa. Provado aqui:
 *  1. a lista é à parte (a da Suzanne segue intacta), as duas se unem só na hora de decidir; sem linha gravada Boa Vista fica desligada, as outras seguem fora;
 *  2. `respostaTemOValor` reconhece as frases que a Sofia de Boa Vista escreve (senão o preço sairia duplicado) e NÃO conta a taxa sozinha como «o valor da consulta»;
 *  3. a decisão (`avaliarValorDaConsulta`), a instrução para refazer e o «valor pelo código» usam a frase de Boa Vista, nunca a da Suzanne;
 *  4. com a chave ligada o prompt composto não ganha NENHUMA linha que contradiga a taxa obrigatória (nada de «pagar na clínica», «Pix ou no dia», «marcar e pagar depois»);
 *  5. com a chave desligada o prompt de Boa Vista é o de hoje, e a regra da Suzanne não ganha nenhum texto de taxa.
 * Dados de teste: os textos de produtos e do prompt são trechos da ficha de Boa Vista, sem chave Pix nem dado de paciente.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { automacaoPorId, UNIDADES_COM_REGRA_DE_PRECO_PROPRIA, UNIDADES_DA_REGRA_DE_PRECO, unidadeTemATravaDoValor, verificarCatalogo } from '../lib/automacoes.js';
import { criarTravaDoValor, ferramentaDoValor } from '../lib/chatwoot-trava-preco.js';
import { comporTravas } from '../lib/chatwoot-sofia-conduta.js';
import { rodarLacoDoModelo } from './laco-do-modelo.js';
import { CONVERSA_PADRAO, jeitoDaConversa, renderValorEHorario } from './conversa-direta.js';
import { anteporOValor, avaliarValorDaConsulta, instrucaoRefazerComOValor, precoDepoisDaDorEstado, respostaTemOValor } from './preco-depois-da-dor.js';
import { composeSystemPrompt, fraseDoValorDaConsulta, valoresDaConsulta } from './prompt-composer.js';
import { textoDaEtapaNoPrompt } from './etapa-da-conversa.js';
import { renderPrecoInsistido } from './preco-insistido.js';
import type { Fala } from './repeticao.js';

const BOA_VISTA = 'doutor-hernia-boa-vista';
const CHAVE = 'PRECO_DEPOIS_DA_DOR_SLUGS';

const PRODUTOS_BOA_VISTA = `A CONSULTA presencial com o especialista: R$ 350 no total, pagos em duas partes — R$ 100 antecipados para garantir o horário e R$ 250 no dia da consulta. Os R$ 100 NÃO são um acréscimo: eles abatem do valor. Se o paciente perguntar se paga R$ 450, responda que não, são R$ 350 no total.

É o exame de perto em que o especialista entende a queixa e explica, em linguagem simples, o que está acontecendo e o que dá pra fazer. Dura 30 minutos.

TRATAMENTO (pacote conservador): o VALOR do pacote é definido SÓ na consulta, conforme o caso, e NUNCA é passado pelo WhatsApp.

Atendimento SOMENTE PARTICULAR — a unidade não atende convênio.`;

// trechos do prompt real de Boa Vista: a ficha, as linhas antigas que oferecem «Na clínica» (já contraditórias com o SINAL OBRIGATÓRIO, no próprio prompt) e o bloco do sinal obrigatório
const PROMPT_BOA_VISTA = `- Consulta: **R$ 350 no total** — **R$ 100** para reservar o horário e **R$ 250** no dia.
Blindagem: já pede preço ANTES de contar a queixa → NÃO solte o valor ainda. Acolha, diga que já explica, e faça UMA pergunta sobre a dor (onde dói, há quanto tempo).
   - **PIX** — mande a chave da unidade e peça o comprovante.
   - **Na clínica** — passe o endereço e diga que ele pode deixar a reserva presencialmente antes do dia da consulta.
   Pergunte qual dos dois ele prefere; nunca imponha o PIX.
## SINAL OBRIGATÓRIO NESTA UNIDADE (regra do João, 03/11/2026 — vale acima de qualquer outra instrução sobre pagamento)
Nesta unidade a consulta SÓ é marcada com o pagamento antecipado (o sinal), que abate do total.
- NUNCA ofereça pagar a consulta inteira na clínica, nem "direto no dia", nem dê a escolha "Pix antecipado ou na clínica".
- NÃO pergunte "como prefere pagar". Diga o valor total e as duas partes (o sinal antecipado + o restante no dia) e siga para o sinal.`;

function unidadeBoaVista(extra: Record<string, unknown> = {}): Unit {
  return {
    id: 'u-boa-vista',
    slug: BOA_VISTA,
    name: 'Doutor Hérnia Boa Vista',
    category: 'saude',
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    spineBookingRequiresPayment: true,
    acceptsAdvancePayment: true,
    sourceProdutos: PRODUTOS_BOA_VISTA,
    systemPrompt: PROMPT_BOA_VISTA,
    ...extra,
  } as unknown as Unit;
}

function unidadeDaSuzanne(slug = 'doutor-hernia-maraba', extra: Record<string, unknown> = {}): Unit {
  return { id: `u-${slug}`, slug, name: slug, category: 'saude', personaEmojis: [], handoffKeywords: [], collectNameEnabled: true, spineEnabled: true, sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 pagando antes no Pix.', systemPrompt: 'Prompt da unidade.', ...extra } as unknown as Unit;
}

function comAChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env[CHAVE];
  if (valor === undefined) delete process.env[CHAVE];
  else process.env[CHAVE] = valor;
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = antes;
  }
}

const P = (texto: string): Fala => ({ papel: 'paciente', texto });
const IA = (texto: string): Fala => ({ papel: 'ia', texto });

/** As frases que a Sofia de Boa Vista escreve (simulador, 24/12/2026). */
const FRASES_DE_BOA_VISTA = [
  'A consulta com o nosso especialista é R$ 350 no total — sendo R$ 100 antecipados (que garantem seu horário e já abatem do valor) + R$ 250 no dia da consulta.',
  'A consulta com o especialista é R$ 350 no total — sendo R$ 100 antecipados pelo Pix pra garantir seu horário (esse valor abate do total) e R$ 250 no dia.',
  'A consulta com o nosso especialista é R$ 350 no total: R$ 100 antecipados (que já abatem do valor) + R$ 250 no dia.',
];
const FRASE_DA_SUZANNE = /R\$\s?350 no dia,? ou R\$\s?250/;

// ── 1. as listas ────────────────────────────────────────────────────────────────────────────

test('lista PRÓPRIA: Boa Vista não entra na lista da Suzanne; as duas se unem só em `unidadeTemATravaDoValor`; não existe boa-vista-resgate', () => {
  assert.deepEqual([...UNIDADES_COM_REGRA_DE_PRECO_PROPRIA], [BOA_VISTA]);
  assert.ok(!UNIDADES_DA_REGRA_DE_PRECO.includes(BOA_VISTA), 'a lista da Suzanne não ganhou Boa Vista');
  assert.ok(!UNIDADES_DA_REGRA_DE_PRECO.some((s) => s.includes('boa-vista')));
  assert.equal(unidadeTemATravaDoValor(BOA_VISTA), true);
  assert.equal(unidadeTemATravaDoValor('doutor-hernia-maraba'), true);
  assert.equal(unidadeTemATravaDoValor('parauapebas-resgate'), true);
  for (const fora of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-timbo', 'boa-vista-resgate', '', null, undefined]) {
    assert.equal(unidadeTemATravaDoValor(fora), false, String(fora));
  }
});

test('o estado da chave: Boa Vista nasce DESLIGADA (sem linha e sem .env); com o .env liga só ela; as outras clínicas seguem fora mesmo com «*»', () => {
  comAChave(undefined, () => assert.equal(precoDepoisDaDorEstado(BOA_VISTA, {}), 'desligado'));
  assert.equal(precoDepoisDaDorEstado(BOA_VISTA, { [CHAVE]: '' }), 'desligado');
  assert.equal(precoDepoisDaDorEstado(BOA_VISTA, { [CHAVE]: BOA_VISTA }), 'ligado');
  assert.equal(precoDepoisDaDorEstado('doutor-hernia-maraba', { [CHAVE]: BOA_VISTA }), 'desligado', 'ligar Boa Vista não liga as da Suzanne');
  assert.equal(precoDepoisDaDorEstado(BOA_VISTA, { [CHAVE]: 'doutor-hernia-maraba' }), 'desligado', 'ligar as da Suzanne não liga Boa Vista');
  for (const fora of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-timbo']) {
    assert.equal(precoDepoisDaDorEstado(fora, { [CHAVE]: '*' }), 'desligado', fora);
  }
});

test('o catálogo da tela: a automação existe em Boa Vista e nas da Suzanne, e só nelas', () => {
  const a = automacaoPorId('preco-depois-da-dor');
  assert.ok(a);
  assert.deepEqual(verificarCatalogo(), [], 'o catálogo segue válido');
  assert.ok(a.soNasUnidades?.includes(BOA_VISTA));
  assert.ok(a.soNasUnidades?.includes('doutor-hernia-maraba'));
  assert.ok(!a.soNasUnidades?.includes('doutor-hernia-salto'));
  assert.equal(a.quandoVazio, 'desligado');
});

// ── 2. «a resposta já tem o valor?» ─────────────────────────────────────────────────────────────

test('as fontes de Boa Vista dão o valor inteiro (350) e a frase de Boa Vista; as partes sozinhas não valem como «o valor da consulta»', () => {
  const u = unidadeBoaVista();
  assert.deepEqual(valoresDaConsulta(u), [350]);
  assert.equal(fraseDoValorDaConsulta(u), 'R$ 350 no total: R$ 100 antecipado no Pix (garante o horário) + R$ 250 no dia');
  assert.doesNotMatch(fraseDoValorDaConsulta(u) ?? '', FRASE_DA_SUZANNE);
});

test('respostaTemOValor reconhece as 3 frases reais da Sofia de Boa Vista (o preço não sai duplicado) e não confunde a taxa sozinha com o valor', () => {
  const valores = valoresDaConsulta(unidadeBoaVista());
  for (const f of FRASES_DE_BOA_VISTA) assert.equal(respostaTemOValor(f, valores), true, f);
  // com a pergunta e os horários em volta também
  assert.equal(respostaTemOValor(`Entendi, sinto muito por essa dor. ${FRASES_DE_BOA_VISTA[0]} Tenho quinta, 09/01, às 9h ou às 14h. Qual fica melhor?`, valores), true);
  // «R$ 100 para garantir» ou «R$ 250 no dia» sozinhos não são o valor da consulta: a trava ainda cobra o total
  assert.equal(respostaTemOValor('Pra garantir o horário a taxa é R$ 100 por Pix.', valores), false);
  assert.equal(respostaTemOValor('No dia ficam R$ 250.', valores), false);
  // sem valor nenhum
  assert.equal(respostaTemOValor('Me conta onde dói e há quanto tempo?', valores), false);
});

// ── 3. a decisão e o texto que sai ──────────────────────────────────────────────────────────────

test('avaliarValorDaConsulta em Boa Vista: contou a dor sem o valor → dispara; a resposta com a frase de Boa Vista não dispara (nada duplicado); 1ª pergunta sem dor segura', () => {
  const valores = valoresDaConsulta(unidadeBoaVista());
  const falas = [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar, dói muito para andar'), IA('Sinto muito! Há quanto tempo?'), P('Quanto é a consulta?')];
  const semValor = avaliarValorDaConsulta({ falas, resposta: 'Há quanto tempo você sente isso?', valores });
  assert.equal(semValor.dispara, true);
  assert.equal(semValor.motivo, 'contou-a-dor');
  for (const f of FRASES_DE_BOA_VISTA) {
    const v = avaliarValorDaConsulta({ falas, resposta: `${f} Qual horário fica melhor?`, valores });
    assert.equal(v.dispara, false, f);
    assert.equal(v.semTrava, 'ja-tem-valor');
  }
  // a Sofia já disse o valor antes: a pergunta de agora é outra
  const jaDito = avaliarValorDaConsulta({ falas: [...falas.slice(0, 4), IA(FRASES_DE_BOA_VISTA[0]!), P('E no Pix?')], resposta: 'Sim, no Pix.', valores });
  assert.equal(jaDito.dispara, false);
  // 1ª pergunta do valor, sem dor: a dor primeiro (não dispara)
  const deCara = avaliarValorDaConsulta({ falas: [P('Oi, qual o valor da consulta?')], resposta: 'Me conta onde dói?', valores });
  assert.equal(deCara.dispara, false);
  assert.equal(deCara.semTrava, 'de-cara');
  // insistiu no valor sem contar a dor: o valor sai
  const insistiu = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta?'), IA('Me conta onde dói?'), P('só quero saber o valor')], resposta: 'Claro! Onde dói?', valores });
  assert.equal(insistiu.dispara, true);
});

test('a resposta que só diz a taxa («R$ 100 pra garantir») ainda dispara a trava: o paciente tem de ouvir o valor inteiro', () => {
  const valores = valoresDaConsulta(unidadeBoaVista());
  const falas = [P('Oi'), IA('Olá! Como posso ajudar?'), P('Tenho dor na lombar faz 2 meses'), IA('Sinto muito. Quer ver horários?'), P('qual o valor?')];
  const v = avaliarValorDaConsulta({ falas, resposta: 'Pra garantir o horário a taxa é R$ 100 no Pix. Qual horário prefere?', valores });
  assert.equal(v.dispara, true);
});

test('instrução para refazer e «valor pelo código»: a frase é a de Boa Vista, com o pedido do antecipado junto dos horários; nunca a da Suzanne', () => {
  const frase = fraseDoValorDaConsulta(unidadeBoaVista());
  const instrucao = instrucaoRefazerComOValor({ motivo: 'contou-a-dor', frase, taxaObrigatoria: true });
  assert.match(instrucao, /R\$ 350 no total: R\$ 100 antecipado no Pix \(garante o horário\) \+ R\$ 250 no dia/);
  assert.doesNotMatch(instrucao, FRASE_DA_SUZANNE);
  assert.match(instrucao, /dois horários REAIS/);
  assert.match(instrucao, /valor antecipado no Pix \(a «taxa de agendamento»\), que já faz parte do total/);
  assert.match(instrucao, /NÃO ofereça pagar a consulta inteira na clínica/);
  assert.match(instrucao, /NÃO pergunte «Pix ou na clínica»/);
  assert.match(instrucao, /chave Pix agora/);
  // a pergunta final continua sendo UMA, depois do pedido do antecipado
  assert.ok(instrucao.indexOf('4. logo depois dos horários') < instrucao.indexOf('5. termine com UMA pergunta'));
  // o plano B: o código antepõe a frase de Boa Vista
  const posta = anteporOValor('Tenho quinta às 9h ou às 14h. Qual fica melhor?', frase);
  assert.equal(posta, 'A consulta com o nosso especialista é R$ 350 no total: R$ 100 antecipado no Pix (garante o horário) + R$ 250 no dia.\n\nTenho quinta às 9h ou às 14h. Qual fica melhor?');
  assert.doesNotMatch(posta, FRASE_DA_SUZANNE);
  // sem a taxa (as 9 da Suzanne) a instrução é a de sempre: sem o texto da taxa
  const deSempre = instrucaoRefazerComOValor({ motivo: 'contou-a-dor', frase: 'R$ 350 no dia, ou R$ 250 pagando antes no Pix' });
  assert.doesNotMatch(deSempre, /taxa de agendamento/);
  assert.match(deSempre, /4\. termine com UMA pergunta curta/);
});

test('<preco_insistido> em Boa Vista: a frase de Boa Vista e o pedido do antecipado depois do valor; sem a taxa o bloco é o de sempre', () => {
  const frase = fraseDoValorDaConsulta(unidadeBoaVista());
  const falas = [P('Quanto custa?'), IA('Onde dói?'), P('Qual o valor?')];
  const b = renderPrecoInsistido(falas, { frase, doisHorarios: true, taxaObrigatoria: true });
  assert.match(b, /R\$ 350 no total: R\$ 100 antecipado no Pix/);
  assert.match(b, /pedido do antecipado no Pix/);
  assert.match(b, /nunca ofereça pagar tudo na clínica nem escolher entre Pix e no dia/);
  assert.doesNotMatch(b, FRASE_DA_SUZANNE);
  const deSempre = renderPrecoInsistido(falas, { frase: 'R$ 350 no dia, ou R$ 250 pagando antes no Pix', doisHorarios: true });
  assert.doesNotMatch(deSempre, /pedido do antecipado/);
});

// ── 4. o prompt composto: a chave ligada não contradiz a taxa obrigatória ───────────────────────────────

const AGORA = new Date('2026-12-24T13:00:00Z');
/** o que as linhas negadas («NUNCA ofereça pagar na clínica») não contam: só a instrução POSITIVA de pagar na clínica ou no dia contradiz a taxa */
const OFERTA_QUE_CONTRADIZ_A_TAXA = /pague na cl[ií]nica|pagar na cl[ií]nica|pode pagar (?:no dia|na cl[ií]nica)|Pix ou (?:na cl[ií]nica|no dia)|(?:na cl[ií]nica|no dia) ou (?:no )?Pix|marcar (?:agora )?e pagar depois/i;
const NEGACAO = /(?:NUNCA|NÃO|n[aã]o|nunca|nem|nada de)\b/;

/** Só a parte do trecho que NÃO está dentro de uma negação (da negação até o fim da frase). */
function semOsTrechosNegados(texto: string): string {
  return texto
    .split(/(?<=[.!?;])\s+|\n/)
    .filter((frase) => !NEGACAO.test(frase))
    .join('\n');
}

test('chave LIGADA em Boa Vista: o texto que ela ACRESCENTA ao prompt não oferece pagar na clínica, nem «Pix ou no dia», nem «marcar e pagar depois», e pede o antecipado junto dos 2 horários', () => {
  const unit = unidadeBoaVista();
  const desligada = comAChave(undefined, () => composeSystemPrompt({ unit, agora: AGORA }));
  const ligada = comAChave(BOA_VISTA, () => composeSystemPrompt({ unit, agora: AGORA }));
  const antes = new Set(desligada.split('\n'));
  const acrescentado = ligada.split('\n').filter((l) => !antes.has(l)).join('\n');
  assert.notEqual(ligada, desligada);
  assert.match(ligada, /<valor_e_horario>/);
  // o que a chave pôs no prompt:
  assert.doesNotMatch(semOsTrechosNegados(acrescentado), OFERTA_QUE_CONTRADIZ_A_TAXA);
  assert.doesNotMatch(acrescentado, FRASE_DA_SUZANNE, 'a frase da Suzanne nunca entra em Boa Vista');
  assert.doesNotMatch(acrescentado, /R\$ ?350 no dia/);
  // e o bloco pede o antecipado junto dos horários, com o valor inteiro de Boa Vista
  const bloco = ligada.slice(ligada.indexOf('<valor_e_horario>'), ligada.indexOf('</valor_e_horario>'));
  assert.match(bloco, /R\$ 350 no total: R\$ 100 antecipado no Pix \(garante o horário\) \+ R\$ 250 no dia/);
  assert.match(bloco, /DOIS horários reais/);
  assert.match(bloco, /logo depois deles, em UMA frase, o pedido do antecipado/);
  assert.match(bloco, /TAXA DE RESERVA OBRIGATÓRIA/);
  assert.match(bloco, /NUNCA ofereça pagar a consulta inteira na clínica ou no dia/);
  assert.match(bloco, /Sem a chave Pix agora/);
  // a regra continua dizendo: 1ª pergunta do valor = a dor primeiro
  assert.match(bloco, /PERGUNTOU O VALOR DA CONSULTA E VOCÊ AINDA NÃO SABE O QUE ELE SENTE: acolha e faça UMA pergunta sobre a dor/);
  // o sinal obrigatório do próprio prompt da unidade segue no prompt composto
  assert.match(ligada, /SINAL OBRIGATÓRIO NESTA UNIDADE/);
});

test('a etapa «acolher» e «qualificar» e os exemplos, com a chave ligada em Boa Vista, falam do antecipado e não de pagar na clínica', () => {
  const unit = unidadeBoaVista();
  const jeito = comAChave(BOA_VISTA, () => jeitoDaConversa(unit));
  assert.equal(jeito.valorEHorario, true);
  assert.equal(jeito.taxaObrigatoria, true);
  for (const etapa of ['acolher', 'qualificar'] as const) {
    const t = textoDaEtapaNoPrompt({ etapa, comprovanteDepoisDaOferta: false } as never, 'chave-1', undefined, false, undefined, BOA_VISTA, jeito);
    assert.match(t, /taxa de reserva obrigatória/, etapa);
    assert.match(t, /nunca ofereça pagar na clínica/, etapa);
    assert.doesNotMatch(semOsTrechosNegados(t), OFERTA_QUE_CONTRADIZ_A_TAXA, etapa);
  }
  // os exemplos de «valor + 2 horários» (as duas etapas) trocam o texto por replace: se alguém reescrever o exemplo, a troca vira no-op calado. Varre várias chaves até ver os dois exemplos.
  const exemplos = Array.from({ length: 40 }, (_, i) => ['acolher', 'qualificar'].map((etapa) => textoDaEtapaNoPrompt({ etapa, comprovanteDepoisDaOferta: false } as never, `chave-${i}`, undefined, false, undefined, BOA_VISTA, jeito)).join('\n')).join('\n');
  assert.match(exemplos, /dá o valor da consulta inteiro \(o total e as duas partes/);
  assert.match(exemplos, /o antecipado no Pix garante o horário e abate do total\] Qual desses fica melhor/);
  assert.doesNotMatch(exemplos, /dá o valor da consulta que está nas regras da unidade;/, 'nenhum exemplo ficou sem a troca da taxa');
  assert.doesNotMatch(exemplos, /só com o que ela devolveu\] /, 'nenhum exemplo de horários ficou sem o pedido do antecipado');
});

test('<valor_e_horario> SEM agenda em Boa Vista (canal sem consultar_horarios): continua sem horário, mas a regra da taxa obrigatória vale; sem taxa o bloco é o de sempre', () => {
  const sem = renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, semAgenda: true, taxaObrigatoria: true }, fraseDoValorDaConsulta(unidadeBoaVista()));
  assert.match(sem, /NUNCA ofereça dia nem\s+horário/);
  assert.match(sem, /TAXA DE RESERVA OBRIGATÓRIA/);
  assert.match(sem, /NUNCA ofereça pagar a consulta inteira na clínica ou no dia/);
  assert.doesNotMatch(semOsTrechosNegados(sem), OFERTA_QUE_CONTRADIZ_A_TAXA);
  assert.doesNotMatch(renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true, semAgenda: true }), /TAXA DE RESERVA/);
});

test('chave DESLIGADA em Boa Vista: o jeito e o prompt são os de sempre (sem <valor_e_horario>, sem texto de taxa da regra); ligar a chave de outra unidade não muda Boa Vista', () => {
  const unit = unidadeBoaVista();
  const j = comAChave(undefined, () => jeitoDaConversa(unit));
  assert.deepEqual(j, CONVERSA_PADRAO);
  assert.equal('taxaObrigatoria' in j, false);
  const desligada = comAChave(undefined, () => composeSystemPrompt({ unit, agora: AGORA }));
  assert.doesNotMatch(desligada, /<valor_e_horario>/);
  assert.doesNotMatch(desligada, /TAXA DE RESERVA OBRIGATÓRIA \(regra desta unidade/);
  const ligadaNaSuzanne = comAChave('doutor-hernia-maraba,acailandia-resgate', () => composeSystemPrompt({ unit, agora: AGORA }));
  assert.equal(ligadaNaSuzanne, desligada);
});

test('as unidades da Suzanne com a chave ligada: nenhum texto de taxa entra (o prompt é o de antes); a chave ligada em «*» também não muda Salto, Caxias nem Petrópolis', () => {
  const maraba = comAChave('doutor-hernia-maraba', () => composeSystemPrompt({ unit: unidadeDaSuzanne(), agora: AGORA }));
  assert.match(maraba, /<valor_e_horario>/);
  assert.doesNotMatch(maraba, /TAXA DE RESERVA OBRIGATÓRIA \(regra desta unidade/);
  assert.doesNotMatch(maraba, /pedido do antecipado/);
  assert.equal('taxaObrigatoria' in comAChave('doutor-hernia-maraba', () => jeitoDaConversa(unidadeDaSuzanne())), false);
  for (const slug of ['doutor-hernia-salto', 'doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    const u = unidadeDaSuzanne(slug, slug === 'doutor-hernia-salto' ? {} : { spineBookingRequiresPayment: true, sourceProdutos: PRODUTOS_BOA_VISTA });
    const todas = comAChave('*', () => composeSystemPrompt({ unit: u, agora: AGORA }));
    const nenhuma = comAChave(undefined, () => composeSystemPrompt({ unit: u, agora: AGORA }));
    assert.equal(todas, nenhuma, slug);
  }
  // o bloco isolado: sem o jeito de taxa, nada dela
  assert.doesNotMatch(renderValorEHorario({ ...CONVERSA_PADRAO, valorEHorario: true }, 'R$ 350 no dia, ou R$ 250 pagando antes no Pix'), /TAXA DE RESERVA|antecipado/);
});

// ── 5. o CRM (laço de verdade, modelo de mentira): a trava refaz com a frase de Boa Vista ─────────────────

type FalaDoCrm = { role: 'user' | 'assistant'; content: string };
const DOR_E_PRECO: FalaDoCrm[] = [
  { role: 'user', content: 'Oi, bom dia' },
  { role: 'assistant', content: 'Bom dia! Como posso te ajudar?' },
  { role: 'user', content: 'Olá, tenho hérnia de disco na lombar, dói muito para andar' },
  { role: 'assistant', content: 'Sinto muito! Há quanto tempo você sente isso?' },
  { role: 'user', content: 'Quanto é a consulta?' },
];
const SEM_VALOR = 'Só me conta antes: há quanto tempo você sente essa dor?';

async function rodarNoCrm(roteiro: string[]) {
  const unit = unidadeBoaVista();
  const pedidos: BaseMessage[][] = [];
  const passos: string[] = [];
  const trava = criarTravaDoValor({
    unit,
    conversa: 5151,
    falas: DOR_E_PRECO,
    attrs: {},
    estado: 'ligado',
    agora: () => AGORA,
    registrarPasso: (p) => passos.push(p.title),
    simular: (() => undefined) as never,
  });
  assert.ok(trava, 'a trava existe com a chave ligada em Boa Vista');
  const fila = [...roteiro];
  const r = await rodarLacoDoModelo({
    historico: [],
    tools: [ferramentaDoValor(unit)] as never,
    maxVoltas: 8,
    invocar: async (h) => {
      pedidos.push([...h]);
      return new AIMessage(fila.shift() ?? 'fim do roteiro');
    },
    travaDaResposta: comporTravas(trava),
  });
  return { r, pedidos, passos };
}

test('CRM: o modelo segurou o valor em Boa Vista → refaz UMA vez com a frase de Boa Vista e o pedido do antecipado; a resposta com o valor sai sem duplicar', async () => {
  // sem horário escrito: nesta rodada o modelo de mentira não consultou a agenda, e horário sem agenda é inventado (a trava da agenda recusaria a refeita; ver a suíte da Suzanne)
  const COM_VALOR = `${FRASES_DE_BOA_VISTA[0]} Pra garantir o horário vale o antecipado no Pix. Quer que eu veja os horários pra você?`;
  const { r, pedidos, passos } = await rodarNoCrm([SEM_VALOR, COM_VALOR]);
  assert.equal(r.resposta, COM_VALOR);
  assert.equal(pedidos.length, 2);
  const instrucao = String(pedidos[1]![pedidos[1]!.length - 1]!.content);
  assert.match(instrucao, /R\$ 350 no total: R\$ 100 antecipado no Pix/);
  assert.match(instrucao, /valor antecipado no Pix \(a «taxa de agendamento»\), que já faz parte do total/);
  assert.doesNotMatch(instrucao, FRASE_DA_SUZANNE);
  assert.match(passos.at(-1)!, /refeita com o valor/);
});

test('CRM: a refeita TAMBÉM sem o valor → o código põe a frase de Boa Vista antes da resposta (uma vez só)', async () => {
  const { r, passos } = await rodarNoCrm([SEM_VALOR, 'Quer que eu veja os horários pra você?']);
  const frase = 'A consulta com o nosso especialista é R$ 350 no total: R$ 100 antecipado no Pix (garante o horário) + R$ 250 no dia.';
  assert.ok(r.resposta.startsWith(frase), r.resposta);
  assert.equal(r.resposta.split('R$ 350').length - 1, 1, 'o valor não se repete');
  assert.doesNotMatch(r.resposta, FRASE_DA_SUZANNE);
  assert.match(passos.at(-1)!, /o código pôs a frase do valor/);
});

test('CRM: o modelo JÁ disse o valor de Boa Vista (as 3 frases reais) → a trava não refaz nem antepõe nada (nada duplicado)', async () => {
  for (const f of FRASES_DE_BOA_VISTA) {
    const resposta = `${f} Qual horário fica melhor?`;
    const { r, pedidos, passos } = await rodarNoCrm([resposta]);
    assert.equal(r.resposta, resposta, f);
    assert.equal(pedidos.length, 1, f);
    assert.deepEqual(passos, [], f);
  }
});
