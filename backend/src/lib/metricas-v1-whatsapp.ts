/**
 * `/api/v1/whatsapp/custos` e `/modelos`: a CONTA em cima das linhas já sincronizadas (`whatsapp_cost_daily`, `whatsapp_template_daily`).
 * Pura (sem banco nem rede): quem lê as linhas é `controllers/metricas-v1.controller.ts`. Só agregados: nada de telefone, nome ou texto de paciente
 * (a coluna `phone_number` do custo é o id do NÚMERO DA CLÍNICA na Meta e nem é lida).
 */
import { baldeDoDia, dinheiro, taxa, variacaoPct, type Dinheiro, type Granularidade, type PeriodoV1 } from './metricas-v1.js';

export interface LinhaDeCusto {
  /** AAAA-MM-DD (o dia do balde da Meta, em UTC — é como a Meta fecha o dia no `pricing_analytics`) */
  dia: string;
  categoria: string;
  tipo: string;
  volume: number;
  custo: number;
}

type Soma = { volume: number; custo: number };
const somar = (a: Soma, l: { volume: number; custo: number }): Soma => ({ volume: a.volume + l.volume, custo: a.custo + l.custo });
const dentro = (dia: string, j: { de: string; ate: string }) => dia >= j.de && dia <= j.ate;

function agrupar(linhas: readonly LinhaDeCusto[], chave: (l: LinhaDeCusto) => string): Map<string, Soma> {
  const m = new Map<string, Soma>();
  for (const l of linhas) m.set(chave(l), somar(m.get(chave(l)) ?? { volume: 0, custo: 0 }, l));
  return m;
}

export interface CustosDaUnidade {
  unidade: string;
  nome: string;
  /** a moeda em que a WABA cobra; `null` = a unidade nunca teve custo sincronizado (nada de «USD» por palpite) */
  moeda: string | null;
  volume: number | null;
  custo: Dinheiro | null;
  custoPorMensagem: Dinheiro | null;
  porCategoria: Array<{ categoria: string; volume: number; custo: Dinheiro }>;
  porTipo: Array<{ tipo: string; volume: number; custo: Dinheiro }>;
  serie: Array<{ data: string; volume: number; custo: Dinheiro }>;
  comparacao: { periodo: { de: string; ate: string }; volume: number; custo: Dinheiro; variacaoVolumePct: number | null; variacaoCustoPct: number | null } | null;
}

/**
 * Custos de UMA unidade. `linhas` pode cobrir o período E o anterior (uma consulta só); cada janela é recortada aqui.
 * Sem moeda (nunca sincronizou) o dinheiro vai `null`: não existe «zero» de uma moeda que ninguém sabe qual é.
 */
export function montarCustosDaUnidade(
  u: { slug: string; nome: string },
  moeda: string | null,
  linhas: readonly LinhaDeCusto[],
  periodo: PeriodoV1,
  granularidade: Granularidade,
  comparar: boolean,
): CustosDaUnidade {
  const base = { unidade: u.slug, nome: u.nome, moeda };
  if (!moeda) return { ...base, volume: null, custo: null, custoPorMensagem: null, porCategoria: [], porTipo: [], serie: [], comparacao: null };
  const atuais = linhas.filter((l) => dentro(l.dia, periodo));
  const total = atuais.reduce(somar, { volume: 0, custo: 0 });
  const dinheiroDe = (n: number) => dinheiro(n, moeda);
  const ordenado = <T extends { custo: Dinheiro }>(l: T[]) => l.sort((a, b) => b.custo.valor - a.custo.valor);
  const serie =
    granularidade === 'total'
      ? []
      : [...agrupar(atuais, (l) => baldeDoDia(l.dia, granularidade)).entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([data, s]) => ({ data, volume: s.volume, custo: dinheiroDe(s.custo) }));
  let comparacao: CustosDaUnidade['comparacao'] = null;
  if (comparar) {
    const ant = linhas.filter((l) => dentro(l.dia, periodo.anterior)).reduce(somar, { volume: 0, custo: 0 });
    comparacao = {
      periodo: { de: periodo.anterior.de, ate: periodo.anterior.ate },
      volume: ant.volume,
      custo: dinheiroDe(ant.custo),
      variacaoVolumePct: variacaoPct(total.volume, ant.volume),
      variacaoCustoPct: variacaoPct(total.custo, ant.custo),
    };
  }
  return {
    ...base,
    volume: total.volume,
    custo: dinheiroDe(total.custo),
    custoPorMensagem: total.volume > 0 ? dinheiroDe(total.custo / total.volume) : null,
    porCategoria: ordenado([...agrupar(atuais, (l) => l.categoria).entries()].map(([categoria, s]) => ({ categoria, volume: s.volume, custo: dinheiroDe(s.custo) }))),
    porTipo: ordenado([...agrupar(atuais, (l) => l.tipo).entries()].map(([tipo, s]) => ({ tipo, volume: s.volume, custo: dinheiroDe(s.custo) }))),
    serie,
    comparacao,
  };
}

/**
 * O total da conta, uma linha POR MOEDA: BRL e USD nunca viram um número só (sem câmbio na v1). O `volume` (mensagens) é contagem, não dinheiro.
 */
export function totaisPorMoeda(unidades: readonly CustosDaUnidade[]): Array<{ moeda: string; unidades: number; volume: number; custo: Dinheiro }> {
  const m = new Map<string, { unidades: number; volume: number; custo: number }>();
  for (const u of unidades) {
    if (!u.moeda || !u.custo) continue;
    const a = m.get(u.moeda) ?? { unidades: 0, volume: 0, custo: 0 };
    m.set(u.moeda, { unidades: a.unidades + 1, volume: a.volume + (u.volume ?? 0), custo: a.custo + u.custo.valor });
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moeda, a]) => ({ moeda, unidades: a.unidades, volume: a.volume, custo: dinheiro(a.custo, moeda) }));
}

// ── modelos ──────────────────────────────────────────────────────────────────────────────────────

export interface LinhaDeModelo {
  nome: string | null;
  idioma: string;
  enviadas: number;
  entregues: number;
  lidas: number;
  cliques: number;
}

type Contagem = Omit<LinhaDeModelo, 'nome' | 'idioma'>;
const zero = (): Contagem => ({ enviadas: 0, entregues: 0, lidas: 0, cliques: 0 });
const taxas = (c: Contagem) => ({ taxaEntrega: taxa(c.entregues, c.enviadas), taxaLeitura: taxa(c.lidas, c.entregues), taxaClique: taxa(c.cliques, c.entregues) });

export interface ModeloAgregado extends Contagem {
  nome: string;
  idioma: string;
  taxaEntrega: number | null;
  taxaLeitura: number | null;
  taxaClique: number | null;
}

/** Soma por (nome, idioma) — o id do modelo na Meta não sai. Modelo sem nome conhecido vira «(sem nome)». */
export function agregarModelos(linhas: readonly LinhaDeModelo[]): { modelos: ModeloAgregado[]; totais: Contagem & ReturnType<typeof taxas> } {
  const m = new Map<string, { nome: string; idioma: string } & Contagem>();
  const tot = zero();
  for (const l of linhas) {
    const nome = l.nome || '(sem nome)';
    const k = `${nome}|${l.idioma}`;
    const a = m.get(k) ?? { nome, idioma: l.idioma, ...zero() };
    for (const f of ['enviadas', 'entregues', 'lidas', 'cliques'] as const) {
      a[f] += l[f];
      tot[f] += l[f];
    }
    m.set(k, a);
  }
  const modelos = [...m.values()].map((a) => ({ ...a, ...taxas(a) })).sort((a, b) => b.enviadas - a.enviadas || a.nome.localeCompare(b.nome));
  return { modelos, totais: { ...tot, ...taxas(tot) } };
}

/** O total da conta (soma dos contadores das unidades, depois as taxas); `null` se nenhuma unidade tem número. */
export function somarTotais(totais: ReadonlyArray<Contagem>): (Contagem & ReturnType<typeof taxas>) | null {
  if (totais.length === 0) return null;
  const t = zero();
  for (const x of totais) for (const f of ['enviadas', 'entregues', 'lidas', 'cliques'] as const) t[f] += x[f];
  return { ...t, ...taxas(t) };
}
