/**
 * «digitando…» e «online» do número não oficial: o aviso da Evolution (`PRESENCE_UPDATE`) vira o estado da CONVERSA só nas contas da chave, com validade curta; achar a conversa
 * é guardado e limitado; a rota só responde com login e conta da chave. Nomes, telefones e chaves são de mentira.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const P = await import('./chatwoot-wa-presenca.js');
const U = await import('./chatwoot-unidades.js');
const C = await import('../mcp-remoto/chatwoot.js');
const { waPresencaHandler } = await import('../controllers/wa-presenca.controller.js');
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

function preparar(contas: string | null = '2') {
  Object.assign(process.env, AMB);
  if (contas === null) delete process.env.CHATWOOT_WA_PRESENCA_CONTAS;
  else process.env.CHATWOOT_WA_PRESENCA_CONTAS = contas;
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, DEMO as never]);
  C.esquecerContextoDoAmbiente();
  P._esquecerAPresenca();
  _esquecerSessoesConferidas();
}
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in SALVO)) delete process.env[k];
  Object.assign(process.env, SALVO);
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  C.esquecerContextoDoAmbiente();
  P._esquecerAPresenca();
});

const jid = (n: string) => `${n}@s.whatsapp.net`;
const aviso = (presences: Record<string, unknown>, o: Record<string, unknown> = {}) => ({ event: 'presence.update', instance: 'demo-unidade', data: { id: Object.keys(presences)[0], presences }, ...o });

// ── a chave ─────────────────────────────────────────────────────────────────────────────────────

test('chave: vazia = desligada; contas viram ids inteiros sem repetição', () => {
  assert.deepEqual(P.contasDaPresencaWa({}), []);
  assert.deepEqual(P.contasDaPresencaWa({ CHATWOOT_WA_PRESENCA_CONTAS: '' } as NodeJS.ProcessEnv), []);
  assert.deepEqual(P.contasDaPresencaWa({ CHATWOOT_WA_PRESENCA_CONTAS: ' 1, 7,x,7,-3,0' } as NodeJS.ProcessEnv), [1, 7]);
});

// ── o aviso da Evolution ────────────────────────────────────────────────────────────────────────

test('aviso: composing → digitando, recording → gravando, available/paused → online, unavailable → offline; o nome do evento aceita as duas grafias', () => {
  const casos: Array<[string, string]> = [['composing', 'digitando'], ['recording', 'gravando'], ['available', 'online'], ['paused', 'online'], ['unavailable', 'offline']];
  for (const [bruto, esperado] of casos) {
    const r = P.avisosDePresenca(aviso({ [jid('5511999990001')]: { lastKnownPresence: bruto } }));
    assert.deepEqual(r.avisos, [{ instancia: 'demo-unidade', telefone: '5511999990001', estado: esperado }], bruto);
  }
  assert.equal(P.avisosDePresenca(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }, { event: 'PRESENCE_UPDATE' })).avisos.length, 1);
});

test('aviso: outro evento, sem instância ou sem presença não gera nada; `data` em lista vale', () => {
  assert.deepEqual(P.avisosDePresenca({ event: 'messages.update', instance: 'x', data: {} }).avisos, []);
  assert.deepEqual(P.avisosDePresenca(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }, { instance: '' })).avisos, []);
  assert.deepEqual(P.avisosDePresenca(null).avisos, []);
  assert.deepEqual(P.avisosDePresenca({ event: 'presence.update', instance: 'x', data: [{ presences: { [jid('5511999990001')]: { lastKnownPresence: 'composing' } } }] }).avisos.map((a) => a.estado), ['digitando']);
});

test('aviso: grupo, @lid, telefone curto e estado desconhecido ficam de fora (só contados)', () => {
  const corpo = (id: string, presences: Record<string, unknown>) => ({ event: 'presence.update', instance: 'demo-unidade', data: { id, presences } });
  const grupo = P.avisosDePresenca(corpo('12036301234@g.us', { [jid('5511999990001')]: { lastKnownPresence: 'composing' } }));
  assert.deepEqual([grupo.avisos, grupo.descartes.grupo], [[], 1], 'quem digita num grupo nunca vira aviso');
  const lid = P.avisosDePresenca(corpo('99887766@lid', { '99887766@lid': { lastKnownPresence: 'composing' } }));
  assert.deepEqual([lid.avisos, lid.descartes.soLid], [[], 1]);
  const curto = P.avisosDePresenca(corpo(jid('12345'), { [jid('12345')]: { lastKnownPresence: 'composing' } }));
  assert.deepEqual([curto.avisos, curto.descartes.soLid], [[], 1]);
  const estranho = P.avisosDePresenca(corpo(jid('5511999990002'), { [jid('5511999990002')]: { lastKnownPresence: 'dormindo' } }));
  assert.deepEqual([estranho.avisos, estranho.descartes.semEstado], [[], 1]);
});

// ── o estado guardado ───────────────────────────────────────────────────────────────────────────

test('estado: digitando vale 12 s, online 90 s; offline apaga na hora; só a conta pedida aparece', () => {
  const s = new P.PresencaPorConversa();
  s.registrar(2, 10, 'digitando', 1000);
  s.registrar(2, 11, 'online', 1000);
  s.registrar(3, 10, 'gravando', 1000); // outra conta, mesma conversa 10: nunca se mistura
  assert.deepEqual(s.vivas(2, 5000), { 10: 'digitando', 11: 'online' });
  assert.deepEqual(s.vivas(3, 5000), { 10: 'gravando' });
  assert.deepEqual(s.vivas(2, 1000 + 12_000), { 11: 'online' }, 'digitando venceu');
  assert.deepEqual(s.vivas(2, 1000 + 90_000), {}, 'online venceu');
  s.registrar(2, 12, 'digitando', 0);
  s.registrar(2, 12, 'offline', 1);
  assert.deepEqual(s.vivas(2, 2), {});
});

// ── achar a conversa ────────────────────────────────────────────────────────────────────────────

test('achar: guarda o resultado (e o «sem conversa» por menos tempo), junta pedidos iguais e respeita o teto por minuto', async () => {
  let chamadas = 0;
  const porta = { alvo: async (_c: number, t: string) => (chamadas++, t.endsWith('0001') ? { conversa: 55, sourceId: 'x' } : null) };
  const mem = P.novaMemoriaDaPresenca();
  const [a, b] = await Promise.all([P.acharConversa(porta, mem, 21, '5511999990001', 1000), P.acharConversa(porta, mem, 21, '5511999990001', 1000)]);
  assert.deepEqual([a, b], [{ conversa: 55, sourceId: 'x' }, { conversa: 55, sourceId: 'x' }]);
  assert.equal(chamadas, 1, 'dois avisos juntos, uma busca');
  await P.acharConversa(porta, mem, 21, '5511999990001', 2000);
  assert.equal(chamadas, 1, 'guardado');
  await P.acharConversa(porta, mem, 21, '5511999990001', 1000 + 4 * 60_000);
  assert.equal(chamadas, 2, 'passados 3 min a conversa é buscada de novo (o paciente pode ter aberto outra)');
  chamadas = 1; // o resto do teste conta a partir daqui
  assert.equal(await P.acharConversa(porta, mem, 21, '5511999990002', 3000), null);
  assert.equal(await P.acharConversa(porta, mem, 21, '5511999990002', 3000 + 60_000), null);
  assert.equal(chamadas, 2, 'o «sem conversa» fica 2 min');
  await P.acharConversa(porta, mem, 21, '5511999990002', 3000 + 3 * 60_000);
  assert.equal(chamadas, 3);
  const cheia = P.novaMemoriaDaPresenca();
  let n = 0;
  const outra = { alvo: async () => (n++, null) };
  for (let i = 0; i < 8; i++) await P.acharConversa(outra, cheia, 21, `55119999${String(i).padStart(5, '0')}`, 10_000);
  assert.equal(await P.acharConversa(outra, cheia, 21, '5511888880001', 10_000), 'limite', '9ª busca nova no mesmo minuto');
  assert.equal(n, 8);
  assert.notEqual(await P.acharConversa(outra, cheia, 21, '5511888880001', 10_000 + 61_000), 'limite', 'passado o minuto, volta');
});

test('achar: o telefone com e sem o 9 é a mesma pessoa (mesma chave de busca)', async () => {
  let chamadas = 0;
  const porta = { alvo: async () => (chamadas++, { conversa: 7, sourceId: 's' }) };
  const mem = P.novaMemoriaDaPresenca();
  await P.acharConversa(porta, mem, 21, '5511999990001', 1);
  await P.acharConversa(porta, mem, 21, '551199990001', 2);
  assert.equal(chamadas, 1);
});

// ── o webhook ───────────────────────────────────────────────────────────────────────────────────

function deps(porta: { alvo(c: number, t: string): Promise<{ conversa: number; sourceId: string } | null> } | null, agora = () => 1_000_000) {
  const loja = new P.PresencaPorConversa();
  const mem = P.novaMemoriaDaPresenca();
  const usadas: number[] = [];
  return { loja, mem, usadas, d: { env: process.env, agora, porta: (c: number) => (usadas.push(c), porta), mem, loja } };
}
const PORTA = { alvo: async () => ({ conversa: 88, sourceId: 'src' }) };

test('webhook: com a conta na chave guarda o estado da conversa da caixa da instância', async () => {
  preparar('2');
  const { loja, d, usadas } = deps(PORTA);
  const n = await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }), d);
  assert.equal(n, 1);
  assert.deepEqual(usadas, [21], 'a busca é na caixa Evolution da instância, nunca em outra');
  assert.deepEqual(loja.vivas(2, 1_000_001), { 88: 'digitando' });
  await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'unavailable' } }), d);
  assert.deepEqual(loja.vivas(2, 1_000_001), {}, 'offline apaga');
});

test('webhook: DESLIGADO (sem a chave, ou conta fora da lista) não toca no Chatwoot nem guarda nada', async () => {
  for (const contas of [null, '', '1', '9']) {
    preparar(contas);
    const { loja, d, usadas } = deps(PORTA);
    const n = await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }), d);
    assert.equal(n, 0, String(contas));
    assert.deepEqual(usadas, [], 'nem pediu a porta do Chatwoot');
    assert.deepEqual(loja.vivas(2, 1_000_001), {});
  }
});

test('webhook: instância que nenhuma unidade tem é ignorada; evento de outro tipo também', async () => {
  preparar('2');
  const { loja, d, usadas } = deps(PORTA);
  assert.equal(await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }, { instance: 'ninguem' }), d), 0);
  assert.equal(await P.registrarPresencaDoWebhook({ event: 'messages.update', instance: 'demo-unidade', data: { status: 'READ' } }, d), 0);
  assert.deepEqual(usadas, []);
  assert.deepEqual(loja.vivas(2, 1_000_001), {});
});

test('webhook: conversa não achada, Chatwoot fora do ar e teto de buscas não derrubam nem guardam', async () => {
  preparar('2');
  const sem = deps({ alvo: async () => null });
  assert.equal(await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990001')]: { lastKnownPresence: 'composing' } }), sem.d), 0);
  const fora = deps({ alvo: async () => { throw Object.assign(new Error('Chatwoot 500 em GET contacts/search: {"x":"+5511999990001"}'), { status: 500 }); } });
  assert.equal(await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990009')]: { lastKnownPresence: 'composing' } }), fora.d), 0);
  const semPorta = deps(null);
  assert.equal(await P.registrarPresencaDoWebhook(aviso({ [jid('5511999990008')]: { lastKnownPresence: 'composing' } }), semPorta.d), 0);
  const c = P._contadoresDaPresenca();
  assert.equal(c.semConversa, 1);
  assert.equal(c.digitando, 3);
});

test('webhook: corpo torto nunca lança', async () => {
  preparar('2');
  for (const corpo of [undefined, null, 'lixo', 42, { event: 'presence.update' }, { event: 'presence.update', instance: 'demo-unidade', data: { presences: 'x' } }]) {
    assert.equal(await P.registrarPresencaDoWebhook(corpo, deps(PORTA).d), 0);
  }
});

// ── a rota ──────────────────────────────────────────────────────────────────────────────────────

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const req = (query: Record<string, string>, login: Record<string, string>) => ({ body: {}, query, params: {}, ip: '1.1.1.1', get: (n: string) => login[n.toLowerCase()] }) as unknown as Request;
const BOM = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };

function falsoChatwoot() {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (u.endsWith('/api/v1/profile')) {
      return h['access-token'] === 'bom' ? new Response(JSON.stringify({ id: 7, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 2, role: 'agent' }] }), { status: 200 }) : new Response('{}', { status: 401 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
}

test('rota: desligada (sem chave) responde 404 «desligado» sem nem olhar o login; sem cache', async () => {
  for (const contas of [null, '', '9']) {
    preparar(contas);
    falsoChatwoot();
    const r = resp();
    await waPresencaHandler(req({ conta: '2' }, BOM), r as unknown as Response);
    assert.equal(r.codigo, 404, String(contas));
    assert.deepEqual(r.corpo, { error: 'desligado' });
    assert.equal(r.cab['Cache-Control'], 'private, no-store');
  }
});

test('rota: sem login ou com login recusado é 401; conta de que a pessoa não é membro nunca recebe o mapa', async () => {
  preparar('2');
  falsoChatwoot();
  P.presencas.registrar(2, 88, 'digitando', Date.now());
  const sem = resp();
  await waPresencaHandler(req({ conta: '2' }, {}), sem as unknown as Response);
  assert.equal(sem.codigo, 401);
  const ruim = resp();
  await waPresencaHandler(req({ conta: '2' }, { ...BOM, 'x-cw-token': 'ruim' }), ruim as unknown as Response);
  assert.equal(ruim.codigo, 401);
  const outra = resp();
  await waPresencaHandler(req({ conta: '1' }, BOM), outra as unknown as Response);
  assert.ok([400, 403, 404].includes(outra.codigo), String(outra.codigo));
  assert.equal(outra.corpo?.conversas, undefined);
});

test('rota: com login e conta da chave devolve só id da conversa → estado (nada de telefone ou nome)', async () => {
  preparar('2');
  falsoChatwoot();
  P.presencas.registrar(2, 88, 'digitando', Date.now());
  P.presencas.registrar(2, 89, 'online', Date.now());
  P.presencas.registrar(3, 90, 'digitando', Date.now());
  const r = resp();
  await waPresencaHandler(req({ conta: '2' }, BOM), r as unknown as Response);
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo, { conversas: { 88: 'digitando', 89: 'online' } });
});
