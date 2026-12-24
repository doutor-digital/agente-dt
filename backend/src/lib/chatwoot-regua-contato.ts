/**
 * A RÉGUA RESPEITA AS ETIQUETAS DO CONTATO (23/12/2026).
 *
 * Quem importa contatos põe `ia-pausada` / `sem-follow-up` / `nao-perturbar` no CONTATO (Imperatriz: 994 com `ia-pausada`, 118 com `sem-follow-up`; rede: milhares), mas a
 * régua só lia as da CONVERSA: no dia em que uma conversa nascesse (o paciente escreveu, a agenda abriu uma), a retomada de Perdido, o encerramento e as rotinas
 * (esquecidos, ex-lead, aniversário) falariam com quem pediu para não ser chamado. O PR #886 fez isso só para a Sofia (`chatwoot-pausa-do-contato.ts`); aqui é a régua.
 *
 * Vale para o que a régua já segura por etiqueta da CONVERSA: retomada, encerramento e as rotinas que falam com o paciente. NÃO vale para o lembrete de consulta, o Pix do sinal,
 * pós-atendimento, alta e cancelamento: são serviço do que o paciente marcou (o mesmo desenho do último portão, `etiquetasQueContam`).
 *
 * Custo: uma leitura `GET contacts/:id/labels` por contato que TEM uma mensagem dessas a sair, guardada em memória (`VALIDADE_*`), com teto de leituras por ciclo. Contato sem
 * candidato não gera chamada nenhuma. Lado seguro: se a leitura falhar, estourar o teto ou o contato estiver marcado, a mensagem NÃO sai neste ciclo (a regra expira só horas depois e o
 * ciclo seguinte tenta de novo). Chave de emergência: `CHATWOOT_PAUSA_DO_CONTATO=0` (a mesma da Sofia) desliga.
 */

import { ETIQUETAS_QUE_SEGURAM_NO_ENVIO } from './chatwoot-regua.js';

/** quanto vale «o contato não tem etiqueta» no mínimo (uma etiqueta posta agora é vista em até isto) */
export const VALIDADE_DO_LIVRE_MS = 30 * 60_000;
/** A validade do «livre» derivada do ciclo da régua: pelo menos 3 ciclos (senão cada ciclo relê quase todo mundo) e nunca menos que `VALIDADE_DO_LIVRE_MS`. */
export const validadeDoLivre = (cicloMs: number): number => Math.max(3 * cicloMs, VALIDADE_DO_LIVRE_MS);
/** quanto vale «o contato está marcado» (marcado segura; tirar a etiqueta libera em até isto — o lado seguro é demorar; o «Devolver para a Sofia» é raro e a regra vive horas) */
export const VALIDADE_DO_MARCADO_MS = 2 * 3600_000;
/** quanto vale «não consegui ler» (não martela o Chatwoot durante uma queda) */
export const VALIDADE_DA_FALHA_MS = 60_000;
/**
 * teto de leituras de contato por ciclo e caixa: o excedente espera o ciclo seguinte (primeira rodada com 994 contatos marcados não faz 994 chamadas de uma vez). Contato já na memória
 * (marcado ou livre) NÃO gasta o teto: só gasta quem nunca foi lido ou venceu a validade, então os marcados saem da frente em poucos ciclos.
 */
export const MAX_LEITURAS_DE_CONTATO_POR_CICLO = 100;
const TETO_DA_MEMORIA = 20_000;

export type VeredictoDoContato = { tipo: 'livre' } | { tipo: 'segura'; etiqueta: string } | { tipo: 'sem-leitura'; motivo: string };

export type MemoriaDoContato = Map<string, { ate: number; veredicto: VeredictoDoContato }>;

/** A etiqueta do contato que segura a régua, ou null. Compara sem caixa e sem espaço, como `herdarPausaDoContato`. */
export function etiquetaDoContatoQueSegura(doContato: readonly string[]): string | null {
  return doContato.find((e) => ETIQUETAS_QUE_SEGURAM_NO_ENVIO.includes(e.trim().toLowerCase())) ?? null;
}

export interface ConferenciaDoContato {
  /** conta + contato: o id do contato é por conta do Chatwoot (a `caixa` serve, cada caixa é de uma conta só) */
  chave: string;
  contatoId: number;
  /** `GET contacts/:id/labels`; null = não deu para ler; pode lançar */
  ler: (contatoId: number) => Promise<string[] | null>;
  memoria: MemoriaDoContato;
  /** leituras já feitas neste ciclo (o objeto é do ciclo) */
  leituras: { feitas: number };
  agora: number;
  maxLeituras?: number;
  /** validade do «livre» (padrão `VALIDADE_DO_LIVRE_MS`; o worker passa `validadeDoLivre(ciclo)`) */
  validadeDoLivreMs?: number;
}

/** O que a régua sabe do contato AGORA. Nunca lança. `sem-leitura` = quem chama NÃO manda. */
export async function conferirEtiquetasDoContato(a: ConferenciaDoContato): Promise<VeredictoDoContato> {
  const guardado = a.memoria.get(a.chave);
  if (guardado && guardado.ate > a.agora) return guardado.veredicto;
  if (a.leituras.feitas >= (a.maxLeituras ?? MAX_LEITURAS_DE_CONTATO_POR_CICLO)) return { tipo: 'sem-leitura', motivo: 'teto de leituras de contato do ciclo' };
  a.leituras.feitas++;
  let veredicto: VeredictoDoContato;
  let validade: number;
  try {
    const etiquetas = await a.ler(a.contatoId);
    if (!etiquetas) {
      veredicto = { tipo: 'sem-leitura', motivo: 'não deu para ler as etiquetas do contato' };
      validade = VALIDADE_DA_FALHA_MS;
    } else {
      const segura = etiquetaDoContatoQueSegura(etiquetas);
      veredicto = segura ? { tipo: 'segura', etiqueta: segura } : { tipo: 'livre' };
      validade = segura ? VALIDADE_DO_MARCADO_MS : (a.validadeDoLivreMs ?? VALIDADE_DO_LIVRE_MS);
    }
  } catch (err) {
    veredicto = { tipo: 'sem-leitura', motivo: `falha ao ler as etiquetas do contato (${String(err).slice(0, 120)})` };
    validade = VALIDADE_DA_FALHA_MS;
  }
  if (a.memoria.size >= TETO_DA_MEMORIA) a.memoria.clear();
  a.memoria.set(a.chave, { ate: a.agora + validade, veredicto });
  return veredicto;
}

/** Quantos ciclos seguidos com leitura de contato que não deu, por caixa, até o aviso. */
export const CICLOS_SEGUIDOS_ATE_O_AVISO = 3;
/** Prefixo FIXO do aviso (para buscar no log). */
export const PREFIXO_DO_AVISO_SEM_LEITURA = 'chatwoot-regua: CONTATO-SEM-LEITURA';

/**
 * Anota o resultado de um ciclo da caixa: `semLeitura` > 0 soma à sequência, 0 zera. Devolve a sequência quando chegou (ou passou) de `CICLOS_SEGUIDOS_ATE_O_AVISO`, senão null.
 */
export function anotarCicloSemLeitura(sequencias: Map<number, number>, caixa: number, semLeitura: number): number | null {
  if (semLeitura <= 0) {
    sequencias.delete(caixa);
    return null;
  }
  const n = (sequencias.get(caixa) ?? 0) + 1;
  sequencias.set(caixa, n);
  return n >= CICLOS_SEGUIDOS_ATE_O_AVISO ? n : null;
}
