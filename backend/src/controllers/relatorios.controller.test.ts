/**
 * Tela «Relatórios» — a API e a moldura, com portas falsas (Chatwoot e banco): atendente recebe 403 mesmo chamando a URL direto; só nas contas ligadas;
 * só leitura; o período e o fuso; e a página (CSS, marca) e o menu.js PARSEIAM como JavaScript. Nomes e números inventados.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';

const PERFIS: Record<string, unknown> = {
  admin: { id: 1, name: 'Ana Admin', email: 'ana@exemplo.test', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia Atendente', email: 'bia@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
  outraConta: { id: 3, name: 'Caio', email: 'caio@exemplo.test', accounts: [{ id: 9, role: 'administrator' }] },
};
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? json(PERFIS[headers['access-token']!]) : json({}, 401);
  return json({ payload: [] });
}) as typeof fetch;

const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const { relatoriosLeadsHandler, paginaRelatoriosHandler, _usarNoRelatorio } = await import('./relatorios.controller.js');
const { montarMenuJs } = await import('./funil.controller.js');
const { paginaDosRelatorios } = await import('../lib/relatorios-pagina.js');
const { LOGO_DD_BASE64 } = await import('../lib/chatwoot-aparencia-wa.js');
import type { LeitorDoCrm } from '../lib/instagram-credencial.js';
import type { LinhaBruta } from '../lib/relatorio-leads.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const AGORA = Date.parse('2026-12-08T14:00:00Z'); // 11:00 em Belém, 08/12
const CRIADA = 1_796_600_000;

function resp() {
  const r = {
    codigo: 200, corpo: undefined as any, tipo: '', cab: {} as Record<string, string>,
    status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, type(t: string) { r.tipo = t; return r; },
    set(k: string, v: string) { r.cab[k] = v; return r; }, vary() { return r; }, send(c: unknown) { r.corpo = c; return r; },
  };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null, query: Record<string, string> = {}) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@exemplo.test' });
  return { query, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};

const bruta = (id: number, o: Partial<LinhaBruta> = {}): LinhaBruta => ({
  id, t: '2026-12-07 21:24', u: '2026-12-08 08:22', nome: `Paciente ${id}`, canalId: 3, canalTipo: 'Channel::Whatsapp', canalNome: 'WhatsApp oficial · 11 1111-5883',
  etapa: null, atendente: null, anuncio: false, kommo: false, kommoCriadoEm: null, anterior: false, ...o,
});
const pedidosAoBanco: Array<[number, string, string]> = [];
let linhasDoBanco: LinhaBruta[] = [];
let inicioDoBanco: string | null = '2023-05-22';
let falhaDoBanco = false;
const leitorFalso: LeitorDoCrm = {
  canaisDaConta: async () => [],
  leadsDaConta: async (conta, de, ate) => {
    pedidosAoBanco.push([conta, de, ate]);
    if (falhaDoBanco) throw new Error('relation "relatorio_leads" tinha uma senha secreta=XYZ');
    return linhasDoBanco;
  },
  inicioDaConta: async () => inicioDoBanco,
};

beforeEach(() => {
  _esquecerSessoesConferidas();
  _usarNoRelatorio({ leitor: leitorFalso, agora: () => AGORA });
  process.env.CHATWOOT_RELATORIOS_CONTAS = '1';
  pedidosAoBanco.length = 0;
  linhasDoBanco = [bruta(10, { atendente: 'Bia Atendente', etapa: 'Agendado' }), bruta(11, { kommo: true, kommoCriadoEm: '2026-10-28' })];
  inicioDoBanco = '2023-05-22';
  falhaDoBanco = false;
});

// ── quem pode ───────────────────────────────────────────────────────────────────────────────────────

test('ATENDENTE (agent) recebe 403 e o banco nem é consultado, mesmo chamando a URL direto', async () => {
  const r = resp();
  await relatoriosLeadsHandler(pedido('agente', { de: '2026-12-07', ate: '2026-12-07' }), asRes(r));
  assert.equal(r.codigo, 403);
  assert.equal(pedidosAoBanco.length, 0);
  assert.ok(!JSON.stringify(r.corpo).includes('Paciente'));
});

test('sem login = 401; login de outra conta = 403; nenhum dos dois consulta o banco', async () => {
  const sem = resp();
  await relatoriosLeadsHandler(pedido(null, { de: '2026-12-07', ate: '2026-12-07' }), asRes(sem));
  assert.equal(sem.codigo, 401);
  const outra = resp();
  await relatoriosLeadsHandler(pedido('outraConta', { de: '2026-12-07', ate: '2026-12-07' }), asRes(outra));
  assert.equal(outra.codigo, 403);
  assert.equal(pedidosAoBanco.length, 0);
});

test('a chave do funil (sem login) NÃO abre os relatórios', async () => {
  const h: Record<string, string> = { 'x-funil-chave': 'x'.repeat(40) };
  const r = resp();
  await relatoriosLeadsHandler({ query: {}, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request, asRes(r));
  assert.equal(r.codigo, 401);
  assert.equal(pedidosAoBanco.length, 0);
});

test('administradora numa conta que NÃO está em CHATWOOT_RELATORIOS_CONTAS: 404 (desligado), e sem a variável a tela inteira está desligada', async () => {
  process.env.CHATWOOT_RELATORIOS_CONTAS = '7';
  const a = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(a));
  assert.equal(a.codigo, 404);
  delete process.env.CHATWOOT_RELATORIOS_CONTAS;
  const b = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(b));
  assert.equal(b.codigo, 404);
  assert.equal(pedidosAoBanco.length, 0);
});

// ── o que devolve ───────────────────────────────────────────────────────────────────────────────────

test('administradora: 200 com as linhas no formato da tela, a data de hoje em Belém, a 1ª conversa da conta e o nome da clínica', async () => {
  const r = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.deepEqual(pedidosAoBanco, [[1, '2026-12-07', '2026-12-07']]);
  assert.equal(r.corpo.hoje, '2026-12-08');
  assert.equal(r.corpo.primeira, '2023-05-22');
  assert.equal(r.corpo.unidade, 'Doutor Hérnia Parauapebas');
  assert.equal(r.corpo.truncado, false);
  assert.equal(r.corpo.linhas.length, 2);
  assert.deepEqual(r.corpo.linhas[0], { id: 10, t: '2026-12-07 21:24', u: '2026-12-08 08:22', n: 'Paciente 10', c: 'WhatsApp · 5883', o: 'Orgânico', e: 'Agendado', a: 'Bia Atendente', r: false });
  assert.equal(r.corpo.linhas[1].r, true, 'paciente antigo do Kommo = retorno');
  assert.ok(!JSON.stringify(r.corpo).includes('phone'), 'nenhum telefone na resposta');
});

test('período: de depois de ate troca; futuro vira hoje; mais de 400 dias, data ruim e sem datas = 400', async () => {
  const troca = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-01' }), asRes(troca));
  assert.equal(troca.codigo, 200);
  assert.deepEqual(pedidosAoBanco.at(-1), [1, '2026-12-01', '2026-12-07']);
  const futuro = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-01', ate: '2027-03-01' }), asRes(futuro));
  assert.deepEqual(pedidosAoBanco.at(-1), [1, '2026-12-01', '2026-12-08']);
  for (const q of [{ de: '2025-01-01', ate: '2026-12-08' }, { de: 'abc', ate: '2026-12-08' }, {} as Record<string, string>]) {
    const r = resp();
    await relatoriosLeadsHandler(pedido('admin', q), asRes(r));
    assert.equal(r.codigo, 400, JSON.stringify(q));
  }
});

test('o mesmo pedido repetido dentro de 1 minuto não volta ao banco', async () => {
  for (let i = 0; i < 3; i++) await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(resp()));
  assert.equal(pedidosAoBanco.length, 1);
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-06', ate: '2026-12-07' }), asRes(resp()));
  assert.equal(pedidosAoBanco.length, 2);
});

test('401, 403 e 400 também saem com Cache-Control: no-store (nada de erro guardado por navegador ou proxy)', async () => {
  const sem = resp();
  await relatoriosLeadsHandler(pedido(null, { de: '2026-12-07', ate: '2026-12-07' }), asRes(sem));
  assert.equal(sem.codigo, 401);
  assert.equal(sem.cab['Cache-Control'], 'no-store');
  const ag = resp();
  await relatoriosLeadsHandler(pedido('agente', { de: '2026-12-07', ate: '2026-12-07' }), asRes(ag));
  assert.equal(ag.cab['Cache-Control'], 'no-store');
  const futuro = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2027-01-01', ate: '2027-01-31' }), asRes(futuro));
  assert.equal(futuro.codigo, 400, 'período inteiro no futuro não vira «hoje»');
  assert.equal(futuro.cab['Cache-Control'], 'no-store');
});

test('leituras demais ao mesmo tempo: a 4ª recebe 429 com Retry-After e as outras terminam', async () => {
  const soltar: Array<() => void> = [];
  const lento: LeitorDoCrm = {
    canaisDaConta: async () => [],
    leadsDaConta: () => new Promise<LinhaBruta[]>((ok) => soltar.push(() => ok([]))),
    inicioDaConta: async () => null,
  };
  _usarNoRelatorio({ leitor: lento, agora: () => AGORA });
  const abertas = [1, 2, 3].map((d) => {
    const r = resp();
    return { r, p: relatoriosLeadsHandler(pedido('admin', { de: `2026-11-0${d}`, ate: `2026-11-0${d}` }), asRes(r)) };
  });
  await new Promise((ok) => setImmediate(ok));
  await new Promise((ok) => setImmediate(ok));
  const quarta = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-11-09', ate: '2026-11-09' }), asRes(quarta));
  assert.equal(quarta.codigo, 429);
  assert.equal(quarta.cab['Retry-After'], '5');
  soltar.forEach((f) => f());
  await Promise.all(abertas.map((x) => x.p));
  assert.ok(abertas.every((x) => x.r.codigo === 200));
  // liberou: a próxima passa
  const depois = resp();
  const p = relatoriosLeadsHandler(pedido('admin', { de: '2026-11-10', ate: '2026-11-10' }), asRes(depois));
  await new Promise((ok) => setImmediate(ok));
  await new Promise((ok) => setImmediate(ok));
  soltar.forEach((f) => f());
  await p;
  assert.equal(depois.codigo, 200);
});

test('passou de 20.000 linhas: corta e avisa `truncado`', async () => {
  linhasDoBanco = Array.from({ length: 20_001 }, (_, i) => bruta(i + 1));
  const r = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-01', ate: '2026-12-07' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.truncado, true);
  assert.equal(r.corpo.linhas.length, 20_000);
});

test('leitura do CRM desligada = 503 com o motivo; banco que falha = 503 SEM o texto do erro e sem guardar a falha', async () => {
  _usarNoRelatorio({ leitor: null, agora: () => AGORA });
  const off = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(off));
  assert.equal(off.codigo, 503);
  assert.equal(off.corpo.codigo, 'leitura_do_crm_desligada');

  _usarNoRelatorio({ leitor: leitorFalso, agora: () => AGORA });
  falhaDoBanco = true;
  const ruim = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(ruim));
  assert.equal(ruim.codigo, 503);
  assert.ok(!JSON.stringify(ruim.corpo).includes('secreta'), 'o erro do banco não vai para a tela');
  falhaDoBanco = false;
  const volta = resp();
  await relatoriosLeadsHandler(pedido('admin', { de: '2026-12-07', ate: '2026-12-07' }), asRes(volta));
  assert.equal(volta.codigo, 200, 'a falha não ficou guardada');
});

// ── a moldura (página) ──────────────────────────────────────────────────────────────────────────────

test('página: desligada sem a variável (404); ligada traz a marca (azul, amarelo, faixa e logo), os 4 cartões, o botão Filtros e o Personalizado', () => {
  delete process.env.CHATWOOT_RELATORIOS_CONTAS;
  const off = resp();
  paginaRelatoriosHandler({} as Request, asRes(off));
  assert.equal(off.codigo, 404);

  process.env.CHATWOOT_RELATORIOS_CONTAS = '1';
  const r = resp();
  paginaRelatoriosHandler({} as Request, asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  const html = String(r.corpo);
  for (const marca of ['#0080f0', '#f0b000', 'linear-gradient(90deg,#0080f0 0,#0080f0 62%,#f0b000 62%,#f0b000 100%)', `data:image/png;base64,${LOGO_DD_BASE64.slice(0, 40)}`]) assert.ok(html.includes(marca), `falta ${marca.slice(0, 40)}`);
  for (const texto of ['Relatórios', 'Leads novos', 'Agendaram', 'Compareceram', 'Fecharam', 'Leads por dia', 'De onde vieram', 'Personalizado', 'Filtros', 'Limpar filtros', 'Ver todos os ']) assert.ok(html.includes(texto), `falta «${texto}»`);
  for (const periodo of ["'Hoje'", "'Ontem'", "'7 dias'", "'Este mês'", "'Mês passado'", "'Personalizado'"]) assert.ok(html.includes(periodo), `falta o período ${periodo}`);
  assert.ok(!html.includes('Com atendente') && !html.includes('Por etapa'), 'saíram do Painel: «Com atendente», «Por etapa»');
  assert.ok(!html.includes('__ORIGEM_CW__') && !html.includes('__LOGO_DD__') && !html.includes('__CONTA_JS__') && !html.includes('__ORIGENS_CW__'), 'nenhum marcador sobrou');
});

test('página: o JavaScript PARSEIA e não usa crase, «${», «?.», «??» nem lookbehind (iPhone antigo derruba o script inteiro)', () => {
  const html = paginaDosRelatorios('https://chatwoot.exemplo.test', `data:image/png;base64,${LOGO_DD_BASE64}`);
  const js = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('`'), 'sem crase');
  assert.ok(!js.includes('${'), 'sem ${');
  assert.ok(!/\?\./.test(js.replace(/'[^']*'/g, "''")), 'sem ?.');
  assert.ok(!/\?\?/.test(js), 'sem ??');
  assert.ok(!/\(\?<[=!]/.test(js), 'sem lookbehind');
});

test('página: o texto do servidor nunca entra por innerHTML (só os ícones fixos), a chamada leva o login e o dia de hoje é o de Belém', () => {
  const html = paginaDosRelatorios('https://chatwoot.exemplo.test', 'data:image/png;base64,AAAA');
  const js = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  const usos = js.match(/\.innerHTML\s*=\s*[^;]+;/g) ?? [];
  assert.equal(usos.length, 3, 'innerHTML só para o ícone da etiqueta, do botão e do calendário (SVG fixo)');
  for (const u of usos) assert.match(u, /= (svg|I\.cal|I\.filtro);/, `innerHTML com algo que não é ícone fixo: ${u}`);
  assert.match(js, /'X-CW-Token'/);
  assert.match(js, /\/api\/public\/relatorios\/leads/);
  assert.match(js, /timeZone:'America\/Belem'/);
  assert.match(js, /funil:abrir-conversa/);
  assert.match(js, /funil:fechar/);
  assert.match(js, /MAX_DIAS = 400/);
});

// ── o item no menu.js ───────────────────────────────────────────────────────────────────────────────

test('menu.js: o item «Relatórios» existe só para o ADMINISTRADOR (admin: true), só nas contas da lista, e o arquivo continua PARSEANDO', () => {
  process.env.CHATWOOT_RELATORIOS_CONTAS = '1,4';
  const js = montarMenuJs('https://agente.exemplo.test');
  assert.doesNotThrow(() => new Function(js));
  assert.match(js, /CONTAS_REL = \[1,4\]/);
  assert.match(js, /id: 'relatorios', marca: 'data-relatorios-menu', nome: 'Relatórios', hash: '#relatorios'/);
  assert.match(js, /url: '\/funil\/relatorios'[^}]*admin: true/);
  assert.match(js, /papel === 'administrator' && CONTAS_REL\.indexOf\(Number\(contaDaUrlDoMenu\(\)\)\) >= 0/, 'o gestor da lista de e-mails NÃO vê');
  assert.match(js, /ICONES\.relatorios = /, 'ícone de traço próprio (eixo e três barras)');
  assert.match(js, /semX/);
  assert.ok(!js.includes('__CONTAS_REL__'));
});

test('menu.js sem a variável: a lista vai VAZIA (o item nunca aparece) e o arquivo continua PARSEANDO', () => {
  delete process.env.CHATWOOT_RELATORIOS_CONTAS;
  const js = montarMenuJs('https://agente.exemplo.test');
  assert.doesNotThrow(() => new Function(js));
  assert.match(js, /CONTAS_REL = \[\]/);
});

test('menu.js: nada além de ids inteiros da variável vai no arquivo público', () => {
  process.env.CHATWOOT_RELATORIOS_CONTAS = '1, <script>alert(1)</script>, 2';
  const js = montarMenuJs('https://agente.exemplo.test');
  assert.match(js, /CONTAS_REL = \[1,2\]/);
  assert.ok(!js.includes('alert(1)'));
});
