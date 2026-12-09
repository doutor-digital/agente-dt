/**
 * Trava DETERMINÍSTICA de saída: a Sofia não promete recibo, nota fiscal, parecer nem reembolso que a unidade não oferece.
 *
 * Taubaté, 04/12/2026, sandbox de produção, «Vocês atendem convênio? Eu tenho Unimed»: em 7 de 20 respostas a Sofia escreveu «a gente emite
 * recibo pra você pedir reembolso ao seu plano» ou «com nota fiscal e parecer fisioterapêutico»; em Araguaína (sem regra de convênio), 2 de 10.
 * O texto do prompt do Taubaté diz «Não prometa recibo, nota fiscal nem parecer para reembolso do plano». Duas fontes do erro:
 *   1. o exemplo do bloco «ATENDE PELO PLANO?» da rede (prompt-composer.ts) trazia «A gente emite recibo pra você pedir reembolso ao seu plano»
 *      como frase-modelo, com a ressalva «só se a unidade emite» logo abaixo, e o modelo copia o exemplo, não a ressalva;
 *   2. a ficha de Taubaté (Fontes Oficiais) tem, no texto do convênio, «…R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico,
 *      documentos que você pode apresentar ao plano para solicitar reembolso…», que contradiz a linha do roteiro da própria unidade.
 * Instrução reduz, porta de saída resolve (mesma lição de `sem-antecipado-saida.ts`, `sem-intimidade.ts`): este módulo tira da RESPOSTA a frase
 * (ou só a oração, ou só o trecho «com direito a nota fiscal e parecer») que promete, e deixa o resto — sobretudo o valor («sai por R$ 200»).
 * NUNCA escreve preço: o que sai, sai. O R$ de uma oração que prometia é, muitas vezes, o valor do REEMBOLSO («o plano vai te reembolsar até R$ 150»), e
 * transformá-lo em «O valor é R$ 150» seria o código inventando um preço (a trava de preço o trocaria pelo da ficha e o paciente leria como o da consulta).
 *
 * Quem chama (guardrail.ts) só aciona quando `unidadeNaoOfereceReciboOuNota(unit)`. A função é pura e, sem nada a cortar, devolve o MESMO texto.
 */
import { juntarFrases, type Pedaco } from './horario-oferecido.js';
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { frasesSemAbreviacao } from './sem-pronto-socorro.js';
import { listEnabledLessons } from '../services/lessons.service.js';
import { logger } from '../lib/logger.js';

export interface SemPromessaDeReembolso {
  texto: string;
  /** O que saiu, para o rastro (nunca para o paciente). */
  removidas: string[];
}

/** O que a Sofia diz quando a resposta INTEIRA era a promessa: encaminha à equipe em vez de prometer. */
export const FRASE_DA_EQUIPE_CONFIRMA = 'Sobre recibo ou reembolso do plano, a nossa equipe confirma com você.';

// ── a unidade oferece? ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Proibição explícita na ficha/roteiro da unidade: «Não prometa recibo, nota fiscal nem parecer». Só vale para os DOCUMENTOS: «não prometa/garanta REEMBOLSO» é
 * outra coisa (quem decide é o plano) e não quer dizer «a clínica não emite» — Serra e Taubaté dizem as duas coisas no mesmo texto: emitem e não garantem.
 */
const DOCUMENTOS_DA_FICHA = String.raw`(?:recibos?|notas?\s+fiscal(?:is)?|nf(?:s-?e)?\b|parecer(?:es)?)`;
const FIM_DA_PALAVRA = String.raw`(?![\p{L}\p{N}])`; // \b não funciona depois de letra acentuada («dá»)
const NA_MESMA_ORACAO = String.raw`[^.\n,;:]`; // a proibição não atravessa vírgula, ponto e vírgula nem frase: «não prometa cura, diagnóstico nem resultado; emitimos recibo» não proíbe o recibo
const PROIBE = new RegExp(
  String.raw`\b(?:n[ãa]o|nunca|jamais)\s+(?:prometa|promete|prometer|ofere[cç]a|fale\s+de|diga\s+que\s+(?:emite|fornece|d[aá]))${FIM_DA_PALAVRA}${NA_MESMA_ORACAO}{0,80}?\b${DOCUMENTOS_DA_FICHA}|\bevite\s+(?:prometer|falar\s+de|oferecer)${FIM_DA_PALAVRA}${NA_MESMA_ORACAO}{0,80}?\b${DOCUMENTOS_DA_FICHA}`,
  'iu',
);
const NAO_EMITE = new RegExp(
  String.raw`\b(?:n[ãa]o|nunca|jamais)\s+(?:emite|emitimos|fornece|fornecemos|entrega|entregamos|d[aá]|damos|faz|fazemos|gera|geramos|envia|enviamos)${FIM_DA_PALAVRA}${NA_MESMA_ORACAO}{0,40}?\b${DOCUMENTOS_DA_FICHA}`,
  'iu',
);
/** A unidade diz que EMITE: «A clínica emite recibo», «podemos fornecer nota fiscal», «damos recibo», «o paciente recebe recibo», «emissão de nota fiscal», «nota fiscal: sim». */
const VERBO_DE_EMITIR = String.raw`(?:emit\w+|forne[cç]\w+|entreg\w+|ger[ae]\w*|fa[zç]\w*|dá|damos|dou|receb\w+|disponibiliz\w+|oferec\w+|envi\w+|mand\w+|inclu\w+)`;
const EMITE_NA_FICHA = new RegExp(
  String.raw`\b${VERBO_DE_EMITIR}\s+(?:(?:o|a|os|as|um|uma|de|da|do|seu|sua|nosso|nossa)\s+){0,2}${DOCUMENTOS_DA_FICHA}|\bemiss[ãa]o\s+(?:de|da|do)\s+${DOCUMENTOS_DA_FICHA}|\b${DOCUMENTOS_DA_FICHA}[\s:\-]+(?:sim\b|emitid\w+|é\s+emitid\w+)`,
  'iu',
);

/**
 * A ficha/roteiro da unidade NÃO autoriza a promessa? Verdadeiro quando a ficha PROÍBE com todas as letras (Taubaté) — vence até uma linha das Fontes que
 * diga o contrário — ou quando nenhuma linha dela diz que a unidade emite recibo/nota. Falso quando alguma linha diz que emite e nenhuma proíbe.
 * Textos: roteiro (`systemPrompt`), Fontes (`source*`) e, quando quem chama as passa, as regras ensinadas (`unit_lessons`, `regrasEnsinadas`). Caxias e
 * Petrópolis (que têm as regras como única fonte de «emitimos nota fiscal») seguem de fora: a chave nunca liga nelas.
 */
export function unidadeNaoOfereceReciboOuNota(
  unit: { [K in 'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel']?: string | null },
  /** As regras ENSINADAS pela unidade (`unit_lessons`, source `unidade`): valem como a ficha — tanto para «emitimos nota fiscal» quanto para «não prometa recibo». */
  regrasEnsinadas: ReadonlyArray<string> = [],
): boolean {
  const textos = [unit.systemPrompt, unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel, ...regrasEnsinadas].filter((t): t is string => !!t);
  if (textos.length === 0) return false; // sem ficha nenhuma não há o que comparar
  if (textos.some(proibeDocumento)) return true;
  return !textos.some((t) => frasesDaFicha(t).some(emiteDocumento));
}

const frasesDaFicha = (t: string): string[] => t.split(/(?<=[.!?])\s+|\n+/).map((f) => f.trim()).filter(Boolean);
/** «Nunca envie recibo do sinal», «mande o recibo do Pix depois»: recibo de PAGAMENTO é da clínica, não diz nada sobre nota fiscal/parecer/reembolso do plano. */
export const soDoPagamento = (f: string): boolean => DO_PAGAMENTO.test(f) && !/nota\s+fiscal|parecer|reembols|ressarc|(?<![\p{L}\p{N}])plano|conv[êe]nio/iu.test(f);
const proibeDocumento = (texto: string): boolean => frasesDaFicha(texto).some((f) => (PROIBE.test(f) || NAO_EMITE.test(f)) && !soDoPagamento(f));
const emiteDocumento = (f: string): boolean => EMITE_NA_FICHA.test(f) && !soDoPagamento(f);

type Ficha = { [K in 'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel']?: string | null };

/**
 * A frase da ficha/roteiro que DIZ que a unidade emite recibo/nota/parecer (com a frase seguinte, se ela fala de garantia/reembolso: «Nunca garanta que o plano vai
 * reembolsar»), copiada palavra por palavra; `null` se a ficha não diz, ou se alguma linha PROÍBE. Diferente de «não oferece»: ficha sem nada não é «emite».
 */
export function fraseDaFichaQueEmite(unit: Ficha): string | null {
  const textos = [unit.systemPrompt, unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel].filter((t): t is string => !!t);
  if (textos.some(proibeDocumento)) return null;
  for (const t of textos) {
    const frases = frasesDaFicha(t);
    const i = frases.findIndex(emiteDocumento);
    if (i < 0) continue;
    const seguinte = frases[i + 1] && /garant|reembols/i.test(frases[i + 1]!) ? ` ${frases[i + 1]}` : '';
    return `${frases[i]}${seguinte}`.slice(0, 500);
  }
  return null;
}

/**
 * A frase de uma regra ENSINADA pela unidade (`unit_lessons`, source `unidade`) que diz que ela emite recibo/nota/parecer, copiada palavra por palavra (com a frase seguinte,
 * se ela fala de garantia/reembolso); `null` se nenhuma regra diz. Diferente de `fraseDaFichaQueEmite`: aqui NÃO há veto da ficha — a regra ensinada é a palavra mais recente da
 * unidade (usada só atrás da chave `convenio-nota-parecer`; ver convenio-nota-parecer.ts).
 */
export function fraseDeRegraQueEmite(regras: ReadonlyArray<string>): string | null {
  for (const original of regras) {
    // «notas fiscais» (plural) não casa com `DOCUMENTOS_DA_FICHA` (que lê «nota fiscal»): aqui, e só aqui (atrás da chave), o plural vale TANTO para «emite» quanto para «não emite»
    // (a regra «não emitimos notas fiscais» é veto, não autorização); as frases devolvidas são as originais (a troca não mexe na pontuação, os índices batem).
    const t = original.replace(/\bnotas[ \t]+fiscais\b/gi, 'nota fiscal');
    if (proibeDocumento(t)) continue; // a própria regra que proíbe não serve de prova de que emite
    const frases = frasesDaFicha(original);
    const i = frasesDaFicha(t).findIndex(emiteDocumento);
    if (i < 0) continue;
    const seguinte = frases[i + 1] && /garant|reembols/i.test(frases[i + 1]!) ? ` ${frases[i + 1]}` : '';
    return `${frases[i]}${seguinte}`.slice(0, 500);
  }
  return null;
}

/** A ficha/roteiro DIZ que a unidade emite recibo/nota/parecer (e nenhuma linha proíbe)? */
export const fichaDizQueEmite = (unit: Ficha): boolean => fraseDaFichaQueEmite(unit) !== null;

// ── o que é promessa ──────────────────────────────────────────────────────────────────────────────────────────────────

/** «parecer» também é verbo («pode parecer caro»): só conta como documento com artigo/«e» antes ou «fisioterapêutico/técnico/médico» depois. */
const DOC = /\b(?:recibos?|notas?\s+fisca(?:l|is)|(?:(?:o|um|seu|este|esse|e|com|de|do)\s+parecer(?:es)?\b|parecer(?:es)?\s+(?:fisioterap\p{L}*|t[ée]cnic\p{L}*|m[ée]dic\p{L}*|escrit\p{L}*)))/iu;
const REEMBOLSO = /\b(?:reembols\w*|ressarc\w*)/i;
/** Verbo/expressão de quem ENTREGA o documento ou o manda usar: «emite», «com direito a», «pode usar», «com emissão de». */
const ENTREGA =
  /\b(?:emit\w+|emiss[ãa]o|forne[cç]\w+|entreg\w+|gera\w*|damos|dou|dá|direito\s+a|pode\s+(?:usar|apresentar|levar|pedir)|apresentar|usar|envi\w+|mand\w+|passa\w*|receb\w+)(?![\p{L}\p{N}])|\bcom\s+(?:a\s+|uma?\s+)?(?:nota|recibo|parecer)/iu;
/** «pedir/solicitar/conseguir reembolso» como coisa que o paciente PODE fazer. */
const PEDIR_REEMBOLSO = /\b(?:pedir|solicitar|receber|conseguir|tentar|garant\w+|ter)\b[^.!?;]{0,40}\breembols\w*|\breembols\w*[^.!?;]{0,25}\b(?:garantid\w*|dispon[ií]vel|poss[ií]vel)\b/i;
/** Negação da ORAÇÃO: «não emitimos», «nunca garanta». «Sem problema» não nega nada. */
const NEGACAO = /\b(?:n[ãa]o|nunca|nem|jamais)\b/i;
/** Encaminha à equipe, não promete: «a equipe confirma se há recibo». */
const CONFIRMA_COM_A_EQUIPE = /\b(?:equipe|recep[çc][ãa]o)\b[^.!?]{0,60}\b(?:confirm\w+|verific\w+|explic\w+|inform\w+)|\bconfirm\w+[^.!?]{0,40}\b(?:equipe|recep[çc][ãa]o)\b/i;

/**
 * «plano» e «seguro» SOLTOS não são convênio: «o plano de tratamento cobre 10 sessões», «plano mensal», «plano de pagamento», «fique seguro». Plano só conta se o que vem
 * depois não o tira da saúde («de tratamento/pagamento/…», «mensal/anual/…», número); seguro só como «seguro saúde», «Porto Seguro» ou com artigo/possessivo («o seu seguro»).
 */
const PLANO_DE_SAUDE_OU_SIMILAR = String.raw`plano(?!\s+(?:(?:de|do|da|dos|das)\s+(?!sa[úu]de)|(?:mensal|anual|semestral|trimestral|parcelad\p{L}*|pr[ée]-?pago|promocional|b[áa]sico|completo|premium|pacote)(?![\p{L}\p{N}])|\d))`;
const SEGURO_DE_SAUDE = String.raw`(?:seguro[- ]sa[úu]de|porto\s+seguro|(?:o|seu|sua|do|um)\s+seguro(?![\p{L}\p{N}]))`;
const OPERADORAS = String.raw`unimed|hapvida|bradesco|amil|sulam[ée]rica`;
const PLANO = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${PLANO_DE_SAUDE_OU_SIMILAR}|conv[êe]nio|${SEGURO_DE_SAUDE}|operadora|${OPERADORAS}|reembols\p{L}*|ressarc\p{L}*)(?![\p{L}\p{N}])`, 'iu');
/** Plano de saúde com mais certeza: «seu plano», «plano de saúde», convênio, operadora, seguro saúde. «plano» sozinho só vale com o paciente falando de convênio no turno. */
const PLANO_FORTE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?:seu|sua|teu|o\s+seu|do\s+seu|ao\s+seu|pelo\s+seu)\s+${PLANO_DE_SAUDE_OU_SIMILAR}|plano\s+de\s+sa[úu]de|conv[êe]nio|${SEGURO_DE_SAUDE}|operadora|${OPERADORAS})(?![\p{L}\p{N}])`, 'iu');
/** Recibo/reembolso do sinal, do Pix, do cancelamento: assunto da clínica, não promessa do plano. */
const DO_PAGAMENTO = /\b(?:sinal|pix|antecipad\w*|estorn\w*|cancelamento|desist\w*|pagamento|pagar|pagou|pago|pague|quita\w*)(?![\p{L}\p{N}])/iu;
/** Fronteira da oração para a negação: pontuação, «mas», «porém». «Não se preocupe», «não precisa» não negam nada. */
const FRONTEIRA = /[,;.!?:—–]|\b(?:mas|por[eé]m)\b/gi;
const NAO_NEGA = /\bn[ãa]o\s+(?:se\s+(?:preocupe|esque[cç]a)|precisa|tem\s+problema|h[áa]\s+problema)\b/gi;

/** A ocorrência em `indice` está NEGADA na própria oração («não emitimos recibo», «nunca garanta reembolso»)? */
function negada(t: string, indice: number): boolean {
  let antes = t.slice(Math.max(0, indice - 60), indice).replace(NAO_NEGA, ' ');
  let corte = 0;
  for (const m of antes.matchAll(FRONTEIRA)) corte = m.index! + m[0].length;
  antes = antes.slice(corte);
  return NEGACAO.test(antes);
}

/** O trecho PROMETE recibo/nota/parecer/reembolso? (Negado e «a equipe confirma» não contam; basta UMA ocorrência sem negação.) */
export function temPromessaDeReembolso(trecho: string): boolean {
  const t = trecho;
  const promete = (DOC.test(t) && (ENTREGA.test(t) || REEMBOLSO.test(t))) || PEDIR_REEMBOLSO.test(t);
  if (!promete) return false;
  if (CONFIRMA_COM_A_EQUIPE.test(t)) return false;
  const ocorrencias: number[] = [];
  for (const re of [DOC, PEDIR_REEMBOLSO, REEMBOLSO]) {
    for (const m of t.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))) ocorrencias.push(m.index!);
  }
  return ocorrencias.length === 0 || ocorrencias.some((i) => !negada(t, i));
}

/**
 * A frase é promessa NO CONTEXTO? O texto precisa falar de plano/convênio/reembolso, ou o paciente estar falando de convênio neste turno
 * (aí «com nota fiscal e parecer» sozinho já é a promessa). Recibo do Pix, do sinal ou de cancelamento é da clínica e fica.
 */
function ehPromessaNoContexto(frase: string, contextoDeConvenio: boolean): boolean {
  if (!temPromessaDeReembolso(frase)) return false;
  // «o recibo do pagamento», «recibo do Pix», «do sinal»: assunto da clínica — a menos que a frase também fale de plano/reembolso
  // (o «reembolso do sinal» é da clínica; «recibo pra pedir reembolso» não é)
  if (DO_PAGAMENTO.test(frase) && !PLANO_FORTE.test(frase) && !/\b(?:pedir|solicitar|pra|para)\b[^.!?]{0,30}reembols/i.test(frase)) return false;
  return contextoDeConvenio || PLANO.test(frase);
}

// ── garantia de reembolso ─────────────────────────────────────────────────────────────────────────────────────────────

const QUEM_PAGA_FONTE = String.raw`(?:${PLANO_DE_SAUDE_OU_SIMILAR}|conv[êe]nio|operadora|${OPERADORAS}|${SEGURO_DE_SAUDE})`;
/**
 * «quem TEM convênio vai pagar só R$ 200», «para quem possui plano»: o convênio é atributo do PACIENTE, não o sujeito que paga — é o preço que a unidade cobra de
 * quem tem plano (a resposta que a regra de convênio quer), não uma garantia de reembolso. O plano só é «quem paga» quando não vem depois de «tem/possui/usa…».
 */
const QUEM_PAGA = String.raw`(?<!\b(?:quem|tem|tenho|tiver|tiverem|possui|possuem|possuir|usa|usam|usar)\s+(?:(?:um|uma|o|a|seu|sua|algum|alguma)\s+){0,2})${QUEM_PAGA_FONTE}`;
/**
 * O plano VAI reembolsar: afirmação que a clínica não pode fazer (quem decide é o plano), valha a unidade emitir ou não nota fiscal. Cobre «o plano vai reembolsar
 * você», «seu plano reembolsa/cobre», «reembolso garantido», «você consegue/recebe o reembolso», «garantimos o reembolso». Com ressalva («pode», «depende», «se o plano»,
 * «caso»…) ou negada («não garanto reembolso») não é garantia.
 */
const GARANTIAS: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\p{L}\p{N}])${QUEM_PAGA}(?![\p{L}\p{N}])[^.!?;,]{0,40}?\b(?:vai|ir[áa]|v[ãa]o)\s+(?:te\s+|lhe\s+|voc[êe]\s+)?(?:reembols\w+|ressarc\w+|cobr\w+|devolv\w+|pag\w+)`, 'iu'),
  new RegExp(String.raw`(?<![\p{L}\p{N}])${QUEM_PAGA}(?![\p{L}\p{N}])[^.!?;,]{0,25}?\b(?:reembolsa|ressarce|devolve)\b`, 'iu'),
  // «cobre» só com o plano de sujeito, colado nele: «seu plano cobre», «o plano de saúde também cobre» — não «com a carteirinha do seu plano a consulta cobre R$ 200»
  new RegExp(String.raw`(?<![\p{L}\p{N}])${QUEM_PAGA}(?:\s+de\s+sa[úu]de)?\s+(?:tamb[ée]m\s+|j[áa]\s+|normalmente\s+)?cobre\b`, 'iu'),
  /\breembols\w*[^.!?;]{0,20}\b(?:garantid\w*|certo|assegurad\w*)\b|\b(?:garantid\w*|certeza\s+(?:de|do)|assegurad\w*)[^.!?;]{0,20}\breembols\w*/i,
  /\b(?:vai|consegue|ter[áa]|recebe(?:r[áa])?)\s+(?:de\s+volta\s+)?(?:o\s+)?reembols\w*|\b(?:vai|consegue|ter[áa]|recebe(?:r[áa])?)\s+o\s+valor\s+de\s+volta/i,
  /\bgarant(?:e|imos|o|ia|iremos)\b[^.!?;]{0,30}\breembols\w*/i,
];
const RESSALVA_DA_GARANTIA = /\b(?:pode(?!\s+(?:ficar|ficando|confiar|contar|relaxar|ter\s+(?:certeza|tranquilidade)|se\s+(?:tranquilizar|acalmar))(?![\p{L}\p{N}]))|podem|poder[áa]|talvez|depende\w*|dependendo|caso|se\s+(?:o|a|ele|ela|seu|sua)|verifi\w+|confirm\w+|consult(?:e|ar|em)|pergunt\w+)\b/iu;

/** A oração GARANTE o reembolso? (Negada — «não garanto reembolso» — ou com ressalva, não.) */
export function temGarantiaDeReembolso(oracao: string): boolean {
  if (CONFIRMA_COM_A_EQUIPE.test(oracao)) return false;
  for (const re of GARANTIAS) {
    const m = re.exec(oracao);
    if (!m) continue;
    if (negada(oracao, m.index) || NEGACAO.test(m[0])) continue; // «seu plano NÃO cobre», «o plano não vai reembolsar»: a negação está dentro do trecho casado
    if (RESSALVA_DA_GARANTIA.test(oracao)) continue;
    return true;
  }
  return false;
}

/**
 * A frase GARANTE o reembolso DO PLANO? Precisa falar de plano/convênio/operadora (ou o paciente estar falando de convênio neste turno). Reembolso do SINAL,
 * do Pix ou de cancelamento («você recebe o reembolso integral do sinal») é política da clínica e fica.
 */
function ehGarantiaNoContexto(frase: string, contextoDeConvenio: boolean): boolean {
  if (!temGarantiaDeReembolso(frase)) return false;
  const falaDePlano = PLANO_FORTE.test(frase);
  if (DO_PAGAMENTO.test(frase) && !falaDePlano) return false;
  return falaDePlano || contextoDeConvenio;
}

// ── cortar ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DOCS = String.raw`(?:(?:a|uma?)\s+)?(?:nota\s+fiscal|recibo|parecer(?:\s+fisioterap\p{L}+)?)`;
/** «com direito a nota fiscal e parecer fisioterapêutico», «com emissão de recibo»: o trecho sai e o resto da oração (o valor) fica. */
const TRECHO_DE_DOCUMENTO = new RegExp(
  String.raw`[ \t]*,?[ \t]*\b(?:(?:com|e)\s+(?:direito\s+a|emiss[ãa]o\s+de|entrega\s+de|envio\s+de)|com)\s+${DOCS}(?:\s*(?:,|e|\/)\s*${DOCS})*`,
  'giu',
);
/** «pra você pedir reembolso ao seu plano», «que você pode usar pra pedir reembolso junto à Unimed»: a cauda que promete, sem levar o valor junto. */
const TRECHO_DE_PEDIR_REEMBOLSO =
  /[ \t]*,?[ \t]*(?:que\s+(?:voc[êe]\s+)?pode\s+(?:usar|apresentar|levar)\s+)?(?:pra|para)\s+(?:voc[êe]\s+)?(?:poder\s+)?(?:pedir|solicitar|receber|tentar(?:\s+(?:pedir|solicitar|receber))?)\s+(?:o\s+)?reembols\w*(?:\s+(?:ao|do|da|[àa]|na|no|junto\s+(?:ao|[àa]|a))\s+(?:seu\s+|sua\s+)?(?:plano(?:\s+de\s+sa[úu]de)?|conv[êe]nio|unimed|operadora|seguro))?/giu;
/** «documentos que você pode apresentar ao plano»: o que sobra da frase das Fontes depois de tirar a nota fiscal e o parecer. */
const TRECHO_DE_DOCUMENTOS_AO_PLANO = /[ \t]*,?[ \t]*(?:documentos?\s+)?que\s+(?:voc[êe]\s+)?pode\s+(?:apresentar|usar|levar)\s+(?:ao|no|pro|pra|para\s+o|para|junto\s+(?:ao|[àa]))\s+(?:seu\s+)?(?:plano|conv[êe]nio)/giu;
/** «e você ainda recebe nota fiscal e parecer», «e ganha recibo»: a promessa emendada com «e» no meio da oração do valor. */
const TRECHO_DE_RECEBER_DOCUMENTO = new RegExp(
  String.raw`[ \t]*,?[ \t]*\be\s+(?:voc[êe]\s+)?(?:ainda\s+)?(?:recebe|ganha|leva|recebem)\s+${DOCS}(?:\s*(?:,|e|\/)\s*${DOCS})*`,
  'giu',
);
/** «conforme as regras do seu plano» pendurado no fim, depois que o trecho saiu. */
const RESSALVA_PENDURADA = /[ \t]*,?[ \t]*(?:conforme|de\s+acordo\s+com|segundo)\s+(?:as\s+)?(?:regras|condi[çc][õo]es|contrato)\b[^.!?]*$/i;
const FIM_DA_FRASE = /([.!?…]*[\s\p{Extended_Pictographic}️]*)$/u;
const SEPARADOR_DE_ORACAO = /(,\s+|;\s+|\s[–—-]\s|\s(?:mas|por[eé]m)\s)/;
/** Sobra de uma oração tirada: «conforme as regras do seu plano» sozinha não diz nada. */
const RESSALVA_SOLTA = /^(?:e\s+|mas\s+)?(?:conforme|de\s+acordo\s+com|segundo)\s+(?:as\s+)?(?:regras|condi[çc][õo]es|contrato)\b[^.!?]*$/i;
/** Cauda que não se sustenta sozinha depois que a oração anterior saiu: «caso ele ofereça essa opção», «com a Unimed», «para o plano», «que ajudam…». */
const CAUDA_SOLTA = /^(?:e\s+|mas\s+)?(?:que|o\s+que|pra|para|caso|se|quando|com\s+(?:a|o|as|os|seu|sua|um|uma)\b|conforme|de\s+acordo|segundo|dependendo|junto|ao|à|no|na)(?![\p{L}\p{N}])/iu;
const CONECTIVOS_DO_FIM = /(?:\s+(?:e|mas|com|que|pra|para|a\s+gente|n[óo]s|voc[êe]|ainda|tamb[ée]m|j[áa]|ent[ãa]o|o|a|um|uma|emite|emitimos|fornece\w*|entrega\w*|recebe\w*|ganha|d[aá]|damos|envi\w+|inclui\w*|faz|fazemos|ter[áa]|vai|consegue))+\s*$/i;

const palavras = (t: string): number => t.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;
/**
 * A oração é o pedido que a Sofia faz AO PACIENTE («me conta onde dói»): é a continuação da conversa, não a cauda da promessa. Só o imperativo explícito vale aqui: «como o plano costuma
 * pagar» e «quando você precisar» NÃO são pedido (são cauda) — a pergunta de verdade é reconhecida pelo «?» no fim da frase (ver `ePedidoAoPaciente`).
 */
const PEDIDO_AO_PACIENTE =
  /^(?:e\s+|ent[ãa]o\s+|agora\s+)?(?:me\s+(?:conta|diz|diga|fala|fale|responde|passa|manda|informa)|conta(?:\s+pra\s+mim)?|pode\s+me\s+(?:contar|dizer|falar))(?![\p{L}\p{N}])/iu;
const temValor = (t: string): boolean => /R\$\s?\d/.test(t);

/** Tira de UMA oração só os trechos que prometem («com direito a nota fiscal e parecer», «pra você pedir reembolso ao plano»). */
const semOsTrechos = (oracao: string): string =>
  oracao
    .replace(TRECHO_DE_DOCUMENTO, '')
    .replace(TRECHO_DE_RECEBER_DOCUMENTO, '')
    .replace(TRECHO_DE_DOCUMENTOS_AO_PLANO, '')
    .replace(TRECHO_DE_PEDIR_REEMBOLSO, '')
    .replace(RESSALVA_PENDURADA, '');

interface Corte {
  /** A oração (ou o trecho) promete/garante? */
  promete: (oracao: string) => boolean;
  /** Onde a promessa COMEÇA dentro da oração (para guardar só o que vem antes dela), ou -1. */
  inicio: (oracao: string) => number;
  /** Depois de tirar os trechos, ainda sobra promessa? */
  sobraPromessa: (sobra: string) => boolean;
}

/**
 * A oração prometia. Dá para ficar com a parte boa? 1) tirando só o trecho que promete; 2) guardando o que vem ANTES da promessa («…sai por R$ 200 e a gente
 * emite recibo…» → «…sai por R$ 200»). Só vale se sobra uma frase com sentido (≥ 3 palavras, sem cauda solta). O R$ da oração nunca se perde: se ela tinha
 * valor, a sobra tem de tê-lo; senão a oração inteira sai.
 */
function salvarOracao(oracao: string, c: Corte): string | null {
  const bom = (t: string): boolean => {
    const limpo = t.replace(/[,;:\s–—-]+$/u, '');
    if (palavras(limpo) < (temValor(limpo) ? 2 : 3) || c.sobraPromessa(limpo) || RESSALVA_SOLTA.test(limpo.trim()) || (CAUDA_SOLTA.test(limpo.trim()) && !temValor(limpo))) return false;
    return temValor(limpo);
  };
  // uma oração que promete e NÃO traz valor não tem nada a salvar: sai inteira (o pedaço que sobraria é um toco)
  if (!temValor(oracao)) return null;
  const semTrechos = semOsTrechos(oracao).replace(/[,;:\s–—-]+$/u, '');
  if (semTrechos !== oracao.replace(/[,;:\s–—-]+$/u, '') && bom(semTrechos)) return semTrechos;
  const i = c.inicio(oracao);
  if (i > 0) {
    // o que vem antes da promessa, até a 1ª conjunção DEPOIS do último valor («…sai por R$ 200 | e a clínica emite…» fica «…sai por R$ 200»)
    let antes = oracao.slice(0, i);
    const ultimoValor = [...antes.matchAll(/R\$\s?\d[\d.,]*/g)].pop();
    const base = ultimoValor ? ultimoValor.index! + ultimoValor[0].length : 0;
    // a ÚLTIMA conjunção que abre a oração da promessa («…R$ 350 para quem tem convênio | e a gente emite recibo»): «para», «com» e «pra» ficam de fora, porque abrem
    // o complemento do valor («para quem tem convênio»), que é parte do que o paciente precisa ler; os que sobrarem pendurados no fim saem em CONECTIVOS_DO_FIM
    const conj = [...antes.slice(base).matchAll(/\s+(?:e|mas|que|por[eé]m)(?=\s|$)/gi)].pop();
    if (conj) antes = antes.slice(0, base + conj.index!);
    antes = antes.replace(CONECTIVOS_DO_FIM, '').replace(/[,;:\s–—-]+$/u, '');
    if (bom(antes)) return antes;
  }
  return null;
}

/** Corta a promessa DESTA frase, oração por oração. `null` = a frase inteira sai. */
function cortarDaFrase(frase: string, c: Corte): string | null {
  const fim = FIM_DA_FRASE.exec(frase)?.[1] ?? '';
  let corpo = frase.replace(FIM_DA_FRASE, '');
  // 1. parênteses que prometem: «(com nota fiscal e parecer, caso queira pedir reembolso ao plano)»
  const corpoAntes = corpo;
  corpo = corpo.replace(/[ \t]*\([^)]*\)/g, (par) => (c.promete(par) ? '' : par));
  // 2. cada oração é julgada INTEIRA, como o paciente a leria
  const partes = corpo.split(SEPARADOR_DE_ORACAO); // [oração, sep, oração, …]
  const oracoes: Array<{ sep: string; texto: string }> = [];
  for (let i = 0; i < partes.length; i += 2) oracoes.push({ sep: i === 0 ? '' : partes[i - 1]!, texto: partes[i]! });
  let mexeu = false;
  let ficam: Array<{ sep: string; texto: string }> = [];
  let saiuAnterior = false;
  let modificouAnterior = false;
  for (const o of oracoes) {
    // «…recebe nota fiscal e parecer, que ajudam no reembolso», «…caso ele ofereça essa opção»: a cauda da oração que saiu vai junto
    // …ou a continuação curta sem valor («…vai te reembolsar os R$ 350 depois, é só mandar a nota»): sem a oração anterior ela é um toco
    // …mas a pergunta/pedido ao paciente («me conta onde dói?») NUNCA é cauda: é o que mantém a conversa andando
    const ePedidoAoPaciente = PEDIDO_AO_PACIENTE.test(o.texto.trim()) || (o === oracoes[oracoes.length - 1] && fim.includes('?'));
    const caudaDaQueSaiu: boolean =
      (saiuAnterior && !temValor(o.texto) && !ePedidoAoPaciente && (CAUDA_SOLTA.test(o.texto.trim()) || palavras(o.texto) < 7)) ||
      // a oração anterior ficou só com o valor, mas esta cauda («que você pode usar pro seu plano») ainda pendura o documento que saiu
      (modificouAnterior && /^(?:que|quando|caso|se|pra|para)\s/i.test(o.texto.trim()) && PLANO.test(o.texto));
    if (!caudaDaQueSaiu && !c.promete(o.texto)) {
      ficam.push(o);
      saiuAnterior = false;
      modificouAnterior = false;
      continue;
    }
    mexeu = true;
    const sobra: string | null = caudaDaQueSaiu ? null : salvarOracao(o.texto, c);
    saiuAnterior = !sobra;
    modificouAnterior = true;
    if (sobra) ficam.push({ sep: o.sep, texto: sobra });
  }
  // nenhuma oração (nem parêntese) prometia sozinha: a frase sai como veio, sem rastro falso
  if (!mexeu && corpo === corpoAntes) return frase;
  if (mexeu) ficam = ficam.filter((o) => !RESSALVA_SOLTA.test(o.texto.trim()));
  let resto = ficam.map((o, i) => (i === 0 ? '' : o.sep) + o.texto).join('');
  resto = resto.replace(/^\s*(?:e|mas|ou|porém|por[eé]m)\s+/i, '').replace(/[,;:\s–—-]+$/u, '');
  // sobrou só uma cauda («Caso ele ofereça essa opção.», «Com a Unimed.») ou nada com sentido
  const toco = ficam.length === 0 || palavras(resto) < (temValor(resto) ? 2 : 3) || (mexeu && CAUDA_SOLTA.test(resto.trim()) && !temValor(resto));
  // Nunca escreve preço: o R$ que estava na oração que saiu é, muitas vezes, o do REEMBOLSO («…vai te reembolsar até R$ 150»); virar «O valor é R$ 150» seria o
  // código inventando o preço da consulta. O que a oração dizia e não se sustenta sem a promessa sai inteiro.
  if (toco) return null;
  resto = resto.replace(/^(\P{L}*)(\p{Ll})/u, (_, pre: string, c2: string) => pre + c2.toUpperCase());
  return `${resto}${fim}`.trimEnd() || null;
}

const PROMESSA_DE_DOCUMENTO: Corte = {
  promete: temPromessaDeReembolso,
  inicio: (o) => {
    const idx = [DOC, PEDIR_REEMBOLSO, REEMBOLSO].map((re) => re.exec(o)?.index ?? -1).filter((n) => n >= 0);
    return idx.length ? Math.min(...idx) : -1;
  },
  sobraPromessa: (t) => DOC.test(t) || REEMBOLSO.test(t) || temPromessaDeReembolso(t),
};

const PROMESSA_DE_GARANTIA: Corte = {
  promete: temGarantiaDeReembolso,
  inicio: (o) => {
    const idx = GARANTIAS.map((re) => re.exec(o)?.index ?? -1).filter((n) => n >= 0);
    return idx.length ? Math.min(...idx) : -1;
  },
  sobraPromessa: temGarantiaDeReembolso,
};

function cortarDoTexto(texto: string, c: Corte, ehPromessaNaFrase: (frase: string) => boolean): SemPromessaDeReembolso {
  if (!texto || !texto.trim()) return { texto, removidas: [] };
  const removidas: string[] = [];
  const ficam: Pedaco[] = [];
  for (const p of frasesSemAbreviacao(texto)) {
    if (/^\s*\[\[/.test(p.frase) || !ehPromessaNaFrase(p.frase)) {
      ficam.push(p);
      continue;
    }
    const sobra = cortarDaFrase(p.frase, c);
    if (sobra === p.frase) {
      ficam.push(p);
      continue;
    }
    removidas.push(p.frase.trim());
    if (sobra) ficam.push({ ...p, frase: sobra });
  }
  if (removidas.length === 0) return { texto, removidas };
  const final = juntarFrases(ficam);
  return { texto: final.trim() ? final : FRASE_DA_EQUIPE_CONFIRMA, removidas };
}

/** Tira a promessa de recibo/nota/parecer/reembolso da resposta. Só deve ser chamada para unidade que NÃO oferece. Sem nada a cortar, devolve o mesmo texto. */
export function semPromessaDeReembolso(texto: string, opcoes: { contextoDeConvenio?: boolean } = {}): SemPromessaDeReembolso {
  const contexto = opcoes.contextoDeConvenio === true;
  return cortarDoTexto(texto, PROMESSA_DE_DOCUMENTO, (f) => ehPromessaNoContexto(f, contexto));
}

/**
 * Tira a GARANTIA de reembolso («o plano vai reembolsar você depois», «seu plano cobre», «reembolso garantido»). Vale em TODA unidade, inclusive as que emitem nota
 * fiscal: a clínica entrega o documento e o paciente pede; quem reembolsa é o plano, e isso nenhuma unidade pode garantir. O resto da frase (o R$) fica.
 */
export function semGarantiaDeReembolso(texto: string, opcoes: { contextoDeConvenio?: boolean } = {}): SemPromessaDeReembolso {
  const contexto = opcoes.contextoDeConvenio === true;
  return cortarDoTexto(texto, PROMESSA_DE_GARANTIA, (f) => ehGarantiaNoContexto(f, contexto));
}

/** O que a trava lê das lições da unidade: só as ENSINADAS pela própria unidade (source `unidade`), ativas. Reflexão automática não vale como «a unidade diz». */
export function regrasEnsinadasDaUnidade(lessons: ReadonlyArray<{ content: string; source: string; enabled: boolean }>): string[] {
  return lessons.filter((l) => l.enabled && l.source === 'unidade').map((l) => l.content.trim()).filter(Boolean);
}

/**
 * As regras ensinadas que a trava deve ler nesta unidade: [] quando a chave está desligada nela (nenhuma ida ao banco, nada muda) ou quando a leitura falha
 * (o erro vai para o log: a trava segue só com a ficha, como antes). Quem chama `aplicarGuardrail` com a chave ligada passa o resultado em `regrasEnsinadas`.
 */
export async function regrasEnsinadasParaATrava(unit: { id: string; slug: string }): Promise<string[]> {
  if (!travaDeReembolsoLigada(unit.slug)) return [];
  try {
    return regrasEnsinadasDaUnidade(await listEnabledLessons(unit.id));
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, 'trava de reembolso: não consegui ler as regras ensinadas da unidade — segue só com a ficha');
    return [];
  }
}

export const ID_SEM_PROMESSA_REEMBOLSO = 'sem-promessa-reembolso';

/** A trava está ligada nesta unidade? (Chave `SEM_PROMESSA_REEMBOLSO_SLUGS` ou a tela; Caxias e Petrópolis nunca.) */
export function travaDeReembolsoLigada(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return false;
  return estadoDaAutomacao(slug, ID_SEM_PROMESSA_REEMBOLSO, env.SEM_PROMESSA_REEMBOLSO_SLUGS) === 'ligado';
}
