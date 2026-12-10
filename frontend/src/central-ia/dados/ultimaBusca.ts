/**
 * Busca que só aceita a resposta da ÚLTIMA chamada feita (pura, testada em `ultimaBusca.test.ts`).
 *
 * Esconder e mostrar a aba rápido dispara duas buscas. Se a primeira (mais velha) demorar mais que a segunda, a resposta
 * velha chegaria depois e ficaria por cima da nova. Aqui cada busca recebe um número; resposta que não é da última é jogada fora.
 */
export interface OuvintesDaBusca<T> {
  aoOk: (resposta: T, silenciosa: boolean) => void;
  aoErro: (erro: unknown, silenciosa: boolean) => void;
  /** Toda busca que terminou e ainda vale (a última): para desligar o «atualizando». */
  aoTerminarAUltima?: () => void;
}

export function criarBuscadorDaUltima<T>(buscar: () => Promise<T>, ouvintes: OuvintesDaBusca<T>) {
  let ultima = 0;
  let vivo = true;
  return {
    async executar(silenciosa: boolean): Promise<void> {
      const minha = ++ultima;
      try {
        const r = await buscar();
        if (!vivo || minha !== ultima) return;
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
