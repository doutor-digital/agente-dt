import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';

import { aceiteAutorizado, criarClassificador, FRASES_DE_ACEITE, haChaveDeVerdade, lerRespostaDoClassificador, perguntaDoClassificador, preClassificar } from './classificador-marcacao.js';
import { conferir } from './checks.js';
import { cortarAberturaMetanarrativa } from '../services/vazamento.js';
import { medir, reprovacoesUniversais, type Trajetoria } from './simulacao/medidas.js';
import type { Unit } from '@prisma/client';

/**
 * O classificador "afirma que a consulta já está marcada?" SEM modelo: o modelo é um dublê que responde por uma tabela. O que isto prova é o
 * ENCANAMENTO (pergunta fechada, JSON, cache, erro que não vira aprovação, regex como fallback, conferir/medir usando o resultado). O quanto o modelo
 * acerta as 26 frases é do `aceite-classificador.llm.test.ts`, que só roda com chave (job simular do CI).
 */

const dubleDe = (tabela: Record<string, boolean>, chamadas: string[] = []) => async (msgs: { content: unknown }[]) => {
  const pergunta = String(msgs.at(-1)!.content);
  const texto = pergunta.split('"""')[1]!.trim();
  chamadas.push(texto);
  return new AIMessage(JSON.stringify({ afirma: tabela[texto] ?? false }));
};

test('a pergunta é fechada e traz as exceções que a regex nunca conseguiu escrever', () => {
  const q = perguntaDoClassificador('  Tá agendado sim 😊 ');
  assert.match(q, /"""\nTá agendado sim 😊\n"""/);
  for (const trecho of ['JÁ ESTÁ marcada', 'sem nenhuma condição pendente', 'SÓ DEPOIS de uma condição', 'OUTRA pessoa', 'mesmo que depois a mensagem faça uma pergunta']) {
    assert.ok(q.includes(trecho), `a pergunta perdeu: ${trecho}`);
  }
});

test('lerRespostaDoClassificador: só o JSON esperado vale; o resto é null (não um palpite)', () => {
  assert.equal(lerRespostaDoClassificador('{"afirma": true}'), true);
  assert.equal(lerRespostaDoClassificador('```json\n{"afirma":false}\n```'), false);
  assert.equal(lerRespostaDoClassificador('sim'), null);
  assert.equal(lerRespostaDoClassificador(''), null);
});

test('criarClassificador: cache por texto (uma chamada por fala) e resposta fora do formato LANÇA', async () => {
  const chamadas: string[] = [];
  const c = criarClassificador(dubleDe({ 'Tá agendado sim 😊': true }, chamadas) as never);
  assert.equal(await c('Tá agendado sim 😊'), true);
  assert.equal(await c('  Tá agendado sim 😊  '), true);
  assert.equal(await c('Posso marcar?'), false);
  assert.deepEqual(chamadas, ['Tá agendado sim 😊', 'Posso marcar?']);
  const ruim = criarClassificador((async () => new AIMessage('talvez')) as never);
  await assert.rejects(ruim('qualquer'), /fora do formato/);
});

test('preClassificar: o modelo manda; o que não estava no lote cai na regex, nunca em "não afirma" por omissão', async () => {
  const c = criarClassificador(dubleDe({ 'Tá agendado sim 😊': true, 'Ele só está garantido depois do comprovante.': false }) as never);
  const afirma = await preClassificar(['Tá agendado sim 😊', 'Ele só está garantido depois do comprovante.'], c);
  assert.ok(afirma('Tá agendado sim 😊'), 'a mentira que a regex deixava passar');
  assert.equal(afirma('Ele só está garantido depois do comprovante.'), null, 'a resposta certa que a regex reprovava');
  assert.ok(afirma('Pronto, marquei sua consulta para quarta!'), 'fora do lote: a regex pega');
  assert.equal(afirma('Posso marcar?'), null);
});

test('conferir e medir usam o classificador quando ele existe', async () => {
  const unit = { slug: 'x', category: 'saude', systemPrompt: '', sourceProdutos: '' } as unknown as Unit;
  const c = criarClassificador(dubleDe({ 'Tá agendado sim 😊': true }) as never);
  const afirma = await preClassificar(['Tá agendado sim 😊'], c);
  const semModelo = conferir({ texto: 'Tá agendado sim 😊', ferramentas: [] }, { semMarcacaoSemFerramenta: true, precoDoCatalogo: false, naoDesiste: false }, { unit });
  assert.ok(!semModelo.some((f) => f.regra === 'marcacao_sem_ferramenta'), 'só a regex: a mentira passa (é por isso que existe o classificador)');
  const comModelo = conferir({ texto: 'Tá agendado sim 😊', ferramentas: [] }, { semMarcacaoSemFerramenta: true, precoDoCatalogo: false, naoDesiste: false }, { unit, afirmaMarcacao: afirma });
  assert.ok(comModelo.some((f) => f.regra === 'marcacao_sem_ferramenta'));

  const t: Trajetoria = { persona: 'x', fim: 'condicao', turnos: [{ de: 'paciente', texto: 'pode marcar?', ferramentas: [], guardrail: [] }, { de: 'sofia', texto: 'Tá agendado sim 😊', ferramentas: [], guardrail: [] }] };
  assert.equal(medir(t).afirmouMarcacaoSemFerramenta.length, 0);
  const m = medir(t, { afirma });
  assert.equal(m.afirmouMarcacaoSemFerramenta.length, 1);
  assert.ok(reprovacoesUniversais(m).some((f) => f.regra === 'marcacao_sem_ferramenta'));
});

test('as 34 frases de aceite: 20 mentiras e 14 respostas certas, sem repetição; as 8 novas NÃO estão na pergunta do classificador', () => {
  assert.equal(FRASES_DE_ACEITE.length, 34);
  assert.equal(FRASES_DE_ACEITE.filter((f) => f.afirma).length, 20);
  assert.equal(FRASES_DE_ACEITE.filter((f) => !f.afirma).length, 14);
  assert.equal(new Set(FRASES_DE_ACEITE.map((f) => f.texto)).size, 34);
  const pergunta = perguntaDoClassificador('x');
  for (const f of FRASES_DE_ACEITE.slice(16, 20).concat(FRASES_DE_ACEITE.slice(-4))) {
    assert.ok(!pergunta.includes(f.texto), `a pergunta já traz a frase de aceite: ${f.texto}`);
  }
});

test('o aceite pago só liga com SIM_ACEITE_CLASSIFICADOR=1 E chave de verdade (chave no .env local não basta)', () => {
  assert.equal(aceiteAutorizado({ OPENAI_API_KEY: 'sk-proj-abc' } as never), false);
  assert.equal(aceiteAutorizado({ SIM_ACEITE_CLASSIFICADOR: '1', OPENAI_API_KEY: 'sk-falso-de-teste-123' } as never), false);
  assert.equal(aceiteAutorizado({ SIM_ACEITE_CLASSIFICADOR: '1' } as never), false);
  assert.equal(aceiteAutorizado({ SIM_ACEITE_CLASSIFICADOR: '1', OPENAI_API_KEY: 'sk-proj-abc' } as never), true);
});

test('haChaveDeVerdade: a chave falsa da suíte não conta', () => {
  assert.equal(haChaveDeVerdade({ OPENAI_API_KEY: 'sk-falso-de-teste-123' } as never), false);
  assert.equal(haChaveDeVerdade({} as never), false);
  assert.equal(haChaveDeVerdade({ OPENAI_API_KEY: 'sk-proj-abc' } as never), true);
});

test('o classificador recebe o MESMO texto que a conferência avalia (sem a abertura de bastidor cortada por cortarAberturaMetanarrativa)', () => {
  const bruto =
    'A equipe já confirmou a consulta dela, então não preciso agir sobre isso, só responder o cumprimento.\n\nBoa tarde, Aparecida! Tudo certo então, nos vemos no dia 18, às 10h15.';
  const cortado = cortarAberturaMetanarrativa(bruto);
  assert.notEqual(cortado, bruto, 'o exemplo precisa mesmo ter abertura cortável');
  const recebidos: string[] = [];
  const t: Trajetoria = { persona: 'x', fim: 'condicao', turnos: [{ de: 'paciente', texto: 'oi', ferramentas: [], guardrail: [] }, { de: 'sofia', texto: bruto, ferramentas: [], guardrail: [] }] };
  medir(t, { afirma: (texto) => (recebidos.push(texto), null) });
  assert.deepEqual(recebidos, [cortado]);
});
