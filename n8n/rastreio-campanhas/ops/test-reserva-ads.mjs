// node --test n8n/rastreio-campanhas/ops/test-reserva-ads.mjs
// Roda o CÓDIGO REAL dos nós (Config, reserva, Normalizar) com o Graph simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarReservaAds, FLUXOS_PERMITIDOS, NO_GRAPH, NO_RESERVA } from './reserva-ads.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(resolve(aqui, 'fixtures/araguaina-4-nos.json'), 'utf8'));
const corrigido = aplicarReservaAds(fixture);
const codigoDe = (wf, nome) => wf.nodes.find((n) => n.name === nome).parameters.jsCode;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const ENV = { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade', META_ADS_TOKEN: 'tok-global', META_ADS_TOKEN_REDE: 'tok-rede' };

function configDe(wf, env = ENV) {
  const saida = new Function('$input', '$env', codigoDe(wf, 'Config'))({ all: () => [{ json: {} }] }, env);
  return saida[0].json.cfg;
}

/** Roda um nó Code com `$('Nó')`, `$input` e `this.helpers.httpRequest`. */
async function rodar(codigo, { cfg, contexto, entradas, http, env = ENV }) {
  const dolar = (nome) => ({
    first: () => ({ json: { cfg } }),
    all: () => (nome === 'Contexto do anuncio' ? contexto : [{ json: { cfg } }]),
  });
  const este = { helpers: { httpRequest: http } };
  return new AsyncFunction('$', '$input', '$env', codigo).call(este, dolar, { all: () => entradas }, env);
}

const ERRO = { json: { error: { message: '400 - "{\\"error\\":{\\"message\\":\\"Unsupported get request. Object with ID \'1\' does not exist, cannot be loaded due to missing permissions\\"}}"' } } };
const U = (n) => `https://graph.facebook.com/v23.0/1202562357425301${n}`;
const ctx = (url, ehAnuncio = true) => ({ json: { urlGraph: url, ehAnuncio, referral: {} } });
const ANUNCIO = { id: '120256235742530119', name: 'AN 01', campaign: { id: 'c1', name: '🎯 LEADS', objective: 'OUTCOME_LEADS' }, adset: { id: 's1', name: 'CAMPEÕES DA REDE' } };

test('o fluxo corrigido liga Graph → reserva → Normalizar, sem nó solto', () => {
  assert.deepEqual(corrigido.connections[NO_GRAPH].main[0], [{ node: NO_RESERVA, type: 'main', index: 0 }]);
  assert.deepEqual(corrigido.connections[NO_RESERVA].main[0], [{ node: 'Normalizar atribuicao', type: 'main', index: 0 }]);
  assert.equal(corrigido.nodes.filter((n) => n.name === NO_RESERVA).length, 1);
  assert.equal(JSON.stringify(aplicarReservaAds(corrigido)), JSON.stringify(corrigido)); // idempotente
});

test('Config não leva o token de reserva (o cfg é gravado em todo item e no histórico de execuções)', () => {
  const cfg = configDe(corrigido);
  assert.equal(cfg.tokenAds, 'tok-unidade');
  assert.equal(cfg.tokensReserva, undefined);
  assert.ok(!codigoDe(corrigido, 'Config').includes('REDE'));
});

test('ANTES: anúncio de outra conta volta com erro e a campanha fica vazia', async () => {
  const cfg = configDe(fixture);
  const url = 'https://graph.facebook.com/v23.0/1';
  const norm = await rodar(codigoDe(fixture, 'Normalizar atribuicao'), { cfg, contexto: [ctx(url)], entradas: [ERRO] });
  assert.equal(norm[0].json.atribuicao.campanhaNome, null);
  assert.ok(norm[0].json.atribuicao.erroGraph);
});

test('DEPOIS: o token de reserva resolve e a campanha chega ao Normalizar', async () => {
  const cfg = configDe(corrigido);
  const url = 'https://graph.facebook.com/v23.0/120256235742530119';
  const chamadas = [];
  const http = async (o) => {
    chamadas.push(o);
    if (o.headers.Authorization === 'Bearer tok-rede') return ANUNCIO;
    throw new Error('sem permissão');
  };
  const reserva = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx(url)], entradas: [ERRO], http });
  assert.equal(reserva.length, 1);
  assert.equal(reserva[0].json.campaign.name, '🎯 LEADS');
  const norm = await rodar(codigoDe(corrigido, 'Normalizar atribuicao'), { cfg, contexto: [ctx(url)], entradas: reserva });
  assert.equal(norm[0].json.atribuicao.campanhaNome, '🎯 LEADS');
  assert.equal(norm[0].json.atribuicao.conjuntoNome, 'CAMPEÕES DA REDE');
  assert.equal(norm[0].json.atribuicao.erroGraph, null);
  // o token vai no header, nunca na URL
  assert.ok(chamadas.every((c) => !JSON.stringify({ url: c.url, qs: c.qs }).includes('tok-')));
});

test('PRODUÇÃO 08/12: sem META_ADS_TOKEN_REDE e com o global invalidado, o token da Araguaína resolve o anúncio da rede para outra unidade', async () => {
  // Estado real medido nos serviços do n8n: REDE não existe, META_ADS_TOKEN responde 401 (sessão invalidada) e só o token da Araguaína lê a conta das campanhas da rede.
  const env = { META_ADS_TOKEN_IMPERATRIZ: 'tok-imperatriz', META_ADS_TOKEN_ARAGUAINA: 'tok-araguaina', META_ADS_TOKEN: 'tok-global-vencido' };
  const cfg = { tokenAds: 'tok-imperatriz' }; // o Config da Imperatriz lê META_ADS_TOKEN_IMPERATRIZ
  const url = 'https://graph.facebook.com/v23.0/120256235742530119';
  const quem = [];
  const http = async (o) => {
    quem.push(o.headers.Authorization);
    if (o.headers.Authorization === 'Bearer tok-araguaina') return ANUNCIO;
    throw Object.assign(new Error('Request failed'), { response: { status: 401 } });
  };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx(url)], entradas: [ERRO], http, env });
  assert.equal(saida[0].json.campaign.name, '🎯 LEADS');
  assert.deepEqual(quem, ['Bearer tok-araguaina']); // achou no 1º; não gastou chamada com o token vencido nem repetiu o da própria unidade
  const norm = await rodar(codigoDe(corrigido, 'Normalizar atribuicao'), { cfg, contexto: [ctx(url)], entradas: saida });
  assert.equal(norm[0].json.atribuicao.campanhaNome, '🎯 LEADS');
  assert.equal(norm[0].json.atribuicao.erroGraph, null);
});

test('na própria Araguaína o token da Araguaína não é repetido como reserva', async () => {
  const env = { META_ADS_TOKEN_ARAGUAINA: 'tok-araguaina', META_ADS_TOKEN: 'tok-global-vencido' };
  const quem = [];
  const http = async (o) => { quem.push(o.headers.Authorization); throw new Error('400'); };
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: { tokenAds: 'tok-araguaina' }, contexto: [ctx(U(0))], entradas: [ERRO], http, env });
  assert.deepEqual(quem, ['Bearer tok-global-vencido']);
});

test('item que já voltou bom passa direto, sem chamar o Graph de novo (ordem preservada)', async () => {
  const cfg = configDe(corrigido);
  const bom = { json: { id: '9', name: 'AN 9', campaign: { id: 'c', name: 'C9' } } };
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx(U(1)), ctx(U(2)), ctx(U(3))], entradas: [bom, ERRO, bom], http });
  assert.equal(n, 1);
  assert.deepEqual(saida.map((s) => s.json.id), ['9', ANUNCIO.id, '9']);
});

test('nenhum token de reserva serve: devolve o item ORIGINAL com o erro (comportamento de hoje)', async () => {
  const cfg = configDe(corrigido);
  const http = async () => { throw new Error('400'); };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg, contexto: [ctx(U(0))], entradas: [ERRO], http });
  assert.equal(saida[0], ERRO);
});

test('sem reserva configurada não chama nada; mesmo anúncio repetido no lote consulta uma vez só', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(0))], entradas: [ERRO], http, env: { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade' } });
  assert.equal(n, 0);
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(0)), ctx(U(0))], entradas: [ERRO, ERRO], http });
  assert.equal(n, 1);
});

test('reserva igual ao token da unidade é ignorada (não repete a mesma consulta que falhou)', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(0))], entradas: [ERRO], http, env: { META_ADS_TOKEN_ARAGUAINA: 'tok-unidade', META_ADS_TOKEN: 'tok-unidade' } });
  assert.equal(n, 0);
});

test('recusa fluxo ligado a outro destino (não rearranja o que não conhece)', () => {
  const estranho = JSON.parse(JSON.stringify(fixture));
  estranho.connections[NO_GRAPH].main[0] = [{ node: 'Outro', type: 'main', index: 0 }];
  assert.throws(() => aplicarReservaAds(estranho), /esperava só/);
});

test('post/reel orgânico (ehAnuncio=false) falha no Graph de propósito: não gasta chamada de reserva', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx('u', false)], entradas: [ERRO], http });
  assert.equal(n, 0);
  assert.equal(saida[0], ERRO);
});

test('lista fechada: 17 ids, os mesmos do RESERVA-ADS.md, e qualquer outro é recusado (Caxias, Petrópolis, Trauma, Magalhães, fluxo novo)', () => {
  assert.equal(Object.keys(FLUXOS_PERMITIDOS).length, 17);
  const readme = readFileSync(resolve(aqui, 'RESERVA-ADS.md'), 'utf8');
  const secao = readme.split('Rastreio (17)')[1] ?? '';
  for (const id of Object.keys(FLUXOS_PERMITIDOS)) assert.ok(secao.includes(id), `${id} não está no RESERVA-ADS.md`);
  const com = (id, name) => ({ ...JSON.parse(JSON.stringify(fixture)), id, name });
  for (const [id, nome] of [['2p7jyjdK5bu4J3iX', 'DD · Rastreio CTWA · Instituto Trauma'], ['cZZa95zy5u50SFAt', 'DD · Rastreio CTWA · Magalhães Advocacia'],
    ['VeNPwjuOIYgbapdV', 'DD · Rastreio CTWA · Petrópolis'], ['P4H8290pOc1eoiw5', 'DD · Rastreio CTWA · Timbó'], ['idDeCaxiasQualquer', 'DD · Rastreio CTWA · Caxias'], ['__proto__', 'x'], [undefined, 'sem id']]) {
    assert.throws(() => aplicarReservaAds(com(id, nome)), /fora da lista fechada/, nome);
  }
  for (const id of Object.keys(FLUXOS_PERMITIDOS)) assert.doesNotThrow(() => aplicarReservaAds(com(id, 'DD · Rastreio CTWA · x')), id);
});

/** n8n de mentira: o PUT reativa o fluxo (como o README do rastreio descreve), POST /deactivate para. */
function n8nFalso(fluxos, { falhaDeactivate = false, putParaDeAtivo = false } = {}) {
  const vivo = Object.fromEntries(fluxos.map(({ id, updatedAt, active }) => [id, { updatedAt, active }]));
  const chamadas = [];
  const fetchImpl = async (url, o = {}) => {
    const [, id, acao] = url.match(/workflows\/([^/]+)(?:\/(\w+))?$/);
    const metodo = o.method || 'GET';
    chamadas.push(`${metodo} ${id}${acao ? '/' + acao : ''}`);
    const ok = (corpo) => ({ ok: true, status: 200, json: async () => corpo });
    if (metodo === 'PUT') { vivo[id].active = putParaDeAtivo ? false : true; return ok({ id, active: vivo[id].active }); }
    if (acao === 'deactivate') { if (falhaDeactivate) return { ok: false, status: 500, json: async () => ({}) }; vivo[id].active = false; return ok({ id, active: false }); }
    return ok({ id, ...vivo[id] });
  };
  return { fetchImpl, chamadas, vivo };
}
const fluxo = (id, updatedAt, active) => ({ id, name: id, updatedAt, active, nodes: [], connections: {}, settings: { executionOrder: 'v1', binaryMode: 'x' } });
const par = (f, atualizadoNaExport = f.updatedAt) => ({ original: { ...f, updatedAt: atualizadoNaExport }, novo: { ...f } });
const OPC = { base: 'http://n8n/api/v1', chave: 'k' };

test('aplicarNoN8n: recusa exportação SEM updatedAt (a de producao/ não tem), sem chamar o n8n', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('a', '2026-12-01', true);
  const { fetchImpl, chamadas } = n8nFalso([f]);
  const semData = par(f); delete semData.original.updatedAt;
  await assert.rejects(aplicarNoN8n([semData], { ...OPC, fetchImpl }), /não tem updatedAt/);
  assert.deepEqual(chamadas, []);
});

test('aplicarNoN8n: lote validado antes do 1º PUT; fluxo editado depois da exportação aborta tudo', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const a = fluxo('a', '2026-12-01', true); const b = fluxo('b', '2026-12-02', true);
  const { fetchImpl, chamadas } = n8nFalso([a, b]);
  await assert.rejects(aplicarNoN8n([par(a), par(b, '2026-11-30')], { ...OPC, fetchImpl }), /editado no n8n/);
  assert.ok(!chamadas.some((c) => c.startsWith('PUT')));
  chamadas.length = 0;
  assert.deepEqual(await aplicarNoN8n([par(a), par(b)], { ...OPC, fetchImpl }), ['a', 'b']);
  assert.deepEqual(chamadas.slice(0, 2), ['GET a', 'GET b']); // todos os GET antes do 1º PUT
  await assert.rejects(aplicarNoN8n([par(a)], { ...OPC, fetchImpl, chave: '' }), /exige N8N_API_URL/);
});

test('aplicarNoN8n: fluxo que estava PARADO volta a ficar parado; o ativo continua ativo', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const parado = fluxo('porto', '2026-12-01', false); const ativo = fluxo('canaa', '2026-12-01', true);
  const n8n = n8nFalso([parado, ativo]);
  // por padrão fluxo parado é RECUSADO antes de qualquer PUT (ativar/desativar mexe na inscrição do app na Meta)
  await assert.rejects(aplicarNoN8n([par(parado), par(ativo)], { ...OPC, fetchImpl: n8n.fetchImpl }), /PARADO.*porto/);
  assert.ok(!n8n.chamadas.some((c) => c.startsWith('PUT') || c.includes('deactivate')));
  await aplicarNoN8n([par(parado), par(ativo)], { ...OPC, fetchImpl: n8n.fetchImpl, incluirParados: true });
  assert.equal(n8n.vivo.porto.active, false);
  assert.equal(n8n.vivo.canaa.active, true);
  assert.ok(n8n.chamadas.includes('POST porto/deactivate'));
  assert.ok(!n8n.chamadas.includes('POST canaa/deactivate'));
});

test('aplicarNoN8n: não consegue parar de novo → erro alto com o nome do fluxo; ativo que ficou parado também', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const parado = fluxo('serra', '2026-12-01', false);
  await assert.rejects(aplicarNoN8n([par(parado)], { ...OPC, fetchImpl: n8nFalso([parado], { falhaDeactivate: true }).fetchImpl, incluirParados: true }), /serra.*estava PARADO/);
  const ativo = fluxo('salto', '2026-12-01', true);
  await assert.rejects(aplicarNoN8n([par(ativo)], { ...OPC, fetchImpl: n8nFalso([ativo], { putParaDeAtivo: true }).fetchImpl }), /salto.*estava ATIVO e ficou parado/);
});

test('aplicarNoN8n: PUT com erro HTTP diz em que pé o fluxo ficou (pode ter salvo e parado)', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('bebedouro', '2026-12-01', true);
  let salvou = false; // antes do PUT o fluxo está ativo; o PUT salva, falha na reativação e deixa o fluxo parado
  const fetchImpl = async (url, o = {}) => {
    if (o.method === 'PUT') { salvou = true; return { ok: false, status: 400, json: async () => ({}) }; }
    return { ok: true, status: 200, json: async () => ({ id: 'bebedouro', updatedAt: '2026-12-01', active: !salvou }) };
  };
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl }), /HTTP 400.*PODE ter sido salvo.*antes: active=true; agora: active=false/);
});

test('nó de reserva: qualquer exceção inesperada devolve o lote INTACTO (não vira um item de erro)', async () => {
  const entradas = [{ json: { id: '9' } }, ERRO, { json: { id: '8' } }];
  const quebrado = async () => rodar(codigoDe(corrigido, NO_RESERVA), { cfg: null, contexto: [], entradas, http: async () => ANUNCIO });
  const saida = await quebrado();
  assert.deepEqual(saida.map((x) => x.json.id ?? 'erro'), ['9', 'erro', '8']);
  // cfg nulo: o motivo é o TypeError real do acesso a cfg.tokenAds, o mesmo em todos os itens
  const motivos = new Set(saida.map((x) => x.json.reservaErro));
  assert.equal(motivos.size, 1);
  assert.match([...motivos][0], /^Cannot read propert(y|ies) of null.*tokenAds/);
  assert.equal(saida[1].json.error, ERRO.json.error); // o erro original continua lá
});

test('campos do Graph com aspas ou barra no fluxo não quebram o código gerado (literal JSON)', () => {
  const estranho = JSON.parse(JSON.stringify(fixture));
  const p = estranho.nodes.find((n) => n.name === NO_GRAPH).parameters.queryParameters.parameters.find((x) => x.name === 'fields');
  p.value = "id,name'\\x\nz";
  const novo = aplicarReservaAds(estranho);
  assert.doesNotThrow(() => new AsyncFunction('$', '$input', '$env', codigoDe(novo, NO_RESERVA)));
});

test('aplicarNoN8n: GET sem `active` → recusa (não dá para devolver ao estado de antes)', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('a', '2026-12-01', true);
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ id: 'a', updatedAt: '2026-12-01' }) });
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl }), /não trouxe `active`/);
});

test('o token da rede só vai a URL de anúncio por id numérico do Graph (source_id estranho não vira consulta autenticada)', async () => {
  let n = 0;
  const http = async () => { n += 1; return ANUNCIO; };
  for (const url of ['https://graph.facebook.com/v23.0/me/adaccounts', 'https://graph.facebook.com/v23.0/123?fields=x', 'https://evil.example/v23.0/123', 'https://graph.facebook.com/v23.0/../me', 'u']) {
    await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(url)], entradas: [ERRO], http });
  }
  assert.equal(n, 0);
  await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(5))], entradas: [ERRO], http });
  assert.equal(n, 1);
});

test('sem this.helpers.httpRequest neste n8n: lote intacto e o motivo aparece em cada item (não é no-op invisível)', async () => {
  const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(1))], entradas: [ERRO], http: undefined });
  assert.equal(saida.length, 1);
  assert.match(saida[0].json.reservaErro, /sem this\.helpers\.httpRequest/);
});

test('fields do Graph como expressão do n8n: recusa em vez de gerar consulta inválida', () => {
  const expr = JSON.parse(JSON.stringify(fixture));
  expr.nodes.find((n) => n.name === NO_GRAPH).parameters.queryParameters.parameters.find((x) => x.name === 'fields').value = '={{ $json.campos }}';
  assert.throws(() => aplicarReservaAds(expr), /expressão do n8n/);
});

test('aplicarNoN8n: avisa as settings que a API pública descarta; GET de confirmação que falha não esconde o PUT já feito', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('canaa', '2026-12-01', true);
  const avisos = [];
  const n8n = n8nFalso([f]);
  await aplicarNoN8n([par(f)], { ...OPC, fetchImpl: n8n.fetchImpl, aviso: (m) => avisos.push(m) });
  assert.match(avisos[0], /binaryMode/);
  // PUT 200 sem corpo e GET seguinte quebra: erro lista o fluxo em "já aplicados" e diz que não confirmou
  let chamadasGet = 0;
  const fetchImpl = async (url, o = {}) => {
    if (o.method === 'PUT') return { ok: true, status: 200, json: async () => ({}) };
    chamadasGet += 1;
    if (chamadasGet > 1) throw new Error('timeout');
    return { ok: true, status: 200, json: async () => ({ id: 'canaa', updatedAt: '2026-12-01', active: true }) };
  };
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl, aviso: () => {} }), /não consegui confirmar o estado.*já aplicados: canaa/);
});

test('rede cai no 2º PUT de 3: o erro nomeia o fluxo, lista o já aplicado e diz em que pé ele ficou (repro do sênior)', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const fluxos = ['a', 'b', 'c'].map((id) => fluxo(id, 'u' + id, true));
  let puts = 0;
  const fetchImpl = async (url, o = {}) => {
    if (o.method === 'PUT') { puts += 1; if (puts === 2) throw new TypeError('fetch failed'); return { ok: true, status: 200, json: async () => ({ active: true }) }; }
    const id = url.split('/').pop();
    return { ok: true, status: 200, json: async () => ({ ...fluxos.find((f) => f.id === id), updatedAt: 'u' + id }) };
  };
  await assert.rejects(aplicarNoN8n(fluxos.map((f) => par(f, 'u' + f.id)), { ...OPC, fetchImpl, aviso: () => {} }), (e) => {
    assert.match(e.message, /b \(b\)/);
    assert.match(e.message, /falha de rede no PUT \(fetch failed\)/);
    assert.match(e.message, /PODE ter chegado ao n8n \(antes: active=true; agora: active=true, updatedAt=ub\)/);
    assert.match(e.message, /já aplicados: a$/);
    return true;
  });
  assert.equal(puts, 2); // não tentou o 3º
});

test('rede cai no /deactivate de fluxo parado, e também no GET da 1ª fase: mensagens com o nome do fluxo e o estado', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('serra', '2026-12-01', false);
  const n8n = n8nFalso([f]);
  const fetchImpl = async (url, o = {}) => { if (url.endsWith('/deactivate')) throw new TypeError('fetch failed'); return n8n.fetchImpl(url, o); };
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl, incluirParados: true }), (e) => {
    assert.match(e.message, /serra \(serra\): estava PARADO.*falha de rede: fetch failed.*antes: active=false; agora: active=true.*Pare à mão.*já aplicados: serra/);
    return true;
  });
  const g = fluxo('g', '2026-12-01', true);
  await assert.rejects(aplicarNoN8n([par(g)], { ...OPC, fetchImpl: async () => { throw new TypeError('fetch failed'); } }), /GET g \(g\): falha de rede \(fetch failed\)\. Nada foi aplicado/);
});

test('erro do Graph com response.status (400/190) vai ao log como número, sem URL nem token', async () => {
  const linhas = [];
  const antes = console.log;
  console.log = (...a) => linhas.push(a.join(' '));
  try {
    const http = async () => { const e = new Error('Request failed https://graph.facebook.com/x?access_token=SEGREDO'); e.response = { status: 400 }; throw e; };
    const saida = await rodar(codigoDe(corrigido, NO_RESERVA), { cfg: configDe(corrigido), contexto: [ctx(U(7))], entradas: [ERRO], http });
    assert.equal(saida[0], ERRO);
  } finally { console.log = antes; }
  assert.equal(linhas.length, 1);
  assert.match(linhas[0], /erros: reserva1=400, reserva2=400\)/);
  assert.ok(!/SEGREDO|graph\.facebook/.test(linhas[0]));
});

test('CLI --so <id>: gera/aplica só um fluxo; id fora da lista ou ausente da pasta é recusado', () => {
  const raiz = mkdtempSync(resolve(tmpdir(), 'reserva-so-'));
  const entrada = resolve(raiz, 'exp'); mkdirSync(entrada);
  for (const id of ['2bBAZljomcdn72n5', 'kyUteT0dasgmOWfd']) writeFileSync(resolve(entrada, `${id}.json`), JSON.stringify({ ...fixture, id }));
  const cli = (...args) => execFileSync(process.execPath, [resolve(aqui, 'reserva-ads.mjs'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const saida = resolve(raiz, 'novo');
  cli('--entrada', entrada, '--saida', saida, '--so', 'kyUteT0dasgmOWfd');
  assert.deepEqual(readdirSync(saida), ['kyUteT0dasgmOWfd.json']);
  // --so isola o fluxo ANTES do patch: um arquivo estranho na pasta não impede aplicar o escolhido
  writeFileSync(resolve(entrada, 'estranho.json'), JSON.stringify({ ...fixture, id: 'VeNPwjuOIYgbapdV', name: 'DD · Rastreio CTWA · Petrópolis' }));
  cli('--entrada', entrada, '--saida', resolve(raiz, 'novo2'), '--so', '2bBAZljomcdn72n5');
  assert.deepEqual(readdirSync(resolve(raiz, 'novo2')), ['2bBAZljomcdn72n5.json']);
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'novo3')), (e) => /fora da lista fechada/.test(String(e.stderr))); // sem --so a pasta inteira precisa passar
  // flag desconhecida ou --so=<id> (forma não suportada) nunca vira "aplica tudo"
  for (const ruim of ['--so=kyUteT0dasgmOWfd', '--put-tudo']) {
    assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'y' + ruim.length), ruim), (e) => /argumento desconhecido/.test(String(e.stderr)));
  }
  // flag sem valor nunca vira "aplica tudo"
  for (const args of [['--so'], ['--so', '--put']]) {
    assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'nx'), ...args), (e) => /--so precisa de um valor/.test(String(e.stderr)));
  }
  for (const [so, re] of [['2p7jyjdK5bu4J3iX', /não é um dos 17/], ['byDObl5viTi7f0Su', /não está na pasta/]]) {
    assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'x-' + so), '--so', so), (e) => re.test(String(e.stderr)));
  }
});

test('estado desconhecido aparece como DESCONHECIDO (não "active=undefined"); GET com corpo que não é JSON cita o fluxo; todo pedido leva signal de prazo', async () => {
  const { aplicarNoN8n } = await import('../../lib-n8n-put.mjs');
  const f = fluxo('imperatriz', '2026-12-01', true);
  let sinais = 0;
  const fetchImpl = async (url, o = {}) => {
    if (o.signal) sinais += 1;
    if (o.method === 'PUT') throw new TypeError('fetch failed');
    if (sinais > 1) throw new TypeError('fetch failed'); // a leitura de diagnóstico também cai
    return { ok: true, status: 200, json: async () => ({ id: 'imperatriz', updatedAt: '2026-12-01', active: true }) };
  };
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl, aviso: () => {} }), /estado ATUAL DESCONHECIDO/);
  assert.ok(sinais >= 3);
  const html = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  await assert.rejects(aplicarNoN8n([par(f)], { ...OPC, fetchImpl: html }), /GET imperatriz \(imperatriz\): a resposta não é JSON\. Nada foi aplicado/);
});
