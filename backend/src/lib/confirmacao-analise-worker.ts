/**
 * Confirmação da ANÁLISE agendada no Tramitação (Magalhães Advocacia) — o worker. As regras de leitura moram em `confirmacao-analise.ts`.
 *
 * Quando a equipe marca a análise na agenda do Tramitação (atividade Event ou Task, título começando com "Atendimento"), a cada 10 min este worker:
 *  1. acha os cartões do cliente no Kommo, pelo telefone da descrição, e confere que o primeiro nome do título bate com o do cartão/contato:
 *     - cartão aberto no Comercial: nome que não bate com o título, NÃO envia (telefone de família); bate, envia e move/anota o cartão (quem já passou
 *       da análise não recebe: regra da etapa);
 *     - SEM cartão aberto, mas com cartão GANHO ou aberto em outro funil: NÃO envia, qualquer que seja o nome («parabéns pelo primeiro passo» a quem já
 *       fechou contrato é o que a trava `cartao-adiante` existe para impedir; na dúvida, não envia) e o grupo é avisado;
 *     - só cartão PERDIDO, ou nenhum cartão: ENVIA (cliente antigo que voltou), desde que o nome do título seja claro; sem mover nem anotar;
 *  2. confere na Meta que o modelo `confirmacao_analise_agendada` está APROVADO e com o texto que temos;
 *  3. manda o modelo pelo WhatsApp oficial;
 *  4. move o cartão para «4 - Análise agendada» (só quem está ANTES dela) e deixa a nota — o que sai pela API não aparece no Kommo;
 *  5. avisa o GRUPO da equipe, uma mensagem por análise, com a confirmação enviada OU o motivo de não ter saído.
 *
 * Automação `magalhaes-confirmacao-analise` (MAGALHAES_CONFIRMACAO_ANALISE_SLUGS), nasce DESLIGADA. Em «só no papel» decide e registra
 * («mandaria…» na tela e no log): não manda ao cliente, não move, não escreve nota, não manda ao grupo e não grava marca nenhuma — em
 * NENHUM caminho, nem o de reparo de uma rodada ligada anterior.
 *
 * Envio é irreversível, então a marca "enviando" é RESERVADA no banco ANTES do POST e só sai se a Meta disser que NÃO recebeu (limite de
 * taxa). Qualquer outra dúvida (timeout, 5xx) deixa a marca e conta no teto da rodada: nunca reenvia por conta própria.
 * As marcas são por (atividade, horário). A que vale é a do ÚLTIMO horário confirmado: remarcou A → B → A, o cliente leu B por último,
 * então A volta a ser enviado (as marcas velhas de A são limpas antes de reservar de novo).
 *
 * Configuração do aviso ao grupo (nada disso mora no código):
 *  - MAGALHAES_CONFIRMACAO_GRUPO: o id do grupo (…@g.us);
 *  - MAGALHAES_CONFIRMACAO_EVOLUTION_URL: …/message/sendText/<instância que está no grupo>;
 *  - MAGALHAES_CONFIRMACAO_EVOLUTION_HEADER / _VALUE: o cabeçalho da chave da Evolution (padrão: os do EVOLUTION_ALERT_*).
 * Sem isso o cliente é confirmado do mesmo jeito e o log diz que o grupo não foi avisado.
 */
import { pediuParaNaoReceberNoCartao } from './etiquetas-auto.js';
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { createKommoClient, type KommoClient, type KommoLead, type KommoPipelineStatus } from '../services/kommo.service.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { registrarSimulacao, type AcaoSimulada } from './so-no-papel.js';
import { chaveDaUnidade } from './integracoes/chaves.js';
import { tramitacaoGet } from './integracoes/tramitacao.js';
import { credenciaisDaUnidade, enviarTemplate, type ResultadoDoTemplate } from './whatsapp-meta.js';
import { conferirModeloNaMeta, type Busca as BuscaDaMeta } from './disparo/modelo.js';
import { mesmoNumero } from './disparo/conferencia.js';
import { enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from './alerta-whatsapp.js';
import { enviarTelegram } from './telegram.js';
import {
  CONFIG_POR_UNIDADE,
  MODELO,
  TIPOS_DA_AGENDA,
  avisoDoGrupo,
  dentroDaJanelaDeEnvio,
  etapaJaPassou,
  etapaPodeAvancar,
  lerAtividade,
  motivo,
  nomeBate,
  nomeClaro,
  notaEnviada,
  notaNaoEnviada,
  quando,
  variaveisDoModelo,
  type AnaliseLida,
  type AtividadeBruta,
  type ConfigDaUnidade,
  type DesfechoDoAviso,
  type Motivo,
  type TipoDeNotaNaoEnviada,
} from './confirmacao-analise.js';

export const ID = 'magalhaes-confirmacao-analise';
const SWEEP_MS = 10 * 60_000;
const PRIMEIRA_VARREDURA_MS = 2 * 60_000;
/** teto de mensagens ao cliente por rodada (o envio incerto conta): a 1ª passada depois de ligar nunca vira rajada */
const TETO_DE_ENVIOS = 10;
const MAX_PAGINAS = 5;
const POR_PAGINA = 100;
/** o aviso ao grupo recusado pela Evolution é tentado de novo na rodada seguinte, até aqui */
const TENTATIVAS_DO_AVISO = 6;
const PREFIXO = 'confirmacao_analise:';
const GANHO = 142;
const PERDIDO = 143;

// ── o que o ciclo precisa de fora (injetável: o teste usa Kommo, Meta, banco e Evolution falsos) ─────────────────────

/** ruleKey da marca → quando foi gravada (ms). A ordem no tempo decide qual é o último horário confirmado. */
export type Marcas = ReadonlyMap<string, number>;

export type ResultadoDoModelo = { ok: true } | { ok: false; motivo: string; passageira: boolean };

export interface DepsDoCiclo {
  agora: () => Date;
  kommo: Pick<KommoClient, 'buscarContatosPorTelefone' | 'listLeadsPorIds' | 'listPipelines' | 'setLeadPipeline' | 'addLeadNote' | 'contatosBasicos'>;
  /**
   * A Meta tem o modelo APROVADO e com o texto que temos? `passageira: true` = não deu para saber (Meta fora do ar, sem resposta, token
   * recusado, unidade sem credencial): a rodada espera, NÃO é "modelo não aprovado" e o grupo não é avisado.
   */
  conferirModelo: () => Promise<ResultadoDoModelo>;
  enviarModelo: (para: string, variaveis: string[]) => Promise<ResultadoDoTemplate>;
  /** Marcas persistentes por dono (`tram-<id>` ou `tel-<chave>`). `marcar`, `reservar` e `listar` LANÇAM se o banco falhar: sem marca não se envia. */
  marcas: {
    listar: (dono: string) => Promise<Marcas>;
    /** grava a marca (ou renova a hora dela) */
    marcar: (dono: string, chave: string) => Promise<void>;
    /** cria a marca SÓ se ainda não existe: true = reservei, false = outro processo já reservou (então não envia) */
    reservar: (dono: string, chave: string) => Promise<boolean>;
    desmarcar: (dono: string, chave: string) => Promise<void>;
    /** apaga todas as marcas do dono que começam por este prefixo (as velhas de um horário que voltou) */
    limpar: (dono: string, prefixo: string) => Promise<void>;
  };
  /** manda o texto ao grupo da equipe; null = sem grupo/Evolution configurados */
  avisarGrupo: ((texto: string) => Promise<ResultadoDoEnvio>) | null;
  simular: (leadId: number, acao: AcaoSimulada, alvo: string, valor: string, motivo?: string) => void;
  /** aviso técnico ao João (Telegram DD-Avisos). `chave` é a trava PRÓPRIA do assunto: um alerta não cala o outro */
  alertar: (texto: string, chave: string, intervaloMs: number) => Promise<void>;
}

export interface ContextoDoCiclo {
  unit: { id: string; slug: string };
  cfg: ConfigDaUnidade;
  seco: boolean;
  janelaHoras?: number;
  tetoDeEnvios?: number;
}

export interface ResumoDoCiclo {
  lidas: number;
  ignoradas: number;
  foraDaJanela: number;
  enviadas: number;
  simuladas: number;
  naoEnviadas: number;
  avisosNoGrupo: number;
  falhas: number;
}

/** Um cartão aberto do cliente, com os nomes dele (o do cartão e o dos contatos que têm este telefone). */
interface Candidato {
  lead: KommoLead;
  nomes: string[];
}
type Cartao = { lead: KommoLead; abertos: number };
/**
 * Os cartões do telefone, separados pelo que significam para esta confirmação:
 *  - `candidatos`: ABERTOS no funil Comercial (o que se move e se anota);
 *  - `adiante`: GANHO (142), ou aberto em OUTRO funil: o cliente já passou da análise ou está em outro caminho;
 *  - `perdidos`: PERDIDO (143): cliente antigo que voltou, não impede nada.
 * `nenhum` = o telefone não tem cartão nenhum no Kommo.
 */
type Busca = { tipo: 'achados'; candidatos: Candidato[]; adiante: Candidato[]; perdidos: Candidato[] } | { tipo: 'nenhum' } | { tipo: 'erro'; motivo: string };
type SemCartao = 'nenhum' | 'so-perdido';

const TETO_DA_BUSCA_POR_TELEFONE = 50;
const logados = new Set<string>();
const tentativasDoAviso = new Map<string, number>();
const ultimoResumoDaUnidade = new Map<string, string>();
/** rodadas seguidas em que a Meta não deu para consultar, por unidade: passou de RODADAS_ATE_ALERTAR, o João é avisado (config ou token quebrados nunca podem ficar mudos) */
const rodadasSemMeta = new Map<string, number>();
const RODADAS_ATE_ALERTAR = 3;

/** Só para teste. */
export function _esquecerOEstadoParaTeste(): void {
  logados.clear();
  tentativasDoAviso.clear();
  ultimoResumoDaUnidade.clear();
  rodadasSemMeta.clear();
}

/** Loga uma vez por processo: "não enviei" a cada 10 min por 3 semanas é ruído. */
function logarUmaVez(chave: string, dados: Record<string, unknown>, msg: string): void {
  if (logados.has(chave)) return;
  logados.add(chave);
  if (logados.size > 5000) logados.clear();
  logger.info(dados, `${ID}: ${msg}`);
}

const kMarca = (epoch: number, sufixo: string): string => `${PREFIXO}${epoch}:${sufixo}`;
const normalizar = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const TENTATIVA = new RegExp(`^${PREFIXO}(\\d+):(enviando|enviado|falhou)$`);

interface Tentativas {
  em: number;
  enviado: boolean;
  enviando: boolean;
  falhou: boolean;
}
function tentativasPorHorario(marcas: Marcas): Map<number, Tentativas> {
  const out = new Map<number, Tentativas>();
  for (const [k, em] of marcas) {
    const m = TENTATIVA.exec(k);
    if (!m) continue;
    const t = out.get(Number(m[1])) ?? { em: 0, enviado: false, enviando: false, falhou: false };
    t.em = Math.max(t.em, em);
    t[m[2] as 'enviado' | 'enviando' | 'falhou'] = true;
    out.set(Number(m[1]), t);
  }
  return out;
}

/**
 * O ÚLTIMO horário que o cliente recebeu (ou pode ter recebido): o que tem `enviado`, ou `enviando` sem `falhou` (envio incerto). Horário que a Meta
 * recusou de vez nunca chegou ao cliente e não conta: A → B (recusado) → A não precisa mandar A de novo, o cliente já tem A.
 */
export function ultimaEntrega(marcas: Marcas): { epoch: number; em: number } | null {
  let melhor: { epoch: number; em: number } | null = null;
  for (const [epoch, t] of tentativasPorHorario(marcas)) if ((t.enviado || (t.enviando && !t.falhou)) && (!melhor || t.em >= melhor.em)) melhor = { epoch, em: t.em };
  return melhor;
}

/** Os cartões do cliente no Kommo, pelo telefone (do mais recente ao mais antigo), separados em abertos, adiante e perdidos. Cada contato que a busca difusa devolve é conferido pelo número. */
async function acharCartoes(deps: DepsDoCiclo, cfg: ConfigDaUnidade, chave: string): Promise<Busca> {
  try {
    const achados = await deps.kommo.buscarContatosPorTelefone(chave.slice(2), TETO_DA_BUSCA_POR_TELEFONE);
    if (achados.length >= TETO_DA_BUSCA_POR_TELEFONE) return { tipo: 'erro', motivo: 'a busca por telefone voltou cheia: não dá para afirmar quem é' };
    const doNumero = achados.filter((c) => c.telefones.some((t) => mesmoNumero(t, chave)));
    const ids = new Set<number>();
    for (const c of doNumero) for (const id of c.leadIds) ids.add(id);
    if (ids.size === 0) return { tipo: 'nenhum' };
    const leads = await deps.kommo.listLeadsPorIds([...ids]);
    if (leads.length === 0) return { tipo: 'nenhum' };
    leads.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0) || b.id - a.id);
    const contatos = await deps.kommo.contatosBasicos(doNumero.map((c) => c.id));
    const candidatoDe = (lead: KommoLead): Candidato => ({
      lead,
      nomes: [lead.name, ...doNumero.filter((c) => c.leadIds.includes(lead.id)).map((c) => contatos.get(c.id)?.nome)].filter((n): n is string => typeof n === 'string' && n.trim() !== ''),
    });
    return {
      tipo: 'achados',
      candidatos: leads.filter((l) => l.pipeline_id === cfg.pipelineId && l.status_id !== GANHO && l.status_id !== PERDIDO).map(candidatoDe),
      adiante: leads.filter((l) => l.status_id === GANHO || (l.pipeline_id !== cfg.pipelineId && l.status_id !== PERDIDO)).map(candidatoDe),
      perdidos: leads.filter((l) => l.status_id === PERDIDO).map(candidatoDe),
    };
  } catch (err) {
    return { tipo: 'erro', motivo: String(err).slice(0, 200) };
  }
}

/** O cartão GANHO / de outro funil do mesmo nome do título, se houver (o cliente já passou da análise). */
function cartaoAdiante(busca: Busca, nomeDoTitulo: string): Cartao | null {
  if (busca.tipo !== 'achados') return null;
  const c = busca.adiante.find((x) => nomeBate(nomeDoTitulo, x.nomes));
  return c ? { lead: c.lead, abertos: 0 } : null; // `abertos: 0`: não é um cartão do Comercial; só serve para a tela do seco mostrar de qual cartão se trata
}

/**
 * Para o aviso do grupo, quando não há cartão aberto do cliente no Comercial. SÓ diz «sem cartão» quando a busca não achou cartão NENHUM no telefone;
 * se o telefone só tem cartão perdido, diz isso. `undefined` = não afirmo nada (há cartão aberto que não casou, ganho ou de outro funil, ou a busca
 * falhou): o aviso fica sem o parêntese, nunca dizendo «sem cartão» de quem pode ter.
 */
function semCartaoDe(busca: Busca | null, nomeDoTitulo: string): SemCartao | undefined {
  if (busca?.tipo === 'nenhum') return 'nenhum';
  // «só tem cartão perdido» só quando o perdido é do mesmo nome do título (o cartão perdido da mãe não é do cliente)
  if (busca?.tipo === 'achados' && busca.candidatos.length === 0 && busca.adiante.length === 0 && busca.perdidos.some((x) => nomeBate(nomeDoTitulo, x.nomes))) return 'so-perdido';
  return undefined;
}

/** Dos cartões abertos, o MAIS RECENTE cujo nome (ou o do contato) bate com o primeiro nome do título; nenhum bate = null. */
function escolherCartao(candidatos: ReadonlyArray<Candidato>, nomeDoTitulo: string): Cartao | null {
  const c = candidatos.find((x) => nomeBate(nomeDoTitulo, x.nomes));
  return c ? { lead: c.lead, abertos: candidatos.length } : null;
}

interface Rodada {
  modelo?: Promise<ResultadoDoModelo>;
  etapas?: Promise<{ statuses: KommoPipelineStatus[]; ok: boolean } | null>;
  buscas: Map<string, Promise<Busca>>;
  enviados: number;
  parar: boolean;
  metaContada?: boolean;
}

/** As etapas do funil, e se a etapa de destino é mesmo a "Análise agendada" (id errado numa config não pode mover ninguém para o lugar errado). */
function etapasDoFunil(deps: DepsDoCiclo, cfg: ConfigDaUnidade, rodada: Rodada): Promise<{ statuses: KommoPipelineStatus[]; ok: boolean } | null> {
  rodada.etapas ??= deps.kommo
    .listPipelines()
    .then((pipes) => {
      const funil = pipes.find((p) => p.id === cfg.pipelineId);
      if (!funil) return null;
      const alvo = funil.statuses.find((s) => s.id === cfg.etapaAnaliseId);
      return { statuses: funil.statuses, ok: !!alvo && normalizar(alvo.name).includes('analise agendada') };
    })
    .catch((err) => {
      logger.warn({ err: String(err) }, `${ID}: não consegui ler as etapas do funil — não movo cartão nesta rodada`);
      return null;
    });
  return rodada.etapas;
}

function buscarUmaVez(deps: DepsDoCiclo, cfg: ConfigDaUnidade, rodada: Rodada, chave: string): Promise<Busca> {
  let p = rodada.buscas.get(chave);
  if (!p) rodada.buscas.set(chave, (p = acharCartoes(deps, cfg, chave)));
  return p;
}

/**
 * O aviso do grupo, uma vez por (marcação, desfecho). Em seco só vai para o log. Falha de envio recusada tenta de novo na rodada seguinte
 * (até TENTATIVAS_DO_AVISO); "sem resposta" pode ter saído e NUNCA repete.
 */
async function avisarOGrupo(
  ctx: ContextoDoCiclo,
  deps: DepsDoCiclo,
  rodada: Rodada,
  r: ResumoDoCiclo,
  a: AnaliseLida,
  marcas: Marcas,
  dono: string,
  desfecho: DesfechoDoAviso,
  sufixo: string,
  remarcada: boolean,
  leadId: number | null,
): Promise<void> {
  const texto = avisoDoGrupo(a, ctx.cfg, desfecho, remarcada);
  if (ctx.seco) {
    if (leadId) deps.simular(leadId, 'mandaria', 'grupo', texto);
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|seco-grupo|${sufixo}`, { unit: ctx.unit.slug, atividade: a.id, texto }, 'seco: avisaria o grupo');
    return;
  }
  const chaveDaMarca = kMarca(a.epoch, `grupo:${sufixo}`);
  if (marcas.has(chaveDaMarca)) return;
  if (!deps.avisarGrupo) {
    logarUmaVez(`${ctx.unit.id}|sem-grupo`, { unit: ctx.unit.slug }, 'sem MAGALHAES_CONFIRMACAO_GRUPO / _EVOLUTION_URL / chave da Evolution — o grupo da equipe NÃO é avisado');
    return;
  }
  const tentativa = `${ctx.unit.id}|${dono}|${chaveDaMarca}`;
  const n = (tentativasDoAviso.get(tentativa) ?? 0) + 1;
  if (n > TENTATIVAS_DO_AVISO) return;
  tentativasDoAviso.set(tentativa, n);
  const res = await deps.avisarGrupo(texto);
  if (res === 'recusado') {
    logger.warn({ unit: ctx.unit.slug, atividade: a.id, tentativa: n }, `${ID}: a Evolution recusou o aviso ao grupo${n >= TENTATIVAS_DO_AVISO ? ' — desisto desta análise' : ' — tento na próxima rodada'}`);
    return;
  }
  // 'ok' ou 'incerto' (pode ter saído): nunca repete
  await deps.marcas.marcar(dono, chaveDaMarca);
  r.avisosNoGrupo++;
  if (res === 'incerto') logger.warn({ unit: ctx.unit.slug, atividade: a.id }, `${ID}: o aviso ao grupo ficou sem resposta (pode ter saído); não repito`);
}

/**
 * "Não enviei: motivo" — log (uma vez), nota no cartão quando a equipe precisa agir (`nota` diz o que pedir), e aviso no grupo.
 * A marca do aviso e da nota usa o CÓDIGO do motivo, nunca o texto cortado: motivos diferentes não se juntam.
 */
async function naoEnviei(
  ctx: ContextoDoCiclo,
  deps: DepsDoCiclo,
  rodada: Rodada,
  r: ResumoDoCiclo,
  a: AnaliseLida,
  marcas: Marcas,
  dono: string,
  motivos: Motivo[],
  cartao: Cartao | null,
  opc: { nota: TipoDeNotaNaoEnviada | null; remarcada: boolean },
): Promise<void> {
  const sufixo = motivos.map((m) => m.codigo).join('+');
  const textos = motivos.map((m) => m.texto);
  r.naoEnviadas++;
  logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|nao|${sufixo}`, { unit: ctx.unit.slug, atividade: a.id, quando: quando(a, ctx.cfg), motivos: textos }, `não enviei: ${textos.join('; ')}`);
  if (cartao && opc.nota) {
    const texto = notaNaoEnviada(a, ctx.cfg, textos, opc.nota);
    if (ctx.seco) deps.simular(cartao.lead.id, 'gravaria', 'nota', texto, 'não enviei: a equipe precisa agir');
    else if (!marcas.has(kMarca(a.epoch, `nota:${sufixo}`))) {
      await deps.kommo.addLeadNote(cartao.lead.id, texto);
      await deps.marcas.marcar(dono, kMarca(a.epoch, `nota:${sufixo}`));
    }
  }
  await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, { enviada: false, motivos: textos }, `nao:${sufixo}`, opc.remarcada, cartao?.lead.id ?? null);
}

/**
 * Depois que a confirmação saiu: move o cartão (só quem está antes da etapa), deixa a nota e avisa o grupo. Cada passo tem a sua marca,
 * então uma falha no meio é refeita na rodada seguinte SEM reenviar a mensagem ao cliente. NUNCA em seco (só a rodada ligada chega aqui).
 */
async function aposOEnvio(
  ctx: ContextoDoCiclo,
  deps: DepsDoCiclo,
  rodada: Rodada,
  r: ResumoDoCiclo,
  a: AnaliseLida,
  marcas: Marcas,
  dono: string,
  cartao: Cartao | null,
  remarcada: boolean,
  semCartao: SemCartao | undefined,
): Promise<void> {
  if (ctx.seco) return; // cinto e suspensório: o seco nunca move, nunca anota, nunca avisa, nunca marca
  const etapas = cartao && !marcas.has(kMarca(a.epoch, 'cartao')) ? await etapasDoFunil(deps, ctx.cfg, rodada) : null;
  if (cartao && !marcas.has(kMarca(a.epoch, 'cartao')) && !etapas?.ok) {
    // sem as etapas (ou com a etapa de destino errada) não dá para mover: NÃO encerra o passo, a próxima rodada refaz
    r.falhas++;
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|etapas-depois`, { unit: ctx.unit.slug, atividade: a.id }, 'não consegui conferir as etapas do funil depois do envio — o cartão fica para a próxima rodada');
  } else if (cartao && !marcas.has(kMarca(a.epoch, 'cartao')) && etapas) {
    let movido = false;
    let falhou = false;
    if (etapaPodeAvancar(cartao.lead.status_id, etapas.statuses, ctx.cfg.etapaAnaliseId)) {
      try {
        await deps.kommo.setLeadPipeline(cartao.lead.id, ctx.cfg.pipelineId, ctx.cfg.etapaAnaliseId);
        movido = true;
      } catch (err) {
        falhou = true;
        r.falhas++;
        logger.error({ err: String(err), unit: ctx.unit.slug, leadId: cartao.lead.id, atividade: a.id }, `${ID}: não consegui mover o cartão — refaço na próxima rodada`);
      }
    }
    if (!falhou) {
      try {
        await deps.kommo.addLeadNote(cartao.lead.id, notaEnviada(a, ctx.cfg, { remarcada, movido, cartoes: cartao.abertos }));
        await deps.marcas.marcar(dono, kMarca(a.epoch, 'cartao'));
      } catch (err) {
        r.falhas++;
        logger.error({ err: String(err), unit: ctx.unit.slug, leadId: cartao.lead.id, atividade: a.id }, `${ID}: não consegui gravar a nota no cartão — refaço na próxima rodada`);
      }
    }
  }
  await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, { enviada: true, ...(cartao ? {} : { semCartao }) }, 'enviada', remarcada, cartao?.lead.id ?? null);
}

/** Duas atividades do MESMO telefone na mesma rodada: só a de `updated_at` mais recente pode confirmar; a outra é `duplicada` (mesmo horário) ou `conflito` (horário diferente). */
type Papel = 'duplicada' | 'conflito';

const comMarca = (marcas: Marcas, chave: string, em = 0): Map<string, number> => new Map(marcas).set(chave, em);

async function tratarUma(ctx: ContextoDoCiclo, deps: DepsDoCiclo, rodada: Rodada, r: ResumoDoCiclo, a: AnaliseLida, papel: Papel | undefined): Promise<void> {
  const { cfg, seco } = ctx;
  const dono = `tram-${a.id}`;
  const todas = await deps.marcas.listar(dono);
  const meu = kMarca(a.epoch, '');
  // As marcas deste horário só valem se ele é o ÚLTIMO confirmado desta atividade. Se o cliente já recebeu OUTRO horário depois (A → B → A),
  // as marcas velhas deste horário são história: tudo se decide como se fosse a primeira vez (e elas são limpas antes de reservar o envio).
  const tentativas = tentativasPorHorario(todas);
  const entrega = ultimaEntrega(todas);
  const minha = tentativas.get(a.epoch);
  // "velhas" = este horário JÁ foi tentado antes e o cliente recebeu OUTRO depois (A → B → A). Marca de nota/aviso sem tentativa de envio não conta
  // (é a decisão atual deste horário, e o dedupe dela tem de valer); horário recusado de vez pela Meta nunca chegou ao cliente e não torna ninguém velho.
  const velhas = !!minha && entrega !== null && entrega.epoch !== a.epoch && entrega.em > minha.em;
  // Ligado: limpa as marcas velhas JÁ, para o que for decidido agora (nota, aviso, reserva) ficar gravado e não ser filtrado de novo na rodada seguinte.
  // Seco: só enxerga como se estivessem limpas; nunca apaga nada.
  if (velhas && !seco) {
    await deps.marcas.limpar(dono, meu);
    for (const k of [...tentativasDoAviso.keys()]) if (k.startsWith(`${ctx.unit.id}|${dono}|${meu}`)) tentativasDoAviso.delete(k); // aviso novo, contagem nova
  }
  const marcas: Marcas = velhas ? new Map([...todas].filter(([k]) => !k.startsWith(meu))) : todas;
  const remarcada = [...todas.keys()].some((k) => k.startsWith(PREFIXO) && k.endsWith(':enviado') && !k.startsWith(meu));
  const resolvida = marcas.has(kMarca(a.epoch, 'enviado')) || marcas.has(kMarca(a.epoch, 'falhou')) || marcas.has(kMarca(a.epoch, 'enviando'));

  // 0. outra atividade do mesmo telefone é a que vale nesta rodada (quem JÁ enviou segue para o reparo do passo 2: nota, cartão, aviso)
  if (!marcas.has(kMarca(a.epoch, 'enviado'))) {
    if (papel === 'conflito') {
      await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('conflito-tramitacao')], null, { nota: null, remarcada });
      return;
    }
    if (marcas.has(kMarca(a.epoch, 'duplicada'))) {
      // resolvida (o cliente já recebeu este horário por outra atividade) SÓ enquanto o último horário que o telefone recebeu ainda for este:
      // se depois saiu outro (a outra atividade foi remarcada e depois apagada), a marca está velha e esta atividade volta ao fluxo normal
      if (!a.chave) return; // a equipe tirou o telefone da duplicada: o cliente já tinha recebido este horário por outra atividade — sai calado
      const ultima = ultimaEntrega(await deps.marcas.listar(`tel-${a.chave}`));
      if (ultima?.epoch === a.epoch) return;
    }
    if (papel === 'duplicada') {
      // sem marca: se a vencedora não confirmar (recusa, apagada, concluída), esta volta a valer na rodada seguinte
      logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|duplicada`, { unit: ctx.unit.slug, atividade: a.id }, 'outra atividade do mesmo cliente e horário é a que confirma — esta espera');
      return;
    }
  }

  // 1. falta dado: não envia. Com telefone legível acha o cartão (o do nome certo), só para deixar a nota que pede à equipe completar.
  // (marcação já resolvida e a equipe mexeu na descrição depois: não vira "não enviei" para uma confirmação que já saiu)
  if (a.recusas.length > 0) {
    if (resolvida) return;
    const busca = a.chave ? await buscarUmaVez(deps, cfg, rodada, a.chave) : null;
    const cartao = busca?.tipo === 'achados' ? escolherCartao(busca.candidatos, a.nome) : null;
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, a.recusas.map(motivo), cartao, { nota: a.recusas.includes('cancelamento-na-descricao') ? null : 'completar', remarcada });
    return;
  }
  const chave = a.chave!;
  const telefone = a.telefone!;

  // 2. já resolvida em rodada anterior (só existe depois de uma rodada LIGADA: o seco nunca grava marca, e aqui só simula e sai)
  if (marcas.has(kMarca(a.epoch, 'enviado'))) {
    if (seco) return;
    const semCartao = !marcas.has(kMarca(a.epoch, 'cartao'));
    if (!semCartao && marcas.has(kMarca(a.epoch, 'grupo:enviada'))) return;
    // Procura quando falta mover/anotar o cartão OU quando o aviso ao grupo ainda vai sair (e há grupo configurado): o aviso precisa saber se HÁ
    // cartão para não dizer «sem cartão» de quem tem. Se só falta o aviso e a busca falha, o aviso sai sem o parêntese em vez de ficar calado.
    const b = semCartao || deps.avisarGrupo ? await buscarUmaVez(deps, cfg, rodada, chave) : null;
    if (b?.tipo === 'erro' && semCartao) {
      r.falhas++;
      return; // não deu para procurar o cartão que falta mover: tenta na próxima rodada
    }
    const cartao = b?.tipo === 'achados' ? escolherCartao(b.candidatos, a.nome) : null;
    // o cartão sumiu depois do envio (contato mesclado ou apagado, nome trocado): encerra o passo em vez de procurar de 10 em 10 min
    if (semCartao && !cartao) await deps.marcas.marcar(dono, kMarca(a.epoch, 'cartao'));
    await aposOEnvio(ctx, deps, rodada, r, a, marcas, dono, cartao, remarcada, semCartaoDe(b, a.nome));
    return;
  }
  if (marcas.has(kMarca(a.epoch, 'falhou')) || marcas.has(kMarca(a.epoch, 'enviando'))) {
    // a Meta recusou de vez, ou ficou sem resposta (pode ter saído): nunca reenvia por conta própria; o aviso ao grupo ainda é garantido
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo(marcas.has(kMarca(a.epoch, 'falhou')) ? 'meta-recusou' : 'incerto')], null, { nota: null, remarcada });
    return;
  }

  // 3. o cartão
  const busca = await buscarUmaVez(deps, cfg, rodada, chave);
  if (busca.tipo === 'erro') {
    r.falhas++;
    logger.warn({ unit: ctx.unit.slug, atividade: a.id, motivo: busca.motivo }, `${ID}: não consegui procurar o cartão no Kommo — tento na próxima rodada`);
    return;
  }
  // Decisão do João (02–03/12): o que o telefone já tem no Kommo decide.
  //  - cartão ABERTO no Comercial: segue a regra da etapa (3b), como na main;
  //  - sem cartão aberto, com cartão GANHO ou aberto em OUTRO funil: NÃO envia, o grupo sabe (nome igual: `cartao-adiante`; nome diferente: `cartao-adiante-outro-nome`, «confira»);
  //  - só PERDIDO, ou nenhum cartão: cliente antigo que voltou → confirma, desde que o telefone esteja claro (já garantido acima) e o nome do título
  //    também. Sem cartão aberto não há o que mover nem onde anotar; o aviso do grupo diz «sem cartão» (nenhum cartão) ou «só tem cartão perdido».
  let cartao: Cartao | null = null;
  if (busca.tipo === 'achados' && busca.candidatos.length > 0) {
    // Há cartão ABERTO no Comercial: vale a regra da etapa (3b abaixo: quem já passou da análise não recebe). Cartão ganho/de outro funil NÃO trava
    // por si só quando há cartão aberto. O primeiro nome do título tem de bater com o do cartão ou do contato: telefone de família (mãe e filha)
    // já mandou confirmação ao cartão errado.
    cartao = escolherCartao(busca.candidatos, a.nome);
    if (!cartao) {
      await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('nome-nao-bate')], null, { nota: null, remarcada });
      return;
    }
  } else if (busca.tipo === 'achados' && busca.adiante.length > 0) {
    // Sem cartão aberto, mas o telefone tem cartão GANHO ou aberto em OUTRO funil. Na dúvida NÃO envia («parabéns pelo primeiro passo» a quem já
    // assinou): nome igual = o cliente já passou da análise; nome diferente (outra pessoa da família, apelido, erro de digitação, nome do processo no
    // cartão) = não dá para saber, a equipe confere.
    const igual = cartaoAdiante(busca, a.nome);
    // com outro nome o cartão é de outra pessoa: não vai para o `naoEnviei` (nem a tela do seco, nem uma nota, cairia no cartão de um terceiro)
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo(igual ? 'cartao-adiante' : 'cartao-adiante-outro-nome')], igual, { nota: null, remarcada });
    return;
  } else if (!nomeClaro(a.nome)) {
    // só perdido, ou nenhum cartão: cliente antigo que voltou; sem cartão aberto não há contra o que conferir o nome
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('nome-duvidoso')], null, { nota: null, remarcada });
    return;
  }
  const semCartao = semCartaoDe(busca, a.nome);

  // a mensagem vai para o TELEFONE: o pedido vale em qualquer cartão dele, perdido inclusive
  const doTelefoneNoKommo = busca.tipo === 'achados' ? [...busca.candidatos, ...busca.adiante, ...busca.perdidos] : [];
  if (doTelefoneNoKommo.some((c) => pediuParaNaoReceberNoCartao(c.lead))) {
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('nao-contatar')], cartao, { nota: null, remarcada });
    return;
  }

  // 3b. as etapas do funil: sem elas (ou com a etapa de destino errada) não dá para saber se o cliente já passou da análise (só há o que conferir com cartão)
  let etapas: { statuses: KommoPipelineStatus[]; ok: boolean } | null = null;
  if (cartao) {
    etapas = await etapasDoFunil(deps, cfg, rodada);
    if (!etapas || !etapas.ok) {
      r.falhas++;
      logarUmaVez(`${ctx.unit.id}|etapas|${etapas ? 'errada' : 'ilegivel'}`, { unit: ctx.unit.slug, etapa: cfg.etapaAnaliseId }, etapas ? 'a etapa de destino não é «Análise agendada» neste funil — não envio nem movo nada até conferir a configuração' : 'não consegui ler as etapas do funil — tento na próxima rodada');
      return;
    }
    // quem já foi atendido (Compareceu, Contrato assinado) não recebe «parabéns pelo primeiro passo»: a equipe é avisada no grupo
    if (etapaJaPassou(cartao.lead.status_id, etapas.statuses, cfg.etapaAnaliseId)) {
      await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('cartao-adiante')], cartao, { nota: null, remarcada });
      return;
    }
  }

  // 4. o modelo está aprovado na Meta? Meta fora do ar NÃO é "modelo não aprovado": a rodada espera, sem aviso ao grupo.
  rodada.modelo ??= deps.conferirModelo();
  const modelo = await rodada.modelo;
  if (!rodada.metaContada && !ctx.seco) {
    rodada.metaContada = true;
    if (!modelo.ok && modelo.passageira) {
      const n = (rodadasSemMeta.get(ctx.unit.id) ?? 0) + 1;
      rodadasSemMeta.set(ctx.unit.id, n);
      // 3 rodadas (30 min) seguidas e depois a cada 18 (3 h): token vencido, WABA vazio ou Meta caída não podem calar a automação sem ninguém saber
      if (n >= RODADAS_ATE_ALERTAR && (n - RODADAS_ATE_ALERTAR) % 18 === 0 && !ctx.seco) {
        await deps.alertar(`⚠️ Magalhães: há ${n * 10} min não consigo consultar o modelo na Meta (${modelo.motivo.slice(0, 120)}). As confirmações de análise estão paradas.`, 'meta-fora', 3 * 3600_000);
      }
    } else rodadasSemMeta.set(ctx.unit.id, 0);
  }
  if (!modelo.ok && modelo.passageira) {
    logarUmaVez(`${ctx.unit.id}|modelo-passageiro|${modelo.motivo}`, { unit: ctx.unit.slug, motivo: modelo.motivo }, `não consegui conferir o modelo na Meta — tento na próxima rodada, sem avisar o grupo: ${modelo.motivo}`);
    return;
  }
  const vars = variaveisDoModelo(a, cfg);

  if (seco) {
    r.simuladas++;
    // sem cartão não há id para a tabela de simulação (ela ignora leadId 0): quem lê o seco vê o recado no log
    const leadSim = cartao?.lead.id ?? 0;
    if (!modelo.ok) {
      deps.simular(leadSim, 'pularia', 'mensagem', vars.join(' | '), modelo.motivo);
      logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|seco-modelo`, { unit: ctx.unit.slug, atividade: a.id, motivo: modelo.motivo }, `seco: não enviaria — ${modelo.motivo}`);
    } else {
      deps.simular(leadSim, 'mandaria', 'mensagem', vars.join(' | '), cartao ? `${MODELO.template} para o cliente do cartão ${cartao.lead.id}` : `${MODELO.template} para o cliente SEM cartão aberto no Kommo${semCartao === 'so-perdido' ? ' (só tem cartão perdido)' : ''}`);
      if (!cartao) logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|seco-sem-cartao`, { unit: ctx.unit.slug, atividade: a.id, quando: quando(a, cfg), variaveis: vars, semCartao }, 'seco: mandaria o modelo mesmo sem cartão aberto no Kommo (sem mover etapa, sem nota)');
    }
    if (cartao && etapas) {
      if (etapaPodeAvancar(cartao.lead.status_id, etapas.statuses, cfg.etapaAnaliseId)) deps.simular(cartao.lead.id, 'moveria', 'etapa', String(cfg.etapaAnaliseId), 'análise agendada');
      deps.simular(cartao.lead.id, 'gravaria', 'nota', notaEnviada(a, cfg, { remarcada, movido: false, cartoes: cartao.abertos }), 'confirmação enviada');
    }
    await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, modelo.ok ? { enviada: true, ...(cartao ? {} : { semCartao }) } : { enviada: false, motivos: [motivo('modelo').texto] }, modelo.ok ? 'enviada' : 'nao:modelo', remarcada, cartao?.lead.id ?? null);
    return;
  }

  if (!modelo.ok) {
    logarUmaVez(`${ctx.unit.id}|modelo|${modelo.motivo}`, { unit: ctx.unit.slug, motivo: modelo.motivo }, `modelo não aprovado — não envio nada até a Meta aprovar: ${modelo.motivo}`);
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('modelo')], cartao, { nota: null, remarcada });
    return;
  }
  if (rodada.parar || rodada.enviados >= (ctx.tetoDeEnvios ?? TETO_DE_ENVIOS)) return; // a próxima rodada pega

  // 5. o mesmo cliente e o mesmo horário já confirmados por OUTRA atividade (a equipe lançou duas vezes): vale o ÚLTIMO horário que o telefone recebeu
  const doTelefone = await deps.marcas.listar(`tel-${chave}`);
  if (ultimaEntrega(doTelefone)?.epoch === a.epoch) {
    if (!seco) await deps.marcas.marcar(dono, kMarca(a.epoch, 'duplicada'));
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|duplicada`, { unit: ctx.unit.slug, atividade: a.id }, 'este cliente já foi confirmado neste horário (última mensagem dele) — esta atividade fica como duplicada');
    return;
  }

  // 6. o envio. A marca é RESERVADA antes do POST: se o banco falhar aqui, a exceção sobe e NADA é enviado.
  if (!(await deps.marcas.reservar(dono, kMarca(a.epoch, 'enviando')))) {
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|reservada`, { unit: ctx.unit.slug, atividade: a.id }, 'outro processo já reservou este envio — não envio');
    return;
  }
  const res = await deps.enviarModelo(telefone, vars);
  if (res.limiteDeTaxa) {
    await deps.marcas.desmarcar(dono, kMarca(a.epoch, 'enviando'));
    rodada.parar = true;
    logger.warn({ unit: ctx.unit.slug, restrito: !!res.restrito }, `${ID}: a Meta pediu para esperar${res.restrito ? ' (número RESTRITO por spam)' : ''} — paro esta rodada`);
    if (res.restrito) await deps.alertar(`🚫 Magalhães: a Meta RESTRINGIU o número (131048). A confirmação da análise parou até normalizar.`, 'restrito', 3600_000);
    return;
  }
  if (res.ok) {
    await deps.marcas.marcar(dono, kMarca(a.epoch, 'enviado'));
    await deps.marcas.marcar(`tel-${chave}`, kMarca(a.epoch, 'enviado')).catch((err) => logger.warn({ err: String(err) }, `${ID}: marca do telefone não gravada`));
    r.enviadas++;
    rodada.enviados++;
    logger.info({ unit: ctx.unit.slug, atividade: a.id, leadId: cartao?.lead.id ?? null, wamid: res.wamid, remarcada }, `${ID}: confirmação enviada`);
    await aposOEnvio(ctx, deps, rodada, r, a, comMarca(marcas, kMarca(a.epoch, 'enviado'), Date.now()), dono, cartao, remarcada, semCartao);
    return;
  }
  if (res.incerto) {
    // pode ter saído: conta no teto da rodada e a rodada PARA (uma Meta sem resposta não é hora de mandar a próxima)
    rodada.enviados++;
    rodada.parar = true;
    // o mesmo cliente e horário lançado em outra atividade não pode mandar de novo por cima de um envio que talvez saiu
    await deps.marcas.marcar(`tel-${chave}`, kMarca(a.epoch, 'enviando')).catch((err) => logger.warn({ err: String(err) }, `${ID}: marca do telefone não gravada`));
    logger.error({ unit: ctx.unit.slug, atividade: a.id, detalhe: String(JSON.stringify(res.detalhe)).slice(0, 300) }, `${ID}: a Meta ficou sem resposta — NÃO reenvio e paro a rodada; a equipe confere com o cliente`);
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('incerto')], cartao, { nota: 'incerto', remarcada });
    return;
  }
  await deps.marcas.marcar(dono, kMarca(a.epoch, 'falhou'));
  logger.error({ unit: ctx.unit.slug, atividade: a.id, detalhe: String(JSON.stringify(res.detalhe)).slice(0, 300) }, `${ID}: a Meta recusou o envio`);
  await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo('meta-recusou')], cartao, { nota: 'recusada', remarcada });
}

/** O coração do ciclo, sem rede nem banco de verdade (testável). */
export async function tratarAtividades(ctx: ContextoDoCiclo, atividades: ReadonlyArray<AtividadeBruta>, deps: DepsDoCiclo): Promise<ResumoDoCiclo> {
  const r: ResumoDoCiclo = { lidas: atividades.length, ignoradas: 0, foraDaJanela: 0, enviadas: 0, simuladas: 0, naoEnviadas: 0, avisosNoGrupo: 0, falhas: 0 };
  const agora = deps.agora();
  const dentro = dentroDaJanelaDeEnvio(agora, ctx.cfg.fuso);
  const rodada: Rodada = { buscas: new Map(), enviados: 0, parar: false };
  const leituras = atividades.map((bruta) => ({ bruta, l: lerAtividade(bruta, agora, { janelaHoras: ctx.janelaHoras }) }));
  // Duas atividades do MESMO telefone: nunca mandar dois horários ao mesmo cliente na mesma rodada. Vale a de `updated_at` mais recente.
  // O agrupamento olha TODAS as atividades abertas e futuras (sem a janela de 72 h): uma atividade velha que já entregou outro horário ao
  // cliente continua sendo a dona do horário dele; a janela só decide quem pode ENVIAR (o laço de baixo usa `leituras`, com a janela).
  const papeis = new Map<number, Papel>();
  const porTelefone = new Map<string, AnaliseLida[]>();
  for (const bruta of atividades) {
    const l = lerAtividade(bruta, agora, { janelaHoras: Number.POSITIVE_INFINITY });
    if (l.tipo === 'analise' && l.analise.chave) porTelefone.set(l.analise.chave, [...(porTelefone.get(l.analise.chave) ?? []), l.analise]);
  }
  for (const grupo of porTelefone.values()) {
    if (grupo.length < 2) continue;
    grupo.sort((x, y) => y.atualizadaEm - x.atualizadaEm || y.id - x.id);
    const vencedora = grupo[0]!;
    let todasEmConflito = false;
    // Horários diferentes: quem JÁ entregou ao cliente é a dona do horário dele. Só ela pode remarcar sozinha; se outra atividade (mais velha, mexida
    // por qualquer motivo) passa na frente, ninguém envia nada e a equipe confere (senão o cliente recebe 15h e depois 10h).
    if (grupo.some((x) => x.epoch !== vencedora.epoch)) {
      try {
        let dona: { id: number; em: number } | null = null;
        for (const x of grupo) {
          const e = ultimaEntrega(await deps.marcas.listar(`tram-${x.id}`));
          if (e && (!dona || e.em > dona.em)) dona = { id: x.id, em: e.em };
        }
        todasEmConflito = dona !== null && dona.id !== vencedora.id;
      } catch (err) {
        todasEmConflito = true; // sem ler as marcas, não arrisca: ninguém envia e a equipe confere
        logger.warn({ err: String(err), unit: ctx.unit.slug }, `${ID}: não consegui ler as marcas para decidir entre atividades do mesmo telefone`);
      }
    }
    for (const x of todasEmConflito ? grupo : grupo.slice(1)) papeis.set(x.id, x.epoch === vencedora.epoch && !todasEmConflito ? 'duplicada' : 'conflito');
  }
  for (const { bruta, l } of leituras) {
    if (l.tipo === 'ignorar') {
      r.ignoradas++;
      // título cancelado: só registra; o grupo não precisa de "NÃO enviada" para o que nem é mais para acontecer
      if (l.registrar) logarUmaVez(`${ctx.unit.id}|${bruta.id}|cancelada`, { unit: ctx.unit.slug, atividade: bruta.id }, `não enviei: ${l.porque}`);
      continue;
    }
    // fora de 8h–20h nada sai e nada é escrito: espera a próxima rodada
    if (!dentro) {
      r.foraDaJanela++;
      continue;
    }
    if (rodada.parar) break;
    try {
      await tratarUma(ctx, deps, rodada, r, l.analise, papeis.get(l.analise.id));
    } catch (err) {
      r.falhas++;
      logger.error({ err: String(err), unit: ctx.unit.slug, atividade: l.analise.id }, `${ID}: falhou nesta análise — as marcas garantem que não repito o envio`);
    }
  }
  return r;
}

// ── o mundo de verdade ──────────────────────────────────────────────────────────────────────────────────────────────

const hojeNoFuso = (agora: Date, fuso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);

/** Atividades Event/Task ainda abertas que começam de hoje em diante (as futuras). Só leitura (GET). */
async function lerDoTramitacao(unit: Pick<Unit, 'id'>, chave: string, cfg: ConfigDaUnidade, agora: Date): Promise<AtividadeBruta[]> {
  const todas: AtividadeBruta[] = [];
  for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
    const r = await tramitacaoGet<{ activities?: AtividadeBruta[]; pagination?: { pages?: number } }>(unit.id, chave, '/v1/atividades', {
      type: [...TIPOS_DA_AGENDA],
      completed: false,
      from: hojeNoFuso(agora, cfg.fuso),
      per_page: POR_PAGINA,
      page: pagina,
    });
    todas.push(...(r?.activities ?? []));
    const paginas = Number(r?.pagination?.pages ?? 1);
    if (pagina >= paginas) break;
    if (pagina === MAX_PAGINAS) logger.warn({ unit: unit.id, paginas, lidas: todas.length }, `${ID}: a agenda tem mais de ${MAX_PAGINAS * POR_PAGINA} atividades abertas — as últimas ficaram de fora desta rodada`);
  }
  return todas;
}

export function avisarGrupoDoAmbiente(env: NodeJS.ProcessEnv = process.env): DepsDoCiclo['avisarGrupo'] {
  const grupo = env.MAGALHAES_CONFIRMACAO_GRUPO?.trim();
  const url = env.MAGALHAES_CONFIRMACAO_EVOLUTION_URL?.trim();
  const header = env.MAGALHAES_CONFIRMACAO_EVOLUTION_HEADER || env.EVOLUTION_ALERT_HEADER;
  const valor = env.MAGALHAES_CONFIRMACAO_EVOLUTION_VALUE || env.EVOLUTION_ALERT_VALUE;
  if (!grupo || !url || !header || !valor) return null;
  return (texto) => enviarPelaEvolutionComResultado({ url, header, valor, numero: grupo, texto });
}

const buscaDaMeta: BuscaDaMeta = async (url, token) => {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  return { ok: r.ok, corpo: await r.json().catch(() => null) };
};

/**
 * Pergunta à Meta (via `conferirModeloNaMeta`, a mesma do disparo) e separa as duas respostas "não": o modelo ESTÁ lá e não vale (PENDING, REJECTED,
 * texto diferente: `passageira: false`, o grupo é avisado) e a Meta que não respondeu, recusou o token ou a unidade sem credencial
 * (`passageira: true`: não é "modelo não aprovado", espera a próxima rodada sem alarme).
 */
export async function conferirModeloDaUnidade(
  unit: Pick<Unit, 'metaWabaId' | 'metaPhoneNumberId' | 'metaAccessToken'>,
  buscar: BuscaDaMeta = buscaDaMeta,
): Promise<ResultadoDoModelo> {
  let consultou = false;
  let semResposta = false;
  const res = await conferirModeloNaMeta(
    unit,
    { template: MODELO.template, idioma: MODELO.idioma, textoModelo: MODELO.textoModelo, variaveis: [], cabecalho: null },
    async (url, token) => {
      consultou = true;
      try {
        const r = await buscar(url, token);
        if (!r.ok || !Array.isArray((r.corpo as { data?: unknown } | null)?.data)) semResposta = true;
        return r;
      } catch (err) {
        semResposta = true;
        throw err;
      }
    },
  );
  if (res.ok) return res;
  return { ok: false, motivo: res.motivo, passageira: !consultou || semResposta };
}

/** Cada assunto tem a SUA trava: o alerta de "Meta fora" não cala o de "número restrito" (nem o contrário). */
export function criarAlertador(enviar: (texto: string) => Promise<unknown>, agora: () => number = Date.now): DepsDoCiclo['alertar'] {
  const ultimo = new Map<string, number>();
  return async (texto, chave, intervaloMs) => {
    const t = agora();
    const antes = ultimo.get(chave);
    if (antes !== undefined && t - antes < intervaloMs) return;
    // a trava só vale se o aviso SAIU: Telegram sem token ou fora do ar não pode calar o assunto por horas
    if ((await enviar(texto)) !== false) ultimo.set(chave, t);
  };
}
/** O DD-Avisos (Telegram do João, TELEGRAM_BOT_TOKEN no env): o canal dos avisos técnicos do backend. O alerta por WhatsApp (alertas2) falhou 8 de 8 em 7 dias. */
const alertador = criarAlertador((t) => enviarTelegram(t));

function depsDeVerdade(unit: Unit): DepsDoCiclo {
  const cred = credenciaisDaUnidade(unit);
  return {
    agora: () => new Date(),
    kommo: createKommoClient(unit),
    conferirModelo: () => conferirModeloDaUnidade(unit),
    enviarModelo: async (para, variaveis) =>
      cred
        ? enviarTemplate(cred, { para, nome: MODELO.template, idioma: MODELO.idioma, corpo: variaveis })
        : { ok: false, wamid: null, detalhe: 'unidade sem credencial da Meta', incerto: false },
    marcas: {
      listar: async (dono) =>
        new Map((await prisma.cardAlert.findMany({ where: { unitId: unit.id, leadId: dono, ruleKey: { startsWith: PREFIXO } }, select: { ruleKey: true, createdAt: true } })).map((m) => [m.ruleKey, m.createdAt.getTime()] as const)),
      marcar: async (dono, chave) => {
        await prisma.cardAlert.upsert({
          where: { unitId_leadId_ruleKey: { unitId: unit.id, leadId: dono, ruleKey: chave } },
          create: { unitId: unit.id, leadId: dono, ruleKey: chave },
          update: { createdAt: new Date() },
        });
      },
      reservar: async (dono, chave) => (await prisma.cardAlert.createMany({ data: [{ unitId: unit.id, leadId: dono, ruleKey: chave }], skipDuplicates: true })).count === 1,
      desmarcar: async (dono, chave) => {
        await prisma.cardAlert.deleteMany({ where: { unitId: unit.id, leadId: dono, ruleKey: chave } });
      },
      limpar: async (dono, prefixo) => {
        await prisma.cardAlert.deleteMany({ where: { unitId: unit.id, leadId: dono, ruleKey: { startsWith: prefixo } } });
      },
    },
    avisarGrupo: avisarGrupoDoAmbiente(),
    simular: (leadId, acao, alvo, valor, motivo) => registrarSimulacao(unit, ID, { leadId, acao, alvo, valor, motivo: motivo ?? null }),
    alertar: alertador,
  };
}

/** Log da varredura SÓ quando muda: análise travada (sem telefone, sem cartão) não pode encher o log de 10 em 10 min. Envio e aviso ao grupo sempre logam. */
export function devoLogarAVarredura(unitSlug: string, estado: string, r: ResumoDoCiclo): boolean {
  const chave = `${estado}|${r.simuladas}|${r.naoEnviadas}|${r.falhas}`;
  const mudou = ultimoResumoDaUnidade.get(unitSlug) !== chave;
  ultimoResumoDaUnidade.set(unitSlug, chave);
  return !!(r.enviadas || r.avisosNoGrupo || (mudou && (r.simuladas || r.naoEnviadas || r.falhas)));
}

async function varrerUnidade(unit: Unit, cfg: ConfigDaUnidade): Promise<void> {
  const estado = estadoDaAutomacao(unit.slug, ID, process.env.MAGALHAES_CONFIRMACAO_ANALISE_SLUGS);
  if (estado === 'desligado') return;
  const chave = await chaveDaUnidade(unit.id, 'tramitacao');
  if (!chave) {
    logarUmaVez(`${unit.id}|sem-chave`, { unit: unit.slug }, 'a unidade não tem chave do Tramitação válida no cofre — nada a ler');
    return;
  }
  const deps = depsDeVerdade(unit);
  const atividades = await lerDoTramitacao(unit, chave.chave, cfg, deps.agora());
  const horas = Number(process.env.MAGALHAES_CONFIRMACAO_JANELA_HORAS);
  const r = await tratarAtividades({ unit, cfg, seco: estado !== 'ligado', ...(Number.isFinite(horas) && horas > 0 ? { janelaHoras: horas } : {}) }, atividades, deps);
  if (devoLogarAVarredura(unit.slug, estado, r)) logger.info({ unit: unit.slug, estado, ...r }, `${ID}: varredura`);
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

async function varrer(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const unidades = await prisma.unit.findMany({ where: { slug: { in: Object.keys(CONFIG_POR_UNIDADE) }, isActive: true, kommoAccessToken: { not: null }, kommoSubdomain: { not: null } } });
    for (const unit of unidades) {
      const cfg = CONFIG_POR_UNIDADE[unit.slug];
      if (!cfg) continue;
      await varrerUnidade(unit, cfg).catch((err) => logger.warn({ err: String(err), unit: unit.slug }, `${ID}: varredura falhou`));
    }
  } finally {
    rodando = false;
  }
}

export function startConfirmacaoAnaliseWorker(): void {
  if (timer) return;
  primeira = setTimeout(() => void varrer(), PRIMEIRA_VARREDURA_MS);
  timer = setInterval(() => void varrer(), SWEEP_MS);
  logger.info(`${ID}: worker iniciado`);
}

export function stopConfirmacaoAnaliseWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
