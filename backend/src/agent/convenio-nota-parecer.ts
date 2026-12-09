/**
 * Convênio com nota fiscal e parecer JÁ NA PRIMEIRA resposta (pedido de uma clínica da rede, 08/12/2026).
 *
 * A clínica quer o contrário do que a Sofia fazia: ao falar de convênio, dizer «R$ 200, com nota fiscal e parecer, para você pedir o reembolso ao seu plano» sem esperar o
 * paciente perguntar de recibo (e sem prometer que o plano reembolsa). Medido em produção desde 04/12: 0 de 6 primeiras respostas sobre convênio citavam nota fiscal ou parecer.
 * Três camadas mandavam calar: o bloco `<convenio_neste_turno>` («só se ele perguntar»), a regra e o roteiro da unidade («se perguntarem de recibo ou reembolso»), e a trava de saída
 * (`unidadeNaoOfereceReciboOuNota`) quando alguma linha da ficha proíbe.
 *
 * Esta chave (`convenio-nota-parecer`, por unidade, nasce DESLIGADA) mexe nas duas camadas que são código:
 *   1. o bloco do turno manda citar os documentos que a unidade emite já na primeira resposta (convenio-no-turno.ts);
 *   2. a trava de saída não corta «nota fiscal e parecer» quando uma regra ENSINADA pela unidade diz que ela emite (guardrail.ts). A GARANTIA de reembolso («o plano vai reembolsar»)
 *      continua sendo cortada em toda unidade (sem-promessa-de-reembolso.ts).
 * As camadas que são DADO (regra ensinada e roteiro da unidade) não são tocadas por código: cada unidade ajusta o seu texto antes de ligar a chave.
 *
 * Só vale onde a trava `sem-promessa-reembolso` também está ligada (é ela que monta o bloco do turno e roda a trava de saída). Caxias e Petrópolis nunca.
 */
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { avisoDeConvenioDoTurno, CITA_NOTA, CITA_PARECER, documentosDaFrase, falaDeConvenio, regrasDeConvenioDaUnidade } from './convenio-no-turno.js';
import { fraseDaFichaQueEmite, fraseDeRegraQueEmite, soDoPagamento, travaDeReembolsoLigada } from './sem-promessa-de-reembolso.js';
import type { UnitLesson } from '@prisma/client';
import type { Fala } from './repeticao.js';

export const ID_CONVENIO_NOTA_PARECER = 'convenio-nota-parecer';

/** A chave está ligada nesta unidade? (`CONVENIO_NOTA_PARECER_SLUGS` ou a tela; Caxias e Petrópolis nunca.) */
export function convenioNotaParecerLigado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return false;
  return estadoDaAutomacao(slug, ID_CONVENIO_NOTA_PARECER, env.CONVENIO_NOTA_PARECER_SLUGS) === 'ligado';
}

export { documentosDaFrase };

export interface ConvenioDoTurno {
  /** A frase da ficha ou da regra ensinada que diz que a unidade emite (null = nenhuma diz). */
  frase: string | null;
  /** Citar nota fiscal/parecer já na primeira resposta sobre convênio. */
  citarNaPrimeira: boolean;
}

/**
 * O que o bloco `<convenio_neste_turno>` precisa saber da unidade. Chave desligada: a mesma frase de antes (`fraseDaFichaQueEmite`) e `citarNaPrimeira` falso — o prompt é idêntico.
 * Chave ligada: a frase pode vir também de uma regra ensinada de convênio, e só manda citar se ela cita nota fiscal ou parecer.
 */
export function convenioDoTurno(unit: Parameters<typeof fraseDaFichaQueEmite>[0] & { slug: string }, lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>): ConvenioDoTurno {
  if (!convenioNotaParecerLigado(unit.slug)) return { frase: fraseDaFichaQueEmite(unit), citarNaPrimeira: false };
  const frase = fraseDaFichaQueEmite(unit) ?? fraseDeRegraQueEmite(regrasDeConvenioDaUnidade(lessons));
  return { frase, citarNaPrimeira: documentosDaFrase(frase).length > 0 };
}

/**
 * Quais documentos uma regra ENSINADA pela unidade diz que ela emite, com a chave ligada (`[]` = nenhum, ou chave desligada). Só o que a regra CITA é liberado na trava de saída:
 * quem emite só nota fiscal não libera «parecer», e «recibo» não é liberado por regra nenhuma (é do pagamento).
 */
export function documentosQueARegraAutoriza(slug: string | null | undefined, regrasEnsinadas: ReadonlyArray<string>, env: NodeJS.ProcessEnv = process.env): string[] {
  if (!convenioNotaParecerLigado(slug, env)) return [];
  return documentosDaFrase(fraseDeRegraQueEmite(regrasEnsinadas));
}

/** Há regra ensinada que autoriza nota fiscal e/ou parecer, e a chave está ligada? (A trava de saída libera SÓ os documentos de `documentosQueARegraAutoriza`.) */
export const regraEnsinadaAutorizaNotaEParecer = (slug: string | null | undefined, regrasEnsinadas: ReadonlyArray<string>, env: NodeJS.ProcessEnv = process.env): boolean =>
  documentosQueARegraAutoriza(slug, regrasEnsinadas, env).length > 0;

const CITA_RECIBO = /\brecibos?\b/i;
/** O recibo é para o PLANO («serve pra sua operadora», «para apresentar à Unimed», «pra pedir reembolso»), mesmo que a frase também fale de pagamento. */
const PARA_O_PLANO = /operadora|seguradora|apresent\p{L}*|reembols\p{L}*|ressarc\p{L}*|\bserv\p{L}*\s+(?:pra|para)\s+(?:o\s+|a\s+|sua?\s+|seu\s+)?(?:plano|operadora|conv[êe]nio|seguro)/iu;
/** Recibo do PAGAMENTO de verdade: fala do Pix/sinal/pagar e NÃO fala de plano, operadora, convênio nem de apresentar/reembolso (sênior, 09/12: «depois do Pix te mando o recibo, que serve pra sua operadora» passava). */
const soDoPagamentoDeVerdade = (frase: string): boolean => soDoPagamento(frase) && !falaDeConvenio(frase) && !PARA_O_PLANO.test(frase);

/**
 * O texto cita, em alguma FRASE, um documento (recibo, nota fiscal, parecer) que a regra NÃO autorizou? Se sim, a trava de saída segue valendo. Este é o reconhecedor LARGO (barra): na
 * dúvida é documento — qualquer «parecer» que não seja claramente o verbo, qualquer nota fiscal que a regra não citou. (A regra da unidade é lida pelo reconhecedor ESTRITO,
 * `documentosDaFrase`: ver convenio-no-turno.ts.)
 * Recibo NUNCA é autorizado por regra de convênio: só passa na frase que é do PAGAMENTO («depois do Pix te mando o recibo», `soDoPagamentoDeVerdade`). Qualquer outra frase com recibo
 * numa conversa de convênio («a gente te entrega o recibo também», «o recibo serve pra sua operadora») conta como não autorizada.
 */
export function citaDocumentoNaoAutorizado(texto: string, autorizados: ReadonlyArray<string>): boolean {
  for (const frase of texto.split(/(?<=[.!?])\s+|\n+/)) {
    if (CITA_RECIBO.test(frase) && !soDoPagamentoDeVerdade(frase)) return true;
    if (CITA_NOTA.test(frase) && !autorizados.includes('nota fiscal')) return true;
    if (CITA_PARECER.test(frase) && !autorizados.includes('parecer')) return true;
  }
  return false;
}

/** A Sofia já citou nota fiscal ou parecer nesta conversa? (Os mesmos reconhecedores da trava de saída.) */
const jaCitouDocumento = (historico: ReadonlyArray<Fala>): boolean => historico.some((f) => f.papel === 'ia' && (CITA_NOTA.test(f.texto) || CITA_PARECER.test(f.texto)));

/** O bloco `<convenio_neste_turno>` da unidade neste turno ('' = nada): só onde a trava de reembolso está ligada; a chave desta página só muda o texto sobre nota fiscal e parecer. */
export function avisoDeConvenioParaOTurno(
  unit: Parameters<typeof convenioDoTurno>[0],
  lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>,
  falaDoPaciente: string | null | undefined,
  /** As falas até aqui: se a Sofia JÁ citou nota fiscal/parecer, não é mais a «primeira resposta» e o bloco volta ao de sempre (sem repetir o discurso a cada fala de convênio). */
  historico: ReadonlyArray<Fala> = [],
): string {
  if (!travaDeReembolsoLigada(unit.slug)) return '';
  const c = convenioDoTurno(unit, lessons);
  return avisoDeConvenioDoTurno(falaDoPaciente, lessons, c.frase, { citarNaPrimeira: c.citarNaPrimeira && !jaCitouDocumento(historico) });
}
