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
import { avisoFalhasEmMassa, avisoSemConfirmacao, contasDoSino, detectar, detectarAgenda, diaSeguinte, falhaDaConta, lerConversa, relogioNoFuso, semEndereco, type NovoAviso } from './crm-avisos.js';
import { avisosDeSistema } from './crm-avisos-sistema.js';
import { montarTela, type RespostaDaTela } from './numeros-conectados.js';
import { portasDaConta } from './numeros-portas.js';

export const ID_AVISOS = 'crm-avisos';
const CICLO_MS = 60_000;
const PRIMEIRA_MS = 30_000;
/** Páginas de 25 conversas por conta por rodada (a conta 3 tem ~230 abertas; as que importam estão nas primeiras). */
export const MAX_PAGINAS = 10;
const PARADA_MS = 24 * 3_600_000;

/** A tela «Números» lê Evolution, Kapso e a série de mensagens: se demorar mais que isto, esta rodada segue sem os avisos de sistema (as outras fontes não esperam por ela). */
export const TETO_DA_TELA_MS = 20_000;
function comTeto<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('tempo esgotado')), ms); })]).finally(() => clearTimeout(t)) as Promise<T>;
}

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
  /** as conversas abertas com `data_consulta` = este dia (AAAA-MM-DD): a agenda (desmarcou, faltou, sem confirmação). Opcional, lida de tempos em tempos pela porta. */
  agendaDoDia?(contaId: number, dia: string): Promise<unknown[]>;
  /** a tela «Números» desta conta (conexão + última mensagem de cada número); lança = sem avisos de sistema nesta rodada */
  tela?(contaId: number): Promise<RespostaDaTela>;
  gravar(contaId: number, avisos: NovoAviso[]): Promise<number>;
  agora(): number;
}

/** Varre UMA conta. Devolve quantas conversas leu e quantos avisos novos entraram. Lança só se a PRIMEIRA página falhar. */
export async function varrerConta(contaId: number, p: PortasDaVarredura, tetoDaTelaMs: number = TETO_DA_TELA_MS): Promise<{ lidas: number; novos: number }> {
  const agora = p.agora();
  const achados: NovoAviso[] = [];
  let lidas = 0, falhasDaConta = 0;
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
      if (falhaDaConta(c, agora)) falhasDaConta++;
      if (c.atividadeEmSeg > 0 && agora - c.atividadeEmSeg * 1000 <= PARADA_MS) recentes++;
      achados.push(...detectar(c, contaId, agora, p.fuso(c.caixaId)));
    }
    if (recentes === 0) break; // página inteira parada há mais de 24 h: o resto é mais velho ainda
  }
  if (p.retomarHoje) {
    try {
      for (const raw of await p.retomarHoje(contaId)) {
        const c = lerConversa(raw);
        if (!c) continue;
        lidas++;
        achados.push(...detectar(c, contaId, agora, p.fuso(c.caixaId)).filter((a) => a.tipo === 'retomar_hoje'));
      }
    } catch {
      /* o resto da rodada vale sem ele */
    }
  }
  const fusoPadrao = p.fuso(null);
  const hoje = relogioNoFuso(agora, fusoPadrao).dia, amanha = diaSeguinte(hoje);
  if (p.agendaDoDia) {
    try {
      const convs = [...(await p.agendaDoDia(contaId, hoje)), ...(await p.agendaDoDia(contaId, amanha))].map(lerConversa).filter((c): c is NonNullable<typeof c> => !!c);
      for (const c of convs) achados.push(...detectarAgenda(c, hoje, amanha));
      const sem = avisoSemConfirmacao(convs, amanha, agora, fusoPadrao);
      if (sem) achados.push(sem);
    } catch {
      /* a agenda é uma fonte a mais: sem ela o resto da rodada vale */
    }
  }
  // falhas em massa: quantas conversas (distintas) têm falha RECENTE que aponta para a conta ou o número (não conta janela de 24 h, número sem WhatsApp etc.)
  const massa = avisoFalhasEmMassa(falhasDaConta, agora, fusoPadrao);
  if (massa) achados.push(massa);
  if (p.tela) {
    try {
      achados.push(...avisosDeSistema(await comTeto(p.tela(contaId), tetoDaTelaMs), agora, fusoPadrao));
    } catch {
      /* sem a tela «Números» não há aviso de sistema nesta rodada; nunca derruba as outras fontes */
    }
  }
  const unicos = [...new Map(achados.map((a) => [a.chave, a])).values()]; // o mesmo fato visto por 2 caminhos (ou 3 conversas com a mesma falha da conta) vale um aviso
  const novos = unicos.length ? await p.gravar(contaId, unicos) : 0;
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

/** Quando cada fonte LENTA foi consultada (chave «fonte:conta[:dia]»): atributo muda devagar (10 min bastam) e a tela «Números» custa várias leituras (15 min). */
const consultadoEm = new Map<string, number>();
const CADA_MS = { atributo: 10 * 60_000, tela: 15 * 60_000 };
const jaConsultou = (chave: string, cada: number, agora: number): boolean => agora - (consultadoEm.get(chave) ?? 0) < cada;
/** Marca a consulta como feita só DEPOIS de ela dar certo (falha tenta de novo na rodada seguinte); a agenda ganha uma chave nova por dia, então a memória é podada. */
function consultou(chave: string, agora: number): void {
  if (consultadoEm.size > 200) consultadoEm.clear();
  consultadoEm.set(chave, agora);
}

/** A busca por atributo da conversa aberta (`POST conversations/filter`, que só LÊ), com as páginas. */
async function buscarPorAtributo(ctx: ContextoChatwoot, atributo: string, valor: string): Promise<unknown[]> {
  const filtro = {
    payload: [
      { attribute_key: 'status', filter_operator: 'equal_to', values: ['open'], query_operator: 'AND' },
      { attribute_key: atributo, filter_operator: 'equal_to', values: [valor], query_operator: null },
    ],
  };
  return paginarFiltro(async (n) => {
    const r = (await chamar(ctx, 'POST', 'conversations/filter', { corpo: filtro, query: { page: String(n) }, baixa: true, origem: 'avisos' })) as { payload?: unknown; data?: { payload?: unknown } } | null;
    const lista = r?.payload ?? r?.data?.payload;
    return Array.isArray(lista) ? lista : [];
  });
}

function portasReais(ctxBase: ContextoChatwoot, fusos: Map<string, string>): PortasDaVarredura {
  return {
    async retomarHoje(contaId) {
      const agora = Date.now(), chave = `retomar:${contaId}`;
      if (jaConsultou(chave, CADA_MS.atributo, agora)) return [];
      const ctx = contextoDaContaPorId(ctxBase, contaId);
      if (!ctx) return [];
      const r = await buscarPorAtributo(ctx, 'retomar_em', relogioNoFuso(agora, FUSO_PADRAO).dia);
      consultou(chave, agora);
      return r;
    },
    async agendaDoDia(contaId, dia) {
      const agora = Date.now(), chave = `agenda:${contaId}:${dia}`;
      if (jaConsultou(chave, CADA_MS.atributo, agora)) return [];
      const ctx = contextoDaContaPorId(ctxBase, contaId);
      if (!ctx) return [];
      const r = await buscarPorAtributo(ctx, 'data_consulta', dia);
      consultou(chave, agora);
      return r;
    },
    async tela(contaId) {
      const agora = Date.now(), chave = `tela:${contaId}`;
      const vazia: RespostaDaTela = { lidoEm: new Date(agora).toISOString(), unidades: [] };
      if (jaConsultou(chave, CADA_MS.tela, agora)) return vazia;
      const ctx = contextoDaContaPorId(ctxBase, contaId);
      if (!ctx) return vazia;
      const r = await montarTela(portasDaConta(ctx, contaId));
      consultou(chave, agora);
      return r;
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
