/**
 * A marca de quem pôs o «Morno»: `agent/qualificacao-pelo-codigo.ts` deixa um passo no rastro. Só esse «Morno» pode ser trocado por «Quente»
 * sem passar pelo modelo, e UMA vez: depois da subida, o que a equipe puser no cartão fica.
 */
import { prisma } from './prisma.js';

/** Começa por 🧾 para aparecer no passo a passo do simulador (e da bateria). */
export const PASSO_PELO_CODIGO = '🧾 Qualificação pelo código';

export async function mornoDoCodigoPodeSubir(unitId: string, leadId: number): Promise<boolean> {
  const tem = async (valor: 'Morno' | 'Quente') =>
    !!(await prisma.executionStep.findFirst({
      where: { title: { startsWith: `${PASSO_PELO_CODIGO}: ${valor}` }, trace: { unitId, leadId: String(leadId) } },
      select: { id: true },
    }));
  return (await tem('Morno')) && !(await tem('Quente'));
}
