/**
 * Thread gravado pela versão ANTIGA do LangGraph (1.4.21 + checkpoint-postgres 1.0.6, esquema v4 = produção em 03/12/2026)
 * tem que ser lido e continuado pela versão NOVA (1.7.x + checkpoint-postgres 1.2.x, esquema v5 = `checkpoint_writes.task_path`).
 *
 * Paciente com conversa aberta não pode perder o histórico no deploy. Aqui o banco sobe no esquema antigo, recebe um
 * fixture produzido pela versão antiga (`fixtures/checkpoint-legado-lg1.4.21.json`, mensagens sintéticas — como regerá-lo está
 * em `fixtures/GERAR.md`), o `setup()` novo migra e o grafo novo lê, continua e retoma um turno que caiu no meio.
 * Sem docker (ou com SEM_DOCKER=1) o arquivo é pulado e diz que pulou.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { END, START, StateGraph } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { subirPostgresDescartavel, type PostgresDescartavel } from '../lib/pg-descartavel.js';
import { AgentState } from './state.js';

const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): a leitura de checkpoint legado não foi provada contra um Postgres de verdade';

let indisponivel: string | null = null;

type Linha = Record<string, unknown>;
const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/checkpoint-legado-lg1.4.21.json', import.meta.url)), 'utf8')) as {
  checkpoints: Linha[];
  checkpoint_blobs: Linha[];
  checkpoint_writes: Linha[];
};

/** O DDL que a versão ANTIGA do PostgresSaver aplica (migrations 0..4) — copiado dela, é o que há em produção. */
const DDL_V4 = `
CREATE TABLE checkpoint_migrations (v INTEGER PRIMARY KEY);
CREATE TABLE checkpoints (
  thread_id TEXT NOT NULL, checkpoint_ns TEXT NOT NULL DEFAULT '', checkpoint_id TEXT NOT NULL, parent_checkpoint_id TEXT,
  type TEXT, checkpoint JSONB NOT NULL, metadata JSONB NOT NULL DEFAULT '{}', PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id));
CREATE TABLE checkpoint_blobs (
  thread_id TEXT NOT NULL, checkpoint_ns TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL, version TEXT NOT NULL, type TEXT NOT NULL,
  blob BYTEA, PRIMARY KEY (thread_id, checkpoint_ns, channel, version));
CREATE TABLE checkpoint_writes (
  thread_id TEXT NOT NULL, checkpoint_ns TEXT NOT NULL DEFAULT '', checkpoint_id TEXT NOT NULL, task_id TEXT NOT NULL, idx INTEGER NOT NULL,
  channel TEXT NOT NULL, type TEXT, blob BYTEA NOT NULL, PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx));
INSERT INTO checkpoint_migrations (v) VALUES (0),(1),(2),(3),(4);
`;

const lit = (v: unknown) => (v === null || v === undefined ? 'NULL' : `$q$${typeof v === 'string' ? v : JSON.stringify(v)}$q$`);
function sqlDoFixture(): string {
  const out: string[] = [];
  for (const r of fixture.checkpoints)
    out.push(`INSERT INTO checkpoints VALUES (${lit(r.thread_id)},${lit(r.checkpoint_ns)},${lit(r.checkpoint_id)},${lit(r.parent_checkpoint_id)},${lit(r.type)},${lit(r.checkpoint)}::jsonb,${lit(r.metadata)}::jsonb);`);
  for (const r of fixture.checkpoint_blobs)
    out.push(`INSERT INTO checkpoint_blobs VALUES (${lit(r.thread_id)},${lit(r.checkpoint_ns)},${lit(r.channel)},${lit(r.version)},${lit(r.type)},${r.blob === null ? 'NULL' : `decode(${lit(r.blob)},'base64')`});`);
  for (const r of fixture.checkpoint_writes)
    out.push(`INSERT INTO checkpoint_writes (thread_id,checkpoint_ns,checkpoint_id,task_id,idx,channel,type,blob) VALUES (${lit(r.thread_id)},${lit(r.checkpoint_ns)},${lit(r.checkpoint_id)},${lit(r.task_id)},${r.idx},${lit(r.channel)},${lit(r.type)},decode(${lit(r.blob)},'base64'));`);
  return out.join('\n');
}

let pg: PostgresDescartavel;
const savers: PostgresSaver[] = [];
let seq = 0;

before(async () => {
  if (PULAR) return;
  try {
    pg = await subirPostgresDescartavel('pg-ckpt');
    // Banco-modelo: o estado de PRODUÇÃO de hoje (esquema v4 + fixture da versão antiga). Cada teste clona o seu a partir dele.
    pg.psql('CREATE DATABASE legado');
    pg.psql(DDL_V4, 'legado');
    pg.psql(sqlDoFixture(), 'legado');
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): checkpoint legado NÃO provado`;
  }
});

after(async () => {
  if (PULAR) return;
  await Promise.all(savers.map((x) => x.end().catch(() => undefined)));
  if (pg) spawnSync('docker', ['rm', '-f', pg.nome], { stdio: 'ignore' });
});

/** Banco só do teste, clonado do estado de produção (v4 + fixture). Nenhum teste depende de outro nem da ordem. */
function bancoLegado(): { banco: string; psql: (sql: string) => string; saver: PostgresSaver } {
  exige();
  const banco = `t${++seq}`;
  pg.psql(`CREATE DATABASE ${banco} TEMPLATE legado`);
  const saver = PostgresSaver.fromConnString(pg.url(banco));
  savers.push(saver);
  return { banco, psql: (sql) => pg.psql(sql, banco), saver };
}

/** O mesmo banco já migrado pelo `setup()` NOVO — é o que o grafo encontra depois do deploy. */
async function bancoMigrado() {
  const b = bancoLegado();
  await b.saver.setup();
  return b;
}

const cfg = (thread: string) => ({ configurable: { thread_id: thread }, recursionLimit: 24 });
const A = 'unit-fixture-lead-1';
const B = 'unit-fixture-lead-2';

function exige(): void {
  assert.equal(indisponivel, null, indisponivel ?? '');
}

test('o banco de partida é o de produção: esquema v4, sem task_path', { skip: PULAR }, () => {
  const { psql } = bancoLegado();
  assert.equal(psql('SELECT string_agg(v::text, \',\' ORDER BY v) FROM checkpoint_migrations'), '0,1,2,3,4');
  assert.equal(psql("SELECT count(*) FROM information_schema.columns WHERE table_name='checkpoint_writes' AND column_name='task_path'"), '0');
  assert.ok(fixture.checkpoint_writes.length > 0 && fixture.checkpoints.length > 0);
});

test('setup() novo aplica SÓ a migration 5 (task_path, aditiva), sem perder linha, e é idempotente', { skip: PULAR }, async () => {
  const { psql, saver } = bancoLegado();
  const antes = psql('SELECT (SELECT count(*) FROM checkpoints)||\',\'||(SELECT count(*) FROM checkpoint_blobs)||\',\'||(SELECT count(*) FROM checkpoint_writes)');
  await saver.setup();
  await saver.setup();
  assert.equal(psql('SELECT string_agg(v::text, \',\' ORDER BY v) FROM checkpoint_migrations'), '0,1,2,3,4,5');
  const depois = psql('SELECT (SELECT count(*) FROM checkpoints)||\',\'||(SELECT count(*) FROM checkpoint_blobs)||\',\'||(SELECT count(*) FROM checkpoint_writes)');
  assert.equal(depois, antes, 'o setup() mexeu na quantidade de linhas');
  assert.equal(psql("SELECT column_default||'|'||is_nullable FROM information_schema.columns WHERE table_name='checkpoint_writes' AND column_name='task_path'"), "''::text|NO");
  assert.equal(psql("SELECT count(*) FROM checkpoint_writes WHERE task_path <> ''"), '0', 'as linhas antigas ficam com task_path vazio');
});

test('thread gravado pela versão antiga: histórico, ferramentas e campos do estado lidos inteiros', { skip: PULAR }, async () => {
  const { saver } = await bancoMigrado();
  const t = await saver.getTuple(cfg(A));
  assert.ok(t, 'o thread sumiu');
  const cv = t.checkpoint.channel_values as { messages: BaseMessage[]; leadId: number; traceId: string; decision: string; flowVersion: number; leadSnapshot: { name: string } };
  const m = cv.messages;
  assert.deepEqual(m.map((x) => x.getType()), ['human', 'ai', 'tool', 'ai', 'human', 'ai', 'tool', 'ai']);
  assert.ok(m[0] instanceof HumanMessage && m[0].content === 'Oi, quero marcar uma avaliação');
  assert.ok(m[1] instanceof AIMessage && m[1].tool_calls?.[0]?.name === 'consultar_horarios' && m[1].tool_calls[0].id === 'toolu_01');
  assert.ok(m[2] instanceof ToolMessage && m[2].tool_call_id === 'toolu_01' && m[2].content === 'Horários: 09:00, 10:00');
  assert.deepEqual(m[3].content, [{ type: 'text', text: 'resposta 2' }]);
  assert.deepEqual(m[7].content, [{ type: 'text', text: 'resposta 4' }]);
  assert.ok(m.every((x) => typeof x.id === 'string' && x.id.length > 0), 'toda mensagem tem id (o reducer depende dele)');
  assert.equal(cv.leadId, 4242);
  assert.equal(cv.flowVersion, 1);
  assert.equal(cv.decision, 'consultar');
  assert.equal(cv.leadSnapshot.name, 'Paciente Teste');
  const historico: string[] = [];
  for await (const c of saver.list(cfg(A))) historico.push(c.checkpoint.id);
  assert.equal(historico.length, fixture.checkpoints.filter((c) => c.thread_id === A).length, 'o histórico de checkpoints (viagem no tempo) ficou inteiro');
});

test('turno novo sobre thread antigo: o histórico anterior segue intacto e cresce', { skip: PULAR }, async () => {
  const { psql, saver } = await bancoMigrado();
  const antes = ((await saver.getTuple(cfg(A)))!.checkpoint.channel_values as { messages: BaseMessage[] }).messages;
  const grafo = new StateGraph(AgentState)
    .addNode('agent', async (s: { messages: BaseMessage[] }) => ({ messages: [new AIMessage(`vi ${s.messages.length} mensagens`)] }))
    .addEdge(START, 'agent')
    .addEdge('agent', END)
    .compile({ checkpointer: saver });
  const r = await grafo.invoke({ messages: [new HumanMessage('e às 10h?')] }, cfg(A));
  assert.equal(r.messages.length, antes.length + 2);
  assert.deepEqual(r.messages.slice(0, antes.length).map((x) => [x.id, x.getType(), JSON.stringify(x.content)]), antes.map((x) => [x.id, x.getType(), JSON.stringify(x.content)]));
  assert.equal(r.messages.at(-1)?.content, `vi ${antes.length + 1} mensagens`);
  assert.equal(r.leadId, 4242, 'campos do estado sobrevivem ao turno novo');
  const gravado = (await saver.getTuple(cfg(A)))!;
  assert.equal(gravado.parentConfig?.configurable?.checkpoint_id !== undefined, true);
  const legadas = fixture.checkpoint_writes.filter((w) => w.thread_id === A).length;
  assert.equal(psql(`SELECT count(*) FROM checkpoint_writes WHERE thread_id='${A}' AND task_path = ''`), String(legadas), 'as escritas antigas seguem com task_path vazio');
  assert.ok(Number(psql(`SELECT count(*) FROM checkpoint_writes WHERE thread_id='${A}' AND task_path <> ''`)) > 0, 'as escritas do turno novo gravam o task_path');
});

test('turno que caiu no meio (escrita pendente gravada pela versão antiga) é retomado sem perder nem duplicar', { skip: PULAR }, async () => {
  const { saver } = await bancoMigrado();
  const pendente = await saver.getTuple(cfg(B));
  assert.ok(pendente);
  assert.ok((pendente.pendingWrites ?? []).some(([, canal]) => canal === 'messages'), 'a escrita do nó que concluiu tem que estar pendente');
  // Mesmo grafo do fixture, agora com o nó que caía já consertado: retomar com invoke(null) roda só o que faltava.
  const grafo = new StateGraph(AgentState)
    .addNode('a', async () => ({ messages: [new AIMessage('a concluiu — NÃO PODE rodar de novo')] }))
    .addNode('b', async () => ({ messages: [new AIMessage('b agora ok')] }))
    .addEdge(START, 'a')
    .addEdge(START, 'b')
    .addEdge('a', END)
    .addEdge('b', END)
    .compile({ checkpointer: saver });
  const r = await grafo.invoke(null, cfg(B));
  const textos = r.messages.map((x) => String(x.content));
  assert.equal(textos.filter((t) => t === 'a concluiu').length, 1, 'o que o nó a escreveu antes de a conversa cair vale uma vez só');
  assert.ok(!textos.some((t) => t.includes('NÃO PODE')), 'o nó que já tinha concluído não pode rodar de novo');
  assert.equal(textos.filter((t) => t === 'b agora ok').length, 1);
  assert.equal(textos[0], 'Bom dia');
});
