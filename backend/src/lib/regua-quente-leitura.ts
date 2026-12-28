/**
 * A régua do «Quente» (`regua-quente.ts`) ligada ao banco e ao Kommo. Chave `regua-quente` por unidade, nasce DESLIGADA; «seco» só anota.
 *
 * São duas portas: a escrita do modelo (`aplicarReguaNaEscrita`, chamada por `gravarCampoDaRegra`) e o fim do turno
 * (`subirQuemProvouDepois`): quem a régua segurou em «Morno» e depois aceitou horário sobe a «Quente» sem depender de o modelo chamar a ferramenta
 * de novo (medido em 14 dias: sem isto, bem menos «Quente» passariam). Sobe UMA vez e nunca desce ninguém.
 */
import type { LeadFieldRule, Unit } from '@prisma/client';
import { coergirValor } from '../agent/captura-unificada.js';
import { ehRegraDeQualificacao } from '../agent/carimbos-do-agendamento.js';
import { syncRecorderSequence, TraceRecorder } from '../agent/trace-recorder.js';
import type { KommoClient, KommoFieldType, KommoLead } from '../services/kommo.service.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { aguardarMarcacaoDaIa } from './marcacao-da-ia-no-turno.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { comPrazo } from './segurada-nao-some.js';
import { PREFIXOS_DE_PASSO } from './qualificacao-por-sinal.js';
import { avaliarQuente, ID_REGUA_QUENTE, type TurnoDaRegua, type VereditoDaRegua } from './regua-quente.js';

export const PASSO_SEGUROU = 'Régua do Quente: gravado Morno';
export const PASSO_SUBIU = 'Régua do Quente: subiu para Quente';
export const PASSO_SECO_SEGURA = 'SECO: a régua do Quente gravaria Morno';
export const PASSO_SECO_ACEITA = 'SECO: a régua do Quente aceitaria Quente';
const JANELA_DIAS = 45;
const inicioDaJanela = () => new Date(Date.now() - JANELA_DIAS * 86_400_000);

export function reguaQuenteEstado(slug: string | null | undefined): Estado {
  return slug ? estadoDaAutomacao(slug, ID_REGUA_QUENTE, process.env.REGUA_QUENTE_SLUGS) : 'desligado';
}

interface LinhaDeTrace {
  id?: string;
  input: unknown;
  iaDecision: unknown;
  createdAt: Date;
  steps: Array<{ kind: string; title: string; payload: unknown }>;
}

/** As falas do paciente nos três formatos de `input`: webhook do Kommo (`message.add[]`), salesbot (`message` texto) e turnos refeitos (`textos[]`). */
function falasDaEntrada(input: unknown): unknown[] {
  const i = (input ?? {}) as { message?: unknown; textos?: unknown };
  if (typeof i.message === 'string') return [i.message];
  const add = (i.message as { add?: Array<{ text?: unknown; type?: string }> } | undefined)?.add;
  if (Array.isArray(add)) return add.filter((m) => (m.type ?? 'incoming') === 'incoming').map((m) => m.text);
  return Array.isArray(i.textos) ? i.textos : [];
}

const TRANSCRICAO = /^Áudio (\d+\/\d+ )?transcrito/;
const AGRUPADA = '__coalesced_into__:';
const SEGURADA = '⏭ Resposta segurada';

export function montarTurnos(linhas: LinhaDeTrace[], tz: string): TurnoDaRegua[] {
  const dois = (n: number) => String(n).padStart(2, '0');
  const porId = new Map<string, TurnoDaRegua>();
  const agrupadas: Array<{ dono: string; turno: TurnoDaRegua }> = [];
  const turnos = linhas.map((l) => {
    const carga = (p: unknown) => (p ?? {}) as { value?: unknown; transcript?: unknown };
    const falas = [
      ...falasDaEntrada(l.input),
      ...l.steps.filter((s) => TRANSCRICAO.test(s.title)).map((s) => carga(s.payload).transcript),
    ].filter((t): t is string => typeof t === 'string' && t.trim() !== '');
    const p = partesNoFuso(l.createdAt, tz);
    const decisao = typeof l.iaDecision === 'string' ? l.iaDecision : null;
    const turno: TurnoDaRegua = {
      falas,
      // `__paused__`, `__out_of_hours__`…: marcador, não é a Sofia falando
      // resposta segurada não chegou ao paciente: não é oferta
      semSofia: !!decisao?.startsWith('__') && !decisao.startsWith(AGRUPADA),
      resposta: decisao && !decisao.startsWith('__') && !l.steps.some((s) => s.title.startsWith(SEGURADA)) ? decisao : null,
      passos: l.steps.map((s) => {
        const v = carga(s.payload).value;
        return { kind: s.kind, title: s.title, valor: typeof v === 'string' ? v : null };
      }),
      quando: `${p.ano}-${dois(p.mes)}-${dois(p.dia)}T${dois(p.hora)}:${dois(p.min)}`,
    };
    if (l.id) porId.set(l.id, turno);
    if (decisao?.startsWith(AGRUPADA)) agrupadas.push({ dono: decisao.slice(AGRUPADA.length), turno });
    return turno;
  });
  // rajada: a fala agrupada é do turno que respondeu por ela
  for (const { dono, turno } of agrupadas) porId.get(dono)?.falas.push(...turno.falas.splice(0));
  return turnos;
}

async function carregarTurnos(unit: Unit, leadId: number): Promise<TurnoDaRegua[]> {
  const linhas = await prisma.executionTrace.findMany({
    where: { unitId: unit.id, leadId: String(leadId), createdAt: { gte: inicioDaJanela() } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      input: true,
      iaDecision: true,
      createdAt: true,
      steps: {
        where: {
          OR: [...PREFIXOS_DE_PASSO, 'Decisão: registra_cidade', 'Decisão: registra_motivo_perda', 'Áudio ', SEGURADA, 'Régua do Quente:'].map((p) => ({
            title: { startsWith: p },
          })),
        },
        orderBy: { sequence: 'asc' },
        select: { kind: true, title: true, payload: true },
      },
    },
  });
  return montarTurnos(linhas, fusoDaUnidade(unit));
}

/** O veredito da régua para o lead; null se o histórico não pôde ser lido (aí vale o que o chamador ia fazer). */
export async function avaliarLead(unit: Unit, leadId: number): Promise<VereditoDaRegua | null> {
  try {
    return avaliarQuente(unit.slug, await carregarTurnos(unit, leadId));
  } catch (err) {
    logger.warn({ err: String(err), leadId, unit: unit.slug }, `${ID_REGUA_QUENTE}: não consegui ler a conversa`);
    return null;
  }
}

/** O preenchimento automático não tem turno: o passo vai no último rastro do lead (o «segurou» é o que deixa um turno seguinte subir). Nunca lança. */
export async function anotarNoRastro(unit: Unit, leadId: number, titulo: string): Promise<void> {
  try {
    const t = await prisma.executionTrace.findFirst({ where: { unitId: unit.id, leadId: String(leadId) }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (!t) return;
    const recorder = new TraceRecorder(t.id, unit.id);
    await syncRecorderSequence(recorder, t.id);
    await recorder.step({ kind: 'THINKING', title: titulo, payload: { leadId } });
  } catch (err) {
    logger.warn({ err: String(err), leadId }, `${ID_REGUA_QUENTE}: não consegui anotar no rastro`);
  }
}

const valorNoCartao = (lead: KommoLead, fieldId: number): string =>
  String(lead.custom_fields_values?.find((c) => c.field_id === fieldId)?.values?.[0]?.value ?? '');

export type DecisaoDaEscrita =
  | { acao: 'gravar'; valor: string | number | string[] }
  /** a régua segurou: grava «Morno» */
  | { acao: 'segurar'; valor: string; porque: string }
  /** não há prova, mas o cartão JÁ está Quente (equipe ou agendamento): não se desce ninguém */
  | { acao: 'nao-gravar'; porque: string };

export async function aplicarReguaNaEscrita(a: {
  unit: Unit;
  rule: LeadFieldRule;
  value: string | number | string[];
  leadId: number;
  kommo: Pick<KommoClient, 'getLead'>;
  recorder: TraceRecorder;
}): Promise<DecisaoDaEscrita> {
  const passa: DecisaoDaEscrita = { acao: 'gravar', valor: a.value };
  const estado = reguaQuenteEstado(a.unit.slug);
  if (estado === 'desligado' || !ehRegraDeQualificacao(a.rule.kommoFieldName) || !/^\s*quente/i.test(String(a.value))) return passa;
  const v = await avaliarLead(a.unit, a.leadId);
  const morno = coergirValor(a.rule, 'Morno');
  if (!v || !morno.ok) return passa;
  // o modelo grava «Quente» e chama `agendar_consulta` na mesma volta: a marcação em curso ainda não está no histórico
  const prova = v.quente ? v.porque : (await aguardarMarcacaoDaIa(a.recorder.traceId)) ? 'marcação da IA no mesmo turno' : null;
  if (prova) {
    // no «só no papel» o aceite também fica anotado: é o que permite medir a precisão antes de ligar
    if (estado === 'seco') await a.recorder.step({ kind: 'THINKING', title: `${PASSO_SECO_ACEITA} (${prova})`, payload: { leadId: a.leadId } });
    return passa;
  }
  let atual: string;
  try {
    atual = valorNoCartao(await a.kommo.getLead(a.leadId), a.rule.kommoFieldId);
  } catch (err) {
    if (estado === 'seco') return passa;
    logger.warn({ err: String(err), leadId: a.leadId }, `${ID_REGUA_QUENTE}: não li o cartão — nada gravado`);
    return { acao: 'nao-gravar', porque: 'não consegui ler o cartão' };
  }
  if (estado === 'seco') {
    // cartão que já está Quente a régua ligada não mudaria: não conta como segurado na medição
    if (!/^\s*quente/i.test(atual)) await a.recorder.step({ kind: 'THINKING', title: `${PASSO_SECO_SEGURA} (${v.porque})`, payload: { leadId: a.leadId } });
    return passa;
  }
  if (/^\s*quente/i.test(atual)) return { acao: 'nao-gravar', porque: 'o cartão já está Quente' };
  await a.recorder.step({ kind: 'THINKING', title: `${PASSO_SEGUROU} (${v.porque})`, payload: { leadId: a.leadId, pedido: a.value } });
  return { acao: 'segurar', valor: String(morno.valor), porque: v.porque };
}

/** Fim do turno: sobe a «Quente» quem a régua segurou e agora tem a prova. Só age no cartão que continua «Morno». Nunca lança e não segura o turno além do prazo. */
export async function subirQuemProvouDepois(a: Subida): Promise<boolean> {
  return (await comPrazo((prazo) => subir(a, prazo))) ?? false;
}

interface Subida {
  unit: Unit;
  leadId: number;
  kommo: Pick<KommoClient, 'getLead' | 'setLeadCustomFieldValue'>;
  recorder: TraceRecorder;
}

async function subir(a: Subida, prazo: { expirou: boolean }): Promise<boolean> {
  if (a.leadId <= 0 || reguaQuenteEstado(a.unit.slug) !== 'ligado') return false;
  try {
    // consulta curta antes: quase nenhum lead foi segurado, e ler 45 dias de histórico a cada turno é caro
    const segurado = await prisma.executionStep.findFirst({
      where: { title: { startsWith: PASSO_SEGUROU }, trace: { unitId: a.unit.id, leadId: String(a.leadId), createdAt: { gte: inicioDaJanela() } } },
      select: { id: true },
    });
    if (!segurado) return false;
    const turnos = await carregarTurnos(a.unit, a.leadId);
    const passos = turnos.flatMap((t) => t.passos);
    if (passos.some((p) => p.title.startsWith(PASSO_SUBIU))) return false;
    const v = avaliarQuente(a.unit.slug, turnos);
    if (!v.quente) return false;
    const rule = (await prisma.leadFieldRule.findMany({ where: { unitId: a.unit.id, enabled: true } })).find((r) => ehRegraDeQualificacao(r.kommoFieldName));
    if (!rule) return false;
    const quente = coergirValor(rule, 'Quente');
    if (!quente.ok || !/^\s*morno/i.test(valorNoCartao(await a.kommo.getLead(a.leadId), rule.kommoFieldId))) return false;
    if (prazo.expirou) return false;
    const enums = (rule.kommoFieldEnums as Array<{ id: number; value: string }> | null) ?? [];
    await a.kommo.setLeadCustomFieldValue(a.leadId, rule.kommoFieldId, rule.kommoFieldType as KommoFieldType, quente.valor, enums);
    await a.recorder.step({ kind: 'KOMMO_ACTION', title: `${PASSO_SUBIU} (${v.porque})`, payload: { leadId: a.leadId } });
    return true;
  } catch (err) {
    logger.warn({ err: String(err), leadId: a.leadId, unit: a.unit.slug }, `${ID_REGUA_QUENTE}: não consegui reavaliar`);
    return false;
  }
}
