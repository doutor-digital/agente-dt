import { SystemMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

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
