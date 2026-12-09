/**
 * Régua sem retomada para CANDIDATO A VAGA (chave `chatwoot-regua-sem-candidato`, piloto Parauapebas).
 *
 * O problema, medido (últimos 30 dias até 09/12/2026, conta 1 do CRM, só números): 10 conversas de gente pedindo vaga ou mandando currículo, todas entre 18 e 23/11. A regra do CRM
 * «📄 Currículo ou vaga de emprego» pôs a etiqueta `curriculo` em 8 delas, em minutos. 7 acabaram em «Perdido» e receberam os modelos de reengajamento de LEAD do follow-up de
 * 48/96/120 h (6 os três, 1 os dois primeiros: 20 envios); 6 dessas 7 tinham a etiqueta (17 dos 20 envios), porque a régua olha `sem-follow-up` ali, não `curriculo`.
 * As outras rotinas da régua (esquecidos, ex-lead, aniversário) já param na etiqueta `curriculo` desde 01/12/2026; as retomadas de lead (`RETOMADAS_DE_LEAD`) não paravam.
 * Não cobre: candidato que a regra do CRM não etiquetou (1 das 7 não foi) — reconhecer fala nova está fora desta chave.
 *
 * O que a chave faz: a conversa com a etiqueta `curriculo` não recebe retomada de lead (as mesmas regras que já não saem para quem tem consulta de pé). Só isso. Não mexe na Sofia,
 * em etiqueta, etapa, nota, tarefa, métrica nem no que vai para a Meta, e NÃO reconhece fala nenhuma: a etiqueta vem da regra que o CRM já tem (ou da equipe).
 *
 * Estados: desligado = a régua de sempre (padrão e fora do piloto); «só no papel» = a retomada sai como sempre e o ciclo registra no log quais calaria
 * (`candidato.calaria`); ligado = a retomada não sai.
 */
import type { Estado } from './automacoes-estado.js';
import type { AjustesDaRegua } from './chatwoot-regua.js';

export const ID_REGUA_SEM_CANDIDATO = 'chatwoot-regua-sem-candidato';
/** Só o piloto: o catálogo (`automacoes.ts`) também diz `soNasUnidades`, mas aqui é a trava de verdade. Caxias e Petrópolis nunca entram. */
export const UNIDADES_DA_REGUA_SEM_CANDIDATO: readonly string[] = ['doutor-hernia-parauapebas'];

/** O estado da chave numa unidade: fora do piloto é SEMPRE desligado, e sem a leitura do estado (testes, portas faltando) também. */
export function estadoDaReguaSemCandidato(slug: string, lerEstado?: (slug: string, automacao: string) => Estado): Estado {
  if (!UNIDADES_DA_REGUA_SEM_CANDIDATO.includes(slug) || !lerEstado) return 'desligado';
  return lerEstado(slug, ID_REGUA_SEM_CANDIDATO);
}

/**
 * Os ajustes da régua com o estado da chave dentro. Desligada, devolve o MESMO objeto de antes (sem o campo novo): a régua é byte a byte a de sempre.
 * Uma conta só para o worker e para a prévia do dia (`scripts/previa-regua.ts`), para a prévia nunca mostrar o que o worker não manda.
 */
export function ajustesComCandidato(regua: AjustesDaRegua | undefined, estado: Estado): AjustesDaRegua | undefined {
  return estado === 'desligado' ? regua : { ...regua, calarCandidato: estado };
}
