import { calcularEtapa, mesclarConsultaDeHorarios, textoDaEtapaNoPrompt, type ConsultaDeHorarios, type MensagemSimples } from '../../agent/etapa-da-conversa.js';
import { SEM_PERFIL_DE_EMOJI, type PerfilDeEmoji } from '../../agent/emoji-da-unidade.js';
import type { ChamadaRegistrada, TurnoSimulado } from './medidas.js';
import type { JeitoDaConversa } from '../../agent/conversa-direta.js';

/**
 * A etapa da conversa na SIMULAÇÃO (`SIM_ETAPA=1`): as mesmas funções puras do grafo (`calcularEtapa`, `textoDaEtapaNoPrompt`) sobre a trajetória
 * simulada. O relógio é virtual: cada fala do paciente que volta «dias depois» avança o dia, e a consulta à agenda leva o carimbo do dia em que
 * foi feita — é assim que a lista envelhece como na produção. Não passa pelo grafo (a simulação nunca passou): o que ela mede é o BLOCO da etapa
 * no fim do prompt, não a trava de `agendar_consulta`.
 */

const INICIO = Date.parse('2026-12-01T12:00:00Z');
const DIA = 86_400_000;

const DIAS_PT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** O resultado do emulador («Horários REALMENTE disponíveis em 04/12/2026 (sexta): 09:00, 10:30. Ofereça só estes.») na forma da produção. */
export function comoNaProducao(resultado: string): string {
  const m = /^Hor[áa]rios REALMENTE dispon[íi]veis em (\d{2})\/(\d{2})\/(\d{4}) \(([^)]*)\)[^:]*:\s*([0-9:,\s]+?)\./.exec(resultado.trim());
  if (!m) return resultado;
  return `Horários CONFIRMADOS com a clínica em ${DIAS_PT[new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00Z`).getUTCDay()]} (${m[3]}-${m[2]}-${m[1]}): ${m[5]}.`;
}

export function blocoDaEtapaNaSimulacao(turnos: readonly TurnoSimulado[], dias: number, chamadasDoTurno: readonly ChamadaRegistrada[] = [], comRoteiro = false, perfilDeEmoji: PerfilDeEmoji = SEM_PERFIL_DE_EMOJI, slug?: string | null, jeito?: JeitoDaConversa | null): string {
  const mensagens: MensagemSimples[] = [];
  let acumulado = 0;
  let consulta: ConsultaDeHorarios | null = null;
  for (const t of turnos) {
    if (t.de === 'paciente') {
      acumulado += t.diasDepois ?? 0;
      mensagens.push({ tipo: 'human', texto: t.texto });
      continue;
    }
    for (const c of t.ferramentas) {
      const texto = comoNaProducao(c.resultado);
      mensagens.push({ tipo: 'tool', nome: c.nome, texto });
      if (c.nome === 'consultar_horarios') {
        const horas = [...texto.matchAll(/\((\d{4}-\d{2}-\d{2})\):\s*([0-9:,\s]+)\./g)].flatMap((m) => [...m[2].matchAll(/\d{1,2}:\d{2}/g)].map((h) => `${m[1]} ${h[0].padStart(5, '0')}`));
        if (horas.length) consulta = mesclarConsultaDeHorarios(consulta, { em: new Date(INICIO + acumulado * DIA).toISOString(), horarios: horas, traceId: `t${turnos.indexOf(t)}` });
      }
    }
    mensagens.push({ tipo: 'ai', texto: t.texto });
  }
  // o que as ferramentas já devolveram NESTE turno (a resposta da Sofia ainda não saiu): é o que o grafo vê a cada volta
  for (const c of chamadasDoTurno) {
    const texto = comoNaProducao(c.resultado);
    mensagens.push({ tipo: 'tool', nome: c.nome, texto });
    if (c.nome === 'consultar_horarios') {
      const horas = [...texto.matchAll(/\((\d{4}-\d{2}-\d{2})\):\s*([0-9:,\s]+)\./g)].flatMap((m) => [...m[2].matchAll(/\d{1,2}:\d{2}/g)].map((h) => `${m[1]} ${h[0].padStart(5, '0')}`));
      if (horas.length) consulta = mesclarConsultaDeHorarios(consulta, { em: new Date(INICIO + Math.max(acumulado, dias) * DIA).toISOString(), horarios: horas, traceId: 'turno-atual' });
    }
  }
  const agora = new Date(INICIO + Math.max(acumulado, dias) * DIA);
  const r = calcularEtapa({ mensagens, consultaDeHorarios: consulta, agora, agoraLocal: agora.toISOString().slice(0, 16), cartao: null, consultaMarcada: null });
  return textoDaEtapaNoPrompt(r, 'simulacao', { situacao: 'desconhecida' }, comRoteiro, perfilDeEmoji, slug, jeito);
}
