/**
 * Resto de marcação de ferramenta dentro do texto que vai ao paciente.
 *
 * Medido offline em Taubaté (08/12/2026): 1 de 10 respostas saiu com a cauda de uma chamada de ferramenta colada no fim da fala:
 *   «…onde dói e há quanto tempo?</parameter> <parameter name="afirmaMarcacao">false»
 * O modelo fechou a mensagem e continuou escrevendo os argumentos da ferramenta `responder` como se fossem texto. O detector de vazamento do grafo (services/vazamento.ts)
 * barra a chamada de ferramenta escrita INTEIRA; o rabo que sobra depois de uma fala boa passava pelo guardrail e ia ao WhatsApp.
 *
 * Aqui só LIMPA, sempre (sem chave): a fala fica e a marcação sai. Regra, em duas passadas:
 *   1. marcadores colados no COMEÇO («<parameter name="mensagem">Oi…») saem sozinhos, a fala depois deles fica;
 *   2. do primeiro marcador que sobrar até o fim, tudo é argumento de ferramenta e sai (o paciente nunca deve ler «afirmaMarcacao»).
 * Sem marcador, devolve o MESMO texto. «<3» e emoji não casam: o marcador exige o nome da tag (parameter, invoke, function_calls, antml:…).
 */

const NOME_DA_TAG = String.raw`(?:antml:)?(?:parameter|invoke|function_calls|function_results|tool_use|tool_call|tool_result)`;
const MARCADOR = new RegExp(String.raw`<\s*/?\s*${NOME_DA_TAG}\b[^>]*>?`, 'i');
const MARCADORES_DO_COMECO = new RegExp(String.raw`^(?:\s*<\s*/?\s*${NOME_DA_TAG}\b[^>]*>?)+`, 'i');

export interface SemRestoDeMarcacao {
  texto: string;
  limpou: boolean;
}

/** Os únicos marcadores de abertura que podem ser tirados do começo: os da própria resposta («<invoke name="responder"><parameter name="mensagem">»). Qualquer outro (idClient, data…) é uma chamada inteira escrita como texto. */
const ABERTURA_DA_RESPOSTA = /^<\s*(?:antml:)?(?:function_calls|invoke\s+name\s*=\s*["']?responder["']?|parameter\s+name\s*=\s*["']?(?:mensagem|message|resposta|texto|text|content)["']?)\s*>$/i;

export function semRestoDeMarcacao(texto: string): SemRestoDeMarcacao {
  if (!texto || !MARCADOR.test(texto)) return { texto, limpou: false };
  const comeco = MARCADORES_DO_COMECO.exec(texto)?.[0];
  if (comeco) {
    const marcadores = comeco.match(new RegExp(MARCADOR.source, 'gi')) ?? [];
    // começa por uma chamada de OUTRA ferramenta/argumento: não é fala com cauda, é a chamada inteira escrita como texto — fica para o detector de vazamento (services/vazamento.ts)
    if (!marcadores.every((m) => ABERTURA_DA_RESPOSTA.test(m.trim()))) return { texto, limpou: false };
  }
  let t = texto.replace(MARCADORES_DO_COMECO, '');
  const m = MARCADOR.exec(t);
  if (m) t = t.slice(0, m.index);
  t = t.trim();
  return { texto: t, limpou: t !== texto.trim() };
}
