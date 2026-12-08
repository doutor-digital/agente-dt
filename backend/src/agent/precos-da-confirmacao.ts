/**
 * O valor que vai na confirmação padronizada (`confirmacao-padrao.ts`): SEGUE A FORMA DE PAGAMENTO.
 *
 * O #643 aceitava como «combinado» qualquer número com «R$» nas fontes da unidade. Com o texto REAL de Salto e Tatuí isso errava:
 *  - Pix antecipado e nada informado → saía 250 (o leitor antigo não entende «pagando antes»); o certo é 200;
 *  - pagar na clínica com 200 informado → saía «200$», e o paciente paga 250 no dia (a ficha de Tatuí proíbe: «o paciente não pode achar
 *    que a consulta custa R$ 200,00 em qualquer caso»).
 *
 * Regra agora:
 *  - na clínica (ou forma não dita) → o valor DO DIA; Pix antecipado → o valor ANTECIPADO;
 *  - o valor que o modelo informa só vale se bate com o da forma, ou se é o valor de CONVENIADO (a exceção marcada nas fontes:
 *    «R$ 150,00 para conveniados» em Salto). Qualquer outro → null, e a linha do valor SAI (nunca outro preço no lugar);
 *  - preço que as fontes não trazem → null (nunca chute).
 *
 * Os preços são lidos das fontes da unidade, frase a frase: cada «R$ N» é do dia, antecipado ou de conveniado conforme o que vem
 * logo depois dele («pagando no dia», «pagando antes», «para conveniados») ou, na falta, o que a frase diz antes dele.
 * Função PURA (sem banco, sem importar o composer).
 */

export interface PrecosDaFonte {
  noDia: number | null;
  antecipado: number | null;
  conveniado: number | null;
  /** Achou preços DIFERENTES para a mesma forma (duas fichas): o valor é desconhecido — e não vale cair para outro leitor, que chutaria um. */
  ambiguo: { noDia: boolean; antecipado: boolean };
}

const VALOR = /R\$[\s\u00a0]*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/g;
const ANTECIPADO = /antecip(?:ad|ar)|\bpag(?:ando|ar|ue|a|os?)\s+antes\b|\bantes\s+d[ae]\s+consulta/i;
const NO_DIA = /\bno\s+dia\b|\bna\s+cl[ií]nica\b|\bno\s+ato\b|\bna\s+hora\b|\bpresencial\b|\bno\s+local\b/i;
const CONVENIADO = /conv[eê]ni|plano\s+de\s+sa[uú]de/i;
/** «sem (o desconto do) pagamento antecipado», «não é antecipado»: negar a forma não é dizer que o valor é dela. */
const ANTECIPADO_NEGADO = /\b(?:sem|nem|n[aã]o)\s+(?:(?!e\s|com\s)[^\s,.;:()]+\s+){0,5}?antecipad\w*/gi;
/** Preço de OUTRO produto («sessão avulsa R$ 150 no dia», pacote, exame) não é o da avaliação — a menos que a frase também fale dela. */
const OUTRO_PRODUTO = /\bsess[aã]o\b|\bsess[oõ]es\b|\bpacote\b|\bretorno\b|\bexame\b|\bultrassom\b|\bondas?\s+de\s+choque\b|\bmensalidade\b/i;
const DA_AVALIACAO = /avalia[cç][aã]o/i;
/** O ponto que fecha a frase — não o de «1.250,00» nem o de «ex.:» dentro de colchetes de ficha. */
const FIM_DE_FRASE = /\n|;|(?<!\d)\.(?!\d)|(?<=,\d{1,2}|R\$[\s\u00a0]*[\d.]*\d)\.(?=\s|$)/;

function emReais(inteiro: string, centavos: string | undefined): number {
  return Number(`${inteiro.replace(/\./g, '')}.${(centavos ?? '0').padEnd(2, '0')}`);
}

const temPista = (t: string): boolean => ANTECIPADO.test(t) || NO_DIA.test(t) || CONVENIADO.test(t);

/** Um único valor distinto → ele; nenhum ou ambíguo (duas fichas diferentes) → null. */
function unico(valores: Set<number>): number | null {
  return valores.size === 1 ? [...valores][0] : null;
}

export function precosDaFonte(fontes: string | null | undefined): PrecosDaFonte {
  const dia = new Set<number>();
  const antes = new Set<number>();
  const conv = new Set<number>();
  for (const frase of String(fontes ?? '').split(FIM_DE_FRASE)) {
    const achados = [...frase.matchAll(VALOR)];
    achados.forEach((m, i) => {
      const valor = emReais(m[1], m[2]);
      if (!(valor > 0)) return;
      const ini = m.index ?? 0;
      const fim = ini + m[0].length;
      // Cada valor lê só o que é DELE: depois do valor anterior até o próximo (com próximo valor, a vírgula fecha a cláusula — o «no dia» de
      // «Antecipado R$ 200, no dia R$ 250» é rótulo do 250, não do 200).
      const desde = i > 0 ? (achados[i - 1].index ?? 0) + achados[i - 1][0].length : 0;
      let depoisBruto = frase.slice(fim, achados[i + 1]?.index ?? fim + 90);
      if (achados[i + 1]) {
        // Só quando o PRÓXIMO valor não traz rótulo próprio depois dele (aí o rótulo antes dele é dele); se ele traz («R$ 250, pagando no dia, ou R$ 200 se
        // antecipar»), o que há entre os dois é deste.
        const depoisDoProximo = frase.slice((achados[i + 1].index ?? 0) + achados[i + 1][0].length, achados[i + 2]?.index ?? undefined);
        const virgula = depoisBruto.search(/[,;]/);
        if (virgula >= 0 && !temPista(depoisDoProximo)) depoisBruto = depoisBruto.slice(0, virgula);
      }
      const depois = depoisBruto.replace(ANTECIPADO_NEGADO, ' ');
      const antesDele = frase.slice(desde, ini).replace(ANTECIPADO_NEGADO, ' ');
      // Preço de OUTRO produto («sessão avulsa R$ 150 no dia») não é o da avaliação — só esse valor sai, não a frase inteira.
      const doProduto = `${antesDele} ${frase.slice(fim, achados[i + 1]?.index ?? fim + 90).split(/[,;]/)[0]}`;
      if (OUTRO_PRODUTO.test(doProduto) && !DA_AVALIACAO.test(doProduto)) return;
      if (CONVENIADO.test(depois)) return void conv.add(valor);
      // A pista MAIS PRÓXIMA do valor manda: «R$ 250 pagando no dia (sem o desconto do pagamento antecipado)» é do dia.
      const pa = depois.search(ANTECIPADO);
      const pd = depois.search(NO_DIA);
      if (pa >= 0 && (pd < 0 || pa < pd)) return void antes.add(valor);
      if (pd >= 0) return void dia.add(valor);
      if (CONVENIADO.test(antesDele.slice(-60))) return void conv.add(valor);
      // Sem pista logo depois do valor («…fica R$ 200,00, pagos por Pix»): vale o que a frase diz ANTES — só se diz UMA coisa.
      const a = ANTECIPADO.test(antesDele);
      const d = NO_DIA.test(antesDele);
      if (a && !d) antes.add(valor);
      else if (d && !a) dia.add(valor);
    });
  }
  return {
    noDia: unico(dia),
    antecipado: unico(antes),
    conveniado: unico(conv),
    ambiguo: { noDia: dia.size > 1, antecipado: antes.size > 1 },
  };
}

export type FormaDoValor = 'pix_antecipado' | 'na_clinica' | 'sinal_pix' | undefined;

const igual = (a: number, b: number): boolean => Math.round(a * 100) === Math.round(b * 100);

/**
 * O valor da confirmação. `fallback`: preços que um leitor mais antigo achou, para fontes escritas de outro jeito (só entram onde
 * este leitor não achou nada). `informado`: o `valorCombinado` que o modelo passou à ferramenta.
 */
export function valorDaConfirmacao(
  fontes: string | null | undefined,
  forma: FormaDoValor,
  informado: number | undefined,
  fallback?: { noDia?: number | null; antecipado?: number | null },
): number | null {
  const lidos = precosDaFonte(fontes);
  // Ambíguo ≠ ausente: com dois preços diferentes para a forma, o leitor reserva chutaria um deles — o valor fica desconhecido.
  const noDia = lidos.noDia ?? (lidos.ambiguo.noDia ? null : (fallback?.noDia ?? null));
  const antecipado = lidos.antecipado ?? (lidos.ambiguo.antecipado ? null : (fallback?.antecipado ?? null));
  const esperado = forma === 'pix_antecipado' ? antecipado : noDia;
  if (typeof informado === 'number' && informado > 0) {
    if (lidos.conveniado !== null && igual(informado, lidos.conveniado)) return lidos.conveniado; // a exceção marcada nas fontes
    return esperado !== null && igual(informado, esperado) ? esperado : null;
  }
  return esperado;
}
