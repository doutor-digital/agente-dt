import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import {
  syncUnitWhatsappCosts,
  syncAllUnitsWhatsappCosts,
} from '../services/whatsapp-cost-sync.service.js';

/**
 * Uso:
 *   node dist/scripts/sync-whatsapp-costs.js [--days=7] [--unit=<slug>] [--seco]
 *
 * --seco   NÃO grava nada: mostra, por unidade, a moeda da WABA, quantas linhas já gravadas trocariam de moeda
 *          (o erro antigo gravava tudo como USD) e quantas seriam criadas. Ainda chama a Meta (leitura).
 * --days   janela para trás a partir de hoje (até 180). Para regravar o histórico desde 21/08/2026 use --days=120.
 *          Sem --seco isto É escrita em produção (upsert); só roda com ok.
 */
interface CliArgs {
  days: number;
  unitSlug?: string;
  dryRun: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { days: 7, dryRun: false };
  for (const arg of argv) {
    if (arg.startsWith('--days=')) {
      const n = Number(arg.slice('--days='.length));
      if (Number.isFinite(n) && n > 0 && n <= 180) out.days = n;
    } else if (arg.startsWith('--unit=')) {
      out.unitSlug = arg.slice('--unit='.length).trim();
    } else if (arg === '--seco') {
      out.dryRun = true;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.unitSlug) {
    const unit = await prisma.unit.findUnique({
      where: { slug: args.unitSlug },
      select: { id: true, slug: true, metaWabaId: true, metaAccessToken: true, isActive: true },
    });
    if (!unit) {
      logger.error({ slug: args.unitSlug }, 'Unit não encontrada');
      process.exit(1);
    }
    const result = await syncUnitWhatsappCosts(unit, { lookbackDays: args.days, dryRun: args.dryRun });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  const results = await syncAllUnitsWhatsappCosts({ lookbackDays: args.days, dryRun: args.dryRun });
  const summary = {
    dryRun: args.dryRun,
    units: results.length,
    okCount: results.filter((r) => r.ok).length,
    pricingRowsTotal: results.reduce((s, r) => s + r.pricingRowsUpserted, 0),
    templateRowsTotal: results.reduce((s, r) => s + r.templateRowsUpserted, 0),
    rowsChecked: results.reduce((s, r) => s + r.rowsChecked, 0),
    rowsCurrencyWouldChange: results.reduce((s, r) => s + r.rowsCurrencyWouldChange, 0),
    rowsWouldCreate: results.reduce((s, r) => s + r.rowsWouldCreate, 0),
    // total por moeda: somar BRL com USD não faz sentido
    totalPorMoeda: results.reduce<Record<string, number>>((acc, r) => {
      if (r.currency) acc[r.currency] = (acc[r.currency] ?? 0) + r.totalCostUsd;
      return acc;
    }, {}),
    porUnidade: results.map((r) => ({
      unit: r.unitSlug,
      currency: r.currency,
      currencyError: r.currencyError,
      rowsChecked: r.rowsChecked,
      rowsCurrencyWouldChange: r.rowsCurrencyWouldChange,
      rowsWouldCreate: r.rowsWouldCreate,
      ok: r.ok,
    })),
  };
  console.log(JSON.stringify({ summary, results }, null, 2));
  process.exit(summary.okCount === results.length ? 0 : 1);
}

main()
  .catch((err) => {
    logger.fatal({ err }, 'sync-whatsapp-costs falhou');
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
