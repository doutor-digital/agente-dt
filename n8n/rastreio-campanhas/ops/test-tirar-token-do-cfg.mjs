// node --test 'n8n/rastreio-campanhas/ops/test-*.mjs'  (Node 22)
// Roda o CÓDIGO REAL dos nós (Config, expressão do Graph, log de falha) de um fluxo vivo exportado em 08/12.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { semTokenNoCfg, FLUXOS_PERMITIDOS, NO_GRAPH, NO_LOG_FALHA, REGEX_SEGREDO } from './tirar-token-do-cfg.mjs';
import { CODIGO_RESERVA, NO_RESERVA, aplicarReservaAds } from './reserva-ads.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const viva = JSON.parse(readFileSync(resolve(aqui, 'fixtures/imperatriz-3-nos-viva.json'), 'utf8'));
const novo = semTokenNoCfg(viva);
const no = (wf, nome) => wf.nodes.find((n) => n.name === nome);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const SEGREDO = 'EAAsegredo-de-teste-0123456789';
const ENV = { META_ADS_TOKEN_IMPERATRIZ: SEGREDO, META_ADS_TOKEN: 'tok-global' };

const configDe = (wf, env = ENV) => new Function('$input', '$env', no(wf, 'Config').parameters.jsCode)({ all: () => [{ json: {} }] }, env)[0].json.cfg;
/** Avalia uma expressão do n8n («={{ ... }}») com $env/$json simulados. */
const avaliar = (expr, ctx) => new Function('$', '$json', '$env', `return ${expr.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '')};`)(ctx.dolar, ctx.json, ctx.env);

test('lista fechada: 21 fluxos; qualquer outro id é recusado', () => {
  assert.equal(Object.keys(FLUXOS_PERMITIDOS).length, 21);
  assert.throws(() => semTokenNoCfg({ ...viva, id: 'idQualquer' }), /fora da lista fechada/);
  assert.throws(() => semTokenNoCfg({ ...viva, id: '__proto__' }), /fora da lista fechada/);
});

test('ANTES: o token estava no cfg (e portanto em todo item e no histórico de execuções)', () => {
  assert.equal(configDe(viva).tokenAds, SEGREDO);
});

test('DEPOIS: o cfg não tem tokenAds, nem em chave nenhuma, e o resto do cfg não mudou', () => {
  const antes = configDe(viva);
  const depois = configDe(novo);
  assert.ok(!JSON.stringify(depois).includes(SEGREDO));
  assert.ok(!('tokenAds' in depois));
  const { tokenAds, ...resto } = antes;
  assert.deepEqual(depois, resto);
});

test('o nó do Graph lê o MESMO token da unidade direto do $env (sem passar por item) e cai no global como antes', () => {
  const v = no(novo, NO_GRAPH).parameters.queryParameters.parameters.find((p) => p.name === 'access_token').value;
  assert.equal(v, "={{ $env.META_ADS_TOKEN_IMPERATRIZ || $env.META_ADS_TOKEN || '' }}");
  const lerToken = (env) => avaliar(v, { env, json: { cfg: {} }, dolar: () => ({}) });
  assert.equal(lerToken(ENV), SEGREDO);
  assert.equal(lerToken({ META_ADS_TOKEN: 'tok-global' }), 'tok-global'); // sem env própria: o global, igual a antes
  assert.equal(lerToken({}), '');
  assert.equal(avaliar(no(viva, NO_GRAPH).parameters.queryParameters.parameters.find((p) => p.name === 'access_token').value, { env: ENV, json: { cfg: configDe(viva) }, dolar: () => ({}) }), SEGREDO); // o de antes dava o mesmo valor
});

test('log de falha: o item que falhou carrega o cfg, e o token NÃO vai ao ctwa_logs; o resto do payload fica', () => {
  const dolar = () => ({ first: () => ({ json: { wamid: 'w1', telefone: '55', leadId: 7 } }) });
  const falhou = { error: { message: 'HTTP 400' }, cfg: { tokenAds: SEGREDO, kommoSubdomain: 'x', aninhado: { accessToken: SEGREDO, api_key: SEGREDO, kommo_secret: SEGREDO } }, headers: { Authorization: `Bearer ${SEGREDO}` }, leadId: 7, secretaria: 'ok' };
  const rodar = (wf) => avaliar(no(wf, NO_LOG_FALHA).parameters.options.queryReplacement, { env: ENV, json: falhou, dolar });
  const [, , , detalhe, payload] = rodar(novo);
  assert.ok(!payload.includes(SEGREDO));
  assert.equal(detalhe, 'HTTP 400');
  const p = JSON.parse(payload);
  assert.equal(p.cfg.kommoSubdomain, 'x');
  assert.equal(p.leadId, 7);
  assert.equal(p.secretaria, 'ok'); // palavra comum que só CONTÉM «secret» não é segredo
  assert.ok(rodar(viva)[4].includes(SEGREDO)); // ANTES vazava
});

test('o regex pega nomes de segredo e NÃO pega palavras comuns', () => {
  const re = new Function(`return ${REGEX_SEGREDO}`)();
  for (const k of ['token', 'tokenAds', 'access_token', 'accessToken', 'Authorization', 'apiKey', 'api_key', 'secret', 'META_ADS_TOKEN_TRAUMA', 'kommo_secret', 'password', 'senha', 'kommoToken', 'refreshToken', 'webhookSecret', 'x-api-key', 'x-token-meta']) assert.ok(re.test(k), k);
  for (const k of ['secretaria', 'tokenizer', 'campanha', 'cfg', 'leadId', 'segredoDeJustica', 'Secretario', 'secretaria_municipal']) assert.ok(!re.test(k), k);
});

test('é idempotente e não toca em nenhum outro nó', () => {
  assert.equal(JSON.stringify(semTokenNoCfg(novo)), JSON.stringify(novo));
  const f = { ...viva, nodes: [...viva.nodes, { name: 'Outro', parameters: { x: 'abc' } }] };
  assert.deepEqual(no(semTokenNoCfg(f), 'Outro'), { name: 'Outro', parameters: { x: 'abc' } });
});

test('recusa fluxo diferente do esperado (não adivinha)', () => {
  const semParam = JSON.parse(JSON.stringify(viva));
  no(semParam, NO_GRAPH).parameters.queryParameters.parameters = [];
  assert.throws(() => semTokenNoCfg(semParam), /sem o parâmetro access_token/);
  const estranho = JSON.parse(JSON.stringify(viva));
  no(estranho, 'Config').parameters.jsCode = no(estranho, 'Config').parameters.jsCode.replace(/tokenAds: .*,/, "tokenAds: $env.OUTRA || '',");
  assert.throws(() => semTokenNoCfg(estranho), /expressão inesperada/);
  const semLog = JSON.parse(JSON.stringify(viva));
  semLog.nodes = semLog.nodes.filter((n) => n.name !== NO_LOG_FALHA);
  assert.throws(() => semTokenNoCfg(semLog), /nó não encontrado/);
});

test('nó de reserva (reserva-ads.mjs) que lia cfg.tokenAds passa a ler o $env e continua não repetindo o token da unidade', async () => {
  const f = JSON.parse(JSON.stringify(viva));
  f.nodes.push({ name: NO_RESERVA, parameters: { jsCode: CODIGO_RESERVA.replace('__FIELDS__', () => '"id,name"') } });
  const p = semTokenNoCfg(f);
  const codigo = no(p, NO_RESERVA).parameters.jsCode;
  assert.ok(!codigo.includes('tokenAds'));
  const tentados = [];
  const http = async (o) => { tentados.push(o.headers.Authorization); throw new Error('400'); };
  const cfg = configDe(p, { ...ENV, META_ADS_TOKEN_ARAGUAINA: 'tok-ara' });
  const dolar = (nome) => ({ first: () => ({ json: { cfg } }), all: () => (nome === 'Contexto do anuncio' ? [{ json: { urlGraph: 'https://graph.facebook.com/v23.0/1', ehAnuncio: true } }] : [{ json: { cfg } }]) });
  await new AsyncFunction('$', '$input', '$env', codigo).call({ helpers: { httpRequest: http } }, dolar, { all: () => [{ json: { error: { message: 'x' } } }] }, { ...ENV, META_ADS_TOKEN_ARAGUAINA: 'tok-ara' });
  assert.ok(tentados.includes('Bearer tok-global'), 'o nó de reserva continua rodando');
  assert.ok(!tentados.includes(`Bearer ${SEGREDO}`), 'o token da própria unidade não é repetido como reserva');
});

test('CLI: gera só o fluxo de --so; recusa id fora da lista e pasta igual', () => {
  const raiz = mkdtempSync(resolve(tmpdir(), 'sem-token-'));
  const entrada = resolve(raiz, 'exp'); mkdirSync(entrada);
  writeFileSync(resolve(entrada, 'a.json'), JSON.stringify(viva));
  const cli = (...a) => execFileSync(process.execPath, [resolve(aqui, 'tirar-token-do-cfg.mjs'), ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  cli('--entrada', entrada, '--saida', resolve(raiz, 'novo'), '--so', '4T4HALkkLJtcNAY1');
  assert.deepEqual(readdirSync(resolve(raiz, 'novo')), ['a.json']);
  assert.ok(!readFileSync(resolve(raiz, 'novo/a.json'), 'utf8').includes('cfg.tokenAds'));
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'x'), '--so', 'naoExiste'), (e) => /não é um dos 21/.test(String(e.stderr)));
  assert.throws(() => cli('--entrada', entrada, '--saida', entrada), (e) => /DIFERENTES/.test(String(e.stderr)));
  assert.throws(() => cli('--entrada', entrada, '--saida', resolve(raiz, 'y'), '--so=4T4HALkkLJtcNAY1'), (e) => /argumento desconhecido/.test(String(e.stderr)));
});

test('valor com cara de token da Meta sai do texto mesmo com chave de outro nome (URL de erro com access_token=)', () => {
  const dolar = () => ({ first: () => ({ json: { wamid: 'w', telefone: 't', leadId: 1 } }) });
  const TOKEN_REAL = 'EAABsbCS1iHgBOabcdefghij0123456789ZZ'; // formato real da Meta: só letras e números
  const falhou = { error: { message: 'x' }, request: { url: `https://graph.facebook.com/v23.0/1?access_token=${TOKEN_REAL}&fields=id` }, ok: 'texto normal' };
  const [, , , , payload] = avaliar(no(novo, NO_LOG_FALHA).parameters.options.queryReplacement, { env: ENV, json: falhou, dolar });
  assert.ok(!payload.includes(TOKEN_REAL));
  assert.match(payload, /access_token=\[token\]&fields=id/);
  assert.equal(JSON.parse(payload).ok, 'texto normal');
});

test('o comentário antigo do tokenAds sai junto: o Config não fica com explicação de um campo que não existe', () => {
  const js = no(novo, 'Config').parameters.jsCode;
  assert.ok(!js.includes('Token de leitura de Ads'));
  assert.equal(js.match(/tokenAds/g).length, 1); // só o comentário novo
});

test('ordem com o reserva-ads.mjs: ele aceita o fluxo já limpo; aplicado depois, rodar este de novo faz o nó de reserva ler o $env', () => {
  const quatro = JSON.parse(readFileSync(resolve(aqui, 'fixtures/araguaina-4-nos.json'), 'utf8'));
  quatro.nodes.push(no(viva, NO_LOG_FALHA));
  const limpo = semTokenNoCfg(quatro);
  const comReserva = aplicarReservaAds(limpo); // antes lançava «Config sem tokenAds»
  assert.ok(no(comReserva, NO_RESERVA).parameters.jsCode.includes('cfg.tokenAds'));
  const final = semTokenNoCfg(comReserva);
  assert.ok(!no(final, NO_RESERVA).parameters.jsCode.includes('tokenAds'));
});
