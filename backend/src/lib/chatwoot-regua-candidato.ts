/**
 * Régua sem retomada para CANDIDATO A VAGA (chave `chatwoot-regua-sem-candidato`, piloto Parauapebas).
 *
 * O problema, medido (últimos 30 dias até 09/12/2026, conta 1 do CRM, só números): 9 conversas com a etiqueta `curriculo` (posta em minutos pela regra do CRM
 * «📄 Currículo ou vaga de emprego»), todas entre 18 e 23/11, nenhuma depois. 7 delas receberam 19 follow-ups de LEAD (7 de 48 h, 7 de 96 h, 5 de 120 h, caixa 3, 21 a 28/11),
 * porque a régua olha `sem-follow-up` nesse ponto, não `curriculo`.
 * As outras rotinas da régua (esquecidos, ex-lead, aniversário) já param na etiqueta `curriculo` desde 01/12/2026; as retomadas de lead (`RETOMADAS_DE_LEAD`) não paravam.
 * Não cobre: candidato que a regra do CRM não etiquetou — reconhecer fala nova está fora desta chave.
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
