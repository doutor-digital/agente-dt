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
  assert.ok(html.includes('family=Inter') && html.includes('prefers-color-scheme:dark') && html.includes('data-tema=escuro'), 'Inter, claro e escuro (o escuro segue o tema que o menu manda)');
  // as cores REAIS das telas Marketing/Gestor do CRM (funil.controller.ts): fundo, linha, texto, azul, vermelho e verde
  for (const cor of ['--fundo:#f8f9fb', '--linha:#e4e7ec', '--txt:#1f2d3d', '--azul:#1f93ff', '--sobe:#d93036', '--cai:#1f8a54']) assert.ok(html.includes(cor), `cor do CRM: ${cor}`);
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
  // a ÚNICA escrita da tela: a gestão escolher a conta de anúncios da clínica (o servidor recusa o que o acesso da clínica não enxerga)
  assert.deepEqual([...js.matchAll(/method: '(POST|PUT|PATCH|DELETE)'/g)].map((m) => m[1]), ['POST'], 'só um POST');
  assert.ok(/fetch\(comConta\('\/api\/v1\/anuncios\/conta'\), \{ method: 'POST'/.test(js), 'o POST é o da escolha da conta de anúncios');
  assert.ok(!js.includes('X-Funil-Chave'), 'a chave avulsa do funil não abre as métricas');
  const caminhos = [...js.matchAll(/'(\/api\/[^']*)'/g)].map((m) => m[1]!.split('?')[0]).sort();
  assert.deepEqual([...new Set(caminhos)], ['/api/v1/anuncios/anuncios', '/api/v1/anuncios/campanhas', '/api/v1/anuncios/conta', '/api/v1/anuncios/contas', '/api/v1/anuncios/resumo', '/api/v1/anuncios/serie', '/api/v1/fontes', '/api/v1/funil', '/api/v1/whatsapp/custos', '/api/v1/whatsapp/modelos'], 'só as leituras que existem (e a escolha da conta)');
  // leve: resposta guardada 5 min (por conta e por login) e nada que consulte sozinho em intervalo
  assert.ok(/VALE_MS = 300000/.test(js) && js.includes('chaveDoCache') && /S \? S\.uid/.test(js), 'cache de 5 min por conta e por login');
  assert.ok(!/setInterval/.test(js), 'nada de consulta sozinha em intervalo');
  // «Em breve»: sem número nenhum e sem chamada à API do Instagram, que ainda não existe (anúncios e funil já existem)
  assert.ok(js.includes('Em breve'));
  assert.ok(!/\/api\/v1\/(instagram|resumo)/.test(js));
});

test('a página desenha o dinheiro só por dinheiroTxt e o total da conta só por moeda (a prova com a tela rodando está mais abaixo)', () => {
  const js = scriptDaPagina();
  assert.ok(js.includes('dinheiroTxt(') && js.includes('marcaTxt('));
  assert.ok(js.includes('totaisPorMoeda'), 'o total da conta vem por moeda');
  assert.ok(js.includes('serieDaMoeda(unidades, t.moeda)'), 'a série diária de cada gráfico é de UMA moeda');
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
  title = '';
  style: Record<string, string> = {};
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

async function rodarPagina(perfil: 'gestao' | 'agente', respostas: (url: string) => { status: number; corpo: unknown }, opc: { sessao?: { token: string }; guardado?: Record<string, string>; segura?: Promise<void> } = {}) {
  const sessao = opc.sessao ?? { token: perfil };
  const ids: Record<string, No> = {};
  for (const id of ['avisos', 'corpo', 'abas', 'btAtualizar', 'filtro', 'conteudo', 'periodoBox', 'periodoTitulo', 'periodoSub']) ids[id] = new No('div', id);
  ids.corpo!.hidden = true;
  const chamadas: Array<{ url: string; cab: Record<string, string>; metodo: string }> = [];
  const mensagens: Array<(ev: unknown) => void> = [];
  const enviarSessao = () => mensagens.forEach((f) => f({ origin: CW, source: pai, data: { event: 'funil-sessao', sessao: { token: sessao.token, client: 'c', uid: `${perfil}@dd.com` } } }));
  const pai: any = {
    postMessage: (d: any) => {
      if (d && d.event === 'funil:pede-sessao') setTimeout(enviarSessao, 0);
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
      if (opc.segura) await opc.segura;
      const r = respostas(url);
      return { ok: r.status < 200 || r.status >= 300 ? false : true, status: r.status, json: async () => { if (typeof r.corpo === 'string') throw new SyntaxError('Unexpected token <'); return JSON.parse(JSON.stringify(r.corpo)); } };
    },
  };
  for (const [k, v] of Object.entries(opc.guardado ?? {})) contexto.sessionStorage.setItem(k, v);
  const vm = await import('node:vm');
  vm.runInNewContext(scriptDaPagina(), contexto);
  const esperar = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)); };
  await esperar();
  return { ids, chamadas, esperar, sessionStorage: contexto.sessionStorage, enviarSessao, sessao };
}

const periodoFalso = { de: '2026-11-26', ate: '2026-12-02', fuso: 'UTC', granularidade: 'total' };
const diaF = (i: number) => new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10); // 26/11 .. 02/12
const pt = (i: number, v: number | null, moeda: string, volume = 2) => ({ data: diaF(i), volume: v == null ? null : volume, custo: v == null ? null : { valor: v, moeda }, completo: v != null });
const trecho = (custo: number, moeda: string, de: string, ate: string, volume: number) => ({ de, ate, volume, custo: { valor: custo, moeda } });
const custosFalsos = {
  conta: 7, unidades: ['a', 'b'], periodo: periodoFalso, completoAte: '2026-12-01', avisos: [],
  dados: {
    unidades: [
      { unidade: 'a', nome: 'Clínica A', moeda: 'USD', completoDesde: '2026-11-01', completoAte: '2026-12-01', completo: false, volume: 10, custo: { valor: 5, moeda: 'USD' }, custoPorMensagem: { valor: 0.5, moeda: 'USD' }, porCategoria: [{ categoria: 'MARKETING', volume: 6, custo: { valor: 3.5, moeda: 'USD' } }, { categoria: 'UTILITY', volume: 4, custo: { valor: 1.5, moeda: 'USD' } }], porTipo: [],
        serie: [pt(0, 1, 'USD'), pt(1, 0.5, 'USD'), pt(2, 1, 'USD'), pt(3, 0, 'USD'), pt(4, 1, 'USD'), pt(5, 1.5, 'USD'), pt(6, null, 'USD')],
        comparacao: { completo: true, cortadoEm: null, atual: trecho(5, 'USD', '2026-11-26', '2026-12-01', 10), anterior: trecho(4.59, 'USD', '2026-11-19', '2026-11-25', 8), variacaoVolumePct: 25, variacaoCustoPct: 8.93 } },
      { unidade: 'b', nome: 'Clínica B', moeda: 'BRL', completoDesde: '2026-11-28', completoAte: '2026-12-01', completo: false, volume: 4, custo: { valor: 9, moeda: 'BRL' }, custoPorMensagem: null, porCategoria: [], porTipo: [],
        serie: [pt(0, null, 'BRL'), pt(1, null, 'BRL'), pt(2, 3, 'BRL'), pt(3, 2, 'BRL'), pt(4, 2, 'BRL'), pt(5, 2, 'BRL'), pt(6, null, 'BRL')],
        comparacao: { completo: false, cortadoEm: '2026-12-01', atual: trecho(9, 'BRL', '2026-11-28', '2026-12-01', 4), anterior: trecho(12, 'BRL', '2026-11-21', '2026-11-24', 5), variacaoVolumePct: -20, variacaoCustoPct: -25 } },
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
  assert.match(tela, /Sem dados antes de 28\/11 \(a clínica começou a ser lida nessa data\); o último dia ainda não chegou da Meta\. O total mostra só o que já chegou/);
  // o visual: seta e cor da variação (custo que SOBE = vermelho, que CAI = verde) E o texto ao lado, nunca só a cor
  const selos = ids.conteudo!.achar((n) => /^delta /.test(n.className));
  assert.ok(selos.some((n) => n.className === 'delta sobe' && /▲ subiu 8,9%/.test(n.texto())), 'USD subiu: ▲ vermelho');
  assert.ok(selos.some((n) => n.className === 'delta cai' && /▼ caiu 25,0%/.test(n.texto())), 'BRL caiu: ▼ verde');
  assert.match(tela, /O custo subiu 8,9% em relação ao período anterior/);
  // o gráfico diário: um por moeda, com o dia que a Meta ainda não entregou HACHURADO (nunca uma barra zero) e a tabela dia a dia
  const svgs = ids.conteudo!.achar((n) => n.tag === 'svg' && /^Custo por dia em /.test(n.attrs['aria-label'] ?? ''));
  assert.equal(svgs.length, 2);
  assert.deepEqual(svgs.map((n) => n.attrs['aria-label']).sort(), ['Custo por dia em dólar (USD), de 26/11 a 02/12', 'Custo por dia em real (BRL), de 26/11 a 02/12']);
  const doUsd = svgs.find((n) => /USD/.test(n.attrs['aria-label']!))!;
  assert.equal(doUsd.achar((n) => n.attrs['class'] === 'pend').length, 1, 'USD: só o 02/12 não chegou');
  const doBrl = svgs.find((n) => /BRL/.test(n.attrs['aria-label']!))!;
  assert.equal(doBrl.achar((n) => n.attrs['class'] === 'pend').length, 3, 'BRL: 26 e 27/11 (antes de a clínica ser lida) e 02/12');
  assert.equal(doBrl.achar((n) => n.attrs['class'] === 'bar').length, 4);
  assert.ok(doBrl.achar((n) => n.attrs.role === 'img' && /02\/12: ainda não chegou da Meta/.test(n.attrs['aria-label'] ?? '')).length === 1, 'o dia hachurado diz «ainda não chegou», não um valor');
  // antes de a clínica começar a ser lida NÃO é «ainda não chegou»: nunca houve dado
  assert.equal(doBrl.achar((n) => n.attrs.role === 'img' && /sem dados antes de 28\/11/.test(n.attrs['aria-label'] ?? '')).length, 2);
  assert.match(tela, /Ainda não chegou da Meta \(não é zero\)/);
  assert.match(tela, /Sem dados antes de 28\/11 \(a clínica ainda não era lida\)/);
  assert.match(tela, /O custo de hoje só aparece amanhã/);
  assert.match(tela, /Ver os números dia a dia/);
  // para onde foi o dinheiro: barra empilhada por tipo, cada fatia com a parte (%), a soma fecha em 100
  const fatias = ids.conteudo!.achar((n) => /^fatia c\d$/.test(n.className));
  assert.deepEqual(fatias.map((n) => n.className), ['fatia c1', 'fatia c2']);
  assert.deepEqual(fatias.map((n) => n.textContent), ['70%', '30%']);
  assert.match(tela, /Marketing \(promoções e convites\)/);
  // dinheiro NUNCA sem moeda: tirado o que tem símbolo (e as porcentagens), não sobra nenhum número com vírgula decimal
  const semMoeda = tela.replace(/(R\$|US\$) [\d.]+(,\d+)?/g, '').replace(/\d+(,\d+)?%/g, '');
  assert.ok(!/\d,\d/.test(semMoeda), 'dinheiro sem moeda na tela: ' + (semMoeda.match(/.{0,12}\d,\d.{0,12}/) ?? [''])[0]);

  // período novo: só o custo de novo (as fontes já estão guardadas)
  const abas = ids.filtro!.achar((n) => n.className === 'seg-bt');
  assert.ok(!abas.some((n) => n.textContent === 'Hoje'), '«Hoje» não é opção: o custo de hoje só chega amanhã');
  assert.equal(abas.length, 4);
  const quinze = abas.find((n) => n.textContent === 'Últimos 15 dias')!;
  quinze.onclick!();
  await esperar();
  assert.deepEqual(chamadas.slice(2).map((c) => c.url.split('?')[0]), ['/api/v1/whatsapp/custos']);
  assert.match(chamadas[2]!.url, /periodo=15d/);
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

// ── os casos da reprovação do #555 (revisão do sênior), agora como teste ─────────────────────────────────────────────────────────

const unF = (slug: string, moeda: string, desde: string, ate: string, valor: number, extra: Record<string, unknown> = {}) => ({ unidade: slug, nome: 'Clínica ' + slug, moeda, completoDesde: desde, completoAte: ate, completo: false, volume: 10, custo: { valor, moeda }, custoPorMensagem: null, porCategoria: [], porTipo: [], serie: [], comparacao: null, ...extra });
const comTotais = (unidades: any[], totais: any[], completoAte: string) => ({ conta: 7, periodo: periodoFalso, completoAte, dados: { unidades, totaisPorMoeda: totais } });
const totalF = (moeda: string, n: number, valor: number) => ({ moeda, unidades: n, volume: 10 * n, custo: { valor, moeda }, completo: false });
const cartaoDaMoeda = (ids: Record<string, No>, moeda: string) => ids.conteudo!.achar((n) => n.className === 'painel' && new RegExp(`^\\s*${moeda} Total em`).test(n.texto().replace(/\s+/g, ' ').replace(/^\s*/, ''))).map((n) => n.texto().replace(/\s+/g, ' '))[0] ?? '';

test('reprova #555 caso A: o aviso «dados até» do cartão de CADA moeda vem só das clínicas dela (dólar em dia não herda o atraso do real)', async () => {
  const caso = comTotais([unF('usd', 'USD', '2026-01-01', '2026-12-01', 50), unF('brl', 'BRL', '2026-01-01', '2026-11-27', 9)], [totalF('BRL', 1, 9), totalF('USD', 1, 50)], '2026-11-27');
  const { ids } = await rodarPagina('gestao', (u) => ({ status: 200, corpo: u.includes('custos') ? caso : { dados: { unidades: [] } } }));
  const usd = cartaoDaMoeda(ids, 'USD'), brl = cartaoDaMoeda(ids, 'BRL');
  assert.match(usd, /Dados até 01\/12: o último dia ainda não chegou da Meta\./);
  assert.ok(!usd.includes('27/11'), 'o dólar não herda o atraso do real: ' + usd);
  assert.match(brl, /Dados só até 27\/11 \(os dias seguintes ainda não chegaram da Meta\)/);
  assert.ok(ids.conteudo!.achar((n) => n.className === 'info aten').some((n) => /27\/11/.test(n.texto())), 'o atraso do real é aviso de atenção');
});

test('reprova #555 caso B: mesma moeda, uma clínica sem os primeiros dias — o total NÃO fica com o aviso leve', async () => {
  const caso = comTotais([unF('u1', 'USD', '2026-01-01', '2026-12-01', 50), unF('u2', 'USD', '2026-11-30', '2026-12-01', 5)], [totalF('USD', 2, 55)], '2026-12-01');
  const { ids } = await rodarPagina('gestao', (u) => ({ status: 200, corpo: u.includes('custos') ? caso : { dados: { unidades: [] } } }));
  const usd = cartaoDaMoeda(ids, 'USD');
  assert.match(usd, /Há clínica sem dados antes de 30\/11; o último dia ainda não chegou da Meta \(veja cada clínica abaixo\)/);
  assert.ok(!/Dados até 01\/12: o último dia/.test(usd), 'não é o aviso leve: ' + usd);
  const cartoes = ids.conteudo!.achar((n) => n.className === 'painel').map((n) => n.texto().replace(/\s+/g, ' '));
  assert.match(cartoes.find((t) => t.includes('Clínica u2'))!, /Sem dados antes de 30\/11 \(a clínica começou a ser lida nessa data\)/);
  // clínica que só começou DEPOIS do período: não há dado nunca, não é «ainda não chegou»
  const tarde = comTotais([unF('novo', 'USD', '2026-12-05', '2026-12-05', 0, { custo: null, volume: null })], [{ moeda: 'USD', unidades: 0, volume: null, custo: null, completo: false }], '2026-12-05');
  const r = await rodarPagina('gestao', (u) => ({ status: 200, corpo: u.includes('custos') ? tarde : { dados: { unidades: [] } } }));
  assert.match(r.ids.conteudo!.texto(), /só começou a ser lida em 5\/12|só começou a ser lida em 05\/12/);
  assert.ok(!/ainda não chegou da Meta ainda/.test(r.ids.conteudo!.texto()));
});

test('reprova #555 caso C: «nenhuma linha de modelo» não vira «Desligado na Meta» na aba Fontes (a API não sabe), e a aba Modelos concorda com ela', async () => {
  const fontes = { conta: 7, dados: { unidades: [{ unidade: 'u1', nome: 'Clínica u1', fontes: [
    { fonte: 'whatsapp_modelos', estado: 'parcial', modo: 'sincronizado', naApi: true, atualizadoEm: null, codigo: 'modelos_sem_dado', motivo: 'nenhum dado de modelo sincronizado (insights de modelo desligados na Meta, ou nenhum envio)' },
    { fonte: 'whatsapp_custo', estado: 'parcial', modo: 'sincronizado', naApi: true, atualizadoEm: null, codigo: 'parada', motivo: 'qualquer texto novo que a API resolva escrever' },
  ] }] } };
  const modelos = { conta: 7, periodo: periodoFalso, dados: { unidades: [{ unidade: 'u1', nome: 'Clínica u1', insights: { estado: 'sem_dados', motivo: 'x' }, modelos: [], totais: null }], totais: null } };
  const r = await rodarPagina('gestao', (u) => ({ status: 200, corpo: u.includes('modelos') ? modelos : u.includes('fontes') ? fontes : custosFalsos }));
  r.ids.abas!.achar((n) => n.textContent === 'Situação das fontes')[0]!.onclick!();
  await r.esperar();
  const f = r.ids.conteudo!.texto();
  assert.ok(!/Desligado na Meta/.test(f), 'a aba Fontes não afirma «desligado»: ' + f);
  assert.ok(!/peça à Doutor Digital/.test(f), 'nem manda pedir para ligar');
  assert.match(f, /Esperando a Meta/);
  assert.match(f, /a aba «Modelos de mensagem» confere/);
  assert.match(f, /Atrasado/, 'o código decide: o texto novo do motivo não muda nada');
  r.ids.abas!.achar((n) => n.textContent === 'Modelos de mensagem')[0]!.onclick!();
  await r.esperar();
  const m = r.ids.conteudo!.texto();
  assert.match(m, /Sem envio/);
  assert.ok(!/Desligado na Meta/.test(m));
});

test('resposta 200 que NÃO é JSON: erro amigável, nada vai para o cache, e «Atualizar» se recupera', async () => {
  let quebrado = true;
  const { ids, chamadas, sessionStorage, esperar } = await rodarPagina('gestao', (u) => (quebrado && u.includes('custos') ? { status: 200, corpo: '<html>manutenção' } : servidor(u)));
  assert.match(ids.conteudo!.texto(), /respondeu de um jeito que a tela não entendeu/);
  assert.ok(!/Total em/.test(ids.conteudo!.texto()), 'nada de dado montado em cima do lixo');
  assert.ok(![...Array(sessionStorage.length).keys()].some((i) => (sessionStorage.key(i) ?? '').includes('custos')), 'o lixo não foi guardado');
  quebrado = false;
  const antes = chamadas.length;
  ids.btAtualizar!.clicar();
  await esperar();
  assert.ok(chamadas.length > antes, 'tentou de novo (não ficou preso no cache)');
  assert.match(ids.conteudo!.texto(), /Total em real \(BRL\)/);
});

test('sessão vencida: aceita a sessão NOVA sem recarregar a tela, e ignora a mesma sessão vencida (sem chamar a API à toa)', async () => {
  // o token já nasce vencido
  const vencido = { token: 'velho' };
  const t = await rodarPagina('gestao', (u) => ({ status: vencido.token === 'velho' ? 403 : 200, corpo: vencido.token === 'velho' ? { error: 'x', sessao: 'invalida' } : servidor(u).corpo }), { sessao: vencido });
  assert.equal(t.ids.corpo!.hidden, true);
  assert.match(t.ids.avisos!.texto(), /Entre no CRM de novo/);
  const gastas = t.chamadas.length;
  t.enviarSessao(); // o menu devolve a MESMA sessão vencida
  await t.esperar();
  assert.equal(t.chamadas.length, gastas, 'a mesma sessão vencida é ignorada: nenhuma chamada nova');
  vencido.token = 'novo'; // a pessoa entrou de novo no CRM
  t.enviarSessao();
  await t.esperar();
  assert.equal(t.ids.corpo!.hidden, false, 'a tela volta sozinha');
  assert.equal(t.ids.avisos!.texto().trim(), '', 'o aviso de sessão some');
  assert.ok(t.chamadas.slice(gastas).every((c) => c.cab['X-CW-Token'] === 'novo'), 'as chamadas novas levam a sessão nova');
  assert.match(t.ids.conteudo!.texto(), /Total em real \(BRL\)/);
});

test('reabrir a tela: pinta o que ficou guardado na hora, MAS consulta a API de novo (o guardado nunca vale como resposta; perdeu o acesso = a tela some)', async () => {
  const chave = (caminho: string) => `metricas:7:gestao@dd.com:${caminho}`;
  const guardado = (corpo: unknown) => JSON.stringify({ t: Date.now(), d: corpo });
  const velhoNome = JSON.parse(JSON.stringify(custosFalsos));
  velhoNome.dados.unidades[0].nome = 'Clínica Guardada';
  const guard = { [chave('/api/v1/whatsapp/custos?periodo=7d&comparar=anterior&granularidade=dia')]: guardado(velhoNome), [chave('/api/v1/fontes')]: guardado(fontesFalsas) };
  // 1) a API segura a resposta: nesse intervalo a tela já mostra o guardado
  let soltar!: () => void;
  const segura = new Promise<void>((res) => { soltar = res; });
  const r = await rodarPagina('gestao', servidor, { guardado: guard, segura });
  assert.match(r.ids.conteudo!.texto(), /Clínica Guardada/, 'pintou o guardado enquanto busca');
  assert.equal(r.chamadas.length, 2, 'e já foi conferir na API');
  soltar();
  await r.esperar();
  assert.ok(!/Clínica Guardada/.test(r.ids.conteudo!.texto()), 'a resposta nova substituiu o guardado');
  assert.match(r.ids.conteudo!.texto(), /Clínica A/);
  // 2) o acesso foi tirado: o guardado não segura ninguém
  const sem = await rodarPagina('gestao', () => ({ status: 403, corpo: { error: 'x', semPermissao: true } }), { guardado: guard });
  assert.equal(sem.ids.corpo!.hidden, true);
  assert.match(sem.ids.avisos!.texto(), /só para a gestão da clínica/);
  assert.ok(!/Clínica/.test(sem.ids.conteudo!.texto()), 'nem sobrou dado guardado na tela');
  assert.equal(sem.sessionStorage.length, 0, 'e o guardado foi apagado');
});

test('modelos: colunas com «% das enviadas» e «% das entregues» explícitos; o mesmo modelo em 2 idiomas é separado pelo idioma', async () => {
  const modelos = { conta: 7, periodo: periodoFalso, dados: { unidades: [{ unidade: 'a', nome: 'Clínica A', insights: { estado: 'ok', motivo: null },
    totais: { enviadas: 200, entregues: 180, lidas: 90, cliques: 3, taxaEntrega: 90, taxaLeitura: 50, taxaClique: 1.67 },
    modelos: [
      { nome: 'lembrete', idioma: 'pt_BR', enviadas: 120, entregues: 110, lidas: 66, cliques: 1, taxaEntrega: 91.67, taxaLeitura: 60, taxaClique: 0.91 },
      { nome: 'lembrete', idioma: 'en_US', enviadas: 80, entregues: 70, lidas: 24, cliques: 2, taxaEntrega: 87.5, taxaLeitura: 34.29, taxaClique: 2.86 },
      { nome: 'confirma', idioma: 'pt_BR', enviadas: 5, entregues: 5, lidas: 5, cliques: 0, taxaEntrega: 100, taxaLeitura: 100, taxaClique: 0 },
    ] }], totais: null } };
  const r = await rodarPagina('gestao', (u) => (u.includes('modelos') ? { status: 200, corpo: modelos } : servidor(u)));
  r.ids.abas!.achar((n) => n.textContent === 'Modelos de mensagem')[0]!.onclick!();
  await r.esperar();
  const t = r.ids.conteudo!.texto().replace(/\s+/g, ' ');
  assert.match(t, /Entregues \(% das enviadas\) 180 \(90,0%\)/);
  assert.match(t, /Lidas \(% das entregues\) 90 \(50,0%\)/);
  assert.match(t, /lembrete · português \(Brasil\)/);
  assert.match(t, /lembrete · inglês \(EUA\)/);
  assert.ok(!/confirma ·/.test(t), 'modelo em um idioma só não ganha etiqueta');
  assert.match(t, /Lidas 60,0% das entregues/);
});
