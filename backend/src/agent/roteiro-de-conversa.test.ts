/**
 * Chave `roteiro-conversao` (04/12/2026): a ordem e o tamanho da conversa, sem nenhum fato novo.
 * O que estes testes seguram: (1) desligada, o prompt é o de sempre, letra por letra; (2) ligada, a ÚNICA diferença é o bloco;
 * (3) o bloco não carrega valor, hora nem endereço, e os fatos do prompt (todo «R$ …») ficam idênticos; (4) Caxias e Petrópolis nunca.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPrompt, composeFlattenedPrompt, composeSystemPromptParts } from './prompt-composer.js';
import { aplicarGuardrail } from './guardrail.js';
import { guardrailDaRegua } from './follow-up.js';
import { consultaMarcadaNoTurno } from './venda-em-alerta.js';
import { semMarcadorDoRoteiro } from './sem-marcador-do-roteiro.js';
import {
  ID_ROTEIRO_CONVERSAO,
  renderRoteiroDeConversa,
  roteiroDeConversaDaUnidade,
  roteiroDeConversaLigado,
} from './roteiro-de-conversa.js';
import { blocoDaEtapa, calcularEtapa, textoDaEtapaNoPrompt, type EntradaDaEtapa, type MensagemSimples } from './etapa-da-conversa.js';
import { readFileSync } from 'node:fs';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';

const CHAVE = 'ROTEIRO_CONVERSAO_SLUGS';

function unidade(slug: string, extra: Partial<Unit> = {}): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: slug,
    category: null,
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.',
    ...extra,
  } as unknown as Unit;
}

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env[CHAVE];
  if (valor === undefined) delete process.env[CHAVE];
  else process.env[CHAVE] = valor;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env[CHAVE];
    else process.env[CHAVE] = antes;
    _esquecerOBancoParaTeste();
  }
}

const reais = (t: string): string[] => (t.match(/R\$\s?\d[\d.,]*/g) ?? []).sort();

test('desligada (o padrão): nenhum bloco, e o prompt é o mesmo de uma unidade que a chave nem conhece', () => {
  const u = unidade('doutor-hernia-taubate');
  const p = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  assert.doesNotMatch(p, /<roteiro_de_conversa>/);
  assert.equal(roteiroDeConversaLigado('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), false);
  assert.equal(roteiroDeConversaDaUnidade(u, {} as NodeJS.ProcessEnv), '');
});

test('ligada: a ÚNICA diferença no prompt é o bloco do roteiro (tirando ele, sobra o prompt de antes, byte a byte)', () => {
  const u = unidade('doutor-hernia-taubate');
  const antes = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  const depois = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  assert.match(depois, /<roteiro_de_conversa>/);
  const bloco = renderRoteiroDeConversa();
  assert.ok(depois.includes(`\n\n${bloco}`), 'o bloco entra inteiro, separado por linha em branco');
  assert.equal(depois.replace(`\n\n${bloco}`, ''), antes);
});

test('ligada: vale também no prompt achatado (Chatwoot/playground) e no prompt único escrito à mão', () => {
  const u = unidade('doutor-hernia-taubate');
  assert.match(comChave('doutor-hernia-taubate', () => composeFlattenedPrompt({ unit: u })), /<roteiro_de_conversa>/);
  const unico = unidade('doutor-hernia-taubate', { singlePromptMode: true, systemPrompt: 'PROMPT ÚNICO DA UNIDADE. Consulta R$ 350.' } as Partial<Unit>);
  const p = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: unico }));
  assert.match(p, /<roteiro_de_conversa>/);
  assert.ok(p.indexOf('PROMPT ÚNICO DA UNIDADE') < p.indexOf('<roteiro_de_conversa>'), 'depois do prompt da unidade, para valer mais');
});

test('INFORMAÇÃO INTACTA: o bloco não traz valor, hora, endereço nem link; todo «R$» do prompt é o mesmo com e sem a chave', () => {
  const bloco = renderRoteiroDeConversa();
  assert.doesNotMatch(bloco, /R\$/);
  assert.doesNotMatch(bloco, /\d{1,2}\s*[:h]\s*\d{2}/, 'nenhuma hora escrita');
  assert.doesNotMatch(bloco, /\b\d{1,2}\/\d{1,2}\b/, 'nenhuma data escrita');
  assert.doesNotMatch(bloco, /https?:|www\.|@|\bCEP\b|\bRua\b|\bAv\./i);
  assert.doesNotMatch(bloco, /\d{4,}/, 'nenhum número longo (telefone, CEP, chave)');
  // os únicos números do bloco são os passos da lista, «3 linhas» e «três mensagens»
  const numeros = (bloco.match(/\d+/g) ?? []).filter((n) => !['1', '2', '3', '4', '5', '6', '7'].includes(n));
  assert.deepEqual(numeros, []);
  for (const m of ['{valor da unidade}', '{horário 1}', '{horário 2}', '{endereço da unidade}', '{nome da IA}', '{clínica}']) assert.ok(bloco.includes(m), `marcador ${m}`);

  const u = unidade('doutor-hernia-taubate');
  const antes = comChave(undefined, () => composeSystemPrompt({ unit: u }));
  const depois = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  assert.ok(reais(antes).length > 0, 'o prompt de teste tem valores');
  assert.deepEqual(reais(depois), reais(antes), 'os valores em reais do prompt não mudam');
});

test('o bloco diz que fato (valor, sinal, convênio, endereço, profissional, regra clínica) NÃO muda e que a segurança segue inteira', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /NÃO vale sobre FATO/);
  assert.match(b, /valor da consulta \(.*?\), o sinal e a forma de pagar, o convênio, o endereço, o horário de funcionamento, o profissional, as regras clínicas e a <sinal_de_alerta>/);
  assert.match(b, /Nunca invente, arredonde, dê desconto/);
  assert.match(b, /As perguntas que a unidade EXIGE antes de marcar \(cidade, convênio, o que a lista <falta_para_agendar> pede, segurança clínica\) continuam/);
  assert.match(b, /menos que <conversa_direta>/);
  assert.match(b, /Não diga que deixou nada reservado/);
  assert.doesNotMatch(b, /diagnostic|cura\b|garant/i, 'nada de promessa clínica no roteiro');
});

test('o roteiro tem os sete passos, na ordem, e a regra «valor e horário nunca separados»', () => {
  const b = renderRoteiroDeConversa();
  const ordem = ['1. ABERTURA', '2. DOR', '3. VALOR E HORÁRIOS JUNTOS', '4. HORÁRIOS', '5. OBJEÇÕES', '6. FECHAMENTO', '7. RETOMADA'].map((s) => b.indexOf(s));
  assert.ok(ordem.every((i) => i >= 0), 'todos os passos existem');
  assert.deepEqual([...ordem].sort((a, c) => a - c), ordem, 'na ordem');
  assert.match(b, /o horário nunca vai sem o valor, e o valor só vai antes dos horários na exceção abaixo/);
  assert.match(b, /nunca "manhã ou tarde\?"/);
  assert.match(b, /o valor é a PRIMEIRA frase da resposta/);
});

test('ligada junto de <conversa_direta>: o roteiro vem ANTES (o que está por último pesa mais) e o próprio texto manda a conversa direta valer mais', () => {
  const u = unidade('doutor-hernia-timbo');
  const antes = process.env.CONDUZIR_DIRETO_SLUGS;
  process.env.CONDUZIR_DIRETO_SLUGS = 'doutor-hernia-timbo';
  try {
    const p = comChave('doutor-hernia-timbo', () => composeSystemPrompt({ unit: u }));
    assert.ok(p.includes('\n<conversa_direta>\n'), 'a conversa direta está no prompt');
    assert.ok(p.indexOf('\n<conversa_direta>\n') > p.indexOf('</roteiro_de_conversa>'), 'e vem depois do roteiro');
  } finally {
    if (antes === undefined) delete process.env.CONDUZIR_DIRETO_SLUGS;
    else process.env.CONDUZIR_DIRETO_SLUGS = antes;
  }
});

test('unidade SEM agenda integrada não recebe: o roteiro manda oferecer horário e a regra de sem-agenda manda NÃO oferecer', () => {
  const semAgenda = unidade('doutor-hernia-taubate', { spineEnabled: false } as Partial<Unit>);
  comChave('doutor-hernia-taubate', () => {
    assert.equal(roteiroDeConversaDaUnidade(semAgenda), '');
    assert.doesNotMatch(composeSystemPrompt({ unit: semAgenda }), /<roteiro_de_conversa>/);
    assert.match(roteiroDeConversaDaUnidade(unidade('doutor-hernia-taubate', { spineEnabled: true } as Partial<Unit>)), /<roteiro_de_conversa>/);
  });
});

test('as perguntas obrigatórias da unidade e a de sinal de alerta vêm ANTES do valor + horários; marcador {…} nunca vai ao paciente', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /\(cidade, convênio, o que a lista <falta_para_agendar> pede, segurança clínica\) continuam e vêm ANTES do passo 3/);
  assert.match(b, /A pergunta de sinal de alerta da unidade, quando ela existe, continua e vem antes dos horários/);
  assert.match(b, /Chave \{entre chaves\} NUNCA aparece na mensagem ao paciente \(nem com o nome dele dentro\)/);
  assert.doesNotMatch(b, /\{nome\}|\{tempo\}|\{onde\}/, 'sem marcador de dado do paciente: o modelo copiava «{Fulano}»');
  assert.match(b, /mais que o «só consulte a agenda quando ele pedir», o «não solte o valor antes da queixa» e o «não ofereça dia nem horário ainda» do <etapa_da_conversa>/, 'vence essas duas linhas, só nas etapas acolher, qualificar e oferecer');
  assert.match(b, /Chame consultar_horarios por iniciativa sua/);
  assert.match(b, /confirmação do agendamento e os modelos de mensagem fixos da unidade ficam como a unidade os escreveu/);
});

test('só a unidade ligada recebe; outra unidade e unidade que não é clínica ficam como estavam', () => {
  comChave('doutor-hernia-taubate', () => {
    assert.equal(roteiroDeConversaLigado('doutor-hernia-taubate'), true);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-araguaina'), false);
    assert.doesNotMatch(composeSystemPrompt({ unit: unidade('doutor-hernia-araguaina') }), /<roteiro_de_conversa>/);
  });
  comChave('magalhaes-advocacia', () => {
    assert.equal(roteiroDeConversaDaUnidade(unidade('magalhaes-advocacia', { category: 'juridico' } as Partial<Unit>)), '');
  });
});

test('Caxias e Petrópolis NUNCA: nem com «*», nem com linha gravada na tela', () => {
  try {
    for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
      assert.equal(roteiroDeConversaLigado(slug, { [CHAVE]: '*' } as NodeJS.ProcessEnv), false, `${slug} com *`);
      _semearParaTeste([{ slug, automacao: ID_ROTEIRO_CONVERSAO, estado: 'ligado' }]);
      assert.equal(roteiroDeConversaLigado(slug, { [CHAVE]: '*' } as NodeJS.ProcessEnv), false, `${slug} com linha gravada`);
      assert.doesNotMatch(composeSystemPrompt({ unit: unidade(slug) }), /<roteiro_de_conversa>/);
    }
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('liga pela tela (linha gravada) sem variável de ambiente, e desliga pela tela mesmo com a variável', () => {
  try {
    _semearParaTeste([{ slug: 'doutor-hernia-boa-vista', automacao: ID_ROTEIRO_CONVERSAO, estado: 'ligado' }]);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-boa-vista', {} as NodeJS.ProcessEnv), true);
    _semearParaTeste([{ slug: 'doutor-hernia-boa-vista', automacao: ID_ROTEIRO_CONVERSAO, estado: 'desligado' }]);
    assert.equal(roteiroDeConversaLigado('doutor-hernia-boa-vista', { [CHAVE]: '*' } as NodeJS.ProcessEnv), false);
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('o roteiro só vale para quem ainda não tem consulta: em agendado, pagar, paciente e pós-consulta mandam a etapa e as regras dela', () => {
  const b = renderRoteiroDeConversa();
  assert.match(b, /Vale para quem AINDA NÃO tem consulta marcada nem é paciente \(etapas acolher, qualificar e oferecer\)/);
  assert.match(b, /Em agendado, pagar, paciente e pós-consulta \(ou se ele já tem consulta marcada\), o roteiro NÃO vale/);
  assert.match(b, /Depois de agendar_consulta dar certo, nunca "a secretária vai confirmar"/);
  assert.match(b, /Se a agenda estiver pausada ou desconectada, ou se a etapa mandar a equipe conferir \(comprovante\)/);
  assert.match(b, /ÚNICA exceção: ainda falta uma pergunta exigida[\s\S]*valor[\s\S]*em UMA frase/);
  assert.match(b, /o valor sai COMPLETO \(sinal, antecipado, abatimento\)/);
  assert.match(b, /\(salvo <conversa_direta> mandar não perguntar\)/);
});

test('catálogo: nasce desligada, sem modo seco, recusa Caxias e Petrópolis e o catálogo segue sem problema', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_ROTEIRO_CONVERSAO);
  assert.ok(a);
  assert.equal(a.chave, CHAVE);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, false);
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});

// ── senior 04/12: etapa-no-estado, oferta da campanha, passo 3 ─────────────────────────────────────────────────────────
const AGORA = new Date('2026-12-03T15:00:00Z');
const Hh = (texto: string): MensagemSimples => ({ tipo: 'human', texto });
const Aa = (texto: string): MensagemSimples => ({ tipo: 'ai', texto });
const entradaEtapa = (mensagens: MensagemSimples[]): EntradaDaEtapa => ({ mensagens, consultaDeHorarios: null, agora: AGORA, agoraLocal: '2026-12-03T12:00', cartao: null, consultaMarcada: null });

test('as DUAS chaves ligadas (roteiro + etapa-no-estado): o fim do prompt não manda o contrário do roteiro', () => {
  const u = unidade('doutor-hernia-taubate');
  const acolher = calcularEtapa(entradaEtapa([Hh('oi, quero marcar')]));
  const qualificar = calcularEtapa(entradaEtapa([Hh('oi'), Aa('Oi! O que você sente?'), Hh('dor no pescoço')]));
  assert.equal(acolher.etapa, 'acolher');
  assert.equal(qualificar.etapa, 'qualificar');
  const ligado = roteiroDeConversaDaUnidade(u, { ROTEIRO_CONVERSAO_SLUGS: 'doutor-hernia-taubate' } as NodeJS.ProcessEnv) !== '';
  assert.equal(ligado, true);
  const prompt = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  for (const r of [acolher, qualificar]) {
    const fim = textoDaEtapaNoPrompt(r, 'lead-1', { situacao: 'desconhecida' }, ligado);
    const tudo = `${prompt}\n\n${fim}`;
    assert.match(tudo, /<roteiro_de_conversa>/);
    assert.match(fim, /<roteiro_de_conversa>/, 'o fim do prompt aponta para o roteiro');
    assert.doesNotMatch(fim, /Não ofereça dia nem horário ainda/);
    assert.doesNotMatch(fim, /Quando o paciente quiser marcar/);
    assert.doesNotMatch(fim, /<exemplos_desta_etapa>/, 'os exemplos de acolher/qualificar (pedir o nome, «quer que eu veja os horários?») saem');
    assert.match(fim, /consultar_horarios/, 'a regra de nunca falar de horário sem consultar a agenda fica');
  }
  // a precedência do roteiro NOMEIA o bloco da etapa
  assert.match(renderRoteiroDeConversa(), /<etapa_da_conversa>/);
});

test('roteiro desligado: o bloco da etapa e os exemplos ficam como eram (nenhuma mudança sem a chave)', () => {
  const acolher = calcularEtapa(entradaEtapa([Hh('oi, quero marcar')]));
  assert.equal(textoDaEtapaNoPrompt(acolher, 'lead-1'), textoDaEtapaNoPrompt(acolher, 'lead-1', { situacao: 'desconhecida' }, false));
  assert.match(blocoDaEtapa(acolher), /Não ofereça dia nem horário ainda/);
  assert.match(textoDaEtapaNoPrompt(acolher, 'lead-1'), /<exemplos_desta_etapa>/);
  // etapas que o roteiro não governa (agendado) não mudam nem com ele ligado
  const agendado = calcularEtapa({ ...entradaEtapa([Hh('x'), Aa('y'), Hh('z')]), consultaMarcada: { quando: '2026-12-10T10:30', estado: 'confirmada' } });
  assert.equal(agendado.etapa, 'agendado');
  assert.equal(textoDaEtapaNoPrompt(agendado, 'lead-1', { situacao: 'desconhecida' }, true), textoDaEtapaNoPrompt(agendado, 'lead-1', { situacao: 'desconhecida' }, false));
});

test('o graph passa a chave do roteiro ao texto da etapa (a fiação existe)', () => {
  const g = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(g, /textoDaEtapa = textoDaEtapaNoPrompt\(.*roteiroDeConversaDaUnidade\(unit\) !== ''(?:, perfilDeEmojiDaUnidade\(unit\))(?:, unit\.slug)?(?:, jeitoDaConversa\(unit\))?\);/);
});

test('lead de disparo com preço de campanha: o roteiro NÃO manda o preço cheio nem proíbe «valor menor»; a oferta vigente é fonte do valor', () => {
  const u = unidade('doutor-hernia-taubate');
  const oferta = { campanha: 'Resgate dez', oferta: 'Consulta de avaliação por R$ 99 até 20/12.', enviadoEm: new Date(), textoEnviado: 'Oi! Consulta por R$ 99.' };
  const p = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u, ofertaDaCampanha: oferta }));
  assert.match(p, /<oferta_da_campanha>\nELE RECEBEU/);
  assert.match(p, /R\$ 99/);
  const r = renderRoteiroDeConversa();
  assert.match(r, /<oferta_da_campanha>/, 'nomeada como fonte do valor');
  assert.doesNotMatch(r, /sem valor menor do que o da unidade/);
  assert.match(r, /se há oferta de campanha vigente e ela for da consulta, o valor é o dela/);
  assert.ok(p.includes(r), 'o roteiro está no mesmo prompt da oferta');
  // sem campanha: o prompt não ganha o bloco da oferta
  assert.doesNotMatch(comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u })), /<oferta_da_campanha>\nELE RECEBEU/);
});

test('passo 3 tem UMA regra só, com a exceção das perguntas exigidas dentro dela', () => {
  const r = renderRoteiroDeConversa();
  const passo3 = r.slice(r.indexOf('3. VALOR E HORÁRIOS JUNTOS.'), r.indexOf('4. HORÁRIOS.'));
  assert.match(passo3, /MESMA mensagem/);
  assert.match(passo3, /ÚNICA exceção/);
  assert.equal((passo3.match(/ÚNICA exceção/g) ?? []).length, 1);
  assert.doesNotMatch(passo3, /Se ele perguntou o preço, em qualquer momento/);
  // com <conversa_direta> ligada o próprio texto diz que ela dispensa as perguntas exigidas
  assert.match(r, /só a <conversa_direta> pode dispensá-las/);
});

test('oferta de TRATAMENTO/PACOTE (resgate «avaliou e não fechou») NÃO vira preço da consulta: o valor da consulta segue o da unidade', () => {
  const u = unidade('doutor-hernia-taubate');
  const tratamento = { campanha: 'Resgate avaliou e não fechou', oferta: 'Pacote de tratamento com 20% de desconto: R$ 1.800 em até 10x, só até 20/12.', enviadoEm: new Date(), textoEnviado: 'Oi! O pacote de tratamento está com 20% de desconto.' };
  const sem = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u }));
  const com = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u, ofertaDaCampanha: tratamento }));
  const r = renderRoteiroDeConversa();
  // as duas linhas do roteiro condicionam a oferta à CONSULTA e dizem que tratamento/pacote não é preço de consulta
  assert.match(r, /só se a oferta for DA CONSULTA e estiver vigente/);
  assert.match(r, /Oferta de tratamento ou pacote NÃO é preço de consulta: o valor da consulta segue o das Fontes/);
  assert.match(r, /se há oferta de campanha vigente e ela for da consulta, o valor é o dela; oferta de tratamento ou pacote não muda o valor da consulta/);
  assert.doesNotMatch(r, /se há oferta de campanha vigente, o valor é o dela/);
  // o prompt com a oferta de tratamento tem o roteiro e a oferta; o valor da consulta da unidade segue lá, igual, e nenhum R$ novo veio do roteiro
  assert.ok(com.includes(r));
  assert.match(com, /Pacote de tratamento com 20% de desconto/);
  for (const v of reais(sem)) assert.ok(reais(com).includes(v), `o valor ${v} da unidade continua no prompt`);
  assert.deepEqual(reais(r), [], 'o roteiro não traz R$');
});

test('etapa oferecer alinhada ao roteiro (valor e horários juntos), a linha «regras da unidade valem mais» não devolve o «não solte o valor», e os exemplos de oferecer saem', () => {
  const oferecer = calcularEtapa({ ...entradaEtapa([Hh('x'), { tipo: 'tool', nome: 'consultar_horarios', texto: 'Horários CONFIRMADOS com a clínica em quinta (2026-12-10): 09:00, 10:30.' }, Aa('Quinta 09:00 ou 10:30?'), Hh('e o valor?')]), consultaDeHorarios: { em: new Date(AGORA.getTime() - 3_600_000).toISOString(), horarios: ['2026-12-10 09:00', '2026-12-10 10:30'] } });
  assert.equal(oferecer.etapa, 'oferecer');
  const com = textoDaEtapaNoPrompt(oferecer, 'lead-1', { situacao: 'desconhecida' }, true);
  const sem = textoDaEtapaNoPrompt(oferecer, 'lead-1', { situacao: 'desconhecida' }, false);
  assert.match(com, /Siga o <roteiro_de_conversa>: ofereça só os horários que consultar_horarios devolveu, DUAS opções, junto do valor da consulta/);
  assert.doesNotMatch(com, /<exemplos_desta_etapa>/);
  assert.match(com, /O jeito de conduzir — a ordem, o tamanho, valor e horários juntos — é o do <roteiro_de_conversa>/);
  assert.match(sem, /Isto é apoio: as regras da unidade valem mais\./, 'desligado: a linha de sempre');
  assert.match(sem, /<exemplos_desta_etapa>/);
  // a simulação passa a chave ao bloco da etapa
  assert.match(readFileSync(new URL('../eval/simulacao/real.ts', import.meta.url), 'utf8'), /blocoDaEtapaNaSimulacao\([^\n]*roteiroDeConversaDaUnidade\(unit\) !== ''(?:, perfilDeEmojiDaUnidade\(unit\))(?:, unit\.slug)?(?:, jeitoDaConversa\(unit\))?\)/);
});

test('passo 1: quem abre perguntando «quanto custa?» ouve o valor completo e UMA pergunta; os horários vêm no passo 3, não aqui', () => {
  const r = renderRoteiroDeConversa();
  const passo1 = r.slice(r.indexOf('1. ABERTURA.'), r.indexOf('2. DOR.'));
  assert.match(passo1, /Se foi o valor \(«quanto custa\?»\), o valor da consulta é essa frase, completo como está nas Fontes, ainda SEM horários/);
  assert.match(passo1, /os horários vêm junto do valor quando o passo 3 chegar/);
});

// ── 2ª rodada do sênior: o 1º turno e os marcadores ───────────────────────────────────────────────────────────────────────

test('1º turno com o roteiro ligado: o <primeiro_turno> segue o passo 1 (sem «PRIORIDADE MÁXIMA», sem pedir o nome, sem 2-3 emojis nem 2 a 4 frases); desligado, é o de sempre', () => {
  const u = unidade('doutor-hernia-taubate');
  const bloco = (p: string) => p.slice(p.indexOf('<primeiro_turno>'), p.indexOf('</primeiro_turno>'));
  for (const montar of [
    (un: Unit) => composeSystemPrompt({ unit: un, isFirstTurn: true }),
    (un: Unit) => { const { dynamic } = composeSystemPromptParts({ unit: un, isFirstTurn: true }); return dynamic; },
  ]) {
    const ligado = bloco(comChave('doutor-hernia-taubate', () => montar(u)));
    assert.ok(ligado.length > 0, 'o bloco continua existindo (a saudação não some)');
    assert.doesNotMatch(ligado, /PRIORIDADE MÁXIMA|Pergunta natural pelo nome|como posso te chamar|2-3 emojis|2 a 4 frases/);
    assert.match(ligado, /passo 1 \(ABERTURA\) do <roteiro_de_conversa>/);
    assert.match(ligado, /NÃO peça o nome agora/);
    assert.match(ligado, /até 3 linhas, no máximo um emoji/);
    const desligado = bloco(comChave(undefined, () => montar(u)));
    assert.match(desligado, /PRIORIDADE MÁXIMA/);
    assert.match(desligado, /Pergunta natural pelo nome/);
  }
  // quem já falou com a gente antes (memória): o bloco de reencontro também se alinha
  const memoria = { facts: {}, summary: 'já conversou' } as never;
  const volta = bloco(comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u, isFirstTurn: true, leadMemory: memoria })));
  assert.doesNotMatch(volta, /2 a 4 frases|2-3 emojis|pergunte de forma natural/);
});

test('marcadores do roteiro na saída: {horário 1}/{valor da unidade} nunca chegam ao paciente (nem viram o valor antecipado); {Fulano} sai e a saudação fica', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude', pixKey: 'x', pixHolder: 'y' });
  const g = (t: string) => comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, u));
  const a = g('A consulta é {valor da unidade}. Tenho {horário 1} ou {horário 2}. Qual fica melhor?');
  assert.doesNotMatch(a.text, /\{|R\$/);
  assert.ok(a.triggered.includes('lacuna:marcador_do_roteiro'));
  assert.match(a.text, /confirmar esse dado com a equipe/);
  const b = g('Oi, {Fulano}! Me conta: o que você está sentindo?');
  assert.equal(b.text, 'Oi! Me conta: o que você está sentindo?');
  assert.equal(b.rewritten, true);
  // sem a chave, nada muda aqui (a trava de lacunas de sempre continua cuidando dos colchetes)
  const c = comChave(undefined, () => aplicarGuardrail('Oi, {Fulano}! Tudo bem?', u));
  assert.ok(!c.triggered.includes('marcador_do_roteiro'));
  // mensagem normal: byte a byte
  assert.equal(g('Tenho terça às 9h ou quarta às 15h. Qual fica melhor?').text, 'Tenho terça às 9h ou quarta às 15h. Qual fica melhor?');
});

test('passo 3: a oferta de campanha só vale se for da consulta, e o valor «sozinho» é a exceção declarada, não uma contradição do passo 1', () => {
  const r = renderRoteiroDeConversa();
  const passo3 = r.slice(r.indexOf('3. VALOR E HORÁRIOS JUNTOS.'), r.indexOf('4. HORÁRIOS.'));
  assert.match(passo3, /\(ou na <oferta_da_campanha>, se vigente e se for da consulta\)/);
  assert.doesNotMatch(passo3, /o valor nunca vai sozinho/);
  assert.match(passo3, /é o caso do passo 1/);
});

// ── 3ª rodada do sênior ───────────────────────────────────────────────────────────────────────────────────────────────────

test('trava de marcador: QUALQUER {…} é pego — «{valor da consulta}», «{preço}», «{nome da clínica}» nunca viram R$ antecipado nem o titular do Pix', () => {
  const u = unidade('doutor-hernia-taubate', {
    category: 'saude',
    pixKey: 'chave-x',
    pixHolder: 'Clinica Titular LTDA',
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia, ou R$ 250 antecipado.',
  });
  const g = (t: string) => comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, u));
  for (const t of [
    'A consulta é {valor da consulta}. Tenho terça 9h ou quarta 15h. Qual fica melhor?',
    'A consulta é {preço}. Qual fica melhor?',
    'Aqui é a Sofia, da {nome da clínica}! O que você está sentindo?',
    'Fica em {endereço completo}, perto de você.',
    'Tenho {primeiro horário} ou {segundo horário}.',
  ]) {
    const r = g(t);
    assert.doesNotMatch(r.text, /\{|\}|R\$|Titular/, t);
    assert.match(r.text, /confirmar esse dado com a equipe/, t);
    assert.ok(r.triggered.includes('lacuna:marcador_do_roteiro'), t);
  }
});

test('trava de marcador: {Fulano} no começo ou no meio sai com a vírgula (nada de «, tudo bem?»)', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  const g = (t: string) => comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, u).text);
  assert.equal(g('{Fulano}, tudo bem? Me conta o que sente.'), 'Tudo bem? Me conta o que sente.');
  assert.equal(g('Oi, {Fulano}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(g('Tudo bem, {nome}, me conta o que sente.'), 'Tudo bem, me conta o que sente.');
  assert.equal(g('Olá {paciente}, tudo bem?'), 'Olá, tudo bem?');
  assert.equal(g('Certo. {Fulano}, qual fica melhor?'), 'Certo. Qual fica melhor?');
});

test('trava de marcador em turno de sinal de alerta: sai a frase do passe, não «vou confirmar esse dado»', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude', spineEnabled: true });
  const ctx = { fraseDeReserva: 'FRASE-DO-PASSE', mensagensDoPaciente: ['estou sem sentir as pernas e não consigo urinar'] };
  const r = comChave('doutor-hernia-taubate', () =>
    aplicarGuardrail('Procure o pronto-socorro mais próximo agora. A consulta é {valor da unidade}, tenho {horário 1}.', u, ctx),
  );
  assert.equal(r.text, 'FRASE-DO-PASSE');
  assert.ok(r.triggered.includes('lacuna:marcador_do_roteiro'));
});

test('trava de marcador com a consulta marcada neste turno: a confirmação não vira «vou confirmar»; saem só as frases com marcador', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  const r = comChave('doutor-hernia-taubate', () =>
    aplicarGuardrail('Marcado para terça às 9h, na Rua A, 10. O valor é {valor da unidade}. Até lá!', u, { consultaMarcada: true }),
  );
  assert.equal(r.text, 'Marcado para terça às 9h, na Rua A, 10. Até lá!');
});

test('1º turno com o roteiro: ressalva de quem já tem consulta ou já é paciente (não perguntar o que sente)', () => {
  const u = unidade('doutor-hernia-taubate');
  const p = comChave('doutor-hernia-taubate', () => composeSystemPrompt({ unit: u, isFirstTurn: true }));
  const bloco = p.slice(p.indexOf('<primeiro_turno>'), p.indexOf('</primeiro_turno>'));
  assert.match(bloco, /AINDA NÃO tem consulta marcada nem é paciente/);
  assert.match(bloco, /NÃO pergunte o que ele está sentindo/);
});

test('catálogo: a chave avisa que a pergunta da origem do lead sai do 1º turno', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_ROTEIRO_CONVERSAO)!;
  assert.match(a.pegadinha ?? '', /origem do lead/);
});

test('trava de marcador, vizinhança: só o marcador e a vírgula dele mexem; o resto da mensagem (espaços, «Dr.») fica como o modelo escreveu', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  const g = (t: string, ctx = {}) => comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, u, ctx).text);
  assert.equal(g('{Fulano} tudo bem? Me conta.'), 'Tudo bem? Me conta.');
  assert.equal(g('Olá {nome}!  Pix : ok .'), 'Olá!  Pix : ok .', 'espaços fora do marcador não são tocados');
  assert.equal(g('Oi {paciente}'), 'Oi');
  // consulta marcada: a sobra sem a HORA não é confirmação — vale a frase de «vou confirmar»
  assert.match(g('Marcado! Seu horário {horário 1} está ok. Endereço: Rua A.', { consultaMarcada: true }), /confirmar esse dado com a equipe/);
  // abreviação não parte a frase
  assert.equal(g('Marcado com o Dr. Asaph, às 10h, na Av. Brasil. O valor é {valor}.', { consultaMarcada: true }), 'Marcado com o Dr. Asaph, às 10h, na Av. Brasil.');
});

// ── 4ª rodada do sênior ───────────────────────────────────────────────────────────────────────────────────────────────────

test('confirmação logo depois de MARCAR num turno comum (sem sinal de alerta): o flag vem do resultado da ferramenta, e «{endereço da unidade}» não vira «vou confirmar»', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  // o que o grafo faz: lê as respostas das ferramentas do turno e entrega o flag ao guardrail — SEM fraseDeReserva (turno comum)
  const doTurno = ['Consulta marcada para terça-feira, 09/12 às 09:00 com o Dr. Asaph.'];
  assert.equal(consultaMarcadaNoTurno(doTurno), true, 'marcou neste turno');
  const confirmacao = 'Pronto, sua consulta ficou para terça às 9h. A gente te espera em {endereço da unidade}. Qualquer dúvida é só chamar!';
  const r = comChave('doutor-hernia-taubate', () => aplicarGuardrail(confirmacao, u, { consultaMarcada: consultaMarcadaNoTurno(doTurno) }));
  assert.equal(r.text, 'Pronto, sua consulta ficou para terça às 9h. Qualquer dúvida é só chamar!');
  assert.doesNotMatch(r.text, /confirmar esse dado/);
  // remarcou, cancelou e confirmou presença também contam; uma ferramenta que só consultou a agenda, não
  assert.equal(consultaMarcadaNoTurno(['Remarcada para quarta 10/12 às 10:00.']), true);
  assert.equal(consultaMarcadaNoTurno(['Presença confirmada para terça.']), true);
  assert.equal(consultaMarcadaNoTurno(['Horários livres: terça 9h, quarta 10h']), false);
  const semMarcar = comChave('doutor-hernia-taubate', () => aplicarGuardrail(confirmacao, u, { consultaMarcada: consultaMarcadaNoTurno(['Horários livres: terça 9h']) }));
  assert.match(semMarcar.text, /confirmar esse dado com a equipe/, 'sem marcação, o marcador continua virando «vou confirmar»');
});

test('o grafo entrega o flag da marcação em QUALQUER turno (não só o de sinal de alerta)', () => {
  const src = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(src, /consultaMarcada: consultaMarcadaNoTurno\(doTurno\),/);
  assert.doesNotMatch(src, /consultaMarcada: passouPorSinal/);
});

test('régua de follow-up: degrau com marcador «{…}» é RECUSADO (nada enviado), como a lacuna da main; o de nome limpo sai', () => {
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  const g = (t: string) => comChave('doutor-hernia-taubate', () => guardrailDaRegua(t, u, null));
  const a = g('Oi! Ainda posso te ajudar. Tenho {horário 1} ou {horário 2}, qual fica melhor?');
  assert.equal(a.recusou, true);
  assert.ok(a.guard.triggered.includes('lacuna:marcador_do_roteiro'));
  const b = g('Fica em {endereço da unidade}, perto de você. Quer ver um horário?');
  assert.equal(b.recusou, true);
  // só o nome: a correção basta, o degrau sai limpo
  const c = g('Oi, {Fulano}! Ainda posso te ajudar com a dor?');
  assert.equal(c.recusou, false);
  assert.equal(c.guard.text, 'Oi! Ainda posso te ajudar com a dor?');
  // chave desligada: mesma coisa de antes
  assert.ok(!comChave(undefined, () => guardrailDaRegua('Tenho {horário 1}.', u, null)).guard.triggered.includes('lacuna:marcador_do_roteiro'));
});

test('saudação com chave dupla ou nome no começo sai limpa: «Oi {{nome}}! Tudo bem?» e «{Fulano}! Tudo bem?»', () => {
  const sem = (t: string) => semMarcadorDoRoteiro(t).texto;
  assert.equal(sem('Oi {{nome}}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(sem('Oi, {{Fulano}}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(sem('{Fulano}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(sem('{{nome}}, tudo bem?'), 'Tudo bem?');
  // fora do começo da mensagem o «Oi» não é posto (repetiria a saudação): só some o marcador e a pontuação órfã
  assert.equal(sem('Certo. {Fulano}! Qual fica melhor?'), 'Certo. Qual fica melhor?');
  assert.equal(sem('Oi!\n{Fulano}! Tudo bem?'), 'Oi!\nTudo bem?');
  assert.equal(sem('{Fulano}? Tudo bem?'), 'Tudo bem?');
  // chave dupla de dado (não de nome): continua sem texto, nunca «{ }» à mostra
  assert.equal(sem('A consulta é {{valor}}. Tudo bem?'), null);
  // pela porta de entrada, com a chave ligada
  const u = unidade('doutor-hernia-taubate', { category: 'saude' });
  const g = (t: string) => comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, u).text);
  assert.equal(g('Oi {{nome}}! Tudo bem?'), 'Oi! Tudo bem?');
  assert.equal(g('{Fulano}! Tudo bem?'), 'Oi! Tudo bem?');
});

test('consulta marcada: a sobra tem de manter a HORA da frase que saiu — «A clínica abre às 8h» não confirma a consulta das 9h', () => {
  const sem = (t: string) => semMarcadorDoRoteiro(t, { consultaMarcada: true }).texto;
  assert.equal(sem('Sua consulta é {dia} às 9h. A clínica abre às 8h.'), null, 'a hora marcada (9h) foi embora com a frase do marcador');
  assert.equal(sem('Marcado para terça às 9h, na Rua A, 10. O valor é {valor da unidade}. Até lá!'), 'Marcado para terça às 9h, na Rua A, 10. Até lá!');
  assert.equal(sem('Sua consulta é {dia} às 9h. Chegue 10 minutos antes, às 8:50, e traga seus exames. Até lá!'), null, '8:50 não é 9h');
  assert.equal(sem('Marcado para terça às 9h. Fica na {endereço da unidade}. Até lá!'), 'Marcado para terça às 9h. Até lá!', 'a hora fica na frase que sobrou');
  assert.equal(sem('Marcado às 09:00 de terça. O horário {horário 1} está confirmado. Até lá!'), 'Marcado às 09:00 de terça. Até lá!');
});
