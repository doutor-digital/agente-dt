/**
 * «A Sofia responderia este paciente AGORA?» — para a faixa da conversa no CRM (chatwoot-botao-pausar.ts).
 *
 * A faixa verde «A Sofia está respondendo este paciente» não pode aparecer só porque a conversa não tem a etiqueta de pausa: a Sofia também fica calada
 * para paciente em tratamento, conversa passada para a equipe, clínica pausada, fora do horário dela... A recepção confia na faixa e o paciente ficaria sem
 * resposta. Esta função responde com as MESMAS peças que a Sofia usa para decidir (nenhuma regra copiada aqui):
 *  - `emPausa(unit)`            — a pausa da clínica toda (chatwoot-ia.ts, antes de ler a conversa);
 *  - `foraDoHorarioDaIa(unit)`  — o horário da IA (idem);
 *  - `motivoDeNaoResponder()`   — grupo, contato interno, «Esperando humano», paciente em tratamento (chatwoot-sofia.ts);
 *  - sem telefone               — a Sofia não responde conversa sem telefone (chatwoot-ia.ts).
 * A ORDEM é a de chatwoot-ia.ts (`rodarSofiaDessaConversa`): pausa da clínica → horário → motivo da conversa → telefone. A pausa DESTA conversa (etiqueta
 * `ia-pausada`) NÃO entra aqui: ela tem faixa própria (laranja, com «Devolver para a Sofia»); por isso a conversa é avaliada como se essa etiqueta não
 * existisse — o que sobra é o que continuaria calando a Sofia depois de devolvida.
 *
 * Não cobre o que só se sabe mexendo no Kommo ou no histórico (cartão ativo no Kommo, teto diário, última fala da equipe): a faixa nunca consulta o Kommo.
 */
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { emPausa } from './pausa-unidade.js';
import { foraDoHorarioDaIa } from './chatwoot-horario-da-ia.js';

export type MotivoDaSofiaCalada = 'sem-unidade' | 'pausa-da-clinica' | 'fora-do-horario' | 'grupo' | 'interno' | 'esperando-humano' | 'em-tratamento' | 'sem-telefone' | 'outro';

export interface SofiaCalada {
  motivo: MotivoDaSofiaCalada;
  /** só na pausa da clínica: quando a Sofia volta (ISO) */
  ate: string | null;
}

const DO_MOTIVO_DA_CONVERSA: Readonly<Record<string, MotivoDaSofiaCalada>> = {
  grupo: 'grupo',
  interno: 'interno',
  'esperando-humano': 'esperando-humano',
  'em-tratamento': 'em-tratamento',
};

/**
 * Por que a Sofia ficaria calada nesta conversa agora (sem contar a pausa da própria conversa)? `null` = ela responderia.
 * `outro` = um motivo novo de `motivoDeNaoResponder` que esta tela ainda não conhece: a faixa diz só «a equipe atende», sem inventar o porquê.
 */
export function porQueASofiaFicaCalada(unit: Unit | null, lida: ConversaLida, agora: Date = new Date()): SofiaCalada | null {
  if (!unit) return { motivo: 'sem-unidade', ate: null };
  if (emPausa(unit, agora)) return { motivo: 'pausa-da-clinica', ate: unit.pausaAte ? unit.pausaAte.toISOString() : null };
  if (foraDoHorarioDaIa(unit, agora)) return { motivo: 'fora-do-horario', ate: null };
  const semAPausaDaConversa: ConversaLida = { ...lida, etiquetas: lida.etiquetas.filter((e) => e !== ETIQUETA_PAUSA) };
  const daConversa = motivoDeNaoResponder(semAPausaDaConversa);
  if (daConversa) return { motivo: DO_MOTIVO_DA_CONVERSA[daConversa] ?? 'outro', ate: null };
  if (!lida.telefone) return { motivo: 'sem-telefone', ate: null };
  return null;
}
