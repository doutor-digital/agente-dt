/**
 * Fatos do turno gravados no ESTADO pelas ferramentas (PR 2 do arq-langgraph), para o nó `validar` conferir a resposta contra o que
 * aconteceu de verdade — e não contra regex sobre o texto.
 *
 * - `marcouNoCrm`: `agendar_consulta`/`remarcar_consulta` devolveram «Consulta marcada…»/«Remarcada…» (com o id do agendamento, que
 *   a ferramenta grava no rastro; o ouvinte do `TraceRecorder` o repassa).
 * - `horariosOferecidos`: o que `consultar_horarios` devolveu («Horários CONFIRMADOS com a clínica em … (AAAA-MM-DD): 08:00, 10:30.»).
 * - `sinalGerado`: `gerar_sinal_pix` entregou link/Pix do sinal.
 *
 * COMPATIBILIDADE com thread já gravado: o canal `fatosDoTurno` é opcional (default null) e vale só para o `traceId` do turno em que
 * foi escrito; o thread antigo, sem o campo, segue igual. A ferramenta só devolve `Command` quando chamada pelo grafo (`config.toolCall`);
 * chamada direta pelo código (reconsulta de agenda, pausa) continua recebendo a string de sempre.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { Command } from '@langchain/langgraph';
import { ToolMessage } from '@langchain/core/messages';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { RESPOSTA_QUE_MARCA } from '../lib/comprovante-pix.js';
import type { TraceRecorder } from './trace-recorder.js';
import type { RespostaEstruturada } from './responder-tool.js';

export const FLOW_VERSION_ATUAL = 2;

export interface FatosDoTurno {
  /** O turno a que os fatos pertencem: fato de turno anterior não vale. */
  traceId: string;
  marcouNoCrm?: { via: 'agendar_consulta' | 'remarcar_consulta'; idSchedule: number | null; data: string | null; hora: string | null };
  /** «AAAA-MM-DD HH:MM», só o que a consulta real devolveu neste turno. */
  horariosOferecidos?: string[];
  sinalGerado?: { valorReais: number | null };
  /** O que o modelo declarou ao encerrar com a ferramenta `responder` (PR 3, chave `resposta-estruturada`). */
  resposta?: RespostaEstruturada;
}

/** Junta os fatos do MESMO turno; fatos de outro turno são substituídos. */
export function mesclarFatos(prev: FatosDoTurno | null | undefined, next: FatosDoTurno | null | undefined): FatosDoTurno | null {
  if (!next) return prev ?? null;
  if (!prev || prev.traceId !== next.traceId) return next;
  const horarios = [...new Set([...(prev.horariosOferecidos ?? []), ...(next.horariosOferecidos ?? [])])];
  return { ...prev, ...next, ...(horarios.length ? { horariosOferecidos: horarios } : {}) };
}

/** Os fatos que valem para o turno `traceId` (nenhum se vierem de outro turno). */
export function fatosDoTurnoAtual(fatos: FatosDoTurno | null | undefined, traceId: string): FatosDoTurno | null {
  return fatos && fatos.traceId === traceId ? fatos : null;
}

const HORARIOS_CONFIRMADOS = /^Hor[áa]rios CONFIRMADOS com a cl[íi]nica em .*?\((\d{4}-\d{2}-\d{2})\):\s*([0-9:,\s]+?)\.(?:\s|$)/;

export function horariosDoResultado(resultado: string): string[] {
  const m = HORARIOS_CONFIRMADOS.exec(resultado.trim());
  if (!m) return [];
  return [...m[2].matchAll(/\b(\d{1,2}):(\d{2})\b/g)].map((h) => `${m[1]} ${h[1].padStart(2, '0')}:${h[2]}`);
}

/** A consulta já foi marcada em turno ANTERIOR do thread (a última marcação/cancelamento decide): o «Consulta marcada…» da ferramenta é prova. */
export function marcadaEmTurnoAnterior(resultados: readonly string[]): boolean {
  let marcada = false;
  for (const r of resultados) {
    const t = String(r ?? '').trim();
    if (RESPOSTA_QUE_MARCA.test(t)) marcada = true;
    else if (/^Consulta de .+ cancelada/.test(t)) marcada = false;
  }
  return marcada;
}

const SINAL_GERADO = /^(?:Link de pagamento do sinal de R\$\s*([\d.,]+)|Pix do sinal de R\$\s*([\d.,]+) gerado)/;

/** Os fatos que o RESULTADO de uma ferramenta prova (puro: o teste confere cada frase). */
export function fatosDoResultado(
  nome: string,
  resultado: string,
  extra: { idSchedule?: number | null; data?: string | null; hora?: string | null } = {},
): Omit<FatosDoTurno, 'traceId'> | null {
  const r = String(resultado ?? '').trim();
  if ((nome === 'agendar_consulta' || nome === 'remarcar_consulta') && RESPOSTA_QUE_MARCA.test(r)) {
    // o passo de «Consulta marcada» traz id/data/hora; o do remarcar não: a hora cai para a do próprio texto («… às 15:00»)
    const horaDoTexto = /(?:^|\s)[àa]s (\d{1,2}:\d{2})/.exec(r)?.[1] ?? null;
    return { marcouNoCrm: { via: nome, idSchedule: extra.idSchedule ?? null, data: extra.data ?? null, hora: extra.hora ?? horaDoTexto } };
  }
  if (nome === 'consultar_horarios') {
    const h = horariosDoResultado(r);
    return h.length ? { horariosOferecidos: h } : null;
  }
  if (nome === 'gerar_sinal_pix') {
    const m = SINAL_GERADO.exec(r);
    if (m) {
      const n = Number((m[1] ?? m[2]).replace(/\./g, '').replace(',', '.'));
      return { sinalGerado: { valorReais: Number.isFinite(n) ? n : null } };
    }
  }
  return null;
}

const FERRAMENTAS_COM_FATOS = new Set(['agendar_consulta', 'remarcar_consulta', 'consultar_horarios', 'gerar_sinal_pix']);

interface ConfigComChamada {
  toolCall?: { id?: string; name?: string };
}

/**
 * Embrulha as ferramentas de agenda/sinal para gravarem os fatos no estado (`Command({ update })`). Chamar DEPOIS dos outros embrulhos
 * (comprovante, adiamento, lead da conversa): o que vale é o resultado final que o modelo lê. Em dúvida (sem `toolCall`, resultado que
 * não é string), devolve o resultado como veio.
 */
export function gravarFatosDasFerramentas(tools: DynamicStructuredTool[], recorder: Pick<TraceRecorder, 'traceId' | 'ouvir'>): DynamicStructuredTool[] {
  // Um contexto POR chamada de ferramenta (AsyncLocalStorage): ferramentas em paralelo no mesmo passo não sobrescrevem o id uma da outra.
  type Agendamento = { idSchedule: number | null; data: string | null; hora: string | null };
  const contexto = new AsyncLocalStorage<{ agendamento: Agendamento | null }>();
  recorder.ouvir?.((passo) => {
    if (passo.kind !== 'TOOL_RESULT' || !/^(Consulta marcada|Consulta remarcada|Remarcada)/i.test(passo.title)) return;
    const p = (passo.payload ?? {}) as { idSchedule?: unknown; data?: unknown; hora?: unknown; novaData?: unknown; novaHora?: unknown };
    const c = contexto.getStore();
    if (!c) return;
    c.agendamento = {
      idSchedule: typeof p.idSchedule === 'number' ? p.idSchedule : null,
      data: typeof (p.novaData ?? p.data) === 'string' ? String(p.novaData ?? p.data) : null,
      hora: typeof (p.novaHora ?? p.hora) === 'string' ? String(p.novaHora ?? p.hora) : null,
    };
  });
  for (const tool of tools) {
    if (!FERRAMENTAS_COM_FATOS.has(tool.name)) continue;
    const original = tool.func.bind(tool);
    tool.func = async (args: unknown, runManager: unknown, config: unknown) => {
      const c = { agendamento: null as Agendamento | null };
      const resultado = await contexto.run(c, () => original(args as never, runManager as never, config as never));
      const chamada = (config as ConfigComChamada | undefined)?.toolCall;
      if (typeof resultado !== 'string' || !chamada?.id) return resultado;
      let fatos: Omit<FatosDoTurno, 'traceId'> | null = null;
      try {
        fatos = fatosDoResultado(tool.name, resultado, c.agendamento ?? {});
      } catch {
        fatos = null;
      }
      if (!fatos) return resultado;
      return new Command({
        update: {
          messages: [new ToolMessage({ content: resultado, name: tool.name, tool_call_id: chamada.id })],
          fatosDoTurno: { traceId: recorder.traceId, ...fatos },
          flowVersion: FLOW_VERSION_ATUAL,
          // o carimbo da consulta (PR 4): é por ele que a conversa sabe, dias depois, que a lista de horários envelheceu
          ...(fatos.horariosOferecidos?.length ? { consultaDeHorarios: { em: new Date().toISOString(), horarios: fatos.horariosOferecidos, traceId: recorder.traceId } } : {}),
        },
      }) as never;
    };
  }
  return tools;
}
