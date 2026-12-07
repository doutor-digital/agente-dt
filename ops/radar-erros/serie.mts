/** Série diária de uma unidade × categoria (`npx tsx ops/radar-erros/serie.mts <slug|*rede*> <categoria> AAAA-MM-DD AAAA-MM-DD`): n, taxa, base, razão e se avisaria. */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { CATEGORIA_POR_ID, avaliarSerie, indexar, type Casos, type Denominador } from '../../backend/src/lib/radar-erros.js';
const dir = (process.env.RADAR_DADOS ?? `${dirname(fileURLToPath(import.meta.url))}/dados`) + '/';
const [unidade, catId, de, ate] = process.argv.slice(2);
let casos: Casos[] = [], dens: Denominador[] = [];
for (const f of readdirSync(dir).filter((f) => /^dados-[a-z+]+\.json$/.test(f))) {
  const j = JSON.parse(readFileSync(dir + f, 'utf8'));
  for (const p of Object.values(j.saida) as any[]) { casos.push(...p.casos); dens.push(...p.dens); }
}
const ix = indexar({ casos, dens });
const cat = CATEGORIA_POR_ID.get(catId)!;
const D = 86_400_000;
for (let t = Date.parse(de + 'T03:00:00Z'); t <= Date.parse(ate + 'T03:00:00Z'); t += D) {
  const s = avaliarSerie(ix, unidade, cat, t + D - 1)!; // fim do dia BRT
  if (!s) { console.log(new Date(t).toISOString().slice(0, 10), '-'); continue; }
  console.log(new Date(t).toISOString().slice(0, 10), `24h n=${s.j24.n} den=${s.j24.den} taxa=${s.j24.taxa.toFixed(1)} base=${s.j24.base.toFixed(2)} ${s.j24.razao.toFixed(1)}x p=${s.j24.p.toExponential(1)} | 7d n=${s.j7.n} ${s.j7.razao.toFixed(1)}x`, s.pico ? `PICO(${s.pico})` : '', s.zero ? 'ZERO' : '');
}
