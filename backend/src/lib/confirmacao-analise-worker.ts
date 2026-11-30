/**
 * Confirmação da ANÁLISE agendada no Tramitação (Magalhães Advocacia) — o worker. As regras de leitura moram em `confirmacao-analise.ts`.
 *
 * Quando a equipe marca a análise na agenda do Tramitação (atividade Event ou Task, título começando com "Atendimento"), a cada 10 min este worker:
 *  1. acha o cartão aberto do cliente no Kommo, pelo telefone da descrição (sem cartão, NÃO envia: na dúvida de quem é, nada sai);
 *  2. confere na Meta que o modelo `confirmacao_analise_agendada` está APROVADO e com o texto que temos;
 *  3. manda o modelo pelo WhatsApp oficial;
 *  4. move o cartão para «4 - Análise agendada» (só quem está ANTES dela) e deixa a nota — o que sai pela API não aparece no Kommo;
 *  5. avisa o GRUPO da equipe, uma mensagem por análise, com a confirmação enviada OU o motivo de não ter saído.
 *
 * Automação `magalhaes-confirmacao-analise` (MAGALHAES_CONFIRMACAO_ANALISE_SLUGS), nasce DESLIGADA. Em «só no papel» decide e registra
 * («mandaria…» na tela e no log): não manda ao cliente, não move, não escreve nota, não manda ao grupo e não grava marca nenhuma.
 *
 * Envio é irreversível, então a marca "enviando" entra no banco ANTES do POST e só sai se a Meta disser que NÃO recebeu (limite de taxa).
 * Qualquer outra dúvida (timeout, 5xx) deixa a marca: nunca reenvia por conta própria. Remarcou (o `inicio` mudou) = marcação nova = novo envio.
 *
 * Configuração do aviso ao grupo (nada disso mora no código):
 *  - MAGALHAES_CONFIRMACAO_GRUPO: o id do grupo (…@g.us);
 *  - MAGALHAES_CONFIRMACAO_EVOLUTION_URL: …/message/sendText/<instância que está no grupo>;
 *  - MAGALHAES_CONFIRMACAO_EVOLUTION_HEADER / _VALUE: o cabeçalho da chave da Evolution (padrão: os do EVOLUTION_ALERT_*).
 * Sem isso o cliente é confirmado do mesmo jeito e o log diz que o grupo não foi avisado.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { createKommoClient, type KommoClient, type KommoLead, type KommoPipelineStatus } from '../services/kommo.service.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { registrarSimulacao, type AcaoSimulada } from './so-no-papel.js';
import { chaveDaUnidade } from './integracoes/chaves.js';
import { tramitacaoGet } from './integracoes/tramitacao.js';
import { credenciaisDaUnidade, enviarTemplate, type ResultadoDoTemplate } from './whatsapp-meta.js';
import { conferirModeloNaMeta } from './disparo/modelo.js';
import { mesmoNumero } from './disparo/conferencia.js';
import { avisarJoao, enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from './alerta-whatsapp.js';
import {
  CONFIG_POR_UNIDADE,
  MODELO,
  TEXTO_DO_MOTIVO,
  avisoDoGrupo,
  TIPOS_DA_AGENDA,
  dentroDaJanelaDeEnvio,
  etapaJaPassou,
  etapaPodeAvancar,
  lerAtividade,
  notaEnviada,
  notaNaoEnviada,
  quando,
  variaveisDoModelo,
  type AnaliseLida,
  type AtividadeBruta,
  type ConfigDaUnidade,
  type DesfechoDoAviso,
} from './confirmacao-analise.js';

export const ID = 'magalhaes-confirmacao-analise';
const SWEEP_MS = 10 * 60_000;
const PRIMEIRA_VARREDURA_MS = 2 * 60_000;
/** teto de mensagens ao cliente por rodada: a 1ª passada depois de ligar nunca vira rajada */
const TETO_DE_ENVIOS = 10;
const MAX_PAGINAS = 5;
const POR_PAGINA = 100;
/** o aviso ao grupo recusado pela Evolution é tentado de novo na rodada seguinte, até aqui */
const TENTATIVAS_DO_AVISO = 6;
const PREFIXO = 'confirmacao_analise:';
const GANHO = 142;
const PERDIDO = 143;

// ── o que o ciclo precisa de fora (injetável: o teste usa Kommo, Meta, banco e Evolution falsos) ─────────────────────

export interface DepsDoCiclo {
  agora: () => Date;
  kommo: Pick<KommoClient, 'buscarContatosPorTelefone' | 'listLeadsPorIds' | 'listPipelines' | 'setLeadPipeline' | 'addLeadNote'>;
  /** a Meta tem o modelo APROVADO e com o texto que temos? */
  conferirModelo: () => Promise<{ ok: true } | { ok: false; motivo: string }>;
  enviarModelo: (para: string, variaveis: string[]) => Promise<ResultadoDoTemplate>;
  /** Marcas persistentes por dono (`tram-<id>` ou `tel-<chave>`). `marcar` e `listar` LANÇAM se o banco falhar: sem marca não se envia. */
  marcas: {
    listar: (dono: string) => Promise<ReadonlySet<string>>;
    marcar: (dono: string, chave: string) => Promise<void>;
    /** cria a marca SÓ se ainda não existe: true = reservei, false = outro processo já reservou (então não envia) */
    reservar: (dono: string, chave: string) => Promise<boolean>;
    desmarcar: (dono: string, chave: string) => Promise<void>;
  };
  /** manda o texto ao grupo da equipe; null = sem grupo/Evolution configurados */
  avisarGrupo: ((texto: string) => Promise<ResultadoDoEnvio>) | null;
  simular: (leadId: number, acao: AcaoSimulada, alvo: string, valor: string, motivo?: string) => void;
  alertar: (texto: string) => Promise<void>;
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

type Cartao = { lead: KommoLead; abertos: number };
type Busca = { tipo: 'achado'; cartao: Cartao } | { tipo: 'nenhum' } | { tipo: 'erro'; motivo: string };

const TETO_DA_BUSCA_POR_TELEFONE = 50;
const logados = new Set<string>();
const tentativasDoAviso = new Map<string, number>();

/** Só para teste. */
export function _esquecerOEstadoParaTeste(): void {
  logados.clear();
  tentativasDoAviso.clear();
}

/** Loga uma vez por processo: "não enviei" a cada 10 min por 3 semanas é ruído. */
function logarUmaVez(chave: string, dados: Record<string, unknown>, msg: string): void {
  if (logados.has(chave)) return;
  logados.add(chave);
  if (logados.size > 5000) logados.clear();
  logger.info(dados, `${ID}: ${msg}`);
}

const kMarca = (epoch: number, sufixo: string): string => `${PREFIXO}${epoch}:${sufixo}`;
const slugDoMotivo = (m: string): string => m.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/** O cartão ABERTO do cliente no Comercial, pelo telefone (o mais recente). Cada contato que a busca difusa devolve é conferido pelo número. */
async function acharCartao(deps: DepsDoCiclo, cfg: ConfigDaUnidade, chave: string): Promise<Busca> {
  try {
    const achados = await deps.kommo.buscarContatosPorTelefone(chave.slice(2), TETO_DA_BUSCA_POR_TELEFONE);
    if (achados.length >= TETO_DA_BUSCA_POR_TELEFONE) return { tipo: 'erro', motivo: 'a busca por telefone voltou cheia: não dá para afirmar quem é' };
    const ids = new Set<number>();
    for (const c of achados) if (c.telefones.some((t) => mesmoNumero(t, chave))) for (const id of c.leadIds) ids.add(id);
    if (ids.size === 0) return { tipo: 'nenhum' };
    const leads = await deps.kommo.listLeadsPorIds([...ids]);
    const abertos = leads.filter((l) => l.pipeline_id === cfg.pipelineId && l.status_id !== GANHO && l.status_id !== PERDIDO);
    if (abertos.length === 0) return { tipo: 'nenhum' };
    abertos.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0) || b.id - a.id);
    return { tipo: 'achado', cartao: { lead: abertos[0]!, abertos: abertos.length } };
  } catch (err) {
    return { tipo: 'erro', motivo: String(err).slice(0, 200) };
  }
}

interface Rodada {
  modelo?: Promise<{ ok: true } | { ok: false; motivo: string }>;
  etapas?: Promise<{ statuses: KommoPipelineStatus[]; ok: boolean } | null>;
  buscas: Map<string, Promise<Busca>>;
  enviados: number;
  parar: boolean;
}

const normalizar = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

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
  if (!p) rodada.buscas.set(chave, (p = acharCartao(deps, cfg, chave)));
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
  marcas: ReadonlySet<string>,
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

/** "Não enviei: motivo" — log (uma vez), nota no cartão quando a equipe precisa agir, e aviso no grupo. */
async function naoEnviei(
  ctx: ContextoDoCiclo,
  deps: DepsDoCiclo,
  rodada: Rodada,
  r: ResumoDoCiclo,
  a: AnaliseLida,
  marcas: ReadonlySet<string>,
  dono: string,
  motivos: string[],
  cartao: Cartao | null,
  opc: { notaNoCartao: boolean; remarcada: boolean },
): Promise<void> {
  const sufixo = slugDoMotivo(motivos.join('-'));
  r.naoEnviadas++;
  logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|nao|${sufixo}`, { unit: ctx.unit.slug, atividade: a.id, quando: quando(a, ctx.cfg), motivos }, `não enviei: ${motivos.join('; ')}`);
  if (cartao && opc.notaNoCartao) {
    const texto = notaNaoEnviada(a, ctx.cfg, motivos);
    if (ctx.seco) deps.simular(cartao.lead.id, 'gravaria', 'nota', texto, 'não enviei: a equipe precisa completar');
    else if (!marcas.has(kMarca(a.epoch, `nota:${sufixo}`))) {
      await deps.kommo.addLeadNote(cartao.lead.id, texto);
      await deps.marcas.marcar(dono, kMarca(a.epoch, `nota:${sufixo}`));
    }
  }
  await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, { enviada: false, motivos }, `nao:${sufixo}`, opc.remarcada, cartao?.lead.id ?? null);
}

/**
 * Depois que a confirmação saiu: move o cartão (só quem está antes da etapa), deixa a nota e avisa o grupo. Cada passo tem a sua marca,
 * então uma falha no meio é refeita na rodada seguinte SEM reenviar a mensagem ao cliente.
 */
async function aposOEnvio(
  ctx: ContextoDoCiclo,
  deps: DepsDoCiclo,
  rodada: Rodada,
  r: ResumoDoCiclo,
  a: AnaliseLida,
  marcas: ReadonlySet<string>,
  dono: string,
  cartao: Cartao | null,
  remarcada: boolean,
): Promise<void> {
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
  await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, { enviada: true }, 'enviada', remarcada, cartao?.lead.id ?? null);
}

async function tratarUma(ctx: ContextoDoCiclo, deps: DepsDoCiclo, rodada: Rodada, r: ResumoDoCiclo, a: AnaliseLida): Promise<void> {
  const { cfg, seco } = ctx;
  const dono = `tram-${a.id}`;
  const marcas = await deps.marcas.listar(dono);
  const remarcada = [...marcas].some((m) => m.startsWith(PREFIXO) && m.endsWith(':enviado') && !m.startsWith(kMarca(a.epoch, '')));

  const resolvida = marcas.has(kMarca(a.epoch, 'enviado')) || marcas.has(kMarca(a.epoch, 'falhou')) || marcas.has(kMarca(a.epoch, 'enviando'));

  // 1. falta dado: não envia. Com telefone legível acha o cartão, só para deixar a nota que pede à equipe completar.
  // (marcação já resolvida e a equipe mexeu na descrição depois: não vira "não enviei" para uma confirmação que já saiu)
  if (a.recusas.length > 0) {
    if (resolvida) return;
    const cartao = a.chave ? await buscarUmaVez(deps, cfg, rodada, a.chave) : null;
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, a.recusas.map((x) => TEXTO_DO_MOTIVO[x]), cartao?.tipo === 'achado' ? cartao.cartao : null, { notaNoCartao: true, remarcada });
    return;
  }
  const chave = a.chave!;
  const telefone = a.telefone!;

  // 2. já resolvida em rodada anterior (só existe em «ligado»: o seco não grava marca)
  if (marcas.has(kMarca(a.epoch, 'enviado'))) {
    const semCartao = !marcas.has(kMarca(a.epoch, 'cartao'));
    if (!semCartao && marcas.has(kMarca(a.epoch, 'grupo:enviada'))) return;
    const b = semCartao ? await buscarUmaVez(deps, cfg, rodada, chave) : null;
    if (b?.tipo === 'erro') {
      r.falhas++;
      return; // não deu para procurar o cartão: tenta na próxima rodada
    }
    // o cartão sumiu depois do envio (contato mesclado ou apagado): encerra o passo em vez de procurar de 10 em 10 min
    if (b?.tipo === 'nenhum') await deps.marcas.marcar(dono, kMarca(a.epoch, 'cartao'));
    await aposOEnvio(ctx, deps, rodada, r, a, marcas, dono, b?.tipo === 'achado' ? b.cartao : null, remarcada);
    return;
  }
  if (marcas.has(kMarca(a.epoch, 'falhou')) || marcas.has(kMarca(a.epoch, 'enviando'))) {
    // a Meta recusou de vez, ou ficou sem resposta (pode ter saído): nunca reenvia por conta própria; o aviso ao grupo ainda é garantido
    const motivo = marcas.has(kMarca(a.epoch, 'falhou')) ? TEXTO_DO_MOTIVO['meta-recusou'] : TEXTO_DO_MOTIVO.incerto;
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [motivo], null, { notaNoCartao: false, remarcada });
    return;
  }

  // 3. o cartão
  const busca = await buscarUmaVez(deps, cfg, rodada, chave);
  if (busca.tipo === 'erro') {
    r.falhas++;
    logger.warn({ unit: ctx.unit.slug, atividade: a.id, motivo: busca.motivo }, `${ID}: não consegui procurar o cartão no Kommo — tento na próxima rodada`);
    return;
  }
  if (busca.tipo === 'nenhum') {
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [TEXTO_DO_MOTIVO['sem-cartao']], null, { notaNoCartao: false, remarcada });
    return;
  }
  const cartao = busca.cartao;

  // 3b. as etapas do funil: sem elas (ou com a etapa de destino errada) não dá para saber se o cliente já passou da análise
  const etapas = await etapasDoFunil(deps, cfg, rodada);
  if (!etapas || !etapas.ok) {
    r.falhas++;
    logarUmaVez(`${ctx.unit.id}|etapas|${etapas ? 'errada' : 'ilegivel'}`, { unit: ctx.unit.slug, etapa: cfg.etapaAnaliseId }, etapas ? 'a etapa de destino não é «Análise agendada» neste funil — não envio nem movo nada até conferir a configuração' : 'não consegui ler as etapas do funil — tento na próxima rodada');
    return;
  }
  // quem já foi atendido (Compareceu, Contrato assinado) não recebe «parabéns pelo primeiro passo»: a equipe é avisada no grupo
  if (etapaJaPassou(cartao.lead.status_id, etapas.statuses, cfg.etapaAnaliseId)) {
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [TEXTO_DO_MOTIVO['cartao-adiante']], cartao, { notaNoCartao: false, remarcada });
    return;
  }

  // 4. o modelo está aprovado na Meta?
  rodada.modelo ??= deps.conferirModelo();
  const modelo = await rodada.modelo;
  const vars = variaveisDoModelo(a, cfg);

  if (seco) {
    r.simuladas++;
    if (!modelo.ok) {
      deps.simular(cartao.lead.id, 'pularia', 'mensagem', vars.join(' | '), modelo.motivo);
      logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|seco-modelo`, { unit: ctx.unit.slug, atividade: a.id, motivo: modelo.motivo }, `seco: não enviaria — ${modelo.motivo}`);
    } else {
      deps.simular(cartao.lead.id, 'mandaria', 'mensagem', vars.join(' | '), `${MODELO.template} para o cliente do cartão ${cartao.lead.id}`);
    }
    if (etapaPodeAvancar(cartao.lead.status_id, etapas.statuses, cfg.etapaAnaliseId)) deps.simular(cartao.lead.id, 'moveria', 'etapa', String(cfg.etapaAnaliseId), 'análise agendada');
    deps.simular(cartao.lead.id, 'gravaria', 'nota', notaEnviada(a, cfg, { remarcada, movido: false, cartoes: cartao.abertos }), 'confirmação enviada');
    await avisarOGrupo(ctx, deps, rodada, r, a, marcas, dono, modelo.ok ? { enviada: true } : { enviada: false, motivos: [TEXTO_DO_MOTIVO.modelo] }, modelo.ok ? 'enviada' : 'nao:modelo', remarcada, cartao.lead.id);
    return;
  }

  if (!modelo.ok) {
    logarUmaVez(`${ctx.unit.id}|modelo|${modelo.motivo}`, { unit: ctx.unit.slug, motivo: modelo.motivo }, `modelo não aprovado — não envio nada até a Meta aprovar: ${modelo.motivo}`);
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [TEXTO_DO_MOTIVO.modelo], cartao, { notaNoCartao: false, remarcada });
    return;
  }
  if (rodada.parar || rodada.enviados >= (ctx.tetoDeEnvios ?? TETO_DE_ENVIOS)) return; // a próxima rodada pega

  // 5. o mesmo cliente e o mesmo horário já confirmados por OUTRA atividade (a equipe lançou duas vezes)
  const doTelefone = await deps.marcas.listar(`tel-${chave}`);
  if (doTelefone.has(kMarca(a.epoch, 'enviado'))) {
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|duplicada`, { unit: ctx.unit.slug, atividade: a.id }, 'este cliente já foi confirmado neste horário por outra atividade — não envio de novo');
    return;
  }

  // 6. o envio. A marca entra ANTES do POST: se o banco falhar aqui, a exceção sobe e NADA é enviado.
  if (!(await deps.marcas.reservar(dono, kMarca(a.epoch, 'enviando')))) {
    logarUmaVez(`${ctx.unit.id}|${a.id}|${a.epoch}|reservada`, { unit: ctx.unit.slug, atividade: a.id }, 'outro processo já reservou este envio — não envio');
    return;
  }
  const res = await deps.enviarModelo(telefone, vars);
  if (res.limiteDeTaxa) {
    await deps.marcas.desmarcar(dono, kMarca(a.epoch, 'enviando'));
    rodada.parar = true;
    logger.warn({ unit: ctx.unit.slug, restrito: !!res.restrito }, `${ID}: a Meta pediu para esperar${res.restrito ? ' (número RESTRITO por spam)' : ''} — paro esta rodada`);
    if (res.restrito) await deps.alertar(`🚫 Magalhães: a Meta RESTRINGIU o número (131048). A confirmação da análise parou até normalizar.`);
    return;
  }
  if (res.ok) {
    await deps.marcas.marcar(dono, kMarca(a.epoch, 'enviado'));
    await deps.marcas.marcar(`tel-${chave}`, kMarca(a.epoch, 'enviado')).catch((err) => logger.warn({ err: String(err) }, `${ID}: marca do telefone não gravada`));
    r.enviadas++;
    rodada.enviados++;
    logger.info({ unit: ctx.unit.slug, atividade: a.id, leadId: cartao.lead.id, wamid: res.wamid, remarcada }, `${ID}: confirmação enviada`);
    const atual = new Set([...marcas, kMarca(a.epoch, 'enviado')]);
    await aposOEnvio(ctx, deps, rodada, r, a, atual, dono, cartao, remarcada);
    return;
  }
  if (res.incerto) {
    logger.error({ unit: ctx.unit.slug, atividade: a.id, detalhe: String(JSON.stringify(res.detalhe)).slice(0, 300) }, `${ID}: a Meta ficou sem resposta — NÃO reenvio; a equipe confere com o cliente`);
    await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [TEXTO_DO_MOTIVO.incerto], cartao, { notaNoCartao: true, remarcada });
    return;
  }
  await deps.marcas.marcar(dono, kMarca(a.epoch, 'falhou'));
  logger.error({ unit: ctx.unit.slug, atividade: a.id, detalhe: String(JSON.stringify(res.detalhe)).slice(0, 300) }, `${ID}: a Meta recusou o envio`);
  await naoEnviei(ctx, deps, rodada, r, a, marcas, dono, [TEXTO_DO_MOTIVO['meta-recusou']], cartao, { notaNoCartao: true, remarcada });
}

/** O coração do ciclo, sem rede nem banco de verdade (testável). */
export async function tratarAtividades(ctx: ContextoDoCiclo, atividades: ReadonlyArray<AtividadeBruta>, deps: DepsDoCiclo): Promise<ResumoDoCiclo> {
  const r: ResumoDoCiclo = { lidas: atividades.length, ignoradas: 0, foraDaJanela: 0, enviadas: 0, simuladas: 0, naoEnviadas: 0, avisosNoGrupo: 0, falhas: 0 };
  const agora = deps.agora();
  const dentro = dentroDaJanelaDeEnvio(agora, ctx.cfg.fuso);
  const rodada: Rodada = { buscas: new Map(), enviados: 0, parar: false };
  for (const bruta of atividades) {
    const l = lerAtividade(bruta, agora, { janelaHoras: ctx.janelaHoras });
    if (l.tipo === 'ignorar') {
      r.ignoradas++;
      continue;
    }
    // fora de 8h–20h nada sai e nada é escrito: espera a próxima rodada
    if (!dentro) {
      r.foraDaJanela++;
      continue;
    }
    if (rodada.parar) break;
    try {
      await tratarUma(ctx, deps, rodada, r, l.analise);
    } catch (err) {
      r.falhas++;
      logger.error({ err: String(err), unit: ctx.unit.slug, atividade: l.analise.id }, `${ID}: falhou nesta análise — as marcas garantem que não repito o envio`);
    }
  }
  return r;
}

// ── o mundo de verdade ──────────────────────────────────────────────────────────────────────────────────────────────

const hojeNoFuso = (agora: Date, fuso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);

/** Atividades Event ainda abertas que começam de hoje em diante (as futuras). Só leitura (GET). */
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

function depsDeVerdade(unit: Unit): DepsDoCiclo {
  const cred = credenciaisDaUnidade(unit);
  return {
    agora: () => new Date(),
    kommo: createKommoClient(unit),
    conferirModelo: () => conferirModeloNaMeta(unit, { template: MODELO.template, idioma: MODELO.idioma, textoModelo: MODELO.textoModelo, variaveis: [], cabecalho: null }),
    enviarModelo: async (para, variaveis) =>
      cred
        ? enviarTemplate(cred, { para, nome: MODELO.template, idioma: MODELO.idioma, corpo: variaveis })
        : { ok: false, wamid: null, detalhe: 'unidade sem credencial da Meta', incerto: false },
    marcas: {
      listar: async (dono) =>
        new Set((await prisma.cardAlert.findMany({ where: { unitId: unit.id, leadId: dono, ruleKey: { startsWith: PREFIXO } }, select: { ruleKey: true } })).map((m) => m.ruleKey)),
      marcar: async (dono, chave) => {
        await prisma.cardAlert.upsert({
          where: { unitId_leadId_ruleKey: { unitId: unit.id, leadId: dono, ruleKey: chave } },
          create: { unitId: unit.id, leadId: dono, ruleKey: chave },
          update: {},
        });
      },
      reservar: async (dono, chave) => (await prisma.cardAlert.createMany({ data: [{ unitId: unit.id, leadId: dono, ruleKey: chave }], skipDuplicates: true })).count === 1,
      desmarcar: async (dono, chave) => {
        await prisma.cardAlert.deleteMany({ where: { unitId: unit.id, leadId: dono, ruleKey: chave } });
      },
    },
    avisarGrupo: avisarGrupoDoAmbiente(),
    simular: (leadId, acao, alvo, valor, motivo) => registrarSimulacao(unit, ID, { leadId, acao, alvo, valor, motivo: motivo ?? null }),
    alertar: async (texto) => void (await avisarJoao(texto, `${ID}-restrito`, 60 * 60_000)),
  };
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
  if (r.enviadas || r.simuladas || r.naoEnviadas || r.avisosNoGrupo || r.falhas) logger.info({ unit: unit.slug, estado, ...r }, `${ID}: varredura`);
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
