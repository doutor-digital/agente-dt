import { test } from 'node:test';
import assert from 'node:assert/strict';

import { blocoDaEtapaNaSimulacao, comoNaProducao } from './etapa-na-simulacao.js';
import type { TurnoSimulado } from './medidas.js';

const p = (texto: string, diasDepois?: number): TurnoSimulado => ({ de: 'paciente', texto, ferramentas: [], guardrail: [], ...(diasDepois ? { diasDepois } : {}) });
const s = (texto: string, ferramentas: TurnoSimulado['ferramentas'] = []): TurnoSimulado => ({ de: 'sofia', texto, ferramentas, guardrail: [] });
const consulta = { nome: 'consultar_horarios', args: {}, resultado: 'Horários REALMENTE disponíveis em 04/12/2026 (sexta): 09:00, 10:30, 14:00. Ofereça só estes.' };

test('comoNaProducao: o resultado do emulador vira a frase que a produção devolve (e o que não é consulta passa igual)', () => {
  assert.equal(comoNaProducao(consulta.resultado), 'Horários CONFIRMADOS com a clínica em sex (2026-12-04): 09:00, 10:30, 14:00.');
  assert.equal(comoNaProducao('OK — paciente cadastrado.'), 'OK — paciente cadastrado.');
});

test('simulação: sem consulta à agenda o bloco manda consultar; depois dela fica a orientação de oferecer', () => {
  assert.match(blocoDaEtapaNaSimulacao([p('oi, quero marcar')], 0), /Etapa: acolher/);
  const qualificar = blocoDaEtapaNaSimulacao([p('oi'), s('Oi! Como posso te chamar?'), p('Elaine, dor no pescoço')], 0);
  assert.match(qualificar, /Etapa: qualificar/);
  assert.match(qualificar, /AINDA NÃO consultou a agenda/);
});

test('simulação: o paciente volta 2 dias depois e a lista consultada vence (some-e-volta)', () => {
  const antes = [p('quero marcar'), s('Tenho sexta às 09:00, 10:30 ou 14:00.', [consulta]), p('...')];
  assert.doesNotMatch(blocoDaEtapaNaSimulacao(antes, 0), /VENCIDA/);
  const volta = [...antes.slice(0, 2), p('Oi! sumi. Ainda tem aquele horário?', 2)];
  const bloco = blocoDaEtapaNaSimulacao(volta, 2);
  assert.match(bloco, /Etapa: oferecer/);
  assert.match(bloco, /VENCIDA/);
  assert.match(bloco, /consultar_horarios de novo/);
  // depois de consultar de novo, a lista é a nova
  const reconsultou = [...volta, s('Tenho sexta às 14:00.', [{ ...consulta, resultado: 'Horários REALMENTE disponíveis em 06/12/2026 (domingo): 14:00. Ofereça só estes.' }]), p('pode ser às 14h', 0)];
  assert.doesNotMatch(blocoDaEtapaNaSimulacao(reconsultou, 2), /VENCIDA/);
});

test('simulação (code-review): depois de consultar a agenda NESTE turno o bloco muda, como no grafo (que recompõe a cada volta)', () => {
  const turnos = [p('oi, quero marcar'), s('Oi! Como posso te chamar?'), p('Elaine, dor no pescoço')];
  assert.match(blocoDaEtapaNaSimulacao(turnos, 0), /AINDA NÃO consultou a agenda/);
  const comConsulta = blocoDaEtapaNaSimulacao(turnos, 0, [consulta]);
  assert.doesNotMatch(comConsulta, /AINDA NÃO consultou/);
  assert.match(comConsulta, /já foi consultada neste atendimento/);
});
