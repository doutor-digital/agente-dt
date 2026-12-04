/**
 * Simulador da clínica: «estamos numa simulação?» — uma resposta só, para o código inteiro.
 *
 * A clínica testa a Sofia como se fosse paciente e vê EXATAMENTE o que o paciente receberia. Para isso o teste roda o MESMO grafo e o
 * mesmo pós-processamento da produção; o que muda é só o que toca o mundo (Kommo, franquia, Asaas, WhatsApp, Telegram). Esse corte
 * não pode depender de cada chamador lembrar de pular a escrita: o contexto vive num `AsyncLocalStorage`, então vale também para o que
 * a produção dispara sem esperar (`void promessa`), e os pontos de saída de baixo nível (rede, Telegram, Kommo, aviso ao João) o consultam.
 *
 * Falha FECHADA: dentro da simulação, o que não está na lista do que pode (LLM e leitura) é recusado e fica no livro de efeitos.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface EfeitoBloqueado {
  /** Por onde tentou sair: `rede`, `kommo`, `telegram`, `whatsapp`, `banco`… */
  via: string;
  /** O que tentou fazer, em texto curto (método + destino, ou o nome do método do cliente). */
  acao: string;
}

export interface ContextoDaSimulacao {
  /** Identifica a rodada (aparece no log); a thread do grafo usa outro nome. */
  id: string;
  /** O cartão de mentira desta conversa: o `createKommoClient` devolve um Kommo que só conhece ele (ver `kommo-simulado.ts`). */
  cartao: { leadId: number; nome: string };
  /** Tudo o que tentou tocar o mundo real e foi barrado (ou simulado). Vai para a resposta, para a clínica ver o que o paciente NÃO sofreria. */
  efeitos: EfeitoBloqueado[];
  /** O que a rodada gastou com o modelo (USD) e quantas chamadas fez: a única despesa real de um teste. Somado por `recordLlmCall`. */
  custoUsd: number;
  chamadasAoModelo: number;
  /** Quantas escritas foram tentadas/simuladas (sem deduplicar): quem chama uma ferramenta compara antes e depois para saber se ela FEZ algo ou recusou. */
  escritas: number;
}

const armazenamento = new AsyncLocalStorage<ContextoDaSimulacao>();

export function emSimulacao(): boolean {
  return armazenamento.getStore() !== undefined;
}

export function contextoDaSimulacao(): ContextoDaSimulacao | undefined {
  return armazenamento.getStore();
}

/** Roda `fn` dentro da simulação. O livro de efeitos é devolvido junto, mesmo se `fn` lançar (por isso o objeto sai por referência). */
export function rodarNaSimulacao<T>(
  id: string,
  cartao: ContextoDaSimulacao['cartao'],
  fn: (contexto: ContextoDaSimulacao) => Promise<T>,
): Promise<T> {
  const contexto: ContextoDaSimulacao = { id, cartao, efeitos: [], custoUsd: 0, chamadasAoModelo: 0, escritas: 0 };
  return armazenamento.run(contexto, () => fn(contexto));
}

/** Anota (sem lançar) que algo tentou tocar o mundo e foi impedido. Fora da simulação não faz nada. */
export function registrarEfeitoBloqueado(via: string, acao: string): void {
  const contexto = armazenamento.getStore();
  if (!contexto) return;
  contexto.escritas += 1;
  // sem repetição seguida e com teto: um laço não pode encher a memória de uma rodada
  const ultimo = contexto.efeitos[contexto.efeitos.length - 1];
  if (ultimo && ultimo.via === via && ultimo.acao === acao) return;
  if (contexto.efeitos.length < 200) contexto.efeitos.push({ via, acao });
}

/** Soma uma chamada ao modelo na conta da rodada. Fora da simulação não faz nada. */
export function somarCustoDaSimulacao(usd: number): void {
  const contexto = armazenamento.getStore();
  if (!contexto) return;
  contexto.custoUsd += Number.isFinite(usd) ? usd : 0;
  contexto.chamadasAoModelo += 1;
}

/** Lançado quando um caminho da simulação tenta sair para o mundo real por onde não pode. */
export class ToqueNoMundoReal extends Error {
  constructor(
    readonly via: string,
    readonly acao: string,
  ) {
    super(`simulação: ${via} recusado (${acao}) — nada sai para o mundo real`);
    this.name = 'ToqueNoMundoReal';
  }
}
