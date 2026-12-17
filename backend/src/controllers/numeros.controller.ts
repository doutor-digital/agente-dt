/**
 * Tela «Números» do CRM (Doutor Digital Atende) — a API e a moldura da tela. SÓ para a GESTÃO da conta (administradora ou gestor da lista): a atendente recebe
 * 403 mesmo chamando a URL direto; o item do menu.js também nem aparece para ela, mas é este arquivo que garante.
 *
 *  - GET /api/public/funil/numeros?conta=N — cada número de WhatsApp da conta: número, caixa, oficial × não oficial, conectado, última mensagem de paciente, link.
 *  - GET /funil/numeros — a moldura (iframe do item «Números» do menu.js); não traz dado nenhum.
 *
 * SÓ LEITURA (Chatwoot, Kapso e Evolution): a tela mostra, nada se grava nem se envia. A conta do que cada leitura quer dizer está em `lib/numeros-conectados.ts`.
 * A resposta fica guardada 60 s por conta (várias abas e pessoas da gestão não repetem as leituras; o botão «atualizar» da tela também passa por aqui); com alguma linha «sem leitura», só 10 s.
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { contaChatwootDoAmbiente, chamar, contextoDaCaixa, unidadesDaContaDoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade, numeroDaCaixa } from '../lib/chatwoot-unidades.js';
import { podeVerGestaoNaConta } from '../lib/chatwoot-sessao.js';
import { kapsoReal } from '../lib/caixa-vigia.js';
import { configDaEvolution, fusoDoCadastro, inboxesDaResposta, lerEvolution, linkDoKapso, montarTela, serieDaTela, type CaixaDaTela, type PortasDaTela, type RespostaDaTela } from '../lib/numeros-conectados.js';
import { paginaDosNumeros } from '../lib/numeros-pagina.js';
import { sessaoDaAtendente } from './funil.controller.js';

const VALE_MS = 60_000;
/** Resposta com alguma linha «sem leitura» (uma API que falhou ou demorou) vale pouco: quem aperta «atualizar» logo depois não pode receber o mesmo cinza guardado por um minuto. */
const VALE_DEGRADADA_MS = 10_000;
const guardado = new Map<number, { ate: number; v: Promise<RespostaDaTela> }>();

let portasForcadas: ((conta: number) => PortasDaTela) | undefined;
let agoraForcado: (() => number) | undefined;
/** Só para teste: troca as portas (o mundo de fora) e o relógio, e esquece o que estava guardado. */
export function _usarNosNumeros(o: { portas?: (conta: number) => PortasDaTela; agora?: () => number }): void {
  portasForcadas = o.portas;
  agoraForcado = o.agora;
  guardado.clear();
}
const agora = (): number => (agoraForcado ?? Date.now)();

/** «Parauapebas» (a cidade dos dados dos modelos) ou, sem ela, o nome da clínica ou o slug sem o prefixo. */
function nomeDaUnidade(slug: string): string {
  const d = configDaUnidade(slug)?.dadosModelos;
  const nome = (d?.cidade || d?.nome || slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')).trim();
  return nome.slice(0, 80);
}

/** As caixas de WhatsApp (oficial e não oficial) das unidades da conta. O histórico fica de fora. */
export function caixasDaContaParaTela(conta: number): CaixaDaTela[] {
  const saida: CaixaDaTela[] = [];
  for (const slug of unidadesDaContaDoChatwoot(conta)) {
    for (const cx of configDaUnidade(slug)?.caixas ?? []) {
      if (cx.tipo !== 'cloud' && cx.tipo !== 'evolution') continue;
      saida.push({ caixa: cx.id, slug, tipo: cx.tipo, instancia: cx.tipo === 'evolution' ? (cx.instanciaEvolution ?? null) : null, numeroKapso: cx.tipo === 'cloud' ? numeroDaCaixa(cx.id) : null });
    }
  }
  return saida;
}

function portasReais(a: NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>, conta: number): PortasDaTela {
  return portasDaConta(a.c, conta);
}

/** As portas da tela «Números» com o contexto (token) da CONTA: serve à tela (depois do login da gestão) e ao sino de avisos (varredura de fundo, sem pessoa). */
export function portasDaConta(ctx: ContextoChatwoot, conta: number): PortasDaTela {
  const evo = configDaEvolution();
  const chaveKapso = (process.env.KAPSO_API_KEY ?? '').trim();
  return {
    agora,
    caixas: () => caixasDaContaParaTela(conta),
    // as caixas são as da CONFIGURAÇÃO da conta (a pessoa da gestão já foi conferida): o nome e o número delas vêm com o token da conta, não com o que o login enxerga
    inboxes: async () => inboxesDaResposta(await chamar(ctx, 'GET', 'inboxes', { origem: 'numeros' })),
    kapso: async () => {
      if (!chaveKapso) return null;
      const m = await kapsoReal(chaveKapso).numeros();
      return m.size ? m : null; // o leitor do vigia devolve vazio quando o Kapso não respondeu: a conta sempre tem número
    },
    evolution: async () => (evo ? lerEvolution(evo) : null),
    serie: async (caixa, _slug, agoraMs, tz) => {
      const c = contextoDaCaixa(ctx, caixa);
      if (!c) return null;
      return serieDaTela(c, caixa, agoraMs, tz);
    },
    unidade: async (slug) => {
      const u = await prisma.unit.findUnique({ where: { slug }, select: { businessHoursTimezone: true, spineTimezone: true } }).catch(() => null);
      return { nome: nomeDaUnidade(slug), tz: fusoDoCadastro(u) };
    },
    linkDoKapso: linkDoKapso(process.env.KAPSO_PROJECT_ID),
    evolutionPublica: evo?.publica ?? null,
  };
}

export async function numerosHandler(req: Request, res: Response): Promise<void> {
  // antes da sessão: o 401 e o 403 também não podem ficar guardados por navegador ou proxy
  res.set('Cache-Control', 'no-store');
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  // a gestão = administradora da conta, ou gestor da lista do servidor; atendente (e qualquer outro papel) nunca passa
  if (!podeVerGestaoNaConta(a.c, a)) {
    res.status(403).json({ error: 'esta tela é só para a gestão. Peça acesso à Suzanne.', semPermissao: true });
    return;
  }
  const conta = a.c.conta!.conta;
  try {
    const g = guardado.get(conta);
    let v: Promise<RespostaDaTela>;
    if (g && g.ate > agora()) v = g.v;
    else {
      v = montarTela(portasForcadas ? portasForcadas(conta) : portasReais(a, conta));
      const entrada = { ate: agora() + VALE_MS, v };
      guardado.set(conta, entrada);
      void v.then((r) => {
        if (r.unidades.some((u) => u.numeros.some((n) => n.estado === 'sem-leitura'))) entrada.ate = Math.min(entrada.ate, agora() + VALE_DEGRADADA_MS);
      }, () => {});
      // falha NÃO fica guardada: o próximo pedido tenta de novo
      v.catch(() => {
        if (guardado.get(conta)?.v === v) guardado.delete(conta);
      });
    }
    res.json(await v);
  } catch (e) {
    logger.warn({ err: String(e).slice(0, 300), conta }, 'numeros: leitura falhou');
    res.status(502).json({ error: 'não consegui ler os números agora — tente de novo em instantes' });
  }
}

/** A moldura da tela. Fora do CRM (sem sessão) ela fica no aviso «abra pelo menu»; quem manda no dado é a API acima. */
export function paginaNumerosHandler(_req: Request, res: Response): void {
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">CRM não configurado.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDosNumeros(new URL(conta.url).origin));
}
