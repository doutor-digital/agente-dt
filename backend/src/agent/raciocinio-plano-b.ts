import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { juntarBlocosDoSistema } from '../lib/system-com-cache.js';

/**
 * Blocos de raciocínio da Anthropic (`thinking` / `redacted_thinking`) são ligados ao modelo que os gerou. Com a
 * família 5.5 o raciocínio fica no conteúdo das mensagens da IA guardadas no histórico, e o conversor do LangChain
 * para OpenAI/Google repassa esses blocos crus — o que quebra o plano B. Aqui eles saem, SÓ da cópia que vai ao plano
 * B não-Anthropic. O principal NÃO passa por aqui: no modelo que os gerou, os blocos têm de voltar intactos
 * (tirá-los pode dar 400 de assinatura).
 *
 * Função pura: não altera as mensagens recebidas; só recria (com os mesmos tool_calls e metadados) as que tinham bloco.
 */
const TIPOS_DE_RACIOCINIO = new Set(['thinking', 'redacted_thinking']);

function ehBlocoDeRaciocinio(b: unknown): boolean {
  return !!b && typeof b === 'object' && TIPOS_DE_RACIOCINIO.has((b as { type?: unknown }).type as string);
}

export function semRaciocinioParaPlanoB(messages: BaseMessage[]): BaseMessage[] {
  return messages.map((m) => {
    if (m.getType() !== 'ai' || !Array.isArray(m.content) || !m.content.some(ehBlocoDeRaciocinio)) return m;
    const ai = m as AIMessage;
    const resto = (ai.content as unknown[]).filter((b) => !ehBlocoDeRaciocinio(b));
    // Só sobrou texto: volta a string, que é o que OpenAI e Google esperam de uma mensagem simples.
    const soTexto = resto.every((b) => typeof b === 'string' || (b as { type?: string })?.type === 'text');
    const content = soTexto
      ? resto.map((b) => (typeof b === 'string' ? b : ((b as { text?: string }).text ?? ''))).join('')
      : resto;
    return new AIMessage({
      content: content as never,
      tool_calls: ai.tool_calls,
      additional_kwargs: ai.additional_kwargs,
      response_metadata: ai.response_metadata,
      usage_metadata: ai.usage_metadata,
      id: ai.id,
      name: ai.name,
    });
  });
}

/** `claude-sonnet-5` não é `claude-sonnet-5-5`: só vale o nome exato ou o mesmo com a data da versão. */
function foiGeradaPor(m: BaseMessage, modelo: string): boolean {
  const meta = (m.response_metadata ?? {}) as { model?: unknown; model_name?: unknown };
  const nome = String(meta.model ?? meta.model_name ?? '');
  return nome === modelo || (nome.startsWith(`${modelo}-`) && /^\d{8}$/.test(nome.slice(modelo.length + 1)));
}

/**
 * Dois modelos que PENSAM na mesma conversa (frente Haiku + Sonnet 5.5): cada um recebe só o raciocínio que ele mesmo gerou NESTE turno (depois da
 * última fala do paciente). O do outro modelo sai porque foi assinado sobre outro prompt e outras ferramentas (a frente leva a nota e
 * `chamar_especialista`), e a Anthropic pode recusar com 400. O dos turnos anteriores sai também: a parte do dia do prompt muda entre um turno e
 * outro, o que invalida a assinatura; tirar sempre TUDO antes do turno atual é a forma que a API aceita (nunca sobra bloco antigo no meio).
 *
 * Função pura: não altera as mensagens recebidas; mensagem sem bloco de raciocínio volta na MESMA referência.
 */
export function temRaciocinioDe(messages: BaseMessage[], modelo: string): boolean {
  return messages.some((m) => foiGeradaPor(m, modelo) && semRaciocinioParaPlanoB([m])[0] !== m);
}

export function raciocinioSoDoModeloNoTurno(messages: BaseMessage[], modelo: string): BaseMessage[] {
  const inicioDoTurno = messages.map((m) => m.getType()).lastIndexOf('human');
  return messages.map((m, i) => (i > inicioDoTurno && foiGeradaPor(m, modelo) ? m : semRaciocinioParaPlanoB([m])[0]!));
}

/**
 * `cache_control` (e o `ttl` dentro dele) é marca de prompt caching da Anthropic: o prompt do sistema sai em blocos
 * `[{type:'text', text, cache_control}]` e a conversa pode levar a marca no último bloco. O conversor do ChatOpenAI repassa
 * o bloco CRU — o campo desconhecido chega na OpenAI dentro de `messages[i].content[j]`. Para o plano B de outro provedor
 * a marca não significa nada: sai, e o que sobrar só de blocos de texto volta a ser string (o formato que OpenAI e Google
 * esperam de uma mensagem simples; os blocos se juntam com linha em branco, para não colar uma frase na outra).
 *
 * Função pura: não altera as mensagens recebidas (o principal as manda intactas, com a marca) e devolve a MESMA referência
 * para a mensagem que não tem marca nenhuma.
 */
function temMarcaDeCache(content: unknown): boolean {
  return Array.isArray(content) && content.some((b) => !!b && typeof b === 'object' && 'cache_control' in (b as object));
}

function semMarcaDeCache(m: BaseMessage): BaseMessage {
  if (!temMarcaDeCache(m.content)) return m;
  // só a mensagem de SISTEMA tem o desenho de 2 blocos marcados (`blocosDoSistemaAnthropic`); nas outras, os blocos seguem separados por linha em branco, como sempre
  const marcados = (m.content as unknown[]).map((b) => m.getType() === 'system' && !!b && typeof b === 'object' && 'cache_control' in (b as object));
  const blocos = (m.content as unknown[]).map((b) => {
    if (!b || typeof b !== 'object') return b;
    const { cache_control: _marca, ...resto } = b as Record<string, unknown>;
    return resto;
  });
  const soTexto = blocos.every((b) => typeof b === 'string' || (b as { type?: string })?.type === 'text');
  const content = (
    soTexto
      ? juntarBlocosDoSistema(blocos.map((b, i) => ({ text: typeof b === 'string' ? b : ((b as { text?: string }).text ?? ''), marcado: marcados[i] })))
      : blocos
  ) as never;
  switch (m.getType()) {
    case 'system':
      return new SystemMessage({ content, id: m.id, name: m.name, additional_kwargs: m.additional_kwargs, response_metadata: m.response_metadata });
    case 'human':
      return new HumanMessage({ content, id: m.id, name: m.name, additional_kwargs: m.additional_kwargs, response_metadata: m.response_metadata });
    case 'ai': {
      const ai = m as AIMessage;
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
    }
    case 'tool': {
      const t = m as ToolMessage;
      return new ToolMessage({ content, tool_call_id: t.tool_call_id, name: t.name, status: t.status, artifact: t.artifact, id: t.id });
    }
    default:
      // tipos que o grafo não produz (generic, function): cópia rasa com o conteúdo limpo, o original fica intacto
      return Object.assign(Object.create(Object.getPrototypeOf(m)), m, { content });
  }
}

/**
 * O Claude guarda a chamada de ferramenta DUAS vezes na mensagem da IA: como bloco `tool_use` no conteúdo e em `tool_calls`.
 * O conversor do Google transforma os dois em `functionCall` — o turno do modelo sai com 2 chamadas para 1 `functionResponse`
 * e o Gemini responde 400 ("number of function response parts is not equal to number of function call parts"). Com o Google
 * como reserva isso derrubaria quase toda conversa que já usou ferramenta. Aqui o bloco `tool_use` sai do conteúdo e fica só
 * o `tool_calls`. Só sai o bloco que tem o `tool_call` correspondente: sem ele a resposta da ferramenta ficaria órfã.
 *
 * Função pura: não altera as mensagens recebidas.
 */
export function semToolUseParaGoogle(messages: BaseMessage[]): BaseMessage[] {
  return messages.map((m) => {
    if (m.getType() !== 'ai' || !Array.isArray(m.content)) return m;
    const ai = m as AIMessage;
    const ids = new Set((ai.tool_calls ?? []).map((c) => c.id));
    const ehDuplicado = (b: unknown) =>
      !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_use' && ids.has((b as { id?: string }).id);
    if (!(ai.content as unknown[]).some(ehDuplicado)) return m;
    const resto = (ai.content as unknown[]).filter((b) => !ehDuplicado(b));
    const soTexto = resto.every((b) => typeof b === 'string' || (b as { type?: string })?.type === 'text');
    const content = soTexto
      ? resto.map((b) => (typeof b === 'string' ? b : ((b as { text?: string }).text ?? ''))).join('')
      : resto;
    return new AIMessage({
      content: content as never,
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

/**
 * O que o plano B recebe: com o plano B na própria Anthropic, as mensagens vão como estão (a marca de cache e o raciocínio
 * valem lá); com OpenAI ou Google, sem os blocos de raciocínio e sem a marca de cache; com Google, também sem o `tool_use`
 * duplicado do conteúdo.
 */
export function mensagensParaPlanoB(provider: string, messages: BaseMessage[]): BaseMessage[] {
  if (provider === 'anthropic') return messages;
  const limpas = semRaciocinioParaPlanoB(messages).map(semMarcaDeCache);
  return provider === 'google' ? semToolUseParaGoogle(limpas) : limpas;
}
