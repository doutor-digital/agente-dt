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
  // a unidade do teste não tem credencial do Kommo: a leitura da etapa do cartão lança e o serviço devolve null. Antes aparecia «vazia»; agora é «falhou» (é a única falta)
  assert.equal(fonte(linha, 'etapa_do_cartao')!.situacao, 'falhou');
  assert.deepEqual(linha.faltas, ['etapa_do_cartao'], 'só a etapa (sem credencial do Kommo) falhou; nada foi cortado');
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
  assert.equal(dk!.ligacao, 'trace_id');
  assert.ok(dk!.chamadas.every((c) => c.model === 'modelo-inventado' && c.costUsd === 0.01));
  assert.ok(!('requestBody' in dk!.chamadas[0]!), 'o texto das mensagens não vem no detalhe');
  const da = await detalheDoRegistro(banco, at.id);
  assert.equal(da!.chamadas.length, 2, 'só as chamadas da unidade B com o id do registro');
  assert.equal(da!.ligacao, 'contexto_registro_id');
  // linha do Kommo SEM trace: não há por onde ligar, e o `[]` não pode passar por «nenhuma chamada»
  const semTrace = new ColetorDoContexto({ unitId: unidadeA.id, slug: unidadeA.slug, canal: 'kommo', threadId: 'unit-ctx-a-lead-999', traceId: null });
  await semTrace.gravar();
  const ds = await detalheDoRegistro(banco, semTrace.id);
  assert.deepEqual([ds!.ligacao, ds!.chamadas.length], ['indisponivel_sem_trace_id', 0]);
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
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&conta=abc`)).status, 400, 'conta inválida não vira «a unidade inteira»');
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&conversa=-3`)).status, 400);
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&conversa=1.5`)).status, 400);
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&antes=ontem`)).status, 400);
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&conta=1&conta=2`)).status, 400, 'parâmetro repetido não é «ausente»');
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&antes=2026-12-10T00:00:00.000Z&antes=2026-12-11T00:00:00.000Z`)).status, 400);
    const ambiente = await get(`/contexto-registros?unitId=${unidadeA.id}&conta=ambiente`);
    assert.equal(ambiente.status, 200, 'conta=ambiente filtra a conta do ambiente (conta nula)');
    assert.equal(ambiente.corpo.registros.length, 0, 'a unidade A só tem linhas do Kommo: elas também têm conta nula, mas NÃO são «Atende da conta do ambiente»');
    for (const ruim of ['0', '0.5', '-1', 'abc', '201']) assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&limite=${ruim}`)).status, 400, `limite=${ruim} é inválido`);
    assert.equal((await get(`/contexto-registros?unitId=${unidadeA.id}&limite=1`)).corpo.registros.length, 1, 'limite=1 passa e devolve uma linha');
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

test('paginação por cursor «data|id»: três linhas no MESMO milissegundo, duas páginas, nenhuma perdida e nenhuma repetida', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { listarRegistros } = await import('./registro-do-contexto-leitura.js');
  const banco = prisma as unknown as import('./registro-do-contexto-leitura.js').BancoDeLeitura;
  const u = await prisma.unit.create({ data: { slug: 'ctx-pag', name: 'Clínica Paginação' } });
  const instante = new Date('2026-12-09T12:00:00.000Z');
  for (const id of ['pag-a', 'pag-b', 'pag-c']) {
    await prisma.contextoRegistro.create({ data: { id, unitId: u.id, canal: 'chatwoot', fontes: [], faltas: [], createdAt: instante } as never });
  }
  await prisma.contextoRegistro.create({ data: { id: 'pag-z-sem-conta', unitId: u.id, canal: 'chatwoot', contaChatwoot: null, conversaChatwoot: 9, fontes: [], faltas: [], createdAt: new Date('2026-12-09T11:00:00.000Z') } as never });
  const p1 = await listarRegistros(banco, { unitId: u.id, limite: 2 });
  assert.deepEqual(p1.registros.map((r) => r.id), ['pag-c', 'pag-b']);
  assert.equal(p1.proximo, `${instante.toISOString()}|pag-b`);
  const [em, id] = p1.proximo!.split('|');
  const p2 = await listarRegistros(banco, { unitId: u.id, limite: 2, antes: { em: new Date(em!), id } });
  assert.deepEqual(p2.registros.map((r) => r.id), ['pag-a', 'pag-z-sem-conta'], 'a linha do mesmo milissegundo que ficou para a 2ª página aparece');
  // conta nula (a do ambiente) também se filtra — e uma linha do KOMMO (conta nula também) não entra nesse filtro, nem com o canal pedido ao contrário
  await prisma.contextoRegistro.create({ data: { id: 'pag-kommo', unitId: u.id, canal: 'kommo', threadId: 'unit-pag-lead-1', fontes: [], faltas: [], createdAt: new Date('2026-12-09T11:30:00.000Z') } as never });
  assert.deepEqual((await listarRegistros(banco, { unitId: u.id, conta: null, limite: 10 })).registros.map((r) => r.id), ['pag-c', 'pag-b', 'pag-a', 'pag-z-sem-conta'], 'sem o Kommo');
  assert.deepEqual((await listarRegistros(banco, { unitId: u.id, conta: null, canal: 'kommo', limite: 10 })).registros, [], 'conta + canal kommo não acha nada');
  assert.deepEqual((await listarRegistros(banco, { unitId: u.id, canal: 'kommo', limite: 10 })).registros.map((r) => r.id), ['pag-kommo'], 'sem filtro de conta o Kommo continua aparecendo');
  assert.deepEqual((await listarRegistros(banco, { unitId: u.id, conta: null, conversa: 9, limite: 5 })).registros.map((r) => r.id), ['pag-z-sem-conta']);
});

test('byte a byte com VÁRIOS modelos e lições: com e sem coletor o texto é o mesmo (a ordem das listas não muda), e cada fonte conta o que entrou', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { composeSystemPromptPartsForUnit, composeSystemPromptForUnit, composeSystemPromptEmPartesForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const u = await prisma.unit.create({ data: { slug: 'ctx-c', name: 'Clínica C', kommoSubdomain: 'conta-c' } });
  for (const [i, nomeModelo] of ['Boas-vindas', 'Endereço', 'Convênios'].entries()) {
    await prisma.messageTemplate.create({ data: { unitId: u.id, name: nomeModelo, triggerKeywords: [`gatilho${i}`], response: `resposta inventada ${i}` } });
  }
  for (const [i, regra] of ['primeira regra inventada', 'segunda regra inventada', 'terceira regra inventada'].entries()) {
    await prisma.unitLesson.create({ data: { unitId: u.id, content: regra, enabled: true, createdAt: new Date(Date.UTC(2026, 11, 1, 12, i)) } });
  }
  await prisma.leadMemory.create({ data: { unitId: u.id, leadId: '444', summary: 'resumo inventado', facts: { queixa: 'lombar' } } });
  const agora = new Date('2026-12-10T15:00:00Z');
  const base = { unit: u, userMessage: 'bom dia', isFirstTurn: false, leadId: 444, agora };
  const novoColetor = () => new ColetorDoContexto({ unitId: u.id, slug: u.slug, canal: 'kommo' });

  const sem = await composeSystemPromptPartsForUnit(base);
  const c1 = novoColetor();
  const com = await composeSystemPromptPartsForUnit({ ...base, coletor: c1 });
  assert.deepEqual(com, sem);
  // os modelos saem por nome (Boas-vindas, Convênios, Endereço = respostas 0, 2, 1): é a ordem que o coletor não pode mexer
  const pos = (t: string) => sem.cacheable.indexOf(t);
  assert.ok(pos('resposta inventada 0') > 0 && pos('resposta inventada 0') < pos('resposta inventada 2') && pos('resposta inventada 2') < pos('resposta inventada 1'), 'os modelos saem em ordem de nome');
  assert.equal(await composeSystemPromptForUnit({ ...base, coletor: novoColetor() }), await composeSystemPromptForUnit(base));
  // o caminho do Atende (sem cartão): o compositor em partes não serve prompt com lead
  const doAtende = { ...base, leadId: undefined };
  assert.deepEqual(await composeSystemPromptEmPartesForUnit({ ...doAtende, coletor: novoColetor() } as never), await composeSystemPromptEmPartesForUnit(doAtende as never));

  const linha = c1.paraGravar();
  assert.equal(fonte(linha, 'modelos_de_mensagem')!.situacao, 'usada');
  assert.equal(fonte(linha, 'modelos_de_mensagem')!.quantidade, 3);
  assert.equal(fonte(linha, 'licoes')!.situacao, 'usada');
  assert.equal(fonte(linha, 'licoes')!.quantidade, 3);
  assert.equal(fonte(linha, 'memoria_do_lead')!.situacao, 'usada');

  // chave `modelos-inteligentes`: com a ferramenta oferecida a lista NÃO vai no prompt (só uma linha); o registro não pode dizer «usada»
  const porFerramenta = novoColetor();
  const comLinha = await composeSystemPromptPartsForUnit({ ...base, modelosPorFerramenta: true, coletor: porFerramenta });
  assert.ok(!`${comLinha.cacheable}${comLinha.dynamic}`.includes('resposta inventada 0'), 'a lista saiu do prompt');
  const m = fonte(porFerramenta.paraGravar(), 'modelos_de_mensagem')!;
  assert.deepEqual([m.situacao, m.detalhe, m.quantidade, m.total_disponivel], ['vazia', 'por_ferramenta', 0, 3]);
  // sem a ferramenta (turno em que ela não veio) a lista fica e a fonte é «usada»
  assert.equal(fonte(c1.paraGravar(), 'modelos_de_mensagem')!.situacao, 'usada');
});

test('prompt único (singlePromptMode): modelos de mensagem não entram em nenhum compositor; as lições só entram no compositor em partes (o registro diz o que cada um fez)', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { composeSystemPromptPartsForUnit, composeSystemPromptForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const u = await prisma.unit.create({ data: { slug: 'ctx-e', name: 'Clínica E', singlePromptMode: true } });
  await prisma.messageTemplate.create({ data: { unitId: u.id, name: 'Modelo', triggerKeywords: ['oi'], response: 'resposta de modelo inventada' } });
  await prisma.unitLesson.create({ data: { unitId: u.id, content: 'regra de lição inventada', enabled: true } });
  const base = { unit: u, userMessage: 'bom dia', isFirstTurn: false, agora: new Date('2026-12-10T15:00:00Z') };
  const novo = () => new ColetorDoContexto({ unitId: u.id, slug: u.slug, canal: 'chatwoot', chatwoot: { conta: null, caixa: 2, conversa: 1 } });

  const emPartes = novo();
  const partes = await composeSystemPromptPartsForUnit({ ...base, coletor: emPartes });
  const textoPartes = `${partes.cacheable}\n${partes.dynamic}`;
  assert.ok(!textoPartes.includes('resposta de modelo inventada'));
  assert.ok(textoPartes.includes('regra de lição inventada'), 'o compositor em partes mantém as lições no prompt único');
  const l1 = emPartes.paraGravar();
  assert.deepEqual([fonte(l1, 'modelos_de_mensagem')!.situacao, fonte(l1, 'modelos_de_mensagem')!.detalhe], ['vazia', 'prompt_unico']);
  assert.equal(fonte(l1, 'licoes')!.situacao, 'usada');

  const emTexto = novo();
  const texto = await composeSystemPromptForUnit({ ...base, coletor: emTexto });
  assert.ok(!texto.includes('resposta de modelo inventada') && !texto.includes('regra de lição inventada'));
  const l2 = emTexto.paraGravar();
  assert.deepEqual([fonte(l2, 'modelos_de_mensagem')!.situacao, fonte(l2, 'modelos_de_mensagem')!.detalhe], ['vazia', 'prompt_unico']);
  assert.deepEqual([fonte(l2, 'licoes')!.situacao, fonte(l2, 'licoes')!.detalhe], ['vazia', 'prompt_unico'], 'a lição lida não chegou ao texto: não é «usada»');
});

test('a situação sai do que ENTROU no prompt: paciente da franquia sem nada a dizer = «vazia»; consulta cancelada entra; Kommo que falha na etapa = «falhou», também no turno seguinte (cache)', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { mock } = await import('node:test');
  const { composeSystemPromptPartsForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const { SpineService } = await import('../services/spine.service.js');
  const { KommoClient } = await import('../services/kommo.service.js');
  const u = await prisma.unit.create({
    data: { slug: 'ctx-d', name: 'Clínica D', kommoSubdomain: 'conta-d', kommoAccessToken: 'token-inventado', spineEnabled: true, spineToken: 'token-spine-inventado' },
  });
  const cartoes = { vazio: 333, falha: 334, comTexto: 335 };
  for (const [leadId, idClient, idSchedule] of [[cartoes.vazio, 5001, 9001], [cartoes.falha, 5002, 9002], [cartoes.comTexto, 5003, 9003]] as const) {
    await prisma.spineLeadLink.create({ data: { unitId: u.id, kommoLeadId: leadId, spineIdClient: idClient, spineIdSchedule: idSchedule, agendadoPara: '2026-12-01T10:00' } });
  }
  const consultaCancelada = (idSchedule: number) => ({ idSchedule, idStatus: SpineService.SPINE_STATUS.DESMARCADO, dayLocal: '2026-12-01', timeLocal: '10:00', physicalTherapist: null, clientName: null });
  const ficha = (extra: Record<string, unknown>) => ({ ok: true, data: { client: { schedules: [], treatments: [], ...extra } } });
  let kommoForaDoAr = true;
  mock.method(SpineService, 'searchSchedules', async () => ({ ok: true, data: { schedules: [consultaCancelada(9001), consultaCancelada(9002), consultaCancelada(9003)] } }) as never);
  mock.method(SpineService, 'getClient', async (_u: unknown, idClient: number) => {
    if (idClient === 5001) return ficha({}) as never; // paciente sem consulta, sem tratamento e sem atendimento: nada a dizer
    if (idClient === 5002) return { ok: false, error: 'franquia fora do ar' } as never;
    return ficha({ schedules: [{ idSchedule: 1, idStatus: SpineService.SPINE_STATUS.AGENDADO, dayLocal: '2099-01-05', timeLocal: '10:00', categoryName: 'AVALIACAO', dateAttendanceUtc: '2099-01-05T13:00:00Z', physicalTherapist: null }] }) as never;
  });
  mock.method(KommoClient.prototype, 'getLead', async () => {
    if (kommoForaDoAr) throw new Error('kommo fora do ar');
    return { id: 1, name: 'cartao inventado' } as never; // cartão sem etapa: «não há o que dizer», não é falha
  });
  try {
    const compor = async (leadId: number) => {
      const c = new ColetorDoContexto({ unitId: u.id, slug: u.slug, canal: 'kommo', threadId: `ctx-d-${leadId}` });
      await composeSystemPromptPartsForUnit({ unit: u, userMessage: 'bom dia', isFirstTurn: false, leadId, agora: new Date('2026-12-10T15:00:00Z'), coletor: c });
      return c.paraGravar() as { fontes: unknown; faltas: string[] };
    };

    // 1) a franquia devolveu o paciente, mas sem nada a dizer: o texto sai vazio, então «usada» seria mentira
    const vazio = await compor(cartoes.vazio);
    const pf = fonte(vazio, 'paciente_na_franquia')!;
    assert.equal(pf.situacao, 'vazia');
    assert.equal(pf.detalhe, 'nada_a_dizer');
    assert.equal(pf.quantidade, 0);
    assert.equal(pf.total_disponivel, 1, 'a leitura trouxe o paciente; só não rendeu texto');
    assert.equal(fonte(vazio, 'consulta_do_lead')!.situacao, 'usada', 'a consulta cancelada entrou no prompt');

    // 2) a franquia FALHA: «falhou», nunca «vazia» (e é falta)
    const falhou = await compor(cartoes.falha);
    assert.equal(fonte(falhou, 'paciente_na_franquia')!.situacao, 'falhou');
    assert.ok(falhou.faltas.includes('paciente_na_franquia'));

    // 3) o paciente com agendamento de futuro: o bloco entrou
    const comTexto = await compor(cartoes.comTexto);
    assert.equal(fonte(comTexto, 'paciente_na_franquia')!.situacao, 'usada');
    assert.equal(fonte(comTexto, 'paciente_na_franquia')!.quantidade, 1);

    // 4) Kommo fora do ar: a etapa do cartão é «falhou» (o serviço devolve null e guarda o null)...
    assert.equal(fonte(vazio, 'etapa_do_cartao')!.situacao, 'falhou');
    assert.ok(vazio.faltas.includes('etapa_do_cartao'));
    // ...e o turno SEGUINTE, servido pelo cache de 90 s do serviço, continua «falhou» (não vira «vazia»)
    const seguinte = await compor(cartoes.vazio);
    assert.equal(fonte(seguinte, 'etapa_do_cartao')!.situacao, 'falhou', 'cache de uma falha continua dizendo falha');

    // 5) Kommo no ar e cartão sem etapa: aí sim «vazia»
    kommoForaDoAr = false;
    const outro = await compor(cartoes.comTexto + 1);
    assert.equal(fonte(outro, 'etapa_do_cartao')!.situacao, 'vazia');
  } finally {
    mock.restoreAll();
  }
});

test('busca pelo telefone: rodou e estourou o tempo = «falhou/tempo_esgotado»; rodou e não achou = «vazia» sem «nao_consultada»; franquia sem token = «desligada»', { skip: PULAR }, async (ctx) => {
  if (pular(ctx)) return;
  const { mock } = await import('node:test');
  const { composeSystemPromptPartsForUnit } = await import('../agent/prompt-composer.js');
  const { ColetorDoContexto } = await import('./registro-do-contexto.js');
  const { _semearParaTeste } = await import('./automacoes-estado.js');
  const { armazemPadrao } = await import('./franquia-indice-telefones.js');
  const { KommoClient } = await import('../services/kommo.service.js');
  const u = await prisma.unit.create({
    data: { slug: 'ctx-f', name: 'Clínica F', kommoSubdomain: 'conta-f', kommoAccessToken: 'token-inventado', spineEnabled: true, spineToken: 'token-spine-inventado' },
  });
  const semToken = await prisma.unit.create({ data: { slug: 'ctx-g', name: 'Clínica G', kommoSubdomain: 'conta-g', kommoAccessToken: 'token-inventado', spineEnabled: true, spineToken: null } });
  for (const [unitId, leadId, phone] of [[u.id, '661', '5511900000661'], [u.id, '662', '5511900000662'], [semToken.id, '663', '5511900000663']] as const) {
    await prisma.conversation.create({ data: { unitId, leadId, phone, contactName: 'Contato Inventado' } });
  }
  _semearParaTeste([{ slug: 'ctx-f', automacao: 'consulta-pelo-telefone', estado: 'ligado' }]);
  let indiceLento = true;
  const agora = () => new Date();
  mock.method(armazemPadrao, 'lerStatus', async () => ({ completoEm: agora(), cargaCompletaEm: agora(), tentativaEm: agora(), clientesTotal: 1, leadsAte: null, resultado: 'ok' }));
  mock.method(armazemPadrao, 'procurar', async () => {
    if (indiceLento) await new Promise((ok) => setTimeout(ok, 4500)); // passa do teto de 3 s da busca
    return [];
  });
  mock.method(KommoClient.prototype, 'getLead', async () => ({ id: 1, name: 'cartao inventado' }) as never); // cartão sem sinal: a busca pelo telefone cabe
  try {
    const compor = async (unit: typeof u, leadId: number) => {
      const c = new ColetorDoContexto({ unitId: unit.id, slug: unit.slug, canal: 'kommo', threadId: `t-${leadId}` });
      await composeSystemPromptPartsForUnit({ unit, userMessage: 'bom dia', isFirstTurn: false, leadId, agora: new Date('2026-12-10T15:00:00Z'), coletor: c });
      return c.paraGravar() as { fontes: unknown; faltas: string[] };
    };
    // 1) o índice demora mais que o teto: a busca RODOU e não terminou. Nunca «nao_consultada»; é «falhou/tempo_esgotado» (e é falta)
    const lenta = await compor(u, 661);
    const f1 = fonte(lenta, 'paciente_na_franquia')!;
    assert.deepEqual([f1.situacao, f1.detalhe], ['falhou', 'tempo_esgotado']);
    assert.ok(lenta.faltas.includes('paciente_na_franquia'));
    // 2) o índice responde (e não tem o telefone): consultada, nada achado = «vazia» sem «nao_consultada»
    indiceLento = false;
    const rapida = await compor(u, 662);
    const f2 = fonte(rapida, 'paciente_na_franquia')!;
    assert.equal(f2.situacao, 'vazia');
    assert.notEqual(f2.detalhe, 'nao_consultada', 'a busca pelo telefone rodou');
    assert.ok(!rapida.faltas.includes('paciente_na_franquia'));
    // 3) franquia ligada mas sem token: o serviço nem pergunta; é «desligada», não «vazia»
    const sem = await compor(semToken, 663);
    assert.deepEqual([fonte(sem, 'paciente_na_franquia')!.situacao, fonte(sem, 'paciente_na_franquia')!.detalhe], ['desligada', 'unidade_sem_franquia']);
  } finally {
    mock.restoreAll();
    _semearParaTeste([]);
  }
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
