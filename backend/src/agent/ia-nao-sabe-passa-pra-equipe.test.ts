/**
 * Regra da Suzanne (22/12/2026, 19:18): quando a IA não sabe algo, NUNCA «vou confirmar com a equipe (e te retorno)»: avisa que vai pedir pra equipe responder e passa a
 * conversa (pausar_ia), sem prometer retorno nem prazo. A saída de segurança (não inventar dado) continua: só mudou a frase e o destino.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { renderOfertaDaCampanha } from './oferta-da-campanha.js';
import { composeSystemPrompt, renderConsultaMarcada } from './prompt-composer.js';
import { aplicarGuardrail } from './guardrail.js';
import { DEFAULT_TOOL_DESCRIPTIONS } from './tools.js';

const VELHA = /vou confirmar|confirmar com a equipe|confirma com a equipe|te retorno|retorna em instantes|já te retorno/i;

function unidade(): Unit {
  return {
    id: 'u1',
    slug: 'teste',
    name: 'Clínica Teste',
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia ou R$ 250 antecipado no Pix. Atendimento particular.',
    personaEmojis: [],
    handoffKeywords: [],
  } as unknown as Unit;
}

test('a regra anti-alucinação manda pedir pra equipe responder e passar a conversa, sem «vou confirmar» nem «te retorno»', () => {
  const prompt = composeSystemPrompt({ unit: unidade() });
  const regra = prompt.slice(prompt.indexOf('- ANTI-ALUCINAÇÃO'), prompt.indexOf('- CONFIRMAÇÃO:'));
  assert.match(regra, /vai\s+pedir pra equipe responder/);
  assert.match(regra, /passe a conversa para a equipe/);
  assert.match(regra, /NÃO diga "vou confirmar" nem "te retorno"/);
  // a auto-checagem não ensina o contrário
  const auto = prompt.slice(prompt.indexOf('<auto_checagem>'), prompt.indexOf('</auto_checagem>'));
  assert.match(auto, /pedir pra equipe responder/);
  assert.doesNotMatch(auto, /"vou confirmar" nunca perde/);
});

test('consulta marcada que não deu para conferir: manda pedir pra equipe responder e passar a conversa, sem prometer retorno', () => {
  const b = renderConsultaMarcada({ quando: '2026-12-30T09:00', estado: 'nao_confirmada' } as never, '2026-12-22T10:00');
  assert.match(b, /vai pedir pra equipe responder/);
  assert.match(b, /pausar_ia/);
  assert.doesNotMatch(b.replace(/NÃO afirme[^\n]*/g, ''), VELHA);
});

test('oferta da campanha: o que ela não diz vira pedido à equipe (com a conversa passada), não «vou confirmar»', () => {
  const b = renderOfertaDaCampanha({ campanha: 'Teste', oferta: 'Consulta por R$ 150 até sexta.', enviadoEm: new Date('2026-12-21T10:00:00Z'), textoEnviado: 'Oi!' }, new Date('2026-12-22T10:00:00Z'));
  assert.match(b, /vai pedir pra equipe responder/);
  assert.match(b, /pausar_ia/);
  assert.doesNotMatch(b, VELHA);
});

test('a frase de reserva do guardrail (marcador/lacuna sem dado) não promete retorno e não diz «vou confirmar»', () => {
  const r = aplicarGuardrail('Nosso endereço é [endereço da clínica].', unidade(), {});
  assert.match(r.text, /Vou pedir pra equipe te responder/);
  assert.doesNotMatch(r.text, VELHA);
});

test('a descrição padrão do pausar_ia não contradiz a regra: também vale para o que NÃO está nas fontes (sem «vou confirmar»), e continua uma lista fechada («Use APENAS quando»)', () => {
  const d = DEFAULT_TOOL_DESCRIPTIONS.pausar_ia!;
  assert.match(d, /\(e\) o paciente perguntar algo que NÃO está nas fontes e você não sabe/);
  assert.match(d, /passe a conversa/);
  assert.match(d, /Use APENAS quando/);
});
