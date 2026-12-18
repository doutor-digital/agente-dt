/**
 * Tela «Números» — a API e a moldura, com portas falsas (Kapso, Evolution, Chatwoot): a atendente recebe 403 mesmo chamando a URL direto e nada é lido; o item
 * entra no menu.js, na lista de exceção do trilho e fica fora da barra da atendente; a página parseia, só lê (GET) e nada real está no HTML nem no código.
 * Todo número, id, endereço e nome aqui é INVENTADO (o repositório é público).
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
  admin: { id: 1, name: 'Ana Admin', email: 'ana@exemplo.test', accounts: [{ id: 1, role: 'administrator' }] },
  agente: { id: 2, name: 'Bia Atendente', email: 'bia@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
  gestora: { id: 4, name: 'Dora Gestora', email: 'dora@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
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
const { numerosHandler, paginaNumerosHandler, caixasDaContaParaTela, _usarNosNumeros } = await import('./numeros.controller.js');
const { montarMenuJs } = await import('./funil.controller.js');
const { paginaDosNumeros } = await import('../lib/numeros-pagina.js');
const { CSS_MODO_WHATSAPP } = await import('../lib/chatwoot-modo-whatsapp.js');
const { barraPorPapelJs } = await import('../lib/chatwoot-barra-papel.js');
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('../lib/chatwoot-unidades.js');
import type { PortasDaTela } from '../lib/numeros-conectados.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const AGORA = Date.UTC(2026, 11, 10, 18, 20);
const H = 3_600_000;

function resp() {
  const r = {
    codigo: 200, corpo: undefined as any, tipo: '', cab: {} as Record<string, string>,
    status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, type(t: string) { r.tipo = t; return r; },
    set(k: string, v: string) { r.cab[k] = v; return r; }, vary() { return r; }, send(c: unknown) { r.corpo = c; return r; },
  };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@exemplo.test' });
  return { query: {}, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};

const leituras: string[] = [];
function portasFalsas(_conta: number): PortasDaTela {
  return {
    agora: () => AGORA,
    caixas: () => {
      leituras.push('caixas');
      return [
        { caixa: 10, slug: 'unidade-falsa', tipo: 'cloud', instancia: null, numeroKapso: 'kapso-1' },
        { caixa: 2, slug: 'unidade-falsa', tipo: 'evolution', instancia: 'inst-a', numeroKapso: null },
      ];
    },
    inboxes: async () => new Map([[10, { nome: 'WhatsApp teste', telefone: '+559411110000' }]]),
    kapso: async () => new Map([['kapso-1', { id: 'kapso-1', status: 'CONNECTED', recebimentoLigado: true }]]),
    evolution: async () => new Map([['inst-a', { estado: 'close', id: 'id-falso-aaaa', telefone: null }]]),
    serie: async () => new Map([[Math.floor((AGORA - 2 * H) / H) * H, 4]]),
    unidade: async () => ({ nome: 'Cidade Falsa', tz: 'America/Sao_Paulo' }),
    linkDoKapso: 'https://app.kapso.ai/projects/projeto-falso-123/phone_numbers',
    evolutionPublica: 'https://evo.exemplo.test',
  };
}

beforeEach(() => {
  _esquecerSessoesConferidas();
  _usarNosNumeros({ portas: portasFalsas, agora: () => AGORA });
  leituras.length = 0;
  delete process.env.CHATWOOT_GESTORES;
});

// ── PORTA: quem pode ────────────────────────────────────────────────────────────────────────────────

test('ATENDENTE (agent) recebe 403 e nenhuma leitura (Kapso, Evolution, Chatwoot) é feita, mesmo chamando a URL direto', async () => {
  const r = resp();
  await numerosHandler(pedido('agente'), asRes(r));
  assert.equal(r.codigo, 403);
  assert.equal(r.corpo.semPermissao, true);
  assert.equal(leituras.length, 0, 'nem as caixas foram listadas');
  assert.ok(!JSON.stringify(r.corpo).includes('Cidade Falsa'));
  assert.equal(r.cab['Cache-Control'], 'no-store');
});

test('sem login = 401; login de outra conta = 403; a chave avulsa do funil NÃO abre; nenhum deles lê nada', async () => {
  const sem = resp();
  await numerosHandler(pedido(null), asRes(sem));
  assert.equal(sem.codigo, 401);
  const outra = resp();
  await numerosHandler(pedido('outraConta'), asRes(outra));
  assert.equal(outra.codigo, 403);
  const h: Record<string, string> = { 'x-funil-chave': 'x'.repeat(40) };
  const chave = resp();
  await numerosHandler({ query: {}, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request, asRes(chave));
  assert.equal(chave.codigo, 401);
  assert.equal(leituras.length, 0);
});

test('a administradora e o gestor da lista (CHATWOOT_GESTORES) veem; quem não está na lista, não', async () => {
  const adm = resp();
  await numerosHandler(pedido('admin'), asRes(adm));
  assert.equal(adm.codigo, 200);
  process.env.CHATWOOT_GESTORES = 'dora@exemplo.test';
  _usarNosNumeros({ portas: portasFalsas, agora: () => AGORA });
  const gestora = resp();
  await numerosHandler(pedido('gestora'), asRes(gestora));
  assert.equal(gestora.codigo, 200);
  const agente = resp();
  await numerosHandler(pedido('agente'), asRes(agente));
  assert.equal(agente.codigo, 403);
});

// ── o que devolve ───────────────────────────────────────────────────────────────────────────────────

test('administradora: 200 com a unidade, os números e os estados; a resposta fica guardada 60 s (várias abas não repetem a leitura) e o 403 nunca fica guardado', async () => {
  const r = resp();
  await numerosHandler(pedido('admin'), asRes(r));
  assert.equal(r.codigo, 200);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.equal(r.corpo.unidades[0].nome, 'Cidade Falsa');
  const por = Object.fromEntries(r.corpo.unidades[0].numeros.map((n: any) => [n.caixa, n]));
  assert.equal(por[10].estado, 'online');
  assert.equal(por[10].numero, '94 1111-0000');
  assert.equal(por[2].estado, 'desconectado');
  assert.equal(por[2].link, 'https://evo.exemplo.test/manager/instance/id-falso-aaaa/dashboard');
  assert.equal(leituras.length, 1);
  await numerosHandler(pedido('admin'), asRes(resp()));
  assert.equal(leituras.length, 1, 'o segundo pedido dentro de 60 s usou o guardado');
});

test('o guardado vence depois de 60 s; falha da leitura = 502 com texto sem detalhe técnico e NÃO fica guardada', async () => {
  let agora = AGORA;
  _usarNosNumeros({ portas: portasFalsas, agora: () => agora });
  await numerosHandler(pedido('admin'), asRes(resp()));
  agora += 61_000;
  await numerosHandler(pedido('admin'), asRes(resp()));
  assert.equal(leituras.length, 2);
  let tentativas = 0;
  _usarNosNumeros({ portas: () => ({ ...portasFalsas(1), unidade: async () => { tentativas++; throw new Error('senha=XYZ no banco'); } }), agora: () => AGORA });
  const ruim = resp();
  await numerosHandler(pedido('admin'), asRes(ruim));
  assert.equal(ruim.codigo, 502);
  assert.ok(!JSON.stringify(ruim.corpo).includes('XYZ'));
  await numerosHandler(pedido('admin'), asRes(resp()));
  assert.equal(tentativas, 2, 'a falha não ficou guardada');
});

test('resposta com linha «sem leitura» vale só 10 s (o botão «atualizar» não recebe o mesmo cinza guardado por um minuto); a boa continua valendo 60 s', async () => {
  let agora = AGORA;
  let kapsoFora = true;
  _usarNosNumeros({ portas: (c) => ({ ...portasFalsas(c), kapso: async () => (kapsoFora ? null : new Map([['kapso-1', { id: 'kapso-1', status: 'CONNECTED', recebimentoLigado: true }]])) }), agora: () => agora });
  const ruim = resp();
  await numerosHandler(pedido('admin'), asRes(ruim));
  assert.ok(ruim.corpo.unidades[0].numeros.some((n: any) => n.estado === 'sem-leitura'));
  kapsoFora = false;
  agora += 11_000;
  const boa = resp();
  await numerosHandler(pedido('admin'), asRes(boa));
  assert.equal(boa.corpo.unidades[0].numeros.find((n: any) => n.caixa === 10).estado, 'online', 'passados 11 s a leitura foi refeita');
});

test('as caixas da tela são as de WhatsApp da conta (oficial e não oficial); o histórico fica de fora; número e instância vêm da configuração', () => {
  aplicarConfigs([
    {
      ...SEMENTE_PARAUAPEBAS,
      slug: 'unidade-falsa',
      contaId: null,
      kapsoPhoneNumberId: 'kapso-da-unidade',
      caixas: [
        { id: 21, tipo: 'cloud' },
        { id: 22, tipo: 'cloud', kapsoPhoneNumberId: 'kapso-proprio' },
        { id: 23, tipo: 'evolution', instanciaEvolution: 'inst-falsa' },
        { id: 24, tipo: 'historico' },
      ],
    },
  ]);
  try {
    const l = caixasDaContaParaTela(1);
    assert.deepEqual(l.map((c) => c.caixa), [21, 22, 23], 'histórico fora');
    assert.equal(l[0]!.numeroKapso, 'kapso-da-unidade');
    assert.equal(l[1]!.numeroKapso, 'kapso-proprio');
    assert.equal(l[2]!.tipo, 'evolution');
    assert.equal(l[2]!.instancia, 'inst-falsa');
    assert.equal(l[2]!.numeroKapso, null);
    assert.deepEqual(caixasDaContaParaTela(99), [], 'conta que nenhuma unidade usa: nada');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

// ── a moldura e o menu ──────────────────────────────────────────────────────────────────────────────

test('GET /funil/numeros: a moldura não traz dado nenhum, não fica guardada e só fala com a origem do Chatwoot', () => {
  const r = resp();
  paginaNumerosHandler({} as Request, asRes(r));
  assert.equal(r.tipo, 'html');
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.ok(String(r.corpo).includes('origemDoPai("https://chatwoot.exemplo.test")'));
  assert.ok(String(r.corpo).includes('!origemDoCrm(ev.origin) || ev.source !== window.parent'));
});

test('menu.js: «Números» é item de GESTÃO (não só da administradora), no menu (não «fora»), com o «Fechar» da própria tela, o ícone e o endereço; e PARSEIA', () => {
  const js = montarMenuJs('https://agente.exemplo');
  assert.doesNotThrow(() => new Function(js));
  const linha = js.split('\n').find((l) => l.includes("{ id: 'numeros',"));
  assert.ok(linha, 'a tela está na lista');
  assert.ok(linha.includes("marca: 'data-numeros-menu'") && linha.includes("url: '/funil/numeros'") && linha.includes("hash: '#numeros'"));
  assert.ok(linha.includes('gestao: true'), 'só gestão');
  assert.ok(!linha.includes('admin: true'), 'gestão (administradora ou gestor da lista), não só a administradora');
  assert.ok(!linha.includes('fora: true'), 'o item aparece no menu');
  assert.ok(linha.includes('semX: true'), 'o botão Fechar é o da tela');
  assert.ok(js.includes('ICONES.numeros = '), 'tem ícone');
  // a ordem: Relatórios antes, Números depois (a lista é a ordem do menu)
  assert.ok(js.indexOf("{ id: 'relatorios',") < js.indexOf("{ id: 'numeros',"));
});

test('trilho: «Números» está na lista de EXCEÇÃO do menu enxuto (senão o CSS esconde o item), igual a Relatórios; a barra por papel NÃO o esconde do gestor da lista (quem some para a atendente é o menu.js, que só cria o item para a gestão)', () => {
  const regra = CSS_MODO_WHATSAPP.split('\n').find((l) => l.includes('nav>ul>li:not(:has(.i-lucide-message-circle))'));
  assert.ok(regra, 'a regra do menu enxuto existe');
  assert.ok(regra.includes(':not([data-numeros-menu]):not(:has([data-numeros-menu]))'), 'o item e o grupo que o contém ficam fora do display:none');
  assert.ok(regra.includes(':not([data-relatorios-menu])'), 'as exceções que já existiam seguem');
  assert.ok(regra.endsWith('{display:none!important}'));
  // o gestor da lista de e-mails costuma ter papel «agent»: se a barra da atendente escondesse o item, ele existiria e ninguém o veria
  const barra = barraPorPapelJs({ CHATWOOT_BARRA_POR_PAPEL: '1' } as NodeJS.ProcessEnv);
  assert.ok(!barra.includes('data-numeros-menu'), 'a barra por papel não mexe no item');
  // quem some para a atendente: o item só é criado para a gestão (e o servidor recusa o dado com 403)
  const js = montarMenuJs('https://agente.exemplo');
  assert.ok(js.includes('function visivel(t){ return !t.gestao || gestao === true; }'), 'tela de gestão só para a gestão');
});

// ── a página ────────────────────────────────────────────────────────────────────────────────────────

const CW = 'https://chatwoot.exemplo.test';
function scriptDaPagina(): string {
  const html = paginaDosNumeros(CW);
  const partes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  assert.ok(partes.length >= 1);
  return partes[partes.length - 1]!;
}

test('a página parseia, usa o desenho aprovado (lista branca, grade 44px 1fr auto 18px, WhatsApp verde × círculo escuro) e NÃO tem gráfico, faixa, chip nem caixa de aviso', () => {
  const html = paginaDosNumeros(CW);
  assert.doesNotThrow(() => new Function(scriptDaPagina()));
  for (const marcador of ['__ORIGEM_CW__', '__CONTA_JS__', '__ORIGENS_CW__']) assert.ok(!html.includes(marcador), `sobrou ${marcador}`);
  for (const trecho of ['grid-template-columns:44px 1fr auto 18px', 'max-width:640px', '#25d366', 'background:#1d1d1d', '#1ee8a0', 'border-radius:12px', 'Números conectados', 'Clique num número para abrir onde ele está conectado.']) assert.ok(html.includes(trecho), trecho);
  for (const estado of ['.parado .st b', '.desconectado .st b', '.sem-leitura .st b']) assert.ok(html.includes(estado), estado);
  assert.ok(!/<canvas|<table|class="chip|class="faixa|class="aviso|<svg[^>]*class="grafico/.test(html), 'nada de gráfico, tabela, chip, faixa ou aviso');
});

test('o JS da página não usa sintaxe nova demais (crase, ${}, ?., ??, lookbehind, spread, fromEntries…): um iPhone antigo derruba o script inteiro', () => {
  const js = scriptDaPagina();
  assert.ok(!js.includes('`') && !js.includes('${'), 'a página é um String.raw: sem crase nem ${');
  assert.ok(!/\?\./.test(js) && !/\?\?/.test(js) && !/\(\?<[=!]/.test(js));
  assert.ok(!/Object\.fromEntries|\.flatMap\(|\.at\(|replaceAll|structuredClone|\.\.\.[A-Za-z_]/.test(js));
});

test('a página só LÊ: um único GET, para a API de números, com o login do Chatwoot; texto do servidor só por textContent; nada de chave avulsa', () => {
  const js = scriptDaPagina();
  assert.deepEqual([...js.matchAll(/method: '([A-Z]+)'/g)].map((m) => m[1]), ['GET']);
  assert.deepEqual([...new Set([...js.matchAll(/'(\/api\/[^']*)'/g)].map((m) => m[1]!.split('?')[0]))], ['/api/public/funil/numeros']);
  assert.ok(js.includes('X-CW-Token') && js.includes('comConta('));
  assert.ok(!js.includes('X-Funil-Chave'));
  // o ÚNICO innerHTML é o do desenho dos ícones (constantes daqui), nunca texto do servidor
  const usos = [...js.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map((m) => m[1]!.trim());
  assert.ok(usos.length >= 3);
  for (const u of usos) assert.ok(/^(GIRA|FECHA|SETA|n\.oficial \? ICO_WA : ICO_EVO)$/.test(u), `innerHTML só com ícone fixo: ${u}`);
  assert.ok(!/outerHTML|insertAdjacentHTML|document\.write/.test(js));
  // o link só vira href se for https
  assert.ok(js.includes("/^https:\\/\\//.test(n.link)"));
  assert.ok(js.includes("setAttribute('rel', 'noopener')") && js.includes("'target', '_blank'"));
  // o rodapé só manda clicar quando alguma linha tem link
  assert.ok(js.includes('temLink(DADOS)'));
  // atualiza a cada 5 min
  assert.ok(js.includes('VALE_MS = 300000'));
});

test('NENHUM dado real no HTML nem no código novo: sem telefone, uuid, id da Meta, projeto, endereço de cliente ou token', () => {
  const arquivos = ['../lib/numeros-conectados.ts', '../lib/numeros-pagina.ts', './numeros.controller.ts'].map((f) => [f, readFileSync(new URL(f, import.meta.url), 'utf8')] as const);
  const html = paginaDosNumeros(CW);
  const ruins: Array<[string, RegExp]> = [
    ['telefone formatado', /\b\d{2} \d{4,5}-\d{4}\b/],
    ['telefone cru', /\b(?:\+?55)?\d{10,13}\b/],
    ['uuid', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
    ['id numérico longo da Meta/WABA', /\b\d{14,}\b/],
    ['projeto do Kapso fixo', /app\.kapso\.ai\/projects\/[0-9a-f-]{8,}/i],
    ['endereço da Evolution', /evolution\.[a-z0-9-]+\.[a-z]{2,}/i],
    ['token', /\b(?:sk-|eyJ|Bearer )[A-Za-z0-9._-]{10,}/],
  ];
  for (const [nome, re] of ruins) {
    assert.ok(!re.test(html), `HTML: ${nome}`);
    assert.ok(!/doutordigitalconsultoria/i.test(arquivos.map(([, t]) => t).join('\n')), 'domínio de cliente no código novo');
    for (const [f, txt] of arquivos) assert.ok(!re.test(txt), `${f}: ${nome}`);
  }
});
