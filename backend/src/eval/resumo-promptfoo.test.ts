import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** promptfoo/resumo.mjs: o custo da rodada chega ao resumo do Telegram e do GitHub; rodada sem contagem não mostra "US$ 0,00". */
const RESUMO = fileURLToPath(new URL('../../promptfoo/resumo.mjs', import.meta.url));

function rodar(resultados: unknown[], stats: unknown, formato: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'resumo-pf-'));
  const arq = join(dir, 'resultado.json');
  writeFileSync(arq, JSON.stringify({ results: { results: resultados, stats: { tokenUsage: stats } } }));
  const r = spawnSync(process.execPath, [RESUMO, arq, formato, 'https://exemplo.invalid/run/1'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

const caso = (nome: string, cost: number) => ({ testCase: { description: nome }, success: true, cost });

test('resumo: com custo e tokens, a linha de custo aparece no Telegram e no markdown', () => {
  const stats = { total: 51000, assertions: { total: 3000 } };
  const tg = rodar([caso('a (porto)', 0.0612), caso('b (serra)', 0.04)], stats, 'telegram');
  assert.match(tg, /Custo da rodada: US\$ 0\.10 \(Sofia\) · 54\.000 tokens/);
  assert.match(tg, /2\/2 casos passaram/);
  assert.match(rodar([caso('a (porto)', 0.06)], stats, 'markdown'), /Custo da rodada: US\$ 0\.06/);
});

test('resumo: rodada SEM contagem (provedor antigo) não inventa "US$ 0,00"', () => {
  const tg = rodar([caso('a (porto)', 0)], { total: 0 }, 'telegram');
  assert.doesNotMatch(tg, /Custo da rodada/);
});
