/**
 * `GET /api/public/historico/conversa?conversa=<n>&conta=<id>` — o HISTÓRICO ANTIGO do paciente de uma conversa do CRM (Chatwoot «Doutor Digital Atende»), que a tela mostra acima das
 * mensagens nativas (`lib/chatwoot-historico-antigo-ui.ts`). Regras em `lib/chatwoot-historico-antigo.ts`. SÓ LEITURA: não cria mensagem no Chatwoot, não envia nada a ninguém.
 *
 * É dado de saúde, então o acesso é o MESMO do botão «Pausar a Sofia» e da assistente (X-CW-Token/Client/Uid, o login do Chatwoot da própria pessoa):
 *  1. o login é conferido no `/profile` do Chatwoot e a pessoa tem de ser MEMBRO da conta pedida (senão 401/403, e a mesma resposta para conta que não existe);
 *  2. a conversa é lida COM O LOGIN DELA: se o Chatwoot não a mostra para ela (outra caixa, outra conta, não existe), 404 — só se alcança o histórico de quem ela já vê no CRM;
 *  3. o telefone vem da conversa lida (nunca do pedido) e a tabela é pesquisada pela conta + a UNIDADE dona da caixa da conversa + o telefone: nunca se chega ao histórico de outra
 *     conta nem de outra clínica da mesma conta (caixa que nenhuma unidade tem = sem histórico).
 * A resposta não leva telefone nem id de fonte: só `{ em, autor, tipo, texto }` por mensagem.
 *
 * O CORTE (só o que veio ANTES da 1ª mensagem da conversa no Atende) usa a mais antiga das mensagens do Chatwoot: `messages?after=0` devolve as 100 mais antigas (medido em produção:
 * bate com o mínimo do banco). `primeira` é o id dela: a tela só põe o histórico quando essa mensagem já está na tela (o Chatwoot carrega as antigas aos poucos).
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { chamar } from '../mcp-remoto/chatwoot.js';
import { unidadeDaCaixa } from '../lib/chatwoot-unidades.js';
import { chaveDoFoneHistorico, montarHistorico, type LinhaDoHistorico, type FonteDoHistorico, type AutorDoHistorico, type TipoDoHistorico } from '../lib/chatwoot-historico-antigo.js';
import { leituraComLogin } from './assistente.controller.js';
import { sessaoDaAtendente } from './funil.controller.js';

/** Ligado por padrão (a tabela vazia não mostra nada); `CHATWOOT_HISTORICO_ANTIGO=0` desliga a tela e a rota. */
export const historicoAntigoLigado = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_HISTORICO_ANTIGO ?? '').trim() !== '0';

/** Onde as linhas moram (um objeto para o teste trocar). */
export const portaDoHistorico = {
  /** A unidade dona da caixa da conversa: o histórico é da CLÍNICA que o importou, não da conta inteira (várias unidades dividem a conta 1 do Chatwoot). */
  unidadeDaCaixa(caixa: number): string | undefined {
    return Number.isInteger(caixa) ? unidadeDaCaixa(caixa) : undefined;
  },
  async linhas(contaId: number, unidade: string, foneChave: string): Promise<LinhaDoHistorico[]> {
    // as MAIS NOVAS primeiro (as mais próximas do corte são as que importam); volta em ordem de data
    const r = await prisma.chatwootHistoricoAntigo.findMany({
      where: { contaId, unidade, foneChave },
      select: { fonte: true, idExterno: true, foneChave: true, enviadaEm: true, autor: true, tipo: true, texto: true, detalhe: true },
      orderBy: { enviadaEm: 'desc' },
      take: 20_000,
    });
    return r.reverse().map((x) => ({ ...x, fonte: x.fonte as FonteDoHistorico, autor: x.autor as AutorDoHistorico, tipo: x.tipo as TipoDoHistorico }));
  },
};

// A 1ª mensagem de uma conversa não muda: guarda por 5 min (a tela troca de conversa o tempo todo). Falha nunca é guardada.
const CORTE_VALE_MS = 5 * 60_000;
const cortes = new Map<string, { ate: number; corte: number | null; primeira: number | null }>();

const CANAIS_COM_TELEFONE = new Set(['Channel::Whatsapp', 'Channel::Api']);

/** Só para teste. */
export function _esquecerCortes(): void {
  cortes.clear();
}

interface MensagemDoChatwoot {
  id?: unknown;
  created_at?: unknown;
  message_type?: unknown;
}

/** A mais antiga das mensagens de conversa (entrada, saída ou modelo; registro de atividade não conta). */
export function primeiraMensagem(payload: unknown): { corte: number; primeira: number } | null {
  const lista = Array.isArray(payload) ? (payload as MensagemDoChatwoot[]) : [];
  let melhor: { corte: number; primeira: number } | null = null;
  for (const m of lista) {
    const t = Number(m?.message_type);
    const em = Number(m?.created_at);
    const id = Number(m?.id);
    if (![0, 1, 3].includes(t) || !Number.isFinite(em) || em <= 0 || !Number.isInteger(id)) continue;
    if (!melhor || em < melhor.corte || (em === melhor.corte && id < melhor.primeira)) melhor = { corte: em, primeira: id };
  }
  return melhor;
}

export async function historicoConversaHandler(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!historicoAntigoLigado()) {
    res.status(404).json({ error: 'desligado' });
    return;
  }
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  const conversa = Number(req.query.conversa);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.status(400).json({ error: 'conversa inválida' });
    return;
  }
  const conta = a.c.conta?.conta;
  if (!conta) {
    res.status(403).json({ error: 'conta inválida' });
    return;
  }
  // a conversa, lida com o login de quem pediu: se o Chatwoot não a mostra para ela, o histórico também não
  let bruta: { meta?: { channel?: unknown; sender?: { phone_number?: unknown } } } | null;
  try {
    bruta = (await leituraComLogin(a.c, a.sessao).conversa(conversa)).bruta as typeof bruta;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    res.status(status === 401 || status === 403 || status === 404 ? 404 : 502).json({ error: 'não consegui abrir esta conversa' });
    return;
  }
  const vazio = { mensagens: [], primeira: null, corte: null, truncado: false };
  const canal = String(bruta?.meta?.channel ?? '');
  const chave = CANAIS_COM_TELEFONE.has(canal) ? chaveDoFoneHistorico(bruta?.meta?.sender?.phone_number) : null;
  if (!chave) {
    res.json(vazio); // Instagram, Messenger, contato sem telefone: não há como casar o paciente
    return;
  }
  const unidade = portaDoHistorico.unidadeDaCaixa(Number((bruta as { inbox_id?: unknown } | null)?.inbox_id));
  if (!unidade) {
    res.json(vazio); // caixa de nenhuma unidade (ex.: de treinamento): sem dono do histórico, sem histórico
    return;
  }
  try {
    const linhas = await portaDoHistorico.linhas(conta, unidade, chave);
    if (!linhas.length) {
      res.json(vazio);
      return;
    }
    const k = `${conta}/${conversa}`;
    let c = cortes.get(k);
    if (!c || c.ate < Date.now()) {
      // as 100 mais antigas da conversa (o Chatwoot ordena por hora); falha de leitura = 502 (melhor sem histórico que com histórico repetido)
      const r = (await chamar(a.c, 'GET', `conversations/${conversa}/messages`, { sessao: a.sessao, query: { after: '0' } })) as { payload?: unknown } | null;
      const p = primeiraMensagem(r?.payload);
      // 100 mensagens e nenhuma de conversa entre elas: não dá para saber onde a conversa começa — melhor sem histórico que repetido
      if (!p && Array.isArray(r?.payload) && r!.payload.length >= 100) {
        res.json(vazio);
        return;
      }
      c = { ate: Date.now() + CORTE_VALE_MS, corte: p?.corte ?? null, primeira: p?.primeira ?? null };
      if (p) {
        // conversa ainda sem mensagem: o corte não existe ainda e a 1ª mensagem chega logo; guardar o «sem corte» mostraria o histórico sem corte por 5 min
        if (cortes.size > 2000) cortes.clear();
        cortes.set(k, c);
      }
    }
    const m = montarHistorico(linhas, c.corte === null ? null : new Date(c.corte * 1000));
    res.json({ mensagens: m.itens, primeira: c.primeira, corte: c.corte, truncado: m.truncado });
  } catch (e) {
    logger.warn({ err: String(e), conversa }, 'historico antigo: não consegui montar');
    res.status(502).json({ error: 'não consegui ler o histórico agora' });
  }
}
