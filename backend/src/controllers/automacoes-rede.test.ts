/**
 * «Visão da rede» da aba Automações (`GET /automacoes/visao-da-rede`): quem pode chamar (só administrador geral, pelo roteador de verdade),
 * o formato da resposta, e que o estado é o EFETIVO — o mesmo de `panoramaDaUnidade` —, com data e autor só onde alguém decidiu pela tela.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';

const { prisma } = await import('../lib/prisma.js');
const { apiRouter } = await import('../routes/api.routes.js');
const { AUTOMACOES } = await import('../lib/automacoes.js');
const { montarVisaoDaRede } = await import('../lib/automacoes-rede.js');
const { panoramaDaUnidade, _semearParaTeste } = await import('../lib/automacoes-estado.js');

const SERRA = { id: 'u-serra', slug: 'doutor-hernia-serra', nome: 'Doutor Hérnia Serra' };
const CAXIAS = { id: 'u-caxias', slug: 'doutor-hernia-caxias', nome: 'Doutor Hérnia Caxias' };
const AMBIENTE_VAZIO: NodeJS.ProcessEnv = {};

const originais: Array<() => void> = [];
/** Troca um delegate do Prisma por um falso (o delegate é criado sob demanda: acessa primeiro). */
function trocarDelegate(nome: string, falso: Record<string, unknown>): void {
  const antes = (prisma as any)[nome];
  Object.defineProperty(prisma, nome, { value: falso, configurable: true, writable: true });
  originais.push(() => Object.defineProperty(prisma, nome, { value: antes, configurable: true, writable: true }));
}

afterEach(() => {
  while (originais.length) originais.pop()!();
  _semearParaTeste([]);
});

// ── o formato e o estado efetivo ─────────────────────────────────────────────────────────────────────────────────────

test('uma linha por automação do catálogo e uma célula por unidade, na ordem das unidades; o resumo bate com as células', () => {
  _semearParaTeste([]);
  const v = montarVisaoDaRede([SERRA, CAXIAS], [], new Date('2026-12-09T12:00:00Z'), AMBIENTE_VAZIO);
  assert.equal(v.geradoEm, '2026-12-09T12:00:00.000Z');
  assert.deepEqual(v.unidades, [SERRA, CAXIAS]);
  assert.equal(v.automacoes.length, AUTOMACOES.length);
  for (const a of v.automacoes) {
    assert.deepEqual(a.porUnidade.map((c) => c.slug), [SERRA.slug, CAXIAS.slug]);
    const contagem = { ligado: 0, seco: 0, desligado: 0 };
    for (const c of a.porUnidade) contagem[c.estado]++;
    assert.deepEqual(a.resumo, contagem, a.id);
    assert.ok(a.nome && a.oQueFaz, `${a.id} sem texto`);
  }
});

test('o estado de cada célula é EXATAMENTE o de panoramaDaUnidade (a regra da tela por unidade), inclusive o padrão do catálogo e o «fora»', () => {
  // uma decisão da tela numa unidade e nada na outra; o .env liga um worker em uma delas
  _semearParaTeste([{ slug: SERRA.slug, automacao: 'parados', estado: 'seco' }]);
  const ambiente: NodeJS.ProcessEnv = { PARADOS_SLUGS: CAXIAS.slug };
  const v = montarVisaoDaRede([SERRA, CAXIAS], [], new Date(), ambiente);
  for (const u of [SERRA, CAXIAS]) {
    const esperado = new Map(panoramaDaUnidade(u.slug, ambiente).map((l) => [l.id, l.estado]));
    for (const a of v.automacoes) {
      const c = a.porUnidade.find((x) => x.slug === u.slug)!;
      assert.equal(c.estado, esperado.get(a.id), `${a.id} em ${u.slug}`);
    }
  }
  const parados = v.automacoes.find((a) => a.id === 'parados')!;
  assert.equal(parados.porUnidade[0]!.estado, 'seco');
  assert.equal(parados.porUnidade[1]!.estado, 'ligado'); // pelo .env
  // Caxias está fora das chaves de faltas por regra do código: «desligado» e marcado como fora, mesmo que o banco tenha uma linha
  _semearParaTeste([{ slug: CAXIAS.slug, automacao: 'cartoes-para-juntar', estado: 'ligado' }]);
  const junta = montarVisaoDaRede([CAXIAS], [{ slug: CAXIAS.slug, automacao: 'cartoes-para-juntar', atualizadoPor: 'x@y.z', atualizadoEm: new Date() }], new Date(), AMBIENTE_VAZIO).automacoes.find((a) => a.id === 'cartoes-para-juntar')!;
  assert.equal(junta.porUnidade[0]!.estado, 'desligado');
  assert.equal(junta.porUnidade[0]!.fora, true);
  assert.equal(junta.porUnidade[0]!.origem, 'padrao');
  assert.equal(junta.porUnidade[0]!.atualizadoEm, null);
});

test('data e autor só onde alguém decidiu pela tela; sem linha no banco é «padrao» e não inventa data', () => {
  const quando = new Date('2026-12-07T15:30:00Z');
  _semearParaTeste([{ slug: SERRA.slug, automacao: 'parados', estado: 'seco' }]);
  const v = montarVisaoDaRede([SERRA, CAXIAS], [{ slug: SERRA.slug, automacao: 'parados', atualizadoPor: 'joao@exemplo.test', atualizadoEm: quando }], new Date(), AMBIENTE_VAZIO);
  const [naSerra, emCaxias] = v.automacoes.find((a) => a.id === 'parados')!.porUnidade;
  assert.deepEqual(naSerra, { slug: SERRA.slug, estado: 'seco', origem: 'banco', fora: false, atualizadoPor: 'joao@exemplo.test', atualizadoEm: '2026-12-07T15:30:00.000Z' });
  assert.deepEqual(emCaxias, { slug: CAXIAS.slug, estado: 'desligado', origem: 'padrao', fora: false, atualizadoPor: null, atualizadoEm: null });
});

test('o que nasce «só no papel» pelo padrão do catálogo aparece no papel SEM data (origem padrao)', () => {
  _semearParaTeste([]);
  const nascemNoPapel = AUTOMACOES.filter((a) => a.quandoVazio === 'seco' && a.temSeco);
  assert.ok(nascemNoPapel.length > 0, 'o catálogo tem ao menos uma automação que nasce em só no papel');
  const v = montarVisaoDaRede([SERRA], [], new Date(), AMBIENTE_VAZIO);
  for (const a of nascemNoPapel) {
    const c = v.automacoes.find((x) => x.id === a.id)!.porUnidade[0]!;
    if (c.fora) continue;
    assert.equal(c.estado, 'seco', a.id);
    assert.equal(c.origem, 'padrao', a.id);
    assert.equal(c.atualizadoEm, null, a.id);
  }
});

test('a resposta não carrega nada além do catálogo, das unidades e do estado (sem telefone, token, variável de ambiente ou caminho de arquivo)', () => {
  _semearParaTeste([]);
  const texto = JSON.stringify(montarVisaoDaRede([SERRA], [], new Date(), { PARADOS_SLUGS: 'segredo-que-nao-pode-vazar' }));
  assert.ok(!texto.includes('segredo-que-nao-pode-vazar'), 'o valor do .env não sai');
  assert.ok(!texto.includes('"chave"') && !texto.includes('"arquivo"') && !texto.includes('"ambiente"'));
});

// ── a rota de verdade: quem pode chamar ──────────────────────────────────────────────────────────────────────────────

/** Pega as camadas REAIS da rota no roteador e monta um app mínimo com um login de mentira (o papel vem do cabeçalho `x-papel`). */
function appComARotaReal(): express.Express {
  type Camada = { route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: (...a: unknown[]) => unknown }> } };
  const camada = (apiRouter.stack as unknown as Camada[]).find((l) => l.route?.path === '/automacoes/visao-da-rede' && l.route.methods.get);
  assert.ok(camada?.route, 'a rota GET /automacoes/visao-da-rede existe no roteador');
  const app = express();
  const loginDeMentira = (req: Request, _res: Response, next: NextFunction) => {
    const papel = req.header('x-papel');
    if (papel) (req as unknown as { user: unknown }).user = { id: 'u1', role: papel, isActive: true };
    next();
  };
  app.get('/automacoes/visao-da-rede', loginDeMentira, ...(camada.route.stack.map((l) => l.handle) as express.RequestHandler[]));
  return app;
}

let servidor: Server;
let base = '';
before(async () => {
  servidor = createServer(appComARotaReal()).listen(0, '127.0.0.1');
  await new Promise((r) => servidor.once('listening', r));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(() => {
  servidor.close();
});

function bancoDeMentira() {
  const chamadas = { unidades: [] as unknown[], linhas: [] as unknown[] };
  const rows = [{ automacao: 'parados', estado: 'seco', atualizadoPor: 'joao@exemplo.test', atualizadoEm: new Date('2026-12-08T10:00:00Z'), unit: { slug: SERRA.slug } }];
  trocarDelegate('unit', {
    findMany: async (a: unknown) => {
      chamadas.unidades.push(a);
      return [{ id: SERRA.id, slug: SERRA.slug, name: SERRA.nome }, { id: CAXIAS.id, slug: CAXIAS.slug, name: CAXIAS.nome }];
    },
  });
  trocarDelegate('unitAutomacao', { findMany: async (a: unknown) => { chamadas.linhas.push(a); return rows; } });
  return chamadas;
}

test('sem login: 401; unidade (UNIT_ADMIN): 403; o banco nem é consultado', async () => {
  const chamadas = bancoDeMentira();
  const semLogin = await fetch(`${base}/automacoes/visao-da-rede`);
  assert.equal(semLogin.status, 401);
  const daUnidade = await fetch(`${base}/automacoes/visao-da-rede`, { headers: { 'x-papel': 'UNIT_ADMIN' } });
  assert.equal(daUnidade.status, 403);
  assert.equal(chamadas.unidades.length + chamadas.linhas.length, 0);
});

test('administrador geral: 200 com o catálogo, só as unidades ativas e o estado vindo do banco (data e autor de quem mexeu)', async () => {
  const chamadas = bancoDeMentira();
  const r = await fetch(`${base}/automacoes/visao-da-rede`, { headers: { 'x-papel': 'SUPER_ADMIN' } });
  assert.equal(r.status, 200);
  const corpo = (await r.json()) as ReturnType<typeof montarVisaoDaRede>;
  assert.deepEqual(corpo.unidades.map((u) => u.slug), [SERRA.slug, CAXIAS.slug]);
  assert.equal(corpo.automacoes.length, AUTOMACOES.length);
  // só unidades ativas: as duas consultas filtram por isActive
  assert.equal((chamadas.unidades[0] as { where: { isActive: boolean } }).where.isActive, true);
  assert.deepEqual((chamadas.linhas[0] as { where: unknown }).where, { unit: { isActive: true } });
  const parados = corpo.automacoes.find((a) => a.id === 'parados')!;
  assert.deepEqual(parados.porUnidade[0], { slug: SERRA.slug, estado: 'seco', origem: 'banco', fora: false, atualizadoPor: 'joao@exemplo.test', atualizadoEm: '2026-12-08T10:00:00.000Z' });
  assert.equal(parados.porUnidade[1]!.origem, 'padrao');
  assert.deepEqual(parados.resumo, { ligado: 0, seco: 1, desligado: 1 });
});

test('a rota fica DEPOIS do requireAuth do roteador e usa o requireSuperAdmin (a leitura do código, não só do comportamento)', () => {
  const fonte = readFileSync(new URL('../routes/api.routes.ts', import.meta.url), 'utf8');
  const iAuth = fonte.indexOf('apiRouter.use(requireAuth)');
  const iRota = fonte.indexOf("apiRouter.get('/automacoes/visao-da-rede', requireSuperAdmin, visaoDaRedeHandler)");
  assert.ok(iAuth > 0 && iRota > iAuth, 'a rota está abaixo do requireAuth e com requireSuperAdmin');
});
