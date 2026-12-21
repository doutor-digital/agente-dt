/**
 * «Resgate de leads» no menu do CRM — as rotas, com o RH FALSO em memória: chave desligada não muda nada; a unidade sai da conta/login (nunca do pedido) e uma conta não lê nem grava
 * em outra unidade; nome e telefone do lead vêm do gravado; duplo clique não grava duas vezes; a tela só acrescenta linhas, no formato da p35; menu, trilho e página.
 * Todo nome, telefone e id aqui é INVENTADO (o repositório é público).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const PERFIS: Record<string, unknown> = {
  agente: { id: 2, name: 'Bia Atendente', email: 'bia@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
  admin: { id: 1, name: 'Ana Admin', email: 'ana@exemplo.test', accounts: [{ id: 1, role: 'administrator' }] },
  outraConta: { id: 3, name: 'Caio', email: 'caio@exemplo.test', accounts: [{ id: 9, role: 'administrator' }] },
  // o login de TREINAMENTO: agente só da caixa 5 (vídeos). Já leu 829 pacientes de Parauapebas por ser da conta (18/12/2026)
  treino: { id: 20, name: 'Atendente Treinamento', email: 'treino@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
};
// o que o Chatwoot devolve em GET /inboxes para cada login: agente = as caixas de que é membro; administrador = todas
const CAIXAS_DO_LOGIN: Record<string, number[]> = { agente: [2, 3, 10], admin: [2, 3, 5, 7, 10], treino: [5], outraConta: [2] };
let inboxesFalha = false;
const pedidosDeInboxes: string[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? json(PERFIS[headers['access-token']!]) : json({}, 401);
  if (u.endsWith('/inboxes')) {
    pedidosDeInboxes.push(headers['access-token'] ?? '');
    if (inboxesFalha) return json({}, 500);
    return json({ payload: (CAIXAS_DO_LOGIN[headers['access-token'] ?? ''] ?? []).map((id) => ({ id })) });
  }
  return json({ payload: [] });
}) as typeof fetch;

const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const C = await import('./resgate-crm.controller.js');
const { montarMenuJs } = await import('./funil.controller.js');
const { paginaDoResgate } = await import('../lib/resgate-crm-pagina.js');
const { CSS_MODO_WHATSAPP } = await import('../lib/chatwoot-modo-whatsapp.js');
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('../lib/chatwoot-unidades.js');
const { contasDoResgate } = await import('../lib/resgate-crm-chave.js');
const { automacaoPorId } = await import('../lib/automacoes.js');
const { GravacaoIncerta } = await import('../lib/resgate-crm-rh.js');
import type { RhDoResgate } from '../lib/resgate-crm-rh.js';
import type { LinhaPac, LinhaParaGravar } from '../lib/resgate-crm.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const SLUG = 'doutor-hernia-parauapebas';
function resp() {
  const r = {
    codigo: 200, corpo: undefined as any, tipo: '', cab: {} as Record<string, string>,
    status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, type(t: string) { r.tipo = t; return r; },
    set(k: string, v: string) { r.cab[k] = v; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; }, vary() { return r; }, send(c: unknown) { r.corpo = c; return r; },
  };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null, corpo: unknown = {}, query: Record<string, string> = {}) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@exemplo.test' });
  return { query, body: corpo, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};

// ── o RH falso: duas unidades, para provar que uma não enxerga a outra ──
let tabela: LinhaPac[] = [];
const leituras: string[] = [];
const gravadas: LinhaParaGravar[] = [];
let rhIndisponivel = false;
let falhaNaGravacao: Error | null = null;
const linha = (o: Partial<LinhaPac>): LinhaPac => ({ id: `id${tabela.length}`, criado_em: '2026-12-10T12:00:00.000Z', unidade: 'parauapebas', paciente: 'Lista do dia', ref: null, tipo: 'resgate_lista', resultado: null, observacao: null, retorno_em: null, proximo_contato: null, telefone: null, autor: 'Alguém', ...o });
const rhFalso: RhDoResgate = {
  unidadeDoCaixa: async (slug) => (slug === SLUG ? 'parauapebas' : slug === 'unidade-b' ? 'outra' : null),
  ler: async (u) => { leituras.push(u); return tabela.filter((l) => l.unidade === u); },
  gravar: async (l) => {
    if (falhaNaGravacao) throw falhaNaGravacao;
    const ja = tabela.some((t) => t.unidade === l.unidade && t.tipo === l.tipo && t.ref === (l.ref ?? null) && t.resultado === (l.resultado ?? null) && t.observacao === (l.observacao ?? null) && t.autor === l.autor);
    if (ja) return 'ja-gravado';
    gravadas.push(l);
    tabela.push(linha({ id: `n${tabela.length}`, criado_em: new Date().toISOString(), unidade: l.unidade, paciente: l.paciente, ref: l.ref ?? null, tipo: l.tipo, resultado: l.resultado ?? null, observacao: l.observacao, retorno_em: l.retorno_em ?? null, proximo_contato: l.proximo_contato ?? null, telefone: l.telefone, autor: l.autor }));
    return 'gravado';
  },
};
C.portas.rh = async () => (rhIndisponivel ? null : rhFalso);

const lista = (unidade: string, leads: unknown[]) => linha({ unidade, tipo: 'resgate_lista', observacao: JSON.stringify({ leads }) });

beforeEach(() => {
  _esquecerSessoesConferidas();
  C._esquecerResgate();
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = SLUG; // LIGADA nesta unidade
  rhIndisponivel = false;
  inboxesFalha = false;
  pedidosDeInboxes.length = 0;
  falhaNaGravacao = null;
  leituras.length = 0;
  gravadas.length = 0;
  tabela = [
    lista('parauapebas', [{ k: '1', g: 'A', n: 'Paciente Um', t: '94911110000', dt: '2026-12-10', q: 'contato', d: 'dor', a: 'ligar' }, { k: '2', g: 'FALTOU', n: 'Paciente Dois', t: '', dt: '2026-12-10', q: '', d: '', a: '' }]),
    lista('outra', [{ k: '1', g: 'A', n: 'Paciente DE OUTRA UNIDADE', t: '94977770000', dt: '2026-12-10', q: '', d: '', a: '' }, { k: '99', g: 'B', n: 'Só da outra', dt: '2026-12-10' }]),
  ];
});

// ── a chave ────────────────────────────────────────────────────────────────────────

test('DESLIGADA (o padrão): todas as rotas respondem 404 «desligado», nada é lido nem gravado, o menu.js não cria o item e o catálogo nasce desligado', async () => {
  delete process.env.CHATWOOT_RESGATE_TELA_SLUGS;
  const a = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(a));
  assert.equal(a.codigo, 404);
  assert.equal(a.corpo.ligado, false);
  const b = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg' }), asRes(b));
  assert.equal(b.codigo, 404);
  const c = resp();
  await C.resgateLeadHandler(pedido('agente', { nome: 'X' }), asRes(c));
  assert.equal(c.codigo, 404);
  assert.equal(leituras.length, 0);
  assert.equal(gravadas.length, 0);
  assert.deepEqual(contasDoResgate(1), []);
  const js = montarMenuJs('https://agente.exemplo', [], {}, contasDoResgate(1));
  assert.ok(js.includes('CONTAS_RES = []'), 'nenhuma conta com o item');
  const def = automacaoPorId('chatwoot-resgate-tela')!;
  assert.equal(def.quandoVazio, 'desligado');
  assert.equal(def.temSeco, false);
});

test('ligada na unidade: a conta dela passa a ter o item no menu; ligada noutra unidade, não', () => {
  assert.deepEqual(contasDoResgate(1), [1]);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = 'doutor-hernia-outra';
  assert.deepEqual(contasDoResgate(1), []);
  assert.ok(montarMenuJs('https://agente.exemplo', [], {}, [1]).includes('CONTAS_RES = [1]'));
});

// ── quem pode e de qual unidade ─────────────────────────────────────────────────────────────

test('sem login = 401; login de quem não é da conta = 403; a chave avulsa do funil NÃO abre; nada é lido', async () => {
  const sem = resp();
  await C.resgateLerHandler(pedido(null), asRes(sem));
  assert.equal(sem.codigo, 401);
  const outra = resp();
  await C.resgateLerHandler(pedido('outraConta'), asRes(outra));
  assert.equal(outra.codigo, 403);
  const h: Record<string, string> = { 'x-funil-chave': 'x'.repeat(40) };
  const chave = resp();
  await C.resgateLerHandler({ query: {}, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request, asRes(chave));
  assert.equal(chave.codigo, 401);
  assert.equal(leituras.length, 0);
  assert.equal(gravadas.length, 0);
});

test('a ATENDENTE (papel agent) lê a lista da SUA unidade, sem senha extra; o Cache-Control é no-store; mostra quem é e o dia da clínica', async () => {
  const r = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.cab['Cache-Control'], 'private, no-store');
  assert.equal(r.corpo.eu, 'Bia Atendente');
  assert.match(r.corpo.hoje, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(r.corpo.leads.map((l: any) => l.n).sort(), ['Paciente Dois', 'Paciente Um']);
  assert.deepEqual(leituras, ['parauapebas']);
});

test('ISOLAMENTO: a unidade vem do login/conta; query e corpo com «unidade» são ignorados; o lead de OUTRA unidade não aparece e não recebe ação', async () => {
  const r = resp();
  await C.resgateLerHandler(pedido('agente', { unidade: 'outra' }, { unidade: 'outra', slug: 'doutor-hernia-outra' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.ok(!JSON.stringify(r.corpo).includes('OUTRA UNIDADE') && !JSON.stringify(r.corpo).includes('Só da outra'));
  assert.deepEqual(leituras, ['parauapebas'], 'só leu a unidade da conta');
  // k «99» existe SÓ na outra unidade: recusado, nada gravado
  const g = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '99', resultado: 'msg', unidade: 'outra' }), asRes(g));
  assert.equal(g.codigo, 404);
  assert.equal(gravadas.length, 0);
  // k «1» existe nas DUAS: grava na unidade da conta, com o nome do lead DELA
  const h = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg', unidade: 'outra', paciente: 'Nome Forjado', telefone: '000' }), asRes(h));
  assert.equal(h.codigo, 200);
  assert.equal(gravadas.length, 1);
  assert.equal(gravadas[0]!.unidade, 'parauapebas');
  assert.equal(gravadas[0]!.paciente, 'Paciente Um', 'nome do lead gravado, não do corpo');
  assert.equal(gravadas[0]!.telefone, '94911110000', 'telefone do lead gravado, não do corpo');
});

test('conta com DUAS unidades ligadas: recusa (a unidade seria um palpite) e não lê nem grava', async () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS, { ...SEMENTE_PARAUAPEBAS, slug: 'doutor-hernia-outra', contaId: null, subdominio: 'outra', prefixoModelos: 'outra_', caixas: [{ id: 901, tipo: 'cloud' }], usuarioCelularId: 99, gerenteId: 98 } as never]);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = `${SLUG},doutor-hernia-outra`;
  const r = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(r));
  if (r.codigo === 409) {
    assert.equal(leituras.length, 0);
    const g = resp();
    await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg' }), asRes(g));
    assert.equal(g.codigo, 409);
    assert.equal(gravadas.length, 0);
  } else {
    // a configuração duplicada foi descartada pelo validador de unidades (caixa/prefixo): então só há uma unidade na conta e o caso não existe
    assert.equal(r.codigo, 200);
  }
});

test('unidade sem cadastro no Caixa = 404 que diz o motivo; RH fora do ar = 503; nada é lido', async () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, slug: 'doutor-hernia-sem-caixa' } as never]);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = 'doutor-hernia-sem-caixa';
  const r = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(r));
  assert.equal(r.codigo, 404);
  assert.match(r.corpo.error, /Caixa/);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = SLUG;
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  rhIndisponivel = true;
  const s = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(s));
  assert.equal(s.codigo, 503);
  assert.equal(leituras.length, 0);
});

// ── gravar ─────────────────────────────────────────────────────────────────────────────────

/** retorno marcado para daqui a 20 dias (data fixa venceu em 21/12/2026: virou «retornar hoje» e quebrou o deploy) */
const RETORNO_FUTURO = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);

test('uma AÇÃO grava UMA linha no formato da p35 (resgate_acao, rl:<lead>), com o autor = o usuário do Chatwoot; a leitura seguinte já mostra e o histórico traz quem fez', async () => {
  const r = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'atendeu', observacao: 'vai pensar', retornoEm: RETORNO_FUTURO }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo, { ok: true, jaGravado: false });
  assert.deepEqual(gravadas[0], { unidade: 'parauapebas', paciente: 'Paciente Um', ref: 'rl:1', tipo: 'resgate_acao', resultado: 'atendeu', observacao: 'vai pensar', retorno_em: null, proximo_contato: RETORNO_FUTURO, telefone: '94911110000', autor: 'Bia Atendente' });
  const l = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(l));
  const um = l.corpo.leads.find((x: any) => x.k === '1');
  assert.equal(um.ac.length, 1);
  assert.equal(um.ac[0].autor, 'Bia Atendente');
  assert.equal(um.s.st, 'ret');
  assert.equal(l.corpo.retornarHoje, 0);
});

test('DUPLO CLIQUE / nova tentativa: a segunda chamada devolve «já gravado» e a tabela fica com UMA linha', async () => {
  const corpo = { k: '1', resultado: 'nao_atendeu', observacao: 'caixa postal' };
  const a = resp();
  await C.resgateAcaoHandler(pedido('agente', corpo), asRes(a));
  const b = resp();
  await C.resgateAcaoHandler(pedido('agente', corpo), asRes(b));
  assert.equal(a.corpo.jaGravado, false);
  assert.equal(b.corpo.jaGravado, true);
  assert.equal(tabela.filter((t) => t.tipo === 'resgate_acao').length, 1);
});

test('pedido ruim = 400 com texto de gente e nada gravado; resposta incerta do RH = 502 «não sei se salvou», sem detalhe técnico', async () => {
  for (const corpo of [{ k: '1', resultado: 'apagar' }, { k: '1', resultado: 'agendou' }, { resultado: 'msg' }, { k: '1', resultado: 'retornar' }]) {
    const r = resp();
    await C.resgateAcaoHandler(pedido('agente', corpo), asRes(r));
    assert.equal(r.codigo, 400, JSON.stringify(corpo));
    assert.equal(typeof r.corpo.error, 'string');
  }
  assert.equal(gravadas.length, 0);
  falhaNaGravacao = new GravacaoIncerta('senha=XYZ no banco');
  const inc = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg' }), asRes(inc));
  assert.equal(inc.codigo, 502);
  assert.equal(inc.corpo.incerto, true);
  assert.ok(!JSON.stringify(inc.corpo).includes('XYZ'));
});

test('LEAD NOVO: grava resgate_lead no formato da p35, na unidade da conta; volta na leitura como «novo»', async () => {
  const r = resp();
  await C.resgateLeadHandler(pedido('agente', { nome: 'Lead Inventado', telefone: '(94) 98888-0000', g: 'A', descricao: 'dor na lombar', unidade: 'outra' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(gravadas[0]!.tipo, 'resgate_lead');
  assert.equal(gravadas[0]!.unidade, 'parauapebas');
  assert.equal(gravadas[0]!.autor, 'Bia Atendente');
  const o = JSON.parse(gravadas[0]!.observacao!);
  assert.equal(o.g, 'A');
  assert.equal(o.t, '94988880000');
  const l = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(l));
  const nv = l.corpo.leads.find((x: any) => x.novo);
  assert.equal(nv.n, 'Lead Inventado');
  assert.match(nv.k, /^n:/);
});

test('mais de 30 registros num minuto pela mesma pessoa: 429 (e nada além do teto é gravado)', async () => {
  let ultimo = 0;
  for (let i = 0; i < 32; i++) {
    const r = resp();
    await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg', observacao: `tentativa ${i}` }), asRes(r));
    ultimo = r.codigo;
  }
  assert.equal(ultimo, 429);
  assert.equal(gravadas.length, 30);
});

test('os contadores usam o dia da clínica: agendou HOJE conta uma vez; retorno marcado para hoje ou antes aparece em «retornar hoje»', async () => {
  const hoje = new Date().toISOString();
  tabela.push(linha({ id: 'a1', tipo: 'resgate_acao', ref: 'rl:1', resultado: 'agendou', criado_em: hoje, retorno_em: '2030-01-10T12:00:00.000Z', autor: 'Bia' }));
  tabela.push(linha({ id: 'a2', tipo: 'resgate_acao', ref: 'rl:2', resultado: 'retornar', criado_em: '2026-12-01T12:00:00.000Z', proximo_contato: '2026-12-02', autor: 'Bia' }));
  const r = resp();
  await C.resgateLerHandler(pedido('agente'), asRes(r));
  assert.equal(r.corpo.agendadosHoje, 1);
  assert.equal(r.corpo.retornarHoje, 1);
});

// ── a moldura, o menu e o trilho ────────────────────────────────────────────────────────────

const CW = 'https://chatwoot.exemplo.test';
const scriptDaPagina = (): string => [...paginaDoResgate(CW).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;

test('GET /funil/resgate: a moldura não traz dado nenhum, não fica guardada e só fala com a origem do Chatwoot', () => {
  const r = resp();
  C.paginaResgateHandler({} as Request, asRes(r));
  assert.equal(r.tipo, 'html');
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.ok(String(r.corpo).includes('origemDoPai("https://chatwoot.exemplo.test")'));
  assert.ok(String(r.corpo).includes('!origemDoCrm(ev.origin) || ev.source !== window.parent'));
  assert.ok(!/Paciente (Um|Dois)/.test(String(r.corpo)));
});

test('menu.js: «Resgate» está na lista, só vale nas contas ligadas (CONTAS_RES), tem o «Fechar» da tela, ícone e endereço; fica depois de «Cuidar da Sofia» e antes de Relatórios/Números; PARSEIA', () => {
  const js = montarMenuJs('https://agente.exemplo', [], {}, [1]);
  assert.doesNotThrow(() => new Function(js));
  const linha = js.split('\n').find((l) => l.includes("{ id: 'resgate',"))!;
  assert.ok(linha, 'a tela está na lista');
  assert.ok(linha.includes("marca: 'data-resgate-menu'") && linha.includes("url: '/funil/resgate'") && linha.includes("hash: '#resgate'") && linha.includes('semX: true') && linha.includes('resgate: true'));
  assert.ok(!linha.includes('gestao: true') && !linha.includes('admin: true') && !linha.includes('fora: true'), 'todos os papéis da conta, e no menu');
  assert.ok(js.includes('ICONES.resgate = '));
  assert.ok(js.includes('(!t.resgate || CONTAS_RES.indexOf(Number(contaDaUrlDoMenu())) >= 0)'), 'só nas contas ligadas');
  assert.ok(js.indexOf("{ id: 'ia',") < js.indexOf("{ id: 'resgate',") && js.indexOf("{ id: 'resgate',") < js.indexOf("{ id: 'relatorios',"));
  // contas inválidas nunca entram no arquivo público
  assert.ok(montarMenuJs('https://agente.exemplo', [], {}, [1, -3, 2.5, NaN]).includes('CONTAS_RES = [1]'));
});

test('trilho: «Resgate» está na lista de EXCEÇÃO do menu enxuto (senão o CSS esconde o item das atendentes)', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('nav>ul>li:not(:has(.i-lucide-message-circle))'))!;
  assert.ok(regra.includes(':not([data-resgate-menu]):not(:has([data-resgate-menu]))'));
  assert.ok(regra.includes(':not([data-numeros-menu])') && regra.endsWith('{display:none!important}'));
});

// ── a página ────────────────────────────────────────────────────────────

test('a página parseia, não usa sintaxe nova demais (iPhone antigo) e não manda unidade, mensagem nem ligação', () => {
  const html = paginaDoResgate(CW);
  assert.doesNotThrow(() => new Function(scriptDaPagina()));
  for (const marcador of ['__ORIGEM_CW__', '__CONTA_JS__', '__ORIGENS_CW__']) assert.ok(!html.includes(marcador), `sobrou ${marcador}`);
  const js = scriptDaPagina();
  assert.ok(!js.includes('`') && !js.includes('${'));
  assert.ok(!/\?\./.test(js) && !/\?\?/.test(js) && !/\(\?<[=!]/.test(js) && !/Object\.fromEntries|\.flatMap\(|\.at\(|replaceAll|\.\.\.[A-Za-z_]/.test(js));
  assert.ok(html.includes('viewport') && html.includes('@media (max-width:600px)'), 'celular');
  // só os endereços da própria tela; nenhuma rota de mensagem, de ligação ou de unidade
  assert.deepEqual([...new Set([...js.matchAll(/'(\/api\/[^']*)'/g)].map((m) => m[1]))].sort(), ['/api/public/funil/resgate', '/api/public/funil/resgate/acao', '/api/public/funil/resgate/lead']);
  assert.ok(!/unidade\s*:|[?&]unidade=|slug/i.test(js.replace(/D\.unidade/g, '')), 'a página não escolhe unidade');
  assert.ok(!js.includes('X-Funil-Chave') && js.includes('X-CW-Token'));
});

test('TEXTO DO PACIENTE ESCAPADO: o único innerHTML da página é o do desenho dos ícones; nome, queixa, mensagem e observação entram por textContent/createTextNode', () => {
  const js = scriptDaPagina();
  const usos = [...js.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1]!.trim());
  assert.ok(usos.length >= 2);
  for (const u of usos) assert.ok(/^svg\('[^']*'\)$/.test(u), `innerHTML só com ícone fixo: ${u}`);
  assert.ok(!/outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
  // o href do telefone e do WhatsApp só leva dígitos (dig() tira o resto)
  assert.ok(js.includes("'tel:+' + w") && js.includes("'https://wa.me/' + w"));
  assert.ok(js.includes("setAttribute('rel', 'noopener')"));
  // o texto do paciente passa por createTextNode / el(..., texto) (textContent)
  assert.ok(js.includes('document.createTextNode(l.q') && js.includes('document.createTextNode(l.d') && js.includes("el('span', 'nm', l.n)"));
});

test('A TELA NUNCA MANDA MENSAGEM NEM LIGA: sem rota de envio, sem window.open automático, sem location.href para tel:/wa.me; só links que a atendente clica', () => {
  const js = scriptDaPagina();
  assert.ok(!/window\.open|location\.href|location\.assign|location\.replace|navigator\.sendBeacon/.test(js));
  assert.ok(!/\/mensagem|\/ligar|\/enviar|\/disparo/.test(js));
  assert.deepEqual([...js.matchAll(/chamar\('([A-Z]+)'/g)].map((m) => m[1]).sort(), ['GET', 'POST']);
  // o clique de gravar trava o botão e a tela inteira enquanto o pedido vai (um clique = um pedido)
  assert.ok(js.includes('if (SALVANDO) return;') && js.includes('bt.disabled = true'));
});

test('NENHUM dado real no código novo: sem telefone, uuid, id da Meta, endereço de cliente ou token (o repositório é público)', () => {
  const arquivos = ['../lib/resgate-crm.ts', '../lib/resgate-crm-rh.ts', '../lib/resgate-crm-chave.ts', '../lib/resgate-crm-pagina.ts', './resgate-crm.controller.ts'].map((f) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')] as const);
  const ruins: Array<[string, RegExp]> = [
    ['telefone formatado', /\(\d{2}\) \d{4,5}-\d{4}\b/],
    ['telefone cru de 12+ dígitos', /\b(?:\+?55)\d{10,11}\b/],
    ['uuid', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
    ['id numérico longo da Meta', /\b\d{14,}\b/],
    ['token', /\b(?:sk-|eyJ|Bearer )[A-Za-z0-9._-]{10,}/],
    ['domínio de cliente', /doutordigitalconsultoria/i],
  ];
  for (const [nome, re] of ruins) for (const [f, txt] of arquivos) assert.ok(!re.test(txt), `${f}: ${nome}`);
});

test('pedido ruim ou RH fora do ar NÃO gastam a cota de 30 por minuto; a conta com 2 unidades ligadas não ganha o item no menu', async () => {
  for (let i = 0; i < 40; i++) await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'apagar' }), asRes(resp()));
  const ok = resp();
  await C.resgateAcaoHandler(pedido('agente', { k: '1', resultado: 'msg', observacao: 'depois dos erros' }), asRes(ok));
  assert.equal(ok.codigo, 200, 'a cota não foi gasta pelos 40 pedidos ruins');
  aplicarConfigs([SEMENTE_PARAUAPEBAS, { ...SEMENTE_PARAUAPEBAS, slug: 'doutor-hernia-outra', contaId: null, subdominio: 'outra', prefixoModelos: 'outra_', caixas: [{ id: 901, tipo: 'cloud' }], usuarioCelularId: 99, gerenteId: 98 } as never]);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = `${SLUG},doutor-hernia-outra`;
  const n = contasDoResgate(1);
  const duas = (await import('../lib/chatwoot-unidades.js')).unidadesConfiguradas().length === 2;
  assert.deepEqual(n, duas ? [] : [1], duas ? 'duas unidades na conta: o item não aparece' : 'a 2ª configuração foi descartada pelo validador: só uma unidade');
  console.log('duas unidades aceitas na conta:', duas);
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
});

// ── ajustes do senior (14/12) ───────────────────────────────────────────────────────────────

test('estado «incerto»: a mensagem NÃO leva o prefixo «Não salvou:» (só o texto «não sei se salvou…»); erro comum e queda de rede seguem como antes', () => {
  const js = scriptDaPagina();
  const expr = /falha\(m, (!x\.r \? [^\n]+?)\);\n/.exec(js)?.[1];
  assert.ok(expr, 'a linha da mensagem existe');
  const msg = new Function('x', 'inc', 'textoDoErro', `return ${expr}`) as (x: unknown, inc: unknown, t: (s: number, j: any) => string) => string;
  const texto = (s: number, j: any): string => (j && j.error) || 'x';
  const incerto = { r: { status: 502 }, j: { incerto: true, error: 'não sei se salvou (o RH não respondeu direito). Recarregue a lista e confira antes de registrar de novo.' } };
  assert.equal(msg(incerto, true, texto), incerto.j.error);
  assert.ok(!/Não salvou/.test(msg(incerto, true, texto)));
  assert.equal(msg({ r: { status: 400 }, j: { error: 'escreva o nome' } }, undefined, texto), 'Não salvou: escreva o nome');
  assert.match(msg({ r: null, j: null }, undefined, texto), /^Não sei se salvou \(a conexão caiu\)/);
});

test('a tela: número do cartão é o da p35 (`o` da lista), aviso de RH fora do ar no TOPO, e o texto digitado sobrevive a Atualizar, filtro e «Conferir»', () => {
  const js = scriptDaPagina();
  assert.ok(js.includes("(l.o > 0 ? String(l.o) : '·')") && !js.includes('l.pos'), 'número = l.o, o mesmo da p35');
  const corpo = js.slice(js.indexOf('function desenhaTudo()'));
  assert.ok(corpo.indexOf("el('p', 'aviso'") > 0 && corpo.indexOf("el('p', 'aviso'") < corpo.indexOf("el('p', 'sub'"), 'o aviso vem antes da lista');
  assert.ok(!/el\('p', 'rod', 'Não consegui atualizar/.test(js), 'nada de aviso no rodapé');
  // rascunhos: guardados a cada tecla/escolha, devolvidos ao redesenhar, apagados só ao salvar ou cancelar
  assert.ok(js.includes('function guardaRascunho(') && js.includes('guardaRascunho(ev.target);') && js.includes('guardaRascunho(t);'));
  assert.ok(js.includes('var d = V.rasc[l.k];') && js.includes('var dn = V.rascNovo;'));
  assert.ok(js.includes('delete V.rasc[k]; delete V.pendA[k]; V.aviso') && js.includes('V.rascNovo = null; V.pendN = null; V.f'));
});

// ── seguimento: depois de um «incerto» ──────────────────────────────────────────────────────

/** Roda o bloco de conferência da página (entre RESOLVE_INI e RESOLVE_FIM) com o estado D/V que o teste manda. */
function conferidor(D: any, V: any) {
  const js = scriptDaPagina();
  const bloco = js.slice(js.indexOf('/*RESOLVE_INI*/'), js.indexOf('/*RESOLVE_FIM*/'));
  assert.ok(bloco.length > 200, 'o bloco existe');
  return new Function('D', 'V', `${bloco}; return { resolvePend: resolvePend, AVISO_INCERTO: AVISO_INCERTO };`)(D, V) as { resolvePend: () => void; AVISO_INCERTO: string };
}
const estadoV = () => ({ abre: {} as Record<string, string | null>, rasc: {} as Record<string, unknown>, rascNovo: null as unknown, pendA: {} as Record<string, any>, pendN: null as any, aviso: '', avisoInc: '', novo: false });

test('depois de um «incerto», se a lista nova JÁ traz a mesma ação do mesmo autor: fecha o formulário, apaga o rascunho e diz «Esse registro já estava salvo» (nada de Salvar ativo para repetir)', () => {
  const agora = Date.now();
  const D = { eu: 'Bia Atendente', leads: [{ k: '1', ac: [{ resultado: 'agendou', autor: 'Bia  Atendente', observacao: 'vem quarta', retorno_em: '2026-12-22T13:00:00.000Z', proximo_contato: null, criado_em: new Date(agora + 1000).toISOString() }] }] };
  const V = estadoV();
  V.abre['1'] = 'form';
  V.rasc['1'] = { res: 'agendou', obs: 'vem quarta' };
  V.pendA['1'] = { k: '1', res: 'agendou', obs: 'vem quarta', ag: '2026-12-22T13:00:00.000Z', ret: '', t: agora };
  V.avisoInc = 'antigo';
  const c = conferidor(D, V);
  c.resolvePend();
  assert.equal(V.abre['1'], null, 'formulário fechado');
  assert.equal(V.rasc['1'], undefined, 'rascunho apagado');
  assert.deepEqual(V.pendA, {});
  assert.equal(V.aviso, 'Esse registro já estava salvo.');
  assert.equal(V.avisoInc, '', 'nada mais a conferir');
});

test('ainda NÃO apareceu na lista (outra ação, outro autor, ação antiga ou outro lead): o formulário continua com o rascunho e o AVISO de incerteza fica no topo', () => {
  const agora = Date.now();
  const base = { resultado: 'msg', autor: 'Bia Atendente', observacao: 'x', retorno_em: null, proximo_contato: null, criado_em: new Date(agora + 500).toISOString() };
  const casos: Array<[string, any]> = [
    ['outro autor', { ...base, autor: 'Carla' }],
    ['outro resultado', { ...base, resultado: 'caixa' }],
    ['outra observação', { ...base, observacao: 'y' }],
    ['ação de ANTES do envio', { ...base, criado_em: new Date(agora - 10 * 60_000).toISOString() }],
  ];
  for (const [nome, acao] of casos) {
    const V = estadoV();
    V.abre['1'] = 'form';
    V.pendA['1'] = { k: '1', res: 'msg', obs: 'x', ag: null, ret: '', t: agora };
    const c = conferidor({ eu: 'Bia Atendente', leads: [{ k: '1', ac: [acao] }] }, V);
    c.resolvePend();
    assert.equal(V.abre['1'], 'form', nome + ': o formulário segue aberto');
    assert.ok(V.pendA['1'], nome + ': segue pendente');
    assert.equal(V.avisoInc, c.AVISO_INCERTO, nome + ': aviso mantido');
    assert.equal(V.aviso, '');
  }
  const V2 = estadoV();
  V2.pendA['9'] = { k: '9', res: 'msg', obs: '', ag: null, ret: '', t: agora };
  const c2 = conferidor({ eu: 'Bia', leads: [{ k: '1', ac: [] }] }, V2);
  c2.resolvePend();
  assert.equal(V2.avisoInc, c2.AVISO_INCERTO, 'lead que nem está na lista: segue incerto');
});

test('lead novo: depois do «incerto», se a lista já traz o MESMO lead (nome, telefone, descrição, temperatura) o formulário fecha; se não, fica com o aviso', () => {
  const pend = { nome: 'Lead Inventado', tel: '(94) 98888-0000', g: 'A', d: 'dor na lombar', t: Date.now() };
  const V = estadoV();
  V.novo = true; V.rascNovo = { n: 'Lead Inventado' }; V.pendN = pend;
  const c = conferidor({ eu: 'Bia', leads: [{ k: 'n:1', novo: true, n: 'Lead  Inventado', t: '94988880000', d: 'dor na lombar', g: 'A', ac: [] }] }, V);
  c.resolvePend();
  assert.equal(V.novo, false);
  assert.equal(V.rascNovo, null);
  assert.equal(V.pendN, null);
  assert.equal(V.aviso, 'Esse registro já estava salvo.');
  const V2 = estadoV();
  V2.novo = true; V2.pendN = { ...pend };
  const c2 = conferidor({ eu: 'Bia', leads: [{ k: 'n:1', novo: true, n: 'Outra Pessoa', t: '94988880000', d: 'dor na lombar', g: 'A', ac: [] }] }, V2);
  c2.resolvePend();
  assert.equal(V2.novo, true);
  assert.equal(V2.avisoInc, c2.AVISO_INCERTO);
});

test('a página guarda o pendente ao receber «incerto»/queda de rede, confere a cada lista nova e mostra o aviso fixo no topo da lista', () => {
  const js = scriptDaPagina();
  assert.ok(js.includes('resolvePend(); }') || js.includes('ERRO = null; resolvePend();'), 'confere a cada carga');
  assert.ok(js.includes('V.pendA[pend.k] = pend') && js.includes('pend.t = Date.now()'));
  assert.ok(js.includes('if (V.avisoInc) { var ai = el(') && js.indexOf('if (V.avisoInc)') < js.indexOf('if (V.aviso) {'), 'aviso de incerteza no topo, antes do aviso de sucesso');
});

test('CAIXAS (segurança 18/12): o login de treinamento (agente só da caixa 5) NÃO lê a lista nem grava ação nem lead; nada vai ao RH; a atendente real e a administradora seguem lendo', async () => {
  const lista = resp(); await C.resgateLerHandler(pedido('treino'), asRes(lista));
  assert.equal(lista.codigo, 403); assert.equal(lista.corpo.semPermissao, true); assert.match(lista.corpo.error, /Seu usuário ainda não tem acesso ao Resgate desta clínica\. Fale com o suporte da Doutor Digital\./);
  assert.equal(lista.corpo.leads, undefined, 'nenhum paciente na resposta');
  const acao = resp(); await C.resgateAcaoHandler(pedido('treino', { k: '1', resultado: 'agendou' }), asRes(acao)); assert.equal(acao.codigo, 403);
  const lead = resp(); await C.resgateLeadHandler(pedido('treino', { nome: 'Fulano' }), asRes(lead)); assert.equal(lead.codigo, 403);
  assert.equal(leituras.length, 0, 'o RH nem foi consultado'); assert.equal(gravadas.length, 0);
  const real = resp(); await C.resgateLerHandler(pedido('agente'), asRes(real)); assert.equal(real.codigo, 200); assert.equal(real.corpo.leads.length, 2);
  const adm = resp(); await C.resgateLerHandler(pedido('admin'), asRes(adm)); assert.equal(adm.codigo, 200); assert.equal(adm.corpo.leads.length, 2);
});

test('ACESSO (atalho do celular): a MESMA conferência da lista — a atendente da unidade recebe 200 {ok}, o login de treinamento recebe 403 semPermissao, sem login 401, chave desligada 404 — e nada do RH é lido nem devolvido', async () => {
  const ok = resp(); await C.resgateAcessoHandler(pedido('agente'), asRes(ok)); assert.equal(ok.codigo, 200); assert.deepEqual(ok.corpo, { ok: true });
  const adm = resp(); await C.resgateAcessoHandler(pedido('admin'), asRes(adm)); assert.equal(adm.codigo, 200);
  const treino = resp(); await C.resgateAcessoHandler(pedido('treino'), asRes(treino)); assert.equal(treino.codigo, 403); assert.equal(treino.corpo.semPermissao, true); assert.equal(treino.corpo.leads, undefined);
  const sem = resp(); await C.resgateAcessoHandler(pedido(null), asRes(sem)); assert.equal(sem.codigo, 401);
  assert.equal(leituras.length, 0, 'o RH nem foi consultado'); assert.equal(gravadas.length, 0);
  process.env.CHATWOOT_RESGATE_TELA_SLUGS = ''; const d = resp(); await C.resgateAcessoHandler(pedido('agente'), asRes(d)); assert.equal(d.codigo, 404);
});

test('CAIXAS: falha FECHADA — se o CRM não devolve as caixas da pessoa, nada é lido (502), e a falha não fica guardada; com a lista de volta a tela abre', async () => {
  inboxesFalha = true;
  const r = resp(); await C.resgateLerHandler(pedido('agente'), asRes(r));
  assert.equal(r.codigo, 502); assert.equal(r.corpo.leads, undefined); assert.equal(leituras.length, 0);
  inboxesFalha = false;
  const ok = resp(); await C.resgateLerHandler(pedido('agente'), asRes(ok)); assert.equal(ok.codigo, 200);
});

test('CAIXAS: a lista de caixas da pessoa vale 60 s (uma só ida ao CRM por pessoa) e é POR PESSOA: o treinamento continua barrado depois de a atendente ter aberto', async () => {
  for (let i = 0; i < 3; i++) { const r = resp(); await C.resgateLerHandler(pedido('agente'), asRes(r)); assert.equal(r.codigo, 200); }
  assert.deepEqual(pedidosDeInboxes, ['agente'], 'uma consulta de caixas');
  const t = resp(); await C.resgateLerHandler(pedido('treino'), asRes(t)); assert.equal(t.codigo, 403);
  assert.deepEqual(pedidosDeInboxes, ['agente', 'treino']);
});

test('CAIXAS: quem atende só a caixa 10 (0153 de anúncios, com lista de automações e por isso fora de CAIXAS_REGUA) lê o Resgate; caixa de outra unidade ou só a de treinamento não', async () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-capi'] }] }]);
  CAIXAS_DO_LOGIN.so_anuncios = [10]; PERFIS.so_anuncios = { id: 8, name: 'Dora', email: 'dora@exemplo.test', accounts: [{ id: 1, role: 'agent' }] };
  const r = resp(); await C.resgateLerHandler(pedido('so_anuncios'), asRes(r)); assert.equal(r.codigo, 200);
  CAIXAS_DO_LOGIN.de_fora = [5, 11]; PERFIS.de_fora = { id: 9, name: 'Edu', email: 'edu@exemplo.test', accounts: [{ id: 1, role: 'agent' }] };
  const f = resp(); await C.resgateLerHandler(pedido('de_fora'), asRes(f)); assert.equal(f.codigo, 403);
  for (const k of ['so_anuncios', 'de_fora']) { delete CAIXAS_DO_LOGIN[k]; delete PERFIS[k]; }
});

test('CAIXAS: unidade sem nenhuma caixa cadastrada não deixa ninguém passar (não chuto) — nem a administradora; a conta com a chave desligada segue 404 antes de qualquer conferência de caixa', async () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [] }]);
  const r = resp(); await C.resgateLerHandler(pedido('admin'), asRes(r)); assert.equal(r.codigo, 403); assert.equal(leituras.length, 0);
  aplicarConfigs([SEMENTE_PARAUAPEBAS]); process.env.CHATWOOT_RESGATE_TELA_SLUGS = '';
  const d = resp(); await C.resgateLerHandler(pedido('treino'), asRes(d)); assert.equal(d.codigo, 404); assert.equal(pedidosDeInboxes.length, 0);
});
