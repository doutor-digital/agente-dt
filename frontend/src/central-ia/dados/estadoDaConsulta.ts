/**
 * Regras de estado da consulta (puras, testadas em `useConsulta.test.ts`). Os ouvintes do hook `useConsulta` SÃO os daqui
 * (`ouvintesDaConsulta`): o teste usa a mesma função, então desfazer um conserto no hook derruba o teste.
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

/** Resposta da busca com a hora em que a consulta foi PEDIDA. */
export interface RespostaComHora<T> {
  resposta: T;
  pediuEm: number;
}

/** Embrulha a busca para guardar a hora do PEDIDO (e não a da chegada). */
export function comHora<T>(buscar: () => Promise<T>, agora: () => number = Date.now): () => Promise<RespostaComHora<T>> {
  return async () => {
    const pediuEm = agora();
    return { resposta: await buscar(), pediuEm };
  };
}

/** Onde a consulta escreve: no hook são os `setState` do React; no teste, um registro. */
export interface AlvoDaConsulta<T> {
  setDados: (v: T) => void;
  setErro: (v: unknown) => void;
  setEstado: (v: EstadoDaConsulta | ((atual: EstadoDaConsulta) => EstadoDaConsulta)) => void;
  setAtualizadoEm: (v: number) => void;
}

/**
 * Os ouvintes do buscador (`ultimaBusca.ts`). O hook e o teste usam ESTA função. `atualizadoEm` é a hora em que a consulta foi
 * pedida: o dado é, no mínimo, tão velho quanto isso (uma resposta lenta não pode se passar por «atualizada agora»).
 */
export function ouvintesDaConsulta<T>(alvo: AlvoDaConsulta<T>) {
  return {
    aoOk: ({ resposta, pediuEm }: RespostaComHora<T>) => {
      alvo.setDados(resposta);
      alvo.setErro(null);
      alvo.setEstado('ok');
      alvo.setAtualizadoEm(pediuEm);
    },
    aoErro: (e: unknown, silenciosa: boolean) => {
      alvo.setErro(e);
      // Erro numa atualização de fundo não derruba o que já está na tela, mas não deixa a tela em «carregando» para sempre.
      alvo.setEstado((atual) => estadoAposErro(atual, silenciosa));
    },
  };
}
