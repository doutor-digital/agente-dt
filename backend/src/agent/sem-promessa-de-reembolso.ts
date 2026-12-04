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
 *
 * Quem chama (guardrail.ts) só aciona quando `unidadeNaoOfereceReciboOuNota(unit)`. A função é pura e, sem nada a cortar, devolve o MESMO texto.
 */
import { juntarFrases, type Pedaco } from './horario-oferecido.js';
import { frasesSemAbreviacao } from './sem-pronto-socorro.js';

export interface SemPromessaDeReembolso {
  texto: string;
  /** O que saiu, para o rastro (nunca para o paciente). */
  removidas: string[];
}

/** O que a Sofia diz quando a resposta INTEIRA era a promessa: encaminha à equipe em vez de prometer. */
export const FRASE_DA_EQUIPE_CONFIRMA = 'Sobre recibo ou reembolso do plano, a nossa equipe confirma com você.';

// ── a unidade oferece? ────────────────────────────────────────────────────────────────────────────────────────────────

/** Proibição explícita na ficha/roteiro da unidade: «Não prometa recibo, nota fiscal nem parecer para reembolso do plano». Vale mais que qualquer outra linha. */
const PROIBE = /\bn[ãa]o\s+(?:prometa|promete|prometer|garanta|ofere[cç]a|fale\s+de|diga\s+que\s+(?:emite|fornece|d[aá]))\b[^.\n]{0,80}\b(?:recibo|nota\s+fiscal|parecer|reembols\w*)/i;
const NAO_EMITE = /\bn[ãa]o\s+(?:emite|emitimos|fornece|fornecemos|entrega|entregamos|d[aá]|damos)\b[^.\n]{0,40}\b(?:recibo|nota\s+fiscal|parecer)/i;
/** A unidade diz que EMITE: «A clínica emite recibo», «FORNECE RECIBO … e emite NOTA FISCAL», «emissão de nota fiscal». */
const EMITE_NA_FICHA = /\b(?:emit\w+|forne[cç]\w+|entreg\w+|emiss[ãa]o\s+de|gera\w*)\s+(?:o\s+|um\s+|uma\s+|de\s+|a\s+)?(?:recibo|nota\s+fiscal|parecer)/i;

/**
 * A ficha/roteiro da unidade NÃO autoriza a promessa? Verdadeiro quando a ficha PROÍBE com todas as letras (Taubaté) — vence até uma linha das Fontes que
 * diga o contrário — ou quando nenhuma linha dela diz que a unidade emite recibo/nota. Falso quando alguma linha diz que emite e nenhuma proíbe.
 * Textos: roteiro (`systemPrompt`) e Fontes (`source*`); as regras ensinadas (`unit_lessons`) não chegam aqui, por isso Caxias e Petrópolis
 * (que as têm como única fonte de «emitimos nota fiscal») ficam de fora no guardrail.
 */
export function unidadeNaoOfereceReciboOuNota(unit: { [K in 'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel']?: string | null }): boolean {
  const textos = [unit.systemPrompt, unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel].filter((t): t is string => !!t);
  if (textos.length === 0) return false; // sem ficha nenhuma não há o que comparar
  if (textos.some((t) => PROIBE.test(t) || NAO_EMITE.test(t))) return true;
  return !textos.some((t) => EMITE_NA_FICHA.test(t));
}

// ── o que é promessa ──────────────────────────────────────────────────────────────────────────────────────────────────

/** «parecer» também é verbo («pode parecer caro»): só conta como documento com artigo/«e» antes ou «fisioterapêutico/técnico/médico» depois. */
const DOC = /\b(?:recibos?|notas?\s+fisca(?:l|is)|(?:(?:o|um|seu|este|esse|e|com|de|do)\s+parecer(?:es)?\b|parecer(?:es)?\s+(?:fisioterap\p{L}*|t[ée]cnic\p{L}*|m[ée]dic\p{L}*|escrit\p{L}*)))/iu;
const REEMBOLSO = /\b(?:reembols\w*|ressarc\w*)/i;
/** Verbo/expressão de quem ENTREGA o documento ou o manda usar: «emite», «com direito a», «pode usar», «com emissão de». */
const ENTREGA =
  /\b(?:emit\w+|emiss[ãa]o|forne[cç]\w+|entreg\w+|gera\w*|damos|dou|dá|direito\s+a|pode\s+(?:usar|apresentar|levar|pedir)|apresentar|usar|envi\w+|mand\w+|passa\w*|receb\w+)\b|\bcom\s+(?:a\s+|uma?\s+)?(?:nota|recibo|parecer)/i;
/** «pedir/solicitar/conseguir reembolso» como coisa que o paciente PODE fazer. */
const PEDIR_REEMBOLSO = /\b(?:pedir|solicitar|receber|conseguir|tentar|garant\w+|ter)\b[^.!?;]{0,40}\breembols\w*|\breembols\w*[^.!?;]{0,25}\b(?:garantid\w*|dispon[ií]vel|poss[ií]vel)\b/i;
/** Negação da ORAÇÃO: «não emitimos», «nunca garanta». «Sem problema» não nega nada. */
const NEGACAO = /\b(?:n[ãa]o|nunca|nem|jamais)\b/i;
/** Encaminha à equipe, não promete: «a equipe confirma se há recibo». */
const CONFIRMA_COM_A_EQUIPE = /\b(?:equipe|recep[çc][ãa]o)\b[^.!?]{0,60}\b(?:confirm\w+|verific\w+|explic\w+|inform\w+)|\bconfirm\w+[^.!?]{0,40}\b(?:equipe|recep[çc][ãa]o)\b/i;

const PLANO = /\b(?:plano|conv[êe]nio|seguro|operadora|unimed|hapvida|bradesco|amil|sulam[ée]rica|reembols\w*|ressarc\w*)\b/i;
/** Recibo/reembolso do sinal, do Pix, do cancelamento: assunto da clínica, não promessa do plano. */
const DO_PAGAMENTO = /\b(?:sinal|pix|antecipad\w*|estorn\w*|cancelamento|desist\w*)\b/i;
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
  if (DO_PAGAMENTO.test(frase) && !/\b(?:plano|conv[êe]nio|seguro|operadora|unimed|hapvida|bradesco|amil|sulam[ée]rica)\b/i.test(frase)) return false;
  return contextoDeConvenio || PLANO.test(frase);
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
const TRECHO_DE_DOCUMENTOS_AO_PLANO = /[ \t]*,?[ \t]*documentos?\s+que\s+(?:voc[êe]\s+)?pode\s+(?:apresentar|usar|levar)\s+(?:ao|no|junto\s+(?:ao|[àa]))\s+(?:seu\s+)?(?:plano|conv[êe]nio)/giu;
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

const palavras = (t: string): number => t.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length;

/** Tira de UMA oração só os trechos que prometem («com direito a nota fiscal e parecer», «pra você pedir reembolso ao plano»). */
const semOsTrechos = (oracao: string): string =>
  oracao
    .replace(TRECHO_DE_DOCUMENTO, '')
    .replace(TRECHO_DE_RECEBER_DOCUMENTO, '')
    .replace(TRECHO_DE_DOCUMENTOS_AO_PLANO, '')
    .replace(TRECHO_DE_PEDIR_REEMBOLSO, '')
    .replace(RESSALVA_PENDURADA, '');

/**
 * A oração prometia. Dá para ficar com ela sem o trecho? Só quando sobra uma frase inteira que NÃO fala mais de recibo/nota/parecer/reembolso, tem o
 * valor em reais (é isso que vale guardar: «a consulta sai por R$ 200») e não é só uma ressalva solta. Senão a oração inteira sai.
 */
function salvarOracao(oracao: string): string | null {
  const sobra = semOsTrechos(oracao).replace(/[,;:\s–—-]+$/u, '');
  if (DOC.test(sobra) || REEMBOLSO.test(sobra) || temPromessaDeReembolso(sobra)) return null;
  if (!/R\$\s?\d/.test(sobra) || palavras(sobra) < 3 || RESSALVA_SOLTA.test(sobra.trim())) return null;
  return sobra;
}

/** Corta a promessa DESTA frase, oração por oração. `null` = a frase inteira sai (sobraria menos de 3 palavras). */
function cortarDaFrase(frase: string): string | null {
  const fim = FIM_DA_FRASE.exec(frase)?.[1] ?? '';
  let corpo = frase.replace(FIM_DA_FRASE, '');
  // 1. parênteses que prometem: «(com nota fiscal e parecer, caso queira pedir reembolso ao plano)»
  corpo = corpo.replace(/[ \t]*\([^)]*\)/g, (par) => (temPromessaDeReembolso(par) ? '' : par));
  // 2. cada oração é julgada INTEIRA, como o paciente a leria (tirar o trecho antes de julgar transformava «recebe nota fiscal e parecer
  //    conforme as regras do plano» numa sobra que já não parecia promessa)
  const partes = corpo.split(SEPARADOR_DE_ORACAO); // [oração, sep, oração, …]
  const oracoes: Array<{ sep: string; texto: string }> = [];
  for (let i = 0; i < partes.length; i += 2) oracoes.push({ sep: i === 0 ? '' : partes[i - 1]!, texto: partes[i]! });
  let mexeu = false;
  let ficam: Array<{ sep: string; texto: string }> = [];
  let saiuAnterior = false;
  for (const o of oracoes) {
    // «…recebe nota fiscal e parecer, que ajudam no reembolso»: a oração-cauda da que saiu (relativa/finalidade) vai junto
    const caudaDaQueSaiu: boolean = saiuAnterior && /^(?:e\s+)?(?:que|o\s+que|pra|para)\b/i.test(o.texto.trim());
    if (!caudaDaQueSaiu && !temPromessaDeReembolso(o.texto)) {
      ficam.push(o);
      saiuAnterior = false;
      continue;
    }
    mexeu = true;
    const sobra: string | null = caudaDaQueSaiu ? null : salvarOracao(o.texto);
    saiuAnterior = !sobra;
    if (sobra) ficam.push({ sep: o.sep, texto: sobra });
  }
  if (mexeu) ficam = ficam.filter((o) => !RESSALVA_SOLTA.test(o.texto.trim()));
  if (ficam.length === 0) return null;
  let resto = ficam.map((o, i) => (i === 0 ? '' : o.sep) + o.texto).join('');
  resto = resto.replace(/^\s*(?:e|mas|ou|porém|por[eé]m)\s+/i, '').replace(/[,;:\s–—-]+$/u, '');
  if (palavras(resto) < 3) return null;
  resto = resto.replace(/^(\P{L}*)(\p{Ll})/u, (_, pre: string, c: string) => pre + c.toUpperCase());
  return `${resto}${fim}`.trimEnd() || null;
}

/** Tira a promessa de recibo/nota/parecer/reembolso da resposta. Só deve ser chamada para unidade que NÃO oferece. Sem nada a cortar, devolve o mesmo texto. */
export function semPromessaDeReembolso(texto: string, opcoes: { contextoDeConvenio?: boolean } = {}): SemPromessaDeReembolso {
  if (!texto || !texto.trim()) return { texto, removidas: [] };
  const contexto = opcoes.contextoDeConvenio === true;
  const removidas: string[] = [];
  const ficam: Pedaco[] = [];
  for (const p of frasesSemAbreviacao(texto)) {
    if (/^\s*\[\[/.test(p.frase) || !ehPromessaNoContexto(p.frase, contexto)) {
      ficam.push(p);
      continue;
    }
    const sobra = cortarDaFrase(p.frase);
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

/** Caxias e Petrópolis: a nota fiscal vem de regra ensinada (`unit_lessons`), que o guardrail não lê. Lista PRÓPRIA — não é a das faltas. */
export const UNIDADES_SEM_TRAVA_DE_REEMBOLSO: readonly string[] = ['doutor-hernia-caxias', 'doutor-hernia-petropolis'];
