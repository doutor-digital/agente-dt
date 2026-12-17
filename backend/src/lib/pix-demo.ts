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
export function pixDeMentira(valor: number, leadId: number, agora: Date = new Date(), clinica: { nome?: string; cidade?: string } = {}): ResultadoDoSinal {
  // o «recebedor» do código vem da configuração da unidade (sem acento e em maiúsculas, como o Pix exige); o campo tem tamanho próprio no formato, aqui só enfeita
  const campo = (v: string | undefined, padrao: string, max: number): string => (v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, max) || padrao;
  const nome = campo(clinica.nome, 'CLINICA DEMO', 25);
  const cidade = campo(clinica.cidade, 'DEMO', 15);
  const novo = !jaGerados.has(leadId);
  jaGerados.add(leadId);
  const centavos = String(Math.round(valor * 100)).padStart(4, '0');
  const url = `00020126DEMONSTRACAO-SEM-VALOR-REAL-${String(leadId).slice(-8).padStart(8, '0')}5204000053039865406${centavos}5802BR59${String(nome.length).padStart(2, '0')}${nome}60${String(cidade.length).padStart(2, '0')}${cidade}62070503***6304DEMO`;
  return { tipo: 'link', url, novo, valor, venceEm: new Date(agora.getTime() + 24 * 3600_000).toISOString(), registrado: true, copiaECola: true };
}
