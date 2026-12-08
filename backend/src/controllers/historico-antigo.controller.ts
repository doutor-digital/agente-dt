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
 * O CORTE é por CONTATO, não por conversa: só vale o que veio ANTES da 1ª mensagem NATIVA do contato em qualquer conversa das caixas da unidade (um paciente que volta depois abre
 * outra conversa, e o que está nativa na anterior não pode voltar como «antigo»). Cada conversa lê as 100 mais antigas (`messages?after=0`, medido em produção: bate com o mínimo do banco).
 * Limite: só se enxergam as conversas do MESMO contato do Chatwoot que a pessoa pode ver (contato duplicado, com e sem o 9º dígito, não é juntado).
 * `primeira` é a 1ª mensagem da conversa ABERTA (a âncora): a tela só põe o histórico quando ela já está na tela (o Chatwoot carrega as antigas aos poucos).
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { chamar } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade, unidadeDaCaixa } from '../lib/chatwoot-unidades.js';
import { historicoAntigoJsLigado } from '../lib/chatwoot-historico-antigo-ui.js';
import { chaveDoFoneHistorico, montarHistorico, type LinhaDoHistorico, type FonteDoHistorico, type AutorDoHistorico, type TipoDoHistorico } from '../lib/chatwoot-historico-antigo.js';
import { leituraComLogin } from './assistente.controller.js';
import { sessaoDaAtendente } from './funil.controller.js';

/** DESLIGADO por padrão (a tabela nasce vazia); só `CHATWOOT_HISTORICO_ANTIGO=1` liga a tela e a rota. É a MESMA função da tela (uma chave só). */
export const historicoAntigoLigado = historicoAntigoJsLigado;

/** Onde as linhas moram (um objeto para o teste trocar). */
export const portaDoHistorico = {
  /** A unidade dona da caixa da conversa: o histórico é da CLÍNICA que o importou, não da conta inteira (várias unidades dividem a conta 1 do Chatwoot). */
  unidadeDaCaixa(caixa: number): string | undefined {
    return Number.isInteger(caixa) ? unidadeDaCaixa(caixa) : undefined;
  },
  /** As caixas da unidade onde há conversa NATIVA (a caixa «histórico» só guarda o que foi importado: não é onde o paciente conversa). */
  caixasDaUnidade(unidade: string): number[] {
    return (configDaUnidade(unidade)?.caixas ?? []).filter((c) => c.tipo !== 'historico').map((c) => c.id);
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

// A 1ª mensagem de uma conversa não muda: guarda por 5 min (a tela troca de conversa o tempo todo). Falha nunca é guardada; conversa ainda sem mensagem também não
// (a 1ª chega logo e o «sem corte» ficaria valendo por 5 min).
const CORTE_VALE_MS = 5 * 60_000;
type Primeira = { corte: number; primeira: number } | 'incerta';
const cortes = new Map<string, { ate: number; v: Primeira | null }>();
/** No máximo estas conversas ANTERIORES do mesmo contato são lidas para achar o corte (as mais antigas; um paciente com mais que isso é raríssimo). */
const MAX_CONVERSAS_DO_CONTATO = 10;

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
  const contato = Number((bruta as { meta?: { sender?: { id?: unknown } } } | null)?.meta?.sender?.id);
  try {
    const linhas = await portaDoHistorico.linhas(conta, unidade, chave);
    if (!linhas.length) {
      res.json(vazio);
      return;
    }
    // a conversa aberta (âncora da tela) e as OUTRAS conversas do mesmo contato nas caixas da unidade: o corte é a mais antiga mensagem nativa entre todas
    const atual = await primeiraDaConversa(a, conta, conversa);
    if (atual === 'incerta') {
      res.json(vazio); // 100 mensagens e nenhuma de conversa: não dá para saber onde começa — melhor sem histórico que repetido
      return;
    }
    let corte: number | null = atual?.corte ?? null;
    // as conversas anteriores em paralelo; uma que o Chatwoot não mostra a esta pessoa (403/404: apagada, outra caixa) ou só de atividade não entra na conta; falha de verdade (429/5xx/rede) vira 502
    const anteriores = await outrasConversas(a, contato, conversa, portaDoHistorico.caixasDaUnidade(unidade));
    const lidas = await Promise.all(
      anteriores.map((id) =>
        primeiraDaConversa(a, conta, id).catch((e) => {
          const status = (e as { status?: number })?.status;
          if (status === 403 || status === 404) return null;
          throw e;
        }),
      ),
    );
    // uma conversa ANTERIOR «incerta» (100 mensagens e nenhuma de conversa) tem começo desconhecido: o corte ficaria tarde demais e repetiria mensagem. Mesma regra da conversa aberta: melhor sem histórico que repetido
    if (lidas.includes('incerta')) {
      res.json(vazio);
      return;
    }
    for (const p of lidas) if (p && p !== 'incerta' && (corte === null || p.corte < corte)) corte = p.corte;
    const m = montarHistorico(linhas, corte === null ? null : new Date(corte * 1000));
    res.json({ mensagens: m.itens, primeira: atual?.primeira ?? null, corte, truncado: m.truncado });
  } catch (e) {
    logger.warn({ err: String(e), conversa }, 'historico antigo: não consegui montar');
    res.status(502).json({ error: 'não consegui ler o histórico agora' });
  }
}

type Acesso = NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>;

/** A 1ª mensagem NATIVA de uma conversa (as 100 mais antigas; o Chatwoot ordena por hora). `null` = ainda sem mensagem; `'incerta'` = 100 mensagens sem nenhuma de conversa. Falha de leitura LANÇA. */
async function primeiraDaConversa(a: Acesso, conta: number, conversa: number): Promise<Primeira | null> {
  const k = `${conta}/${conversa}`;
  const guardada = cortes.get(k);
  if (guardada && guardada.ate >= Date.now()) return guardada.v;
  const r = (await chamar(a.c, 'GET', `conversations/${conversa}/messages`, { sessao: a.sessao, query: { after: '0' } })) as { payload?: unknown } | null;
  const p = primeiraMensagem(r?.payload);
  const v: Primeira | null = p ?? (Array.isArray(r?.payload) && r!.payload.length >= 100 ? 'incerta' : null);
  if (v !== null) {
    if (cortes.size > 2000) cortes.clear();
    cortes.set(k, { ate: Date.now() + CORTE_VALE_MS, v });
  }
  return v;
}

/** Os ids das OUTRAS conversas do contato nas caixas da unidade (as mais antigas primeiro). Sem id de contato, nenhuma (o corte fica só com a conversa aberta). */
async function outrasConversas(a: Acesso, contato: number, atual: number, caixas: readonly number[]): Promise<number[]> {
  if (!Number.isInteger(contato) || contato <= 0 || !caixas.length) return [];
  const r = (await chamar(a.c, 'GET', `contacts/${contato}/conversations`, { sessao: a.sessao })) as { payload?: unknown } | null;
  const lista = Array.isArray(r?.payload) ? (r!.payload as Array<{ id?: unknown; inbox_id?: unknown }>) : [];
  return lista
    .filter((c) => Number.isInteger(Number(c?.id)) && Number(c.id) !== atual && caixas.includes(Number(c.inbox_id)))
    .map((c) => Number(c.id))
    .sort((x, y) => x - y)
    .slice(0, MAX_CONVERSAS_DO_CONTATO);
}
