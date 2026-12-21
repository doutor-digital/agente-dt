/**
 * A API DE CONVERSÕES NA VITRINE (pedido do João, 17/12/2026): na demonstração a prospect vê o ciclo «quem agendou, compareceu e fechou volta para a Meta» — mas NADA vai à Meta
 * (dado inventado poluiria o dataset de verdade). Este worker é o `chatwoot-capi` sem a Meta: nas unidades `demo: true`, quando a conversa ALCANÇA um evento (as mesmas regras de
 * `eventosAlcancados`: Agendado/Confirmado = «Agendou», Compareceu/Atendido = «Compareceu», «Fechou tratamento» marcado = «Fechou tratamento»), deixa UMA nota privada no cartão:
 *
 *   📈 Enviado à Meta (demonstração): Agendou
 *
 * NUNCA chama a Meta, o Kapso nem o rastreio do n8n: o único efeito de fora é a nota no Chatwoot da conta de demonstração. NUNCA repete: a linha `capi-demo:<Evento>` de
 * `chatwoot_regua_disparo` (UNIQUE conversa+regra+chave) é gravada ANTES da nota; duas cópias do servidor não duplicam. Recusa CERTA do Chatwoot (4xx) desfaz a linha e tenta no próximo ciclo;
 * resposta INCERTA (tempo esgotado, rede, 5xx) NÃO desfaz: a nota pode ter sido gravada antes do erro e repetir a duplicaria.
 * Conversa de SEMENTE nunca chega aqui (`chamar` a tira das listagens de fundo; as notas da semente são do próprio script).
 *
 * Freio: `CHATWOOT_CAPI_DEMO=0` desliga. Sem unidade com `demo: true` carregada, o ciclo não faz nada (nenhuma leitura).
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { conversaDoChatwoot, ehArquivo } from './chatwoot-regua.js';
import { configDaUnidade, ehUnidadeDemo, unidadesDemo } from './chatwoot-unidades.js';
import { etapasDaCaixa } from './chatwoot-etapas.js';
import { eventosAlcancados, type EventoCapi } from './chatwoot-capi.js';

export const ID_CAPI_DEMO = 'chatwoot-capi-demo';
const SWEEP_MS = Number(process.env.CHATWOOT_CAPI_DEMO_SWEEP_MS) || 30_000;
const MAX_PAGINAS = 8;
/** O nome do evento como a prospect lê na nota. */
export const NOME_DO_EVENTO_NA_VITRINE: Readonly<Record<EventoCapi, string>> = { AddToCart: 'Agendou', InitiateCheckout: 'Compareceu', Purchase: 'Fechou tratamento' };
export const textoDaNota = (evento: EventoCapi): string => `📈 Enviado à Meta (demonstração): ${NOME_DO_EVENTO_NA_VITRINE[evento]}`;
const regraDoEvento = (evento: EventoCapi): string => `capi-demo:${evento}`;

export interface PortasDoCapiDemo {
  /** as páginas (cruas) da caixa */
  paginas(caixa: number): Promise<unknown[][]>;
  /** já deixou a nota deste evento nesta conversa? Grava a linha e devolve `true` se ERA NOVA (quem chama escreve a nota); `false` = já existia */
  reservar(caixa: number, conversa: number, evento: EventoCapi): Promise<boolean>;
  desfazer(caixa: number, conversa: number, evento: EventoCapi): Promise<void>;
  nota(conversa: number, texto: string): Promise<void>;
}

export interface ResumoDoCapiDemo {
  conversas: number;
  notas: number;
  falhas: number;
}

/** Um ciclo de UMA caixa de demonstração. Nunca lança por conversa; falha ao LISTAR sobe (o chamador registra e tenta no próximo). */
export async function cicloDoCapiDemo(p: PortasDoCapiDemo, caixa: number): Promise<ResumoDoCapiDemo> {
  const mapa = etapasDaCaixa(caixa);
  const resumo: ResumoDoCapiDemo = { conversas: 0, notas: 0, falhas: 0 };
  const vistas = new Set<number>();
  for (const pagina of await p.paginas(caixa)) {
    for (const raw of pagina) {
      const c = conversaDoChatwoot(raw, mapa);
      if (!c || vistas.has(c.id) || ehArquivo(raw)) continue;
      vistas.add(c.id);
      resumo.conversas++;
      for (const evento of eventosAlcancados(c.attrs)) {
        try {
          if (!(await p.reservar(caixa, c.id, evento))) continue;
          try {
            await p.nota(c.id, textoDaNota(evento));
            resumo.notas++;
          } catch (err) {
            // só a recusa CERTA do Chatwoot (4xx, fora 408/429) desfaz a reserva e tenta no próximo ciclo. Tempo esgotado, queda de rede e 5xx são INCERTOS: a nota pode ter sido gravada antes do erro,
            // e repetir a deixaria DUPLICADA no cartão — melhor uma nota a menos que duas (mesma regra do CAPI de verdade, que marca «incerto» e não repete).
            const status = Number((err as { status?: unknown })?.status);
            const recusaCerta = Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 429;
            if (recusaCerta) await p.desfazer(caixa, c.id, evento).catch(() => undefined);
            throw err;
          }
        } catch (err) {
          resumo.falhas++;
          logger.warn({ err: String(err), caixa, conversa: c.id, evento }, `${ID_CAPI_DEMO}: não deixei a nota (recusa certa: tento no próximo ciclo; resposta incerta: não repito, para não duplicar)`);
        }
      }
    }
  }
  return resumo;
}

export function portasDoBanco(ctx: ContextoChatwoot): PortasDoCapiDemo {
  return {
    async paginas(caixa) {
      return (await paginasDaCaixa(ctx, caixa, { maxPaginas: MAX_PAGINAS, validadeMs: 10_000, origem: 'capi-demo' })).paginas;
    },
    async reservar(caixa, conversa, evento) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: conversa, regra: regraDoEvento(evento), chave: 'v1', modo: 'demonstracao', texto: '', criadoEm: new Date() } });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    async desfazer(caixa, conversa, evento) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa, conversationId: conversa, regra: regraDoEvento(evento), chave: 'v1' } });
    },
    async nota(conversa, texto) {
      await chamar(ctx, 'POST', `conversations/${conversa}/messages`, { corpo: { content: texto, message_type: 'outgoing', private: true }, origem: 'capi-demo' });
    },
  };
}

let rodando = false;

/** Varre as caixas das unidades `demo: true`. Cada caixa no Chatwoot da CONTA dela; caixa de unidade sem conta válida é pulada. */
export async function varrerCapiDemo(ctx: ContextoChatwoot, o: { portas?: (c: ContextoChatwoot) => PortasDoCapiDemo; e?: NodeJS.ProcessEnv } = {}): Promise<void> {
  const e = o.e ?? process.env;
  if (String(e.CHATWOOT_CAPI_DEMO ?? '').trim() === '0') return;
  for (const slug of unidadesDemo()) {
    if (!ehUnidadeDemo(slug)) continue; // (a configuração pode ter mudado entre a lista e aqui)
    for (const cx of configDaUnidade(slug)?.caixas ?? []) {
      if (cx.tipo !== 'evolution') continue; // a demonstração só tem caixa não oficial; histórico não conta
      const c = contextoDaCaixa(ctx, cx.id, e);
      if (!c) {
        logger.warn({ slug, caixa: cx.id }, `${ID_CAPI_DEMO}: a caixa ${cx.id} não tem conta do Chatwoot válida — pulo`);
        continue;
      }
      try {
        const r = await cicloDoCapiDemo((o.portas ?? portasDoBanco)(c), cx.id);
        if (r.notas || r.falhas) logger.info({ slug, caixa: cx.id, ...r }, `${ID_CAPI_DEMO}: ciclo`);
      } catch (err) {
        logger.warn({ err: String(err), slug, caixa: cx.id }, `${ID_CAPI_DEMO}: ciclo falhou — tento no próximo`);
      }
    }
  }
}

let timer: NodeJS.Timeout | null = null;

export function startChatwootCapiDemoWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  timer = setInterval(() => {
    if (rodando) return;
    rodando = true;
    void varrerCapiDemo(ctx).finally(() => {
      rodando = false;
    });
  }, SWEEP_MS);
  timer.unref?.();
  logger.info(`${ID_CAPI_DEMO}: worker iniciado (só age em unidade com demo: true)`);
}

export function stopChatwootCapiDemoWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
