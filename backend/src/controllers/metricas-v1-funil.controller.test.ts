/**
 * `GET /api/v1/funil` (P5) com portas falsas (Chatwoot, Meta, banco) e o relógio fixo:
 *  - IGUALDADE com a tela «Gestor» para o mesmo período (contatos, agendamentos, vendas, investido, faturado, retorno, CAC, custo por consulta e cada linha por campanha);
 *  - o comparecimento sai da etapa do CRM; as taxas entre etapas e o custo por etapa saem dos contadores;
 *  - sem Meta o funil mostra os números do CRM e diz por quê (código fixo em `fontes`), sem inventar zero;
 *  - quem não é da gestão é recusado e nada é lido; token nunca na URL nem na resposta; só agregados (nenhum nome ou telefone).
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.CHATWOOT_GESTORES = 'ana@dd.com';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

// quarta 18/11/2026, 11:00 em Belém (só o Date é simulado)
mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-18T14:00:00Z') });
const AGORA_S = Math.floor(Date.now() / 1000);

const conversa = (id: number, o: Record<string, any> = {}, sender: Record<string, unknown> = {}) => ({
  id, status: 'open', inbox_id: 3, created_at: AGORA_S - 3600, last_activity_at: AGORA_S - 600, labels: [], custom_attributes: {},
  meta: { sender: { name: `Paciente ${id}`, phone_number: '+5594999990000', custom_attributes: sender }, assignee: null }, last_non_activity_message: null, ...o,
});
let CONVERSAS: any[] = [];
const PERFIS: Record<string, unknown> = {
  admin: { id: 1, name: 'Suzanne', email: 's@dd.com', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia', email: 'bia@dd.com', accounts: [{ id: 1, role: 'agent' }] },
  admin2: { id: 4, name: 'Dona da conta 2', email: 'd2@dd.com', accounts: [{ id: 2, role: 'administrator' }] },
};
const chamadas: Array<{ url: string; headers: Record<string, string> }> = [];
let graph: ((url: string) => unknown) | null = null;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  chamadas.push({ url: u, headers });
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (u.startsWith('https://graph.facebook.com')) return graph ? json(graph(u)) : json({ error: { code: 190 } }, 400);
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? json(PERFIS[headers['access-token']!]) : json({}, 401);
  if (u.includes('/inboxes')) return json({ payload: [{ id: 3, name: 'WhatsApp' }, { id: 4, name: 'Histórico' }] });
  if (u.includes('/conversations?')) return json({ data: { payload: new URL(u).searchParams.get('inbox_id') === '3' ? CONVERSAS : [] } });
  if (u.includes('/messages')) {
    // o anúncio de origem: a conversa 11 veio do anúncio 111 (campanha 9001), a 12 do anúncio 222 (que a Meta não lista)
    const id = Number(/conversations\/(\d+)\/messages/.exec(u)?.[1]);
    const anuncio = id === 11 ? '1110000001' : id === 12 ? '2220000002' : null;
    return json({ payload: anuncio ? [{ id: 1, message_type: 0, created_at: AGORA_S - 3500, content_attributes: { referral: { source_id: anuncio, source_type: 'ad', headline: 'Anúncio' } } }] : [] });
  }
  return json({ payload: [] });
}) as typeof fetch;

let transicoes: Array<{ conversationId: number; valor: string }> = [];
const { prisma } = await import('../lib/prisma.js');
const falsoPrisma = {
  chatwootReguaVisto: {
    findMany: async (a: any) => transicoes.filter((t) => (typeof a.where.valor === 'string' ? t.valor === a.where.valor : a.where.valor.in.includes(t.valor)) && a.where.conversationId.in.includes(t.conversationId)).map((t) => ({ conversationId: t.conversationId })),
    findFirst: async () => ({ desde: new Date('2026-11-01T00:00:00Z') }),
  },
  unit: { findUnique: async () => null, findMany: async () => [{ id: 'u-parau', slug: 'doutor-hernia-parauapebas', name: 'Parauapebas', metaWabaId: null, metaAccessToken: null, igUserId: null, igAccessToken: null }] },
  unitMetaAdsConta: { findMany: async () => [] },
  funilTarefa: { findMany: async () => [] },
};
for (const [k, v] of Object.entries(falsoPrisma)) Object.defineProperty(prisma, k, { value: v, configurable: true });

const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { limparCacheDeAnuncios } = await import('../lib/meta-anuncios.js');
const { _esquecerLeituraDoFunil, funilGestorHandler } = await import('./funil.controller.js');
const { funilV1Handler } = await import('./metricas-v1-funil.controller.js');

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const pedido = (login: string | null, query: Record<string, string> = {}) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@dd.com' });
  return { query, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const TOKEN_ADS = 'token-ads-secreto-nao-vaza';

function ligarMeta() {
  process.env.META_ADS_TOKEN_PARAUAPEBAS = TOKEN_ADS;
  process.env.META_ADS_CONTA_PARAUAPEBAS = 'act_55512345';
  graph = (url) =>
    url.includes('level=account')
      ? { data: [{ spend: '600', date_start: '2026-11-18' }] }
      : { data: [
          { ad_id: '1110000001', ad_name: 'Vídeo A', campaign_id: '9001', campaign_name: 'Campanha X', spend: '500', account_currency: 'BRL', impressions: '10000', clicks: '200', actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '10' }] },
          { ad_id: '1110000009', ad_name: 'Vídeo B', campaign_id: '9002', campaign_name: 'Campanha Y', spend: '100', account_currency: 'BRL', impressions: '2000', clicks: '40', actions: [{ action_type: 'lead', value: '1' }] },
        ] };
}
function desligarMeta() {
  graph = null;
  delete process.env.META_ADS_TOKEN_PARAUAPEBAS;
  delete process.env.META_ADS_CONTA_PARAUAPEBAS;
}
function reiniciar() {
  _esquecerLeituraDoFunil();
  limparCacheDeAnuncios();
  _esquecerSessoesConferidas();
  transicoes = [];
  chamadas.length = 0;
  CONVERSAS = [
    conversa(11, { custom_attributes: { qualificacao: 'Quente', etapa: 'Compareceu', data_consulta: '2026-11-17' } }), // campanha 9001; chegou, agendou, compareceu
    conversa(12, { custom_attributes: { etapa: 'Fechou', fechou_tratamento: 'sim', valor_fechado: '2620' } }), // anúncio fora da lista da Meta; fechou
    conversa(13, { custom_attributes: { etapa: 'Agendado' } }, { campanha_codigo: 'CODX' }), // só o código; agendou
    conversa(14, {}), // sem campanha, não passou do contato
    conversa(15, { created_at: AGORA_S - 40 * 86_400, custom_attributes: { etapa: 'Fechou', fechou_tratamento: 'sim' } }), // antiga: fora de todos os períodos curtos
  ];
}
const IGUAL: Array<[string, string]> = [['hoje', 'fimdia'], ['7d', 'semana'], ['15d', 'quinzena'], ['mes', 'mes']];
const qtd = (etapas: any[], nome: string) => etapas.find((e) => e.etapa === nome).quantidade;

// ── a porta ──────────────────────────────────────────────────────────────────────────────────────

test('quem não é da gestão (sem login, login inválido, agente comum, conta alheia) é recusado e nada é lido do CRM nem da Meta', async () => {
  reiniciar();
  ligarMeta();
  for (const [login, query] of [[null, {}], ['intruso', {}], ['agente', {}], ['admin2', {}], ['admin', { conta: '2' }]] as const) {
    const r = resp();
    await funilV1Handler(pedido(login, query), asRes(r));
    assert.equal(r.codigo, 403, `${login} ${JSON.stringify(query)}`);
    assert.equal(r.corpo?.dados, undefined);
  }
  assert.ok(!chamadas.some((c) => c.url.startsWith('https://graph.facebook.com')), 'nada da Meta');
  assert.ok(!chamadas.some((c) => c.url.includes('/conversations')), 'nada do CRM');
  desligarMeta();
});

test('parâmetros: período, modo, por e unidade ruins = 400 com o campo; por=campanha só existe na coorte', async () => {
  reiniciar();
  for (const [q, campo] of [[{ modo: 'x' }, 'modo'], [{ por: 'x' }, 'por'], [{ periodo: 'ontem' }, 'periodo'], [{ modo: 'evento', por: 'campanha' }, 'por']] as const) {
    const r = resp();
    await funilV1Handler(pedido('admin', q), asRes(r));
    assert.equal(r.codigo, 400, JSON.stringify(q));
    assert.equal(r.corpo.campo, campo);
  }
  const alheia = resp();
  await funilV1Handler(pedido('admin', { unidade: 'doutor-hernia-outra' }), asRes(alheia));
  assert.equal(alheia.codigo, 404);
});

// ── a IGUALDADE com a tela Gestor ────────────────────────────────────────────────────────────────

test('IGUALDADE com a tela «Gestor» no mesmo período: contatos, agendamentos, vendas, investido, faturado, retorno, CAC, custo por consulta e cada linha por campanha', async () => {
  for (const [v1, gestor] of IGUAL) {
    reiniciar();
    ligarMeta();
    const g = resp();
    await funilGestorHandler(pedido('admin', { periodo: gestor }), asRes(g));
    assert.equal(g.codigo, 200, gestor);
    const a = resp();
    await funilV1Handler(pedido('admin', { periodo: v1, por: 'campanha' }), asRes(a));
    assert.equal(a.codigo, 200, JSON.stringify(a.corpo));
    const f = a.corpo.dados.funil;
    const painel = g.corpo;
    assert.equal(qtd(f.etapas, 'contato'), painel.leads, `${v1}: contatos = leads do Gestor`);
    assert.equal(qtd(f.etapas, 'agendamento'), painel.agendaram, `${v1}: agendamentos`);
    assert.equal(qtd(f.etapas, 'venda'), painel.fecharam, `${v1}: vendas`);
    assert.deepEqual(f.etapas.find((e: any) => e.etapa === 'investimento').valor, { valor: painel.investido.valor, moeda: painel.investido.moeda }, `${v1}: investido`);
    assert.deepEqual(f.faturado, { valor: painel.faturado.valor, moeda: 'BRL' }, `${v1}: faturado`);
    assert.equal(f.faturadoFonte, painel.faturado.fonte);
    assert.equal(f.indicadores.retorno, painel.indicadores.retorno);
    assert.equal(f.indicadores.cac?.valor ?? null, painel.indicadores.cac);
    assert.equal(f.indicadores.custoPorConsulta?.valor ?? null, painel.indicadores.custoPorConsulta);
    // cada linha por campanha: as mesmas contas da tela, na mesma ordem
    const linhasTela = [...painel.campanhas, ...(painel.semCampanha.leads > 0 ? [painel.semCampanha] : [])];
    assert.deepEqual(a.corpo.dados.campanhas.map((l: any) => l.chave), linhasTela.map((l: any) => l.chave), `${v1}: as mesmas linhas, na mesma ordem`);
    a.corpo.dados.campanhas.forEach((l: any, i: number) => {
      const t = linhasTela[i];
      assert.equal(qtd(l.etapas, 'contato'), t.leads, `${v1} ${l.chave}: contatos`);
      assert.equal(qtd(l.etapas, 'agendamento'), t.agendou, `${v1} ${l.chave}: agendamentos`);
      assert.equal(qtd(l.etapas, 'venda'), t.fechou, `${v1} ${l.chave}: vendas`);
      assert.equal(l.investido?.valor ?? null, t.investido, `${v1} ${l.chave}: investido`);
      assert.equal(l.cac?.valor ?? null, t.cac, `${v1} ${l.chave}: CAC`);
      assert.equal(l.faturado.valor, t.faturado, `${v1} ${l.chave}: faturado`);
    });
    desligarMeta();
  }
});

// ── as contas do funil ───────────────────────────────────────────────────────────────────────────

test('o funil do período: comparecimento pela etapa do CRM, taxas entre etapas, custo por etapa e a Meta AO LADO (conversas iniciadas não viram contato)', async () => {
  reiniciar();
  ligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', por: 'campanha' }), asRes(r));
  assert.equal(r.codigo, 200);
  const { funil, campanhas, moeda } = r.corpo.dados;
  assert.equal(moeda, 'BRL');
  // 4 contatos novos (a conversa de 40 dias fica de fora); 3 agendaram (11, 12, 13); 2 compareceram (11, 12); 1 fechou (12)
  assert.deepEqual(['contato', 'agendamento', 'comparecimento', 'venda'].map((n) => qtd(funil.etapas, n)), [4, 3, 2, 1]);
  const e = Object.fromEntries(funil.etapas.map((x: any) => [x.etapa, x]));
  assert.deepEqual(e.investimento.valor, { valor: 600, moeda: 'BRL' });
  assert.equal(e.agendamento.taxaDaAnterior, 75);
  assert.equal(e.comparecimento.taxaDaAnterior, 66.67);
  assert.equal(e.venda.taxaDaAnterior, 50);
  assert.equal(e.venda.taxaDosContatos, 25);
  assert.deepEqual(e.contato.custoPorUnidade, { valor: 150, moeda: 'BRL' });
  assert.deepEqual(e.venda.custoPorUnidade, { valor: 600, moeda: 'BRL' });
  // a Meta ao lado, com o nome certo: «conversas iniciadas» e «leads (Meta)», nunca somados aos contatos
  assert.deepEqual(funil.meta, { conversasIniciadas: 10, leadsMeta: 1, cliques: 240, impressoes: 12000 });
  assert.equal(funil.faturado.valor, 2620);
  // por campanha: a 9001 teve o contato 11 (agendou e compareceu); a 9002 gastou e não trouxe contato; as outras linhas vêm do código e do anúncio fora da lista
  const por = Object.fromEntries(campanhas.map((l: any) => [l.chave, l]));
  assert.equal(qtd(por['camp:9001'].etapas, 'comparecimento'), 1);
  assert.deepEqual(por['camp:9001'].meta, { conversasIniciadas: 10, leadsMeta: 0 });
  assert.equal(qtd(por['camp:9002'].etapas, 'contato'), 0, 'campanha que gastou e não trouxe contato aparece');
  assert.deepEqual(por['camp:9002'].investido, { valor: 100, moeda: 'BRL' });
  assert.equal(qtd(por['cod:CODX'].etapas, 'agendamento'), 1);
  assert.equal(qtd(por['ad:2220000002'].etapas, 'venda'), 1);
  assert.equal(por.sem.investido, null);
  // o relato diz o que é o quê
  assert.ok(r.corpo.dados.definicoes.some((d: any) => d.campo === 'conversasIniciadas'));
  assert.match(r.corpo.avisos.join(' '), /Meta.*CRM/);
  desligarMeta();
});

test('só agregados e sem segredo: nenhum nome, telefone, token ou id de conta de anúncios na resposta; o token da Meta só no cabeçalho', async () => {
  reiniciar();
  ligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', por: 'campanha' }), asRes(r));
  const texto = JSON.stringify(r.corpo);
  for (const proibido of [TOKEN_ADS, '55512345', '+5594999990000', 'Paciente 1', 'token-da-conta']) assert.ok(!texto.includes(proibido), proibido);
  for (const c of chamadas.filter((x) => x.url.startsWith('https://graph.facebook.com'))) {
    assert.equal(c.headers.Authorization, `Bearer ${TOKEN_ADS}`);
    assert.ok(!c.url.includes(TOKEN_ADS));
  }
  desligarMeta();
});

test('sem a conta de anúncios: o funil mostra os números do CRM, investimento e custos null (não zero) e a fonte diz o código «escolher_conta»', async () => {
  reiniciar();
  desligarMeta();
  process.env.META_ADS_TOKEN_PARAUAPEBAS = TOKEN_ADS; // tem token, falta só escolher a conta
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  assert.equal(r.codigo, 200);
  const { funil, moeda } = r.corpo.dados;
  assert.equal(moeda, null);
  const e = Object.fromEntries(funil.etapas.map((x: any) => [x.etapa, x]));
  assert.equal(e.investimento.valor, null);
  assert.equal(e.contato.custoPorUnidade, null);
  assert.equal(e.venda.custoPorUnidade, null);
  assert.equal(e.contato.quantidade, 4);
  assert.equal(e.venda.quantidade, 1);
  assert.equal(funil.meta, null);
  assert.equal(funil.indicadores.cac, null);
  const meta = r.corpo.fontes.find((f: any) => f.fonte === 'meta_ads');
  assert.equal(meta.estado, 'conectar');
  assert.equal(meta.codigo, 'escolher_conta');
  // as outras fontes seguem
  assert.equal(r.corpo.fontes.find((f: any) => f.fonte === 'chatwoot').estado, 'ok');
  delete process.env.META_ADS_TOKEN_PARAUAPEBAS;
});

test('a Meta recusando o token: fonte «erro» (token_recusado ou meta_indisponivel), o funil do CRM continua', async () => {
  reiniciar();
  process.env.META_ADS_TOKEN_PARAUAPEBAS = TOKEN_ADS;
  process.env.META_ADS_CONTA_PARAUAPEBAS = '55512345';
  graph = null; // 400 / código 190
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  assert.equal(r.codigo, 200);
  const meta = r.corpo.fontes.find((f: any) => f.fonte === 'meta_ads');
  assert.equal(meta.estado, 'erro');
  assert.equal(r.corpo.dados.funil.etapas.find((e: any) => e.etapa === 'investimento').valor, null);
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'contato'), 4);
  assert.ok(!JSON.stringify(r.corpo).includes(TOKEN_ADS));
  desligarMeta();
});

// ── modo evento ──────────────────────────────────────────────────────────────────────────────────

test('modo EVENTO: contatos = os que chegaram no período; agendamentos, comparecimentos e vendas = conversas que ENTRARAM na etapa no período (memória da régua), de qualquer data de chegada', async () => {
  reiniciar();
  ligarMeta();
  // a conversa 15 (de 40 dias atrás) fechou HOJE: entra na venda do período no modo evento, e não no modo coorte
  transicoes = [
    { conversationId: 11, valor: 'Agendado' }, { conversationId: 13, valor: 'Agendado' }, { conversationId: 15, valor: 'Agendado' },
    { conversationId: 11, valor: 'Compareceu' },
    { conversationId: 15, valor: 'Fechou' }, { conversationId: 12, valor: 'Fechou' },
  ];
  const ev = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', modo: 'evento' }), asRes(ev));
  assert.equal(ev.codigo, 200, JSON.stringify(ev.corpo));
  assert.equal(ev.corpo.dados.modo, 'evento');
  assert.deepEqual(['contato', 'agendamento', 'comparecimento', 'venda'].map((n) => qtd(ev.corpo.dados.funil.etapas, n)), [4, 4, 3, 2], 'agendamento = Agendado ou etapa posterior (11, 13, 15, 12); comparecimento = Compareceu, Pós-consulta ou Fechou (11, 15, 12); venda = Fechou (15, 12)');
  assert.equal(ev.corpo.dados.campanhas, null, 'sem tabela por campanha no modo evento');
  assert.match(ev.corpo.avisos.join(' '), /ENTRARAM na etapa/);
  // a coorte, para o mesmo período, NÃO conta a conversa de 40 dias
  const co = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(co));
  assert.equal(qtd(co.corpo.dados.funil.etapas, 'venda'), 1);
  desligarMeta();
});

test('modo evento: se o período começa antes da memória da régua, avisa que o número fica abaixo do real', async () => {
  reiniciar();
  ligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: 'mes_anterior', modo: 'evento' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.dados.registroDesde, '2026-11-01');
  assert.match(r.corpo.avisos.join(' '), /memória da régua começa em 2026-11-01/);
  desligarMeta();
});

test('moeda: o faturado é SEMPRE em real, mesmo com a conta de anúncios em dólar; o retorno não divide real por dólar (null + aviso); custo por etapa e CAC seguem em dólar', async () => {
  reiniciar();
  process.env.META_ADS_TOKEN_PARAUAPEBAS = TOKEN_ADS;
  process.env.META_ADS_CONTA_PARAUAPEBAS = 'act_55512345';
  graph = (url) => (url.includes('level=account') ? { data: [{ spend: '100', date_start: '2026-11-18' }] } : { data: [{ ad_id: '1110000001', ad_name: 'A', campaign_id: '9001', campaign_name: 'Camp', spend: '100', account_currency: 'USD' }] });
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', por: 'campanha' }), asRes(r));
  assert.equal(r.codigo, 200);
  const { funil, campanhas, moeda } = r.corpo.dados;
  assert.equal(moeda, 'USD');
  assert.deepEqual(funil.faturado, { valor: 2620, moeda: 'BRL' }, 'o valor fechado é em real');
  assert.equal(funil.indicadores.retorno, null, 'nada de dividir real por dólar');
  assert.deepEqual(funil.indicadores.cac, { valor: 100, moeda: 'USD' });
  assert.deepEqual(funil.etapas.find((e: any) => e.etapa === 'contato').custoPorUnidade, { valor: 25, moeda: 'USD' });
  assert.ok(campanhas.every((l: any) => l.faturado.moeda === 'BRL'));
  assert.match(r.corpo.avisos.join(' '), /cobra em USD e o faturado é em real/);
  desligarMeta();
});

test('sem a Meta lida o faturado em real continua aparecendo (vem do CRM, não da Meta)', async () => {
  reiniciar();
  desligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', por: 'campanha' }), asRes(r));
  assert.deepEqual(r.corpo.dados.funil.faturado, { valor: 2620, moeda: 'BRL' });
  assert.equal(r.corpo.dados.funil.indicadores.retorno, null);
  assert.ok(r.corpo.dados.campanhas.some((l: any) => l.faturado && l.faturado.moeda === 'BRL'));
});

test('comparecimento: quem compareceu e DEPOIS foi movido para «Perdido» continua contando (memória da régua); sem a memória e sem a etapa, não', async () => {
  reiniciar();
  ligarMeta();
  CONVERSAS.push(conversa(16, { custom_attributes: { etapa: 'Perdido', data_consulta: '2026-11-16' } })); // tinha consulta, hoje está Perdido
  const sem = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(sem));
  assert.equal(qtd(sem.corpo.dados.funil.etapas, 'comparecimento'), 2, 'sem a memória: só as etapas de hoje');
  reiniciar();
  CONVERSAS.push(conversa(16, { custom_attributes: { etapa: 'Perdido', data_consulta: '2026-11-16' } }));
  transicoes = [{ conversationId: 16, valor: 'Compareceu' }, { conversationId: 14, valor: 'Compareceu' }];
  const com = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(com));
  // 16 entra (agendou e a memória viu Compareceu); 14 NÃO (a memória viu, mas nunca agendou: não inventa consulta)
  assert.equal(qtd(com.corpo.dados.funil.etapas, 'comparecimento'), 3);
  assert.equal(qtd(com.corpo.dados.funil.etapas, 'agendamento'), 4);
  assert.match(com.corpo.dados.definicoes.find((d: any) => d.campo === 'comparecimento').texto, /Perdido/);
  desligarMeta();
});

test('modo evento: a conversa que pula de Agendado direto para Fechou conta como comparecimento (união, sem contar duas vezes) — não há mais vendas que comparecimentos', async () => {
  reiniciar();
  ligarMeta();
  transicoes = [{ conversationId: 12, valor: 'Pós-consulta' }, { conversationId: 12, valor: 'Fechou' }, { conversationId: 13, valor: 'Fechou' }];
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', modo: 'evento' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'agendamento'), 2, 'quem pulou Agendado também foi agendado (12 e 13), sem contar a conversa duas vezes');
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'comparecimento'), 2, '12 (duas entradas, uma conversa) e 13 (pulou direto)');
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'venda'), 2);
  assert.ok(!/mais vendas que comparecimentos/.test(r.corpo.avisos.join(' ')));
  assert.equal(r.corpo.dados.funil.etapas.find((e: any) => e.etapa === 'comparecimento').taxaDaAnterior, 100, 'nunca passa de 100%');
  desligarMeta();
});

test('a memória da régua falhando não derruba o funil da coorte: o comparecimento vem só da etapa de hoje, com aviso', async () => {
  reiniciar();
  ligarMeta();
  const original = (prisma as any).chatwootReguaVisto.findMany;
  (prisma as any).chatwootReguaVisto.findMany = async () => { throw new Error('banco fora'); };
  try {
    const r = resp();
    await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(qtd(r.corpo.dados.funil.etapas, 'comparecimento'), 2);
    assert.match(r.corpo.avisos.join(' '), /memória da régua/);
  } finally {
    (prisma as any).chatwootReguaVisto.findMany = original;
    desligarMeta();
  }
});

test('o gasto da Meta de uma unidade SEM conversa na janela lida não some do funil (anúncio que gastou e não trouxe contato é o que o gestor precisa ver)', async () => {
  reiniciar();
  ligarMeta();
  CONVERSAS = []; // nenhuma conversa lida
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', unidade: 'doutor-hernia-parauapebas' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.dados.funil.etapas.find((e: any) => e.etapa === 'investimento').valor, { valor: 600, moeda: 'BRL' });
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'contato'), 0);
  assert.equal(r.corpo.fontes.find((f: any) => f.fonte === 'meta_ads').estado, 'ok');
  desligarMeta();
});

test('moeda da Meta em minúsculas ou com espaços é normalizada (não some o retorno nem aparece o aviso de moeda diferente)', async () => {
  reiniciar();
  process.env.META_ADS_TOKEN_PARAUAPEBAS = TOKEN_ADS;
  process.env.META_ADS_CONTA_PARAUAPEBAS = 'act_55512345';
  graph = (url) => (url.includes('level=account') ? { data: [{ spend: '100', date_start: '2026-11-18' }] } : { data: [{ ad_id: '1110000001', ad_name: 'A', campaign_id: '9001', campaign_name: 'Camp', spend: '100', account_currency: ' brl ' }] });
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  assert.equal(r.corpo.dados.moeda, 'BRL');
  assert.equal(r.corpo.dados.funil.indicadores.retorno, 26.2);
  assert.ok(!/cobra em/.test(r.corpo.avisos.join(' ')));
  desligarMeta();
});

test('?unidade= com espaços em volta vale como a unidade (o texto aparado), não zera o funil', async () => {
  reiniciar();
  ligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d', unidade: '  doutor-hernia-parauapebas ' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(qtd(r.corpo.dados.funil.etapas, 'contato'), 4);
  assert.deepEqual(r.corpo.dados.funil.etapas.find((e: any) => e.etapa === 'investimento').valor, { valor: 600, moeda: 'BRL' });
  desligarMeta();
});

test('o relógio simulado não vaza para os outros arquivos: a resposta carrega o fuso de Belém e as janelas do período pedido', async () => {
  reiniciar();
  desligarMeta();
  const r = resp();
  await funilV1Handler(pedido('admin', { periodo: '7d' }), asRes(r));
  assert.equal(r.corpo.periodo.fuso, 'America/Belem');
  assert.deepEqual([r.corpo.periodo.de, r.corpo.periodo.ate], ['2026-11-12', '2026-11-18']);
  assert.equal(r.cab['Cache-Control'], 'no-store');
});
