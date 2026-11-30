/**
 * Etiqueta de INTERESSE em outra unidade, pela fala escrita do paciente (30/11/2026, Porto Nacional → GURUPI).
 *
 * Por que existe: Porto encerra e Gurupi inaugura depois; os leads novos que querem ser atendidos em Gurupi precisam ficar separados.
 * Citar a cidade não é querer a unidade («moro em Gurupi», «não quero Gurupi»), então só o pedido CLARO ganha a etiqueta. O que cita a
 * cidade sem dar certeza vira «pularia» na tela, para uma pessoa conferir. Na dúvida, NÃO etiqueta.
 *
 * O que ela NUNCA faz: criar a etiqueta na conta (o `tags_to_add` do Kommo criaria: aqui ela precisa JÁ existir), tirar ou trocar outra
 * etiqueta, mexer em etapa ou campo, mandar mensagem, guardar ou registrar no log o texto do paciente.
 *
 * Só lead criado DEPOIS da última gravação do estado na tela de Automações (nada retroativo). Trocar de «Só no papel» para «Ligado» (ou
 * gravar o estado de novo) recomeça desse momento. Estado que veio só do `.env` não tem data: não faz nada.
 *
 * Quem chama é o webhook, e não o `processAgent`: por ele também passam textos do painel e da Ponte. `ehFalaDoPaciente` exige
 * `type: incoming` ESCRITO no aviso do Kommo (o webhook aceita mensagem sem tipo; aqui não) e recusa autor da equipe ou robô. Cada mensagem é
 * lida sozinha: uma recusa mandada depois, em outra mensagem, não tira a etiqueta. Áudio e imagem não são lidos.
 *
 * FORA, por enquanto: as unidades de apoio (`porto-resgate`). Lead novo que for atendido por elas não é etiquetado.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { normalizarFrase } from './origem-texto-pronto.js';
import { createKommoClient, type KommoClient } from '../services/kommo.service.js';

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
export type Leitura = 'interesse' | 'sem-interesse' | 'duvida' | null;

// Lista FECHADA para a MENSAGEM INTEIRA: um pedido conhecido e, em volta dele, só pedaço comprovadamente neutro. O resto vai para conferência.
// Não troque por lista de palavras proibidas: foi assim que «Quero atendimento em …? Não quero lá» e «Procuro trabalho. Vão ter unidade em …?»
// passaram como interesse. Antes de aumentar as listas, ponha no teste o que elas NÃO podem marcar.
const ABRE = '(?:(?:oi|ola|bom dia|boa tarde|boa noite|eu|sim) )*';
const DESEJO = '(?:quero|queria|gostaria de|gostaria|prefiro|preferia)';
/** Servem para perguntar e para AFIRMAR («Obrigada, consigo atendimento em …» é recusa): só valem com «?» no próprio pedaço. */
const DESEJO_SE_PERGUNTA = '(?:posso|consigo|tem como|da para|da pra)';
const COISA = '(?:(?:uma|um|a|o) )?(?:consulta|atendimento|avaliacao|tratamento|horario)';
/** A ação ou o serviço: sem uma palavra de atendimento, desejo + cidade é viagem («quero ir para …»). */
const CUIDADO = `(?:(?:(?:marcar|agendar|fazer|ter) )?${COISA}|ser atendid[oa]|(?:me )?(?:consultar|tratar)|marcar|agendar)`;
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

type Pedaco = 'pedido' | 'recusa' | 'neutro' | 'outro';

/** `pergunta` = este pedaço termina com «?». Um «?» em outro pedaço («tudo bem?») não conta. */
function lerPedaco(p: string, pergunta: boolean, cidade: string): Pedaco {
  if (NEUTRO.test(p)) return 'neutro';
  const unidade = `(?:(?:em|na|da|a|uma|para a|pra) )?(?:nova )?(?:unidade|clinica) (?:nova )?(?:(?:de|do|da|em) )?${cidade}`;
  const inteiro = (miolo: string) => new RegExp(`^${ABRE}(?:${miolo})(?: (?:to|tocantins))?(?: por favor)?$`).test(p);
  const emCuidado = (verbo: string) => `${verbo} ${CUIDADO} (?:(?:em|para|pra) ${cidade}|${unidade})`;
  const temLa = `(?:(?:atendem|atende) (?:em ${cidade}|${unidade})|(?:tem|tera|vai ter|vao ter) (?:(?:atendimento|consulta) em ${cidade}|${unidade}))`;
  const pedido = [
    emCuidado(DESEJO),
    `${DESEJO} (?:ir )?${unidade}`,
    // curtas, escritas uma a uma: só com «em» (com «para» pode ser viagem)
    `(?:quero|queria|prefiro|preferia) em ${cidade}`,
    `(?:tenho interesse|estou interessad[oa]) (?:em ${cidade}|${unidade})`,
    // sem «vocês», «já tem clínica em …» pode ser quem já se trata lá
    `(?:ja )?(?:voces|vcs|vc) (?:ja )?${temLa}`,
    `(?:(?:quero|queria|gostaria de) saber )?(?:quando|que dia|qual dia) (?:abre|inaugura|(?:vai|vao) (?:abrir|inaugurar)) (?:em ${cidade}|${unidade})`,
  ];
  if (pergunta) pedido.push(emCuidado(DESEJO_SE_PERGUNTA), `${DESEJO_SE_PERGUNTA} (?:ir )?${unidade}`, `(?:ja )?${temLa}`);
  if (pedido.some(inteiro)) return 'pedido';
  if (inteiro(`nao (?:quero|queria|prefiro|tenho interesse) (?:${CUIDADO} )?(?:(?:em|para|pra) )?${cidade}`) || inteiro(`nao em ${cidade}`)) return 'recusa';
  return 'outro';
}

/** A fala inteira. Certeza só com UM tipo de resposta (pedido ou recusa) e nada além de pedaços neutros; o resto é dúvida. */
export function lerInteresse(fala: unknown, cidade: string): Leitura {
  const texto = String(fala ?? '');
  if (!new RegExp(`\\b${cidade}\\b`).test(normalizarFrase(texto))) return null;
  if (SINAL_ESTRANHO.test(texto.normalize('NFC').replace(EMOJI_DE_CORTESIA, ''))) return 'duvida';
  const tipos = new Set(
    // cada pedaço com a pontuação que o fecha: é ela que diz se ELE é pergunta
    [...texto.matchAll(/([^.!?,\r\n]+)([.!?,\r\n]*)/g)]
      .map(([, trecho, fim]) => ({ p: normalizarFrase(trecho), pergunta: fim.includes('?') }))
      .filter(({ p }) => p)
      .map(({ p, pergunta }) => lerPedaco(p, pergunta, cidade)),
  );
  tipos.delete('neutro');
  if (tipos.size !== 1) return 'duvida';
  if (tipos.has('pedido')) return 'interesse';
  // «Não em …?» pode ser uma pergunta
  return tipos.has('recusa') && !texto.includes('?') ? 'sem-interesse' : 'duvida';
}

/** A mensagem veio mesmo do paciente? Sem tipo escrito, ou com autor da equipe ou robô, não vale. */
export function ehFalaDoPaciente(msg: { type?: string | null; author?: { type?: string | null } | null } | null | undefined): boolean {
  if (msg?.type !== 'incoming') return false;
  return !['user', 'internal', 'bot'].includes((msg.author?.type ?? '').toLowerCase());
}

// ── a automação ───────────────────────────────────────────────────────────────────────────────────

export type UnidadeDoInteresse = Pick<Unit, 'id' | 'slug'>;
export type KommoDoInteresse = Pick<KommoClient, 'getLead' | 'buscarEtiquetas' | 'addTag'>;

export interface DepsDoInteresse {
  estado(slug: string): Estado;
  /** quando o estado foi gravado na tela; `null` = nunca foi */
  ativadaEm(unitId: string): Promise<Date | null>;
  kommo(unit: UnidadeDoInteresse): KommoDoInteresse;
  simular: typeof registrarSimulacao;
}

export const depsReais: DepsDoInteresse = {
  estado: (slug) => estadoDaEtiquetaInteresse(slug),
  async ativadaEm(unitId) {
    const linha = await prisma.unitAutomacao.findUnique({
      where: { unitId_automacao: { unitId, automacao: ID_ETIQUETA_INTERESSE } },
      select: { atualizadoEm: true },
    });
    return linha?.atualizadoEm ?? null;
  },
  kommo: (unit) => createKommoClient(unit as Unit),
  simular: registrarSimulacao,
};

export type ResultadoDoInteresse =
  | 'desligada'
  | 'sem-regra'
  | 'ignorada'
  | 'nao-cita'
  | 'sem-interesse'
  | 'em-curso'
  | 'sem-data'
  | 'lead-ilegivel'
  | 'lead-antigo'
  | 'ja-tem'
  | 'duvida'
  | 'etiqueta-nao-existe'
  | 'seco'
  | 'etiquetou'
  | 'erro';

type Certeza = 'interesse' | 'duvida';
/**
 * `unidade|lead` sendo tratado agora e o que chegou nesse meio-tempo. Uma mensagem por vez (a rajada não grava duas vezes), mas nada se perde:
 * quem chega fica em `pendente`, e o pedido claro vence a dúvida, inclusive o que falhou: a nova tentativa continua sendo de pedido.
 */
const emCurso = new Map<string, { pendente: Certeza | null }>();
/** Depois destes desfechos ainda vale tratar o que ficou pendente; os outros já resolveram o cartão ou não mudam com outra fala. */
const AINDA_VALE: readonly ResultadoDoInteresse[] = ['duvida', 'erro', 'lead-ilegivel'];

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
    if (leitura === 'sem-interesse') return 'sem-interesse';

    const dono = `${unit.id}|${leadId}`;
    const aberto = emCurso.get(dono);
    if (aberto) {
      if (aberto.pendente !== 'interesse') aberto.pendente = leitura;
      return 'em-curso';
    }
    const vez: { pendente: Certeza | null } = { pendente: null };
    emCurso.set(dono, vez);
    try {
      let atual: Certeza = leitura;
      for (;;) {
        const r = await tentar(atual, regra, unit, leadId, deps);
        const falhou = r === 'erro' || r === 'lead-ilegivel';
        const proxima: Certeza | null = vez.pendente;
        vez.pendente = null;
        if (proxima === null || !AINDA_VALE.includes(r) || (r === 'duvida' && proxima === 'duvida')) {
          // o paciente pode não citar a cidade de novo: o que ficou sem resposta do Kommo não pode sumir só no log
          if (falhou && deps.estado(unit.slug) !== 'desligado') {
            deps.simular(unit, ID_ETIQUETA_INTERESSE, {
              leadId,
              acao: 'pularia',
              alvo: `${regra.etiqueta} (falha)`, // alvo próprio: uma dúvida da última hora, com a mesma chave, esconderia a falha
              motivo: 'não deu para concluir (falha ao ler ou gravar): conferir se o lead é novo, a conversa e se a etiqueta já está no cartão',
            });
          }
          return r;
        }
        // só repete com mensagem pendente (sem laço); o pedido que falhou não pode virar dúvida
        if (!(falhou && atual === 'interesse')) atual = proxima;
      }
    } finally {
      // sem `await` entre ler o `pendente` e soltar a vez: nenhuma mensagem cai no meio
      emCurso.delete(dono);
    }
  } catch (err) {
    return avisarErro(unit, leadId, err);
  }
}

function avisarErro(unit: UnidadeDoInteresse, leadId: number, err: unknown): 'erro' {
  logger.warn({ unit: unit.slug, leadId, err: String(err) }, `${ID_ETIQUETA_INTERESSE}: erro, pulei (a próxima fala que citar a cidade tenta de novo)`);
  return 'erro';
}

/** Uma tentativa, que nunca lança (a falha de uma não pode descartar a pendente). Relê a chave: ela pode ter mudado na espera. */
async function tentar(leitura: Certeza, regra: RegraDeInteresse, unit: UnidadeDoInteresse, leadId: number, deps: DepsDoInteresse): Promise<ResultadoDoInteresse> {
  try {
    const estado = deps.estado(unit.slug);
    if (estado === 'desligado') return 'desligada';
    return await processar(estado, leitura, regra, unit, leadId, deps);
  } catch (err) {
    return avisarErro(unit, leadId, err);
  }
}

async function processar(
  estado: Estado,
  leitura: Certeza,
  regra: RegraDeInteresse,
  unit: UnidadeDoInteresse,
  leadId: number,
  deps: DepsDoInteresse,
): Promise<ResultadoDoInteresse> {
  const base = { unit: unit.slug, leadId, etiqueta: regra.etiqueta };
  const desde = await deps.ativadaEm(unit.id);
  if (!desde) {
    logger.warn(base, `${ID_ETIQUETA_INTERESSE}: sem data de ativação (ligue pela tela de Automações): nada feito`);
    return 'sem-data';
  }

  const kommo = deps.kommo(unit);
  const lead = await kommo.getLead(leadId);
  // o Kommo pode responder vazio (204). Sem `created_at` (em segundos) não dá para provar que o lead é novo: não grava, mas avisa
  if (!lead?.created_at) {
    logger.warn(base, `${ID_ETIQUETA_INTERESSE}: não consegui ler o cartão ou a data de criação dele: nada feito`);
    return 'lead-ilegivel';
  }
  if (lead.created_at * 1000 < desde.getTime()) return 'lead-antigo';
  const alvo = normalizarFrase(regra.etiqueta);
  if ((lead._embedded?.tags ?? []).some((t) => normalizarFrase(t.name) === alvo)) return 'ja-tem';

  if (leitura === 'duvida') {
    // outro `alvo`: a tela guarda uma linha por cartão e alvo, e a dúvida não pode apagar um «etiquetaria». Vale em seco e ligado.
    deps.simular(unit, ID_ETIQUETA_INTERESSE, {
      leadId,
      acao: 'pularia',
      alvo: `${regra.etiqueta} (conferir)`,
      motivo: 'o paciente citou a cidade, mas sem um pedido claro de atendimento lá: conferir a conversa',
    });
    return 'duvida';
  }

  const daConta = (await kommo.buscarEtiquetas(regra.etiqueta)).find((t) => normalizarFrase(t.name) === alvo);
  if (!daConta) {
    logger.warn(base, `${ID_ETIQUETA_INTERESSE}: a etiqueta não existe na conta: nada feito (o robô não cria etiqueta)`);
    // também com a chave ligada: a etiqueta pode ter sido renomeada ou apagada, e o pedido claro não pode sumir da tela
    deps.simular(unit, ID_ETIQUETA_INTERESSE, { leadId, acao: 'pularia', alvo: regra.etiqueta, motivo: 'pedido claro, mas a etiqueta não existe nesta conta do Kommo' });
    return 'etiqueta-nao-existe';
  }

  if (estado === 'seco') {
    deps.simular(unit, ID_ETIQUETA_INTERESSE, { leadId, acao: 'etiquetaria', alvo: regra.etiqueta, motivo: 'pedido claro de atendimento na cidade' });
    return 'seco';
  }

  // a chave pode ter mudado enquanto o Kommo respondia
  if (deps.estado(unit.slug) !== 'ligado') return 'desligada';
  await kommo.addTag({ leadId, tag: daConta.name });
  logger.info(base, `${ID_ETIQUETA_INTERESSE}: etiqueta aplicada`);
  return 'etiquetou';
}
