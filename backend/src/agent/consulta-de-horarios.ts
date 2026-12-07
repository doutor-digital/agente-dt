/**
 * O carimbo de `consultar_horarios` no estado do grafo (canal `consultaDeHorarios`) e o reducer dele. Módulo SEM imports de serviço de propósito:
 * `state.ts` (e a leitura do «voltar no tempo», que não pode alcançar franquia nem Kommo) importa daqui, não de `etapa-da-conversa.ts`.
 */

/** Depois de quantas horas a lista de horários que `consultar_horarios` devolveu deixa de valer (outro paciente pode ter tomado a vaga). */
export const HORAS_ATE_VENCER = 12;

/** O carimbo que `consultar_horarios` grava no estado (canal `consultaDeHorarios`): QUANDO foi consultada e o que devolveu. */
export interface ConsultaDeHorarios {
  /** Instante da consulta (ISO). */
  em: string;
  /** «AAAA-MM-DD HH:MM», como `horariosDoResultado`. */
  horarios: string[];
  /** O turno em que a consulta foi feita: duas consultas do MESMO turno (dias diferentes) somam as listas em vez de a última apagar a primeira. */
  traceId?: string;
}

/**
 * O reducer do carimbo. O paciente escolhe um horário de QUALQUER lista que a Sofia lhe mostrou, não só da última: por isso as listas se somam
 * (1) no mesmo turno e (2) entre turnos enquanto a anterior ainda vale (menos de `HORAS_ATE_VENCER` h). Dentro da soma, a consulta nova SUBSTITUI a
 * velha para o mesmo dia (a vaga que sumiu da lista nova não vale mais). Uma consulta de mais de 12 h antes é descartada.
 * `em` é o da consulta MAIS VELHA que ainda contribui com um horário: a soma envelhece junto com o horário mais antigo, e uma cadeia de consultas
 * a menos de 12 h uma da outra não mantém uma vaga «fresca» para sempre (o custo é reconsultar um pouco antes do necessário, nunca marcar de lista vencida).
 */
export function mesclarConsultaDeHorarios(prev: ConsultaDeHorarios | null | undefined, next: ConsultaDeHorarios | null | undefined): ConsultaDeHorarios | null {
  if (!next) return prev ?? null;
  if (!prev) return next;
  const mesmoTurno = !!prev.traceId && prev.traceId === next.traceId;
  const idadeH = (Date.parse(next.em) - Date.parse(prev.em)) / 3_600_000;
  if (!mesmoTurno && !(Number.isFinite(idadeH) && idadeH >= 0 && idadeH < HORAS_ATE_VENCER)) return next;
  const diasDaNova = new Set(next.horarios.map((h) => h.slice(0, 10)));
  // no mesmo turno a lista anterior do mesmo dia também fica: o modelo pode consultar o mesmo dia duas vezes e a união é a mais larga
  const dasAnteriores = prev.horarios.filter((h) => mesmoTurno || !diasDaNova.has(h.slice(0, 10)));
  const em = dasAnteriores.length > 0 && Date.parse(prev.em) < Date.parse(next.em) ? prev.em : next.em;
  return { ...next, em, horarios: [...new Set([...dasAnteriores, ...next.horarios])].sort() };
}
