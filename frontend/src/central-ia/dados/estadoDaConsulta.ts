/**
 * Regras de estado da consulta (puras, testadas em `useConsulta.test.ts`).
 *
 * O estado muda por duas portas: a busca de entrada (que a pessoa espera) e a atualização de fundo (relógio de 30 s ou volta
 * à aba), que é «silenciosa» porque normalmente já há dado na tela.
 */
export type EstadoDaConsulta = 'carregando' | 'ok' | 'erro';

/**
 * Estado depois de uma falha. Falha de entrada vira `erro`. Falha SILENCIOSA não derruba o que já está na tela (`ok` fica `ok`),
 * mas se a tela ainda está em «carregando» ela vira `erro`: sem isso a tela ficava em «carregando» para sempre, sem erro e sem
 * «Tentar de novo» (a atualização de fundo começava antes de a primeira resposta chegar, passava a ser a última busca e, ao falhar,
 * não mudava nada).
 */
export function estadoAposErro(atual: EstadoDaConsulta, silenciosa: boolean): EstadoDaConsulta {
  if (!silenciosa) return 'erro';
  return atual === 'carregando' ? 'erro' : atual;
}
