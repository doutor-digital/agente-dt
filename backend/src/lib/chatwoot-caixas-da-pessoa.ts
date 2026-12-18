/**
 * AS CAIXAS QUE A PESSOA ATENDE, para telas que antes confiavam só na CONTA do login («Grupos» e «Resgate de leads»).
 *
 * O problema (18/12/2026): a unidade sai da conta do Chatwoot, então qualquer login da conta lia tudo da unidade, inclusive o login de treinamento (agente só da caixa 5, a de vídeos)
 * que via 32 grupos reais e 829 pacientes de Parauapebas. As conversas já respeitam as caixas (o Chatwoot só devolve as caixas de que a pessoa é membro; administrador vê todas);
 * estas telas passam a respeitar a MESMA lista, lida com o login da própria pessoa (GET /inboxes), a mesma regra de `atendenteDaUnidade` (aprendizados.controller.ts).
 *
 * Falha FECHADA: se a lista não puder ser lida, a tela não mostra nada (`falha`), nunca «deixa passar». Só leitura. A lista vale 60 s por pessoa e conta (a bolinha dos Grupos pergunta de poucos em poucos segundos),
 * e uma falha NÃO fica guardada. Módulo puro (a leitura entra por parâmetro).
 */

import { configDaUnidade } from './chatwoot-unidades.js';
import { logger } from './logger.js';

export type VereditoDasCaixas = 'ok' | 'nao-atende' | 'falha';

const VALE_MS = 60_000;
const MAX_GUARDADAS = 500;
const guardadas = new Map<string, { ate: number; v: ReadonlySet<number> }>();
/** a leitura em andamento por pessoa: pedidos ao mesmo tempo (a bolinha dos Grupos, a lista, o Resgate) esperam a MESMA ida ao CRM */
const emAndamento = new Map<string, Promise<ReadonlySet<number>>>();

/**
 * TODAS as caixas que falam com paciente desta unidade (WhatsApp oficial e não oficial), inclusive a que tem lista de automações (o 0153 de anúncios), que o mapa da régua deixa de fora; só as de
 * histórico (arquivo) ficam de fora. A caixa de vídeos de treinamento não é de unidade nenhuma, então não está aqui. `caixas` entra por parâmetro nos testes.
 */
export function caixasDaUnidadeNoCrm(slug: string, caixas: ReadonlyArray<{ id: number; tipo: string }> | undefined = configDaUnidade(slug)?.caixas): number[] {
  return (caixas ?? []).filter((c) => c.tipo !== 'historico').map((c) => c.id);
}

export function _esquecerCaixasDasPessoas(): void {
  guardadas.clear();
  emAndamento.clear();
}

/** As caixas da pessoa (do cache de 60 s ou lidas agora). Quem chama trata a falha. */
export async function caixasDaPessoa(chave: string, ler: () => Promise<readonly number[]>, agora: () => number = Date.now): Promise<ReadonlySet<number>> {
  const t = agora();
  const g = guardadas.get(chave);
  if (g && g.ate > t) return g.v;
  const indo = emAndamento.get(chave);
  if (indo) return indo;
  const p = (async () => {
    const v = new Set((await ler()).filter((n) => Number.isInteger(n) && n > 0));
    if (guardadas.size >= MAX_GUARDADAS) for (const [k, x] of guardadas) if (x.ate <= t) guardadas.delete(k);
    if (guardadas.size >= MAX_GUARDADAS) guardadas.clear();
    guardadas.set(chave, { ate: t + VALE_MS, v });
    return v;
  })();
  emAndamento.set(chave, p);
  // sai de «em andamento» quando termina (certo ou com erro); a falha NÃO fica guardada
  const solta = () => { if (emAndamento.get(chave) === p) emAndamento.delete(chave); };
  p.then(solta, solta);
  return p;
}

/**
 * A pessoa atende ao menos UMA das caixas `alvo`? `alvo` vazio = a unidade não tem caixa conhecida: ninguém passa (não chuto).
 * `chave` = conta + id da pessoa. Falha de leitura = `falha` (e não fica guardada).
 */
export async function conferirCaixas(chave: string, ler: () => Promise<readonly number[]>, alvo: readonly number[], agora: () => number = Date.now): Promise<VereditoDasCaixas> {
  if (!alvo.length) {
    // unidade sem caixa conhecida (configuração descartada ou incompleta): ninguém passa, e o motivo fica no log (sem nome nem telefone: só a chave conta:pessoa)
    logger.warn({ pessoa: chave }, 'caixas-da-pessoa: a unidade não tem caixa cadastrada — tela recusada para todos (confira a configuração do CRM da unidade)');
    return 'nao-atende';
  }
  let minhas: ReadonlySet<number>;
  try {
    minhas = await caixasDaPessoa(chave, ler, agora);
  } catch {
    return 'falha';
  }
  return alvo.some((cx) => minhas.has(cx)) ? 'ok' : 'nao-atende';
}
