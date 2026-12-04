/**
 * Faixa da conversa no CRM (rotas `GET/POST /api/public/assistente/pausa`): o GET diz se a Sofia responderia este paciente AGORA (`calada`), lendo a
 * conversa UMA vez; o POST recusa `pausar` com 409 quando a Sofia está desligada (`reativar` segue livre); e, se a escrita foi feita mas a releitura
 * falhou, a resposta diz `feito: true` (a tela escreve «pode ter pausado», não «não consegui»).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

// o Chatwoot falso: um login que vale, as caixas dela e a conversa que cada teste monta
const cw = {
  conversa: {} as Record<string, unknown>,
  leiturasDaConversa: 0,
  mensagens: [] as unknown[],
  leiturasDeMensagens: 0,
  falharMensagens: false,
  escritas: [] as string[],
  falharLeituraDepoisDeEscrever: false,
};
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  if (u.endsWith('/api/v1/profile')) {
    return headers['access-token'] === 'bom' ? new Response(JSON.stringify({ id: 7, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 1, role: 'agent' }] }), { status: 200 }) : new Response('{}', { status: 401 });
  }
  if (/\/inboxes(\?|$)/.test(u)) return new Response(JSON.stringify({ payload: [{ id: 2 }] }), { status: 200 });
  const conv = u.match(/\/conversations\/(\d+)(\/[a-z_]+)?(\?|$)/);
  if (conv) {
    const sub = conv[2] ?? '';
    if (init?.method === 'POST') {
      cw.escritas.push(`${sub || '/'}`);
      if (sub === '/labels') cw.conversa.labels = JSON.parse(String(init.body)).labels;
      return new Response(JSON.stringify({ id: 1 }), { status: 200 });
    }
    if (sub === '/messages') {
      cw.leiturasDeMensagens++;
      return cw.falharMensagens ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ payload: cw.mensagens }), { status: 200 });
    }
    if (!sub) {
      cw.leiturasDaConversa++;
      if (cw.falharLeituraDepoisDeEscrever && cw.escritas.length > 0) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify(cw.conversa), { status: 200 });
    }
  }
  return new Response(JSON.stringify({ payload: [] }), { status: 200 });
}) as typeof fetch;

const { assistentePausaEstadoHandler, assistentePausaAcaoHandler } = await import('./assistente.controller.js');
const { prisma } = await import('../lib/prisma.js');
const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('../lib/automacoes-estado.js');

const unitOriginal = (prisma as any).unit.findUnique;
const eventoOriginal = (prisma as any).sofiaEvento.findFirst;
let decisao: { nome: string | null; detalhe: string | null; criadoEm: Date } | null = null;
let falharDecisao = false;
let consultasDeDecisao = 0;
const SLUG = 'doutor-hernia-parauapebas';
const LOGIN = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };
const unidade = (o: Record<string, unknown> = {}) => ({ slug: SLUG, businessHoursEnabled: false, businessHoursTimezone: 'America/Sao_Paulo', businessHoursDays: [], businessHoursStart: 9, businessHoursEnd: 18, businessHoursByDay: null, businessHoursExpediente: null, iaTodosAte: null, pausaDesde: null, pausaAte: null, ...o });

function conversa(o: { labels?: string[]; attrs?: Record<string, unknown>; telefone?: string | null; grupo?: boolean } = {}) {
  return {
    id: 31,
    inbox_id: 2,
    status: 'open',
    labels: o.labels ?? [],
    custom_attributes: o.attrs ?? {},
    additional_attributes: o.grupo ? { type: 'group' } : {},
    meta: { sender: { name: 'Maria', phone_number: o.telefone === undefined ? '+5594999990000' : o.telefone }, assignee: { id: 7 } },
  };
}
function resp() {
  const r = { codigo: 200, corpo: undefined as any, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, type() { return r; }, set() { return r; }, send(c: unknown) { r.corpo = c; return r; } };
  return r;
}
const req = (o: { body?: unknown; query?: Record<string, string> }) =>
  ({ body: o.body ?? {}, query: o.query ?? {}, params: {}, ip: '1.1.1.1', get: (n: string) => (LOGIN as Record<string, string>)[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;

function preparar(c: Record<string, unknown>, u: Record<string, unknown> | null = unidade(), sofia: 'ligado' | 'desligado' = 'ligado') {
  cw.conversa = c;
  cw.leiturasDaConversa = 0;
  cw.escritas = [];
  cw.falharLeituraDepoisDeEscrever = false;
  (prisma as any).unit.findUnique = async () => u;
  cw.mensagens = [];
  cw.leiturasDeMensagens = 0;
  cw.falharMensagens = false;
  decisao = null;
  falharDecisao = false;
  consultasDeDecisao = 0;
  (prisma as any).sofiaEvento.findFirst = async () => {
    consultasDeDecisao++;
    if (falharDecisao) throw new Error('banco fora');
    return decisao;
  };
  _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-ia', estado: sofia }]);
}
const terminar = () => {
  (prisma as any).unit.findUnique = unitOriginal;
  (prisma as any).sofiaEvento.findFirst = eventoOriginal;
  _esquecerOBancoParaTeste();
};

test('GET: a conversa é lida UMA vez e a Sofia responde (calada: null) numa conversa comum', async () => {
  preparar(conversa());
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.sofia, true);
    assert.equal(r.corpo.pausada, false);
    assert.equal(r.corpo.calada, null);
    assert.equal(cw.leiturasDaConversa, 1, 'uma leitura da conversa por consulta (antes eram duas)');
  } finally {
    terminar();
  }
});

for (const [nome, c, u, motivo] of [
  ['paciente em tratamento', conversa({ attrs: { funil: 'Tratamento' } }), unidade(), 'em-tratamento'],
  ['conversa passada para a equipe', conversa({ labels: ['esperando-humano'] }), unidade(), 'esperando-humano'],
  ['grupo', conversa({ grupo: true }), unidade(), 'grupo'],
  ['contato interno', conversa({ labels: ['interno'] }), unidade(), 'interno'],
  ['clínica pausada', conversa(), unidade({ pausaAte: new Date('2099-01-01T21:00:00.000Z') }), 'pausa-da-clinica'],
  ['sem telefone', conversa({ telefone: null }), unidade(), 'sem-telefone'],
  ['clínica sem cadastro', conversa(), null, 'sem-unidade'],
] as const) {
  test(`GET: ${nome} → calada.motivo = ${motivo}`, async () => {
    preparar(c as Record<string, unknown>, u as Record<string, unknown> | null);
    try {
      const r = resp();
      await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
      assert.equal(r.codigo, 200);
      assert.equal(r.corpo.calada?.motivo, motivo);
      if (motivo === 'pausa-da-clinica') assert.equal(r.corpo.calada.ate, '2099-01-01T21:00:00.000Z');
    } finally {
      terminar();
    }
  });
}

test('GET: conversa pausada à mão (ia-pausada) NÃO é «calada»: a faixa laranja cuida; com tratamento junto, o motivo que sobra aparece', async () => {
  preparar(conversa({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'Maria', ia_pausada_em: '2026-12-04T17:32:00.000Z' } }));
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, true);
    assert.equal(r.corpo.por, 'Maria');
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
  preparar(conversa({ labels: ['ia-pausada'], attrs: { funil: 'Tratamento' } }));
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, true);
    assert.equal(r.corpo.calada?.motivo, 'em-tratamento');
  } finally {
    terminar();
  }
});

test('POST pausar com a Sofia DESLIGADA na clínica: 409 e NADA é gravado (nem etiqueta, nem atribuição)', async () => {
  preparar(conversa(), unidade(), 'desligado');
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(r));
    assert.equal(r.codigo, 409);
    assert.equal(r.corpo.sofia, false);
    assert.deepEqual(cw.escritas, []);
  } finally {
    terminar();
  }
});

test('POST reativar com a Sofia desligada continua livre (tirar uma pausa antiga nunca faz mal)', async () => {
  preparar(conversa({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'Maria' } }), unidade(), 'desligado');
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'reativar' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.feito, 'reativou');
    assert.equal(r.corpo.pausada, false);
    assert.ok(cw.escritas.includes('/labels'));
  } finally {
    terminar();
  }
});

test('POST pausar com a Sofia ligada: grava e devolve o estado', async () => {
  preparar(conversa());
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.feito, 'pausou');
    assert.equal(r.corpo.pausada, true);
  } finally {
    terminar();
  }
});

test('POST: a escrita foi feita mas a releitura falhou → 502 com feito: true (a tela diz «pode ter pausado», não «não consegui»)', async () => {
  preparar(conversa());
  cw.falharLeituraDepoisDeEscrever = true;
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(r));
    assert.equal(r.codigo, 502);
    assert.equal(r.corpo.feito, true);
    assert.ok(cw.escritas.includes('/labels'), 'a etiqueta foi gravada');
  } finally {
    terminar();
  }
});

test('POST: falha ANTES de gravar nada → 502 sem `feito` (aí sim «não consegui»)', async () => {
  preparar(conversa());
  const antes = globalThis.fetch;
  globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (init?.method === 'POST' && /\/labels/.test(String(url))) return new Response('{}', { status: 500 });
    return antes(url, init);
  }) as typeof fetch;
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(r));
    assert.equal(r.codigo, 502);
    assert.equal(r.corpo.feito, undefined);
  } finally {
    globalThis.fetch = antes;
    terminar();
  }
});

test('POST: a etiqueta entrou e a atribuição falhou (pela metade) → 502 com feito: true («pode ter pausado»)', async () => {
  preparar({ ...conversa(), meta: { sender: { name: 'Maria', phone_number: '+5594999990000' }, assignee: { id: 9 } } }); // de outra atendente: pausar reatribui a quem clicou
  const antes = globalThis.fetch;
  globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (init?.method === 'POST' && /\/assignments/.test(String(url))) return new Response('{}', { status: 500 });
    return antes(url, init);
  }) as typeof fetch;
  try {
    const r = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(r));
    assert.equal(r.codigo, 502);
    assert.equal(r.corpo.feito, true);
    assert.ok(cw.escritas.includes('/labels'));
  } finally {
    globalThis.fetch = antes;
    terminar();
  }
});

// ── a última decisão gravada (o que só o Kommo e a franquia sabem) ─────────────────────────────────────────────────────────────────────
const AGORA_S = Math.floor(Date.now() / 1000);
const decidiuHa = (min: number) => new Date(Date.now() - min * 60_000);
const fala = (tipo: number, minAtras: number, privada = false) => ({ id: Math.round(Math.random() * 1e9), message_type: tipo, private: privada, created_at: AGORA_S - minAtras * 60 });

for (const [nome, d, motivo] of [
  ['cartão ativo no Kommo', { nome: 'cartao-no-kommo', detalhe: 'lead 10950822 no Kommo' }, 'kommo'],
  ['Kommo fora do ar na hora de conferir', { nome: 'kommo-indisponivel', detalhe: null }, 'kommo-indisponivel'],
  ['teto de respostas do dia', { nome: 'teto', detalhe: null }, 'teto'],
  ['paciente da franquia com tratamento ativo', { nome: 'calada', detalhe: 'paciente da franquia (idClient 1) com tratamento ativo' }, 'franquia'],
] as const) {
  test(`GET: última decisão = ${nome} e o paciente não escreveu depois → calada.motivo = ${motivo}`, async () => {
    preparar(conversa());
    decisao = { ...d, criadoEm: decidiuHa(60) };
    cw.mensagens = [fala(0, 120), fala(1, 59)]; // o paciente falou ANTES da decisão
    try {
      const r = resp();
      await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
      assert.equal(r.codigo, 200);
      assert.equal(r.corpo.calada?.motivo, motivo);
      assert.equal(typeof r.corpo.calada.desde, 'string');
      assert.equal(cw.leiturasDeMensagens, 1, 'uma chamada ao Chatwoot, só porque havia o que conferir');
    } finally {
      terminar();
    }
  });
}

test('GET: decisão ANTIGA, anterior à última mensagem do paciente, não conta (a Sofia decide de novo com a mensagem nova) → verde', async () => {
  preparar(conversa());
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(600) };
  cw.mensagens = [fala(0, 700), fala(1, 650), fala(0, 5)]; // o paciente voltou a escrever há 5 min
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
});

test('GET: mensagem privada ou da equipe depois da decisão NÃO desfaz a decisão (só fala do paciente conta)', async () => {
  preparar(conversa());
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) };
  cw.mensagens = [fala(0, 120), fala(1, 30), fala(0, 20, true), fala(2, 10)];
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

for (const [nome, d] of [
  ['a equipe respondeu (passageiro)', { nome: 'equipe-respondeu', detalhe: null }],
  ['a conversa mudou enquanto ela pensava', { nome: 'mudou', detalhe: null }],
  ['falhou', { nome: 'falhou', detalhe: null }],
  ['calada por motivo que a faixa já calcula ao vivo (esta decisão é velha)', { nome: 'calada', detalhe: 'em-tratamento' }],
  ['calada por pausa da conversa (idem)', { nome: 'calada', detalhe: 'ia-pausada' }],
] as const) {
  test(`GET: última decisão = ${nome} → não vira cinza (e nem vai ao Chatwoot ver mensagens)`, async () => {
    preparar(conversa());
    decisao = { ...d, criadoEm: decidiuHa(60) };
    try {
      const r = resp();
      await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
      assert.equal(r.corpo.calada, null);
      assert.equal(cw.leiturasDeMensagens, 0);
    } finally {
      terminar();
    }
  });
}

test('GET: sem decisão gravada → verde, sem chamada a mensagens', async () => {
  preparar(conversa());
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null);
    assert.equal(cw.leiturasDeMensagens, 0);
  } finally {
    terminar();
  }
});

test('GET: as regras vivas ganham da decisão gravada (em tratamento + decisão do Kommo → «em tratamento»)', async () => {
  preparar(conversa({ attrs: { funil: 'Tratamento' } }));
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) };
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'em-tratamento');
    assert.equal(cw.leiturasDeMensagens, 0);
  } finally {
    terminar();
  }
});

test('GET: o Chatwoot não deu as mensagens → vale a última decisão; o banco falhou → sem motivo, e a faixa não cai (200)', async () => {
  preparar(conversa());
  decisao = { nome: 'kommo-indisponivel', detalhe: null, criadoEm: decidiuHa(60) };
  cw.falharMensagens = true;
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.calada?.motivo, 'kommo-indisponivel');
  } finally {
    terminar();
  }
  preparar(conversa());
  falharDecisao = true;
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
});

test('GET: decisão do Kommo + pausada à mão → vem os dois (cinza com «Devolver»)', async () => {
  preparar(conversa({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'Maria' } }));
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) };
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, true);
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

test('GET: 20 mensagens mais novas que a decisão e nenhuma é do paciente → não dá para saber se ele escreveu antes: NÃO fica cinza (nem verde falso por decisão velha)', async () => {
  preparar(conversa());
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(600) };
  cw.mensagens = Array.from({ length: 20 }, (_, i) => fala(1, 500 - i * 10)); // só Sofia/equipe/régua desde a decisão
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
});

test('GET: conversa curta (menos de 20 mensagens, a página é a conversa inteira) sem fala nova do paciente → a decisão vale', async () => {
  preparar(conversa());
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) };
  cw.mensagens = [fala(1, 30), fala(1, 20)]; // o paciente só falou antes (fora da página? não: a página tem 2 < 20, é tudo)
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

test('GET: com a Sofia DESLIGADA na clínica não consulta a última decisão (a faixa nem aparece)', async () => {
  preparar(conversa(), unidade(), 'desligado');
  decisao = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) };
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.sofia, false);
    assert.equal(r.corpo.calada, null);
    assert.equal(consultasDeDecisao, 0);
  } finally {
    terminar();
  }
});
