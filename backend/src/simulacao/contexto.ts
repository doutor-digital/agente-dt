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
  /** O host da franquia DESTA unidade (de `spineBaseUrl`): o único para onde o POST `…/search` (leitura) pode ir. Sem ele, nenhum POST sai. */
  hostDaFranquia?: string;
  /** Quantas escritas foram tentadas/simuladas na rodada inteira (sem deduplicar). Só estatística: para saber o que UMA ferramenta fez, use `emUmaChamada`. */
  escritas: number;
  /**
   * As chamadas Anthropic desta rodada vão pela fila de LOTE (50 % do preço, resposta em minutos; ver `lib/anthropic-lote.ts`). SÓ para bateria/rotina
   * sem ninguém esperando: a página de teste (uma pessoa olhando a tela) nunca liga isto.
   */
  lote?: boolean;
}

const armazenamento = new AsyncLocalStorage<ContextoDaSimulacao>();
/** Contador de UMA chamada de ferramenta. O ToolNode roda as chamadas do mesmo passo em paralelo (e a produção solta escritas sem esperar), então comparar o contador da rodada antes/depois atribuiria a escrita de uma chamada à outra. */
const daChamada = new AsyncLocalStorage<{ escritas: number }>();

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
  opcoes: { hostDaFranquia?: string; lote?: boolean } = {},
): Promise<T> {
  const contexto: ContextoDaSimulacao = { id, cartao, efeitos: [], custoUsd: 0, chamadasAoModelo: 0, escritas: 0, hostDaFranquia: opcoes.hostDaFranquia, ...(opcoes.lote ? { lote: true } : {}) };
  return armazenamento.run(contexto, () => fn(contexto));
}

/** Roda `fn` num contexto filho e devolve quantas escritas SÓ ELE (e o que ele disparou, até o momento em que retorna) tentou, mesmo quando lança. Fora da simulação roda normalmente, com 0. */
export async function emUmaChamada<T>(fn: () => Promise<T>): Promise<{ resultado: { ok: true; valor: T } | { ok: false; erro: unknown }; escritas: number }> {
  const contador = { escritas: 0 };
  try {
    const valor = await daChamada.run(contador, fn);
    return { resultado: { ok: true, valor }, escritas: contador.escritas };
  } catch (erro) {
    return { resultado: { ok: false, erro }, escritas: contador.escritas };
  }
}

/** Anota (sem lançar) que algo tentou tocar o mundo e foi impedido. Fora da simulação não faz nada. */
export function registrarEfeitoBloqueado(via: string, acao: string): void {
  const contexto = armazenamento.getStore();
  if (!contexto) return;
  contexto.escritas += 1;
  const daChamadaAtual = daChamada.getStore();
  if (daChamadaAtual) daChamadaAtual.escritas += 1;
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
