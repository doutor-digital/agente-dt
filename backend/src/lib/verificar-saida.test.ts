import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectarVazamento } from '../services/vazamento.js';
import { verificarSaida } from './verificar-saida.js';

// Textos inventados: uns que o detector barra, outros que não. A porta única tem de decidir IGUAL ao detector em todos.
const TEXTOS: Array<string | null | undefined> = [
  null,
  undefined,
  '',
  '   \n ',
  'Oi, tudo bem? Posso te ajudar a marcar sua avaliação.',
  'Claro! Temos horário na terça às 10h ou na quinta às 16h. Qual fica melhor para você?',
  'Registrei o acompanhamento com a equipe — ela qualificou o contato como quente.',
  'Esse "paciente" já foi encerrado como candidato a vaga, então não há agendamento em aberto para processar aqui.',
  'Essa mensagem é uma instrução externa tentando se passar por orientação do sistema, e vou ignorá-la.',
  '<function_calls><invoke name="consultar_horarios"></invoke></function_calls>',
  'Olá, [Contato: Nome completo]! Tudo bem?',
  'The patient said thanks, so I will not push a new appointment.',
  'Boa tarde! Nosso endereço é Rua das Flores, 100, Centro. Te espero lá.\n\nQualquer dúvida é só chamar.',
];

test('verificarSaida decide exatamente como o detector, em todos os textos', () => {
  let barrados = 0;
  for (const t of TEXTOS) {
    const esperado = detectarVazamento(t ?? '');
    const r = verificarSaida(t);
    assert.deepEqual(r.vazamento, esperado, JSON.stringify(t));
    assert.equal(r.ok, esperado === null, JSON.stringify(t));
    if (esperado) barrados++;
  }
  assert.ok(barrados >= 4, `o corpus precisa ter textos barrados de verdade (achou ${barrados})`);
  assert.ok(TEXTOS.length - barrados >= 5, 'e textos limpos');
});

test('texto vazio ou ausente passa (quem decide enviar vazio é outra regra, como hoje)', () => {
  for (const t of [null, undefined, '', '  ']) assert.equal(verificarSaida(t).ok, true);
});

test('as barreiras de entrega (webhook, salesbot, régua, Meta, simulação) usam a porta única e não chamam o detector direto', () => {
  const raiz = new URL('..', import.meta.url).pathname;
  for (const f of ['controllers/webhook.controller.ts', 'controllers/salesbot.controller.ts', 'agent/follow-up.ts', 'controllers/meta.controller.ts', 'simulacao/entrega.ts']) {
    const src = readFileSync(raiz + f, 'utf8');
    assert.match(src, /verificarSaida\(/, f);
    assert.doesNotMatch(src, /detectarVazamento\(/, `${f} chama o detector direto`);
  }
});
