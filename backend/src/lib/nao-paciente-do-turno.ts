/**
 * «Este turno marcou o contato como não-paciente?» lembrado POR TURNO (traceId), no mesmo desenho de `cartao-de-chegada.ts`.
 *
 * Para quê: se o grafo LANÇA erro depois da marcação, não há `result.messages` para ler (`naoPacienteMarcadoNoTurno`), e o `catch` do Salesbot mandaria a frase de desculpa
 * («Vou pedir pra … te atender de manhã») a quem acabou de ser marcado como EQUIPE (a Sofia não responde a funcionário) ou como FORNECEDOR (que já recebeu, ou não, a frase fixa;
 * uma 2ª frase seria spam). A ferramenta `marcar_nao_paciente` (agent/tools.ts) lembra aqui assim que a marcação vale (feita, já estava ou em parte).
 */
import type { TipoNaoPaciente } from './nao-paciente-tipos.js';

/** Memória do processo, como `cartao-de-chegada.ts`: o catch só enxerga a marca se o MESMO processo rodou a ferramenta (uma instância; reinício no meio do turno perde a marca e a desculpa de sempre sai). */
const TTL_MS = 10 * 60_000;
const marcados = new Map<string, { tipo: TipoNaoPaciente; em: number }>();

export function lembrarNaoPacienteDoTurno(traceId: string, tipo: TipoNaoPaciente): void {
  const agora = Date.now();
  for (const [k, v] of marcados) if (agora - v.em > TTL_MS) marcados.delete(k);
  marcados.set(traceId, { tipo, em: agora });
}

/** O tipo marcado neste turno, ou null. Não consome (a marca expira sozinha). */
export function naoPacienteDoTurno(traceId: string): TipoNaoPaciente | null {
  const v = marcados.get(traceId);
  return v && Date.now() - v.em <= TTL_MS ? v.tipo : null;
}
