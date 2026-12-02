/**
 * Simula a 1ª RODADA do radar depois do deploy, contra o banco de produção, SÓ LEITURA: lê tudo como o worker (carga cheia em pedaços),
 * avalia, roda `rodarRadar` com o estado VAZIO e mostra as mensagens que sairiam e o resumo das 8 h. Não envia nada, não escreve nada.
 *   npx tsx ops/radar-erros/primeira-rodada.mts            (variáveis falsas dos testes só para o módulo do Prisma carregar)
 */
import { execFileSync } from 'node:child_process';
import { prisma } from '../../backend/src/lib/prisma.js';
import { lerRadar } from '../../backend/src/lib/radar-erros-banco.js';
import { avaliarRadar, indexar, montarTextoDoResumo, resumirODia, rodarRadar, sinaisParaAvisar, inicioDoDiaBrasilia, configDoRadar } from '../../backend/src/lib/radar-erros.js';
import type { EstadoAlerta, EstadoStore } from '../../backend/src/lib/vigia-rede.js';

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
  consultas++;
  const out = execFileSync(process.env.VPS_LER_BANCO ?? 'vps-ler-banco.sh', ['agente', `SELECT row_to_json(q) FROM (${sql.replace(/;\s*$/, '')}) q`], { encoding: 'utf8', maxBuffer: 1 << 29, timeout: 60_000 });
  return out.split('\n').filter(Boolean).map((l) => {
    const o = JSON.parse(l) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) if (['hora', 'ultimo', 'em'].includes(k) && typeof v === 'string') o[k] = new Date(v + 'Z');
    return o;
  });
};
const tx = { $queryRaw: consulta, $executeRaw: async () => 0 };
(prisma as unknown as { $transaction: unknown }).$transaction = async (fn: (t: unknown) => unknown) => fn(tx);

const agora = new Date(process.env.AGORA ?? Date.now());
const cfg = configDoRadar();
const leitura = await lerRadar(agora, cfg.ignorar);
console.log(`leitura: ${consultas} consultas, ${leitura.casos.length} linhas de casos, ${leitura.dens.length} de denominador, falhas: ${leitura.falhas.join(',') || 'nenhuma'}`);
const ix = indexar({ casos: leitura.casos, dens: leitura.dens, mudancas: leitura.mudancas });
const todos = avaliarRadar(ix, agora.getTime()).filter((s) => leitura.cobertas.has(s.cat));
const avisar = sinaisParaAvisar(todos);
console.log(`\nsinais que cruzariam o limiar (antes de agrupar e do teto): ${avisar.length}`);
for (const s of avisar) console.log(`  ${s.nome} · ${s.cat} · ${s.queda ? `queda ${s.queda.n} de ~${Math.round(s.queda.esperado)}` : `${s.pico ?? 'zero'} n=${(s.pico === '7d' ? s.j7 : s.j24).n} ${(s.pico === '7d' ? s.j7 : s.j24).razao.toFixed(1)}x`}`);

const m = new Map<string, EstadoAlerta>();
const store: EstadoStore = {
  async listar() { return [...m.values()]; },
  async abrir(chave, a, v) { m.set(chave, { chave, abertoEm: a, ultimoVistoEm: v, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null }); },
  async visto() {},
  async avisou(chave, q) { const e = m.get(chave); if (e) e.ultimoAvisoEm = q; },
  async fechar(chave, q) { const e = m.get(chave); if (e) e.resolvidoEm = q; },
};
const enviados: string[] = [];
const r = await rodarRadar({ sinais: todos, cobertas: leitura.cobertas, store, enviar: async (t) => (enviados.push(t), true), agora });
console.log(`\n=== MENSAGENS QUE SAIRIAM NA 1ª RODADA: ${enviados.length} (adiadas por falta de vaga: ${r.filter((x) => x.adiado).length}) ===`);
enviados.forEach((t, i) => console.log(`\n[${i + 1}] ${t}`));
console.log('\n=== RESUMO DAS 8 h ===\n' + montarTextoDoResumo(resumirODia(ix, agora.getTime(), inicioDoDiaBrasilia(agora.getTime()) - 24 * 3_600_000, { cobertas: leitura.cobertas, falhas: leitura.falhas })));
