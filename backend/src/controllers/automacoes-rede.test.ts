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
const { montarVisaoDaRede, tipoDaUnidade } = await import('../lib/automacoes-rede.js');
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

type Visao = ReturnType<typeof montarVisaoDaRede>;
/** Lê a célula (automação × unidade) de volta, como a tela faz. */
const celula = (v: Visao, idAutomacao: string, slug: string) => {
  const i = v.automacoes.findIndex((a) => a.id === idAutomacao);
  const j = v.unidades.findIndex((u) => u.slug === slug);
  assert.ok(i >= 0 && j >= 0, `${idAutomacao} × ${slug}`);
  return { codigo: v.estados[i]![j]!, mudanca: v.mudancas.find((m) => m.a === i && m.u === j) };
};

test('o catálogo vai UMA vez e o estado numa matriz automação × unidade de códigos de duas letras (estado + origem)', () => {
  _semearParaTeste([]);
  const v = montarVisaoDaRede([SERRA, CAXIAS], [], new Date('2026-12-09T12:00:00Z'), AMBIENTE_VAZIO);
  assert.equal(v.geradoEm, '2026-12-09T12:00:00.000Z');
  assert.deepEqual(v.unidades.map((u) => u.slug), [SERRA.slug, CAXIAS.slug]);
  assert.equal(v.automacoes.length, AUTOMACOES.length);
  assert.equal(v.estados.length, AUTOMACOES.length);
  for (const [i, a] of v.automacoes.entries()) {
    assert.ok(a.nome && a.oQueFaz, `${a.id} sem texto`);
    assert.equal(a.resumo, AUTOMACOES[i]!.resumo, `${a.id}: o resumo do catálogo vai na resposta`);
    assert.ok(a.resumo.length > 0 && a.resumo.length <= 120, `${a.id}: resumo com ${a.resumo.length} caracteres`);
    assert.equal(v.estados[i]!.length, 2, a.id);
    for (const c of v.estados[i]!) assert.match(c, /^[lsd][bapf]$/, `${a.id}: código ${c}`);
  }
});

test('o tamanho da resposta com 34 unidades fica pequeno (a primeira versão repetia o catálogo em cada célula: ~1 MB)', () => {
  _semearParaTeste([]);
  const muitas = Array.from({ length: 34 }, (_, k) => ({ id: `u${k}`, slug: `doutor-hernia-x${k}`, nome: `Doutor Hérnia X${k}` }));
  const linhas = muitas.slice(0, 20).flatMap((u) => AUTOMACOES.slice(0, 10).map((a) => ({ slug: u.slug, automacao: a.id, atualizadoPor: 'joao@exemplo.test', atualizadoEm: new Date() })));
  const v = montarVisaoDaRede(muitas, linhas, new Date(), AMBIENTE_VAZIO);
  const tamanho = (x: unknown) => Buffer.byteLength(JSON.stringify(x));
  // o que cresce com as unidades (matriz + autores) é pequeno; o grosso é o TEXTO do catálogo, que vai uma vez só
  assert.ok(tamanho({ e: v.estados, m: v.mudancas, u: v.unidades }) < 60_000, `matriz de ${tamanho(v.estados)} + mudanças de ${tamanho(v.mudancas)} bytes`);
  // o teto é contra a repetição (~1 MB), não contra automação nova: o texto do catálogo cresce a cada uma (404 kB em 28/12/2026)
  assert.ok(tamanho(v) < 450_000, `resposta de ${tamanho(v)} bytes`);
});

test('o estado de cada célula é EXATAMENTE o de panoramaDaUnidade (a regra da tela por unidade), inclusive o padrão do catálogo e o «fora»', () => {
  // uma decisão da tela numa unidade e nada na outra; o .env liga um worker em uma delas
  _semearParaTeste([{ slug: SERRA.slug, automacao: 'parados', estado: 'seco' }]);
  const ambiente: NodeJS.ProcessEnv = { PARADOS_SLUGS: CAXIAS.slug };
  const v = montarVisaoDaRede([SERRA, CAXIAS], [], new Date(), ambiente);
  for (const u of [SERRA, CAXIAS]) {
    const esperado = new Map(panoramaDaUnidade(u.slug, ambiente).map((l) => [l.id, l.estado]));
    for (const a of v.automacoes) {
      assert.equal(celula(v, a.id, u.slug).codigo[0], { ligado: 'l', seco: 's', desligado: 'd' }[esperado.get(a.id)!], `${a.id} em ${u.slug}`);
    }
  }
  assert.equal(celula(v, 'parados', SERRA.slug).codigo[0], 's');
  assert.equal(celula(v, 'parados', CAXIAS.slug).codigo[0], 'l'); // pelo .env
  // Caxias está fora das chaves de faltas por regra do código: «desligado» e origem «fora», mesmo que o banco tenha uma linha
  _semearParaTeste([{ slug: CAXIAS.slug, automacao: 'cartoes-para-juntar', estado: 'ligado' }]);
  const junta = montarVisaoDaRede([CAXIAS], [{ slug: CAXIAS.slug, automacao: 'cartoes-para-juntar', atualizadoPor: 'x@y.z', atualizadoEm: new Date() }], new Date(), AMBIENTE_VAZIO);
  const c = celula(junta, 'cartoes-para-juntar', CAXIAS.slug);
  assert.equal(c.codigo, 'df');
  assert.equal(c.mudanca, undefined);
});

test('origem BANCO: autor e data vão em `mudancas`; sem decisão da tela não existe linha de mudança (não inventa data)', () => {
  const quando = new Date('2026-12-07T15:30:00Z');
  _semearParaTeste([{ slug: SERRA.slug, automacao: 'parados', estado: 'seco' }]);
  const v = montarVisaoDaRede([SERRA, CAXIAS], [{ slug: SERRA.slug, automacao: 'parados', atualizadoPor: 'joao@exemplo.test', atualizadoEm: quando }], new Date(), AMBIENTE_VAZIO);
  const naSerra = celula(v, 'parados', SERRA.slug);
  assert.equal(naSerra.codigo, 'sb');
  assert.deepEqual({ por: naSerra.mudanca!.por, em: naSerra.mudanca!.em }, { por: 'joao@exemplo.test', em: '2026-12-07T15:30:00.000Z' });
  const emCaxias = celula(v, 'parados', CAXIAS.slug);
  assert.equal(emCaxias.codigo, 'dp');
  assert.equal(emCaxias.mudanca, undefined);
  assert.equal(v.mudancas.length, 1);
});

test('origem AMBIENTE: ligada pelo .env (lista ou *) NÃO é «padrão do catálogo» — e o valor da variável não sai na resposta', () => {
  _semearParaTeste([]);
  const segredo = 'doutor-hernia-serra,unidade-que-nao-pode-vazar';
  // `confirmacao-d2` e `follow-up-24h` mandam mensagem a paciente: são as que o João precisa enxergar ligadas pelo .env
  const quais = AUTOMACOES.filter((a) => a.risco === 'manda-mensagem' && !a.chaveAplicar && !a.foraDasUnidades && !a.soNasUnidades).slice(0, 2);
  assert.equal(quais.length, 2);
  const ambiente: NodeJS.ProcessEnv = { [quais[0]!.chave]: segredo, [quais[1]!.chave]: '*' };
  const v = montarVisaoDaRede([SERRA, CAXIAS], [], new Date(), ambiente);
  // na lista explícita: só a Serra; Caxias fica no padrão
  assert.equal(celula(v, quais[0]!.id, SERRA.slug).codigo, 'la');
  assert.match(celula(v, quais[0]!.id, CAXIAS.slug).codigo, /^[sd]p$/);
  assert.equal(celula(v, quais[0]!.id, SERRA.slug).mudanca, undefined, 'sem data: ninguém gravou');
  // no «*»: as duas unidades
  assert.equal(celula(v, quais[1]!.id, SERRA.slug).codigo, 'la');
  assert.equal(celula(v, quais[1]!.id, CAXIAS.slug).codigo, 'la');
  assert.ok(!JSON.stringify(v).includes('unidade-que-nao-pode-vazar'), 'o valor do .env não sai');
  // com decisão da tela por cima, vale o banco
  _semearParaTeste([{ slug: SERRA.slug, automacao: quais[0]!.id, estado: 'desligado' }]);
  const v2 = montarVisaoDaRede([SERRA], [{ slug: SERRA.slug, automacao: quais[0]!.id, atualizadoPor: 'a@b.c', atualizadoEm: new Date() }], new Date(), ambiente);
  assert.equal(celula(v2, quais[0]!.id, SERRA.slug).codigo, 'db');
});

test('o que nasce «só no papel» pelo padrão do catálogo aparece no papel com origem PADRÃO, sem data', () => {
  _semearParaTeste([]);
  const nascemNoPapel = AUTOMACOES.filter((a) => a.quandoVazio === 'seco' && a.temSeco);
  assert.ok(nascemNoPapel.length > 0, 'o catálogo tem ao menos uma automação que nasce em só no papel');
  const v = montarVisaoDaRede([SERRA], [], new Date(), AMBIENTE_VAZIO);
  for (const a of nascemNoPapel) {
    const c = celula(v, a.id, SERRA.slug);
    if (c.codigo[1] === 'f') continue;
    assert.equal(c.codigo, 'sp', a.id);
    assert.equal(c.mudanca, undefined, a.id);
  }
});

test('clínica × conta auxiliar: `doutor-hernia-*` é clínica; `*-resgate`, financeiro, tratamento, default, laboratório, advocacia… são auxiliares', () => {
  const t = (slug: string, category?: string | null) => tipoDaUnidade({ slug, category });
  assert.equal(t('doutor-hernia-serra'), 'clinica');
  assert.equal(t('doutor-hernia-serra', null), 'clinica');
  assert.equal(t('doutor-hernia-serra', 'saude'), 'clinica');
  assert.equal(t('doutor-hernia-caxias'), 'clinica');
  for (const aux of ['imperatriz-resgate', 'acailandia-resgate', 'doutor-hernia-imperatriz-resgate', 'imperatriz-financeiro', 'imperatriz-tratamento', 'default', 'doutor-digital', 'hm-tecnologia', 'laboratorio-kommo', 'magalhaes-advocacia']) {
    assert.equal(t(aux), 'auxiliar', aux);
  }
  // categoria de outro segmento tira da lista de clínicas, mesmo com o prefixo
  assert.equal(t('doutor-hernia-teste', 'energia_solar'), 'auxiliar');
  // a resposta carrega o tipo de cada unidade
  const v = montarVisaoDaRede([SERRA, { id: 'u9', slug: 'serra-resgate', nome: 'Serra resgate' }], [], new Date(), AMBIENTE_VAZIO);
  assert.deepEqual(v.unidades.map((u) => u.tipo), ['clinica', 'auxiliar']);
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
      return [
        { id: SERRA.id, slug: SERRA.slug, name: SERRA.nome, category: null },
        { id: CAXIAS.id, slug: CAXIAS.slug, name: CAXIAS.nome, category: 'saude' },
        { id: 'u-resgate', slug: 'serra-resgate', name: 'Serra resgate', category: null },
      ];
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

test('administrador geral: 200 com o catálogo, só as unidades ativas, o tipo de cada unidade e o estado vindo do banco (data e autor de quem mexeu)', async () => {
  const chamadas = bancoDeMentira();
  const r = await fetch(`${base}/automacoes/visao-da-rede`, { headers: { 'x-papel': 'SUPER_ADMIN' } });
  assert.equal(r.status, 200);
  const corpo = (await r.json()) as ReturnType<typeof montarVisaoDaRede>;
  assert.deepEqual(corpo.unidades.map((u) => [u.slug, u.tipo]), [[SERRA.slug, 'clinica'], [CAXIAS.slug, 'clinica'], ['serra-resgate', 'auxiliar']]);
  assert.equal(corpo.automacoes.length, AUTOMACOES.length);
  // só unidades ativas: as duas consultas filtram por isActive
  assert.equal((chamadas.unidades[0] as { where: { isActive: boolean } }).where.isActive, true);
  const ultima = chamadas.linhas[chamadas.linhas.length - 1] as { where: unknown };
  assert.deepEqual(ultima.where, { unit: { isActive: true } });
  assert.equal(celula(corpo, 'parados', SERRA.slug).codigo, 'sb');
  assert.deepEqual({ por: celula(corpo, 'parados', SERRA.slug).mudanca!.por, em: celula(corpo, 'parados', SERRA.slug).mudanca!.em }, { por: 'joao@exemplo.test', em: '2026-12-08T10:00:00.000Z' });
  assert.equal(celula(corpo, 'parados', CAXIAS.slug).codigo, 'dp');
});

test('ORDEM das leituras: primeiro o cache de estados (recarregar), DEPOIS as linhas de data e autor — nunca estado novo com data velha', async () => {
  const chamadas = bancoDeMentira();
  const r = await fetch(`${base}/automacoes/visao-da-rede`, { headers: { 'x-papel': 'SUPER_ADMIN' } });
  assert.equal(r.status, 200);
  // a 1ª ida à tabela é a do cache (`recarregarAutomacoes`: pede `estado`); a última é a dos metadados (pede autor e data, não o estado)
  const pedido = (c: unknown) => (c as { select: Record<string, unknown> }).select;
  assert.ok(chamadas.linhas.length >= 2, 'duas leituras de unit_automacoes');
  assert.equal(pedido(chamadas.linhas[0]).estado, true, 'a primeira leitura é a do estado (recarregar)');
  assert.equal(pedido(chamadas.linhas[0]).atualizadoPor, undefined);
  assert.equal(pedido(chamadas.linhas[chamadas.linhas.length - 1]).atualizadoPor, true, 'a última leitura é a dos metadados');
  assert.equal(pedido(chamadas.linhas[chamadas.linhas.length - 1]).estado, undefined);
});

test('a rota fica DEPOIS do requireAuth do roteador e usa o requireSuperAdmin (a leitura do código, não só do comportamento)', () => {
  const fonte = readFileSync(new URL('../routes/api.routes.ts', import.meta.url), 'utf8');
  const iAuth = fonte.indexOf('apiRouter.use(requireAuth)');
  const iRota = fonte.indexOf("apiRouter.get('/automacoes/visao-da-rede', requireSuperAdmin, visaoDaRedeHandler)");
  assert.ok(iAuth > 0 && iRota > iAuth, 'a rota está abaixo do requireAuth e com requireSuperAdmin');
});
