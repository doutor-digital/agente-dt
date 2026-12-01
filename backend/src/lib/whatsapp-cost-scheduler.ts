import { logger } from './logger.js';
import { syncAllUnitsWhatsappCosts } from '../services/whatsapp-cost-sync.service.js';
import { opsAlert } from './ops-alert.js';

const TICK_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_TARGET_HOUR_UTC = 3;
const LOOKBACK_DAYS = 7;

let timer: NodeJS.Timeout | null = null;
let lastRunIsoDay: string | null = null;
let running = false;

function isoDayUTC(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function tick(targetHourUtc: number): Promise<void> {
  if (running) return;
  const now = new Date();
  const today = isoDayUTC(now);
  if (now.getUTCHours() !== targetHourUtc) return;
  if (lastRunIsoDay === today) return;
  running = true;
  lastRunIsoDay = today;
  try {
    logger.info({ targetHourUtc, today }, 'whatsapp-cost-scheduler: tick disparou sync');
    const results = await syncAllUnitsWhatsappCosts({ lookbackDays: LOOKBACK_DAYS });
    logger.info(
      {
        units: results.length,
        okCount: results.filter((r) => r.ok).length,
        pricingRows: results.reduce((s, r) => s + r.pricingRowsUpserted, 0),
        templateRows: results.reduce((s, r) => s + r.templateRowsUpserted, 0),
      },
      'whatsapp-cost-scheduler: sync diário concluído',
    );
    // Moeda da WABA não descoberta = o custo daquela unidade NÃO foi gravado hoje. Sem aviso isso passa semanas calado.
    const semMoeda = results.filter((r) => r.currencyError);
    if (semMoeda.length) {
      void opsAlert({
        chave: 'whatsapp-cost-sync-sem-moeda',
        title: 'Custo da Meta sem gravar (moeda da WABA)',
        message: `O sync diário não conseguiu descobrir a moeda da WABA de: ${semMoeda.map((r) => r.unitSlug).join(', ')}. O custo dessas unidades NÃO foi gravado hoje (as contagens dos templates seguem). Causa provável: token sem permissão para ler a WABA. Detalhe no log do backend.`,
      });
    }
  } catch (err) {
    logger.error({ err }, 'whatsapp-cost-scheduler: sync falhou');
  } finally {
    running = false;
  }
}

export function startWhatsappCostScheduler(targetHourUtc = DEFAULT_TARGET_HOUR_UTC): void {
  if (timer) return;
  logger.info({ targetHourUtc }, 'whatsapp-cost-scheduler: iniciado');
  timer = setInterval(() => void tick(targetHourUtc), TICK_INTERVAL_MS);
  setImmediate(() => void tick(targetHourUtc));
}

export function stopWhatsappCostScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
