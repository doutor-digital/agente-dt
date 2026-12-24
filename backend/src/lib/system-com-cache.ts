import { SystemMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

import { logger } from './logger.js';

/**
 * O prompt de sistema com o cache da Anthropic ligado, sem mudar uma letra do que o modelo lê.
 *
 * Quem monta o sistema numa string só (`new SystemMessage(texto)`) manda o texto inteiro a cada chamada, a preço cheio: a
 * Anthropic só reaproveita o que vem marcado com `cache_control`. Medido em novembro/2026 (llm_calls, claude-sonnet-5, chamadas
 * com `input_tokens` ≥ 5.000, ou seja, texto grande fora do cache): 5.246 chamadas da régua de follow-up e 572 do Chatwoot/
 * playground — o atendimento do Kommo (que já marca) teve 0 em 36.963.
 *
 * `estavel` é o que é igual entre chamadas (vira o bloco marcado: as ferramentas e o sistema, que vêm antes dele, entram no
 * cache junto); `resto` é o que muda por conversa e vai DEPOIS da marca. O texto some igual ao de antes: o bloco do resto leva
 * o '\n\n' que separava as partes, então `estavel + resto` é byte a byte a string de antes.
 *
 * Só a Anthropic entende `cache_control`: nos outros provedores (OpenAI, Google) volta a string simples, como sempre foi.
 */
export function usaAnthropic(unit: Pick<Unit, 'llmProvider' | 'anthropicApiKey'>): boolean {
  return unit.llmProvider === 'anthropic' && !!unit.anthropicApiKey;
}

/**
 * Quanto tempo vale o cache do prompt do Playground/Chatwoot. 1 h (gravação a 2x) só para o prompt que se repete entre chamadas; o
 * prompt de teste digitado na hora e a prévia com regras extras (`aprendizadosExtras` entram nos aprendizados, dentro do prefixo
 * estável) são um prefixo novo a cada chamada: ficam em 5 min (1,25x), porque ninguém lê a gravação cara.
 */
export function ttlDoPromptDeTeste(opts: { promptDeTeste?: string; aprendizadosExtras?: readonly string[] }): '5m' | '1h' {
  return opts.promptDeTeste || opts.aprendizadosExtras?.length ? '5m' : '1h';
}

export function sistemaComCache(
  unit: Pick<Unit, 'llmProvider' | 'anthropicApiKey'>,
  partes: { estavel: string; resto?: string },
  opcoes: { ttl?: '5m' | '1h' } = {},
): SystemMessage {
  const resto = partes.resto ?? '';
  if (!usaAnthropic(unit) || !partes.estavel) {
    return new SystemMessage(partes.estavel + resto);
  }
  const ttl = opcoes.ttl ?? '5m';
  return new SystemMessage({
    content: [
      { type: 'text', text: partes.estavel, cache_control: ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' } },
      ...(resto ? [{ type: 'text', text: resto }] : []),
    ],
  } as never);
}

/**
 * Os blocos do prompt de sistema do ATENDIMENTO (Kommo) e do aquecedor do cache, com DUAS marcas de 1 h em vez de uma.
 *
 * `cacheable` se parte em `corteDaUnidade` (ver `composeSystemPromptParts`): o BASE (regras da rede e da clínica, ~40 mil tokens, igual entre
 * dias) e o bloco POR UNIDADE (`<calendario>` com a data do dia, `<onde_fica>`, `<aprendizados>`, ~5 mil tokens). Antes era uma marca só no fim
 * do bloco inteiro: a data nova trocava o hash, então a chamada que pegasse a virada do dia regravava os ~45 mil tokens. Cuidado com o número:
 * as 140 regravações em 142 dias-unidade (15 a 21/12) não eram todas da data — a maior parte era, ao que tudo indica, o cache de 1 h expirando de madrugada
 * (o aquecedor roda das 6 às 23 h por padrão, e a virada do dia cai quando o cache já expirou); a divisão das causas não foi medida. O ganho da divisão em 2 blocos vale onde há tráfego na virada do dia
 * (ou se o aquecedor passar a rodar de noite); o efeito isolado da data não foi medido.
 * Com a marca no fim do base, o que muda de dia em dia é só o 2º bloco. O texto não muda: os dois blocos juntos são, byte a byte, `cacheable`
 * (o bloco por unidade leva o '\n\n' que separava as partes). `dinamico` (o que muda por turno) vai por último, SEM marca.
 *
 * Marcas por chamada (a Anthropic aceita 4): 2 aqui (1 h, 1 h; as de 1 h têm de vir antes das de 5 min) + 1 da chave `cache-conversa`
 * (`cache_control` no nível da chamada, graph.ts, `bindTools(..., convoCache)`, 5 min, que a API põe no último bloco) = no máximo 3. As ferramentas não
 * levam marca própria (a do sistema as inclui no prefixo).
 *
 * Sem bloco por unidade (corte fora de 1..len-1 ou fora do separador: prompt único, em que o calendário vai no dinâmico) sai uma marca só, como sempre.
 */
export type BlocoDeTexto = { type: 'text'; text: string; cache_control?: { type: 'ephemeral'; ttl: '1h' } };

// o aviso do corte inválido sai no máximo 1 vez a cada 10 min: a função roda em TODO turno e em toda varredura do aquecedor, e o log (nível ≥ warn) grava no banco
const AVISO_DE_CORTE_A_CADA_MS = 10 * 60_000;
let ultimoAvisoDeCorteMs = Number.NEGATIVE_INFINITY;
const agoraMs = () => Date.now();
/** Só para teste: zera o intervalo do aviso. */
export function zerarAvisoDeCorte(): void {
  ultimoAvisoDeCorteMs = Number.NEGATIVE_INFINITY;
}

export function blocosDoSistemaAnthropic(partes: { cacheable: string; corteDaUnidade: number; dinamico?: string }): BlocoDeTexto[] {
  const { cacheable, corteDaUnidade } = partes;
  const marca = { type: 'ephemeral', ttl: '1h' } as const;
  // só divide onde o 2º bloco começa no separador que `composeSystemPromptParts` deixou ('\n\n'): se alguém mexer em `cacheable` depois do corte
  // (trim, troca de texto), o índice não vale mais e é melhor uma marca só do que um corte no meio de uma frase
  const dividir = Number.isInteger(corteDaUnidade) && corteDaUnidade > 0 && corteDaUnidade < cacheable.length && cacheable.startsWith('\n\n', corteDaUnidade);
  // prompt único (corte = tamanho do texto: o bloco por unidade vai no dinâmico) é uma marca só de propósito; qualquer outro corte que não vale é
  // um texto de `cacheable` mexido depois do corte, e a marca única custa a vantagem dos 2 blocos (a virada do dia regrava tudo) — melhor avisar
  if (!dividir && corteDaUnidade !== cacheable.length && agoraMs() - ultimoAvisoDeCorteMs >= AVISO_DE_CORTE_A_CADA_MS) {
    ultimoAvisoDeCorteMs = agoraMs();
    logger.warn({ corteDaUnidade, tamanho: cacheable.length }, 'blocosDoSistemaAnthropic: corte da unidade inválido — voltando para UMA marca de cache só');
  }
  return [
    ...(dividir
      ? [
          { type: 'text', text: cacheable.slice(0, corteDaUnidade), cache_control: marca } as const,
          { type: 'text', text: cacheable.slice(corteDaUnidade), cache_control: marca } as const,
        ]
      : [{ type: 'text', text: cacheable, cache_control: marca } as const]),
    ...(partes.dinamico ? [{ type: 'text', text: partes.dinamico } as const] : []),
  ];
}

export function sistemaDoAtendimentoAnthropic(partes: { cacheable: string; corteDaUnidade: number; dinamico?: string }): SystemMessage {
  return new SystemMessage({ content: blocosDoSistemaAnthropic(partes) } as never);
}

/**
 * Junta os blocos de texto do sistema para quem não entende blocos (OpenAI, Google, plano B): com linha em branco ('\n\n') entre eles, como
 * sempre foi — MENOS entre dois blocos MARCADOS seguidos. É a divisão em dois blocos de `blocosDoSistemaAnthropic`: o 2º (por unidade) leva o
 * separador junto no começo, então `base + porUnidade` já é o `cacheable` de antes e outro '\n\n' ali daria duas linhas em branco a mais.
 *
 * A decisão é pela ESTRUTURA (os dois blocos têm `cache_control`), não pelo conteúdo: o bloco dinâmico às vezes começa por '\n\n' sozinho (o
 * composer põe na lista um `renderConversationContext()` vazio: lead sem telefone, Instagram/Facebook, 1º turno), e decidir pelo texto engolia
 * 2 caracteres do que o modelo lia antes (`cacheable + "\n\n\n\n<primeiro_turno>…"` virava `"\n\n<primeiro_turno>…"`).
 */
export function juntarBlocosDoSistema(blocos: readonly { text: string; marcado?: boolean }[]): string {
  return blocos.reduce((acc, b, i) => {
    if (i === 0) return b.text;
    const colado = !!b.marcado && !!blocos[i - 1]!.marcado;
    return acc + (colado ? '' : '\n\n') + b.text;
  }, '');
}
