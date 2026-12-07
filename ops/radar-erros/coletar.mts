/**
 * Coleta para o BACKTEST do radar de erros — SÓ LEITURA. Roda as MESMAS funções de leitura da produção (`radar-erros-banco.ts`) contra o banco
 * por `vps-ler-banco.sh` (transação read-only, 30 s), em pedaços de 7 dias, e guarda contagens e ids em `dados/` (nunca texto de paciente).
 *   npx tsx ops/radar-erros/coletar.mts 98 passos,turnos,repasse,paciente,idioma,sumiu,juiz
 * Precisa das variáveis de ambiente falsas dos testes (DATABASE_URL etc.) só para o módulo do Prisma carregar.
 */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const DIR = process.env.RADAR_DADOS ?? `${dirname(fileURLToPath(import.meta.url))}/dados`;
// Coleta SÓ LEITURA para o backtest: roda as MESMAS funções de leitura do radar contra o banco de produção (via vps-ler-banco.sh,
// que força transação read-only) e guarda o resultado em JSON local. Nenhum texto de paciente sai do Postgres (só contagens e ids).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

import { prisma } from '../../backend/src/lib/prisma.js';
import * as B from '../../backend/src/lib/radar-erros-banco.js';

const lit = (v: unknown): string => {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'sql' in v) return (v as { sql: string }).sql;
  if (Array.isArray(v)) return `ARRAY[${v.map(lit).join(',')}]`;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return `'${v.replaceAll("'", "''")}'`;
  throw new Error('tipo ' + typeof v);
};
let consultas = 0;
const consulta = async (strings: TemplateStringsArray, ...values: unknown[]) => {
  let sql = strings[0];
  values.forEach((v, i) => (sql += lit(v) + strings[i + 1]));
  sql = sql.replace(/;\s*$/, '');
  consultas++;
  const out = execFileSync(process.env.VPS_LER_BANCO ?? 'vps-ler-banco.sh', ['agente', `SELECT row_to_json(q) FROM (${sql}) q`], { encoding: 'utf8', maxBuffer: 1 << 29, timeout: 60_000 });
  return out.split('\n').filter(Boolean).map((l) => {
    const o = JSON.parse(l) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) if (k === 'hora' || k === 'ultimo' || k === 'em') o[k] = v === null ? null : new Date(String(v) + 'Z');
    return o;
  });
};
const tx = { $queryRaw: consulta, $executeRaw: async () => 0 };
(prisma as unknown as { $transaction: unknown }).$transaction = async (fn: (t: unknown) => unknown) => fn(tx);

const fim = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
const PASSO = 7; // dias por pedaço
const TOTAL = Number(process.argv[2] ?? 98);
const partes = process.argv[3] ? process.argv[3].split(',') : ['passos', 'turnos', 'repasse', 'paciente', 'idioma', 'sumiu', 'juiz'];
const saida: Record<string, { casos: unknown[]; dens: unknown[]; mudancas?: unknown[] }> = {};
const lerP: Record<string, (a: Date, d: number) => Promise<{ casos: unknown[]; dens?: unknown[] }>> = {
  passos: async (a, d) => ({ casos: await B.lerPassos(a, d) }),
  turnos: (a, d) => B.lerTurnos(a, d),
  repasse: (a, d) => B.lerRepasse(a, d),
  paciente: (a, d) => B.lerPaciente(a, d),
  idioma: async (a, d) => ({ casos: await B.lerIdioma(a, d) }),
  sumiu: (a, d) => B.lerSumiu(a, d),
  juiz: (a, d) => B.lerJuiz(a, d),
};
for (const p of partes) {
  if (p === 'config') {
    saida.config = { casos: [], dens: [], mudancas: await B.lerMudancas() };
    continue;
  }
  const t0 = Date.now();
  const acc = { casos: [] as unknown[], dens: [] as unknown[] };
  for (let desde = 0; desde < TOTAL; desde += PASSO) {
    const agora = new Date(fim.getTime() - desde * 86_400_000);
    try {
      const r = await lerP[p](agora, Math.min(PASSO, TOTAL - desde) * 24);
      acc.casos.push(...r.casos);
      if (r.dens) acc.dens.push(...r.dens);
    } catch (e) {
      console.error(p, 'pedaço', desde, 'falhou:', String((e as Error).message).slice(0, 200));
    }
  }
  saida[p] = acc;
  console.error(p, acc.casos.length, 'casos', acc.dens.length, 'dens', Math.round((Date.now() - t0) / 1000), 's');
}
mkdirSync(DIR, { recursive: true });
writeFileSync(`${DIR}/dados-${partes.join('+')}.json`, JSON.stringify({ fim: fim.toISOString(), saida }));
console.error('consultas', consultas);
