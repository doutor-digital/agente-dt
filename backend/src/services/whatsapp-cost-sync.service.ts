import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { comCredencialResolvida, titularesDeWaba } from '../lib/whatsapp-credencial.js';
import { numeroDaKapso, sincronizarCustoKapso } from '../lib/whatsapp-custo-kapso.js';
import {
  fetchPricingAnalytics,
  fetchTemplateAnalytics,
  fetchWabaCurrency,
  fetchMessageTemplates,
  formatMetaError,
  type MessageTemplate,
} from './meta-analytics.service.js';

const DEFAULT_LOOKBACK_DAYS = 7;
/** a Meta limita o template_analytics a 90 dias; o custo da Meta (pricing_analytics) aceita janela maior */
const TEMPLATE_MAX_DAYS = 90;

export interface SyncUnitResult {
  unitId: string;
  unitSlug: string;
  ok: boolean;
  pricingRowsUpserted: number;
  templateRowsUpserted: number;
  /** soma na moeda da WABA (`currency`); o nome é legado */
  totalCostUsd: number;
  /** moeda da WABA, ou null se não deu para descobrir */
  currency: string | null;
  totalVolume: number;
  errors: string[];
  /**
   * Por que o CUSTO não foi gravado: a moeda da WABA não pôde ser descoberta (token sem permissão no campo `currency`,
   * erro da Meta). Só o custo fica de fora; as contagens dos templates seguem. `null` = moeda resolvida.
   */
  currencyError: string | null;
  /** `true` = modo seco: nada foi gravado */
  dryRun: boolean;
  /** só no modo seco: linhas que a Meta devolveu e foram conferidas contra o banco (nada gravado) */
  rowsChecked: number;
  /** só no modo seco: linhas que já existem com moeda ≠ da WABA (seriam corrigidas) */
  rowsCurrencyWouldChange: number;
  /** só no modo seco: linhas que ainda não existem (seriam criadas) */
  rowsWouldCreate: number;
}

function toUtcMidnight(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function resolveWindow(lookbackDays: number): { startSec: number; endSec: number } {
  const now = new Date();
  const endDate = toUtcMidnight(now);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const startDate = toUtcMidnight(now);
  startDate.setUTCDate(startDate.getUTCDate() - (lookbackDays - 1));
  return {
    startSec: Math.floor(startDate.getTime() / 1000),
    endSec: Math.floor(endDate.getTime() / 1000),
  };
}

export async function syncUnitWhatsappCosts(
  unit: {
    id: string;
    slug: string;
    metaWabaId: string | null;
    metaAccessToken: string | null;
  },
  options: { lookbackDays?: number; dryRun?: boolean } = {},
): Promise<SyncUnitResult> {
  const dryRun = options.dryRun === true;
  const result: SyncUnitResult = {
    unitId: unit.id,
    unitSlug: unit.slug,
    ok: true,
    pricingRowsUpserted: 0,
    templateRowsUpserted: 0,
    totalCostUsd: 0,
    currency: null,
    currencyError: null,
    totalVolume: 0,
    errors: [],
    dryRun,
    rowsChecked: 0,
    rowsCurrencyWouldChange: 0,
    rowsWouldCreate: 0,
  };

  if (!unit.metaWabaId || !unit.metaAccessToken) {
    result.ok = false;
    result.errors.push('unit sem metaWabaId ou metaAccessToken');
    return result;
  }

  const lookbackDays = options.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
  const { startSec, endSec } = resolveWindow(lookbackDays);

  // A moeda da WABA é resolvida UMA vez por unidade. Falhou: nada de USD por palpite, o custo (que precisa dela) não é
  // gravado e o motivo fica visível; o resto (contagens dos templates, que alimentam o resultado do disparo) segue.
  const moeda = await fetchWabaCurrency(unit);
  let wabaCurrency: string | null = null;
  if (moeda.ok && moeda.data) {
    wabaCurrency = moeda.data;
  } else {
    result.currencyError = `moeda da WABA indisponível: ${formatMetaError(moeda)}`;
    result.errors.push(`${result.currencyError} — custo NÃO gravado (templates seguem)`);
    logger.error({ unit: unit.slug, waba: unit.metaWabaId, erro: result.currencyError }, 'whatsapp-cost-sync: sem a moeda da WABA, custo NÃO gravado');
  }

  const pricing = wabaCurrency ? await fetchPricingAnalytics(unit, { start: startSec, end: endSec, currency: wabaCurrency }) : null;
  if (!pricing) {
    // sem moeda: nada a gravar de custo (o erro já está em `errors`)
  } else if (!pricing.ok || !pricing.data) {
    result.errors.push(`pricing_analytics: ${formatMetaError(pricing)}`);
  } else {
    for (const row of pricing.data.rows) {
      const date = toUtcMidnight(new Date(row.start * 1000));
      try {
        const key = {
          unitId_date_pricingCategory_pricingType_country_phoneNumber_tier: {
            unitId: unit.id,
            date,
            pricingCategory: row.pricingCategory,
            pricingType: row.pricingType,
            country: row.country,
            phoneNumber: row.phoneNumber,
            tier: row.tier,
          },
        } satisfies Prisma.WhatsappCostDailyWhereUniqueInput;
        if (dryRun) {
          const atual = await prisma.whatsappCostDaily.findUnique({ where: key, select: { currency: true } });
          if (!atual) result.rowsWouldCreate += 1;
          else if (atual.currency !== row.currency) result.rowsCurrencyWouldChange += 1;
          result.rowsChecked += 1;
          continue;
        }
        await prisma.whatsappCostDaily.upsert({
          where: key,
          create: {
            unitId: unit.id,
            date,
            pricingCategory: row.pricingCategory,
            pricingType: row.pricingType,
            country: row.country,
            phoneNumber: row.phoneNumber,
            tier: row.tier,
            volume: row.volume,
            costUsd: row.costUsd,
            currency: row.currency,
            syncedAt: new Date(),
          },
          update: {
            volume: row.volume,
            costUsd: row.costUsd,
            currency: row.currency,
            syncedAt: new Date(),
          },
        });
        result.pricingRowsUpserted += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn({ err, unitId: unit.id, row }, 'upsert whatsappCostDaily falhou');
        result.errors.push(`upsert cost: ${msg}`);
      }
    }
    result.totalCostUsd = pricing.data.totalCostUsd;
    result.currency = pricing.data.currency;
    result.totalVolume = pricing.data.totalVolume;
  }

  const templates = await fetchMessageTemplates(unit);
  const templateMeta = new Map<string, MessageTemplate>();
  if (templates.ok && templates.data) {
    for (const t of templates.data) templateMeta.set(t.id, t);
  } else {
    result.errors.push(`message_templates: ${formatMetaError(templates)}`);
  }

  const allTemplateIds = [...templateMeta.values()]
    .filter((t) => !t.status || t.status === 'APPROVED')
    .map((t) => t.id);
  if (allTemplateIds.length === 0) {
  } else {
    const runBatch = async (ids: string[]): Promise<{ ok: boolean; errorMsg?: string }> => {
      const r = await fetchTemplateAnalytics(
        unit,
        { start: Math.max(startSec, endSec - TEMPLATE_MAX_DAYS * 86_400), end: endSec, templateIds: ids, currency: wabaCurrency },
        templateMeta,
      );
      if (!r.ok || !r.data) {
        return { ok: false, errorMsg: formatMetaError(r) };
      }
      for (const row of r.data.rows) {
        const date = toUtcMidnight(new Date(row.start * 1000));
        try {
          const key = {
            unitId_date_templateId_language: {
              unitId: unit.id,
              date,
              templateId: row.templateId,
              language: row.language,
            },
          } satisfies Prisma.WhatsappTemplateDailyWhereUniqueInput;
          if (dryRun) {
            const atual = await prisma.whatsappTemplateDaily.findUnique({ where: key, select: { currency: true } });
            if (!atual) result.rowsWouldCreate += 1;
            else if (row.currency && atual.currency !== row.currency) result.rowsCurrencyWouldChange += 1;
            result.rowsChecked += 1;
            continue;
          }
          await prisma.whatsappTemplateDaily.upsert({
            where: key,
            create: {
              unitId: unit.id,
              date,
              templateId: row.templateId,
              templateName: row.templateName,
              language: row.language,
              sent: row.sent,
              delivered: row.delivered,
              read: row.read,
              clicked: row.clicked,
              costUsd: row.costUsd,
              ...(row.currency ? { currency: row.currency } : {}),
              syncedAt: new Date(),
            },
            update: {
              templateName: row.templateName,
              sent: row.sent,
              delivered: row.delivered,
              read: row.read,
              clicked: row.clicked,
              costUsd: row.costUsd,
              // sem moeda resolvida, não se mexe no rótulo que já existe (nem se chuta USD)
              ...(row.currency ? { currency: row.currency } : {}),
              syncedAt: new Date(),
            },
          });
          result.templateRowsUpserted += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.warn({ err, unitId: unit.id, row }, 'upsert whatsappTemplateDaily falhou');
          result.errors.push(`upsert template: ${msg}`);
        }
      }
      return { ok: true };
    };

    const CHUNK_SIZE = 10;
    for (let i = 0; i < allTemplateIds.length; i += CHUNK_SIZE) {
      const batch = allTemplateIds.slice(i, i + CHUNK_SIZE);
      const batchN = i / CHUNK_SIZE + 1;
      const r = await runBatch(batch);
      if (r.ok) continue;

      const failed: string[] = [];
      for (const id of batch) {
        const single = await runBatch([id]);
        if (!single.ok) {
          const name = templateMeta.get(id)?.name ?? id;
          failed.push(`${name} (${id})`);
        }
      }
      if (failed.length === 0) {
        continue;
      }
      result.errors.push(
        `template_analytics (batch ${batchN}): ${r.errorMsg}. Templates problemáticos: ${failed.join(', ')}`,
      );
    }
  }

  result.ok = result.errors.length === 0;
  return result;
}

export async function syncAllUnitsWhatsappCosts(
  options: { lookbackDays?: number; dryRun?: boolean } = {},
): Promise<SyncUnitResult[]> {
  // A WABA e o token vêm da regra única (`whatsapp-credencial.ts`): o que está em `units`, a WABA que a clínica conectou no CRM e os tokens do
  // ambiente. WABA dividida entre clínicas (Petrópolis + Caxias) é sincronizada UMA vez, na titular: sem isso o custo seria gravado e somado duas vezes.
  const ativas = await prisma.unit.findMany({
    where: { isActive: true },
    select: { id: true, slug: true, metaWabaId: true, metaAccessToken: true },
    orderBy: { slug: 'asc' },
  });
  const titulares = titularesDeWaba(ativas);
  const resolvidas = ativas.map((u) => comCredencialResolvida(u)).filter((u) => u.credencialDoWhatsapp.ok);
  const compartilhadas = resolvidas.filter((u) => titulares.get(u.metaWabaId ?? '') !== u.slug).map((u) => u.slug);
  if (compartilhadas.length) logger.info({ unidades: compartilhadas }, 'whatsapp-cost-sync: WABA dividida com outra unidade; sincroniza só a titular');
  // Clínica com o número na KAPSO (caixa do CRM) ganha TAMBÉM o custo estimado pela Kapso (`whatsapp_cost_kapso_daily`, tabela à parte). O sync da Meta da WABA antiga CONTINUA:
  // ela ainda tem tráfego cobrado e alimenta os relatórios internos de gasto. Uma tabela não sobrescreve a outra; só a API de métricas (`/v1`) escolhe a da Kapso para a tela.
  const units = resolvidas.filter((u) => titulares.get(u.metaWabaId ?? '') === u.slug).map(({ id, slug, metaWabaId, metaAccessToken }) => ({ id, slug, metaWabaId, metaAccessToken }));

  const results: SyncUnitResult[] = [];
  // (um número da Kapso dividido entre 2 unidades ativas é lido UMA vez, na primeira por slug: `ativas` já vem ordenada)
  const numerosJaLidos = new Set<string>();
  const daKapso = ativas.filter((x) => {
    const n = numeroDaKapso(x.slug);
    if (!n || numerosJaLidos.has(n)) return false;
    numerosJaLidos.add(n);
    return true;
  });
  for (const u of options.dryRun ? [] : daKapso) {
    const k = await sincronizarCustoKapso(u);
    results.push({
      unitId: u.id, unitSlug: u.slug, ok: k.ok || k.motivo === 'em_andamento', pricingRowsUpserted: k.linhasGravadas, templateRowsUpserted: 0, totalCostUsd: 0, currency: 'USD', currencyError: null, totalVolume: k.mensagens,
      errors: k.motivo && k.motivo !== 'em_andamento' ? [`custo pela Kapso: ${k.motivo}`] : [], dryRun: false, rowsChecked: 0, rowsCurrencyWouldChange: 0, rowsWouldCreate: 0,
    });
    logger.info({ unit: u.slug, ok: k.ok, mensagens: k.mensagens, linhas: k.linhasGravadas, blocos: k.blocos, motivo: k.motivo }, 'whatsapp-cost-sync: unit da Kapso processada (custo estimado)');
  }
  if (units.length === 0 && results.length === 0) {
    logger.info('whatsapp-cost-sync: nenhuma Unit com WABA e token (units, CRM ou ambiente)');
    return [];
  }

  for (const unit of units) {
    const r = await syncUnitWhatsappCosts(unit, options);
    results.push(r);
    logger.info(
      {
        unit: r.unitSlug,
        ok: r.ok,
        pricingRows: r.pricingRowsUpserted,
        templateRows: r.templateRowsUpserted,
        totalCostUsd: r.totalCostUsd.toFixed(4),
        currency: r.currency,
        currencyError: r.currencyError,
        dryRun: r.dryRun,
        errors: r.errors,
      },
      'whatsapp-cost-sync: unit processada',
    );
  }
  return results;
}
