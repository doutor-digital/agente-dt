import { lerData, SITUACOES_DE_CONSULTA_DE_PE } from '../lib/chatwoot-regua.js';
import { RESPOSTA_QUE_MARCA } from '../lib/comprovante-pix.js';
import { quandoDaMarcacao } from './etapa-da-conversa.js';
import { horariosDoResultado } from './fatos-do-turno.js';
import { blocoDaConsulta, promptTemConsulta } from './reserva-sem-marcar.js';

/**
 * O LASTRO da regra `dia-da-semana-pela-data`: as datas (AAAA-MM-DD) que a agenda sustenta e que quem chama já tem em mãos, sem consulta nova ao banco nem ao Kommo.
 * A regra (dia-da-semana-pela-data.ts) só troca o dia da semana de uma data que está aqui; fora daqui a data pode ter saído da cabeça do modelo.
 *
 * Três fontes, cada uma lida do que o turno JÁ carrega:
 *  - `datasDasFerramentas`: o que `consultar_horarios` devolveu («Horários CONFIRMADOS com a clínica em … (AAAA-MM-DD): 08:00.») e a consulta que `agendar_consulta`/`remarcar_consulta`
 *    deixaram marcada, neste turno. NÃO entra o carimbo «Agenda consultada em …» (é o dia da consulta à agenda, não um horário) nem a data PEDIDA que não tinha vaga.
 *  - `dataDoBlocoDaConsulta` (Kommo): a consulta de pé que o prompt traz em `<consulta_do_paciente>` (a marcada que a franquia CONFIRMOU agora, ou o próximo agendamento da recepção);
 *    consulta vencida, desmarcada, não comparecida ou não confirmada não tem data em negrito no bloco e não entra.
 *  - `dataDaConsultaGravada` (CRM novo): `data_consulta` do cartão, só com a situação que ainda vai acontecer (Agendado, Confirmado, Remarcado).
 * Tudo puro: nada aqui lê banco, rede nem relógio.
 */

/** A consulta que existia ANTES do turno foi remarcada ou cancelada nele: a data velha (do bloco do prompt ou do cartão) não vale mais como lastro. */
const MUDOU = /^(?:Consulta remarcada de|Remarcada (?:de|para)|A CONSULTA NOVA ESTÁ MARCADA|Consulta de [^\n]{1,80}? cancelada\.)/;

/** O que os resultados das ferramentas DESTE turno sustentam. `agoraLocal` («AAAA-MM-DDTHH:mm», fuso da unidade) só serve à data sem ano que a marcação escreva. */
export function datasDasFerramentas(resultados: ReadonlyArray<string>, agoraLocal: string): string[] {
  const datas = new Set<string>();
  for (const r of resultados) {
    const t = String(r ?? '').trim();
    for (const h of horariosDoResultado(t)) datas.add(h.slice(0, 10));
    if (RESPOSTA_QUE_MARCA.test(t)) {
      const q = quandoDaMarcacao(t, agoraLocal);
      if (q) datas.add(q.slice(0, 10));
    }
  }
  return [...datas];
}

/** A data em negrito do bloco `<consulta_do_paciente>` («Consulta CONFIRMADA agora…: **20/10/2026 às 11:30**», «Próximo agendamento: … em **20/10/2026 às 11:30**»). Sem consulta de pé, nada. */
export function dataDoBlocoDaConsulta(prompt: string | null | undefined): string[] {
  if (!promptTemConsulta(prompt)) return [];
  const datas = new Set<string>();
  for (const m of blocoDaConsulta(prompt).matchAll(/\*\*(\d{2})\/(\d{2})\/(\d{4})(?: às \d{1,2}:\d{2})?\*\*/g)) datas.add(`${m[3]}-${m[2]}-${m[1]}`);
  return [...datas];
}

/** `data_consulta` do cartão do CRM novo, só se a situação ainda vai acontecer. Data que não existe ou situação outra: nada. */
export function dataDaConsultaGravada(attrs: Record<string, unknown> | null | undefined): string[] {
  const dia = lerData(attrs?.data_consulta);
  const situacao = typeof attrs?.situacao_consulta === 'string' ? attrs.situacao_consulta.trim() : '';
  return dia && SITUACOES_DE_CONSULTA_DE_PE.has(situacao) ? [dia.iso] : [];
}

/**
 * O lastro de UM turno, pronto para o guardrail: o que as ferramentas deste turno sustentam, mais a consulta de pé que o turno já carregava (o bloco do prompt no Kommo, `data_consulta` no CRM novo).
 * Se o turno remarcou ou cancelou, a consulta de antes sai (a agenda largou aquela data); ficam só as datas das ferramentas.
 */
export function lastroDoTurno(p: { resultados: ReadonlyArray<string>; agoraLocal: string; prompt?: string | null; attrs?: Record<string, unknown> | null }): string[] {
  const mudou = p.resultados.some((r) => MUDOU.test(String(r ?? '').trim()));
  return [...datasDasFerramentas(p.resultados, p.agoraLocal), ...(mudou ? [] : [...dataDoBlocoDaConsulta(p.prompt), ...dataDaConsultaGravada(p.attrs)])];
}
