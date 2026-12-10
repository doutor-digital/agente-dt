/**
 * Busca que nunca deixa uma resposta velha ficar por cima de uma nova (pura, testada em `ultimaBusca.test.ts`).
 *
 * Esconder e mostrar a aba rápido dispara duas buscas. Se a primeira (mais velha) demorar mais que a segunda, a resposta
 * velha chegaria depois e ficaria por cima da nova. Cada busca recebe um número e:
 *  - RESPOSTA BOA: vale se não for mais velha que a última resposta boa já aplicada. Chegar antes da última busca terminar
 *    não a invalida: todas as buscas de um mesmo buscador têm os mesmos parâmetros (trocar o filtro cria outro buscador e
 *    encerra este), então um dado velho-mas-válido é melhor que «carregando» e é trocado quando a mais nova chega.
 *  - ERRO: só vale o da última busca (um erro velho não pode mandar na tela).
 */
export interface OuvintesDaBusca<T> {
  aoOk: (resposta: T, silenciosa: boolean) => void;
  aoErro: (erro: unknown, silenciosa: boolean) => void;
  /** Toda busca que terminou e ainda vale (a última): para desligar o «atualizando». */
  aoTerminarAUltima?: () => void;
}

export function criarBuscadorDaUltima<T>(buscar: () => Promise<T>, ouvintes: OuvintesDaBusca<T>) {
  let ultima = 0;
  let okAplicada = 0;
  let vivo = true;
  return {
    async executar(silenciosa: boolean): Promise<void> {
      const minha = ++ultima;
      try {
        const r = await buscar();
        if (!vivo || minha < okAplicada) return;
        okAplicada = minha;
        ouvintes.aoOk(r, silenciosa);
      } catch (e) {
        if (!vivo || minha !== ultima) return;
        ouvintes.aoErro(e, silenciosa);
      }
      if (vivo && minha === ultima) ouvintes.aoTerminarAUltima?.();
    },
    /** Depois disto nenhuma resposta, nova ou velha, chega aos ouvintes. */
    encerrar(): void {
      vivo = false;
    },
  };
}
