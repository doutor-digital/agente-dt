/**
 * «A EQUIPE ENTROU NA CONVERSA»: a regra de quando a Sofia volta, ESCOLHIDA POR CLÍNICA (decisão do João, 15/12/2026).
 *
 * Antes, a regra era uma só para a rede toda: a Sofia voltava sozinha 1 h depois da última fala da equipe (pedido de 30/10) e a fala da equipe
 * «vencia» em 24 h. A Dra. Luana (Salto e Tatuí, 10/12) pediu o contrário: «quando iniciarmos uma conversa, a IA fica desligada», e que ela só
 * volte se o paciente clicar num anúncio NOVO. O João fez dessa regra o PADRÃO e deixou duas saídas por clínica (no console, catálogo de automações):
 *
 *  - `fica`      (chave `equipe-entrou-fica`, nasce LIGADA em todas): equipe falou (ou a passagem marcou «Pausar IA») → a Sofia fica desligada até ALGUÉM
 *                desmarcar; clique novo em anúncio → ela desmarca e responde; paciente sem anúncio → segue com a equipe.
 *  - `volta-24h` (chave `equipe-entrou-volta-24h`, nasce desligada): a mesma volta automática de antes, mas com 24 h sem fala da equipe (e não 1 h).
 *  - `hoje`      (as duas desligadas): exatamente o comportamento de antes (1 h no Kommo; no CRM, resolver a conversa devolve).
 *
 * Esta é a ÚNICA porta que responde «qual é a regra desta clínica?»: quem decide a volta (worker do Kommo, porta da equipe, portão da caixinha, CRM) pergunta
 * AQUI, em vez de ler as duas chaves cada um por si (e discordar). Caxias e Petrópolis ficam sempre em `hoje` (veto do João): o código recusa mesmo com `*` ou
 * linha gravada na tela.
 */
import { automacaoLigada } from './automacoes-estado.js';
import { UNIDADES_FORA_DA_REGRA_DA_EQUIPE } from './automacoes.js';

export const AUTOMACAO_EQUIPE_FICA = 'equipe-entrou-fica';
export const AUTOMACAO_EQUIPE_VOLTA_24H = 'equipe-entrou-volta-24h';

export type RegraDaEquipe = 'fica' | 'volta-24h' | 'hoje';

/** Minutos sem fala da equipe para a volta da regra de 24 h. */
export const VOLTA_24H_MIN = 24 * 60;
/**
 * Até quando a fala da equipe ainda vale na regra `fica` (a «até alguém desmarcar» não é infinita: a conversa oficial é lida em 40 mensagens, e
 * paciente que volta 3 meses depois, sem anúncio, já é outra história). O padrão de antes era 24 h.
 */
export const JANELA_DA_EQUIPE_QUE_FICA_MS = 90 * 24 * 3600_000;

/**
 * A unidade está no veto? Vale a lista exata E as gêmeas da mesma conta (`caxias-resgate`, `doutor-hernia-petropolis-financeiro`…): tira o prefixo `doutor-hernia-` e o sufixo
 * `-resgate`/`-financeiro`/`-tratamento` antes de comparar. Hoje não existe gêmea de Caxias nem de Petrópolis no banco (conferido 15/12); isto é para quando criarem.
 */
export function foraDaRegraDaEquipe(slug: string): boolean {
  if (UNIDADES_FORA_DA_REGRA_DA_EQUIPE.includes(slug)) return true;
  const base = slug.replace(/^doutor-hernia-/, '').replace(/-(resgate|financeiro|tratamento)$/, '');
  return UNIDADES_FORA_DA_REGRA_DA_EQUIPE.some((u) => u.replace(/^doutor-hernia-/, '') === base);
}

/** A regra desta clínica. Vetadas (Caxias, Petrópolis) = `hoje`. Se as duas chaves estiverem ligadas, vale a de 24 h (a escolha mais específica). */
export function regraDaEquipe(slug: string, env: NodeJS.ProcessEnv = process.env): RegraDaEquipe {
  if (foraDaRegraDaEquipe(slug)) return 'hoje';
  if (automacaoLigada(slug, AUTOMACAO_EQUIPE_VOLTA_24H, env.EQUIPE_ENTROU_VOLTA_24H_SLUGS)) return 'volta-24h';
  if (automacaoLigada(slug, AUTOMACAO_EQUIPE_FICA, env.EQUIPE_ENTROU_FICA_SLUGS)) return 'fica';
  return 'hoje';
}
