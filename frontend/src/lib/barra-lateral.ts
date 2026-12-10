/**
 * Estado da barra lateral do console (puro, testado em `barra-lateral.test.ts`).
 *
 * Na Central da IA, abaixo de 1024 px a barra vira só os ícones para o conteúdo caber. «Expandir» tem de funcionar
 * mesmo assim: abre a barra POR CIMA do conteúdo (sobreposição), sem empurrá-lo nem mexer na preferência salva.
 */
export interface EntradaDaBarra {
  /** O que a pessoa salvou (`sidebar:collapsed`). */
  preferenciaRecolhida: boolean;
  /** A tela exige a barra estreita E a janela é estreita. */
  telaEstreitaNaCentral: boolean;
  /** Estado de «aberta por cima» (só vale em tela estreita). */
  sobreposta: boolean;
}

export function estadoDaBarra({ preferenciaRecolhida, telaEstreitaNaCentral, sobreposta }: EntradaDaBarra): { recolhida: boolean; comoSobreposicao: boolean } {
  if (telaEstreitaNaCentral) return { recolhida: !sobreposta, comoSobreposicao: sobreposta };
  return { recolhida: preferenciaRecolhida, comoSobreposicao: false };
}

/** O botão «Expandir» ou «Recolher»: o que ele muda depende de a barra estar forçada ou de ser escolha da pessoa. */
export function aoAlternarBarra(e: EntradaDaBarra, querRecolher: boolean): { preferenciaRecolhida: boolean; sobreposta: boolean } {
  if (e.telaEstreitaNaCentral) return { preferenciaRecolhida: e.preferenciaRecolhida, sobreposta: !querRecolher };
  return { preferenciaRecolhida: querRecolher, sobreposta: false };
}
