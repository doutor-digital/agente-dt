/**
 * FIGURA AO PACIENTE QUE NÃO RESPONDEU A SAUDAÇÃO (pedido da Dra. Luana, Salto + Tatuí, 14/12/2026, 14:49: «essa mesma imagem» nas duas, saindo
 * sozinha 30 min depois da saudação para quem NÃO respondeu; aprovado pelo João às 14:56, opção (a)).
 *
 * CHAVE `figura-lead-mudo` (por unidade; env `FIGURA_LEAD_MUDO_SLUGS`, padrão DESLIGADA: sem linha em `unit_automacoes` nada muda na rede).
 * Tem «só no papel»: registra «mandaria» na tela de Automações e não toca no paciente.
 *
 * O QUE FAZ: a cada 5 min, por unidade ligada, acha no banco as conversas do Kommo com fala do paciente nas últimas 24 h e confere a conversa
 * OFICIAL do Kommo (a mesma que a Sofia lê). Dispara o robô da figura (POST /api/v4/bots/<id>/run, a mesma chamada do disparo manual de Tatuí,
 * `tatui-figura-leads-0812.py`) quando a conversa INTEIRA é: um bloco do paciente (1 ou mais mensagens seguidas) → a saudação da Sofia (1 ou mais
 * falas dela ou de robô) → silêncio do paciente há pelo menos `minutos` (30) desde a ÚLTIMA fala da saudação. UMA VEZ POR CARTÃO, PARA SEMPRE: a
 * marca é uma linha em `execution_traces` com id `figura-lead-mudo-<unit_id>-<lead_id>` (chave primária), gravada ANTES do disparo — duas
 * réplicas, dois deploys ou duas varreduras seguidas não mandam duas.
 *
 * NÃO DISPARA (do barato ao caro): unidade em pausa; cartão já marcado; pausa com data no cartão (`lead_pausas`); cartão fora da etapa
 * configurada (EM QUALIFICAÇÃO: ganho, perdido, tratamento e qualquer outra etapa ficam de fora); caixinha «Pausar IA» marcada; (opção
 * `soAnuncio`, padrão desligada) cartão sem prova de anúncio pago; conversa em que o paciente respondeu, em que a equipe falou, que começou por
 * nós (disparo/modelo), que já tem imagem ou arquivo nosso (a figura manual de Tatuí), com mais de um bloco do paciente, ou cuja última fala do
 * paciente passou de 23 h (a janela de 24 h do WhatsApp, com folga); número interno, não-paciente marcado, ou paciente da franquia (tratamento em
 * andamento, consulta futura, já é paciente) — a mesma conferência da cutucada (`porQueAFranquiaSeguraComDeps`), que NA DÚVIDA não manda.
 * SEM RETROATIVO: só olha fala do paciente das últimas 24 h e saudação de até 3 h (`SAUDACAO_MAX_MS`): ligar a chave não dispara para quem foi saudado de manhã.
 * NÃO depende da régua (`follow_up_enabled`, desligada em Salto e Tatuí) nem de o cartão ter vindo de anúncio (a Luana pediu para todos).
 *
 * ERRO DO KOMMO = LOGA E SEGUE. Todas as chamadas usam o cliente SEM o freio global (lição do #778: um 403/429 aqui não pode calar a rede
 * por 30 s). Kommo que RECUSOU o disparo (4xx) solta a marca e tenta de novo na varredura seguinte, até 3 vezes; 5xx ou disparo sem
 * resposta (pode ter saído) mantém a marca e não repete — duas figuras ao paciente é pior que uma perdida.
 *
 * Cada disparo grava no histórico da conversa no nosso banco (quando ela existe) uma fala da Sofia «[Imagem enviada pela clínica: …]», para a
 * Sofia entender a resposta do paciente à figura.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, recarregarAutomacoes, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { emPausa } from './pausa-unidade.js';
import { leadPausadoPorJanela } from './pausa-lead.js';
import { campoMarcado } from './follow-up-worker.js';
import { porQueAFranquiaSeguraComDeps } from './cutucada-apos-equipe-worker.js';
import { lerAnuncioDoLead, veioDeAnuncio } from '../agent/anuncio-de-origem.js';
import { createKommoClientSemFreio, type KommoClient, type KommoLead } from '../services/kommo.service.js';
import { mensagensOficiaisDaUnidade, type MensagemOficial } from '../services/kommo-talks.service.js';

export const ID_FIGURA = 'figura-lead-mudo';

export interface ConfigDaFigura {
  /** O robô do Kommo da unidade que manda SÓ a imagem (sem gatilho; o worker é quem chama). */
  robo: number;
  /** A etapa onde o cartão tem de estar (EM QUALIFICAÇÃO da conta). */
  etapa: number;
  /** Silêncio do paciente depois da saudação antes da figura. */
  minutos: number;
  /** Só para cartão com prova de anúncio pago. Padrão desligado (a Luana pediu para todos). */
  soAnuncio: boolean;
}

/** Salto e Tatuí (14/12/2026). Outra unidade: env `FIGURA_LEAD_MUDO_CONFIG` = JSON `{ "<slug>": { "robo": 1, "etapa": 2, "minutos": 30 } }` (soma a esta). */
export const CONFIG_PADRAO: Readonly<Record<string, ConfigDaFigura>> = {
  'doutor-hernia-tatui': { robo: 23517, etapa: 113020319, minutos: 30, soAnuncio: false },
  'doutor-hernia-salto': { robo: 24927, etapa: 113199863, minutos: 30, soAnuncio: false },
};

const inteiroPositivo = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/** A configuração da unidade, ou null (sem configuração a unidade não dispara, mesmo com a chave ligada). JSON inválido no env = só o padrão. */
export function configDaFigura(slug: string, raw: string | undefined = process.env.FIGURA_LEAD_MUDO_CONFIG): ConfigDaFigura | null {
  let doEnv: unknown = null;
  if (raw?.trim()) {
    try {
      doEnv = (JSON.parse(raw) as Record<string, unknown>)?.[slug] ?? null;
    } catch {
      doEnv = null;
    }
  }
  const base = CONFIG_PADRAO[slug];
  if (doEnv && typeof doEnv === 'object') {
    const o = doEnv as Record<string, unknown>;
    const robo = inteiroPositivo(o.robo) ?? base?.robo ?? null;
    const etapa = inteiroPositivo(o.etapa) ?? base?.etapa ?? null;
    if (robo && etapa) {
      return { robo, etapa, minutos: inteiroPositivo(o.minutos) ?? base?.minutos ?? 30, soAnuncio: o.soAnuncio === true || (o.soAnuncio === undefined && !!base?.soAnuncio) };
    }
  }
  return base ? { ...base } : null;
}

export const estadoDaFigura = (slug: string, raw: string | undefined = process.env.FIGURA_LEAD_MUDO_SLUGS): Estado => estadoDaAutomacao(slug, ID_FIGURA, raw);

/** Só olha fala do paciente desta idade para cá: ligar a chave não dispara para a conversa de ontem. */
export const IDADE_MAXIMA_MS = 24 * 3_600_000;
/** A janela de 24 h do WhatsApp, com 1 h de folga: depois disso o robô não entregaria texto livre/imagem. */
export const JANELA_WHATSAPP_MS = 23 * 3_600_000;
/**
 * Saudação mais velha que isto não ganha a figura: o pedido é «30 min depois», não «20 h depois, de madrugada» — ligar a chave (ou voltar de
 * uma queda do worker) não manda para quem foi saudado de manhã. Folga para um deploy ou uma varredura atrasada.
 */
export const SAUDACAO_MAX_MS = 3 * 3_600_000;
/** Anexo nosso que já é «a figura» (ou outro material): a conversa não é mais a de quem só recebeu a saudação. */
const ANEXOS_DE_MATERIAL = /^(picture|image|photo|file|document|video)$/i;

export type DecisaoDaConversa =
  | { tipo: 'disparar'; saudacaoEm: Date; pacienteEm: Date }
  | { tipo: 'esperar'; ate: Date; motivo: string }
  | { tipo: 'nunca'; motivo: string };

/**
 * PURA: a conversa oficial é «um bloco do paciente + a saudação + silêncio de `minutos`»?
 * `nunca` = esta conversa não vira caso enquanto o paciente não escrever de novo (e aí ela já tem dois blocos); `esperar` = pode virar.
 */
export function decidirPelaConversa(msgs: ReadonlyArray<Pick<MensagemOficial, 'direcao' | 'autor' | 'em' | 'anexo'>>, agora: Date, minutos: number): DecisaoDaConversa {
  const ordenadas = [...msgs].sort((a, b) => a.em.getTime() - b.em.getTime());
  const daqui5 = new Date(agora.getTime() + 5 * 60_000);
  if (!ordenadas.length) return { tipo: 'esperar', ate: daqui5, motivo: 'conversa oficial vazia (o Kommo ainda não mostrou)' };
  if (ordenadas[0].direcao === 'saida') return { tipo: 'nunca', motivo: 'a conversa começou por nós (disparo, modelo ou robô), não pela fala do paciente' };
  const primeiraSaida = ordenadas.findIndex((m) => m.direcao === 'saida');
  if (primeiraSaida < 0) return { tipo: 'esperar', ate: daqui5, motivo: 'a Sofia ainda não saudou' };
  const bloco = ordenadas.slice(0, primeiraSaida);
  const depois = ordenadas.slice(primeiraSaida);
  if (depois.some((m) => m.direcao === 'entrada')) return { tipo: 'nunca', motivo: 'o paciente respondeu depois da saudação' };
  if (depois.some((m) => m.autor === 'equipe')) return { tipo: 'nunca', motivo: 'a equipe falou na conversa' };
  if (depois.some((m) => m.anexo && ANEXOS_DE_MATERIAL.test(m.anexo.tipo))) return { tipo: 'nunca', motivo: 'já recebeu imagem ou arquivo nosso' };
  const pacienteEm = bloco[bloco.length - 1].em;
  if (agora.getTime() - pacienteEm.getTime() >= JANELA_WHATSAPP_MS) return { tipo: 'nunca', motivo: 'fora da janela de 24 h do WhatsApp' };
  const saudacaoEm = depois[depois.length - 1].em;
  if (agora.getTime() - saudacaoEm.getTime() > SAUDACAO_MAX_MS) return { tipo: 'nunca', motivo: 'a saudação já passou de 3 h (sem retroativo)' };
  const libera = saudacaoEm.getTime() + minutos * 60_000;
  if (agora.getTime() < libera) return { tipo: 'esperar', ate: new Date(libera), motivo: `ainda não deu ${minutos} min da saudação` };
  return { tipo: 'disparar', saudacaoEm, pacienteEm };
}

// ─── o mundo (trocável no teste) ──────────────────────────────────────────────────────────────

/** Um cartão com fala do paciente na janela (a mais recente dele no nosso banco). */
export interface CandidataDaFigura {
  leadId: number;
  ultimaDoPacienteEm: Date;
}

export type ResultadoDoDisparo = { ok: true } | { ok: false; recusado: boolean; erro: string };

export interface DepsDaFigura {
  agora: () => Date;
  unidadeEmPausaAgora: (unit: Unit) => Promise<boolean>;
  candidatas: (unit: Unit, de: Date) => Promise<CandidataDaFigura[]>;
  jaDisparados: (unitId: string, leadIds: number[]) => Promise<Set<number>>;
  leadPausadoPorJanela: (unitId: string, leadId: number) => Promise<boolean>;
  getLead: (unit: Unit, leadId: number) => Promise<KommoLead>;
  oficiais: (unit: Unit, leadId: number) => Promise<MensagemOficial[]>;
  /** motivo para NÃO mandar (franquia, número interno, não-paciente), ou null */
  porQueAFranquiaSegura: (unit: Unit, lead: KommoLead) => Promise<string | null>;
  /** A chave está LIGADA agora? Relê do banco (desligar na tela vale na hora). */
  chaveLigadaAgora: (unit: Unit) => Promise<boolean>;
  gravarMarca: (unit: Unit, leadId: number, dados: Record<string, unknown>) => Promise<'criada' | 'ja_existia' | 'erro'>;
  soltarMarca: (unit: Unit, leadId: number) => Promise<void>;
  disparar: (unit: Unit, robo: number, leadId: number) => Promise<ResultadoDoDisparo>;
  gravarNaConversa: (unit: Unit, leadId: number) => Promise<void>;
  simular: (unit: Unit, leadId: number, acao: 'mandaria' | 'pularia', motivo: string) => void;
}

export interface ResumoDaFigura {
  unit: string;
  seco: boolean;
  candidatos: number;
  lidas: number;
  pulados: Record<string, number>;
  mandaria: number;
  disparados: number;
  erros: number;
}

/** Leituras de conversa no Kommo por unidade e varredura (1 + N chamadas cada). */
export const MAX_LEITURAS = 30;
/** Disparos por unidade e varredura: ligar a chave não solta uma rajada. */
export const MAX_DISPAROS = 10;
const TENTATIVAS_DE_DISPARO = 3;
const RELER_APOS_MS = 30 * 60_000;

/** `unit:lead` → o que já se sabe (até quando não precisa reler; `nunca` vale enquanto a última fala do paciente no banco for a mesma). */
const visto = new Map<string, { ultimaDoPaciente: number; ate: number }>();
const tentativas = new Map<string, number>();

export function _limparMemoriaDaFigura(): void {
  visto.clear();
  tentativas.clear();
}

function lembrar(chave: string, cand: CandidataDaFigura, ate: number): void {
  if (visto.size > 20_000) visto.clear();
  visto.set(chave, { ultimaDoPaciente: cand.ultimaDoPacienteEm.getTime(), ate });
}

const conta = (r: Record<string, number>, motivo: string) => {
  r[motivo] = (r[motivo] ?? 0) + 1;
};

export async function varrerFigura(unit: Unit, estado: Exclude<Estado, 'desligado'>, cfg: ConfigDaFigura, deps: DepsDaFigura): Promise<ResumoDaFigura> {
  const seco = estado === 'seco';
  const resumo: ResumoDaFigura = { unit: unit.slug, seco, candidatos: 0, lidas: 0, pulados: {}, mandaria: 0, disparados: 0, erros: 0 };
  if (await deps.unidadeEmPausaAgora(unit)) return resumo;
  const agora = deps.agora();
  const brutas = await deps.candidatas(unit, new Date(agora.getTime() - IDADE_MAXIMA_MS));
  // a mais antiga primeiro: quem espera há mais tempo não perde a vez para quem acabou de chegar
  const cands = [...brutas].sort((a, b) => a.ultimaDoPacienteEm.getTime() - b.ultimaDoPacienteEm.getTime());
  resumo.candidatos = cands.length;
  if (!cands.length) return resumo;
  const ja = await deps.jaDisparados(unit.id, cands.map((c) => c.leadId));
  /** disparos TENTADOS nesta varredura (o teto conta também os que falharam) */
  let tentados = 0;

  for (const cand of cands) {
    const leadId = cand.leadId;
    const chave = `${unit.id}:${leadId}`;
    if (ja.has(leadId)) { conta(resumo.pulados, 'já recebeu'); continue; }
    // o paciente falou há menos de `minutos`: a saudação é ainda mais nova
    if (agora.getTime() - cand.ultimaDoPacienteEm.getTime() < cfg.minutos * 60_000) { conta(resumo.pulados, 'paciente falou agora há pouco'); continue; }
    const memo = visto.get(chave);
    if (memo && memo.ultimaDoPaciente === cand.ultimaDoPacienteEm.getTime() && memo.ate > agora.getTime()) { conta(resumo.pulados, 'já conferido'); continue; }
    if (resumo.lidas >= MAX_LEITURAS) { conta(resumo.pulados, 'teto de leituras da varredura'); continue; }

    try {
      if (await deps.leadPausadoPorJanela(unit.id, leadId)) {
        conta(resumo.pulados, 'pausa com data no cartão');
        lembrar(chave, cand, agora.getTime() + RELER_APOS_MS);
        continue;
      }
      resumo.lidas++;
      const lead = await deps.getLead(unit, leadId);
      if (lead.status_id !== cfg.etapa) {
        conta(resumo.pulados, 'fora da etapa');
        lembrar(chave, cand, agora.getTime() + RELER_APOS_MS);
        continue;
      }
      const pausaId = unit.kommoPausedFieldId;
      if (pausaId && campoMarcado(lead.custom_fields_values?.find((f) => f.field_id === pausaId)?.values?.[0]?.value)) {
        conta(resumo.pulados, 'Pausar IA marcado');
        lembrar(chave, cand, agora.getTime() + RELER_APOS_MS);
        continue;
      }
      if (cfg.soAnuncio) {
        const campos = lead.custom_fields_values ?? [];
        const anuncio = lerAnuncioDoLead(campos, (n) => campos.find((f) => (f.field_name ?? '').trim() === n)?.field_id ?? null);
        if (!veioDeAnuncio(anuncio)) {
          conta(resumo.pulados, 'não veio de anúncio');
          lembrar(chave, cand, Number.POSITIVE_INFINITY);
          continue;
        }
      }
      const d = decidirPelaConversa(await deps.oficiais(unit, leadId), agora, cfg.minutos);
      if (d.tipo === 'nunca') {
        conta(resumo.pulados, d.motivo);
        lembrar(chave, cand, Number.POSITIVE_INFINITY);
        continue;
      }
      if (d.tipo === 'esperar') {
        conta(resumo.pulados, d.motivo);
        lembrar(chave, cand, d.ate.getTime());
        continue;
      }
      const segura = await deps.porQueAFranquiaSegura(unit, lead);
      if (segura) {
        conta(resumo.pulados, 'franquia/número segurou');
        if (seco) deps.simular(unit, leadId, 'pularia', segura);
        lembrar(chave, cand, agora.getTime() + 2 * RELER_APOS_MS);
        continue;
      }
      if (seco) {
        resumo.mandaria++;
        deps.simular(unit, leadId, 'mandaria', `figura (robô ${cfg.robo}) ${cfg.minutos} min depois da saudação sem resposta`);
        lembrar(chave, cand, agora.getTime() + 2 * RELER_APOS_MS);
        continue;
      }
      if (tentados >= MAX_DISPAROS) { conta(resumo.pulados, 'teto de disparos da varredura'); continue; }
      if (!(await deps.chaveLigadaAgora(unit))) return resumo;
      const marca = await deps.gravarMarca(unit, leadId, {
        robo: cfg.robo,
        saudacaoEm: d.saudacaoEm.toISOString(),
        pacienteEm: d.pacienteEm.toISOString(),
        minutos: cfg.minutos,
      });
      if (marca === 'ja_existia') { conta(resumo.pulados, 'já recebeu'); continue; }
      if (marca === 'erro') { resumo.erros++; continue; }
      tentados++;
      const r = await deps.disparar(unit, cfg.robo, leadId);
      if (r.ok) {
        resumo.disparados++;
        tentativas.delete(chave);
        logger.info({ unit: unit.slug, leadId, robo: cfg.robo, saudacaoEm: d.saudacaoEm.toISOString() }, 'figura-lead-mudo: robô da figura disparado');
        await deps.gravarNaConversa(unit, leadId).catch((err) =>
          logger.warn({ err: String(err), unit: unit.slug, leadId }, 'figura-lead-mudo: disparei, mas não gravei a fala no banco'),
        );
        continue;
      }
      resumo.erros++;
      const n = (tentativas.get(chave) ?? 0) + 1;
      tentativas.set(chave, n);
      if (r.recusado && n < TENTATIVAS_DE_DISPARO) {
        // o Kommo respondeu com erro: nada saiu — solta a marca e tenta na próxima varredura
        await deps.soltarMarca(unit, leadId).catch((err) => logger.warn({ err: String(err), unit: unit.slug, leadId }, 'figura-lead-mudo: não soltei a marca'));
        logger.warn({ unit: unit.slug, leadId, robo: cfg.robo, erro: r.erro, tentativa: n }, 'figura-lead-mudo: o Kommo recusou o disparo — tento de novo na próxima varredura');
      } else {
        logger.error({ unit: unit.slug, leadId, robo: cfg.robo, erro: r.erro, tentativa: n }, 'figura-lead-mudo: disparo sem confirmação (ou recusado 3 vezes) — a marca FICA, não repete');
      }
    } catch (err) {
      // erro do Kommo ou do banco neste cartão: loga e segue para o próximo
      resumo.erros++;
      logger.warn({ err: String(err).slice(0, 300), unit: unit.slug, leadId }, 'figura-lead-mudo: falhei neste cartão — sigo');
      lembrar(chave, cand, agora.getTime() + 10 * 60_000);
    }
  }
  return resumo;
}

// ─── as leituras e escritas reais ─────────────────────────────────────────────────────────────

export const idDaMarcaDaFigura = (unitId: string, leadId: number): string => `${ID_FIGURA}-${unitId}-${leadId}`;

/** O texto que fica no NOSSO histórico (a Sofia lê): o paciente pode responder à figura. */
export const FALA_DA_FIGURA_NO_HISTORICO = '[Imagem enviada pela clínica: figura «Me diga onde dói», para o paciente mostrar onde sente dor]';

const MAX_MENSAGENS_LIDAS = 1000;

/**
 * Cartões com fala do paciente desde `de`, pelo nosso banco (a Sofia grava toda fala que recebe). NÃO é o `candidatasDoBanco` do alerta de
 * «sem resposta»: aquele descarta justamente a conversa que a Sofia respondeu, que é o caso aqui. Quem decide é a conversa oficial do Kommo.
 */
export async function candidatasDaFiguraNoBanco(unit: Unit, de: Date): Promise<CandidataDaFigura[]> {
  const msgs = await prisma.message.findMany({
    where: { role: 'user', createdAt: { gte: de }, conversation: { unitId: unit.id, channel: 'kommo_chat' } },
    orderBy: { createdAt: 'desc' },
    take: MAX_MENSAGENS_LIDAS,
    select: { createdAt: true, conversation: { select: { leadId: true } } },
  });
  const porLead = new Map<number, Date>();
  for (const m of msgs) {
    const leadId = Number(m.conversation.leadId);
    if (!Number.isFinite(leadId) || leadId <= 0 || porLead.has(leadId)) continue;
    porLead.set(leadId, m.createdAt); // a 1ª vista é a mais recente (ordem decrescente)
  }
  return [...porLead].map(([leadId, ultimaDoPacienteEm]) => ({ leadId, ultimaDoPacienteEm }));
}

async function jaDisparadosNoBanco(unitId: string, leadIds: number[]): Promise<Set<number>> {
  if (!leadIds.length) return new Set();
  const linhas = await prisma.executionTrace.findMany({
    where: { id: { in: leadIds.map((l) => idDaMarcaDaFigura(unitId, l)) } },
    select: { leadId: true },
  });
  return new Set(linhas.map((l) => Number(l.leadId)));
}

async function gravarMarcaNoBanco(unit: Unit, leadId: number, dados: Record<string, unknown>): Promise<'criada' | 'ja_existia' | 'erro'> {
  const id = idDaMarcaDaFigura(unit.id, leadId);
  try {
    await prisma.executionTrace.create({
      data: {
        id,
        unitId: unit.id,
        leadId: String(leadId),
        threadId: id,
        input: { origem: ID_FIGURA },
        channel: 'manual',
        status: 'SUCCESS',
        steps: { create: { sequence: 0, kind: 'KOMMO_ACTION', title: `FIGURA · paciente sem resposta à saudação, ${unit.slug}`, payload: dados as object } },
      },
    });
    return 'criada';
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') return 'ja_existia';
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'figura-lead-mudo: não gravei a marca — nada sai');
    return 'erro';
  }
}

async function soltarMarcaNoBanco(unit: Unit, leadId: number): Promise<void> {
  const id = idDaMarcaDaFigura(unit.id, leadId);
  await prisma.executionStep.deleteMany({ where: { traceId: id } });
  await prisma.executionTrace.deleteMany({ where: { id } });
}

/** Status HTTP no começo do erro de `triggerSalesbot` («400: …»). Só 4xx é recusa; 5xx e «?» (sem resposta) contam como «pode ter saído». */
export function resultadoDoTrigger(r: { ok: true } | { ok: false; error: string }): ResultadoDoDisparo {
  if (r.ok) return { ok: true };
  // só 4xx prova que nada saiu; 5xx (502/504 depois de o robô rodar) e sem resposta podem ter saído: a marca fica
  return { ok: false, recusado: /^4\d\d:/.test(r.error), erro: r.error.slice(0, 300) };
}

async function gravarNaConversaDoBanco(unit: Unit, leadId: number): Promise<void> {
  const conversa = await prisma.conversation.findFirst({ where: { unitId: unit.id, leadId: String(leadId), channel: 'kommo_chat' }, orderBy: { lastMessageAt: 'desc' }, select: { id: true } });
  if (!conversa) return;
  await prisma.message.create({ data: { conversationId: conversa.id, role: 'assistant', content: FALA_DA_FIGURA_NO_HISTORICO, meta: { via: 'salesbot-robo', origem: ID_FIGURA } } });
}

function depsReais(): DepsDaFigura {
  const clientes = new Map<string, KommoClient>();
  const kommo = (unit: Unit): KommoClient => {
    let k = clientes.get(unit.id);
    if (!k) {
      k = createKommoClientSemFreio(unit);
      clientes.set(unit.id, k);
    }
    return k;
  };
  return {
    agora: () => new Date(),
    unidadeEmPausaAgora: async (u) => {
      const fresca = await prisma.unit.findUnique({ where: { id: u.id }, select: { pausaDesde: true, pausaAte: true } });
      return !!fresca && emPausa(fresca);
    },
    candidatas: candidatasDaFiguraNoBanco,
    jaDisparados: jaDisparadosNoBanco,
    leadPausadoPorJanela,
    getLead: (u, leadId) => kommo(u).getLead(leadId),
    oficiais: (u, leadId) => mensagensOficiaisDaUnidade(u, kommo(u), leadId),
    porQueAFranquiaSegura: (u, lead) => porQueAFranquiaSeguraComDeps(u, kommo(u), lead),
    chaveLigadaAgora: async (u) => {
      await recarregarAutomacoes();
      return estadoDaFigura(u.slug) === 'ligado';
    },
    gravarMarca: gravarMarcaNoBanco,
    soltarMarca: soltarMarcaNoBanco,
    disparar: async (u, robo, leadId) => resultadoDoTrigger(await kommo(u).triggerSalesbot(robo, leadId)),
    gravarNaConversa: gravarNaConversaDoBanco,
    simular: (u, leadId, acao, motivo) => registrarSimulacao(u, ID_FIGURA, { leadId, acao, alvo: 'mensagem', valor: 'figura', motivo }),
  };
}

// ─── o worker ─────────────────────────────────────────────────────────────────────────────────

const SWEEP_MS = 5 * 60_000;
const PRIMEIRA_VARREDURA_MS = 2 * 60_000;
let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;
const semConfigAvisado = new Set<string>();

async function varrer(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await recarregarAutomacoes();
    const unidades = await prisma.unit.findMany({ where: { isActive: true } });
    for (const unit of unidades) {
      const estado = estadoDaFigura(unit.slug);
      if (estado === 'desligado') continue;
      const cfg = configDaFigura(unit.slug);
      if (!cfg) {
        if (!semConfigAvisado.has(unit.slug)) logger.warn({ unit: unit.slug }, 'figura-lead-mudo: chave ligada sem robô configurado — nada sai (FIGURA_LEAD_MUDO_CONFIG)');
        semConfigAvisado.add(unit.slug);
        continue;
      }
      try {
        const resumo = await varrerFigura(unit, estado, cfg, depsReais());
        logger.info(resumo, 'figura-lead-mudo: varredura');
      } catch (err) {
        logger.warn({ err: String(err), unit: unit.slug }, 'figura-lead-mudo: varredura da unidade falhou');
      }
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'figura-lead-mudo: varredura falhou');
  } finally {
    rodando = false;
  }
}

export function startFiguraLeadMudoWorker(): void {
  if (timer) return;
  primeira = setTimeout(() => void varrer(), PRIMEIRA_VARREDURA_MS);
  timer = setInterval(() => void varrer(), SWEEP_MS);
  primeira.unref?.();
  timer.unref?.();
  logger.info({ sweepMs: SWEEP_MS }, 'figura-lead-mudo: worker iniciado (só age onde a chave está em «só no papel» ou ligada)');
}

export function stopFiguraLeadMudoWorker(): void {
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
