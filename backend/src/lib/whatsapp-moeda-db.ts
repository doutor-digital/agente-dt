import { prisma } from './prisma.js';
import { moedaDe } from './whatsapp-moeda.js';

/**
 * Moeda em que a Meta cobra a WABA da unidade = a da linha MAIS RECENTE da unidade em `whatsapp_cost_daily`, não só a das
 * linhas da janela consultada. Assim um mês passado (ainda com linhas marcadas USD pelo erro antigo do sync) sai na mesma
 * moeda que o painel da unidade mostra, e todas as telas concordam. Sem nenhuma linha: USD (o default da coluna).
 */
export async function moedaDaUnidade(unitId: string): Promise<string> {
  const ultima = await prisma.whatsappCostDaily.findFirst({
    where: { unitId },
    orderBy: [{ date: 'desc' }, { syncedAt: 'desc' }],
    select: { currency: true },
  });
  return moedaDe(ultima?.currency);
}
