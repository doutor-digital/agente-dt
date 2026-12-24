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
 *    chamada. Falha passageira da Meta (fora do ar, limite, token) desfaz a linha (o botão pode ser apertado de novo); RECUSA da Meta
 *    ao evento fica «recusado» (repetir dá a mesma resposta; a tela não oferece nova tentativa); tempo esgotado SEM resposta pode ter ido: fica
 *    «incerto» e não repete (melhor um evento a menos que dois). A Meta não deduplica este caminho.
 *  - Unidade que JÁ etiqueta à mão (`etiquetaManual`): não envia (contaria em dobro).
 *  - DOIS ESCRITORES DO MESMO EVENTO: `chatwoot-capi` (varredura de 10 min) já manda AddToCart/InitiateCheckout/Purchase quando a etapa muda. Se o
 *    botão for mapeado para um desses nomes e o `chatwoot-capi` estiver LIGADO/em seco na unidade, o botão NÃO envia, a menos que a configuração
 *    tenha `conviveComChatwootCapi: true` (decisão explícita). Convivendo, os dois dividem a MESMA linha `capi:<Evento>`: sai UM evento por conversa,
 *    de quem gravar primeiro. Se o botão manda o Purchase antes do «Fechou tratamento», o Purchase do fechamento (com o valor fixo do chatwoot-capi)
 *    NÃO sai depois (a conversa já tem o seu, com o valor do botão); se o chatwoot-capi manda primeiro, o botão responde «já enviado».
 *    `LeadSubmitted` nunca conflita (o `chatwoot-capi` não o manda).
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
import { ehUnidadeDemo } from './chatwoot-unidades.js';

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
  /** configuração que o módulo recusa (null = ok): nada vai à Meta enquanto houver problema */
  problema: string | null;
  /** aceita mandar AddToCart/InitiateCheckout/Purchase MESMO com o `chatwoot-capi` ativo: os dois dividem a linha `capi:<Evento>` e sai UM por conversa (quem gravar primeiro; o «fechou» com valor fixo do chatwoot-capi se perde se o botão mandou antes) */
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
  const eventos = { lead_qualificado: evento(bruto.eventoLead, EVENTO_PADRAO.lead_qualificado), agendou: evento(bruto.eventoAgendou, EVENTO_PADRAO.agendou) };
  return {
    // os dois botões no MESMO evento contariam uma conversa duas vezes (event_id diferentes): configuração recusada
    problema: eventos.lead_qualificado === eventos.agendou ? `os dois botões estão mapeados para o mesmo evento (${eventos.agendou}); cada botão precisa do seu` : null,
    datasetId: /^\d{5,25}$/.test(String(bruto.datasetId ?? '').trim()) ? String(bruto.datasetId).trim() : null,
    etiquetaManual: bruto.etiquetaManual === true,
    eventos,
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
  /** Esta caixa já teve um envio CONFIRMADO pela Meta (linha «enviado»; «pendente» ainda não é prova) em OUTRA conversa? Sobrevive a deploy/reinício, ao contrário da memória do processo. */
  caixaJaEnviou(caixa: number, exceto: number): Promise<boolean>;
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
    async caixaJaEnviou(caixa, exceto) {
      const n = await prisma.chatwootReguaDisparo.count({ where: { caixa, conversationId: { not: exceto }, regra: { in: TIPOS_DE_SINAL.map(REGRA_DO_SINAL) }, chave: CHAVE, modo: 'enviado' } });
      return n > 0;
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
  /** a Meta recusou este evento (código do clique inválido, por exemplo): repetir não adianta; o botão não oferece nova tentativa */
  | { tipo: 'recusada' }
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
    case 'recusada': return `${nome}: a Meta recusou este evento. Não adianta tentar de novo; a Doutor Digital confere.`;
    case 'incerto': return `${nome}: não tive resposta da Meta. Não vou repetir; a Doutor Digital confere.`;
    case 'desligado': return `${nome}: o envio para o anúncio está desligado nesta unidade.`;
    case 'etiqueta_manual': return `${nome}: esta unidade marca Lead/Pago à mão, então nada foi enviado.`;
    case 'sem_clique': return `${nome}: esta conversa não veio de anúncio (ou o anúncio não deixou o código). Nada a enviar.`;
    case 'conflito_com_chatwoot_capi': return `${nome}: este botão repetiria um evento que o CRM já envia sozinho. Nada foi enviado; fale com a Doutor Digital.`;
    case 'sem_config': return `${nome}: o envio para o anúncio ainda não está configurado nesta unidade.`;
    case 'falhou': return r.detalhe === 'recusou' ? `${nome}: a Meta não aceitou. A Doutor Digital confere a configuração; não precisa apertar de novo agora.` : `${nome}: a Meta não aceitou agora. Tente de novo em instantes.`;
  }
}

/** Depois que a Meta recusa o token/permissão, o botão da unidade espera isto antes de tentar de novo (a recepção não martela a Meta). */
const PAUSA_APOS_RECUSA_DE_TOKEN_MS = 5 * 60_000;
const recusaDeConfig = new Map<string, number>();
/** `recusou` (4xx sem código de configuração) pode ser o clique desta conversa OU o dataset/permissão da unidade inteira: a Meta usa o mesmo tipo de resposta. Várias seguidas na unidade = configuração. */
const RECUSAS_SEGUIDAS_ATE_SER_CONFIG = 3;
const ESPERA_DA_SEGUNDA_GRAVACAO_MS = 150;
/** quantas e até quando a sequência vale: recusas espaçadas por horas são cliques ruins, não configuração */
const JANELA_DAS_RECUSAS_SEGUIDAS_MS = 10 * 60_000;
/** `marcada`: a linha já é «recusado» no banco (enquanto é só «pendente» ela ainda não conta como conversa travada nos logs). */
type ConversaDaSequencia = { caixa: number; conversa: number; regra: string; marcada: boolean };
const recusasSeguidas = new Map<string, { ate: number; vistas: Set<string>; travadas: ConversaDaSequencia[] }>();
/** Caixas (chave `slug|caixa`) que (neste processo) já tiveram um envio CONFIRMADO pela Meta; depois de um reinício vale o que o banco guardou, e o banco (`caixaJaEnviou`) consulta só pela CAIXA (a tabela não guarda o slug). Só nelas uma recusa é «este clique». */
const jaEnviouOk = new Set<string>();
/** `slug|caixa`: o número da caixa só é único dentro de uma instância do Chatwoot. */
const chaveDaCaixa = (slug: string, caixa: number): string => `${slug}|${caixa}`;
export function _limparRecusasParaTeste(): void {
  recusaDeConfig.clear();
  recusasSeguidas.clear();
  jaEnviouOk.clear();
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
  // DEMONSTRAÇÃO: o botão do CRM nunca manda evento à Meta numa unidade fictícia (dado inventado poluiria o dataset); responde «anotado» sem gravar nada nem chamar ninguém
  if (ehUnidadeDemo(slug)) return { tipo: 'seco', evento: EVENTO_PADRAO[tipo] };
  const modo = deps.estado(slug);
  if (modo === 'desligado') return { tipo: 'desligado' };
  const cfg = deps.config(slug);
  if (cfg.etiquetaManual) return { tipo: 'etiqueta_manual' };
  if (cfg.problema) {
    avisarUmaVez(`${slug}|config-invalida`, { slug, problema: cfg.problema }, `${ID_CAPI_WHATSAPP}: configuração recusada — ${cfg.problema}`);
    return { tipo: 'sem_config', motivo: cfg.problema };
  }

  const evento = cfg.eventos[tipo];
  if (EVENTOS_DO_CHATWOOT_CAPI.has(evento) && !cfg.conviveComChatwootCapi && deps.estadoDoChatwootCapi(slug) !== 'desligado') {
    avisarUmaVez(`${slug}|${tipo}|conflito`, { slug, tipo, evento }, `${ID_CAPI_WHATSAPP}: o botão «${tipo}» está mapeado para ${evento}, que o chatwoot-capi já manda nesta unidade — não envio. Mude o evento do botão ou ponha conviveComChatwootCapi:true (então sai UM por conversa, de quem gravar primeiro: o «fechou» do chatwoot-capi se perde se o botão mandou antes)`);
    return { tipo: 'conflito_com_chatwoot_capi', evento };
  }
  if (evento === 'Purchase' && !cfg.valor) return { tipo: 'sem_config', motivo: 'Purchase sem valor (CAPI_WHATSAPP_CONFIG.valor)' };
  if (!p.waba) return { tipo: 'sem_config', motivo: 'a caixa não tem WABA configurada' };

  const linhas = await deps.armazem.linhas(caixa, conversa);
  const jaTem = linhas.find((l) => l.regra === REGRA_DO_SINAL(tipo));
  if (jaTem) return jaTem.modo === 'incerto' ? { tipo: 'incerto' } : jaTem.modo === 'recusado' ? { tipo: 'recusada' } : { tipo: 'ja_enviado' };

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
  // a linha ANTES de chamar a Meta: é ela que impede repetir (duas cópias do servidor, dois cliques seguidos). Nasce «pendente» e só vira «enviado» quando a Meta CONFIRMA:
  // «enviado» é prova de envio (é o que `caixaJaEnviou` conta); «pendente» que ficou para trás (processo morreu no meio) responde «já enviado» como antes, o lado seguro.
  const regra = REGRA_DO_SINAL(tipo);
  if (!(await deps.armazem.registrar(caixa, conversa, regra, 'pendente', JSON.stringify({ event_id: corpo.event_id, evento, anuncio: clique.anuncio }), agora))) return { tipo: 'ja_enviado' };

  // DOIS ESCRITORES, UMA TRAVA: para os eventos que o `chatwoot-capi` também manda, o botão reivindica a MESMA linha `capi:<Evento>` (UNIQUE caixa+conversa+regra+chave).
  // Quem grava primeiro manda; o outro vê a linha e não manda (sem isto sairiam 2 Purchase para 1 paciente, com event_id diferentes). Atômico no banco, sem foto do começo do ciclo.
  const regraDoCrm = EVENTOS_DO_CHATWOOT_CAPI.has(evento) ? `capi:${evento}` : null;
  let reclamouACrm = false;
  if (regraDoCrm) {
    try {
      reclamouACrm = await deps.armazem.registrar(caixa, conversa, regraDoCrm, 'botao', JSON.stringify({ por: 'botao', tipo, event_id: corpo.event_id }), agora);
      if (!reclamouACrm) {
        const modoDoCrm = await deps.armazem.modoDaLinha(caixa, conversa, regraDoCrm);
        // mandado (ou incerto) pelo ciclo do CRM: o botão não manda o segundo. «ja-no-kommo» = o n8n do Kommo já mandou este evento para esta pessoa: vale como «enviado» (mandar de novo contaria duas vezes).
        // Linha que sumiu no meio: corrida, tenta de novo.
        if (modoDoCrm === null || modoDoCrm === 'enviado' || modoDoCrm === 'incerto' || modoDoCrm === 'botao' || modoDoCrm === 'ja-no-kommo') {
          await deps.armazem.desfazer(caixa, conversa, regra).catch((err) => logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar a trava do botão (${regra}) — apagar a linha de chatwoot_regua_disparo`));
          return modoDoCrm === null ? { tipo: 'falhou', detalhe: 'corrida' } : modoDoCrm === 'incerto' ? { tipo: 'incerto' } : { tipo: 'ja_enviado' };
        }
        // «sem-clique»/«expirou»: o ciclo já encerrou este evento SEM mandar e não vai mandar mais; o botão (que tem o clique) pode mandar
      }
    } catch (err) {
      // o banco falhou ENTRE gravar a linha do botão e reivindicar a do chatwoot-capi: nada foi à Meta. Sem isto a trava ficaria «pendente» para sempre sem nada ter ido
      // o INSERT pode ter sido gravado e a resposta se perdido (reclamouACrm ainda false): só o botão grava modo «botao», então uma linha assim é nossa
      let leituraFalhou = false;
      if (!reclamouACrm) {
        const modoLido = await deps.armazem.modoDaLinha(caixa, conversa, regraDoCrm).catch(() => { leituraFalhou = true; return null; });
        reclamouACrm = modoLido === 'botao';
      }
      logger.error({ slug, caixa, conversa, tipo, evento, err: String(err), linhaDoBotao: regra, linhaDoCrm: regraDoCrm, reclamouACrm, leituraFalhou }, `${ID_CAPI_WHATSAPP}: o banco falhou ao reivindicar ${regraDoCrm} — NADA foi à Meta; soltando ${regra}${reclamouACrm ? ` e ${regraDoCrm}` : ''}${leituraFalhou ? `. ATENÇÃO: não consegui conferir se ${regraDoCrm} ficou gravada (modo 'botao'); se estiver, apagar a linha de chatwoot_regua_disparo (caixa ${caixa}, conversa ${conversa}) senão o chatwoot-capi não manda o ${evento} desta conversa` : ''}`);
      if (reclamouACrm) await deps.armazem.desfazer(caixa, conversa, regraDoCrm).catch((e) => logger.error({ slug, caixa, conversa, regra: regraDoCrm, err: String(e) }, `${ID_CAPI_WHATSAPP}: não consegui soltar ${regraDoCrm} — apagar a linha de chatwoot_regua_disparo (caixa ${caixa}, conversa ${conversa})`));
      await deps.armazem.desfazer(caixa, conversa, regra).catch((e) => logger.error({ slug, caixa, conversa, regra, err: String(e) }, `${ID_CAPI_WHATSAPP}: não consegui soltar ${regra} — apagar a linha de chatwoot_regua_disparo (caixa ${caixa}, conversa ${conversa}) para liberar o botão`));
      return { tipo: 'falhou', detalhe: 'banco' };
    }
  }
  const soltarACrm = () => (reclamouACrm && regraDoCrm ? deps.armazem.desfazer(caixa, conversa, regraDoCrm).catch((err) => logger.error({ slug, caixa, conversa, regra: regraDoCrm, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar a linha do chatwoot-capi (${regraDoCrm}) — apagar de chatwoot_regua_disparo`)) : Promise.resolve());

  // a porta da Meta não deveria lançar; se lançar não se sabe se foi: vale como «incerto» (não repete)
  const r: ResultadoDaMeta = await Promise.resolve().then(() => deps.meta.enviar(dataset, token, corpo)).catch((err): ResultadoDaMeta => ({ tipo: 'incerto', detalhe: semToken(String(err), token) }));
  if (r.tipo !== 'recusou') {
    // qualquer resposta que não seja recusa quebra a sequência; o que ela deixou «recusado» fica registrado no log (não some da memória sem rastro)
    const quebrada = recusasSeguidas.get(slug);
    if (quebrada?.travadas.some((t) => t.marcada)) logger.warn({ slug, travadas: quebrada.travadas.filter((t) => t.marcada).map((t) => `${t.caixa}/${t.conversa}`) }, quebrada.ate <= deps.agora().getTime() ? `${ID_CAPI_WHATSAPP}: a janela de recusas seguidas venceu; estas conversas continuam «recusado»` : `${ID_CAPI_WHATSAPP}: a sequência de recusas foi quebrada por «${r.tipo}»; estas conversas continuam «recusado» (clique ruim, até prova em contrário)`);
    recusasSeguidas.delete(slug);
  }
  if (r.tipo === 'ok') {
    jaEnviouOk.add(chaveDaCaixa(slug, caixa));
    // a Meta confirmou: «enviado» precisa gravar (é o que diz à unidade, depois de um reinício, que ela já enviou). Uma segunda tentativa cobre o erro passageiro do banco;
    // se nem ela gravar a linha fica «pendente» (não repete) e o log diz qual; o painel mostra «enviado» para «pendente» de propósito (nunca oferece repetir)
    const gravarEnviado = () => deps.armazem.marcar(caixa, conversa, regra, 'enviado');
    await gravarEnviado().catch(async () => {
      await new Promise((r) => setTimeout(r, ESPERA_DA_SEGUNDA_GRAVACAO_MS)); // erro passageiro do banco: dá um respiro antes de insistir
      return gravarEnviado();
    }).catch((err) => logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: a Meta confirmou, mas não consegui marcar «enviado» (${regra}); a linha fica «pendente» (não repete). Para a unidade valer como «já enviou» depois de um reinício: UPDATE modo='enviado' nessa linha`));
    logger.info({ slug, caixa, conversa, tipo, evento, anuncio: clique.anuncio }, `${ID_CAPI_WHATSAPP}: evento ${evento} enviado à Meta (conversa ${conversa})`);
    return { tipo: 'enviado', evento };
  }
  if (r.tipo === 'incerto') {
    // se o banco falhar aqui a linha continua «pendente» (o lado seguro: não repete); o resultado real não pode virar erro de CRM
    if (reclamouACrm && regraDoCrm) await deps.armazem.marcar(caixa, conversa, regraDoCrm, 'incerto').catch(() => undefined);
    await deps.armazem.marcar(caixa, conversa, regra, 'incerto').catch((err) => logger.error({ slug, caixa, conversa, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui marcar «incerto»`));
    logger.error({ slug, caixa, conversa, tipo, evento, detalhe: r.detalhe }, `${ID_CAPI_WHATSAPP}: sem confirmação da Meta para ${evento} da conversa ${conversa} — NÃO repito (pode ter ido); conferir no Gerenciador de Eventos. Se NÃO chegou e é para liberar o botão: apagar a linha regra='${regra}' da conversa ${conversa} (caixa ${caixa}) em chatwoot_regua_disparo`);
    return { tipo: 'incerto' };
  }
  // RECUSA da Meta. «recusou» é o que a Meta responde tanto a um clique ruim (código do anúncio) quanto a dataset/permissão errados da unidade:
  //  - a unidade AINDA NÃO teve nenhum envio confirmado: tem cara de configuração, a trava é solta e a conversa não fica «recusado»;
  //  - já teve: o clique é que é ruim, a trava fica «recusado» (sem nova tentativa: a resposta seria a mesma) e o painel não oferece «tente de novo»;
  //  - 3 recusas SEGUIDAS (10 min contados da 1ª, sem outra resposta no meio) = configuração: disjuntor, e as conversas da sequência são soltas.
  // A linha do chatwoot-capi é sempre solta.
  if (r.tipo === 'recusou') {
    // O estado da sequência é calculado e gravado ANTES de qualquer await: duas recusas simultâneas na unidade não perdem contagem nem conversa.
    const agoraMs = deps.agora().getTime();
    const anterior = recusasSeguidas.get(slug);
    if (anterior && anterior.ate <= agoraMs && anterior.travadas.some((t) => t.marcada)) {
      // a janela venceu sem virar configuração: as conversas daquela sequência ficam «recusado» (clique ruim, até prova em contrário) e o log diz quais
      logger.warn({ slug, travadas: anterior.travadas.filter((t) => t.marcada).map((t) => `${t.caixa}/${t.conversa}`) }, `${ID_CAPI_WHATSAPP}: a janela de recusas seguidas venceu; estas conversas continuam «recusado»`);
    }
    const seq = anterior && anterior.ate > agoraMs ? anterior : { ate: agoraMs + JANELA_DAS_RECUSAS_SEGUIDAS_MS, vistas: new Set<string>(), travadas: [] as ConversaDaSequencia[] }; // a janela NÃO desliza a cada recusa
    const chaveDaConversa = `${caixa}/${conversa}`;
    const nova = !seq.travadas.some((t) => t.caixa === caixa && t.conversa === conversa && t.regra === regra); // pela LISTA (e não por `vistas`): uma conversa solta e clicada de novo na janela volta a entrar nela
    seq.vistas.add(chaveDaConversa); // CONVERSAS distintas: apertar o botão 3 vezes na mesma conversa ruim não vira «configuração»
    const n = seq.vistas.size;
    const virouConfig = n >= RECUSAS_SEGUIDAS_ATE_SER_CONFIG;
    // a conversa entra na lista da sequência JÁ, antes dos awaits: o disjuntor que armar enquanto a linha dela ainda está sendo marcada a enxerga
    // (a soltura confere o modo da linha; a que ainda não foi marcada se solta sozinha, depois de marcar, ao ver o disjuntor armado)
    const minha: ConversaDaSequencia = { caixa, conversa, regra, marcada: false };
    if (nova && !virouConfig) seq.travadas.push(minha);
    if (virouConfig) {
      recusasSeguidas.delete(slug);
      recusaDeConfig.set(slug, agoraMs + PAUSA_APOS_RECUSA_DE_TOKEN_MS);
    } else {
      recusasSeguidas.set(slug, seq);
    }
    await soltarACrm();
    const tirarDaLista = () => {
      const i = seq.travadas.indexOf(minha);
      if (i >= 0) seq.travadas.splice(i, 1);
    };
    const soltarEsta = async (): Promise<boolean> => {
      try {
        await deps.armazem.desfazer(caixa, conversa, regra);
        tirarDaLista(); // não está mais «recusado»: os logs da sequência não a listam
        return true;
      } catch (err) {
        logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar a trava (${regra}) — apagar a linha de chatwoot_regua_disparo (caixa ${caixa}, conversa ${conversa}) para liberar o botão`);
        return false;
      }
    };
    if (virouConfig) {
      await soltarEsta();
      let soltas = 0;
      const dessaSequencia = [...seq.travadas]; // cópia: cada conversa que se solta sozinha durante os awaits tira a si mesma da lista original
      for (const t of dessaSequencia) {
        // só solta o que ainda é «recusado» (alguém pode ter mexido na linha à mão nesse meio tempo)
        try {
          if ((await deps.armazem.modoDaLinha(t.caixa, t.conversa, t.regra)) === 'recusado') {
            await deps.armazem.desfazer(t.caixa, t.conversa, t.regra);
            soltas++;
          }
        } catch (err) {
          logger.error({ slug, caixa: t.caixa, conversa: t.conversa, regra: t.regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui soltar ${t.regra} (conversa ${t.conversa}) — apagar a linha de chatwoot_regua_disparo (modo 'recusado')`);
        }
      }
      logger.error({ slug, caixa, conversa, tipo, evento, detalhe: r.detalhe, soltas, naSequencia: dessaSequencia.length }, `${ID_CAPI_WHATSAPP}: a Meta recusou ${RECUSAS_SEGUIDAS_ATE_SER_CONFIG} conversas SEGUIDAS da unidade — parece dataset/permissão, não o clique; pauso a unidade por alguns minutos e soltei ${soltas} de ${dessaSequencia.length} conversa(s) anterior(es) da sequência`);
      return { tipo: 'sem_config', motivo: 'a Meta recusou vários eventos seguidos desta unidade (confira o dataset e a permissão)' };
    }
    // «unidade que já enviou»: a memória do processo, e depois de um reinício o que o banco guardou
    const chave = chaveDaCaixa(slug, caixa);
    if (!jaEnviouOk.has(chave) && (await deps.armazem.caixaJaEnviou(caixa, conversa).catch(() => false))) jaEnviouOk.add(chave);
    if (!jaEnviouOk.has(chave)) {
      await soltarEsta();
      logger.warn({ slug, caixa, conversa, tipo, evento, detalhe: r.detalhe }, `${ID_CAPI_WHATSAPP}: a Meta RECUSOU ${evento} da conversa ${conversa} e esta unidade ainda não teve nenhum envio confirmado — parece configuração; a conversa NÃO fica «recusado» (botão livre)`);
      return { tipo: 'falhou', detalhe: 'recusou' };
    }
    let marcou = true;
    await deps.armazem.marcar(caixa, conversa, regra, 'recusado').catch((err) => {
      marcou = false;
      logger.error({ slug, caixa, conversa, regra, err: String(err) }, `${ID_CAPI_WHATSAPP}: não consegui marcar «recusado» (${regra})`);
    });
    if (!marcou) {
      // a linha continuaria «pendente» (e o painel a mostra como «enviado»): diria «enviado» para um evento que a Meta recusou. Solta; se nem isso der, a verdade (recusada) vai ao painel e o log diz a linha
      return (await soltarEsta()) ? { tipo: 'falhou', detalhe: 'banco' } : { tipo: 'recusada' };
    }
    if ((recusaDeConfig.get(slug) ?? 0) > deps.agora().getTime()) {
      // o disjuntor da unidade armou enquanto esta era marcada (3ª recusa seguida, token recusado ou dataset): isto é configuração, não o clique; solta
      await soltarEsta();
      return { tipo: 'sem_config', motivo: 'a Meta está recusando os eventos desta unidade (confira o dataset e a permissão)' };
    }
    minha.marcada = true; // só agora ela conta como «recusado» nos logs da sequência (nunca enquanto pendente nem enquanto está sendo solta)
    logger.warn({ slug, caixa, conversa, tipo, evento, detalhe: r.detalhe }, `${ID_CAPI_WHATSAPP}: a Meta RECUSOU ${evento} da conversa ${conversa} — sem nova tentativa (apagar a linha regra='${regra}' da conversa em chatwoot_regua_disparo para liberar o botão)`);
    return { tipo: 'recusada' };
  }
  // a Meta não ficou com o evento (fora do ar, limite, token): desfaz a trava para o botão poder ser apertado de novo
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
  lead_qualificado: 'enviado' | 'seco' | 'incerto' | 'recusado' | null;
  agendou: 'enviado' | 'seco' | 'incerto' | 'recusado' | null;
}

export async function sinaisDaConversa(deps: Pick<DepsDoSinal, 'armazem' | 'estado' | 'config'>, slug: string, caixa: number, conversa: number): Promise<SinaisDaConversa> {
  const modo = deps.estado(slug);
  const cfg = deps.config(slug);
  const linhas = await deps.armazem.linhas(caixa, conversa).catch(() => [] as LinhaDoSinal[]);
  const de = (tipo: TipoDeSinal): SinaisDaConversa['lead_qualificado'] => {
    const real = linhas.find((l) => l.regra === REGRA_DO_SINAL(tipo));
    if (real) return real.modo === 'incerto' ? 'incerto' : real.modo === 'recusado' ? 'recusado' : 'enviado';
    return linhas.some((l) => l.regra === REGRA_DO_SINAL_SECO(tipo)) ? 'seco' : null;
  };
  return { disponivel: modo !== 'desligado' && !cfg.etiquetaManual && !cfg.problema, modo, lead_qualificado: de('lead_qualificado'), agendou: de('agendou') };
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
