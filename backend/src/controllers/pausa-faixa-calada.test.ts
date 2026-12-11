/**
 * Faixa da conversa no CRM (rotas `GET/POST /api/public/assistente/pausa`): o GET diz se a Sofia responderia este paciente AGORA (`calada`), lendo a
 * conversa UMA vez (as decisões gravadas da Sofia vêm do banco do agente, nunca do Chatwoot nem do Kommo); o POST recusa `pausar` com 409 quando a Sofia está desligada (`reativar` segue livre); e, se a escrita foi feita mas a releitura
 * falhou, a resposta diz `feito: true` (a tela escreve «pode ter pausado», não «não consegui»).
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

// RELÓGIO FIXO (meio-dia em Brasília de HOJE): os cenários falam em «horas atrás» e em «hoje/amanhã». Com o relógio real, entre 00:00 e ~04:00 de Brasília «60 min atrás» /
// «4 h atrás» caem no DIA ANTERIOR e o teste quebrava (o main ficou vermelho e o deploy foi pulado na madrugada de 08/12/2026). Só o `Date` é congelado; timers seguem reais.
const HOJE_EM_BRASILIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
mock.timers.enable({ apis: ['Date'], now: new Date(`${HOJE_EM_BRASILIA}T15:00:00.000Z`) });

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
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('../lib/chatwoot-unidades.js');

const unitOriginal = (prisma as any).unit.findUnique;
const eventoOriginal = (prisma as any).sofiaEvento.findMany;
const mensagemOriginal = (prisma as any).sofiaMensagem.findFirst;
type Decisao = { nome: string | null; detalhe: string | null; criadoEm: Date };
let decisoes: Decisao[] = [];
let respondeuEm: Date | null = null; // a última resposta da Sofia na conversa (sofia_mensagem)
let falharDecisao = false;
let consultasDeDecisao = 0;
const SLUG = 'doutor-hernia-parauapebas';
const LOGIN = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };
const unidade = (o: Record<string, unknown> = {}) => ({ slug: SLUG, businessHoursEnabled: false, businessHoursTimezone: 'America/Sao_Paulo', businessHoursDays: [], businessHoursStart: 9, businessHoursEnd: 18, businessHoursByDay: null, businessHoursExpediente: null, iaTodosAte: null, pausaDesde: null, pausaAte: null, ...o });

function conversa(o: { labels?: string[]; attrs?: Record<string, unknown>; telefone?: string | null; grupo?: boolean; status?: string } = {}) {
  return {
    id: 31,
    inbox_id: 2,
    status: o.status ?? 'open',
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
  decisoes = [];
  respondeuEm = null;
  falharDecisao = false;
  consultasDeDecisao = 0;
  (prisma as any).sofiaEvento.findMany = async () => {
    consultasDeDecisao++;
    if (falharDecisao) throw new Error('banco fora');
    return decisoes;
  };
  (prisma as any).sofiaMensagem.findFirst = async () => (respondeuEm ? { criadoEm: respondeuEm } : null);
  _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-ia', estado: sofia }]);
}
const terminar = () => {
  (prisma as any).unit.findUnique = unitOriginal;
  (prisma as any).sofiaEvento.findMany = eventoOriginal;
  (prisma as any).sofiaMensagem.findFirst = mensagemOriginal;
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

test('GET: caixa marcada «Sofia só equipe» → calada.motivo = so-equipe (sem a marca a faixa diria «A Sofia está respondendo»); a caixa vizinha sem a marca segue com calada: null', async () => {
  try {
    // a conversa é da caixa 2 (inbox_id 2); a marca só vale nela
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: SEMENTE_PARAUAPEBAS.caixas.map((x) => (x.id === 2 ? { ...x, soEquipe: true } : x)) }]);
    preparar(conversa());
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.sofia, true);
    assert.equal(r.corpo.calada?.motivo, 'so-equipe');
    assert.equal(r.corpo.calada.desde, undefined, 'regra viva: não é decisão gravada (sem «Pausar a Sofia»)');
    assert.equal(consultasDeDecisao, 0, 'a marca decide sozinha: nem lê o banco de decisões');
    // sem a marca, a MESMA conversa volta ao normal
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
    preparar(conversa());
    const s = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(s));
    assert.equal(s.corpo.calada, null);
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
    terminar();
  }
});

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

// ── as decisões gravadas (o que só o Kommo e a franquia sabem) ─────────────────────────────────────────────────────────────────────
const AGORA_S = Math.floor(Date.now() / 1000);
const decidiuHa = (min: number) => new Date(Date.now() - min * 60_000);
const fala = (tipo: number, minAtras: number, privada = false) => ({ id: Math.round(Math.random() * 1e9), message_type: tipo, private: privada, created_at: AGORA_S - minAtras * 60 });

for (const [nome, d, motivo] of [
  ['cartão ativo no Kommo', { nome: 'cartao-no-kommo', detalhe: 'lead 10950822 no Kommo' }, 'kommo'],
  ['Kommo fora do ar na hora de conferir', { nome: 'kommo-indisponivel', detalhe: null }, 'kommo-indisponivel'],
  ['teto de respostas do dia', { nome: 'teto', detalhe: null }, 'teto'],
  ['paciente da franquia com tratamento ativo', { nome: 'calada', detalhe: 'paciente da franquia (idClient 1) com tratamento ativo' }, 'franquia'],
] as const) {
  test(`GET: decisão = ${nome}, sem resposta da Sofia depois → calada.motivo = ${motivo}`, async () => {
    preparar(conversa());
    decisoes = [{ ...d, criadoEm: decidiuHa(60) }];
    cw.mensagens = [fala(0, 120), fala(1, 59)]; // o paciente falou ANTES da decisão
    try {
      const r = resp();
      await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
      assert.equal(r.codigo, 200);
      assert.equal(r.corpo.calada?.motivo, motivo);
      assert.equal(typeof r.corpo.calada.desde, 'string');
      assert.equal(cw.leiturasDeMensagens, 0, 'a faixa não lê as mensagens do Chatwoot: a decisão vale até a Sofia responder ou passar pelo Kommo');
    } finally {
      terminar();
    }
  });
}

test('GET: paciente do Kommo ESCREVE DE NOVO depois da decisão → a faixa segue cinza (a Sofia vai consultar o Kommo e calar outra vez; verde aqui deixava o paciente sem resposta)', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(600) }];
  cw.mensagens = [fala(0, 700), fala(1, 650), fala(0, 1)]; // o paciente voltou a escrever há 1 min: a Sofia só roda 60 s depois da última fala
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'kommo');
    assert.equal(cw.leiturasDeMensagens, 0);
  } finally {
    terminar();
  }
});

test('GET: Kommo → pausa à mão → conversa resolvida → «Devolver para a Sofia»: segue cinza (a decisão «calada: ia-pausada» e o «equipe-respondeu» não escondem a do Kommo)', async () => {
  const decisoesDaConversa: Decisao[] = [
    { nome: 'equipe-respondeu', detalhe: null, criadoEm: decidiuHa(30) },
    { nome: 'calada', detalhe: 'ia-pausada', criadoEm: decidiuHa(90) },
    { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(180) },
  ];
  // pausada à mão e resolvida: a faixa é a laranja, e o cartão do Kommo aparece como o motivo de baixo
  preparar(conversa({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'Maria' }, status: 'resolved' }));
  decisoes = decisoesDaConversa;
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, true);
    assert.equal(r.corpo.resolvida, true);
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
  // depois de «Devolver para a Sofia» (a etiqueta sai): era aqui que a faixa virava verde
  preparar(conversa({ status: 'resolved' }));
  decisoes = decisoesDaConversa;
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, false);
    assert.equal(r.corpo.resolvida, true);
    assert.equal(r.corpo.calada?.motivo, 'kommo');
    assert.equal(r.corpo.calada.desde, decisoesDaConversa[2]!.criadoEm.toISOString());
  } finally {
    terminar();
  }
});

test('GET: a Sofia RESPONDEU depois da decisão do Kommo (sofia_mensagem) → verde; respondeu antes → ainda cinza', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(600) }];
  respondeuEm = decidiuHa(60); // o cartão fechou e a Sofia voltou a atender
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
  respondeuEm = decidiuHa(600);
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

test('GET: uma rodada mais nova PASSOU pelo Kommo (mudou) → verde; o teto de ontem não vale, o de hoje vale', async () => {
  preparar(conversa());
  decisoes = [
    { nome: 'mudou', detalhe: null, criadoEm: decidiuHa(10) },
    { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) },
  ];
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null);
  } finally {
    terminar();
  }
  preparar(conversa());
  decisoes = [{ nome: 'teto', detalhe: null, criadoEm: decidiuHa(30 * 60) }]; // 30 h atrás: sempre de outro dia
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada, null, 'o contador do teto zera à meia-noite');
  } finally {
    terminar();
  }
  preparar(conversa());
  decisoes = [{ nome: 'teto', detalhe: null, criadoEm: new Date() }];
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'teto');
  } finally {
    terminar();
  }
});

test('GET: mensagens (privada, da equipe ou do paciente) depois da decisão NÃO a desfazem: só a Sofia responder ou passar pelo Kommo', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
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
    decisoes = [{ ...d, criadoEm: decidiuHa(60) }];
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
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'em-tratamento');
    assert.equal(cw.leiturasDeMensagens, 0);
  } finally {
    terminar();
  }
});

test('GET: o Chatwoot não deu as mensagens (a faixa nem as lê) → vale a decisão; o banco falhou → sem motivo, e a faixa não cai (200)', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'kommo-indisponivel', detalhe: null, criadoEm: decidiuHa(60) }];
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
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.pausada, true);
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

test('GET: decisão velha e só Sofia/equipe/régua escrevendo desde então (nada da Sofia em sofia_mensagem) → segue cinza: o que a derruba é a Sofia responder', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(600) }];
  cw.mensagens = Array.from({ length: 20 }, (_, i) => fala(1, 500 - i * 10)); // só Sofia/equipe/régua desde a decisão
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.corpo.calada?.motivo, 'kommo');
  } finally {
    terminar();
  }
});

test('GET: conversa curta (menos de 20 mensagens, a página é a conversa inteira) sem fala nova do paciente → a decisão vale', async () => {
  preparar(conversa());
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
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
  decisoes = [{ nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: decidiuHa(60) }];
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

// ── caixa 10 (o 0153): fica FORA de CAIXAS_REGUA (só tem a Sofia e o contexto), mas é onde a equipe precisa pausar/reativar a Sofia ──────────────
const U = await import('../lib/chatwoot-unidades.js');
const comCaixa10 = (automacoes: string[]) =>
  U.aplicarConfigs([{ ...U.SEMENTE_PARAUAPEBAS, contaId: 1, caixas: [...U.SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: '5550001112223334', wabaId: '7770001112223334', automacoes }] }]);
const naCaixa10 = (o: Parameters<typeof conversa>[0] = {}) => ({ ...conversa(o), inbox_id: 10 });

test('caixa 10 (com lista que traz a Sofia): o ESTADO da pausa responde 200, não 422', async () => {
  comCaixa10(['chatwoot-ia', 'chatwoot-contexto-paciente']);
  preparar(naCaixa10({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'sofia-0153-joao.sh' } }));
  try {
    assert.equal(U.CAIXAS_REGUA[10], undefined, 'premissa: a caixa 10 não está em CAIXAS_REGUA');
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pausada, true);
  } finally {
    terminar();
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});

test('caixa 10: «Reativar IA» e «Pausar IA (eu assumo)» funcionam (a equipe reativa as conversas que o script pausou)', async () => {
  comCaixa10(['chatwoot-ia', 'chatwoot-contexto-paciente']);
  try {
    preparar(naCaixa10({ labels: ['ia-pausada'], attrs: { ia_pausada_por: 'sofia-0153-joao.sh' } }));
    const a = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'reativar' } }), asRes(a));
    assert.equal(a.codigo, 200, JSON.stringify(a.corpo));
    assert.equal(a.corpo.feito, 'reativou');
    assert.ok(cw.escritas.includes('/labels'));
    terminar();
    preparar(naCaixa10());
    const b = resp();
    await assistentePausaAcaoHandler(req({ body: { conversa: 31, acao: 'pausar' } }), asRes(b));
    assert.equal(b.codigo, 200, JSON.stringify(b.corpo));
  } finally {
    terminar();
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});

test('caixa com lista SEM a Sofia (ou caixa que ninguém conhece): continua 422 «não é de uma caixa com IA»', async () => {
  comCaixa10(['chatwoot-capi']);
  preparar(naCaixa10());
  try {
    const r = resp();
    await assistentePausaEstadoHandler(req({ query: { conversa: '31' } }), asRes(r));
    assert.equal(r.codigo, 422);
  } finally {
    terminar();
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});
