/**
 * O turno do Salesbot (`rodarTurnoDoSalesbot`) com um GRAFO DE MENTIRA: o que o contato recebe quando o turno marca «não é paciente» (equipe = nada; fornecedor = a frase fixa
 * 1 vez) e quando o grafo LANÇA erro depois da marcação (o catch não pode mandar a desculpa a funcionário nem uma 2ª frase a fornecedor).
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

process.env.DATABASE_URL ??= 'postgresql://t:t@localhost:5432/t';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { rodarTurnoDoSalesbot } = await import('./salesbot.controller.js');
const { RESPOSTA_DE_FALHA_DO_SALESBOT, RESPOSTA_DE_RESERVA_DO_SALESBOT } = await import('../lib/resposta-do-salesbot.js');
const { lembrarNaoPacienteDoTurno } = await import('../lib/nao-paciente-do-turno.js');
const { FRASE_FORNECEDOR } = await import('../lib/nao-paciente-tipos.js');
const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('../lib/automacoes-estado.js');

const VAR = 'NAO_PACIENTE_TIPOS_SLUGS';
const antes = process.env[VAR];
beforeEach(() => {
  _semearParaTeste([]); // sem ir ao banco: nenhuma linha gravada, vale a variável de ambiente
  process.env[VAR] = 'doutor-hernia-taubate';
});
afterEach(() => {
  _esquecerOBancoParaTeste();
  if (antes === undefined) delete process.env[VAR];
  else process.env[VAR] = antes;
});

const unit = { id: 'u1', slug: 'doutor-hernia-taubate', spineBookingRequiresPayment: false } as unknown as Unit;
let n = 0;

function marcado(tipo: 'curriculo' | 'fornecedor' | 'equipe' | null, texto: string): BaseMessage[] {
  const msgs: BaseMessage[] = [new HumanMessage('mensagem do contato'), new AIMessage({ content: '', tool_calls: tipo ? [{ id: 't1', name: 'marcar_nao_paciente', args: { tipo, leadId: 7 } }] : [] })];
  if (tipo) msgs.push(new ToolMessage({ content: `OK [tipo:${tipo}] — marcado`, name: 'marcar_nao_paciente', tool_call_id: 't1' }));
  msgs.push(new AIMessage(texto));
  return msgs;
}

function montar(grafo: { decision?: string; messages?: BaseMessage[]; lanca?: Error }) {
  const guardadas: Array<{ role: string; content: string }> = [];
  const passos: string[] = [];
  const traceId = `trace-teste-${++n}`;
  const deps = {
    construirGrafo: (async () => ({
      invoke: async () => {
        if (grafo.lanca) throw grafo.lanca;
        return { decision: grafo.decision ?? '', messages: grafo.messages ?? [] };
      },
    })) as never,
    blocoOficial: (async () => '') as never,
    entregarAnexos: (async () => undefined) as never,
    travar: (async () => null) as never,
    guardar: (async (a: { role: string; content: string }) => {
      guardadas.push({ role: a.role, content: a.content });
    }) as never,
  };
  const recorder = { traceId, step: async (s: { kind: string }) => void passos.push(s.kind), finalize: async () => undefined };
  const rodar = () =>
    rodarTurnoDoSalesbot(
      { unit, leadId: '7', trace: { id: traceId }, conv: { id: 'c1' } as never, recorder: recorder as never, message: 'oi', humanMessage: 'oi', msgsOficiais: undefined as never, leiturasParaEntregar: [] as never, inicioDoTurno: Date.now(), requestStart: performance.now() },
      deps,
    );
  return { rodar, guardadas, passos, traceId };
}

test('EQUIPE marcada no turno, o grafo devolve decisão vazia: NADA sai (nem «verificando com a equipe»), e nada é guardado como fala da Sofia', async () => {
  const t = montar({ decision: '', messages: marcado('equipe', 'texto que o modelo escreveu e não vale') });
  const r = await t.rodar();
  assert.equal(r.ok, true);
  assert.equal(r.reply, '');
  assert.deepEqual(t.guardadas, []);
});

test('FORNECEDOR marcado: sai a frase fixa EXATAMENTE 1 vez e nada além (mesmo se o grafo trouxe outro texto ou nada)', async () => {
  for (const decision of [FRASE_FORNECEDOR, '', 'Obrigada! Quer marcar uma consulta?']) {
    const t = montar({ decision, messages: marcado('fornecedor', decision) });
    const r = await t.rodar();
    assert.equal(r.reply, FRASE_FORNECEDOR, `decisão «${decision}»`);
    assert.deepEqual(t.guardadas, [{ role: 'assistant', content: FRASE_FORNECEDOR }], 'guardada uma vez só');
  }
});

test('turno sem marca e decisão vazia: a reserva de sempre; com texto: o texto', async () => {
  assert.equal((await montar({ decision: '', messages: marcado(null, '') }).rodar()).reply, RESPOSTA_DE_RESERVA_DO_SALESBOT);
  assert.equal((await montar({ decision: 'Oi! Como posso ajudar?', messages: marcado(null, 'x') }).rodar()).reply, 'Oi! Como posso ajudar?');
});

test('o GRAFO LANÇA erro DEPOIS de marcar equipe: o catch não manda a desculpa ao funcionário', async () => {
  const t = montar({ lanca: new Error('modelo caiu') });
  lembrarNaoPacienteDoTurno(t.traceId, 'equipe');
  const r = await t.rodar();
  assert.equal(r.reply, '');
  assert.equal(r.ok, false, 'o grafo falhou: o registro e o retorno seguem dizendo isso');
  assert.equal(r.silencioso, true, 'mas não sai texto nenhum');
  assert.equal(r.error, 'modelo caiu', 'o erro segue no retorno e no registro');
  assert.deepEqual(t.guardadas, []);
});

test('o GRAFO LANÇA erro DEPOIS de marcar fornecedor: o catch não manda uma 2ª frase', async () => {
  const t = montar({ lanca: new Error('modelo caiu') });
  lembrarNaoPacienteDoTurno(t.traceId, 'fornecedor');
  assert.equal((await t.rodar()).reply, '');
});

test('o grafo lança erro sem marca, ou com candidato, ou com a chave DESLIGADA: a desculpa de sempre (ok:false)', async () => {
  const a = montar({ lanca: new Error('x') });
  const ra = await a.rodar();
  assert.equal(ra.reply, RESPOSTA_DE_FALHA_DO_SALESBOT);
  assert.equal(ra.ok, false);
  const b = montar({ lanca: new Error('x') });
  lembrarNaoPacienteDoTurno(b.traceId, 'curriculo');
  assert.equal((await b.rodar()).reply, RESPOSTA_DE_FALHA_DO_SALESBOT);
  delete process.env[VAR];
  const c = montar({ lanca: new Error('x') });
  lembrarNaoPacienteDoTurno(c.traceId, 'equipe');
  assert.equal((await c.rodar()).reply, RESPOSTA_DE_FALHA_DO_SALESBOT, 'sem a chave: igual a hoje');
});
