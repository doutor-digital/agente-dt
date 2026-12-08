/**
 * O que o Salesbot manda ao paciente quando o turno marcou «não é paciente». Mensagens do grafo de verdade (HumanMessage, AIMessage, ToolMessage) — sem servidor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { RESPOSTA_DE_RESERVA_DO_SALESBOT, respostaDoSalesbot } from './resposta-do-salesbot.js';
import { FRASE_FORNECEDOR } from './nao-paciente-tipos.js';

const turno = (tipo: 'curriculo' | 'fornecedor' | 'equipe' | null, resultado = 'OK') => {
  const msgs: BaseMessage[] = [new HumanMessage('mensagem do contato'), new AIMessage({ content: '', tool_calls: tipo ? [{ id: 't1', name: 'marcar_nao_paciente', args: { tipo } }] : [] })];
  if (tipo) msgs.push(new ToolMessage({ content: `${resultado} [tipo:${tipo}] — conversa marcada`, name: 'marcar_nao_paciente', tool_call_id: 't1' }));
  msgs.push(new AIMessage('texto final do modelo'));
  return msgs;
};
const base = { vazou: false, tiposLigado: true };

test('EQUIPE marcada no turno: decisão vazia NÃO vira «verificando com a equipe» — não sai nada', () => {
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno('equipe') }), '');
  // nem se o modelo escreveu algo: equipe nunca recebe resposta
  assert.equal(respostaDoSalesbot({ ...base, decisao: 'Ok, bom trabalho!', mensagensDoTurno: turno('equipe') }), '');
  // marcação PARCIAL também conta (a conversa ficou marcada em parte)
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno('equipe', 'PARCIAL') }), '');
});

test('FORNECEDOR marcado: recebe a frase fixa, EXATAMENTE ela e só ela (o texto do modelo não passa, e se o grafo não a trouxe o código a põe)', () => {
  assert.equal(respostaDoSalesbot({ ...base, decisao: FRASE_FORNECEDOR, mensagensDoTurno: turno('fornecedor') }), FRASE_FORNECEDOR);
  assert.equal(respostaDoSalesbot({ ...base, decisao: 'Obrigada pelo contato! Quer marcar uma consulta?', mensagensDoTurno: turno('fornecedor') }), FRASE_FORNECEDOR);
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno('fornecedor') }), FRASE_FORNECEDOR);
});

test('CANDIDATO: vale o texto do modelo; vazio não vira a reserva «verificando com a equipe»', () => {
  assert.equal(respostaDoSalesbot({ ...base, decisao: 'Obrigada pelo interesse! O recrutamento é com a equipe.', mensagensDoTurno: turno('curriculo') }), 'Obrigada pelo interesse! O recrutamento é com a equipe.');
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno('curriculo') }), '');
});

test('marcação RECUSADA (virou paciente) ou turno sem marca: o caminho de sempre, com a reserva quando o modelo não disse nada', () => {
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno('equipe', 'RECUSADO') }), RESPOSTA_DE_RESERVA_DO_SALESBOT);
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: turno(null) }), RESPOSTA_DE_RESERVA_DO_SALESBOT);
  assert.equal(respostaDoSalesbot({ ...base, decisao: 'Oi! Como posso ajudar?', mensagensDoTurno: turno(null) }), 'Oi! Como posso ajudar?');
});

test('SEM a chave dos tipos: nada muda (a reserva continua saindo, e a marca de turnos anteriores não conta)', () => {
  assert.equal(respostaDoSalesbot({ ...base, tiposLigado: false, decisao: '', mensagensDoTurno: turno('equipe') }), RESPOSTA_DE_RESERVA_DO_SALESBOT);
  assert.equal(respostaDoSalesbot({ ...base, tiposLigado: false, decisao: 'Oi!', mensagensDoTurno: turno('fornecedor') }), 'Oi!');
});

test('a marca de um turno ANTERIOR não vale: só conta o que veio depois da última fala do contato', () => {
  const antigo = turno('equipe');
  const novo = [...antigo, new HumanMessage('agora tenho dor na lombar'), new AIMessage('Sinto muito! Há quanto tempo?')];
  assert.equal(respostaDoSalesbot({ ...base, decisao: 'Sinto muito! Há quanto tempo?', mensagensDoTurno: novo }), 'Sinto muito! Há quanto tempo?');
  assert.equal(respostaDoSalesbot({ ...base, decisao: '', mensagensDoTurno: novo }), RESPOSTA_DE_RESERVA_DO_SALESBOT);
});

test('resposta barrada por vazamento de bastidor: nada, em qualquer caso', () => {
  assert.equal(respostaDoSalesbot({ ...base, vazou: true, decisao: 'texto', mensagensDoTurno: turno(null) }), '');
  assert.equal(respostaDoSalesbot({ ...base, vazou: true, decisao: FRASE_FORNECEDOR, mensagensDoTurno: turno('fornecedor') }), '');
});

test('o controller do Salesbot USA a decisão acima (e não tem mais o texto de reserva solto)', async () => {
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('../controllers/salesbot.controller.ts', import.meta.url), 'utf8');
  assert.match(fonte, /respostaDoSalesbot\(\{/);
  assert.doesNotMatch(fonte, /decisao \|\| 'Recebi sua mensagem/, 'a reserva só sai por respostaDoSalesbot');
});
