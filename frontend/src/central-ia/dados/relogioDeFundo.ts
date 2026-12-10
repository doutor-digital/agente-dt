/**
 * O relógio da atualização de fundo (puro: recebe o «documento» e o que fazer; testado em `relogioDeFundo.test.ts` com
 * relógio falso). Roda a cada `intervaloMs`; com a aba escondida PARA; ao voltar, atualiza JÁ (o dado pode ter ficado velho
 * por minutos) e só então religa. `parar()` desliga o relógio e solta o ouvinte.
 */
export interface DocumentoMinimo {
  hidden: boolean;
  addEventListener: (tipo: 'visibilitychange', f: () => void) => void;
  removeEventListener: (tipo: 'visibilitychange', f: () => void) => void;
}

export function iniciarRelogioDeFundo(intervaloMs: number, atualizar: () => void, doc: DocumentoMinimo): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const ligar = () => {
    if (!timer) timer = setInterval(atualizar, intervaloMs);
  };
  const desligar = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const aoMudarVisibilidade = () => {
    if (doc.hidden) return desligar();
    desligar();
    atualizar();
    ligar();
  };
  if (!doc.hidden) ligar();
  doc.addEventListener('visibilitychange', aoMudarVisibilidade);
  return () => {
    desligar();
    doc.removeEventListener('visibilitychange', aoMudarVisibilidade);
  };
}
