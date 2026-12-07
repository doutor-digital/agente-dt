/**
 * A aba «Anúncios» da tela «Métricas» RODANDO (DOM de mentira): os números grandes com a moeda, o «—» no que não existe, a escolha da conta de anúncios
 * (lista que o servidor mandou → POST só com {unidade, conta}) e que a tela nunca mostra token.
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

const { paginaDasMetricas } = await import('../lib/metricas-pagina.js');
const CW = 'https://atendimento.exemplo.test';

function scriptDaPagina(): string {
  const partes = [...paginaDasMetricas(CW).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  return partes[partes.length - 1]!;
}

class No {
  filhos: No[] = [];
  className = '';
  textContent = '';
  hidden = false;
  disabled = false;
  title = '';
  src = '';
  style: Record<string, string> = {};
  type = '';
  onclick: (() => void) | null = null;
  attrs: Record<string, string> = {};
  ouvintes: Record<string, Array<() => void>> = {};
  constructor(public tag: string, public id = '') {}
  appendChild(f: No) { this.filhos.push(f); return f; }
  removeChild(f: No) { this.filhos = this.filhos.filter((x) => x !== f); }
  replaceChild(novo: No, velho: No) { this.filhos = this.filhos.map((x) => (x === velho ? novo : x)); }
  get firstChild() { return this.filhos[0] ?? null; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(ev: string, fn: () => void) { (this.ouvintes[ev] ??= []).push(fn); }
  clicar() { if (this.onclick) this.onclick(); for (const f of this.ouvintes.click ?? []) f(); }
  texto(): string { return [this.textContent, ...this.filhos.map((f) => f.texto())].join(' ').replace(/\s+/g, ' '); }
  achar(pred: (n: No) => boolean): No[] { return [...(pred(this) ? [this] : []), ...this.filhos.flatMap((f) => f.achar(pred))]; }
}

type Resposta = { status: number; corpo: unknown };
async function rodar(respostas: (url: string, metodo: string, corpo: unknown) => Resposta) {
  const ids: Record<string, No> = {};
  for (const id of ['avisos', 'corpo', 'abas', 'btAtualizar', 'filtro', 'conteudo', 'periodoBox', 'periodoTitulo', 'periodoSub']) ids[id] = new No('div', id);
  ids.corpo!.hidden = true;
  const chamadas: Array<{ url: string; cab: Record<string, string>; metodo: string; corpo: unknown }> = [];
  const mensagens: Array<(ev: unknown) => void> = [];
  const pai: any = { postMessage: (d: any) => { if (d && d.event === 'funil:pede-sessao') setTimeout(() => mensagens.forEach((f) => f({ origin: CW, source: pai, data: { event: 'funil-sessao', sessao: { token: 'gestao', client: 'c', uid: 'g@dd.com' } } })), 0); } };
  const memoria = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  const janela: any = { parent: pai, addEventListener: (ev: string, f: (e: unknown) => void) => { if (ev === 'message') mensagens.push(f); }, setTimeout, clearTimeout };
  const contexto = {
    window: janela, location: { search: '?menu=1&conta=7', ancestorOrigins: [CW] }, URLSearchParams, URL, AbortController, Intl, Date, Math, JSON, Promise, Error, String, isFinite, isNaN, setTimeout, clearTimeout, console,
    localStorage: memoria(), sessionStorage: memoria(),
    document: { referrer: CW, getElementById: (id: string) => ids[id], createElement: (t: string) => new No(t), createElementNS: (_n: string, t: string) => new No(t) },
    fetch: async (url: string, o: any) => {
      const corpo = o.body ? JSON.parse(o.body) : null;
      chamadas.push({ url, cab: o.headers, metodo: o.method, corpo });
      const r = respostas(url, o.method, corpo);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(JSON.stringify(r.corpo)) };
    },
  };
  const vm = await import('node:vm');
  vm.runInNewContext(scriptDaPagina(), contexto);
  const esperar = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)); };
  await esperar();
  const abrirAnuncios = async () => { ids.abas!.achar((n) => n.textContent === 'Anúncios')[0]!.onclick!(); await esperar(); };
  return { ids, chamadas, esperar, abrirAnuncios };
}

const periodo = { de: '2026-11-01', ate: '2026-11-30', fuso: 'conta_de_anuncios', granularidade: 'total' };
const din = (valor: number, moeda = 'BRL') => ({ valor, moeda });
const metricas = {
  investido: din(6417.09), impressoes: 560622, alcance: 121668, frequencia: 4.61, cliques: 5352, cliquesNoLink: 1750, ctr: 0.95, ctrNoLink: 0.31, cpc: din(1.2), cpm: din(11.45),
  conversasIniciadas: 424, leadsMeta: 39, custoPorConversa: din(15.13), custoPorLead: din(164.54),
};
const unidadeOk = (extra: Record<string, unknown> = {}) => ({
  unidade: 'doutor-hernia-parauapebas', nome: 'Parauapebas', fonte: { fonte: 'meta_ads', estado: 'ok', codigo: null }, moeda: 'BRL', motivo: null, metricas,
  contaDeAnuncio: { estado: 'ok', origem: 'tabela', nome: 'Conta da clínica', moeda: 'BRL', situacao: 'ativa', escolhidoPor: 'Suzanne', escolhidoEm: '2026-12-02T15:00:00.000Z' },
  comparacao: { periodo: { de: '2026-10-01', ate: '2026-10-31' }, anterior: { ...metricas, investido: din(5000), conversasIniciadas: 300 }, variacao: { investido: 28.34, impressoes: 10, cliques: 5, conversasIniciadas: 41.33, custoPorConversa: -9.2 } },
  ...extra,
});
const env = (dados: unknown) => ({ conta: 7, unidades: [], periodo, dados, fontes: [], avisos: [], pagina: { proximo: null, limite: 50 } });
const serie = Array.from({ length: 5 }, (_, i) => ({ data: `2026-11-0${i + 1}`, investido: din(100 + i * 10), impressoes: 1000, alcance: 300, cliques: 20, conversasIniciadas: 3, leadsMeta: 0, custoPorConversa: din(33) }));

function respostasComConta(url: string): Resposta {
  if (url.includes('/anuncios/resumo')) return { status: 200, corpo: env({ unidades: [unidadeOk()], totaisPorMoeda: [], definicoes: [{ campo: 'investido', texto: 'O que a Meta cobrou.' }, { campo: 'alcance', texto: 'Não se soma.' }] }) };
  if (url.includes('/anuncios/serie')) return { status: 200, corpo: env({ unidades: [{ unidade: 'doutor-hernia-parauapebas', serie, moeda: 'BRL' }] }) };
  if (url.includes('/anuncios/campanhas')) return { status: 200, corpo: env({ unidades: [{ unidade: 'doutor-hernia-parauapebas', total: 5, motivo: null, campanhas: [{ id: '11111', nome: 'Hérnia — conversas', ...metricas, parteDoGasto: 62.5 }, { id: '22222', nome: 'Coluna', ...metricas, alcance: null, parteDoGasto: 37.5 }] }] }) };
  if (url.includes('/anuncios/anuncios')) return { status: 200, corpo: env({ unidades: [{ unidade: 'doutor-hernia-parauapebas', total: 83, motivo: null, anuncios: [{ id: '55555', nome: 'Vídeo hérnia 1', campanhaNome: 'Hérnia — conversas', ...metricas, miniatura: { url: 'https://scontent.xx.fbcdn.net/a.jpg', expiraEm: '2099-01-01T00:00:00.000Z' } }, { id: '66666', nome: 'Imagem vencida', campanhaNome: 'Coluna', ...metricas, miniatura: { url: 'https://scontent.xx.fbcdn.net/b.jpg', expiraEm: '2020-01-01T00:00:00.000Z' } }] }] }) };
  return { status: 200, corpo: env({ unidades: [] }) };
}

test('a aba «Anúncios»: números grandes com a moeda, variação com a cor certa, campanhas, anúncios com miniatura (vencida vira ícone), definições e nada de token', async () => {
  const { ids, chamadas, abrirAnuncios } = await rodar((u) => respostasComConta(u));
  await abrirAnuncios();
  const ant = chamadas.filter((c) => c.url.includes('/api/v1/anuncios/'));
  assert.deepEqual(ant.map((c) => c.url.split('?')[0]!.replace(/.*\/anuncios\//, '')).sort(), ['anuncios', 'campanhas', 'resumo', 'serie'], 'quatro leituras, nenhuma escrita');
  assert.ok(ant.every((c) => c.metodo === 'GET' && c.cab['X-CW-Token'] === 'gestao'), 'login do Chatwoot em toda chamada');
  assert.match(ant.find((c) => c.url.includes('/resumo'))!.url, /comparar=anterior/);
  const t = ids.conteudo!.texto();
  assert.match(t, /R\$ 6\.417,09/);
  assert.match(t, /Investido/);
  assert.match(t, /Pessoas alcançadas 121\.668/);
  assert.match(t, /Conversas iniciadas 424/);
  assert.match(t, /Custo por contato R\$ 15,13/);
  assert.match(t, /Leads \(Meta\) 39/);
  assert.match(t, /CTR 0,95%/);
  assert.match(t, /Hérnia — conversas/);
  assert.match(t, /Vídeo hérnia 1/);
  assert.match(t, /Mostrando as 2 campanhas que mais investiram, de 5/);
  assert.match(t, /O que cada número quer dizer/);
  assert.match(t, /Não se soma\./);
  // alcance que a Meta não deu = traço, nunca zero
  assert.match(t, /Coluna.*R\$ 6\.417,09.*—/);
  // cor da variação: conversas subindo = verde («cai» na paleta, que é a cor boa); custo por contato caindo = verde; investido = neutro
  const deltas = ids.conteudo!.achar((n) => /^delta /.test(n.className));
  const classeDe = (rot: RegExp) => deltas.find((d) => rot.test(d.texto()))!.className;
  assert.equal(classeDe(/subiu 41,3%/), 'delta cai', 'mais conversas é bom (verde)');
  assert.equal(classeDe(/subiu 28,3%/), 'delta sem', 'investir mais não é bom nem ruim (neutro)');
  assert.equal(classeDe(/caiu 9,2%/), 'delta cai','custo por contato caindo é bom (verde)');
  // miniatura: a que vale vira <img>; a vencida vira o ícone
  const imgs = ids.conteudo!.achar((n) => n.tag === 'img');
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0]!.src, 'https://scontent.xx.fbcdn.net/a.jpg');
  assert.ok(!/EAAG|token/i.test(t.replace(/Sem token/g, '')), 'a tela não mostra token');
});

test('SEM conta definida: a aba mostra «Escolher a conta de anúncio desta clínica» com a lista (nome, moeda, situação); escolher faz UM POST só com {unidade, conta} e recarrega', async () => {
  let escolhida = false;
  const resposta = (url: string, metodo: string, corpo: unknown): Resposta => {
    if (metodo === 'POST') {
      escolhida = true;
      return { status: 200, corpo: env({ unidade: 'doutor-hernia-parauapebas', atual: { estado: 'ok', origem: 'tabela' } }) };
    }
    if (url.includes('/anuncios/contas')) return { status: 200, corpo: env({ unidade: 'doutor-hernia-parauapebas', atual: { estado: 'escolher' }, opcoes: [
      { id: '1111111111', nome: 'Clínica A', moeda: 'BRL', situacao: 'ativa', ativa: true, escolhida: false },
      { id: '2222222222', nome: 'Clínica B', moeda: 'USD', situacao: 'com pagamento pendente', ativa: false, escolhida: false },
    ], motivo: null }) };
    if (escolhida) return respostasComConta(url);
    if (url.includes('/anuncios/resumo')) return { status: 200, corpo: env({ unidades: [unidadeOk({ metricas: null, comparacao: null, moeda: null, contaDeAnuncio: { estado: 'escolher', origem: null, nome: null, moeda: null, situacao: null }, fonte: { fonte: 'meta_ads', estado: 'conectar', codigo: 'escolher_conta' } })], totaisPorMoeda: [], definicoes: [] }) };
    return { status: 200, corpo: env({ unidades: [] }) };
  };
  const { ids, chamadas, abrirAnuncios, esperar } = await rodar(resposta);
  await abrirAnuncios();
  const t = ids.conteudo!.texto();
  assert.match(t, /Escolher a conta de anúncio desta clínica/);
  assert.match(t, /Falta escolher a conta/);
  assert.match(t, /Clínica A BRL · ativa/);
  assert.match(t, /Clínica B USD · com pagamento pendente/);
  assert.ok(!t.includes('1111111111') && !t.includes('2222222222'), 'o número da conta não é mostrado');
  assert.ok(chamadas.some((c) => c.url.includes('/anuncios/contas?unidade=doutor-hernia-parauapebas')), 'a lista vem do servidor (o que o token da clínica enxerga)');
  const botoes = ids.conteudo!.achar((n) => n.textContent === 'Usar esta conta');
  assert.equal(botoes.length, 2);
  botoes[0]!.clicar();
  await esperar();
  const posts = chamadas.filter((c) => c.metodo === 'POST');
  assert.equal(posts.length, 1);
  assert.match(posts[0]!.url, /\/api\/v1\/anuncios\/conta/);
  assert.deepEqual(posts[0]!.corpo, { unidade: 'doutor-hernia-parauapebas', conta: '1111111111' });
  assert.equal(posts[0]!.cab['Content-Type'], 'application/json');
  assert.equal(posts[0]!.cab['X-CW-Token'], 'gestao');
  // depois de escolher a tela recarrega e mostra os números
  assert.match(ids.conteudo!.texto(), /R\$ 6\.417,09/);
});

test('a escolha recusada pelo servidor (conta que o acesso da clínica não enxerga) aparece como aviso e os botões voltam; sem token = «falta ligar»', async () => {
  const resposta = (url: string, metodo: string): Resposta => {
    if (metodo === 'POST') return { status: 404, corpo: { error: 'esta conta de anúncios não está entre as que o acesso desta clínica enxerga' } };
    if (url.includes('/anuncios/contas')) return { status: 200, corpo: env({ unidade: 'u', opcoes: [{ id: '1111111111', nome: 'Clínica A', moeda: 'BRL', situacao: 'ativa', ativa: true, escolhida: false }], motivo: null }) };
    if (url.includes('/anuncios/resumo')) return { status: 200, corpo: env({ unidades: [unidadeOk({ metricas: null, comparacao: null, contaDeAnuncio: { estado: 'escolher' } })], totaisPorMoeda: [], definicoes: [] }) };
    return { status: 200, corpo: env({ unidades: [] }) };
  };
  const { ids, abrirAnuncios, esperar } = await rodar(resposta);
  await abrirAnuncios();
  const b = ids.conteudo!.achar((n) => n.textContent === 'Usar esta conta')[0]!;
  b.clicar();
  await esperar();
  assert.match(ids.conteudo!.texto(), /não está entre as que o acesso desta clínica enxerga/);
  assert.equal(b.disabled, false, 'dá para tentar de novo');
  const semToken = await rodar((url) => (url.includes('/anuncios/resumo') ? { status: 200, corpo: env({ unidades: [unidadeOk({ metricas: null, comparacao: null, contaDeAnuncio: { estado: 'sem_token' } })], totaisPorMoeda: [], definicoes: [] }) } : { status: 200, corpo: env({ unidades: [] }) }));
  await semToken.abrirAnuncios();
  assert.match(semToken.ids.conteudo!.texto(), /Falta ligar/);
  assert.match(semToken.ids.conteudo!.texto(), /Doutor Digital precisa conectar/);
  assert.equal(semToken.ids.conteudo!.achar((n) => n.textContent === 'Usar esta conta').length, 0, 'sem token não há o que escolher');
});

test('conta ok mas sem moeda: o selo diz «Moeda não informada», não «Com problema»', async () => {
  const semMoeda = (url: string): Resposta => (url.includes('/anuncios/resumo') ? { status: 200, corpo: env({ unidades: [unidadeOk({ moeda: null, contaDeAnuncio: { estado: 'ok', origem: 'tabela', nome: 'Conta X', moeda: null, situacao: 'ativa' } })], totaisPorMoeda: [], definicoes: [] }) } : { status: 200, corpo: env({ unidades: [] }) });
  const a = await rodar(semMoeda);
  await a.abrirAnuncios();
  assert.match(a.ids.conteudo!.texto(), /Moeda não informada/);
  assert.ok(!/Com problema/.test(a.ids.conteudo!.texto()));
});

test('conta com problema na Meta: a tela mostra o motivo e deixa trocar a conta; agente comum (403) não vê nada', async () => {
  const erro = (url: string): Resposta => (url.includes('/anuncios/resumo')
    ? { status: 200, corpo: env({ unidades: [unidadeOk({ metricas: null, comparacao: null, motivo: 'a Meta recusou o acesso desta clínica (token vencido ou sem permissão)', contaDeAnuncio: { estado: 'erro', origem: 'tabela', nome: 'Conta X', moeda: 'BRL', situacao: null } })], totaisPorMoeda: [], definicoes: [] }) }
    : { status: 200, corpo: env({ unidades: [] }) });
  const a = await rodar(erro);
  await a.abrirAnuncios();
  assert.match(a.ids.conteudo!.texto(), /a Meta recusou o acesso desta clínica/);
  assert.equal(a.ids.conteudo!.achar((n) => n.textContent === 'Trocar a conta').length, 1);
  const agente = await rodar((url) => (url.includes('/anuncios/') ? { status: 403, corpo: { error: 'x', semPermissao: true } } : { status: 200, corpo: env({ unidades: [] }) }));
  await agente.abrirAnuncios();
  assert.match(agente.ids.avisos!.texto(), /só para a gestão/);
  assert.equal(agente.ids.conteudo!.achar((n) => n.className === 'painel').length, 0);
});
