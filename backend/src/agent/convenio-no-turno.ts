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

/** O paciente fala de convênio/plano de saúde. «Plano de tratamento» e «plano» solto não contam. */
const FALA_DE_CONVENIO =
  /conv[êe]nio|plano\s+de\s+sa[úu]de|seguro\s+sa[úu]de|carteirinha|\b(?:meu|seu|teu|do|no|pelo|pela|com)\s+plano\b|\b(?:tenho|tem|tiver|possui|atende[m]?|aceita[m]?)\s+(?:o\s+|um\s+)?plano\b|unimed|hapvida|bradesco\s+sa[úu]de|\bamil\b|sulam[ée]rica|ipasgo|notre\s?dame|golden\s+cross|porto\s+seguro\s+sa[úu]de|cassi\b|geap\b|policl[ií]n|s[ãa]o\s+francisco\s+sa[úu]de|\bsus\b/i;

/** «Plano» que não é de saúde: de tratamento, de pagamento, parcelamento, mensal/anual… */
const PLANO_QUE_NAO_E_CONVENIO = /\bplanos?\s+(?:de\s+(?:tratamento|a[çc][ãa]o|sess[õo]es|exerc[ií]cios|pagamento|parcelamento|parcelas|assinatura|fidelidade|desconto)|mensal|anual|semestral|trimestral|parcelado|pr[ée]-?pago|pacote)\b|\bparcelament\w+|\b(?:mensal|anual)\b/gi;

export const falaDeConvenio = (texto: string | null | undefined): boolean => !!texto && FALA_DE_CONVENIO.test(texto.replace(PLANO_QUE_NAO_E_CONVENIO, ' '));

/** As regras ENSINADAS pela unidade que tratam de convênio (a unidade mandou; reflexões automáticas e prévias não valem como «regra da unidade»). */
export function regrasDeConvenioDaUnidade(lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>): string[] {
  return lessons
    .filter((l) => l.enabled && l.source === 'unidade' && falaDeConvenio(l.content))
    .map((l) => l.content.trim())
    .filter(Boolean);
}

/** O corpo do bloco `<convenio_neste_turno>` ('' = nada a avisar neste turno). */
export function avisoDeConvenioDoTurno(
  falaDoPaciente: string | null | undefined,
  lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>,
  /** A ficha/roteiro da unidade diz que ela emite recibo/nota/parecer (`fichaDizQueEmite`). */
  fichaEmite = false,
): string {
  if (!falaDeConvenio(falaDoPaciente)) return '';
  const regras = regrasDeConvenioDaUnidade(lessons);
  if (regras.length === 0) return '';
  return [
    'O paciente falou de convênio/plano de saúde NESTE turno, e a unidade já ensinou o que responder (regra da unidade, copiada abaixo):',
    ...regras.map((r) => `- ${r}`),
    'ORDEM: esta regra vale mais que «qualificar antes do preço», que «não emende o valor» e que «onde dói» primeiro. Responda NESTA mensagem TUDO o que a regra pede (se ela traz duas partes, como «não atendemos pelo plano» e «para quem tem convênio sai por R$ X», dê as DUAS), com as palavras e os números dela e sem inventar nada além. DEPOIS faça o que a própria regra da unidade mandar (por exemplo, oferecer horários); se ela não mandar nada, termine com UMA pergunta sobre a dor. Responder só «é particular» e perguntar onde dói NÃO cumpre a regra.',
    fichaEmite
      ? 'Recibo, nota fiscal e parecer: só o que a regra ou a ficha da unidade dizem que ela emite, nas palavras delas; NUNCA garanta que o plano vai reembolsar (quem decide é o plano).'
      : 'Não acrescente nada que a regra não diga: nada de recibo, nota fiscal, parecer nem reembolso, a menos que a regra OU a ficha da unidade digam que ela emite.',
  ].join('\n');
}
