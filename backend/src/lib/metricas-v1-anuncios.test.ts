/**
 * As contas de `/api/v1/anuncios` (`metricas-v1-anuncios.ts`): taxas pelos contadores, divisor zero = null, alcance que NUNCA soma, moedas que NUNCA se misturam,
 * série por dia (dia sem veiculação = zero, dia futuro não existe), ordenação e página.
 */
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { ACAO_CONVERSA, ACAO_LEAD } = await import('./meta-anuncios.js');
const {
  compararMetricas, contadoresDaLinha, contadoresVazios, itensDe, metricasDe, moedaDasLinhas, montarSerie, ordenarItens, paginar, resolverCursor, resolverLimite, resolverOrdem,
  somarContadores, totaisPorMoedaDeAnuncios,
} = await import('./metricas-v1-anuncios.js');

const linha = (o: Record<string, unknown> = {}) => ({
  spend: '100', impressions: '10000', reach: '4000', clicks: '200', inline_link_clicks: '120', account_currency: 'BRL',
  actions: [{ action_type: ACAO_CONVERSA, value: '20' }, { action_type: ACAO_LEAD, value: '4' }], ...o,
});

test('contadores e taxas: CTR, CPC, CPM e custo por contato saem dos contadores; frequência = impressões ÷ alcance', () => {
  const c = contadoresDaLinha(linha())!;
  const m = metricasDe(c, 'BRL');
  assert.deepEqual(m.investido, { valor: 100, moeda: 'BRL' });
  assert.equal(m.ctr, 2);
  assert.equal(m.ctrNoLink, 1.2);
  assert.deepEqual(m.cpc, { valor: 0.5, moeda: 'BRL' });
  assert.deepEqual(m.cpm, { valor: 10, moeda: 'BRL' });
  assert.equal(m.conversasIniciadas, 20);
  assert.deepEqual(m.custoPorConversa, { valor: 5, moeda: 'BRL' });
  assert.equal(m.leadsMeta, 4);
  assert.deepEqual(m.custoPorLead, { valor: 25, moeda: 'BRL' });
  assert.equal(m.alcance, 4000);
  assert.equal(m.frequencia, 2.5);
});

test('divisor zero = null (nunca 0, NaN nem Infinity); sem moeda o dinheiro vai null', () => {
  const m = metricasDe({ ...contadoresVazios(), gasto: 50 }, 'BRL');
  for (const k of ['ctr', 'ctrNoLink', 'cpc', 'cpm', 'custoPorConversa', 'custoPorLead', 'frequencia', 'alcance'] as const) assert.equal(m[k], null, k);
  assert.equal(m.conversasIniciadas, 0);
  const sem = metricasDe(contadoresDaLinha(linha())!, null);
  assert.equal(sem.investido, null);
  assert.equal(sem.cpc, null);
  assert.equal(sem.ctr, 2, 'taxa sem dinheiro continua valendo');
  assert.equal(contadoresDaLinha({ spend: 'lixo' }), null, 'linha sem gasto legível é descartada');
});

test('ALCANCE NUNCA SOMA: somar linhas zera o alcance (null); a frequência some junto', () => {
  const a = contadoresDaLinha(linha({ reach: '4000' }))!;
  const b = contadoresDaLinha(linha({ reach: '3000' }))!;
  const s = somarContadores([a, b]);
  assert.equal(s.alcance, null);
  assert.equal(s.gasto, 200);
  assert.equal(s.impressoes, 20000);
  const m = metricasDe(s, 'BRL');
  assert.equal(m.alcance, null);
  assert.equal(m.frequencia, null);
});

test('moeda: a das linhas, senão a da conta, senão a da escolha', () => {
  assert.equal(moedaDasLinhas([{ account_currency: 'USD' }], 'BRL', 'EUR'), 'USD');
  assert.equal(moedaDasLinhas([], 'BRL', 'EUR'), 'BRL');
  assert.equal(moedaDasLinhas([], null, 'EUR'), 'EUR');
  assert.equal(moedaDasLinhas([{ account_currency: 'lixo' }], null), null);
});

test('totais por moeda: real e dólar NUNCA se misturam; alcance só com UMA clínica na moeda', () => {
  const brl1 = contadoresDaLinha(linha())!;
  const brl2 = contadoresDaLinha(linha({ spend: '50', reach: '1000' }))!;
  const usd = contadoresDaLinha(linha({ spend: '10', account_currency: 'USD' }))!;
  const t = totaisPorMoedaDeAnuncios([{ moeda: 'BRL', contadores: brl1 }, { moeda: 'BRL', contadores: brl2 }, { moeda: 'USD', contadores: usd }, { moeda: null, contadores: brl1 }, { moeda: 'BRL', contadores: null }]);
  const real = t.find((x) => x.moeda === 'BRL')!;
  const dolar = t.find((x) => x.moeda === 'USD')!;
  assert.equal(t.length, 2);
  assert.deepEqual(real.investido, { valor: 150, moeda: 'BRL' });
  assert.equal(real.unidades, 2);
  assert.equal(real.alcance, null, 'duas contas: o alcance não soma');
  assert.match(real.alcanceMotivo ?? '', /não se soma/);
  assert.deepEqual(dolar.investido, { valor: 10, moeda: 'USD' });
  assert.equal(dolar.alcance, 4000, 'uma clínica só na moeda: o alcance dela vale');
  assert.equal(dolar.alcanceMotivo, null);
});

test('mesma conta de anúncios em duas unidades entra UMA vez no total (senão o investimento dobra)', () => {
  const c = contadoresDaLinha(linha({ spend: '1000' }))!;
  const t = totaisPorMoedaDeAnuncios([{ moeda: 'BRL', contadores: c, conta: '1' }, { moeda: 'BRL', contadores: c, conta: '1' }, { moeda: 'BRL', contadores: contadoresDaLinha(linha({ spend: '5' }))!, conta: '2' }]);
  assert.equal(t[0]!.investido!.valor, 1005);
  assert.equal(t[0]!.unidades, 3, 'três unidades com leitura');
  assert.equal(t[0]!.contas, 2, 'em duas contas de anúncio distintas');
});

test('linha sem gasto (null, vazio, ausente) é descartada, não vira «investiu zero»; sem moeda a ordem por gasto continua valendo', () => {
  for (const spend of [null, '', undefined, 'lixo']) assert.equal(contadoresDaLinha({ spend, impressions: '10' }), null, String(spend));
  assert.ok(contadoresDaLinha({ spend: '0' }), 'zero de verdade vale');
  // alcance nulo ou vazio = sem o número («—»), não «0 pessoas»; zero de verdade continua zero
  for (const reach of [null, '', undefined]) assert.equal(contadoresDaLinha({ spend: '1', impressions: '1200', reach })!.alcance, null, String(reach));
  assert.equal(contadoresDaLinha({ spend: '1', reach: '0' })!.alcance, 0);
  const itens = itensDe([linha({ campaign_id: '11111', campaign_name: 'A', spend: '10' }), linha({ campaign_id: '22222', campaign_name: 'B', spend: '90' })], 'campaign', null);
  assert.equal(itens[0]!.investido, null);
  assert.deepEqual(ordenarItens(itens, 'gasto').map((x) => x.nome), ['B', 'A']);
});

test('comparação com o período anterior: variação % sobre o anterior; anterior zero = null (sem base)', () => {
  const agora = metricasDe(contadoresDaLinha(linha({ spend: '150' }))!, 'BRL');
  const antes = metricasDe(contadoresDaLinha(linha({ spend: '100' }))!, 'BRL');
  const c = compararMetricas(agora, antes, { de: '2026-11-01', ate: '2026-11-07' });
  assert.equal(c.variacao.investido, 50);
  assert.equal(c.variacao.cliques, 0);
  const zero = compararMetricas(agora, metricasDe(contadoresVazios(), 'BRL'), { de: '2026-11-01', ate: '2026-11-07' });
  assert.equal(zero.variacao.investido, null);
  assert.equal(zero.variacao.custoPorConversa, null);
});

test('série por dia: dia sem linha da Meta = zero (sem veiculação), dia do futuro não aparece; alcance só no dia', () => {
  const linhas = [linha({ date_start: '2026-11-02', spend: '10', reach: '500' }), linha({ date_start: '2026-11-04', spend: '30', reach: '700' })];
  const s = montarSerie(linhas, { de: '2026-11-01', ate: '2026-11-06' }, 'dia', 'BRL', '2026-11-05');
  assert.deepEqual(s.map((p) => p.data), ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'], 'o dia 06 ainda não existe');
  assert.deepEqual(s.map((p) => p.investido!.valor), [0, 10, 0, 30, 0]);
  assert.equal(s[1]!.alcance, 500);
  assert.equal(s[0]!.alcance, 0, 'dia sem veiculação: ninguém viu, alcance 0 de verdade (sem linha da Meta); semana/mês/total seguem null');
  assert.equal(s[0]!.custoPorConversa, null);
});

test('série semanal, mensal e total: soma o que soma, e o alcance vai null (nunca soma entre dias)', () => {
  const linhas = [linha({ date_start: '2026-11-02', spend: '10', reach: '500' }), linha({ date_start: '2026-11-03', spend: '30', reach: '700' }), linha({ date_start: '2026-11-10', spend: '5', reach: '100' })];
  const janela = { de: '2026-11-02', ate: '2026-11-10' };
  const sem = montarSerie(linhas, janela, 'semana', 'BRL', '2026-11-10');
  assert.deepEqual(sem.map((p) => [p.data, p.investido!.valor, p.alcance]), [['2026-11-02', 40, null], ['2026-11-09', 5, null]]);
  const mes = montarSerie(linhas, janela, 'mes', 'BRL', '2026-11-10');
  assert.deepEqual(mes.map((p) => [p.data, p.investido!.valor, p.alcance]), [['2026-11', 45, null]]);
  const total = montarSerie(linhas, janela, 'total', 'BRL', '2026-11-10');
  assert.equal(total.length, 1);
  assert.equal(total[0]!.investido!.valor, 45);
  assert.equal(total[0]!.alcance, null);
  assert.equal(total[0]!.conversasIniciadas, 60);
});

test('campanhas/anúncios: nome, parte do gasto, id inválido descartado; anúncio traz a campanha', () => {
  const linhas = [
    linha({ campaign_id: '11111', campaign_name: '  Hérnia   nov ', spend: '300' }),
    linha({ campaign_id: '22222', campaign_name: 'Coluna', spend: '100' }),
    linha({ campaign_id: 'x', campaign_name: 'sem id' }),
  ];
  const c = itensDe(linhas, 'campaign', 'BRL');
  assert.equal(c.length, 2);
  assert.equal(c[0]!.nome, 'Hérnia nov');
  assert.equal(c[0]!.parteDoGasto, 75);
  assert.equal(c[1]!.parteDoGasto, 25);
  const a = itensDe([linha({ ad_id: '33333', ad_name: 'Vídeo 1', campaign_id: '11111', campaign_name: 'Hérnia nov' }), linha({ ad_id: '44444', campaign_id: '11111' })], 'ad', 'BRL');
  assert.equal(a[0]!.campanhaNome, 'Hérnia nov');
  assert.equal(a[1]!.nome, 'Anúncio …44444', 'sem nome: o fim do id, nunca texto em branco');
});

test('ordenar: gasto/conversas/leads/cliques do maior; custo_contato e cpl do menor, sem base por último; empate = mais gasto', () => {
  const row = (id: string, gasto: string, conv: string) => linha({ campaign_id: id, campaign_name: id, spend: gasto, actions: conv === '0' ? [] : [{ action_type: ACAO_CONVERSA, value: conv }] });
  // numa chamada só: a «parte do gasto» de cada linha depende de todas
  const itens = itensDe([row('11111', '100', '10'), row('22222', '300', '10'), row('33333', '50', '0'), row('44444', '100', '40')], 'campaign', 'BRL');
  assert.deepEqual(ordenarItens(itens, 'gasto').map((x) => x.id), ['22222', '11111', '44444', '33333']);
  assert.deepEqual(ordenarItens(itens, 'conversas').map((x) => x.id), ['44444', '22222', '11111', '33333'], '40 · 10 e 10 (empate: o que gastou mais primeiro) · 0');
  assert.deepEqual(ordenarItens(itens, 'custo_contato').map((x) => x.id), ['44444', '11111', '22222', '33333'], 'R$ 2,50 · R$ 10 · R$ 30 · sem conversa por último');
  // `cpl` é o custo por LEAD da Meta (não por conversa): outra ordem, com a base própria
  const comLeads = itensDe([
    linha({ campaign_id: '11111', campaign_name: 'A', spend: '100', actions: [{ action_type: ACAO_LEAD, value: '2' }, { action_type: ACAO_CONVERSA, value: '50' }] }),
    linha({ campaign_id: '22222', campaign_name: 'B', spend: '100', actions: [{ action_type: ACAO_LEAD, value: '10' }, { action_type: ACAO_CONVERSA, value: '1' }] }),
    linha({ campaign_id: '33333', campaign_name: 'C', spend: '100', actions: [{ action_type: ACAO_CONVERSA, value: '9' }] }),
  ], 'campaign', 'BRL');
  assert.deepEqual(ordenarItens(comLeads, 'cpl').map((x) => x.nome), ['B', 'A', 'C'], 'custo por lead: B R$10 · A R$50 · C sem lead por último');
  assert.deepEqual(ordenarItens(comLeads, 'custo_contato').map((x) => x.nome), ['A', 'C', 'B'], 'custo por contato: A R$2 · C R$11,11 · B R$100');
  // ordenar por gasto vale mesmo com gastos minúsculos perto do total (a «parte do gasto» arredondada empataria em 0)
  const cauda = itensDe([linha({ campaign_id: '11111', campaign_name: 'Grande', spend: '1000000' }), linha({ campaign_id: '22222', campaign_name: 'Zeta', spend: '0.02' }), linha({ campaign_id: '33333', campaign_name: 'Alfa', spend: '0.01' })], 'campaign', 'BRL');
  assert.deepEqual(ordenarItens(cauda, 'gasto').map((x) => x.nome), ['Grande', 'Zeta', 'Alfa']);
  assert.ok(!('gastoBruto' in cauda[0]!), 'o gasto bruto não sai no objeto');
});

test('parâmetros: ordenar, limite e cursor — valor ruim é recusado com o campo; página devolve o próximo cursor', () => {
  assert.equal(resolverOrdem(undefined), 'gasto');
  assert.equal(resolverOrdem('cpl'), 'cpl');
  assert.deepEqual(resolverOrdem('abc'), { erro: { campo: 'ordenar', motivo: 'use gasto, conversas, leads, cliques, impressoes, cpl, custo_contato' } });
  assert.equal(resolverLimite(undefined), 50);
  assert.equal(resolverLimite('200'), 200);
  for (const ruim of ['0', '201', '-1', '1.5', 'abc', ['1']]) assert.ok(typeof resolverLimite(ruim as never) === 'object', String(ruim));
  assert.equal(resolverCursor(undefined), 0);
  assert.equal(resolverCursor('50'), 50);
  assert.ok(typeof resolverCursor('x') === 'object');
  const lista = [1, 2, 3, 4, 5];
  assert.deepEqual(paginar(lista, 0, 2), { itens: [1, 2], proximo: '2' });
  assert.deepEqual(paginar(lista, 4, 2), { itens: [5], proximo: null });
});
