/**
 * Confere o «Checklist da clínica» de uma unidade (mesmo motor da tela). SÓ LEITURA.
 *   pnpm exec tsx src/scripts/conferir-checklist.ts --slug imperatriz [--json]
 * Sem DATABASE_URL somente-leitura o script não deveria rodar em produção: use `options=-c default_transaction_read_only=on` na URL.
 */
import { prisma } from '../lib/prisma.js';
import { checklistDaUnidade } from '../lib/checklist-clinica/fonte-prisma.js';
import type { ChecklistConferido, ItemConferido } from '../lib/checklist-clinica/conferir.js';

function arg(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function formatarTexto(r: ChecklistConferido): string {
  const L: string[] = [];
  L.push(`Checklist — ${r.unidade.nome} (${r.unidade.slug})`);
  L.push(r.dataEntrega ? `Entrega: ${dataBr(r.dataEntrega)} (hoje ${dataBr(r.hoje)})` : 'Sem data de entrega: defina para ver prazos.');
  L.push(`Faltam ${r.faltam}`);
  const p: ItemConferido | null = r.proximoVencido;
  if (p) L.push('', `${p.vencido ? '>>> VENCIDO' : '>>> PRÓXIMO'}: [${p.id}] ${p.titulo} — ${p.quem.join(' + ')} · ${p.quando}${p.prazo ? ` · prazo ${dataBr(p.prazo)}` : ''}`);
  for (const b of r.blocos) {
    const falta = b.itens.filter((i) => i.status === 'falta' || i.status === 'sem_dado');
    if (falta.length === 0) continue;
    L.push('', `${b.bloco}. ${b.nome}`);
    for (const i of falta) L.push(`  [${i.id}] ${i.status === 'sem_dado' ? '?' : 'x'} ${i.titulo} — ${i.prova}${i.vencido ? '  (VENCIDO)' : ''}`);
  }
  for (const a of r.avisos) L.push('', `Aviso: ${a}`);
  return L.join('\n');
}

async function main() {
  const slug = arg('slug');
  if (!slug) {
    console.error('Uso: conferir-checklist.ts --slug <slug> [--json]');
    process.exit(2);
  }
  const r = await checklistDaUnidade(prisma, slug);
  if (!r) {
    console.error(`Unidade «${slug}» não encontrada.`);
    process.exit(1);
  }
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : formatarTexto(r));
}

if (process.argv[1]?.endsWith('conferir-checklist.ts')) {
  main().then(() => prisma.$disconnect()).catch((e) => { console.error(String(e)); process.exit(1); });
}
