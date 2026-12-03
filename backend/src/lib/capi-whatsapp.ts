/**
 * Sinal para o anúncio pelos botões da extensão (03/12/2026): «Lead qualificado» e «Agendou» viram um evento da Conversions API for Business
 * Messaging da Meta, no lugar da etiqueta Lead/Pago que a agência pede que a clínica ponha à mão no WhatsApp.
 *
 *   POST https://graph.facebook.com/<versão>/<DATASET_ID>/events
 *   { action_source: "business_messaging", messaging_channel: "whatsapp", event_name, event_time, event_id,
 *     user_data: { whatsapp_business_account_id, ctwa_clid } }       ← o ctwa_clid NÃO é hasheado
 *
 * Padrão (o combinado com a agência GAC): «Lead qualificado» = `LeadSubmitted`; «Agendou» = `Purchase` («Pago = agendou»). O nome do evento de
 * cada botão é configurável por unidade (`CAPI_WHATSAPP_CONFIG`).
 *
 * REGRAS (as armadilhas desta base):
 *  - NASCE DESLIGADA (`capi-whatsapp`). «Só no papel» não chama a Meta NEM PARA DESCOBRIR O DATASET: registra «enviaria» e loga.
 *  - UM evento por (conversa, botão): a linha `sinal-capi:<botão>` de `chatwoot_regua_disparo` (UNIQUE caixa+conversa+regra+chave) é gravada ANTES da
 *    chamada. Resposta de erro da Meta desfaz a linha (o botão pode ser apertado de novo); tempo esgotado SEM resposta pode ter ido: fica «incerto» e
 *    não repete (melhor um evento a menos que dois). A Meta não deduplica este caminho.
 *  - Unidade que JÁ etiqueta à mão (`etiquetaManual`): não envia (contaria em dobro).
 *  - DOIS ESCRITORES DO MESMO EVENTO: `chatwoot-capi` (varredura de 10 min) já manda AddToCart/InitiateCheckout/Purchase quando a etapa muda. Se o
 *    botão for mapeado para um desses nomes e o `chatwoot-capi` estiver LIGADO/em seco na unidade, o botão NÃO envia (a Meta somaria os dois):
 *    só passa com `conviveComChatwootCapi: true` na configuração, decisão explícita. `LeadSubmitted` nunca conflita (o `chatwoot-capi` não o manda).
 *  - Sem `ctwa_clid` (lead orgânico, anúncio em Status): não manda e NÃO grava nada (se o clique aparecer depois, o botão ainda vale).
 *  - `Purchase` exige valor (`valor` na configuração): não inventamos preço.
 *  - Nenhuma escrita no CRM: o estado dos botões mora na nossa tabela. Etapa nunca é mexida (mexer na etapa de quem está em Alta dispara parabéns).
 *
 * Dataset e token: o dataset vem da configuração (`datasetId`) ou da WABA da caixa (`GET /{WABA}/dataset`, só ligado); o token é o mesmo do
 * `chatwoot-capi` (`META_CAPI_TOKEN_<SUFIXO>` / `META_ADS_TOKEN_<SUFIXO>` / `units.meta_access_token`). Segredo nunca no log.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { configDaUnidade, type PortaDaMeta, type ResultadoDaMeta } from './chatwoot-capi.js';
import { referraisGuardados } from './kapso-referral.js';

export const ID_CAPI_WHATSAPP = 'capi-whatsapp';
export const estadoDoCapiWhatsapp = (slug: string): Estado => estadoDaAutomacao(slug, ID_CAPI_WHATSAPP, process.env.CAPI_WHATSAPP_SLUGS);

export const TIPOS_DE_SINAL = ['lead_qualificado', 'agendou'] as const;
export type TipoDeSinal = (typeof TIPOS_DE_SINAL)[number];
export const ehTipoDeSinal = (v: unknown): v is TipoDeSinal => typeof v === 'string' && (TIPOS_DE_SINAL as readonly string[]).includes(v);

export const EVENTOS_ACEITOS = ['LeadSubmitted', 'Purchase', 'AddToCart', 'InitiateCheckout'] as const;
export type EventoMeta = (typeof EVENTOS_ACEITOS)[number];
/** O que o `chatwoot-capi` (outro escritor) já manda quando a etapa muda. */
export const EVENTOS_DO_CHATWOOT_CAPI: ReadonlySet<string> = new Set(['AddToCart', 'InitiateCheckout', 'Purchase']);

export const EVENTO_PADRAO: Readonly<Record<TipoDeSinal, EventoMeta>> = { lead_qualificado: 'LeadSubmitted', agendou: 'Purchase' };
export const REGRA_DO_SINAL = (tipo: TipoDeSinal) => `sinal-capi:${tipo}`;
export const REGRA_DO_SINAL_SECO = (tipo: TipoDeSinal) => `sinal-capi-seco:${tipo}`;
const CHAVE = 'v1';

// ── configuração por unidade ──────────────────────────────────────────────────────────────────────

export interface ConfigDoSinal {
  /** dataset da Meta (id numérico); sem ele, ligado descobre pela WABA da caixa */
  datasetId: string | null;
  /** a unidade já etiqueta Lead/Pago à mão no app: não enviar, para não contar em dobro */
  etiquetaManual: boolean;
  eventos: Record<TipoDeSinal, EventoMeta>;
  /** valor do `Purchase` (R$); sem ele o `Purchase` não sai */
  valor: number | null;
  /** aceita mandar AddToCart/InitiateCheckout/Purchase MESMO com o `chatwoot-capi` ativo (a Meta soma os dois) */
  conviveComChatwootCapi: boolean;
}

/**
 * `CAPI_WHATSAPP_CONFIG` = JSON `{ "<slug>": { "datasetId": "123", "etiquetaManual": false, "eventoLead": "LeadSubmitted", "eventoAgendou": "Purchase", "valor": 350,
 * "conviveComChatwootCapi": false } }`. JSON quebrado ou campo inválido cai no padrão SEGURO (sem dataset, sem valor: nada vai à Meta).
 */
export function configDoSinal(slug: string, env: NodeJS.ProcessEnv = process.env): ConfigDoSinal {
  let bruto: Record<string, unknown> = {};
  try {
    const j = JSON.parse(env.CAPI_WHATSAPP_CONFIG ?? '{}') as Record<string, unknown>;
    const da = j?.[slug];
    if (da && typeof da === 'object') bruto = da as Record<string, unknown>;
  } catch {
    bruto = {};
  }
  const evento = (v: unknown, padrao: EventoMeta): EventoMeta => ((EVENTOS_ACEITOS as readonly unknown[]).includes(v) ? (v as EventoMeta) : padrao);
  const valor = Number(bruto.valor);
  return {
    datasetId: /^\d{5,25}$/.test(String(bruto.datasetId ?? '').trim()) ? String(bruto.datasetId).trim() : null,
    etiquetaManual: bruto.etiquetaManual === true,
    eventos: { lead_qualificado: evento(bruto.eventoLead, EVENTO_PADRAO.lead_qualificado), agendou: evento(bruto.eventoAgendou, EVENTO_PADRAO.agendou) },
    valor: Number.isFinite(valor) && valor > 0 ? valor : null,
    conviveComChatwootCapi: bruto.conviveComChatwootCapi === true,
  };
}

// ── o evento ──────────────────────────────────────────────────────────────────────────────────────

export interface EntradaDoSinal {
  evento: EventoMeta;
  tipo: TipoDeSinal;
  caixa: number;
  conversa: number;
  /** segundos desde 1970 */
  eventTime: number;
  waba: string;
  ctwaClid: string;
  valor: number | null;
}

export function montarEventoDoSinal(e: EntradaDoSinal): Record<string, unknown> {
  const evento: Record<string, unknown> = {
    event_name: e.evento,
    event_time: e.eventTime,
    // o nome do botão entra no id: o mesmo evento por botões diferentes (se a configuração mapear os dois para o mesmo nome) não colide
    event_id: `sinal-${e.caixa}-${e.conversa}-${e.tipo}`,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: { whatsapp_business_account_id: e.waba, ctwa_clid: e.ctwaClid },
  };
  if (e.evento === 'Purchase') evento.custom_data = { currency: 'BRL', value: e.valor };
  return evento;
}

// ── portas ────────────────────────────────────────────────────────────────────────────────────────

export interface LinhaDoSinal {
  regra: string;
  modo: string;
  criadoEm: Date;
}

export interface ArmazemDeSinais {
  linhas(caixa: number, conversa: number): Promise<LinhaDoSinal[]>;
  /** false = já existia */
  registrar(caixa: number, conversa: number, regra: string, modo: string, texto: string, criadoEm: Date): Promise<boolean>;
  desfazer(caixa: number, conversa: number, regra: string): Promise<void>;
  /** o `modo` da linha (qualquer regra, inclusive a `capi:<Evento>` do `chatwoot-capi`); null = não existe */
  modoDaLinha(caixa: number, conversa: number, regra: string): Promise<string | null>;
  marcar(caixa: number, conversa: number, regra: string, modo: string): Promise<void>;
}

export function armazemDeSinaisDoBanco(): ArmazemDeSinais {
  return {
    async linhas(caixa, conversa) {
      return prisma.chatwootReguaDisparo.findMany({ where: { caixa, conversationId: conversa, regra: { startsWith: 'sinal-capi' } }, select: { regra: true, modo: true, criadoEm: true } });
    },
    async registrar(caixa, conversa, regra, modo, texto, criadoEm) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: conversa, regra, chave: CHAVE, modo, texto, criadoEm } });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    async modoDaLinha(caixa, conversa, regra) {
      const l = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: conversa, regra, chave: CHAVE }, select: { modo: true } });
      return l ? l.modo : null;
    },
    async desfazer(caixa, conversa, regra) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa, conversationId: conversa, regra, chave: CHAVE } });
    },
    async marcar(caixa, conversa, regra, modo) {
      await prisma.chatwootReguaDisparo.updateMany({ where: { caixa, conversationId: conversa, regra, chave: CHAVE }, data: { modo } });
    },
  };
}

export interface DepsDoSinal {
  armazem: ArmazemDeSinais;
  meta: PortaDaMeta;
  estado: (slug: string) => Estado;
  /** o outro escritor: o `chatwoot-capi` da unidade */
  estadoDoChatwootCapi: (slug: string) => Estado;
  config: (slug: string) => ConfigDoSinal;
  /** token da Meta da unidade (nunca vai ao log). Lido só quando vai mesmo à Meta (ligado): módulo desligado/seco não gasta consulta ao banco. */
  token: (slug: string) => string | null | Promise<string | null>;
  /** dataset fixo da unidade em `META_DATASET_ID_<SUFIXO>` (o mesmo que o `chatwoot-capi` usa), quando a configuração do botão não traz o seu */
  datasetDaUnidade?: (slug: string) => string | null;
  /** o clique do anúncio da conversa; null = não veio de anúncio */
  clique: (conversa: number, caixa: number) => Promise<{ ctwaClid: string; anuncio: string | null } | null>;
  agora: () => Date;
}

export type ResultadoDoSinal =
  | { tipo: 'enviado'; evento: EventoMeta }
  | { tipo: 'seco'; evento: EventoMeta }
  | { tipo: 'ja_enviado' }
  | { tipo: 'incerto' }
  | { tipo: 'desligado' }
  | { tipo: 'etiqueta_manual' }
  | { tipo: 'sem_clique' }
  | { tipo: 'conflito_com_chatwoot_capi'; evento: EventoMeta }
  | { tipo: 'sem_config'; motivo: string }
  | { tipo: 'falhou'; detalhe: string };

/** O que o painel diz à recepção para cada resultado (sem jargão de Meta). */
export function mensagemDoSinal(r: ResultadoDoSinal, tipo: TipoDeSinal): string {
  const nome = tipo === 'agendou' ? 'Agendou' : 'Lead qualificado';
  switch (r.tipo) {
    case 'enviado': return `${nome}: enviado para o anúncio.`;
    case 'seco': return `${nome}: anotado (modo teste, ainda não vai para o anúncio).`;
    case 'ja_enviado': return `${nome}: já foi enviado antes para esta conversa.`;
    case 'incerto': return `${nome}: não tive resposta da Meta. Não vou repetir; a Doutor Digital confere.`;
    case 'desligado': return `${nome}: o envio para o anúncio está desligado nesta unidade.`;
    case 'etiqueta_manual': return `${nome}: esta unidade marca Lead/Pago à mão, então nada foi enviado.`;
    case 'sem_clique': return `${nome}: esta conversa não veio de anúncio (ou o anúncio não deixou o código). Nada a enviar.`;
    case 'conflito_com_chatwoot_capi': return `${nome}: este botão repetiria um evento que o CRM já envia sozinho. Nada foi enviado; fale com a Doutor Digital.`;
    case 'sem_config': return `${nome}: o envio para o anúncio ainda não está configurado nesta unidade.`;
    case 'falhou': return `${nome}: a Meta não aceitou agora. Tente de novo em instantes.`;
  }
}

/** Depois que a Meta recusa o token/permissão, o botão da unidade espera isto antes de tentar de novo (a recepção não martela a Meta). */
const PAUSA_APOS_RECUSA_DE_TOKEN_MS = 5 * 60_000;
const recusaDeConfig = new Map<string, number>();
export function _limparRecusasParaTeste(): void {
  recusaDeConfig.clear();
}

const avisados = new Set<string>();
function avisarUmaVez(chave: string, dados: Record<string, unknown>, msg: string): void {
  if (avisados.has(chave)) return;
  avisados.add(chave);
  logger.warn(dados, msg);
}
export function _limparAvisosParaTeste(): void {
  avisados.clear();
}

const semToken = (t: string, token: string) => (token ? t.split(token).join('***') : t);

/**
 * Um clique em «Lead qualificado» / «Agendou». `waba` e `caixa` vêm da unidade (nunca do navegador). Nunca lança por causa da Meta:
 * qualquer falha vira um resultado. Quem chama já conferiu que a conversa é da unidade.
 */
export async function registrarSinal(deps: DepsDoSinal, p: { slug: string; caixa: number; conversa: number; tipo: TipoDeSinal; waba: string | null }): Promise<ResultadoDoSinal> {
  const { slug, caixa, conversa, tipo } = p;
  const modo = deps.estado(slug);
  if (modo === 'desligado') return { tipo: 'desligado' };
  const cfg = deps.config(slug);
  if (cfg.etiquetaManual) return { tipo: 'etiqueta_manual' };

  const evento = cfg.eventos[tipo];
  if (EVENTOS_DO_CHATWOOT_CAPI.has(evento) && !cfg.conviveComChatwootCapi && deps.estadoDoChatwootCapi(slug) !== 'desligado') {
    avisarUmaVez(`${slug}|${tipo}|conflito`, { slug, tipo, evento }, `${ID_CAPI_WHATSAPP}: o botão «${tipo}» está mapeado para ${evento}, que o chatwoot-capi já manda nesta unidade — não envio (a Meta somaria os dois). Mude o evento do botão ou ponha conviveComChatwootCapi:true`);
    return { tipo: 'conflito_com_chatwoot_capi', evento };
  }
  if (evento === 'Purchase' && !cfg.valor) return { tipo: 'sem_config', motivo: 'Purchase sem valor (CAPI_WHATSAPP_CONFIG.valor)' };
  if (!p.waba) return { tipo: 'sem_config', motivo: 'a caixa não tem WABA configurada' };

  const linhas = await deps.armazem.linhas(caixa, conversa);
  const jaTem = linhas.find((l) => l.regra === REGRA_DO_SINAL(tipo));
  if (jaTem) return jaTem.modo === 'incerto' ? { tipo: 'incerto' } : { tipo: 'ja_enviado' };

  // a Meta recusou o token/permissão (ou o dataset) há pouco: não martela a Meta a cada clique (a recepção aperta de novo e de novo)
  if (modo === 'ligado' && (recusaDeConfig.get(slug) ?? 0) > deps.agora().getTime()) return { tipo: 'sem_config', motivo: 'a Meta recusou o token/permissão (tento de novo em alguns minutos)' };

  const clique = await deps.clique(conversa, caixa);
  if (!clique?.ctwaClid) return { tipo: 'sem_clique' };

  const agora = deps.agora();
  const eventTime = Math.floor(agora.getTime() / 1000);

  // SECO: registra e loga; não chama a Meta nem para descobrir o dataset
  if (modo === 'seco') {
    const nova = await deps.armazem.registrar(caixa, conversa, REGRA_DO_SINAL_SECO(tipo), 'seco', JSON.stringify({ anuncio: clique.anuncio, evento }), agora);
    if (nova) logger.info({ slug, caixa, conversa, tipo, evento, anuncio: clique.anuncio }, `${ID_CAPI_WHATSAPP}: [SECO] enviaria evento ${evento} (${tipo}) para a conversa ${conversa} (anúncio ${clique.anuncio ?? 'sem id'})`);
    return { tipo: 'seco', evento };
  }

  // LIGADO
  const token = await deps.token(slug);
  if (!token) {
    avisarUmaVez(`${slug}|sem-token`, { slug }, `${ID_CAPI_WHATSAPP}: ligado, mas sem token da Meta (META_ADS_TOKEN_<SUFIXO>) — não mando nada`);
    return { tipo: 'sem_config', motivo: 'sem token da Meta' };
  }
  let dataset = cfg.datasetId ?? deps.datasetDaUnidade?.(slug) ?? null;
  if (!dataset) {
    try {
      dataset = await deps.meta.dataset(p.waba, token);
    } catch (err) {
      avisarUmaVez(`${slug}|dataset`, { slug, err: semToken(String(err), token) }, `${ID_CAPI_WHATSAPP}: não consegui o dataset da WABA — não mando nada`);
      recusaDeConfig.set(slug, deps.agora().getTime() + PAUSA_APOS_RECUSA_DE_TOKEN_MS); // o primeiro passo de todo clique: sem o disjuntor cada clique bateria na Meta
      return { tipo: 'sem_config', motivo: 'não consegui o dataset da WABA' };
    }
    if (!dataset) return { tipo: 'sem_config', motivo: 'a WABA não tem dataset (ponha datasetId na configuração)' };
  }

  const corpo = montarEventoDoSinal({ evento, tipo, caixa, conversa, eventTime, waba: p.waba, ctwaClid: clique.ctwaClid, valor: cfg.valor });
  // a linha ANTES de chamar a Meta: é ela que impede repetir (duas cópias do servidor, dois cliques seguidos)
  const regra = REGRA_DO_SINAL(tipo);
  if (!(await deps.armazem.registrar(caixa, conversa, regra, 'enviado', JSON.stringify({ event_id: corpo.event_id, evento, anuncio: clique.anuncio }), agora))) return { tipo: 'ja_enviado' };

  // DOIS ESCRITORES, UMA TRAVA: para os eventos que o `chatwoot-capi` também manda, o botão reivindica a MESMA linha `capi:<Evento>` (UNIQUE caixa+conversa+regra+chave).
  // Quem grava primeiro manda; o outro vê a linha e não manda (event_id diferentes somariam na Meta: 2 Purchase para 1 paciente). Atômico no banco, sem foto do começo do ciclo.
  const regraDoCrm = EVENTOS_DO_CHATWOOT_CAPI.has(evento) ? `capi:${evento}` : null;
  let reclamouACrm = false;
  if (regraDoCrm) {
    reclamouACrm = await deps.armazem.registrar(caixa, conversa, regraDoCrm, 'botao', JSON.stringify({ por: 'botao', tipo, event_id: corpo.event_id }), agora);
    if (!reclamouACrm) {
      const modoDoCrm = await deps.armazem.modoDaLinha(caixa, conversa, regraDoCrm);
      // mandado (ou incerto) pelo ciclo do CRM: o botão não manda o segundo. Linha que sumiu no meio: corrida, tenta de novo.
      if (modoDoCrm === null || modoDoCrm === 'enviado' || modoDoCrm === 'incerto' || modoDoCrm === 'botao') {
        await deps.armazem.desfazer(caixa, conversa, regra).catch((err) => logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar a trava do botão (${regra})`));
        return modoDoCrm === null ? { tipo: 'falhou', detalhe: 'corrida' } : modoDoCrm === 'incerto' ? { tipo: 'incerto' } : { tipo: 'ja_enviado' };
      }
      // «sem-clique»/«expirou»: o ciclo já encerrou este evento SEM mandar e não vai mandar mais; o botão (que tem o clique) pode mandar
    }
  }
  const soltarACrm = () => (reclamouACrm && regraDoCrm ? deps.armazem.desfazer(caixa, conversa, regraDoCrm).catch((err) => logger.error({ slug, caixa, conversa, regra: regraDoCrm, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar a linha do chatwoot-capi (${regraDoCrm}) — apagar de chatwoot_regua_disparo`)) : Promise.resolve());

  const r: ResultadoDaMeta = await deps.meta.enviar(dataset, token, corpo);
  if (r.tipo === 'ok') {
    logger.info({ slug, caixa, conversa, tipo, evento, anuncio: clique.anuncio }, `${ID_CAPI_WHATSAPP}: evento ${evento} enviado à Meta (conversa ${conversa})`);
    return { tipo: 'enviado', evento };
  }
  if (r.tipo === 'incerto') {
    // se o banco falhar aqui a linha continua «enviado» (o lado seguro: não repete); o resultado real não pode virar erro de CRM
    if (reclamouACrm && regraDoCrm) await deps.armazem.marcar(caixa, conversa, regraDoCrm, 'incerto').catch(() => undefined);
    await deps.armazem.marcar(caixa, conversa, regra, 'incerto').catch((err) => logger.error({ slug, caixa, conversa, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui marcar «incerto»`));
    logger.error({ slug, caixa, conversa, tipo, evento, detalhe: r.detalhe }, `${ID_CAPI_WHATSAPP}: sem confirmação da Meta para ${evento} da conversa ${conversa} — NÃO repito (pode ter ido); conferir no Gerenciador de Eventos. Se NÃO chegou e é para liberar o botão: apagar a linha regra='${regra}' da conversa ${conversa} (caixa ${caixa}) em chatwoot_regua_disparo`);
    return { tipo: 'incerto' };
  }
  // a Meta não ficou com o evento: desfaz a trava para o botão poder ser apertado de novo
  // se o banco falhar aqui a linha fica e o botão responde «já enviado» até alguém olhar: o aviso diz qual linha soltar (o lado seguro: nunca duplica evento)
  await soltarACrm();
  await deps.armazem.desfazer(caixa, conversa, regra).catch((err) => logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: a Meta não ficou com o evento e NÃO consegui soltar a trava (${regra}) — apagar a linha de chatwoot_regua_disparo para liberar o botão`));
  logger.warn({ slug, caixa, conversa, tipo, evento, falha: r.tipo, detalhe: r.detalhe }, `${ID_CAPI_WHATSAPP}: a Meta não aceitou ${evento} da conversa ${conversa} (${r.tipo})`);
  if (r.tipo === 'config') {
    recusaDeConfig.set(slug, deps.agora().getTime() + PAUSA_APOS_RECUSA_DE_TOKEN_MS);
    return { tipo: 'sem_config', motivo: 'a Meta recusou o token/permissão' };
  }
  return { tipo: 'falhou', detalhe: r.tipo };
}

// ── o estado para o painel ────────────────────────────────────────────────────────────────────────

export interface SinaisDaConversa {
  /** o painel mostra os botões? (chave ligada ou em seco, e a unidade não marca à mão) */
  disponivel: boolean;
  modo: Estado;
  lead_qualificado: 'enviado' | 'seco' | 'incerto' | null;
  agendou: 'enviado' | 'seco' | 'incerto' | null;
}

export async function sinaisDaConversa(deps: Pick<DepsDoSinal, 'armazem' | 'estado' | 'config'>, slug: string, caixa: number, conversa: number): Promise<SinaisDaConversa> {
  const modo = deps.estado(slug);
  const cfg = deps.config(slug);
  const linhas = await deps.armazem.linhas(caixa, conversa).catch(() => [] as LinhaDoSinal[]);
  const de = (tipo: TipoDeSinal): SinaisDaConversa['lead_qualificado'] => {
    const real = linhas.find((l) => l.regra === REGRA_DO_SINAL(tipo));
    if (real) return real.modo === 'incerto' ? 'incerto' : 'enviado';
    return linhas.some((l) => l.regra === REGRA_DO_SINAL_SECO(tipo)) ? 'seco' : null;
  };
  return { disponivel: modo !== 'desligado' && !cfg.etiquetaManual, modo, lead_qualificado: de('lead_qualificado'), agendou: de('agendou') };
}

// ── portas de verdade ─────────────────────────────────────────────────────────────────────────────

/** O token da Meta da unidade: o mesmo do `chatwoot-capi` (env, depois `units.meta_access_token`). */
export async function tokenDaMetaDaUnidade(slug: string, e: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const doEnv = configDaUnidade(slug, e, null).token;
  if (doEnv) return doEnv;
  const u = await prisma.unit.findUnique({ where: { slug }, select: { metaAccessToken: true } }).catch(() => null);
  return u?.metaAccessToken?.trim() || null;
}

/** O código do clique: o que o servidor guardou do Kapso (o Chatwoot o perde) — a leitura das mensagens fica por conta de quem monta as portas. */
export async function cliqueGuardadoDoKapso(conversa: number, caixa: number): Promise<{ ctwaClid: string; anuncio: string | null } | null> {
  const r = (await referraisGuardados(conversa, caixa)).find((x) => x.ctwaClid);
  return r ? { ctwaClid: r.ctwaClid!, anuncio: r.anuncio } : null;
}
