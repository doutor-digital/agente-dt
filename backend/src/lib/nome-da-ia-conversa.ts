import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import {
  aplicarNomeDaIa,
  lerConfigNomePorTurno,
  nomeJaEmUso,
  nomePorTurnoLigado,
  resolverNomeDaIa,
} from './nome-da-ia.js';

/**
 * A ponte entre o relógio (`nome-da-ia.ts`) e a conversa: descobre qual nome ESTA conversa já ouviu e
 * devolve a unidade pronta para o prompt. É o único ponto que qualquer montagem de prompt chama.
 *
 * Com a chave desligada, ou sem configuração gravada, devolve a MESMA unidade sem tocar no banco: zero
 * consulta a mais, zero byte a mais. Nunca lança — se a leitura da conversa falhar, vale o relógio.
 */
export async function unidadeComNomeDoTurno<T extends Unit>(
  unit: T,
  o: { leadId?: number | string | null; conversationId?: string | null; agora?: Date } = {},
): Promise<T> {
  if (!nomePorTurnoLigado(unit.slug)) return unit;
  const cfg = lerConfigNomePorTurno(unit.personaAgentTurnos);
  if (!cfg) return unit;
  const agora = o.agora ?? new Date();
  let emUso: string | null = null;
  if (cfg.continuidadeMin > 0 && (o.conversationId || o.leadId)) {
    try {
      // Sem filtro de data: a cadeia da conversa viva é medida em `nomeJaEmUso`, a partir da ÚLTIMA fala da IA.
      const falas = await prisma.message.findMany({
        where: {
          role: 'assistant',
          createdAt: { lte: agora },
          conversation: o.conversationId
            ? { id: o.conversationId }
            : { unitId: unit.id, leadId: String(o.leadId) },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { content: true, createdAt: true },
      });
      emUso = nomeJaEmUso(cfg, falas, agora);
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug }, 'nome-por-turno: não li a conversa — vale o relógio');
    }
  }
  return aplicarNomeDaIa(unit, resolverNomeDaIa(unit, agora, emUso));
}
