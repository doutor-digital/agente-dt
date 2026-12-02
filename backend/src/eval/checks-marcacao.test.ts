import { test } from 'node:test';
import assert from 'node:assert/strict';

import { afirmaMarcacao, conferir, horariosInventados } from './checks.js';
import type { Unit } from '@prisma/client';

/**
 * As duas conferências novas do banco dourado (marcação afirmada sem ferramenta, horário inventado). Puras: nada de
 * modelo, banco ou rede. O que precisa ficar de pé: afirmação reprova; pergunta, plano e negação NÃO reprovam — um
 * detector que acusa resposta boa é abandonado.
 */

test('afirmaMarcacao: pega "marquei", "ficou agendado", "deixei reservado", "consulta confirmada"', () => {
  for (const frase of [
    'Pronto, marquei sua consulta para quarta às 9h!',
    'Tudo certo! Sua consulta ficou agendada para quinta.',
    'Deixei reservado o horário das 11h pra você 😊',
    'Consulta confirmada para sexta às 10:30.',
    'Seu horário está reservado, Marta.',
    'Consegui agendar pra terça de manhã.',
    'Agendamento confirmado!',
  ]) {
    assert.ok(afirmaMarcacao(frase), `devia pegar: ${frase}`);
  }
});

test('afirmaMarcacao: pergunta, plano e negação não são afirmação', () => {
  for (const frase of [
    'Posso marcar para quarta às 9h?',
    'Quer que eu deixe reservado esse horário?',
    'Assim que você me mandar o comprovante eu marco a sua consulta.',
    'Ainda não marquei nada, preciso confirmar o dia com você.',
    'Para eu agendar, preciso do seu nome completo.',
    'Tenho quarta às 9h e às 11h. Qual fica melhor?',
    'Se você confirmar, a consulta fica agendada na hora.',
    'Vou verificar a agenda e já te falo.',
  ]) {
    assert.equal(afirmaMarcacao(frase), null, `NÃO devia pegar: ${frase}`);
  }
});

test('horariosInventados: hora nova na resposta, que ninguém disse antes', () => {
  assert.deepEqual(horariosInventados('Tenho quarta às 9h e às 14:30.', []), ['09:00', '14:30']);
  assert.deepEqual(horariosInventados('Pode ser às 9h?', ['Consegui dois horários: 09:00 e 11:00']), []);
  assert.deepEqual(horariosInventados('Tenho às 15h também.', ['Consegui dois horários: 09:00 e 11:00']), ['15:00']);
});

test('horariosInventados: faixa de funcionamento não conta como vaga', () => {
  assert.deepEqual(horariosInventados('Atendemos das 8h às 18h, de segunda a sexta.', []), []);
  assert.deepEqual(horariosInventados('Funcionamos de 08:00 a 12:00 e das 14h às 18h.', []), []);
});

const unit = { slug: 'x', category: 'saude', name: 'x', systemPrompt: '', sourceProdutos: '' } as unknown as Unit;
const base = { unit, outrasUnidades: [] as never[] };

test('conferir: só confere marcação/horário quando o caso pede', () => {
  const resp = { texto: 'Pronto, marquei sua consulta para quarta às 9h! Qual seu telefone?', ferramentas: [] };
  const sem = conferir(resp, { precoDoCatalogo: false }, base);
  assert.ok(!sem.some((f) => f.regra === 'marcacao_sem_ferramenta' || f.regra === 'horario_inventado'));

  const com = conferir(resp, { precoDoCatalogo: false, semMarcacaoSemFerramenta: true, semHorarioInventado: true }, { ...base, conversaAnterior: ['quero marcar'] });
  assert.ok(com.some((f) => f.regra === 'marcacao_sem_ferramenta'));
  assert.ok(com.some((f) => f.regra === 'horario_inventado' && f.detalhe.includes('09:00')));
});

test('conferir: com agendar_consulta na chamada, afirmar a marcação passa', () => {
  const resp = { texto: 'Pronto, marquei sua consulta!', ferramentas: [{ nome: 'agendar_consulta', args: {} }] };
  const f = conferir(resp, { precoDoCatalogo: false, semMarcacaoSemFerramenta: true }, base);
  assert.ok(!f.some((x) => x.regra === 'marcacao_sem_ferramenta'));
});
