/** A sonda dos insights de modelo: separa «desligado na Meta» de «ninguém enviou», com cache por WABA e sem martelar a Meta. */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { _esquecerSondas, sondarInsightsDeModelo, type PortasDaSonda } from './whatsapp-modelos-insights.js';

const u = (waba: string) => ({ metaWabaId: waba, metaAccessToken: 'token-de-teste' });
const modelo = (id: string, status: string | null = 'APPROVED') => ({ id, name: `m${id}`, language: 'pt_BR', category: null, status });

function portas(o: { modelos?: ReturnType<typeof modelo>[]; analise?: 'desligados' | 'ligados' | 'erro' | 'lança'; relogio?: { t: number } }) {
  const n = { lista: 0, analise: 0, ids: [] as string[][] };
  const p: PortasDaSonda = {
    async listarModelos() { n.lista += 1; return { ok: true, data: o.modelos ?? [modelo('1')] }; },
    async analisar(_u, a) {
      n.analise += 1;
      n.ids.push(a.templateIds);
      if (o.analise === 'lança') throw new Error('rede');
      if (o.analise === 'erro') return { ok: false, error: 'x' };
      return { ok: true, data: { rows: [], ...(o.analise === 'desligados' ? { insightsDesligados: true } : {}) } };
    },
    agora: () => o.relogio?.t ?? 1_800_000_000_000,
  };
  return { p, n };
}

beforeEach(() => _esquecerSondas());

test('desligados / ligados / sem modelos aprovados / indisponível', async () => {
  assert.equal(await sondarInsightsDeModelo(u('a'), portas({ analise: 'desligados' }).p), 'desligados');
  assert.equal(await sondarInsightsDeModelo(u('b'), portas({ analise: 'ligados' }).p), 'ligados');
  assert.equal(await sondarInsightsDeModelo(u('c'), portas({ modelos: [modelo('1', 'REJECTED')] }).p), 'sem_modelos');
  assert.equal(await sondarInsightsDeModelo(u('d'), portas({ analise: 'erro' }).p), 'indisponivel');
  assert.equal(await sondarInsightsDeModelo(u('e'), portas({ analise: 'lança' }).p), 'indisponivel');
  assert.equal(await sondarInsightsDeModelo({ metaWabaId: null, metaAccessToken: null }, portas({}).p), 'indisponivel');
});

test('cache por WABA: 1 h quando a Meta respondeu; 5 min quando falhou; pedidos simultâneos dividem a mesma consulta', async () => {
  const rel = { t: 1_800_000_000_000 };
  const { p, n } = portas({ analise: 'desligados', relogio: rel });
  const [a, b, c] = await Promise.all([sondarInsightsDeModelo(u('w'), p), sondarInsightsDeModelo(u('w'), p), sondarInsightsDeModelo(u('w'), p)]);
  assert.deepEqual([a, b, c], ['desligados', 'desligados', 'desligados']);
  assert.equal(n.analise, 1);
  rel.t += 59 * 60_000;
  await sondarInsightsDeModelo(u('w'), p);
  assert.equal(n.analise, 1);
  rel.t += 2 * 60_000; // passou 1 h
  await sondarInsightsDeModelo(u('w'), p);
  assert.equal(n.analise, 2);
  // outra WABA tem o cache dela
  await sondarInsightsDeModelo(u('outra'), p);
  assert.equal(n.analise, 3);

  const falha = portas({ analise: 'erro', relogio: rel });
  await sondarInsightsDeModelo(u('f'), falha.p);
  rel.t += 4 * 60_000;
  await sondarInsightsDeModelo(u('f'), falha.p);
  assert.equal(falha.n.analise, 1);
  rel.t += 2 * 60_000;
  await sondarInsightsDeModelo(u('f'), falha.p);
  assert.equal(falha.n.analise, 2);
});

test('a sonda olha só 10 modelos aprovados (a Meta limita o lote)', async () => {
  const todos = Array.from({ length: 25 }, (_, i) => modelo(String(i + 1), i % 5 === 0 ? 'REJECTED' : 'APPROVED'));
  const { p, n } = portas({ modelos: todos, analise: 'ligados' });
  await sondarInsightsDeModelo(u('w'), p);
  assert.equal(n.ids[0]!.length, 10);
  assert.ok(n.ids[0]!.every((id) => Number(id) % 5 !== 1)); // nenhum REJECTED (ids 1, 6, 11, ...)
});
