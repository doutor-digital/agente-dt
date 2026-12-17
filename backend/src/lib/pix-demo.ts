/**
 * O PIX DE MENTIRA da clínica de demonstração (`ehUnidadeDemo`): o sinal de R$ 50 que a Sofia «gera» na demonstração não passa pelo Asaas — não existe cobrança, ninguém paga, nada
 * fica esperando baixa. O código tem o formato de um «Pix copia e cola» (para a conversa parecer a de sempre), mas NÃO é um Pix válido: a chave é a palavra DEMONSTRACAO e o
 * app de nenhum banco o aceita. Determinístico por conversa (chamar de novo devolve o MESMO código, como o Pix de verdade).
 */
import type { ResultadoDoSinal } from './sinal-pix.js';

/** Conversas que já receberam o código (o Pix de verdade, chamado de novo, devolve o MESMO e diz que não é novo). Memória do processo: basta para a demonstração. */
const jaGerados = new Set<number>();
/** Só para teste. */
export function _esquecerPixsDeMentira(): void {
  jaGerados.clear();
}

/** Vale 24 h a partir de agora; o texto do sinal só mostra o dia. */
export function pixDeMentira(valor: number, leadId: number, agora: Date = new Date()): ResultadoDoSinal {
  const novo = !jaGerados.has(leadId);
  jaGerados.add(leadId);
  const centavos = String(Math.round(valor * 100)).padStart(4, '0');
  const url = `00020126DEMONSTRACAO-SEM-VALOR-REAL-${String(leadId).slice(-8).padStart(8, '0')}5204000053039865406${centavos}5802BR5913CLINICA DEMO6009HORTOLANDIA62070503***6304DEMO`;
  return { tipo: 'link', url, novo, valor, venceEm: new Date(agora.getTime() + 24 * 3600_000).toISOString(), registrado: true, copiaECola: true };
}
