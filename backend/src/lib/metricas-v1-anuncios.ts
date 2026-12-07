/**
 * `/api/v1/anuncios/*` (P4 do desenho «API Doutor Digital de Métricas da Meta») — as CONTAS puras: o que a Meta devolveu (insights por conta, campanha e anúncio)
 * vira números do gestor. Sem rede e sem banco aqui; a leitura é `meta-insights.ts` e a porta é `controllers/metricas-v1-anuncios.controller.ts`.
 *
 * Regras (as mesmas do resto da API, `metricas-v1.ts`):
 *  - dinheiro SEMPRE `{ valor, moeda }` com a moeda da conta de anúncios; moedas diferentes nunca se somam (`totaisPorMoeda`);
 *  - taxa = contadores somados primeiro, divisão depois; divisor zero = `null`;
 *  - ALCANCE NUNCA SOMA (a mesma pessoa vista em dois dias, duas campanhas ou duas contas contaria duas vezes): o alcance de um período é o que a Meta devolve para
 *    AQUELE período e AQUELE nível; ao somar linhas, o alcance vira `null`. Entre contas (moedas) diferentes também é `null`;
 *  - só números agregados (nenhum dado de paciente); nenhum token nem id de conta de anúncios sai daqui (só o do anúncio/campanha, que é da própria clínica).
 */
import { ACAO_CONVERSA, ACAO_LEAD, acoesDoAnuncio } from './meta-anuncios.js';
import { baldeDoDia, dinheiro, diasDaJanela, taxa, variacaoPct, type Dinheiro, type Granularidade, type Janela } from './metricas-v1.js';
import type { LinhaBruta } from './meta-insights.js';

export interface Contadores {
  gasto: number;
  impressoes: number;
  /** o alcance que a Meta deu PARA ESTE nível e período; `null` quando não existe (soma de linhas, ou várias contas) — nunca é somado */
  alcance: number | null;
  cliques: number;
  cliquesLink: number;
  conversas: number;
  leads: number;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const inteiro = (v: unknown): number => Math.round(num(v));

export const contadoresVazios = (): Contadores => ({ gasto: 0, impressoes: 0, alcance: null, cliques: 0, cliquesLink: 0, conversas: 0, leads: 0 });

/** Uma linha do insights → os contadores dela. `null` = linha sem gasto legível (descartada). */
export function contadoresDaLinha(x: LinhaBruta): Contadores | null {
  // `Number(null)` e `Number('')` dão 0: sem o gasto na linha, a linha não vale (não vira «investiu zero»)
  if (x.spend === null || x.spend === undefined || x.spend === '' || !Number.isFinite(Number(x.spend))) return null;
  const acoes = acoesDoAnuncio(x.actions);
  return {
    gasto: num(x.spend),
    impressoes: inteiro(x.impressions),
    alcance: x.reach === undefined || x.reach === null || x.reach === '' ? null : inteiro(x.reach),
    cliques: inteiro(x.clicks),
    cliquesLink: inteiro(x.inline_link_clicks),
    conversas: acoes[ACAO_CONVERSA] ?? 0,
    leads: acoes[ACAO_LEAD] ?? 0,
  };
}

/** Soma contadores. O alcance NÃO é somado: o resultado tem `alcance: null`. */
export function somarContadores(lista: readonly Contadores[]): Contadores {
  const t = contadoresVazios();
  for (const c of lista) {
    t.gasto += c.gasto;
    t.impressoes += c.impressoes;
    t.cliques += c.cliques;
    t.cliquesLink += c.cliquesLink;
    t.conversas += c.conversas;
    t.leads += c.leads;
  }
  return t;
}

/** A moeda da conta: a que a Meta devolveu nas linhas, senão a da conta (`info`), senão a guardada na escolha. */
export function moedaDasLinhas(linhas: readonly LinhaBruta[], daConta: string | null, daEscolha: string | null = null): string | null {
  for (const l of linhas) if (typeof l.account_currency === 'string' && /^[A-Z]{3}$/.test(l.account_currency)) return l.account_currency;
  return daConta ?? daEscolha;
}

export interface MetricasDeAnuncio {
  investido: Dinheiro | null;
  impressoes: number;
  alcance: number | null;
  /** impressões ÷ alcance: quantas vezes, em média, cada pessoa viu; `null` sem alcance */
  frequencia: number | null;
  cliques: number;
  cliquesNoLink: number;
  /** cliques (todos) ÷ impressões, em % */
  ctr: number | null;
  /** cliques no link ÷ impressões, em % */
  ctrNoLink: number | null;
  /** investido ÷ cliques (todos) */
  cpc: Dinheiro | null;
  /** investido ÷ impressões × 1000 */
  cpm: Dinheiro | null;
  conversasIniciadas: number;
  leadsMeta: number;
  /** o «custo por contato»: investido ÷ conversas iniciadas */
  custoPorConversa: Dinheiro | null;
  custoPorLead: Dinheiro | null;
}

const dividido = (valor: number, por: number, moeda: string | null, mult = 1): Dinheiro | null => (moeda && por > 0 ? dinheiro((valor / por) * mult, moeda) : null);

export function metricasDe(c: Contadores, moeda: string | null): MetricasDeAnuncio {
  return {
    investido: moeda ? dinheiro(c.gasto, moeda) : null,
    impressoes: c.impressoes,
    alcance: c.alcance,
    frequencia: c.alcance && c.alcance > 0 ? Math.round((c.impressoes / c.alcance) * 100) / 100 : null,
    cliques: c.cliques,
    cliquesNoLink: c.cliquesLink,
    ctr: taxa(c.cliques, c.impressoes),
    ctrNoLink: taxa(c.cliquesLink, c.impressoes),
    cpc: dividido(c.gasto, c.cliques, moeda),
    cpm: dividido(c.gasto, c.impressoes, moeda, 1000),
    conversasIniciadas: c.conversas,
    leadsMeta: c.leads,
    custoPorConversa: dividido(c.gasto, c.conversas, moeda),
    custoPorLead: dividido(c.gasto, c.leads, moeda),
  };
}

export interface ComparacaoDeAnuncio {
  periodo: Janela;
  anterior: MetricasDeAnuncio;
  /** variação % do período sobre o anterior; `null` quando o anterior é zero (sem base) */
  variacao: { investido: number | null; impressoes: number | null; cliques: number | null; conversasIniciadas: number | null; custoPorConversa: number | null };
}

export function compararMetricas(agora: MetricasDeAnuncio, antes: MetricasDeAnuncio, periodo: Janela): ComparacaoDeAnuncio {
  const v = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : variacaoPct(a, b));
  return {
    periodo,
    anterior: antes,
    variacao: {
      investido: v(agora.investido?.valor, antes.investido?.valor),
      impressoes: v(agora.impressoes, antes.impressoes),
      cliques: v(agora.cliques, antes.cliques),
      conversasIniciadas: v(agora.conversasIniciadas, antes.conversasIniciadas),
      custoPorConversa: v(agora.custoPorConversa?.valor, antes.custoPorConversa?.valor),
    },
  };
}

// ── o total por moeda (várias unidades) ──────────────────────────────────────────────────────────

export interface TotalDeMoeda extends MetricasDeAnuncio {
  moeda: string;
  /** quantas unidades (com leitura) entraram nesta moeda */
  unidades: number;
  /** quantas contas de anúncios DISTINTAS: duas unidades na mesma conta contam o investimento uma vez só */
  contas: number;
  /** só há alcance quando a moeda tem UMA unidade: entre contas a Meta não tira as pessoas repetidas, então não dá para somar */
  alcanceMotivo: string | null;
}

/**
 * Soma por moeda o que cada unidade já trouxe. Unidade sem moeda ou sem leitura fica de fora (o motivo está em `fontes`). Alcance só com uma unidade na moeda.
 * Duas unidades que apontam para a MESMA conta de anúncios (`conta`) entram UMA vez só: a mesma conta somada duas vezes dobraria o investimento.
 */
export function totaisPorMoedaDeAnuncios(unidades: ReadonlyArray<{ moeda: string | null; contadores: Contadores | null; conta?: string }>): TotalDeMoeda[] {
  const porMoeda = new Map<string, { contadores: Contadores[]; unidades: number }>();
  const jaSomadas = new Set<string>();
  for (const u of unidades) {
    if (!u.moeda || !u.contadores) continue;
    const m = porMoeda.get(u.moeda) ?? { contadores: [], unidades: 0 };
    m.unidades++;
    porMoeda.set(u.moeda, m);
    if (u.conta) {
      if (jaSomadas.has(u.conta)) continue;
      jaSomadas.add(u.conta);
    }
    m.contadores.push(u.contadores);
  }
  return [...porMoeda].map(([moeda, { contadores, unidades: n }]) => {
    const soma = somarContadores(contadores);
    const unico = contadores.length === 1;
    if (unico) soma.alcance = contadores[0]!.alcance;
    return { moeda, unidades: n, contas: contadores.length, ...metricasDe(soma, moeda), alcanceMotivo: unico ? null : 'o alcance não se soma entre contas de anúncios (a mesma pessoa pode ter visto as duas): veja o de cada clínica' };
  });
}

// ── série por dia ────────────────────────────────────────────────────────────────────────────────

export interface PontoDaSerie {
  /** o dia (AAAA-MM-DD), a segunda-feira da semana, AAAA-MM, ou a janela inteira (granularidade `total`) */
  data: string;
  investido: Dinheiro | null;
  impressoes: number;
  /** só no balde diário (o alcance do dia); semana, mês e total vão `null`: alcance não soma */
  alcance: number | null;
  cliques: number;
  conversasIniciadas: number;
  leadsMeta: number;
  custoPorConversa: Dinheiro | null;
}

/**
 * Uma linha por dia → a série no balde pedido. Dia sem linha da Meta = não houve veiculação (zero de verdade): entra com zero, até `limiteDia` (o último dia
 * que já pode ter dado — nunca um dia do futuro). `granularidade=total` devolve um ponto só.
 */
export function montarSerie(linhasPorDia: readonly LinhaBruta[], janela: Janela, g: Granularidade, moeda: string | null, limiteDia: string): PontoDaSerie[] {
  const porDia = new Map<string, Contadores>();
  for (const l of linhasPorDia) {
    const dia = String(l.date_start ?? '');
    const c = contadoresDaLinha(l);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !c) continue;
    const ja = porDia.get(dia);
    // duas linhas no mesmo dia (não deveria) se somam; o alcance do dia sai (não soma)
    porDia.set(dia, ja ? { ...somarContadores([ja, c]), alcance: null } : c);
  }
  const dias = diasDaJanela(janela).filter((d) => d <= limiteDia);
  const baldes = new Map<string, { c: Contadores[]; dia: string | null }>();
  for (const d of dias) {
    const chave = g === 'total' ? `${janela.de}..${janela.ate}` : baldeDoDia(d, g);
    const b = baldes.get(chave) ?? { c: [], dia: null };
    // dia sem linha da Meta = sem veiculação: ninguém viu, alcance 0 (zero de verdade, não «sem dado»)
    b.c.push(porDia.get(d) ?? { ...contadoresVazios(), alcance: 0 });
    b.dia = d;
    baldes.set(chave, b);
  }
  return [...baldes].map(([data, b]) => {
    const soma = somarContadores(b.c);
    if (g === 'dia') soma.alcance = b.c[0]!.alcance;
    const m = metricasDe(soma, moeda);
    return { data, investido: m.investido, impressoes: m.impressoes, alcance: m.alcance, cliques: m.cliques, conversasIniciadas: m.conversasIniciadas, leadsMeta: m.leadsMeta, custoPorConversa: m.custoPorConversa };
  });
}

// ── campanhas e anúncios ─────────────────────────────────────────────────────────────────────────

/** `cpl` = custo por LEAD (da Meta); `custo_contato` = custo por contato (conversa iniciada). Os dois do menor para o maior, sem a base por último. */
export const ORDENS = ['gasto', 'conversas', 'leads', 'cliques', 'impressoes', 'cpl', 'custo_contato'] as const;
export type Ordem = (typeof ORDENS)[number];

export interface ItemDeAnuncio extends MetricasDeAnuncio {
  id: string;
  nome: string;
  /** só nos anúncios */
  campanhaId?: string;
  campanhaNome?: string;
  objetivo?: string | null;
  /** parte do investimento da conta (%) */
  parteDoGasto: number | null;
  miniatura?: { url: string; expiraEm: string | null } | null;
}

/** O gasto bruto de cada item (para ordenar sem depender de a moeda ser conhecida nem do arredondamento da «parte do gasto»); fora do objeto, para não sair na resposta. */
const gastoBruto = new WeakMap<object, number>();

const texto = (v: unknown, n: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** As linhas de nível campanha (nível 'campaign') ou anúncio (nível 'ad') → itens com as contas prontas. Linha sem id numérico é descartada. */
export function itensDe(linhas: readonly LinhaBruta[], nivel: 'campaign' | 'ad', moeda: string | null): ItemDeAnuncio[] {
  const itens: Array<{ c: Contadores; base: Omit<ItemDeAnuncio, keyof MetricasDeAnuncio | 'parteDoGasto'> }> = [];
  for (const l of linhas) {
    const c = contadoresDaLinha(l);
    const id = String(nivel === 'ad' ? l.ad_id ?? '' : l.campaign_id ?? '');
    if (!c || !/^\d{5,30}$/.test(id)) continue;
    const objetivo = typeof l.objective === 'string' ? l.objective : null;
    itens.push({
      c,
      base:
        nivel === 'ad'
          ? { id, nome: texto(l.ad_name, 140) || `Anúncio …${id.slice(-5)}`, campanhaId: String(l.campaign_id ?? ''), campanhaNome: texto(l.campaign_name, 140), objetivo }
          : { id, nome: texto(l.campaign_name, 140) || `Campanha …${id.slice(-5)}`, objetivo },
    });
  }
  const total = itens.reduce((t, x) => t + x.c.gasto, 0);
  return itens.map((x) => {
    const item: ItemDeAnuncio = { ...x.base, ...metricasDe(x.c, moeda), parteDoGasto: total > 0 ? Math.round((x.c.gasto / total) * 10_000) / 100 : null };
    gastoBruto.set(item, x.c.gasto);
    return item;
  });
}

const gastoRelativo = (x: ItemDeAnuncio): number => gastoBruto.get(x) ?? x.parteDoGasto ?? 0;
const chaveDaOrdem = (o: Ordem, x: ItemDeAnuncio): number | null => {
  if (o === 'gasto') return gastoRelativo(x);
  if (o === 'conversas') return x.conversasIniciadas;
  if (o === 'leads') return x.leadsMeta;
  if (o === 'cliques') return x.cliques;
  if (o === 'impressoes') return x.impressoes;
  if (o === 'cpl') return x.custoPorLead?.valor ?? null;
  return x.custoPorConversa?.valor ?? null;
};

/** Ordena (gasto, conversas, leads, cliques e impressões do maior para o menor; `cpl` = custo por LEAD da Meta e `custo_contato` = custo por conversa iniciada, do menor para o maior, sem a base por último). Empate: mais gasto. */
export function ordenarItens(itens: readonly ItemDeAnuncio[], o: Ordem): ItemDeAnuncio[] {
  return [...itens].sort((a, b) => {
    const x = chaveDaOrdem(o, a);
    const y = chaveDaOrdem(o, b);
    if (o === 'cpl' || o === 'custo_contato') {
      if (x === null && y === null) return gastoRelativo(b) - gastoRelativo(a);
      if (x === null) return 1;
      if (y === null) return -1;
      return x - y || gastoRelativo(b) - gastoRelativo(a);
    }
    return (y ?? 0) - (x ?? 0) || gastoRelativo(b) - gastoRelativo(a) || a.nome.localeCompare(b.nome, 'pt-BR');
  });
}

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 200;

export function resolverOrdem(v: unknown): Ordem | { erro: { campo: string; motivo: string } } {
  if (v === undefined) return 'gasto';
  return typeof v === 'string' && (ORDENS as readonly string[]).includes(v) ? (v as Ordem) : { erro: { campo: 'ordenar', motivo: `use ${ORDENS.join(', ')}` } };
}
export function resolverLimite(v: unknown): number | { erro: { campo: string; motivo: string } } {
  if (v === undefined) return LIMITE_PADRAO;
  const n = typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= LIMITE_MAXIMO ? n : { erro: { campo: 'limite', motivo: `use um número de 1 a ${LIMITE_MAXIMO}` } };
}
/** O cursor é o deslocamento (quantos itens já foram), em texto. */
export function resolverCursor(v: unknown): number | { erro: { campo: string; motivo: string } } {
  if (v === undefined) return 0;
  const n = typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) ? n : { erro: { campo: 'cursor', motivo: 'cursor inválido' } };
}

export function paginar<T>(lista: readonly T[], inicio: number, limite: number): { itens: T[]; proximo: string | null } {
  const itens = lista.slice(inicio, inicio + limite);
  return { itens, proximo: inicio + limite < lista.length ? String(inicio + limite) : null };
}

// ── textos que a tela e a API repetem ────────────────────────────────────────────────────────────

/** O que cada número quer dizer — a Meta e o CRM contam coisas diferentes, e a pessoa precisa saber qual está olhando. */
export const DEFINICOES_DOS_ANUNCIOS: ReadonlyArray<{ campo: string; texto: string }> = [
  { campo: 'investido', texto: 'O que a Meta cobrou da conta de anúncios da clínica no período, na moeda da conta.' },
  { campo: 'impressoes', texto: 'Quantas vezes os anúncios apareceram na tela de alguém (a mesma pessoa pode ver mais de uma vez).' },
  { campo: 'alcance', texto: 'Quantas pessoas diferentes viram os anúncios no período. Não se soma entre dias, campanhas nem contas: cada alcance é o do próprio período e do próprio recorte.' },
  { campo: 'cliques', texto: 'Todos os cliques no anúncio (no link, no perfil, em «curtir»…). «Cliques no link» conta só os que levam para fora do anúncio.' },
  { campo: 'ctr', texto: 'De cada 100 vezes que o anúncio apareceu, em quantas alguém clicou (cliques ÷ impressões).' },
  { campo: 'cpc', texto: 'Quanto custou cada clique (investido ÷ cliques).' },
  { campo: 'conversasIniciadas', texto: 'Pessoas que tocaram no anúncio e abriram uma conversa no WhatsApp, como a Meta conta. Não é igual a «lead» do CRM: o CRM só conta quem entra na caixa de atendimento.' },
  { campo: 'custoPorConversa', texto: 'O custo de cada contato: investido ÷ conversas iniciadas, pela contagem da Meta.' },
  { campo: 'leadsMeta', texto: 'Leads como a Meta conta (formulário da Meta, cadastro no site pelo pixel ou lead marcado na conversa). Pode ser zero numa campanha que só leva para o WhatsApp.' },
  { campo: 'dias', texto: 'Os dias são os do fuso da conta de anúncios na Meta, não o dia de Belém; dia sem veiculação aparece com zero.' },
];

export const AVISO_META_NAO_E_CRM = 'Estes números são os da Meta (o que o Gerenciador de Anúncios mostra). O CRM conta de outro jeito: contatos que entraram na caixa, agendamentos e vendas. A tela «Marketing» e o funil do anúncio até a venda mostram o lado do CRM.';

/** O motivo (em texto) para quem consome a API, a partir da falha da Meta. */
export const CODIGO_DA_FONTE: Record<'token' | 'limite' | 'pedido' | 'meta' | 'rede', string> = {
  token: 'token_recusado',
  limite: 'limite_da_meta',
  pedido: 'conta_recusada',
  meta: 'meta_indisponivel',
  rede: 'meta_indisponivel',
};
