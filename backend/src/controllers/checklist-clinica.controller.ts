import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { ITENS } from '../lib/checklist-clinica/itens.js';
import { checklistDaUnidade } from '../lib/checklist-clinica/fonte-prisma.js';

const STATUS_VALIDOS = new Set(['feito', 'nao_se_aplica', 'falta']);
const quem = (req: Request): string => req.user?.email ?? req.user?.id ?? 'console';

/** Data real AAAA-MM-DD (rejeita 2026-02-31). */
export function dataValida(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

async function unidadeDoPedido(req: Request, res: Response): Promise<string | null> {
  const id = String(req.params.id ?? '');
  const unit = await prisma.unit.findUnique({ where: { id }, select: { id: true } });
  if (!unit) {
    res.status(404).json({ error: 'unit_not_found' });
    return null;
  }
  return unit.id;
}

/** GET /units/:id/checklist — o checklist conferido (automático + marcações à mão). Uso interno da DD. */
export async function checklistHandler(req: Request, res: Response): Promise<void> {
  try {
    const id = await unidadeDoPedido(req, res);
    if (!id) return;
    const r = await checklistDaUnidade(prisma, id);
    if (!r) {
      res.status(404).json({ error: 'unit_not_found' });
      return;
    }
    res.json(r);
  } catch (err) {
    logger.error({ err: String(err), unitId: req.params.id }, 'checklist-clinica: falha ao conferir');
    res.status(500).json({ error: 'checklist_failed' });
  }
}

/** PUT /units/:id/checklist/itens/:itemId {status, obs} — marcação à mão. status «falta» desfaz a marcação. */
export async function marcarItemHandler(req: Request, res: Response): Promise<void> {
  try {
    const itemId = String(req.params.itemId ?? '');
    const { status, obs } = (req.body ?? {}) as { status?: unknown; obs?: unknown };
    if (!ITENS.some((i) => i.id === itemId)) {
      res.status(404).json({ error: 'item_desconhecido' });
      return;
    }
    if (typeof status !== 'string' || !STATUS_VALIDOS.has(status)) {
      res.status(400).json({ error: 'status_invalido', message: 'Use feito, nao_se_aplica ou falta.' });
      return;
    }
    if (obs !== undefined && obs !== null && (typeof obs !== 'string' || obs.length > 500)) {
      res.status(400).json({ error: 'obs_invalida', message: 'A observação tem até 500 caracteres.' });
      return;
    }
    const id = await unidadeDoPedido(req, res);
    if (!id) return;
    const por = quem(req);
    const dados = { status, obs: typeof obs === 'string' && obs.trim() ? obs.trim() : null, marcadoPor: por, marcadoEm: new Date() };
    await prisma.checklistClinicaMarcacao.upsert({
      where: { unitId_itemId: { unitId: id, itemId } },
      create: { unitId: id, itemId, ...dados },
      update: dados,
    });
    logger.info({ unitId: id, itemId, status, por }, 'checklist-clinica: item marcado');
    res.json(await checklistDaUnidade(prisma, id));
  } catch (err) {
    logger.error({ err: String(err), unitId: req.params.id }, 'checklist-clinica: falha ao marcar');
    res.status(500).json({ error: 'checklist_failed' });
  }
}

/** PUT /units/:id/checklist/entrega {data: "AAAA-MM-DD" | null} — a data de entrega (D) de onde saem os prazos. */
export async function definirEntregaHandler(req: Request, res: Response): Promise<void> {
  try {
    const { data } = (req.body ?? {}) as { data?: unknown };
    if (data !== null && !dataValida(data)) {
      res.status(400).json({ error: 'data_invalida', message: 'Use o formato AAAA-MM-DD.' });
      return;
    }
    const id = await unidadeDoPedido(req, res);
    if (!id) return;
    const dataEntrega = data === null ? null : new Date(`${data}T00:00:00Z`);
    const por = quem(req);
    await prisma.checklistClinica.upsert({
      where: { unitId: id },
      create: { unitId: id, dataEntrega, atualizadoPor: por },
      update: { dataEntrega, atualizadoPor: por, atualizadoEm: new Date() },
    });
    logger.info({ unitId: id, data, por }, 'checklist-clinica: data de entrega definida');
    res.json(await checklistDaUnidade(prisma, id));
  } catch (err) {
    logger.error({ err: String(err), unitId: req.params.id }, 'checklist-clinica: falha ao definir a entrega');
    res.status(500).json({ error: 'checklist_failed' });
  }
}
