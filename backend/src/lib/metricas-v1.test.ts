/** `/api/v1` — o que é puro: período (em Belém), balde da série, taxa/variação (divisor zero = null) e o estado das fontes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baldeDoDia, envelope, FONTE_PARADA_MS, fontesDaUnidade, ehErro, paramTexto, resolverGranularidade, resolverPeriodoV1, resumirFonte, taxa, variacaoPct, type PeriodoV1 } from './metricas-v1.js';
import { agregarModelos, janelaConhecida, montarCustosDaUnidade, totaisPorMoeda } from './metricas-v1-whatsapp.js';

// quarta 18/11/2026, 11:00 em Belém
const AGORA = Date.parse('2026-11-18T14:00:00Z');
const ok = (q: Record<string, unknown>) => {
  const r = resolverPeriodoV1(q, AGORA);
  assert.ok(!ehErro(r), JSON.stringify(r));
  return r as Exclude<typeof r, { erro: unknown }>;
};

test('períodos nomeados, em Belém: o padrão é 7d; hoje, 15d, mês, mês anterior; a janela anterior tem o mesmo tamanho', () => {
  assert.deepEqual([ok({}).de, ok({}).ate], ['2026-11-12', '2026-11-18']);
  assert.deepEqual([ok({ periodo: 'hoje' }).de, ok({ periodo: 'hoje' }).ate], ['2026-11-18', '2026-11-18']);
  assert.deepEqual([ok({ periodo: '15d' }).de, ok({ periodo: '15d' }).dias], ['2026-11-04', 15]);
  assert.deepEqual([ok({ periodo: 'mes' }).de, ok({ periodo: 'mes' }).ate], ['2026-11-01', '2026-11-18']);
  const ant = ok({ periodo: 'mes_anterior' });
  assert.deepEqual([ant.de, ant.ate, ant.dias], ['2026-10-01', '2026-10-31', 31]);
  assert.deepEqual(ok({ periodo: '7d' }).anterior, { de: '2026-11-05', ate: '2026-11-11' });
  // 01h30 UTC de 19/11 ainda é 18/11 em Belém
  assert.equal((resolverPeriodoV1({ periodo: 'hoje' }, Date.parse('2026-11-19T01:30:00Z')) as { de: string }).de, '2026-11-18');
});

test('comparar=anterior: mês e mês anterior comparam com o MÊS de calendário anterior (o mesmo trecho); o resto, a janela de mesmo tamanho', () => {
  assert.deepEqual(ok({ periodo: 'mes' }).anterior, { de: '2026-10-01', ate: '2026-10-18' });
  assert.deepEqual(ok({ periodo: 'mes_anterior' }).anterior, { de: '2026-09-01', ate: '2026-09-30' }); // outubro (31 dias) contra setembro inteiro, não 31/08 a 30/09
  // dia 31 do mês corrente contra um mês mais curto: não passa do fim dele
  const fim = resolverPeriodoV1({ periodo: 'mes' }, Date.parse('2026-12-31T15:00:00Z')) as { anterior: { de: string; ate: string } };
  assert.deepEqual(fim.anterior, { de: '2026-11-01', ate: '2026-11-30' });
  assert.deepEqual(ok({ periodo: '15d' }).anterior, { de: '2026-10-20', ate: '2026-11-03' });
  assert.deepEqual(ok({ de: '2026-11-03', ate: '2026-11-05' }).anterior, { de: '2026-10-31', ate: '2026-11-02' });
});

test('mês anterior em janeiro cruza o ano; de/ate personalizados valem até 93 dias', () => {
  const r = resolverPeriodoV1({ periodo: 'mes_anterior' }, Date.parse('2027-01-10T15:00:00Z')) as { de: string; ate: string };
  assert.deepEqual([r.de, r.ate], ['2026-12-01', '2026-12-31']);
});

test('de/ate: 93 dias passam, 94 não; data impossível, ordem trocada e mistura com periodo são recusadas', () => {
  assert.equal(ok({ de: '2026-08-18', ate: '2026-11-18' }).dias, 93);
  for (const q of [{ de: '2026-08-17', ate: '2026-11-18' }, { de: '2026-02-30', ate: '2026-03-01' }, { de: '2026-11-10', ate: '2026-11-01' }, { periodo: 'mes', de: '2026-11-01', ate: '2026-11-02' }, { periodo: '' }, { de: '2026-11-01' }]) {
    assert.ok(ehErro(resolverPeriodoV1(q, AGORA)), JSON.stringify(q));
  }
});

test('granularidade: padrão total; valor fora da lista é recusado', () => {
  assert.equal(resolverGranularidade(undefined), 'total');
  assert.equal(resolverGranularidade('semana'), 'semana');
  assert.ok(ehErro(resolverGranularidade('hora')));
});

test('balde da série: dia, segunda-feira da semana (inclusive domingo) e mês', () => {
  assert.equal(baldeDoDia('2026-11-18', 'dia'), '2026-11-18');
  assert.equal(baldeDoDia('2026-11-18', 'semana'), '2026-11-16'); // quarta → segunda
  assert.equal(baldeDoDia('2026-11-22', 'semana'), '2026-11-16'); // domingo ainda é da semana que começou na segunda
  assert.equal(baldeDoDia('2026-11-23', 'semana'), '2026-11-23');
  assert.equal(baldeDoDia('2026-11-18', 'mes'), '2026-11');
});

test('taxa e variação: divisor zero é null (nunca 0, NaN ou Infinity)', () => {
  assert.equal(taxa(1, 0), null);
  assert.equal(taxa(1, 3), 33.33);
  assert.equal(variacaoPct(5, 0), null);
  assert.equal(variacaoPct(15, 10), 50);
  assert.equal(variacaoPct(5, 10), -50);
});

test('fontes da unidade: sem credencial = conectar; sincronizado agora = ok; parado há >48 h = parcial; nunca vazam credencial', () => {
  const base = { agora: AGORA, anuncios: { falta: [] as string[] }, instagram: { credencial: false } };
  const recente = new Date(AGORA - 3600_000);
  const velho = new Date(AGORA - FONTE_PARADA_MS - 1);
  const por = (e: Parameters<typeof fontesDaUnidade>[0]) => Object.fromEntries(fontesDaUnidade(e).map((f) => [f.fonte, f]));
  const certo = por({ ...base, whatsapp: { credencial: true, moeda: 'BRL', ultimaSync: recente }, modelos: { credencial: true, ultimaSync: recente } });
  assert.deepEqual([certo.whatsapp_custo!.estado, certo.whatsapp_custo!.moeda, certo.whatsapp_modelos!.estado], ['ok', 'BRL', 'ok']);
  const parado = por({ ...base, whatsapp: { credencial: true, moeda: 'USD', ultimaSync: velho }, modelos: { credencial: true, ultimaSync: null } });
  assert.equal(parado.whatsapp_custo!.estado, 'parcial');
  assert.equal(parado.whatsapp_modelos!.estado, 'parcial');
  assert.match(parado.whatsapp_modelos!.motivo!, /insights de modelo desligados na Meta/);
  // sync de modelo velho (90 dias) NÃO é ok: a mesma regra de 48 h do custo
  const modeloVelho = por({ ...base, whatsapp: { credencial: true, moeda: 'USD', ultimaSync: recente }, modelos: { credencial: true, ultimaSync: new Date(AGORA - 90 * 86_400_000) } });
  assert.equal(modeloVelho.whatsapp_modelos!.estado, 'parcial');
  assert.match(modeloVelho.whatsapp_modelos!.motivo!, /48 h/);
  assert.equal(modeloVelho.whatsapp_modelos!.atualizadoEm, new Date(AGORA - 90 * 86_400_000).toISOString());
  const sem = por({ ...base, anuncios: { falta: ['x'] }, whatsapp: { credencial: false, moeda: null, ultimaSync: null }, modelos: { credencial: false, ultimaSync: null } });
  assert.deepEqual([sem.whatsapp_custo!.estado, sem.meta_ads!.estado, sem.instagram!.estado], ['conectar', 'conectar', 'conectar']);
});

test('resumo da fonte na conta: tudo ok = ok; nenhuma = conectar; mistura = parcial; sem unidade = conectar', () => {
  const f = (estado: 'ok' | 'conectar' | 'parcial') => ({ fonte: 'a', estado, modo: 'sincronizado' as const, atualizadoEm: null, motivo: null });
  assert.equal(resumirFonte('a', [f('ok'), f('ok')]).estado, 'ok');
  assert.equal(resumirFonte('a', [f('conectar'), f('conectar')]).estado, 'conectar');
  assert.equal(resumirFonte('a', [f('ok'), f('conectar')]).estado, 'parcial');
  assert.equal(resumirFonte('a', []).estado, 'conectar');
});

test('envelope: o formato do contrato (conta, unidades, periodo com fuso (UTC: os dias da Meta), dados, fontes, avisos, pagina)', () => {
  const e = envelope({ conta: 7, unidades: ['x'], periodo: { de: '2026-11-01', ate: '2026-11-02' }, granularidade: 'dia', dados: {}, fontes: [] });
  assert.deepEqual(Object.keys(e), ['conta', 'unidades', 'periodo', 'dados', 'fontes', 'avisos', 'pagina']);
  assert.deepEqual(e.periodo, { de: '2026-11-01', ate: '2026-11-02', fuso: 'UTC', granularidade: 'dia' });
  assert.equal(envelope({ conta: 7, unidades: [], dados: {}, fontes: [] }).periodo, null);
});

const L = (dia: string, volume: number, custo: number) => ({ dia, categoria: 'X', tipo: 'REGULAR', volume, custo });
const K = (desde: string, ate: string) => ({ desde, ate });
const U = { slug: 'p', nome: 'P' };

test('custos: unidade sem moeda não vira «zero dólares»; totais por moeda não misturam; custo/mensagem sem volume é null', () => {
  const periodo = ok({ de: '2026-11-01', ate: '2026-11-14' });
  const sem = montarCustosDaUnidade({ slug: 'a', nome: 'A' }, null, [], periodo, 'total', true, null);
  assert.deepEqual([sem.custo, sem.volume, sem.comparacao, sem.completo], [null, null, null, false]);
  // dia que CHEGOU sem nenhuma linha = zero de verdade (a Meta não manda linha de dia sem envio)
  const vazia = montarCustosDaUnidade({ slug: 'b', nome: 'B' }, 'BRL', [], periodo, 'total', false, K('2026-10-01', '2026-11-14'));
  assert.deepEqual([vazia.custo, vazia.custoPorMensagem, vazia.completo], [{ valor: 0, moeda: 'BRL' }, null, true]);
  const brl = montarCustosDaUnidade({ slug: 'c', nome: 'C' }, 'BRL', [L('2026-11-02', 2, 10)], periodo, 'total', false, K('2026-10-01', '2026-11-14'));
  const usd = montarCustosDaUnidade({ slug: 'd', nome: 'D' }, 'USD', [L('2026-11-02', 3, 4)], periodo, 'total', false, K('2026-10-01', '2026-11-14'));
  assert.deepEqual(totaisPorMoeda([sem, vazia, brl, usd]), [
    { moeda: 'BRL', unidades: 2, volume: 2, custo: { valor: 10, moeda: 'BRL' }, completo: true },
    { moeda: 'USD', unidades: 1, volume: 3, custo: { valor: 4, moeda: 'USD' }, completo: true },
  ]);
});

test('totais por moeda: unidade COM moeda e SEM custo no período deixa o total da moeda completo:false (e sem valor nenhum, a linha vai null, não 0)', () => {
  const periodo = ok({ periodo: 'hoje' }); // 18/11
  const chegou = montarCustosDaUnidade(U, 'USD', [L('2026-11-18', 1, 2)], periodo, 'total', false, K('2026-10-01', '2026-11-18'));
  const naoChegou = montarCustosDaUnidade({ slug: 'q', nome: 'Q' }, 'USD', [], periodo, 'total', false, K('2026-11-20', '2026-11-30')); // 1ª linha só em 20/11
  assert.equal(naoChegou.custo, null);
  assert.deepEqual(totaisPorMoeda([chegou, naoChegou]), [{ moeda: 'USD', unidades: 1, volume: 1, custo: { valor: 2, moeda: 'USD' }, completo: false }]);
  assert.deepEqual(totaisPorMoeda([naoChegou]), [{ moeda: 'USD', unidades: 0, volume: null, custo: null, completo: false }]);
});

test('custos: dia que ainda não chegou da Meta NÃO é zero — hoje = null; 7d só soma o que chegou', () => {
  // hoje = 18/11 (AGORA); a Meta entregou até 17/11
  const hoje = ok({ periodo: 'hoje' });
  const h = montarCustosDaUnidade(U, 'USD', [L('2026-11-17', 10, 5)], hoje, 'total', true, K('2026-10-01', '2026-11-17'));
  assert.deepEqual([h.volume, h.custo, h.custoPorMensagem, h.completo], [null, null, null, false]);
  assert.deepEqual([h.porCategoria, h.porTipo], [[], []]);

  const sete = ok({ periodo: '7d' }); // 12/11 a 18/11
  const s = montarCustosDaUnidade(U, 'USD', [L('2026-11-16', 10, 5), L('2026-11-17', 10, 3), L('2026-11-18', 99, 99)], sete, 'dia', false, K('2026-10-01', '2026-11-17'));
  assert.deepEqual([s.volume, s.custo, s.completo, s.completoAte, s.completoDesde], [20, { valor: 8, moeda: 'USD' }, false, '2026-11-17', '2026-10-01']); // o dado do 18 (incompleto) não entra
  assert.equal(s.serie.length, 7);
  assert.deepEqual(s.serie.map((x) => x.custo?.valor ?? null), [0, 0, 0, 0, 5, 3, null]); // dias que chegaram sem linha = 0; o 18 = null
  assert.equal(s.serie[6]!.volume, null);
  assert.equal(s.serie[6]!.completo, false);
  assert.equal(s.serie[5]!.completo, true);
});

test('custos: dia ANTES da 1ª linha sincronizada não é zero (a sonda: 1 USD/dia desde 20/10; mês anterior em 01/12 NÃO cresce +150%)', () => {
  const dec1 = Date.parse('2026-12-01T15:00:00Z');
  const periodo = resolverPeriodoV1({ periodo: 'mes_anterior' }, dec1) as PeriodoV1; // nov inteiro; anterior = out inteiro
  const linhas = [];
  for (let d = new Date('2026-10-20T00:00:00Z'); d <= new Date('2026-11-30T00:00:00Z'); d = new Date(d.getTime() + 86_400_000)) linhas.push(L(d.toISOString().slice(0, 10), 1, 1));
  const conhecida = janelaConhecida(new Date('2026-10-20T00:00:00Z'), new Date('2026-12-01T03:00:30Z'));
  assert.deepEqual(conhecida, { desde: '2026-10-20', ate: '2026-11-30' });
  const r = montarCustosDaUnidade(U, 'USD', linhas, periodo, 'total', true, conhecida);
  assert.deepEqual([r.custo, r.completo], [{ valor: 30, moeda: 'USD' }, true]);
  const c = r.comparacao!;
  assert.equal(c.completo, false); // outubro não chegou inteiro
  // só as posições em que os dois lados chegaram (dia 20 a 30 do mês): 11 dias de cada lado
  assert.deepEqual([c.atual!.de, c.atual!.ate, c.atual!.custo.valor], ['2026-11-20', '2026-11-30', 11]);
  assert.deepEqual([c.anterior!.de, c.anterior!.ate, c.anterior!.custo.valor], ['2026-10-20', '2026-10-30', 11]);
  assert.equal(c.cortadoEm, '2026-11-30');
  assert.equal(c.variacaoCustoPct, 0);
  // um período inteiro ANTES da 1ª linha não tem valor nenhum
  const antes = montarCustosDaUnidade(U, 'USD', linhas, ok({ de: '2026-10-01', ate: '2026-10-10' }), 'dia', true, conhecida);
  assert.deepEqual([antes.custo, antes.volume, antes.completo], [null, null, false]);
  assert.ok(antes.serie.every((x) => x.custo === null && !x.completo));
  assert.deepEqual([antes.comparacao!.atual, antes.comparacao!.variacaoCustoPct], [null, null]);
});

test('comparação: o período padrão (7d, hoje, 15d, mes) COMPARA o trecho que chegou, não fica sempre null; os dois períodos inteiros comparam inteiros', () => {
  // 7d = 12 a 18/11, a Meta entregou até 17/11: 6 dias contra os 6 primeiros dias da semana anterior (5 a 10/11)
  const sete = ok({ periodo: '7d' });
  const linhas = [L('2026-11-05', 1, 10), L('2026-11-10', 1, 10), L('2026-11-11', 1, 99) /* 7º dia da anterior: fora do trecho */, L('2026-11-12', 1, 30), L('2026-11-17', 1, 30)];
  const r = montarCustosDaUnidade(U, 'USD', linhas, sete, 'total', true, K('2026-10-01', '2026-11-17'));
  const c = r.comparacao!;
  assert.equal(c.completo, false);
  assert.equal(c.cortadoEm, '2026-11-17');
  assert.deepEqual([c.atual!.de, c.atual!.ate, c.atual!.custo.valor], ['2026-11-12', '2026-11-17', 60]);
  assert.deepEqual([c.anterior!.de, c.anterior!.ate, c.anterior!.custo.valor], ['2026-11-05', '2026-11-10', 20]);
  assert.equal(c.variacaoCustoPct, 200);
  // hoje: nenhum dia de hoje chegou → sem trecho, variação null (e não «−100% vs ontem»)
  const h = montarCustosDaUnidade(U, 'USD', [L('2026-11-17', 1, 5)], ok({ periodo: 'hoje' }), 'total', true, K('2026-10-01', '2026-11-17'));
  assert.deepEqual([h.comparacao!.atual, h.comparacao!.anterior, h.comparacao!.variacaoCustoPct, h.comparacao!.cortadoEm], [null, null, null, null]);
  // mes: 1 a 18/11 cortado em 17/11 contra 1 a 17/10
  const m = montarCustosDaUnidade(U, 'USD', [L('2026-10-01', 1, 5), L('2026-10-17', 1, 5), L('2026-10-18', 1, 50), L('2026-11-01', 1, 10), L('2026-11-17', 1, 10)], ok({ periodo: 'mes' }), 'total', true, K('2026-10-01', '2026-11-17'));
  assert.deepEqual([m.comparacao!.atual!.ate, m.comparacao!.anterior!.ate, m.comparacao!.variacaoCustoPct], ['2026-11-17', '2026-10-17', 100]);
  // tudo chegou: períodos inteiros (mes_anterior: nov 30 dias × out 31 dias, o 31/10 entra)
  const dec1 = resolverPeriodoV1({ periodo: 'mes_anterior' }, Date.parse('2026-12-01T15:00:00Z')) as PeriodoV1;
  const inteira = montarCustosDaUnidade(U, 'USD', [L('2026-10-31', 1, 5), L('2026-11-30', 1, 10)], dec1, 'total', true, K('2026-10-01', '2026-11-30'));
  assert.deepEqual([inteira.comparacao!.completo, inteira.comparacao!.cortadoEm, inteira.comparacao!.anterior!.ate, inteira.comparacao!.variacaoCustoPct], [true, null, '2026-10-31', 100]);
});

test('janela conhecida: do 1º dia com linha até o dia ANTERIOR ao último sync (sem linha em dia quieto não vira «incompleto»); sem linha ou sem sync = null', () => {
  const d = (s: string) => new Date(s);
  assert.deepEqual(janelaConhecida(d('2026-10-20T00:00:00Z'), d('2026-12-01T03:00:30Z')), { desde: '2026-10-20', ate: '2026-11-30' });
  // última linha na sexta, sync no domingo 03h: sábado e domingo-1 chegaram (zero de verdade), não ficam «incompletos»
  assert.deepEqual(janelaConhecida(d('2026-10-01T00:00:00Z'), d('2026-11-29T03:00:00Z')), { desde: '2026-10-01', ate: '2026-11-28' });
  assert.equal(janelaConhecida(null, null), null);
  assert.equal(janelaConhecida(d('2026-12-01T00:00:00Z'), null), null);
  // 1ª linha é do dia do sync (ainda correndo): nada completo ainda
  assert.equal(janelaConhecida(d('2026-12-01T00:00:00Z'), d('2026-12-01T03:00:30Z')), null);
});

test('serie semanal/mensal: balde com dia que não chegou fica completo:false (valor só dos dias que chegaram)', () => {
  const r = montarCustosDaUnidade(U, 'USD', [L('2026-11-10', 1, 2)], ok({ de: '2026-11-09', ate: '2026-11-15' }), 'semana', false, K('2026-10-01', '2026-11-10'));
  assert.deepEqual(r.serie, [{ data: '2026-11-09', volume: 1, custo: { valor: 2, moeda: 'USD' }, completo: false }]);
});

test('comparar=anterior de mes_anterior: o mês anterior a ele INTEIRO (nov×out inteiro com 31 dias; mar: fev×jan inteiro)', () => {
  const nov = resolverPeriodoV1({ periodo: 'mes_anterior' }, Date.parse('2026-12-01T15:00:00Z')) as { de: string; ate: string; anterior: { de: string; ate: string } };
  assert.deepEqual([nov.de, nov.ate, nov.anterior], ['2026-11-01', '2026-11-30', { de: '2026-10-01', ate: '2026-10-31' }]);
  const fev = resolverPeriodoV1({ periodo: 'mes_anterior' }, Date.parse('2027-03-10T15:00:00Z')) as { de: string; ate: string; anterior: { de: string; ate: string } };
  assert.deepEqual([fev.de, fev.ate, fev.anterior], ['2027-02-01', '2027-02-28', { de: '2027-01-01', ate: '2027-01-31' }]);
  // mês corrente: o mesmo trecho, sem passar do fim do mês anterior
  const mar = resolverPeriodoV1({ periodo: 'mes' }, Date.parse('2027-03-31T15:00:00Z')) as { anterior: { de: string; ate: string } };
  assert.deepEqual(mar.anterior, { de: '2027-02-01', ate: '2027-02-28' });
});

test('de/ate com mais de 93 dias: o erro aponta o campo de/ate (não «periodo»)', () => {
  const r = resolverPeriodoV1({ de: '2026-01-01', ate: '2026-11-01' }, AGORA);
  assert.ok(ehErro(r));
  assert.equal((r as { erro: { campo: string } }).erro.campo, 'de');
});

test('modelos: soma por (nome, idioma); taxas saem dos contadores somados, não da média das taxas', () => {
  const r = agregarModelos([
    { nome: 'm', idioma: 'pt_BR', enviadas: 10, entregues: 10, lidas: 10, cliques: 0 },
    { nome: 'm', idioma: 'pt_BR', enviadas: 90, entregues: 45, lidas: 0, cliques: 0 },
    { nome: null, idioma: '', enviadas: 0, entregues: 0, lidas: 0, cliques: 0 },
  ]);
  assert.equal(r.modelos[0]!.enviadas, 100);
  assert.equal(r.modelos[0]!.taxaEntrega, 55); // (10+45)/100, não a média de 100% e 50%
  assert.equal(r.modelos[1]!.nome, '(sem nome)');
  assert.equal(r.modelos[1]!.taxaLeitura, null);
});

test('parâmetro de query: só texto simples (ausente = undefined; vazio, repetido, objeto e número = null, recusados)', () => {
  assert.equal(paramTexto(undefined), undefined);
  assert.equal(paramTexto(' abc '), 'abc');
  for (const v of ['', '   ', ['a', 'b'], { a: 1 }, 5]) assert.equal(paramTexto(v), null);
});
