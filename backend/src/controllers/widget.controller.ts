import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { buildThreadId } from '../agent/graph.js';
import { TraceRecorder } from '../agent/trace-recorder.js';
import { createKommoClient, MIME_VOZ } from '../services/kommo.service.js';
import { findUnitBySlug } from '../services/units.service.js';
import { addMessage, upsertConversation } from '../services/conversations.service.js';
import { claimMessageId } from '../lib/dedup-cache.js';
import { takeIncomingAudio } from '../lib/pending-audio.js';
import { sintetizarFala } from '../services/tts.service.js';
import {
  recordWidgetRequest,
  recordWidgetDelivery,
  type WidgetJwtStatus,
} from '../lib/widget-connection-monitor.js';
import { processAgent, type AgentDeliverFn } from './webhook.controller.js';
import { garantirTituloPadrao } from '../lib/titulo-padrao.js';
import { returnUrlDoKommoConfere } from '../lib/return-url-kommo.js';
import { motivoDoWidget, portaoDeEntrada } from '../lib/webhook-entrada.js';
import { telefoneDeFamiliarNoCartao } from '../lib/telefone-de-familiar.js';
import type { Unit } from '@prisma/client';

const widgetBodySchema = z.object({
  token: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  return_url: z.string().url(),
});

function verifyWidgetToken(
  token: string | undefined,
  secret: string | null,
  unitSlug: string,
): WidgetJwtStatus {
  if (!secret) {
    logger.warn({ unit: unitSlug }, 'widget: kommoWidgetSecret não configurado — validação de JWT pulada (permissivo)');
    return 'no_secret';
  }
  if (!token) {
    logger.warn({ unit: unitSlug }, 'widget: request sem token JWT (secret existe) — seguindo (permissivo no piloto)');
    return 'no_token';
  }
  try {
    jwt.verify(token, secret, { algorithms: ['HS256'] });
    return 'valid';
  } catch (err) {
    logger.warn(
      { unit: unitSlug, err },
      'widget: JWT inválido — seguindo mesmo assim (permissivo no piloto); endurecer pra 401 após validar a assinatura do Kommo',
    );
    return 'invalid';
  }
}

export async function handleWidgetRequest(req: Request, res: Response): Promise<void> {
  const requestStart = performance.now();

  const slug = req.params.unitSlug ? String(req.params.unitSlug) : '';
  const unit = slug ? await findUnitBySlug(slug) : null;
  if (!unit) {
    res.status(404).json({ ok: false, error: 'unit_not_found' });
    return;
  }

  if (!unit.kommoWidgetReplyEnabled) {
    logger.warn({ unit: unit.slug }, 'widget request recebido mas modo widget está DESLIGADO nesta unidade — ignorando');
    res.status(200).json({ ok: true, skipped: 'widget_mode_disabled', unit: unit.slug });
    return;
  }

  const parsed = widgetBodySchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ errors: parsed.error.flatten(), unit: unit.slug }, 'widget request inválido');
    res.status(400).json({ ok: false, error: 'invalid payload' });
    return;
  }
  const { token, data, return_url: returnUrl } = parsed.data;
  // O cliente do Kommo manda o token da unidade a qualquer URL absoluta: o return_url só pode ser da conta Kommo desta unidade (return-url-kommo.ts)
  if (!returnUrlDoKommoConfere(returnUrl, unit.kommoSubdomain)) {
    logger.warn({ unit: unit.slug }, 'widget request com return_url fora da conta Kommo da unidade — recusado');
    res.status(400).json({ ok: false, error: 'invalid return_url' });
    return;
  }

  const jwtStatus = verifyWidgetToken(token, unit.kommoWidgetSecret, unit.slug);
  // JWT ausente/inválido, conta ou lead diferentes e limite de taxa. Chave por unidade, nasce desligada (com ela desligada o código segue permissivo, como antes): webhook-entrada.ts
  if (!(await portaoDeEntrada(req, res, unit, 'widget', motivoDoWidget(unit, jwtStatus, token, data)))) return;

  const message = typeof data?.message === 'string' ? data.message : String(data?.message ?? '');
  const leadId = Number(data?.lead);
  // Áudio: o `{{message_text}}` vem vazio, quem tem o link é o webhook /kommo.
  const audioUrl = leadId && !Number.isNaN(leadId) ? takeIncomingAudio(unit.id, leadId) : null;
  recordWidgetRequest(unit.id, {
    jwt: jwtStatus,
    leadId: leadId && !Number.isNaN(leadId) ? leadId : null,
  });
  if (!leadId || Number.isNaN(leadId)) {
    logger.warn({ unit: unit.slug, lead: data?.lead }, 'widget request sem leadId válido em data.lead');
    res.status(400).json({ ok: false, error: 'lead not found in data' });
    return;
  }

  res.status(200).json({ ok: true, unit: unit.slug });

  // Mensagem vazia E sem áudio guardado: o paciente mandou algo que a gente não
  // lê (figurinha, documento, contato). NÃO dá pra encerrar com a lista de
  // handlers vazia — o Kommo rejeita com 400 TooFew e o bot fica PENDURADO;
  // como só roda um bot por contato, a próxima mensagem dele também morre.
  // Então respondemos uma linha curta, que encerra o passo de forma válida.
  if (!message.trim() && !audioUrl) {
    try {
      await createKommoClient(unit).continueSalesbotWidget(returnUrl, {
        text: 'Recebi aqui, mas não consegui abrir 🙏 Pode me escrever em poucas palavras o que você precisa?',
      });
      recordWidgetDelivery(unit.id, { ok: true });
    } catch (err) {
      recordWidgetDelivery(unit.id, { ok: false, error: err instanceof Error ? err.message : String(err) });
      logger.warn({ err, unit: unit.slug, leadId }, 'widget: falha ao finalizar bot em mensagem vazia');
    }
    return;
  }

  void processWidget({ unit, leadId, message, audioUrl, returnUrl, requestStart }).catch((err) => {
    logger.error({ err, unit: unit.slug, leadId }, 'widget: erro fatal no processamento async');
  });
}

/**
 * Gera o áudio da resposta e sobe pro Drive do Kommo. Devolve `null` em
 * qualquer falha — o chamador então entrega em texto, que é sempre melhor do
 * que não entregar nada.
 */
async function gerarAudioDaResposta(
  unit: Unit,
  kommo: ReturnType<typeof createKommoClient>,
  text: string,
  recorder: TraceRecorder,
): Promise<{ uuid: string; name: string } | null> {
  const t0 = performance.now();
  try {
    const { audio, chars } = await sintetizarFala(unit, text);
    const name = `sofia-${Date.now()}.ogg`;
    const uuid = await kommo.uploadToDrive(audio, name, MIME_VOZ);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `🔊 Resposta convertida em áudio (${chars} chars, ${Math.round(audio.length / 1024)} KB)`,
      payload: { uuid, name, chars },
      latencyMs: Math.round(performance.now() - t0),
    });
    return { uuid, name };
  } catch (err) {
    logger.warn({ err, unit: unit.slug }, 'widget: falha ao gerar áudio — caindo pra texto');
    await recorder.step({
      kind: 'ERROR',
      title: '🔊 Falha ao gerar áudio — respondendo em texto',
      payload: { erro: err instanceof Error ? err.message : String(err) },
      latencyMs: Math.round(performance.now() - t0),
    });
    return null;
  }
}

async function processWidget(args: {
  unit: Unit;
  leadId: number;
  message: string;
  audioUrl: string | null;
  returnUrl: string;
  requestStart: number;
}): Promise<void> {
  const { unit, leadId, message, audioUrl, returnUrl, requestStart } = args;

  // A chave NÃO pode ser só o return_url: o Kommo reusa o mesmo `continue_id`
  // dentro de uma sessão do bot, então da 2ª mensagem em diante tudo virava
  // "duplicado" e o paciente ficava sem resposta. O áudio entra na chave porque
  // a URL do arquivo é única por mensagem.
  const chaveDedup = `${returnUrl}|${audioUrl ?? message}`;
  if (!(await claimMessageId('widget', chaveDedup))) {
    logger.info(
      { unit: unit.slug, leadId },
      'widget request duplicado (mesmo return_url e mesma mensagem) — ignorando reprocessamento',
    );
    return;
  }

  const trace = await prisma.executionTrace.create({
    data: {
      unitId: unit.id,
      threadId: buildThreadId(unit.slug, leadId),
      leadId: String(leadId),
      channel: 'kommo_chat',
      input: { message, return_url: returnUrl, via: 'widget_request' } as object,
      status: 'RUNNING',
    },
  });

  const recorder = new TraceRecorder(trace.id, unit.id);
  await recorder.step({
    kind: 'WEBHOOK_RECEIVED',
    title: `Widget request (Lead ${leadId}): "${message.slice(0, 80)}"`,
    payload: { message, return_url: returnUrl, via: 'widget_request' },
  });

  const conv = await upsertConversation({
    unitId: unit.id,
    leadId: String(leadId),
    channel: 'kommo_chat',
  });
  // MODO WIDGET não passa pelo webhook: lead sem nome ganha "Lead dd/mm/aaaa" por aqui também (TITULO_PADRAO_SLUGS)
  void garantirTituloPadrao(unit, createKommoClient(unit), Number(leadId)).catch((err) =>
    logger.warn({ err: String(err), leadId, unit: unit.slug }, 'titulo-padrao: falha ao renomear o lead (widget)'),
  );
  await addMessage({
    conversationId: conv.id,
    traceId: trace.id,
    role: 'user',
    content: message,
    meta: { via: 'widget_request' },
  });
  void telefoneDeFamiliarNoCartao(unit, { kommo: createKommoClient(unit), leadId: Number(leadId), conversationId: conv.id }).catch((err) =>
    logger.warn({ err: String(err), leadId, unit: unit.slug }, 'telefone-de-familiar: falha (ignorada, widget)'),
  );

  const kommo = createKommoClient(unit);
  let entregou = false;
  const deliver: AgentDeliverFn = async (text) => {
    entregou = true;
    try {
      // NÃO tente responder em áudio por aqui — o Kommo não deixa, e a
      // tentativa custa caro.
      //
      // O `execute_handlers` do `return_url` aceita apenas `show` (text,
      // buttons, buttons_url), `goto`, `conditions`, `exits`, `action` e
      // `preset`. Não existe handler de mídia. Tanto `send_message` quanto
      // `send_external_message` voltam com
      // `400 {"detail":"Unsupported handler code"}` — testado nos dois em
      // 02/09/2026, no Instituto Trauma, com áudio real do paciente.
      //
      // Enquanto isso ficou ligado, TODA mensagem de voz gerava um TTS e um
      // upload para o Drive antes de ser recusada e cair em texto. O paciente
      // nunca percebeu, e por isso a falha sobreviveu desde maio.
      //
      // Nota de voz FUNCIONA, mas por outro caminho: passo de bot guardado com
      // `send_message` + `type: 'voice'` (ver montarHandlerDeAudio). O que falta
      // ali é trocar o anexo por paciente, e isso a API de produção não permite
      // (`PATCH /api/v4/bots/{id}` responde 405 com Bearer).
      const audio = null;
      const detail = await kommo.continueSalesbotWidget(returnUrl, { text, audio, recorder });
      recordWidgetDelivery(unit.id, { ok: true });
      return { via: audio ? 'widget_continue_audio' : detail.via, detail };
    } catch (e) {
      recordWidgetDelivery(unit.id, { ok: false, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  };

  await processAgent({
    unit,
    leadId,
    traceId: trace.id,
    humanMessage: message,
    audioUrl,
    imageUrl: null,
    chatId: null,
    talkId: null,
    contactId: null,
    isChatMessage: true,
    requestStart,
    deliver,
  });

  // O agente pode decidir não falar (IA pausada por humano, handoff, fora de
  // horário). Se ninguém entregou, o bot ficaria pendurado nesse contato e
  // bloquearia a PRÓXIMA mensagem dele — então encerramos explicitamente.
  if (!entregou) {
    const fechou = await kommo.finalizarSalesbotWidget(returnUrl);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: fechou
        ? '🔚 Bot encerrado sem resposta (agente decidiu não falar)'
        : '⚠️ Não consegui encerrar o bot — ele vai expirar sozinho',
      payload: { returnUrl, entregou: false },
    });
  }
}
