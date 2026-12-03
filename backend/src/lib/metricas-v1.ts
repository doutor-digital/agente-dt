/**
 * API de métricas da Meta (`/api/v1`, só GET) — o que é PURO: período, dinheiro, envelope da resposta e o estado de cada fonte.
 * Desenho: «API Doutor Digital de Métricas da Meta» (contrato §2). Sem rede e sem banco aqui.
 *
 * Regras que valem para toda resposta:
 *  - Dinheiro SEMPRE `{ valor, moeda }` com a moeda da fonte (a da WABA). Moedas diferentes nunca se somam: quem agrega devolve `totaisPorMoeda`.
 *  - Taxa = contadores somados primeiro, divisão depois; divisor zero = `null` (nunca 0, nunca NaN).
 *  - Fonte que falta: o campo vai `null` e o motivo aparece em `fontes`. Nada é inventado.
 *  - Só números agregados (LGPD): nenhum telefone, nome ou texto de paciente sai daqui.
 */
import { diaEmBelem, somar } from './chatwoot-hoje.js';

/** O fuso dos DIAS que a API devolve: os baldes diários da Meta (custo, modelos) são em UTC, não em Belém. Períodos nomeados (`hoje`, `7d`…) contam o dia de Belém. */
export const FUSO = 'UTC';
export const PERIODOS = ['hoje', '7d', '15d', 'mes', 'mes_anterior'] as const;
export const GRANULARIDADES = ['total', 'dia', 'semana', 'mes'] as const;
export type Granularidade = (typeof GRANULARIDADES)[number];
/** O teto de dias das consultas (as fontes ao vivo da Meta não aguentam mais que isso por pedido). */
export const MAX_DIAS = 93;

export interface Janela {
  de: string;
  ate: string;
}
export interface PeriodoV1 extends Janela {
  /** a janela de comparação (`comparar=anterior`): o mês anterior (inteiro para `mes_anterior`) para `mes`/`mes_anterior`, senão a de mesmo tamanho logo antes */
  anterior: Janela;
  dias: number;
  chave: (typeof PERIODOS)[number] | 'personalizado';
}

const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
const diaValido = (s: string): boolean => {
  if (!DIA_RE.test(s)) return false;
  const [a, m, d] = s.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const diasEntre = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000) + 1;

/** Um parâmetro de query: só texto simples (repetido, objeto e vazio são recusados). */
export function paramTexto(v: unknown): string | undefined | null {
  if (v === undefined) return undefined;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export type ErroDeParametro = { erro: { campo: string; motivo: string } };

/**
 * A janela de comparação (`comparar=anterior`). `mes_anterior` compara com o mês de calendário anterior a ele, INTEIRO (nov×out inteiro, mar: fev×jan inteiro);
 * `mes` (do dia 1 até hoje) compara com o mesmo trecho do mês passado, sem passar do fim dele; os demais, a janela de mesmo tamanho logo antes.
 */
function janelaAnterior(j: Janela, dias: number, chave: PeriodoV1['chave']): Janela {
  if (chave !== 'mes' && chave !== 'mes_anterior') return { de: somar(j.de, -dias), ate: somar(j.de, -1) };
  const fimDoMesAnterior = somar(j.de, -1);
  const de = `${fimDoMesAnterior.slice(0, 8)}01`;
  if (chave === 'mes_anterior') return { de, ate: fimDoMesAnterior };
  const ate = somar(de, dias - 1);
  return { de, ate: ate < fimDoMesAnterior ? ate : fimDoMesAnterior };
}

/** `periodo` (nome: hoje, 7d… contam o dia de Belém) ou `de`/`ate` (AAAA-MM-DD, os dias da Meta, UTC). Padrão: `7d`. */
export function resolverPeriodoV1(q: { periodo?: unknown; de?: unknown; ate?: unknown }, agora: number): PeriodoV1 | ErroDeParametro {
  const periodo = paramTexto(q.periodo);
  const de = paramTexto(q.de);
  const ate = paramTexto(q.ate);
  if (periodo === null) return { erro: { campo: 'periodo', motivo: `use ${PERIODOS.join(', ')}` } };
  if (de === null || ate === null) return { erro: { campo: de === null ? 'de' : 'ate', motivo: 'use AAAA-MM-DD' } };
  const hoje = diaEmBelem(agora);
  let janela: Janela;
  let chave: PeriodoV1['chave'];
  if (de !== undefined || ate !== undefined) {
    if (periodo !== undefined) return { erro: { campo: 'periodo', motivo: 'use periodo OU de/ate, não os dois' } };
    if (de === undefined || ate === undefined) return { erro: { campo: de === undefined ? 'de' : 'ate', motivo: 'informe de e ate juntos' } };
    if (!diaValido(de) || !diaValido(ate)) return { erro: { campo: diaValido(de) ? 'ate' : 'de', motivo: 'use AAAA-MM-DD' } };
    if (de > ate) return { erro: { campo: 'de', motivo: 'de é depois de ate' } };
    janela = { de, ate };
    chave = 'personalizado';
  } else {
    chave = ((PERIODOS as readonly string[]).includes(periodo ?? '7d') ? (periodo ?? '7d') : null) as PeriodoV1['chave'];
    if (!chave) return { erro: { campo: 'periodo', motivo: `use ${PERIODOS.join(', ')}` } };
    const primeiroDoMes = `${hoje.slice(0, 8)}01`;
    if (chave === 'hoje') janela = { de: hoje, ate: hoje };
    else if (chave === '15d') janela = { de: somar(hoje, -14), ate: hoje };
    else if (chave === 'mes') janela = { de: primeiroDoMes, ate: hoje };
    else if (chave === 'mes_anterior') {
      const fim = somar(primeiroDoMes, -1);
      janela = { de: `${fim.slice(0, 8)}01`, ate: fim };
    } else janela = { de: somar(hoje, -6), ate: hoje };
  }
  const dias = diasEntre(janela.de, janela.ate);
  if (dias > MAX_DIAS) return { erro: { campo: chave === 'personalizado' ? 'de' : 'periodo', motivo: `de/ate no máximo ${MAX_DIAS} dias por pedido` } };
  return { ...janela, dias, chave, anterior: janelaAnterior(janela, dias, chave) };
}

/** Todos os dias (AAAA-MM-DD) da janela, em ordem. */
export function diasDaJanela(j: Janela): string[] {
  const l: string[] = [];
  for (let d = j.de; d <= j.ate; d = somar(d, 1)) l.push(d);
  return l;
}

export function resolverGranularidade(v: unknown): Granularidade | ErroDeParametro {
  const g = paramTexto(v);
  if (g === undefined) return 'total';
  if (g === null || !(GRANULARIDADES as readonly string[]).includes(g)) return { erro: { campo: 'granularidade', motivo: `use ${GRANULARIDADES.join(', ')}` } };
  return g as Granularidade;
}

export function resolverComparar(v: unknown): boolean | ErroDeParametro {
  const c = paramTexto(v);
  if (c === undefined) return false;
  if (c !== 'anterior') return { erro: { campo: 'comparar', motivo: 'use anterior' } };
  return true;
}

export const ehErro = (x: unknown): x is ErroDeParametro => typeof x === 'object' && x !== null && 'erro' in x;

/** O dia (AAAA-MM-DD) → o balde da série: o próprio dia, a segunda-feira da semana, ou AAAA-MM. */
export function baldeDoDia(dia: string, g: Exclude<Granularidade, 'total'>): string {
  if (g === 'dia') return dia;
  if (g === 'mes') return dia.slice(0, 7);
  const dow = new Date(`${dia}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return somar(dia, -((dow + 6) % 7));
}

// ── dinheiro e taxa ──────────────────────────────────────────────────────────────────────────────

export interface Dinheiro {
  valor: number;
  moeda: string;
}
const arred4 = (n: number): number => Math.round(n * 10_000) / 10_000;
export const dinheiro = (valor: number, moeda: string): Dinheiro => ({ valor: arred4(valor), moeda });
/** `a / b` em porcentagem (2 casas), ou `null` se o divisor é zero. */
export const taxa = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 10_000) / 100 : null);
/** Variação percentual de `agora` sobre `antes`; `null` se não há base. */
export const variacaoPct = (agora: number, antes: number): number | null => (antes > 0 ? Math.round(((agora - antes) / antes) * 10_000) / 100 : null);

// ── fontes ───────────────────────────────────────────────────────────────────────────────────────

export type EstadoDaFonte = 'ok' | 'parcial' | 'conectar' | 'erro';
export interface Fonte {
  fonte: string;
  estado: EstadoDaFonte;
  /** `registrado_pelo_crm` = os números são os envios que o CRM registrou (o caso dos modelos de WhatsApp de conta do aplicativo, para os quais a Meta não fornece número) */
  modo: 'ao_vivo' | 'sincronizado' | 'registrado_pelo_crm';
  atualizadoEm: string | null;
  motivo: string | null;
  /**
   * O porquê em CÓDIGO FIXO (quem consome decide por ele, não pelo texto livre de `motivo`): `falta_credencial`, `parada` (sem dado novo há mais de 48 h),
   * `nunca_sincronizou`, `modelos_sem_dado` (a tabela de modelos está vazia: insights desligados na Meta OU nenhum envio — a API NÃO sabe qual; quem sabe é
   * `/v1/whatsapp/modelos`, que consulta a Meta), `insights_desligados` (confirmado pela Meta), `modelos_conta_app_business` (a WABA é de conta do aplicativo WhatsApp
   * Business: a Meta nunca fornece número de modelo e a API mostra os envios registrados pelo CRM), `waba_compartilhada` (a WABA é dividida com outra clínica: o custo
   * e os modelos aparecem só na titular, para não somar duas vezes), `meta_indisponivel`, `sem_endpoint` (configurada, mas a API ainda não lê), `configurada` (anúncios: token e conta existem, mas a leitura é ao vivo e ninguém falou com a Meta aqui).
   * `null`/ausente = ok.
   */
  codigo?: string | null;
}

/** Fonte da qual a API ainda NÃO tem endpoint (anúncios e Instagram entram nas fases seguintes): diz se a credencial existe, não se há dado. */
export interface FonteDeUnidade extends Fonte {
  /** `true` = já existe endpoint em `/api/v1` que lê esta fonte */
  naApi: boolean;
  /** só nas fontes de dinheiro: a moeda em que a fonte cobra */
  moeda?: string | null;
}

/** Sem dado novo da Meta por mais de 48 h = a fonte sincronizada está parada (o sync roda 1× por dia). */
export const FONTE_PARADA_MS = 48 * 3_600_000;

export interface EntradaDeFontes {
  agora: number;
  whatsapp: { credencial: boolean; moeda: string | null; ultimaSync: Date | null };
  modelos: { credencial: boolean; ultimaSync: Date | null };
  /** `falta` = o que falta (vazio = configurada); `escolherConta` = tem o token, falta só a conta (a gestão escolhe pela tela) */
  anuncios: { falta: string[]; escolherConta?: boolean };
  instagram: { credencial: boolean };
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/**
 * O estado das fontes de UMA unidade, só pela configuração e pelo que já foi sincronizado — sem falar com a Meta (isto é só leitura barata).
 * Nunca devolve token, id de WABA, de conta de anúncios ou de Instagram: só ok / falta e o motivo.
 */
export function fontesDaUnidade(e: EntradaDeFontes): FonteDeUnidade[] {
  const parada = (d: Date | null) => !d || e.agora - d.getTime() > FONTE_PARADA_MS;
  const custo: FonteDeUnidade = e.whatsapp.credencial
    ? {
        fonte: 'whatsapp_custo', modo: 'sincronizado', naApi: true, moeda: e.whatsapp.moeda, atualizadoEm: iso(e.whatsapp.ultimaSync),
        ...(parada(e.whatsapp.ultimaSync)
          ? { estado: 'parcial' as const, motivo: e.whatsapp.ultimaSync ? 'sem dado novo da Meta há mais de 48 h' : 'ainda não sincronizou nenhum custo', codigo: e.whatsapp.ultimaSync ? 'parada' : 'nunca_sincronizou' }
          : { estado: 'ok' as const, motivo: null, codigo: null }),
      }
    : { fonte: 'whatsapp_custo', modo: 'sincronizado', naApi: true, moeda: null, atualizadoEm: null, estado: 'conectar', motivo: 'falta a WABA ou o token do WhatsApp', codigo: 'falta_credencial' };
  const modelos: FonteDeUnidade = e.modelos.credencial
    ? {
        fonte: 'whatsapp_modelos', modo: 'sincronizado', naApi: true, atualizadoEm: iso(e.modelos.ultimaSync),
        ...(parada(e.modelos.ultimaSync)
          ? {
              estado: 'parcial' as const,
              motivo: e.modelos.ultimaSync ? 'sem dado novo de modelo há mais de 48 h' : 'nenhum dado de modelo sincronizado (insights de modelo desligados na Meta, ou nenhum envio)',
              codigo: e.modelos.ultimaSync ? 'parada' : 'modelos_sem_dado',
            }
          : { estado: 'ok' as const, motivo: null, codigo: null }),
      }
    : { fonte: 'whatsapp_modelos', modo: 'sincronizado', naApi: true, atualizadoEm: null, estado: 'conectar', motivo: 'falta a WABA ou o token do WhatsApp', codigo: 'falta_credencial' };
  // anúncios (P4): a leitura é ao vivo (`/v1/anuncios/*`), então aqui só se sabe se está configurada. Falta o token = a Doutor Digital conecta; falta só a
  // conta = a gestão escolhe pela tela (`escolher_conta`). O estado de verdade (a Meta respondeu?) vem dos endpoints de anúncios.
  const anuncios: FonteDeUnidade = e.anuncios.falta.length
    ? e.anuncios.escolherConta
      ? { fonte: 'meta_ads', modo: 'ao_vivo', naApi: true, atualizadoEm: null, estado: 'conectar', motivo: 'falta escolher a conta de anúncios da clínica (a gestão escolhe pela tela Métricas)', codigo: 'escolher_conta' }
      : { fonte: 'meta_ads', modo: 'ao_vivo', naApi: true, atualizadoEm: null, estado: 'conectar', motivo: 'falta o token da Meta desta clínica', codigo: 'falta_credencial' }
    // «configurada» NÃO é «funcionando»: aqui ninguém falou com a Meta (token vencido também cai aqui). Quem lê de verdade é a aba Anúncios, que mostra o estado real.
    : { fonte: 'meta_ads', modo: 'ao_vivo', naApi: true, atualizadoEm: null, estado: 'ok', motivo: 'configurada; a leitura é ao vivo e acontece na aba Anúncios', codigo: 'configurada' };
  const instagram: FonteDeUnidade = e.instagram.credencial
    ? { fonte: 'instagram', modo: 'sincronizado', naApi: false, atualizadoEm: null, estado: 'ok', motivo: 'configurada; ainda sem endpoint na API', codigo: 'sem_endpoint' }
    : { fonte: 'instagram', modo: 'sincronizado', naApi: false, atualizadoEm: null, estado: 'conectar', motivo: 'falta o Instagram da clínica e o token', codigo: 'falta_credencial' };
  return [custo, modelos, anuncios, instagram];
}

/** O resumo da fonte entre várias unidades: todas ok = ok; todas conectar = conectar; todas erro = erro; qualquer outra mistura = parcial. */
export function resumirFonte(nome: string, fontes: readonly Fonte[]): Fonte {
  const dela = fontes.filter((f) => f.fonte === nome);
  const modo = dela[0]?.modo ?? 'sincronizado';
  const datas = dela.map((f) => f.atualizadoEm).filter((d): d is string => !!d).sort();
  const todas = (s: EstadoDaFonte) => dela.length > 0 && dela.every((f) => f.estado === s);
  const estado: EstadoDaFonte = todas('ok') ? 'ok' : todas('conectar') ? 'conectar' : todas('erro') ? 'erro' : dela.length === 0 ? 'conectar' : 'parcial';
  const faltam = dela.filter((f) => f.estado !== 'ok').length;
  return {
    fonte: nome, estado, modo, atualizadoEm: datas.length ? datas[datas.length - 1]! : null,
    motivo: estado === 'ok' ? null : dela.length === 0 ? 'nenhuma unidade na conta' : `${faltam} de ${dela.length} unidade(s) sem a fonte pronta`,
  };
}

// ── envelope ─────────────────────────────────────────────────────────────────────────────────────

export interface Envelope<D> {
  conta: number;
  unidades: string[];
  periodo: (Janela & { fuso: string; granularidade: Granularidade }) | null;
  /** só nas respostas sincronizadas: o último dia COMPLETO que a Meta já entregou (o mais antigo entre as unidades); dias fora de `completoDesde`..`completoAte` de cada unidade vão `null`, nunca zero */
  completoAte?: string | null;
  dados: D;
  fontes: Fonte[];
  avisos: string[];
  pagina: { proximo: string | null; limite: number };
}

export function envelope<D>(o: {
  conta: number;
  unidades: string[];
  periodo?: Janela;
  granularidade?: Granularidade;
  /** o fuso dos dias, quando não é UTC (os anúncios usam o fuso da conta de anúncios) */
  fuso?: string;
  completoAte?: string | null;
  dados: D;
  fontes: Fonte[];
  avisos?: string[];
  /** as listas (campanhas, anúncios): o limite pedido e o cursor da próxima página (`null` = acabou) */
  pagina?: { proximo: string | null; limite: number };
}): Envelope<D> {
  return {
    conta: o.conta,
    unidades: o.unidades,
    periodo: o.periodo ? { de: o.periodo.de, ate: o.periodo.ate, fuso: o.fuso ?? FUSO, granularidade: o.granularidade ?? 'total' } : null,
    ...(o.completoAte !== undefined ? { completoAte: o.completoAte } : {}),
    dados: o.dados,
    fontes: o.fontes,
    avisos: o.avisos ?? [],
    // sem lista (custos, modelos, fontes) todas as unidades da conta cabem numa página (uma conta é uma clínica)
    pagina: o.pagina ?? { proximo: null, limite: 200 },
  };
}
