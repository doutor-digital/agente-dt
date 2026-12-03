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

test('resumo: com tokens vindos do cache de prompt, a linha soma o cacheRead de cada resposta (e ignora o `cached` do Promptfoo, que é outro cache)', () => {
  const comCache = (nome: string, lidos: number) => ({
    ...caso(nome, 0.9),
    response: { tokenUsage: { completionDetails: { cacheReadInputTokens: lidos, cacheCreationInputTokens: 0 } } },
  });
  const tg = rodar([comCache('a (porto)', 1_000_000), comCache('b (serra)', 500_000)], { total: 2_000_000, cached: 7, assertions: { total: 49_000 } }, 'telegram');
  assert.match(tg, /US\$ 1\.80/);
  assert.match(tg, /1\.500\.000 lidos do cache de prompt/);
  // sem cacheRead nas respostas: o `cached` do Promptfoo sozinho NÃO vira «lido do cache de prompt»
  assert.doesNotMatch(rodar([caso('a (porto)', 0.1)], { total: 1000, cached: 900 }, 'telegram'), /lidos do cache/);
});
