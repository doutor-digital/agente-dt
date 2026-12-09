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
  /** O valor de «Consulta: R$ N» sem forma de pagamento (único, colado ao rótulo): não é nem do dia nem antecipado — só a reserva do leitor antigo pode transformá-lo em preço, e só se concordar com ele. */
  semForma: number | null;
  /** Quantos «R$ N» o leitor viu. Visto e deixado vazio de propósito (sem rótulo, outro produto) ≠ não visto: só no segundo caso a reserva pode entrar. */
  leu: number;
}

const VALOR = /R\$[\s\u00a0]*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/g;
const ANTECIPADO = /antecip(?:ad|ar)|\bpag(?:ando|ar|ue|a|os?)\s+antes\b|\bantes\s+d[ae]\s+consulta/i;
const NO_DIA = /\bno\s+dia\b|\bna\s+cl[ií]nica\b|\bno\s+ato\b|\bna\s+hora\b|\bpresencial\b|\bno\s+local\b/i;
const CONVENIADO = /conv[eê]ni|plano\s+de\s+sa[uú]de/i;
/** «sem (o desconto do) pagamento antecipado», «não é antecipado»: negar a forma não é dizer que o valor é dela. */
const ANTECIPADO_NEGADO = /\b(?:sem|nem|n[aã]o)\s+(?:(?!e\s|com\s)[^\s,.;:()]+\s+){0,5}?antecip\w*/gi;
/** Preço de OUTRO produto («sessão avulsa R$ 150 no dia», pacote, exame) não é o da avaliação — a menos que a frase também fale dela. */
const OUTRO_PRODUTO = /\bsess[aã]o\b|\bsess[oõ]es\b|\bpacote\b|\bretorno\b|\bexame\b(?!\s+f[ií]sico)|\bultrassom\b|\bondas?\s+de\s+choque\b|\bmensalidade\b/i;
const DA_AVALIACAO = /avalia[cç][aã]o/i;
/** O rótulo COLADO ao valor: a frase começa por «Consulta:», «Avaliação:» ou «Valor:» e o valor vem logo — «Infiltração (feita após a consulta): R$ 800» não é isso. */
const ROTULO_DA_CONSULTA = /^\W*(?:valor\s+d[ae]\s+)?(?:a\s+|da\s+)?(?:consulta|avalia[cç][aã]o|valor)\W*$/i;
/** A palavra «avaliação/consulta» abre o rótulo do valor, em qualquer formato («Avaliação ortopédica:», «A avaliação custa», «O valor da avaliação é», «Primeira consulta:»). */
const ROTULO_INICIAL = /^[\s\W]*(?:(?:o|a|os|as|da|de|do|valor|pre[cç]o|primeira|1[ªa]|nossa|nosso|sua|seu|um|uma)\s+)*(?:consulta|avalia[cç][aã]o)\b/i;
/** …ou vem colada logo DEPOIS do valor («R$ 250 a avaliação no dia do exame»). */
const ROTULO_DEPOIS = /^\s*(?:(?:a|da|de|pela|pelo)\s+)?(?:consulta|avalia[cç][aã]o)\b(?!\s+(?:d[eo]|para|ao|com)\b)/i;
/** Palavras que só dizem a FORMA de pagar: um rótulo feito só delas («no dia», «antecipado», «Pix») não troca o rótulo da frase. */
const SO_FORMA = /\b(?:no\s+dia|na\s+cl[ií]nica|presencial|antecipad\w+|pix|via|pagando|pago|paga|pagar|antes|valor|pre[cç]o)\b|(?:^|\s)[aà]\s+vista/gi;
/** O produto logo na abertura do trecho entre «(», «:» ou travessão e o valor: «(pacote de 10 sessões)», «- o pacote…» — e não «(já inclui a 1ª sessão)». */
const NOME_DE_PRODUTO = /^\s*(?:(?:o|a|os|as|um|uma|cada|por|pelo|pela)\s+)?(?:\d+\s*)?(?:pacote|sess[aã]o|sess[oõ]es|retorno|exame\b(?!\s+f[ií]sico)|ultrassom|ondas?\s+de\s+choque|mensalidade)/i;
/** Outra forma de pagar ou desconto: com isso na frase, o valor sem pista NÃO é «o do dia». */
const OUTRA_FORMA = /\bpix\b|boleto|cart[aã]o|desconto|\bsinal\b|\bentrada\b|promo[cç][aã]o|cr[eé]dito|d[eé]bito|dinheiro|[àa]\s+vista|parcel|\d\s*x\b/i;
/** O ponto que fecha a frase — não o de «1.250,00» nem o de «ex.:» dentro de colchetes de ficha. */
const FIM_DE_FRASE = /\n|;|(?<!\d)\.(?!\d)|(?<=,\d{1,2}|R\$[\s\u00a0]*[\d.]*\d)\.(?=\s|$)/;

/** O último separador entre dois valores: vírgula, «;», «/», « e » ou « ou » — onde acaba o rótulo de um e começa o do outro. */
function ultimoSeparador(t: string): { ini: number; fim: number } | null {
  let achado: { ini: number; fim: number } | null = null;
  for (const m of t.matchAll(/[,;/]|\s(?:e|ou)\s/g)) achado = { ini: m.index ?? 0, fim: (m.index ?? 0) + m[0].length };
  return achado;
}

/**
 * O produto que o trecho COLADO ao valor nomeia («o pacote de 10 sessões», «(pacote de 10 sessões)», «- sessão avulsa», «no dia pelo retorno»); vazio se não nomeia.
 * Depois de «(», «:» ou travessão só vale o produto logo na abertura (e, com o rótulo «Consulta:» colado ao valor, só pacote ou «N sessões»); no resto, o trecho
 * vai até vírgula, «;», «(», «:», «+», travessão, «e», «ou», «com», «que», «inclui(ndo)», «mais», «já», «contando» — o que vem depois é complemento:
 * «R$ 250 no dia - inclui sessão», «no dia e o retorno é gratuito» e «no dia mais a 1ª sessão» seguem sendo da avaliação, mas «R$ 150 na clínica pelo retorno» não.
 */
function produtoLogoDepois(depois: string, rotulado: boolean, claro: boolean): string {
  const t = depois.slice(0, 70);
  if (/^\s*[(:\u2013\u2014-]/.test(t)) {
    const conteudo = t.replace(/^\s*[(:\u2013\u2014-]\s*/, '').split(/[,;)]/)[0];
    // «Consulta: R$ 250 (retorno incluso)»: o que vem depois é complemento — não é o nome do que custa. (Já «Consulta: R$ 1.200 – pacote de 10 sessões» é: o rótulo não libera o valor.)
    if (/inclu|gr[aá]tis|gratuit|\bsem\b|\bn[aã]o\b/i.test(conteudo)) return '';
    if (!NOME_DE_PRODUTO.test(conteudo)) return '';
    // Com o rótulo «Avaliação» ou «Primeira consulta» (`claro`), nota de prazo ou duração («(retorno em até 30 dias)», «(sessão de 1 hora)») não tira o valor — a menos que seja pacote ou «N sessões».
    // Com «Consulta:» pura não: «Consulta: R$ 150 (retorno até 30 dias)» pode ser o preço do retorno.
    if (claro && /\d+\s*(?:dias?|minutos?|min|horas?|h)\b/i.test(conteudo) && !/pacote|\d+\s*sess[oõ]es|^\W*sess[aã]o\s*:/i.test(conteudo)) return '';
    return conteudo;
  }
  const nome = t.split(/[,;(:+\u2013\u2014-]|\s(?:e|ou|com|que|inclui|incluindo|mais|j[aá]|contando)\s/)[0];
  if (!OUTRO_PRODUTO.test(nome)) return '';
  if (!rotulado) return nome;
  // Valor da frase da AVALIAÇÃO («Avaliação R$ 250 no dia do exame», «…pago no dia da primeira sessão», «…antecipado via Pix para quem fechar o pacote»):
  // um produto citado mais adiante não apaga o preço. Só conta se vem colado ao valor («o pacote…», «cada sessão…») ou depois de «pelo/pela/por».
  // Também conta o produto inconfundível («pacote de 10», «10 sessões», «sessão avulsa», «nas sessões»), onde quer que apareça no trecho.
  const pelo = nome.search(/\bpel[oa]s?\b|\bpor\b/i);
  const inconfundivel = /pacote\s+de\s+\d|\b\d+\s*sess[oõ]es|\bsess[aã]o\s+avulsa|\bnas?\s+sess(?:[aã]o|[oõ]es)\b/i.test(nome);
  return NOME_DE_PRODUTO.test(nome) || inconfundivel || (pelo >= 0 && OUTRO_PRODUTO.test(nome.slice(pelo))) ? nome : '';
}

function emReais(inteiro: string, centavos: string | undefined): number {
  return Number(`${inteiro.replace(/\./g, '')}.${(centavos ?? '0').padEnd(2, '0')}`);
}

/** Um único valor distinto → ele; nenhum ou ambíguo (duas fichas diferentes) → null. */
function unico(valores: Set<number>): number | null {
  return valores.size === 1 ? [...valores][0] : null;
}

export function precosDaFonte(fontes: string | null | undefined): PrecosDaFonte {
  const dia = new Set<number>();
  const antes = new Set<number>();
  const conv = new Set<number>();
  let leu = 0;
  const semForma: number[] = [];
  for (const frase of String(fontes ?? '').split(FIM_DE_FRASE)) {
    const achados = [...frase.matchAll(VALOR)];
    // O produto da frase PASSA para os valores seguintes («Sessão: R$ 150 no dia, R$ 120 antecipado» — o 120 também é da sessão), até a frase falar da avaliação.
    let deOutroProduto = false;
    let rotuloClaro = false; // «Avaliação» / «Primeira consulta» (e não só «Consulta») no rótulo
    let rotuloDaAvaliacao = false; // rótulo «Avaliação/Consulta» (sem produto) antes de um valor da frase: vale também para os valores seguintes dela
    for (let i = 0; i < achados.length; i++) {
      const m = achados[i];
      const valor = emReais(m[1], m[2]);
      const ini = m.index ?? 0;
      const fim = ini + m[0].length;
      const proximo = achados[i + 1];
      // O que há entre este valor e o próximo, repartido no ÚLTIMO separador (vírgula, «e», «ou», «/»): até ela é rótulo DESTE valor («R$ 250, pagando no dia, ou R$ 200»);
      // depois dela, colado ao próximo, é rótulo DELE («Antecipado R$ 200, no dia R$ 250»). Sem separador entre os dois, tudo é deste valor.
      const entre = frase.slice(fim, proximo ? proximo.index : fim + 90);
      const sep = proximo ? ultimoSeparador(entre) : null;
      const depoisBruto = sep ? entre.slice(0, sep.ini) : entre;
      const anterior = achados[i - 1];
      // Rótulo antes do valor: o 1º valor lê a frase desde o começo; os demais só o pedaço colado a eles (depois da última vírgula). Valor SEM
      // rótulo próprio fica vazio — nunca herda o do vizinho.
      const entreAnterior = anterior ? frase.slice((anterior.index ?? 0) + anterior[0].length, ini) : '';
      const sepAntes = anterior ? ultimoSeparador(entreAnterior) : null;
      const antesBruto = anterior ? (sepAntes ? entreAnterior.slice(sepAntes.fim) : '') : frase.slice(0, ini);
      const depois = depoisBruto.replace(ANTECIPADO_NEGADO, ' ');
      const antesDele = antesBruto.replace(ANTECIPADO_NEGADO, ' ');
      // Preço de OUTRO produto não é o da avaliação. O produto vem no rótulo ANTES do valor, ou colado DEPOIS dele («R$ 1.200 o pacote de 10 sessões, pagando antecipado»,
      // «R$ 1.200 (pacote de 10 sessões)», «R$ 150 na clínica pelo retorno»); o que vem depois de «(já inclui a 1ª sessão)» ou de «- inclui sessão» não conta.
      // O produto colado ao valor VENCE a palavra «avaliação» que aparece mais adiante («o pacote … indicado na avaliação»).
      // O rótulo «avaliação/consulta» (sem produto antes do valor) vale em qualquer formato, antes ou colado depois do valor; um rótulo que só diz a forma de pagar mantém o herdado;
      // rótulo de outra coisa («Infiltração (feita após a consulta)») zera. Sem rótulo nenhum, herda o do valor anterior da frase.
      if (!OUTRO_PRODUTO.test(antesBruto) && (ROTULO_INICIAL.test(antesBruto) || ROTULO_DEPOIS.test(depoisBruto))) {
        rotuloDaAvaliacao = true;
        rotuloClaro = DA_AVALIACAO.test(antesBruto) || /\b(?:primeira|1[ªa])\s+consulta\b/i.test(antesBruto) || (ROTULO_DEPOIS.test(depoisBruto) && DA_AVALIACAO.test(depoisBruto.slice(0, 30)));
      } else if (!/^[\s\W]*$/.test(antesBruto.replace(SO_FORMA, ''))) rotuloDaAvaliacao = rotuloClaro = false;
      const produtoColado = produtoLogoDepois(depoisBruto, rotuloDaAvaliacao || ROTULO_DA_CONSULTA.test(antesBruto), rotuloClaro);
      // «…, consulta R$ 250 no dia» depois de «Pacote de sessões R$ 1.200,»: a consulta (sem nenhum outro produto no rótulo) volta a ser a avaliação.
      // Produto no PRÓPRIO rótulo («Pacote de 10 sessões R$ 1.200 consulta inclusa», «Sessão avulsa R$ 150 consulta à parte»): «consulta/avaliação» logo depois do valor não o limpa.
      const produtoNoRotulo = OUTRO_PRODUTO.test(antesBruto);
      const eConsulta = /^\W*(?:a\s+|da\s+)?consulta\W*$/i.test(antesBruto) || (!produtoNoRotulo && /^\s*(?:a\s+|da\s+)?consulta\b(?!\s+d[eo]\b)/i.test(depoisBruto));
      if (produtoColado) deOutroProduto = true;
      else if (DA_AVALIACAO.test(antesBruto) || (!produtoNoRotulo && DA_AVALIACAO.test(depoisBruto)) || eConsulta) deOutroProduto = false;
      else if (OUTRO_PRODUTO.test(antesBruto) || /\bpor\s+sess[aã]o\b/i.test(depoisBruto)) deOutroProduto = true;
      if (valor > 0) leu++;
      if (!(valor > 0) || deOutroProduto) continue;
      if (CONVENIADO.test(depois)) {
        conv.add(valor);
        continue;
      }
      // A pista MAIS PRÓXIMA do valor manda: «R$ 250 pagando no dia (sem o desconto do pagamento antecipado)» é do dia.
      const pa = depois.search(ANTECIPADO);
      const pd = depois.search(NO_DIA);
      if (pa >= 0 && (pd < 0 || pa < pd)) {
        antes.add(valor);
        continue;
      }
      if (pd >= 0) {
        dia.add(valor);
        continue;
      }
      if (CONVENIADO.test(antesDele.slice(-60))) {
        conv.add(valor);
        continue;
      }
      // Sem pista logo depois do valor («…fica R$ 200,00, pagos por Pix»): vale o que o rótulo ANTES diz — só se diz UMA coisa.
      const a = ANTECIPADO.test(antesDele);
      const d = NO_DIA.test(antesDele);
      if (a && !d) antes.add(valor);
      else if (d && !a) dia.add(valor);
      else if (!a && !d && achados.length === 1 && ROTULO_DA_CONSULTA.test(antesDele) && !ANTECIPADO.test(frase) && !OUTRA_FORMA.test(frase)) {
        // «Consulta: R$ 250,00»: o único valor da frase, da consulta, sem forma nenhuma. Fica FORA do leu (continua vazio aqui) para o leitor antigo,
        // se a unidade o tiver, poder responder — e só ele: com outro preço lido nas fontes, ou com Pix/desconto na frase, continua vazio.
        leu--;
        semForma.push(valor);
      }
    }
  }
  // Duas fichas com «Consulta: R$ X» e «Consulta: R$ Y»: sem forma e sem acordo — o valor é desconhecido, e a reserva não pode chutar um deles.
  const conflito = new Set(semForma).size > 1;
  if (conflito) leu += semForma.length;
  return {
    noDia: unico(dia),
    antecipado: unico(antes),
    conveniado: unico(conv),
    ambiguo: { noDia: dia.size > 1 || conflito, antecipado: antes.size > 1 },
    semForma: !conflito && semForma.length > 0 ? semForma[0] : null,
    leu,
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
  // A reserva (leitor antigo) só entra onde este leitor NÃO viu preço nenhum: onde viu e deixou vazio de propósito, ela chutaria o valor de outro produto/forma.
  // E, quando o leitor só viu um «Consulta: R$ N» sem forma, a reserva só vale se concordar com esse valor (nunca outro, como o «R$ 800» de uma infiltração).
  const concorda = lidos.semForma === null || (typeof fallback?.noDia === 'number' && igual(fallback.noDia, lidos.semForma));
  const reserva = lidos.leu === 0 && concorda ? fallback : undefined;
  const noDia = lidos.noDia ?? (lidos.ambiguo.noDia ? null : (reserva?.noDia ?? null));
  const antecipado = lidos.antecipado ?? (lidos.ambiguo.antecipado ? null : (reserva?.antecipado ?? null));
  const esperado = forma === 'pix_antecipado' ? antecipado : noDia;
  if (typeof informado === 'number' && informado > 0) {
    if (lidos.conveniado !== null && igual(informado, lidos.conveniado)) return lidos.conveniado; // a exceção marcada nas fontes
    return esperado !== null && igual(informado, esperado) ? esperado : null;
  }
  return esperado;
}
