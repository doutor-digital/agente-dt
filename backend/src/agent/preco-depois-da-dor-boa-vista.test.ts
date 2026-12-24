/**
 * A TRAVA DO VALOR (`preco-depois-da-dor`) em BOA VISTA (decisão do João, 24/12/2026) — a unidade NÃO é das 9 da Suzanne: tem regra de preço própria.
 *
 * O momento é o mesmo (1ª pergunta do valor: a dor primeiro; contou a dor ou insistiu: o valor sai na hora, com 2 horários), o modelo de preço é outro: taxa de reserva
 * obrigatória (`spineBookingRequiresPayment`), «R$ 350 no total: R$ 100 antecipado no Pix + R$ 250 no dia», e a vaga só existe depois da taxa. Provado aqui:
 *  1. a lista é à parte (a da Suzanne segue intacta), as duas se unem só na hora de decidir; sem linha gravada Boa Vista fica desligada, as outras seguem fora;
 *  2. `respostaTemOValor` reconhece as frases que a Sofia de Boa Vista escreve (senão o preço sairia duplicado) e NÃO conta a taxa sozinha como «o valor da consulta»;
 *  3. a decisão (`avaliarValorDaConsulta`), a instrução para refazer e o «valor pelo código» usam a frase de Boa Vista, nunca a da Suzanne;
 *  4. com a chave ligada o prompt composto não ganha NENHUMA linha que contradiga a taxa obrigatória (nada de «pagar na clínica», «Pix ou no dia», «marcar e pagar depois»);
 *  5. com a chave desligada o prompt de Boa Vista é o de hoje, e a regra da Suzanne não ganha nenhum texto de taxa;
 *  6. o ESTADO REAL de Boa Vista é com `roteiro-conversao` LIGADO (graph.ts monta a etapa e o prompt com o roteiro): o roteiro não contradiz a regra do valor e o aviso da taxa chega ao prompt;
 *  7. depois do horário escolhido o passo é a TAXA (Pix + comprovante), nunca o nome «para deixar reservado»;
 *  8. a trava cobre o paciente que responde à pergunta da dor sem pedir o valor de novo (só nas unidades de regra própria; nas da Suzanne a decisão é a de sempre).
 * Dados de teste: os textos de produtos e do prompt são trechos da ficha de Boa Vista, sem chave Pix nem dado de paciente.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { automacaoPorId, UNIDADES_COM_REGRA_DE_PRECO_PROPRIA, UNIDADES_DA_REGRA_DE_PRECO, unidadeTemATravaDoValor, verificarCatalogo } from '../lib/automacoes.js';
import { criarTravaDoValor, ferramentaDoValor } from '../lib/chatwoot-trava-preco.js';
import { unidadeTemRegraDePrecoPropria } from '../lib/automacoes.js';
import { comporTravas } from '../lib/chatwoot-sofia-conduta.js';
import { rodarLacoDoModelo } from './laco-do-modelo.js';
import { CONVERSA_PADRAO, jeitoDaConversa, nomeSoDepoisPelaRegraDoPreco, PASSO_DA_TAXA_DEPOIS_DO_HORARIO, renderValorEHorario } from './conversa-direta.js';
import { anteporOValor, avaliarValorDaConsulta, instrucaoRefazerComOValor, precoDepoisDaDorEstado, respostaTemOValor } from './preco-depois-da-dor.js';
import { composeSystemPrompt, composeSystemPromptParts, fraseDoValorDaConsulta, roteiroComARegraDoValor, valoresDaConsulta } from './prompt-composer.js';
import { renderRoteiroDeConversa, roteiroDeConversaDaUnidade, TROCAS_DO_ROTEIRO_COM_A_REGRA_DO_VALOR } from './roteiro-de-conversa.js';
import { falaVagaDeSinal, renderFaltaParaAgendar } from './falta-para-agendar.js';
import { regrasDeCondutaNoPreambulo } from '../lib/chatwoot-sofia-conduta.js';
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

const CHAVE_DO_ROTEIRO = 'ROTEIRO_CONVERSAO_SLUGS';

/** A chave do valor e, se pedido, o roteiro de conversa (`roteiro-conversao`, ligado em Boa Vista em produção) pelo `.env`, devolvendo tudo como estava. */
function comAmbiente<T>(env: { valor?: string; roteiro?: string }, fn: () => T): T {
  const antes = { valor: process.env[CHAVE], roteiro: process.env[CHAVE_DO_ROTEIRO] };
  for (const [k, v] of [[CHAVE, env.valor], [CHAVE_DO_ROTEIRO, env.roteiro]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of [[CHAVE, antes.valor], [CHAVE_DO_ROTEIRO, antes.roteiro]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
const comAChave = <T,>(valor: string | undefined, fn: () => T): T => comAmbiente({ valor }, fn);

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

test('oferta de campanha em Boa Vista: «R$ 100 antecipado + R$ 250 no dia» NÃO traz as partes de volta (só o total vale); uma oferta de consulta entre as partes e o total (R$ 300) vale; sem taxa nada muda', () => {
  const bv = unidadeBoaVista();
  assert.deepEqual(valoresDaConsulta(bv, 'Consulta R$ 350: R$ 100 antecipado + R$ 250 no dia, até sexta'), [350]);
  assert.deepEqual(valoresDaConsulta(bv, 'Consulta com R$ 100 antecipados e R$ 250 no dia da consulta'), [350]);
  // uma oferta que dá o preço da consulta num número igual a uma das partes, sem dizer «antecipado» nem «no dia», é oferta de consulta e vale
  assert.deepEqual(valoresDaConsulta(bv, 'Consulta por R$ 250 até sexta'), [350, 250]);
  assert.deepEqual(valoresDaConsulta(bv, 'Consulta por R$ 300 até sexta, garantindo com R$ 100 de taxa'), [350, 300]);
  // o valor da TAXA (o antecipado das fontes) nunca é o valor da consulta, venha escrito como vier na oferta
  for (const oferta of ['R$ 100 no Pix + R$ 250 no dia', 'Consulta: R$ 100 para garantir o horário e R$ 250 no dia', 'Garanta com R$ 100 e pague o resto na clínica', 'R$ 100']) {
    assert.ok(!valoresDaConsulta(bv, oferta).includes(100), `a taxa não conta: ${oferta}`);
    assert.equal(respostaTemOValor('A taxa pra garantir o horário é R$ 100 no Pix.', valoresDaConsulta(bv, oferta)), false, oferta);
  }
  assert.deepEqual(valoresDaConsulta(bv, 'Tratamento a partir de R$ 2.000'), [350]);
  // sem taxa (as da Suzanne): o cálculo é o de sempre
  const suzanne = unidadeDaSuzanne('doutor-hernia-maraba', { sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.' });
  assert.deepEqual(valoresDaConsulta(suzanne, 'Consulta por R$ 200 até 21/12'), [350, 250, 200]);
  assert.deepEqual(valoresDaConsulta(suzanne), [350, 250]);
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

for (const roteiro of [undefined, BOA_VISTA]) {
test(`chave LIGADA em Boa Vista (roteiro ${roteiro ? 'LIGADO, o estado real' : 'desligado'}): o texto que ela ACRESCENTA ao prompt não oferece pagar na clínica, nem «Pix ou no dia», nem «marcar e pagar depois», e pede o antecipado junto dos 2 horários`, () => {
  const unit = unidadeBoaVista();
  const desligada = comAmbiente({ roteiro }, () => composeSystemPrompt({ unit, agora: AGORA }));
  const ligada = comAmbiente({ valor: BOA_VISTA, roteiro }, () => composeSystemPrompt({ unit, agora: AGORA }));
  const antes = new Set(desligada.split('\n'));
  const acrescentado = ligada.split('\n').filter((l) => !antes.has(l)).join('\n');
  assert.notEqual(ligada, desligada);
  assert.match(ligada, /<valor_e_horario>/);
  // o que a chave pôs no prompt:
  assert.doesNotMatch(semOsTrechosNegados(acrescentado), OFERTA_QUE_CONTRADIZ_A_TAXA);
  assert.doesNotMatch(acrescentado, FRASE_DA_SUZANNE, 'a frase da Suzanne nunca entra em Boa Vista');
  assert.doesNotMatch(acrescentado, /R\$ ?350 no dia/);
  // e o bloco pede o antecipado junto dos horários, com o valor inteiro de Boa Vista
  const bloco = ligada.slice(ligada.lastIndexOf('<valor_e_horario>\n(ALTA'), ligada.indexOf('</valor_e_horario>'));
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
}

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


// ── 6. O ESTADO REAL: Boa Vista tem o roteiro-conversao LIGADO ──────────────────────────────────────────────

/** Os textos do roteiro (sem a regra) que mandavam o contrário da regra do valor e da taxa. */
const ROTEIRO_ORIGINAL = {
  valorNaAbertura: 'o valor da consulta é essa frase, completo como está nas Fontes, ainda SEM horários',
  perguntasExigidasAntes: 'continuam e vêm ANTES do passo 3, uma por mensagem',
  valorNaPrimeiraFrase: 'Se ele perguntou o preço, o valor é a PRIMEIRA frase da resposta',
  nomeLogoDepoisDoHorario: 'pede só o que falta para marcar (nome completo, se ainda não tem)',
};

test('o roteiro alinhado à regra: cada troca tem o ORIGINAL no texto do roteiro (senão viraria no-op calado) e o resultado não traz mais os trechos que mandam o contrário', () => {
  const roteiro = renderRoteiroDeConversa();
  for (const [de] of TROCAS_DO_ROTEIRO_COM_A_REGRA_DO_VALOR) assert.ok(roteiro.includes(de), `o original sumiu do roteiro: ${de.slice(0, 70)}…`);
  const jeito = comAmbiente({ valor: BOA_VISTA, roteiro: BOA_VISTA }, () => jeitoDaConversa(unidadeBoaVista()));
  const alinhado = roteiroComARegraDoValor(roteiro, jeito);
  for (const trecho of Object.values(ROTEIRO_ORIGINAL)) {
    assert.ok(roteiro.includes(trecho), `o roteiro de sempre tem: ${trecho}`);
    assert.ok(!alinhado.includes(trecho), `o roteiro de Boa Vista não pode mais ter: ${trecho}`);
  }
  assert.match(alinhado, /NÃO diga o valor ainda \(regra desta unidade, <valor_e_horario>\)/);
  assert.match(alinhado, /vale menos que <conversa_direta> e que <valor_e_horario>/);
  assert.match(alinhado, /a cidade NÃO bloqueia os horários/);
  assert.match(alinhado, /Escolheu um horário: a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
  assert.doesNotMatch(alinhado, /R\$/, 'o roteiro continua sem número de dinheiro');
  // as outras unidades (sem taxa): o roteiro fica byte a byte como está
  const suzanne = comAmbiente({ valor: 'doutor-hernia-maraba', roteiro: 'doutor-hernia-maraba' }, () => jeitoDaConversa(unidadeDaSuzanne()));
  assert.equal(roteiroComARegraDoValor(roteiro, suzanne), roteiro);
  assert.equal(roteiroComARegraDoValor(roteiro, CONVERSA_PADRAO), roteiro);
  assert.equal(roteiroComARegraDoValor('', jeito), '');
});

test('Boa Vista com o roteiro LIGADO e a chave do valor LIGADA (o estado real): o prompt composto (1º turno e turnos seguintes) não manda o valor na 1ª pergunta, nem a cidade antes dos horários, nem o nome antes da taxa', () => {
  const unit = unidadeBoaVista();
  for (const isFirstTurn of [true, false]) {
    const partes = comAmbiente({ valor: BOA_VISTA, roteiro: BOA_VISTA }, () => composeSystemPromptParts({ unit, agora: AGORA, isFirstTurn, historico: [P('Qual o valor da consulta?')] }));
    const prompt = `${partes.cacheable}\n${partes.dynamic}`;
    assert.match(prompt, /<roteiro_de_conversa>/, 'o roteiro está no prompt (é o estado real)');
    assert.match(prompt, /<valor_e_horario>\n\(ALTA/);
    for (const trecho of Object.values(ROTEIRO_ORIGINAL)) assert.ok(!prompt.includes(trecho), `sobrou no prompt: ${trecho}`);
    if (isFirstTurn) {
      assert.match(prompt, /Se foi só o valor e ele ainda não contou o que sente, NÃO diga o valor ainda/);
      assert.match(prompt, /NÃO peça o nome agora: ele só vem depois do comprovante da taxa/);
      assert.doesNotMatch(prompt, /o roteiro o pede só ao fechar o horário/);
    }
    // nenhuma frase do prompt manda pedir o nome «para deixar reservado» logo depois do horário (as linhas que NEGAM não contam)
    assert.doesNotMatch(semOsTrechosNegados(prompt.split('\n').filter((l) => !/Pra deixar esse horário reservado no seu nome/.test(l)).join('\n')), /(?:pe[çc]a|pede|pergunte|me\s+passa)[^.\n]{0,60}nome[^.\n]{0,80}(?:deixar reservado|quando ele escolher)/i);
  }
});

test('o roteiro de Boa Vista com a chave DESLIGADA fica como está (só a chave do valor muda o roteiro)', () => {
  const unit = unidadeBoaVista();
  const desligada = comAmbiente({ roteiro: BOA_VISTA }, () => roteiroDeConversaDaUnidade(unit as never));
  assert.equal(desligada, renderRoteiroDeConversa());
  const composto = comAmbiente({ roteiro: BOA_VISTA }, () => composeSystemPrompt({ unit, agora: AGORA }));
  for (const trecho of Object.values(ROTEIRO_ORIGINAL)) assert.ok(composto.includes(trecho), `com a chave desligada o roteiro é o de sempre: ${trecho}`);
  assert.doesNotMatch(composto, /<valor_e_horario>\n\(ALTA/);
});

test('o bloco da etapa com o roteiro LIGADO: acolher/qualificar seguem a REGRA (dor antes do valor, valor + 2 horários + taxa, nome só depois do comprovante); «siga o roteiro» não aparece; as outras unidades com roteiro ficam como estão', () => {
  const unit = unidadeBoaVista();
  const jeito = comAmbiente({ valor: BOA_VISTA, roteiro: BOA_VISTA }, () => jeitoDaConversa(unit));
  const comRoteiro = comAmbiente({ valor: BOA_VISTA, roteiro: BOA_VISTA }, () => roteiroDeConversaDaUnidade(unit as never) !== '');
  assert.equal(comRoteiro, true);
  for (const etapa of ['acolher', 'qualificar'] as const) {
    const t = textoDaEtapaNoPrompt({ etapa, comprovanteDepoisDaOferta: false } as never, 'chave-r', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(t, /taxa de reserva obrigatória/, etapa);
    assert.match(t, /nunca ofereça pagar na clínica/, etapa);
    assert.match(t, /siga o <valor_e_horario>|responda na MESMA mensagem com o valor da consulta e DOIS horários/, etapa);
    assert.doesNotMatch(t, /Siga o <roteiro_de_conversa>/, etapa);
    assert.doesNotMatch(t, /no máximo duas perguntas de queixa; as perguntas que a unidade exige antes de marcar \(cidade/, etapa);
    assert.doesNotMatch(semOsTrechosNegados(t), OFERTA_QUE_CONTRADIZ_A_TAXA, etapa);
    assert.doesNotMatch(t, /peça o nome completo para deixar reservado/, etapa);
  }
  // «oferecer» continua no roteiro (valor + 2 opções), agora com o aviso da taxa
  const oferecer = textoDaEtapaNoPrompt({ etapa: 'oferecer', comprovanteDepoisDaOferta: false } as never, 'chave-r', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
  assert.match(oferecer, /Siga o <roteiro_de_conversa>: ofereça só os horários/);
  assert.match(oferecer, /taxa de reserva obrigatória/);
  // uma unidade da Suzanne com o roteiro ligado (Araguaína tem os dois ligados em produção): o bloco da etapa é o de sempre
  const jeitoSuzanne = comAmbiente({ valor: 'doutor-hernia-araguaina', roteiro: 'doutor-hernia-araguaina' }, () => jeitoDaConversa(unidadeDaSuzanne('doutor-hernia-araguaina')));
  for (const etapa of ['acolher', 'qualificar'] as const) {
    const t = textoDaEtapaNoPrompt({ etapa, comprovanteDepoisDaOferta: false } as never, 'chave-r', undefined, true, undefined, 'doutor-hernia-araguaina', jeitoSuzanne);
    assert.match(t, /Siga o <roteiro_de_conversa>/, etapa);
    assert.doesNotMatch(t, /taxa de reserva/, etapa);
  }
});

// ── 7. depois do horário escolhido, o passo é a TAXA; o nome vem com o comprovante ─────────────────────────

const FATOS_ATE_O_HORARIO = { queixa: 'dor lombar', cidade: 'Boa Vista' };

test('<falta_para_agendar> em Boa Vista (chave ligada): depois do horário vem a TAXA, nunca «peça o nome para deixar reservado»; nas da Suzanne o texto é o de sempre', () => {
  const jeitoBV = comAChave(BOA_VISTA, () => jeitoDaConversa(unidadeBoaVista()));
  // ainda falta escolher o horário
  const faltando = renderFaltaParaAgendar(FATOS_ATE_O_HORARIO, { ...jeitoBV });
  assert.match(faltando, /Próximo passo: consulte a agenda e ofereça DOIS horários reais; escolhido o horário, a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
  assert.match(faltando, /sem pedir nome nem telefone e sem dizer que a vaga está garantida ou reservada/);
  assert.doesNotMatch(faltando, /deixar reservado/);
  // já escolheu o horário e nome ainda não há: a lista manda a taxa, não o nome
  const escolheu = renderFaltaParaAgendar({ ...FATOS_ATE_O_HORARIO, horario_escolhido: 'quinta 9h' }, { ...jeitoBV });
  assert.match(escolheu, /Você já tem tudo para pedir a taxa: escolhido o horário, a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
  assert.match(escolheu, /Se o comprovante JÁ chegou, vale o <agendamento> \(nome, cadastro e agendar_consulta\)/);
  assert.doesNotMatch(escolheu, /deixar reservado|peça o nome completo/);
  // as unidades da Suzanne (e Caxias, com taxa e fora da regra): o texto de antes
  const jeitoSuzanne = comAChave('doutor-hernia-maraba', () => jeitoDaConversa(unidadeDaSuzanne()));
  assert.match(renderFaltaParaAgendar(FATOS_ATE_O_HORARIO, { ...jeitoSuzanne }), /quando ele escolher, peça o nome completo para deixar reservado/);
  assert.match(renderFaltaParaAgendar({ ...FATOS_ATE_O_HORARIO, horario_escolhido: 'quinta 9h' }, { ...jeitoSuzanne }), /feche o horário e peça o nome completo para deixar reservado/);
});

test('o nome só depois do comprovante da taxa em TODOS os lugares de Boa Vista: etapa, conduta do CRM, tabela de estados e sequência; as da Suzanne seguem «depois do horário»', () => {
  const jeitoBV = comAChave(BOA_VISTA, () => jeitoDaConversa(unidadeBoaVista()));
  assert.equal(nomeSoDepoisPelaRegraDoPreco(jeitoBV), 'taxa');
  const jeitoSuzanne = comAChave('doutor-hernia-maraba', () => jeitoDaConversa(unidadeDaSuzanne()));
  assert.equal(nomeSoDepoisPelaRegraDoPreco(jeitoSuzanne), 'horario');
  // a conduta do CRM (a última coisa do preâmbulo): o nome depois do comprovante, e a mensagem seguinte ao horário é a da taxa
  const env = {} as NodeJS.ProcessEnv;
  const condutaBV = regrasDeCondutaNoPreambulo(env, { nomeSoDepois: nomeSoDepoisPelaRegraDoPreco(jeitoBV) });
  assert.match(condutaBV, /o nome completo você pede só depois do comprovante da taxa de agendamento/);
  assert.doesNotMatch(condutaBV, /depois que ele escolher o horário/);
  assert.match(regrasDeCondutaNoPreambulo(env, { nomeSoDepois: 'horario' }), /depois que ele escolher o horário/);
  // a etapa acolher (sem roteiro): o nome só com o comprovante
  const etapa = textoDaEtapaNoPrompt({ etapa: 'acolher', comprovanteDepoisDaOferta: false } as never, 'c', undefined, false, undefined, BOA_VISTA, jeitoBV);
  assert.match(etapa, /o nome completo só vem depois do comprovante da taxa/);
  assert.doesNotMatch(etapa, /o nome completo vem depois que ele escolher o horário/);
  // o bloco do valor, a tabela de estados e a sequência que converte
  const prompt = comAmbiente({ valor: BOA_VISTA }, () => composeSystemPrompt({ unit: unidadeBoaVista(), agora: AGORA }));
  assert.match(prompt, /O nome completo você NÃO pede antes da taxa: escolhido o horário, a PRÓXIMA mensagem é só sobre a taxa/);
  assert.match(prompt, /\(o nome, só depois do comprovante da taxa\)/);
  assert.match(prompt, /escolhido o horário, a mensagem seguinte é só sobre a taxa \(Pix e comprovante\); o nome completo só DEPOIS do comprovante/);
  assert.doesNotMatch(prompt, /o nome completo só DEPOIS que ele escolher o horário/);
  const dasSuzanne = comAmbiente({ valor: 'doutor-hernia-maraba' }, () => composeSystemPrompt({ unit: unidadeDaSuzanne(), agora: AGORA }));
  assert.match(dasSuzanne, /o nome completo só DEPOIS que ele escolher o horário/);
  assert.match(dasSuzanne, /\(o nome, só depois do horário\)/);
  assert.ok(PASSO_DA_TAXA_DEPOIS_DO_HORARIO.includes('só sobre a taxa de agendamento'));
});

// ── 8. a trava cobre quem responde à pergunta da dor sem pedir o valor de novo (só Boa Vista) ─────────────

const VALORES_BV = valoresDaConsulta(unidadeBoaVista());
const SEM_VALOR_DA_SOFIA = 'Entendi, obrigada por contar. Quer que eu veja os horários?';
/** o caso do simulador: «Qual o valor da consulta?» → a Sofia pergunta da dor → «é na lombar, faz uns 2 meses» */
const SIMULADOR = [P('Qual o valor da consulta?'), IA('Claro! Pra te orientar direitinho: onde está doendo e há quanto tempo?'), P('é na lombar, faz uns 2 meses')];

test('trava em Boa Vista: pedido do valor em aberto + o paciente responde à pergunta da dor, sem pedir o valor de novo → DISPARA («contou-a-dor»); com ou sem queixa no cartão', () => {
  for (const fatos of [undefined, { queixa: 'dor lombar' }]) {
    const v = avaliarValorDaConsulta({ falas: SIMULADOR, fatos, resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, true, JSON.stringify(fatos));
    assert.equal(v.motivo, 'contou-a-dor');
    assert.equal(v.dorVia, 'conversa');
  }
  // outras respostas à pergunta da dor, no formato do paciente real (a última só dá o tempo, parte da resposta a «onde dói e há quanto tempo?»)
  for (const resposta of ['dói na lombar e desce pra perna', 'minha lombar dói faz 2 anos', 'tenho hérnia de disco na cervical', 'na coluna, faz 3 meses', 'faz uns 2 meses']) {
    const v = avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA('Antes me conta: onde dói e há quanto tempo?'), P(resposta)], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, true, resposta);
  }
  // com o valor já na resposta do modelo: nada a refazer (nada duplicado)
  for (const f of FRASES_DE_BOA_VISTA) {
    const v = avaliarValorDaConsulta({ falas: SIMULADOR, resposta: `${f} Tenho quinta às 9h ou às 14h; pra garantir vale o antecipado no Pix.`, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, false, f);
    assert.equal(v.semTrava, 'ja-tem-valor');
  }
});

test('trava em Boa Vista, casos NEGATIVOS: pedido já respondido com R$ 350, sem pedido de valor antes, despedida, resposta que não conta a dor, pergunta, tratamento, 1ª pergunta sem dor', () => {
  const avaliar = (falas: Fala[], resposta = SEM_VALOR_DA_SOFIA) => avaliarValorDaConsulta({ falas, resposta, valores: VALORES_BV, valorAoContarADor: true });
  // o valor já foi dito antes (qualquer das 3 frases): a pergunta de agora é outra
  const jaDito = avaliar([P('Qual o valor da consulta?'), IA(FRASES_DE_BOA_VISTA[0]!), IA('Onde dói?'), P('na lombar, faz 2 meses')]);
  assert.equal(jaDito.dispara, false);
  assert.equal(jaDito.semTrava, 'sem-pedido', 'o pedido não está mais em aberto: a Sofia já respondeu com o valor');
  // o paciente nunca pediu o valor: contar a dor sozinho não dispara nada
  const semPedido = avaliar([P('Oi, bom dia'), IA('Bom dia! Onde dói e há quanto tempo?'), P('é na lombar, faz uns 2 meses')]);
  assert.equal(semPedido.dispara, false);
  assert.equal(semPedido.semTrava, 'sem-pedido');
  // despedida
  for (const despedida of ['obrigado, vou pensar e te aviso', 'tá bom, valeu, depois eu volto']) {
    assert.equal(avaliar([P('Qual o valor da consulta?'), IA('Onde dói e há quanto tempo?'), P(despedida)]).dispara, false, despedida);
  }
  // a resposta não conta a dor (outro assunto) ou é pergunta
  assert.equal(avaliar([P('Qual o valor da consulta?'), IA('Onde dói e há quanto tempo?'), P('vocês atendem aos sábados?')]).dispara, false);
  assert.equal(avaliar([P('Qual o valor da consulta?'), IA('Onde dói e há quanto tempo?'), P('vocês tratam lombar?')]).dispara, false);
  // a Sofia NÃO acabou de perguntar da dor: nem a menção solta nem o relato forçam o valor (conversa de convênio, de endereço…)
  assert.equal(avaliar([P('Qual o valor da consulta?'), IA('Vou te explicar como funciona.'), P('lombar')]).dispara, false);
  assert.equal(avaliar([P('Qual o valor da consulta?'), IA('Atendemos só particular, sem convênio.'), P('minha lombar dói muito')]).dispara, false);
  // o pedido em aberto era do TRATAMENTO/sessões: não é a trava do valor da consulta
  const tratamento = avaliar([P('Quanto custa o tratamento?'), IA('O valor do tratamento é definido na consulta. Onde dói?'), P('tenho dor na lombar faz 2 meses')]);
  assert.equal(tratamento.dispara, false);
  // 1ª pergunta do valor, ainda sem dor (a dor primeiro): continua segurando
  assert.equal(avaliar([P('Qual o valor da consulta?')]).dispara, false);
});

test('trava: nas unidades da Suzanne (e sem a opção) a decisão do simulador continua IDÊNTICA à de sempre: não dispara; só liga a opção em Boa Vista', () => {
  const v = avaliarValorDaConsulta({ falas: SIMULADOR, resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV });
  assert.deepEqual(v, { dispara: false, semTrava: 'sem-pedido' });
  assert.deepEqual(avaliarValorDaConsulta({ falas: SIMULADOR, fatos: { queixa: 'dor lombar' }, resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: false }), { dispara: false, semTrava: 'sem-pedido' });
  // a opção só liga pela lista própria
  assert.equal(unidadeTemRegraDePrecoPropria(BOA_VISTA), true);
  for (const slug of [...UNIDADES_DA_REGRA_DE_PRECO, 'doutor-hernia-salto', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', null, undefined]) assert.equal(unidadeTemRegraDePrecoPropria(slug), false, String(slug));
  // e as conversas que já disparavam na Suzanne seguem disparando do mesmo jeito, com ou sem a opção
  const dorEPreco = [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Olá, tenho hérnia de disco na lombar, dói muito para andar'), IA('Sinto muito! Há quanto tempo você sente isso?'), P('Quanto é a consulta?')];
  const a = avaliarValorDaConsulta({ falas: dorEPreco, resposta: SEM_VALOR, valores: [350, 250] });
  const b = avaliarValorDaConsulta({ falas: dorEPreco, resposta: SEM_VALOR, valores: [350, 250], valorAoContarADor: true });
  assert.deepEqual(a, b);
  assert.equal(a.dispara, true);
});

async function rodarNoCrmCom(unit: Unit, falas: FalaDoCrm[], roteiro: string[]) {
  const pedidos: BaseMessage[][] = [];
  const trava = criarTravaDoValor({ unit, conversa: 5152, falas, attrs: {}, estado: 'ligado', agora: () => AGORA, registrarPasso: () => undefined, simular: (() => undefined) as never });
  assert.ok(trava);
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
  return { r, pedidos };
}

const FALAS_DO_SIMULADOR: FalaDoCrm[] = [
  { role: 'user', content: 'Qual o valor da consulta?' },
  { role: 'assistant', content: 'Claro! Pra te orientar direitinho: onde está doendo e há quanto tempo?' },
  { role: 'user', content: 'é na lombar, faz uns 2 meses' },
];

test('CRM, o caso do simulador em Boa Vista: a resposta sem valor é REFEITA e sai com o valor inteiro; numa unidade da Suzanne a mesma conversa NÃO é refeita', async () => {
  const COM_VALOR = `Entendi, dois meses com dor na lombar cansa mesmo. ${FRASES_DE_BOA_VISTA[2]} Pra garantir o horário vale o antecipado no Pix. Quer que eu veja os horários pra você?`;
  const bv = await rodarNoCrmCom(unidadeBoaVista(), FALAS_DO_SIMULADOR, [SEM_VALOR_DA_SOFIA, COM_VALOR]);
  assert.equal(bv.pedidos.length, 2, 'o modelo foi chamado de novo, com a instrução');
  assert.equal(bv.r.resposta, COM_VALOR);
  const instrucao = String(bv.pedidos[1]![bv.pedidos[1]!.length - 1]!.content);
  assert.match(instrucao, /R\$ 350 no total: R\$ 100 antecipado no Pix/);
  assert.match(instrucao, /valor antecipado no Pix \(a «taxa de agendamento»\)/);
  // a mesma conversa numa unidade da Suzanne: a trava segue como sempre (não age: o paciente só respondeu a dor)
  const suzanne = await rodarNoCrmCom(unidadeDaSuzanne('doutor-hernia-parauapebas'), FALAS_DO_SIMULADOR, [SEM_VALOR_DA_SOFIA]);
  assert.equal(suzanne.pedidos.length, 1);
  assert.equal(suzanne.r.resposta, SEM_VALOR_DA_SOFIA);
  // despedida em Boa Vista: nada refeito
  const despedida = await rodarNoCrmCom(unidadeBoaVista(), [FALAS_DO_SIMULADOR[0]!, FALAS_DO_SIMULADOR[1]!, { role: 'user', content: 'obrigado, vou pensar' }], ['Claro, fico à disposição!']);
  assert.equal(despedida.pedidos.length, 1);
});


// ── etapas inteiras com a chave ligada: o passo depois do horário é a TAXA (também em «confirmar» e «oferecer») ───────────────────

const ETAPAS = ['acolher', 'qualificar', 'oferecer', 'confirmar', 'pagar', 'agendado', 'paciente', 'pos_consulta'] as const;

test('TODAS as etapas de Boa Vista (chave ligada, com e sem o roteiro): nenhuma manda pedir o nome ou a forma de pagamento antes do comprovante, oferecer pagar na clínica, nem marcar com «vou pagar na clínica»', () => {
  const unit = unidadeBoaVista();
  for (const roteiro of [BOA_VISTA, undefined]) {
    const jeito = comAmbiente({ valor: BOA_VISTA, roteiro }, () => jeitoDaConversa(unit));
    const comRoteiro = comAmbiente({ valor: BOA_VISTA, roteiro }, () => roteiroDeConversaDaUnidade(unit as never) !== '');
    assert.equal(comRoteiro, !!roteiro);
    for (const etapa of ETAPAS) {
      for (let i = 0; i < 6; i++) {
        const t = textoDaEtapaNoPrompt({ etapa, comprovanteDepoisDaOferta: false } as never, `chave-e${i}`, undefined, comRoteiro, undefined, BOA_VISTA, jeito);
        const onde = `${etapa} (roteiro ${roteiro ? 'ligado' : 'desligado'}, exemplos ${i})`;
        assert.doesNotMatch(semOsTrechosNegados(t), OFERTA_QUE_CONTRADIZ_A_TAXA, onde);
        assert.doesNotMatch(t, /vou pagar na clínica/i, onde);
        assert.doesNotMatch(t, /junte o que falta \(nome, forma de pagamento\)|nome completo e forma de pagamento/, onde);
        assert.doesNotMatch(semOsTrechosNegados(t), /(?:pe[çc]a|pede|pergunte)[^.\n]{0,40}\bnome\b/i, onde);
      }
    }
    const confirmar = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false } as never, 'chave-c', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(confirmar, /a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
    assert.match(confirmar, /NÃO chame agendar_consulta antes do comprovante/);
    assert.match(confirmar, /Pra garantir esse horário, a taxa de agendamento é/);
    const oferecer = textoDaEtapaNoPrompt({ etapa: 'oferecer', comprovanteDepoisDaOferta: false } as never, 'chave-o', undefined, comRoteiro, undefined, BOA_VISTA, jeito);
    assert.match(oferecer, /taxa de reserva obrigatória/);
  }
});

test('«confirmar» com a chave DESLIGADA em Boa Vista, e nas da Suzanne, é o texto de sempre (o princípio: desligada = a main)', () => {
  const desligada = comAmbiente({}, () => jeitoDaConversa(unidadeBoaVista()));
  const suzanne = comAmbiente({ valor: 'doutor-hernia-maraba' }, () => jeitoDaConversa(unidadeDaSuzanne()));
  for (const [jeito, slug] of [[desligada, BOA_VISTA], [suzanne, 'doutor-hernia-maraba'], [CONVERSA_PADRAO, BOA_VISTA]] as const) {
    const t = textoDaEtapaNoPrompt({ etapa: 'confirmar', comprovanteDepoisDaOferta: false } as never, 'chave-c', undefined, false, undefined, slug, jeito);
    assert.match(t, /junte o que falta \(nome, forma de pagamento\) e só então chame agendar_consulta/, slug);
    assert.doesNotMatch(t, /taxa de agendamento/, slug);
  }
});

// ── a trava não passa por cima da pergunta de segurança ──────────────────────────────────────────────────────

test('trava em Boa Vista: fala VAGA de sinal («formigamento», «dormência», «perna fraca») NÃO dispara o caminho novo (o <valor_e_horario> manda a pergunta de UM sinal antes do valor); sem a pergunta de segurança na unidade, dispara', () => {
  const avaliar = (resposta: string, segurar: boolean) =>
    avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA('Antes me conta: onde dói e há quanto tempo?'), P(resposta)], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true, segurarFalaVagaDeSinal: segurar });
  for (const vaga of ['sinto formigamento na perna', 'tenho dormência na perna esquerda', 'minha perna está fraca faz uns 2 meses', 'a perna bambeou, é na lombar faz 3 meses', 'dor na lombar com formigamento, faz 1 mês']) {
    assert.equal(avaliar(vaga, true).dispara, false, `segura: ${vaga}`);
    assert.equal(avaliar(vaga, true).semTrava, 'sem-pedido', vaga);
    assert.equal(avaliar(vaga, false).dispara, true, `unidade sem a pergunta de segurança: ${vaga}`);
  }
  // sem fala vaga o caminho novo segue disparando
  assert.equal(avaliar('é na lombar, faz uns 2 meses', true).dispara, true);
  // o reconhecedor é o da lista do <falta_para_agendar>, e a triagem dele NÃO mudou (formigamento comum e perna fraca continuam sem perguntar por turno)
  assert.equal(falaVagaDeSinal('sinto formigamento na perna'), true);
  const triagem = renderFaltaParaAgendar({ queixa: 'formigamento na perna' }, {});
  assert.doesNotMatch(triagem, /ANTES DE QUALQUER COISA/);
  assert.match(renderFaltaParaAgendar({ queixa: 'dormência na perna' }, {}), /ANTES DE QUALQUER COISA/);
});

test('CRM: o paciente responde «sinto formigamento na perna» à pergunta da dor em Boa Vista → a trava NÃO refaz com valor + horários; a unidade com `sem-pergunta-de-alerta` não segura', async () => {
  const falas: FalaDoCrm[] = [{ role: 'user', content: 'Qual o valor da consulta?' }, { role: 'assistant', content: 'Claro! Onde está doendo e há quanto tempo?' }, { role: 'user', content: 'sinto formigamento na perna faz 2 meses' }];
  const r = await rodarNoCrmCom(unidadeBoaVista(), falas, ['Entendi. Esse formigamento chega até o pé?']);
  assert.equal(r.pedidos.length, 1);
  assert.equal(r.r.resposta, 'Entendi. Esse formigamento chega até o pé?');
});

// ── os reconhecedores do caminho da resposta curta (1ª reprovação: acertados com teste de cada frase) ─────────

test('a resposta SÓ com o tempo da dor conta, com e sem acento: «faz um mês», «faz 1 mês», «há uns dois meses», «há mais ou menos um ano»', () => {
  for (const tempo of ['faz uns 2 meses', 'faz um mês', 'faz 1 mês', 'há uns dois meses', 'há mais ou menos um ano', 'ha 3 semanas', 'faz alguns meses', 'faz uns 10 dias']) {
    const v = avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA('Antes me conta: onde dói e há quanto tempo?'), P(tempo)], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, true, tempo);
  }
  for (const nao of ['faz tempo que não vou ao médico', 'vocês abrem às 8h?', 'há vagas amanhã']) {
    const v = avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA('Antes me conta: onde dói e há quanto tempo?'), P(nao)], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, false, nao);
  }
});

test('a pergunta da dor da Sofia é reconhecida nas redações reais: «o que você tá sentindo?», «O que está sentindo?», «Me fala onde sente dor», «Como é essa dor?», «Ela é mais na lombar ou no pescoço?»', () => {
  const perguntas = [
    'Claro! Pra te orientar direitinho: onde está doendo e há quanto tempo?',
    'Claro! Mas antes, o que você tá sentindo?',
    'Posso te ajudar sim. O que está sentindo?',
    'Me fala onde sente dor, por favor.',
    'Entendi. Como é essa dor?',
    'Ela é mais na lombar ou no pescoço?',
    'Me conta o que está te incomodando?',
  ];
  for (const pergunta of perguntas) {
    const v = avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA(pergunta), P('é na lombar, faz uns 2 meses')], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, true, pergunta);
  }
  // fala da Sofia que NÃO pergunta da dor: não vale
  for (const outra of ['Atendemos só particular.', 'Qual a sua cidade?', 'Quer que eu veja os horários?']) {
    const v = avaliarValorDaConsulta({ falas: [P('Quanto custa a consulta?'), IA(outra), P('é na lombar, faz uns 2 meses')], resposta: SEM_VALOR_DA_SOFIA, valores: VALORES_BV, valorAoContarADor: true });
    assert.equal(v.dispara, false, outra);
  }
});
