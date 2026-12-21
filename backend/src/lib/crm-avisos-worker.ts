/**
 * A varredura do SINO (`crm-avisos`): a cada minuto lê as conversas ABERTAS das contas com o sino ligado (`CRM_AVISOS_CONTAS`) e grava os avisos novos (`crm-avisos.ts`, onde estão as regras).
 *
 * SÓ LEITURA no Chatwoot (GET de conversas) e só ESCRITA no nosso banco (`crm_avisos`). Nada é enviado a paciente nem ao WhatsApp, nenhuma etiqueta, nota ou etapa é mexida.
 * Trabalho de fundo: passa pelo freio do Chatwoot (`baixa`). Lê da mais movimentada para a mais parada e PARA na primeira página inteira de conversas paradas há mais de 24 h
 * (nenhuma regra olha além disso). Uma conta que falha não derruba as outras; o erro vai para o log sem dado de conversa.
 * Duas cópias do servidor não duplicam nada: a chave é única por conta e o `createMany` ignora repetidos.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { chamar, contextoDaContaPorId, contextoDoAmbiente, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { unidadeDaCaixa } from './chatwoot-unidades.js';
import { FUSO_PADRAO, fusoDaUnidade } from './fuso.js';
import { gravarAvisos } from './crm-avisos-banco.js';
import { contasDoSino, detectar, lerConversa, relogioNoFuso, semEndereco, type NovoAviso } from './crm-avisos.js';
import { ehDeSemente } from './modo-demonstracao.js';

export const ID_AVISOS = 'crm-avisos';
const CICLO_MS = 60_000;
const PRIMEIRA_MS = 30_000;
/** Páginas de 25 conversas por conta por rodada (a conta 3 tem ~230 abertas; as que importam estão nas primeiras). */
export const MAX_PAGINAS = 10;
const PARADA_MS = 24 * 3_600_000;

export interface PortasDaVarredura {
  /** uma página de conversas abertas, da mais movimentada para a mais parada; vazia = acabou */
  pagina(contaId: number, n: number): Promise<unknown[]>;
  /** o fuso da unidade dona da caixa (padrão: Brasília) */
  fuso(caixaId: number | null): string;
  /**
   * As conversas abertas com `retomar_em` = hoje: conversa parada (a que o paciente adiou) não aparece nas primeiras páginas, então a busca é pelo atributo.
   * Opcional e lida de tempos em tempos (a porta decide); lança = só o «retomar hoje» deixa de entrar nesta rodada.
   */
  retomarHoje?(contaId: number): Promise<unknown[]>;
  gravar(contaId: number, avisos: NovoAviso[]): Promise<number>;
  agora(): number;
}

/** Varre UMA conta. Devolve quantas conversas leu e quantos avisos novos entraram. Lança só se a PRIMEIRA página falhar. */
export async function varrerConta(contaId: number, p: PortasDaVarredura): Promise<{ lidas: number; novos: number }> {
  const agora = p.agora();
  const achados: NovoAviso[] = [];
  let lidas = 0;
  for (let n = 1; n <= MAX_PAGINAS; n++) {
    let pag: unknown[];
    try {
      pag = await p.pagina(contaId, n);
    } catch (e) {
      if (n === 1) throw e;
      break; // as primeiras páginas já valem
    }
    if (!pag.length) break;
    let recentes = 0;
    for (const raw of pag) {
      const c = lerConversa(raw);
      if (!c) continue;
      lidas++;
      if (c.atividadeEmSeg > 0 && agora - c.atividadeEmSeg * 1000 <= PARADA_MS) recentes++;
      // Conversa de SEMENTE da demo (pacientes inventados): conta acima para o «parar na página parada» (a decisão é pela página CRUA — uma página só de sementes não pode
      // esconder as seguintes), mas nunca vira aviso.
      if (ehDeSemente(raw)) continue;
      achados.push(...detectar(c, contaId, agora, p.fuso(c.caixaId)));
    }
    if (recentes === 0) break; // página inteira parada há mais de 24 h: o resto é mais velho ainda
  }
  if (p.retomarHoje) {
    try {
      for (const raw of await p.retomarHoje(contaId)) {
        if (ehDeSemente(raw)) continue; // a semente da demo grava `retomar_em`: paciente inventado não vira aviso
        const c = lerConversa(raw);
        if (!c) continue;
        lidas++;
        achados.push(...detectar(c, contaId, agora, p.fuso(c.caixaId)).filter((a) => a.tipo === 'retomar_hoje'));
      }
    } catch {
      /* o resto da rodada vale sem ele */
    }
  }
  const novos = achados.length ? await p.gravar(contaId, achados) : 0;
  return { lidas, novos };
}

/** Páginas de 25 da busca por atributo, até a página vir incompleta (teto de 6: 150 conversas «para retomar hoje» já passam de qualquer rotina). */
export async function paginarFiltro(pagina: (n: number) => Promise<unknown[]>, max = 6, tamanho = 25): Promise<unknown[]> {
  const todas: unknown[] = [];
  for (let n = 1; n <= max; n++) {
    const p = await pagina(n);
    todas.push(...p);
    if (p.length < tamanho) break;
  }
  return todas;
}

/** Quando cada conta foi consultada pelo «retomar hoje» (a cada 10 min bastam: o atributo muda devagar). */
const retomarConsultadoEm = new Map<number, number>();
const RETOMAR_CADA_MS = 10 * 60_000;

function portasReais(ctxBase: ContextoChatwoot, fusos: Map<string, string>): PortasDaVarredura {
  return {
    async retomarHoje(contaId) {
      const agora = Date.now();
      if (agora - (retomarConsultadoEm.get(contaId) ?? 0) < RETOMAR_CADA_MS) return [];
      const ctx = contextoDaContaPorId(ctxBase, contaId);
      if (!ctx) return [];
      retomarConsultadoEm.set(contaId, agora);
      const dia = relogioNoFuso(agora, FUSO_PADRAO).dia;
      const filtro = {
        payload: [
          { attribute_key: 'status', filter_operator: 'equal_to', values: ['open'], query_operator: 'AND' },
          { attribute_key: 'retomar_em', filter_operator: 'equal_to', values: [dia], query_operator: null },
        ],
      };
      return paginarFiltro(async (n) => {
        const r = (await chamar(ctx, 'POST', 'conversations/filter', { corpo: filtro, query: { page: String(n) }, baixa: true, origem: 'avisos' })) as { payload?: unknown; data?: { payload?: unknown } } | null;
        const lista = r?.payload ?? r?.data?.payload;
        return Array.isArray(lista) ? lista : [];
      });
    },
    async pagina(contaId, n) {
      const ctx = contextoDaContaPorId(ctxBase, contaId);
      if (!ctx) throw new Error('conta sem token configurado');
      const r = (await chamar(ctx, 'GET', 'conversations', { query: { status: 'open', assignee_type: 'all', sort_by: 'last_activity_at_desc', page: String(n) }, baixa: true, origem: 'avisos' })) as { data?: { payload?: unknown } } | null;
      const lista = r?.data?.payload;
      return Array.isArray(lista) ? lista : [];
    },
    fuso: (caixa) => (caixa ? (fusos.get(unidadeDaCaixa(caixa) ?? '') ?? FUSO_PADRAO) : FUSO_PADRAO),
    gravar: gravarAvisos,
    agora: () => Date.now(),
  };
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

async function rodada(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const contas = contasDoSino();
    const base = contextoDoAmbiente();
    if (!contas.length || !base) return;
    const unidades = await prisma.unit.findMany({ select: { slug: true, businessHoursTimezone: true, spineTimezone: true } }).catch(() => []);
    const fusos = new Map(unidades.map((u) => [u.slug, fusoDaUnidade(u)]));
    const portas = portasReais(base, fusos);
    for (const conta of contas) {
      try {
        const r = await varrerConta(conta, portas);
        if (r.novos > 0) logger.info({ conta, lidas: r.lidas, novos: r.novos }, `${ID_AVISOS}: avisos novos`);
      } catch (e) {
        logger.warn({ conta, err: semEndereco(String((e as Error)?.message ?? e)) }, `${ID_AVISOS}: varredura falhou`);
      }
    }
  } finally {
    rodando = false;
  }
}

/** Só sobe com ao menos uma conta em `CRM_AVISOS_CONTAS` (padrão: vazio = nada roda). */
export function startCrmAvisosWorker(): void {
  if (timer || contasDoSino().length === 0) return;
  primeira = setTimeout(() => void rodada(), PRIMEIRA_MS);
  timer = setInterval(() => void rodada(), CICLO_MS);
  logger.info(`${ID_AVISOS}: worker iniciado (contas ${contasDoSino().join(',')})`);
}

export function stopCrmAvisosWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = timer = null;
}
