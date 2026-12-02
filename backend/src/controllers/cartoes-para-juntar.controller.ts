import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { createKommoClient } from '../services/kommo.service.js';
import { lerGruposParaJuntar, type PortaDeLeitura } from '../lib/cartoes-para-juntar-leitura.js';
import { montarRelatorio, qualidadeDosCartoes } from '../lib/cartoes-para-juntar.js';

/**
 * GET /api/units/:id/cartoes-para-juntar?dias=30 — a lista, para a equipe, dos cartões abertos do mesmo telefone no mesmo funil.
 * SÓ LEITURA (GET no Kommo): vale para qualquer unidade, inclusive Caxias e Petrópolis (o que fica proibido lá é o robô). Sem
 * nome nem telefone na resposta: só ids, etapas, datas e o link do cartão.
 */
export async function cartoesParaJuntarHandler(req: Request, res: Response): Promise<void> {
  const unitId = String(req.params.id ?? '');
  const bruto = Number(req.query.dias ?? 30);
  const dias = Number.isFinite(bruto) ? Math.min(Math.max(Math.trunc(bruto), 1), 90) : 30;
  const unit = await prisma.unit.findUnique({ where: { id: unitId } });
  if (!unit || !unit.kommoSubdomain || !unit.kommoAccessToken) {
    res.status(404).json({ error: 'unidade sem Kommo configurado' });
    return;
  }
  try {
    const agora = Math.floor(Date.now() / 1000);
    const kommo = createKommoClient(unit);
    const leitura = await lerGruposParaJuntar(kommo as unknown as PortaDeLeitura, { dias, maxBuscas: 40, agora });
    // o campo «⚑ Origem» pelo NOME (o id muda de conta para conta); sem ele a conta fica sem esta contagem, não com zero
    const campos = await kommo.listLeadCustomFieldsTyped().catch(() => []);
    const idOrigem = campos.find((f) => f.name.trim() === '⚑ Origem')?.id ?? null;
    res.json({
      qualidade: qualidadeDosCartoes(leitura.abertosDaJanela, { idOrigem, agora }),
      ...montarRelatorio(leitura.grupos, { unidade: unit.slug, dias, lidos: leitura.lidos, truncado: leitura.truncado, subdominio: unit.kommoSubdomain, desdeEpoch: leitura.desde }),
      buscasFeitas: leitura.buscasFeitas,
      telefonesSemBusca: leitura.telefonesSemBusca,
    });
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, 'cartoes-para-juntar: leitura falhou');
    res.status(502).json({ error: 'não consegui ler o Kommo agora' });
  }
}
