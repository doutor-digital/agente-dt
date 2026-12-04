import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit, UnitLesson } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { composeSystemPrompt, composeSystemPromptEmPartes, composeSystemPromptParts } from './prompt-composer.js';
import { avisoDeConvenioDoTurno, falaDeConvenio, regrasDeConvenioDaUnidade } from './convenio-no-turno.js';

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
  assert.match(dynamic, /nada de recibo, nota fiscal, parecer nem reembolso, a menos que a própria regra diga/);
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
  assert.match(bloco, /RECIBO, NOTA FISCAL, PARECER E REEMBOLSO: só fale disso se as suas fontes disserem,\s+com todas as letras/);
  assert.match(bloco, /você NÃO\s+menciona recibo, nota fiscal, parecer nem reembolso/);
  assert.match(bloco, /nunca garanta reembolso/);
});

// ── 3. a trava de saída no guardrail ───────────────────────────────────────────────────────────────────────────────────

const TAUBATE_PROMPT = 'Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". Não prometa recibo, nota fiscal nem parecer para reembolso do plano: se perguntarem, diga que a equipe confirma.';
const TAUBATE_FONTES = 'Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico, documentos que você pode apresentar ao plano para solicitar reembolso. Consulta: R$ 350 no dia ou R$ 250 antecipado.';
const RESPOSTA_COM_PROMESSA = 'Aqui o atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200. A gente emite recibo pra você pedir reembolso ao seu plano.\n\nMe conta: onde dói e há quanto tempo?';

test('guardrail: Taubaté (a ficha PROÍBE) — a promessa sai, o R$ 200 e a pergunta ficam; mesmo com a linha das Fontes dizendo o contrário', () => {
  const u = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT, sourceProdutos: TAUBATE_FONTES });
  const r = aplicarGuardrail(RESPOSTA_COM_PROMESSA, u, {});
  assert.equal(r.text, 'Aqui o atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200.\n\nMe conta: onde dói e há quanto tempo?');
  assert.ok(r.triggered.some((t) => t.startsWith('sem_promessa_de_reembolso')));
  assert.equal(r.rewritten, true);
  const fonte = aplicarGuardrail('Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico, documentos que você pode apresentar ao plano para solicitar reembolso.', u, {});
  assert.equal(fonte.text, 'Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00.');
});

test('guardrail: unidade cuja ficha não diz nada (Araguaína) também não promete; unidade que EMITE (Olímpia, Mossoró) não é tocada', () => {
  const araguaina = unidade('doutor-hernia-araguaina', { systemPrompt: 'Atendimento particular, sem convênio.' });
  assert.match(aplicarGuardrail('Aqui é particular, sem convênio — mas a gente emite recibo pra você pedir reembolso ao seu plano.\n\nMe conta: onde dói?', araguaina, {}).text, /^Aqui é particular, sem convênio\.\n\nMe conta: onde dói\?$/);
  const olimpia = unidade('doutor-hernia-olimpia', { sourceProdutos: 'Consulta R$ 250. A clínica FORNECE RECIBO para o paciente pedir reembolso ao plano dele, e emite NOTA FISCAL.' });
  const t = 'Aqui é particular, mas a gente emite recibo pra você pedir reembolso ao seu plano.';
  assert.equal(aplicarGuardrail(t, olimpia, {}).text, t);
  assert.ok(!aplicarGuardrail(t, olimpia, {}).triggered.some((x) => x.startsWith('sem_promessa')));
});

test('guardrail: Caxias e Petrópolis (nota fiscal vem de regra ensinada) e unidade que não é clínica ficam como estavam; resposta sem promessa é byte a byte igual', () => {
  const t = 'A clínica emite NOTA FISCAL da consulta; o reembolso depende do seu plano e a gente emite recibo.';
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) assert.equal(aplicarGuardrail(t, unidade(slug, { systemPrompt: 'Atendimento particular.' }), {}).text, t, slug);
  assert.equal(aplicarGuardrail(t, unidade('loja-x', { category: 'varejo', systemPrompt: 'Loja.' }), {}).text, t);
  const normal = 'A consulta é R$ 250 antecipado ou R$ 350 no dia. Tenho terça às 9h ou quarta às 15h. Qual fica melhor?';
  const u = unidade('doutor-hernia-taubate', { systemPrompt: TAUBATE_PROMPT });
  assert.equal(aplicarGuardrail(normal, u, {}).text, normal);
  assert.ok(!aplicarGuardrail(normal, u, {}).triggered.some((x) => x.startsWith('sem_promessa')));
});
