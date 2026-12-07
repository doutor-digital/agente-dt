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

const TETO = 5_000;

export function criarLimite(janelaMs: number, max: number, agora: () => number = Date.now) {
  const mapa = new Map<string, Janela>();
  return {
    /** conta uma tentativa; true = passou do teto (recusar) */
    excedeu(chave: string): boolean {
      const t = agora();
      if (mapa.size > TETO) {
        for (const [k, j] of mapa) if (t - j.desde > janelaMs) mapa.delete(k);
        // ainda cheio (laço de chaves diferentes dentro da janela): descarta as mais antigas, o mapa nunca passa do teto
        for (const k of mapa.keys()) {
          if (mapa.size <= TETO) break;
          mapa.delete(k);
        }
      }
      const j = mapa.get(chave);
      if (!j || t - j.desde > janelaMs) {
        mapa.set(chave, { n: 1, desde: t });
        return false;
      }
      j.n += 1;
      return j.n > max;
    },
    /** devolve uma tentativa (login que deu certo não gasta o teto de quem divide o IP com a recepção toda) */
    devolver(chave: string): void {
      const j = mapa.get(chave);
      if (j && j.n > 0) j.n -= 1;
    },
    /** zera a chave (login que deu certo) */
    limpar(chave: string): void {
      mapa.delete(chave);
    },
  };
}
