/**
 * A porta única da verificação de saída: tudo que um MODELO escreveu e vai ao paciente passa por aqui antes do envio.
 *
 * Hoje ela só embrulha `detectarVazamento` (bastidor, chamada de ferramenta em texto, placeholder, raciocínio). A decisão é
 * IDÊNTICA à do detector: o ganho é haver um só lugar para acrescentar uma regra de saída nova, em vez de cada barreira
 * (entrega do webhook, entrega do salesbot, régua de follow-up, canal Meta, simulação da entrega) chamar o detector por conta própria.
 *
 * Ainda NÃO é a única: as checagens que o grafo (`agent/graph.ts`) faz para decidir se uma refeita serve continuam chamando o detector direto —
 * tocar o grafo fica para um PR próprio (um PR por vez em graph.ts). `saida-so-pela-porta.test.ts` lista essas exceções e falha se aparecer outra.
 *
 * Pura: sem banco, sem relógio, sem rede.
 */
import { detectarVazamento, type Vazamento } from '../services/vazamento.js';

export interface VerificacaoDaSaida {
  /** `true` = pode seguir para o envio */
  ok: boolean;
  /** o achado que barrou (null quando `ok`) — `explicarVazamento` descreve para o registro */
  vazamento: Vazamento | null;
}

export function verificarSaida(texto: string | null | undefined): VerificacaoDaSaida {
  const vazamento = detectarVazamento(texto ?? '');
  return { ok: !vazamento, vazamento };
}
