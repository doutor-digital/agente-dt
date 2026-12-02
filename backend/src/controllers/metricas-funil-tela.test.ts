/**
 * A aba «Do anúncio até a venda» da tela «Métricas» RODANDO (DOM de mentira): as cinco etapas com as taxas e o custo, a Meta ao lado, a tabela por campanha (só na coorte),
 * o modo «O que aconteceu no período» (sem tabela) e o que aparece sem a Meta ou sem permissão.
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
  constructor(public tag: string, public id = '') {}
  appendChild(f: No) { this.filhos.push(f); return f; }
  removeChild(f: No) { this.filhos = this.filhos.filter((x) => x !== f); }
  replaceChild(novo: No, velho: No) { this.filhos = this.filhos.map((x) => (x === velho ? novo : x)); }
  get firstChild() { return this.filhos[0] ?? null; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  texto(): string { return [this.textContent, ...this.filhos.map((f) => f.texto())].join(' ').replace(/\s+/g, ' '); }
  achar(pred: (n: No) => boolean): No[] { return [...(pred(this) ? [this] : []), ...this.filhos.flatMap((f) => f.achar(pred))]; }
}

type Resposta = { status: number; corpo: unknown };
async function rodar(respostas: (url: string) => Resposta) {
  const ids: Record<string, No> = {};
  for (const id of ['avisos', 'corpo', 'abas', 'btAtualizar', 'filtro', 'conteudo', 'periodoBox', 'periodoTitulo', 'periodoSub']) ids[id] = new No('div', id);
  ids.corpo!.hidden = true;
  const chamadas: Array<{ url: string; cab: Record<string, string>; metodo: string }> = [];
  const mensagens: Array<(ev: unknown) => void> = [];
  const pai: any = { postMessage: (d: any) => { if (d && d.event === 'funil:pede-sessao') setTimeout(() => mensagens.forEach((f) => f({ origin: CW, source: pai, data: { event: 'funil-sessao', sessao: { token: 'gestao', client: 'c', uid: 'g@dd.com' } } })), 0); } };
  const memoria = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  const janela: any = { parent: pai, addEventListener: (ev: string, f: (e: unknown) => void) => { if (ev === 'message') mensagens.push(f); }, setTimeout, clearTimeout };
  const contexto = {
    window: janela, location: { search: '?menu=1&conta=7', ancestorOrigins: [CW] }, URLSearchParams, URL, AbortController, Intl, Date, Math, JSON, Promise, Error, String, isFinite, isNaN, setTimeout, clearTimeout, console,
    localStorage: memoria(), sessionStorage: memoria(),
    document: { referrer: CW, getElementById: (id: string) => ids[id], createElement: (t: string) => new No(t), createElementNS: (_n: string, t: string) => new No(t) },
    fetch: async (url: string, o: any) => {
      chamadas.push({ url, cab: o.headers, metodo: o.method });
      const r = respostas(url);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(JSON.stringify(r.corpo)) };
    },
  };
  const vm = await import('node:vm');
  vm.runInNewContext(scriptDaPagina(), contexto);
  const esperar = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 5)); };
  await esperar();
  const abrir = async () => { ids.abas!.achar((n) => n.textContent === 'Do anúncio até a venda')[0]!.onclick!(); await esperar(); };
  return { ids, chamadas, esperar, abrir };
}

const din = (valor: number, moeda = 'BRL') => ({ valor, moeda });
const etapa = (nome: string, rotulo: string, quantidade: number | null, extra: Record<string, unknown> = {}) => ({ etapa: nome, rotulo, valor: null, quantidade, taxaDaAnterior: null, taxaDosContatos: null, custoPorUnidade: null, ...extra });
const etapas = [
  etapa('investimento', 'Investido nos anúncios (Meta)', null, { valor: din(600) }),
  etapa('contato', 'Contatos (conversas novas no CRM)', 4, { taxaDosContatos: 100, custoPorUnidade: din(150) }),
  etapa('agendamento', 'Agendamentos', 3, { taxaDaAnterior: 75, taxaDosContatos: 75, custoPorUnidade: din(200) }),
  etapa('comparecimento', 'Comparecimentos', 2, { taxaDaAnterior: 66.67, taxaDosContatos: 50, custoPorUnidade: din(300) }),
  etapa('venda', 'Vendas (tratamento fechado)', 1, { taxaDaAnterior: 50, taxaDosContatos: 25, custoPorUnidade: din(600) }),
];
const periodo = { de: '2026-11-12', ate: '2026-11-18', fuso: 'America/Belem', granularidade: 'total' };
const resposta = (dados: Record<string, unknown>, avisos: string[] = ['aviso-fixo-meta-crm']) => ({ conta: 7, unidades: [], periodo, dados, fontes: [], avisos, pagina: { proximo: null, limite: 200 } });
const dadosCoorte = {
  modo: 'coorte', por: 'campanha', moeda: 'BRL', registroDesde: null,
  funil: { etapas, meta: { conversasIniciadas: 10, leadsMeta: 1, cliques: 240, impressoes: 12000 }, faturado: din(2620), faturadoFonte: 'conversas', indicadores: { retorno: 4.4, cac: din(600), custoPorConsulta: din(200) } },
  campanhas: [
    { chave: 'camp:9001', nome: 'Campanha X', codigo: '…9001', investido: din(500), etapas: etapas.slice(1).map((e) => ({ ...e, quantidade: 1 })), meta: { conversasIniciadas: 10, leadsMeta: 0 }, faturado: din(0), cac: null },
    { chave: 'sem', nome: 'Sem campanha gravada', codigo: null, investido: null, etapas: etapas.slice(1), meta: null, faturado: din(2620), cac: null },
  ],
  campanhasOmitidas: 0,
  definicoes: [{ campo: 'contato', texto: 'Conversas NOVAS no CRM.' }],
};

test('a aba do funil: cinco etapas com taxa e custo, resultado em dinheiro, a Meta ao lado (sem chamar de contato), tabela por campanha e definições', async () => {
  const { ids, chamadas, abrir } = await rodar((u) => (u.includes('/api/v1/funil') ? { status: 200, corpo: resposta(dadosCoorte) } : { status: 200, corpo: resposta({ unidades: [] }) }));
  await abrir();
  const f = chamadas.filter((c) => c.url.includes('/api/v1/funil'));
  assert.equal(f.length, 1, 'uma leitura só');
  assert.match(f[0]!.url, /periodo=7d&modo=coorte&por=campanha/);
  assert.equal(f[0]!.metodo, 'GET');
  assert.equal(f[0]!.cab['X-CW-Token'], 'gestao');
  const t = ids.conteudo!.texto();
  assert.match(t, /Do anúncio até a venda/);
  assert.match(t, /Investido nos anúncios \(Meta\) R\$ 600,00/);
  assert.match(t, /Contatos \(conversas novas no CRM\) 4/);
  assert.match(t, /75,00% da etapa anterior/);
  assert.match(t, /R\$ 150,00 por contato/);
  assert.match(t, /R\$ 600,00 por venda \(CAC\)/);
  assert.match(t, /Faturado R\$ 2\.620,00 valor fechado nas conversas/);
  assert.match(t, /Retorno 4,4×/);
  assert.match(t, /Do lado da Meta \(não é o mesmo que contato do CRM\)/);
  assert.match(t, /Conversas iniciadas 10/);
  assert.match(t, /Campanha X/);
  assert.match(t, /Sem campanha gravada/);
  assert.match(t, /Conversas NOVAS no CRM\./, 'a definição escrita vem do servidor');
  assert.ok(!/EAAG|token/i.test(t));
});

test('modo «O que aconteceu no período»: pede o funil em evento (sem por=campanha), não desenha tabela e explica por quê', async () => {
  const evento = { ...dadosCoorte, modo: 'evento', por: 'total', campanhas: null, campanhasOmitidas: null };
  const { ids, chamadas, abrir, esperar } = await rodar((u) => (u.includes('/api/v1/funil') ? { status: 200, corpo: resposta(u.includes('modo=evento') ? evento : dadosCoorte) } : { status: 200, corpo: resposta({ unidades: [] }) }));
  await abrir();
  ids.filtro!.achar((n) => n.textContent === 'O que aconteceu no período')[0]!.onclick!();
  await esperar();
  const f = chamadas.filter((c) => c.url.includes('/api/v1/funil'));
  assert.equal(f.length, 2);
  assert.match(f[1]!.url, /modo=evento&por=total/);
  const t = ids.conteudo!.texto();
  assert.ok(!/Campanha X/.test(t), 'sem tabela por campanha no modo evento');
  assert.match(t, /não há tabela por campanha/);
});

test('o seletor «Como contar» fica na barra de filtros: se a leitura do modo evento falha, ele continua lá para voltar à coorte', async () => {
  const { ids, abrir, esperar } = await rodar((u) => (u.includes('/api/v1/funil') ? (u.includes('modo=evento') ? { status: 500, corpo: { error: 'x' } } : { status: 200, corpo: resposta(dadosCoorte) }) : { status: 200, corpo: resposta({ unidades: [] }) }));
  await abrir();
  ids.filtro!.achar((n) => n.textContent === 'O que aconteceu no período')[0]!.onclick!();
  await esperar();
  assert.match(ids.conteudo!.texto(), /Não consegui buscar os números agora|Sem resposta/);
  const volta = ids.filtro!.achar((n) => n.textContent === 'Quem chegou no período');
  assert.equal(volta.length, 1, 'o botão para voltar continua na tela');
  volta[0]!.onclick!();
  await esperar();
  assert.match(ids.conteudo!.texto(), /Campanha X/);
});

test('sem a Meta lida: investimento e custos viram «—» (nunca zero), com o aviso; as contagens do CRM ficam', async () => {
  const semMeta = {
    ...dadosCoorte, moeda: null, campanhas: null,
    funil: { ...dadosCoorte.funil, meta: null, faturado: null, indicadores: { retorno: null, cac: null, custoPorConsulta: null },
      etapas: etapas.map((e) => ({ ...e, valor: null, custoPorUnidade: null })) },
  };
  const { ids, abrir } = await rodar((u) => (u.includes('/api/v1/funil') ? { status: 200, corpo: resposta(semMeta) } : { status: 200, corpo: resposta({ unidades: [] }) }));
  await abrir();
  const t = ids.conteudo!.texto();
  assert.match(t, /Investido nos anúncios \(Meta\) —/);
  assert.match(t, /— por contato/);
  assert.match(t, /A Meta não está lida para esta clínica/);
  assert.match(t, /Contatos \(conversas novas no CRM\) 4/);
  assert.ok(!/R\$ 0,00/.test(t), 'nada de zero inventado');
  assert.ok(!/Do lado da Meta/.test(t));
});

test('agente comum (403): a aba some com o aviso, sem painel', async () => {
  const { ids, abrir } = await rodar((u) => (u.includes('/api/v1/funil') ? { status: 403, corpo: { error: 'x', semPermissao: true } } : { status: 200, corpo: resposta({ unidades: [] }) }));
  await abrir();
  assert.match(ids.avisos!.texto(), /só para a gestão/);
  assert.equal(ids.conteudo!.achar((n) => n.className === 'painel').length, 0);
});
