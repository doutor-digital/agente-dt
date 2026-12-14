import { HumanMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { fusoDaUnidade } from './fuso.js';
import { modeloAnthropicDaUnidade, montarPrefixoAnthropic } from '../agent/graph.js';
import { MODELO_DA_FRENTE, frenteHaikuLigadaNaUnidade, mensagensDaFrente } from '../agent/ia-barata-na-frente.js';
import { emPausa } from './pausa-unidade.js';
import { cortarSeEstourou } from '../agent/teto-mensal.js';
import { invokeChatModel } from '../services/openai.service.js';
import type { TraceRecorder } from '../agent/trace-recorder.js';

const SWEEP_MS = Number(process.env.CACHE_KEEPALIVE_SWEEP_MS) || 5 * 60_000;
export const OCIOSO_MIN = Number(process.env.CACHE_KEEPALIVE_OCIOSO_MIN) || 48;
export const OCIOSO_MAX = Number(process.env.CACHE_KEEPALIVE_OCIOSO_MAX) || 58;
export const HORA_INICIO = Number(process.env.CACHE_KEEPALIVE_HORA_INICIO ?? 6);
export const HORA_FIM = Number(process.env.CACHE_KEEPALIVE_HORA_FIM ?? 23);

export function horaLocal(ms: number, tz: string): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hour12: false }).format(new Date(ms));
  return Number(h) % 24;
}

export function deveAquecer(ociosoMin: number, hora: number): boolean {
  if (ociosoMin < OCIOSO_MIN || ociosoMin > OCIOSO_MAX) return false;
  return hora >= HORA_INICIO && hora < HORA_FIM;
}

const recorderMudo = { step: async () => undefined } as unknown as TraceRecorder;

export type PrefixoAnthropic = NonNullable<Awaited<ReturnType<typeof montarPrefixoAnthropic>>>;

/** O que o aquecimento usa de fora (banco, relógio, modelo). Trocado só nos testes. */
export interface DepsDoAquecimento {
  /** A última chamada anthropic COM ferramentas da unidade; `modelo` nulo = de qualquer modelo (o de sempre, sem a frente). */
  ultimaChamada: (unitId: string, modelo: string | null) => Promise<Date | null>;
  cortarSeEstourou: (unit: Unit) => Promise<boolean>;
  montarPrefixo: (unit: Unit) => Promise<PrefixoAnthropic | null>;
  invocar: typeof invokeChatModel;
  agora: () => number;
}

async function ultimaChamadaNoBanco(unitId: string, modelo: string | null): Promise<Date | null> {
  const rows = modelo
    ? await prisma.$queryRaw<{ ultima: Date | null }[]>`
        select max(created_at) as ultima from llm_calls
        where unit_id = ${unitId} and provider = 'anthropic' and status = 'success' and model = ${modelo}
          and jsonb_array_length(coalesce(request_body->'toolNames', '[]'::jsonb)) > 0`
    : await prisma.$queryRaw<{ ultima: Date | null }[]>`
        select max(created_at) as ultima from llm_calls
        where unit_id = ${unitId} and provider = 'anthropic' and status = 'success'
          and jsonb_array_length(coalesce(request_body->'toolNames', '[]'::jsonb)) > 0`;
  return rows[0]?.ultima ?? null;
}

const depsReais: DepsDoAquecimento = {
  ultimaChamada: ultimaChamadaNoBanco,
  cortarSeEstourou,
  montarPrefixo: (unit) => montarPrefixoAnthropic(unit, recorderMudo),
  invocar: invokeChatModel,
  agora: () => Date.now(),
};

/**
 * Aquece o cache de 1 h da unidade. Devolve os modelos aquecidos (para o log e os testes).
 *
 * Sem a chave `ia-barata-na-frente`: como sempre — o ócio é o de QUALQUER chamada anthropic da unidade e só o modelo da unidade é aquecido.
 * Com a chave LIGADA (piloto de Araguaína): o cache é por modelo, então o ócio é medido POR MODELO (o modelo da unidade aquecido não esconde a
 * frente fria, nem o contrário) e a frente (Haiku) é aquecida com o prefixo montado pelo mesmo código da resposta.
 */
export async function aquecerUnidade(unit: Unit, deps: DepsDoAquecimento = depsReais): Promise<string[]> {
  // Unidade em pausa (recepção ou teto mensal) não vai receber chamada nenhuma: manter o cache
  // quente é jogar dinheiro.
  if (emPausa(unit)) return [];
  const modeloDaUnidade = modeloAnthropicDaUnidade(unit);
  // só a frente Haiku: com a Luna/DeepSeek na frente (teste de 2 semanas) o cache delas é do provedor, sem pré-aquecimento, e a unidade aquece como sempre
  const comFrente = frenteHaikuLigadaNaUnidade(unit.slug, true, modeloDaUnidade);
  const agora = deps.agora();
  const hora = horaLocal(agora, fusoDaUnidade(unit));
  const vencendo: { modelo: string | null; ociosoMin: number }[] = [];
  for (const modelo of comFrente ? [modeloDaUnidade, MODELO_DA_FRENTE] : [null]) {
    const ultima = await deps.ultimaChamada(unit.id, modelo);
    if (!ultima) continue;
    const ociosoMin = (agora - new Date(ultima).getTime()) / 60_000;
    if (deveAquecer(ociosoMin, hora)) vencendo.push({ modelo, ociosoMin });
  }
  if (!vencendo.length) return [];
  // Só na hora de gastar: conta que estourou o teto (modo pausar) é pausada aqui e não aquece.
  if (await deps.cortarSeEstourou(unit)) return [];

  const prefixo = await deps.montarPrefixo(unit);
  if (!prefixo) return [];
  const aquecidos: string[] = [];
  for (const { modelo, ociosoMin } of vencendo) {
    const daFrente = modelo === MODELO_DA_FRENTE;
    const alvo = daFrente ? prefixo.frente : prefixo;
    if (!alvo) continue;
    try {
      const resposta = (await deps.invocar({
        model: alvo.model,
        // a frente recebe a nota dela no FIM do prompt, como na resposta (depois do prefixo em cache: não muda o que é aquecido)
        messages: daFrente ? mensagensDaFrente([prefixo.systemMessage, new HumanMessage('ok')]) : [prefixo.systemMessage, new HumanMessage('ok')],
        unitId: unit.id,
        traceId: null,
        modelName: alvo.modelName,
        provider: 'anthropic',
        tools: alvo.tools,
        corteEsperado: true, // maxTokens 1 (unidade) / 0 (frente) de propósito — não é resposta cortada
      })) as { usage_metadata?: { input_token_details?: { cache_read?: number; cache_creation?: number } } };
      aquecidos.push(alvo.modelName);
      const lidos = resposta?.usage_metadata?.input_token_details?.cache_read ?? 0;
      const gravados = resposta?.usage_metadata?.input_token_details?.cache_creation ?? 0;
      logger.info(
        { unit: unit.slug, modelo: alvo.modelName, ociosoMin: Math.round(ociosoMin), cacheLido: lidos, cacheGravado: gravados },
        gravados > lidos
          ? 'cache keepalive: prefixo regravado — o cache já tinha expirado ou o prefixo divergiu do agente'
          : 'cache keepalive: prefixo mantido quente',
      );
    } catch (err) {
      // a falha de um modelo não impede o outro
      logger.warn({ err: String(err), unit: unit.slug, modelo: alvo.modelName }, 'cache keepalive: falhou neste modelo');
    }
  }
  return aquecidos;
}

async function varrer(): Promise<void> {
  const units = await prisma.unit.findMany({ where: { isActive: true, llmProvider: 'anthropic' } });
  for (const unit of units) {
    if (!unit.anthropicApiKey) continue;
    try {
      await aquecerUnidade(unit);
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug }, 'cache keepalive: falhou nesta unidade');
    }
  }
}

let timer: NodeJS.Timeout | null = null;

export function startCacheKeepaliveWorker(): void {
  if (timer) return;
  timer = setInterval(() => void varrer(), SWEEP_MS);
  logger.info({ sweepMs: SWEEP_MS, ociosoMin: OCIOSO_MIN, ociosoMax: OCIOSO_MAX, horas: `${HORA_INICIO}-${HORA_FIM}` }, 'cache keepalive worker iniciado');
}

export function stopCacheKeepaliveWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
