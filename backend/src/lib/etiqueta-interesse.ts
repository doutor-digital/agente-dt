/**
 * Etiqueta de INTERESSE em outra unidade, pela fala escrita do paciente (30/11/2026, Porto Nacional → GURUPI).
 *
 * Por que existe: a equipe pediu para separar os leads novos que querem ser atendidos em Gurupi.
 * Citar a cidade não é querer a unidade («moro em Gurupi», «não quero Gurupi»), então só o pedido CLARO ganha a etiqueta. TODO o resto que
 * cite a cidade, inclusive recusa, vira «pularia» na tela, para uma pessoa conferir: nada some em silêncio e, na dúvida, NÃO etiqueta.
 *
 * O que ela NUNCA faz: tirar ou trocar outra etiqueta, mexer em etapa ou campo, mandar mensagem, guardar ou registrar no log o texto do
 * paciente. Também não cria a etiqueta de propósito: só grava se ela JÁ existir. Mas a gravação é pelo nome (`tags_to_add`): se alguém a apagar
 * ou renomear entre a conferência e a gravação, o Kommo ainda pode recriá-la. A janela é curta, não zero.
 *
 * Só lead criado DEPOIS da última gravação do estado na tela de Automações (nada retroativo). Trocar de «Só no papel» para «Ligado» (ou
 * gravar o estado de novo) recomeça desse momento. Estado que veio só do `.env` não tem data: não faz nada.
 * Estado e data são lidos JUNTOS do banco no começo e de novo logo antes de gravar; se algo mudou, não grava e vai para conferência. Sobra uma
 * janela: trocar a chave entre essa última leitura e o fim do `addTag`, que pode esperar o freio do Kommo (até 60 s, ou mais se repetir). Não troque nem regrave a chave com mensagens chegando ou em deploy.
 *
 * Quem chama é o webhook, e não o `processAgent`: por ele também passam textos do painel e da Ponte. `ehFalaDoPaciente` exige
 * `type: incoming` ESCRITO no aviso do Kommo (o webhook aceita mensagem sem tipo; aqui não) e recusa autor da equipe ou robô. Cada mensagem é
 * lida sozinha: uma recusa mandada depois, em outra mensagem, não tira a etiqueta. Áudio e imagem não são lidos.
 *
 * Grafia errada ou emendada em outra palavra («Guripi», «GurupiTO») não é reconhecida.
 *
 * FORA, por enquanto: as unidades de apoio (`porto-resgate`). Lead novo que for atendido por elas não é etiquetado.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { ehEstado, estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { normalizarFrase } from './origem-texto-pronto.js';
import { createKommoClient, type KommoClient, type KommoLead } from '../services/kommo.service.js';

export const ID_ETIQUETA_INTERESSE = 'etiqueta-interesse';

export interface RegraDeInteresse {
  /** a etiqueta, com o nome que ela tem no Kommo */
  etiqueta: string;
  /** a cidade, já normalizada (minúscula, sem acento) e só com letras: entra nas expressões abaixo */
  cidade: string;
}

/** Unidade fora desta lista não tem regra: mesmo ligada na tela, nada acontece. */
export const REGRAS_DE_INTERESSE: Readonly<Record<string, RegraDeInteresse>> = {
  'doutor-hernia-porto': { etiqueta: 'GURUPI', cidade: 'gurupi' },
};

export const estadoDaEtiquetaInteresse = (slug: string, raw: string | undefined = process.env.ETIQUETA_INTERESSE_SLUGS): Estado =>
  estadoDaAutomacao(slug, ID_ETIQUETA_INTERESSE, raw);

// ── a leitura da fala (puro) ──────────────────────────────────────────────────────────────────────

/** `null` = a fala não cita a cidade. */
export type Leitura = 'interesse' | 'duvida' | null;

// Lista FECHADA para a MENSAGEM INTEIRA: um pedido conhecido e, em volta dele, só pedaço comprovadamente neutro. O resto vai para conferência.
// Não troque por lista de palavras proibidas: foi assim que «Quero atendimento em …? Não quero lá» e «Procuro trabalho. Vão ter unidade em …?»
// passaram como interesse. Antes de aumentar as listas, ponha no teste o que elas NÃO podem marcar.
const ABRE = '(?:(?:oi|ola|bom dia|boa tarde|boa noite|eu) )*';
const DESEJO = '(?:quero|queria|gostaria de|gostaria|prefiro|preferia)';
/** Servem para perguntar e para AFIRMAR («Obrigada, consigo atendimento em …» é recusa): só valem com «?» no próprio pedaço. */
const DESEJO_SE_PERGUNTA = '(?:posso|consigo|tem como|da para|da pra)';
/** Sem «o horário»: pode ser o de funcionamento. */
const COISA = '(?:(?:(?:uma|um|a|o) )?(?:consulta|atendimento|avaliacao|tratamento)|(?:um )?horario)';
/** A ação ou o serviço: sem uma palavra de atendimento, desejo + cidade é viagem («quero ir para …»). */
/** «fazer atendimento» fica fora: pode ser de quem quer trabalhar lá. */
const CUIDADO = `(?:(?:(?:marcar|agendar|ter) )?${COISA}|fazer (?:(?:uma|um|a|o) )?(?:consulta|avaliacao|tratamento)|ser atendid[oa]|(?:me )?(?:consultar|tratar)|marcar|agendar)`;
const NEUTRO = new RegExp(
  '^(?:(?:(?:oi|ola|bom dia|boa tarde|boa noite|tudo bem|por favor|obrigad[oa])(?: |$))+' +
    '|(?:eu )?(?:(?:estou|to) com|tenho|sinto) (?:muita )?(?:dor|dores|hernia|hernia de disco)(?: (?:na|nas) (?:coluna|costas|lombar))?)$',
);
/**
 * A normalização apaga o que não é letra nem número, e isso pode inverter o sentido (✗, 👎, «:(», aspas, riscado). Também é lista FECHADA:
 * letra, número, espaço, quebra de linha e `.,!?` (mais os emojis de cortesia, com tom de pele); hífen e barra só ENTRE letras («…-TO»),
 * senão «;-;» passaria. Qualquer outro sinal = conferência.
 * Vale sobre o texto em NFC: o acento comum vira uma letra só, e o risco combinante (U+0336) sobra e é pego.
 */
const SINAL_ESTRANHO = /[^\p{L}\p{N} \u00A0\r\n.,!?/-]|(?<!\p{L})[/-]|[/-](?!\p{L})/u;
const EMOJI_DE_CORTESIA = /[🙏😊🙂👋][\u{1F3FB}-\u{1F3FF}]?\uFE0F?/gu;

/** Invisíveis (também os que o Unicode chama de letra, como U+3164), emojis e tons de pele. */
const INVISIVEIS = '[\\p{Cf}\\u115F\\u1160\\u3164\\uFFA0\\p{Extended_Pictographic}\\u{1F3FB}-\\u{1F3FF}]*';

interface Expressoes {
  cita: RegExp;
  /** o nome com invisível ou emoji ENTRE as letras; só serve para mandar para conferência */
  citaEscondida: RegExp;
  /** vale com ou sem «?» */
  pedido: RegExp;
  /** também serve para AFIRMAR («sim, vocês atendem em …», «já tem clínica em …»): só vale com «?» no próprio pedaço */
  pedidoSePergunta: RegExp;
}

/** Montadas uma vez por cidade: uma mensagem com milhares de pedaços não pode prender o processo. */
const expressoesPorCidade = new Map<string, Expressoes>();
function expressoes(cidade: string): Expressoes {
  const guardada = expressoesPorCidade.get(cidade);
  if (guardada) return guardada;
  const inteiro = (...opcoes: string[]) => new RegExp(`^${ABRE}(?:${opcoes.join('|')})(?: (?:to|tocantins))?(?: por favor)?$`);
  const nome = `(?:nova )?(?:unidade|clinica) (?:nova )?(?:(?:de|do|da|em) )?${cidade}`;
  /** «há uma clínica lá?» */
  const existe = `(?:em ${cidade}|(?:(?:em|na|a|uma) )?${nome})`;
  /**
   * «ser atendido NA clínica»: sem «uma» nem falta de artigo («quero uma clínica em …» pode ser quem quer abrir uma) e sem «da» («o horário da
   * clínica» pode ser o de funcionamento).
   */
  const naUnidade = `(?:na|para a|pra) ${nome}`;
  const emCuidado = (verbo: string) => `${verbo} ${CUIDADO} (?:(?:em|para|pra) ${cidade}|${naUnidade})`;
  const irNa = (verbo: string) => `${verbo} ir (?:na|a|para a|pra) ${nome}`;
  const nova: Expressoes = {
    // só LETRA emenda a palavra: com `\b`, um número colado («Gurupi2026», «1️⃣Gurupi») escondia a cidade
    cita: new RegExp(`(?<![a-z])${cidade}(?![a-z])`),
    citaEscondida: new RegExp(`(?<![a-z])${[...cidade].join(INVISIVEIS)}(?![a-z])`, 'u'),
    pedido: inteiro(
      emCuidado(DESEJO),
      irNa(DESEJO),
      // curtas, escritas uma a uma: só com «em» ou «na unidade» (com «para» pode ser viagem)
      `(?:quero|queria|prefiro|preferia) (?:em ${cidade}|na ${nome})`,
      `(?:tenho interesse|estou interessad[oa]) (?:em ${cidade}|na ${nome})`,
      `(?:(?:quero|queria|gostaria de) saber )?(?:quando|que dia|qual dia) (?:abre|inaugura|(?:vai|vao) (?:abrir|inaugurar)) ${existe}`,
    ),
    pedidoSePergunta: inteiro(
      emCuidado(DESEJO_SE_PERGUNTA),
      irNa(DESEJO_SE_PERGUNTA),
      `(?:(?:voces?|vcs?|ja) ){0,3}(?:(?:atendem|atende) ${existe}|(?:tem|tera|vai ter|vao ter) (?:(?:atendimento|consulta) em ${cidade}|(?:(?:a|uma) )?${nome}))`,
    ),
  };
  expressoesPorCidade.set(cidade, nova);
  return nova;
}

/**
 * A fala inteira: `interesse` só se houver pedido claro e, em volta dele, só pedaços neutros. Qualquer outra coisa que cite a cidade é dúvida.
 * Não existe «recusa certa» de propósito: sem a vírgula, «não quero em …» pode ser «não, quero em …», e uma recusa descartada não deixaria rastro.
 */
export function lerInteresse(fala: unknown, cidade: string): Leitura {
  const e = expressoes(cidade);
  // emoji vira ESPAÇO, nunca nada: «Gurupi🙏Obrigada» não pode virar uma palavra só e esconder a cidade
  const texto = String(fala ?? '').normalize('NFC').replace(EMOJI_DE_CORTESIA, ' ');
  if (!e.cita.test(normalizarFrase(texto))) {
    // a cidade só aparece sem o que foi posto entre as letras ou com letra estilizada: confere, mas nunca lê pedido nessa cópia
    const limpo = String(fala ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    return e.citaEscondida.test(limpo) ? 'duvida' : null;
  }
  if (SINAL_ESTRANHO.test(texto)) return 'duvida';
  let temPedido = false;
  // cada pedaço com a pontuação que o fecha (mesmo com espaço no meio): é ela que diz se ELE é pergunta
  for (const [, trecho, fim] of texto.matchAll(/([^.!?,\r\n]+)([.!?,\r\n][.!?,  \r\n]*)?/g)) {
    const p = normalizarFrase(trecho);
    if (!p || NEUTRO.test(p)) continue;
    if (!e.pedido.test(p) && !((fim ?? '').includes('?') && e.pedidoSePergunta.test(p))) return 'duvida';
    temPedido = true;
  }
  return temPedido ? 'interesse' : 'duvida';
}

/** A mensagem veio mesmo do paciente? Sem tipo escrito, ou com autor da equipe ou robô, não vale. */
export function ehFalaDoPaciente(msg: { type?: string | null; author?: { type?: string | null } | null } | null | undefined): boolean {
  if (msg?.type !== 'incoming') return false;
  return !['user', 'internal', 'bot'].includes((msg.author?.type ?? '').toLowerCase());
}

// ── a automação ───────────────────────────────────────────────────────────────────────────────────

export type UnidadeDoInteresse = Pick<Unit, 'id' | 'slug'>;
export type KommoDoInteresse = Pick<KommoClient, 'getLead' | 'buscarEtiquetas' | 'addTag'>;

export interface Ativacao {
  estado: Estado;
  desde: Date;
}

export interface DepsDoInteresse {
  estado(slug: string): Estado;
  /** estado e data da última gravação na tela, lidos JUNTOS do banco (a memória pode estar atrasada); `null` = nunca foi gravado */
  ativacao(unitId: string): Promise<Ativacao | null>;
  kommo(unit: UnidadeDoInteresse): KommoDoInteresse;
  simular: typeof registrarSimulacao;
}

export const depsReais: DepsDoInteresse = {
  estado: (slug) => estadoDaEtiquetaInteresse(slug),
  async ativacao(unitId) {
    const linha = await prisma.unitAutomacao.findUnique({
      where: { unitId_automacao: { unitId, automacao: ID_ETIQUETA_INTERESSE } },
      select: { estado: true, atualizadoEm: true },
    });
    return linha && ehEstado(linha.estado) ? { estado: linha.estado, desde: linha.atualizadoEm } : null;
  },
  kommo: (unit) => createKommoClient(unit as Unit),
  simular: registrarSimulacao,
};

const semCaixaNemAcento = (nome: string): string => nome.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** O nome exato vence. Sem ele, só vale diferença de maiúscula ou acento (nunca de símbolo); mais de uma opção = `ambigua`. Sem nome = ignorada. */
function acharEtiqueta(lista: ReadonlyArray<{ name?: unknown }>, alvo: string): string | 'ambigua' | null {
  const nomes = lista.map((t) => t.name).filter((n): n is string => typeof n === 'string');
  if (nomes.includes(alvo)) return alvo;
  const parecidas = [...new Set(nomes.filter((n) => semCaixaNemAcento(n) === semCaixaNemAcento(alvo)))];
  if (parecidas.length > 1) return 'ambigua';
  return parecidas[0] ?? null;
}

export type ResultadoDoInteresse =
  | 'desligada'
  | 'sem-regra'
  | 'ignorada'
  | 'nao-cita'
  | 'em-curso'
  | 'sem-data'
  | 'ativacao-mudou'
  | 'lead-ilegivel'
  | 'lead-antigo'
  | 'ja-tem'
  | 'duvida'
  | 'etiqueta-nao-existe'
  | 'etiqueta-ambigua'
  | 'seco'
  | 'etiquetou'
  | 'erro';

/**
 * PEDIDO e DÚVIDA andam separados, de propósito: numa fila só, um apagava o outro (a recusa no meio de um pedido sumia sem registro).
 *  - dúvida (recusa inclusive): só lê o cartão e registra a linha de conferência, MESMO que ele já tenha a etiqueta. Não espera, não grava
 *    etiqueta e não faz ninguém tentar de novo.
 *  - pedido: um por cartão de cada vez. Se outro pedido chega durante a tentativa e ela falha, tenta de novo (uma vez por leva: sem laço).
 */
const pedidosEmCurso = new Map<string, { outroPedido: boolean }>();

const ehFalha = (r: ResultadoDoInteresse): boolean => r === 'erro' || r === 'lead-ilegivel';

/** Chamada a cada mensagem recebida. Nunca lança e ninguém espera por ela. Desligada ou sem citar a cidade: nenhuma consulta ao Kommo. */
export async function aplicarEtiquetaDeInteresse(
  args: { unit: UnidadeDoInteresse; leadId: number; texto: string },
  deps: DepsDoInteresse = depsReais,
): Promise<ResultadoDoInteresse> {
  const { unit, leadId, texto } = args;
  try {
    const regra = Object.hasOwn(REGRAS_DE_INTERESSE, unit.slug) ? REGRAS_DE_INTERESSE[unit.slug] : undefined;
    if (!regra) return 'sem-regra';
    if (deps.estado(unit.slug) === 'desligado') return 'desligada';
    if (!Number.isFinite(leadId) || leadId <= 0) return 'ignorada';
    const leitura = lerInteresse(texto, regra.cidade);
    if (leitura === null) return 'nao-cita';

    const c: Contexto = { regra, unit, leadId, deps };
    const r = leitura === 'duvida' ? await tentar(c, registrarDuvida) : await tratarPedido(c);
    // o paciente pode não citar a cidade de novo: o que ficou sem resposta do Kommo não pode sumir só no log
    if (ehFalha(r) && deps.estado(unit.slug) !== 'desligado') {
      // alvo próprio: uma linha de dúvida da última hora, com a mesma chave, esconderia a falha
      anotar(c, `${regra.etiqueta} (falha)`, 'não deu para concluir (falha ao ler ou gravar): conferir se o lead é novo, a conversa toda e se a etiqueta já está no cartão');
    }
    return r;
  } catch (err) {
    return avisarErro(unit, leadId, err);
  }
}

interface Contexto {
  regra: RegraDeInteresse;
  unit: UnidadeDoInteresse;
  leadId: number;
  deps: DepsDoInteresse;
}

/** Uma linha «pularia» na tela. Vale em seco e ligado, e nunca leva o texto do paciente. */
function anotar({ unit, leadId, deps }: Contexto, alvo: string, motivo: string, noCartao?: string): void {
  deps.simular(unit, ID_ETIQUETA_INTERESSE, { leadId, acao: 'pularia', alvo, motivo, ...(noCartao ? { noCartao } : {}) });
}

function avisarErro(unit: UnidadeDoInteresse, leadId: number, err: unknown): 'erro' {
  logger.warn({ unit: unit.slug, leadId, err: String(err) }, `${ID_ETIQUETA_INTERESSE}: falhou nesta tentativa (se for a última, vai para conferência; o pedido não é refeito sozinho)`);
  return 'erro';
}

async function tratarPedido(c: Contexto): Promise<ResultadoDoInteresse> {
  const dono = `${c.unit.id}|${c.leadId}`;
  const aberto = pedidosEmCurso.get(dono);
  if (aberto) {
    aberto.outroPedido = true;
    return 'em-curso';
  }
  const vez = { outroPedido: false };
  pedidosEmCurso.set(dono, vez);
  try {
    for (;;) {
      vez.outroPedido = false;
      const r = await tentar(c, aplicarPedido);
      // sem `await` entre ler `outroPedido` e soltar a vez: nenhum pedido cai no meio
      if (!ehFalha(r) || !vez.outroPedido) return r;
    }
  } finally {
    pedidosEmCurso.delete(dono);
  }
}

type Passo = (c: Contexto, lead: KommoLead, kommo: KommoDoInteresse, noComeco: Ativacao) => Promise<ResultadoDoInteresse>;

/** Uma tentativa, que nunca lança. Lê a ativação no banco e só segue com cartão novo. */
async function tentar(c: Contexto, seguir: Passo): Promise<ResultadoDoInteresse> {
  const { unit, leadId, deps } = c;
  const base = { unit: unit.slug, leadId };
  try {
    if (deps.estado(unit.slug) === 'desligado') return 'desligada';
    const noComeco = await deps.ativacao(unit.id);
    if (!noComeco) {
      logger.warn(base, `${ID_ETIQUETA_INTERESSE}: sem data de ativação (ligue pela tela de Automações): nada feito`);
      return 'sem-data';
    }
    if (noComeco.estado === 'desligado') return 'desligada';
    const kommo = deps.kommo(unit);
    const lead = await kommo.getLead(leadId);
    // o Kommo pode responder vazio (204). Sem `created_at` válido (em segundos) não dá para provar que o lead é novo: não grava, mas avisa
    const criado = lead?.created_at;
    if (typeof criado !== 'number' || !Number.isFinite(criado) || criado <= 0) {
      logger.warn(base, `${ID_ETIQUETA_INTERESSE}: não consegui ler o cartão ou a data de criação dele: nada feito`);
      return 'lead-ilegivel';
    }
    if (criado * 1000 < noComeco.desde.getTime()) return 'lead-antigo';
    // a chave pode ter mudado enquanto o Kommo respondia
    if (deps.estado(unit.slug) === 'desligado') return 'desligada';
    return await seguir(c, lead, kommo, noComeco);
  } catch (err) {
    return avisarErro(unit, leadId, err);
  }
}

async function registrarDuvida(c: Contexto, lead: KommoLead): Promise<ResultadoDoInteresse> {
  anotarConferencia(c, lead, 'o paciente citou a cidade sem um pedido claro, ou recusou: ler a conversa toda e ver se o cartão já tem a etiqueta (ela não sai sozinha)');
  return 'duvida';
}

/** Alvo próprio: a tela guarda uma linha por cartão e alvo, e a conferência não pode apagar um «etiquetaria». */
function anotarConferencia(c: Contexto, lead: KommoLead, motivo: string): void {
  // `noCartao` muda quando a etiqueta entra: uma recusa depois dela atualiza a linha, mesmo dentro da hora em que a tela ignora repetição
  const noCartao = acharEtiqueta(lead._embedded?.tags ?? [], c.regra.etiqueta) ? 'com a etiqueta' : 'sem a etiqueta';
  anotar(c, `${c.regra.etiqueta} (conferir)`, motivo, noCartao);
}

async function aplicarPedido(c: Contexto, lead: KommoLead, kommo: KommoDoInteresse, noComeco: Ativacao): Promise<ResultadoDoInteresse> {
  const { regra, unit, leadId, deps } = c;
  const base = { unit: unit.slug, leadId, etiqueta: regra.etiqueta };
  // no cartão, qualquer uma das parecidas (inclusive as duas) já é a marca
  if (acharEtiqueta(lead._embedded?.tags ?? [], regra.etiqueta)) return 'ja-tem';

  const achada = acharEtiqueta(await kommo.buscarEtiquetas(regra.etiqueta), regra.etiqueta);
  // `addTag` corta o espaço das pontas: gravar «GURUPI » mandaria «GURUPI», e o Kommo poderia criar outra
  const daConta = achada !== null && achada !== achada.trim() ? null : achada;
  if (daConta === null || daConta === 'ambigua') {
    const motivo =
      daConta === null
        ? 'a etiqueta não existe nesta conta do Kommo (ou tem espaço no começo ou no fim do nome)'
        : 'há mais de uma etiqueta parecida e nenhuma com o nome exato nesta conta do Kommo';
    logger.warn(base, `${ID_ETIQUETA_INTERESSE}: ${motivo}: nada feito`);
    // também com a chave ligada: a etiqueta pode ter sido renomeada ou apagada, e o pedido claro não pode sumir da tela
    anotar(c, regra.etiqueta, `pedido claro, mas ${motivo}`);
    return daConta === null ? 'etiqueta-nao-existe' : 'etiqueta-ambigua';
  }

  // ÚLTIMA espera antes de gravar: estado e data de agora, juntos, têm de ser os do começo. Só comparar o estado deixava passar
  // ligado → … → ligado, que recomeça a data e marcaria um lead anterior à ativação.
  const agora = await deps.ativacao(unit.id);
  const memoria = deps.estado(unit.slug);
  if (!agora || agora.estado === 'desligado' || memoria === 'desligado') return 'desligada';
  if (agora.estado !== noComeco.estado || agora.desde.getTime() !== noComeco.desde.getTime() || (agora.estado === 'ligado' && memoria !== 'ligado')) {
    anotarConferencia(c, lead, 'pedido claro, mas a chave mudou durante a análise: conferir se o lead é novo para a ativação atual');
    return 'ativacao-mudou';
  }
  if (agora.estado === 'seco') {
    deps.simular(unit, ID_ETIQUETA_INTERESSE, { leadId, acao: 'etiquetaria', alvo: regra.etiqueta, motivo: 'pedido claro de atendimento na cidade' });
    return 'seco';
  }
  // daqui até o `addTag` não pode entrar nenhum `await`
  await kommo.addTag({ leadId, tag: daConta });
  logger.info(base, `${ID_ETIQUETA_INTERESSE}: etiqueta aplicada`);
  return 'etiquetou';
}
