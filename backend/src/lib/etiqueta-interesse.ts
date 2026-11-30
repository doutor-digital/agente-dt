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
 * Quem chama é o webhook, com a mensagem RECEBIDA (`type: incoming`), e não o `processAgent`: por ele também passam textos do painel e da
 * Ponte. Áudio e imagem não são lidos.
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

/** Pedaços da fala. A pontuação separa ANTES de normalizar: «Não, quero em Gurupi» não é uma recusa. */
function pedacos(fala: string): string[] {
  return fala
    .split(/[.!?;,\n]+|\s(?:mas|por[eé]m)\s/iu)
    .map(normalizarFrase)
    .filter(Boolean);
}

// Lista FECHADA: o pedaço inteiro tem de ser um pedido conhecido. Procurar palavras soltas marcava «quero cancelar a consulta em …» e «jamais
// quero atendimento em …». Frase fora daqui não marca: vai para conferência. Antes de aumentar a lista, ponha no teste o que ela NÃO pode marcar.
const ABRE_A_FALA = '(?:(?:oi|ola|bom dia|boa tarde|boa noite|eu|entao|sim|e) )*';
const DESEJO = '(?:quero|queria|gostaria de|gostaria|prefiro|preferia|posso|consigo|tem como|da para|da pra|tenho interesse|estou interessad[oa])';
const DO_PEDIDO = '(?:(?:em|no|na|de|ter|ser|ir|uma|um|a|o|me|fazer|marcar|agendar|consultar|tratar|consulta|atendimento|avaliacao|tratamento|horario|atendid[oa]) )*';
const NEGACAO = /\b(nao|nem|nunca|jamais|sem|n)\b/;
/** Em QUALQUER pedaço da fala: muda o sentido do pedido (outra unidade, cancelamento, vaga de emprego). */
const MUDA_O_SENTIDO = /\b(porto|cancel\w*|desmarc\w*|desist\w*|emprego|curriculo)\b/;
/** Pedaço sozinho que desfaz o que veio ANTES («Quero atendimento em …? Não»). */
const DESFAZ = /^(?:nao|nem|nunca|jamais)(?: (?:quero|mais|obrigad[oa]))*$/;

function lerPedaco(p: string, cidade: string): Leitura {
  if (!new RegExp(`\\b${cidade}\\b`).test(p)) return null;
  const lugar = `(?:(?:em|para|pra) |(?:(?:em|na|da|a|uma|para a|pra) )?(?:nova )?(?:unidade|clinica) (?:nova )?(?:(?:de|do|da|em) )?)${cidade}(?: to| tocantins)?`;
  const inteiro = (miolo: string) => new RegExp(`^${ABRE_A_FALA}${miolo}$`).test(p);
  if (NEGACAO.test(p)) {
    const recusa = inteiro(`nao (?:quero|queria|prefiro|tenho interesse) ${DO_PEDIDO}(?:${lugar}|${cidade})`) || inteiro(`nao (?:(?:em|para|pra) )?${cidade}`);
    return recusa ? 'sem-interesse' : 'duvida';
  }
  const pedido =
    inteiro(`${DESEJO} ${DO_PEDIDO}${lugar}`) ||
    inteiro(`(?:(?:voces|vcs|vc|ja) )*(?:atendem|atende|tem|tera|vai ter|vao ter) (?:(?:atendimento|consulta) )?${lugar}`) ||
    inteiro(`(?:(?:quero|queria|gostaria de) saber )?(?:quando|que dia|qual dia) (?:(?:vai|vao|e|a) )*(?:abre|abrir|inaugura|inaugurar|abertura|inauguracao) ${lugar}`);
  return pedido ? 'interesse' : 'duvida';
}

/** A fala inteira. Só é interesse se TODO pedaço que cita a cidade for pedido claro e nada na fala mudar o sentido. */
export function lerInteresse(fala: unknown, cidade: string): Leitura {
  const partes = pedacos(String(fala ?? ''));
  const lidas = partes.map((p) => lerPedaco(p, cidade));
  const citadas = new Set(lidas.filter((l): l is Exclude<Leitura, null> => l !== null));
  if (citadas.size === 0) return null;
  if (citadas.size > 1) return 'duvida';
  const unica = [...citadas][0];
  if (unica !== 'interesse') return unica;
  const primeiro = lidas.indexOf('interesse');
  if (partes.some((p) => MUDA_O_SENTIDO.test(p)) || partes.slice(primeiro + 1).some((p) => DESFAZ.test(p))) return 'duvida';
  return 'interesse';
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
  | 'lead-antigo'
  | 'ja-tem'
  | 'duvida'
  | 'etiqueta-nao-existe'
  | 'seco'
  | 'etiquetou'
  | 'erro';

/** `unidade|lead` sendo tratado agora: duas mensagens em rajada não gravam duas vezes. */
const rodando = new Set<string>();

/** Chamada a cada mensagem recebida. Nunca lança e ninguém espera por ela. Desligada ou sem citar a cidade: nenhuma consulta ao Kommo. */
export async function aplicarEtiquetaDeInteresse(
  args: { unit: UnidadeDoInteresse; leadId: number; texto: string },
  deps: DepsDoInteresse = depsReais,
): Promise<ResultadoDoInteresse> {
  const { unit, leadId, texto } = args;
  const base = { unit: unit.slug, leadId };
  try {
    const regra = Object.hasOwn(REGRAS_DE_INTERESSE, unit.slug) ? REGRAS_DE_INTERESSE[unit.slug] : undefined;
    if (!regra) return 'sem-regra';
    const estado = deps.estado(unit.slug);
    if (estado === 'desligado') return 'desligada';
    if (!Number.isFinite(leadId) || leadId <= 0) return 'ignorada';
    const leitura = lerInteresse(texto, regra.cidade);
    if (leitura === null) return 'nao-cita';
    if (leitura === 'sem-interesse') return 'sem-interesse';

    const dono = `${unit.id}|${leadId}`;
    if (rodando.has(dono)) return 'em-curso';
    rodando.add(dono);
    try {
      return await processar(estado, leitura, regra, unit, leadId, deps);
    } finally {
      rodando.delete(dono);
    }
  } catch (err) {
    logger.warn({ ...base, err: String(err) }, `${ID_ETIQUETA_INTERESSE}: erro, pulei (a próxima fala que citar a cidade tenta de novo)`);
    return 'erro';
  }
}

async function processar(
  estado: Estado,
  leitura: 'interesse' | 'duvida',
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
  // `created_at` do Kommo vem em segundos; sem ele não dá para provar que o lead é novo
  if (!lead.created_at || lead.created_at * 1000 < desde.getTime()) return 'lead-antigo';
  const alvo = normalizarFrase(regra.etiqueta);
  if ((lead._embedded?.tags ?? []).some((t) => normalizarFrase(t.name) === alvo)) return 'ja-tem';

  if (leitura === 'duvida') {
    // outro `alvo`: a tela guarda uma linha por cartão e alvo, e a dúvida não pode apagar um «etiquetaria». Vale também com a chave ligada.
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
    if (estado === 'seco') {
      deps.simular(unit, ID_ETIQUETA_INTERESSE, { leadId, acao: 'pularia', alvo: regra.etiqueta, motivo: 'a etiqueta ainda não existe nesta conta do Kommo' });
    }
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
