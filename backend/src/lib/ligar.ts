/**
 * «Ligar» na aba da conversa (04/12/2026): o telefone do contato pronto para ligar (formatado, `tel:` e QR para o celular da recepção) e a contagem das
 * ligações feitas (atributo de conversa `ligacoes`, «3 em dias diferentes antes de Perdido»). Só regra pura aqui; quem lê e grava no CRM é
 * `controllers/ligar.controller.ts`.
 *
 * Ligar pelo WhatsApp NÃO é possível por aqui: o número está em coexistência com o app (a Calling API devolve `unsupported_connection`). O bloco
 * entrega o número para o discador do celular da recepção (QR) ou do Windows («Vincular ao Celular»).
 */
import { encode } from 'uqr';

export const ATRIBUTO_LIGACOES = 'ligacoes';
export const RESULTADOS_DA_LIGACAO = ['atendeu', 'nao_atendeu'] as const;
export type ResultadoDaLigacao = (typeof RESULTADOS_DA_LIGACAO)[number];

export interface TelefoneParaLigar {
  /** `+5594984325883` — o que o `tel:`, o QR e o «Copiar número» usam */
  e164: string;
  /** `+55 (94) 98432-5883` — o que a pessoa lê */
  formatado: string;
  /** `tel:+5594984325883` */
  tel: string;
}

/**
 * O telefone do contato no Chatwoot (`+5594984325883`, às vezes sem o `+` ou sem o 55) vira número discável. Celular brasileiro de 8 dígitos (sem o 9
 * da frente, como o WhatsApp antigo guardava) ganha o 9: sem ele a operadora recusa a ligação. Número que não é discável devolve `null` — nunca
 * se inventa dígito.
 */
export function telefoneParaLigar(bruto: unknown): TelefoneParaLigar | null {
  if (typeof bruto !== 'string' && typeof bruto !== 'number') return null;
  const s = String(bruto).trim();
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  const comMais = s.startsWith('+');
  if (comMais && !d.startsWith('55')) {
    // outro país: só confere o tamanho (E.164 tem de 8 a 15 dígitos)
    if (d.length < 8 || d.length > 15) return null;
    return { e164: `+${d}`, formatado: `+${d}`, tel: `tel:+${d}` };
  }
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    /* já tem o 55 */
  } else if (!comMais && (d.length === 10 || d.length === 11)) {
    d = `55${d}`;
  } else {
    return null;
  }
  const ddd = d.slice(2, 4);
  let assinante = d.slice(4);
  if (!/^[1-9][1-9]$/.test(ddd)) return null;
  if (assinante.length === 8 && /^[6-9]/.test(assinante)) assinante = `9${assinante}`;
  if (assinante.length === 9 ? assinante[0] !== '9' : !/^[2-5]\d{7}$/.test(assinante)) return null;
  const meio = assinante.length === 9 ? 5 : 4;
  return {
    e164: `+55${ddd}${assinante}`,
    formatado: `+55 (${ddd}) ${assinante.slice(0, meio)}-${assinante.slice(meio)}`,
    tel: `tel:+55${ddd}${assinante}`,
  };
}

/**
 * O QR do `tel:` como UM caminho de SVG (um traço por sequência de módulos escuros), sem imagem e sem serviço de fora: a tela monta o SVG com
 * `createElementNS` (nada de innerHTML). `lado` é o tamanho em módulos; a margem branca (4 módulos) é desenhada pela tela.
 */
export function qrDoTel(tel: string): { lado: number; caminho: string } {
  const { data, size } = encode(tel, { ecc: 'M', border: 0 });
  const tracos: string[] = [];
  for (let y = 0; y < size; y++) {
    const linha = data[y]!;
    let x = 0;
    while (x < size) {
      if (!linha[x]) {
        x++;
        continue;
      }
      let fim = x;
      while (fim < size && linha[fim]) fim++;
      tracos.push(`M${x} ${y}h${fim - x}v1h-${fim - x}z`);
      x = fim;
    }
  }
  return { lado: size, caminho: tracos.join('') };
}

/** O valor atual de `ligacoes` (número, ou texto só de dígitos, que é o que um atributo «texto» devolveria) → quantas ligações já havia. */
export function ligacoesFeitas(atual: unknown): number {
  const n = typeof atual === 'number' ? atual : typeof atual === 'string' && /^\d{1,4}$/.test(atual.trim()) ? Number(atual.trim()) : 0;
  return Number.isInteger(n) && n > 0 ? Math.min(n, 9999) : 0;
}

/** «📞 Ligação: não atendeu (2ª)» — a nota privada que fica na conversa. `n` é a contagem JÁ com esta ligação. */
export function notaDaLigacao(resultado: ResultadoDaLigacao, n: number): string {
  return `📞 Ligação: ${resultado === 'atendeu' ? 'atendeu' : 'não atendeu'} (${n}ª)`;
}

/**
 * Toque duplo, rede lenta e a atendente que clica de novo não viram duas ligações: o mesmo pedido (pessoa + conversa + resultado) dentro desta janela é
 * repetição. Devolve `null` se for repetição; senão, a função que SOLTA a trava (chame se a gravação falhou, para a atendente poder tentar de novo).
 */
const JANELA_DA_REPETICAO_MS = 4_000;
const recentes = new Map<string, number>();
export function travarLigacao(chave: string, agora = Date.now()): (() => void) | null {
  const antes = recentes.get(chave);
  if (antes !== undefined && agora - antes < JANELA_DA_REPETICAO_MS) return null;
  if (recentes.size > 500) for (const [k, t] of recentes) if (agora - t >= JANELA_DA_REPETICAO_MS) recentes.delete(k);
  recentes.set(chave, agora);
  return () => {
    if (recentes.get(chave) === agora) recentes.delete(chave);
  };
}

/** Só para o teste. */
export const _esquecerTravas = (): void => recentes.clear();
