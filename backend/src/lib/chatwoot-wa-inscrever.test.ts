/**
 * Fase B do «digitando/online»: a inscrição na presença (o «parou de digitar» invisível ao abrir a conversa). Chave desligada por padrão; só caixa Evolution de conta da chave; freio por paciente e por minuto;
 * a chamada à Evolution é exatamente `sendPresence` com `paused` e `delay:0` (nunca `composing`); a rota exige o login. Nomes, telefones e chaves são de mentira.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const I = await import('./chatwoot-wa-inscrever.js');
const U = await import('./chatwoot-unidades.js');
const C = await import('../mcp-remoto/chatwoot.js');
const { waInscreverHandler, portaDaInscricao } = await import('../controllers/wa-presenca.controller.js');
const { _esquecerSessoesConferidas } = await import('./chatwoot-sessao.js');

const DEMO = {
  slug: 'clinica-demonstracao',
  contaId: 2,
  prefixoModelos: 'demo_',
  usuarioCelularId: 77,
  gerenteId: 51,
  metaAgendamentosDia: 5,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'DEMO',
  dadosModelos: { nome: 'Clínica Demonstração', cidade: 'Demonstração', endereco: 'Rua Exemplo, 100', mapa: 'https://maps.example/demo' },
  caixas: [{ id: 20, tipo: 'cloud' as const }, { id: 21, tipo: 'evolution' as const, instanciaEvolution: 'demo-unidade' }],
};
const AMB = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' };
const SALVO = { ...process.env };

function preparar(inscrever: string | null = 'clinica-demonstracao', extra: Record<string, string> = {}) {
  Object.assign(process.env, AMB, { CHATWOOT_WA_PRESENCA_CONTAS: '2', CHATWOOT_FOTOS_EVO_CHAVES: 'clinica-demonstracao=chave-falsa-da-instancia', CHATWOOT_FOTOS_EVO_URL: 'https://evo.exemplo.test', ...extra });
  if (inscrever === null) delete process.env.CHATWOOT_WA_PRESENCA_INSCREVER;
  else process.env.CHATWOOT_WA_PRESENCA_INSCREVER = inscrever;
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, DEMO as never]);
  C.esquecerContextoDoAmbiente();
  I._esquecerAInscricao();
  _esquecerSessoesConferidas();
}
const fetchReal = globalThis.fetch;
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in SALVO)) delete process.env[k];
  Object.assign(process.env, SALVO);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  C.esquecerContextoDoAmbiente();
  I._esquecerAInscricao();
  globalThis.fetch = fetchReal;
});

const SENDER = { phone_number: '+5511999990001', identifier: '5511999990001@s.whatsapp.net' };
function deps(ok = true, agora = () => 1_000_000) {
  const chamadas: Array<{ url: string; instancia: string; chave: string; telefone: string }> = [];
  const mem = I.novaMemoriaDaInscricao();
  return { chamadas, mem, d: { env: process.env, agora, mem, enviar: async (o: (typeof chamadas)[number]) => (chamadas.push(o), ok) } };
}
const pedido = (o: Partial<{ conta: number; conversa: number; caixa: number; sender: unknown }> = {}) => ({ conta: 2, conversa: 77, caixa: 21, sender: SENDER, ...o }) as Parameters<typeof I.inscreverNaPresenca>[0];

// ── pequenas regras ─────────────────────────────────────────────────────────────────────────────

test('minutos entre inscrições: de 2 a 60, padrão 10, lixo = 10', () => {
  const m = (v: string) => I.minutosEntreInscricoes({ CHATWOOT_WA_PRESENCA_INSCREVER_MIN: v } as NodeJS.ProcessEnv);
  assert.equal(I.minutosEntreInscricoes({}), 10);
  assert.equal(m('15'), 15);
  assert.equal(m('1'), 2);
  assert.equal(m('9999'), 60);
  assert.equal(m('x'), 10);
  assert.equal(m('0'), 10);
});

test('telefone: só conversa individual com telefone de verdade; grupo, @lid, broadcast e número torto ficam de fora', () => {
  assert.equal(I.telefoneDaInscricao(SENDER), '5511999990001');
  assert.equal(I.telefoneDaInscricao({ phone_number: '+55 (11) 99999-0001' }), '5511999990001');
  for (const s of [{ phone_number: '+5511999990001', identifier: '12036301234@g.us' }, { phone_number: '+5511999990001', identifier: '99887766@lid' }, { phone_number: '+5511999990001', identifier: 'x@broadcast' }, { phone_number: '+123456' }, { phone_number: null }, null, undefined]) assert.equal(I.telefoneDaInscricao(s as never), null, JSON.stringify(s));
});

test('instância: vem do mapa da unidade (banco), nunca do código; caixa que não é Evolution não tem', () => {
  preparar();
  assert.equal(I.instanciaDaCaixa(21), 'demo-unidade');
  assert.equal(I.instanciaDaCaixa(20), undefined);
  assert.equal(I.instanciaDaCaixa(9999), undefined);
});

// ── a decisão ───────────────────────────────────────────────────────────────────────────────────

test('DESLIGADA por padrão: sem a chave nada é chamado (nem com o telefone certo e a caixa certa)', async () => {
  for (const v of [null, '', 'outra-clinica']) {
    preparar(v);
    const { d, chamadas } = deps();
    assert.equal(await I.inscreverNaPresenca(pedido(), d), 'desligado', String(v));
    assert.deepEqual(chamadas, []);
  }
});

test('ligada: manda UMA inscrição à Evolution da unidade, com a chave da instância e o telefone da conversa', async () => {
  preparar();
  const { d, chamadas } = deps();
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'inscrito');
  assert.deepEqual(chamadas, [{ url: 'https://evo.exemplo.test', instancia: 'demo-unidade', chave: 'chave-falsa-da-instancia', telefone: '5511999990001' }]);
});

test('«só no papel» (seco): conta e não chama a Evolution', async () => {
  preparar('clinica-demonstracao');
  // seco: a chave da tela (banco) é a única que diz «seco»; aqui a simulamos pelo mapa carregado
  const E = await import('./automacoes-estado.js');
  const { prisma } = await import('./prisma.js');
  const original = Object.getOwnPropertyDescriptor(prisma, 'unitAutomacao');
  Object.defineProperty(prisma, 'unitAutomacao', { value: { findMany: async () => [{ automacao: I.ID_INSCREVER, estado: 'seco', unit: { slug: 'clinica-demonstracao' } }] }, configurable: true, writable: true });
  try {
    await E.recarregarAutomacoes(); // (uma leitura já em voo de outro teste devolve a velha: a segunda é a nossa)
    await E.recarregarAutomacoes();
    const { d, chamadas } = deps();
    assert.equal(await I.inscreverNaPresenca(pedido(), d), 'seco');
    assert.deepEqual(chamadas, []);
  } finally {
    // esvazia o mapa da tela (uma releitura que falha deixaria o «seco» valendo para os outros testes) e só então devolve o prisma de verdade
    Object.defineProperty(prisma, 'unitAutomacao', { value: { findMany: async () => [] }, configurable: true, writable: true });
    await E.recarregarAutomacoes();
    await E.recarregarAutomacoes();
    if (original) Object.defineProperty(prisma, 'unitAutomacao', original);
  }
});

test('só caixa Evolution da conta pedida: caixa oficial, caixa desconhecida e conta que não bate não chamam nada', async () => {
  preparar();
  const { d, chamadas } = deps();
  assert.equal(await I.inscreverNaPresenca(pedido({ caixa: 20 }), d), 'caixa');
  assert.equal(await I.inscreverNaPresenca(pedido({ caixa: 9999, conversa: 78 }), d), 'caixa');
  assert.equal(await I.inscreverNaPresenca(pedido({ conta: 1, conversa: 79 }), d), 'caixa', 'a caixa 21 é da conta 2, não da 1');
  assert.deepEqual(chamadas, []);
});

test('grupo, @lid e telefone ruim: «sem telefone», nada é chamado', async () => {
  preparar();
  const { d, chamadas } = deps();
  assert.equal(await I.inscreverNaPresenca(pedido({ sender: { phone_number: '+5511999990001', identifier: '12036301234@g.us' } }), d), 'sem-telefone');
  assert.equal(await I.inscreverNaPresenca(pedido({ sender: { phone_number: '+5511999990001', identifier: '99887766@lid' }, conversa: 78 }), d), 'sem-telefone');
  assert.equal(await I.inscreverNaPresenca(pedido({ sender: { phone_number: '+12' }, conversa: 79 }), d), 'sem-telefone');
  assert.deepEqual(chamadas, []);
});

test('sem a chave da instância: não chama (e diz «sem-chave»)', async () => {
  preparar('clinica-demonstracao', { CHATWOOT_FOTOS_EVO_CHAVES: 'outra=abc' });
  const { d, chamadas } = deps();
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'sem-chave');
  assert.deepEqual(chamadas, []);
});

test('freio por paciente: 1 inscrição a cada N min (mesmo em duas conversas do mesmo telefone); depois do prazo volta', async () => {
  preparar();
  let t = 1_000_000;
  const { d, chamadas, mem } = deps(true, () => t);
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'inscrito');
  assert.equal(await I.inscreverNaPresenca(pedido({ conversa: 78 }), d), 'recente', 'o mesmo telefone em outra conversa');
  t += 9 * 60_000;
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'recente');
  assert.equal(chamadas.length, 1);
  assert.equal(I.conversaJaTratada(mem, 2, 77, t), true, 'a rota nem olha o Chatwoot de novo dentro do prazo');
  t += 2 * 60_000;
  assert.equal(I.conversaJaTratada(mem, 2, 77, t), false);
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'inscrito');
  assert.equal(chamadas.length, 2);
});

test('freio por minuto: no máximo 6 inscrições por minuto no total; passado o minuto, volta', async () => {
  preparar();
  let t = 1_000_000;
  const { d, chamadas } = deps(true, () => t);
  for (let i = 0; i < I.TETO_POR_MINUTO; i++) assert.equal(await I.inscreverNaPresenca(pedido({ conversa: 100 + i, sender: { phone_number: `+551199999${String(i).padStart(4, '0')}` } }), d), 'inscrito');
  assert.equal(await I.inscreverNaPresenca(pedido({ conversa: 200, sender: { phone_number: '+5511888880001' } }), d), 'limite');
  assert.equal(chamadas.length, I.TETO_POR_MINUTO);
  t += 61_000;
  assert.equal(await I.inscreverNaPresenca(pedido({ conversa: 200, sender: { phone_number: '+5511888880001' } }), d), 'inscrito');
});

test('falha da Evolution: nunca lança, devolve «falha» e espera 1 min antes de tentar o mesmo paciente', async () => {
  preparar();
  let t = 1_000_000;
  const { d, chamadas } = deps(false, () => t);
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'falha');
  t += 30_000;
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'recente');
  t += 31_000;
  assert.equal(await I.inscreverNaPresenca(pedido(), d), 'falha');
  assert.equal(chamadas.length, 2);
  const quebra = deps();
  quebra.d.enviar = async () => { throw new Error('boom'); };
  assert.equal(await I.inscreverNaPresenca(pedido({ conversa: 90, sender: { phone_number: '+5511777770001' } }), quebra.d), 'falha', 'exceção também não lança');
});

// ── a chamada à Evolution ───────────────────────────────────────────────────────────────────────

test('Evolution: POST /chat/sendPresence/<instância> com paused e delay 0 — NUNCA composing nem available; chave no cabeçalho', async () => {
  let visto: { url: string; init: RequestInit } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => ((visto = { url, init }), new Response('{}', { status: 201 }))) as unknown as typeof fetch;
  assert.equal(await I.enviarPausedPelaEvolution({ url: 'https://evo.exemplo.test', instancia: 'demo-unidade', chave: 'chave-falsa', telefone: '5511999990001' }), true);
  assert.equal(visto!.url, 'https://evo.exemplo.test/chat/sendPresence/demo-unidade');
  assert.equal(visto!.init.method, 'POST');
  assert.equal((visto!.init.headers as Record<string, string>).apikey, 'chave-falsa');
  const corpo = JSON.parse(String(visto!.init.body));
  assert.deepEqual(corpo, { number: '5511999990001', presence: 'paused', delay: 0 });
  assert.ok(!/composing|available|recording/.test(String(visto!.init.body)));
});

test('Evolution: resposta de erro ou rede fora = false, sem lançar', async () => {
  globalThis.fetch = (async () => new Response('{}', { status: 400 })) as unknown as typeof fetch;
  assert.equal(await I.enviarPausedPelaEvolution({ url: 'https://evo.exemplo.test', instancia: 'i', chave: 'c', telefone: '5511999990001' }), false);
  globalThis.fetch = (async () => { throw new Error('rede'); }) as unknown as typeof fetch;
  assert.equal(await I.enviarPausedPelaEvolution({ url: 'https://evo.exemplo.test', instancia: 'i', chave: 'c', telefone: '5511999990001' }), false);
});

// ── a rota ──────────────────────────────────────────────────────────────────────────────────────

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const req = (query: Record<string, string>, login: Record<string, string>) => ({ body: {}, query, params: {}, ip: '1.1.1.1', get: (n: string) => login[n.toLowerCase()] }) as unknown as Request;
const BOM = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };

function falsoChatwoot(conversa: Record<string, unknown> | number = { id: 77, inbox_id: 21, meta: { sender: SENDER } }) {
  const lidas: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (u.endsWith('/api/v1/profile')) return h['access-token'] === 'bom' ? new Response(JSON.stringify({ id: 7, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 2, role: 'agent' }] }), { status: 200 }) : new Response('{}', { status: 401 });
    if (/\/conversations\/\d+$/.test(u)) {
      lidas.push(u);
      return typeof conversa === 'number' ? new Response('{}', { status: conversa }) : new Response(JSON.stringify(conversa), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  return lidas;
}

test('rota: sem contas na chave = 404 «desligado» antes de olhar o login; sem login = 401; conta fora da lista = 404', async () => {
  preparar('clinica-demonstracao', { CHATWOOT_WA_PRESENCA_CONTAS: '' });
  falsoChatwoot();
  const a = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), a as unknown as Response);
  assert.deepEqual([a.codigo, a.corpo], [404, { error: 'desligado' }]);
  preparar();
  falsoChatwoot();
  const sem = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, {}), sem as unknown as Response);
  assert.equal(sem.codigo, 401);
  preparar('clinica-demonstracao', { CHATWOOT_WA_PRESENCA_CONTAS: '9' });
  falsoChatwoot();
  const fora = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), fora as unknown as Response);
  assert.equal(fora.codigo, 404);
});

test('rota: conversa lixo = 400; conversa que o Chatwoot não mostra = 404 e nada é chamado', async () => {
  preparar();
  falsoChatwoot();
  const e = deps();
  portaDaInscricao.deps = () => e.d;
  const lixo = resp();
  await waInscreverHandler(req({ conta: '2', conversa: 'abc' }, BOM), lixo as unknown as Response);
  assert.equal(lixo.codigo, 400);
  falsoChatwoot(404);
  const nao = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), nao as unknown as Response);
  assert.deepEqual([nao.codigo, nao.corpo], [200, { estado: 'conversa' }], 'nunca 404: a tela leria «recurso desligado» e calaria todas as conversas');
  falsoChatwoot(500);
  const ruim = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), ruim as unknown as Response);
  assert.equal(ruim.codigo, 502);
  assert.deepEqual(e.chamadas, []);
});

test('rota: ligada, inscreve pelo telefone DA CONVERSA (nunca do pedido) e a mesma conversa de novo responde sem ler o Chatwoot', async () => {
  preparar();
  const lidas = falsoChatwoot();
  const e = deps();
  portaDaInscricao.deps = () => e.d;
  const r = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77', telefone: '5500000000000' }, BOM), r as unknown as Response);
  assert.deepEqual([r.codigo, r.corpo], [200, { estado: 'inscrito' }]);
  assert.equal(r.cab['Cache-Control'], 'private, no-store');
  assert.equal(e.chamadas[0]!.telefone, '5511999990001', 'o telefone do pedido é ignorado');
  const de_novo = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), de_novo as unknown as Response);
  assert.deepEqual([de_novo.codigo, de_novo.corpo], [200, { estado: 'recente' }]);
  assert.equal(lidas.length, 1, 'a 2ª não leu o Chatwoot');
  assert.equal(e.chamadas.length, 1);
});

test('rota: chave desligada NESTA unidade = 200 «desligado» (não 404: a tela é da conta inteira) e nada é chamado; conversa de caixa oficial = 200 «caixa»', async () => {
  preparar(null);
  falsoChatwoot();
  const e = deps();
  portaDaInscricao.deps = () => e.d;
  const r = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '77' }, BOM), r as unknown as Response);
  assert.deepEqual([r.codigo, r.corpo], [200, { estado: 'desligado' }]);
  preparar();
  falsoChatwoot({ id: 78, inbox_id: 20, meta: { sender: SENDER } });
  const e2 = deps();
  portaDaInscricao.deps = () => e2.d;
  const o = resp();
  await waInscreverHandler(req({ conta: '2', conversa: '78' }, BOM), o as unknown as Response);
  assert.deepEqual([o.codigo, o.corpo], [200, { estado: 'caixa' }]);
  assert.deepEqual(e2.chamadas, []);
});

test('freio por paciente vale ANTES da chamada: dois pedidos juntos do mesmo telefone mandam UMA inscrição', async () => {
  preparar();
  const { d, chamadas, mem } = deps();
  let solta!: () => void;
  const trava = new Promise<void>((ok) => (solta = ok));
  d.enviar = async (o) => (chamadas.push(o), await trava, true);
  const a = I.inscreverNaPresenca(pedido(), d);
  const b = I.inscreverNaPresenca(pedido({ conversa: 78 }), { ...d, mem });
  solta();
  assert.deepEqual((await Promise.all([a, b])).sort(), ['inscrito', 'recente']);
  assert.equal(chamadas.length, 1);
});

test('conversa guardada por prazo curto também quando desligado, sem chave, no teto ou sem telefone; caixa 0 (corpo torto) nunca é guardada', async () => {
  preparar(null);
  const off = deps();
  assert.equal(await I.inscreverNaPresenca(pedido(), off.d), 'desligado');
  assert.equal(I.conversaJaTratada(off.mem, 2, 77, 1_000_000 + 60_000), true);
  assert.equal(I.conversaJaTratada(off.mem, 2, 77, 1_000_000 + 6 * 60_000), false);
  preparar();
  const torto = deps();
  assert.equal(await I.inscreverNaPresenca(pedido({ caixa: 0 }), torto.d), 'caixa');
  assert.equal(I.conversaJaTratada(torto.mem, 2, 77, 1_000_000 + 1000), false, 'caixa 0 não envenena a conversa');
  const sem = deps();
  assert.equal(await I.inscreverNaPresenca(pedido({ sender: { phone_number: null } }), sem.d), 'sem-telefone');
  assert.equal(I.conversaJaTratada(sem.mem, 2, 77, 1_000_000 + 6 * 60_000), false, 'o telefone pode chegar logo: só 5 min');
});
