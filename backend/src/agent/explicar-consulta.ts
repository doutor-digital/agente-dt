/**
 * Explicar a consulta quando o paciente ACEITA o horário (medido em 08/12/2026).
 *
 * A ficha da unidade tem um texto «COMO É A CONSULTA» que só era usado quando o paciente PERGUNTA («quando o paciente perguntar como é a consulta…»). Quem nunca pergunta marcava sem
 * saber o que vai acontecer nela: 0 de 3 casos reais mediram a explicação antes da confirmação. O momento certo é o do aceite: ele já decidiu vir, a Sofia vai pedir o nome ou confirmar
 * o horário, e duas frases sobre a consulta deixam a decisão firme (e evitam o «não sabia que era assim» no dia).
 *
 * Quem decide é o CÓDIGO, em três conferências que o modelo não precisa adivinhar:
 *   1. a unidade tem esse texto cadastrado (ficha/roteiro) — `textoDaConsultaDaUnidade`;
 *   2. a conversa AINDA não contém a explicação (a Sofia ainda não a escreveu) — `conversaJaExplicouAConsulta`;
 *   3. a fala deste turno ACEITA um horário que a Sofia acabou de oferecer — `pacienteAceitouHorario`.
 * Só então o bloco `<explicar_consulta>` entra no prompt do turno, com o texto da própria unidade copiado (nada inventado). Atrás da chave `explicar-consulta-ao-marcar` (por unidade,
 * nasce desligada). Unidade sem o texto, conversa que já explicou, ou fala que não é aceite: bloco vazio, prompt idêntico ao de antes.
 */
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { diaSeguinte, horariosOferecidos } from './horario-oferecido.js';
import type { Fala } from './repeticao.js';

export const ID_EXPLICAR_CONSULTA = 'explicar-consulta-ao-marcar';

/** O estado da chave nesta unidade. Caxias e Petrópolis (como as outras chaves de conversa) são sempre `desligado`. */
export function explicarConsultaEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_EXPLICAR_CONSULTA, env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS);
}

/** O bloco entra no prompt (muda o que a Sofia diz)? SÓ em `ligado`: em `seco` o prompt é o de sempre. */
export const explicarConsultaLigado = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => explicarConsultaEstado(slug, env) === 'ligado';

/** A unidade só REGISTRA o que o bloco faria (`seco`): o prompt não muda. */
export const explicarConsultaSeco = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => explicarConsultaEstado(slug, env) === 'seco';

// ── 1. o texto da unidade ────────────────────────────────────────────────────────────────────────────────────────────

const ROTULO = /(?:^|\n)[ \t]*(?:[-*#]+\s*)?COMO\s+[ÉE]\s+A\s+CONSULTA\s*(?::|(?=\n|$))([^\n]*)\n?/i;
/**
 * Início de OUTRO rótulo da ficha, em maiúsculas («FORMAS DE PAGAMENTO:») ou em maiúscula só na inicial («Formas de pagamento:», «Valores e sinal:», «Atenção:»): até 5 palavras e dois-pontos.
 * Uma linha assim nunca é o texto da consulta (sênior, 08/12: «Formas de pagamento: Pix, cartão…» voltava como se fosse a explicação).
 */
const ROTULO_EM_MAIUSCULAS = /^[ \t]*(?:[-*#]+\s*)?[A-ZÀ-Ý][A-ZÀ-Ý0-9 /()-]{5,}:/;
/** Os rótulos conhecidos da ficha (o que NÃO é a explicação da consulta): pagamento, valor, sinal, horário, endereço, convênio… */
const NOMES_DE_ROTULO = String.raw`(?:pagamentos?|valor(?:es)?|pre[çc]os?|investimento|custos?|taxas?|parcelamento|descontos?|cobran[çc]a|mensalidade|reembolso|pol[íi]tica|regras?|sinal|pix|hor[áa]rios?|endere[çc]o|localiza[çc][ãa]o|conv[êe]nios?|cancelamento|remarca[çc][ãa]o|observa[çc][õo]es?|obs|aten[çc][ãa]o|contato|tratamento|diferencial|jornada|especialistas?|atendimento|produtos?|garantia|documentos?)`;
/** Com só a inicial maiúscula, só os rótulos conhecidos da ficha («Formas de pagamento:», «Valores e sinal:»): «A avaliação dura 1 hora:» é o próprio texto da consulta, não um rótulo. */
const ROTULO_CONHECIDO = new RegExp(String.raw`^[ \t]*(?:[-*#]+\s*)?(?:\p{L}[\p{L}\p{N}/()'’-]*[ \t]+){0,4}${NOMES_DE_ROTULO}[ \t]*:(?:[ \t]|$)`, 'iu');
/**
 * O MESMO rótulo, mas no MEIO da linha («…exame físico; FORMAS DE PAGAMENTO: Pix…», «…plano. Valores e sinal: R$ 50», «… — Pagamento: Pix»): começa depois de ponto, «;», «|» ou travessão.
 * Quando o texto da unidade traz o pagamento na mesma linha, ele sai do texto da consulta (sênior, 09/12).
 */
const ROTULO_NO_MEIO_CAIXA_ALTA = /(?<=^|[\s;|])[A-ZÀ-Ý][A-ZÀ-Ý0-9 /()-]{5,}:/;
const ROTULO_NO_MEIO_CONHECIDO = new RegExp(String.raw`(?<=[.;!|–—]\s*|\s[-–—]\s)(?:\p{L}[\p{L}\p{N}/()'’-]*[ \t]+){0,4}${NOMES_DE_ROTULO}[ \t]*:(?:[ \t]|$)`, 'iu');
/**
 * Frase que fala de DINHEIRO: R$, Pix, cartão, sinal, parcela, boleto, dinheiro, valor, preço, custa/custo, pagamento/pagar, investimento, reais («duzentos reais», «250 reais»), à vista, entrada, desconto, taxa,
 * cobrança, grátis. Uma frase assim nunca é «como é a consulta»: este texto vai para o prompt como a explicação, e o preço que entra nele é pior do que uma explicação mais curta. REGRA DO ERRO: na dúvida CORTA
 * (a palavra «sinal» no sentido clínico e «valor» num sentido qualquer também cortam: o texto fica menor ou vira «não há texto»).
 */
const FALA_DE_PAGAMENTO = new RegExp(
  String.raw`R\$|(?<![\p{L}\p{N}])(?:pix|cart(?:[ãa]o|[õo]es)|sinal|sinais|parcel\p{L}*|boletos?|dinheiro|valor(?:es)?|pre[çc]os?|cust(?:a|am|ar|ando|o|os|ou)|pag(?:amentos?|ar|a|o|am|aremos|ou)|investimentos?|reais|real\s+(?:no|na|de)|[àa]\s+vista|entrada|descontos?|taxas?|cobr(?:a|am|ado|ar|an[çc]a|an[çc]as)|gr[áa]tis|gratuit[oa]s?|d[ée]bito|cr[ée]dito|cheques?|antecipad\p{L}*|barat\p{L}*)(?![\p{L}\p{N}])`,
  'iu',
);

/**
 * Corta no PRIMEIRO rótulo que começa DEPOIS do início do texto (`matchAll`: um rótulo que abre o texto, como «AVALIAÇÃO COMPLETA:», fica; o seguinte, «VALORES E CONDIÇÕES:», é onde o texto acaba).
 * Com um `exec` só o primeiro rótulo era visto e, estando no começo, era descartado sem procurar o seguinte (sênior, 09/12).
 */
function cortarNoProximoRotulo(texto: string): string {
  const todos = (r: RegExp): number[] => [...texto.matchAll(new RegExp(r.source, r.flags.includes('g') ? r.flags : `${r.flags}g`))].map((m) => m.index ?? 0).filter((i) => i > 0);
  const cortes = [...todos(ROTULO_NO_MEIO_CAIXA_ALTA), ...todos(ROTULO_NO_MEIO_CONHECIDO)];
  return cortes.length > 0 ? texto.slice(0, Math.min(...cortes)).replace(/[\s;|–—-]+$/, '') : texto;
}
/**
 * Duração: número IMEDIATAMENTE seguido de hora(s)/h/min/minuto(s) («1 hora», «30 minutos», «1h30», «1h30min», «duas horas», «meia hora»). É a única coisa numérica que uma explicação de consulta pode dizer.
 */
const NUMERO_POR_EXTENSO = String.raw`(?:dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|(?:duz|trez|quatroc|quinh|seisc|setec|oitoc|novec)ent[oa]s|mil|milh[ãa]o|milh[õo]es)`;
const DURACAO = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:\d{1,2}(?:[.,]\d+)?|um|uma|${NUMERO_POR_EXTENSO})\s*(?:h(?:oras?|rs?|s)?(?:\s*\d{2}(?:\s*min(?:utos?)?)?)?|min(?:utos?)?)(?![\p{L}\p{N}])`,
  'giu',
);
/** «um/uma» soltos são artigo («uma avaliação»): só contam como número quando vêm seguidos de uma unidade de dinheiro. */
const UM_DE_DINHEIRO = /(?<![\p{L}\p{N}])(?:um|uma)\s+(?:real|conto|mil|pila)(?![\p{L}\p{N}])/iu;
/**
 * A frase tem NÚMERO que não é duração (dígito: «250», «10x», «50%»; ou por extenso: «duzentos», «dez», «mil»)? Número assim numa explicação de consulta é preço, parcela, desconto ou pacote: a frase sai
 * pela FORMA, sem depender de a frase ter uma palavra de dinheiro («fica 250 no dia», «sai por duzentos», «em até 10x»).
 */
export function temNumeroQueNaoEDuracao(frase: string): boolean {
  const semDuracao = frase.replace(DURACAO, ' ');
  return /\d/.test(semDuracao) || new RegExp(String.raw`(?<![\p{L}\p{N}])${NUMERO_POR_EXTENSO}(?![\p{L}\p{N}])`, 'iu').test(semDuracao) || UM_DE_DINHEIRO.test(semDuracao);
}
/**
 * O texto até a primeira frase que fala de pagamento OU que tem número que não é duração (essa e as seguintes ficam de fora). Quando a regra não tem certeza, ERRA PARA CORTAR: este texto vai para o prompt como «a explicação da
 * consulta», e pagamento que entra nele é pior do que uma explicação mais curta (que, abaixo de 60 caracteres, vira «não há texto»).
 */
function ateOPagamento(texto: string): string {
  const saida: string[] = [];
  for (const linha of texto.split('\n')) {
    const mantidas: string[] = [];
    let parou = false;
    for (const frase of linha.split(/(?<=[.!?;])\s+/)) {
      if (FALA_DE_PAGAMENTO.test(frase) || temNumeroQueNaoEDuracao(frase)) {
        parou = true;
        break;
      }
      mantidas.push(frase);
    }
    if (mantidas.length > 0) saida.push(mantidas.join(' '));
    if (parou) break;
  }
  return saida.join('\n');
}
const OUTRO_ROTULO = { test: (linha: string): boolean => ROTULO_EM_MAIUSCULAS.test(linha) || ROTULO_CONHECIDO.test(linha) };
/** O resto do rótulo é instrução para a IA («quando o paciente perguntar… responda/explique que…»), não a explicação. */
const VERBO_DE_INSTRUCAO = String.raw`(?:responda|explique|diga|fale|informe|conte|descreva|mencione|oriente)`;
/** Depois da vírgula, o verbo só é instrução quando vem o que mandar dizer («, explique que…», «, responda…»): «…dura 1 hora, fale à vontade sobre a sua dor» é o próprio texto. */
const INSTRUCAO = new RegExp(
  String.raw`\b(?:quando|se)\s+o\s+paciente|\bresponda\b|^\s*${VERBO_DE_INSTRUCAO}\s*(?::|,|(?=\s+(?:ao\s+paciente\b|que\b|o\s+seguinte|assim\b|isto\b|isso\b|com\s+(?:este|esse|o\s+texto|calma)\b)))|,\s*${VERBO_DE_INSTRUCAO}\s+(?:ao\s+paciente\b|que\b|o\s+seguinte|assim\b|isto\b|isso\b|com\s+(?:este|esse|calma)\b)|\busar?\s+(?:este|esse)\s+texto|\bcom\s+este\s+texto\b`,
  'i',
);
/** O que a instrução manda dizer, quando ela mesma traz o conteúdo na linha: «…explique que a avaliação dura 1 hora, com exame físico…» (até o próximo rótulo da MESMA linha) ou «responda: a avaliação dura…». */
const CONTEUDO_DA_INSTRUCAO = /\b(?:responda|explique|diga|fale|informe|conte|descreva|mencione|oriente)\s+(?:ao\s+paciente\s+)?que\s+([^\n]+)/i;
const CONTEUDO_APOS_DOIS_PONTOS = /\b(?:responda|explique|diga|fale|informe|conte|descreva|mencione|oriente)\b[^:\n]{0,60}:\s*([^\n]+)/i;

/** Aspas de abrir/fechar que cercam o texto na ficha. */
const ASPAS = /^[\s"“”']+|[\s"“”']+$/g;

/**
 * O texto «COMO É A CONSULTA» da unidade (ficha de produtos, de negócio ou roteiro), sem as aspas e sem a instrução que o antecede; null se a unidade não tem ou se o texto
 * é curto demais para explicar alguma coisa (< 60 caracteres).
 */
export function textoDaConsultaDaUnidade(unit: { [K in 'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel']?: string | null }): string | null {
  for (const fonte of [unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel, unit.systemPrompt]) {
    if (!fonte) continue;
    const m = ROTULO.exec(fonte);
    if (!m) continue;
    const mesmaLinha = (m[1] ?? '').trim();
    const depois = fonte.slice(m.index + m[0].length);
    let corpo = '';
    const linhasDeBaixo = (): string => {
      // o texto vem nas linhas de baixo: para no primeiro branco depois dele ou no próximo rótulo da ficha, e uma linha que já é OUTRO rótulo não é o texto
      const linhas: string[] = [];
      for (const linha of depois.split('\n')) {
        if (linha.trim() === '') {
          if (linhas.length > 0) break;
          continue;
        }
        if (OUTRO_ROTULO.test(linha)) break;
        const ate = cortarNoProximoRotulo(linha.trimEnd());
        linhas.push(ate);
        if (ate.length < linha.trimEnd().length) break; // o próximo rótulo começou no meio desta linha: o texto acabou aqui
      }
      return linhas.join('\n');
    };
    const entreAspas = mesmaLinha ? /[«"“]([^»"”]{40,})[»"”]/.exec(mesmaLinha)?.[1] : undefined;
    if (mesmaLinha && !INSTRUCAO.test(mesmaLinha)) {
      corpo = cortarNoProximoRotulo(mesmaLinha);
    } else if (entreAspas) {
      corpo = entreAspas; // «quando o paciente perguntar, responda: «A consulta é…»»: o texto é o que está entre aspas
    } else if (!mesmaLinha) {
      corpo = linhasDeBaixo(); // rótulo sozinho na linha: o texto vem embaixo
    } else {
      // A instrução ficou na linha do rótulo e não há aspas. O texto é (a) o que a própria instrução manda dizer («explique que …»), ou (b) as linhas de baixo SE a linha termina em
      // dois-pontos («responda com este texto:»). Fora disso não há texto: nunca pegar a linha seguinte só porque ela veio depois (era o «Formas de pagamento: …»).
      const conteudo = cortarNoProximoRotulo(CONTEUDO_DA_INSTRUCAO.exec(mesmaLinha)?.[1]?.trim() ?? CONTEUDO_APOS_DOIS_PONTOS.exec(mesmaLinha)?.[1]?.trim() ?? '');
      if (/(?::|\b(?:abaixo|a\s+seguir|seguinte))\s*$/i.test(mesmaLinha)) corpo = linhasDeBaixo(); // «…responda com este texto:» / «…responda com o texto abaixo»: o texto vem embaixo, não é o resto da instrução
      else if (conteudo.length >= 60) corpo = conteudo;
    }
    const limpo = ateOPagamento(corpo.replace(ASPAS, '')).replace(ASPAS, '').replace(/[\s;,|–—-]+$/, '').slice(0, 1500).trim();
    if (limpo.length >= 60) return limpo;
  }
  return null;
}

// ── 2. a conversa já explicou? ───────────────────────────────────────────────────────────────────────────────────────

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const palavrasDe = (s: string): string[] => semAcento(s).split(/[^a-z0-9]+/).filter((w) => w.length > 0);
const trigramas = (s: string): Set<string> => {
  const p = palavrasDe(s);
  const out = new Set<string>();
  for (let i = 0; i + 2 < p.length; i++) out.add(`${p[i]} ${p[i + 1]} ${p[i + 2]}`);
  return out;
};

/**
 * Quanto do texto da unidade a fala da Sofia precisa repetir para contar como «a explicação já foi dada»: pelo menos TRIGRAMAS_MINIMOS trechos de 3 palavras em comum E pelo menos
 * PROPORCAO_MINIMA dos trechos do texto da unidade (por proporção, não por contagem solta: «Desde quando a dor começou?» divide 3 trechos com o texto e é só uma pergunta).
 */
export const TRIGRAMAS_MINIMOS = 5;
export const PROPORCAO_MINIMA = 0.15;
export const PROPORCAO_DA_FALA = 0.25;

/**
 * A Sofia já escreveu a explicação nesta conversa? Mede pelo que ELA disse (falas `ia`), uma fala por vez: a fala divide com o texto da unidade pelo menos TRIGRAMAS_MINIMOS trechos
 * de 3 palavras e PROPORCAO_MINIMA do texto dela (com as palavras da ficha ou quase). «Na consulta o especialista vai entender de onde vem a dor» NÃO é a explicação: é promessa vaga.
 */
export function conversaJaExplicouAConsulta(historico: ReadonlyArray<Fala>, textoDaUnidade: string): boolean {
  const alvo = trigramas(textoDaUnidade);
  if (alvo.size === 0) return false;
  return historico
    .filter((f) => f.papel === 'ia')
    .some((f) => {
      let em = 0;
      for (const t of trigramas(f.texto)) if (alvo.has(t)) em++;
      // a explicação de 1–2 frases (que o bloco pede) é curta: vale pela proporção do texto da unidade OU por ser, na maior parte, o texto dele
      return em >= TRIGRAMAS_MINIMOS && (em / alvo.size >= PROPORCAO_MINIMA || em / Math.max(1, trigramas(f.texto).size) >= PROPORCAO_DA_FALA);
    });
}

// ── 3. o paciente aceitou um horário? ────────────────────────────────────────────────────────────────────────────────

/**
 * Aceite ESTRITO: a fala do paciente só tem palavras de quem aceita («sim», «pode ser», «às 9», «o primeiro», «fechado, obrigada») e pelo menos uma que decide. Qualquer palavra
 * fora desta lista («vou ver com meu marido», «certo, obrigado», «mas só às 15h») NÃO é aceite: na dúvida, o aviso não entra e a Sofia responde o que ele disse.
 */
const DECIDE = new Set(['sim', 'pode', 'quero', 'fechado', 'fechada', 'combinado', 'combinada', 'confirmo', 'topo', 'bora', 'vamos', 'isso', 'esse', 'essa', 'primeiro', 'primeira', 'segundo', 'ultimo', 'ultima', 'marcar', 'marca', 'agendar', 'agenda', 'reservar', 'reserva', 'ok', 'okay', 'beleza', 'perfeito', 'confirmar']);
const NEUTRAS = new Set(['ser', 'ta', 'o', 'a', 'as', 'os', 'h', 'hora', 'horas', 'horario', 'mesmo', 'por', 'favor', 'obrigado', 'obrigada', 'pra', 'para', 'de', 'e', 'entao', 'claro', 'da', 'das', 'do', 'dos', 'no', 'na', 'em', 'dia', 'fica', 'melhor', 'mim']);
/** «o primeiro», «a segunda», «o último»: escolhem entre as opções pela posição. */
const ESCOLHE_PELA_POSICAO = new Set(['primeiro', 'primeira', 'segundo', 'ultimo', 'ultima']);
/** Qual opção a palavra escolhe (-1 = a última). */
const POSICAO: Record<string, number> = { primeiro: 0, primeira: 0, segundo: 1, ultimo: -1, ultima: -1 };
/** Dia da semana e turno só valem se a PRÓPRIA oferta os cita («pode ser quarta» a uma oferta de terça e quinta não é aceite). */
const DA_OFERTA = new Set(['hoje', 'amanha', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'segunda', 'manha', 'tarde']);
/** Ao que a Sofia perguntou por último: só vale «sim» solto se a pergunta era sobre o horário/marcar. */
const PERGUNTA_DO_HORARIO = /hor[áa]rio|reserv|marc(?:ar|o|amos)|agend|fech|qual\s+(?:fica|prefere|melhor|desses)|\bpode\s+ser\b|combina|encaix|seguir|\d{1,2}\s*(?:h|:)|op[çc][ãa]o|qual\s+dos?|prefere/i;
/**
 * «Confirmar» só pergunta do HORÁRIO quando (1) a Sofia ofereceu um horário na própria mensagem e (2) a pergunta INTEIRA é SÓ o pedido de confirmação: «[posso] confirmar <objeto de marcação>?» («o horário»,
 * «a consulta», «a reserva», «o agendamento», «a marcação», «pra você»). Gramática fechada, sem `.*` em lugar nenhum: âncora no COMEÇO (prefixo curto e fixo: «então/ok…», «posso/podemos/quer que eu/devo/vou») e no
 * FIM. Qualquer coisa a mais na pergunta («Você tem convênio para eu confirmar a consulta?», «A dor é na lombar mesmo, posso confirmar a consulta?», «Posso confirmar a consulta depois que você me passar o
 * convênio?») é OUTRA pergunta e o «sim» dela não é aceite. «Posso confirmar?» SOLTO (sem objeto) também NÃO é aceite, igual à main. Sem horário ofertado na mensagem («Posso confirmar sua consulta?» + botões
 * Sim | Não) também não é aceite.
 */
const INICIO_DO_PEDIDO_DE_CONFIRMAR = String.raw`^\s*(?:(?:ent[ãa]o|ok|certo|perfeito|[óo]timo)[,!.]?\s+)?(?:(?:eu\s+)?(?:posso|podemos|quer\s+que\s+eu|devo|vou)\s+)?`;
const CONFIRMA_O_HORARIO = new RegExp(
  `${INICIO_DO_PEDIDO_DE_CONFIRMAR}confirm(?:ar|o|amos)\\s+(?:(?:o|a|esse|este|seu|sua)\\s+)?(?:hor[áa]rio|consulta|reserva|agendamento|marca[çc][ãa]o)\\s*[?!.]*\\s*$|${INICIO_DO_PEDIDO_DE_CONFIRMAR}confirm(?:ar|o|amos)\\s+(?:pra|para)\\s+voc[êe]\\s*[?!.]*\\s*$`,
  'i',
);
/** A última fala da Sofia já é a confirmação de uma consulta marcada, não uma oferta. */
const JA_CONFIRMADA = /(?:confirmad[ao]|marcad[ao]|agendad[ao]|te\s+esper)/i;

/** A última pergunta (frase com «?») do texto, sem os botões; null se não há. */
function ultimaPergunta(texto: string): string | null {
  const frases = texto.replace(/\[\[\s*botoes\s*:[^\]]*\]\]/gi, ' ').split(/(?<=[.!?])\s+|\n+/).map((f) => f.trim()).filter(Boolean);
  for (let i = frases.length - 1; i >= 0; i--) if (frases[i]!.includes('?')) return frases[i]!;
  return null;
}

/**
 * Um rótulo de botão só é OPÇÃO DE HORÁRIO se ele mesmo traz hora («9h», «10:30», «9 horas») ou dia/turno («Quarta», «Hoje», «De manhã»). «Confirmar», «Remarcar», «Cancelar», «Prefiro outro»,
 * «Fechado», «Perfeito» não trazem nenhum dos dois e NÃO são horário (antes, uma lista de radicais com `(?![a-z])` deixava «Confirmar» e «Remarcar» contarem como duas opções). Recebe o rótulo sem acento e em minúsculas.
 */
const ROTULO_DE_BOTAO_E_HORARIO = (rotulo: string): boolean =>
  rotulo !== '' && (/(?<![\d/:.])\d{1,2}\s*(?::|h(?:oras?|rs?|s)?(?![a-z]))/.test(rotulo) || /(?<![a-z])(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|manha|tarde|noite)(?![a-z])/.test(rotulo));

/**
 * A fala do paciente neste turno (as mensagens dele desde a última da Sofia) ACEITA um horário que essa última mensagem da Sofia ofereceu? A Sofia precisa ter oferecido horário
 * (e perguntado sobre ele, sem ser uma confirmação), e a fala dele é curta, sem pergunta e SÓ com palavras de aceite; hora que ele cita tem de ser uma das oferecidas.
 */
export function pacienteAceitouHorario(historico: ReadonlyArray<Fala>, agoraLocal: string): boolean {
  let fim = historico.length - 1;
  while (fim >= 0 && historico[fim]!.papel !== 'paciente') fim--;
  if (fim < 0) return false;
  let ini = fim;
  while (ini - 1 >= 0 && historico[ini - 1]!.papel === 'paciente') ini--;
  const oferta = ini - 1 >= 0 ? historico[ini - 1] : undefined;
  if (!oferta || oferta.papel !== 'ia') return false;
  const ofertados = horariosOferecidos(oferta.texto, agoraLocal);
  const botoes = /\[\[\s*botoes\s*:/i.test(oferta.texto);
  if (!botoes && ofertados.length === 0) return false;
  if (JA_CONFIRMADA.test(oferta.texto) && ofertados.length === 0) return false;
  const pergunta = ultimaPergunta(oferta.texto);
  if (!pergunta && !botoes) return false;
  if (pergunta && !PERGUNTA_DO_HORARIO.test(pergunta) && !(ofertados.length > 0 && CONFIRMA_O_HORARIO.test(pergunta))) return false; // «…Você tem convênio?» → «sim» é resposta a OUTRA pergunta
  const fala = historico.slice(ini, fim + 1).map((f) => f.texto).join(' ').trim();
  if (!fala || fala.length > 60 || fala.includes('?')) return false;
  // Dois ou mais horários DISTINTOS na oferta («09h ou 10h», «terça ou quinta», botões «10h | 16h» ou «Terça | Quinta»): «ok», «sim», «beleza», «ok obrigada» não dizem QUAL. Aí só vale fala
  // que ESCOLHE UMA opção. O mesmo horário citado duas vezes (frase e botão) é UM horário.
  //
  // REGRA DO ERRO (isto AUTORIZA algo: «o paciente escolheu um horário»): na dúvida, NÃO é aceite. Uma hora, um dia ou um turno só ESCOLHE se, aplicado às opções ofertadas, sobrar UMA
  // (sênior, 09/12: «quarta» e «de manhã» a «quarta-feira, 04/11, às 09h ou às 10h» não separam as duas opções; «à tarde» a «14h ou 16h» também não).
  const opcoes = [...new Map(ofertados.map((o) => [`${o.data}T${o.hora}`, o])).values()];
  type Opcao = (typeof opcoes)[number];
  const opcoesDeBotao = new Set(
    (/\[\[\s*botoes\s*:([^\]]*)\]\]/i.exec(oferta.texto)?.[1] ?? '')
      .split('|')
      .map((o) => semAcento(o).trim())
      .filter(ROTULO_DE_BOTAO_E_HORARIO),
  );
  const variosHorarios = opcoes.length >= 2 || opcoesDeBotao.size >= 2;
  // as horas da fala: «10h15» é UMA hora com minuto (nunca «10» e «15» soltos, que «10h15 ou 15h» leria como as duas opções); o número solto («às 9», «10 por favor») é a hora ou o minuto
  const horasCitadas: Array<{ h: number; m: string | null; solta: boolean }> = [];
  const semHoras = fala.replace(/(?<![\d/:.])(\d{1,2})\s*(?::|h)\s*(\d{2})?(?!\d)/gi, (_t, h: string, m: string | undefined) => {
    horasCitadas.push({ h: Number(h), m: m ?? null, solta: false });
    return ' ';
  });
  const palavras = palavrasDe(semHoras);
  if (palavras.length === 0 && horasCitadas.length === 0) return false;
  // a saudação da oferta («Boa tarde!») não é um turno oferecido; o turno vale pela hora dos horários (manhã < 12h, tarde ≥ 12h)
  const textoDaOferta = palavrasDe(oferta.texto.replace(/\b(?:bom\s+dia|boa\s+tarde|boa\s+noite)\b/gi, ' '));
  const horaCheia = (o: Opcao): number => Number(o.hora.slice(0, 2));
  const turnoDaOferta = (w: string): boolean => (ofertados.length > 0 ? ofertados.some((o) => (w === 'manha' ? Number(o.hora.slice(0, 2)) < 12 : Number(o.hora.slice(0, 2)) >= 12)) : textoDaOferta.includes(w));
  const hoje = agoraLocal.slice(0, 10);
  const amanha = diaSeguinte(agoraLocal);
  const diaDaSemana = (data: string | null): string | null => (data ? (['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'][new Date(`${data}T12:00:00Z`).getUTCDay()] ?? null) : null);
  let candidatas: Opcao[] = opcoes;
  /** Aplica o filtro às opções que sobram; false = nenhuma sobrou (a fala cita o que a oferta não tem: outra proposta). */
  const afunilar = (f: (o: Opcao) => boolean): boolean => {
    candidatas = candidatas.filter(f);
    return candidatas.length > 0;
  };
  let decide = false;
  const posicoes = new Set<string>();
  let separou = false;
  const diasOuTurnos = new Set<string>();
  for (const w of palavras) {
    if (/^\d+$/.test(w)) horasCitadas.push({ h: Number(w), m: null, solta: true });
    else if (DECIDE.has(w)) {
      decide = true;
      if (ESCOLHE_PELA_POSICAO.has(w)) posicoes.add(w);
    } else if (DA_OFERTA.has(w)) {
      if (w === 'manha' || w === 'tarde' ? !turnoDaOferta(w) : !textoDaOferta.includes(w)) return false; // dia ou turno que a oferta não citou: outra proposta
      diasOuTurnos.add(w);
      if (opcoes.length === 0) continue; // oferta só de botões sem hora («Terça | Quinta»): decide-se abaixo
      if (w === 'manha' || w === 'tarde') separou = afunilar((o) => (w === 'manha' ? horaCheia(o) < 12 : horaCheia(o) >= 12)) || false;
      else if (opcoes.every((o) => o.data !== null)) separou = afunilar((o) => (w === 'hoje' ? o.data === hoje : w === 'amanha' ? o.data === amanha : diaDaSemana(o.data) === w));
      // oferta sem a data de alguma opção: o dia não pode separar nada (e, sem separar, não escolhe)
      if (candidatas.length === 0) return false;
    } else if (!NEUTRAS.has(w)) return false;
  }
  for (const c of horasCitadas) {
    decide = true;
    const porHora = (o: Opcao): boolean => horaCheia(o) === c.h && (c.m === null || o.hora.slice(3, 5) === c.m);
    // o número solto também pode ser o minuto («às 30» a «9h30 ou 10h»); hora ou minuto que nenhuma opção tem é OUTRA proposta
    const ehHora = candidatas.some(porHora);
    if (!afunilar((o) => (ehHora ? porHora(o) : c.solta && horasCitadas.length === 1 && o.hora.slice(3, 5) === String(c.h).padStart(2, '0')))) return false;
    separou = true;
  }
  if (!variosHorarios) return decide; // UMA opção só: «sim», «ok», «pode ser» valem (não há o que escolher)
  if (posicoes.size > 0) {
    // «o primeiro», «o último» escolhem pela posição, MAS não podem contradizer o que a mesma fala diz do dia, do turno ou da hora («o último, de manhã» a «09h ou 15h»: o último é 15h e de manhã é 09h = NÃO é aceite).
    // Por isso os filtros acima rodam ANTES deste retorno (o `return true` antes deles aceitava a contradição).
    if (posicoes.size > 1) return false;
    const [palavra] = [...posicoes];
    const p = POSICAO[palavra!]!;
    if (opcoes.length >= 2) {
      const alvo = p === -1 ? opcoes[opcoes.length - 1] : opcoes[p];
      return !!alvo && candidatas.includes(alvo);
    }
    return diasOuTurnos.size === 0 && horasCitadas.length === 0; // botões sem hora: a posição sozinha
  }
  if (opcoes.length >= 2) return separou && candidatas.length === 1; // com várias opções, só vale o que deixa UMA
  return diasOuTurnos.size === 1 && horasCitadas.length === 0; // botões sem hora («Terça | Quinta»): o nome de UMA
}

/** Algum turno ANTERIOR do paciente (não o de agora) já foi um aceite de horário? Então o bloco já entrou naquele turno e a explicação já teve a vez dela. */
function jaTeveAceiteAntes(historico: ReadonlyArray<Fala>, agoraLocal: string): boolean {
  let fim = historico.length - 1;
  while (fim >= 0 && historico[fim]!.papel !== 'paciente') fim--;
  let ini = fim;
  while (ini - 1 >= 0 && historico[ini - 1]!.papel === 'paciente') ini--;
  for (let k = 0; k < ini; k++) {
    const ultimaDaRajada = historico[k]!.papel === 'paciente' && historico[k + 1]?.papel === 'ia';
    if (ultimaDaRajada && pacienteAceitouHorario(historico.slice(0, k + 1), agoraLocal)) return true;
  }
  return false;
}

// ── o bloco do turno ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O corpo do bloco `<explicar_consulta>` ('' = nada a avisar neste turno). */
export function avisoDeExplicarConsulta(
  unit: Parameters<typeof textoDaConsultaDaUnidade>[0],
  historico: ReadonlyArray<Fala> | undefined,
  agoraLocal: string,
): string {
  if (!historico || historico.length === 0) return '';
  const texto = textoDaConsultaDaUnidade(unit);
  if (!texto) return '';
  if (!pacienteAceitouHorario(historico, agoraLocal)) return '';
  if (conversaJaExplicouAConsulta(historico, texto)) return '';
  if (jaTeveAceiteAntes(historico, agoraLocal)) return ''; // o bloco já teve a vez no aceite anterior: não explica de novo a cada «pode ser»
  return [
    'A fala do paciente foi lida como a ESCOLHA de um horário que você ofereceu, e esta conversa AINDA NÃO explicou como é a consulta.',
    'Por isso, na mensagem que você vai escrever agora (a que pede o que falta para marcar ou confirma o horário), INCLUA a explicação da consulta em 1 ou 2 frases curtas, só com o que o texto da unidade abaixo diz:',
    ...texto.split('\n').map((l) => `> ${l}`),
    'Regras: junte a explicação ao passo de agora (não faça uma segunda mensagem, não faça lista, não cole o texto inteiro); não invente nada além do texto; não mude o que a mensagem precisa trazer (o pedido do que falta, ou o dia, a hora e o endereço da confirmação).',
    'Única exceção: se, relendo a fala dele, ele claramente NÃO escolheu o horário (pediu outro, perguntou outra coisa, ficou de ver com alguém), ignore este aviso e responda o que ele disse.',
  ].join('\n');
}

/** O prompt do turno traz o bloco `<explicar_consulta>`? (O grafo registra um passo no rastro quando sim, para medir quantas vezes o bloco entra.) */
export const promptTemExplicarConsulta = (prompt: string): boolean => prompt.includes('<explicar_consulta>');

// ── modo seco ────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AnaliseSecaDoBloco {
  titulo: string;
  /** Qual reconhecedor decidiu (para saber o que medir): o aceite estrito do horário + o texto «COMO É A CONSULTA» da ficha. */
  reconhecedor: string;
  /** Quantas palavras tem o texto da unidade que o bloco copiaria (só contagem; nada do paciente). */
  palavrasDoTexto: number;
}

/**
 * Em SECO: o bloco `<explicar_consulta>` ENTRARIA neste turno? Usa a MESMA função que monta o bloco (`avisoDeExplicarConsulta`), então «entraria» e «entrou» nunca divergem. Devolve só motivo e contagem
 * (sem texto de paciente e sem o texto da ficha); null = não entraria. Não muda o prompt nem a resposta.
 */
export function analiseSecaDoExplicarConsulta(
  unit: Parameters<typeof textoDaConsultaDaUnidade>[0],
  historico: ReadonlyArray<Fala> | undefined,
  agoraLocal: string,
): AnaliseSecaDoBloco | null {
  const aviso = avisoDeExplicarConsulta(unit, historico, agoraLocal);
  if (!aviso) return null;
  const texto = textoDaConsultaDaUnidade(unit) ?? '';
  const palavrasDoTexto = texto.split(/\s+/).filter(Boolean).length;
  return {
    titulo: `📖 seco: entraria — explicar a consulta (o paciente escolheu o horário e a conversa ainda não explicou; ${palavrasDoTexto} palavras da ficha)`,
    reconhecedor: 'aceite estrito do horário + texto «COMO É A CONSULTA» da ficha',
    palavrasDoTexto,
  };
}
