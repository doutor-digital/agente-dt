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
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { avisoDeConvenioDoTurno, CITA_NOTA, CITA_PARECER, documentosDaFrase, documentosQueOsTextosAutorizam, falaDeConvenio, regrasDeConvenioDaUnidade, temFraseCanonica } from './convenio-no-turno.js';
import { fraseDaFichaQueEmite, fraseDeRegraQueEmite, regrasEnsinadasDaUnidade, soDoPagamento, travaDeReembolsoLigada } from './sem-promessa-de-reembolso.js';
import type { UnitLesson } from '@prisma/client';
import type { Fala } from './repeticao.js';

export const ID_CONVENIO_NOTA_PARECER = 'convenio-nota-parecer';

/** O estado da chave nesta unidade (`CONVENIO_NOTA_PARECER_SLUGS` ou a tela). Caxias e Petrópolis nunca. */
export function convenioNotaParecerEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_CONVENIO_NOTA_PARECER, env.CONVENIO_NOTA_PARECER_SLUGS);
}

/** A chave está LIGADA nesta unidade (muda o prompt e a trava de saída)? Em `seco` NÃO: tudo segue como na main e só se registra o que ela faria. */
export const convenioNotaParecerLigado = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => convenioNotaParecerEstado(slug, env) === 'ligado';

/** A unidade só REGISTRA o que a chave faria (`seco`): a trava de saída e o prompt são os da main. */
export const convenioNotaParecerSeco = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => convenioNotaParecerEstado(slug, env) === 'seco';

export { documentosDaFrase, documentosQueOsTextosAutorizam };

export interface ConvenioDoTurno {
  /** A frase da ficha ou da regra ensinada que diz que a unidade emite (null = nenhuma diz). */
  frase: string | null;
  /** Citar nota fiscal/parecer já na primeira resposta sobre convênio. */
  citarNaPrimeira: boolean;
}

type Ficha = Parameters<typeof fraseDaFichaQueEmite>[0];
type LicaoDaUnidade = Pick<UnitLesson, 'content' | 'source' | 'enabled'>;

/** Os textos da ficha que podem autorizar: só quando a ficha diz que emite (e nenhuma linha proíbe) e só os que têm frase canônica. */
function textosDaFichaQueAutorizam(unit: Ficha): string[] {
  if (fraseDaFichaQueEmite(unit) === null) return [];
  return [unit.systemPrompt, unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel].filter((t): t is string => !!t && temFraseCanonica(t));
}

/**
 * O que o bloco `<convenio_neste_turno>` ORDENARIA neste turno, com a chave tratada como ligada (usado pelo bloco e pelo SECO): a frase da ficha ou da regra que ele cita e os documentos que
 * a regra INTEIRA autoriza (frase canônica, sem conflito em outra frase de nenhuma regra ensinada; ver convenio-no-turno.ts).
 */
export function oQueOBlocoOrdenaria(unit: Ficha, lessons: ReadonlyArray<LicaoDaUnidade>): { frase: string | null; documentos: string[] } {
  const frase = fraseDaFichaQueEmite(unit) ?? fraseDeRegraQueEmite(regrasDeConvenioDaUnidade(lessons));
  if (frase === null) return { frase, documentos: [] };
  return { frase, documentos: documentosQueOsTextosAutorizam([...textosDaFichaQueAutorizam(unit), ...regrasEnsinadasDaUnidade(lessons)]) };
}

/**
 * O que o bloco `<convenio_neste_turno>` precisa saber da unidade. Chave desligada (ou em seco): a mesma frase de antes (`fraseDaFichaQueEmite`) e `citarNaPrimeira` falso — o prompt é idêntico.
 * Chave ligada: a frase pode vir também de uma regra ensinada de convênio, e só manda citar se a regra INTEIRA autoriza algum documento.
 */
export function convenioDoTurno(unit: Ficha & { slug: string }, lessons: ReadonlyArray<LicaoDaUnidade>): ConvenioDoTurno {
  if (!convenioNotaParecerLigado(unit.slug)) return { frase: fraseDaFichaQueEmite(unit), citarNaPrimeira: false };
  const o = oQueOBlocoOrdenaria(unit, lessons);
  return { frase: o.frase, citarNaPrimeira: o.documentos.length > 0 };
}

/**
 * Quais documentos as regras ENSINADAS pela unidade autorizam, com a chave ligada (`[]` = nenhum, ou chave desligada). Só o que a regra INTEIRA autoriza é liberado na trava de saída (frase canônica,
 * sem conflito em outra frase): quem emite só nota fiscal não libera «parecer», e «recibo» não é liberado por regra nenhuma (é do pagamento).
 */
export function documentosQueARegraAutoriza(slug: string | null | undefined, regrasEnsinadas: ReadonlyArray<string>, env: NodeJS.ProcessEnv = process.env): string[] {
  if (!convenioNotaParecerLigado(slug, env)) return [];
  return documentosQueOsTextosAutorizam(regrasEnsinadas);
}

/** Há regra ensinada que autoriza nota fiscal e/ou parecer, e a chave está ligada? (A trava de saída libera SÓ os documentos de `documentosQueARegraAutoriza`.) */
export const regraEnsinadaAutorizaNotaEParecer = (slug: string | null | undefined, regrasEnsinadas: ReadonlyArray<string>, env: NodeJS.ProcessEnv = process.env): boolean =>
  documentosQueARegraAutoriza(slug, regrasEnsinadas, env).length > 0;

const CITA_RECIBO = /\brecibos?\b/i;
/** Qualquer «parecer»/«pareceres» (verbo ou documento). */
const QUALQUER_PARECER = /(?<![\p{L}])parecer(?:es)?(?![\p{L}])/iu;
/** A resposta fala de documento ou de plano (nota, recibo, laudo, documento, plano, convênio, operadora, seguro, reembolso)? Aí «parecer» é documento, sempre. */
const FALA_DE_DOCUMENTO_OU_PLANO = /(?<![\p{L}])(?:notas?|nf|nfs?-?e|recibos?|laudos?|documentos?|planos?|conv[êe]nios?|operadoras?|seguros?|seguradoras?|reembols\p{L}*|ressarc\p{L}*)(?![\p{L}])/iu;
/** Outro papel para o plano («declaração», «laudo», «relatório», «comprovante»…): a regra da unidade só fala de nota fiscal e parecer, então citar outro documento PARA O PLANO não está autorizado por ela. */
const OUTRO_DOCUMENTO = /(?<![\p{L}])(?:declara[çc][ãa]o|declara[çc][õo]es|laudos?|relat[óo]rios?|comprovantes?|atestados?|faturas?)(?![\p{L}])/iu;
/**
 * Recibo do PAGAMENTO de verdade: a frase fala do Pix/sinal/pagar (`soDoPagamento`) E o TEXTO INTEIRO da resposta não fala de plano, convênio, operadora, seguro nem reembolso
 * (sênior, 09/12: «Depois do Pix te mando o recibo. Com ele você pede o reembolso ao plano.» passava porque o plano estava na frase SEGUINTE). Errar para barrar: «plano» solto também conta.
 */
const FALA_DE_PLANO_NO_TEXTO = /(?<![\p{L}\p{N}])(?:plano|planos|conv[êe]nio|conv[êe]nios|operadora|operadoras|seguro|seguros|seguradora|reembols\p{L}*|ressarc\p{L}*)(?![\p{L}\p{N}])/iu;
/** «para apresentar…», «serve pra…»: o recibo que se APRESENTA a alguém é do plano, mesmo sem a palavra plano. */
const PARA_APRESENTAR = /apresent\p{L}*|\bserv\p{L}*\s+(?:pra|para)\b/iu;
const reciboSoDoPagamento = (frase: string, textoInteiro: string): boolean =>
  soDoPagamento(frase) && !falaDeConvenio(textoInteiro) && !FALA_DE_PLANO_NO_TEXTO.test(textoInteiro) && !PARA_APRESENTAR.test(textoInteiro);

/**
 * O texto cita, em alguma FRASE, um documento (recibo, nota fiscal, parecer) que a regra NÃO autorizou? Se sim, a trava de saída segue valendo. Este é o reconhecedor LARGO (barra): na
 * dúvida é documento — qualquer «parecer» que não seja claramente o verbo, qualquer nota fiscal que a regra não citou. (A regra da unidade é lida pelo reconhecedor ESTRITO,
 * `documentosDaFrase`: ver convenio-no-turno.ts.)
 * Recibo NUNCA é autorizado por regra de convênio: só passa na frase que é do PAGAMENTO («depois do Pix te mando o recibo») e só se o TEXTO INTEIRO não fala de plano/reembolso.
 */
export function citaDocumentoNaoAutorizado(texto: string, autorizados: ReadonlyArray<string>): boolean {
  // O TEXTO INTEIRO decide: se a resposta fala de nota, recibo, laudo, documento, plano, convênio ou reembolso, TODO «parecer» é documento («Vou deixar parecer e nota prontos.»); só quando não fala de
  // nada disso «parecer» é verbo («isso pode parecer caro») e vale o reconhecedor largo de sempre. E o outro documento (laudo, declaração…) é barrado se o plano aparece em QUALQUER frase da resposta.
  const falaDeDocumentoOuPlano = FALA_DE_DOCUMENTO_OU_PLANO.test(texto);
  const falaDePlano = FALA_DE_PLANO_NO_TEXTO.test(texto) || falaDeConvenio(texto);
  for (const frase of texto.split(/(?<=[.!?])\s+|\n+/)) {
    if (OUTRO_DOCUMENTO.test(frase) && falaDePlano) return true;
    if (CITA_RECIBO.test(frase) && !reciboSoDoPagamento(frase, texto)) return true;
    if (CITA_NOTA.test(frase) && !autorizados.includes('nota fiscal')) return true;
    if ((falaDeDocumentoOuPlano ? QUALQUER_PARECER.test(frase) : CITA_PARECER.test(frase)) && !autorizados.includes('parecer')) return true;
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
  const documentos = c.citarNaPrimeira ? oQueOBlocoOrdenaria(unit, lessons).documentos : undefined;
  return avisoDeConvenioDoTurno(falaDoPaciente, lessons, c.frase, { citarNaPrimeira: c.citarNaPrimeira && !jaCitouDocumento(historico), ...(documentos ? { documentos } : {}) });
}

/** O que o SECO grava num turno de convênio: só nomes de documento e um motivo, nunca texto de paciente nem da regra. */
export interface AnaliseSecaDoConvenio {
  titulo: string;
  decisao: 'citaria' | 'nao-autorizaria';
  documentos: string[];
  motivo: 'citaria' | 'sem-regra-de-convenio' | 'nenhuma-frase-que-emite' | 'sem-frase-canonica-ou-com-conflito' | 'ja-citou-na-conversa';
}

/**
 * SECO da chave `convenio-nota-parecer`, no lado PERIGOSO (o bloco que manda citar documento, não só a trava de saída): neste turno de convênio, o que o bloco `<convenio_neste_turno>` ORDENARIA citar
 * (ou por que «não autorizaria»), com a chave tratada como ligada. Só calcula; o prompt e a resposta seguem os da main. null = o turno não é de convênio, ou a trava de reembolso está desligada
 * (sem ela não há bloco). Roda também quando a lista fica vazia, para a medida ver quantos turnos de convênio a chave NÃO tocaria.
 */
export function analiseSecaDoConvenio(
  unit: Parameters<typeof convenioDoTurno>[0],
  lessons: ReadonlyArray<Pick<UnitLesson, 'content' | 'source' | 'enabled'>>,
  falaDoPaciente: string | null | undefined,
  historico: ReadonlyArray<Fala> = [],
): AnaliseSecaDoConvenio | null {
  if (!travaDeReembolsoLigada(unit.slug) || !falaDeConvenio(falaDoPaciente)) return null;
  const sem = (motivo: AnaliseSecaDoConvenio['motivo']): AnaliseSecaDoConvenio => ({
    titulo: `📄 seco: convenio-nota-parecer — não autorizaria nenhum documento (${motivo})`,
    decisao: 'nao-autorizaria',
    documentos: [],
    motivo,
  });
  if (regrasDeConvenioDaUnidade(lessons).length === 0) return sem('sem-regra-de-convenio');
  const o = oQueOBlocoOrdenaria(unit, lessons);
  if (o.frase === null) return sem('nenhuma-frase-que-emite');
  if (o.documentos.length === 0) return sem('sem-frase-canonica-ou-com-conflito');
  if (jaCitouDocumento(historico)) return sem('ja-citou-na-conversa');
  return { titulo: `📄 seco: convenio-nota-parecer — o bloco mandaria citar ${o.documentos.join(' e ')} na 1ª resposta sobre convênio`, decisao: 'citaria', documentos: o.documentos, motivo: 'citaria' };
}

const turnosJaContadosDoConvenio = new Set<string>();
/** O passo do seco entra UMA vez por turno (`traceId`): o grafo pode voltar ao agente no mesmo turno. Sem `traceId`, conta. */
export function contarUmaVezPorTurnoDoConvenio(traceId: string | null | undefined): boolean {
  if (!traceId) return true;
  if (turnosJaContadosDoConvenio.has(traceId)) return false;
  turnosJaContadosDoConvenio.add(traceId);
  if (turnosJaContadosDoConvenio.size > 5000) turnosJaContadosDoConvenio.delete(turnosJaContadosDoConvenio.values().next().value as string);
  return true;
}
