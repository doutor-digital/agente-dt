import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { createHmac } from 'node:crypto';
import { logger } from './logger.js';
import { criarLimitador } from './limite-taxa.js';
import { parserDoWebhookKommo } from './parser-webhook-kommo.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import {
  ID_DA_CHAVE,
  ID_DA_CHAVE_META,
  estadoDoCanal,
  LIMITE_POR_UNIDADE_POR_MIN,
  LIMITE_SEM_PROVA_POR_IP_POR_MIN,
  criarPortao,
  ehEntradaManual,
  motivoDaAssinaturaDaMeta,
  motivoDaMeta,
  motivoDoKommo,
  motivoDoWidget,
  chaveEmUsoNaRede,
  slugsDaMesmaConta,
  normalizarSubdominio,
  segredoDoWebhook,
  type Canal,
  type Motivo,
} from './webhook-entrada.js';

const MESTRE = 'mestre-de-teste-'.padEnd(48, 'x');
const MESTRE_ANTIGO = 'mestre-antigo-'.padEnd(48, 'y');
const CHAVE_INTERNA = 'chave-de-servico-de-teste-0123456789';
const ENV = { WEBHOOK_SEGREDO_MESTRE: MESTRE, INTERNAL_API_KEY: CHAVE_INTERNA } as const;

const TAUBATE = { slug: 'doutor-hernia-taubate', kommoSubdomain: 'taubate', kommoWidgetSecret: 'segredo-da-integracao', metaAppSecret: null };
const BALSAS = { slug: 'doutor-hernia-balsas', kommoSubdomain: 'balsas', kommoWidgetSecret: null, metaAppSecret: 'app-secret' };

interface Pedido {
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
  ip?: string;
}

function reqFalso(p: Pedido = {}): Request {
  const headers = Object.fromEntries(Object.entries(p.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (p.ip) headers['x-forwarded-for'] = p.ip;
  return {
    query: p.query ?? {},
    body: p.body,
    headers,
    socket: { remoteAddress: '10.0.0.1' },
    header: (n: string) => headers[n.toLowerCase()],
  } as unknown as Request;
}

function resFalso() {
  const chamadas: Array<{ metodo: string; arg: unknown }> = [];
  const res = {
    setHeader: (n: string, v: string) => (chamadas.push({ metodo: 'setHeader', arg: [n, v] }), res),
    status: (c: number) => (chamadas.push({ metodo: 'status', arg: c }), res),
    json: (b: unknown) => (chamadas.push({ metodo: 'json', arg: b }), res),
  };
  return {
    res: res as unknown as Response,
    chamadas,
    status: () => chamadas.find((c) => c.metodo === 'status')?.arg as number | undefined,
    corpo: () => chamadas.find((c) => c.metodo === 'json')?.arg as Record<string, unknown> | undefined,
    cabecalho: (n: string) => (chamadas.find((c) => c.metodo === 'setHeader' && (c.arg as string[])[0] === n)?.arg as string[] | undefined)?.[1],
  };
}

function portaoCom(estado: Estado, extra: { agora?: () => number } = {}) {
  const agora = extra.agora ?? (() => 1_000_000);
  return criarPortao({
    estado: () => estado,
    unidade: criarLimitador({ max: LIMITE_POR_UNIDADE_POR_MIN, janelaMs: 60_000, agora }),
    semProvaPorIp: criarLimitador({ max: LIMITE_SEM_PROVA_POR_IP_POR_MIN, janelaMs: 60_000, agora }),
    agora,
  });
}

const segredoDe = (slug: string) => segredoDoWebhook(slug, MESTRE) as string;
const corpoKommo = (subdominio: string) => ({ account: { subdomain: subdominio, id: '123' }, message: { add: [{ id: 'm1', text: 'oi' }] } });

// ───────────────────────── o segredo ─────────────────────────

test('o segredo é estável, diferente por unidade e por mestre, e não é o mestre', () => {
  const a = segredoDoWebhook('a', MESTRE);
  assert.ok(a && /^[A-Za-z0-9_-]{43}$/.test(a));
  assert.equal(segredoDoWebhook('a', MESTRE), a);
  assert.notEqual(segredoDoWebhook('b', MESTRE), a);
  assert.notEqual(segredoDoWebhook('a', MESTRE_ANTIGO), a);
  assert.ok(!a.includes(MESTRE));
});

test('sem mestre (ou mestre curto) não há segredo: nada de «segredo em branco que libera todo mundo»', () => {
  assert.equal(segredoDoWebhook('a', undefined), null);
  assert.equal(segredoDoWebhook('a', ''), null);
  assert.equal(segredoDoWebhook('a', 'curto'), null);
  assert.equal(motivoDoKommo(reqFalso({ query: { k: 'qualquer' } }), TAUBATE, 'kommo', {}), 'servidor_sem_segredo_mestre');
});

// ───────────────────────── webhook do Kommo / Salesbot ─────────────────────────

test('Kommo: sem segredo na URL, segredo errado e segredo de OUTRA unidade são recusados; o certo passa', () => {
  const corpo = corpoKommo('taubate');
  assert.equal(motivoDoKommo(reqFalso({ body: corpo }), TAUBATE, 'kommo', ENV), 'sem_segredo');
  assert.equal(motivoDoKommo(reqFalso({ query: { k: 'chute' }, body: corpo }), TAUBATE, 'kommo', ENV), 'segredo_invalido');
  assert.equal(motivoDoKommo(reqFalso({ query: { k: segredoDe(BALSAS.slug) }, body: corpo }), TAUBATE, 'kommo', ENV), 'segredo_invalido');
  assert.equal(motivoDoKommo(reqFalso({ query: { k: ['a', 'b'] }, body: corpo }), TAUBATE, 'kommo', ENV), 'sem_segredo', '?k=a&k=b não é segredo');
  assert.equal(motivoDoKommo(reqFalso({ query: { k: segredoDe(TAUBATE.slug) }, body: corpo }), TAUBATE, 'kommo', ENV), null);
});

test('Kommo: o segredo certo com a conta do corpo de OUTRA unidade, ou sem conta, é recusado', () => {
  const k = { k: segredoDe(TAUBATE.slug) };
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: corpoKommo('balsas') }), TAUBATE, 'kommo', ENV), 'conta_diferente');
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { message: { add: [] } } }), TAUBATE, 'kommo', ENV), 'conta_ausente');
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: corpoKommo('taubate') }), { ...TAUBATE, kommoSubdomain: null }, 'kommo', ENV), 'unidade_sem_conta_kommo');
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { 'account[subdomain]': 'TAUBATE.kommo.com' } }), TAUBATE, 'kommo', ENV), null, 'caixa alta, domínio inteiro e chave chapada tolerados');
});

test('Kommo: o segredo anterior segue valendo durante a troca do mestre', () => {
  const anterior = segredoDoWebhook(TAUBATE.slug, MESTRE_ANTIGO) as string;
  const req = reqFalso({ query: { k: anterior }, body: corpoKommo('taubate') });
  assert.equal(motivoDoKommo(req, TAUBATE, 'kommo', ENV), 'segredo_invalido');
  assert.equal(motivoDoKommo(req, TAUBATE, 'kommo', { ...ENV, WEBHOOK_SEGREDO_MESTRE_ANTERIOR: MESTRE_ANTIGO }), null);
});

test('entrada manual (leadId + text avulsos) só com a chave de serviço; com ela dispensa segredo e conta', () => {
  const k = { k: segredoDe(TAUBATE.slug) };
  const corpo = { leadId: '123', text: 'cancela a consulta do paciente' };
  assert.equal(ehEntradaManual(corpo), true);
  assert.equal(ehEntradaManual({ leadId: '-5', text: 'oi' }), true, 'o mesmo predicado do controlador: negativo também é manual');
  assert.equal(ehEntradaManual({ leadId: 'abc', text: 'oi' }), false);
  assert.equal(ehEntradaManual({ leadId: '5', text: '' }), false);
  assert.equal(ehEntradaManual(corpoKommo('taubate')), false);
  // com o segredo certo e a conta certa, mas sem a chave de serviço: recusada
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { ...corpoKommo('taubate'), ...corpo } }), TAUBATE, 'kommo', ENV), 'entrada_manual_sem_credencial');
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { ...corpo, leadId: '-5' } }), TAUBATE, 'kommo', ENV), 'entrada_manual_sem_credencial');
  assert.equal(motivoDoKommo(reqFalso({ body: corpo, headers: { 'x-internal-key': 'errada' } }), TAUBATE, 'kommo', ENV), 'entrada_manual_sem_credencial');
  // com a chave de serviço entra, mesmo sem ?k= e sem bloco account (é o formato do docs/API.md)
  assert.equal(motivoDoKommo(reqFalso({ body: corpo, headers: { 'x-internal-key': CHAVE_INTERNA } }), TAUBATE, 'kommo', ENV), null);
  assert.equal(motivoDoKommo(reqFalso({ body: corpo, headers: { authorization: `Bearer ${CHAVE_INTERNA}` } }), TAUBATE, 'kommo', ENV), null);
  assert.equal(motivoDoKommo(reqFalso({ body: corpo, headers: { 'x-internal-key': CHAVE_INTERNA } }), TAUBATE, 'kommo', { WEBHOOK_SEGREDO_MESTRE: MESTRE }), 'entrada_manual_sem_credencial', 'sem INTERNAL_API_KEY no servidor ninguém entra');
});

test('Salesbot: segredo obrigatório; a conta só é conferida quando o corpo a traz', () => {
  const k = { k: segredoDe(TAUBATE.slug) };
  const corpo = { message: 'oi', lead_id: '9' };
  assert.equal(motivoDoKommo(reqFalso({ body: corpo }), TAUBATE, 'salesbot', ENV), 'sem_segredo');
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: corpo }), TAUBATE, 'salesbot', ENV), null);
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { ...corpo, ...corpoKommo('balsas') } }), TAUBATE, 'salesbot', ENV), 'conta_diferente');
  // o salesbot não tem «entrada manual»: message + lead_id é o formato normal dele
  assert.equal(motivoDoKommo(reqFalso({ query: k, body: { leadId: '9', text: 'oi' } }), TAUBATE, 'salesbot', ENV), null);
});

test('o corpo form-urlencoded do Kommo, lido pelo parser de verdade, chega aninhado e a conta é conferida', async () => {
  const app = express();
  app.use(parserDoWebhookKommo());
  const vistos: Array<Motivo | null> = [];
  app.post('/w', (req, res) => {
    vistos.push(motivoDoKommo(req, TAUBATE, 'kommo', ENV));
    res.json({ ok: true });
  });
  const servidor = app.listen(0);
  try {
    const porta = (servidor.address() as { port: number }).port;
    const enviar = (conta: string) =>
      fetch(`http://127.0.0.1:${porta}/w?k=${segredoDe(TAUBATE.slug)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `account[subdomain]=${conta}&account[id]=1&message[add][0][text]=oi`,
      });
    await enviar('taubate');
    await enviar('balsas');
    assert.deepEqual(vistos, [null, 'conta_diferente']);
  } finally {
    servidor.close();
  }
});

// ───────────────────────── widget ─────────────────────────

const assinar = (claims: Record<string, unknown>, segredo = TAUBATE.kommoWidgetSecret, opcoes: jwt.SignOptions = {}) =>
  jwt.sign(claims, segredo, { algorithm: 'HS256', ...opcoes });

test('widget: sem segredo da unidade, sem token e token inválido são recusados', () => {
  assert.equal(motivoDoWidget(TAUBATE, 'no_secret', undefined, {}), 'widget_unidade_sem_segredo');
  assert.equal(motivoDoWidget(TAUBATE, 'no_token', undefined, {}), 'widget_sem_token');
  assert.equal(motivoDoWidget(TAUBATE, 'invalid', 'lixo', {}), 'widget_token_invalido');
});

test('widget: JWT sem exp só vale se tiver iat recente', () => {
  const agora = Math.floor(Date.now() / 1000);
  const base = { subdomain: 'taubate', entity_type: 'leads', entity_id: 77 };
  // `noTimestamp` APAGA o iat do payload: só o primeiro caso (sem iat nenhum) usa; os outros fixam o iat à mão
  const sem = (claims: Record<string, unknown>) => jwt.sign(claims, TAUBATE.kommoWidgetSecret, { algorithm: 'HS256', noTimestamp: !('iat' in claims) });
  assert.equal(motivoDoWidget(TAUBATE, 'valid', sem(base), { lead: '77' }), 'widget_token_sem_validade', 'sem exp e sem iat nunca vence');
  assert.equal(motivoDoWidget(TAUBATE, 'valid', sem({ ...base, iat: agora - 3600 }), { lead: '77' }), 'widget_token_sem_validade', 'emitido há 1 h');
  assert.equal(motivoDoWidget(TAUBATE, 'valid', sem({ ...base, iat: agora + 3600 }), { lead: '77' }), 'widget_token_sem_validade', 'emitido no futuro');
  assert.equal(motivoDoWidget(TAUBATE, 'valid', sem({ ...base, iat: agora - 30 }), { lead: '77' }), null);
  assert.equal(motivoDoWidget(TAUBATE, 'valid', sem({ ...base, exp: agora + 60 }), { lead: '77' }), null, 'com exp, quem confere é a verificação da assinatura');
});

test('widget: JWT válido só passa com a conta da unidade e o lead do token', () => {
  const certo = assinar({ subdomain: 'taubate', account_id: 1, entity_type: 'leads', entity_id: 77 });
  assert.equal(motivoDoWidget(TAUBATE, 'valid', certo, { lead: '77' }), null);
  assert.equal(motivoDoWidget(TAUBATE, 'valid', certo, { lead: 78 }), 'widget_lead_diferente');
  assert.equal(motivoDoWidget(TAUBATE, 'valid', assinar({ subdomain: 'balsas', entity_id: 77 }), { lead: '77' }), 'widget_conta_diferente');
  assert.equal(motivoDoWidget(TAUBATE, 'valid', assinar({ account_id: 1 }), { lead: '77' }), 'widget_conta_ausente');
  assert.equal(motivoDoWidget({ ...TAUBATE, kommoSubdomain: null }, 'valid', certo, { lead: '77' }), 'widget_conta_diferente');
});

// ───────────────────────── Meta ─────────────────────────

const assinaturaDa = (corpo: Buffer, segredo: string) => `sha256=${createHmac('sha256', segredo).update(corpo).digest('hex')}`;

test('Meta: sem app secret, sem corpo cru, sem assinatura e assinatura falsa não são prova; a verdadeira é', () => {
  const corpo = Buffer.from('{"entry":[]}');
  assert.equal(motivoDaMeta(TAUBATE, corpo, assinaturaDa(corpo, 'x')), 'meta_sem_app_secret');
  assert.equal(motivoDaMeta(BALSAS, undefined, undefined), 'meta_sem_corpo_cru');
  assert.equal(motivoDaMeta(BALSAS, corpo, undefined), 'meta_assinatura_invalida');
  assert.equal(motivoDaMeta(BALSAS, corpo, 'sha256=00'), 'meta_assinatura_invalida');
  assert.equal(motivoDaMeta(BALSAS, corpo, assinaturaDa(corpo, 'outro-segredo')), 'meta_assinatura_invalida');
  assert.equal(motivoDaMeta(BALSAS, corpo, assinaturaDa(Buffer.from('{"entry":[1]}'), BALSAS.metaAppSecret!)), 'meta_assinatura_invalida', 'assinatura de outro corpo');
  assert.equal(motivoDaMeta(BALSAS, corpo, assinaturaDa(corpo, BALSAS.metaAppSecret!)), null);
});

test('Meta LIGADA: 600+ chamadas com assinatura FALSA não gastam o balde da unidade — a Meta verdadeira segue passando (repro do sênior)', () => {
  const portao = portaoCom('ligado');
  const corpo = Buffer.from('{"entry":[]}');
  for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN + 50; i += 1) {
    const motivo = motivoDaMeta(BALSAS, corpo, 'sha256=00');
    assert.equal(motivo, 'meta_assinatura_invalida');
    // IPs diferentes para o limite por IP não ser o que segura
    portao(reqFalso({ ip: `203.0.113.${i % 250}` }), resFalso().res, BALSAS, 'meta', motivo);
  }
  const r = resFalso();
  assert.equal(portao(reqFalso({ ip: '31.13.0.1' }), r.res, BALSAS, 'meta', motivoDaMeta(BALSAS, corpo, assinaturaDa(corpo, BALSAS.metaAppSecret!))), true);
  assert.equal(r.chamadas.length, 0);
});

// ───────────────────────── o portão ─────────────────────────

const CANAIS: Canal[] = ['kommo', 'salesbot', 'widget', 'meta'];

test('LIGADO: sem prova = 401 e quem chamou deve parar; com prova segue sem tocar na resposta', () => {
  const portao = portaoCom('ligado');
  const r = resFalso();
  assert.equal(portao(reqFalso(), r.res, TAUBATE, 'kommo', 'sem_segredo'), false);
  assert.equal(r.status(), 401);
  assert.deepEqual(r.corpo(), { ok: false, error: 'unauthorized' });
  const ok = resFalso();
  assert.equal(portao(reqFalso(), ok.res, TAUBATE, 'kommo', null), true);
  assert.equal(ok.chamadas.length, 0);
});

test('LIGADO: cada canal recusa com 401 quando a prova falha', () => {
  for (const canal of CANAIS) {
    const portao = portaoCom('ligado');
    const r = resFalso();
    assert.equal(portao(reqFalso(), r.res, TAUBATE, canal, 'sem_segredo'), false, canal);
    assert.equal(r.status(), 401, canal);
  }
});

test('LIGADO: acima do limite por unidade = 429 com Retry-After; outra unidade e outro canal não são afetados', () => {
  const portao = portaoCom('ligado');
  for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN; i += 1) assert.equal(portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null), true);
  const r = resFalso();
  assert.equal(portao(reqFalso(), r.res, TAUBATE, 'kommo', null), false);
  assert.equal(r.status(), 429);
  assert.equal(r.cabecalho('Retry-After'), '60');
  assert.equal(portao(reqFalso(), resFalso().res, BALSAS, 'kommo', null), true, 'outra unidade');
  assert.equal(portao(reqFalso(), resFalso().res, TAUBATE, 'salesbot', null), true, 'outro canal');
});

test('LIGADO: acima do limite por IP SEM prova = 429; quem tem prova válida do mesmo IP (o Kommo) segue passando', () => {
  const portao = portaoCom('ligado');
  const atacante = '203.0.113.9';
  for (let i = 0; i < LIMITE_SEM_PROVA_POR_IP_POR_MIN; i += 1) {
    assert.equal(portao(reqFalso({ ip: atacante }), resFalso().res, TAUBATE, 'kommo', 'sem_segredo'), false);
  }
  const r = resFalso();
  assert.equal(portao(reqFalso({ ip: atacante }), r.res, TAUBATE, 'kommo', 'sem_segredo'), false);
  assert.equal(r.status(), 429, 'passou do limite do IP');
  assert.equal(portao(reqFalso({ ip: atacante }), resFalso().res, TAUBATE, 'kommo', null), true, 'com prova o IP não é barrado');
  const outro = resFalso();
  assert.equal(portao(reqFalso({ ip: '198.51.100.1' }), outro.res, TAUBATE, 'kommo', 'sem_segredo'), false);
  assert.equal(outro.status(), 401, 'outro IP ainda toma 401, não 429');
});

test('LIGADO: quem NÃO tem prova não esvazia o balde da unidade — o Kommo de verdade segue passando', () => {
  const portao = portaoCom('ligado');
  for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN * 2; i += 1) {
    // cada requisição sem prova vem de um IP diferente, para o limite por IP não ser o que a segura
    portao(reqFalso({ ip: `203.0.113.${i % 250}` }), resFalso().res, TAUBATE, 'kommo', 'sem_segredo');
  }
  for (let i = 0; i < 50; i += 1) {
    const r = resFalso();
    assert.equal(portao(reqFalso({ ip: '198.51.100.7' }), r.res, TAUBATE, 'kommo', null), true);
    assert.equal(r.chamadas.length, 0);
  }
});

test('LIGADO: a janela reabre depois de um minuto', () => {
  let t = 1_000_000;
  const portao = portaoCom('ligado', { agora: () => t });
  for (let i = 0; i <= LIMITE_POR_UNIDADE_POR_MIN; i += 1) portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null);
  assert.equal(portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null), false);
  t += 61_000;
  assert.equal(portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null), true);
});

test('um defeito ao avaliar a prova vira «erro_ao_avaliar» (nunca lança): desligado segue, ligado recusa', () => {
  const erros = mock.method(logger, 'error', () => undefined);
  try {
    const req = { get query(): never { throw new Error('boom'); }, body: {}, header: () => undefined } as unknown as Request;
    assert.equal(motivoDoKommo(req, TAUBATE, 'kommo', ENV), 'erro_ao_avaliar');
    assert.equal(portaoCom('desligado')(reqFalso(), resFalso().res, TAUBATE, 'kommo', 'erro_ao_avaliar'), true);
    const r = resFalso();
    assert.equal(portaoCom('ligado')(reqFalso(), r.res, TAUBATE, 'kommo', 'erro_ao_avaliar'), false);
    assert.equal(r.status(), 401);
  } finally {
    erros.mock.restore();
  }
});

test('SECO: deixa tudo passar, não responde nada e registra RECUSARIA com o motivo, sem dado de paciente nem segredo', () => {
  const avisos = mock.method(logger, 'warn', () => undefined);
  try {
    const portao = portaoCom('seco');
    const segredoErrado = 'SEGREDO-QUE-NAO-PODE-APARECER-NO-LOG';
    const req = reqFalso({ query: { k: segredoErrado }, body: { leadId: '5', text: 'texto-do-paciente-secreto' } });
    const r = resFalso();
    assert.equal(portao(req, r.res, TAUBATE, 'kommo', 'segredo_invalido'), true);
    assert.equal(r.chamadas.length, 0);
    assert.equal(avisos.mock.calls.length, 1);
    const [dados, mensagem] = avisos.mock.calls[0].arguments as unknown as [Record<string, unknown>, string];
    assert.match(mensagem, /RECUSARIA/);
    assert.equal(dados.motivo, 'segredo_invalido');
    assert.equal(dados.unit, TAUBATE.slug);
    const tudo = JSON.stringify(avisos.mock.calls);
    assert.ok(!tudo.includes(segredoErrado) && !tudo.includes('texto-do-paciente-secreto'));
  } finally {
    avisos.mock.restore();
  }
});

test('SECO: acima do limite só registra «RECUSARIA», não recusa — e no máximo uma linha por minuto', () => {
  const avisos = mock.method(logger, 'warn', () => undefined);
  try {
    const portao = portaoCom('seco');
    for (let i = 0; i <= LIMITE_POR_UNIDADE_POR_MIN + 5; i += 1) assert.equal(portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null), true);
    const limite = avisos.mock.calls.filter((c) => /limite de taxa/.test(String(c.arguments[1])));
    assert.equal(limite.length, 1);
  } finally {
    avisos.mock.restore();
  }
});

test('NENHUM estado enche o log: 5000 chamadas sem prova geram no máximo 1 linha por motivo por minuto (seco e ligado também)', () => {
  const avisos = mock.method(logger, 'warn', () => undefined);
  const infos = mock.method(logger, 'info', () => undefined);
  try {
    for (const estado of ['desligado', 'seco', 'ligado'] as const) {
      const portao = portaoCom(estado);
      for (let i = 0; i < 5000; i += 1) portao(reqFalso({ ip: `203.0.113.${i % 250}` }), resFalso().res, TAUBATE, 'kommo', i % 2 ? 'sem_segredo' : 'segredo_invalido');
    }
    const total = avisos.mock.calls.length + infos.mock.calls.length;
    assert.ok(total <= 3 * 2 + 3 * 2, `linhas demais: ${total}`); // por estado: 2 motivos (+ no ligado/seco o limite do IP)
  } finally {
    avisos.mock.restore();
    infos.mock.restore();
  }
});

test('IRMÃ: unidade ligada e irmã desligada da mesma conta Kommo — entrar pela irmã sem prova é recusado', () => {
  const estados: Record<string, Estado> = { [TAUBATE.slug]: 'ligado', 'irma-da-mesma-conta': 'desligado', outra: 'desligado' };
  const portao = criarPortao({
    estado: (slug) => estados[slug] ?? 'desligado',
    unidade: criarLimitador({ max: 600, janelaMs: 60_000 }),
    semProvaPorIp: criarLimitador({ max: 60, janelaMs: 60_000 }),
    agora: Date.now,
  });
  const irma = { slug: 'irma-da-mesma-conta' };
  // sem olhar as irmãs (o defeito antigo): passa
  assert.equal(portao(reqFalso(), resFalso().res, irma, 'kommo', 'sem_segredo'), true);
  // olhando as irmãs da conta: a exigência da ligada vale também para quem entra pela desligada
  const r = resFalso();
  assert.equal(portao(reqFalso(), r.res, irma, 'kommo', 'sem_segredo', [TAUBATE.slug]), false);
  assert.equal(r.status(), 401);
  // com a prova do slug cadastrado (a irmã), passa
  assert.equal(portao(reqFalso(), resFalso().res, irma, 'kommo', null, [TAUBATE.slug]), true);
  // conta SEM unidade ligada continua como sempre
  assert.equal(portao(reqFalso(), resFalso().res, { slug: 'outra' }, 'kommo', 'sem_segredo', ['x']), true);
  // irmã em seco puxa a desligada para o seco (anota, não recusa)
  estados.x = 'seco';
  const seco = resFalso();
  assert.equal(portao(reqFalso(), seco.res, { slug: 'outra' }, 'kommo', 'sem_segredo', ['x']), true);
  assert.equal(seco.chamadas.length, 0);
});

test('slugsDaMesmaConta: lista as outras unidades ativas da conta, com cache, e na falha usa o último valor', async () => {
  const { prisma } = await import('./prisma.js');
  let consultas = 0;
  let falhar = false;
  const delegado = prisma.unit as unknown as Record<string, unknown>;
  const original = delegado.findMany;
  delegado.findMany = async () => {
    consultas += 1;
    if (falhar) throw new Error('banco fora');
    return [{ slug: 'a-conta-x' }, { slug: 'b-conta-x' }];
  };
  const aviso = mock.method(logger, 'warn', () => undefined);
  try {
    let t = 1_000;
    assert.deepEqual(await slugsDaMesmaConta({ slug: 'a-conta-x', kommoSubdomain: 'contax' }, () => t), ['b-conta-x']);
    assert.deepEqual(await slugsDaMesmaConta({ slug: 'a-conta-x', kommoSubdomain: 'contax' }, () => t), ['b-conta-x']);
    assert.equal(consultas, 1, 'cache');
    t += 61_000;
    falhar = true;
    assert.deepEqual(await slugsDaMesmaConta({ slug: 'a-conta-x', kommoSubdomain: 'contax' }, () => t), ['b-conta-x'], 'banco fora: último valor conhecido');
    assert.deepEqual(await slugsDaMesmaConta({ slug: 'z', kommoSubdomain: null }), [], 'sem conta kommo, sem irmãs');
  } finally {
    delegado.findMany = original;
    aviso.mock.restore();
  }
});

test('NÃO REGRESSÃO — DESLIGADO: nenhum canal, com nenhuma prova ruim, muda a resposta; o limite nem conta', () => {
  const info = mock.method(logger, 'info', () => undefined);
  try {
    const motivos: Motivo[] = ['sem_segredo', 'segredo_invalido', 'conta_diferente', 'conta_ausente', 'entrada_manual_sem_credencial', 'widget_sem_token', 'widget_token_invalido', 'widget_unidade_sem_segredo', 'meta_sem_app_secret', 'meta_sem_corpo_cru'];
    const portao = portaoCom('desligado');
    for (const canal of CANAIS) {
      for (const motivo of motivos) {
        const r = resFalso();
        assert.equal(portao(reqFalso({ ip: '203.0.113.9' }), r.res, TAUBATE, canal, motivo), true, `${canal}/${motivo}`);
        assert.equal(r.chamadas.length, 0, `${canal}/${motivo}: a resposta não pode ser tocada`);
      }
    }
    // muito acima de qualquer limite: continua passando, porque desligado não conta nada
    for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN * 3; i += 1) {
      const r = resFalso();
      assert.equal(portao(reqFalso({ ip: '203.0.113.9' }), r.res, TAUBATE, 'kommo', 'sem_segredo'), true);
      assert.equal(r.chamadas.length, 0);
    }
  } finally {
    info.mock.restore();
  }
});

test('DESLIGADO: anota o que chegou sem prova, no máximo uma linha por minuto por motivo, com o total das repetições', () => {
  const info = mock.method(logger, 'info', () => undefined);
  try {
    let t = 5_000_000;
    const portao = portaoCom('desligado', { agora: () => t });
    for (let i = 0; i < 5; i += 1) portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', 'sem_segredo');
    portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', 'conta_diferente');
    portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', null); // com prova: não anota
    assert.equal(info.mock.calls.length, 2);
    t += 61_000;
    portao(reqFalso(), resFalso().res, TAUBATE, 'kommo', 'sem_segredo');
    assert.equal(info.mock.calls.length, 3);
    const dados = info.mock.calls[2].arguments[0] as unknown as Record<string, unknown>;
    assert.equal(dados.repeticoesNoMinutoAnterior, 4);
    assert.equal(dados.estado, 'desligado');
  } finally {
    info.mock.restore();
  }
});

test('um defeito no portão deixa passar quando desligado/seco e falha FECHADO quando ligado', () => {
  const erros = mock.method(logger, 'error', () => undefined);
  try {
    const quebrado = { tentar: () => { throw new Error('boom'); }, espiar: () => ({ ok: true, esperarSeg: 0 }) };
    const montar = (estado: Estado) => criarPortao({ estado: () => estado, unidade: quebrado, semProvaPorIp: quebrado, agora: Date.now });
    assert.equal(montar('seco')(reqFalso(), resFalso().res, TAUBATE, 'kommo', null), true);
    const r = resFalso();
    assert.equal(montar('ligado')(reqFalso(), r.res, TAUBATE, 'kommo', null), false);
    assert.equal(r.status(), 401);
    // com irmãs na chamada o defeito se comporta igual
    const r2 = resFalso();
    assert.equal(montar('ligado')(reqFalso(), r2.res, TAUBATE, 'kommo', null, [BALSAS.slug]), false);
    assert.equal(r2.status(), 401);
    const estadoQuebrado = criarPortao({ estado: () => { throw new Error('banco'); }, unidade: quebrado, semProvaPorIp: quebrado, agora: Date.now });
    assert.equal(estadoQuebrado(reqFalso(), resFalso().res, TAUBATE, 'kommo', 'sem_segredo'), true);
  } finally {
    erros.mock.restore();
  }
});

// ───────────────────────── a chave ─────────────────────────

test('a chave está no catálogo, nasce desligada em toda unidade e só liga por unidade', () => {
  const a = automacaoPorId(ID_DA_CHAVE);
  assert.ok(a);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(estadoDaAutomacao(TAUBATE.slug, ID_DA_CHAVE, undefined), 'desligado');
  assert.equal(estadoDaAutomacao(TAUBATE.slug, ID_DA_CHAVE, ''), 'desligado');
  assert.equal(estadoDaAutomacao(TAUBATE.slug, ID_DA_CHAVE, TAUBATE.slug), 'ligado');
  assert.equal(estadoDaAutomacao(BALSAS.slug, ID_DA_CHAVE, TAUBATE.slug), 'desligado');
});

test('a Meta tem chave própria: ligar o Kommo de uma unidade não liga a Meta dela, e vice-versa', () => {
  const env = { WEBHOOK_EXIGE_SEGREDO_SLUGS: TAUBATE.slug };
  assert.equal(estadoDoCanal(TAUBATE.slug, 'kommo', env), 'ligado');
  assert.equal(estadoDoCanal(TAUBATE.slug, 'salesbot', env), 'ligado');
  assert.equal(estadoDoCanal(TAUBATE.slug, 'widget', env), 'ligado');
  assert.equal(estadoDoCanal(TAUBATE.slug, 'meta', env), 'desligado');
  const soMeta = { WEBHOOK_META_EXIGE_ASSINATURA_SLUGS: BALSAS.slug };
  assert.equal(estadoDoCanal(BALSAS.slug, 'meta', soMeta), 'ligado');
  assert.equal(estadoDoCanal(BALSAS.slug, 'kommo', soMeta), 'desligado');
  assert.equal(estadoDoCanal(TAUBATE.slug, 'meta', {}), 'desligado');
  const a = automacaoPorId(ID_DA_CHAVE_META);
  assert.ok(a && a.quandoVazio === 'desligado' && a.temSeco && a.exigeSecoAntes);
  assert.deepEqual(verificarCatalogo(), []);
});

test('chaveEmUsoNaRede: sem nenhuma unidade fora de «desligado» (nem lista no .env), o portão não consulta as irmãs', () => {
  assert.equal(chaveEmUsoNaRede('kommo', {}), false);
  assert.equal(chaveEmUsoNaRede('kommo', { WEBHOOK_EXIGE_SEGREDO_SLUGS: '  ' }), false);
  assert.equal(chaveEmUsoNaRede('kommo', { WEBHOOK_EXIGE_SEGREDO_SLUGS: TAUBATE.slug }), true);
  assert.equal(chaveEmUsoNaRede('meta', { WEBHOOK_EXIGE_SEGREDO_SLUGS: TAUBATE.slug }), false, 'a lista do Kommo não vale para a Meta');
});


test('o portão pergunta o estado pelo canal da chamada', () => {
  const vistos: string[] = [];
  const portao = criarPortao({
    estado: (_slug, canal) => (vistos.push(canal), canal === 'meta' ? 'ligado' : 'desligado'),
    unidade: criarLimitador({ max: 5, janelaMs: 60_000 }),
    semProvaPorIp: criarLimitador({ max: 5, janelaMs: 60_000 }),
    agora: Date.now,
  });
  assert.equal(portao(reqFalso(), resFalso().res, BALSAS, 'kommo', 'sem_segredo'), true);
  const r = resFalso();
  assert.equal(portao(reqFalso(), r.res, BALSAS, 'meta', 'meta_sem_app_secret'), false);
  assert.equal(r.status(), 401);
  assert.deepEqual(vistos, ['kommo', 'meta']);
});

test('normalizarSubdominio', () => {
  assert.equal(normalizarSubdominio(' Taubate.kommo.com '), 'taubate');
  assert.equal(normalizarSubdominio('https://x.kommo.com/'), 'x');
  assert.equal(normalizarSubdominio(''), null);
  assert.equal(normalizarSubdominio(undefined), null);
});

// ───────────────────────── a fiação ─────────────────────────

test('os quatro controladores chamam o portão logo depois de achar a unidade e antes de gastar trabalho', () => {
  const ler = (nome: string) => readFileSync(fileURLToPath(new URL(`../controllers/${nome}`, import.meta.url)), 'utf8');
  const confere = (nome: string, canal: string, depoisDe: string, antesDe: string) => {
    const src = ler(nome);
    const i = src.indexOf(`portaoDeEntrada(req, res, unit, '${canal}'`);
    assert.ok(i > 0, `${nome}: sem chamada ao portão`);
    assert.ok(i > src.indexOf(depoisDe), `${nome}: o portão tem de vir depois de ${depoisDe}`);
    assert.ok(i < src.indexOf(antesDe), `${nome}: o portão tem de vir antes de ${antesDe}`);
  };
  confere('webhook.controller.ts', 'kommo', 'error: \'unit_not_found\'', 'webhookSchema.safeParse(req.body)');
  confere('salesbot.controller.ts', 'salesbot', 'unit_not_found', 'prisma.executionTrace.create');
  confere('widget.controller.ts', 'widget', 'verifyWidgetToken(token', 'recordWidgetRequest(unit.id');
  confere('meta.controller.ts', 'meta', 'unit_not_found', 'MetaService.parseInbound');
});

// ───────────────────────── Instagram e Facebook (rotas da Meta atrás da MESMA chave) ─────────────────────────

const ROTAS_SOCIAIS: Canal[] = ['instagram', 'facebook'];

test('Instagram/Facebook: sem app secret, sem corpo cru, sem assinatura e assinatura falsa não são prova; a verdadeira é', () => {
  const corpo = Buffer.from('{"object":"instagram","entry":[]}');
  assert.equal(motivoDaAssinaturaDaMeta(null, corpo, assinaturaDa(corpo, 'x')), 'meta_sem_app_secret');
  assert.equal(motivoDaAssinaturaDaMeta(undefined, corpo, undefined), 'meta_sem_app_secret');
  assert.equal(motivoDaAssinaturaDaMeta('segredo-ig', undefined, undefined), 'meta_sem_corpo_cru');
  assert.equal(motivoDaAssinaturaDaMeta('segredo-ig', corpo, undefined), 'meta_assinatura_invalida');
  assert.equal(motivoDaAssinaturaDaMeta('segredo-ig', corpo, 'sha256=00'), 'meta_assinatura_invalida');
  assert.equal(motivoDaAssinaturaDaMeta('segredo-ig', corpo, assinaturaDa(corpo, 'outro')), 'meta_assinatura_invalida');
  assert.equal(motivoDaAssinaturaDaMeta('segredo-ig', corpo, assinaturaDa(corpo, 'segredo-ig')), null);
  // mesma regra de /meta: a função nova e a antiga concordam
  assert.equal(motivoDaAssinaturaDaMeta(BALSAS.metaAppSecret, corpo, 'sha256=00'), motivoDaMeta(BALSAS, corpo, 'sha256=00'));
});

test('Instagram/Facebook usam a chave da META (não a do Kommo): ligar uma não liga a outra', () => {
  const soMeta = { WEBHOOK_META_EXIGE_ASSINATURA_SLUGS: BALSAS.slug };
  for (const canal of ROTAS_SOCIAIS) {
    assert.equal(estadoDoCanal(BALSAS.slug, canal, soMeta), 'ligado', canal);
    assert.equal(estadoDoCanal(TAUBATE.slug, canal, soMeta), 'desligado', canal);
    assert.equal(estadoDoCanal(TAUBATE.slug, canal, { WEBHOOK_EXIGE_SEGREDO_SLUGS: TAUBATE.slug }), 'desligado', `${canal}: a chave do Kommo não liga`);
    assert.equal(estadoDoCanal(TAUBATE.slug, canal, {}), 'desligado', canal);
  }
  assert.equal(chaveEmUsoNaRede('instagram', { WEBHOOK_META_EXIGE_ASSINATURA_SLUGS: BALSAS.slug }), true);
  assert.equal(chaveEmUsoNaRede('facebook', { WEBHOOK_EXIGE_SEGREDO_SLUGS: BALSAS.slug }), false);
});

test('Instagram/Facebook DESLIGADO: nunca recusa, mesmo sem segredo ou com assinatura falsa', () => {
  const portao = portaoCom('desligado');
  for (const canal of ROTAS_SOCIAIS) {
    for (const motivo of ['meta_sem_app_secret', 'meta_sem_corpo_cru', 'meta_assinatura_invalida'] as const) {
      const r = resFalso();
      assert.equal(portao(reqFalso(), r.res, BALSAS, canal, motivo), true, `${canal} ${motivo}`);
      assert.equal(r.chamadas.length, 0, 'não responde nada');
    }
  }
});

test('Instagram/Facebook SECO: registra «RECUSARIA» com o motivo e a ROTA, e deixa passar — a lista de «unidade sem app secret» sai daqui', () => {
  const avisos = mock.method(logger, 'warn', () => undefined);
  try {
    const portao = portaoCom('seco');
    for (const canal of ROTAS_SOCIAIS) {
      const r = resFalso();
      assert.equal(portao(reqFalso({ ip: '198.51.100.7' }), r.res, TAUBATE, canal, 'meta_sem_app_secret'), true);
      assert.equal(r.chamadas.length, 0);
    }
    const linhas = avisos.mock.calls.map((c) => c.arguments as unknown as [Record<string, unknown>, string]);
    assert.equal(linhas.length, 2, 'uma linha por rota');
    assert.deepEqual(linhas.map(([d]) => [d.canal, d.motivo, d.unit, d.estado]), [['instagram', 'meta_sem_app_secret', TAUBATE.slug, 'seco'], ['facebook', 'meta_sem_app_secret', TAUBATE.slug, 'seco']]);
    assert.ok(linhas.every(([, m]) => /RECUSARIA/.test(m)));
  } finally {
    avisos.mock.restore();
  }
});

test('Instagram/Facebook LIGADO: sem app secret, sem corpo cru, assinatura ausente ou falsa = 401; a assinatura certa passa sem tocar na resposta', () => {
  const portao = portaoCom('ligado');
  for (const canal of ROTAS_SOCIAIS) {
    for (const motivo of ['meta_sem_app_secret', 'meta_sem_corpo_cru', 'meta_assinatura_invalida'] as const) {
      const r = resFalso();
      assert.equal(portao(reqFalso({ ip: '198.51.100.8' }), r.res, BALSAS, canal, motivo), false, `${canal} ${motivo}`);
      assert.equal(r.status(), 401);
      assert.deepEqual(r.corpo(), { ok: false, error: 'unauthorized' });
    }
    const ok = resFalso();
    assert.equal(portao(reqFalso({ ip: '31.13.0.2' }), ok.res, BALSAS, canal, null), true);
    assert.equal(ok.chamadas.length, 0);
  }
});

test('Instagram/Facebook LIGADO: 600+ assinaturas FALSAS não gastam o balde da unidade nem contam como «com prova»; cada rota tem o seu balde', () => {
  const portao = portaoCom('ligado');
  const corpo = Buffer.from('{"object":"instagram","entry":[]}');
  const segredo = 'segredo-da-unidade';
  for (const canal of ROTAS_SOCIAIS) {
    for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN + 50; i += 1) {
      const motivo = motivoDaAssinaturaDaMeta(segredo, corpo, 'sha256=00');
      assert.equal(motivo, 'meta_assinatura_invalida');
      portao(reqFalso({ ip: `203.0.113.${i % 250}` }), resFalso().res, BALSAS, canal, motivo);
    }
  }
  for (const canal of ROTAS_SOCIAIS) {
    const r = resFalso();
    assert.equal(portao(reqFalso({ ip: '31.13.0.3' }), r.res, BALSAS, canal, motivoDaAssinaturaDaMeta(segredo, corpo, assinaturaDa(corpo, segredo))), true, `${canal}: a Meta verdadeira segue passando`);
    assert.equal(r.chamadas.length, 0);
  }
  // o balde é por rota: esgotar o do Instagram com chamadas COM prova não corta o Facebook
  const cheio = portaoCom('seco');
  for (let i = 0; i < LIMITE_POR_UNIDADE_POR_MIN + 5; i += 1) cheio(reqFalso({ ip: '31.13.0.4' }), resFalso().res, BALSAS, 'instagram', null);
  const avisos = mock.method(logger, 'warn', () => undefined);
  try {
    cheio(reqFalso({ ip: '31.13.0.4' }), resFalso().res, BALSAS, 'instagram', null);
    assert.equal(avisos.mock.calls.length, 0, 'a linha de limite já saiu neste minuto (resumida)');
    cheio(reqFalso({ ip: '31.13.0.4' }), resFalso().res, BALSAS, 'facebook', null);
    assert.equal(avisos.mock.calls.length, 0, 'o Facebook tem o seu balde: não estourou');
  } finally {
    avisos.mock.restore();
  }
});

test('Instagram/Facebook: o controlador chama o portão logo depois de achar a unidade e antes de ler os comentários (e não confere a assinatura por conta própria)', () => {
  const src = readFileSync(fileURLToPath(new URL('../controllers/instagram.controller.ts', import.meta.url)), 'utf8');
  const i = src.indexOf('portaoDeEntrada(req, res, unit, platform');
  assert.ok(i > 0, 'sem chamada ao portão');
  assert.ok(i > src.indexOf("'unit_not_found'"), 'o portão tem de vir depois de achar a unidade');
  assert.ok(i < src.indexOf('InstagramService.parseComments(req.body)'), 'o portão tem de vir antes de ler os comentários');
  assert.ok(i < src.indexOf("res.status(200).json({ ok: true, received"), 'o portão tem de vir antes de responder 200');
  assert.ok(!src.includes('validateSignature'), 'a conferência mora no portão');
});

test('Meta: assinatura de 64 caracteres que não são hexadecimais é «assinatura inválida», não «erro ao avaliar» (e nunca lança)', () => {
  const corpo = Buffer.from('{"entry":[]}');
  const lixo = `sha256=${'z'.repeat(64)}`;
  assert.equal(motivoDaMeta(BALSAS, corpo, lixo), 'meta_assinatura_invalida');
  assert.equal(motivoDaAssinaturaDaMeta('segredo', corpo, lixo), 'meta_assinatura_invalida');
  assert.equal(motivoDaAssinaturaDaMeta('segredo', corpo, `sha256=${'g'.repeat(63)}1`), 'meta_assinatura_invalida');
});

test('Meta: app secret em branco (só espaços) vale como «sem app secret» (como no Instagram/Facebook), e o espaço nas pontas de um secret real não atrapalha', () => {
  const corpo = Buffer.from('{"entry":[]}');
  assert.equal(motivoDaMeta({ ...BALSAS, metaAppSecret: '   ' }, corpo, 'sha256=00'), 'meta_sem_app_secret');
  assert.equal(motivoDaAssinaturaDaMeta('\t ', corpo, undefined), 'meta_sem_app_secret');
  assert.equal(motivoDaAssinaturaDaMeta(' segredo-ig ', corpo, assinaturaDa(corpo, 'segredo-ig')), null);
});
