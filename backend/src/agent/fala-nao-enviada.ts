import { AIMessage, type BaseMessage } from '@langchain/core/messages';

/**
 * O que o modelo escreve na MESMA resposta em que chama uma ferramenta nunca chega ao paciente: o nó `agent` devolve essa mensagem sem
 * `decision`, e os canais enviam só a `decision` da resposta final. Só que o modelo relê o histórico, acha que já falou («Oi, Luiz!», o
 * acolhimento, o valor) e a resposta final sai sem aquilo («Me conta então: …»). Medida de 28/12/2026: 583 respostas em 7 dias, 333 conversas.
 *
 * Aqui a cópia do histórico que VAI AO MODELO perde esse texto, e ele escreve a fala inteira na resposta final. Não se cola o texto antigo na
 * resposta: boa parte é bastidor («vou consultar a agenda») e colar duplicaria a saudação. O checkpoint e o rastro seguem com o original.
 *
 * Bloco de raciocínio (`thinking`) não pode mudar de lugar: se vier algum DEPOIS de um texto, a mensagem passa como está.
 */
export function semFalaNaoEnviada(mensagens: BaseMessage[]): BaseMessage[] {
  return mensagens.map((m) => {
    if (m.getType() !== 'ai') return m;
    const ai = m as AIMessage;
    if (!ai.tool_calls?.length) return m;

    let content: AIMessage['content'];
    if (typeof ai.content === 'string') {
      if (!ai.content) return m;
      content = '';
    } else {
      const primeiroTexto = ai.content.findIndex((b) => b.type === 'text');
      if (primeiroTexto < 0) return m;
      if (ai.content.slice(primeiroTexto).some((b) => b.type === 'thinking' || b.type === 'redacted_thinking')) return m;
      const resto = ai.content.filter((b) => b.type !== 'text');
      content = resto.length ? resto : '';
    }

    return new AIMessage({
      content,
      tool_calls: ai.tool_calls,
      invalid_tool_calls: ai.invalid_tool_calls,
      additional_kwargs: ai.additional_kwargs,
      response_metadata: ai.response_metadata,
      usage_metadata: ai.usage_metadata,
      id: ai.id,
      name: ai.name,
    });
  });
}
