/**
 * A QUALIFICAÇÃO GRAVADA PELO CÓDIGO (29/12/2026), atrás da chave `ia-barata-frente-sonnet-55`.
 *
 * Por que: `registra_qualificacao` é o que vira evento na Meta, e dependia de um modelo lembrar de chamar a ferramenta. Na bateria de 29/12 o
 * 5.5 + frente Haiku deixou Araguaína sem qualificação em 2 de 2; em produção o Haiku grava em 0,9% dos turnos que responde sozinho.
 *
 * No fim do turno, sem chamar modelo, e só quando o campo está VAZIO:
 *  - «Quente» só com a prova da régua (`regua-quente.ts`: marcou ou aceitou um horário oferecido);
 *  - «Morno» a partir da 2ª fala do paciente, se ele contou uma queixa ou a agenda foi consultada;
 *  - nunca «Frio» (a conversa está em andamento); nada para quem pediu para não receber, é de outra região, não é paciente ou já fechou.
 * O que alguém já gravou não é tocado. A única troca é o «Morno» que o próprio código pôs subir a «Quente» quando a prova aparece.
 */
import type { LeadFieldRule, Unit } from '@prisma/client';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { KommoClient, KommoLead } from '../services/kommo.service.js';
import { logger } from '../lib/logger.js';
import { pediuParaNaoReceber } from '../lib/nao-contatar.js';
import { prisma } from '../lib/prisma.js';
import { ehCampoQueixa, ehCampoRegiao } from '../lib/regiao-dor.js';
import { avaliarLead } from '../lib/regua-quente-leitura.js';
import type { VereditoDaRegua } from '../lib/regua-quente.js';
import { comPrazo } from '../lib/segurada-nao-some.js';
import { coergirValor } from './captura-unificada.js';
import { ehRegraDeQualificacao } from './carimbos-do-agendamento.js';
import { temQueixaClinica } from './rajada.js';
import { falasDoHistorico } from './repeticao.js';
import { gravarCampoDaRegra } from './tools.js';
import type { TraceRecorder } from './trace-recorder.js';

/** Começa por 🧾 para aparecer no passo a passo do simulador (e da bateria). */
export const PASSO_PELO_CODIGO = '🧾 Qualificação pelo código';
const MIN_FALAS = 2;

export interface Chamada {
  name: string;
  args?: Record<string, unknown>;
}

export interface SinaisDoTurno {
  /** O valor do campo no cartão; '' = vazio. */
  atual: string;
  /** O «Morno» que está no cartão foi posto por este código. */
  mornoDoCodigo: boolean;
  regua: VereditoDaRegua;
  falas: string[];
  /** Todas as chamadas de ferramenta da conversa e, à parte, as deste turno. */
  chamadas: Chamada[];
  doTurno: Chamada[];
  /** `toolName` da regra de qualificação e das regras de queixa e região da dor. */
  regraDeQualificacao: string;
  regrasDeQueixa: ReadonlySet<string>;
  etiquetas: string[];
  statusId: number;
}

export type Gravar = { valor: 'Quente' | 'Morno'; porque: string };

/** A ferramenta própria da regra, ou `registrar_campo` com o campo dela. */
const gravaUmDe = (c: Chamada, regras: ReadonlySet<string>): boolean =>
  regras.has(c.name) || (c.name === 'registrar_campo' && regras.has(String(c.args?.campo ?? '')));

const etiquetasDaChamada = (c: Chamada): string[] => {
  if (c.name !== 'aplicar_tag') return [];
  const v = c.args?.tags ?? c.args?.tag;
  return (Array.isArray(v) ? v : [v]).filter((t): t is string => typeof t === 'string');
};

/** Puro: o que o código grava neste fim de turno, ou null. */
export function decidirPeloCodigo(s: SinaisDoTurno): Gravar | null {
  if (s.statusId === 142 || s.statusId === 143) return null;
  if (s.chamadas.some((c) => c.name === 'marcar_nao_paciente')) return null;
  if (pediuParaNaoReceber([...s.etiquetas, ...s.chamadas.flatMap(etiquetasDaChamada)])) return null;
  if (!s.regua.quente && s.regua.porque.startsWith('fora da região')) return null;
  if (s.atual.trim()) {
    return s.mornoDoCodigo && s.regua.quente && /^\s*morno/i.test(s.atual) ? { valor: 'Quente', porque: s.regua.porque } : null;
  }
  // o modelo já tratou do campo neste turno: não se grava por cima
  if (s.doTurno.some((c) => gravaUmDe(c, new Set([s.regraDeQualificacao])))) return null;
  if (s.regua.quente) return { valor: 'Quente', porque: s.regua.porque };
  if (s.falas.length < MIN_FALAS) return null;
  if (s.falas.some(temQueixaClinica) || s.chamadas.some((c) => gravaUmDe(c, s.regrasDeQueixa))) return { valor: 'Morno', porque: 'conversou e contou a queixa' };
  if (s.chamadas.some((c) => c.name === 'consultar_horarios')) return { valor: 'Morno', porque: 'conversou e a agenda foi consultada' };
  return null;
}

export interface PedidoDeQualificacao {
  unit: Unit;
  leadId: number;
  kommo: KommoClient;
  recorder: TraceRecorder;
  tz: string;
  regras: LeadFieldRule[];
  mensagens: BaseMessage[];
}

const chamadasDe = (mensagens: BaseMessage[]): Chamada[] => mensagens.flatMap((m) => (AIMessage.isInstance(m) ? (m.tool_calls ?? []) : []));

async function qualificar(p: PedidoDeQualificacao): Promise<void> {
  const rule = p.regras.find((r) => ehRegraDeQualificacao(r.kommoFieldName));
  if (!rule || p.leadId <= 0) return;
  const lead: KommoLead = await p.kommo.getLead(p.leadId);
  const atual = String(lead.custom_fields_values?.find((c) => c.field_id === rule.kommoFieldId)?.values?.[0]?.value ?? '');
  let mornoDoCodigo = false;
  if (atual.trim()) {
    if (!/^\s*morno/i.test(atual)) return;
    mornoDoCodigo = !!(await prisma.executionStep.findFirst({
      where: { title: { startsWith: `${PASSO_PELO_CODIGO}: Morno` }, trace: { unitId: p.unit.id, leadId: String(p.leadId) } },
      select: { id: true },
    }));
    if (!mornoDoCodigo) return;
  }
  // histórico ilegível: sem saber da região nem da prova, não grava (o próximo turno tenta de novo)
  const regua = await avaliarLead(p.unit, p.leadId);
  if (!regua) return;
  const ultimaFala = p.mensagens.map((m) => m.getType()).lastIndexOf('human');
  const decisao = decidirPeloCodigo({
    atual,
    mornoDoCodigo,
    regua,
    falas: falasDoHistorico(p.mensagens)
      .filter((f) => f.papel === 'paciente' && f.texto && !/^\s*\[instru[cç][aã]o interna/i.test(f.texto))
      .map((f) => f.texto),
    chamadas: chamadasDe(p.mensagens),
    doTurno: chamadasDe(p.mensagens.slice(ultimaFala + 1)),
    regraDeQualificacao: rule.toolName,
    regrasDeQueixa: new Set(p.regras.filter((r) => ehCampoQueixa(r.kommoFieldName) || ehCampoRegiao(r.kommoFieldName)).map((r) => r.toolName)),
    etiquetas: (lead._embedded?.tags ?? []).map((t) => t.name),
    statusId: lead.status_id,
  });
  if (!decisao) return;
  const valor = coergirValor(rule, decisao.valor);
  if (!valor.ok) return;
  const resultado = await gravarCampoDaRegra({ rule: { ...rule, updatesLeadTitle: false }, kommo: p.kommo, recorder: p.recorder, tz: p.tz, leadId: p.leadId, value: valor.valor, unit: p.unit });
  if (!resultado.startsWith('OK')) return;
  await p.recorder.step({ kind: 'THINKING', title: `${PASSO_PELO_CODIGO}: ${decisao.valor} (${decisao.porque})`, payload: { leadId: p.leadId } });
}

/** Nunca lança e não segura o turno além do prazo. */
export async function qualificarPeloCodigo(p: PedidoDeQualificacao): Promise<void> {
  await comPrazo(async () => {
    try {
      await qualificar(p);
    } catch (err) {
      logger.warn({ err: String(err), leadId: p.leadId, unit: p.unit.slug }, 'qualificação pelo código falhou');
    }
  });
}
