import { FUSO_DA_OPERACAO, diaEm } from '@/lib/fusos';

const nf = new Intl.NumberFormat('pt-BR');
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const SEM_VALOR = '—';

export function fmtNum(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? SEM_VALOR : nf.format(n);
}

/** 1.250 → «1,3 mil»; 2.400.000 → «2,4 mi». Para números que cabem num cartão estreito. */
export function fmtCompacto(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return SEM_VALOR;
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${nf1.format(n / 1_000_000)} mi`;
  if (a >= 10_000) return `${nf1.format(n / 1_000)} mil`;
  return nf.format(n);
}

/** Duração em milissegundos: «320 ms», «1,24 s», «1 min 12 s». */
export function fmtMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return SEM_VALOR;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${nf2.format(ms / 1000)} s`;
  const min = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${min} min ${s} s`;
}

/** Dólar. Valor pequeno mostra 4 casas, porque custo de uma chamada é fração de centavo. */
export function fmtUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return SEM_VALOR;
  const casas = Math.abs(v) < 1 ? 4 : 2;
  return `US$ ${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).format(v)}`;
}

/** O número do dólar sem o «US$» (para rótulo de gráfico, onde a unidade já está dita no título). */
export function fmtUsdNumero(v: number): string {
  const casas = Math.abs(v) < 1 ? 4 : 2;
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }).format(v);
}

/** 0,9375 → «93,8%». Recebe fração (0 a 1). */
export function fmtPct(fracao: number | null | undefined): string {
  if (fracao == null || !Number.isFinite(fracao)) return SEM_VALOR;
  return `${nf1.format(fracao * 100)}%`;
}

/** «10/12 14:05» no relógio da operação (Brasília), não no do navegador de quem olha. */
export function fmtDataHora(iso: string | null | undefined): string {
  if (!iso) return SEM_VALOR;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return SEM_VALOR;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_DA_OPERACAO,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(d)
    .replace(',', '');
}

export function fmtHoraCompleta(iso: string | null | undefined): string {
  if (!iso) return SEM_VALOR;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return SEM_VALOR;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO_DA_OPERACAO,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

/** «há 5 min», «há 3 h», «há 2 d». */
export function fmtHa(iso: string | null | undefined, agora: number = Date.now()): string {
  if (!iso) return SEM_VALOR;
  const dif = agora - new Date(iso).getTime();
  if (!Number.isFinite(dif)) return SEM_VALOR;
  if (dif < 60_000) return 'agora há pouco';
  if (dif < 3_600_000) return `há ${Math.floor(dif / 60_000)} min`;
  if (dif < 86_400_000) return `há ${Math.floor(dif / 3_600_000)} h`;
  return `há ${Math.floor(dif / 86_400_000)} d`;
}

/** AAAA-MM-DD → «10/12». */
export function fmtDiaCurto(dia: string): string {
  const [, m, d] = dia.split('-');
  return `${d}/${m}`;
}

export function diaDaOperacao(iso: string): string {
  return diaEm(FUSO_DA_OPERACAO, iso);
}

/**
 * Estimativa de tokens a partir do texto: caracteres ÷ 4. É só uma ordem de grandeza (o modelo conta de outro jeito,
 * e em português costuma dar um pouco mais); por isso a tela sempre mostra com «≈».
 */
export function tokensEstimados(texto: string): number {
  return Math.ceil(texto.length / 4);
}
