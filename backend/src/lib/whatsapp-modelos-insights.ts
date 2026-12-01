/**
 * Os insights de MODELO (`template_analytics`) estão ligados na WABA? A Meta devolve o erro 1/4182004 quando estão desligados, e o sync trata
 * isso como «zero linhas» — então, no banco, «desligado» e «ninguém enviou modelo» são a MESMA tabela vazia. Esta sonda diferencia as duas:
 * pede UMA vez (até 10 modelos aprovados, últimos 7 dias) e guarda a resposta por WABA, para a API nunca bater na Meta a cada pedido.
 *
 * Cache por WABA (uma WABA pertence a uma conta): 1 h quando a Meta respondeu; 5 min quando falhou (para não martelar a Meta com erro).
 * Pedidos simultâneos da mesma WABA compartilham a mesma consulta.
 */
import { fetchMessageTemplates, fetchTemplateAnalytics, type CallEnvelope, type MessageTemplate, type TemplateAnalyticsResult } from '../services/meta-analytics.service.js';

export type InsightsDeModelo = 'ligados' | 'desligados' | 'sem_modelos' | 'indisponivel';

type Credencial = { metaWabaId: string | null; metaAccessToken: string | null };
export interface PortasDaSonda {
  listarModelos(u: Credencial): Promise<CallEnvelope<MessageTemplate[]>>;
  analisar(u: Credencial, a: { start: number; end: number; templateIds: string[] }): Promise<CallEnvelope<TemplateAnalyticsResult>>;
  agora(): number;
}

const portasReais: PortasDaSonda = {
  listarModelos: (u) => fetchMessageTemplates(u),
  analisar: (u, a) => fetchTemplateAnalytics(u, { ...a, granularity: 'DAILY' }),
  agora: () => Date.now(),
};

const VALE_MS = 60 * 60_000;
const VALE_FALHA_MS = 5 * 60_000;
const MODELOS_NA_SONDA = 10;

const guardado = new Map<string, { ate: number; v: InsightsDeModelo }>();
const emAndamento = new Map<string, Promise<InsightsDeModelo>>();

/** Só para teste. */
export function _esquecerSondas(): void {
  guardado.clear();
  emAndamento.clear();
}

export async function sondarInsightsDeModelo(u: Credencial, portas: PortasDaSonda = portasReais): Promise<InsightsDeModelo> {
  if (!u.metaWabaId || !u.metaAccessToken) return 'indisponivel';
  const chave = u.metaWabaId;
  const g = guardado.get(chave);
  if (g && g.ate > portas.agora()) return g.v;
  const andando = emAndamento.get(chave);
  if (andando) return andando;
  const p = (async (): Promise<InsightsDeModelo> => {
    let v: InsightsDeModelo = 'indisponivel';
    try {
      const lista = await portas.listarModelos(u);
      if (lista.ok && lista.data) {
        const ids = lista.data.filter((t) => !t.status || t.status === 'APPROVED').slice(0, MODELOS_NA_SONDA).map((t) => t.id);
        if (ids.length === 0) v = 'sem_modelos';
        else {
          const fim = Math.floor(portas.agora() / 1000);
          const r = await portas.analisar(u, { start: fim - 7 * 86_400, end: fim, templateIds: ids });
          if (r.ok && r.data) v = r.data.insightsDesligados ? 'desligados' : 'ligados';
        }
      }
    } catch {
      v = 'indisponivel';
    }
    guardado.set(chave, { ate: portas.agora() + (v === 'indisponivel' ? VALE_FALHA_MS : VALE_MS), v });
    return v;
  })().finally(() => emAndamento.delete(chave));
  emAndamento.set(chave, p);
  return p;
}
