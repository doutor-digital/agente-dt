import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { Unit, UnitLesson } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { composeSystemPrompt, composeSystemPromptEmPartes, composeSystemPromptParts } from './prompt-composer.js';
import { avisoDeConvenioDoTurno, falaDeConvenio, regrasDeConvenioDaUnidade } from './convenio-no-turno.js';
import { FRASE_DA_EQUIPE_CONFIRMA, fichaDizQueEmite, fraseDaFichaQueEmite, regrasEnsinadasDaUnidade, regrasEnsinadasParaATrava, semGarantiaDeReembolso, semPromessaDeReembolso, travaDeReembolsoLigada, unidadeNaoOfereceReciboOuNota } from './sem-promessa-de-reembolso.js';
import { _TEXTOS_DO_BLOCO_DE_PLANO } from './atende-pelo-plano.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

const TAUBATE_PROMPT_EMITE = 'A clínica emite nota fiscal e parecer fisioterapêutico. Nunca garanta que o plano vai reembolsar.';
const REGRA_TAUBATE =
  'Convênio / plano de saúde (Taubaté): a clínica NÃO atende pelo plano (o atendimento é particular), mas quem TEM convênio ou plano de saúde paga a consulta por R$ 200. Quando o paciente perguntar se atende convênio, ou disser que tem plano, responda direto nas duas partes: não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200. Depois siga a conversa normalmente.';
const lesson = (content: string, source = 'unidade', enabled = true): UnitLesson =>
  ({ id: 'l', unitId: 'u', content, source, enabled, createdAt: new Date(), updatedAt: new Date() }) as unknown as UnitLesson;

function unidade(slug: string, over: Partial<Unit> = {}): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: slug,
    category: 'saude',
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    systemPrompt: null,
    sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado.',
    sourcePapel: null,
    sourceNegocio: null,
    ...over,
  } as unknown as Unit;
}

const CHAVE = 'SEM_PROMESSA_REEMBOLSO_SLUGS';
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
const PILOTO = 'doutor-hernia-taubate,doutor-hernia-araguaina,doutor-hernia-boa-vista,doutor-hernia-serra,doutor-hernia-olimpia,doutor-hernia-caxias,doutor-hernia-petropolis,loja-x';

// ── 1. a regra de convênio da unidade volta junto da fala ─────────────────────────────────────────────────────────────

test('fala de convênio + regra ensinada pela unidade: o bloco do turno traz a regra inteira e a ordem de responder as DUAS partes', () => {
  const { dynamic } = comChave(PILOTO, () => composeSystemPromptParts({ unit: unidade('doutor-hernia-taubate'), lessons: [lesson(REGRA_TAUBATE)], userMessage: 'Vocês atendem convênio? Eu tenho Unimed' }));
  assert.match(dynamic, /<convenio_neste_turno>/);
  assert.ok(dynamic.includes(REGRA_TAUBATE), 'a regra da unidade, palavra por palavra');
  assert.match(dynamic, /vale mais que «qualificar antes do preço», que «não emende o valor»/);
  assert.match(dynamic, /Responda NESTA mensagem TUDO o que a regra pede \(se ela traz duas partes/);
  assert.match(dynamic, /nada de recibo, nota fiscal, parecer nem reembolso, a menos que a regra OU a ficha da unidade digam que ela emite/);
});

test('sem fala de convênio, sem regra de convênio da unidade, ou regra que não é «da unidade»: nada muda no prompt', () => {
  const u = unidade('doutor-hernia-taubate');
  const sem = (o: Parameters<typeof composeSystemPromptParts>[0]) => comChave(PILOTO, () => composeSystemPromptParts(o).dynamic);
  assert.doesNotMatch(sem({ unit: u, lessons: [lesson(REGRA_TAUBATE)], userMessage: 'Dói na lombar faz 3 meses' }), /convenio_neste_turno/);
  assert.doesNotMatch(sem({ unit: u, lessons: [], userMessage: 'Vocês atendem convênio? Eu tenho Unimed' }), /convenio_neste_turno/);
  assert.doesNotMatch(sem({ unit: u, lessons: [lesson('Responda diretamente às perguntas sobre convênios e valores.', 'reflexao-auto')], userMessage: 'atende convênio?' }), /convenio_neste_turno/);
  assert.doesNotMatch(sem({ unit: u, lessons: [lesson(REGRA_TAUBATE, 'unidade', false)], userMessage: 'atende convênio?' }), /convenio_neste_turno/);
  // «plano de tratamento» não é convênio
  assert.equal(falaDeConvenio('qual o plano de tratamento?'), false);
  assert.equal(falaDeConvenio('tenho plano de saúde'), true);
  assert.equal(falaDeConvenio('meu plano de tratamento é de 10 sessões'), false);
  assert.equal(falaDeConvenio('qual o plano de ação?'), false);
  assert.equal(avisoDeConvenioDoTurno('oi', [lesson(REGRA_TAUBATE)]), '');
  assert.deepEqual(regrasDeConvenioDaUnidade([lesson('PREÇO, sempre nesta forma: R$ 200 no total.'), lesson(REGRA_TAUBATE)]), [REGRA_TAUBATE]);
});

// O sandbox (rodarTesteDaSofia) e o fallback do grafo montam o prompt por OUTRO caminho (composeSystemPrompt/EmPartes), não por composeSystemPromptParts:
// na 1ª rodada de 04/12 o aviso só existia no segundo e o sandbox nunca o recebeu.
test('o aviso do turno também chega pelo caminho do sandbox (composeSystemPrompt e EmPartes), e só então', () => {
  const u = unidade('doutor-hernia-taubate');
  const com = { unit: u, lessons: [lesson(REGRA_TAUBATE)], userMessage: 'Vocês atendem convênio? Eu tenho Unimed' };
  const inteiro = comChave(PILOTO, () => composeSystemPrompt(com));
  assert.match(inteiro, /<convenio_neste_turno>/);
  assert.ok(inteiro.includes(REGRA_TAUBATE));
  const partes = comChave(PILOTO, () => composeSystemPromptEmPartes(com));
  assert.doesNotMatch(partes.estavel, /convenio_neste_turno/, 'fica FORA do prefixo cacheado');
  assert.match(partes.resto, /<convenio_neste_turno>/);
  assert.doesNotMatch(comChave(PILOTO, () => composeSystemPrompt({ ...com, userMessage: 'Dói na lombar faz 3 meses' })), /convenio_neste_turno/);
  assert.doesNotMatch(comChave(PILOTO, () => composeSystemPrompt({ ...com, lessons: [] })), /convenio_neste_turno/);
});

// ── 2. o bloco «ATENDE PELO PLANO?» da rede ────────────────────────────────────────────────────────────────────────────

test('bloco da rede (chave LIGADA): a regra da unidade vence o «não emende o valor», e o exemplo não ensina mais a prometer recibo/reembolso', () => {
  const { cacheable } = comChave(PILOTO, () => composeSystemPromptParts({ unit: unidade('doutor-hernia-araguaina'), userMessage: 'oi' }));
  const bloco = cacheable.slice(cacheable.indexOf('"ATENDE PELO PLANO?"'), cacheable.indexOf('DEPOIS DE CONTORNAR, SEMPRE FECHE O "QUANDO".'));
  assert.ok(bloco.length > 500, 'o bloco existe no prompt');
  assert.match(bloco, /A REGRA DA UNIDADE SOBRE PLANO VENCE ESTE ROTEIRO/);
  assert.match(bloco, /AS DUAS PARTES na MESMA mensagem/);
  assert.match(bloco, /Resposta só com\s+"é particular" e um "onde dói\?" NÃO cumpre a regra da unidade/);
  assert.doesNotMatch(bloco, /A gente emite recibo pra você pedir reembolso ao seu\s+plano/, 'a frase-modelo que o modelo copiava saiu');
  assert.doesNotMatch(bloco, /o recibo para pedir reembolso ao plano, se as suas fontes disserem que a\s+unidade emite/);
  assert.match(bloco, /RECIBO, NOTA FISCAL, PARECER E REEMBOLSO: dependem do que as suas fontes dizem/);
  assert.match(bloco, /Se dizem, com todas as letras, que a unidade emite[\s\S]*JÁ perguntou disso[\s\S]*NA MESMA MENSAGEM da pergunta do plano[\s\S]*exatamente o que elas dizem/);
  assert.match(bloco, /você NÃO menciona recibo, nota fiscal, parecer nem\s+reembolso/);
  assert.match(bloco, /Nunca garanta que o plano vai reembolsar/);
});

// ── 3. a trava de saída no guardrail ───────────────────────────────────────────────────────────────────────────────────

const guarda = (t: string, u: Unit, falas: string[] = ['Vocês atendem convênio? Eu tenho Unimed']) => comChave(PILOTO, () => aplicarGuardrail(t, u, { mensagensDoPaciente: falas }));

// Taubaté DEPOIS do SQL do João (04/12): a clínica EMITE nota fiscal e parecer e nunca garante que o plano reembolsa.
const TAUBATE_PROMPT = 'Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200 e a clínica emite nota fiscal e parecer fisioterapêutico, que o paciente pode apresentar ao plano para pedir reembolso, conforme as regras do convênio. Nunca garanta que o plano vai reembolsar.';
const TAUBATE_FONTES = 'Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico, documentos que você pode apresentar ao plano para solicitar reembolso. Consulta: R$ 350 no dia ou R$ 250 antecipado.';
const SERRA_FONTES = 'Não estamos vinculados a nenhum plano de saúde. Mas podemos fornecer nota fiscal para você verificar a possibilidade de reembolso com o seu plano, caso ele ofereça essa opção. Não prometa nem garanta reembolso.';

test('quem emite (Taubaté pós-SQL, Serra): «Não garanta reembolso» NÃO quer dizer «não emite»; a frase da nota fiscal e do parecer FICA', () => {
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: TAUBATE_PROMPT, sourceProdutos: TAUBATE_FONTES }), false);
  assert.equal(unidadeNaoOfereceReciboOuNota({ sourceProdutos: SERRA_FONTES }), false);
  assert.equal(fichaDizQueEmite({ systemPrompt: TAUBATE_PROMPT }), true);
  const taubate = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT, sourceProdutos: TAUBATE_FONTES });
  const comNota = 'Aqui o atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico pra você apresentar ao plano e pedir reembolso, conforme as regras do convênio.\n\nMe conta: onde dói?';
  assert.equal(guarda(comNota, taubate).text, comNota);
  assert.ok(!guarda(comNota, taubate).triggered.some((x) => x.startsWith('sem_')));
  const serra = unidade('doutor-hernia-serra', { sourceProdutos: SERRA_FONTES });
  const fraseSerra = 'Não estamos vinculados a nenhum plano de saúde. Mas podemos fornecer nota fiscal para você verificar a possibilidade de reembolso com o seu plano, caso ele ofereça essa opção.';
  assert.equal(guarda(fraseSerra, serra).text, fraseSerra);
});

test('GARANTIA de reembolso sai em toda unidade da chave (inclusive as que emitem), e o R$ da oração fica; Caxias e Petrópolis nunca', () => {
  const taubate = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT, sourceProdutos: TAUBATE_FONTES });
  assert.equal(guarda('O plano vai reembolsar você depois.', taubate).text, FRASE_DA_EQUIPE_CONFIRMA);
  assert.equal(
    guarda('A consulta sai por R$ 200 e o plano vai reembolsar você depois.\n\nMe conta: onde dói?', taubate).text,
    'A consulta sai por R$ 200.\n\nMe conta: onde dói?',
  );
  assert.equal(guarda('Seu plano reembolsa a consulta, fica tranquilo. A consulta sai por R$ 200.', taubate).text, 'A consulta sai por R$ 200.');
  assert.equal(guarda('Com a Unimed, você consegue o reembolso garantido.', taubate).text, FRASE_DA_EQUIPE_CONFIRMA);
  // dizer que NÃO garante, que depende, ou que pode: fica
  for (const ok of ['Não garanto reembolso: quem decide é o seu plano.', 'O reembolso depende das regras do seu plano.', 'Seu plano pode reembolsar, dependendo do contrato.', 'Nunca garanta que o plano vai reembolsar.']) {
    assert.equal(guarda(ok, taubate).text, ok, ok);
  }
  const olimpia = unidade('doutor-hernia-olimpia', { sourceProdutos: 'Consulta R$ 250. A clínica FORNECE RECIBO para o paciente pedir reembolso ao plano dele, e emite NOTA FISCAL.' });
  assert.equal(guarda('O plano vai reembolsar você depois.', olimpia).text, FRASE_DA_EQUIPE_CONFIRMA);
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    assert.equal(guarda('O plano vai reembolsar você depois.', unidade(slug, { systemPrompt: 'Atendimento particular.' })).text, 'O plano vai reembolsar você depois.', slug);
  }
});

test('a trava só age com a chave ligada na unidade (piloto): desligada, a resposta sai como veio', () => {
  const araguaina = unidade('doutor-hernia-araguaina', { systemPrompt: 'Atendimento particular, sem convênio.' });
  const t = 'Aqui é particular, sem convênio — mas a gente emite recibo pra você pedir reembolso ao seu plano.\n\nMe conta: onde dói?';
  assert.equal(comChave(undefined, () => aplicarGuardrail(t, araguaina, { mensagensDoPaciente: ['atende convênio?'] }).text), t);
  assert.equal(comChave('doutor-hernia-taubate', () => aplicarGuardrail(t, araguaina, { mensagensDoPaciente: ['atende convênio?'] }).text), t, 'outra unidade da lista não liga esta');
  assert.match(guarda(t, araguaina).text, /^Aqui é particular, sem convênio\.\n\nMe conta: onde dói\?$/);
  assert.equal(travaDeReembolsoLigada('doutor-hernia-caxias', { SEM_PROMESSA_REEMBOLSO_SLUGS: '*' } as NodeJS.ProcessEnv), false);
});

test('unidade cuja ficha PROÍBE o documento (ou não diz nada) não promete: a oração sai e o R$ fica, sem toco (Caso…/Com a Unimed.)', () => {
  const proibe = unidade('doutor-hernia-araguaina', { systemPrompt: 'Não prometa recibo, nota fiscal nem parecer para reembolso do plano.', sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.' });
  const casos: Array<[string, string]> = [
    ['A consulta sai por R$ 200 e a gente emite recibo pra você pedir reembolso ao seu plano.', 'A consulta sai por R$ 200.'],
    ['Pra quem tem convênio a consulta sai por R$ 200, e a gente emite recibo, caso o plano ofereça essa opção.', 'Pra quem tem convênio a consulta sai por R$ 200.'],
    ['A consulta sai por R$ 200, com recibo pra você pedir reembolso com a Unimed.', 'A consulta sai por R$ 200.'],
    ['Aqui é particular. Emitimos recibo, caso ele ofereça essa opção.', 'Aqui é particular.'],
    ['A consulta sai por R$ 200 e a clínica emite nota fiscal e parecer fisioterapêutico, que você pode apresentar ao plano para pedir reembolso, conforme as regras do convênio.', 'A consulta sai por R$ 200.'],
  ];
  for (const [de, para] of casos) assert.equal(guarda(de, proibe).text, para, de);
  // nunca sobra um toco
  for (const [de] of casos) assert.doesNotMatch(guarda(de, proibe).text, /^(?:Caso|Com a|Se)\b/);
});

test('guardrail: unidade que não é clínica fica como estava; resposta normal sai byte a byte igual', () => {
  const t = 'A clínica emite NOTA FISCAL da consulta; o reembolso depende do seu plano e a gente emite recibo.';
  assert.equal(guarda(t, unidade('loja-x', { category: 'varejo', systemPrompt: 'Loja.' })).text, t);
  const normal = 'A consulta é R$ 250 antecipado ou R$ 350 no dia. Tenho terça às 9h ou quarta às 15h. Qual fica melhor?';
  const u = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT });
  assert.equal(guarda(normal, u).text, normal);
  assert.ok(!guarda(normal, u).triggered.some((x) => x.startsWith('sem_')));
});

// ── 4. o detector de fala de convênio ─────────────────────────────────────────────────────────────────────────────────

test('«plano» que não é de saúde (pagamento, parcelamento, mensal, anual) e a cidade Porto Seguro não são convênio', () => {
  for (const f of ['vocês têm plano de pagamento?', 'dá pra parcelar? tem plano de parcelamento?', 'tem desconto no plano anual?', 'qual o plano mensal?', 'moro em Porto Seguro, na Bahia', 'meu plano de tratamento é de 10 sessões']) {
    assert.equal(falaDeConvenio(f), false, f);
  }
  for (const f of ['tenho plano de saúde', 'aceita Unimed?', 'atende convênio?', 'tenho o Porto Seguro Saúde']) assert.equal(falaDeConvenio(f), true, f);
});

test('o aviso do turno: ficha que emite + paciente perguntou de reembolso → cita a frase da ficha (nota fiscal E parecer) e nunca garante; sem a pergunta, só se ele perguntar; ficha muda → proíbe', () => {
  const fala = 'Tenho Unimed. Vocês dão nota pra eu pedir reembolso no meu plano?';
  const frase = fraseDaFichaQueEmite({ systemPrompt: TAUBATE_PROMPT });
  assert.match(frase ?? '', /a clínica emite nota fiscal e parecer fisioterapêutico, que o paciente pode apresentar ao plano para pedir reembolso, conforme as regras do convênio\. Nunca garanta que o plano vai reembolsar\./);
  const a = avisoDeConvenioDoTurno(fala, [lesson(REGRA_TAUBATE)], frase);
  assert.ok(a.includes(`a ficha da unidade diz: «${frase}»`));
  assert.match(a, /sem mandar «confirmar com a equipe»/);
  assert.match(a, /NUNCA garanta que o plano vai reembolsar/);
  assert.doesNotMatch(a, /nada de recibo, nota fiscal, parecer nem reembolso/);
  assert.match(a, /DEPOIS faça o que a própria regra da unidade mandar/);
  assert.match(a, /se ela não mandar nada, termine com UMA pergunta sobre a dor/);
  const semPergunta = avisoDeConvenioDoTurno('Vocês atendem convênio? Eu tenho Unimed', [lesson(REGRA_TAUBATE)], frase);
  assert.doesNotMatch(semPergunta, /a ficha da unidade diz: «/);
  assert.match(semPergunta, /só se ele perguntar/);
  const b = avisoDeConvenioDoTurno(fala, [lesson(REGRA_TAUBATE)], null);
  assert.match(b, /a menos que a regra OU a ficha da unidade digam que ela emite/);
  // a ficha que PROÍBE (ou que não diz nada) não gera frase
  assert.equal(fraseDaFichaQueEmite({ systemPrompt: 'Não prometa recibo, nota fiscal nem parecer.' }), null);
  assert.equal(fraseDaFichaQueEmite({ systemPrompt: 'Atendimento particular.' }), null);
});

test('catálogo: a trava nasce desligada, recusa Caxias e Petrópolis e o catálogo segue sem problema', () => {
  const a = AUTOMACOES.find((x) => x.id === 'sem-promessa-reembolso');
  assert.ok(a);
  assert.equal(a.chave, 'SEM_PROMESSA_REEMBOLSO_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});

// ── 5. achados do code-review da 2ª rodada ────────────────────────────────────────────────────────────────────────────────

test('garantia: reembolso do SINAL/Pix/cancelamento e «ela cobre/cobrar» não são garantia do plano e ficam; só entra quando a frase fala de plano ou o paciente falou de convênio', () => {
  const taubate = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT, sourceProdutos: TAUBATE_FONTES });
  for (const ok of [
    'Se precisar cancelar com 24h você recebe o reembolso integral do sinal.',
    'O reembolso do sinal está garantido se você avisar com 24h.',
    'Ela cobre toda a parte de diagnóstico e a consulta é R$ 350.',
    'Ela vai cobrar R$ 200 pela avaliação.',
  ]) assert.equal(guarda(ok, taubate, ['posso cancelar e pedir o sinal de volta?']).text, ok, ok);
  // sem plano na frase e sem o paciente falar de convênio: não mexe
  assert.equal(guarda('Você consegue o reembolso do valor.', taubate, ['quanto custa?']).text, 'Você consegue o reembolso do valor.');
  // com o paciente falando de convênio: a garantia solta sai
  assert.equal(guarda('Você consegue o reembolso garantido.', taubate, ['tenho Unimed, reembolsa?']).text, FRASE_DA_EQUIPE_CONFIRMA);
});

test('a ficha: «Não dá recibo» (acento), proibição noutra oração e «nunca/jamais»', () => {
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: 'Não dá recibo nem nota fiscal.' }), true);
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: 'Nunca prometa recibo ao paciente.' }), true);
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: 'Evite prometer nota fiscal.' }), true);
  // a proibição de OUTRA coisa, na mesma frase, não proíbe o recibo
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: 'Não prometa cura, diagnóstico nem resultado; emitimos recibo e nota fiscal normalmente.' }), false);
  assert.equal(unidadeNaoOfereceReciboOuNota({ systemPrompt: 'A clínica não faz cirurgia nem pede exame; emite recibo.' }), false);
  assert.ok(fraseDaFichaQueEmite({ systemPrompt: 'Não prometa cura, diagnóstico nem resultado; emitimos recibo e nota fiscal normalmente.' }));
});

test('«plano de 10 sessões», «valor do plano», «plano de 3x» não são convênio; a regra da unidade chega ao aviso com as travas de sinal de alerta/pronto-socorro da rede', () => {
  for (const f of ['Qual o valor do plano de 10 sessões?', 'quanto é o valor do plano?', 'tem plano de 12x?', 'plano de 6 meses']) assert.equal(falaDeConvenio(f), false, f);
  assert.equal(falaDeConvenio('tenho plano de saúde, atende?'), true);
  const a = avisoDeConvenioDoTurno('atende convênio?', [lesson('Convênio: consulta R$ 200. Se tiver dor forte, mande ir ao pronto-socorro.')]);
  assert.match(a, /\[REGRA DA REDE: não sugira pronto-socorro/, 'a linha da unidade chega travada, como em <aprendizados>');
});

// ── 4. chave DESLIGADA: o prompt é o da main (menos a frase-modelo do recibo) ─────────────────────────────────────────────

const UNIDADES_DO_TESTE = ['doutor-hernia-araguaina', 'doutor-hernia-taubate', 'doutor-hernia-boa-vista', 'doutor-hernia-serra', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'outra-clinica'];
const FALAS = ['Quanto custa a consulta?', 'Vocês atendem convênio? Eu tenho Unimed', 'Tenho Unimed. Vocês dão nota fiscal pra eu pedir reembolso?'];

test('chave desligada (ou unidade fora dela): sem <convenio_neste_turno> e com o parágrafo da main, nos dois caminhos de montagem, em todas as unidades', () => {
  for (const slug of UNIDADES_DO_TESTE) {
    for (const falaDoPaciente of FALAS) {
      const entrada = { unit: unidade(slug), lessons: [lesson(REGRA_TAUBATE)], userMessage: falaDoPaciente };
      const sandbox = comChave(undefined, () => composeSystemPrompt(entrada));
      const partes = comChave(undefined, () => composeSystemPromptParts(entrada));
      const grafo = `${partes.cacheable}\n${partes.dynamic}`;
      for (const [caminho, prompt] of [['composeSystemPrompt', sandbox], ['composeSystemPromptParts', grafo]] as const) {
        assert.doesNotMatch(prompt, /convenio_neste_turno/, `${slug} / ${caminho}`);
        assert.ok(prompt.includes(_TEXTOS_DO_BLOCO_DE_PLANO.desligada), `${slug} / ${caminho}: parágrafo da main (menos a frase-modelo)`);
        assert.ok(!prompt.includes('A REGRA DA UNIDADE SOBRE PLANO VENCE ESTE ROTEIRO'), `${slug} / ${caminho}`);
      }
      // a chave ligada em OUTRA unidade não liga esta; Caxias e Petrópolis nunca (nem com «*»)
      const pilotoNaoSou = slug === 'doutor-hernia-araguaina' ? 'doutor-hernia-boa-vista' : 'doutor-hernia-araguaina';
      assert.equal(comChave(pilotoNaoSou, () => composeSystemPrompt(entrada)), slug === pilotoNaoSou ? comChave(pilotoNaoSou, () => composeSystemPrompt(entrada)) : sandbox, slug);
      if (slug === 'doutor-hernia-caxias' || slug === 'doutor-hernia-petropolis') {
        assert.equal(comChave('*', () => composeSystemPrompt(entrada)), sandbox, `${slug} recusada em código, mesmo com *`);
        const p = comChave('*', () => composeSystemPromptParts(entrada));
        assert.equal(`${p.cacheable}\n${p.dynamic}`, grafo, `${slug} recusada em código (caminho do grafo)`);
      }
    }
  }
});

test('o parágrafo desligado é o da main: só a frase-modelo «A gente emite recibo pra você pedir reembolso ao seu plano» saiu', () => {
  const d = _TEXTOS_DO_BLOCO_DE_PLANO.desligada;
  assert.doesNotMatch(d, /A gente emite recibo/);
  assert.doesNotMatch(d, /A frase do recibo só entra se a unidade emite/);
  assert.match(d, /NÃO emende o valor: pergunta de plano não é pergunta de preço/);
  assert.match(d, /o recibo para pedir reembolso ao plano, se as suas fontes disserem que a\s+unidade emite\. Vem DEPOIS do valor/);
  assert.match(d, /ofereça uma ligação da equipe para explicar a parte do plano e do\s+reembolso/);
  assert.doesNotMatch(d, /VENCE ESTE ROTEIRO/);
  assert.match(_TEXTOS_DO_BLOCO_DE_PLANO.ligada, /Se este prompt tem <roteiro_de_conversa>/);
});

// ── 5. 3ª rodada do sênior: «plano»/«seguro» soltos, R$ nunca perdido, sem toco ──────────────────────────────────────────

test('«plano» de tratamento/pagamento/mensal e «seguro» adjetivo NÃO são convênio: a frase fica byte a byte, com o valor', () => {
  for (const t of [
    'O plano de tratamento cobre 10 sessões e sai por R$ 1.500.',
    'Fique seguro: você vai pagar R$ 200 no dia.',
    'O plano mensal cobre tudo por R$ 300.',
    'No plano de pagamento você parcela em 3x de R$ 100.',
  ]) {
    for (const contexto of [true, false]) {
      assert.equal(semGarantiaDeReembolso(t, { contextoDeConvenio: contexto }).texto, t, `${contexto}: ${t}`);
      assert.equal(semPromessaDeReembolso(t, { contextoDeConvenio: contexto }).texto, t, `${contexto}: ${t}`);
    }
  }
  // «Porto Seguro» (a operadora) e «seguro saúde» continuam sendo plano
  assert.equal(semGarantiaDeReembolso('Porto Seguro vai reembolsar você, a consulta é R$ 200.', { contextoDeConvenio: true }).texto, 'A consulta é R$ 200.');
  assert.equal(semGarantiaDeReembolso('Seu seguro saúde vai reembolsar você. A consulta é R$ 200.').texto, 'A consulta é R$ 200.');
});

test('sem sobrar toco e SEM inventar preço: «Seu plano vai te reembolsar os R$ 350 depois, é só mandar a nota.» vira o encaminhamento à equipe (o R$ era do reembolso)', () => {
  const r = semGarantiaDeReembolso('Seu plano vai te reembolsar os R$ 350 depois, é só mandar a nota.', { contextoDeConvenio: true });
  assert.equal(r.texto, FRASE_DA_EQUIPE_CONFIRMA);
  assert.doesNotMatch(r.texto, /R\$|mandar a nota/);
});

test('recibo do PAGAMENTO é da clínica: «Assim que pagar, te mando o recibo do pagamento» fica inteira (mas «recibo para pedir reembolso ao plano» sai)', () => {
  for (const t of ['Assim que pagar, te mando o recibo do pagamento e a consulta fica confirmada.', 'Assim que pagar, te mando o recibo do pagamento.']) {
    assert.equal(semPromessaDeReembolso(t, { contextoDeConvenio: true }).texto, t);
  }
  assert.equal(semPromessaDeReembolso('A consulta sai por R$ 200 e a gente emite recibo pra você pedir reembolso ao plano.', { contextoDeConvenio: true }).texto, 'A consulta sai por R$ 200.');
});

test('o aviso do turno: «policlínica» e «vocês tem plano?» não são convênio; «tenho plano»/«atendem plano?» são', () => {
  assert.equal(falaDeConvenio('Vocês são uma policlínica?'), false);
  assert.equal(falaDeConvenio('vocês tem plano?'), false);
  assert.equal(falaDeConvenio('tenho plano'), true);
  assert.equal(falaDeConvenio('vocês atendem plano?'), true);
});

// ── 6. achados do /code-review high (05/12) ───────────────────────────────────────────────────────────────────────────

test('negação DENTRO da garantia («seu plano não cobre», «não vai reembolsar») e «cobre» com outro sujeito não são garantia: a frase fica', () => {
  for (const t of [
    'Infelizmente o seu plano não cobre a consulta, mas ela sai por R$ 200.',
    'O plano de saúde não reembolsa essa consulta.',
    'Com a carteirinha do seu plano a consulta cobre R$ 200.',
    'O plano não vai reembolsar o valor.',
  ]) assert.equal(semGarantiaDeReembolso(t, { contextoDeConvenio: true }).texto, t, t);
  assert.equal(semGarantiaDeReembolso('Seu plano cobre a consulta toda. Ela sai por R$ 200.', { contextoDeConvenio: true }).texto, 'Ela sai por R$ 200.');
});

test('o valor que fica não engole o ponto final (nunca «R$ 200..») e o R$ do reembolso não vira preço', () => {
  const r = semGarantiaDeReembolso('Seu plano vai te reembolsar R$ 200.', { contextoDeConvenio: true });
  assert.equal(r.texto, FRASE_DA_EQUIPE_CONFIRMA);
  const r2 = semPromessaDeReembolso('A consulta sai por R$ 1.200,50 com nota fiscal e parecer, que você pode usar pro seu plano.', { contextoDeConvenio: true });
  assert.doesNotMatch(r2.texto, /pro seu plano|\.\./);
  assert.match(r2.texto, /R\$ 1\.200,50/);
});

test('recibo do sinal/Pix na ficha não é «a unidade emite» nem «proíbe»: não liga o aviso nem desliga a trava', () => {
  const u = { systemPrompt: 'Nunca envie recibo do sinal. Mande o recibo do Pix depois.', sourceProdutos: null, sourceNegocio: null, sourcePapel: null };
  assert.equal(fraseDaFichaQueEmite(u), null);
  assert.equal(unidadeNaoOfereceReciboOuNota(u), true, 'ninguém diz que emite nota/recibo do plano: a trava age');
  assert.equal(fraseDaFichaQueEmite({ ...u, systemPrompt: `${u.systemPrompt} Emitimos nota fiscal e parecer.` })?.includes('nota fiscal'), true);
});

test('frase em que nenhuma oração promete sozinha sai como veio (sem rastro falso)', () => {
  const t = 'O recibo do Pix chega por aqui e o reembolso do sinal segue a política da clínica.';
  const r = semPromessaDeReembolso(t, { contextoDeConvenio: true });
  assert.equal(r.texto, t);
  assert.deepEqual(r.removidas, []);
});

test('«Cassio», «cassino» não são o convênio CASSI', () => {
  assert.equal(falaDeConvenio('Meu nome é Cassio'), false);
  assert.equal(falaDeConvenio('tenho o cassi'), true);
});

// ── 7. 4ª rodada do sênior (05/12): a trava NUNCA escreve preço; «quem tem convênio» é preço, não garantia; a pergunta ao paciente fica ──────────────────

const TAUBATE_SEM_NOTA = { systemPrompt: 'Não prometa recibo, nota fiscal nem parecer para reembolso do plano.', sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.' };
const CHAVE_PILOTO = 'doutor-hernia-taubate,doutor-hernia-araguaina,doutor-hernia-boa-vista';
const guardaPiloto = (t: string, u: Unit, falas: string[] = ['Vocês atendem convênio? Eu tenho Unimed']) => comChave(CHAVE_PILOTO, () => aplicarGuardrail(t, u, { mensagensDoPaciente: falas }));

test('4ª rodada, item 1: a trava NUNCA cria frase de preço — «seu plano vai te reembolsar até R$ 150» sai inteira (Araguaína não troca 150 por 250; Taubaté não escreve R$ 200)', () => {
  const frase = 'A consulta é particular, e seu plano vai te reembolsar até R$ 150.';
  const araguaina = unidade('doutor-hernia-araguaina', { systemPrompt: 'Atendimento particular, sem convênio.' });
  const taubate = unidade('doutor-hernia-taubate', TAUBATE_SEM_NOTA);
  const taubateEmite = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT_EMITE, sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.' });
  for (const [nome, u] of [['Araguaína', araguaina], ['Taubaté (não oferece)', taubate], ['Taubaté (emite)', taubateEmite]] as const) {
    const r = guardaPiloto(frase, u);
    assert.equal(r.text, 'A consulta é particular.', nome);
    assert.doesNotMatch(r.text, /valor é|R\$/, nome);
    assert.ok(!r.triggered.some((x) => x.startsWith('preco')), `${nome}: nenhum preço a corrigir, porque nenhum foi escrito`);
  }
  // direto no módulo, sem o guardrail: o R$ do reembolso não vira «O valor é R$ …»
  assert.equal(semGarantiaDeReembolso('A consulta é particular, e seu plano vai te reembolsar até R$ 150.', { contextoDeConvenio: true }).texto, 'A consulta é particular.');
  assert.equal(semPromessaDeReembolso('Atendimento particular. A gente emite recibo e você pede reembolso de R$ 150 ao plano.', { contextoDeConvenio: true }).texto, 'Atendimento particular.');
});

test('4ª rodada, item 2: «mas quem tem convênio vai pagar só R$ 200» é o PREÇO para quem tem plano (a resposta da regra de convênio), não garantia — fica byte a byte', () => {
  const t = 'A consulta é particular, mas quem tem convênio vai pagar só R$ 200.';
  const taubate = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT_EMITE, sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.' });
  const taubateSemNota = unidade('doutor-hernia-taubate', TAUBATE_SEM_NOTA);
  for (const u of [taubate, taubateSemNota]) {
    const r = guardaPiloto(t, u);
    assert.equal(r.text, t);
    assert.deepEqual(r.triggered, []);
  }
  for (const ok of ['Pra quem possui plano a consulta sai por R$ 200.', 'Quem tem o seu convênio paga R$ 200.', 'Se você tem Unimed vai pagar R$ 200 na consulta.']) assert.equal(semGarantiaDeReembolso(ok, { contextoDeConvenio: true }).texto, ok, ok);
  // o plano COMO SUJEITO que paga continua sendo garantia
  assert.equal(semGarantiaDeReembolso('A consulta é particular, mas seu convênio vai pagar R$ 200 pra você.', { contextoDeConvenio: true }).texto, 'A consulta é particular.');
});

test('4ª rodada, item 3a: «…R$ 350 para quem tem convênio e a gente emite recibo» perde o recibo, NÃO a condição «para quem tem convênio»', () => {
  const u = unidade('doutor-hernia-taubate', TAUBATE_SEM_NOTA);
  assert.equal(guardaPiloto('A consulta custa R$ 350 para quem tem convênio e a gente emite recibo.', u).text, 'A consulta custa R$ 350 para quem tem convênio.');
  assert.equal(guardaPiloto('A consulta sai por R$ 200 para quem tem convênio, emitimos recibo.', u).text, 'A consulta sai por R$ 200 para quem tem convênio.');
  assert.equal(guardaPiloto('A consulta sai por R$ 200 e a clínica emite recibo.', u).text, 'A consulta sai por R$ 200.');
});

test('4ª rodada, item 3b: «A gente emite recibo pra você pedir reembolso ao seu plano, me conta onde dói?» perde a promessa e MANTÉM a pergunta ao paciente', () => {
  const t = 'A gente emite recibo pra você pedir reembolso ao seu plano, me conta onde dói?';
  for (const u of [unidade('doutor-hernia-taubate', TAUBATE_SEM_NOTA), unidade('doutor-hernia-araguaina', { systemPrompt: 'Atendimento particular, sem convênio.' })]) {
    const r = guardaPiloto(t, u);
    assert.equal(r.text, 'Me conta onde dói?');
    assert.notEqual(r.text, FRASE_DA_EQUIPE_CONFIRMA);
  }
  // a cauda curta que NÃO é pergunta continua indo junto da oração que saiu
  assert.equal(semPromessaDeReembolso('A consulta sai por R$ 200. A gente emite recibo pra pedir reembolso, é só mandar a nota.', { contextoDeConvenio: true }).texto, 'A consulta sai por R$ 200.');
  // pergunta que termina em «?» sem verbo de pedido também fica
  assert.equal(semPromessaDeReembolso('Emitimos recibo pro seu plano, tem preferência de dia?', { contextoDeConvenio: true }).texto, 'Tem preferência de dia?');
});

test('4ª rodada, nit: «Pode ficar tranquila» não é ressalva da garantia; «pode reembolsar» continua sendo', () => {
  const u = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT_EMITE });
  const r = guardaPiloto('Pode ficar tranquila, o seu plano vai te reembolsar tudo.', u);
  assert.doesNotMatch(r.text, /reembols/);
  assert.ok(r.triggered.includes('sem_garantia_de_reembolso:1'));
  assert.equal(semGarantiaDeReembolso('O seu plano pode reembolsar, dependendo do contrato.', { contextoDeConvenio: true }).texto, 'O seu plano pode reembolsar, dependendo do contrato.');
  assert.equal(semGarantiaDeReembolso('Seu plano pode vir a reembolsar, vale perguntar a ele.', { contextoDeConvenio: true }).removidas.length, 0);
});

test('4ª rodada, nit: perguntar do SUS não liga o aviso de convênio (o SUS não é plano)', () => {
  assert.equal(falaDeConvenio('vocês atendem pelo SUS?'), false);
  assert.equal(falaDeConvenio('atende convênio ou SUS?'), true, 'o convênio da mesma fala continua valendo');
  const u = unidade('doutor-hernia-taubate');
  assert.doesNotMatch(comChave(PILOTO, () => composeSystemPromptParts({ unit: u, lessons: [lesson(REGRA_TAUBATE)], userMessage: 'vocês atendem pelo SUS?' }).dynamic), /convenio_neste_turno/);
});

test('4ª rodada, nit: a trava lê as regras ensinadas (unit_lessons): «emitimos nota fiscal» autoriza; «não prometa recibo» proíbe; reflexão automática e regra desligada não contam', () => {
  const ficha = { systemPrompt: 'Atendimento particular.', sourceProdutos: null, sourceNegocio: null, sourcePapel: null };
  assert.equal(unidadeNaoOfereceReciboOuNota(ficha), true, 'sem regra: a ficha muda não autoriza');
  assert.equal(unidadeNaoOfereceReciboOuNota(ficha, ['A clínica emite nota fiscal e parecer fisioterapêutico.']), false);
  assert.equal(unidadeNaoOfereceReciboOuNota({ ...ficha, sourceProdutos: 'A clínica emite recibo.' }, ['Não prometa recibo, nota fiscal nem parecer para reembolso do plano.']), true, 'a proibição da regra vence');
  assert.deepEqual(regrasEnsinadasDaUnidade([lesson('Emitimos nota fiscal.'), lesson('Emitimos recibo.', 'reflexao-auto'), lesson('Emitimos parecer.', 'unidade', false)]), ['Emitimos nota fiscal.']);
  // pelo guardrail: a regra ensinada chega por `regrasEnsinadas` e a promessa de nota fiscal FICA
  const u = unidade('doutor-hernia-taubate', ficha);
  const t = 'Pra quem tem convênio a consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico pra você pedir reembolso.';
  const sem = comChave(CHAVE_PILOTO, () => aplicarGuardrail(t, u, { mensagensDoPaciente: ['atende convênio?'] }));
  assert.equal(sem.text, 'Pra quem tem convênio a consulta sai por R$ 200.');
  const com = comChave(CHAVE_PILOTO, () => aplicarGuardrail(t, u, { mensagensDoPaciente: ['atende convênio?'], regrasEnsinadas: ['A clínica emite nota fiscal e parecer fisioterapêutico.'] }));
  assert.equal(com.text, t);
});

test('o grafo entrega as regras ensinadas ao guardrail (só lê o banco com a chave ligada na unidade)', () => {
  const src = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(src, /const regrasEnsinadas = await regrasEnsinadasParaATrava\(unit\);/);
  assert.match(src, /const extrasDoGuardrail = \{[^}]*regrasEnsinadas \}/);
  // os outros caminhos de produção que falam com o paciente também as levam: régua de follow-up e Sofia do Chatwoot
  assert.match(readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8'), /guardrailDaRegua\(tratado, unit, oferta\?\.oferta \?\? null, await regrasEnsinadasParaATrava\(unit\)\)/);
  assert.match(readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8'), /regrasEnsinadas: await regrasEnsinadasParaATrava\(p\.unit\)/);
});

test('achados do code-review da 4ª rodada: cauda que NÃO é pedido some junto; frase curta com o preço real fica; chave desligada não lê o banco', async () => {
  // «como o plano costuma pagar» / «como previsto no contrato» não são pergunta ao paciente: saem com a oração que prometia
  assert.equal(semPromessaDeReembolso('A consulta é R$ 250. Quem tem plano de saúde pode pedir reembolso com o recibo, como o plano costuma pagar.', { contextoDeConvenio: true }).texto, 'A consulta é R$ 250.');
  assert.equal(semGarantiaDeReembolso('A consulta é R$ 250. O plano vai te reembolsar até R$ 150, como previsto no contrato.', { contextoDeConvenio: true }).texto, 'A consulta é R$ 250.');
  // a pergunta de verdade (termina em «?») e o pedido explícito continuam
  assert.equal(semPromessaDeReembolso('Emitimos recibo pro seu plano, onde você sente dor?', { contextoDeConvenio: true }).texto, 'Onde você sente dor?');
  // o preço REAL da consulta, em frase curta, não vai embora junto com a promessa
  assert.equal(semPromessaDeReembolso('Fica R$ 250 e emitimos recibo, quando você precisar usar no plano.', { contextoDeConvenio: true }).texto, 'Fica R$ 250.');
  // chave desligada na unidade: nenhuma leitura de banco, lista vazia
  assert.deepEqual(await comChave(undefined, () => regrasEnsinadasParaATrava({ id: 'u-x', slug: 'doutor-hernia-taubate' })), []);
});
