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
import { CONVERSA_PADRAO, jeitoDaConversa, nomeSoDepoisPelaRegraDoPreco, type JeitoDaConversa } from './conversa-direta.js';
import { regrasDeCondutaNoPreambulo } from '../lib/chatwoot-sofia-conduta.js';
import { blocoDaEtapaNaSimulacao } from '../eval/simulacao/etapa-na-simulacao.js';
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

test('acolher com a chave do nome SOZINHA (Caxias, Timbó…): o bloco da etapa é o de sempre, byte a byte — a troca é só das unidades com a regra do preço (decisão do sênior)', () => {
  const de_sempre = textoDaEtapaNoPrompt(ACOLHER, 'lead-1', { situacao: 'desconhecida' });
  assert.equal(texto(ACOLHER, SO_O_NOME), de_sempre);
  assert.equal(texto(QUALIFICAR, SO_O_NOME), textoDaEtapaNoPrompt(QUALIFICAR, 'lead-1', { situacao: 'desconhecida' }));
  assert.equal(proximoPassoDoJeito('acolher', SO_O_NOME), undefined);
  assert.equal(nomeSoDepoisPelaRegraDoPreco(SO_O_NOME), null);
});

test('acolher com a regra do preço SEM agenda e com a chave do nome: o nome vem «na hora de marcar» (não há horário a escolher)', () => {
  const j = { ...CONVERSA_PADRAO, valorEHorario: true, nomeNaHoraDeMarcar: true, semAgenda: true };
  assert.equal(nomeSoDepoisPelaRegraDoPreco(j), 'marcar');
  const semAgenda = texto(ACOLHER, j);
  assert.match(semAgenda, /NÃO peça o nome agora: ele é pedido só na hora de marcar\./);
  assert.doesNotMatch(semAgenda, /escolher o horário|DOIS horários/);
  assert.match(semAgenda, /o valor da consulta, sem oferecer dia nem horário/);
});

test('acolher e qualificar com a regra do preço: outra pergunta junto (convênio, endereço) é respondida PRIMEIRO — o valor + 2 horários não a atropela', () => {
  for (const [r, j] of [[ACOLHER, COM_AGENDA], [ACOLHER, { ...CONVERSA_PADRAO, valorEHorario: true, nomeNaHoraDeMarcar: true, semAgenda: true }], [QUALIFICAR, COM_AGENDA], [QUALIFICAR, SEM_AGENDA]] as const) {
    assert.match(texto(r, j), /Se ele também perguntou outra coisa \(convênio, endereço, atestado\), responda isso primeiro, na mesma mensagem\./);
  }
});

test('acolher com a regra do preço: as EXCEÇÕES («só quero o valor») e a pergunta de UM sinal vago valem também na 1ª mensagem (formigamento + preço)', () => {
  for (const j of [COM_AGENDA, { ...CONVERSA_PADRAO, valorEHorario: true, nomeNaHoraDeMarcar: true, semAgenda: true }]) {
    const t = texto(ACOLHER, j);
    assert.match(t, /Exceções \(<valor_e_horario>\): na 2ª pergunta do preço, ou se ele disser que só quer o valor ou que não quer contar, o valor vai na 1ª frase \(siga <preco_insistido>\)/);
    assert.match(t, /Fala vaga de sinal de alerta «dormência», «formigamento»|Fala vaga de sinal de alerta \(«dormência», «formigamento»\): a pergunta de UM sinal vem antes do valor, menos na 2ª pergunta do preço ou no «só quero o valor» \(aí o valor vai primeiro\)/);
    assert.doesNotMatch(texto(ACOLHER, { ...j, semPerguntaDeAlerta: true }), /pergunta de UM sinal/, 'a unidade sem pergunta de alerta não ouve isso');
  }
});

test('acolher com <valor_e_horario>: o exemplo da 1ª mensagem que já traz a dor e o preço entra no pool (valor + 2 horários, sem pedir o nome)', () => {
  const todos = Array.from({ length: 12 }, (_, i) => exemplosDaEtapa('acolher', `k${i}`, null, false, undefined, COM_AGENDA)).join('\n');
  assert.match(todos, /Paciente: tenho hérnia lombar e dói pra andar, quanto custa a consulta\?\nSofia: \[o valor ainda NÃO foi dado: acolhe em UMA frase/);
  assert.doesNotMatch(todos, PEDE_O_NOME);
  // sem agenda não há horário para oferecer: o pool é o sem exemplo de horário
  const semAgenda = Array.from({ length: 12 }, (_, i) => exemplosDaEtapa('acolher', `k${i}`, null, false, undefined, { ...CONVERSA_PADRAO, valorEHorario: true, nomeNaHoraDeMarcar: true, semAgenda: true })).join('\n');
  assert.doesNotMatch(semAgenda, /consultar_horarios/);
});

test('acolher SEM agenda (gêmeas -resgate) e sem as regras: o texto de sempre, palavra por palavra (a equipe marca, o nome segue)', () => {
  const de_sempre = textoDaEtapaNoPrompt(ACOLHER, 'lead-1', { situacao: 'desconhecida' });
  assert.match(de_sempre, /Cumprimente, peça o nome e entenda o motivo do contato\./);
  assert.match(de_sempre, /Antes de tudo, como posso te chamar\?|Qual o seu nome\?|como posso te chamar/);
  for (const j of [undefined, null, CONVERSA_PADRAO, SO_O_NOME, SEM_AGENDA, { ...CONVERSA_PADRAO, conduzirDireto: true, valorEHorario: true }]) assert.equal(texto(ACOLHER, j), de_sempre);
  assert.equal(proximoPassoDoJeito('acolher', SEM_AGENDA), undefined);
});

test('qualificar com <valor_e_horario>: UMA pergunta da dor; contou → valor + 2 horários (sem agenda: só o valor); sem «o que atrapalha» e sem exemplo de impacto', () => {
  const t = texto(QUALIFICAR, COM_AGENDA);
  assert.match(t, /Se você ainda não sabe o que ele sente, faça UMA pergunta \(onde dói e há quanto tempo; não pergunte o que atrapalha\)\. Se ele já contou a dor \(agora ou antes\) e você ainda NÃO deu o valor da consulta nesta conversa, responda na MESMA mensagem com o valor da consulta e DOIS horários/);
  assert.doesNotMatch(t.replace('não pergunte o que atrapalha', ''), PEDE_IMPACTO);
  // a 1ª pergunta do preço, com a dor ainda desconhecida, leva UMA pergunta da dor e NÃO o valor
  assert.match(t, /Paciente: quanto custa a consulta\?\nSofia: \[só porque ele ainda NÃO contou o que sente\] Claro! 😊 Pra te orientar direitinho: onde está doendo e há quanto tempo\?/);
  assert.doesNotMatch(t, /Esse é o valor da avaliação|Se quiser, já vejo um horário/);
  const sem = texto(QUALIFICAR, SEM_AGENDA);
  assert.match(sem, /valor da consulta, sem oferecer dia nem horário e sem pergunta de impacto/);
  assert.doesNotMatch(sem, /DOIS horários|consultar_horarios e oferece/);
  assert.doesNotMatch(sem.replace('não pergunte o que atrapalha', ''), PEDE_IMPACTO);
});

test('qualificar com <valor_e_horario>: o valor NÃO se repete a cada resposta (só se ainda não foi dado) e a agenda vazia não é consultada de novo a cada turno', () => {
  const com = texto(QUALIFICAR, COM_AGENDA);
  assert.match(com, /e você ainda NÃO deu o valor da consulta nesta conversa/);
  assert.match(com, /Se você já deu o valor, NÃO o repita nem consulte a agenda de novo à toa: siga com os horários que ele viu ou com a dúvida dele; se a agenda não devolveu horário, diga isso em UMA frase\./);
  const sem = texto(QUALIFICAR, SEM_AGENDA);
  assert.match(sem, /e você ainda NÃO deu o valor da consulta nesta conversa/);
  assert.match(sem, /Se você já deu o valor, NÃO o repita: responda só o que ele perguntou\./);
  // o exemplo que entrega o valor+horários diz que SÓ vale com o valor ainda não dado
  assert.match(com, /\[o valor ainda NÃO foi dado: acolhe em UMA frase/);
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

function comChaves<T>(env: Record<string, string>, fn: () => T): T {
  const antes = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    _esquecerOBancoParaTeste();
  }
}

const FORA_DA_REGRA_DO_PRECO = ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-timbo'];

test('fora da regra do preço (Salto, Tatuí, Caxias e Timbó — estas duas COM a chave `nome-na-hora-de-marcar`): o bloco da etapa e a CONDUTA do CRM são os de sempre, byte a byte', () => {
  comChaves({ PRECO_DEPOIS_DA_DOR_SLUGS: 'doutor-hernia-maraba,doutor-hernia-caxias,doutor-hernia-timbo,doutor-hernia-salto', NOME_NA_HORA_DE_MARCAR_SLUGS: 'doutor-hernia-caxias,doutor-hernia-timbo' }, () => {
    for (const slug of FORA_DA_REGRA_DO_PRECO) {
      const jeito = jeitoDaConversa(unidade(slug));
      assert.equal(jeito.valorEHorario, false, `${slug}: a regra do preço não vale (a lista fechada recusa)`);
      assert.equal(nomeSoDepoisPelaRegraDoPreco(jeito), null, slug);
      for (const r of [ACOLHER, QUALIFICAR]) assert.equal(texto(r, jeito), textoDaEtapaNoPrompt(r, 'lead-1', { situacao: 'desconhecida' }), `${slug}: bloco da etapa`);
      assert.match(texto(ACOLHER, jeito), /Cumprimente, peça o nome e entenda o motivo do contato\./, slug);
      assert.equal(regrasDeCondutaNoPreambulo({} as NodeJS.ProcessEnv, { nomeSoDepois: nomeSoDepoisPelaRegraDoPreco(jeito) }), regrasDeCondutaNoPreambulo({} as NodeJS.ProcessEnv), `${slug}: CONDUTA`);
    }
    // e a chave do nome continua valendo nelas onde já valia na main (Caxias e Timbó: a tabela e o <coleta_nome> seguem o `nome-na-hora-de-marcar`)
    assert.equal(jeitoDaConversa(unidade('doutor-hernia-caxias')).nomeNaHoraDeMarcar, true);
    assert.equal(jeitoDaConversa(unidade('doutor-hernia-salto')).nomeNaHoraDeMarcar, false);
  });
});

test('CRM — a CONDUTA (fim do prompt, «vale mais que qualquer roteiro») não manda perguntar o nome onde o nome só vem depois do horário', () => {
  const env = {} as NodeJS.ProcessEnv;
  const de_sempre = regrasDeCondutaNoPreambulo(env);
  assert.match(de_sempre, /Não sabe\? Não use nome — pergunte «como posso te chamar\?»/);
  const com = regrasDeCondutaNoPreambulo(env, { nomeSoDepois: 'horario' });
  assert.doesNotMatch(com, /(?<!NÃO )pergunte «como posso te chamar\?»/);
  assert.match(com, /Não sabe\? Não use nome e NÃO pergunte «como posso te chamar\?»: o nome completo você pede só depois que ele escolher o horário\./);
  assert.match(regrasDeCondutaNoPreambulo(env, { nomeSoDepois: 'marcar' }), /o nome completo você pede só na hora de marcar\./);
  // só a linha do nome muda: o resto da CONDUTA é o mesmo
  assert.equal(com.replace(/- NOME:[^\n]*\n/, ''), de_sempre.replace(/- NOME:[^\n]*\n/, ''));
  assert.equal(regrasDeCondutaNoPreambulo({ CHATWOOT_SOFIA_CONDUTA: '0' } as NodeJS.ProcessEnv, { nomeSoDepois: 'horario' }), '');
  // a fiação: o CRM passa a decisão da unidade (e o canal do CRM) para a CONDUTA
  const crm = readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8');
  assert.match(crm, /regrasDeCondutaNoPreambulo\(process\.env, \{ nomeSoDepois: nomeSoDepoisPelaRegraDoPreco\(jeitoDaConversa\(p\.unit, FERRAMENTAS_DO_CHATWOOT\)\) \}\)/);
});

test('o 1º turno de Marabá: sem <coleta_nome> e com «NÃO pergunte o nome» — e num canal SEM a ferramenta de horários (sem agenda) o nome volta a ser pedido (a conta usa o canal)', () => {
  const slug = 'doutor-hernia-maraba';
  const u = unidade(slug);
  comChaves({ PRECO_DEPOIS_DA_DOR_SLUGS: slug }, () => {
    const comAgenda = composeSystemPrompt({ unit: u, isFirstTurn: true });
    assert.doesNotMatch(comAgenda, /<coleta_nome>/);
    assert.match(comAgenda, /reconheça com empatia\. NÃO pergunte o nome \(só na hora de marcar\)/);
    const semHorarios = new Set(['buscar_paciente', 'cadastrar_paciente']); // o canal não tem `consultar_horarios`
    const canal = composeSystemPrompt({ unit: u, isFirstTurn: true, ferramentasDoCanal: semHorarios });
    assert.match(canal, /<coleta_nome>/, 'sem agenda o nome segue como era (a equipe marca)');
    assert.match(canal, /reconheça com empatia ANTES de pedir o nome/);
  });
});

test('a simulação (eval) repassa o jeito ao bloco da etapa: com a regra do preço o 1º turno simulado não pede o nome', () => {
  const turnos = [{ de: 'paciente' as const, texto: 'oi, quero marcar uma consulta', ferramentas: [], guardrail: [] }];
  const sem = blocoDaEtapaNaSimulacao(turnos, 0);
  assert.match(sem, /Cumprimente, peça o nome e entenda o motivo do contato\./);
  const com = blocoDaEtapaNaSimulacao(turnos, 0, [], false, undefined, undefined, COM_AGENDA);
  assert.doesNotMatch(com, PEDE_O_NOME);
  assert.match(com, /NÃO peça o nome agora/);
});

test('a fiação: o graph passa o jeito da unidade ao bloco da etapa, e a simulação também', () => {
  const g = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(g, /textoDaEtapa = textoDaEtapaNoPrompt\(.*perfilDeEmojiDaUnidade\(unit\)(?:, unit\.slug)?, jeitoDaConversa\(unit\)\);/);
  const real = readFileSync(new URL('../eval/simulacao/real.ts', import.meta.url), 'utf8');
  assert.match(real, /blocoDaEtapaNaSimulacao\([^\n]*perfilDeEmojiDaUnidade\(unit\)(?:, unit\.slug)?, jeitoDaConversa\(unit\)\)/);
});
