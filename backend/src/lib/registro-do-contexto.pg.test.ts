/**
 * Registro da montagem de contexto contra um Postgres DE VERDADE (descartável, subido por docker; sem docker o arquivo é pulado e diz que pulou).
 *
 * Prova o que o teste com banco falso não prova:
 *  - o compositor REAL do Kommo (`composeSystemPromptPartsForUnit`) com um coletor: cada fonte anotada com a situação certa (memória herdada de unidade irmã,
 *    base de conhecimento desligada, consulta desligada…), o tamanho do prompt e a duração da montagem;
 *  - a linha é gravada de verdade (o schema do Prisma aceita o que o coletor produz) e a leitura isola por unidade;
 *  - as `llm_calls` ligam ao registro: pelo `trace_id` (Kommo) e pela coluna nova `contexto_registro_id` (Atende), sempre dentro da unidade;
 *  - a API de leitura só abre para SUPER_ADMIN;
 *  - memória do lead que LANÇA (a tabela some): a fonte vira «falhou», o prompt sai igual e o turno segue.
 * Dados inventados.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { protegerContainer } from './pg-descartavel.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): o registro do contexto NÃO foi provado contra um Postgres de verdade';

const nome = `pg-ctx-${randomUUID().slice(0, 8)}`;
let prisma: typeof import('./prisma.js').prisma;
let indisponivel: string | null = null;

before(async () => {
  if (PULAR) return;
  try {
    execFileSync('docker', ['run', '-d', '--rm', '--name', nome, '-e', 'POSTGRES_PASSWORD=x', '-p', '127.0.0.1::5432', 'postgres:16-alpine'], { stdio: 'ignore' });
    protegerContainer(nome);
    const porta = execFileSync('docker', ['port', nome, '5432/tcp']).toString().trim().split('\n')[0].split(':').pop();
    for (let i = 0; ; i++) {
      const r = spawnSync('docker', ['exec', nome, 'psql', '-U', 'postgres', '-tAc', 'select 1'], { stdio: 'ignore' });
      if (r.status === 0) break;
      if (i > 60) throw new Error('postgres descartável não subiu em 30 s');
      await new Promise((r2) => setTimeout(r2, 500));
    }
    process.env.DATABASE_URL = `postgresql://postgres:x@127.0.0.1:${porta}/postgres`;
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], { cwd: BACKEND, env: process.env, stdio: 'ignore' });
    ({ prisma } = await import('./prisma.js'));
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): o registro do contexto NÃO foi provado`;
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  }
});

after(async () => {
  if (PULAR) return;
  await prisma?.$disconnect().catch(() => undefined);
  spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
});

const pular = (ctx: { skip: (m: string) => void }) => {
  if (indisponivel) ctx.skip(indisponivel);
  return !!indisponivel;
};
const fonte = (linha: { fontes?: unknown } | Record<string, any>, n: string) => (linha.fontes as Array<Record<string, any>>).find((f) => f.fonte === n);

let unidadeA: import('@prisma/client').Unit;
let unidadeB: import('@prisma/client').Unit;
let irma: import('@prisma/client').Unit;

test('o compositor REAL do Kommo com coletor: cada fonte com a situação certa, tamanho do prompt e duração da montagem', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { composeSystemPromptPartsForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  // duas unidades na MESMA conta do Kommo (a memória de uma vale para a outra) e uma terceira, de outra conta
  unidadeA = await prisma.unit.create({ data: { slug: 'ctx-a', name: 'Clínica A', kommoSubdomain: 'conta-ctx' } });
  irma = await prisma.unit.create({ data: { slug: 'ctx-a-resgate', name: 'Clínica A Resgate', kommoSubdomain: 'conta-ctx' } });
  unidadeB = await prisma.unit.create({ data: { slug: 'ctx-b', name: 'Clínica B', kommoSubdomain: 'conta-outra' } });
  await prisma.leadMemory.create({ data: { unitId: irma.id, leadId: '111', summary: 'resumo inventado', facts: { queixa: 'lombar', cidade: 'Exemplópolis' } } });
  await prisma.unitLesson.create({ data: { unitId: unidadeA.id, content: 'regra inventada', enabled: true } });

  const c = new ColetorDoContexto({ unitId: unidadeA.id, slug: unidadeA.slug, canal: 'kommo', threadId: 'unit-ctx-a-lead-111', traceId: 'trace-ctx-1' });
  const partes = await composeSystemPromptPartsForUnit({ unit: unidadeA, userMessage: 'quanto custa a consulta?', isFirstTurn: false, leadId: 111, coletor: c });
  assert.ok(partes.cacheable.length > 0);
  const linha = c.paraGravar() as { fontes: unknown; caracteresPrefixo: number; caracteresDinamico: number; montagemMs: number; faltas: string[] };
  assert.equal(linha.caracteresPrefixo, partes.cacheable.length);
  assert.equal(linha.caracteresDinamico, partes.dynamic.length);
  assert.ok(linha.montagemMs >= 0);
  const memoria = fonte(linha, 'memoria_do_lead')!;
  assert.equal(memoria.situacao, 'usada');
  assert.equal(memoria.detalhe, 'herdada_de_unidade_irma', 'a memória veio da unidade irmã (mesma conta do Kommo)');
  assert.equal(memoria.quantidade, 2);
  assert.ok(memoria.idade_do_dado_s >= 0 && memoria.idade_do_dado_s < 60);
  assert.equal(fonte(linha, 'modelos_de_mensagem')!.situacao, 'vazia');
  assert.equal(fonte(linha, 'base_de_conhecimento')!.situacao, 'desligada', 'a unidade não tem chave de embedding');
  assert.equal(fonte(linha, 'consulta_do_lead')!.situacao, 'desligada', 'a unidade não tem franquia ligada');
  assert.equal(fonte(linha, 'paciente_na_franquia')!.situacao, 'desligada');
  assert.ok(fonte(linha, 'conversa_com_outra_sofia'), 'a conversa com outra Sofia foi lida (vazia: a irmã não falou)');
  assert.equal(fonte(linha, 'conversa_com_outra_sofia')!.situacao, 'vazia');
  assert.ok(fonte(linha, 'etapa_do_cartao'));
  assert.ok(fonte(linha, 'licoes'));
  assert.deepEqual(linha.faltas, [], 'nada falhou nem foi cortado');
});

test('o coletor NÃO muda o prompt: o texto montado com e sem coletor é byte a byte o mesmo', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { composeSystemPromptPartsForUnit, composeSystemPromptForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const agora = new Date('2026-12-10T15:00:00Z');
  const base = { unit: unidadeA, userMessage: 'quanto custa a consulta?', isFirstTurn: false, leadId: 111, agora };
  const sem = await composeSystemPromptPartsForUnit(base);
  const com = await composeSystemPromptPartsForUnit({ ...base, coletor: new ColetorDoContexto({ unitId: unidadeA.id, slug: unidadeA.slug, canal: 'kommo' }) });
  assert.deepEqual(com, sem);
  const semTexto = await composeSystemPromptForUnit(base);
  const comTexto = await composeSystemPromptForUnit({ ...base, coletor: new ColetorDoContexto({ unitId: unidadeA.id, slug: unidadeA.slug, canal: 'kommo' }) });
  assert.equal(comTexto, semTexto);
});

test('grava de verdade, lê por unidade e período, isola uma unidade da outra, e liga as chamadas ao modelo (trace no Kommo, coluna nova no Atende)', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const { listarRegistros, detalheDoRegistro } = await import('./registro-do-contexto-leitura.js');
  const banco = prisma as unknown as import('./registro-do-contexto-leitura.js').BancoDeLeitura;

  // Kommo, unidade A
  const k = new ColetorDoContexto({ unitId: unidadeA.id, slug: unidadeA.slug, canal: 'kommo', threadId: 'unit-ctx-a-lead-111', traceId: 'trace-ctx-1' });
  k.historico(70, 50, { primeiroTurno: false });
  k.tamanhos(1000, 200);
  await k.gravar();
  // Atende, unidade B (conta 7, caixa 2, conversa 12)
  const at = new ColetorDoContexto({ unitId: unidadeB.id, slug: unidadeB.slug, canal: 'chatwoot', chatwoot: { conta: 7, caixa: 2, conversa: 12 } });
  at.fonte('chatwoot_falas', { situacao: 'cortada', quantidade: 24, total: 60, detalhe: 'teto_de_falas' });
  await at.gravar();

  // as chamadas ao modelo: do trace (Kommo), do registro (Atende) e uma de OUTRA unidade com o mesmo trace (não pode aparecer)
  const chamada = (o: Record<string, unknown>) => prisma.llmCall.create({ data: { provider: 'openai', model: 'modelo-inventado', promptTokens: 100, completionTokens: 10, totalTokens: 110, costUsd: 0.01, latencyMs: 50, ...o } as never });
  await chamada({ unitId: unidadeA.id, traceId: null });
  const trace = await prisma.executionTrace.create({ data: { id: 'trace-ctx-1', unitId: unidadeA.id, threadId: 'unit-ctx-a-lead-111', leadId: '111', input: {} } });
  await chamada({ unitId: unidadeA.id, traceId: trace.id });
  await chamada({ unitId: unidadeA.id, traceId: trace.id });
  await chamada({ unitId: unidadeB.id, contextoRegistroId: at.id });
  await chamada({ unitId: unidadeB.id, contextoRegistroId: at.id });
  await chamada({ unitId: unidadeA.id, contextoRegistroId: at.id }); // mesmo id de registro, unidade ERRADA: não entra

  const daA = await listarRegistros(banco, { unitId: unidadeA.id, limite: 50 });
  assert.equal(daA.registros.length, 1);
  assert.equal(daA.registros[0]!.id, k.id);
  assert.equal(daA.registros[0]!.unitId, unidadeA.id);
  const daB = await listarRegistros(banco, { unitId: unidadeB.id, limite: 50 });
  assert.deepEqual(daB.registros.map((r) => r.id), [at.id], 'a unidade B só vê o dela');
  // por conversa
  assert.equal((await listarRegistros(banco, { unitId: unidadeB.id, conta: 7, conversa: 12, limite: 5 })).registros.length, 1);
  assert.equal((await listarRegistros(banco, { unitId: unidadeB.id, conta: 7, conversa: 13, limite: 5 })).registros.length, 0);
  assert.equal((await listarRegistros(banco, { unitId: unidadeA.id, conta: 7, conversa: 12, limite: 5 })).registros.length, 0, 'a conversa 12 da unidade B não aparece na A');
  assert.equal((await listarRegistros(banco, { unitId: unidadeA.id, threadId: 'unit-ctx-a-lead-111', limite: 5 })).registros.length, 1);
  assert.equal((await listarRegistros(banco, { unitId: unidadeB.id, threadId: 'unit-ctx-a-lead-111', limite: 5 })).registros.length, 0, 'o thread da A não aparece na B');
  // por período
  const agora = Date.now();
  assert.equal((await listarRegistros(banco, { unitId: unidadeA.id, de: new Date(agora - 60_000), ate: new Date(agora + 60_000), limite: 5 })).registros.length, 1);
  assert.equal((await listarRegistros(banco, { unitId: unidadeA.id, de: new Date(agora + 3_600_000), limite: 5 })).registros.length, 0);
  assert.equal((await listarRegistros(banco, { unitId: unidadeA.id, canal: 'chatwoot', limite: 5 })).registros.length, 0);

  // o detalhe: Kommo pelo trace, Atende pela coluna nova
  const dk = await detalheDoRegistro(banco, k.id);
  assert.equal(dk!.chamadas.length, 2);
  assert.ok(dk!.chamadas.every((c) => c.model === 'modelo-inventado' && c.costUsd === 0.01));
  assert.ok(!('requestBody' in dk!.chamadas[0]!), 'o texto das mensagens não vem no detalhe');
  const da = await detalheDoRegistro(banco, at.id);
  assert.equal(da!.chamadas.length, 2, 'só as chamadas da unidade B com o id do registro');
  assert.equal(fonte(da!.registro, 'chatwoot_falas')!.detalhe, 'teto_de_falas');
  assert.equal(await detalheDoRegistro(banco, 'nao-existe'), null);
});

test('a API de leitura: só SUPER_ADMIN; unitId obrigatório; filtros e detalhe', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const express = (await import('express')).default;
  const { requireSuperAdmin } = await import('../middleware/auth.js');
  const { listarContextoRegistrosHandler, detalheDoContextoRegistroHandler } = await import('../controllers/contexto-registros.controller.js');
  let papel: string | null = 'SUPER_ADMIN';
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = papel ? { role: papel, unitId: unidadeA.id } : undefined;
    next();
  });
  app.get('/contexto-registros', requireSuperAdmin, listarContextoRegistrosHandler);
  app.get('/contexto-registros/:id', requireSuperAdmin, detalheDoContextoRegistroHandler);
  const servidor = app.listen(0, '127.0.0.1');
  await new Promise<void>((ok) => servidor.once('listening', ok));
  try {
    const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const get = async (caminho: string) => {
      const r = await fetch(`${base}${caminho}`);
      return { status: r.status, corpo: (await r.json()) as any };
    };
    assert.equal((await get('/contexto-registros')).status, 400, 'sem unidade não há consulta');
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&canal=outro`)).status, 400);
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&de=ontem`)).status, 400);
    const lista = await get(`/contexto-registros?unitId=${unidadeA.id}&threadId=unit-ctx-a-lead-111`);
    assert.equal(lista.status, 200);
    assert.equal(lista.corpo.registros.length, 1);
    const d = await get(`/contexto-registros/${lista.corpo.registros[0].id}`);
    assert.equal(d.status, 200);
    assert.equal(d.corpo.chamadas.length, 2);
    assert.equal((await get('/contexto-registros/nao-existe')).status, 404);
    papel = 'UNIT_ADMIN';
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}`)).status, 403, 'administrador de unidade não lê o registro');
    assert.equal((await get(`/contexto-registros/${lista.corpo.registros[0].id}`)).status, 403);
    papel = null;
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}`)).status, 401);
  } finally {
    servidor.close();
  }
  // a rota está de fato registrada atrás do `requireSuperAdmin`
  const { readFileSync } = await import('node:fs');
  const rotas = readFileSync(new URL('../routes/api.routes.ts', import.meta.url), 'utf8');
  assert.match(rotas, /apiRouter\.get\('\/contexto-registros', requireSuperAdmin, listarContextoRegistrosHandler\)/);
  assert.match(rotas, /apiRouter\.get\('\/contexto-registros\/:id', requireSuperAdmin, detalheDoContextoRegistroHandler\)/);
});

test('memória do lead que LANÇA (a tabela some): a fonte vira «falhou», o turno segue e o resto do prompt sai igual', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { composeSystemPromptPartsForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const agora = new Date('2026-12-10T15:00:00Z');
  const base = { unit: unidadeB, userMessage: 'quanto custa a consulta?', isFirstTurn: false, leadId: 222, agora };
  const antes = await composeSystemPromptPartsForUnit(base);
  await prisma.$executeRawUnsafe('DROP TABLE "lead_memories" CASCADE');
  const c = new ColetorDoContexto({ unitId: unidadeB.id, slug: unidadeB.slug, canal: 'kommo', threadId: 'unit-ctx-b-lead-222' });
  const partes = await composeSystemPromptPartsForUnit({ ...base, coletor: c });
  // sem memória (que nunca existiu para o lead 222) o prompt é o mesmo de antes: o bloco só «some», como sempre
  assert.deepEqual(partes, antes);
  const linha = c.paraGravar() as { faltas: string[]; errosDeLeitura: Array<{ fonte: string; tipo: string }> };
  assert.equal(fonte(linha as never, 'memoria_do_lead')!.situacao, 'falhou');
  assert.ok(linha.faltas.includes('memoria_do_lead'));
  assert.equal(linha.errosDeLeitura[0]!.fonte, 'memoria_do_lead');
  assert.match(linha.errosDeLeitura[0]!.tipo, /^[A-Za-z0-9_.]+$/, 'só o nome do erro');
  assert.equal(fonte(linha as never, 'licoes')!.situacao, 'vazia', 'as outras fontes seguem lidas normalmente');
});
