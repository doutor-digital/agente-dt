import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { createKommoClientSemFreio } from '../services/kommo.service.js';
import { lerGruposParaJuntar, type PortaDeLeitura } from '../lib/cartoes-para-juntar-leitura.js';
import { dividida } from '../lib/entrada-automatica-worker.js';
import { erroSemDados, montarRelatorio, qualidadeDosCartoes } from '../lib/cartoes-para-juntar.js';

/**
 * GET /api/units/:id/cartoes-para-juntar?dias=30 — a lista, para a equipe, dos cartões abertos do mesmo telefone no mesmo funil.
 * SÓ LEITURA (GET no Kommo): vale para qualquer unidade, inclusive Caxias e Petrópolis (o que fica proibido lá é o robô). Sem
 * nome nem telefone na resposta: só ids, etapas, datas e o link do cartão.
 */
/** Cache de 5 min por unidade e janela, e uma leitura por vez: dois cliques ou duas abas não empilham GETs na conta (dividida com a Sofia). */
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { em: number; corpo: unknown }>();
const emVoo = new Map<string, Promise<unknown>>();

export async function cartoesParaJuntarHandler(req: Request, res: Response): Promise<void> {
  const unitId = String(req.params.id ?? '');
  // só duas janelas (7 ou 30 dias): cada valor novo de `dias` era uma leitura nova de ~100 pedidos na fila ÚNICA do Kommo
  const bruto = Number(req.query.dias ?? 30);
  const dias = Number.isFinite(bruto) && bruto < 15 ? 7 : 30;
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit || !unit.kommoSubdomain || !unit.kommoAccessToken) {
    res.status(404).json({ error: 'unidade sem Kommo configurado' });
    return;
  }
  // Kommo dividido entre clínicas (Petrópolis + Caxias): a leitura é da CONTA e traria ids e links da outra clínica para quem pediu esta. Recusa.
  const irmas = await prisma.unit.findMany({ where: { kommoSubdomain: unit.kommoSubdomain, isActive: true }, select: { id: true } });
  const divisao = await dividida(irmas.length ? irmas : [{ id: unit.id }]);
  if (divisao !== 'nao') {
    res.status(divisao === 'sim' ? 409 : 503).json({ error: divisao === 'sim' ? 'conta do Kommo dividida entre clínicas: o relatório mostraria cartões da outra unidade' : 'não consegui confirmar se a conta é dividida; tente de novo' });
    return;
  }
  // cache e trava POR CONTA (subdomínio) e janela: duas unidades da mesma conta e duas abas dividem UMA leitura
  const chave = `${(unit.kommoSubdomain ?? '').toLowerCase()}:${dias}`;
  const pronto = cache.get(chave);
  if (pronto && Date.now() - pronto.em < CACHE_MS) {
    res.json({ ...(pronto.corpo as object), unidade: unit.slug });
    return;
  }
  try {
    let voo = emVoo.get(chave);
    if (!voo) {
      voo = montarCorpo(unit, dias).finally(() => emVoo.delete(chave));
      emVoo.set(chave, voo);
    }
    const corpo = await voo;
    cache.set(chave, { em: Date.now(), corpo });
    res.json({ ...(corpo as object), unidade: unit.slug });
  } catch (err) {
    logger.warn({ err: erroSemDados(err), unit: unit.slug }, 'cartoes-para-juntar: leitura falhou');
    res.status(502).json({ error: 'não consegui ler o Kommo agora' });
  }
}

async function montarCorpo(unit: Unit, dias: number): Promise<unknown> {
  const agora = Math.floor(Date.now() / 1000);
  const kommo = createKommoClientSemFreio(unit);
  const leitura = await lerGruposParaJuntar(kommo as unknown as PortaDeLeitura, { dias, maxBuscas: 40, agora });
  // o campo «⚑ Origem» pelo NOME (o id muda de conta para conta); sem ele a conta fica sem esta contagem, não com zero
  const campos = await kommo.listLeadCustomFieldsTyped().catch(() => []);
  const idOrigem = campos.find((f) => f.name.trim() === '⚑ Origem')?.id ?? null;
  return {
    qualidade: qualidadeDosCartoes(leitura.abertosDaJanela, { idOrigem, agora }),
    ...montarRelatorio(leitura.grupos, { unidade: unit.slug, dias, lidos: leitura.lidos, truncado: leitura.truncado, subdominio: unit.kommoSubdomain ?? '', desdeEpoch: leitura.desde }),
    buscasFeitas: leitura.buscasFeitas,
    telefonesSemBusca: leitura.telefonesSemBusca,
  };
}
