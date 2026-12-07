import { looksLikeName } from '../agent/name-capture.js';
import { nomeAncoradoNaConversa } from '../agent/titulo-ancorado.js';

/**
 * O que é BASTIDOR para o eval (a produção executa e chama o modelo de novo; o laço está em `volta-completa.ts`) e o que a produção ACEITARIA.
 *
 * Bastidor: etiqueta, título, etapa e a captura de campos. Fica de fora do laço (o eval avalia a chamada planejada) o bastidor que a produção RECUSARIA
 * com um texto que manda a Sofia falar outra coisa: título que não parece nome ou não está nas falas do paciente («NÃO gravei… pergunte o nome») e mover
 * para as etapas 142/143 («RECUSADO… use outra ferramenta»). Inventar um «OK» ali seria testar outra conversa.
 */

/** Bastidor fixo: etiqueta, título, etapa e a captura unificada de campos (`registrar_campo`, ligada pelo ambiente do serviço). */
const BASTIDOR_FIXO = new Set(['aplicar_tag', 'atualizar_titulo_lead', 'mover_etapa', 'registrar_campo']);
/** Etapas de ganho e perdido: a produção recusa movê-las por `mover_etapa` (agent/tools.ts). */
const ETAPAS_RECUSADAS = new Set([142, 143]);

export interface ChamadaDeFerramenta {
  name: string;
  id?: string;
  args?: Record<string, unknown>;
}

export interface ContextoDaVolta {
  /** Nomes das ferramentas por regra de campo da unidade (`lead_field_rules.toolName`: registra_*, salvar_*, marcar_*…). */
  nomesDeCampo: ReadonlySet<string>;
  /** O que o paciente escreveu na conversa do caso — a prova que a produção exige para gravar um nome no título. */
  falasDoPaciente: readonly string[];
}

export function ehDeBastidor(nome: string, nomesDeCampo: ReadonlySet<string> = new Set()): boolean {
  return BASTIDOR_FIXO.has(nome) || nomesDeCampo.has(nome);
}

/** PURA: a produção aceitaria esta chamada de bastidor? Quando ela recusaria com um texto que muda a fala, não há volta. */
export function producaoAceitaria(c: ChamadaDeFerramenta, ctx: ContextoDaVolta): boolean {
  if (c.name === 'mover_etapa') {
    // número de verdade, como o zod da produção exige ("123" ou null seriam recusados lá)
    const etapa = c.args?.statusId;
    return typeof etapa === 'number' && Number.isFinite(etapa) && !ETAPAS_RECUSADAS.has(etapa);
  }
  if (c.name === 'atualizar_titulo_lead') {
    const nome = typeof c.args?.nome === 'string' ? c.args.nome : '';
    // Mais rígido que a produção de propósito: lá, sem âncora nas falas, ela ainda lê o contato no Kommo — aqui não há Kommo.
    return looksLikeName(nome) && nomeAncoradoNaConversa(nome, ctx.falasDoPaciente).ancorado;
  }
  return true;
}

/** PURA: um resultado no estilo "OK — …" da produção (agent/tools.ts), sem executar nada e sem citar teste. */
export function resultadoSimulado(c: ChamadaDeFerramenta): string {
  if (c.name === 'aplicar_tag') return 'OK — tag aplicada no lead.';
  if (c.name === 'mover_etapa') return 'OK — lead movido de etapa.';
  if (c.name === 'atualizar_titulo_lead') return 'OK — título atualizado.';
  if (c.name === 'resumir_lead_para_sdr') return 'OK — resumo postado como nota interna no lead.';
  return 'OK — campo gravado no cartão.';
}
