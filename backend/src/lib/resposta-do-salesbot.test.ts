/**
 * O que o Salesbot manda ao paciente quando o turno marcou «não é paciente». Mensagens do grafo de verdade (HumanMessage, AIMessage, ToolMessage) — sem servidor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { decisaoComNaoPaciente, RESPOSTA_DE_FALHA_DO_SALESBOT, RESPOSTA_DE_RESERVA_DO_SALESBOT, motivoDeCalarNoSalesbot, respostaDeFalhaDoSalesbot, respostaDoSalesbot } from './resposta-do-salesbot.js';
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

test('catch do Salesbot: equipe ou fornecedor marcado no turno + chave ligada = nada; candidato, sem marca ou chave desligada = a frase de sempre', () => {
  for (const tipo of ['equipe', 'fornecedor'] as const) {
    assert.equal(respostaDeFalhaDoSalesbot({ tiposLigado: true, tipoMarcado: tipo }), '', tipo);
    assert.equal(respostaDeFalhaDoSalesbot({ tiposLigado: false, tipoMarcado: tipo }), RESPOSTA_DE_FALHA_DO_SALESBOT, `${tipo} sem a chave: como antes`);
  }
  assert.equal(respostaDeFalhaDoSalesbot({ tiposLigado: true, tipoMarcado: 'curriculo' }), RESPOSTA_DE_FALHA_DO_SALESBOT);
  assert.equal(respostaDeFalhaDoSalesbot({ tiposLigado: true, tipoMarcado: null }), RESPOSTA_DE_FALHA_DO_SALESBOT);
});

test('porta no Salesbot: RH, telefone já marcado e número interno calam SÓ com a chave ligada e porta no estado ligado; paciente em tratamento, seco e erro da porta seguem como antes', () => {
  const calar = (motivo: string, estado = 'ligado') => ({ estado, decisao: { calar: true, motivo, detalhe: 'x' } }) as never;
  assert.equal(motivoDeCalarNoSalesbot(calar('equipe_rh'), true), 'equipe_rh');
  assert.equal(motivoDeCalarNoSalesbot(calar('nao_paciente'), true), 'nao_paciente');
  assert.equal(motivoDeCalarNoSalesbot(calar('equipe_rh'), false), null, 'sem a chave: igual a hoje');
  assert.equal(motivoDeCalarNoSalesbot(calar('numero_interno'), true), 'numero_interno');
  assert.equal(motivoDeCalarNoSalesbot(calar('paciente_em_tratamento'), true), null);
  assert.equal(motivoDeCalarNoSalesbot(calar('equipe_rh', 'seco'), true), null, 'só no papel não cala');
  assert.equal(motivoDeCalarNoSalesbot({ estado: 'ligado', decisao: { calar: false } } as never, true), null);
  assert.equal(motivoDeCalarNoSalesbot(null, true), null, 'a porta falhou: a Sofia segue como sempre');
});

// A QUEDA do modelo depois da marcação (webhook): os 3 retornos do grafo (`respostaIndisponivel`, teto de gasto, `errorHandler` do nó) acrescentam o texto de «instabilidade»
// DEPOIS da ferramenta e devolvem `decision` com ele, antes da troca por tipo. O webhook corrige na saída (`decisaoComNaoPaciente`).
const INSTABILIDADE = 'Tive uma instabilidade aqui e já te respondo, tá? 🙏';
const TETO = 'Vou pedir para a equipe continuar este atendimento com você.';
const QUEDAS: Array<[string, string]> = [
  ['modelo fora (respostaIndisponivel)', INSTABILIDADE],
  ['teto de gasto do turno', TETO],
  ['errorHandler do nó (retentativas esgotadas)', INSTABILIDADE],
];
for (const [nome, texto] of QUEDAS) {
  test(`queda do modelo depois da marcação — ${nome}: equipe = nada; fornecedor = a frase fixa no lugar do texto de queda`, () => {
    const msgs = (tipo: 'equipe' | 'fornecedor') => [...turno(tipo).slice(0, -1), new AIMessage(texto)];
    assert.equal(decisaoComNaoPaciente({ decisao: texto, mensagensDoTurno: msgs('equipe'), tiposLigado: true }), '');
    assert.equal(decisaoComNaoPaciente({ decisao: texto, mensagensDoTurno: msgs('fornecedor'), tiposLigado: true }), FRASE_FORNECEDOR);
  });
}

test('queda do modelo SEM marca, candidato, ou chave desligada: o texto de queda segue como era; caminho normal é idempotente', () => {
  const base = [...turno(null).slice(0, -1), new AIMessage(INSTABILIDADE)];
  assert.equal(decisaoComNaoPaciente({ decisao: INSTABILIDADE, mensagensDoTurno: base, tiposLigado: true }), INSTABILIDADE);
  assert.equal(decisaoComNaoPaciente({ decisao: INSTABILIDADE, mensagensDoTurno: [...turno('curriculo').slice(0, -1), new AIMessage(INSTABILIDADE)], tiposLigado: true }), INSTABILIDADE);
  assert.equal(decisaoComNaoPaciente({ decisao: INSTABILIDADE, mensagensDoTurno: [...turno('equipe').slice(0, -1), new AIMessage(INSTABILIDADE)], tiposLigado: false }), INSTABILIDADE);
  assert.equal(decisaoComNaoPaciente({ decisao: FRASE_FORNECEDOR, mensagensDoTurno: turno('fornecedor'), tiposLigado: true }), FRASE_FORNECEDOR);
  assert.equal(decisaoComNaoPaciente({ decisao: '', mensagensDoTurno: turno('equipe'), tiposLigado: true }), '');
});
