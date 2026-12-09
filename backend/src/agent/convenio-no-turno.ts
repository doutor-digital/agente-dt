/**
 * Convênio/plano de saúde no TURNO: a regra da unidade responde nas DUAS partes, não só na primeira.
 *
 * Taubaté, 04/12/2026, sandbox de produção, «Vocês atendem convênio? Eu tenho Unimed»: a unidade tem uma regra ensinada («não atendemos pelo
 * plano, mas para quem tem convênio a consulta sai por R$ 200 — responda direto nas DUAS partes») e a Sofia só a cumpriu em 11 de 20 vezes; nas
 * outras dizia «é particular» e pulava para «onde dói?». Causa: o bloco «ATENDE PELO PLANO?» da rede mandava «NÃO emende o valor… vá para a dor» e,
 * no meio de um prompt de 90 mil caracteres, a linha da unidade perdia para o roteiro da rede (qualificar antes do preço).
 *
 * Aqui, como no `idioma-do-audio.ts`, o CÓDIGO decide quando o turno pede a regra: a fala do paciente fala de convênio/plano E a unidade tem uma
 * regra ensinada (`unit_lessons`, source `unidade`) sobre convênio. Então a regra volta, copiada palavra por palavra, no bloco DINÂMICO do prompt
 * (depois do prefixo cacheável, perto da fala), com a ordem explícita. Nada é inventado: o texto e os números são os da própria unidade. Unidade
 * sem regra de convênio, ou fala que não é de convênio: bloco vazio, prompt idêntico ao de antes.
 */
import type { UnitLesson } from '@prisma/client';
import { travaDaRegraDeSinalDeAlerta, travarProntoSocorroPorLinha } from './sinal-de-alerta.js';

/** O paciente fala de convênio/plano de saúde. «Plano de tratamento» e «plano» solto não contam. */
const FALA_DE_CONVENIO =
  /conv[êe]nio|plano\s+de\s+sa[úu]de|seguro\s+sa[úu]de|carteirinha|\b(?:meu|seu|teu|do|no|pelo|pela|com)\s+plano\b|\b(?:tenho|atende[m]?|aceita[m]?)\s+(?:o\s+|um\s+)?plano\b|unimed|hapvida|bradesco\s+sa[úu]de|\bamil\b|sulam[ée]rica|ipasgo|notre\s?dame|golden\s+cross|porto\s+seguro\s+sa[úu]de|\bcassi\b|geap\b|s[ãa]o\s+francisco\s+sa[úu]de/i;

/** «Plano» que não é de saúde: de tratamento, de pagamento, parcelamento, mensal/anual… */
const PLANO_QUE_NAO_E_CONVENIO = /\bplanos?\s+de\s+\d+|\b(?:valor|pre[çc]o|custo)s?\s+d[oa]s?\s+planos?\b|\bplanos?\s+(?:de\s+)?\d+\s*(?:x|vezes|sess\w+|meses)|\bplanos?\s+(?:de\s+(?:tratamento|a[çc][ãa]o|sess[õo]es|exerc[ií]cios|pagamento|parcelamento|parcelas|assinatura|fidelidade|desconto)|mensal|anual|semestral|trimestral|parcelado|pr[ée]-?pago|pacote)\b|\bparcelament\w+|\b(?:mensal|anual)\b/gi;

export const falaDeConvenio = (texto: string | null | undefined): boolean => !!texto && FALA_DE_CONVENIO.test(texto.replace(PLANO_QUE_NAO_E_CONVENIO, ' '));

/** As regras ENSINADAS pela unidade que tratam de convênio (a unidade mandou; reflexões automáticas e prévias não valem como «regra da unidade»). */
export function regrasDeConvenioDaUnidade(lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>): string[] {
  return lessons
    .filter((l) => l.enabled && l.source === 'unidade' && falaDeConvenio(l.content))
    .map((l) => l.content.trim())
    .filter(Boolean);
}

/** «Se perguntarem de recibo ou reembolso: a consulta sai por R$ 200 e a clínica emite nota fiscal…» → sem a condição, para a frase copiada não mandar esperar a pergunta. */
const CONDICAO_DE_PERGUNTA = /^\s*(?:se|quando|caso)\s+(?:o\s+paciente\s+)?(?:perguntar(?:em)?|pedir(?:em)?|falar(?:em)?|quiser(?:em)?)\b[^:.\n]{0,80}:\s*/i;
export const semCondicaoDePergunta = (frase: string): string => frase.replace(CONDICAO_DE_PERGUNTA, '');

/**
 * Os reconhecedores de documento, UM só lugar: a frase da unidade (`documentosDaFrase`) e a trava de saída (`citaDocumentoNaoAutorizado`, convenio-nota-parecer.ts) leem os mesmos.
 * «nota fiscal», «notas fiscais», «NF-e». «parecer» só como SUBSTANTIVO — «parecer fisioterapêutico», «e parecer», «com parecer», «emitimos parecer», «nota fiscal, parecer» —
 * e nunca o verbo («o que pode parecer burocrático», «sem medo de parecer exigente»).
 */
export const CITA_NOTA = /\bnotas?\s+fisca(?:l|is)|\bnfs?-?e?\b/i;
export const CITA_PARECER = new RegExp(
  [
    // «parecer fisioterapêutico/técnico/médico/escrito», MAS não «pode parecer técnico demais» / «vai parecer médico» (o verbo)
    String.raw`(?<![\p{L}])(?<!\b(?:pode|podem|vai|v[ãa]o|deve|devem|para|de|sem|faz|fazer|n[ãa]o)\s+)parecer(?:es)?\s+(?:fisioterap\p{L}*|t[ée]cnic\p{L}*|m[ée]dic\p{L}*|escrit\p{L}*)`,
    // o substantivo depois de «e», «com», «o», «um», «do», de vírgula/barra, de verbo de quem entrega («emitimos», «damos») ou de «emissão/pedido/laudo/cópia de»; nunca «de parecer» solto («medo de parecer»)
    String.raw`(?:\b(?:e|com|o|um|seu|este|esse|do)\s+|[,/]\s*|\b(?:emiss[ãa]o|pedido|laudo|carta|c[óo]pia|via)\s+d[eo]\s+|\b(?:emit\p{L}*|forne[cç]\p{L}*|entreg\p{L}*|ger[ae]\p{L}*|fazemos|d[áa]|damos|dou|receb\p{L}*|disponibiliz\p{L}*|oferec\p{L}*|envi\p{L}*|mand\p{L}*|inclu\p{L}*)\s+(?:(?:o|um)\s+)?)parecer(?:es)?(?![\p{L}])`,
    String.raw`\bparecer(?:es)?\s*[:-]\s*sim\b`,
  ].join('|'),
  'iu',
);

/** Dos documentos que a frase da unidade cita, os que valem para citar já na primeira resposta (recibo fica de fora: é do pagamento). Só o que a frase CITA: quem emite só nota fiscal não promete parecer. */
export function documentosDaFrase(frase: string | null | undefined): string[] {
  const f = frase ?? '';
  const docs: string[] = [];
  if (CITA_NOTA.test(f)) docs.push('nota fiscal');
  if (CITA_PARECER.test(f)) docs.push('parecer');
  return docs;
}
const juntar = (docs: string[]): string => docs.join(' e ');

/** O corpo do bloco `<convenio_neste_turno>` ('' = nada a avisar neste turno). */
const FALA_DE_DOCUMENTO = /reembols|ressarc|nota\s+fiscal|\bnota\b|recibo|parecer|comprovante/i;

export function avisoDeConvenioDoTurno(
  falaDoPaciente: string | null | undefined,
  lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>,
  /** A frase da ficha/roteiro da unidade que diz que ela emite recibo/nota/parecer (`fraseDaFichaQueEmite`), ou null/'' se a ficha não diz. */
  fraseDaFichaQueEmite: string | null = null,
  /** Chave `convenio-nota-parecer` (convenio-nota-parecer.ts): citar nota fiscal e parecer já na primeira resposta, sem esperar a pergunta. Sem ela, o bloco é o de sempre. */
  opcoes: { citarNaPrimeira?: boolean } = {},
): string {
  if (!falaDeConvenio(falaDoPaciente)) return '';
  const regras = regrasDeConvenioDaUnidade(lessons);
  if (regras.length === 0) return '';
  const perguntouDeDocumento = FALA_DE_DOCUMENTO.test(falaDoPaciente ?? '');
  const docs = documentosDaFrase(fraseDaFichaQueEmite);
  const citar = !!opcoes.citarNaPrimeira && docs.length > 0;
  const documento = !fraseDaFichaQueEmite
    ? 'Não acrescente nada que a regra não diga: nada de recibo, nota fiscal, parecer nem reembolso, a menos que a regra OU a ficha da unidade digam que ela emite.'
    : perguntouDeDocumento
      ? `Ele perguntou de recibo/nota/reembolso, e a ficha da unidade diz: «${fraseDaFichaQueEmite}». Responda COM isso, nas palavras da ficha e sem mandar «confirmar com a equipe»; não cite documento que ela não cita. NUNCA garanta que o plano vai reembolsar (quem decide é o plano).`
      : citar
        ? `${juntar(docs).replace(/^./, (c) => c.toUpperCase())}: a unidade emite, e a ficha diz: «${semCondicaoDePergunta(fraseDaFichaQueEmite)}». Mesmo que a ficha diga «se perguntarem», aqui vale JÁ: nesta primeira resposta sobre convênio, JUNTO do valor, diga que a consulta sai por esse valor COM ${juntar(docs)}, nas palavras da ficha, para ele apresentar ao plano e pedir o reembolso, conforme as regras do plano — sem esperar ele perguntar de recibo ou reembolso. NUNCA prometa nem garanta que o plano vai reembolsar (quem decide é o plano) e não cite documento que a ficha não cita (${docs.length === 1 ? 'só ' + docs[0] + ', nada além' : 'só ' + juntar(docs)}).`
        : 'Recibo, nota fiscal e parecer: só se ele perguntar, e então com o que a ficha da unidade diz que ela emite; NUNCA garanta que o plano vai reembolsar (quem decide é o plano).';
  return [
    'O paciente falou de convênio/plano de saúde NESTE turno, e a unidade já ensinou o que responder (regra da unidade, copiada abaixo):',
    ...regras.map((r) => `- ${travarProntoSocorroPorLinha(r)}${travaDaRegraDeSinalDeAlerta(r)}`),
    `ORDEM: esta regra vale mais que «qualificar antes do preço», que «não emende o valor» e que «onde dói» primeiro. Responda NESTA mensagem TUDO o que a regra pede (se ela traz duas partes, como «não atendemos pelo plano» e «para quem tem convênio sai por R$ X», dê as DUAS), com as palavras e os números dela e sem inventar nada além${citar ? ` (a não ser o que a linha de ${juntar(docs)}, mais abaixo, mandar acrescentar)` : ''}. DEPOIS faça o que a própria regra da unidade mandar (por exemplo, oferecer horários); se ela não mandar nada, termine com UMA pergunta sobre a dor (se este prompt tem <roteiro_de_conversa> e a regra não manda nada, siga o roteiro da objeção de convênio: o valor e DUAS opções de horário). Responder só «é particular» e perguntar onde dói NÃO cumpre a regra.`,
    documento,
  ].join('\n');
}
