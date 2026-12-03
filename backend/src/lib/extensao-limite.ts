/**
 * Limite de pedidos da extensão, em memória (janela fixa por chave). Duas camadas, de propósito:
 *  - por TOKEN (a pessoa): o painel consulta a cada troca de conversa; um laço com defeito não pode martelar o Kommo/Chatwoot da clínica;
 *  - por IP+e-mail no LOGIN: quem erra a senha não tenta de novo na hora (e o login do Chatwoot não é usado como oráculo de senha).
 * Memória por processo basta: o agente roda em uma réplica, e o pior caso (reinício) só zera a contagem.
 */
export interface Janela {
  n: number;
  desde: number;
}

export function criarLimite(janelaMs: number, max: number, agora: () => number = Date.now) {
  const mapa = new Map<string, Janela>();
  return {
    /** conta uma tentativa; true = passou do teto (recusar) */
    excedeu(chave: string): boolean {
      const t = agora();
      if (mapa.size > 5_000) for (const [k, j] of mapa) if (t - j.desde > janelaMs) mapa.delete(k);
      const j = mapa.get(chave);
      if (!j || t - j.desde > janelaMs) {
        mapa.set(chave, { n: 1, desde: t });
        return false;
      }
      j.n += 1;
      return j.n > max;
    },
    /** zera a chave (login que deu certo) */
    limpar(chave: string): void {
      mapa.delete(chave);
    },
  };
}
