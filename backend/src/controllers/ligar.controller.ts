/**
 * «Ligar» na aba da conversa (a tela Tarefas, `lib/tarefas-pagina.ts`): o telefone do contato pronto para ligar e o registro de como foi a ligação.
 *
 *   GET  /api/public/tarefas/ligar?slug=&conversa=N     { nome, telefone: {e164, formatado, tel}|null, qr: {lado, caminho}|null, ligacoes }
 *   POST /api/public/tarefas/ligacao                    { slug, conversaId, resultado: 'atendeu'|'nao_atendeu' } → soma 1 em `ligacoes` e deixa nota privada
 *
 * Mesmas regras da tela Tarefas: pede o LOGIN do Chatwoot (X-CW-*), a pessoa tem de atender a unidade e enxergar a conversa (lida com o login dela; conversa de
 * outra clínica ou do histórico é recusada). A gravação também sai com o login da pessoa: no CRM a nota aparece com o nome de quem ligou. Nada aqui manda
 * mensagem ao paciente (a nota é privada) e não mexe em etapa nem em nenhum outro atributo: o objeto de atributos volta inteiro, só com `ligacoes` somado
 * (o CRM troca o objeto todo; sem isso os outros campos sumiam).
 */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { chamar } from '../mcp-remoto/chatwoot.js';
import {
  ATRIBUTO_LIGACOES,
  RESULTADOS_DA_LIGACAO,
  ligacoesFeitas,
  notaDaLigacao,
  qrDoTel,
  telefoneParaLigar,
  travarLigacao,
} from '../lib/ligar.js';
import { ehErro, lerAlvo, recusaDoErro, resolver } from './tarefas.controller.js';

const slugDe = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
const conversaDe = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : NaN;
};

const atributosDe = (conv: any): Record<string, unknown> => (conv?.custom_attributes && typeof conv.custom_attributes === 'object' && !Array.isArray(conv.custom_attributes) ? conv.custom_attributes : {});

export async function ligarInfoHandler(req: Request, res: Response): Promise<void> {
  const r = await resolver(req, res, slugDe(req.query.slug));
  if (!r) return;
  const conversa = conversaDe(req.query.conversa);
  if (Number.isNaN(conversa)) {
    res.status(400).json({ error: 'diga a conversa' });
    return;
  }
  const alvo = await lerAlvo(r, conversa);
  if (ehErro(alvo)) {
    res.status(alvo.status).json({ error: alvo.erro });
    return;
  }
  const fone = telefoneParaLigar(alvo.raw?.meta?.sender?.phone_number);
  res.set('Cache-Control', 'no-store').json({
    conversaId: alvo.conversaId,
    nome: alvo.nome,
    telefone: fone,
    qr: fone ? qrDoTel(fone.tel) : null,
    ligacoes: ligacoesFeitas(atributosDe(alvo.raw)[ATRIBUTO_LIGACOES]),
  });
}

const registrarSchema = z.object({ slug: z.string(), conversaId: z.number().int().positive(), resultado: z.enum(RESULTADOS_DA_LIGACAO) });

export async function ligarRegistrarHandler(req: Request, res: Response): Promise<void> {
  const r = await resolver(req, res, slugDe((req.body as { slug?: unknown } | undefined)?.slug));
  if (!r) return;
  const p = registrarSchema.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: 'diga a conversa e se atendeu ou não atendeu' });
    return;
  }
  const alvo = await lerAlvo(r, p.data.conversaId);
  if (ehErro(alvo)) {
    res.status(alvo.status).json({ error: alvo.erro });
    return;
  }
  const solta = travarLigacao(`${r.conta}|${r.id}|${alvo.conversaId}|${p.data.resultado}`);
  if (!solta) {
    // o mesmo clique de novo (toque duplo, rede lenta): vale o primeiro, e a tela mostra a contagem verdadeira
    res.json({ ok: true, repetida: true, ligacoes: ligacoesFeitas(atributosDe(alvo.raw)[ATRIBUTO_LIGACOES]) });
    return;
  }
  const via = { sessao: r.a.sessao, origem: 'ligar' };
  let n: number;
  try {
    // lê DE NOVO antes de gravar: um campo mudado nos últimos instantes (robô, outra atendente) não pode ser desfeito pela gravação
    const atuais = atributosDe(await chamar(r.a.c, 'GET', `conversations/${alvo.conversaId}`, via));
    n = ligacoesFeitas(atuais[ATRIBUTO_LIGACOES]) + 1;
    await chamar(r.a.c, 'POST', `conversations/${alvo.conversaId}/custom_attributes`, { ...via, corpo: { custom_attributes: { ...atuais, [ATRIBUTO_LIGACOES]: n } } });
  } catch (e) {
    solta();
    logger.warn({ err: String(e), unit: r.unit.slug, conversa: alvo.conversaId }, 'ligar: não consegui somar a ligação');
    const m = recusaDoErro(e, 'registrar a ligação');
    res.status(m.status).json({ error: m.erro });
    return;
  }
  // a contagem já foi gravada; a nota é só o rastro na conversa (se falhar, a tela diz e a contagem não se perde)
  let nota = true;
  try {
    await chamar(r.a.c, 'POST', `conversations/${alvo.conversaId}/messages`, { ...via, corpo: { content: notaDaLigacao(p.data.resultado, n), private: true, message_type: 'outgoing' } });
  } catch (e) {
    nota = false;
    logger.warn({ err: String(e), unit: r.unit.slug, conversa: alvo.conversaId }, 'ligar: a nota da ligação falhou (a contagem foi gravada)');
  }
  logger.info({ unit: r.unit.slug, conversa: alvo.conversaId, resultado: p.data.resultado, ligacoes: n, por: r.email ?? r.nome }, 'ligar: ligação registrada');
  res.json({ ok: true, ligacoes: n, nota });
}
