/**
 * `/api/v1/funil` (P5 do desenho «API Doutor Digital de Métricas da Meta») — o funil do dinheiro: investimento (Meta) → contato → agendamento → comparecimento → venda.
 * As CONTAS puras (sem rede nem banco). Os números do CRM saem das MESMAS funções da tela «Gestor» (`montarGestor`, `linhasPorCampanha`, `leadDaConversa`, `indicadores`
 * de `chatwoot-gestor.ts`): a API e a tela nunca divergem. Aqui só se acrescenta o que a tela não mostra (comparecimento, taxas entre etapas, custo por etapa).
 *
 * Definições (também escritas na tela):
 *  - Contato (lead): conversa NOVA no Chatwoot, criada no período, numa caixa de unidade, com a campanha pelo `referral` do anúncio ou pelo `campanha_codigo`. As «conversas iniciadas»
 *    da Meta ficam AO LADO (`meta`), nunca chamadas de lead: a Meta conta quem tocou no anúncio, o CRM conta quem entrou na caixa.
 *  - Agendamento: etapa «Agendado», «Confirmado», «Compareceu», «Pós-consulta» ou «Fechou» (ou data de consulta) — a mesma conta do Gestor. Comparecimento: agendou e a etapa
 *    de HOJE é «Compareceu», «Pós-consulta» ou «Fechou» (ou fechou o tratamento); quem compareceu e depois foi movido para outra etapa (ex.: «Perdido») NÃO conta, porque o CRM
 *    guarda só a etapa atual. Venda: fechou o tratamento (etapa «Fechou» ou `fechou_tratamento`).
 *  - Só coorte: dos contatos que CHEGARAM no período, quantos já chegaram em cada etapa HOJE. O modo «evento» (quantas conversas ENTRARAM em cada etapa no período) fica para quando
 *    existir um histórico só de acréscimo das mudanças de etapa: a memória da régua guarda só o ÚLTIMO estado de cada conversa e não serve para contar entradas.
 *  - Onde o dado não existe o campo vai `null` (nunca zero inventado) e o motivo está em `fontes`. O Asaas fica de fora (não tem atribuição a anúncio).
 */
import { agendouDe, chaveDaCampanhaDoLead, fechouDe, leadDaConversa, type Indicadores, type JanelaDoPeriodo, type LinhaAnuncio, type LinhaCampanha, type Periodo, type Referral } from './chatwoot-gestor.js';
import { somar } from './chatwoot-hoje.js';
import { dinheiro, taxa, type Dinheiro, type PeriodoV1 } from './metricas-v1.js';

export type Modo = 'coorte';
export const AGRUPAMENTOS = ['total', 'campanha'] as const;
export type Agrupamento = (typeof AGRUPAMENTOS)[number];

export type ErroDeParametro = { erro: { campo: string; motivo: string } };

/** Só existe `coorte`. `evento` volta quando houver um histórico só de acréscimo das mudanças de etapa (hoje o CRM guarda só a etapa atual de cada conversa). */
export function resolverModo(v: unknown): Modo | ErroDeParametro {
  if (v === undefined || v === 'coorte') return 'coorte';
  return { erro: { campo: 'modo', motivo: v === 'evento' ? 'o modo evento ainda não existe: falta um histórico das mudanças de etapa (hoje o CRM guarda só a etapa atual). Use coorte' : 'use coorte' } };
}
export function resolverAgrupamento(v: unknown): Agrupamento | ErroDeParametro {
  if (v === undefined) return 'total';
  return typeof v === 'string' && (AGRUPAMENTOS as readonly string[]).includes(v) ? (v as Agrupamento) : { erro: { campo: 'por', motivo: `use ${AGRUPAMENTOS.join(' ou ')}` } };
}

/**
 * O período da API (`resolverPeriodoV1`) no formato que a tela «Gestor» usa (`Periodo`): o mesmo dia de Belém, de 0h até o fim do último dia (ou até agora, se o último dia é hoje).
 * `hoje`↔Fim do dia, `7d`↔Semana, `15d`↔Quinzena e `mes`↔Mês dão exatamente a MESMA janela das telas.
 */
export function periodoParaOGestor(p: Pick<PeriodoV1, 'de' | 'ate' | 'anterior' | 'chave'>, agora: number): Periodo {
  const inicio = (dia: string) => Date.parse(`${dia}T03:00:00Z`);
  const fim = (dia: string) => Math.min(agora, Date.parse(`${somar(dia, 1)}T03:00:00Z`) - 1);
  const janela = (de: string, ate: string): JanelaDoPeriodo => ({ inicioMs: inicio(de), fimMs: fim(ate), de, ate });
  return { ...janela(p.de, p.ate), chave: 'semana', rotulo: p.chave, descricao: `${p.de} a ${p.ate}`, anterior: janela(p.anterior.de, p.anterior.ate), rotuloAnterior: 'período anterior' };
}

/** O faturado vem da franquia e do valor fechado nas conversas: é SEMPRE em real, qualquer que seja a moeda da conta de anúncios da Meta (que pode ser dólar). */
export const MOEDA_DO_FATURADO = 'BRL';

/** As etapas que provam que o paciente foi à consulta (a régua move a etapa pelo status da agenda da franquia). */
const ETAPAS_DE_COMPARECIMENTO = new Set<string>(['Compareceu', 'Pós-consulta', 'Fechou']);
/** `true` se a conversa está AGORA no comparecimento: agendou e a etapa de hoje é Compareceu / Pós-consulta / Fechou (ou fechou o tratamento). Só a etapa atual: não há histórico. */
export function compareceuDe(c: any): boolean {
  if (!agendouDe(c)) return false;
  const etapa = String(c?.custom_attributes?.etapa ?? '').trim();
  return ETAPAS_DE_COMPARECIMENTO.has(etapa) || fechouDe(c);
}

/**
 * Quantos dos contatos do período compareceram, no total e POR LINHA da tela «Gestor» (a mesma atribuição de campanha: `chaveDaCampanhaDoLead`, a que `linhasPorCampanha` usa).
 * `gastos` tem de ser o MESMO que foi dado a `montarGestor` (nulo quando a Meta não está lida): a chave da linha depende dele.
 */
export function compareceramDoPeriodo(conversasDaJanela: readonly any[], referrals: ReadonlyMap<number, Referral | null>, gastos: readonly LinhaAnuncio[] | null): { total: number; porLinha: Map<string, number> } {
  const porAnuncio = new Map((gastos ?? []).map((g) => [g.anuncioId, g] as const));
  const porLinha = new Map<string, number>();
  let total = 0;
  for (const c of conversasDaJanela) {
    if (!compareceuDe(c)) continue;
    total++;
    const k = chaveDaCampanhaDoLead(leadDaConversa(c, referrals.get(Number(c.id)) ?? null), porAnuncio) ?? 'sem';
    porLinha.set(k, (porLinha.get(k) ?? 0) + 1);
  }
  return { total, porLinha };
}

// ── o funil em si ────────────────────────────────────────────────────────────────────────────────

export type NomeDaEtapa = 'investimento' | 'contato' | 'agendamento' | 'comparecimento' | 'venda';
export interface EtapaDoFunil {
  etapa: NomeDaEtapa;
  rotulo: string;
  /** só no investimento (dinheiro); nas outras `quantidade` */
  valor: Dinheiro | null;
  quantidade: number | null;
  /** quantos % da etapa ANTERIOR chegaram aqui (contato = 100; investimento não tem) */
  taxaDaAnterior: number | null;
  /** quantos % dos contatos chegaram aqui */
  taxaDosContatos: number | null;
  /** o que custou cada um nesta etapa (investido ÷ quantidade); `null` sem investimento ou sem ninguém na etapa */
  custoPorUnidade: Dinheiro | null;
}

const ROTULO: Record<NomeDaEtapa, string> = {
  investimento: 'Investido nos anúncios (Meta)',
  contato: 'Contatos (conversas novas no CRM)',
  agendamento: 'Agendamentos',
  comparecimento: 'Comparecimentos',
  venda: 'Vendas (tratamento fechado)',
};

/** As cinco etapas com as taxas entre elas. `investido` null = a Meta não está lida (o custo por etapa vai null, as contagens do CRM seguem). */
export function montarEtapas(o: { investido: number | null; moeda: string | null; contatos: number; agendamentos: number; comparecimentos: number | null; vendas: number }): EtapaDoFunil[] {
  const inv = o.investido !== null && o.moeda ? o.investido : null;
  // sem gasto (investido 0) não há custo por etapa: o mesmo critério do Gestor (indicadores com base zero = null)
  const custo = (n: number | null): Dinheiro | null => (inv !== null && inv > 0 && o.moeda && n !== null && n > 0 ? dinheiro(inv / n, o.moeda) : null);
  const etapa = (nome: Exclude<NomeDaEtapa, 'investimento'>, n: number | null, anterior: number | null): EtapaDoFunil => ({
    etapa: nome, rotulo: ROTULO[nome], valor: null, quantidade: n,
    taxaDaAnterior: n === null || anterior === null ? null : taxa(n, anterior),
    taxaDosContatos: n === null ? null : taxa(n, o.contatos),
    custoPorUnidade: custo(n),
  });
  return [
    { etapa: 'investimento', rotulo: ROTULO.investimento, valor: inv !== null && o.moeda ? dinheiro(inv, o.moeda) : null, quantidade: null, taxaDaAnterior: null, taxaDosContatos: null, custoPorUnidade: null },
    { ...etapa('contato', o.contatos, null), taxaDaAnterior: null, taxaDosContatos: o.contatos > 0 ? 100 : null },
    etapa('agendamento', o.agendamentos, o.contatos),
    etapa('comparecimento', o.comparecimentos, o.agendamentos),
    // a venda é medida contra o comparecimento; sem o comparecimento (modo sem esse dado) cai para o agendamento
    etapa('venda', o.vendas, o.comparecimentos ?? o.agendamentos),
  ];
}

export interface LinhaDoFunil {
  chave: string;
  nome: string;
  codigo: string | null;
  investido: Dinheiro | null;
  etapas: EtapaDoFunil[];
  /** o que a Meta conta para esta campanha (ao lado, sem chamar de lead); `null` = não há como ligar a linha a uma campanha da Meta */
  meta: { conversasIniciadas: number; leadsMeta: number } | null;
  faturado: Dinheiro | null;
}

/** A tabela «por campanha»: as linhas da tela «Gestor» (mesmas contas) com comparecimento e custo por etapa. */
export function linhasDoFunil(linhas: readonly LinhaCampanha[], semCampanha: LinhaCampanha, o: { compareceramPorLinha: ReadonlyMap<string, number>; meta: ReturnType<typeof agregarMeta> | null; moeda: string | null }): LinhaDoFunil[] {
  const una = (l: LinhaCampanha): LinhaDoFunil => {
    const inv = l.investido !== null && o.moeda ? l.investido : null;
    const campanhaId = l.chave.startsWith('camp:') ? l.chave.slice(5) : null;
    const m = campanhaId ? o.meta?.porCampanha.get(campanhaId) ?? null : null;
    return {
      chave: l.chave,
      nome: l.titulo,
      codigo: l.codigo,
      investido: inv !== null && o.moeda ? dinheiro(inv, o.moeda) : null,
      etapas: montarEtapas({ investido: inv, moeda: o.moeda, contatos: l.leads, agendamentos: l.agendou, comparecimentos: o.compareceramPorLinha.get(l.chave) ?? 0, vendas: l.fechou }),
      meta: m ? { conversasIniciadas: m.conversas, leadsMeta: m.leads } : null,
      faturado: dinheiro(l.faturado, MOEDA_DO_FATURADO),
    };
  };
  const lista = linhas.map(una);
  // a linha «sem campanha gravada» vem junto (é onde está o contato que o CRM não sabe de qual anúncio veio)
  if (semCampanha.leads > 0) lista.push(una(semCampanha));
  return lista;
}

/** Os agregados do bloco «Meta» ao lado do funil, por campanha da Meta (id) — para ligar à linha `camp:<id>`. */
export function agregarMeta(linhas: readonly LinhaAnuncio[]): { conversas: number; leads: number; cliques: number; impressoes: number; porCampanha: ReadonlyMap<string, { conversas: number; leads: number }> } {
  const por = new Map<string, { conversas: number; leads: number }>();
  let conversas = 0;
  let leads = 0;
  let cliques = 0;
  let impressoes = 0;
  for (const l of linhas) {
    conversas += l.conversas ?? 0;
    leads += l.leadsMeta ?? 0;
    cliques += l.cliques ?? 0;
    impressoes += l.impressoes ?? 0;
    const x = por.get(l.campanhaId) ?? { conversas: 0, leads: 0 };
    x.conversas += l.conversas ?? 0;
    x.leads += l.leadsMeta ?? 0;
    por.set(l.campanhaId, x);
  }
  return { conversas, leads, cliques, impressoes, porCampanha: por };
}

export interface IndicadoresDoFunil {
  /** faturado ÷ investido (vezes) */
  retorno: number | null;
  custoPorConsulta: Dinheiro | null;
}
export function indicadoresDoFunil(i: Indicadores, moeda: string | null): IndicadoresDoFunil {
  // o retorno divide o faturado (real) pelo investido (moeda da Meta): só faz sentido quando a conta de anúncios também é em real
  return { retorno: moeda === MOEDA_DO_FATURADO ? i.retorno : null, custoPorConsulta: i.custoPorConsulta !== null && moeda ? dinheiro(i.custoPorConsulta, moeda) : null };
}

export const DEFINICOES_DO_FUNIL: ReadonlyArray<{ campo: string; texto: string }> = [
  { campo: 'investimento', texto: 'O que a Meta cobrou da conta de anúncios no período (o mesmo «Investido» da tela Gestor).' },
  { campo: 'contato', texto: 'Conversas NOVAS no CRM, criadas no período, numa caixa de unidade, com a campanha pelo anúncio (referral) ou pelo código da campanha. É o lead do CRM — não é a «conversa iniciada» da Meta.' },
  { campo: 'conversasIniciadas', texto: 'Quem tocou no anúncio e abriu o WhatsApp, pela contagem da Meta. Fica AO LADO do funil: pode ser maior que os contatos do CRM (o anúncio pode levar a um número que não está numa caixa do CRM).' },
  { campo: 'agendamento', texto: 'Contatos que já têm consulta marcada: etapa «Agendado», «Confirmado», «Compareceu», «Pós-consulta» ou «Fechou», ou data de consulta (a mesma conta da tela Gestor).' },
  { campo: 'comparecimento', texto: 'Dos agendados, os que estão HOJE numa etapa de comparecimento — «Compareceu», «Pós-consulta» ou «Fechou» (a régua move a etapa pelo status da agenda da franquia) — ou que já fecharam o tratamento. É a etapa de hoje: quem compareceu e depois foi movido para outra etapa (por exemplo «Perdido») não conta, porque o CRM guarda só a etapa atual.' },
  { campo: 'venda', texto: 'Contatos que fecharam o tratamento. O valor faturado vem da franquia (tratamentos criados no período) ou, sem franquia, do valor fechado nas conversas.' },
  { campo: 'coorte', texto: 'Dos contatos que chegaram no período, quantos já chegaram em cada etapa HOJE. Um contato de ontem que agenda amanhã entra no agendamento de ontem. (O modo «o que aconteceu no período» ainda não existe: falta o histórico das mudanças de etapa.)' },
  { campo: 'custoPorUnidade', texto: 'Investido ÷ quantidade da etapa: custo por contato, por agendamento, por comparecimento e, na venda, o custo por venda (o CAC — um só, o da etapa «venda»).' },
];

export const AVISO_FUNIL_META_NAO_E_CRM = 'O funil junta duas fontes que contam de jeito diferente: o investimento e as conversas iniciadas são da Meta; contatos, agendamentos, comparecimentos e vendas são do CRM e da franquia.';
