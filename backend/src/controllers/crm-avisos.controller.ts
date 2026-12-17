/**
 * O SINO de avisos do CRM («Doutor Digital Atende»), lado do servidor (PR B, 17/12/2026). As regras estão em `lib/crm-avisos.ts`; quem grava os avisos é a varredura (`lib/crm-avisos-worker.ts`).
 *
 *   GET  /api/public/avisos?conta=<id>               a lista desta pessoa (7 dias, até 100) + quantos ela não leu
 *   POST /api/public/avisos/lido?conta=<id>          { ids: [...] } ou { tudo: true } — a ÚNICA coisa que a tela grava
 *
 * Acesso (nesta ordem): o MESMO login do Chatwoot de quem está na tela (X-CW-Token/Client/Uid), conferido no `/profile`, e a pessoa tem de ser MEMBRO da conta pedida (`sessaoDaAtendente`).
 * Quem vê o quê: atendente = o que é atribuído a ela + o sem dono nas caixas DELA; gerente (administrador da conta) = tudo da conta; Doutor Digital (e-mail em `CRM_AVISOS_DD_EMAILS`)
 * = a conta aberta + os avisos de Sistema de todas as contas. Desligado por padrão: só responde nas contas de `CRM_AVISOS_CONTAS`; fora delas, 404 «desligado».
 * Nenhum telefone nem texto de conversa no log nem na resposta: o aviso é uma frase pronta e o nome do contato que o CRM já mostra.
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { contasDoSino, ddEmails, papelDe, semEndereco, type QuemVe } from '../lib/crm-avisos.js';
import { listarAvisos, marcarLidos, marcarTudoComoLido } from '../lib/crm-avisos-banco.js';
import { leituraComLogin } from './assistente.controller.js';
import { sessaoDaAtendente } from './funil.controller.js';

type Atendente = NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>;

/** O banco e a leitura das caixas, por portas (o teste troca; em produção são as de verdade). */
export const portaDosAvisos = { listar: listarAvisos, marcarLidos, marcarTudo: marcarTudoComoLido, caixas: (a: Atendente): Promise<number[]> => leituraComLogin(a.c, a.sessao).caixas() };

/** As caixas de cada atendente: mudam raramente, e o sino consulta a cada 30 s. */
const caixasGuardadas = new Map<string, { ate: number; caixas: number[] }>();
const CAIXAS_VALEM_MS = 5 * 60_000;

/** Só para teste. */
export function _esquecerCaixas(): void {
  caixasGuardadas.clear();
}

/** A pessoa e o que ela pode ver. `null` = já respondeu (404 desligado, sessão inválida…). */
async function quemEstaNaTela(req: Request, res: Response): Promise<{ a: Atendente; conta: number; q: QuemVe } | null> {
  res.setHeader('Cache-Control', 'private, no-store');
  // o login e a conta vêm ANTES de qualquer outra coisa (a mesma recusa para conta que não existe e conta de que a pessoa não é membro); só depois vem «desligado»
  const a = await sessaoDaAtendente(req, res);
  if (!a) return null;
  const conta = a.c.conta?.conta;
  if (!conta || !contasDoSino().includes(conta) || !a.id) {
    res.status(404).json({ error: 'desligado' });
    return null;
  }
  const papel = papelDe({ papel: a.papel, email: a.email }, ddEmails());
  let caixas: number[] = [];
  if (papel === 'atendente') {
    const k = `${conta}:${a.id}`;
    const g = caixasGuardadas.get(k);
    if (g && g.ate > Date.now()) caixas = g.caixas;
    else {
      try {
        caixas = await portaDosAvisos.caixas(a);
        if (caixasGuardadas.size > 500) caixasGuardadas.clear();
        caixasGuardadas.set(k, { ate: Date.now() + CAIXAS_VALEM_MS, caixas });
      } catch {
        // sem saber as caixas dela, vê só o que é dela (nunca o contrário)
        caixas = g?.caixas ?? [];
      }
    }
  }
  return { a, conta, q: { papel, usuarioId: a.id, caixas } };
}

export async function avisosListarHandler(req: Request, res: Response): Promise<void> {
  const r = await quemEstaNaTela(req, res);
  if (!r) return;
  try {
    const { avisos, naoLidos } = await portaDosAvisos.listar(r.conta, r.q);
    res.json({ ligado: true, papel: r.q.papel, avisos, naoLidos });
  } catch (e) {
    logger.warn({ conta: r.conta, err: semEndereco(String((e as Error)?.message ?? e)) }, 'avisos: leitura falhou');
    res.status(502).json({ error: 'não consegui ler os avisos agora' });
  }
}

export async function avisosLidoHandler(req: Request, res: Response): Promise<void> {
  const r = await quemEstaNaTela(req, res);
  if (!r) return;
  const corpo = (req.body ?? {}) as { ids?: unknown; tudo?: unknown };
  try {
    if (corpo.tudo === true) {
      await portaDosAvisos.marcarTudo(r.conta, r.q.usuarioId);
      res.json({ ok: true });
      return;
    }
    const ids = Array.isArray(corpo.ids) ? corpo.ids.filter((i): i is string => typeof i === 'string') : [];
    if (!ids.length) {
      res.status(400).json({ error: 'nenhum aviso informado' });
      return;
    }
    const marcados = await portaDosAvisos.marcarLidos(r.conta, r.q, ids);
    res.json({ ok: true, marcados });
  } catch (e) {
    logger.warn({ conta: r.conta, err: semEndereco(String((e as Error)?.message ?? e)) }, 'avisos: marcar lido falhou');
    res.status(502).json({ error: 'não consegui marcar agora' });
  }
}
