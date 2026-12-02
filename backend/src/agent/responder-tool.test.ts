/**
 * Resposta final estruturada (ferramenta `responder`): extração, regras de convivência com as outras ferramentas, declarações conferidas pelo
 * `validar`, e a fiação (a ferramenta só entra com a chave ligada).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AIMessage } from '@langchain/core/messages';
import { ToolNode } from '@langchain/langgraph/prebuilt';

import { TEXTO_RESPONDER_IGNORADA, criarFerramentaResponder, extrairResponder, respostaSchema, type RespostaEstruturada } from './responder-tool.js';
import { validarResposta, type EntradaDaValidacao } from './validar-resposta.js';

const ok: RespostaEstruturada = { mensagem: 'Tenho quinta às 10:30. Qual prefere?', perguntaFinal: 'Qual prefere?', afirmaMarcacao: false, horarioCitado: '10:30', pedeHumano: false };
const msg = (calls: Array<{ name: string; args: Record<string, unknown> }>) => new AIMessage({ content: 'raciocínio solto que o paciente NÃO pode ler', tool_calls: calls.map((c, i) => ({ id: `c${i}`, ...c })) });

test('sozinha e válida: vira a resposta (só a mensagem; o texto solto do modelo é descartado)', () => {
  const r = extrairResponder(msg([{ name: 'responder', args: ok }]));
  assert.equal(r.tipo, 'ok');
  if (r.tipo === 'ok') {
    assert.equal(r.resposta.mensagem, ok.mensagem);
    assert.ok(!JSON.stringify(r.resposta).includes('raciocínio'));
  }
});

test('mensagem com espaços nas pontas é aparada; vazia ou campo obrigatório faltando é inválida (a ferramenta segue como outra qualquer)', () => {
  const aparada = extrairResponder(msg([{ name: 'responder', args: { ...ok, mensagem: '  oi!  ' } }]));
  assert.equal(aparada.tipo === 'ok' && aparada.resposta.mensagem, 'oi!');
  assert.equal(extrairResponder(msg([{ name: 'responder', args: { ...ok, mensagem: '   ' } }])).tipo, 'invalida');
  assert.equal(extrairResponder(msg([{ name: 'responder', args: { mensagem: 'oi' } }])).tipo, 'invalida', 'afirmaMarcacao e pedeHumano são obrigatórios');
  assert.equal(respostaSchema.safeParse({ ...ok, perguntaFinal: undefined, horarioCitado: undefined }).success, true, 'perguntaFinal e horarioCitado são opcionais');
});

test('junto de outra ferramenta: NÃO vira resposta, e o ToolNode a recusa com a orientação certa', async () => {
  const m = msg([{ name: 'agendar_consulta', args: {} }, { name: 'responder', args: ok }]);
  assert.equal(extrairResponder(m).tipo, 'junto-de-outras');
  assert.equal(extrairResponder(msg([{ name: 'responder', args: ok }, { name: 'responder', args: ok }])).tipo, 'junto-de-outras');
  const out = (await new ToolNode([criarFerramentaResponder()]).invoke({ messages: [msg([{ name: 'responder', args: ok }])] })) as { messages: Array<{ content: string }> };
  assert.equal(out.messages[0].content, TEXTO_RESPONDER_IGNORADA);
});

test('sem chamar responder (texto puro, outras ferramentas): nada muda', () => {
  assert.equal(extrairResponder(new AIMessage('oi')).tipo, 'nao-chamou');
  assert.equal(extrairResponder(msg([{ name: 'consultar_horarios', args: {} }])).tipo, 'nao-chamou');
});

// ── o `validar` usa os campos ────────────────────────────────────────────────────────────────────────────────────────────
const PROMPT = 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.';
const AGENDA = 'Horários CONFIRMADOS com a clínica em quinta-feira, 3 de dezembro (2026-12-03): 08:00, 10:30.';
const base = (resposta: RespostaEstruturada, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao => ({
  texto: resposta.mensagem,
  resposta,
  fatos: null,
  resultadosDeFerramentas: [AGENDA],
  falasDeFora: ['quero marcar'],
  prompt: PROMPT,
  unidade: { clinicAddress: null, clinicMapUrl: null, sinal: null, conveniosAceitos: null },
  ...extra,
});
const motivos = (e: EntradaDaValidacao) => validarResposta(e).filter((a) => a.barra).map((a) => a.motivo);

test('afirmaMarcacao=true sem consulta marcada no estado nem no cartão: barra; com marcouNoCrm: passa', () => {
  const mente = { ...ok, mensagem: 'Pronto, está tudo certo para quinta! Algo mais?', perguntaFinal: 'Algo mais?', afirmaMarcacao: true, horarioCitado: undefined };
  assert.ok(motivos(base(mente)).includes('marcacao-sem-crm'));
  const fatos = { traceId: 't', marcouNoCrm: { via: 'agendar_consulta' as const, idSchedule: 1, data: '2026-12-03', hora: '10:30' } };
  assert.ok(!motivos(base(mente, { fatos })).includes('marcacao-sem-crm'));
});

test('horarioCitado que a agenda não devolveu: barra; o da lista passa', () => {
  assert.ok(motivos(base({ ...ok, mensagem: 'Tenho quinta às 16:00. Qual prefere?', horarioCitado: '16:00' })).includes('horario-fora-da-consulta'));
  assert.ok(!motivos(base(ok)).includes('horario-fora-da-consulta'));
});

test('pedeHumano=true sem pausar_ia no turno: barra; com a pausa passa', () => {
  const passa = { ...ok, mensagem: 'Vou passar para a equipe, tá?', perguntaFinal: undefined, horarioCitado: undefined, pedeHumano: true };
  assert.ok(motivos(base(passa)).includes('passa-sem-pausar'));
  assert.ok(!motivos(base(passa, { pausouNoTurno: true })).includes('passa-sem-pausar'));
});

test('se uma trava reescreveu o texto, as declarações NÃO valem (as regras de texto assumem)', () => {
  const e = base({ ...ok, afirmaMarcacao: true, mensagem: 'Pronto, marcado!' }, { texto: 'Me confirma o dia e o horário que você quer? 😊' });
  assert.ok(!motivos(e).includes('marcacao-sem-crm'));
});

test('FIAÇÃO: a ferramenta só entra com a chave ligada (atendimento E aquecimento do cache) e o texto sai só da mensagem', () => {
  const g = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  assert.match(g, /if \(respostaEstruturadaLigada\) tools\.push\(criarFerramentaResponder\(\)\);/);
  assert.match(g, /if \(respostaEstruturadaEstado\(unit\.slug\) === 'ligado'\) tools\.push\(criarFerramentaResponder\(\)\);/, 'aquecimento do cache = mesmo conjunto de tools');
  assert.match(g, /response = new AIMessage\(\{ content: ex\.resposta\.mensagem \}\);/);
  assert.equal(g.match(/criarFerramentaResponder\(\)/g)?.length, 2, 'só estes dois lugares');
});
