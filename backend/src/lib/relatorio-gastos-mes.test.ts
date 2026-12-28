process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  agruparLlmPorClinica,
  centavosParaUsd,
  clinicaDoSlug,
  custoAnthropicPorClinica,
  custoPorChaveEModelo,
  custoPorDiaEModelo,
  custoRecalculado,
  dataParaBcb,
  chaveCasaComDica,
  mediaPtax,
  metaComMoeda,
  modeloNormalizado,
  montarDados,
  grupoDaClinica,
  provedorDoModelo,
  SEM_CLINICA,
  semUnidadeDoMes,
  wabasComMoedaSuspeita,
  type EntradasDoRelatorio,
  type LinhaLlm,
  type LinhaMeta,
} from './relatorio-gastos-mes.js';
import { montarPlanilha } from './relatorio-gastos-mes-xlsx.js';
import { lerCustoAnthropic, lerPtax } from './relatorio-gastos-mes-fontes.js';

const SEM_USO = { temUso: false, registrado: 0, promptTokens: 0, completionTokens: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheGravado: 0, cache5m: 0, cache1h: 0 };
const llm = (o: Partial<LinhaLlm>): LinhaLlm => ({ ...SEM_USO, slug: 'doutor-hernia-salto', modelo: 'claude-sonnet-5', status: 'success', chamadas: 1, ...o });

test('centavos: a API manda "amount" em CENTAVOS, como string', () => {
  assert.equal(centavosParaUsd('114409'), 1144.09);
  assert.equal(centavosParaUsd('12345.67'), 123.4567);
  assert.equal(centavosParaUsd(250), 2.5);
  assert.equal(centavosParaUsd(undefined), 0);
  assert.equal(centavosParaUsd('abc'), 0);
});

test('provedor pelo MODELO REAL, nunca pela coluna provider (que mente)', () => {
  assert.equal(provedorDoModelo('claude-sonnet-5-20261001'), 'Anthropic');
  assert.equal(provedorDoModelo('gpt-4o-mini'), 'OpenAI');
  assert.equal(provedorDoModelo('gemini-2.5-flash'), 'Google');
  assert.equal(provedorDoModelo('o3-mini'), 'OpenAI');
  assert.equal(modeloNormalizado('gpt-4o-mini-2024-07-18'), 'gpt-4o-mini');
  assert.equal(modeloNormalizado('gpt-4o-2024-08-06'), 'gpt-4o');
  assert.equal(modeloNormalizado('modelo-novo'), 'modelo-novo');
  // uma linha gravada com provider=openai mas modelo claude cai na Anthropic: o agrupamento só olha o modelo
  const uso = agruparLlmPorClinica([llm({ modelo: 'claude-sonnet-5', promptTokens: 1e6, completionTokens: 0 }), llm({ modelo: 'gpt-4o', promptTokens: 1e6 })]);
  assert.deepEqual(uso.map((u) => [u.modelo, u.provedor]).sort(), [['claude-sonnet-5', 'Anthropic'], ['gpt-4o', 'OpenAI']]);
});

test('OpenAI: preço de lista por milhão (gpt-4o 2,50/10; mini 0,15/0,60; 4.1-mini 0,40/1,60)', () => {
  const u = { ...SEM_USO, promptTokens: 1e6, completionTokens: 1e6 };
  assert.equal(custoRecalculado('gpt-4o', u), 12.5);
  assert.equal(custoRecalculado('gpt-4o-mini', u), 0.75);
  assert.equal(custoRecalculado('gpt-4.1-mini', u), 2);
  assert.equal(custoRecalculado('modelo-desconhecido', { ...u, registrado: 3.21 }), 3.21);
});

test('Sonnet 5.5 no relatório: leitura de cache a 0,10 (o Sonnet 5 a 0,20) e NÃO é confundido com o Sonnet 5 pelo prefixo', () => {
  assert.equal(modeloNormalizado('claude-sonnet-5-5'), 'claude-sonnet-5-5');
  assert.equal(modeloNormalizado('claude-sonnet-5-5-20270101'), 'claude-sonnet-5-5');
  assert.equal(modeloNormalizado('claude-sonnet-5-20261001'), 'claude-sonnet-5');
  const u = { ...SEM_USO, temUso: true, entrada: 1e6, saida: 1e6, cacheLeitura: 1e6, cacheGravado: 2e6, cache5m: 1e6, cache1h: 1e6 };
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5-5', u) * 100) / 100, 18.6); // 2+10+0,1+2,5+4
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5', u) * 100) / 100, 18.7);
});

test('Anthropic recalculado: 1M de cada = 2+10+0,2+2,5+4 (gravação sem detalhe 5m/1h conta como 5 min)', () => {
  const u = { ...SEM_USO, temUso: true, entrada: 1e6, saida: 1e6, cacheLeitura: 1e6, cacheGravado: 2e6, cache5m: 1e6, cache1h: 1e6 };
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5', u) * 100) / 100, 18.7);
  const semDetalhe = { ...u, cache5m: 0, cache1h: 0, cacheGravado: 1e6 };
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5', semDetalhe) * 100) / 100, 14.7);
  // sem bloco de uso: vale o gravado; sem gravado, os tokens
  assert.equal(custoRecalculado('claude-sonnet-5', { ...SEM_USO, registrado: 0.5 }), 0.5);
  assert.equal(custoRecalculado('claude-sonnet-5', { ...SEM_USO, promptTokens: 1e6, completionTokens: 1e6 }), 12);
});

test('lote (provider *:lote): o recalculado a preço de lista vale METADE; o registrado (já gravado pela metade) não é cortado de novo', () => {
  const u = { ...SEM_USO, temUso: true, entrada: 1e6, saida: 1e6, cacheLeitura: 1e6, cacheGravado: 2e6, cache5m: 1e6, cache1h: 1e6 };
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5', { ...u, lote: true }) * 100) / 100, 9.35);
  assert.equal(Math.round(custoRecalculado('claude-sonnet-5', { ...SEM_USO, promptTokens: 1e6, completionTokens: 1e6, lote: true }) * 100) / 100, 6);
  assert.equal(custoRecalculado('claude-sonnet-5', { ...SEM_USO, registrado: 0.5, lote: true }), 0.5);
});

test('clínica: slug de resgate/financeiro vira a clínica; unit_id nulo = Timbó', () => {
  assert.equal(clinicaDoSlug('doutor-hernia-salto'), 'Salto');
  assert.equal(clinicaDoSlug('imperatriz-resgate'), 'Imperatriz');
  assert.equal(clinicaDoSlug('doutor-hernia-rioverde'), 'Rio Verde');
  assert.equal(clinicaDoSlug('slug-novo'), 'slug-novo');
  // a persona renomeia a demonstração: o rótulo interno continua o mesmo, e ela segue no grupo «Interno»
  assert.equal(clinicaDoSlug('clinica-demonstracao'), 'Demonstração (interno)');
  assert.equal(clinicaDoSlug('demo-hortolandia'), 'Demonstração (interno)');
  assert.equal(grupoDaClinica(clinicaDoSlug('demo-hortolandia')), 'Interno');
  // unit_id nulo: em 2026-11 é Timbó; em outro mês continua «(sem unidade)» (nada de atribuir ao Timbó para sempre)
  assert.equal(semUnidadeDoMes('2026-11'), 'Timbó');
  assert.equal(semUnidadeDoMes('2026-12'), '(sem unidade)');
  const uso = agruparLlmPorClinica([llm({ slug: 'imperatriz-resgate', chamadas: 2 }), llm({ slug: 'imperatriz-financeiro', chamadas: 3 }), llm({ slug: '(sem unidade)', status: 'error', chamadas: 4 })], semUnidadeDoMes('2026-11'));
  const imp = uso.find((u) => u.clinica === 'Imperatriz')!;
  assert.equal(imp.ok, 5);
  assert.equal(uso.find((u) => u.clinica === 'Timbó')!.erro, 4);
});

test('agregação por chave/modelo: centavos viram dólares e o nome da chave vem do cadastro', () => {
  const linhas = [
    { group: { model: 'claude-sonnet-5-2026', api_key_id: 'k1' }, cost: { amount: '100000', list_amount: '100000', requests: 10 } },
    { group: { model: 'claude-sonnet-5', api_key_id: 'k1' }, cost: { amount: '50000', list_amount: '50000', requests: 5 } },
    { group: { model: 'claude-haiku-4-5', api_key_id: 'k2' }, cost: { amount: '2000', list_amount: '2000', requests: 1 } },
  ];
  const r = custoPorChaveEModelo(linhas, [{ id: 'k1', name: 'ChaveA', hint: null }]);
  assert.deepEqual(r.map((x) => [x.chave, x.modelo, x.usd, x.requisicoes]), [['ChaveA', 'claude-sonnet-5', 1500, 15], ['k2', 'claude-haiku-4-5', 20, 1]]);
  const dia = custoPorDiaEModelo([{ starting_at: '2026-11-03T00:00:00Z', group: { model: 'claude-sonnet-5' }, cost: { amount: '300' } }, { starting_at: '2026-11-03T00:00:00Z', group: { model: 'claude-sonnet-5' }, cost: { amount: '200' } }]);
  assert.deepEqual(dia, { '2026-11-03': { 'claude-sonnet-5': 5 } });
});

test('chave compartilhada: rateio pelo uso medido; chave de uma clínica vai inteira', () => {
  const porChave = [{ chave: 'Dividida', modelo: 'claude-sonnet-5', requisicoes: 1, usd: 100, lista: 100 }, { chave: 'Sozinha', modelo: 'claude-sonnet-5', requisicoes: 1, usd: 40, lista: 40 }];
  const r = custoAnthropicPorClinica(porChave, new Map([['Dividida', ['Canaã dos Carajás', 'Marabá']], ['Sozinha', ['Salto']]]), new Map([['Canaã dos Carajás', 30], ['Marabá', 10]]));
  assert.equal(r.porClinica.get('Canaã dos Carajás'), 75);
  assert.equal(r.porClinica.get('Marabá'), 25);
  assert.equal(r.porClinica.get('Salto'), 40);
  assert.match(r.observacoes.get('Marabá') ?? '', /chave compartilhada \(Dividida\)/);
  // ninguém mediu nada: partes iguais
  const iguais = custoAnthropicPorClinica([porChave[0]], new Map([['Dividida', ['A', 'B']]]), new Map());
  assert.equal(iguais.porClinica.get('A'), 50);
  // chave sem clínica conhecida aparece com o nome da chave
  // chave sem clínica conhecida: «uso interno», nunca uma clínica do grupo Doutor Hérnia
  const semClinica = custoAnthropicPorClinica([porChave[1]], new Map(), new Map()).porClinica;
  assert.equal(semClinica.get(`${SEM_CLINICA}Sozinha`), 40);
  assert.equal(grupoDaClinica(`${SEM_CLINICA}Sozinha`), 'Interno');
});

const meta = (o: Partial<LinhaMeta>): LinhaMeta => ({ slug: 'doutor-hernia-taubate', waba: 'W1', dia: '2026-11-02', categoria: 'MARKETING', tipo: 'REGULAR', volume: 100, valor: 32.17, currency: 'BRL', syncedAt: new Date('2026-12-01T10:00:00Z'), ...o });

test('Meta: WABA em BRL fica em BRL (não vira dólar); WABA em USD segue USD', () => {
  const r = metaComMoeda([meta({}), meta({ slug: 'doutor-hernia-serra', waba: 'W2', currency: 'USD', valor: 6.25 })]);
  assert.deepEqual(r.map((x) => [x.clinica, x.moeda, x.valor]), [['Serra', 'USD', 6.25], ['Taubaté', 'BRL', 32.17]]);
});

test('Meta: a moeda da WABA é a da linha mais recente (linhas velhas marcadas USD pelo bug antigo)', () => {
  const r = metaComMoeda([meta({ dia: '2026-11-01', currency: 'USD', syncedAt: new Date('2026-11-02T00:00:00Z') }), meta({ dia: '2026-11-30', currency: 'BRL', syncedAt: new Date('2026-12-01T00:00:00Z') })]);
  assert.deepEqual(r.map((x) => x.moeda), ['BRL', 'BRL']);
});

test('Meta: unidades irmãs na mesma WABA não somam o custo duas vezes', () => {
  const r = metaComMoeda([meta({ slug: 'imperatriz-resgate', waba: 'W9', currency: 'USD' }), meta({ slug: 'doutor-hernia-imperatriz', waba: 'W9', currency: 'USD' })]);
  assert.equal(r.length, 1);
});

test('Meta: unidade irmã com um dia que a primeira não tem: esse dia entra (sem duplicar os que as duas têm)', () => {
  const r = metaComMoeda([
    meta({ slug: 'a-resgate', waba: 'W9', currency: 'USD', dia: '2026-11-20' }),
    meta({ slug: 'b-resgate', waba: 'W9', currency: 'USD', dia: '2026-11-20' }),
    meta({ slug: 'b-resgate', waba: 'W9', currency: 'USD', dia: '2026-11-05' }),
  ]);
  assert.deepEqual(r.map((x) => [x.slug, x.dia]).sort(), [['a-resgate', '2026-11-20'], ['b-resgate', '2026-11-05']]);
});

test('Meta: marketing a mais de US$ 0,20 por mensagem gravado como USD é suspeito de ser BRL', () => {
  const suspeita = metaComMoeda([meta({ currency: 'USD' })]); // 0,3217 por mensagem "em dólar"
  assert.deepEqual(wabasComMoedaSuspeita(suspeita), ['Taubaté']);
  assert.deepEqual(wabasComMoedaSuspeita(metaComMoeda([meta({ currency: 'BRL' })])), []);
  assert.deepEqual(wabasComMoedaSuspeita(metaComMoeda([meta({ currency: 'USD', valor: 6.25 })])), []);
});

test('PTAX: média simples de cotacaoVenda com 4 casas; sem cotação não inventa câmbio', () => {
  assert.equal(mediaPtax([{ cotacaoVenda: 5.6, dataHoraCotacao: 'a' }, { cotacaoVenda: 5.7, dataHoraCotacao: 'b' }, { cotacaoVenda: 5.6989, dataHoraCotacao: 'c' }]), 5.6663);
  assert.equal(mediaPtax([]), null);
  assert.equal(dataParaBcb('2026-11-01'), '11-01-2026');
});

test('dica da chave: casa começo e fim, qualquer que seja o tamanho do começo; dica curta demais não casa', () => {
  const chave = 'sk-ant-api03-ABCDEFGHIJKLMNOP-xyz9';
  assert.equal(chaveCasaComDica(chave, 'sk-ant-api03-ABC...xyz9'), true);
  assert.equal(chaveCasaComDica(chave, 'sk-ant-api03-AB...xyz9'), true);
  assert.equal(chaveCasaComDica(chave, 'sk-ant-api03-ABC...xyz8'), false);
  assert.equal(chaveCasaComDica(chave, 'sk-ant-...xyz9'), false);
  assert.equal(chaveCasaComDica(chave, null), false);
  assert.equal(chaveCasaComDica(chave, 'sem-reticencias'), false);
});

function entradas(o: Partial<EntradasDoRelatorio> = {}): EntradasDoRelatorio {
  return {
    mes: '2026-11', de: '2026-11-01', ate: '2026-11-30', geradoEm: new Date('2026-12-01T12:00:00Z'), cambio: 5, cambioFonte: 'teste', iof: 0.035, ptax: [],
    oficial: null,
    llmPorClinica: [llm({ promptTokens: 1e6, completionTokens: 1e6 }), llm({ slug: 'doutor-hernia-serra', modelo: 'gpt-4o', promptTokens: 1e6 })],
    llmPorDia: [{ ...llm({ promptTokens: 1e6 }), dia: '2026-11-02' }, { ...llm({ status: 'error', chamadas: 3 }), dia: '2026-11-02' }],
    erros: [], meta: [meta({}), meta({ slug: 'doutor-hernia-serra', waba: 'W2', currency: 'USD', valor: 6.25 })],
    unidades: [
      { slug: 'doutor-hernia-salto', wabaId: null, ativa: true, nomeDaChave: null },
      { slug: 'doutor-hernia-serra', wabaId: 'W2', ativa: true, nomeDaChave: null },
      { slug: 'doutor-hernia-taubate', wabaId: 'W1', ativa: true, nomeDaChave: null },
    ],
    ...o,
  };
}

test('unidade que divide a WABA de outra (o custo está na «dona») não vira «sync parado»', () => {
  const d = montarDados(entradas({
    meta: [meta({ slug: 'a-resgate', waba: 'W9', currency: 'USD', valor: 1 })],
    unidades: [{ slug: 'a-resgate', wabaId: 'W9', ativa: true, nomeDaChave: null }, { slug: 'doutor-hernia-b', wabaId: 'W9', ativa: true, nomeDaChave: null }],
  }));
  assert.deepEqual(d.metaSemDados, []);
});

test('sem a chave de admin: Anthropic vem do llm_calls recalculado e o relatório diz que NÃO é a fatura', () => {
  const d = montarDados(entradas({ avisoOficial: 'ANTHROPIC_ADMIN_KEY ausente' }));
  assert.equal(d.anthropic.oficial, false);
  assert.equal(d.anthropic.total, 12);
  assert.equal(d.openai.total, 2.5);
  assert.equal(d.falhasPorDia['2026-11-02'], 3);
  assert.deepEqual(d.moedaSuspeita, []);
  assert.deepEqual(d.metaSemDados.map((x) => x.clinica), ['Salto']);
  const nota = montarPlanilha(d).getWorksheet('Resumo')!;
  assert.match(String(nota.getCell('C5').value), /NÃO é a fatura/);
});

test('com o custo oficial da API: total em dólares, rateio por chave e dia', () => {
  const d = montarDados(entradas({
    oficial: {
      porChaveModelo: [{ group: { model: 'claude-sonnet-5', api_key_id: 'k1' }, cost: { amount: '200000', list_amount: '200000', requests: 7 } }],
      porDiaModelo: [{ starting_at: '2026-11-02T00:00:00Z', group: { model: 'claude-sonnet-5' }, cost: { amount: '200000' } }],
      chaves: [{ id: 'k1', name: 'ChaveSalto', hint: 'sk-ant-api03-AB...xyz9' }], atualizadoEm: '2026-12-01T00:00:00Z',
    },
    unidades: [{ slug: 'doutor-hernia-salto', wabaId: null, ativa: true, nomeDaChave: 'ChaveSalto' }],
  }));
  assert.equal(d.anthropic.oficial, true);
  assert.equal(d.anthropic.total, 2000);
  assert.equal(d.anthropic.porClinica.Salto, 2000);
  assert.deepEqual(d.anthropic.clinicasDaChave, { ChaveSalto: ['Salto'] });
  assert.equal(d.anthropic.porDia['2026-11-02']['claude-sonnet-5'], 2000);
});

test('planilha: abas, câmbio na célula de parâmetros e fórmulas que o usam; BRL não passa pelo câmbio', async () => {
  const wb = montarPlanilha(montarDados(entradas()));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Resumo', 'Por clínica', 'Por dia', 'Parâmetros', 'IA Anthropic (API de custo)', 'OpenAI (detalhe)', 'Meta WhatsApp (categorias)', 'Meta WhatsApp (dia a dia)', 'IA tokens (sistema)', 'Falhas de IA', 'Fontes e lacunas']);
  assert.equal(wb.getWorksheet('Parâmetros')!.getCell('B4').value, 5);
  const resumo = wb.getWorksheet('Resumo')!;
  // linha 7 = Meta em USD (Serra 6,25 USD); linha 8 = Meta em BRL (Taubaté 32,17 BRL)
  assert.equal(resumo.getCell('E7').value, 6.25);
  assert.equal(resumo.getCell('E8').value, 32.17);
  assert.match(String((resumo.getCell('G7').value as { formula: string }).formula), /\$B\$4/);
  assert.equal((resumo.getCell('G8').value as { formula: string }).formula, 'E8');
  // sobrevive à gravação e à leitura (arquivo de verdade)
  const buf = await wb.xlsx.writeBuffer();
  const lido = new ExcelJS.Workbook();
  await lido.xlsx.load(buf as ArrayBuffer);
  assert.equal(lido.getWorksheet('Parâmetros')!.getCell('B5').value, 0.035);
});

// ── fontes (com fetch falso) ──────────────────────────────────────────────────────────────────────────────────

function respostas(mapa: (url: URL, headers: Record<string, string>) => unknown, status = 200): { buscar: typeof fetch; chamadas: Array<{ url: URL; headers: Record<string, string> }> } {
  const chamadas: Array<{ url: URL; headers: Record<string, string> }> = [];
  const buscar = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url: u, headers });
    return new Response(JSON.stringify(mapa(u, headers)), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { buscar, chamadas };
}

test('API de custo da Anthropic: cabeçalhos, parâmetros, paginação e chaves', async () => {
  const f = respostas((u) => {
    if (u.pathname.endsWith('/api_keys')) return { data: [{ id: 'k1', name: 'ChaveA', partial_key_hint: 'sk-ant-api03-AB...xyz9' }], has_more: false };
    if (u.searchParams.get('time_bucket_width')) return { data: [{ starting_at: '2026-11-01T00:00:00Z', group: { model: 'claude-sonnet-5' }, cost: { amount: '100' } }], has_more: false };
    return u.searchParams.get('page') === 'p2'
      ? { data: [{ group: { model: 'm', api_key_id: 'k1' }, cost: { amount: '2' } }], has_more: false, data_refreshed_at: '2026-12-01T00:00:00Z' }
      : { data: [{ group: { model: 'm', api_key_id: 'k1' }, cost: { amount: '1' } }], has_more: true, next_page: 'p2' };
  });
  const r = await lerCustoAnthropic({ adminKey: 'chave-secreta-de-teste', de: '2026-11-01', ate: '2026-11-30', buscar: f.buscar });
  assert.equal(r.porChaveModelo.length, 2);
  assert.equal(r.chaves[0].name, 'ChaveA');
  assert.equal(r.atualizadoEm, '2026-12-01T00:00:00Z');
  const custo = f.chamadas.find((c) => c.url.pathname === '/v1/organizations/analytics/cost')!;
  assert.equal(custo.headers['x-api-key'], 'chave-secreta-de-teste');
  assert.equal(custo.headers['anthropic-version'], '2023-06-01');
  assert.equal(custo.headers['anthropic-beta'], 'analytics-usage-cost-2026-08-24');
  assert.equal(custo.url.searchParams.get('starting_at'), '2026-11-01T00:00:00Z');
  assert.equal(custo.url.searchParams.get('ending_at'), '2026-12-01T00:00:00Z');
  assert.deepEqual(custo.url.searchParams.getAll('group_by[]'), ['model', 'api_key_id']);
  assert.equal(custo.url.searchParams.get('split_by'), null); // `split_by` não existe na API
  const dia = f.chamadas.find((c) => c.url.searchParams.get('time_bucket_width') === '1d')!;
  assert.equal(dia.url.searchParams.get('order'), 'asc');
});

test('API de custo da Anthropic: janela de mais de 31 dias é recusada; erro não repete a chave', async () => {
  await assert.rejects(lerCustoAnthropic({ adminKey: 'x', de: '2026-10-01', ate: '2026-11-30', buscar: respostas(() => ({})).buscar }), /31 dias/);
  const f = respostas(() => ({ error: { type: 'permission_error', message: 'chave-secreta-de-teste' } }), 403);
  await assert.rejects(
    lerCustoAnthropic({ adminKey: 'chave-secreta-de-teste', de: '2026-11-01', ate: '2026-11-30', buscar: f.buscar }),
    (e: Error) => /HTTP 403 \(permission_error\)/.test(e.message) && !e.message.includes('chave-secreta-de-teste'),
  );
});

test('PTAX: consulta o período no formato do BCB', async () => {
  const f = respostas(() => ({ value: [{ cotacaoVenda: 5.5, dataHoraCotacao: '2026-11-03 13:11:00.000' }] }));
  const r = await lerPtax('2026-11-01', '2026-11-30', f.buscar);
  assert.equal(r.length, 1);
  const u = f.chamadas[0].url;
  assert.equal(u.searchParams.get('@dataInicial'), "'11-01-2026'");
  assert.equal(u.searchParams.get('@dataFinalCotacao'), "'11-30-2026'");
  assert.equal(u.searchParams.get('$format'), 'json');
});
