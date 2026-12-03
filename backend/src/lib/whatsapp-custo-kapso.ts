/**
 * O custo do WhatsApp de uma clínica cujo número está na KAPSO (as caixas de WhatsApp Cloud do CRM). Decisão de 02/12: na TELA de Métricas (`/api/v1`) essas clínicas mostram SÓ o
 * número que está na Kapso (o do CRM), nunca o `units.meta_waba_id` antigo. O sync da Meta da WABA antiga CONTINUA (ela ainda tem tráfego cobrado e alimenta os relatórios internos
 * de gasto): são tabelas separadas (`whatsapp_cost_daily` × `whatsapp_cost_kapso_daily`), uma não sobrescreve a outra; só a API de métricas escolhe qual mostrar.
 *
 * Por que estimativa: a WABA da Kapso não deixa ler `pricing_analytics` (o token de nenhuma unidade a alcança; o proxy da Kapso responde «Unsupported endpoint»), e o uso da Kapso
 * (`get_whatsapp_usage`) é do projeto inteiro, sem separar por número. O que existe por número é a lista de mensagens: cada mensagem de saída traz `kapso.statuses[].pricing
 * { billable, category, pricing_model }`, a classificação que a Meta devolveu. Então: custo do dia = nº de mensagens COBRÁVEIS (`billable = true`) por categoria × a tarifa
 * pública da Meta para o Brasil (`whatsapp-tarifas.ts`), a mesma conta que a Kapso faz quando cobra em créditos. É uma ESTIMATIVA pela tarifa pública, não a fatura.
 *
 * Contagem sem duplicar: uma mensagem = um `id`, mesmo que ela tenha 3 status (sent, delivered, read) com o mesmo preço. O dia é o dia UTC da mensagem (o mesmo balde da Meta).
 * A janela recomeça do último dia sincronizado (marca por unidade, no máximo 14 dias) e anda em blocos de 2 dias: cada bloco é lido INTEIRO e gravado numa transação que apaga o
 * bloco e regrava tudo (o que sumiu na releitura some; nada soma por cima). Lista paginada por cursor, 100 por página, com orçamento de páginas por passada: se acabar, grava o
 * que está completo e a próxima passada continua. Nunca grava dia incompleto (um bloco que falha ou não cabe não é gravado).
 *
 * A chave é a `KAPSO_API_KEY` do ambiente (a mesma `api_key` das caixas do CRM); vai só no cabeçalho `X-API-Key` e nunca em log nem em resposta.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { configDaUnidade, unidadesConfiguradas } from './chatwoot-unidades.js';
import { tarifaDe } from './whatsapp-tarifas.js';

const BASE = process.env.KAPSO_API_URL || 'https://api.kapso.ai';
const POR_PAGINA = 100;
export const MAX_PAGINAS = 250;
const TIMEOUT_MS = 30_000;

/** A clínica tem o número na Kapso (caixa do CRM com o `phone_number_id` da Kapso)? Então o custo vem de lá e o Meta antigo não conta. */
export const unidadeUsaKapso = (slug: string): boolean => !!configDaUnidade(slug)?.kapsoPhoneNumberId;
/**
 * O número da Kapso dividido entre 2 unidades ativas conta UMA vez: a titular é a primeira por slug entre as unidades configuradas com o mesmo `phone_number_id`; as outras não somam
 * (nem sincronizam) o custo desse número.
 */
export function ehTitularDoNumeroKapso(slug: string): boolean {
  const numero = numeroDaKapso(slug);
  if (!numero) return false;
  const donas = unidadesConfiguradas().filter((c) => c.kapsoPhoneNumberId === numero).map((c) => c.slug).sort();
  return donas[0] === slug;
}
export const numeroDaKapso = (slug: string): string | null => configDaUnidade(slug)?.kapsoPhoneNumberId ?? null;

export interface MensagemKapso {
  id?: unknown;
  timestamp?: unknown;
  kapso?: { statuses?: Array<{ pricing?: { billable?: unknown; category?: unknown } | null }> | null } | null;
}
export interface PaginaKapso {
  data: MensagemKapso[];
  proxima: string | null;
}
/** A porta de rede (o teste põe uma falsa): uma página de mensagens de SAÍDA desde `desdeISO`. */
export type LerPagina = (o: { numero: string; desdeISO: string; ateISO: string; depois: string | null }) => Promise<PaginaKapso | null>;

export const lerPaginaDaKapso = (chave: string): LerPagina => async (o) => {
  // O endereço DOCUMENTADO (proxy Meta da Kapso): respeita `since`/`until`. O `/platform/v1/whatsapp/messages` IGNORA as datas (devolve sempre o mais recente): não usar.
  const url = new URL(`${BASE}/meta/whatsapp/v24.0/${encodeURIComponent(o.numero)}/messages`);
  url.searchParams.set('direction', 'outbound');
  url.searchParams.set('since', o.desdeISO);
  url.searchParams.set('until', o.ateISO);
  url.searchParams.set('limit', String(POR_PAGINA));
  url.searchParams.set('fields', 'kapso(default,statuses)');
  if (o.depois) url.searchParams.set('after', o.depois);
  try {
    const r = await globalThis.fetch(url, { method: 'GET', headers: { 'X-API-Key': chave }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    const j = (await r.json().catch(() => null)) as { data?: unknown; paging?: { next?: unknown; cursors?: { after?: unknown } } } | null;
    if (!j || !Array.isArray(j.data)) return null;
    const depois = typeof j.paging?.cursors?.after === 'string' ? j.paging.cursors.after : null;
    return { data: j.data as MensagemKapso[], proxima: j.paging?.next && depois ? depois : null };
  } catch {
    return null;
  }
};

export interface LinhaDoDia {
  dia: string;
  categoria: string;
  volume: number;
}

/** Conta as mensagens COBRÁVEIS por dia (UTC) e categoria, uma por id. `categoriasSemId` conta quantas vieram sem id (descartadas: não dá para não repetir). */
export function contarCobraveis(mensagens: readonly MensagemKapso[]): { linhas: LinhaDoDia[]; semId: number } {
  const vistos = new Set<string>();
  const por = new Map<string, LinhaDoDia>();
  let semId = 0;
  for (const m of mensagens) {
    const id = typeof m.id === 'string' && m.id ? m.id : null;
    if (!id) {
      semId += 1;
      continue;
    }
    if (vistos.has(id)) continue;
    vistos.add(id);
    const cobravel = (m.kapso?.statuses ?? []).map((s) => s.pricing).find((p) => p && p.billable === true);
    if (!cobravel || typeof cobravel.category !== 'string' || !cobravel.category) continue;
    const ts = Number(m.timestamp);
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const dia = new Date(ts * 1000).toISOString().slice(0, 10);
    const categoria = cobravel.category.toLowerCase();
    const k = `${dia}|${categoria}`;
    const l = por.get(k) ?? { dia, categoria, volume: 0 };
    l.volume += 1;
    por.set(k, l);
  }
  return { linhas: [...por.values()].sort((a, b) => a.dia.localeCompare(b.dia) || a.categoria.localeCompare(b.categoria)), semId };
}

/** Lê TODAS as páginas de `desdeISO` a `ateISO` (ou `null` se estourou o teto de páginas ou a Kapso falhou no meio: nada de custo parcial). */
export async function lerMensagens(numero: string, desdeISO: string, ateISO: string, ler: LerPagina, maxPaginas: number = MAX_PAGINAS): Promise<MensagemKapso[] | null> {
  const todas: MensagemKapso[] = [];
  let depois: string | null = null;
  for (let p = 0; p < maxPaginas; p++) {
    const pagina = await ler({ numero, desdeISO, ateISO, depois });
    if (!pagina) return null;
    // a janela pedida é a que vale: se a Kapso devolver QUALQUER mensagem fora dela (filtro ignorado, endereço errado), o bloco inteiro é recusado — contar o que veio mudaria o custo de outros dias
    const ini = Date.parse(desdeISO);
    const fim = Date.parse(ateISO);
    for (const m of pagina.data) {
      const t = Number(m.timestamp) * 1000;
      if (Number.isFinite(t) && t > 0 && (t < ini || t > fim)) return null;
    }
    todas.push(...pagina.data);
    if (!pagina.proxima) return todas;
    depois = pagina.proxima;
  }
  return null;
}

export interface ResultadoKapso {
  unidade: string;
  /** a janela inteira foi sincronizada nesta passada */
  ok: boolean;
  mensagens: number;
  linhasGravadas: number;
  /** blocos de dias gravados nesta passada */
  blocos: number;
  motivo: string | null;
}

export interface MarcaDoSync {
  /** o 1º dia coberto (AAAA-MM-DD) */
  desde: string;
  /** o último dia COMPLETO já sincronizado */
  ate: string;
}
export interface LinhaParaGravar {
  dia: string;
  categoria: string;
  volume: number;
  tarifa: number | null;
}
export interface PortasDoSyncKapso {
  lerMarca(unitId: string): Promise<MarcaDoSync | null>;
  /** troca TUDO o que a unidade tem entre `deDia` e `ateDia` (inclusive) pelas `linhas`, numa transação: o que sumiu na releitura some, o que mudou muda, nada fica com valor velho */
  gravarBloco(unitId: string, deDia: string, ateDia: string, linhas: LinhaParaGravar[]): Promise<void>;
  salvarMarca(unitId: string, marca: MarcaDoSync, quando: Date): Promise<void>;
}

export const portasReaisDoSyncKapso: PortasDoSyncKapso = {
  async lerMarca(unitId) {
    const m = await prisma.whatsappCostKapsoSync.findUnique({ where: { unitId } });
    return m ? { desde: m.desde.toISOString().slice(0, 10), ate: m.ate.toISOString().slice(0, 10) } : null;
  },
  async gravarBloco(unitId, deDia, ateDia, linhas) {
    const agora = new Date();
    await prisma.$transaction([
      prisma.whatsappCostKapsoDaily.deleteMany({ where: { unitId, date: { gte: new Date(`${deDia}T00:00:00Z`), lte: new Date(`${ateDia}T00:00:00Z`) } } }),
      prisma.whatsappCostKapsoDaily.createMany({
        data: linhas.map((l) => ({ unitId, date: new Date(`${l.dia}T00:00:00Z`), category: l.categoria, volume: l.volume, tarifaUsd: l.tarifa, costUsd: l.tarifa === null ? null : Math.round(l.volume * l.tarifa * 1e6) / 1e6, syncedAt: agora })),
      }),
    ]);
  },
  async salvarMarca(unitId, marca, quando) {
    const dados = { desde: new Date(`${marca.desde}T00:00:00Z`), ate: new Date(`${marca.ate}T00:00:00Z`), sincronizadoEm: quando };
    await prisma.whatsappCostKapsoSync.upsert({ where: { unitId }, create: { unitId, ...dados }, update: dados });
  },
};

/** O histórico que a tela mostra: no máximo 14 dias (a 1ª vez, ou depois de uma queda longa da Kapso). */
export const MAX_DIAS_DE_HISTORICO = 14;
/** Dias por bloco: cada bloco é lido INTEIRO e gravado numa transação; o que já foi gravado fica se a passada parar (a Kapso fora, o orçamento de páginas acabou). */
export const DIAS_POR_BLOCO = 2;
/** Páginas por passada (100 mensagens cada). Medido em Parauapebas (endereço documentado): 830 saídas em 14 dias = 9 páginas, cabe numa passada; uma clínica muito maior pode precisar de várias, e a próxima passada continua. */
export const ORCAMENTO_DE_PAGINAS = 150;
/** O teto de UM bloco (se um bloco sozinho passar disto, não é gravado: nunca um dia incompleto). */
export const MAX_PAGINAS_DO_BLOCO = 100;

const dia = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const somarDias = (d: string, n: number): string => dia(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000);

/**
 * Sincroniza o custo estimado de uma unidade. A janela começa no ÚLTIMO dia sincronizado (relendo a véspera, porque os status chegam com atraso) e vai até hoje, no máximo
 * 14 dias: depois de uma queda da Kapso de qualquer tamanho (até 14 dias) os dias que faltaram voltam. Anda em blocos de 2 dias, cada um lido inteiro e gravado numa transação
 * (apaga o bloco e regrava tudo: nada fica com valor velho); a marca de sync avança só até o último dia COMPLETO. Orçamento de páginas por passada: se acabar, a passada para
 * com o que já gravou e a próxima continua de onde parou (nunca grava dia incompleto). Dia sem mensagem cobrável fica sem linha (= 0 cobrável) e a marca diz que foi lido.
 */
export async function sincronizarCustoKapso(
  u: { id: string; slug: string },
  o: { ler?: LerPagina; agora?: () => number; portas?: PortasDoSyncKapso; orcamentoDePaginas?: number; diasPorBloco?: number } = {},
): Promise<ResultadoKapso> {
  const base: ResultadoKapso = { unidade: u.slug, ok: false, mensagens: 0, linhasGravadas: 0, blocos: 0, motivo: null };
  const numero = numeroDaKapso(u.slug);
  if (!numero) return { ...base, motivo: 'sem_numero_da_kapso' };
  const chave = process.env.KAPSO_API_KEY?.trim();
  const ler = o.ler ?? (chave ? lerPaginaDaKapso(chave) : null);
  if (!ler) return { ...base, motivo: 'falta_chave_da_kapso' };
  const portas = o.portas ?? portasReaisDoSyncKapso;
  const agora = (o.agora ?? Date.now)();
  const hoje = dia(agora);
  const ontem = somarDias(hoje, -1);
  const maisAntigo = somarDias(hoje, -(MAX_DIAS_DE_HISTORICO - 1));
  let marca: MarcaDoSync | null;
  try {
    marca = await portas.lerMarca(u.id);
  } catch {
    return { ...base, motivo: 'marca_ilegivel' };
  }
  // recomeça do último dia completo (relido) ou, sem marca, do histórico inteiro; nunca antes de 14 dias atrás
  let inicio = marca ? somarDias(marca.ate, -1) : maisAntigo;
  if (inicio < maisAntigo) inicio = maisAntigo;
  if (inicio > hoje) inicio = hoje;
  let orcamento = o.orcamentoDePaginas ?? ORCAMENTO_DE_PAGINAS;
  const passo = o.diasPorBloco ?? DIAS_POR_BLOCO;
  const r = { ...base };
  let desde = marca?.desde ?? inicio;
  let ate = marca?.ate ?? somarDias(inicio, -1);
  // queda MAIS LONGA que o histórico (a Kapso fora mais de 14 dias): os dias entre a marca e o início da nova janela nunca serão lidos. A cobertura recomeça aqui: esses dias ficam
  // FORA da janela conhecida («sem dado»), nunca como US$ 0 de uma marca que ainda diz que cobre tudo.
  if (marca && inicio > somarDias(marca.ate, 1)) {
    desde = inicio;
    ate = somarDias(inicio, -1);
  }
  for (let de = inicio; de <= hoje; de = somarDias(de, passo)) {
    const fim = somarDias(de, passo - 1) > hoje ? hoje : somarDias(de, passo - 1);
    if (orcamento < 1) return { ...r, motivo: 'em_andamento' };
    const mensagens = await lerMensagens(numero, `${de}T00:00:00.000Z`, `${fim}T23:59:59.999Z`, ler, Math.min(MAX_PAGINAS_DO_BLOCO, orcamento));
    if (!mensagens) {
      logger.warn({ unidade: u.slug, de, fim }, 'whatsapp-custo-kapso: não consegui ler o bloco inteiro; nada dele foi gravado');
      return { ...r, motivo: r.blocos > 0 ? 'em_andamento' : 'kapso_indisponivel' };
    }
    orcamento -= Math.max(1, Math.ceil(mensagens.length / 100));
    const { linhas, semId } = contarCobraveis(mensagens);
    if (semId > 0) logger.warn({ unidade: u.slug, semId }, 'whatsapp-custo-kapso: mensagens sem id foram ignoradas');
    // só os dias DENTRO do bloco (a mensagem pode ter chegado um pouco fora por causa do fuso do carimbo)
    const dentro = linhas.filter((l) => l.dia >= de && l.dia <= fim).map((l) => ({ ...l, tarifa: tarifaDe(l.categoria, l.dia) }));
    try {
      await portas.gravarBloco(u.id, de, fim, dentro);
      // a marca só chega ao último dia COMPLETO (hoje ainda está enchendo); `sincronizadoEm` anda em toda passada que gravou
      const completoAte = fim <= ontem ? fim : de <= ontem ? ontem : null; // o bloco que termina hoje já tem a véspera completa
      if (completoAte && completoAte > ate) ate = completoAte;
      await portas.salvarMarca(u.id, { desde, ate }, new Date(agora));
    } catch (e) {
      logger.warn({ unidade: u.slug, err: String(e) }, 'whatsapp-custo-kapso: a gravação do bloco falhou');
      return { ...r, motivo: 'gravacao_falhou' };
    }
    r.blocos += 1;
    r.mensagens += mensagens.length;
    r.linhasGravadas += dentro.length;
  }
  return { ...r, ok: true };
}
