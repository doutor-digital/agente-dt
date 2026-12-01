/** `/api/v1` — o que é puro: o estado das fontes, o resumo por conta e o envelope. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, FONTE_PARADA_MS, fontesDaUnidade, paramTexto, resumirFonte } from './metricas-v1.js';

// quarta 18/11/2026, 11:00 em Belém
const AGORA = Date.parse('2026-11-18T14:00:00Z');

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


test('parâmetro de query: só texto simples (ausente = undefined; vazio, repetido e objeto = null, recusados)', () => {
  assert.equal(paramTexto(undefined), undefined);
  assert.equal(paramTexto(' abc '), 'abc');
  for (const v of ['', '   ', ['a', 'b'], { a: 1 }, 5]) assert.equal(paramTexto(v), null);
});
