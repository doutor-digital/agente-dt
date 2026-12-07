/**
 * CHAVE `validar-antes-de-enviar` (por unidade; env `VALIDAR_ANTES_DE_ENVIAR_SLUGS`, padrão DESLIGADA):
 *  - `seco`      → o nó `validar` confere a resposta contra o estado do turno e a configuração da unidade e REGISTRA «🧪 validar teria
 *                  barrado: <motivo>»; a resposta sai como sempre (as travas por regex continuam agindo);
 *  - `ligado`    → resposta barrada volta UMA vez ao agente com a instrução do que corrigir; se a segunda também for barrada, sai e fica no rastro;
 *  - `desligado` → o nó nem entra no caminho (o grafo vai direto ao fim, sem superstep a mais).
 * As regras estão em validar-resposta.ts.
 */
import { SystemMessage } from '@langchain/core/messages';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { etapaNoEstadoEstado } from './etapa-da-conversa.js';
import type { Achado } from './validar-resposta.js';

export const ID_VALIDAR_ANTES_DE_ENVIAR = 'validar-antes-de-enviar';

export function validarAntesDeEnviarEstado(slug: string, raw: string | undefined = process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_VALIDAR_ANTES_DE_ENVIAR, raw);
}

/**
 * Põe a instrução de correção no FIM do prompt do sistema (cache da Anthropic: as ferramentas e o começo do prompt não mudam; só o fim varia).
 * Mensagem de sistema em blocos (Anthropic) ganha um bloco novo sem `cache_control`; em texto simples, uma linha a mais.
 */
export function comInstrucaoNoFim(systemMessage: SystemMessage, instrucao: string): SystemMessage {
  const c = systemMessage.content;
  if (Array.isArray(c)) return new SystemMessage({ content: [...c, { type: 'text', text: instrucao }] } as never);
  return new SystemMessage(`${String(c)}\n\n${instrucao}`);
}

export interface DecisaoDaValidacao {
  /** A resposta volta ao agente (só com a chave ligada, algum achado que barra e ainda sem volta neste turno). */
  voltar: boolean;
  passos: Array<{ title: string; payload: { motivo: string; estado: Estado } }>;
}

/** O que o nó faz com os achados: o que registra no rastro e se a resposta volta. Puro (o teste confere cada estado). */
export function decidirDaValidacao(estado: Estado, achados: readonly Achado[], voltasDoTurno: number): DecisaoDaValidacao {
  const barrando = achados.filter((a) => a.barra);
  const voltar = estado === 'ligado' && barrando.length > 0 && voltasDoTurno < 1;
  const passos = achados.map((a) => ({
    title: !a.barra
      ? `🧪 validar: ${a.detalhe}`
      : estado === 'seco'
        ? `🧪 validar teria barrado: ${a.motivo} — ${a.detalhe}`
        : voltar
          ? `🚧 validar barrou: ${a.motivo} — ${a.detalhe}; a resposta volta ao agente (1ª e única volta)`
          : `🚧 validar: ${a.motivo} — ${a.detalhe}; já voltou uma vez, a resposta sai como está`,
    payload: { motivo: a.motivo, estado },
  }));
  return { voltar, passos };
}

/** Um passo a mais no grafo (agent → validar → agent → …) gasta uma rodada do limite: com a chave em seco/ligado o limite sobe de 24 para 26. */
export function limiteDeRecursao(slug: string): number {
  // `etapa-no-estado` ligada põe o nó `situar` na frente do agente: mais um superstep por turno
  return 24 + (validarAntesDeEnviarEstado(slug) === 'desligado' ? 0 : 2) + (etapaNoEstadoEstado(slug) === 'ligado' ? 1 : 0);
}
