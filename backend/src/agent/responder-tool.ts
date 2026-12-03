/**
 * PR 3 do arq-langgraph — RESPOSTA FINAL ESTRUTURADA: a Sofia encerra o turno chamando a ferramenta `responder`, e o texto que vai ao paciente
 * sai SÓ do campo `mensagem` (o que o modelo escreve fora dele — raciocínio, bastidor, «vou consultar a agenda…» — nunca chega ao paciente).
 * Os demais campos são declarações que o nó `validar` confere contra o ESTADO (consulta marcada? horário veio da agenda? passou à equipe?).
 *
 * CHAVE `resposta-estruturada` (por unidade; env `RESPOSTA_ESTRUTURADA_SLUGS`, padrão DESLIGADA; SEM modo seco: com a ferramenta oferecida o texto
 * do paciente passa a vir dela, não há como «só registrar» — o piloto é UMA unidade):
 *  - `desligado` → a ferramenta NÃO entra no conjunto de tools (o prefixo de cache da Anthropic, em que as tools vêm antes do prompt, fica idêntico);
 *  - `ligado`    → a ferramenta entra, o fim do prompt manda encerrar com ela, e a chamada é interceptada no nó do agente: vira a resposta de texto
 *                  e segue por TODAS as travas de sempre. `tool_choice` NÃO é forçado: se o modelo escrever texto puro, vale o texto (e o rastro conta).
 *
 * Sozinha na volta, a chamada é interceptada e NUNCA chega ao ToolNode (nada de `tool_use` sem resultado no histórico: o que fica é a mensagem).
 * Junto de outras ferramentas (ex.: agendar_consulta + responder), o ToolNode a recusa: a resposta só vale depois de o modelo ver o resultado delas.
 */
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { AIMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';

export const ID_RESPOSTA_ESTRUTURADA = 'resposta-estruturada';
export const NOME_DA_FERRAMENTA_RESPONDER = 'responder';

export function respostaEstruturadaEstado(slug: string, raw: string | undefined = process.env.RESPOSTA_ESTRUTURADA_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_RESPOSTA_ESTRUTURADA, raw);
}

export const respostaSchema = z.object({
  mensagem: z
    .string()
    .describe('O texto COMPLETO e FINAL que o paciente vai ler no WhatsApp, já com a pergunta ou o pedido que fecha a resposta. Só o que o paciente deve ver: nada de raciocínio, instrução nem nome de ferramenta.'),
  perguntaFinal: z
    .string()
    .optional()
    .describe('A pergunta ou o pedido que fecha a mensagem, copiado dela. Deixe em branco se a mensagem não termina com pergunta (despedida, passagem à equipe).'),
  afirmaMarcacao: z.boolean().describe('true SOMENTE se a mensagem diz que a consulta está marcada, confirmada ou reservada. Se afirma, você já chamou agendar_consulta/remarcar_consulta e ela deu certo NESTE turno (ou a consulta já consta no cartão).'),
  horarioCitado: z
    .string()
    .optional()
    .describe('O horário de consulta que a mensagem cita (ex.: "15:30"), se citar algum. Tem de ser um horário devolvido por consultar_horarios ou escolhido pelo paciente.'),
  pacientePediuPessoa: z.boolean().describe('true se o paciente pediu para falar com uma pessoa/atendente. É só o registro do que ele disse: não exige nada de você.'),
  passaAEquipe: z.boolean().describe('true SOMENTE se a mensagem diz que a conversa passa para uma pessoa da equipe. Se passa, você já chamou pausar_ia NESTE turno (senão, ninguém foi acionado).'),
});
export type RespostaEstruturada = z.infer<typeof respostaSchema>;

/** O que o ToolNode devolve se `responder` vier com `mensagem` em branco (campo faltando ou de tipo errado, o ToolNode já recusa com o erro do esquema). */
export const TEXTO_RESPONDER_VAZIA = 'RECUSADA: o campo `mensagem` veio em branco. Chame responder de novo com a mensagem COMPLETA que o paciente vai ler.';

/** O que o ToolNode devolve se `responder` vier junto de outra ferramenta (sozinha e válida ela nem chega lá). */
export const TEXTO_RESPONDER_IGNORADA =
  'IGNORADA: você chamou responder junto de outra ferramenta. Espere o resultado das outras ferramentas e SÓ DEPOIS chame responder, sozinha, com a mensagem final ao paciente.';

export function criarFerramentaResponder(): DynamicStructuredTool {
  return new DynamicStructuredTool({
    name: NOME_DA_FERRAMENTA_RESPONDER,
    description:
      'Encerra o turno com a resposta ao paciente. Chame esta ferramenta, sozinha, quando já tiver tudo de que precisa (agenda consultada, consulta marcada, ' +
      'equipe acionada): o paciente lê SÓ o campo `mensagem`. Não escreva a resposta fora dela.',
    schema: respostaSchema,
    func: async ({ mensagem }) => (mensagem.trim() ? TEXTO_RESPONDER_IGNORADA : TEXTO_RESPONDER_VAZIA),
  });
}

/** O fim do prompt das unidades com a chave ligada (só o FIM varia: tools e começo do prompt/cache ficam como estão). */
export const INSTRUCAO_RESPONDER =
  '[formato da resposta] Para responder ao paciente, chame a ferramenta `responder` (sozinha, depois de usar as outras ferramentas que precisar). ' +
  'O paciente lê SÓ o campo `mensagem`, que deve ser a resposta completa e final, no tom de sempre. Preencha `afirmaMarcacao`, `horarioCitado`, ' +
  '`pacientePediuPessoa` e `passaAEquipe` com a verdade: eles são conferidos contra o que as ferramentas realmente fizeram neste turno.';

export type ExtracaoDoResponder =
  | { tipo: 'ok'; resposta: RespostaEstruturada }
  | { tipo: 'junto-de-outras' }
  | { tipo: 'invalida'; erro: string }
  | { tipo: 'nao-chamou' };

/** Lê a resposta do modelo: a chamada de `responder` (sozinha) vira a resposta; qualquer outra coisa segue como sempre. Puro. */
export function extrairResponder(r: Pick<AIMessage, 'tool_calls'>): ExtracaoDoResponder {
  const chamadas = r.tool_calls ?? [];
  const dela = chamadas.filter((c) => c.name === NOME_DA_FERRAMENTA_RESPONDER);
  if (dela.length === 0) return { tipo: 'nao-chamou' };
  if (chamadas.length > dela.length || dela.length > 1) return { tipo: 'junto-de-outras' };
  const p = respostaSchema.safeParse(dela[0].args);
  if (!p.success) return { tipo: 'invalida', erro: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ').slice(0, 200) };
  const mensagem = p.data.mensagem.trim();
  if (!mensagem) return { tipo: 'invalida', erro: 'mensagem vazia' };
  return { tipo: 'ok', resposta: { ...p.data, mensagem } };
}
