/**
 * Paciente que INSISTE no preço recebe o valor na hora (item 9 da lista de 21/10/2026).
 *
 * A regra da rede continua "dor primeiro" (decisão do João, 21/10): na 1ª pergunta de preço, sem saber da queixa,
 * a Sofia acolhe e faz UMA pergunta sobre a dor. Mas a mesma regra manda que, se ele insistir — perguntou de novo,
 * "só quero saber o valor" —, o valor sai na hora. Isso foi desobedecido de 11 a 29 vezes em 01–20/10: o paciente
 * perguntava o preço pela 2ª vez e a resposta era outra pergunta (o nome, a dor, "manhã ou tarde?"). Num caso a IA
 * chegou a escrever o próprio raciocínio: "ele já perguntou de forma insistente… vou responder, mas antes preciso
 * pelo menos do nome dele".
 *
 * A insistência dá para ver em código, no histórico: é a 2ª fala do paciente perguntando o preço, ou uma fala que
 * diz com todas as letras que só quer o valor. Quando ela aparece, entra um bloco curto NO TURNO, com o valor da
 * unidade já escrito — o modelo não precisa decidir se "insistiu" nem procurar o número.
 */
import type { Fala } from './repeticao.js';
import { temQueixaClinica } from './rajada.js';

/**
 * Pergunta de preço numa linha da fala do paciente. "Quanto tempo" não é preço; "qual o valor", "quanto é",
 * "e o valor?", "gostaria de saber o valor" são. "O valor" solto só conta com "?" na linha: "achei caro o valor"
 * é objeção, não pergunta, e "já paguei o valor" menos ainda.
 */
const PRECO_FORTE = new RegExp(
  [
    String.raw`\bqual\s+(?:[eé]\s+|seria\s+|fica\s+)?(?:o\s+|os\s+)?(?:valor(?:es)?|pre[cç]os?|custo)\b`,
    // fim de palavra à mão: o \b do JS não enxerga "é", "está", "tá" (letra acentuada não é \w)
    String.raw`\bquanto\s+(?:[eé]|e|fica|sai|custa|cobra|cobram|est[aá]|t[aá]|seria|vai\s+ficar|vai\s+sair|pago|vou\s+pagar)(?![\wÀ-ÿ])`,
    String.raw`\bcusta\s+quanto\b`,
    String.raw`\bsaber\s+(?:o|os|do|dos|sobre\s+o)\s+(?:valor(?:es)?|pre[cç]os?)\b`,
    // "me passa o valor", "pode me informar o preço" — mas "meu marido vai passar o valor" (vai pagar) não
    String.raw`(?:^|\bme\s+|\bpode\s+(?:me\s+)?|\bpoderia\s+(?:me\s+)?|\bconsegue\s+(?:me\s+)?)(?:passa(?:r)?|passe|informa(?:r)?|informe|diz(?:er)?|diga|fala(?:r)?|fale|manda(?:r)?|mande)\s+(?:(?:o|os)\s+)?(?:valor(?:es)?|pre[cç]os?)\b`,
    String.raw`^\s*(?:e\s+|mas\s+(?:e\s+)?)?(?:o\s+|os\s+)?(?:valor(?:es)?|pre[cç]os?)\s*[?!.]*\s*$`,
  ].join('|'),
  'im',
);
const PRECO_FRACO = /\b(?:o|os)\s+(?:valor(?:es)?|pre[cç]os?)\b|\bvalor(?:es)?\s+d[aoe]s?\s+(?:consulta|avalia[cç][aã]o|tratamento|sess[aã]o|sess[oõ]es|atendimento)\b/i;

function linhaPerguntaPreco(linha: string): boolean {
  return PRECO_FORTE.test(linha) || (PRECO_FRACO.test(linha) && linha.includes('?'));
}

/** Ele diz com todas as letras que quer o valor antes de qualquer outra coisa. */
const INSISTENCIA_EXPLICITA = [
  /\bs[oó]\s+(?:quero|queria|preciso|gostaria\s+de)\s+(?:saber\s+)?(?:o|os|do|dos)\s+(?:valor|pre[cç]o)/i,
  /\b(?:s[oó]|apenas|somente)\s+(?:me\s+)?(?:diz|diga|fala|fale|passa|passe|informa|informe|manda|mande)\s+(?:o|os)\s+(?:valor|pre[cç]o)/i,
  /\b(?:primeiro|antes)\s+(?:eu\s+)?(?:quero|queria|preciso|gostaria\s+de)\s+saber\s+(?:o|os|do|dos|qual\s+[eé]\s+o)\s+(?:valor|pre[cç]o)/i,
  /\bn[aã]o\s+(?:quero|vou)\s+(?:falar|contar|dizer|explicar)\b/i,
  /(?:valor|pre[cç]o|custa)[^?\n]*\?{2,}/i,
];

/** "Eu perguntei o valor", "responde minha pergunta": cobra a resposta de uma pergunta de preço já feita. */
const COBRA_RESPOSTA = /\b(?:j[aá]\s+)?perguntei\s+(?:o|os|qual|quanto|sobre|do|dos|isso|antes)\b|\bresponde(?:r|a)?\s+(?:a\s+)?(?:minha\s+)?pergunta\b|\bn[aã]o\s+(?:me\s+)?respondeu\b/i;

/** Valor em reais dito pela IA. */
const VALOR_DITO = /R\$\s*\d/;

function limpa(texto: string): string {
  // as marcas do sistema ("[áudio do cliente]:", "[imagem do cliente]: …", "[arquivo do cliente]: …") não são fala dele
  return texto.replace(/\[(?:áudio|imagem|arquivo)[^\]]*\]:?/gi, ' ');
}

function linhas(texto: string): string[] {
  return limpa(texto)
    .split(/\n+|(?<=[?!.])\s+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export function perguntaPreco(texto: string): boolean {
  return linhas(texto).some(linhaPerguntaPreco);
}

function contarPerguntasDePreco(texto: string): number {
  return linhas(texto).filter(linhaPerguntaPreco).length;
}

export type Insistencia = 'perguntou_de_novo' | 'pediu_so_o_valor';

/**
 * A fala deste turno insiste no preço? Olha só até a última fala do paciente (no meio do turno a IA pode já ter
 * escrito algo depois dela).
 */
export function insistenciaNoPreco(falas: Fala[]): Insistencia | null {
  let fim = falas.length - 1;
  while (fim >= 0 && falas[fim].papel !== 'paciente') fim--;
  if (fim < 0) return null;
  const atual = falas[fim].texto;
  const antes = falas.slice(0, fim);
  const precoAgora = perguntaPreco(atual);

  if (precoAgora && INSISTENCIA_EXPLICITA.some((re) => re.test(limpa(atual)))) return 'pediu_so_o_valor';
  if (precoAgora && contarPerguntasDePreco(atual) >= 2) return 'perguntou_de_novo';

  // a última pergunta de preço que ele fez antes deste turno
  let ultimaPreco = -1;
  for (let i = antes.length - 1; i >= 0; i--) {
    if (antes[i].papel === 'paciente' && perguntaPreco(antes[i].texto)) {
      ultimaPreco = i;
      break;
    }
  }
  if (ultimaPreco < 0) return null;
  if (precoAgora) return 'perguntou_de_novo';

  // "Eu perguntei o valor" / "responde minha pergunta", sem repetir a palavra: só conta se a IA ainda não disse
  // valor nenhum depois da pergunta dele.
  if (COBRA_RESPOSTA.test(limpa(atual))) {
    const valorDepois = antes.slice(ultimaPreco + 1).some((f) => f.papel === 'ia' && VALOR_DITO.test(f.texto));
    if (!valorDepois) return 'perguntou_de_novo';
  }
  return null;
}

export interface ValorDaConsulta {
  /** Os valores, já em frase ("R$ 350 no dia, ou R$ 250 pagando antes no Pix"). Nulo quando as fontes não dão os dois com segurança. */
  frase: string | null;
  /**
   * Só a unidade em que o bloco <valor_e_horario> vale (chave `preco-depois-da-dor` ligada, com agenda): depois do valor vão DOIS horários, como manda aquele bloco.
   * Ausente/falso: o texto de sempre (UM horário).
   */
  doisHorarios?: boolean;
  /**
   * Unidade com TAXA DE RESERVA OBRIGATÓRIA (Boa Vista): junto dos horários vai o pedido do antecipado por Pix (que abate do total), e nunca a escolha «Pix ou na clínica».
   * Só tem efeito com `doisHorarios`; ausente/falso: o texto de sempre.
   */
  taxaObrigatoria?: boolean;
}

/**
 * O bloco do turno. Vazio quando não houve insistência. `frase` vem das fontes da unidade (precosDaConsulta); sem
 * ela, o bloco manda dizer o valor das fontes, sem número aqui — inventar número é pior que mandar procurar.
 *
 * Vazio também quando a pergunta em aberto é a das SESSÕES: este bloco manda dizer o valor da CONSULTA, e para
 * quem perguntou "quanto custa as sessões?" isso é responder outra coisa — quem cuida é `renderPrecoDasSessoes`.
 */
export function renderPrecoInsistido(falas: Fala[], valor: ValorDaConsulta): string {
  const insistiu = insistenciaNoPreco(falas);
  if (!insistiu) return '';
  if (precoDasSessoesEmAberto(falas)) return '';
  // Recife, 22/12/2026: com "ele já tinha perguntado antes" aqui, a Sofia repetia isso ao paciente ("Essa já é a
  // segunda vez que você pergunta, então vou direto ao ponto"), que se sentiu repreendido e pediu desculpas.
  const porque =
    insistiu === 'pediu_so_o_valor'
      ? 'Ele pediu o valor com todas as letras.'
      : 'O paciente quer saber o valor agora.';
  const comoDizer = valor.frase
    ? `  > "A consulta com o nosso especialista é ${valor.frase}."`
    : '  > o valor da consulta com o nosso especialista que está nas suas fontes, inteiro (os dois valores, se houver).';
  return [
    '<preco_insistido>',
    '(ALTA PRIORIDADE — neste turno vale mais que "dor primeiro")',
    `${porque} O valor vem AGORA, na PRIMEIRA frase da resposta, inteiro:`,
    comoDizer,
    '- NADA antes do valor: nem pergunta de nome, de dor, de cidade, nem horário. Não diga que "depende", que a equipe',
    '  informa ou que vai explicar depois.',
    '- NUNCA diga ao paciente que ele já perguntou, nem comente a repetição ou a insistência ("é a segunda vez",',
    '  "como eu disse", "vou direto ao ponto"). Este aviso é só para você: responda com simpatia, como se fosse a 1ª vez.',
    '- Se ele contou que tem plano e as suas fontes têm valor com a carteirinha, diga esse valor também.',
    valor.doisHorarios && valor.taxaObrigatoria
      // Boa Vista (João, 24/12): insistiu = valor + vaga com o sinal, sabendo ou não da dor. Mandar perguntar a dor aqui repetia a pergunta que ele acabou de ignorar (bateria de 29/12).
      ? '- DEPOIS do valor, na MESMA mensagem e mesmo sem saber da dor (NÃO pergunte dela). Se o <valor_e_horario> mandar perguntar o sinal de alerta (fala vaga), vai SÓ essa pergunta, sem horário nem Pix; se ele já escolheu um horário ou já recebeu a chave Pix, não ofereça horários de novo. Fora esses casos: chame consultar_horarios ANTES de escrever; a mensagem que você escreve depois da agenda é a única que ele lê, então ela COMEÇA pelo valor acima (mesmo que já o tenha escrito antes da agenda), traz DOIS horários reais e, em UMA frase, o pedido do antecipado no Pix para garantir o horário (ele abate do total, não é um acréscimo; aqui a vaga só existe depois desse pagamento: nunca ofereça pagar tudo na clínica nem escolher entre Pix e no dia; a chave Pix só vai na mensagem seguinte, depois que ele escolher o horário); se a cidade dele ainda não é conhecida, pergunte em qual cidade ele mora NESTA mesma mensagem; termine com "qual fica melhor?".'
      : valor.doisHorarios
      ? '- Só DEPOIS do valor: UMA pergunta curta sobre a dor, se você ainda não sabe; senão, DOIS horários reais (chame consultar_horarios antes); se a cidade dele ainda não é conhecida, pergunte em qual cidade ele mora NESTA mesma mensagem; termine com "qual fica melhor?".'
      : '- Só DEPOIS do valor, UMA pergunta curta: sobre a dor, se você ainda não sabe; senão, um horário.',
    '</preco_insistido>',
  ].join('\n');
}

// ── O preço das SESSÕES ──────────────────────────────────────────────────────────────────────────────────────

/**
 * "Quanto custa as sessões?" (Araguaína, lead 28743362, 17/10/2026) ficou sem resposta: a Sofia perguntou da dor,
 * disse "já te explico tudinho", perguntou da dor de novo e foi para "você é de Araguaína?". A pergunta não é a do
 * valor da consulta — e a regra do PREÇO, que manda dar o valor da consulta e proíbe "depende da consulta", não
 * serve para ela: o valor do tratamento é definido NA consulta, e dizer isso com franqueza é a resposta certa
 * quando as fontes da unidade não trazem o valor das sessões. Regra do João (21/10): nunca ignorar; com o valor nas
 * fontes, dizer o valor; sem ele, dizer que o plano e o valor do tratamento saem da consulta com o nosso
 * especialista, depois do exame, e dar o valor da consulta.
 */
const SESSOES = /\bsess(?:[aã]o|[oõ]es|oes)\b|\bpacote\b|\bmensalidade\b/i;
const TRATAMENTO = /\btratamento\b/i;
const CONSULTA = /\bconsulta\b|avalia[cç][aã]o/i;
/** "…a consulta e o tratamento?": os dois. "…a consulta pra começar o tratamento?": só a consulta. */
const E_O_TRATAMENTO = /\be\s+(?:o|do)\s+tratamento\b/i;

function linhaSobreSessoes(l: string): boolean {
  if (SESSOES.test(l)) return true;
  return TRATAMENTO.test(l) && (!CONSULTA.test(l) || E_O_TRATAMENTO.test(l));
}

/** A fala pergunta o valor das sessões / do tratamento (não o da consulta). */
export function perguntaPrecoDasSessoes(texto: string): boolean {
  return linhas(texto).some((l) => linhaPerguntaPreco(l) && linhaSobreSessoes(l));
}

/**
 * Outro serviço ou assunto que tem preço próprio e NÃO é o da consulta: «quanto custa a cirurgia / a ressonância / o exame / a infiltração / o plano?».
 * A trava do valor (preco-depois-da-dor.ts) não quer responder isso com o preço da consulta. Lista curta e FECHADA de propósito; a regra da casa para
 * reconhecedor de fala vale aqui: reprovado 2 vezes, apaga-se a lista (a trava só deixa de cobrir esses casos, que voltam ao modelo).
 */
const OUTRO_SERVICO = /(?<![\wÀ-ÿ])(?:cirurgi[\wÀ-ÿ]*|opera[cç][\wÀ-ÿ]*|ressonan[\wÀ-ÿ]*|resson[aâ]n[\wÀ-ÿ]*|exames?|raio[\s-]?x|tomograf[\wÀ-ÿ]*|infiltra[\wÀ-ÿ]*|bloqueio|planos?|conv[eê]nio|pilates|massagem|sinal|sinais|parcel[\wÀ-ÿ]*|desconto[\wÀ-ÿ]*|taxas?|medicament[\wÀ-ÿ]*|rem[eé]dio[\wÀ-ÿ]*|palmilha[\wÀ-ÿ]*|cinta[\wÀ-ÿ]*|colch[aã]o)(?![\wÀ-ÿ])/i;

/** «Eu perguntei o valor», «responde minha pergunta»: ele cobra o valor que já pediu (mesmo sem repetir a palavra). */
export function cobraRespostaDoValor(texto: string): boolean {
  return COBRA_RESPOSTA.test(limpa(texto));
}

/** «quanto é o retorno?» é pergunta de quem já é paciente: fora da regra do valor da consulta (mesmo escrito «consulta de retorno»). */
const RETORNO = /(?<![\wÀ-ÿ])retorn[\wÀ-ÿ]*/i;

function linhaPrecoDaConsulta(l: string): boolean {
  // «qual o valor da consulta e do sinal?» também pergunta a consulta: a palavra do outro serviço só tira a linha quando a consulta não está nela
  return linhaPerguntaPreco(l) && !linhaSobreSessoes(l) && !RETORNO.test(l) && (!OUTRO_SERVICO.test(l) || CONSULTA.test(l));
}

/**
 * A fala pergunta o valor da CONSULTA: alguma linha pergunta preço e nenhuma palavra dela é de sessões/tratamento/outro serviço
 * («quanto custa a consulta?» e «qual o valor?» sim; «quanto custa o tratamento?», «a consulta e o tratamento?» e «quanto custa a cirurgia?» não —
 * as de sessões são do bloco das sessões). `preco-depois-da-dor.ts` usa para saber se a trava do valor tem o que cobrar.
 */
export function perguntaPrecoDaConsulta(texto: string): boolean {
  return linhas(texto).some(linhaPrecoDaConsulta);
}

/** Quantas linhas da fala perguntam o valor da CONSULTA (a 2ª pergunta de valor na mesma rajada é insistência). */
export function contarPerguntasDePrecoDaConsulta(texto: string): number {
  return linhas(texto).filter(linhaPrecoDaConsulta).length;
}

/** A IA respondeu: numa MESMA frase, as sessões/o tratamento e um valor (ou "é definido"). */
/**
 * A IA respondeu o valor das sessões: o valor LIGADO às sessões/ao tratamento ("o valor do tratamento é definido
 * na consulta", "cada sessão custa R$ 80", "R$ 80 por sessão"). Palavra solta não basta: "a consulta é R$ 350; o
 * tratamento é conservador" não responde (achado do Codex).
 */
const RESPONDE_SESSOES = new RegExp(
  [
    String.raw`\b(?:valor(?:es)?|pre[cç]os?|custo)\s+d[aoe]s?\s+(?:sess|tratamento|pacote)`,
    String.raw`(?:sess(?:[aã]o|[oõ]es|oes)|tratamento|pacote)[^.?!;]{0,40}?(?:R\$\s*\d|defin|\bcusta|\bsai\s+(?:por|a)\b|\bfica\s+(?:em|por)\b)`,
    String.raw`R\$\s*\d[^.?!;]{0,20}?(?:por|a|cada)\s+sess`,
  ].join('|'),
  'i',
);

function respondeuSessoes(textoDaIa: string): boolean {
  return linhas(textoDaIa).some((l) => RESPONDE_SESSOES.test(l));
}

/** Só o histórico recente: a mesma janela das contas de repetição. */
const JANELA_SESSOES = 30;

export interface PrecoDasSessoes {
  /** A pergunta dele, como escreveu (a última). */
  pergunta: string;
  /** Quantas falas dele perguntaram isso na janela. */
  vezes: number;
  /** A IA já respondeu outra coisa depois da pergunta. */
  ignorada: boolean;
  /** Ele já contou da dor em alguma fala (então "dor primeiro" já foi cumprido). */
  jaContouADor: boolean;
}

/**
 * A pergunta do valor das sessões está em aberto? A última que ele fez e, depois dela, nenhuma fala da IA falou de
 * valor das sessões/do tratamento. Olha só até a última fala do paciente.
 */
export function precoDasSessoesEmAberto(falasTodas: Fala[]): PrecoDasSessoes | null {
  let fim = falasTodas.length - 1;
  while (fim >= 0 && falasTodas[fim].papel !== 'paciente') fim--;
  if (fim < 0) return null;
  const falas = falasTodas.slice(Math.max(0, fim + 1 - JANELA_SESSOES), fim + 1);
  let ultima = -1;
  let vezes = 0;
  for (let i = 0; i < falas.length; i++) {
    if (falas[i].papel === 'paciente' && perguntaPrecoDasSessoes(falas[i].texto)) {
      ultima = i;
      vezes++;
    }
  }
  if (ultima < 0) return null;
  const depois = falas.slice(ultima + 1).filter((f) => f.papel === 'ia');
  if (depois.some((f) => respondeuSessoes(f.texto))) return null;
  const pergunta = linhas(falas[ultima].texto).find((l) => linhaPerguntaPreco(l) && linhaSobreSessoes(l)) ?? '';
  return {
    pergunta,
    vezes,
    ignorada: depois.length > 0,
    jaContouADor: falas.some((f) => f.papel === 'paciente' && linhas(f.texto).some(temQueixaClinica)),
  };
}

/**
 * O bloco do turno. Vazio quando não há pergunta das sessões em aberto. `valor.frase` é o valor da CONSULTA (das
 * fontes); sem ele, o bloco manda dizer o que está nas fontes.
 */
export function renderPrecoDasSessoes(falas: Fala[], valor: ValorDaConsulta): string {
  const aberto = precoDasSessoesEmAberto(falas);
  if (!aberto) return '';
  const consulta = valor.frase
    ? `"A consulta com o nosso especialista é ${valor.frase}."`
    : 'o valor da consulta com o nosso especialista que está nas suas fontes, inteiro (os dois valores, se houver).';
  // "Dor primeiro" vale só na 1ª vez, se ele ainda não contou da dor e a pergunta ainda não foi deixada de lado.
  const agora = aberto.vezes >= 2 || aberto.ignorada || aberto.jaContouADor;
  const quando = agora
    ? [
        aberto.ignorada
          ? '- A pergunta ainda está em aberto. Responda AGORA, na PRIMEIRA frase — nada de outra pergunta antes. Não comente que ela ficou sem resposta.'
          : '- Responda na PRIMEIRA frase — nada de outra pergunta antes. Depois, se quiser, UMA pergunta.',
        '  (Se ele acabou de contar dor ou limitação, uma frase curta de acolhimento pode vir antes.)',
      ]
    : [
        '- Você ainda não sabe da dor dele: diga numa frase que já explica o valor do tratamento e faça UMA pergunta',
        '  sobre a dor ("dor primeiro"). Na resposta seguinte, responda o valor sem falta.',
      ];
  return [
    '<preco_das_sessoes>',
    '(ALTA PRIORIDADE — contado pelo sistema: ele perguntou o valor das SESSÕES / do tratamento, e não da consulta)',
    `  > "${aberto.pergunta.slice(0, 140)}"`,
    '- NUNCA ignore esta pergunta nem troque por outra.',
    '- Se as suas fontes trazem o valor das sessões ou do tratamento, diga ESSE valor, como está escrito — sem',
    '  calcular, estimar nem inventar pacote.',
    '- Se não trazem, diga com franqueza que o plano e o valor do tratamento são definidos na consulta com o nosso',
    '  especialista, depois que ele examina — e logo em seguida dê o valor da consulta:',
    `  > ${consulta}`,
    '  (Para as SESSÕES, "é definido na consulta" é a verdade, não enrolação.)',
    ...quando,
    '</preco_das_sessoes>',
  ].join('\n');
}
