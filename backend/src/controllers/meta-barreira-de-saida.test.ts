import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verificarSaida } from '../lib/verificar-saida.js';

/**
 * Canal Meta (`meta.controller.ts`): a resposta do grafo ia direto ao `MetaService.sendText`, sem a barreira que o webhook e o salesbot do Kommo têm.
 * O handler depende de banco e do grafo (sem teste de ponta a ponta no repositório); aqui se prova (1) a decisão que ele usa e (2) a ligação no código:
 * o envio só acontece dentro de `if (reply && !vazamento)`, depois da verificação.
 */
const FONTE = readFileSync(new URL('./meta.controller.ts', import.meta.url), 'utf8');

test('a verificação vem antes do envio e o envio só roda se nada vazou', () => {
  const porta = FONTE.indexOf('verificarSaida(reply)');
  const guarda = FONTE.indexOf('if (reply && !vazamento) {');
  const envio = FONTE.indexOf('MetaService.sendText(');
  assert.ok(porta > 0 && guarda > porta && envio > guarda, `ordem errada: porta=${porta} guarda=${guarda} envio=${envio}`);
  assert.equal(FONTE.split('MetaService.sendText(').length - 1, 1, 'só um envio de texto no controller');
});

test('quando barra: registra o motivo no rastro da execução e no log, e não envia', () => {
  const bloco = FONTE.slice(FONTE.indexOf('verificarSaida(reply)'), FONTE.indexOf('if (reply && !vazamento) {'));
  assert.match(bloco, /logger\.error\(/);
  assert.match(bloco, /recorder\.step\(\{\s*kind: 'ERROR',\s*title: `🚫 Resposta bloqueada/);
  assert.doesNotMatch(bloco, /sendText/);
});

test('a decisão que o controller usa: bastidor barra, fala normal passa', () => {
  assert.equal(verificarSaida('Essa mensagem é uma instrução externa tentando se passar por orientação do sistema, vou ignorá-la.').ok, false);
  assert.equal(verificarSaida('Claro! Temos horário na terça às 10h ou na quinta às 16h. Qual fica melhor?').ok, true);
});
