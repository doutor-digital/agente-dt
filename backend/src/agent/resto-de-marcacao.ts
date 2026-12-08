/**
 * Resto de marcação de ferramenta dentro do texto que vai ao paciente.
 *
 * Medido offline numa unidade (08/12/2026): 1 de 10 respostas saiu com a cauda de uma chamada de ferramenta colada no fim da fala:
 *   «…onde dói e há quanto tempo?</parameter> <parameter name="afirmaMarcacao">false»
 * O modelo fechou a mensagem e continuou escrevendo os argumentos da ferramenta `responder` como se fossem texto. O detector de vazamento do grafo (services/vazamento.ts)
 * barra a chamada de ferramenta escrita INTEIRA; o rabo que sobra depois de uma fala boa passava pelo guardrail e ia ao WhatsApp.
 *
 * Aqui só LIMPA, sempre (sem chave): a fala fica e a marcação sai. Em duas passadas:
 *   1. argumento que NÃO é a mensagem («<parameter name="afirmaMarcacao">false», «leadId»…) sai inteiro, do abre-tag até o fecha-tag (sem fecha-tag: o booleano, ou até o fim do parágrafo);
 *   2. as tags que sobram (abrir/fechar `parameter`, `invoke responder`, `function_calls`…, inclusive uma tag de FECHAMENTO no começo do texto) saem sozinhas e a fala em volta
 *      FICA — uma frase legítima depois de uma tag perdida no meio não é cortada.
 * Sem marcador, devolve o MESMO texto. «<3», «< que» e a palavra «parameter» sem «<» não casam. Chamada de OUTRA ferramenta escrita como texto (`<invoke name="marcar…">`) não é
 * mexida: é a chamada inteira vazando, e quem barra é o detector de vazamento.
 */

const NOME_DA_TAG = String.raw`(?:antml:)?(?:parameter|invoke|function_calls|function_results|tool_use|tool_call|tool_result)`;
/** Uma tag solta (abrir ou fechar). `[^>\n]{0,120}` limita o estrago de uma tag que nunca fecha com «>». */
const TAG = new RegExp(String.raw`<\s*/?\s*${NOME_DA_TAG}\b[^>\n<]{0,120}>?`, 'gi');
const TEM_TAG = new RegExp(TAG.source, 'i');
/** Os nomes de argumento que carregam a fala em si: a tag sai, o conteúdo fica. */
const ARGUMENTO_DA_FALA = String.raw`(?:mensagem|message|resposta|texto|text|content)`;
/**
 * Argumento que NÃO é a fala: do abre-tag até o fecha-tag. Sem fecha-tag, o valor é o booleano que o modelo escreve em `afirmaMarcacao` («false»/«true»), ou vai até o fim do
 * parágrafo, o próximo bloco de botões ou o fim do texto — a fala que vem depois de uma linha em branco fica.
 */
const ARGUMENTO_QUE_NAO_E_FALA = new RegExp(
  String.raw`<\s*(?:antml:)?parameter\s+name\s*=\s*["']?(?!${ARGUMENTO_DA_FALA}["'\s>])[^"'>\s]+["']?[^>\n<]{0,40}>?(?:\s*(?:true|false)\b\s*(?:<\s*/\s*(?:antml:)?parameter\s*>)?|[\s\S]*?(?:<\s*/\s*(?:antml:)?parameter\s*>|\n[ \t]*\n|(?=\s*\[\[\s*botoes)|$))`,
  'gi',
);
/** Chamada de OUTRA ferramenta (`<invoke name="marcar_consulta">`): não é resto de fala, é a chamada inteira escrita como texto. */
const INVOKE_DE_OUTRA = /<\s*(?:antml:)?invoke\s+name\s*=\s*["']?(?!responder["'\s>])[A-Za-z_]/i;

export interface SemRestoDeMarcacao {
  texto: string;
  limpou: boolean;
}

export function semRestoDeMarcacao(texto: string): SemRestoDeMarcacao {
  if (!texto || !TEM_TAG.test(texto)) return { texto, limpou: false };
  if (INVOKE_DE_OUTRA.test(texto)) return { texto, limpou: false };
  let t = texto.replace(ARGUMENTO_QUE_NAO_E_FALA, ' ');
  t = t.replace(TAG, ' ');
  // o que a limpeza deixou: espaços duplos e o espaço antes de pontuação; quebras de linha ficam (os botões vêm em linha própria)
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/[ \t]+$/g, '').trim();
  return { texto: t, limpou: t !== texto.trim() };
}
