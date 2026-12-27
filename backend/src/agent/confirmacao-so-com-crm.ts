/**
 * A IA só diz "confirmado / agendado / reservado" quando a consulta existe no CRM da franquia.
 *
 * Item 3 da lista da Suzanne (25/10/2026). O que foi medido em produção (14 dias, 26/10):
 *  - Canaã #28886952: a foto do comprovante virou consulta marcada e "✅ Agendamento confirmado" no mesmo
 *    turno; a equipe, que conferia o pagamento, tinha outra data. Decisão do João (26/10): comprovante em
 *    foto ou PDF, SÓ A EQUIPE confirma.
 *  - Balsas #28858838: a recepção desmarcou, o prompt do turno dizia "foi DESMARCADA no sistema" e a IA
 *    respondeu "sua consulta está marcada pra hoje, 22/10, às 13h — já está tudo certo". A trava de texto
 *    (`reserva-sem-marcar.ts`) não pegou: a frase vinha depois de "pra eu te garantir certo:", que o detector
 *    lia como condição.
 *
 * Aqui mora o que é decisão de código (não de prompt): o turno com comprovante não marca nem confirma; a
 * resposta que afirma é trocada pelo recado fixo; a equipe ganha a tarefa. Puro onde dá — o que fala com
 * o Kommo recebe o cliente por parâmetro.
 *
 * EXCEÇÃO (decisão do João, 03/11/2026): unidade com taxa de reserva (`spine_booking_requires_payment`, Boa Vista). Lá a Sofia
 * marca pelo comprovante, depois de o código conferi-lo (`lib/comprovante-pix.ts`: favorecido, valor, E2E, data, autenticidade, E2E
 * nunca reaproveitado), e a equipe ganha a tarefa «Conferir no extrato». Nas outras unidades a regra de 26/10 segue: só a equipe confirma.
 */
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { avisoRecente, marcarAviso } from '../lib/aviso-dedupe.js';
import { logger } from '../lib/logger.js';
import { enviarTelegramSofia } from '../lib/telegram.js';
import { ehTranscricaoDeComprovante } from '../lib/pagamento-antecipado.js';
import { brl, carimboDoSegmento, RESPOSTA_QUE_MARCA, resumoDaLeitura, type Aceito, type AnaliseDoComprovante, type DadosDoComprovante, type Rejeicao } from '../lib/comprovante-pix.js';
import { normalizar, trechos, type Promessa } from '../lib/prometeu-sem-marcar.js';
import type { KommoClient } from '../services/kommo.service.js';
import type { TraceRecorder } from './trace-recorder.js';

/** O que a Sofia diz quando chega comprovante. */
export const RECADO_COMPROVANTE =
  'Recebi seu comprovante! 🙏 A equipe confere o pagamento e confirma a sua consulta em até 1 hora, aqui mesmo na conversa.';

/** Boa Vista: a consulta já está no CRM (marcada pelo comprovante, ou pela equipe) e o paciente fala do comprovante/pagamento. */
export const RECADO_COMPROVANTE_MARCADO =
  'Recebi seu comprovante! 🙏 Sua consulta está confirmada. Qualquer dúvida é só me chamar por aqui.';

/** A consulta que a IA tinha como marcada foi desmarcada no CRM: ela não confirma nada, a equipe vê. */
export const RECADO_DESMARCADA =
  'Deixa eu conferir direitinho o seu horário com a equipe — ela te confirma aqui mesmo na conversa em até 1 hora. 🙏';

/** Vai junto da resposta reprovada quando o CRM diz que a consulta foi desmarcada (refeita da trava). */
export const INSTRUCAO_DESMARCADA = montarInstrucaoDesmarcada(true);

/** Unidade sem pagamento antecipado (Timbó): a instrução não manda o paciente "escolher forma de pagamento". */
export function instrucaoDesmarcada(semAntecipado: boolean): string {
  return montarInstrucaoDesmarcada(!semAntecipado);
}

function montarInstrucaoDesmarcada(comFormaDePagamento: boolean): string {
  return (
    '[instrução interna, não é fala do paciente] Sua resposta acima trata como marcada uma consulta que foi DESMARCADA ' +
    'no sistema da clínica: ela não existe mais. Se o paciente pediu, NESTA mensagem, um horário novo e já escolheu ' +
    (comFormaDePagamento ? 'dia, hora e forma de pagamento' : 'dia e hora') +
    ', use consultar_horarios e agendar_consulta. Se ele só confirmou o horário antigo ' +
    'ou perguntou se está tudo certo, NÃO marque nada: diga que vai conferir com a equipe, que confirma em até 1 hora, ' +
    'sem dizer confirmado, agendado nem reservado. Responda só com a mensagem final ou com a chamada da ferramenta.'
  );
}

/** O bloco `<consulta_do_paciente>` que diz "não há consulta de pé": desmarcada ou não compareceu. */
const BLOCO_SEM_CONSULTA = /foi DESMARCADA no sistema da clínica|registrou NÃO COMPARECEU/;

export function blocoDizDesmarcada(bloco: string | null | undefined): boolean {
  return BLOCO_SEM_CONSULTA.test(String(bloco ?? ''));
}

/**
 * Afirma que a consulta/vaga/pagamento ESTÁ confirmada, agendada, marcada ou reservada. Mais largo que o
 * `detectarPromessa` do vigia (que erra para o lado de calar): vale só onde afirmar é sempre falso — turno com
 * comprovante, ou consulta que o CRM diz desmarcada.
 */
const ASSUNTO = '(?:consulta|avaliacao|agendamento|horario|vaga|reserva|presenca|pagamento|pix)';
const PARTICIPIO = '(?:confirmad|agendad|marcad|reservad|garantid|recebid)(?:inh)?[oa]s?';
/** Frases de estado que dizem O QUE está confirmado: "sua consulta está confirmada", "Agendamento confirmado". */
const AFIRMA_FORTE = new RegExp(
  [
    `\\b${ASSUNTO}\\s+(?:\\S+\\s+){0,5}?${PARTICIPIO}\\b`,
    `\\b${PARTICIPIO}\\s+(?:\\S+\\s+){0,2}?(?:consulta|vaga|horario|presenca)\\b`,
    String.raw`\b(?:confirmei|agendei|marquei|reservei|garanti)\b`,
    String.raw`\bdeixei\s+(?:\S+\s+){0,2}?(?:agendad|marcad|reservad|garantid|confirmad)[oa]s?\b`,
  ].join('|'),
);
/** Frases soltas, que só valem como afirmação de consulta se o trecho cita dia/hora: "já está tudo certo", "Recebido, confirmado!". */
const AFIRMA_FRACA = new RegExp(
  [
    String.raw`\b(?:esta|ficou|fica|ja esta|ja ficou)\s+(?:tudo\s+)?cert(?:o|inho|inha)\b|\btudo (?:cert(?:o|inho)|confirmad[oa]s?)\b`,
    String.raw`(?:^|[,;:]\s*)(?:ja\s+|tudo\s+)?(?:confirmad|agendad|reservad|garantid)[oa]s?\b`,
  ].join('|'),
);
/** Explicação de como funciona ("só é reservada depois do pagamento"), não afirmação de que ESTÁ confirmado. */
const EXPLICATIVA =
  /\b(?:so (?:e|sera|fica|ficam|sao)|somente|depois d[oae]s? (?:pagamento|comprovante|confirmacao))\b|(?<!\b(?:recebid|agendad|marcad|reservad|aprovad|conferid|confirmad|validad)[oa]s? )\b(?:e|sao|sera|serao) (?:confirmad|reservad|agendad|marcad|conferid)[oa]s? pel[ao]s? (?:equipe|clinica|recepcao)\b/;
/** "Combinado, terça às 10h então": só vale com dia/hora no trecho. */
const AFIRMA_COMBINADO = /\bcombinad[oa]s?\b/;
/** "Te espero terça", "nos vemos": só vale com dia/hora no trecho quando a regra é estrita ou só-forte. */
const AFIRMA_TE_ESPERO = /\b(?:te|lhe) (?:espero|esperamos|aguardo|aguardamos)\b|\bnos vemos\b/;
/** Negação/condição na ORAÇÃO da afirmação: "ainda não está confirmada", "se estiver confirmada", "para ser confirmada". */
const NAO_AFIRMA =
  /\b(?:nao|nem|nenhum|nenhuma|caso|quando|apos|depois que|assim que|aguarde|aguardando|para ser|pra ser|ate eu|sendo|vai ser|ira ser)\b|\bse (?:voce|vc|ele|ela|estiver|for|der)\b/;
/**
 * Modo estrito (consulta desmarcada): ali a IA ainda pode explicar preço e oferecer novo horário ("esse valor
 * já garante seu horário reservado"), então fica de fora a explicação de pagamento, e "te espero" só vale com
 * dia/hora.
 */
const EXPLICA_PAGAMENTO = /\b(?:pagando|pagamento antecipado|antecipado|antecipando|valor|pix|r\$)\b/;
/** Dia concreto (não só hora): "terça", "29/10", "amanhã", "hoje". "A partir das 8h" é horário de funcionamento. */
const QUANDO_DIA = /\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|\b\d{1,2}\/\d{1,2}\b|\b(?:amanha|hoje)\b/;
const QUANDO = /\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|\b\d{1,2}\/\d{1,2}\b|\b(?:amanha|hoje)\b|\b\d{1,2}(?::\d{2}|h\d{0,2})\b/;

/** Para quem estende o detector sem mexer nele (`taxa-de-reserva.ts`). */
export const NAO_AFIRMA_CONFIRMACAO = NAO_AFIRMA;
export const QUANDO_HORARIO = QUANDO;

/** A oração em que a afirmação aparece: do último separador (vírgula, ponto e vírgula, dois-pontos) até o fim dela. */
function oracaoDe(n: string, fim: number): string {
  const antes = n.slice(0, fim);
  return n.slice(Math.max(antes.lastIndexOf(','), antes.lastIndexOf(';'), antes.lastIndexOf(':')) + 1, fim);
}

export function afirmaConfirmacao(texto: string | null | undefined, opcoes: { estrito?: boolean; soForte?: boolean } = {}): Promessa | null {
  for (const t of trechos(String(texto ?? ''))) {
    const n = normalizar(t);
    if (/\?\s*\S{0,3}$/.test(n) || EXPLICATIVA.test(n)) continue;
    if (opcoes.estrito && EXPLICA_PAGAMENTO.test(n)) continue;
    const quando = QUANDO.test(n);
    // No modo estrito (consulta desmarcada) as frases soltas só valem com dia/hora: "Tudo certo, Maria! Quer que eu
    // veja um novo horário?" não é consulta de pé.
    // `soForte`: na espera da equipe (depois do turno do comprovante) a conversa segue comum — "Fica na Rua X, 120. Te espero
    // lá!" e "Tudo certo 😊" não são consulta confirmada; só valem as frases que dizem O QUE está confirmado.
    // Frase solta COM dia/hora ("Tudo certo pra terça às 10h! Te espero lá", "Combinado, terça às 10h então") vale sempre:
    // ali a IA está tratando um horário como combinado.
    const solta = (!opcoes.soForte && !opcoes.estrito) || (opcoes.soForte ? QUANDO_DIA.test(n) : quando);
    const m =
      AFIRMA_FORTE.exec(n) ??
      (solta ? AFIRMA_FRACA.exec(n) : null) ??
      (solta ? AFIRMA_TE_ESPERO.exec(n) : null) ??
      // "Combinado, vou ver os horários de amanhã" / "Combinado! Quer que eu veja...": é a IA agindo ou oferecendo, não um horário combinado
      (quando && !/\b(?:vou|vamos|posso|quer|deixa eu)\b/.test(n.split(';').find((c) => /\bcombinad/.test(c)) ?? n) ? AFIRMA_COMBINADO.exec(n) : null);
    // "O pagamento antecipado confirmado garante sua vaga" é explicação; "Sua consulta está confirmada e o Pix garante
    // sua vaga" NÃO é: o `garante` só livra quando o que está "confirmado" é o próprio pagamento/Pix.
    if (m && /^(?:pagamento|pix)\b/.test(m[0]) && /\bgarant(?:e|em)\b/.test(n)) continue;
    if (m && !NAO_AFIRMA.test(oracaoDe(n, m.index + m[0].length))) return { trecho: t, forma: 'confirmacao', quando: null };
  }
  return null;
}

/**
 * O prompt diz que a consulta está desmarcada (ou o paciente não compareceu) e a resposta fala dela como de
 * pé. `promessa` é o que a trava de texto já achou; se ela calou, vale o detector largo em modo estrito. Marcou
 * neste turno (o paciente pediu para marcar de novo e a IA marcou) não é o caso.
 */
export function afirmouComConsultaDesmarcada(
  texto: string,
  ctx: { marcouAgora: boolean; bloco: string | null | undefined; promessa: Promessa | null },
): Promessa | null {
  if (ctx.marcouAgora || !blocoDizDesmarcada(ctx.bloco)) return null;
  return ctx.promessa ?? afirmaConfirmacao(texto, { estrito: true });
}

export interface TurnoDoComprovante {
  /** a mensagem deste turno traz foto/PDF lido como comprovante */
  noTurno: boolean;
  /** há comprovante deste turno ou recebido nas últimas 24 h: a equipe ainda não confirmou */
  pendente: boolean;
  /** o valor lido em cada comprovante da espera (`null` = ilegível ou ausente) */
  valores?: ReadonlyArray<number | null>;
  /**
   * Só em unidade com taxa de reserva: o comprovante DESTA negociação, já conferido pelo código (`analisarConversa`). O grafo o
   * recalcula a cada volta, com o histórico inteiro (incluindo as respostas das ferramentas).
   */
  analise?: AnaliseDoComprovante;
  /** o sinal de uma consulta CANCELADA que vale para a nova (`sinal-reaproveitavel.ts`): o E2E e a data da consulta que ele pagou; a reserva do E2E em `comprovante-da-taxa.ts` só troca de consulta com ela */
  reuso?: { e2e: string; consultaEm: string };
  /** `agendar_consulta` marcou neste turno com um comprovante aceito: a tarefa «conferir no extrato» substitui a «conferir comprovante». */
  marcouPorComprovante?: boolean;
}

/** A espera da equipe tem prazo: depois de 24 h o comprovante deixa de contar (o histórico inteiro fica no banco). */
const PRAZO_DA_ESPERA_MS = 24 * 3_600_000;

/**
 * O webhook carimba a leitura do comprovante com a hora em que a mensagem chegou — as mensagens do histórico não
 * trazem data, e comprovante de meses atrás não pode liberar marcação nem travar a IA. Fica no FIM da descrição.
 */
export function marcarRecebimento(descricao: string, agora: Date = new Date()): string {
  return `${descricao} [recebido-em:${agora.toISOString()}]`;
}

export interface ComprovanteLido {
  /** valor em reais lido no comprovante, ou null (ilegível/ausente) */
  valor: number | null;
  /** epoch ms do carimbo do webhook, ou null (sem carimbo = mensagem antiga) */
  recebidoEm: number | null;
}

/** "200,00", "1.000", "1.000,50", "100.00", "100" → número; qualquer outra coisa → null. */
export function valorEmReais(s: string): number | null {
  const t = s.trim().replace(/[.,]+$/, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^\d+,\d{1,2}$/.test(t)) return Number(t.replace(',', '.'));
  if (/^\d+(\.\d{1,2})?$/.test(t)) return Number(t);
  return null;
}

function valorDoComprovante(segmento: string): number | null {
  const m = /valor[^$\d]{0,40}R\$\s*([\d.,]+)/i.exec(segmento);
  if (m) return valorEmReais(m[1]);
  // sem a palavra "valor": o primeiro R$ que não é saldo, limite ou tarifa ("Saldo R$ 100,00. Transferência de R$ 50,00" = 50)
  for (const x of segmento.matchAll(/R\$\s*([\d.,]+)/gi)) {
    if (!/(?:saldo|limite|tarifa)[^$]{0,20}$/i.test(segmento.slice(Math.max(0, (x.index ?? 0) - 25), x.index))) return valorEmReais(x[1]);
  }
  return null;
}

/** Cada "[imagem|arquivo do cliente]: COMPROVANTE…" da fala, com o valor lido e o carimbo. */
export function comprovantesDoTexto(texto: string): ComprovanteLido[] {
  return String(texto ?? '')
    .split(/(?=\[(?:imagem|arquivo) do cliente\]:)/)
    .filter((seg) => ehTranscricaoDeComprovante(seg))
    .map((seg) => {
      return { valor: valorDoComprovante(seg), recebidoEm: carimboDoSegmento(seg) };
    });
}

/**
 * `falasDoPaciente` na ordem da conversa; a última é a deste turno. A espera vem do FATO — comprovante lido, carimbado
 * nas últimas 24 h — e não do texto que a IA respondeu. `consultaNoCrm`: o prompt traz a consulta de verdade (a equipe
 * criou) — a espera acabou e só o comprovante DESTE turno conta.
 */
export function turnoDoComprovante(
  falasDoPaciente: ReadonlyArray<string>,
  consultaNoCrm = false,
  agora: number = Date.now(),
): TurnoDoComprovante {
  const doTurno = comprovantesDoTexto(falasDoPaciente[falasDoPaciente.length - 1] ?? '');
  const noTurno = doTurno.length > 0;
  const anteriores = falasDoPaciente
    .slice(0, -1)
    .flatMap(comprovantesDoTexto)
    .filter((c) => c.recebidoEm !== null && agora - c.recebidoEm >= 0 && agora - c.recebidoEm <= PRAZO_DA_ESPERA_MS); // data no futuro (relógio/forjada) não vale
  const naEspera = [...(consultaNoCrm ? [] : anteriores), ...doTurno];
  return { noTurno, pendente: naEspera.length > 0, valores: naEspera.map((c) => c.valor) };
}

/**
 * "pagamento confirmado", "seu Pix foi aprovado", "recebido e confirmado", "o Pix já caiu": quem confere o dinheiro é a
 * equipe, não a IA. Só vale com o estado dito ("foi/está/já") ou o particípio colado ao assunto — "o pagamento é
 * confirmado pela equipe" (presente) e "pagamento antecipado conferido pela equipe" são explicação; já "foi conferido
 * pela equipe" é afirmação.
 */
const PART_PAGAMENTO = '(?:confirmad|aprovad|conferid|validad|compensad|identificad)[oa]s?';
const AFIRMA_PAGAMENTO = new RegExp(
  [
    `\\b(?:pagamento|pix|comprovante)\\s+(?:(?:ja|foi|esta|ficou)\\s+)+(?:\\S+\\s+){0,3}?${PART_PAGAMENTO}\\b`,
    `\\b(?:pagamento|pix|comprovante)\\s+(?:ja\\s+)?(?:recebid[oa]s?\\s+e\\s+)?${PART_PAGAMENTO}\\b`,
    String.raw`\b(?:pix|pagamento|dinheiro|valor)\s+(?:ja\s+)?caiu\b`,
  ].join('|'),
);

export function afirmaPagamentoConferido(texto: string | null | undefined): boolean {
  return trechos(String(texto ?? '')).some((t) => {
    const n = normalizar(t);
    if (/\?\s*\S{0,3}$/.test(n) || EXPLICATIVA.test(n)) return false;
    // "Com o Pix confirmado garante sua vaga": o confirmado é a condição do que vem depois — explicação
    if (/\b(?:confirmad|aprovad|conferid|validad)[oa]s?,?\s+garant(?:e|em)\b/.test(n)) return false;
    const m = AFIRMA_PAGAMENTO.exec(n);
    return !!m && !NAO_AFIRMA.test(oracaoDe(n, m.index + m[0].length));
  });
}

/**
 * Se a resposta afirma confirmação, vale o recado fixo. Resposta que não afirma ("recebi, me manda o nome
 * completo") segue como veio. Só no turno do comprovante ou na espera da equipe (`pendente`): fora dali a frase pode
 * ser explicação ("o pagamento é confirmado pela equipe") e trocá-la mandaria "Recebi seu comprovante!" a quem não
 * mandou nada.
 *
 * - "Pagamento confirmado / Pix aprovado" é da equipe (decisão do João, 26/10): o campo "Pagou antecipado" do cartão
 *   é escrito pela própria IA a partir da foto, é informação e não confirmação.
 * - "Consulta confirmada/agendada" também, a menos que a consulta já esteja no CRM (`consultaNoCrm` = o prompt traz a
 *   consulta de verdade: criada pela equipe, ou paciente que paga o saldo): falar DELA é verdade.
 */
export function respostaDoComprovante(
  texto: string,
  turno: TurnoDoComprovante,
  consultaNoCrm: boolean,
  /** o recado que sai no lugar: Boa Vista, com a consulta já no CRM, não manda esperar a equipe confirmar (`RECADO_COMPROVANTE_MARCADO`) */
  recado: string = RECADO_COMPROVANTE,
): string | null {
  if (!turno.pendente) return null;
  if (afirmaPagamentoConferido(texto)) return recado;
  if (consultaNoCrm) return null;
  // Depois do turno do comprovante (espera da equipe) só as afirmações FORTES: a conversa segue comum.
  return afirmaConfirmacao(texto, { soForte: !turno.noTurno }) ? recado : null;
}

export const RECUSA_DO_COMPROVANTE =
  'RECUSADO: o paciente mandou comprovante de pagamento, e comprovante quem confirma é a EQUIPE da clínica. ' +
  'A consulta NÃO foi marcada. NÃO chame agendar_consulta de novo e NÃO diga que está confirmada, agendada, ' +
  `reservada ou garantida. Responda ao paciente só isto, com as suas palavras: "${RECADO_COMPROVANTE}"`;

/** Turnos depois do comprovante: a equipe ainda não respondeu e o paciente pode estar pedindo outra coisa. */
export const RECUSA_AGUARDANDO_EQUIPE =
  'RECUSADO: a equipe da clínica ainda está conferindo o comprovante que o paciente mandou antes, e é ela quem ' +
  'confirma a consulta. A consulta NÃO foi marcada. NÃO chame agendar_consulta de novo e NÃO diga que está confirmada, ' +
  'agendada, reservada ou garantida. Se o paciente pediu outro dia ou outra forma de pagar, diga que a equipe cuida ' +
  'disso junto da confirmação e chame resumir_lead_para_sdr.';

/** Unidade com taxa de reserva (Boa Vista) e nenhum comprovante da taxa lido nesta negociação. */
export const RECUSA_SEM_COMPROVANTE_DA_TAXA =
  'RECUSADO: nesta unidade a vaga só é reservada DEPOIS da taxa de agendamento, e ainda não há comprovante dela (foto ou PDF) ' +
  'nesta conversa. A consulta NÃO foi marcada. NÃO diga que está agendada e NÃO chame agendar_consulta de novo neste ' +
  'turno. Se o paciente disse que JÁ PAGOU ("já paguei", "fiz o pix") mas não mandou o comprovante, peça o comprovante ' +
  '(foto ou PDF) UMA vez, nesta mensagem: o que ele escreve NÃO vale como pagamento e o horário só é lançado depois do comprovante. ' +
  'NÃO diga que o horário está separado, reservado ou garantido (ele só passa a existir quando a consulta for marcada) e explique como garantir: PIX da taxa de agendamento ' +
  'desta unidade (mande a chave e peça o COMPROVANTE aqui na conversa). NUNCA ofereça pagar na clínica nem dê a escolha ' +
  '"Pix ou na clínica": a taxa é obrigatória e já faz parte do valor. Quando o comprovante chegar (foto ou PDF), aí sim ' +
  'chame agendar_consulta — e nunca diga "pagamento confirmado": quem confere o dinheiro é a equipe. Se ele insistir em ' +
  'não pagar a taxa antes, explique uma vez e, se recusar de novo, chame resumir_lead_para_sdr para a equipe acompanhar.';


export interface OpcoesDaTrava {
  /** a unidade exige a taxa de reserva antes de marcar (flag `spineBookingRequiresPayment`) */
  exigePagamento?: boolean;
  /** o valor da taxa, lido de onde a unidade guarda o antecipado (`precosDaConsulta`); null = não cadastrado */
  taxaEsperada?: number | null;
  /** a chave Pix e o titular da unidade: entram no pedido educado quando o comprovante é de outro favorecido */
  pixKey?: string | null;
  pixHolder?: string | null;
  /** o que roda com o comprovante aceito, antes e depois de marcar (E2E nunca reaproveitado, tarefa de extrato) — `comprovante-da-taxa.ts` */
  ganchos?: GanchosDoComprovante;
}

/** Comprovante que passou nas checagens de código. */
export type ComprovanteAceito = Aceito & { dados: DadosDoComprovante; reaproveitado?: boolean };
export type ComprovanteRecusado = Rejeicao & { dados: DadosDoComprovante | null };

/**
 * O comprovante é de antes da última consulta marcada/remarcada/cancelada pela Sofia nesta conversa. Vai para a EQUIPE: pedir «outro
 * comprovante» a quem já pagou (e a consulta foi desfeita) soaria como pagar de novo; quem decide se o crédito vale é a recepção.
 */
export const DE_OUTRA_NEGOCIACAO: ComprovanteRecusado = {
  ok: false,
  destino: 'equipe',
  codigo: 'de_outra_negociacao',
  motivo: 'o comprovante é de antes da última consulta marcada, remarcada ou cancelada nesta conversa: a equipe decide se o pagamento vale para esta consulta',
  dados: null,
};

/**
 * Chegou comprovante NESTE turno mas não há leitura guardada para ele (o banco falhou ao gravar, ou o texto não veio de uma imagem lida pelo
 * servidor): pedir «o comprovante» a quem acabou de mandá-lo contradiz o que ele fez; vai para a equipe.
 */
export const SEM_LEITURA_GUARDADA: ComprovanteRecusado = {
  ok: false,
  destino: 'equipe',
  codigo: 'sem_leitura',
  motivo: 'chegou comprovante neste turno, mas não há leitura dele guardada pelo servidor (falha ao gravar, ou o texto não veio de uma imagem lida)',
  dados: null,
};

export type DecisaoDaTrava =
  | { libera: true; aceito?: ComprovanteAceito }
  | { libera: false; titulo: string; texto: string; rejeicao?: ComprovanteRecusado };

export interface GanchosDoComprovante {
  /** Antes de marcar: reserva o E2E. `libera:false` = o comprovante não pode ser usado (já foi, ou o registro não respondeu). */
  antes(
    aceito: ComprovanteAceito,
    args: Record<string, unknown>,
  ): Promise<{ libera: true } | { libera: false; titulo: string; texto: string; rejeicao: ComprovanteRecusado }>;
  /** Depois de marcar (ou de a franquia recusar): completa o registro, abre a tarefa do extrato e devolve o texto que o modelo lê. */
  depois(aceito: ComprovanteAceito, args: Record<string, unknown>, resultado: string): Promise<string>;
  /** O comprovante existia e não passou: a equipe ganha a tarefa com o motivo técnico. */
  aoRecusar(rejeicao: ComprovanteRecusado, args: Record<string, unknown>): Promise<void>;
  /** `agendar_consulta` lançou erro: o E2E reservado neste processo fica livre para a nova tentativa. */
  aoFalhar(aceito: ComprovanteAceito): Promise<void>;
}

/** O que o modelo lê quando o comprovante não passa: o pedido educado de outro, ou o fluxo antigo (a equipe confere). */
export function textoDaRecusaDoComprovante(r: ComprovanteRecusado, opcoes: Pick<OpcoesDaTrava, 'taxaEsperada' | 'pixKey' | 'pixHolder'> = {}): string {
  const naoMarcou =
    'A consulta NÃO foi marcada. NÃO chame agendar_consulta de novo neste turno e NÃO diga que está confirmada, agendada, reservada ou ' +
    'garantida, nem que o pagamento foi confirmado. ';
  if (r.destino === 'equipe') {
    return (
      `RECUSADO: não consegui conferir o comprovante que o paciente mandou (motivo técnico, NÃO cite ao paciente: ${r.motivo}). ${naoMarcou}` +
      `A equipe confere e confirma. Responda ao paciente só isto, com as suas palavras: "${RECADO_COMPROVANTE}"`
    );
  }
  const taxa = opcoes.taxaEsperada ? brl(opcoes.taxaEsperada) : 'a taxa de reserva';
  const chave = opcoes.pixKey?.trim();
  const titular = opcoes.pixHolder?.trim();
  const generico =
    'agradeça, diga que não conseguiu conferir direitinho e peça que ele envie de novo o comprovante, direto do app do banco ' +
    '(a tela inteira ou o PDF), com valor, favorecido, data e código da transação visíveis';
  const pedido =
    r.codigo === 'valor_menor'
      ? `agradeça, diga que o valor que apareceu no comprovante foi menor que a taxa de reserva de ${taxa} e peça que ele envie o comprovante do valor completo (foto ou PDF)`
      : (r.codigo === 'favorecido_diferente' || r.codigo === 'documento_diferente') && chave
        ? `agradeça, diga que o comprovante parece ser de um pagamento para outro destinatário e lembre que a chave Pix da clínica é ${chave}${titular ? ` (no nome de ${titular})` : ''}; peça que ele confira e envie o comprovante do pagamento para essa chave`
        : generico;
  return (
    `RECUSADO: o comprovante que o paciente mandou NÃO passou na conferência automática (motivo técnico, NÃO cite ao paciente: ${r.motivo}). ${naoMarcou}` +
    `Responda com as suas palavras, com educação e SEM acusar o paciente de nada (nem falar em fraude, erro dele ou suspeita): ${pedido}. A equipe também foi avisada.`
  );
}

/**
 * A decisão da trava, pura (o grafo executa; o runner do banco dourado usa a mesma para não prometer o que o grafo recusa).
 *
 * - Regra geral: comprovante esperando a equipe = a IA NÃO marca (só a equipe confirma por comprovante).
 * - Unidade com taxa de reserva (decisão do João, 03/11): a IA marca DEPOIS de o código aceitar o comprovante desta negociação
 *   (`turno.analise`, calculada com o histórico inteiro — `lib/comprovante-pix.ts`). Sem comprovante, "já paguei" só em texto,
 *   comprovante que não passou ou taxa não cadastrada → recusa; o que não dá para verificar vai para a equipe.
 */
export function decidirTrava(turno: TurnoDoComprovante, opcoes: OpcoesDaTrava = {}): DecisaoDaTrava {
  if (opcoes.exigePagamento) {
    const a = turno.analise;
    if (a?.aceito) return { libera: true, aceito: a.aceito };
    const rejeicao: ComprovanteRecusado | null = a?.falha
      ? a.falha
      : a && a.deOutraNegociacao > 0
        ? DE_OUTRA_NEGOCIACAO
        : turno.noTurno
          ? SEM_LEITURA_GUARDADA
          : null;
    if (!rejeicao) {
      return {
        libera: false,
        titulo: 'agendar_consulta recusado — reserva sem pagamento: nenhum comprovante da taxa lido na conversa',
        texto: RECUSA_SEM_COMPROVANTE_DA_TAXA,
      };
    }
    return {
      libera: false,
      titulo: `agendar_consulta recusado — reserva sem pagamento: comprovante não aceito (${rejeicao.codigo}) — ${rejeicao.motivo}`,
      texto: textoDaRecusaDoComprovante(rejeicao, opcoes),
      rejeicao,
    };
  }
  if (turno.pendente) {
    return {
      libera: false,
      titulo: '🧾 agendar_consulta recusado — comprovante: só a equipe confirma',
      texto: turno.noTurno ? RECUSA_DO_COMPROVANTE : RECUSA_AGUARDANDO_EQUIPE,
    };
  }
  return { libera: true };
}

/**
 * Quem pode marcar (`agendar_consulta`, só ela; `remarcar_consulta` é de quem já tem consulta, tem a sua própria
 * instância e não passa por aqui). Fica no grafo e não no prompt: prompt não segura o modelo (Olímpia 19/10, Canaã 24/10).
 * A regra está em `decidirTrava`.
 */
export function travarAgendamentoPorComprovante(
  tools: DynamicStructuredTool[],
  turno: TurnoDoComprovante,
  recorder: Pick<TraceRecorder, 'step'>,
  opcoes: OpcoesDaTrava = {},
): DynamicStructuredTool[] {
  for (const tool of tools) {
    if (tool.name !== 'agendar_consulta') continue;
    const original = tool.func.bind(tool);
    tool.func = async (args: unknown, ...resto: unknown[]) => {
      const d = decidirTrava(turno, opcoes);
      const ganchos = opcoes.ganchos;
      const avisarEquipe = (r: ComprovanteRecusado) =>
        ganchos?.aoRecusar(r, args as Record<string, unknown>).catch((err) => logger.warn({ err: String(err) }, 'comprovante: falha ao avisar a equipe da recusa'));
      if (!d.libera) {
        await recorder.step({ kind: 'ERROR', title: d.titulo, payload: { noTurno: turno.noTurno, valores: turno.valores ?? [], args } });
        if (d.rejeicao) await avisarEquipe(d.rejeicao);
        return d.texto;
      }
      if (!d.aceito || !ganchos) return original(args as never, ...(resto as never[]));

      const porTras = args as Record<string, unknown>;
      const antes = await ganchos.antes(d.aceito, porTras);
      if (!antes.libera) {
        await recorder.step({ kind: 'ERROR', title: antes.titulo, payload: { args, comprovante: resumoDaLeitura(d.aceito.dados) } });
        await avisarEquipe(antes.rejeicao);
        return antes.texto;
      }
      // O comprovante foi aceito: a forma é Pix antecipado e a ferramenta sabe (`pagoPorComprovante`) que não é para mandar a chave de novo.
      // O modelo não consegue escrever `pagoPorComprovante`: o zod do schema descarta o que não conhece (mesmo caminho do `remarcando`).
      let r: string;
      try {
        r = String(await original({ ...porTras, formaPagamento: 'pix_antecipado', pagoPorComprovante: true } as never, ...(resto as never[])));
      } catch (err) {
        await ganchos.aoFalhar(d.aceito);
        throw err;
      }
      turno.marcouPorComprovante = RESPOSTA_QUE_MARCA.test(r.trim());
      return ganchos.depois(d.aceito, porTras, r);
    };
  }
  return tools;
}

/**
 * A resposta final CITA a equipe, a recepção ou a clínica? Na consulta desmarcada isso basta para abrir a tarefa: adivinhar
 * "promessa" pelo texto (negação, modal, oração) falhou em frases comuns ("Pode deixar que a equipe vai te confirmar", "A
 * equipe, em até 1 hora, vai te confirmar"). Tarefa a mais custa 1 minuto; a menos deixa o paciente esperando uma ligação.
 */
export function citaEquipe(texto: string | null | undefined): boolean {
  return /\b(?:equipe|recepcao|clinica|time)\b/.test(normalizar(String(texto ?? '')));
}

/** Rajada de PDFs do mesmo comprovante (Bebedouro mandou 5 em 1 minuto) = uma tarefa; outro comprovante, mais tarde, outra. */
const JANELA_COMPROVANTE_MS = 15 * 60_000;

type Dedupe = { avisoRecente: typeof avisoRecente; marcarAviso: typeof marcarAviso };

/**
 * Tarefa para a equipe, aberta pelo código (não pela IA): vence em 1 hora, no responsável do cartão. Uma por
 * cartão e motivo a cada 24 h; só marca o aviso depois que o Kommo aceitou, para uma falha não calar a próxima.
 */
export async function abrirTarefaParaEquipe(args: {
  slug: string;
  unitId: string;
  leadId: number;
  kommo: Pick<KommoClient, 'createTask' | 'getLead'>;
  recorder: Pick<TraceRecorder, 'step'>;
  motivo: 'comprovante' | 'desmarcada' | 'insistiu_na_clinica' | 'cadastro_duplicado' | 'agenda_sem_conferir' | 'agenda_recusada' | 'conferir_extrato' | 'comprovante_recusado' | 'anexo_nao_lido' | 'sinal_pix_falhou' | 'sinal_pix_sem_registro' | 'sinal_incerto' | 'sinal_em_andamento' | 'confirmacao_sem_marcar';
  dedupe?: Dedupe;
  agora?: () => number;
  /** Avisa o João quando a tarefa não saiu: o paciente já ouviu "a equipe confirma em 1 hora". */
  alertar?: (texto: string) => Promise<unknown>;
  /** Texto extra da tarefa (ex.: o que foi lido). Função: recebe o nome do cartão, que a tarefa já lê do Kommo para o responsável. */
  detalhe?: string | ((nomeDoCartao: string | null) => string);
  /**
   * Entra na chave de deduplicação (`<chave>:<chaveExtra>`): a tarefa passa a ser "uma por cartão, motivo E isto". Quem promete
   * ao paciente uma resposta sobre UM horário usa o horário aqui — a tarefa de outro horário não cobre a promessa.
   */
  chaveExtra?: string;
  /**
   * Só `comprovante`, unidade com taxa de reserva: o comprovante foi aceito e a Sofia marca a consulta sozinha quando o paciente responder
   * (falta o nome, por exemplo). O texto de sempre manda a equipe «confirmá-la em até 1 h», o que lançaria a consulta em dobro.
   */
  semLancar?: boolean;
  /** Janela da deduplicação, no lugar da padrão do motivo (comprovante: 15 min). Quem avisa de um fato que não muda (o mesmo comprovante parado) usa uma longa. */
  janelaMs?: number;
}): Promise<'criada' | 'repetida' | 'falhou'> {
  const { slug, unitId, leadId, kommo, recorder, motivo } = args;
  const dedupe = args.dedupe ?? { avisoRecente, marcarAviso };
  const chaveBase = { comprovante: 'comprovante_so_equipe', desmarcada: 'consulta_desmarcada_afirmada', insistiu_na_clinica: 'taxa_insistiu_na_clinica', cadastro_duplicado: 'cadastro_possivel_duplicado', agenda_sem_conferir: 'agenda_horario_sem_conferir', agenda_recusada: 'agenda_marcacao_recusada', conferir_extrato: 'conferir_extrato', comprovante_recusado: 'comprovante_nao_aceito', anexo_nao_lido: 'anexo_nao_lido', sinal_pix_falhou: 'sinal_pix_falhou', sinal_pix_sem_registro: 'sinal_pix_sem_registro', sinal_incerto: 'sinal_incerto', sinal_em_andamento: 'sinal_em_andamento', confirmacao_sem_marcar: 'confirmacao_padronizada_sem_marcar' }[motivo];
  const chave = args.chaveExtra ? `${chaveBase}:${args.chaveExtra}` : chaveBase;
  try {
    if (await dedupe.avisoRecente(unitId, leadId, chave, args.janelaMs ?? (motivo === 'comprovante' || motivo === 'comprovante_recusado' || motivo === 'anexo_nao_lido' ? JANELA_COMPROVANTE_MS : undefined))) return 'repetida';
    let nome: string | null = null;
    let responsavel: number | undefined;
    try {
      const lead = await kommo.getLead(leadId);
      nome = lead?.name?.trim() || null;
      responsavel = lead?.responsible_user_id || undefined;
    } catch (err) {
      logger.warn({ err: String(err), leadId }, 'tarefa da equipe: sem o cartão (nome/responsável)');
    }
    const quem = nome ? ` · ${nome}` : '';
    const texto = {
      comprovante: args.semLancar
        ? `CONFERIR COMPROVANTE · ${slug}${quem} · o paciente mandou o comprovante da taxa: conferir no extrato se o Pix caiu. A IA não confirmou o pagamento. NÃO lance a consulta agora: a Sofia marca sozinha, e lançar por ela deixaria a consulta em dobro.`
        : `CONFERIR COMPROVANTE · ${slug}${quem} · o paciente mandou o comprovante: conferir se o pagamento caiu e, se a consulta ainda não estiver na franquia, confirmá-la em até 1 h. A IA não confirmou o pagamento.`,
      desmarcada: `CONFERIR CONSULTA · ${slug}${quem} · a consulta está DESMARCADA no CRM e o paciente respondeu como se estivesse marcada. A IA não confirmou: falar com ele e remarcar em até 1 h.`,
      insistiu_na_clinica: `FALAR COM O PACIENTE · ${slug}${quem} · reserva com taxa: ele já recebeu a chave Pix e INSISTE em pagar só na clínica. Sem o comprovante da taxa o horário NÃO está garantido: falar com ele em até 1 h.`,
      cadastro_duplicado: `CONFERIR CADASTRO · ${slug}${quem} · há outro cadastro na franquia com o MESMO telefone e nome parecido (talvez a mesma pessoa em dobro, talvez parente) que já tem consulta marcada. A IA NÃO juntou os cadastros nem usou o do outro: confirmar quem é e, se for a mesma pessoa, manter uma só consulta.`,
      // a clínica recusou a marcação duas vezes seguidas, ou não respondeu com clareza (a consulta pode existir): motivo e chave PRÓPRIOS (a chave de `agenda_sem_conferir` já podia estar marcada para o mesmo horário e calaria esta tarefa)
      agenda_recusada: `MARCAÇÃO RECUSADA · ${slug}${quem} · a clínica não aceitou, ou não confirmou com clareza, a marcação do horário que o paciente escolheu (veja o detalhe). A IA parou, não prometeu retorno nem prazo e passou a conversa para a equipe: conferir na agenda da clínica se a consulta existe (para não marcar em dobro) e falar com o paciente por aqui (a tarefa vence em 1 h).`,
      agenda_sem_conferir: `CONFERIR HORÁRIO · ${slug}${quem} · o paciente pediu um horário que aparece ocupado e a IA não conseguiu conferir se é a consulta DELE (cadastro em dobro ou a franquia não respondeu). A IA não marcou nem ofereceu outro horário e disse que a equipe confirma e responde por aqui: confirmar com ele (a tarefa vence em 1 h).`,
      // A frase inteira vem de quem abre (leva valor, nome e horário da consulta): ver comprovante-da-taxa.ts.
      conferir_extrato: `CONFERIR NO EXTRATO · ${slug}${quem} · consulta JÁ lançada pela IA com base no comprovante.`,
      anexo_nao_lido: `VER ANEXO · ${slug}${quem} · o paciente mandou uma imagem/PDF e o servidor NÃO conseguiu ler (download, visão ou tipo de arquivo que não lê). Pode ser o comprovante da taxa: abrir o anexo no Kommo; a IA não marca consulta sem ler o comprovante.`,
      sinal_pix_falhou: `ENVIAR O PIX DO SINAL · ${slug}${quem} · o paciente escolheu garantir a vaga com o sinal e a IA NÃO conseguiu gerar o Pix (link do Asaas). Disse a ele que a equipe envia o Pix em instantes: gerar a cobrança PIX do sinal no Asaas da unidade e mandar por aqui em até 1 h. NÃO é a chave fixa da clínica.`,
      sinal_pix_sem_registro: `CONFERIR O PIX DO SINAL · ${slug}${quem} · a IA gerou o link do sinal no Asaas e mandou ao paciente, mas o link NÃO ficou registrado no agente: a baixa automática não vai enxergar o pagamento. Conferir no Asaas da unidade se ele pagou (referência sofia-sinal:${slug}:<cartão>) e marcar «✓ Consulta pg antecipado» à mão.`,
      sinal_em_andamento: `SINAL EM ANDAMENTO · ${slug}${quem} · já existe um sinal em andamento para este cartão (outra geração, do comercial ou do Resgate, ainda está entregando o link ao paciente). NÃO envie outro Pix nem outro link. A IA disse que o sinal chega por aqui em instantes: só confira se ele não chegar.`,
      sinal_incerto: `CONFIRMAR O LINK DO SINAL · ${slug}${quem} · a InfinitePay não respondeu com clareza ao criar o link do sinal: ele PODE existir. A IA NÃO mandou link nem Pix e disse ao paciente que a equipe confirma em instantes. Confirmar o link no app da InfinitePay ANTES de cobrar de novo (o paciente nunca pode ficar com dois meios de pagar): se existir, mandar o mesmo link; se não existir, mandar o Pix do sinal.`,
      confirmacao_sem_marcar: `CONFERIR MARCAÇÃO · ${slug}${quem} · a IA escreveu a confirmação do agendamento («Agendado ✔ … dia e hora») SEM marcar na agenda. A mensagem NÃO foi enviada: o paciente recebeu o pedido para confirmar dia e horário, e a IA segue ligada e marca sozinha quando ele responder. NÃO marque agora. Veja a conversa e a agenda: se a IA já marcou, nada a fazer; se em 1 h não houver consulta marcada, marque na franquia e confirme ao paciente.`,
      comprovante_recusado: `VER COMPROVANTE · ${slug}${quem} · a IA NÃO aceitou o comprovante que o paciente mandou e pediu outro; a consulta NÃO foi marcada. Se ele disser que já pagou, conferir no extrato e lançar a consulta.`,
    }[motivo];
    const agora = args.agora ?? Date.now;
    const detalhe = typeof args.detalhe === 'function' ? args.detalhe(nome) : args.detalhe;
    const text = detalhe ? (motivo === 'conferir_extrato' ? `${detalhe} · ${slug}${quem}` : `${texto} ${detalhe}.`) : texto;
    const res = await kommo.createTask({ leadId, text, completeAt: Math.floor(agora() / 1000) + 3600, responsibleUserId: responsavel });
    await dedupe.marcarAviso(unitId, leadId, chave);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `🧾 Tarefa para a equipe (${motivo}) no lead ${leadId} (tarefa ${res?.id ?? '?'})`,
      payload: { leadId, taskId: res?.id ?? null, responsibleUserId: responsavel ?? null, text },
    });
    return 'criada';
  } catch (err) {
    const erro = err instanceof Error ? err.message : String(err);
    await recorder.step({
      kind: 'ERROR',
      title: `Falha ao abrir a tarefa da equipe (${motivo}): ${erro}`,
      payload: { leadId, motivo },
    });
    // Quem promete é o motivo. «horário»: a IA só promete se a tarefa saiu (senão foi instruída a NÃO prometer). «cadastro»: a
    // IA não promete nada por causa dela; só a equipe não saberá do cadastro em dobro. Os demais: o paciente já ouviu «em até 1 hora».
    const textoDaFalha: Partial<Record<typeof motivo, string>> = {
      agenda_recusada: `a tarefa «marcação recusada» NÃO saiu (lead ${leadId}): ${erro}. A IA passou a conversa para a equipe sem prometer prazo e a clínica não aceitou (ou não confirmou) a marcação: avisar a equipe à mão e conferir na agenda se a consulta existe.`,
      agenda_sem_conferir: `a tarefa de conferir o HORÁRIO NÃO saiu (lead ${leadId}): ${erro}. A IA foi instruída a não prometer retorno da equipe nesse caso; ainda assim o paciente ficou sem resposta sobre o horário: avisar a equipe à mão.`,
      cadastro_duplicado: `a tarefa de conferir o CADASTRO em dobro NÃO saiu (lead ${leadId}): ${erro}. A IA não prometeu nada por causa dela, mas a equipe não sabe do outro cadastro: avisar à mão.`,
      anexo_nao_lido: `a tarefa «ver anexo» (imagem/PDF que o servidor não conseguiu ler) não saiu (lead ${leadId}): ${erro}. O paciente pode ter mandado o comprovante e ninguém da equipe sabe: avisar à mão.`,
      confirmacao_sem_marcar: `a tarefa «conferir marcação» (a IA escreveu «Agendado ✔» sem marcar; a mensagem não saiu) não saiu (lead ${leadId}): ${erro}. O paciente pode ter escolhido horário e ninguém da equipe sabe: ver a conversa e a agenda à mão (a IA segue ligada e marca sozinha: NÃO marque na hora, só se em 1 h não houver consulta).`,
      comprovante_recusado: `a tarefa «ver comprovante» (comprovante NÃO aceito pela IA) não saiu (lead ${leadId}): ${erro}. O paciente foi convidado a mandar outro comprovante e a equipe não sabe do motivo: avisar à mão se ele insistir.`,
      sinal_pix_sem_registro: `a IA mandou o link do sinal (lead ${leadId}) que NÃO ficou registrado E a tarefa «conferir o Pix do sinal» NÃO saiu: ${erro}. Conferir no Asaas da unidade se o paciente pagou.`,
      sinal_em_andamento: `há um sinal em andamento (lead ${leadId}) e a tarefa «sinal em andamento» NÃO saiu: ${erro}. NÃO mande outro Pix; conferir se o paciente recebeu o link.`,
      sinal_incerto: `a IA NÃO mandou o link do sinal (lead ${leadId}) porque a InfinitePay não respondeu com clareza (o link PODE existir) E a tarefa «confirmar o link do sinal» NÃO saiu: ${erro}. Confirmar no app da InfinitePay antes de cobrar de novo.`,
      sinal_pix_falhou: `a IA NÃO gerou o Pix do sinal (lead ${leadId}) E a tarefa «enviar o Pix do sinal» NÃO saiu: ${erro}. O paciente escolheu o sinal e ninguém da equipe sabe: mandar o Pix à mão.`,
      conferir_extrato: `a IA MARCOU uma consulta pelo comprovante de Pix (lead ${leadId}) e a tarefa «conferir no extrato» NÃO saiu: ${erro}. Ninguém foi avisado de conferir o pagamento: conferir à mão.`,
    };
    await (args.alertar ?? enviarTelegramSofia)(
      `⚠️ ${slug} — ` +
        (textoDaFalha[motivo] ??
          `a IA disse ao paciente (lead ${leadId}) que a equipe confirma em até 1 hora, mas a tarefa NÃO saiu (${motivo}): ${erro}. Avisar a equipe à mão.`),
    ).catch(() => undefined);
    return 'falhou';
  }
}
