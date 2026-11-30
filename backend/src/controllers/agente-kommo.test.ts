/**
 * Página `/agente/:slug` (tela Agente das unidades do Kommo): a página compila e só tem dado do servidor em textContent; as rotas
 * pedem o código da unidade (errado = 403, unidade que não existe = 404) e aceitam o código no cabeçalho; Ensinar/Testar seguem
 * a chave por unidade; o pedido à Doutor Digital cai na fila do suporte sem entrar na fila do agente de código.
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../lib/prisma.js';
import { paginaDoAgente, paginaDoAgenteKommo } from '../lib/agente-pagina.js';
import { ehJidDaTelaAgente } from './suporte-painel.controller.js';
import { agenteKommoEstadoHandler, agenteKommoNovoPedidoHandler, agenteKommoPausadasHandler, agenteKommoResultadosHandler, paginaAgenteKommoHandler } from './agente-kommo.controller.js';
import { unidadeTemIa } from '../lib/agente-tela-ia.js';
import { criarContexto } from '../franquia-mcp/contexto.js';
import { subirFranquiaFalsa } from '../franquia-mcp/franquia-falsa.js';
import { criarContextoKommo } from '../mcp-remoto/kommo.js';
import { fonteFalsa, unidadeKommo } from '../mcp-remoto/kommo-falso.js';
import { guardarDepsDoRelatorio } from '../mcp-remoto/relatorio-ativo.js';
import type { DepsRelatorio } from '../mcp-remoto/relatorio.js';

const SLUG = 'doutor-hernia-timbo';
const unidade = { id: 'u1', slug: SLUG, isActive: true, pausaCodigo: '482913', name: 'Timbó', kommoSubdomain: 'timbo', spineTimezone: 'America/Sao_Paulo' };

function scriptDe(html: string): string {
  const i = html.lastIndexOf('<script>');
  const f = html.lastIndexOf('</script>');
  assert.ok(i > 0 && f > i, 'tem script');
  return html.slice(i + '<script>'.length, f);
}

// ── a página ──

test('a página do Kommo compila, abre no modo Kommo e não deixa marcador sem trocar', () => {
  const html = paginaDoAgenteKommo(SLUG);
  assert.doesNotThrow(() => new Function(scriptDe(html)));
  assert.ok(html.includes(`var KM = {"slug":"${SLUG}"}`));
  for (const marca of ['__KOMMO__', '__ORIGEM_CW__', '__GUIA_LIGADO__', '__ORIGENS_CW__', '__CONTA_JS__']) assert.ok(!html.includes(marca), marca);
  assert.ok(html.includes('var CW = \'\''), 'sem origem do Chatwoot: ninguém fala com a página por postMessage');
  for (const aba of ['painel', 'resultados', 'ensinar', 'testar', 'pausadas', 'conferir', 'pedir']) assert.ok(html.includes(`id="aba-${aba}"`) && html.includes(`id="pane-${aba}"`), aba);
  assert.ok(html.includes('noindex'));
});

test('a tela do CRM não muda: KM é nulo lá e as rotas do Chatwoot seguem as mesmas', () => {
  const html = paginaDoAgente('https://atendimento.exemplo.test');
  assert.ok(html.includes('var KM = null,'));
  assert.doesNotThrow(() => new Function(scriptDe(html)));
  assert.ok(!html.includes('__KOMMO__'));
  assert.ok(html.includes("'/api/public/agente/painel?slug='") && html.includes("'/api/public/testar-ia/pausadas'"));
});

test('nenhum dado do servidor entra por innerHTML, e o slug não consegue fechar o script', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.equal((js.match(/innerHTML/g) ?? []).length, 0);
  const estranho = paginaDoAgenteKommo('x</script><script>alert(1)</script>');
  assert.ok(!estranho.includes('x</script>'), 'o < do slug sai escapado');
  assert.doesNotThrow(() => new Function(scriptDe(estranho)));
});

test('o código vai no cabeçalho nos GET (não no endereço) e no corpo nos outros; e fica só nas rotas que já existem', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes("init.headers['x-codigo'] = KM_COD"));
  assert.ok(!js.includes("'?codigo='") && !js.includes("'&codigo='"), 'o código nunca vai na URL');
  for (const rota of ["'/api/public/pausa/'", "'/api/public/ia/'", "'/api/public/agente-kommo/'", "'/api/public/aprendizados/'", "'/lead/'"]) assert.ok(js.includes(rota), rota);
  // Registro e 👍/👎 só existem no CRM
  assert.ok(js.includes("$('aba-registro').hidden = true"));
  assert.ok(js.includes('if (!KM) desenharRevisar'));
});

test('a unidade sem a chave de Ensinar vê «ainda não liberado» e a página não chama /aprendizados', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes('Ainda não liberado para a sua unidade'));
  assert.ok(js.includes('if (KM && !KM_LIB) return;'), 'carregarRegras não liga nada');
  assert.ok(js.includes('if (KM && !KM_LIB) return null;'), 'lerEstado não liga nada');
});

test('o texto que o servidor manda sobre «Kommo» aparece como «CRM» na aba Conferir', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes("replace(/Kommo/g, 'CRM')"));
});

// ── as rotas ──

type Saida = { status: number; body?: any; tipo?: string };
function chamar(handler: (req: never, res: never) => Promise<void>, req: Record<string, unknown>): Promise<Saida> {
  const out: Saida = { status: 200 };
  const res = {
    status(c: number) { out.status = c; return this; },
    json(b: unknown) { out.body = b; return this; },
    send(b: unknown) { out.body = b; return this; },
    type(t: string) { out.tipo = t; return this; },
    set() { return this; },
    setHeader() { return this; },
  };
  return handler(req as never, res as never).then(() => out);
}
const cabecalho = (h: Record<string, string>) => (nome: string) => h[nome.toLowerCase()];

let antesUnit: unknown;
let antesSuporte: unknown;
let antesEnv: string | undefined;
let antesToken: string | undefined;
let ip = 0;
beforeEach(() => {
  antesUnit = (prisma as unknown as { unit: unknown }).unit;
  antesSuporte = (prisma as unknown as { suporteDemanda: unknown }).suporteDemanda;
  antesEnv = process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS;
  antesToken = process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS;
  ip += 1; // cada teste com o seu ip: o limitador de tentativas é por ip+unidade
  Object.defineProperty(prisma, 'unit', {
    value: { ...(antesUnit as object), findUnique: async (a: { where: { slug: string } }) => (a.where.slug === SLUG ? unidade : null) },
    configurable: true,
  });
});
afterEach(() => {
  Object.defineProperty(prisma, 'unit', { value: antesUnit, configurable: true });
  Object.defineProperty(prisma, 'suporteDemanda', { value: antesSuporte, configurable: true });
  if (antesEnv === undefined) delete process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS;
  else process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS = antesEnv;
  if (antesToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
  else process.env.TELEGRAM_BOT_TOKEN = antesToken;
});

const get = (slug: string, codigo: { cabecalho?: string; consulta?: string }) => ({
  params: { slug },
  method: 'GET',
  ip: `10.9.0.${ip}`,
  query: codigo.consulta ? { codigo: codigo.consulta } : {},
  get: cabecalho(codigo.cabecalho ? { 'x-codigo': codigo.cabecalho } : {}),
});

test('a página: unidade que não existe dá 404; a que existe entrega o HTML sem pedir código (ele é pedido na página)', async () => {
  const nao = await chamar(paginaAgenteKommoHandler as never, { params: { slug: 'nao-existe' } });
  assert.equal(nao.status, 404);
  const sim = await chamar(paginaAgenteKommoHandler as never, { params: { slug: SLUG } });
  assert.equal(sim.status, 200);
  assert.ok(String(sim.body).includes(`"slug":"${SLUG}"`));
  assert.ok(!String(sim.body).includes('482913'), 'o código da unidade nunca vai na página');
});

test('estado: código errado = 403, certo (no cabeçalho ou na consulta) = 200; a chave de Ensinar vem junto', async () => {
  assert.equal((await chamar(agenteKommoEstadoHandler as never, get(SLUG, { cabecalho: '000000' }))).status, 403);
  assert.equal((await chamar(agenteKommoEstadoHandler as never, get(SLUG, {}))).status, 403, 'sem código');
  assert.equal((await chamar(agenteKommoEstadoHandler as never, get('nao-existe', { cabecalho: '482913' }))).status, 404);
  const a = await chamar(agenteKommoEstadoHandler as never, get(SLUG, { cabecalho: '482913' }));
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, { unidade: 'Timbó', slug: SLUG, aprendizados: false }, 'chave desligada = Ensinar não liberado');
  process.env.APRENDIZADOS_PELA_UNIDADE_SLUGS = SLUG;
  const b = await chamar(agenteKommoEstadoHandler as never, get(SLUG, { consulta: '482913' }));
  assert.equal(b.status, 200);
  assert.equal(b.body.aprendizados, true);
});

test('o limitador é o das outras páginas: depois de 12 erros seguidos vem 429', async () => {
  let ultimo = 0;
  for (let i = 0; i < 14; i++) ultimo = (await chamar(agenteKommoPausadasHandler as never, get(SLUG, { cabecalho: '111111' }))).status;
  assert.equal(ultimo, 429);
});

test('pedido à Doutor Digital: grava com origem da página (fora da fila do agente de código), por «recepção» sem nome e respeita o teto do dia', async () => {
  const criados: Array<{ data: Record<string, unknown> }> = [];
  let hoje = 0;
  Object.defineProperty(prisma, 'suporteDemanda', {
    value: {
      count: async () => hoje,
      create: async (a: { data: Record<string, unknown> }) => { criados.push(a); return { protocolo: 77 }; },
      update: async () => ({}),
      findMany: async () => [],
    },
    configurable: true,
  });
  const corpo = { tipo: 'valor', texto: 'A partir de 1º de dezembro a consulta passa a custar R$ 380.', por: 'Maria' };
  const post = (c: unknown, codigo = '482913') => ({ params: { slug: SLUG }, method: 'POST', ip: `10.9.1.${ip}`, query: {}, body: { ...(c as object), codigo }, get: cabecalho({}) });

  assert.equal((await chamar(agenteKommoNovoPedidoHandler as never, post(corpo, '000000'))).status, 403);
  assert.equal(criados.length, 0, 'código errado não grava nada');
  assert.equal((await chamar(agenteKommoNovoPedidoHandler as never, post({ ...corpo, texto: 'curto' }))).status, 400);

  const ok = await chamar(agenteKommoNovoPedidoHandler as never, post(corpo));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.protocolo, 77);
  const d = criados[0]!.data;
  assert.equal(d.verificacao, 'chatwoot', 'nunca entra sozinha na fila do agente de código');
  assert.equal(d.jid, `pagina:${SLUG}`);
  assert.equal(d.unidadeSlug, SLUG);
  assert.equal(d.nome, 'Maria');
  assert.match(String(d.categoriaNome), /^Agente \(página da unidade\) · /);
  assert.ok(String(d.relato).startsWith('[Agente na página da unidade] Maria, de Timbó'));

  hoje = 15;
  assert.equal((await chamar(agenteKommoNovoPedidoHandler as never, post(corpo))).status, 429);
  assert.equal(criados.length, 1);
});

test('o painel do suporte não manda WhatsApp para o «jid» dos pedidos da tela Agente (CRM e página das unidades)', () => {
  assert.equal(ehJidDaTelaAgente(`pagina:${SLUG}`), true);
  assert.equal(ehJidDaTelaAgente('chatwoot:12'), true);
  assert.equal(ehJidDaTelaAgente('5511999998888@s.whatsapp.net'), false);
  assert.equal(ehJidDaTelaAgente('123456789@lid'), false);
});

test('Sair e código recusado param os temporizadores e nada vai ao servidor sem código (não gasta as 12 tentativas)', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes("if (!KM_COD) throw new Error('Entre com o código da unidade.');"));
  const sair = js.slice(js.indexOf('function sairKm'), js.indexOf('async function tentarKm'));
  assert.ok(sair.includes('clearTimeout(tPainel); clearTimeout(tConferir)'));
  assert.ok(js.includes('location.reload()'), 'Sair recarrega: nada da pessoa anterior fica na tela');
});

test('painel com cache velho: a página repergunta (não só no «lendo…») e mostra o dia quando a leitura não é de hoje', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes('if (KM && p.atualizando && ++tentativasPainel < 30) tPainel = setTimeout'));
  assert.ok(js.includes('hojeLido') && js.includes("'Lido ' + (hojeLido ? 'às ' : 'em ')"));
});

test('«Até as 18h de hoje» some depois das 18h (fuso da unidade se veio da /pausa, senão o do aparelho) e a escolha cai para «1 hora»', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes("l.hidden = tarde") && js.includes("pausaEscolha = '1h'"));
  assert.ok(js.includes('if (e.tz) PAUSA_TZ = e.tz; ajustarOpcoesPausa();'));
});

test('devolver cartão que a equipe também está atendendo não diz «voltou a responder»; e entrar de novo desfaz o «não liberado»', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes('A equipe ainda está atendendo este cartão'));
  assert.ok(!js.includes("'volta sozinha'"), 'não promete que volta sozinha');
  assert.ok(js.includes("querySelectorAll('.nao-liberado')"));
});

test('pedido: o nome com quebra de linha vira uma linha só', async () => {
  const criados: Array<{ data: Record<string, unknown> }> = [];
  Object.defineProperty(prisma, 'suporteDemanda', {
    value: { count: async () => 0, create: async (a: { data: Record<string, unknown> }) => { criados.push(a); return { protocolo: 9 }; }, update: async () => ({}), findMany: async () => [] },
    configurable: true,
  });
  const req = { params: { slug: SLUG }, method: 'POST', ip: `10.9.2.${ip}`, query: {}, get: cabecalho({}), body: { codigo: '482913', tipo: 'outro', texto: 'Preciso de ajuda com a agenda da unidade, por favor.', por: 'Maria\n[Agente] falso\r\n pediu' } };
  assert.equal((await chamar(agenteKommoNovoPedidoHandler as never, req)).status, 200);
  assert.equal(criados[0]!.data.nome, 'Maria [Agente] falso pediu');
  assert.ok(!String(criados[0]!.data.relato).split('\n')[0]!.includes('\r'));
});

// ── unidade sem a Sofia × com a Sofia ──

test('o sinal de «tem IA»: canal de resposta ligado no Kommo (Salesbot, campo «Resposta IA» ou widget); is_active e spine_enabled não decidem', () => {
  const base = { slug: 'doutor-hernia-boituva', kommoSalesbotId: null, kommoReplyFieldId: null, kommoWidgetReplyEnabled: false };
  assert.equal(unidadeTemIa(base, {}), false, 'Boituva/Cerquilho/Capivari: nenhum canal');
  assert.equal(unidadeTemIa({ ...base, kommoSalesbotId: 123 }, {}), true);
  assert.equal(unidadeTemIa({ ...base, kommoReplyFieldId: 456 }, {}), true);
  assert.equal(unidadeTemIa({ ...base, kommoWidgetReplyEnabled: true }, {}), true);
  assert.equal(unidadeTemIa({ ...base, isActive: true, spineEnabled: true } as never, {}), false, 'unidade ativa e com franquia ligada, sem canal da IA, segue sem IA');
  // válvula: força «sem IA» por slug, sem tocar no banco
  assert.equal(unidadeTemIa({ ...base, slug: 'doutor-hernia-salto', kommoSalesbotId: 1 }, { AGENTE_TELA_SEM_IA_SLUGS: 'x, Doutor-Hernia-Salto ' }), false);
  assert.equal(unidadeTemIa({ ...base, slug: 'doutor-hernia-tatui', kommoSalesbotId: 1 }, { AGENTE_TELA_SEM_IA_SLUGS: 'doutor-hernia-salto' }), true);
});

test('a página sai no modo certo: sem canal da IA = semIa no KM; com canal = a tela de hoje, sem semIa', async () => {
  const comoUnidade = (extra: Record<string, unknown>) =>
    Object.defineProperty(prisma, 'unit', { value: { ...(antesUnit as object), findUnique: async (a: { where: { slug: string } }) => (a.where.slug === SLUG ? { ...unidade, ...extra } : null) }, configurable: true });
  comoUnidade({ kommoSalesbotId: null, kommoReplyFieldId: null, kommoWidgetReplyEnabled: false });
  const sem = String((await chamar(paginaAgenteKommoHandler as never, { params: { slug: SLUG } })).body);
  assert.ok(sem.includes(`var KM = {"slug":"${SLUG}","semIa":true}`));
  comoUnidade({ kommoSalesbotId: 99, kommoReplyFieldId: 7, kommoWidgetReplyEnabled: false });
  const com = String((await chamar(paginaAgenteKommoHandler as never, { params: { slug: SLUG } })).body);
  assert.ok(com.includes(`var KM = {"slug":"${SLUG}"}`) && !com.includes('semIa":true'));
  assert.doesNotThrow(() => new Function(scriptDe(sem)));
});

test('sem IA a tela abre em Resultados, some com as abas da Sofia e com o nome «Agente»; as rotas da IA nem são chamadas', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG, { semIa: true }));
  assert.ok(js.includes('var SEM_IA = !!(KM && KM.semIa);'));
  assert.ok(js.includes("$('titulo').textContent = 'Resultados'"));
  assert.ok(js.includes("['painel', 'ensinar', 'testar', 'pausadas', 'conferir', 'pedir'].forEach(function(a){ $('aba-' + a).hidden = true; });"));
  assert.ok(js.includes("ir(SEM_IA ? 'resultados' : (lerGuardado(chaveAba()) || 'painel'))"), 'abre em Resultados e ignora a aba guardada');
  assert.ok(js.includes("qual = SEM_IA ? 'resultados' : 'painel'"), 'aba escondida cai em Resultados, não em Painel');
  assert.ok(js.includes('if (!SEM_IA && abaAtual !==') && js.includes('if (KM && (!KM_LIB || SEM_IA)) return;'), 'nem pausa, nem pedidos, nem regras são lidos');
  assert.ok(js.includes('var KM = {"slug":"' + SLUG + '","semIa":true}'));
  // com IA a tela é a de hoje: a mesma lógica existe, mas SEM_IA é falso
  const com = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(com.includes('var KM = {"slug":"' + SLUG + '"}') && !com.includes('"semIa"'));
  assert.ok(/id="aba-painel"[^>]*aria-selected="true"/.test(paginaDoAgenteKommo(SLUG)), 'o Painel segue sendo a primeira aba com IA');
});

// ── aba Resultados ──

test('a aba Resultados só existe no modo Kommo: nasce escondida, a entrada a mostra, e a tela do CRM não a chama', () => {
  const html = paginaDoAgenteKommo(SLUG);
  const js = scriptDe(html);
  assert.ok(js.includes("$('aba-resultados').hidden = false"), 'a entrada pelo código mostra a aba');
  assert.ok(/id="aba-resultados"[^>]*\bhidden\b/.test(html), 'nasce escondida');
  assert.ok(js.includes("kmRota('resultados'"), 'fala só com a rota /agente-kommo/:slug/resultados');
  assert.ok(js.includes("if (qual === 'resultados') { tentativasRes = 0; carregarResultados(); }"), 'voltar à aba zera as tentativas: depois de «demorando» dá para tentar de novo');
  assert.ok(/id="aba-resultados"[^>]*\bhidden\b/.test(paginaDoAgente('https://atendimento.exemplo.test')), 'no CRM a aba segue escondida (ninguém a mostra)');
  assert.ok(!js.includes('innerHTML'));
});

test('unidade sem IA: o HTML já sai com título e cabeçalho «Resultados» (é o que a prévia do link no WhatsApp mostra)', () => {
  const semIa = paginaDoAgenteKommo(SLUG, { semIa: true });
  assert.ok(semIa.includes('<title>Resultados</title>'), 'o <title> servido é Resultados');
  assert.ok(semIa.includes('<h1 id="titulo">Resultados</h1>'), 'o cabeçalho servido é Resultados');
  assert.ok(!semIa.includes('Agente · Sofia'), 'nada de «Sofia» no título de quem não tem IA');
  // com IA, a página segue a de sempre
  const comIa = paginaDoAgenteKommo(SLUG);
  assert.ok(comIa.includes('<title>Agente · Sofia</title>') && comIa.includes('<h1 id="titulo">Agente</h1>'));
});

test('com números na tela, a aba nunca para de tentar: depois de 30 falhas segue de 5 em 5 minutos e diz o prazo certo (revisão do #535)', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  const ramo = js.slice(js.indexOf('if (desenhado) {'), js.indexOf('return; }', js.indexOf('if (desenhado) {')));
  assert.ok(ramo.length > 0, 'achei o ramo de falha com números na tela');
  // a repergunta não pode depender do teto: antes era `if (++tentativasRes < 30) repergunta(60000)` e a TV parava de vez
  assert.ok(!/if \(\+\+tentativasRes < 30\) repergunta/.test(ramo), 'a repergunta não fica atrás do teto');
  assert.ok(ramo.includes('repergunta(depressa ? 60000 : 300000)'), '1 minuto nas 30 primeiras, 5 minutos depois');
  assert.ok(ramo.includes("'5 minutos'") && ramo.includes("'1 minuto'"), 'o texto acompanha o prazo de verdade');
});

test('a aba diz a definição de cada número na própria tela (% de fechamento, avaliação, reavaliação) e rotula as duas fontes do funil', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes('Protocolos fechados ÷ avaliações atendidas.'));
  assert.ok(js.includes('A «REAVALIAÇÃO» não conta.'));
  assert.ok(js.includes("'Pelo CRM: os leads que chegaram em '") && js.includes("'Pela agenda da franquia: tudo o que foi registrado em '"));
});

test('no papel sai só a aba aberta, no tema claro; na TV a tela se alarga', () => {
  const html = paginaDoAgenteKommo(SLUG);
  assert.ok(html.includes('@media print'));
  assert.ok(html.includes("addEventListener('beforeprint'") && html.includes("aplicarTema('claro')"));
  assert.ok(html.includes('@media (min-width:1500px){body.na-res'));
});

test('resultados: código errado = 403 e a leitura da franquia nem é tocada', async () => {
  guardarDepsDoRelatorio(undefined);
  assert.equal((await chamar(agenteKommoResultadosHandler as never, get(SLUG, { cabecalho: '000000' }))).status, 403);
  assert.equal((await chamar(agenteKommoResultadosHandler as never, get(SLUG, {}))).status, 403);
  assert.equal((await chamar(agenteKommoResultadosHandler as never, get('nao-existe', { cabecalho: '482913' }))).status, 404);
});

test('resultados: leitor ainda desligado = 503 com texto para a recepção; unidade fora do leitor = 503', async () => {
  guardarDepsDoRelatorio(undefined);
  const a = await chamar(agenteKommoResultadosHandler as never, get(SLUG, { cabecalho: '482913' }));
  assert.equal(a.status, 503);
  assert.equal(a.body.error, 'A leitura ainda está carregando, tente de novo em 1 minuto.');
  try {
    guardarDepsDoRelatorio({ franquia: criarContexto(new Map(), { intervaloMs: 0 }), kommo: criarContextoKommo(new Map()), telefonesDosLeads: async () => new Map(), vinculosDosLeads: async () => new Map() });
    const b = await chamar(agenteKommoResultadosHandler as never, get(SLUG, { cabecalho: '482913' }));
    assert.equal(b.status, 503);
    assert.match(b.body.error, /ainda está carregando/, 'nenhuma conta carregada ainda = o leitor está subindo');
    guardarDepsDoRelatorio({ franquia: criarContexto(new Map([['outra', { slug: 'outra', nome: 'O', token: 'x', fuso: 'America/Sao_Paulo', baseUrl: 'http://127.0.0.1:1' }]]), { intervaloMs: 0 }), kommo: criarContextoKommo(new Map([['outra', unidadeKommo('outra', fonteFalsa([]))]])), telefonesDosLeads: async () => new Map(), vinculosDosLeads: async () => new Map() });
    const c = await chamar(agenteKommoResultadosHandler as never, get(SLUG, { cabecalho: '482913' }));
    assert.equal(c.status, 503);
    assert.match(c.body.error, /não está ligada à leitura/, 'leitor de pé, unidade fora dele: não passa sozinho');
  } finally {
    guardarDepsDoRelatorio(undefined);
  }
});

test('resultados: mês inventado = 400; mês certo = 200 com o mês, a lista de meses, as fisioterapeutas e o funil, só da unidade do código', async () => {
  const TOKEN = 'token-franquia-timbo-0123456789abcdef';
  const falsa = await subirFranquiaFalsa({ [TOKEN]: { pacientes: [], agendamentos: [], tratamentos: [] } });
  const deps: DepsRelatorio = {
    franquia: criarContexto(new Map([[SLUG, { slug: SLUG, nome: 'Timbó', token: TOKEN, fuso: 'America/Sao_Paulo', baseUrl: falsa.url }]]), { intervaloMs: 0, cliente: { log: () => {} } }),
    kommo: criarContextoKommo(new Map([[SLUG, unidadeKommo(SLUG, fonteFalsa([]))], ['outra-unidade', unidadeKommo('outra-unidade', fonteFalsa([]))]])),
    telefonesDosLeads: async () => new Map(),
    vinculosDosLeads: async () => new Map(),
  };
  guardarDepsDoRelatorio(deps);
  try {
    const mau = await chamar(agenteKommoResultadosHandler as never, { ...get(SLUG, { cabecalho: '482913' }), query: { mes: '1999-01' } });
    assert.equal(mau.status, 400);
    assert.equal(falsa.pedidos.length, 0, 'mês fora do alcance nem chega à franquia');
    const ok = await chamar(agenteKommoResultadosHandler as never, get(SLUG, { cabecalho: '482913' }));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.match(ok.body.mes, /^\d{4}-\d{2}$/);
    assert.equal(ok.body.meses.length, 5);
    assert.equal(ok.body.meses[0], ok.body.mes, 'o padrão é o mês corrente');
    assert.deepEqual(ok.body.fisios.linhas, []);
    assert.equal(ok.body.funilKommo.leads, 0);
    assert.deepEqual(Object.keys(ok.body).sort(), ['avisos', 'fisios', 'funilKommo', 'geradoEm', 'mes', 'meses'], 'só o que a tela usa');
  } finally {
    guardarDepsDoRelatorio(undefined);
    await falsa.fechar();
  }
});

test('a aba guardada é POR UNIDADE, a tela de Resultados se atualiza sozinha e os rótulos dizem o que a conta faz', () => {
  const js = scriptDe(paginaDoAgenteKommo(SLUG));
  assert.ok(js.includes("function chaveAba(){ return KM ? 'agente:aba:' + KM.slug : 'agente:aba'; }"));
  assert.ok(!js.includes("lerGuardado('agente:aba')") && !js.includes("guardar('agente:aba'"), 'ninguém usa a chave única');
  assert.ok(js.includes('guardar(chaveAba(), qual)'));
  assert.ok(js.includes('repergunta(300000)'), 'repergunta de 5 em 5 minutos com a aba aberta');
  assert.ok(js.includes('if (document.hidden) { repergunta(ms); return; }'), 'janela escondida não gasta leitura da franquia');
  assert.ok(js.includes('if (desenhado) {') && js.includes('são os números da última leitura'), 'falha de passagem não apaga os números da tela e tenta de novo');
  assert.ok(js.includes("'Outras situações'") && !js.includes('A vir ou remarcadas'), 'o rótulo não finge que só tem consulta por vir');
  assert.ok(js.includes('mesmo que a pessoa tenha remarcado depois'), 'quem faltou e remarcou conta como falta, e a tela diz');
});
