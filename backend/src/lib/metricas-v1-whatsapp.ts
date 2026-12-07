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
 * A janela de dias que a Meta JÁ ENTREGOU para a unidade (AAAA-MM-DD, UTC): `desde` = o 1º dia com linha; `ate` = o último dia COMPLETO.
 * O sync de 03h UTC do dia S lê até S e deixa o dia S correndo: completo vale até S - 1 (o dia do último sync menos um), com ou sem linha nesses dias
 * (a Meta não manda linha de dia sem envio: domingo sem conversa é zero de verdade, não «incompleto»). Dia fora dessa janela NÃO é zero: não chegou
 * (antes do 1º dia, a unidade ainda não era sincronizada; depois do último, o sync ainda não leu). Sem linha ou sem sync = `null`.
 */
export function janelaConhecida(primeiroDia: Date | null, ultimoSync: Date | null): { desde: string; ate: string } | null {
  if (!primeiroDia || !ultimoSync) return null;
  const desde = primeiroDia.toISOString().slice(0, 10);
  const ate = somarDia(ultimoSync.toISOString().slice(0, 10), -1);
  return ate >= desde ? { desde, ate } : null;
}
const somarDia = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface PontoDaSerie {
  data: string;
  /** `null` = nenhum dia deste balde chegou da Meta (não é zero) */
  volume: number | null;
  custo: Dinheiro | null;
  /** todos os dias do balde (dentro do período) já chegaram */
  completo: boolean;
}

export interface Trecho {
  de: string;
  ate: string;
  volume: number;
  custo: Dinheiro;
}

export interface CustosDaUnidade {
  unidade: string;
  nome: string;
  /** a moeda em que a WABA cobra; `null` = a unidade nunca teve custo sincronizado (nada de «USD» por palpite) */
  moeda: string | null;
  /** o 1º dia que a Meta entregou e o último dia completo; dia fora de `completoDesde`..`completoAte` vai `null`, não zero */
  completoDesde: string | null;
  completoAte: string | null;
  /** o período inteiro está dentro de `completoDesde`..`completoAte`; se não, o total cobre só os dias que chegaram */
  completo: boolean;
  volume: number | null;
  custo: Dinheiro | null;
  custoPorMensagem: Dinheiro | null;
  porCategoria: Array<{ categoria: string; volume: number; custo: Dinheiro }>;
  porTipo: Array<{ tipo: string; volume: number; custo: Dinheiro }>;
  serie: PontoDaSerie[];
  /**
   * `completo: true` = os dois períodos chegaram inteiros e `atual`/`anterior` são os períodos inteiros. Senão compara só o TRECHO que chegou: os dias de
   * mesma posição nos dois períodos em que os dois lados já chegaram (`atual` cortado em `cortadoEm`, `anterior` com o mesmo número de dias). Sem trecho em comum:
   * `atual`/`anterior` = `null` e variações `null`. Divisor zero: variação `null`.
   */
  comparacao: { completo: boolean; cortadoEm: string | null; atual: Trecho | null; anterior: Trecho | null; variacaoVolumePct: number | null; variacaoCustoPct: number | null } | null;
}

/**
 * Custos de UMA unidade. `linhas` pode cobrir o período E o anterior (uma consulta só); cada janela é recortada aqui.
 * Sem moeda (nunca sincronizou) o dinheiro vai `null`: não existe «zero» de uma moeda que ninguém sabe qual é.
 * Dia que não chegou (antes de `conhecida.desde` ou depois de `conhecida.ate`) NÃO entra como zero: o total cobre só os dias que chegaram (ou `null` se nenhum),
 * a série marca o balde `completo: false` (ou valor `null`) e a comparação só usa o trecho que chegou nos dois lados.
 */
export function montarCustosDaUnidade(
  u: { slug: string; nome: string },
  moeda: string | null,
  linhas: readonly LinhaDeCusto[],
  periodo: PeriodoV1,
  granularidade: Granularidade,
  comparar: boolean,
  conhecida: { desde: string; ate: string } | null,
): CustosDaUnidade {
  const base = { unidade: u.slug, nome: u.nome, moeda, completoDesde: conhecida?.desde ?? null, completoAte: conhecida?.ate ?? null };
  if (!moeda || !conhecida) return { ...base, completo: false, volume: null, custo: null, custoPorMensagem: null, porCategoria: [], porTipo: [], serie: [], comparacao: null };
  const dinheiroDe = (n: number) => dinheiro(n, moeda);
  const ordenado = <T extends { custo: Dinheiro }>(l: T[]) => l.sort((a, b) => b.custo.valor - a.custo.valor);
  const chegou = (dia: string) => dia >= conhecida.desde && dia <= conhecida.ate;
  // só o que já chegou: o resto é descartado (nunca vira «0»)
  const porDiaTodos = agrupar(linhas.filter((l) => chegou(l.dia)), (l) => l.dia);
  const atuais = linhas.filter((l) => chegou(l.dia) && dentro(l.dia, periodo));
  const diasDoPeriodo = diasDaJanela(periodo);
  const diasQueChegaram = diasDoPeriodo.filter(chegou);
  const completo = diasQueChegaram.length === diasDoPeriodo.length;
  const total = atuais.reduce(somar, { volume: 0, custo: 0 });
  const temAlgum = diasQueChegaram.length > 0;

  let serie: PontoDaSerie[] = [];
  if (granularidade !== 'total') {
    const baldes = new Map<string, { volume: number; custo: number; chegaram: number; dias: number }>();
    for (const dia of diasDoPeriodo) {
      const k = baldeDoDia(dia, granularidade);
      const b = baldes.get(k) ?? { volume: 0, custo: 0, chegaram: 0, dias: 0 };
      b.dias += 1;
      if (chegou(dia)) {
        const d = porDiaTodos.get(dia);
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
    const diasAnt = diasDaJanela(periodo.anterior);
    const antInteiro = diasAnt.every(chegou);
    const soma = (dias: string[]): Soma => dias.reduce((a, d) => somar(a, porDiaTodos.get(d) ?? { volume: 0, custo: 0 }), { volume: 0, custo: 0 });
    const trecho = (dias: string[]): Trecho | null => {
      if (dias.length === 0) return null;
      const t = soma(dias);
      return { de: dias[0]!, ate: dias[dias.length - 1]!, volume: t.volume, custo: dinheiroDe(t.custo) };
    };
    const inteira = completo && antInteiro;
    let atualDias = diasDoPeriodo;
    let antDias = diasAnt;
    if (!inteira) {
      // só as posições (dia 1, dia 2…) em que os DOIS lados já chegaram
      atualDias = [];
      antDias = [];
      for (let i = 0; i < Math.min(diasDoPeriodo.length, diasAnt.length); i++) {
        if (chegou(diasDoPeriodo[i]!) && chegou(diasAnt[i]!)) {
          atualDias.push(diasDoPeriodo[i]!);
          antDias.push(diasAnt[i]!);
        }
      }
    }
    const atual = trecho(atualDias);
    const anterior = trecho(antDias);
    comparacao = {
      completo: inteira,
      cortadoEm: !inteira && atual ? atual.ate : null,
      atual,
      anterior,
      variacaoVolumePct: atual && anterior ? variacaoPct(atual.volume, anterior.volume) : null,
      variacaoCustoPct: atual && anterior ? variacaoPct(atual.custo.valor, anterior.custo.valor) : null,
    };
  }
  return {
    ...base,
    completo,
    volume: temAlgum ? total.volume : null,
    custo: temAlgum ? dinheiroDe(total.custo) : null,
    custoPorMensagem: temAlgum && total.volume > 0 ? dinheiroDe(total.custo / total.volume) : null,
    porCategoria: temAlgum ? ordenado([...agrupar(atuais, (l) => l.categoria).entries()].map(([categoria, s]) => ({ categoria, volume: s.volume, custo: dinheiroDe(s.custo) }))) : [],
    porTipo: temAlgum ? ordenado([...agrupar(atuais, (l) => l.tipo).entries()].map(([tipo, s]) => ({ tipo, volume: s.volume, custo: dinheiroDe(s.custo) }))) : [],
    serie,
    comparacao,
  };
}

/**
 * O total da conta, uma linha POR MOEDA: BRL e USD nunca viram um número só (sem câmbio na v1). O `volume` (mensagens) é contagem, não dinheiro.
 * Unidade com moeda mas SEM custo no período (nenhum dia chegou) não soma nada e deixa o total `completo: false`; se nenhuma unidade da moeda tem valor,
 * a linha sai com `volume`/`custo` `null` (nunca 0).
 */
export function totaisPorMoeda(unidades: readonly CustosDaUnidade[]): Array<{ moeda: string; unidades: number; volume: number | null; custo: Dinheiro | null; completo: boolean }> {
  const m = new Map<string, { unidades: number; volume: number; custo: number; completo: boolean }>();
  for (const u of unidades) {
    if (!u.moeda) continue;
    const a = m.get(u.moeda) ?? { unidades: 0, volume: 0, custo: 0, completo: true };
    if (!u.custo) {
      m.set(u.moeda, { ...a, completo: false });
      continue;
    }
    m.set(u.moeda, { unidades: a.unidades + 1, volume: a.volume + (u.volume ?? 0), custo: a.custo + u.custo.valor, completo: a.completo && u.completo });
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moeda, a]) => ({
    moeda,
    unidades: a.unidades,
    volume: a.unidades > 0 ? a.volume : null,
    custo: a.unidades > 0 ? dinheiro(a.custo, moeda) : null,
    completo: a.completo,
  }));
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
