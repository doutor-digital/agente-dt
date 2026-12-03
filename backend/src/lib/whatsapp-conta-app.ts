/**
 * A WABA é de uma conta do APLICATIVO WhatsApp Business (coexistência: o número continua no celular da clínica e a Cloud API roda junto, caso do Kapso)?
 * Para essas, a Meta NUNCA entrega números de modelo (`template_analytics`): ligar os insights na WABA responde «(#10) This operation can not be performed on SMB
 * business type», e o botão «Ativar insights avançados» do WhatsApp Manager não muda o campo `is_enabled_for_insights`.
 *
 * Como detecta SEM fazer nenhuma escrita: `GET /{waba}/phone_numbers?fields=is_on_biz_app` (campo documentado da coexistência). Medido em 02/12 nas 20 WABAs
 * com token: `is_on_biz_app = true` em todas menos Tatuí, que é a única com `is_enabled_for_insights = true`. A WABA só conta como «de aplicativo» quando TODOS os números dela são.
 *
 * Cache por WABA: 6 h quando a Meta respondeu (a coexistência não muda de um dia para o outro); 5 min quando falhou. Pedidos simultâneos da mesma WABA compartilham a consulta.
 * O token vai só no cabeçalho Authorization e nunca é logado.
 */
export type TipoDaContaWhatsapp = 'app_business' | 'api' | 'desconhecido';

const BASE = `${process.env.META_GRAPH_URL || 'https://graph.facebook.com'}/${process.env.META_GRAPH_VERSION || 'v23.0'}`;
const VALE_MS = 6 * 3_600_000;
const VALE_FALHA_MS = 5 * 60_000;
const guardado = new Map<string, { ate: number; v: TipoDaContaWhatsapp }>();
const emAndamento = new Map<string, Promise<TipoDaContaWhatsapp>>();

/** Só para teste. */
export function _esquecerTipoDaConta(): void {
  guardado.clear();
  emAndamento.clear();
}

/** O que já se sabe da WABA SEM consultar a Meta (`null` = nunca consultada ou o cache venceu). */
export function tipoConhecido(wabaId: string, agora: () => number = Date.now): TipoDaContaWhatsapp | null {
  const g = guardado.get(wabaId);
  return g && g.ate > agora() ? g.v : null;
}

/** Só espera `ms` pela resposta (a consulta continua e aprende no cache): para as rotas de leitura rápida, que nunca podem esperar os 15 s da Meta. */
export async function tipoDaContaSemDemora(u: { metaWabaId: string | null; metaAccessToken: string | null }, ms = 2500, agora: () => number = Date.now): Promise<TipoDaContaWhatsapp> {
  let espera: NodeJS.Timeout | undefined;
  const limite = new Promise<TipoDaContaWhatsapp>((resolve) => {
    espera = setTimeout(() => resolve('desconhecido'), ms);
  });
  try {
    return await Promise.race([tipoDaContaWhatsapp(u, agora), limite]);
  } finally {
    clearTimeout(espera);
  }
}

export async function tipoDaContaWhatsapp(u: { metaWabaId: string | null; metaAccessToken: string | null }, agora: () => number = Date.now): Promise<TipoDaContaWhatsapp> {
  if (!u.metaWabaId || !u.metaAccessToken) return 'desconhecido';
  const waba = u.metaWabaId;
  const conhecido = tipoConhecido(waba, agora);
  if (conhecido) return conhecido;
  const andando = emAndamento.get(waba);
  if (andando) return andando;
  const token = u.metaAccessToken;
  const p = (async (): Promise<TipoDaContaWhatsapp> => {
    let v: TipoDaContaWhatsapp = 'desconhecido';
    try {
      // todos os números da WABA (segue a paginação, no máximo 5 páginas): «de aplicativo» só quando TODOS são; uma WABA mista não é dada como de aplicativo
      let url: URL | null = new URL(`${BASE}/${encodeURIComponent(waba)}/phone_numbers`);
      url.searchParams.set('fields', 'is_on_biz_app');
      const numeros: Array<{ is_on_biz_app?: unknown }> = [];
      let completo = false;
      for (let pagina = 0; pagina < 5 && url; pagina++) {
        const r: Response = await globalThis.fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
        const j = (await r.json().catch(() => null)) as { data?: Array<{ is_on_biz_app?: unknown }>; paging?: { next?: unknown } } | null;
        if (!r.ok || !j || !Array.isArray(j.data)) {
          numeros.length = 0;
          break;
        }
        numeros.push(...j.data);
        const prox: string | null = typeof j.paging?.next === 'string' ? j.paging.next : null;
        // o próximo endereço só vale se for da própria Graph (nunca seguir um endereço qualquer com o token no cabeçalho)
        url = prox && prox.startsWith(`${new URL(BASE).origin}/`) ? new URL(prox) : null;
        completo = url === null;
      }
      if (completo && numeros.length > 0) v = numeros.every((n) => n.is_on_biz_app === true) ? 'app_business' : 'api';
    } catch {
      v = 'desconhecido';
    }
    guardado.set(waba, { ate: agora() + (v === 'desconhecido' ? VALE_FALHA_MS : VALE_MS), v });
    return v;
  })().finally(() => emAndamento.delete(waba));
  emAndamento.set(waba, p);
  return p;
}
