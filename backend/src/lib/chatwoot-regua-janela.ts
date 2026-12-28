/**
 * A JANELA DE ENVIO DA RÉGUA DO CRM, por unidade (decisão do João, 24/12/2026; a da rede da Suzanne mudou em 26/12/2026).
 *
 * Antes: fixa, segunda a sábado, 08–20 h, horário de Belém (UTC−3), para toda unidade e toda regra. Rede da Suzanne: de 24 a 26/12 follow-up e resgate saíam de segunda
 * a sexta, 07–21 h, sem feriado; desde 26/12 saem TODO DIA, 08–21 h, inclusive sábado, domingo e feriado (como o modo «24h» do Kommo).
 *
 * Agora há duas janelas por unidade:
 *  - `servico`: a de sempre (seg–sáb, 08–20 h), só que no FUSO DA UNIDADE (Boa Vista é UTC−4). Vale para o que é SERVIÇO: lembrete e confirmação de consulta e de
 *    sessão, a cobrança do sinal, e as notas internas para a equipe (que não falam com o paciente). NÃO muda para ninguém.
 *  - `followUp`: a de sempre OU a que a unidade escreveu em `unit_chatwoot.regua_janela` (JSON `{dias, inicio, fim, feriados}`). Vale para follow-up e resgate
 *    (todo o resto: retomada de Perdido, decisão pós-consulta, esquecidos, reativação, espera, aniversário, alta, NPS, SDR por etiqueta…).
 * Sem o campo preenchido a unidade é a de antes (exceto o fuso).
 *
 * Função PURA e sem ambiente (só `feriados.ts`, que também é pura): a régua do CRM importa daqui.
 */
import { ehFeriadoNacional } from './feriados.js';

export interface JanelaDaRegua {
  /** fuso IANA da unidade («America/Sao_Paulo», «America/Boa_Vista») */
  fuso: string;
  /** dias da semana em que a régua fala (0 = domingo … 6 = sábado) */
  dias: readonly number[];
  /** hora de abertura (inclusive) e de fechamento (exclusive), 0–24, no fuso da unidade */
  inicio: number;
  fim: number;
  /** não fala em feriado NACIONAL (`feriados.ts`; municipal e estadual NÃO são conhecidos aqui) */
  feriados: boolean;
}

export type ConfigDaJanela = Pick<JanelaDaRegua, 'dias' | 'inicio' | 'fim' | 'feriados'>;

/** A janela de sempre: segunda a sábado, 08–20 h, sem olhar feriado. */
export const JANELA_DE_SEMPRE: ConfigDaJanela = { dias: [1, 2, 3, 4, 5, 6], inicio: 8, fim: 20, feriados: false };

/** A janela da rede da Suzanne (decisão do João, 26/12/2026, no lugar do seg–sex 07–21 h de 24/12): todo dia, 08–21 h, inclusive sábado, domingo e feriado. Só o DADO: quem a recebe é a coluna `regua_janela` (migration, kit de unidade nova). */
export const JANELA_DA_REDE_SUZANNE: ConfigDaJanela = { dias: [0, 1, 2, 3, 4, 5, 6], inicio: 8, fim: 21, feriados: false };

export interface JanelasDaRegua {
  servico: JanelaDaRegua;
  followUp: JanelaDaRegua;
  /** a unidade tem janela própria de follow-up (então o degrau que vence com a régua fechada espera a próxima abertura em vez de morrer) */
  propria: boolean;
}

/** A janela de sempre no fuso: o que vale quando nada está configurado. */
export const janelaDeSempre = (fuso: string): JanelaDaRegua => ({ fuso, ...JANELA_DE_SEMPRE });

/**
 * Lê o JSON de `unit_chatwoot.regua_janela`. Valor ausente ou INVÁLIDO = null (a janela de sempre): nunca uma janela absurda por erro de digitação.
 * Válido: `dias` lista de inteiros 0–6 não vazia; `inicio` < `fim`, inteiros 0–24; `feriados` booleano (padrão false).
 */
export function lerJanelaConfigurada(valor: unknown): ConfigDaJanela | null {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;
  const dias = v.dias;
  if (!Array.isArray(dias) || !dias.length || !dias.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
  const { inicio, fim } = v;
  if (typeof inicio !== 'number' || typeof fim !== 'number' || !Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 0 || fim > 24 || inicio >= fim) return null;
  if (v.feriados !== undefined && typeof v.feriados !== 'boolean') return null;
  return { dias: [...new Set(dias as number[])].sort(), inicio, fim, feriados: v.feriados === true };
}

/** As duas janelas da unidade: o fuso dela e, se houver, a configuração de follow-up. */
export function janelasDaUnidade(fuso: string, configurada: unknown): JanelasDaRegua {
  const cfg = lerJanelaConfigurada(configurada);
  return { servico: janelaDeSempre(fuso), followUp: cfg ? { fuso, ...cfg } : janelaDeSempre(fuso), propria: !!cfg };
}

// ── o que é serviço e o que é follow-up ─────────────────────────────────────────────────────────

/**
 * SERVIÇO: lembrete e confirmação de consulta e de sessão (e do retorno marcado), mais a cobrança do sinal da consulta marcada. Mantêm a janela de sempre.
 * `sdr-confirmar-retorno` é a confirmação do retorno e `cancelamento-retorno` o lembrete da véspera dele.
 */
export const REGRAS_DE_SERVICO: ReadonlySet<string> = new Set([
  'consulta-vespera',
  'consulta-dia',
  'consulta-preparo',
  'sessao-dia',
  'prepagamento',
  'prepagamento-pendente',
  'sdr-confirmar-retorno',
  'cancelamento-retorno',
]);

/** INTERNAS: nota/alerta para a equipe, não falam com o paciente. Mantêm a janela de sempre. */
export const REGRAS_INTERNAS: ReadonlySet<string> = new Set(['lead-quente-parado', 'sem-resposta-24h', 'pendencia-fechou', 'alerta-sem-resposta', 'alerta-prometeu-sem-marcar', 'alerta-agendamento-perdido']);

/**
 * O texto fala de «hoje» (a falta no dia da consulta ou da sessão): adiar para a próxima abertura o tornaria falso. Não ganha a espera pela próxima abertura
 * (como já era: se vence com a régua fechada, perde-se).
 */
export const REGRAS_QUE_NAO_ESPERAM: ReadonlySet<string> = new Set(['falta-mesmo-dia', 'sessao-falta']);

export type TipoDaRegua = 'servico' | 'interna' | 'follow-up';

/** Tudo que não é serviço nem interna é follow-up/resgate (uma regra NOVA nasce follow-up: o mais restritivo; um teste exige que toda regra do catálogo esteja num dos três). */
export function tipoDaRegra(regra: string): TipoDaRegua {
  return REGRAS_DE_SERVICO.has(regra) ? 'servico' : REGRAS_INTERNAS.has(regra) ? 'interna' : 'follow-up';
}

/** A janela que vale para esta regra. */
export function janelaDaRegra(regra: string, j: JanelasDaRegua): JanelaDaRegua {
  return tipoDaRegra(regra) === 'follow-up' ? j.followUp : j.servico;
}

// ── a conta no fuso da unidade ─────────────────────────────────────────────────────────────────

const formatadores = new Map<string, Intl.DateTimeFormat>();
function formatador(fuso: string): Intl.DateTimeFormat {
  let f = formatadores.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
    formatadores.set(fuso, f);
  }
  return f;
}
const SEMANA: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

interface Local {
  iso: string;
  dia: number;
  hora: number;
  y: number;
  m: number;
  d: number;
}
function local(t: Date, fuso: string): Local {
  const p = Object.fromEntries(formatador(fuso).formatToParts(t).map((x) => [x.type, x.value]));
  return { iso: `${p.year}-${p.month}-${p.day}`, dia: SEMANA[p.weekday!]!, hora: Number(p.hour), y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

/** O instante em que o relógio da unidade marca `hora`:00 do dia civil dado (a diferença do fuso é lida do próprio Intl, não fixa). */
function instanteLocal(y: number, m: number, d: number, hora: number, fuso: string): Date {
  let t = Date.UTC(y, m - 1, d, hora);
  for (let i = 0; i < 2; i++) {
    const l = local(new Date(t), fuso);
    const deriva = Date.UTC(l.y, l.m - 1, l.d, l.hora) - Date.UTC(y, m - 1, d, hora);
    t -= deriva;
  }
  return new Date(t);
}

/** O dia pode ter envio (dia da semana permitido e, se a janela pede, não é feriado nacional)? */
const diaAberto = (l: Pick<Local, 'iso' | 'dia'>, j: JanelaDaRegua): boolean => j.dias.includes(l.dia) && !(j.feriados && ehFeriadoNacional(l.iso));

/** A janela está aberta neste instante? */
export function janelaEstaAberta(agora: Date, j: JanelaDaRegua): boolean {
  const l = local(agora, j.fuso);
  return diaAberto(l, j) && l.hora >= j.inicio && l.hora < j.fim;
}

/** O primeiro instante em que a janela abre, a partir de `t` (o próprio `t` se já está aberta). */
export function proximaAberturaDa(t: Date, j: JanelaDaRegua): Date {
  if (janelaEstaAberta(t, j)) return t;
  const l = local(t, j.fuso);
  // hoje ainda abre mais tarde? (antes da hora de abrir, em dia aberto)
  if (diaAberto(l, j) && l.hora < j.inicio) return instanteLocal(l.y, l.m, l.d, j.inicio, j.fuso);
  // senão, o primeiro dia aberto depois de hoje (no máximo 14 dias: janela sem nenhum dia utilizável cai na última volta e devolve o 14º)
  let dia = Date.UTC(l.y, l.m - 1, l.d);
  for (let i = 1; i <= 14; i++) {
    const c = new Date(dia + i * 86_400_000);
    const y = c.getUTCFullYear();
    const m = c.getUTCMonth() + 1;
    const d = c.getUTCDate();
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (diaAberto({ iso, dia: c.getUTCDay() }, j) || i === 14) return instanteLocal(y, m, d, j.inicio, j.fuso);
  }
  return t;
}
