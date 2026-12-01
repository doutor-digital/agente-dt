/**
 * `/api/v1/whatsapp/custos` e `/modelos`: a CONTA em cima das linhas já sincronizadas (`whatsapp_cost_daily`, `whatsapp_template_daily`).
 * Pura (sem banco nem rede): quem lê as linhas é `controllers/metricas-v1.controller.ts`. Só agregados: nada de telefone, nome ou texto de paciente
 * (a coluna `phone_number` do custo é o id do NÚMERO DA CLÍNICA na Meta e nem é lida).
 */
import { baldeDoDia, diasDaJanela, dinheiro, taxa, variacaoPct, type Dinheiro, type Granularidade, type PeriodoV1 } from './metricas-v1.js';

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

/**
 * O último dia COMPLETO que a Meta já entregou para a unidade (AAAA-MM-DD, UTC), a partir do dia mais recente com linha e de quando foi o último sync.
 * Se o último sync aconteceu no próprio dia (UTC) do dado mais recente, esse dia ainda estava correndo e está incompleto: vale o dia anterior.
 * Sem nenhuma linha = `null`. Dias DEPOIS dele não são «zero»: não chegaram.
 */
export function completoAteDaUnidade(ultimoDia: Date | null, ultimoSync: Date | null): string | null {
  if (!ultimoDia) return null;
  const dia = ultimoDia.toISOString().slice(0, 10);
  const fimDoDia = Date.parse(`${somarDia(dia, 1)}T00:00:00Z`);
  return ultimoSync && ultimoSync.getTime() >= fimDoDia ? dia : somarDia(dia, -1);
}
const somarDia = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface PontoDaSerie {
  data: string;
  /** `null` = nenhum dia deste balde chegou da Meta ainda (não é zero) */
  volume: number | null;
  custo: Dinheiro | null;
  /** todos os dias do balde (dentro do período) já chegaram */
  completo: boolean;
}

export interface CustosDaUnidade {
  unidade: string;
  nome: string;
  /** a moeda em que a WABA cobra; `null` = a unidade nunca teve custo sincronizado (nada de «USD» por palpite) */
  moeda: string | null;
  /** o último dia completo que a Meta entregou; dias depois dele vão `null`, não zero */
  completoAte: string | null;
  /** o período inteiro já chegou (`ate` <= `completoAte`); se não, o total cobre só até `completoAte` e as variações vão `null` */
  completo: boolean;
  volume: number | null;
  custo: Dinheiro | null;
  custoPorMensagem: Dinheiro | null;
  porCategoria: Array<{ categoria: string; volume: number; custo: Dinheiro }>;
  porTipo: Array<{ tipo: string; volume: number; custo: Dinheiro }>;
  serie: PontoDaSerie[];
  comparacao: { periodo: { de: string; ate: string }; completo: boolean; volume: number | null; custo: Dinheiro | null; variacaoVolumePct: number | null; variacaoCustoPct: number | null } | null;
}

/**
 * Custos de UMA unidade. `linhas` pode cobrir o período E o anterior (uma consulta só); cada janela é recortada aqui.
 * Sem moeda (nunca sincronizou) o dinheiro vai `null`: não existe «zero» de uma moeda que ninguém sabe qual é.
 * Dia depois de `completoAte` (ainda não sincronizado) NÃO entra como zero: o total cobre só os dias que chegaram (ou `null` se nenhum chegou), a série
 * marca o balde `completo: false` (ou valor `null`) e a variação contra o período anterior vai `null` enquanto o período passar de `completoAte`.
 */
export function montarCustosDaUnidade(
  u: { slug: string; nome: string },
  moeda: string | null,
  linhas: readonly LinhaDeCusto[],
  periodo: PeriodoV1,
  granularidade: Granularidade,
  comparar: boolean,
  completoAte: string | null,
): CustosDaUnidade {
  const base = { unidade: u.slug, nome: u.nome, moeda, completoAte };
  if (!moeda || !completoAte) return { ...base, completo: false, volume: null, custo: null, custoPorMensagem: null, porCategoria: [], porTipo: [], serie: [], comparacao: null };
  const dinheiroDe = (n: number) => dinheiro(n, moeda);
  const ordenado = <T extends { custo: Dinheiro }>(l: T[]) => l.sort((a, b) => b.custo.valor - a.custo.valor);
  // só o que já chegou: o que está depois de `completoAte` é descartado (nunca vira «0»)
  const conhecidas = linhas.filter((l) => l.dia <= completoAte);
  const atuais = conhecidas.filter((l) => dentro(l.dia, periodo));
  const chegou = periodo.de <= completoAte; // pelo menos o 1º dia do período chegou
  const completo = periodo.ate <= completoAte;
  const total = atuais.reduce(somar, { volume: 0, custo: 0 });
  const porDia = agrupar(atuais, (l) => l.dia);

  let serie: PontoDaSerie[] = [];
  if (granularidade !== 'total') {
    const baldes = new Map<string, { volume: number; custo: number; chegaram: number; dias: number }>();
    for (const dia of diasDaJanela(periodo)) {
      const k = baldeDoDia(dia, granularidade);
      const b = baldes.get(k) ?? { volume: 0, custo: 0, chegaram: 0, dias: 0 };
      b.dias += 1;
      if (dia <= completoAte) {
        const d = porDia.get(dia);
        b.chegaram += 1;
        b.volume += d?.volume ?? 0;
        b.custo += d?.custo ?? 0;
      }
      baldes.set(k, b);
    }
    serie = [...baldes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([data, b]) => ({
      data,
      volume: b.chegaram > 0 ? b.volume : null,
      custo: b.chegaram > 0 ? dinheiroDe(b.custo) : null,
      completo: b.chegaram === b.dias,
    }));
  }

  let comparacao: CustosDaUnidade['comparacao'] = null;
  if (comparar) {
    const ant = conhecidas.filter((l) => dentro(l.dia, periodo.anterior)).reduce(somar, { volume: 0, custo: 0 });
    const antChegou = periodo.anterior.de <= completoAte;
    const antCompleto = periodo.anterior.ate <= completoAte;
    // variação só entre dois períodos que chegaram inteiros: senão a «queda» seria só o dado que falta
    const comparavel = completo && antCompleto;
    comparacao = {
      periodo: { de: periodo.anterior.de, ate: periodo.anterior.ate },
      completo: antCompleto,
      volume: antChegou ? ant.volume : null,
      custo: antChegou ? dinheiroDe(ant.custo) : null,
      variacaoVolumePct: comparavel ? variacaoPct(total.volume, ant.volume) : null,
      variacaoCustoPct: comparavel ? variacaoPct(total.custo, ant.custo) : null,
    };
  }
  return {
    ...base,
    completo,
    volume: chegou ? total.volume : null,
    custo: chegou ? dinheiroDe(total.custo) : null,
    custoPorMensagem: chegou && total.volume > 0 ? dinheiroDe(total.custo / total.volume) : null,
    porCategoria: chegou ? ordenado([...agrupar(atuais, (l) => l.categoria).entries()].map(([categoria, s]) => ({ categoria, volume: s.volume, custo: dinheiroDe(s.custo) }))) : [],
    porTipo: chegou ? ordenado([...agrupar(atuais, (l) => l.tipo).entries()].map(([tipo, s]) => ({ tipo, volume: s.volume, custo: dinheiroDe(s.custo) }))) : [],
    serie,
    comparacao,
  };
}

/**
 * O total da conta, uma linha POR MOEDA: BRL e USD nunca viram um número só (sem câmbio na v1). O `volume` (mensagens) é contagem, não dinheiro.
 */
export function totaisPorMoeda(unidades: readonly CustosDaUnidade[]): Array<{ moeda: string; unidades: number; volume: number; custo: Dinheiro; completo: boolean }> {
  const m = new Map<string, { unidades: number; volume: number; custo: number; completo: boolean }>();
  for (const u of unidades) {
    if (!u.moeda || !u.custo) continue;
    const a = m.get(u.moeda) ?? { unidades: 0, volume: 0, custo: 0, completo: true };
    m.set(u.moeda, { unidades: a.unidades + 1, volume: a.volume + (u.volume ?? 0), custo: a.custo + u.custo.valor, completo: a.completo && u.completo });
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moeda, a]) => ({ moeda, unidades: a.unidades, volume: a.volume, custo: dinheiro(a.custo, moeda), completo: a.completo }));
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
