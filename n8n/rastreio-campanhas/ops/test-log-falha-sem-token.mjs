// node --test 'n8n/rastreio-campanhas/ops/test-*.mjs'
// O log de falha («Log — falha na Kommo») não pode gravar segredo no ctwa_logs (achado 08/12: id 230136, cfg.tokenAds em texto puro).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const pasta = resolve(aqui, 'unidades');
const arquivos = readdirSync(pasta).filter((f) => f.endsWith('.json'));
const SEGREDO = 'EAAsegredo-de-teste-0123456789';

/** Executa a expressão REAL do nó (sem o «=» e as chaves {{ }}) com $ e $json simulados; devolve [wamid, telefone, leadId, detalhe, payload]. */
function rodarExpressao(expr, json) {
  const corpo = expr.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
  const dolar = () => ({ first: () => ({ json: { wamid: 'w1', telefone: '55', leadId: 7 } }) });
  return new Function('$', '$json', `return ${corpo};`)(dolar, json);
}

test('há unidades geradas para conferir', () => assert.ok(arquivos.length >= 10));

for (const arq of arquivos) {
  test(`${arq}: o payload do log de falha não leva token nem segredo, e leva o resto`, () => {
    const wf = JSON.parse(readFileSync(resolve(pasta, arq), 'utf8'));
    const no = wf.nodes.find((n) => n.name === 'Log — falha na Kommo');
    assert.ok(no, 'nó do log de falha não encontrado');
    // $json de um nó HTTP que falhou com continueRegularOutput: o item de entrada inteiro + o erro
    const falhou = { error: { message: 'HTTP 400' }, cfg: { tokenAds: SEGREDO, kommoSubdomain: 'x', alertaUrl: 'u', aninhado: { accessToken: SEGREDO, api_key: SEGREDO } }, headers: { Authorization: `Bearer ${SEGREDO}` }, leadId: 7 };
    const [, , , detalhe, payload] = rodarExpressao(no.parameters.options.queryReplacement, falhou);
    assert.ok(!payload.includes(SEGREDO), 'o segredo foi gravado');
    assert.ok(!/tokenAds|accessToken|api_key|Authorization/.test(payload));
    assert.equal(detalhe, 'HTTP 400');
    const p = JSON.parse(payload);
    assert.equal(p.cfg.kommoSubdomain, 'x');
    assert.equal(p.leadId, 7);
  });
}

test('ANTES do conserto (o mesmo nó com JSON.stringify($json) puro) o token ia para o log', () => {
  const antigo = "={{ [ 'w', 't', 1, 'e', JSON.stringify($json) ] }}";
  const [, , , , payload] = rodarExpressao(antigo, { cfg: { tokenAds: SEGREDO } });
  assert.ok(payload.includes(SEGREDO));
});
