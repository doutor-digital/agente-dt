/** `/api/v1` — o que é puro: período (em Belém), balde da série, taxa/variação (divisor zero = null) e o estado das fontes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baldeDoDia, envelope, FONTE_PARADA_MS, fontesDaUnidade, ehErro, paramTexto, resolverGranularidade, resolverPeriodoV1, resumirFonte, taxa, variacaoPct } from './metricas-v1.js';
import { agregarModelos, montarCustosDaUnidade, totaisPorMoeda } from './metricas-v1-whatsapp.js';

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

test('custos: unidade sem moeda não vira «zero dólares»; totais por moeda não misturam; custo/mensagem sem volume é null', () => {
  const periodo = ok({ de: '2026-11-01', ate: '2026-11-14' });
  const sem = montarCustosDaUnidade({ slug: 'a', nome: 'A' }, null, [], periodo, 'total', true);
  assert.deepEqual([sem.custo, sem.volume, sem.comparacao], [null, null, null]);
  const vazia = montarCustosDaUnidade({ slug: 'b', nome: 'B' }, 'BRL', [], periodo, 'dia', false);
  assert.deepEqual([vazia.custo, vazia.custoPorMensagem, vazia.serie], [{ valor: 0, moeda: 'BRL' }, null, []]);
  const brl = montarCustosDaUnidade({ slug: 'c', nome: 'C' }, 'BRL', [{ dia: '2026-11-02', categoria: 'X', tipo: 'REGULAR', volume: 2, custo: 10 }], periodo, 'total', false);
  const usd = montarCustosDaUnidade({ slug: 'd', nome: 'D' }, 'USD', [{ dia: '2026-11-02', categoria: 'X', tipo: 'REGULAR', volume: 3, custo: 4 }], periodo, 'total', false);
  assert.deepEqual(totaisPorMoeda([sem, vazia, brl, usd]), [
    { moeda: 'BRL', unidades: 2, volume: 2, custo: { valor: 10, moeda: 'BRL' } },
    { moeda: 'USD', unidades: 1, volume: 3, custo: { valor: 4, moeda: 'USD' } },
  ]);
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
