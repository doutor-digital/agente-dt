/**
 * Tela «Métricas» do CRM (P8): a página (parseia, só fala com a origem do Chatwoot, só LÊ, nada de innerHTML, sem sintaxe que o iPhone antigo não lê),
 * o item no menu (SÓ gestão: some para agente comum, que também leva 403 da API) e a rota `/funil/metricas` (moldura sem dado nenhum).
 * Os textos e as contas da tela contra a resposta REAL da API estão em `metricas-v1.controller.test.ts`.
 */
process.env.CHATWOOT_API_TOKEN ??= 'token-da-conta';
process.env.CHATWOOT_CONTA_ID ??= '1';
process.env.CHATWOOT_URL ??= 'https://atendimento.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

const { paginaDasMetricas } = await import('../lib/metricas-pagina.js');
const { montarMenuJs } = await import('./funil.controller.js');
const { paginaMetricasHandler } = await import('./metricas-v1.controller.js');
const { barraPorPapelJs } = await import('../lib/chatwoot-barra-papel.js');
const { METRICAS_NA_PAGINA_JS } = await import('../lib/metricas-tela-js.js');

const CW = 'https://atendimento.exemplo.test';

function scriptDaPagina(): string {
  const html = paginaDasMetricas(CW);
  const partes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  assert.ok(partes.length >= 1);
  return partes[partes.length - 1]!;
}

test('a página das Métricas parseia, só aceita a origem do Chatwoot, usa o molde (Inter, claro/escuro) e não usa innerHTML', () => {
  const html = paginaDasMetricas(CW);
  assert.doesNotThrow(() => new Function(scriptDaPagina()));
  assert.ok(html.includes(`origemDoPai(${JSON.stringify(CW)})`), 'a sessão só vem do pai na origem do Chatwoot');
  assert.ok(html.includes('!origemDoCrm(ev.origin) || ev.source !== window.parent'));
  for (const marcador of ['__ORIGEM_CW__', '__LOGO_DD__', '__CONTA_JS__', '__ORIGENS_CW__', '__METRICAS_JS__']) assert.ok(!html.includes(marcador), `sobrou ${marcador}`);
  assert.ok(html.includes('family=Inter') && html.includes('prefers-color-scheme:dark') && html.includes('--brand:#2781f6'), 'o mesmo molde das outras telas');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(scriptDaPagina()), 'dado do servidor entra por textContent');
  assert.ok(html.includes('X-CW-Token') && html.includes('comConta('), 'login do Chatwoot e ?conta=N em toda chamada');
});

test('o JS da página não usa sintaxe nova demais (crase, ${}, ?., ??, lookbehind, spread, fromEntries…): um iPhone antigo derruba o script inteiro', () => {
  const js = scriptDaPagina();
  assert.ok(!js.includes('`') && !js.includes('${'), 'a página é um String.raw: sem crase nem ${');
  assert.ok(!/\?\./.test(js), 'sem optional chaining');
  assert.ok(!/\?\?/.test(js), 'sem nullish coalescing');
  assert.ok(!/\(\?<[=!]/.test(js), 'sem lookbehind');
  assert.ok(!/Object\.fromEntries|\.flatMap\(|\.at\(|replaceAll|structuredClone|\.\.\.[A-Za-z_]/.test(js), 'sem APIs/sintaxe recentes (spread, flatMap, at, replaceAll)');
});

test('a tela só LÊ a API de métricas: só GET, só /api/v1 da própria API, nada de chave avulsa nem de token da Meta, e poucas chamadas', () => {
  const js = scriptDaPagina();
  assert.ok(/method: 'GET'/.test(js));
  assert.ok(!/method: '(POST|PUT|PATCH|DELETE)'/.test(js), 'a tela não escreve nada');
  assert.ok(!js.includes('X-Funil-Chave'), 'a chave avulsa do funil não abre as métricas');
  const caminhos = [...js.matchAll(/'(\/api\/[^']*)'/g)].map((m) => m[1]!.split('?')[0]).sort();
  assert.deepEqual([...new Set(caminhos)], ['/api/v1/fontes', '/api/v1/whatsapp/custos', '/api/v1/whatsapp/modelos'], 'só as três leituras que existem');
  // leve: resposta guardada 5 min (por conta e por login) e nada que consulte sozinho em intervalo
  assert.ok(/VALE_MS = 300000/.test(js) && js.includes('chaveDoCache') && /S \? S\.uid/.test(js), 'cache de 5 min por conta e por login');
  assert.ok(!/setInterval/.test(js), 'nada de consulta sozinha em intervalo');
  // «Em breve»: sem número nenhum e sem chamada à API de anúncios/Instagram/funil, que ainda não existem
  assert.ok(js.includes('Em breve'));
  assert.ok(!/\/api\/v1\/(anuncios|instagram|funil|resumo)/.test(js));
});

test('a página não mostra dinheiro sem moeda nem soma moedas: usa só dinheiroTxt e a soma por moeda da API', () => {
  const js = scriptDaPagina();
  assert.ok(js.includes('dinheiroTxt('));
  // todo valor em tela passa por dinheiroTxt: fora das contas/textos compartilhados, a página nunca lê `.valor` direto (seria dinheiro sem moeda)
  assert.ok(js.includes(METRICAS_NA_PAGINA_JS));
  assert.ok(!/\.valor\b/.test(js.split(METRICAS_NA_PAGINA_JS).join('')), 'nenhum .valor impresso sem moeda');
  assert.ok(js.includes('totaisPorMoeda'), 'o total da conta vem por moeda');
});

test('menu.js: «Métricas» é item de GESTÃO (some para agente comum), dentro de «Hoje», depois de Gestor e antes de Funil, e PARSEIA', () => {
  const js = montarMenuJs('https://agente.exemplo.test');
  assert.doesNotThrow(() => new Function(js));
  const linha = js.split('\n').find((l) => l.includes("marca: 'data-metricas-menu'"));
  assert.ok(linha, 'item no menu');
  assert.ok(linha.includes("nome: 'Métricas'") && linha.includes("url: '/funil/metricas'"));
  assert.ok(linha.includes('gestao: true'), 'só a gestão enxerga o item');
  assert.ok(linha.includes("pai: 'hoje'"));
  const ordem = ['data-gestor-menu', 'data-metricas-menu', 'data-funil-menu'].map((m) => js.indexOf(m));
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
  assert.ok(ordem.every((i) => i > 0));
  // o menu tira da barra o que é de gestão para quem não é gestão, e não abre tela de gestão sem a resposta do servidor
  assert.ok(js.includes('function visivel(t){ return !t.gestao || gestao === true; }'));
  assert.ok(js.includes('if (t.gestao && gestao !== true) return;'), 'abrir() recusa tela de gestão para quem não é gestão');
  assert.ok(js.includes('ICONES') && js.includes('metricas:'), 'ícone próprio');
});

test('a barra por papel põe «Métricas» na fila de «Hoje» e continua parseando', () => {
  const js = barraPorPapelJs({ CHATWOOT_BARRA_POR_PAPEL: '1' } as NodeJS.ProcessEnv);
  assert.ok(js.includes("'data-gestor-menu', 'data-metricas-menu'"));
  assert.doesNotThrow(() => new Function(js));
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, tipo: '', cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, type(t: string) { r.tipo = t; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; }, send(c: unknown) { r.corpo = c; return r; } };
  return r;
}

test('GET /funil/metricas: entrega só a moldura (sem dado de ninguém), sem cache; sem CRM configurado = 404', () => {
  const r = resp();
  paginaMetricasHandler({} as Request, r as unknown as Response);
  assert.equal(r.codigo, 200);
  assert.match(r.tipo, /html/);
  assert.equal(r.cab['Cache-Control'], 'no-store');
  const html = String(r.corpo);
  assert.ok(html.includes(`origemDoPai(${JSON.stringify(CW)})`));
  // a moldura não leva nome de clínica, valor em dinheiro, telefone nem token
  assert.ok(!/token-da-conta|R\$ \d|US\$ \d/.test(html.replace(/--[a-z-]+:[^;}]*/g, '')));

  const antes = { url: process.env.CHATWOOT_URL, token: process.env.CHATWOOT_API_TOKEN, conta: process.env.CHATWOOT_CONTA_ID };
  delete process.env.CHATWOOT_URL;
  delete process.env.CHATWOOT_API_TOKEN;
  delete process.env.CHATWOOT_CONTA_ID;
  try {
    const sem = resp();
    paginaMetricasHandler({} as Request, sem as unknown as Response);
    assert.equal(sem.codigo, 404);
    assert.ok(!String(sem.corpo).includes('Métricas'));
  } finally {
    process.env.CHATWOOT_URL = antes.url;
    process.env.CHATWOOT_API_TOKEN = antes.token;
    process.env.CHATWOOT_CONTA_ID = antes.conta;
  }
});

// ── a página RODANDO (DOM de mentira): o que aparece para a gestão e para o agente comum, e quantas chamadas faz ─────────────────

class No {
  filhos: No[] = [];
  className = '';
  textContent = '';
  hidden = false;
  disabled = false;
  type = '';
  onclick: (() => void) | null = null;
  attrs: Record<string, string> = {};
  ouvintes: Record<string, Array<() => void>> = {};
  constructor(public tag: string, public id = '') {}
  appendChild(f: No) { this.filhos.push(f); return f; }
  removeChild(f: No) { this.filhos = this.filhos.filter((x) => x !== f); }
  get firstChild() { return this.filhos[0] ?? null; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(ev: string, fn: () => void) { (this.ouvintes[ev] ??= []).push(fn); }
  clicar() { if (this.onclick) this.onclick(); for (const f of this.ouvintes.click ?? []) f(); }
  texto(): string { return [this.textContent, ...this.filhos.map((f) => f.texto())].join(' '); }
  achar(pred: (n: No) => boolean): No[] { return [...(pred(this) ? [this] : []), ...this.filhos.flatMap((f) => f.achar(pred))]; }
}

async function rodarPagina(perfil: 'gestao' | 'agente', respostas: (url: string) => { status: number; corpo: unknown }) {
  const ids: Record<string, No> = {};
  for (const id of ['avisos', 'corpo', 'abas', 'btAtualizar', 'filtro', 'conteudo']) ids[id] = new No('div', id);
  ids.corpo!.hidden = true;
  const chamadas: Array<{ url: string; cab: Record<string, string>; metodo: string }> = [];
  const mensagens: Array<(ev: unknown) => void> = [];
  const pai = {
    postMessage: (d: any) => {
      if (d && d.event === 'funil:pede-sessao') setTimeout(() => mensagens.forEach((f) => f({ origin: CW, source: pai, data: { event: 'funil-sessao', sessao: { token: perfil, client: 'c', uid: `${perfil}@dd.com` } } })), 0);
    },
  };
  const memoria = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  const janela: any = {
    parent: pai, addEventListener: (ev: string, f: (e: unknown) => void) => { if (ev === 'message') mensagens.push(f); }, setTimeout, clearTimeout,
  };
  const contexto = {
    window: janela, location: { search: '?menu=1&conta=7', ancestorOrigins: [CW] }, URLSearchParams, URL, AbortController, Intl, Date, Math, JSON, Promise, Error, String, isFinite, isNaN, setTimeout, clearTimeout, console,
    localStorage: memoria(), sessionStorage: memoria(),
    document: {
      referrer: CW, getElementById: (id: string) => ids[id], createElement: (t: string) => new No(t), createElementNS: (_n: string, t: string) => new No(t),
    },
    fetch: async (url: string, o: any) => {
      chamadas.push({ url, cab: o.headers, metodo: o.method });
      const r = respostas(url);
      return { ok: r.status < 200 || r.status >= 300 ? false : true, status: r.status, json: async () => JSON.parse(JSON.stringify(r.corpo)) };
    },
  };
  const vm = await import('node:vm');
  vm.runInNewContext(scriptDaPagina(), contexto);
  const esperar = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)); };
  await esperar();
  return { ids, chamadas, esperar };
}

const periodoFalso = { de: '2026-11-26', ate: '2026-12-02', fuso: 'UTC', granularidade: 'total' };
const custosFalsos = {
  conta: 7, unidades: ['a', 'b'], periodo: periodoFalso, completoAte: '2026-12-01', avisos: [],
  dados: {
    unidades: [
      { unidade: 'a', nome: 'Clínica A', moeda: 'USD', completoDesde: '2026-11-01', completoAte: '2026-12-01', completo: false, volume: 10, custo: { valor: 5, moeda: 'USD' }, custoPorMensagem: { valor: 0.5, moeda: 'USD' }, porCategoria: [{ categoria: 'MARKETING', volume: 10, custo: { valor: 5, moeda: 'USD' } }], porTipo: [], serie: [], comparacao: null },
      { unidade: 'b', nome: 'Clínica B', moeda: 'BRL', completoDesde: '2026-11-28', completoAte: '2026-12-01', completo: false, volume: 4, custo: { valor: 9, moeda: 'BRL' }, custoPorMensagem: null, porCategoria: [], porTipo: [], serie: [], comparacao: null },
    ],
    totaisPorMoeda: [{ moeda: 'BRL', unidades: 1, volume: 4, custo: { valor: 9, moeda: 'BRL' }, completo: false }, { moeda: 'USD', unidades: 1, volume: 10, custo: { valor: 5, moeda: 'USD' }, completo: false }],
  },
};
const fontesFalsas = { conta: 7, dados: { unidades: [{ unidade: 'a', nome: 'Clínica A', fontes: [{ fonte: 'whatsapp_custo', estado: 'ok', modo: 'sincronizado', naApi: true, atualizadoEm: '2026-12-02T03:00:00Z', motivo: null }] }] } };
const modelosFalsos = { conta: 7, periodo: periodoFalso, dados: { unidades: [{ unidade: 'a', nome: 'Clínica A', insights: { estado: 'desligados', motivo: 'x' }, modelos: [], totais: null }], totais: null } };
const servidor = (url: string) => {
  if (url.includes('/whatsapp/custos')) return { status: 200, corpo: custosFalsos };
  if (url.includes('/whatsapp/modelos')) return { status: 200, corpo: modelosFalsos };
  return { status: 200, corpo: fontesFalsas };
};

test('a página rodando: agente comum recebe 403 da API e a tela some com o aviso — nenhum número, nenhum nome de clínica', async () => {
  const { ids, chamadas } = await rodarPagina('agente', () => ({ status: 403, corpo: { error: 'as métricas são só para a gestão da conta.', semPermissao: true } }));
  assert.ok(chamadas.length >= 1);
  assert.equal(ids.corpo!.hidden, true, 'o corpo da tela fica escondido');
  assert.match(ids.avisos!.texto(), /só para a gestão da clínica/);
  const tudo = [ids.avisos, ids.corpo, ids.conteudo].map((n) => n!.texto()).join(' ');
  assert.ok(!/Clínica|US\$|R\$|Total/.test(tudo), 'nada de dado na tela');
});

test('a página rodando: login vencido pede para entrar de novo (e esconde a tela)', async () => {
  const { ids } = await rodarPagina('gestao', () => ({ status: 403, corpo: { error: 'x', sessao: 'invalida' } }));
  assert.equal(ids.corpo!.hidden, true);
  assert.match(ids.avisos!.texto(), /Entre no CRM de novo/);
});

test('a página rodando: a gestão vê USD e BRL separados com a moeda; ao abrir são 2 chamadas GET com o login e a conta; trocar de aba/período reaproveita o cache', async () => {
  const { ids, chamadas, esperar } = await rodarPagina('gestao', servidor);
  assert.equal(ids.corpo!.hidden, false);
  // abrir = só o custo e as fontes
  assert.deepEqual(chamadas.map((c) => c.url.split('?')[0]).sort(), ['/api/v1/fontes', '/api/v1/whatsapp/custos']);
  for (const c of chamadas) {
    assert.equal(c.metodo, 'GET');
    assert.equal(c.cab['X-CW-Token'], 'gestao');
    assert.match(c.url, /[?&]conta=7(&|$)/);
  }
  assert.match(chamadas.find((c) => c.url.includes('custos'))!.url, /periodo=7d&comparar=anterior/);
  const tela = ids.conteudo!.texto();
  assert.match(tela, /Total em real \(BRL\)/);
  assert.match(tela, /R\$ 9,00/);
  assert.match(tela, /Total em dólar \(USD\)/);
  assert.match(tela, /US\$ 5,00/);
  assert.ok(!/R\$ 14|US\$ 14|14,00/.test(tela), 'BRL e USD nunca somados');
  // dado que não chegou aparece como «dados a partir de/até», e a Meta não foi chamada pelo front
  assert.match(tela, /dados a partir de 28\/11 e até 01\/12/);

  // período novo: só o custo de novo (as fontes já estão guardadas)
  const abas = ids.filtro!.achar((n) => n.className === 'chip');
  const hoje = abas.find((n) => n.textContent === 'Hoje')!;
  hoje.onclick!();
  await esperar();
  assert.deepEqual(chamadas.slice(2).map((c) => c.url.split('?')[0]), ['/api/v1/whatsapp/custos']);
  assert.match(chamadas[2]!.url, /periodo=hoje/);
  // aba de modelos: 1 chamada; insights desligados explicados; voltar para o período e para a aba do custo: 0 chamadas novas
  ids.abas!.achar((n) => n.textContent === 'Modelos de mensagem')[0]!.onclick!();
  await esperar();
  assert.equal(chamadas.length, 4);
  assert.match(ids.conteudo!.texto(), /ligar os «insights de modelos» no WhatsApp Manager/);
  ids.abas!.achar((n) => n.textContent === 'Custo do WhatsApp')[0]!.onclick!();
  await esperar();
  assert.equal(chamadas.length, 4, 'voltar para uma tela já vista não chama o servidor');
  // «Atualizar» ignora o cache
  ids.btAtualizar!.clicar();
  await esperar();
  assert.ok(chamadas.length > 4);
  // «Em breve»: nenhuma chamada nova e nenhum número
  const antes = chamadas.length;
  ids.abas!.achar((n) => n.textContent === 'Em breve')[0]!.onclick!();
  await esperar();
  assert.equal(chamadas.length, antes);
  assert.match(ids.conteudo!.texto(), /Em breve/);
  assert.ok(!/US\$|R\$ \d/.test(ids.conteudo!.texto()));
});
