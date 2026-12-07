/**
 * O que o receptor de eventos do Chatwoot (`lib/chatwoot-ia.ts`) chama a cada evento. Evento que não é de paciente numa caixa do mapa, ou com as quatro chaves
 * desligadas, volta na hora, sem rede nem banco. Nunca lança.
 */
import { logger } from '../logger.js';
import { avisarPeloConteudo, novaMemoriaDoAviso, type DesfechoDoAviso, type MemoriaDoAviso, type PortasDoAviso } from './aviso.js';
import { contextoDaContaDoEvento, portasReaisDoAviso } from './portas.js';

const memoria: MemoriaDoAviso = novaMemoriaDoAviso();
const portasPorConta = new Map<number, { assinatura: string; portas: PortasDoAviso }>();

export async function noAvisoDeConteudo(corpo: any, conta: number, portas?: PortasDoAviso): Promise<DesfechoDoAviso[]> {
  try {
    if (portas) return await avisarPeloConteudo(corpo, portas, memoria);
    const ctx = contextoDaContaDoEvento(conta);
    if (!ctx?.conta) return [];
    const assinatura = [ctx.conta.url, ctx.conta.conta, ctx.conta.token].join('\u0000');
    let g = portasPorConta.get(conta);
    if (!g || g.assinatura !== assinatura) {
      g = { assinatura, portas: portasReaisDoAviso(ctx) };
      portasPorConta.set(conta, g);
    }
    return await avisarPeloConteudo(corpo, g.portas, memoria);
  } catch (err) {
    logger.warn({ err: String(err), conta }, 'crm-avisos-conteudo: falha inesperada (ignorada)');
    return [];
  }
}
