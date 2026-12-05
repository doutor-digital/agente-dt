import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit, UnitLesson } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { composeSystemPrompt, composeSystemPromptEmPartes, composeSystemPromptParts } from './prompt-composer.js';
import { avisoDeConvenioDoTurno, falaDeConvenio, regrasDeConvenioDaUnidade } from './convenio-no-turno.js';
import { FRASE_DA_EQUIPE_CONFIRMA, fichaDizQueEmite, fraseDaFichaQueEmite, travaDeReembolsoLigada, unidadeNaoOfereceReciboOuNota } from './sem-promessa-de-reembolso.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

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

// ── 1. a regra de convênio da unidade volta junto da fala ─────────────────────────────────────────────────────────────

test('fala de convênio + regra ensinada pela unidade: o bloco do turno traz a regra inteira e a ordem de responder as DUAS partes', () => {
  const { dynamic } = composeSystemPromptParts({ unit: unidade('doutor-hernia-taubate'), lessons: [lesson(REGRA_TAUBATE)], userMessage: 'Vocês atendem convênio? Eu tenho Unimed' });
  assert.match(dynamic, /<convenio_neste_turno>/);
  assert.ok(dynamic.includes(REGRA_TAUBATE), 'a regra da unidade, palavra por palavra');
  assert.match(dynamic, /vale mais que «qualificar antes do preço», que «não emende o valor»/);
  assert.match(dynamic, /Responda NESTA mensagem TUDO o que a regra pede \(se ela traz duas partes/);
  assert.match(dynamic, /nada de recibo, nota fiscal, parecer nem reembolso, a menos que a regra OU a ficha da unidade digam que ela emite/);
});

test('sem fala de convênio, sem regra de convênio da unidade, ou regra que não é «da unidade»: nada muda no prompt', () => {
  const u = unidade('doutor-hernia-taubate');
  const sem = (o: Parameters<typeof composeSystemPromptParts>[0]) => composeSystemPromptParts(o).dynamic;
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
  const inteiro = composeSystemPrompt(com);
  assert.match(inteiro, /<convenio_neste_turno>/);
  assert.ok(inteiro.includes(REGRA_TAUBATE));
  const partes = composeSystemPromptEmPartes(com);
  assert.doesNotMatch(partes.estavel, /convenio_neste_turno/, 'fica FORA do prefixo cacheado');
  assert.match(partes.resto, /<convenio_neste_turno>/);
  assert.doesNotMatch(composeSystemPrompt({ ...com, userMessage: 'Dói na lombar faz 3 meses' }), /convenio_neste_turno/);
  assert.doesNotMatch(composeSystemPrompt({ ...com, lessons: [] }), /convenio_neste_turno/);
});

// ── 2. o bloco «ATENDE PELO PLANO?» da rede ────────────────────────────────────────────────────────────────────────────

test('bloco da rede: a regra da unidade vence o «não emende o valor», e o exemplo não ensina mais a prometer recibo/reembolso', () => {
  const { cacheable } = composeSystemPromptParts({ unit: unidade('doutor-hernia-araguaina'), userMessage: 'oi' });
  const bloco = cacheable.slice(cacheable.indexOf('"ATENDE PELO PLANO?"'), cacheable.indexOf('DEPOIS DE CONTORNAR, SEMPRE FECHE O "QUANDO".'));
  assert.ok(bloco.length > 500, 'o bloco existe no prompt');
  assert.match(bloco, /A REGRA DA UNIDADE SOBRE PLANO VENCE ESTE ROTEIRO/);
  assert.match(bloco, /AS DUAS PARTES na MESMA mensagem/);
  assert.match(bloco, /Resposta só com\s+"é particular" e um "onde dói\?" NÃO cumpre a regra da unidade/);
  assert.doesNotMatch(bloco, /A gente emite recibo pra você pedir reembolso ao seu\s+plano/, 'a frase-modelo que o modelo copiava saiu');
  assert.doesNotMatch(bloco, /o recibo para pedir reembolso ao plano, se as suas fontes disserem que a\s+unidade emite/);
  assert.match(bloco, /RECIBO, NOTA FISCAL, PARECER E REEMBOLSO: dependem do que as suas fontes dizem/);
  assert.match(bloco, /Se dizem, com todas as letras, que a unidade emite[\s\S]*diga exatamente o que elas dizem/);
  assert.match(bloco, /você NÃO menciona recibo, nota fiscal, parecer nem\s+reembolso/);
  assert.match(bloco, /Nunca garanta que o plano vai reembolsar/);
});

// ── 3. a trava de saída no guardrail ───────────────────────────────────────────────────────────────────────────────────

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
