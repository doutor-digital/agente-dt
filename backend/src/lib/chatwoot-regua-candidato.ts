/**
 * Régua sem retomada para CANDIDATO A VAGA (chave `chatwoot-regua-sem-candidato`, piloto Parauapebas).
 *
 * O problema, medido (últimos 30 dias, conta 1 do CRM): 10 conversas de gente pedindo vaga ou mandando currículo. A regra do CRM «📄 Currículo ou vaga de emprego»
 * pôs a etiqueta `curriculo` em 8 em poucos minutos, e a equipe passou 6 para «Perdido» (como a nota da regra manda). Só que o follow-up de 48/96/120 h da régua olha
 * `sem-follow-up`, não `curriculo`: 7 dessas conversas receberam os três modelos de reengajamento de LEAD (dois de 7 chegaram a 2). As outras rotinas da régua (esquecidos,
 * ex-lead, aniversário) já param na etiqueta `curriculo` desde 01/12/2026; as retomadas de lead (`RETOMADAS_DE_LEAD`) não paravam.
 *
 * O que a chave faz: a conversa com a etiqueta `curriculo` não recebe retomada de lead (as mesmas regras que já não saem para quem tem consulta de pé). Só isso. Não mexe na Sofia,
 * em etiqueta, etapa, nota, tarefa, métrica nem no que vai para a Meta, e NÃO reconhece fala nenhuma: a etiqueta vem da regra que o CRM já tem (ou da equipe).
 *
 * Estados: desligado = a régua de sempre (padrão e fora do piloto); «só no papel» = a retomada sai como sempre e o ciclo registra no log quais calaria
 * (`candidato.calaria`); ligado = a retomada não sai.
 */
import type { Estado } from './automacoes-estado.js';

export const ID_REGUA_SEM_CANDIDATO = 'chatwoot-regua-sem-candidato';
/** Só o piloto: o catálogo (`automacoes.ts`) também diz `soNasUnidades`, mas aqui é a trava de verdade. Caxias e Petrópolis nunca entram. */
export const UNIDADES_DA_REGUA_SEM_CANDIDATO: readonly string[] = ['doutor-hernia-parauapebas'];

/** O estado da chave numa unidade: fora do piloto é SEMPRE desligado, e sem a leitura do estado (testes, portas faltando) também. */
export function estadoDaReguaSemCandidato(slug: string, lerEstado?: (slug: string, automacao: string) => Estado): Estado {
  if (!UNIDADES_DA_REGUA_SEM_CANDIDATO.includes(slug) || !lerEstado) return 'desligado';
  return lerEstado(slug, ID_REGUA_SEM_CANDIDATO);
}
