/**
 * A aba Resultados lê o Kommo pela `fonteDePainel`, montada com o cliente SEM freio global: um 403/429 dessa leitura não pode empurrar o
 * `kommoNextSlot` e segurar a Sofia de todas as unidades por 30–60 s (a mesma regra da página /ia). Aqui a prova é com a MESMA fábrica de fonte
 * que `producao.ts` usa, sobre um Kommo falso que só responde erro.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { buildHttp, createKommoClient, createKommoClientSemFreio } from '../services/kommo.service.js';
import { fonteDoKommo } from './kommo-fonte.js';

const UNIT = {
  kommoSubdomain: 'boituva', kommoAccessToken: 't', kommoSalesbotId: null, kommoReplyFieldId: null,
  kommoBypassSalesbot: false, kommoSalesbotExecuteEnabled: false,
} as never;
const CREDS = { slug: 's', subdomain: 'outra', accessToken: 't', salesbotId: null, replyFieldId: null, bypassSalesbot: false, salesbotExecuteEnabled: false };

function kommoFalso(resposta: (n: number) => { status: number; corpo?: unknown }) {
  const pedidos: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = async (config) => {
    pedidos.push(config);
    const { status, corpo } = resposta(pedidos.length);
    const response = { data: corpo ?? '', status, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', config, null, response);
    return response;
  };
  return { adapter, pedidos };
}

const duracao = async (f: () => Promise<unknown>) => {
  const t = Date.now();
  await f().catch(() => undefined);
  return Date.now() - t;
};

test('a fonte de painel (cliente sem freio) leva 403 de bloqueio e 429 e a Sofia das outras unidades sai na hora; o cliente comum, no mesmo 429, a segura', async () => {
  const semFreio = createKommoClientSemFreio(UNIT, { adapter: kommoFalso((n) => (n === 1 ? { status: 403, corpo: { title: 'Forbidden' } } : { status: 429, corpo: { retry_after: 3 } })).adapter });
  const fontePainel = fonteDoKommo(semFreio, semFreio); // exatamente como producao.ts monta `fonteDePainel`
  await assert.rejects(fontePainel.leadsNaJanela('created_at', 1, 2, 1));
  await assert.rejects(fontePainel.telefonesDosContatos([1, 2]));
  await assert.rejects(fontePainel.leadsNaJanela('created_at', 1, 2, 1));

  const sofia = buildHttp(CREDS, { adapter: kommoFalso(() => ({ status: 200, corpo: { ok: true } })).adapter });
  const msSofia = await duracao(() => sofia.get('/leads/1'));
  assert.ok(msSofia < 1000, `a Sofia esperou ${msSofia} ms depois dos erros da aba Resultados`);

  // controle: o MESMO 429 pelo cliente comum congela a fila (retry_after 3 s) — por isso a aba não pode usá-lo
  assert.ok(createKommoClient(UNIT), 'cliente comum existe');
  const comum = buildHttp({ ...CREDS, subdomain: 'boituva' }, { adapter: kommoFalso(() => ({ status: 429, corpo: { retry_after: 3 } })).adapter });
  await assert.rejects(comum.get('/x'));
  const msControle = await duracao(() => sofia.get('/leads/1'));
  assert.ok(msControle >= 2000, `o 429 do cliente comum devia segurar a fila; esperou só ${msControle} ms`);
});

test('producao.ts monta a fonte de painel com o cliente SEM freio e a repassa para a unidade irmã da conta dividida', () => {
  const fonte = readFileSync(new URL('./producao.ts', import.meta.url), 'utf8');
  assert.ok(fonte.includes('fonteDePainel: fonteDoKommo(clienteDaEntrada, clienteDaEntrada)'), 'clienteDaEntrada = createKommoClientSemFreio');
  assert.ok(fonte.includes('const clienteDaEntrada = createKommoClientSemFreio(u);'));
  assert.ok(fonte.includes('fonteDePainel: base.fonteDePainel'), 'Petrópolis × Caxias também');
});

test('a aba (calcularResultados) pede a leitura de tela; o relatório do conector não', () => {
  const resultados = readFileSync(new URL('./resultados.ts', import.meta.url), 'utf8');
  assert.ok(resultados.includes("calcularUnidade(deps, ku.slug, inicio, fim, 'origem', { leituraDeTela: true })"));
  const relatorio = readFileSync(new URL('./relatorio.ts', import.meta.url), 'utf8');
  assert.ok(relatorio.includes('(await calcularUnidade(deps, slug, inicio, fim, agruparPor)).resposta'), 'relatorio_funil segue na fonte comum');
});
