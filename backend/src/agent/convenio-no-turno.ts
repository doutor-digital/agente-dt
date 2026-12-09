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
 * DOIS reconhecedores de documento (nota fiscal, parecer), cada um errando para o lado seguro da sua função (sênior, 09/12: um regex só não erra para o lado seguro nas duas pontas).
 * A diferença NÃO é só de regex, é de DESENHO: quem AUTORIZA só aceita padrão POSITIVO conhecido; quem BARRA barra tudo o que não é claramente outra coisa.
 *
 *   - LARGO, para BARRAR a saída da Sofia (`CITA_NOTA`, `CITA_PARECER`, usados por `citaDocumentoNaoAutorizado`): na dúvida é documento. «parecer fisioterap…/médic…/escrit…/técnico/do especialista/da
 *     doutora» é SEMPRE documento, venha o verbo que vier antes. Fora isso, «parecer» só deixa de ser documento quando um verbo da lista curta vem colado antes («pode/costuma/quer… parecer»,
 *     «medo de parecer», «para não parecer»); «vai/vão/irá» NÃO estão na lista («vai parecer junto» é o documento; «deve parecer burocrático» é o verbo, e «deve parecer técnico/fisioterapêutico» é documento pela regra de cima). «pareceres» e qualquer outro «parecer» (inclusive «nota fiscal ou parecer», «e também parecer») é documento.
 *   - ESTRITO, para AUTORIZAR (`documentosDaFrase`, que lê a regra/ficha DA UNIDADE e manda a Sofia citar): na dúvida NÃO autoriza. Só autoriza o documento que está como OBJETO de um verbo de
 *     emitir/fornecer/entregar/dar («emitimos nota fiscal e parecer», «fornecemos o parecer», «com emissão de nota fiscal», «nota fiscal: sim»), e só se NENHUM marcador de negação, restrição ou
 *     incerteza aparece daquela oração até o fim da frase (não, nunca, jamais, nem, sem, nada de, em vez de, exceto, menos, salvo, indisponível, «só para», consultar, verificar, a combinar,
 *     depende, «por enquanto», talvez…). A única negação perdoada é a do REEMBOLSO («não garantimos reembolso», «nunca garanta que o plano vai reembolsar», «sem garantir reembolso»): negar
 *     o reembolso do plano não nega o documento. Perder um caso legítimo é o lado seguro; autorizar documento negado é proibido.
 */
export const CITA_NOTA = /\bnotas?\s+fisca(?:l|is)|\bnfs?-?e?\b/i;

/** «parecer» que é SEMPRE o documento, qualquer que seja o verbo antes: «parecer fisioterapêutico/médico/escrito/técnico», «parecer do especialista/da doutora». */
const PARECER_DOCUMENTO_SEMPRE =
  /(?<![\p{L}])parecer(?:es)?\s+(?:fisioterap\p{L}*|m[ée]dic\p{L}*|escrit\p{L}*|t[ée]cnic\p{L}*|(?:d[oae]s?|pel[oa]s?)\s+(?:especialista|doutor\p{L}*|dr\.?|dra\.?|fisioterapeuta|m[ée]dic[oa]|profissional|cl[ií]nica))(?![\p{L}])/iu;
/** Palavra que, colada antes de «parecer», faz dele VERBO («pode parecer caro», «costuma parecer», «não quero parecer», «medo de parecer», «para não parecer»). Só estas liberam («vai/vão/irá» não: «vai parecer» é ambíguo e barra). */
const VERBO_QUE_PEDE_PARECER_VERBO = String.raw`(?:pode|podem|poderia|poderiam|p[ôo]de|costuma|costumam|costumava|deve|devem|devia|n[ãa]o\s+(?:quero|queria|quer|querem|quis)|sem\s+querer|evita|evitar|evite|(?:isso|isto|tudo|aquilo|que)\s+(?:faz|fazem)|deixa|deixam|deixar|finge|fingir|(?:chega|chegam|tende|tendem|come[çc]a|come[çc]am)\s+a|acaba\s+por|(?:medo|receio|vergonha|pavor|cuidado|jeito|cara|ar|impress[ãa]o)\s+de|para\s+n[ãa]o)`;
/** O que pode vir entre o verbo e «parecer» sem mudar nada («pode até parecer», «não quero mesmo parecer»). Nunca «de» nem «a» soltos: «precisa de parecer» é o documento. */
const ADVERBIO_ENTRE = String.raw`(?:\s+(?:at[ée]|tamb[ée]m|mesmo|sempre|muito|bem|logo|n[ãa]o))*`;
/** LARGO: «pareceres» sempre; «parecer» + adjetivo/«do especialista» sempre; «parecer» sozinho, a menos que um verbo (e só enfeite) venha colado antes. */
const PARECER_QUE_PODE_SER_VERBO = new RegExp(String.raw`(?<![\p{L}])pareceres(?![\p{L}])|(?<![\p{L}])(?<!(?<![\p{L}])${VERBO_QUE_PEDE_PARECER_VERBO}${ADVERBIO_ENTRE}\s+)parecer(?![\p{L}])`, 'iu');
export const CITA_PARECER: { test: (t: string) => boolean } = { test: (t: string): boolean => PARECER_DOCUMENTO_SEMPRE.test(t) || PARECER_QUE_PODE_SER_VERBO.test(t) };

// ── ESTRITO: o que a regra/ficha da unidade AUTORIZA ───────────────────────────────────────────────────────────────

const DOC_ITEM = String.raw`(?:notas?\s+fisca(?:l|is)|(?<![\p{L}])nfs?-?e?(?![\p{L}])|recibos?|pareceres|parecer(?:\s+(?:fisioterap\p{L}*|m[ée]dic\p{L}*|t[ée]cnic\p{L}*|escrit\p{L}*))?(?![\p{L}]))`;
const DET = String.raw`(?:(?:o|os|a|as|um|uns|uma|seu|seus|sua|suas|nosso|nossos|nossa|nossas|este|esse|de|da|do|dos|das|todos\s+os|todas\s+as)\s+){0,2}`;
const ADV_POSITIVO = String.raw`(?:(?:tamb[ée]m|sempre|j[áa]|gratuitamente|s[óo]|somente|apenas|exclusivamente)\s+){0,2}`;
/** Verbo de quem ENTREGA («emite», «fornecemos», «entregamos», «damos», «disponibilizamos», «com emissão de»). Nada de «faz», «recebemos», «pode»: só verbo que diz que a clínica dá. */
const VERBO_POSITIVO = String.raw`(?<![\p{L}])(?:emit(?:e|em|imos|ir|ido|indo)|emiss[ãa]o\s+d[eao]s?|forne(?:ce|cem|cemos|cer)|entreg(?:a|am|amos|ar)|dá|damos|d[ãa]o|dou|receb(?:e|em)|disponibiliz(?:a|am|amos|ar)|oferec(?:e|em|emos|er)|envi(?:a|am|amos|ar)|ger(?:a|am|amos|ar)|inclu(?:i|em|[ií]mos|ir))(?![\p{L}])`;
const SEPARADOR = String.raw`(?:\s*,\s*e\s+|\s*,\s*|\s*\+\s*|\s*/\s*|\s+e\s+tamb[ée]m\s+|\s+e\s+ainda\s+|\s+e\s+|\s+ou\s+|\s*,?\s*al[ée]m\s+d[eo]\s+|\s+mais\s+)`;
/** «emitimos [também] [o] DOC [, e o DOC …]»: os documentos são o OBJETO do verbo, em cadeia colada nele. */
const CADEIA_POSITIVA = new RegExp(String.raw`${VERBO_POSITIVO}\s+${ADV_POSITIVO}${DET}${DOC_ITEM}(?:${SEPARADOR}${DET}${DOC_ITEM})*`, 'giu');
/** Voz passiva e «disponível»: «os pareceres são emitidos pela fisioterapeuta», «parecer fisioterapêutico disponível». */
const CADEIA_PASSIVA = new RegExp(String.raw`${DET}${DOC_ITEM}(?:${SEPARADOR}${DET}${DOC_ITEM})*\s+(?:(?:s[ãa]o|[ée]|ser[ãa]o|ser[áa])\s+)?(?:emitid\p{L}*|fornecid\p{L}*|entregues?|disponibilizad\p{L}*|enviad\p{L}*|gerad\p{L}*|dispon[ií]ve(?:l|is))(?![\p{L}])`, 'giu');
/** «Nota fiscal: sim». */
const DOC_DOIS_PONTOS_SIM = new RegExp(String.raw`${DOC_ITEM}(?:${SEPARADOR}${DOC_ITEM})*\s*[:–-]\s*sim(?![\p{L}])`, 'giu');
const EXCLUSIVO = /(?<![\p{L}])(?:s[óo]|somente|apenas|exclusivamente)(?![\p{L}])/iu;
const PRIMEIRO_DOC = new RegExp(DOC_ITEM, 'iu');
const primeiroDocumento = (cadeia: string): string => {
  const m = PRIMEIRO_DOC.exec(cadeia);
  return m ? cadeia.slice(0, m.index + m[0].length) : '';
};
const PARECER_NA_CADEIA = /(?<![\p{L}])parecer(?:es)?(?![\p{L}])/iu;

/**
 * As ÚNICAS negações perdoadas (lista fechada, não um «não» qualquer): a do REEMBOLSO («não garantimos reembolso», «nunca garanta que o plano vai reembolsar», «sem garantir reembolso») e o idioma
 * «sem esperar ele perguntar de recibo». O trecho só é perdoado se NÃO cita documento (negar «nota fiscal» continua negando); sai da frase e deixa um separador que quebra a cadeia («⟂»),
 * para o que vem depois não grudar no documento de antes.
 */
const NEGACOES_PERDOADAS = [
  new RegExp(
    String.raw`(?<![\p{L}])(?:(?:n[ãa]o|nunca|jamais)\s+(?:garant\p{L}*|promet\p{L}*|assegur\p{L}*|afirm\p{L}*|diga\p{L}*)|sem\s+(?:garantir|prometer|assegurar|garantia|promessa))(?![\p{L}])[^.;!?\n]{0,60}?(?<![\p{L}])(?:reembols\p{L}*|ressarc\p{L}*)(?![\p{L}])`,
    'giu',
  ),
  new RegExp(String.raw`(?<![\p{L}])sem\s+(?:esperar|aguardar)(?![\p{L}])[^.;!?\n]{0,40}?(?<![\p{L}])(?:perguntar|pedir|solicitar)(?![\p{L}])`, 'giu'),
];
const SEM_DOCUMENTO_NO_TRECHO = /notas?\s+fisca|(?<![\p{L}])nfs?-?e?(?![\p{L}])|parecer/iu;
const semNegacoesPerdoadas = (frase: string): string => NEGACOES_PERDOADAS.reduce((t, re) => t.replace(re, (trecho) => (SEM_DOCUMENTO_NO_TRECHO.test(trecho) ? trecho : ' ⟂ ')), frase);

/**
 * Marcador de negação, restrição ou incerteza. QUALQUER um, em qualquer posição da oração do documento ou das seguintes, tira a autorização: «não, nunca, jamais, nem, sem, nada de, em vez de, exceto, menos,
 * salvo, indisponível, só para/apenas para, consultar, verificar, a combinar, depende, por enquanto, ainda não, talvez, em breve, normalmente…». Na dúvida NÃO autoriza.
 */
const MARCADOR = new RegExp(
  String.raw`(?<![\p{L}])(?:n[ãa]o|nao|nunca|jamais|nem|sem|nada|nenhum[a]?|ningu[ée]m|exceto|menos|salvo|a\s+n[ãa]o\s+ser|de\s+fora|(?:fica|ficam)\s+fora|exclu\p{L}*|em\s+vez\s+d[eao]s?|ao\s+inv[ée]s\s+d[eao]s?|no\s+lugar\s+d[eao]s?|indispon\p{L}*|inexistente|inv[áa]lid\p{L}*|(?:para|pra)\s+(?:empresas?|pessoa\s+jur[ií]dica|pj|cnpj|clientes?\s+corporativ\p{L}*)|(?:s[óo]|somente|apenas|exclusivamente)\s+(?:para|pra|a|[àa]s?|aos?|de|quando|se|em|no|na|nos|nas|com|mediante|depois|ap[óo]s|caso|quem)|consult(?:ar|e|em|ando)|verific(?:ar|que|quem|ando)|confirm(?:ar|e|em|ando)|a\s+(?:combinar|confirmar|verificar|consultar)|combinar|sob\s+consulta|mediante\s+consulta|depend\p{L}*|conforme\s+o\s+caso|caso\s+a\s+caso|por\s+enquanto|ainda|no\s+momento|momentaneamente|temporariamente|provisoriamente|talvez|quem\s+sabe|eventual\p{L}*|possivelmente|futuramente|em\s+breve|pretend\p{L}*|planej\p{L}*|estamos\s+(?:vendo|estudando|avaliando)|tent\p{L}*|pode\s+ser\s+que|quando\s+poss[ií]vel|se\s+poss[ií]vel|dif[ií]cil|dificilmente|raramente|[àa]s\s+vezes|em\s+alguns|alguns?\s+casos|geralmente|normalmente|costum(?:amos|o)|habitualmente|em\s+regra|deix(?:amos|ou|ei|ar)\s+de|par(?:ou|amos)\s+de|suspens\p{L}*|descontinu\p{L}*|cancel\p{L}*)(?![\p{L}])`,
  'iu',
);
/** Fronteira de oração: ponto, «;», quebra de linha, «mas», «porém». A vírgula NÃO separa («notas fiscais, não»). */
const ORACOES = /[;.!?\n]+|(?<![\p{L}])(?:mas|por[eé]m|contudo|todavia)(?![\p{L}])/iu;

/**
 * Dos documentos que a frase da unidade AFIRMA que entrega, os que valem para citar já na primeira resposta (recibo fica de fora: é do pagamento). Só o que a frase CITA como OBJETO de um verbo de entrega,
 * numa oração SEM marcador (nem ela, nem as seguintes): quem emite só nota fiscal não promete parecer. ESTRITO: na dúvida não autoriza.
 */
export function documentosDaFrase(frase: string | null | undefined): string[] {
  const docs = new Set<string>();
  const oracoes = semNegacoesPerdoadas(frase ?? '').split(ORACOES);
  for (let i = 0; i < oracoes.length; i++) {
    const oracao = oracoes[i]!;
    if (MARCADOR.test(oracoes.slice(i).join(' . '))) continue; // marcador na oração do documento ou em qualquer uma depois dela: nada autorizado
    const cadeias = [...[...oracao.matchAll(CADEIA_POSITIVA)].map((m) => m[0]), ...[...oracao.matchAll(DOC_DOIS_PONTOS_SIM)].map((m) => m[0]), ...[...oracao.matchAll(CADEIA_PASSIVA)].map((m) => m[0])];
    for (const cadeia of cadeias) {
      // «emitimos SÓ/APENAS recibo, nota fiscal…»: com a palavra de exclusividade só o PRIMEIRO documento é o objeto do verbo (o resto é a exceção)
      const c = EXCLUSIVO.test(cadeia) ? primeiroDocumento(cadeia) : cadeia;
      if (CITA_NOTA.test(c)) docs.add('nota fiscal');
      if (PARECER_NA_CADEIA.test(c)) docs.add('parecer');
    }
  }
  return ['nota fiscal', 'parecer'].filter((d) => docs.has(d));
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
