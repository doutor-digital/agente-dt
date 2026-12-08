// node --test n8n/rastreio-campanhas/ops/test-preencher-campanha-vazia.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { montarPreenchimento, candidatos, lerLeads, CHAVES } from './preencher-campanha-vazia.mjs';

const ids = { anuncioId: 1, campanha: 2, conjunto: 3, anuncio: 4, utmCampaign: 5, utmContent: 6, utmTerm: 7 };
const cartao = (campos) => ({ id: 99, custom_fields_values: Object.entries(campos).map(([k, v]) => ({ field_id: ids[k], values: [{ value: v }] })) });
const ANUNCIOS = { 111: { name: 'AD05', campaign: { id: 'c', name: '🎯 BALSAS | LEADS' }, adset: { id: 's', name: 'ABERTO' } }, 222: null };

test('preenche os 6 campos do nome quando o cartão tem só o ID do anúncio', () => {
  const d = montarPreenchimento(cartao({ anuncioId: '111' }), ids, ANUNCIOS);
  assert.deepEqual(d.campos, CHAVES);
  assert.deepEqual(d.patch.custom_fields_values.find((f) => f.field_id === ids.campanha), { field_id: 2, values: [{ value: '🎯 BALSAS | LEADS' }] });
  assert.deepEqual(d.patch.custom_fields_values.find((f) => f.field_id === ids.utmTerm).values, [{ value: 'ABERTO' }]);
});

test('first-touch: campo que já tem valor nunca entra no PATCH', () => {
  const d = montarPreenchimento(cartao({ anuncioId: '111', utmContent: 'ja-tinha', utmTerm: 'x' }), ids, ANUNCIOS);
  assert.deepEqual(d.campos, ['campanha', 'conjunto', 'anuncio', 'utmCampaign']);
});

test('cartão que já tem campanha, sem ID de anúncio, ou anúncio não resolvido: não escreve nada', () => {
  assert.equal(montarPreenchimento(cartao({ anuncioId: '111', campanha: 'X' }), ids, ANUNCIOS).patch, undefined);
  assert.equal(montarPreenchimento(cartao({}), ids, ANUNCIOS).motivo, 'sem ID do anúncio no cartão');
  assert.equal(montarPreenchimento(cartao({ anuncioId: '222' }), ids, ANUNCIOS).motivo, 'anúncio não resolvido no Graph');
  assert.equal(montarPreenchimento(cartao({ anuncioId: '333' }), ids, ANUNCIOS).motivo, 'anúncio não resolvido no Graph');
});

test('candidatos = ID do anúncio preenchido e campanha vazia (o orgânico, sem anúncio, nunca entra)', () => {
  const L = [cartao({ anuncioId: '111' }), cartao({ anuncioId: '111', campanha: 'ok' }), cartao({}), cartao({ origem: 'x' })];
  assert.equal(candidatos(L, ids).length, 1);
});

test('lerLeads só faz GET, pagina e manda o token no header', async () => {
  const chamadas = [];
  const pag = (n) => ({ _embedded: { leads: Array.from({ length: n }, (_, i) => ({ id: i })) } });
  const fetchImpl = async (url, o = {}) => {
    chamadas.push({ url, metodo: o.method || 'GET', auth: o.headers.Authorization });
    return chamadas.length === 1 ? { ok: true, status: 200, json: async () => pag(250) } : { ok: true, status: 200, json: async () => pag(3) };
  };
  const L = await lerLeads({ subdominio: 'x', token: 'tok', desdeUnix: 1, fetchImpl, esperaMs: 0 });
  assert.equal(L.length, 253);
  assert.ok(chamadas.every((c) => c.metodo === 'GET' && c.auth === 'Bearer tok' && !c.url.includes('tok')));
});

test('o modo padrão é SECO: sem --gravar o CLI não faz PATCH (recusa unidade fora das 3 e exige arquivo de token)', async () => {
  const { execFileSync } = await import('node:child_process');
  const cli = (...a) => execFileSync(process.execPath, [new URL('./preencher-campanha-vazia.mjs', import.meta.url).pathname, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.throws(() => cli('--unidade', 'maraba', '--token-arquivo', '/x'), (e) => /precisa ser uma de/.test(String(e.stderr)));
  assert.throws(() => cli('--unidade', 'balsas'), (e) => /--token-arquivo é obrigatório/.test(String(e.stderr)));
  assert.throws(() => cli('--unidade', 'balsas', '--gravar=1', '--token-arquivo', '/x'), (e) => /argumento desconhecido/.test(String(e.stderr)));
});
