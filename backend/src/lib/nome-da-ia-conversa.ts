import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { autorDaFala, type MensagemDoJuiz } from './juiz-da-ia.js';
import {
  aplicarNomeDaIa,
  lerConfigNomePorTurno,
  inicioDaCadeia,
  nomePorTurnoLigado,
  resolverNomeDaIa,
} from './nome-da-ia.js';

const JANELA_DA_BUSCA_MS = 24 * 60 * 60_000;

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
  let inicio: Date | null = null;
  if (cfg.continuidadeMin > 0 && (o.conversationId || o.leadId != null)) {
    try {
      const conversationId =
        o.conversationId ??
        (await prisma.conversation.findUnique({
          where: { unitId_leadId: { unitId: unit.id, leadId: String(o.leadId) } },
          select: { id: true },
        }))?.id;
      if (conversationId) {
        // Índice (conversation_id) + as últimas 24 h: a cadeia viva nunca é mais velha que isso (teto declarado).
        const linhas = await prisma.message.findMany({
          where: { conversationId, role: 'assistant', createdAt: { gte: new Date(agora.getTime() - JANELA_DA_BUSCA_MS), lte: agora } },
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: { createdAt: true, meta: true },
        });
        // Só a IA: a equipe e o robô do Kommo também são gravados como `assistant`, e a automação não é a IA falando.
        const daIa = linhas.filter((l) => autorDaFala({ role: 'assistant', content: '', meta: l.meta } as MensagemDoJuiz) === 'ia');
        inicio = inicioDaCadeia(daIa.map((l) => l.createdAt), agora, cfg.continuidadeMin);
      }
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug }, 'nome-por-turno: não li a conversa — vale o relógio');
    }
  }
  try {
    return aplicarNomeDaIa(unit, resolverNomeDaIa(unit, agora, inicio));
  } catch (err) {
    // Nunca lança (a promessa corre em paralelo no `loadComposeInput`): nome torto não derruba o atendimento.
    logger.warn({ err: String(err), unit: unit.slug }, 'nome-por-turno: não apliquei o nome — a unidade segue como estava');
    return unit;
  }
}
