/**
 * O bloco da ETAPA (vai no FIM do prompt, onde pesa mais) × «o nome só depois do horário» e o <valor_e_horario> (sênior, #882).
 *
 * A chave `etapa-no-estado` está ligada nas unidades da regra. Nas que NÃO têm roteiro (Açailândia, Balsas, Canaã, Imperatriz, Marabá, Parauapebas, Porto, Rio Verde) o 1º turno
 * terminava com «Etapa: acolher — Cumprimente, peça o nome…» e com exemplos «Antes de tudo, como posso te chamar?» / «Qual o seu nome?», contradizendo o «NÃO pergunte o nome» do
 * <valor_e_horario>. O «qualificar» também vinha errado: mandava perguntar «o que atrapalha», o exemplo fazia pergunta de impacto e dava o valor já na 1ª pergunta de preço.
 *
 * Mutação que estes testes têm de pegar: a etapa voltar a ler o texto da rede (peça o nome / o que atrapalha), o graph deixar de passar o jeito, ou a tabela de estados voltar a
 * trazer «disse o que sente → investigar».
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';
import { calcularEtapa, exemplosDaEtapa, proximoPassoDoJeito, textoDaEtapaNoPrompt, type EntradaDaEtapa, type MensagemSimples } from './etapa-da-conversa.js';
import { CONVERSA_PADRAO, jeitoDaConversa, type JeitoDaConversa } from './conversa-direta.js';
import { composeSystemPrompt, tabelaDeEstadosDoInicio } from './prompt-composer.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

const AGORA = new Date('2026-12-23T12:00:00Z');
const Hh = (texto: string): MensagemSimples => ({ tipo: 'human', texto });
const Aa = (texto: string): MensagemSimples => ({ tipo: 'ai', texto });
const entrada = (mensagens: MensagemSimples[]): EntradaDaEtapa => ({ mensagens, consultaDeHorarios: null, agora: AGORA, agoraLocal: '2026-12-23T09:00', cartao: null, consultaMarcada: null });
const ACOLHER = calcularEtapa(entrada([Hh('oi, quero marcar uma consulta')]));
const QUALIFICAR = calcularEtapa(entrada([Hh('oi'), Aa('Oi! Me conta o que você sente?'), Hh('quanto custa a consulta?')]));

const COM_AGENDA: JeitoDaConversa = { ...CONVERSA_PADRAO, valorEHorario: true };
const SEM_AGENDA: JeitoDaConversa = { ...CONVERSA_PADRAO, valorEHorario: true, semAgenda: true };
const SO_O_NOME: JeitoDaConversa = { ...CONVERSA_PADRAO, nomeNaHoraDeMarcar: true };

/** pede o nome? (a frase PROIBINDO — «NÃO peça o nome agora» — não conta) */
const PEDE_O_NOME = /(?<!NÃO )peça o nome|como posso te chamar|qual o seu nome|qual seu nome/i;
const PEDE_IMPACTO = /o que atrapalha|atrapalha o seu dia|para dormir ou trabalhar|sono|trabalho/i;

const texto = (r: ReturnType<typeof calcularEtapa>, jeito?: JeitoDaConversa | null) => textoDaEtapaNoPrompt(r, 'lead-1', { situacao: 'desconhecida' }, false, undefined, undefined, jeito);

test('acolher com <valor_e_horario> e agenda: o bloco e os exemplos NÃO pedem o nome (o nome vem depois do horário)', () => {
  const t = texto(ACOLHER, COM_AGENDA);
  assert.match(t, /Etapa: acolher — Cumprimente\. Se ele ainda não disse o que sente \(o texto automático de um anúncio não conta\), faça UMA pergunta sobre isso e NÃO escreva dia nem hora; só se ele já contou a dor \(mesmo na 1ª mensagem\), siga o <valor_e_horario>: o valor da consulta e DOIS horários, que só podem vir de consultar_horarios \(chame antes de escrever qualquer dia ou hora\)\. NÃO peça o nome agora: o nome completo vem depois que ele escolher o horário\./);
  // sem a dor dita (ex.: o texto automático do anúncio da Meta) nada de dia nem hora: a simulação `simular` reprovou «ofereceu 01:00 sem consultar_horarios» quando o bloco só liberava os horários
  assert.match(t, /NÃO escreva dia nem hora/);
  assert.doesNotMatch(t, /assistente virtual/, 'o <primeiro_turno> proíbe se anunciar como virtual sem ser perguntada');
  assert.doesNotMatch(t, PEDE_O_NOME);
  assert.match(t, /<exemplos_desta_etapa>/, 'os exemplos continuam, só que sem o nome');
  for (const chave of ['a', 'b', 'c', 'd', 'e', 'f']) assert.doesNotMatch(exemplosDaEtapa('acolher', chave, null, false, undefined, COM_AGENDA), PEDE_O_NOME, chave);
});

test('acolher com a chave do nome (`nome-na-hora-de-marcar`): o mesmo — a etapa não pede o nome; e sem agenda o nome vem «na hora de marcar» (não há horário a escolher)', () => {
  const t = texto(ACOLHER, SO_O_NOME);
  assert.doesNotMatch(t, PEDE_O_NOME);
  assert.match(t, /Cumprimente e entenda o motivo do contato com UMA pergunta sobre o que ele sente\. NÃO peça o nome agora: o nome completo vem depois que ele escolher o horário\. Não ofereça dia nem horário ainda\./);
  const semAgenda = texto(ACOLHER, { ...CONVERSA_PADRAO, nomeNaHoraDeMarcar: true, semAgenda: true });
  assert.match(semAgenda, /NÃO peça o nome agora: ele é pedido só na hora de marcar\./);
  assert.doesNotMatch(semAgenda, /escolher o horário/);
});

test('acolher com <valor_e_horario>: o exemplo da 1ª mensagem que já traz a dor e o preço entra no pool (valor + 2 horários, sem pedir o nome)', () => {
  const todos = Array.from({ length: 12 }, (_, i) => exemplosDaEtapa('acolher', `k${i}`, null, false, undefined, COM_AGENDA)).join('\n');
  assert.match(todos, /Paciente: tenho hérnia lombar e dói pra andar, quanto custa a consulta\?\nSofia: \[acolhe em UMA frase/);
  assert.doesNotMatch(todos, PEDE_O_NOME);
  // sem agenda não há horário para oferecer: o pool é o sem exemplo de horário
  const semAgenda = Array.from({ length: 12 }, (_, i) => exemplosDaEtapa('acolher', `k${i}`, null, false, undefined, { ...CONVERSA_PADRAO, valorEHorario: true, nomeNaHoraDeMarcar: true, semAgenda: true })).join('\n');
  assert.doesNotMatch(semAgenda, /consultar_horarios/);
});

test('acolher SEM agenda (gêmeas -resgate) e sem as regras: o texto de sempre, palavra por palavra (a equipe marca, o nome segue)', () => {
  const de_sempre = textoDaEtapaNoPrompt(ACOLHER, 'lead-1', { situacao: 'desconhecida' });
  assert.match(de_sempre, /Cumprimente, peça o nome e entenda o motivo do contato\./);
  assert.match(de_sempre, /Antes de tudo, como posso te chamar\?|Qual o seu nome\?|como posso te chamar/);
  for (const j of [undefined, null, CONVERSA_PADRAO, SEM_AGENDA, { ...CONVERSA_PADRAO, conduzirDireto: true, valorEHorario: true }]) assert.equal(texto(ACOLHER, j), de_sempre);
  assert.equal(proximoPassoDoJeito('acolher', SEM_AGENDA), undefined);
});

test('qualificar com <valor_e_horario>: UMA pergunta da dor; contou → valor + 2 horários (sem agenda: só o valor); sem «o que atrapalha» e sem exemplo de impacto', () => {
  const t = texto(QUALIFICAR, COM_AGENDA);
  assert.match(t, /Se você ainda não sabe o que ele sente, faça UMA pergunta \(onde dói e há quanto tempo; não pergunte o que atrapalha\)\. Se ele já contou a dor \(agora ou antes\), responda na MESMA mensagem com o valor da consulta e DOIS horários/);
  assert.doesNotMatch(t.replace('não pergunte o que atrapalha', ''), PEDE_IMPACTO);
  // a 1ª pergunta do preço, com a dor ainda desconhecida, leva UMA pergunta da dor e NÃO o valor
  assert.match(t, /Paciente: quanto custa a consulta\?\nSofia: \[só porque ele ainda NÃO contou o que sente\] Já te passo o valor 😊 Só me conta antes: onde está doendo e há quanto tempo\?/);
  assert.doesNotMatch(t, /Esse é o valor da avaliação|Se quiser, já vejo um horário/);
  const sem = texto(QUALIFICAR, SEM_AGENDA);
  assert.match(sem, /valor da consulta, sem oferecer dia nem horário e sem pergunta de impacto/);
  assert.doesNotMatch(sem, /DOIS horários|consultar_horarios e oferece/);
  assert.doesNotMatch(sem.replace('não pergunte o que atrapalha', ''), PEDE_IMPACTO);
});

test('qualificar com <valor_e_horario>: as EXCEÇÕES (2ª pergunta, «só quero o valor») e a pergunta de UM sinal de alerta ficam no bloco do fim do prompt', () => {
  const t = texto(QUALIFICAR, COM_AGENDA);
  assert.match(t, /Exceções \(<valor_e_horario>\): na 2ª pergunta do preço, ou se ele disser que só quer o valor ou que não quer contar, o valor vai na 1ª frase \(siga <preco_insistido>\)/);
  assert.match(t, /pergunta de UM sinal vem antes do valor, menos na 2ª pergunta do preço ou no «só quero o valor» \(aí o valor vai primeiro\)/);
  assert.doesNotMatch(texto(QUALIFICAR, { ...COM_AGENDA, semPerguntaDeAlerta: true }), /pergunta de UM sinal/, 'a unidade sem pergunta de alerta não ouve isso');
  assert.match(texto(QUALIFICAR, SEM_AGENDA), /Exceções \(<valor_e_horario>\)/);
});

test('qualificar SEM <valor_e_horario>: o texto e os exemplos de sempre (a pergunta de impacto é legítima fora da regra)', () => {
  const de_sempre = textoDaEtapaNoPrompt(QUALIFICAR, 'lead-1', { situacao: 'desconhecida' });
  assert.match(de_sempre, /Entenda a queixa \(onde dói, há quanto tempo, o que atrapalha\)/);
  for (const j of [undefined, CONVERSA_PADRAO, SO_O_NOME, { ...CONVERSA_PADRAO, conduzirDireto: true, valorEHorario: true }]) assert.equal(texto(QUALIFICAR, j), de_sempre);
});

test('o roteiro de conversa continua mandando no bloco da etapa (nada do jeito o atropela)', () => {
  const comRoteiro = textoDaEtapaNoPrompt(ACOLHER, 'lead-1', { situacao: 'desconhecida' }, true, undefined, undefined, COM_AGENDA);
  assert.equal(comRoteiro, textoDaEtapaNoPrompt(ACOLHER, 'lead-1', { situacao: 'desconhecida' }, true));
  assert.match(comRoteiro, /Siga o <roteiro_de_conversa>/);
});

test('tabela de estados: com <valor_e_horario> e agenda a linha «disse o que sente → investigar» SAI (a dor já leva ao valor + 2 horários); só a chave do nome mantém', () => {
  const t = tabelaDeEstadosDoInicio(COM_AGENDA);
  assert.doesNotMatch(t, /investigar/);
  assert.doesNotMatch(t, /há quanto tempo/);
  assert.doesNotMatch(t, /disse o que sente/);
  assert.match(t, /chegou agora {17}→ {2}acolher e perguntar o que ele está sentindo \(o nome, só depois do horário\)/);
  assert.match(t, /contou a queixa {14}→ {2}valor da consulta \+ 2 horários reais/);
  assert.doesNotMatch(tabelaDeEstadosDoInicio({ ...COM_AGENDA, nomeNaHoraDeMarcar: true }), /investigar/);
  // só a chave do nome (sem <valor_e_horario>): como era
  assert.match(tabelaDeEstadosDoInicio(SO_O_NOME), /disse o que sente {12}→ {2}investigar: onde dói, há quanto tempo/);
  // sem agenda: o nome segue e a linha também (a equipe marca; a pergunta da dor vem antes do valor)
  assert.match(tabelaDeEstadosDoInicio(SEM_AGENDA), /disse o nome {17}→ {2}investigar: onde dói, há quanto tempo/);
  // sem agenda E com a chave do nome: a linha fica, só com o nome trocado por «o que sente» (como era antes do #880)
  assert.match(tabelaDeEstadosDoInicio({ ...SEM_AGENDA, nomeNaHoraDeMarcar: true }), /disse o que sente {12}→ {2}investigar: onde dói, há quanto tempo/);
  // o que sai com o <valor_e_horario> é SÓ o funil que ele dispensa: a tabela inteira termina nele, e a que sobra é o começo dela, sem nada depois
  const inteira = tabelaDeEstadosDoInicio(CONVERSA_PADRAO);
  assert.match(inteira, /contou o impacto[\s\S]*valor construído {13}→ {2}consultar horários e oferecer DUAS opções\n {34}concretas \(nunca "manhã ou tarde\?"\)\n$/, 'o funil é o FIM da tabela: cortar nele não perde linha nenhuma');
  const cortada = tabelaDeEstadosDoInicio(SEM_AGENDA);
  assert.equal(inteira.slice(0, inteira.indexOf('  contou o impacto')).replace('aprofundar o IMPACTO (ver abaixo)', 'valor da consulta, sem horário (ver valor_e_horario)'), cortada);
});

function unidade(slug: string): Unit {
  return {
    id: `u-${slug}`, slug, name: slug, category: 'saude', personaEmojis: [], handoffKeywords: [], collectNameEnabled: true, spineEnabled: true,
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 com sinal de R$ 50 (R$ 50 agora + R$ 200 no dia).',
  } as unknown as Unit;
}

function comValorEHorario<T>(slug: string, fn: () => T): T {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = slug;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
    else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

test('PROMPT DO 1º TURNO de Marabá (sistema + etapa, como o graph monta): nenhuma linha manda pedir o nome', () => {
  const slug = 'doutor-hernia-maraba';
  const u = unidade(slug);
  const linhas = comValorEHorario(slug, () => {
    const jeito = jeitoDaConversa(u);
    assert.equal(jeito.valorEHorario, true, 'a regra do valor e horário está ligada na unidade do teste');
    const tudo = `${composeSystemPrompt({ unit: u, isFirstTurn: true })}\n\n${texto(ACOLHER, jeito)}`;
    return tudo.split('\n').filter((l) => PEDE_O_NOME.test(l));
  });
  // a única que sobra é a regra de botões/menu, que cita «como posso te chamar?» como exemplo do que NÃO fazer
  assert.deepEqual(linhas.filter((l) => !/nem com mais de 3 opções/.test(l)), [], `linhas que ainda pedem o nome:\n${linhas.join('\n')}`);
});

test('fora das 17 unidades o prompt do 1º turno é o de sempre (Salto: a etapa pede o nome)', () => {
  const slug = 'doutor-hernia-salto';
  comValorEHorario('doutor-hernia-maraba', () => {
    const jeito = jeitoDaConversa(unidade(slug));
    assert.equal(jeito.valorEHorario, false);
    assert.match(texto(ACOLHER, jeito), /Cumprimente, peça o nome e entenda o motivo do contato\./);
  });
});

test('a fiação: o graph passa o jeito da unidade ao bloco da etapa, e a simulação também', () => {
  const g = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(g, /textoDaEtapa = textoDaEtapaNoPrompt\(.*perfilDeEmojiDaUnidade\(unit\)(?:, unit\.slug)?, jeitoDaConversa\(unit\)\);/);
  const real = readFileSync(new URL('../eval/simulacao/real.ts', import.meta.url), 'utf8');
  assert.match(real, /blocoDaEtapaNaSimulacao\([^\n]*perfilDeEmojiDaUnidade\(unit\)(?:, unit\.slug)?, jeitoDaConversa\(unit\)\)/);
});
