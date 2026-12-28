/**
 * Conversões do Chatwoot para a Meta (`chatwoot-capi`, pedido do João, 13/11/2026): quem veio de anúncio «Clique para o WhatsApp»
 * e AGENDOU, COMPARECEU e FECHOU volta para a Meta pela Conversions API for Business Messaging, para o algoritmo buscar paciente
 * que fecha. No Kommo isso já existe (n8n, `capi_envios`); aqui é o mesmo para as conversas do Chatwoot (Parauapebas, caixa 3 = WhatsApp
 * oficial via Kapso).
 *
 * Os mesmos nomes de evento do Kommo (ver `mcp-remoto/meta-eventos.ts`): agendou = AddToCart, compareceu = InitiateCheckout,
 * fechou = Purchase (valor fixo, como no Kommo). Formato: https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging
 *
 * Como decide (tudo em cima da conversa, sem escrever NADA no Chatwoot):
 *  - Agendou: etapa «Agendado» ou «Confirmado». Compareceu: etapa «Compareceu» ou situação da consulta «Atendido». Fechou: etapa
 *    «Fechou» ou «Fechou tratamento» = sim.
 *  - Só conta a ENTRADA no estado: na 1ª varredura da caixa, tudo que já estava assim é «inicial» e nunca é mandado (senão ligar a
 *    automação despejaria o estoque antigo; a Meta ainda recusaria o que tem mais de 7 dias). O horário do evento é o da 1ª vez que o
 *    worker viu a conversa assim (varredura de 10 min). Passou de 7 dias sem ir (ex.: ficou em «só no papel» muito tempo): não vai.
 *  - O `ctwa_clid` vem da 1ª mensagem recebida que traz `content_attributes.referral` (lida uma vez e guardada). Sem ele (lead
 *    orgânico, ou anúncio em Status, que a Meta não identifica): não manda nada.
 *  - Sem clique na conversa nem no Kapso, o clique vem do rastreio do n8n (`ctwa_eventos`, mesmo número, mesma pessoa, o clique mais recente nos 7 dias que antecedem o evento (teto de idade contado do evento, não do nascimento da conversa)): ver
 *    `chatwoot-capi-rastreio.ts`. Sem isso: «sem clique», não manda.
 *  - ENQUANTO O KOMMO AINDA RODA: se `capi_envios` (o n8n do Kommo) já mandou o MESMO evento para a mesma pessoa/clique nos últimos 30 dias, não manda
 *    (linha `capi:<Evento>` fica «ja-no-kommo»). Sem como ler `capi_envios`, o ciclo LIGADO não manda nada (não dá para saber se é duplicado).
 *  - NUNCA REPETE: a linha `capi:<Evento>` de `chatwoot_regua_disparo` (UNIQUE conversa+regra+chave, sem migration) é gravada ANTES
 *    de chamar a Meta; duas cópias do servidor não mandam em dobro. A Meta NÃO deduplica este caminho (doc), então a nossa trava é a
 *    única. Resposta com erro da Meta desfaz a linha e tenta no próximo ciclo (até `MAX_TENTATIVAS`); tempo esgotado SEM resposta pode
 *    ter ido: fica marcado «incerto» e não repete (melhor um evento a menos que dois).
 *  - Falha de configuração (token recusado, sem permissão) ou da Meta fora do ar (5xx, limite, rede): para o ciclo da unidade, não
 *    gasta tentativa do evento e avisa. Sem token/dataset: não chama e avisa UMA vez.
 *  - SECO: só registra e loga «enviaria evento X para a conversa Y (anúncio Z)». Não chama a Meta nem para descobrir o dataset.
 *
 * Dataset e token: o dataset é o da WABA da caixa (`GET /{WABA}/dataset`, o mesmo que o rastreio do Kommo usa) ou
 * `META_DATASET_ID_<UNIDADE>`; o token é `META_ADS_TOKEN_<UNIDADE>` (o mesmo do rastreio no n8n) ou `META_CAPI_TOKEN_<UNIDADE>`.
 */
import { ehNaoLead } from './nao-lead.js';
import { createHash } from 'node:crypto';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { conversaDoChatwoot, ehArquivo, ehSim, type ConversaRegua } from './chatwoot-regua.js';
import { referraisGuardados } from './kapso-referral.js';
import { CAIXAS_CAPI, ehUnidadeDemo, numeroDaCaixa, sufixoEnvDaUnidade } from './chatwoot-unidades.js';
import { etapasDaCaixa } from './chatwoot-etapas.js';
import { DIAS_DA_TRAVA_DO_KOMMO, diasDaTravaDoKommo, rastreioDoAmbiente, type RastreioDoCapi } from './chatwoot-capi-rastreio.js';
import { chaveDaUnidade } from '../mcp-remoto/meta-eventos.js';

export const ID_CAPI = 'chatwoot-capi';

/** caixa → unidade e a WABA da caixa. Só caixa de WhatsApp OFICIAL (a do Evolution não tem anúncio nem WABA). */
export { CAIXAS_CAPI } from './chatwoot-unidades.js';

const SWEEP_MS = Number(process.env.CHATWOOT_CAPI_SWEEP_MS) || 10 * 60_000;
const PRIMEIRA_VARREDURA_MS = 240_000;
const MAX_PAGINAS = 200;
const PAUSA_ENTRE_CHAMADAS_MS = 150;
/** A Meta aceita `event_time` até 7 dias atrás e recusa o pedido inteiro se passar; 1 h de folga. */
export const JANELA_DA_META_MS = 7 * 24 * 3600_000 - 3600_000;
export const MAX_TENTATIVAS = 8;
export const MAX_ENVIOS_POR_CICLO = 30;
export const MAX_BUSCAS_DE_CLIQUE_POR_CICLO = 40;
/** Páginas de 20 mensagens: 15 páginas = 300 mensagens para achar a primeira da conversa. */
const MAX_PAGINAS_DE_MENSAGENS = 15;
/**
 * O CAPI aceita a listagem que a régua acabou de ler (ela roda ~90 s antes, no mesmo ritmo de 10 min): ele só detecta a ENTRADA de uma conversa num estado e
 * manda o evento à Meta, e o que importa ali é a ordem de minutos, não de segundos. Ele não escreve no Chatwoot.
 */
export const VALIDADE_DA_LISTA_DO_CAPI_MS = 4 * 60_000;
const VALOR_PADRAO_DO_FECHAMENTO = 3500;

// ── a decisão (pura) ───────────────────────────────────────────────────────────────────────────────

export type EventoCapi = 'AddToCart' | 'InitiateCheckout' | 'Purchase';
export const EVENTOS_CAPI: readonly EventoCapi[] = ['AddToCart', 'InitiateCheckout', 'Purchase'];
export const SIGNIFICADO_DO_EVENTO: Readonly<Record<EventoCapi, string>> = { AddToCart: 'agendou', InitiateCheckout: 'compareceu', Purchase: 'fechou tratamento' };

const normalizar = (v: unknown): string =>
  (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

/** Os eventos que a conversa JÁ alcançou, pelos atributos dela. */
export function eventosAlcancados(attrs: Record<string, unknown>): EventoCapi[] {
  const etapa = normalizar(attrs.etapa);
  const situacao = normalizar(attrs.situacao_consulta);
  const saida: EventoCapi[] = [];
  if (etapa === 'agendado' || etapa === 'confirmado') saida.push('AddToCart');
  if (etapa === 'compareceu' || situacao === 'atendido') saida.push('InitiateCheckout');
  // compra só com «Fechou tratamento» marcado (decisão do João, 13/11/2026): a etapa Fechou sozinha pode ser engano de
  // arrasto no funil, e compra falsa na Meta não tem desfazer
  if (ehSim(attrs.fechou_tratamento)) saida.push('Purchase');
  return saida;
}

/**
 * Os campos do CARTÃO de onde o evento nasceu (os mesmos que `eventosAlcancados` lê): AddToCart = a etapa; InitiateCheckout = a etapa «Compareceu» e/ou a situação «Atendido»; Purchase = «Fechou tratamento».
 * O evento é DE CÓPIA só se TODOS esses campos vieram por cópia do cartão único e seguem com o valor copiado (`camposDeCopiaDoCartaoUnico`); um só campo de origem basta para valer como de origem.
 */
export function camposDoEvento(evento: EventoCapi, attrs: Record<string, unknown>): string[] {
  const etapa = normalizar(attrs.etapa);
  const situacao = normalizar(attrs.situacao_consulta);
  if (evento === 'AddToCart') return etapa === 'agendado' || etapa === 'confirmado' ? ['etapa'] : [];
  if (evento === 'InitiateCheckout') return [...(etapa === 'compareceu' ? ['etapa'] : []), ...(situacao === 'atendido' ? ['situacao_consulta'] : [])];
  return ehSim(attrs.fechou_tratamento) ? ['fechou_tratamento'] : [];
}
/** A conversa de ORIGEM de um evento de cópia: só se TODOS os campos que o geraram vieram da MESMA conversa (senão null: sem prova, não sai). */
export function origemDaCopia(evento: EventoCapi, c: Pick<ConversaRegua, 'attrs' | 'camposDeCopiaDoCartaoUnico' | 'origemDaCopiaDoCartaoUnico'>): number | null {
  const origens = camposDeCopiaDoEvento(evento, c).map((f) => c.origemDaCopiaDoCartaoUnico?.[f]);
  return origens.length > 0 && origens.every((o) => typeof o === 'number' && o === origens[0]) ? (origens[0] as number) : null;
}
/** Dos campos de onde o evento nasceu, os que vieram por cópia (e seguem no mesmo estado: Agendado ≡ Confirmado). */
function camposDeCopiaDoEvento(evento: EventoCapi, c: Pick<ConversaRegua, 'attrs' | 'camposDeCopiaDoCartaoUnico'>): string[] {
  const copiados = c.camposDeCopiaDoCartaoUnico ?? [];
  return camposDoEvento(evento, c.attrs).filter((f) => copiados.includes(f));
}
/**
 * O evento é DE CÓPIA se ALGUM dos campos que o geram veio por cópia: compara o EVENTO que o valor copiado já gerava, não o valor. Copiou Agendado e a menina pôs Confirmado: é a mesma consulta;
 * copiou a etapa Compareceu e a agenda escreveu Atendido: é o mesmo atendimento. Só sai desse estado quando a conversa vai para outro evento (aí o novo evento vale como de origem).
 */
export function eventoDeCopia(evento: EventoCapi, c: Pick<ConversaRegua, 'attrs' | 'camposDeCopiaDoCartaoUnico'>): boolean {
  return camposDeCopiaDoEvento(evento, c).length > 0;
}
/** QUANDO o evento de cópia nasceu na origem: a data MAIS RECENTE entre os campos copiados que o geram; se algum não tem data (estado antigo da 1ª junção), null: sem data, não manda. */
export function dataDaCopia(evento: EventoCapi, c: Pick<ConversaRegua, 'attrs' | 'camposDeCopiaDoCartaoUnico' | 'quandoDaCopiaDoCartaoUnico'>): Date | null {
  const campos = camposDeCopiaDoEvento(evento, c);
  const datas = campos.map((f) => c.quandoDaCopiaDoCartaoUnico?.[f]);
  if (!campos.length || datas.some((d) => !d)) return null;
  const ms = datas.map((d) => Date.parse(d as string));
  return ms.some(Number.isNaN) ? null : new Date(Math.max(...ms));
}

export interface CliqueDoAnuncio {
  ctwaClid: string;
  /** id do anúncio (`referral.source_id`) */
  anuncio: string | null;
  /** de onde veio, quando NÃO é o Chatwoot/Kapso: `rastreio` = `ctwa_eventos` do n8n (só para conferência no banco) */
  fonte?: 'rastreio';
}

/** A 1ª mensagem RECEBIDA com referral entre as mensagens cruas do Chatwoot (qualquer ordem). */
export function cliqueDasMensagens(mensagens: unknown[]): CliqueDoAnuncio | null {
  let melhor: { clique: CliqueDoAnuncio; quando: number; id: number } | null = null;
  for (const m of mensagens as any[]) {
    if (Number(m?.message_type) !== 0) continue; // 0 = recebida do paciente
    const ref = m?.content_attributes?.referral;
    const clid = typeof ref?.ctwa_clid === 'string' ? ref.ctwa_clid.trim() : '';
    if (!clid) continue;
    const quando = Number(m?.created_at) || 0;
    const id = Number(m?.id) || 0;
    if (!melhor || quando < melhor.quando || (quando === melhor.quando && id < melhor.id)) {
      const anuncio = ref.source_id !== undefined && ref.source_id !== null ? String(ref.source_id) : null;
      melhor = { clique: { ctwaClid: clid, anuncio }, quando, id };
    }
  }
  return melhor?.clique ?? null;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const soDigitos = (s: string) => s.replace(/\D/g, '');
/** fn/ln: minúsculas, sem acento nem pontuação (regra da Meta para dados de contato). */
const parteDoNome = (s: string) => normalizar(s).replace(/[^\p{L}\p{N}]/gu, '');

export interface EntradaDoEvento {
  evento: EventoCapi;
  conversationId: number;
  /** segundos desde 1970 (GMT) */
  eventTime: number;
  waba: string;
  ctwaClid: string;
  telefone?: string;
  nome?: string;
  valorDoFechamento: number;
}

/** O evento no formato da Conversions API for Business Messaging (ctwa_clid e WABA sem hash; contato com sha256). */
export function montarEvento(e: EntradaDoEvento): Record<string, unknown> {
  const user: Record<string, unknown> = { whatsapp_business_account_id: e.waba, ctwa_clid: e.ctwaClid };
  const fone = soDigitos(e.telefone ?? '');
  // número do Brasil completo (55 + DDD + 8 ou 9 dígitos); outra coisa não vai (hash de lixo só atrapalharia)
  if (/^55\d{10,11}$/.test(fone)) {
    user.ph = [sha256(fone)];
    user.external_id = [sha256(fone)];
    user.country = [sha256('br')];
  }
  const partes = (e.nome ?? '').trim().split(/\s+/).map(parteDoNome).filter(Boolean);
  if (partes.length) user.fn = [sha256(partes[0]!)];
  if (partes.length > 1) user.ln = [sha256(partes[partes.length - 1]!)];
  const evento: Record<string, unknown> = {
    event_name: e.evento,
    event_time: e.eventTime,
    event_id: `chatwoot-${e.conversationId}-${e.evento}`,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: user,
  };
  if (e.evento === 'Purchase') evento.custom_data = { currency: 'BRL', value: e.valorDoFechamento };
  return evento;
}

// ── configuração por unidade ────────────────────────────────────────────────────────────────────────

export interface ConfigDaUnidade {
  token: string | null;
  /** dataset fixo (env); sem ele, descobre pela WABA */
  datasetId: string | null;
  /** dataset por CAIXA (`META_DATASET_ID_<UNIDADE>_CAIXA_<id>`): a caixa de WABA própria (o 0153) cuja WABA o token do CRM não consegue ler; vence `datasetId` e a descoberta pela WABA */
  datasetsPorCaixa?: Readonly<Record<number, string>>;
  valorDoFechamento: number;
}

/** `doutor-hernia-parauapebas` → `PARAUAPEBAS` (o sufixo das variáveis do n8n). */
export function sufixoDaUnidade(slug: string): string {
  return sufixoEnvDaUnidade(slug); // a configuração da unidade manda; sem ela, a regra de sempre
}

/** `META_DATASET_ID_<SUFIXO>_CAIXA_10=1234…` → {10: '1234…'} (só id numérico). */
function datasetsPorCaixa(sufixo: string, env: NodeJS.ProcessEnv): Record<number, string> {
  const o: Record<number, string> = {};
  const prefixo = `META_DATASET_ID_${sufixo}_CAIXA_`;
  for (const [k, v] of Object.entries(env)) {
    if (!k.startsWith(prefixo) || !/^\d+$/.test(k.slice(prefixo.length)) || !/^\d+$/.test(v?.trim() ?? '')) continue;
    o[Number(k.slice(prefixo.length))] = v!.trim();
  }
  return o;
}

export function configDaUnidade(slug: string, env: NodeJS.ProcessEnv = process.env, tokenDaUnidade: string | null = null): ConfigDaUnidade {
  const s = sufixoDaUnidade(slug);
  const valor = Number(env.CHATWOOT_CAPI_VALOR_FECHAMENTO);
  const porCaixa = datasetsPorCaixa(s, env);
  return {
    // env primeiro; sem env, o token de anúncios da unidade no banco (units.meta_access_token — de onde o rastreio copia para o n8n)
    token: env[`META_CAPI_TOKEN_${s}`]?.trim() || env[`META_ADS_TOKEN_${s}`]?.trim() || tokenDaUnidade?.trim() || null,
    datasetId: /^\d+$/.test(env[`META_DATASET_ID_${s}`]?.trim() ?? '') ? env[`META_DATASET_ID_${s}`]!.trim() : null,
    ...(Object.keys(porCaixa).length ? { datasetsPorCaixa: porCaixa } : {}),
    valorDoFechamento: Number.isFinite(valor) && valor > 0 ? valor : VALOR_PADRAO_DO_FECHAMENTO,
  };
}

// ── portas (trocáveis no teste) ────────────────────────────────────────────────────────────────────

export interface LinhaCapi {
  conversationId: number;
  regra: string;
  chave: string;
  modo: string;
  texto: string;
  criadoEm: Date;
}

export interface ArmazemCapi {
  /** todas as linhas `capi*` da caixa */
  linhas(caixa: number): Promise<LinhaCapi[]>;
  /**
   * ALGUMA destas conversas (nas `caixas` dadas: o id da conversa é por conta do Chatwoot) já tem este evento mandado pelo BOTÃO do CRM (`capi:<evento>` em modo `botao`)? Sem janela de tempo.
   * O que o ciclo mandou («enviado») NÃO entra (o fechamento NOVO de uma conversa irmã é outra conversão) e `inicial` da irmã também não: o estado antigo de uma conversa não apaga o evento real da outra
   * (sem a marca do cartão único o comportamento é o de sempre). Quem impede a repetição da MESMA conversão é a marca de cópia do cartão único.
   * Quem não tem esta porta não faz esta conferência.
   */
  contabilizadoEm?(conversas: readonly number[], evento: EventoCapi, o: { caixas: readonly number[] }): Promise<boolean>;
  /** O que o ciclo do CAPI já decidiu sobre o `evento` de UMA conversa: a linha `capi:<evento>` (enviado, sem-clique, botao…) e a linha `capi-visto:<evento>` (novo, inicial); null = nenhuma. Só a exceção da cópia usa. */
  situacaoDoEvento?(conversa: number, evento: EventoCapi, o: { caixas: readonly number[] }): Promise<{ evento: string | null; visto: string | null }>;
  /** ALGUMA destas conversas já MANDOU `evento` à Meta POR CÓPIA da conversa `origem` (linha enviada/incerta com `porCopiaDe` no texto)? É o que faz o evento sair uma vez só por fechamento. */
  enviadoPorCopiaDe?(conversas: readonly number[], evento: EventoCapi, origem: number, o: { caixas: readonly number[] }): Promise<boolean>;
  /** false = já existia */
  registrar(l: LinhaCapi & { caixa: number }): Promise<boolean>;
  desfazer(conversationId: number, regra: string, chave: string, caixa: number): Promise<void>;
  marcar(conversationId: number, regra: string, chave: string, modo: string, caixa: number): Promise<void>;
}

export interface ChatDoCapi {
  /** uma página (25) da listagem da caixa; vazia = acabou */
  pagina(caixa: number, pagina: number): Promise<unknown[]>;
  /** a caixa inteira (as páginas não vazias até `max`), dividida com a régua e a agenda; opcional: sem ela lê página a página com `pagina` (o mesmo resultado) */
  paginas?(caixa: number, max: number): Promise<{ paginas: unknown[][] }>;
  /** os ids de TODAS as conversas da pessoa (contato), em qualquer caixa; lança se não conseguir ler (quem chama não manda na dúvida) */
  conversasDaPessoa?(contato: number): Promise<Array<{ id: number; caixa: number }>>;
  /** o clique de anúncio da conversa (lê as mensagens até a primeira); null = não veio de anúncio */
  clique(conversationId: number, caixa: number): Promise<CliqueDoAnuncio | null>;
}

/** ok · config (token/permissão: não adianta tentar de novo) · transitorio (Meta fora, limite, rede) · recusou (este evento) · incerto (sem resposta: pode ter ido) */
export type ResultadoDaMeta = { tipo: 'ok' | 'config' | 'transitorio' | 'recusou' | 'incerto'; detalhe?: string };

export interface PortaDaMeta {
  /** dataset da WABA (null = a Meta não tem/ não deixou ver) */
  dataset(waba: string, token: string): Promise<string | null>;
  enviar(datasetId: string, token: string, evento: Record<string, unknown>): Promise<ResultadoDaMeta>;
}

export interface DepsDoCapi {
  armazem: ArmazemCapi;
  chat: ChatDoCapi;
  meta: PortaDaMeta;
  config: (slug: string) => ConfigDaUnidade;
  pausa: (ms: number) => Promise<void>;
  /** o rastreio do n8n (só leitura): clique de anúncio e «o Kommo já mandou?». null = sem leitura: o ciclo LIGADO não manda (seco segue) */
  rastreio: RastreioDoCapi | null;
  /** quantos dias vale a trava do Kommo (padrão 30) */
  diasDaTravaDoKommo?: number;
}

// ── implementações de verdade ──────────────────────────────────────────────────────────────────────

export function armazemDoBanco(): ArmazemCapi {
  return {
    async linhas(caixa) {
      return prisma.chatwootReguaDisparo.findMany({
        where: { caixa, regra: { startsWith: 'capi' } },
        select: { conversationId: true, regra: true, chave: true, modo: true, texto: true, criadoEm: true },
      });
    },
    async contabilizadoEm(conversas, evento, o) {
      if (!conversas.length || !o.caixas.length) return false;
      const n = await prisma.chatwootReguaDisparo.count({
        where: {
          caixa: { in: [...o.caixas] },
          conversationId: { in: [...conversas] },
          chave: 'v1',
          regra: `capi:${evento}`,
          modo: 'botao',
        },
      });
      return n > 0;
    },
    async situacaoDoEvento(conversa, evento, o) {
      if (!o.caixas.length) return { evento: null, visto: null };
      const linhas = await prisma.chatwootReguaDisparo.findMany({
        where: { caixa: { in: [...o.caixas] }, conversationId: conversa, chave: 'v1', regra: { in: [`capi:${evento}`, `capi-visto:${evento}`] } },
        select: { regra: true, modo: true },
      });
      return { evento: linhas.find((l) => l.regra === `capi:${evento}`)?.modo ?? null, visto: linhas.find((l) => l.regra === `capi-visto:${evento}`)?.modo ?? null };
    },
    async enviadoPorCopiaDe(conversas, evento, origem, o) {
      if (!conversas.length || !o.caixas.length) return false;
      const n = await prisma.chatwootReguaDisparo.count({
        where: { caixa: { in: [...o.caixas] }, conversationId: { in: [...conversas] }, regra: `capi:${evento}`, chave: 'v1', modo: { in: ['enviado', 'incerto'] }, texto: { contains: `"porCopiaDe":${origem}}` } },
      });
      return n > 0;
    },
    async registrar(l) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: l });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    async desfazer(conversationId, regra, chave, caixa) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa, conversationId, regra, chave } });
    },
    async marcar(conversationId, regra, chave, modo, caixa) {
      await prisma.chatwootReguaDisparo.updateMany({ where: { caixa, conversationId, regra, chave }, data: { modo } });
    },
  };
}

export function chatDoCapi(ctx: ContextoChatwoot): ChatDoCapi {
  return {
    async pagina(caixa, pagina) {
      const r = (await chamar(ctx, 'GET', 'conversations', {
        query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: String(pagina) },
        baixa: true,
        origem: 'capi',
      })) as { data?: { payload?: unknown[] }; payload?: unknown[] } | null;
      const lista = r?.data?.payload ?? r?.payload ?? [];
      return Array.isArray(lista) ? lista : [];
    },
    async paginas(caixa, max) {
      return { paginas: (await paginasDaCaixa(ctx, caixa, { maxPaginas: max, validadeMs: VALIDADE_DA_LISTA_DO_CAPI_MS, origem: 'capi' })).paginas };
    },
    async conversasDaPessoa(contato) {
      const r = (await chamar(ctx, 'GET', `contacts/${contato}/conversations`, { baixa: true, origem: 'capi' })) as { payload?: any[] } | null;
      if (!r || !Array.isArray(r.payload)) throw new Error(`não consegui ler as conversas do contato ${contato}`);
      return r.payload.map((x) => ({ id: Number(x?.id), caixa: Number(x?.inbox_id) })).filter((x) => Number.isInteger(x.id) && x.id > 0 && Number.isInteger(x.caixa) && x.caixa > 0);
    },
    async clique(conversationId, caixa) {
      const todas: unknown[] = [];
      let antes: number | null = null;
      let chegouAoInicio = false;
      for (let i = 0; i < MAX_PAGINAS_DE_MENSAGENS; i++) {
        const r = (await chamar(ctx, 'GET', `conversations/${conversationId}/messages`, { ...(antes ? { query: { before: String(antes) } } : {}), baixa: true, origem: 'capi-mensagens' })) as { payload?: any[] } | null;
        const lista = Array.isArray(r?.payload) ? r.payload : [];
        if (!lista.length) {
          chegouAoInicio = true;
          break;
        }
        todas.push(...lista);
        const menor = Math.min(...lista.map((m) => Number(m?.id) || Infinity));
        if (!Number.isFinite(menor) || (antes !== null && menor >= antes) || lista.length < 20) {
          chegouAoInicio = true;
          break;
        }
        antes = menor;
      }
      let clique = cliqueDasMensagens(todas);
      // o Chatwoot perde o referral no caminho do Kapso: usa o que o servidor guardou do Kapso (o 1º clique com ctwa_clid)
      if (!clique) {
        const doKapso = (await referraisGuardados(conversationId, caixa)).find((r) => r.ctwaClid);
        if (doKapso) clique = { ctwaClid: doKapso.ctwaClid!, anuncio: doKapso.anuncio };
      }
      // não chegou na 1ª mensagem e não achou o clique: o «sem clique» que vai ficar gravado pode estar errado
      if (!clique && !chegouAoInicio) logger.warn({ conversa: conversationId, lidas: todas.length }, `${ID_CAPI}: conversa ${conversationId} tem mais de ${todas.length} mensagens — não achei o clique de anúncio e não cheguei à primeira; fica como «sem clique»`);
      return clique;
    },
  };
}

const GRAPH = () => `${process.env.META_GRAPH_URL || 'https://graph.facebook.com'}/${process.env.META_GRAPH_VERSION || 'v25.0'}`;
/** Códigos de erro da Meta de token/permissão (190 token, 10 e 200–299 permissão, 102 sessão) e de limite/instabilidade (1, 2, 4, 17, 32, 341, 613). */
const CODIGOS_DE_CONFIG = new Set([190, 102, 10, 200, 299, 3]);
const CODIGOS_TRANSITORIOS = new Set([1, 2, 4, 17, 32, 341, 613]);

/** O texto de erro da Meta sem o token (que nunca vai ao log). */
function semToken(texto: string, token: string): string {
  return token ? texto.split(token).join('***') : texto;
}

export function metaDaGraph(fetchFn: typeof fetch = globalThis.fetch): PortaDaMeta {
  /** O dataset de uma WABA não muda: só o que a Meta devolveu de verdade fica guardado. */
  const datasets = new Map<string, string>();
  return {
    async dataset(waba, token) {
      const guardado = datasets.get(waba);
      if (guardado) return guardado;
      const r = await fetchFn(`${GRAPH()}/${waba}/dataset`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const j = (await r.json().catch(() => null)) as { id?: unknown; data?: Array<{ id?: unknown }>; error?: { message?: string } } | null;
      if (!r.ok) throw new Error(`Meta ${r.status} ao ler o dataset da WABA ${waba}: ${semToken(String(j?.error?.message ?? '').slice(0, 200), token)}`);
      const id = j?.data?.[0]?.id ?? j?.id;
      if (typeof id !== 'string' && typeof id !== 'number') return null;
      datasets.set(waba, String(id));
      return String(id);
    },
    async enviar(datasetId, token, evento) {
      let r: Response;
      try {
        r = await fetchFn(`${GRAPH()}/${datasetId}/events`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: [evento] }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        const nome = (err as { name?: string })?.name;
        // tempo esgotado: a Meta pode ter recebido. Erro de conexão: não chegou lá.
        if (nome === 'TimeoutError' || nome === 'AbortError') return { tipo: 'incerto', detalhe: 'tempo esgotado sem resposta' };
        return { tipo: 'transitorio', detalhe: semToken(String(err).slice(0, 200), token) };
      }
      const j = (await r.json().catch(() => null)) as { events_received?: number; error?: { code?: number; message?: string } } | null;
      if (r.ok && j?.events_received === 1) return { tipo: 'ok' };
      const codigo = Number(j?.error?.code);
      const detalhe = semToken(`HTTP ${r.status} · ${String(j?.error?.message ?? JSON.stringify(j) ?? '').slice(0, 250)}`, token);
      if (r.status === 401 || r.status === 403 || CODIGOS_DE_CONFIG.has(codigo) || (codigo >= 200 && codigo <= 299)) return { tipo: 'config', detalhe };
      if (r.status >= 500 || r.status === 429 || CODIGOS_TRANSITORIOS.has(codigo)) return { tipo: 'transitorio', detalhe };
      // 200 sem events_received = a Meta não confirmou: não dá para saber
      if (r.ok) return { tipo: 'incerto', detalhe };
      return { tipo: 'recusou', detalhe };
    },
  };
}

// ── o ciclo ────────────────────────────────────────────────────────────────────────────────────────

export interface ResumoDoCapi {
  conversas: number;
  /** eventos que o seco registrou como «enviaria» */
  seco: number;
  enviados: number;
  /** viraram «sem clique de anúncio» (lead orgânico) */
  semClique: number;
  expirados: number;
  /** o Kommo já tinha mandado o mesmo evento para a mesma pessoa/clique: não repetido */
  duplicadosDoKommo: number;
  /** outra conversa DA MESMA PESSOA (outra caixa) já mandou este evento: não repetido */
  duplicadosDaPessoa: number;
  /** eventos que nasceram de campo copiado do cartão único (não enviados, com qualquer idade) */
  deCopia: number;
  /** evento de campo copiado que espera a conversa de ORIGEM ser processada (se ela não tiver clique, ele sai por esta) */
  aguardandoOrigem: number;
  /** evento de campo copiado que SAIU pela conversa com clique porque a de origem nunca poderia mandar */
  porCopia: number;
  /** o n8n do Kommo ainda vai mandar ou refazer o evento (falhou há menos de 24 h, ou reservado): este ciclo espera, sem decidir */
  adiadosPeloKommo: number;
  falhas: number;
  desistiu: number;
  incertos: number;
  /** o ciclo parou no meio (configuração ou Meta fora do ar) */
  interrompido: string | null;
  primeiraVez: boolean;
}

/** Decisões DEFINITIVAS sobre evento de cópia (origem mandou, era inicial, outra cópia já mandou): o ciclo não pergunta de novo ao Chatwoot a cada 10 min. Memória do processo. */
const copiasJaDecididas = new Set<string>();
/** Só para teste. */
export function _esquecerCopiasDecididas(): void {
  copiasJaDecididas.clear();
}

const avisados = new Set<string>();
/** Um aviso por motivo até o motivo sumir (limparAviso): sem token não enche o log a cada 10 min. */
function avisarUmaVez(chave: string, dados: Record<string, unknown>, msg: string): void {
  if (avisados.has(chave)) return;
  avisados.add(chave);
  logger.warn(dados, msg);
}
const limparAviso = (chave: string) => avisados.delete(chave);
export function _limparAvisosParaTeste(): void {
  avisados.clear();
}

const REGRA_PARTIDA = 'capi-partida';
/** A UNIQUE da tabela não tem a caixa: a linha de partida de cada caixa mora num «conversationId» próprio (negativo, nunca colide com conversa). */
const idDaPartida = (caixa: number) => -caixa;
const REGRA_CLIQUE = 'capi-clique';
const chaveDe = (regra: string, chave: string) => `${regra}|${chave}`;

/** O clique guardado na linha `capi-clique`; texto vazio ou estragado = sem clique (nunca derruba o ciclo). */
function cliqueGuardado(texto: string): CliqueDoAnuncio | null {
  if (!texto) return null;
  try {
    const j = JSON.parse(texto) as Partial<CliqueDoAnuncio> | null;
    return typeof j?.ctwaClid === 'string' && j.ctwaClid ? { ctwaClid: j.ctwaClid, anuncio: typeof j.anuncio === 'string' ? j.anuncio : null } : null;
  } catch {
    return null;
  }
}

async function lerConversas(chat: ChatDoCapi, caixa: number): Promise<ConversaRegua[]> {
  const mapa = etapasDaCaixa(caixa);
  const vistas = new Set<number>();
  const conversas: ConversaRegua[] = [];
  const paginas: unknown[][] = [];
  if (chat.paginas) paginas.push(...(await chat.paginas(caixa, MAX_PAGINAS)).paginas);
  else {
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const pagina = await chat.pagina(caixa, p);
      if (pagina.length === 0) break;
      paginas.push(pagina);
    }
  }
  for (const pagina of paginas) {
    for (const raw of pagina) {
      const c = conversaDoChatwoot(raw, mapa);
      // arquivo do histórico não vira evento de conversão para a Meta
      if (!c || vistas.has(c.id) || ehArquivo(raw)) continue;
      vistas.add(c.id);
      conversas.push(c);
    }
  }
  return conversas;
}

/**
 * Um ciclo de uma caixa. `modo` nunca é «desligado». Falha ao LISTAR as conversas aborta o ciclo sem gravar nada.
 * Falha numa conversa só conta em `falhas` e segue.
 */
export async function cicloDoCapi(deps: DepsDoCapi, caixa: number, slug: string, waba: string, modo: 'seco' | 'ligado', agora: Date): Promise<ResumoDoCapi> {
  const { armazem } = deps;
  const conversas = await lerConversas(deps.chat, caixa);
  const linhas = await armazem.linhas(caixa);
  const porConversa = new Map<number, Map<string, LinhaCapi>>();
  for (const l of linhas) {
    const m = porConversa.get(l.conversationId) ?? new Map<string, LinhaCapi>();
    m.set(chaveDe(l.regra, l.chave), l);
    porConversa.set(l.conversationId, m);
  }
  const primeiraVez = !porConversa.get(idDaPartida(caixa))?.has(chaveDe(REGRA_PARTIDA, 'v1'));
  const resumo: ResumoDoCapi = { conversas: conversas.length, seco: 0, enviados: 0, semClique: 0, expirados: 0, duplicadosDoKommo: 0, duplicadosDaPessoa: 0, deCopia: 0, aguardandoOrigem: 0, porCopia: 0, adiadosPeloKommo: 0, falhas: 0, desistiu: 0, incertos: 0, interrompido: null, primeiraVez };

  const cfg = deps.config(slug);
  const avisoToken = `${slug}|sem-token`;
  // a caixa de WABA PRÓPRIA (o 0153) não usa o dataset que a unidade guarda no ambiente: esse é o da WABA do 5883 — o dela vem da Meta, pela WABA dela
  let datasetId = cfg.datasetsPorCaixa?.[caixa] ?? (CAIXAS_CAPI[caixa]?.propria ? null : cfg.datasetId);
  const avisoDataset = `${slug}|dataset|${caixa}`; // por CAIXA: o aviso de uma WABA não é apagado pelo sucesso da outra
  let buscas = 0;
  let envios = 0;
  /** configuração faltando ou Meta fora do ar: não manda mais neste ciclo, mas segue anotando as entradas (o horário do evento é o da 1ª vez que vimos) */
  let parado: string | null = null;

  const gravar = (conversationId: number, regra: string, chave: string, modoDaLinha: string, texto = '') =>
    armazem.registrar({ caixa, conversationId, regra, chave, modo: modoDaLinha, texto, criadoEm: agora });

  const diasDeTrava = deps.diasDaTravaDoKommo ?? DIAS_DA_TRAVA_DO_KOMMO;
  /** a conferência por pessoa só existe com as duas portas (ler as conversas dela e conferir o que já foi contabilizado fora do ciclo); sem elas, tudo como era */
  const dedupPorPessoa = !!deps.chat.conversasDaPessoa && !!armazem.contabilizadoEm;
  /** as caixas desta unidade: o id da conversa é por conta, então a conferência nunca olha linha de outra */
  const caixasDaUnidade = Object.entries(CAIXAS_CAPI).filter(([, v]) => v.slug === slug).map(([k]) => Number(k));
  const unidadeDoRastreio = chaveDaUnidade(slug); // a chave de `capi_envios.unidade` no n8n (`doutor-hernia-parauapebas` → `parauapebas`)
  const numeroDaCaixaCapi = numeroDaCaixa(caixa);
  /** o clique desta conversa no rastreio do n8n; sem leitura, sem número da caixa ou sem telefone: null */
  const cliqueDoRastreio = async (c: ConversaRegua, ate: Date): Promise<CliqueDoAnuncio | null> =>
    deps.rastreio && numeroDaCaixaCapi && c.telefone ? deps.rastreio.cliqueDoTelefone({ telefone: c.telefone, numero: numeroDaCaixaCapi, conversaCriadaEm: c.criadaEm, ate }) : null;

  for (const c of conversas) {
    if (ehNaoLead(c.etiquetas)) continue; // não é lead (`nao-lead`/`curriculo`/`interno`, nao-lead.ts): nada vai para a Meta — nem ViewContent nem LeadSubmitted
    const eventos = eventosAlcancados(c.attrs);
    if (!eventos.length) continue;
    const minhas = porConversa.get(c.id) ?? new Map<string, LinhaCapi>();
    porConversa.set(c.id, minhas);
    try {
      let clique: CliqueDoAnuncio | null | undefined; // undefined = ainda não lido neste ciclo
      for (const evento of eventos) {
        if (minhas.has(chaveDe(`capi:${evento}`, 'v1'))) continue; // já resolvido (enviado, sem clique, expirado…)

        // 0) o evento nasceu de campo que veio POR CÓPIA do cartão único: a outra conversa da pessoa já o viveu (com a idade que for). NÃO se grava `capi-visto` para ele (a data velha da cópia queimaria o
        // evento de uma consulta NOVA da própria conversa) e ele só sai pela exceção abaixo. Em dúvida não manda e CONTA (resumo.deCopia): simples e previsível.
        // EXCEÇÃO (decisão do João, 14/12): sai por ESTA conversa (a que tem o clique) se a conversa de ORIGEM do campo é a que não tem clique e por isso nunca poderá mandar. Só com DATA: a marca leva a data
        // em que o campo mudou na origem; a 1ª junção da pessoa copia estado antigo (sem data) e esse nunca sai. A data tem de estar dentro da janela de 7 dias da Meta. Uma vez só por fechamento: a origem
        // já foi processada («sem-clique»: a linha dela resolve para sempre), ninguém mandou por cópia da mesma origem (3 conversas) e `inicial` nunca sai.
        let porCopiaDe: number | null = null;
        let nasceuEm: Date | null = null;
        if (eventoDeCopia(evento, c)) {
          const origem = origemDaCopia(evento, c);
          const quando = dataDaCopia(evento, c);
          const chaveDaDecisao = `${caixa}|${c.id}|${evento}|${origem}|${quando?.toISOString() ?? ''}`;
          if (!origem || !quando || agora.getTime() - quando.getTime() > JANELA_DA_META_MS || !dedupPorPessoa || !c.contatoId || copiasJaDecididas.has(chaveDaDecisao)) {
            resumo.deCopia++; // sem origem, sem data, velho demais, sem como conferir ou já decidido que não vai: nenhuma consulta ao Chatwoot
            continue;
          }
          const definitivo = (): void => {
            if (copiasJaDecididas.size >= 5_000) copiasJaDecididas.clear();
            copiasJaDecididas.add(chaveDaDecisao); // não pergunta de novo a cada ciclo (nem a cada 10 min para sempre)
          };
          const irmasDaPessoa = await deps.chat.conversasDaPessoa!(c.contatoId);
          const daOrigem = irmasDaPessoa.find((x) => x.id === origem);
          if (!daOrigem) {
            resumo.deCopia++;
            continue;
          }
          const sit = await armazem.situacaoDoEvento!(origem, evento, { caixas: caixasDaUnidade });
          if (sit.visto === 'inicial') {
            resumo.deCopia++; // o estado já era assim quando o worker passou a olhar a origem: nunca vai, nem por cópia
            definitivo();
            continue;
          }
          const origemNuncaManda = sit.evento === 'sem-clique' || (sit.evento === null && !caixasDaUnidade.includes(daOrigem.caixa));
          if (!origemNuncaManda) {
            if (sit.evento === null) resumo.aguardandoOrigem++; // a origem ainda não foi processada: espera
            else {
              resumo.deCopia++; // a origem mandou (enviado, botão, incerto, Kommo…) ou desistiu: o evento já foi vivido lá
              definitivo();
            }
            continue;
          }
          if (await armazem.enviadoPorCopiaDe!(irmasDaPessoa.filter((x) => x.id !== c.id).map((x) => x.id), evento, origem, { caixas: caixasDaUnidade })) {
            resumo.deCopia++; // outra cópia da mesma origem já mandou: uma vez só por fechamento
            definitivo();
            continue;
          }
          porCopiaDe = origem;
          nasceuEm = quando;
        }

        // 1) a ENTRADA (só de evento de ORIGEM): a 1ª vez que o worker viu a conversa neste estado. A etiqueta `historico` faz o que já estava lá ser «inicial». Na conversa da KOMMO quem decide é a lista que o
        // importador gravou (`kommoCapiInicial`): os eventos que o estado importado já alcançava são «inicial» para sempre; o que a conversa alcançar DEPOIS (a equipe marca Agendado) é conversão nova e vale
        if (!porCopiaDe) {
          let visto = minhas.get(chaveDe(`capi-visto:${evento}`, 'v1'));
          if (!visto) {
            const linha: LinhaCapi = { conversationId: c.id, regra: `capi-visto:${evento}`, chave: 'v1', modo: primeiraVez || (c.kommoCapiInicial ? c.kommoCapiInicial.includes(evento) : c.etiquetas.includes('historico')) ? 'inicial' : 'novo', texto: '', criadoEm: agora };
            if (!(await armazem.registrar({ caixa, ...linha }))) continue; // outra cópia do servidor acabou de ver
            minhas.set(chaveDe(linha.regra, linha.chave), linha);
            visto = linha;
          }
          if (visto.modo === 'inicial') continue; // já era assim antes de o worker passar a olhar
          nasceuEm = visto.criadoEm;
        }
        const nasceu = nasceuEm as Date;

        // 2) o clique de anúncio (lido uma vez por conversa e guardado). Ordem: mensagens do Chatwoot → o que o Kapso guardou → o rastreio do n8n (`ctwa_eventos`)
        if (clique === undefined) {
          const guardado = minhas.get(chaveDe(REGRA_CLIQUE, 'v1'));
          if (guardado) {
            clique = cliqueGuardado(guardado.texto);
            if (!clique) {
              // «sem clique» gravado antes de o servidor guardar o referral do Kapso (o Chatwoot o perde), ou antes de o clique chegar ao rastreio: confere de novo. Se achar, GUARDA no lugar do
              // «sem clique»: a conversa passa a ter UM clique só para todos os seus eventos
              const doKapso = (await referraisGuardados(c.id, caixa)).find((r) => r.ctwaClid);
              if (doKapso) clique = { ctwaClid: doKapso.ctwaClid!, anuncio: doKapso.anuncio };
              else {
                const doRastreio = await cliqueDoRastreio(c, nasceu); // erro de leitura lança e a conversa tenta no próximo ciclo
                if (doRastreio) clique = { ...doRastreio, fonte: 'rastreio' };
              }
              if (clique) {
                const texto = JSON.stringify(clique);
                await armazem.desfazer(c.id, REGRA_CLIQUE, 'v1', caixa);
                if (await gravar(c.id, REGRA_CLIQUE, 'v1', 'com-clique', texto)) minhas.set(chaveDe(REGRA_CLIQUE, 'v1'), { conversationId: c.id, regra: REGRA_CLIQUE, chave: 'v1', modo: 'com-clique', texto, criadoEm: agora });
              }
            }
          } else {
            if (buscas >= MAX_BUSCAS_DE_CLIQUE_POR_CICLO) break; // o resto fica para o próximo ciclo
            buscas++;
            clique = await deps.chat.clique(c.id, caixa);
            if (!clique) {
              const doRastreio = await cliqueDoRastreio(c, nasceu);
              if (doRastreio) clique = { ...doRastreio, fonte: 'rastreio' };
            }
            const texto = clique ? JSON.stringify(clique) : '';
            if (await gravar(c.id, REGRA_CLIQUE, 'v1', clique ? 'com-clique' : 'sem-clique', texto)) minhas.set(chaveDe(REGRA_CLIQUE, 'v1'), { conversationId: c.id, regra: REGRA_CLIQUE, chave: 'v1', modo: '', texto, criadoEm: agora });
            await deps.pausa(PAUSA_ENTRE_CHAMADAS_MS);
          }
        }
        if (!clique?.ctwaClid) {
          if (await gravar(c.id, `capi:${evento}`, 'v1', 'sem-clique')) resumo.semClique++;
          continue;
        }

        // 2b) o Kommo ainda roda: se o n8n dele já mandou ESTE evento para esta pessoa (ou este clique), mandar de novo seria contar duas vezes (a Meta não deduplica este caminho).
        // Sem leitura do rastreio: o seco segue (não chama a Meta); o ligado para antes de gravar qualquer trava. Não pergunta de novo o que o seco já registrou nem quando o ciclo já parou.
        const jaVistoNoSeco = modo === 'seco' && minhas.has(chaveDe(`capi-seco:${evento}`, 'v1'));
        if (!jaVistoNoSeco && !(modo === 'ligado' && parado)) {
          if (deps.rastreio) {
            const noKommo = await deps.rastreio.jaMandadoPeloKommo({ telefone: c.telefone, ctwaClid: clique.ctwaClid, evento, unidade: unidadeDoRastreio, desde: new Date(agora.getTime() - diasDeTrava * 86_400_000), agora });
            if (noKommo === 'enviado') {
              if (await gravar(c.id, `capi:${evento}`, 'v1', 'ja-no-kommo', JSON.stringify({ anuncio: clique.anuncio }))) resumo.duplicadosDoKommo++;
              logger.info({ slug, caixa, conversa: c.id, evento }, `${ID_CAPI}: o Kommo já mandou ${evento} para esta pessoa nos últimos ${diasDeTrava} dias — não repito (conversa ${c.id})`);
              continue;
            }
            if (noKommo === 'pendente') {
              // o n8n ainda vai mandar ou refazer (falhou há menos de 24 h / reservado há menos de 1 h): espera, sem gravar nada — se ele desistir, o próximo ciclo manda; se mandar, vira «ja-no-kommo»
              resumo.adiadosPeloKommo++;
              continue;
            }
          } else if (modo === 'ligado') {
            avisarUmaVez(`${slug}|sem-rastreio`, { slug, caixa }, `${ID_CAPI}: ligado, mas sem RASTREIO_DATABASE_URL — não sei se o Kommo já mandou o evento, então não mando nada`);
            parado = resumo.interrompido = 'sem rastreio';
            continue;
          }
        }

        // 2c) a MESMA PESSOA em outra conversa (outra caixa): o botão do CRM já mandou este evento, ou o estado já era assim quando o worker passou a olhar (inicial, nunca vai). Sem janela de tempo.
        // Não conseguir ler as conversas da pessoa = não manda neste ciclo (cai no catch e tenta no próximo). O que o ciclo já MANDOU numa conversa irmã não entra aqui (fechamento novo é outra
        // conversão); a repetição do MESMO evento por cópia do cartão é barrada acima (2a), pela marca do cartão único.
        if (dedupPorPessoa && c.contatoId && !jaVistoNoSeco && !(modo === 'ligado' && parado)) {
          const irmas = (await deps.chat.conversasDaPessoa!(c.contatoId)).map((x) => x.id).filter((id) => id !== c.id);
          if (irmas.length && (await armazem.contabilizadoEm!(irmas, evento, { caixas: caixasDaUnidade }))) {
            if (await gravar(c.id, modo === 'seco' ? `capi-seco:${evento}` : `capi:${evento}`, 'v1', 'ja-pela-pessoa', JSON.stringify({ anuncio: clique.anuncio }))) resumo.duplicadosDaPessoa++;
            logger.info({ slug, caixa, conversa: c.id, evento }, `${ID_CAPI}: este evento já foi contabilizado em outra conversa desta pessoa (botão do CRM ou já era assim) — não repito (conversa ${c.id})`);
            continue;
          }
        }

        // 3) seco: só registra e loga
        if (modo === 'seco') {
          if (minhas.has(chaveDe(`capi-seco:${evento}`, 'v1'))) continue;
          if (!(await gravar(c.id, `capi-seco:${evento}`, 'v1', 'seco', JSON.stringify({ anuncio: clique.anuncio })))) continue;
          resumo.seco++;
          logger.info({ slug, caixa, conversa: c.id, evento, anuncio: clique.anuncio }, `${ID_CAPI}: [SECO] enviaria evento ${evento} (${SIGNIFICADO_DO_EVENTO[evento]}) para a conversa ${c.id} (anúncio ${clique.anuncio ?? 'sem id'})`);
          continue;
        }

        // 4) ligado
        if (agora.getTime() - nasceu.getTime() > JANELA_DA_META_MS) {
          if (await gravar(c.id, `capi:${evento}`, 'v1', 'expirou')) resumo.expirados++;
          logger.warn({ slug, caixa, conversa: c.id, evento }, `${ID_CAPI}: evento ${evento} da conversa ${c.id} tem mais de 7 dias — a Meta não aceita, não mando`);
          continue;
        }
        if (parado) continue;
        if (!cfg.token) {
          avisarUmaVez(avisoToken, { slug, caixa }, `${ID_CAPI}: ligado, mas sem token da Meta (META_ADS_TOKEN_${sufixoDaUnidade(slug)}) — não mando nada`);
          parado = resumo.interrompido = 'sem token';
          continue;
        }
        limparAviso(avisoToken);
        if (!datasetId) {
          try {
            datasetId = await deps.meta.dataset(waba, cfg.token);
          } catch (err) {
            avisarUmaVez(avisoDataset, { slug, caixa, err: String(err) }, `${ID_CAPI}: não consegui o dataset da WABA ${waba} — não mando nada (tento no próximo ciclo)`);
            parado = resumo.interrompido = 'sem dataset';
            continue;
          }
          if (!datasetId) {
            avisarUmaVez(avisoDataset, { slug, caixa }, `${ID_CAPI}: a WABA ${waba} não tem dataset (crie com POST /{WABA}/dataset ou ponha META_DATASET_ID_${sufixoDaUnidade(slug)}${CAIXAS_CAPI[caixa]?.propria ? `_CAIXA_${caixa}` : ''}) — não mando nada`);
            parado = resumo.interrompido = 'sem dataset';
            continue;
          }
          limparAviso(avisoDataset);
        }
        if (envios >= MAX_ENVIOS_POR_CICLO) {
          parado = resumo.interrompido = 'teto de envios do ciclo';
          continue;
        }
        // a linha ANTES de chamar a Meta: é ela que impede repetir
        const corpo = montarEvento({
          evento,
          conversationId: c.id,
          eventTime: Math.floor(nasceu.getTime() / 1000),
          waba,
          ctwaClid: clique.ctwaClid,
          telefone: c.telefone,
          nome: c.nome,
          valorDoFechamento: cfg.valorDoFechamento,
        });
        if (!(await gravar(c.id, `capi:${evento}`, 'v1', 'enviado', JSON.stringify({ event_id: corpo.event_id, anuncio: clique.anuncio, ...(porCopiaDe ? { porCopiaDe } : {}) })))) continue;
        envios++;
        const r = await deps.meta.enviar(datasetId, cfg.token, corpo);
        await deps.pausa(PAUSA_ENTRE_CHAMADAS_MS);
        if (r.tipo === 'ok') {
          limparAviso(`${slug}|config`);
          limparAviso(`${slug}|transitorio`);
          resumo.enviados++;
          if (porCopiaDe) resumo.porCopia++;
          logger.info({ slug, caixa, conversa: c.id, evento, anuncio: clique.anuncio }, `${ID_CAPI}: evento ${evento} enviado à Meta (conversa ${c.id}, anúncio ${clique.anuncio ?? 'sem id'})`);
          continue;
        }
        if (r.tipo === 'incerto') {
          await armazem.marcar(c.id, `capi:${evento}`, 'v1', 'incerto', caixa);
          resumo.incertos++;
          logger.error({ slug, caixa, conversa: c.id, evento, detalhe: r.detalhe }, `${ID_CAPI}: sem confirmação da Meta para ${evento} da conversa ${c.id} — NÃO repito (pode ter ido); conferir no Gerenciador de Eventos`);
          continue;
        }
        // a Meta não ficou com o evento: desfaz a trava para tentar de novo
        await armazem.desfazer(c.id, `capi:${evento}`, 'v1', caixa);
        if (r.tipo === 'config' || r.tipo === 'transitorio') {
          avisarUmaVez(`${slug}|${r.tipo}`, { slug, caixa, conversa: c.id, evento, tipo: r.tipo, detalhe: r.detalhe }, `${ID_CAPI}: ${r.tipo === 'config' ? 'a Meta recusou o token/permissão' : 'a Meta não está respondendo direito'} — paro o ciclo desta unidade e tento no próximo (este aviso não se repete até a Meta voltar a aceitar)`);
          resumo.falhas++;
          parado = resumo.interrompido = r.tipo;
          continue;
        }
        resumo.falhas++;
        const tentativas = [...minhas.keys()].filter((k) => k.startsWith(`capi-falha:${evento}|`)).length + 1;
        if (tentativas >= MAX_TENTATIVAS) {
          if (await gravar(c.id, `capi:${evento}`, 'v1', 'desistiu')) resumo.desistiu++;
          logger.error({ slug, caixa, conversa: c.id, evento, detalhe: r.detalhe }, `${ID_CAPI}: a Meta recusou ${evento} da conversa ${c.id} ${tentativas} vezes — desisto desse evento`);
        } else {
          await gravar(c.id, `capi-falha:${evento}`, String(tentativas), 'falhou', r.detalhe ?? '');
          minhas.set(chaveDe(`capi-falha:${evento}`, String(tentativas)), { conversationId: c.id, regra: `capi-falha:${evento}`, chave: String(tentativas), modo: 'falhou', texto: '', criadoEm: agora });
          logger.warn({ slug, caixa, conversa: c.id, evento, tentativa: tentativas, detalhe: r.detalhe }, `${ID_CAPI}: a Meta recusou ${evento} da conversa ${c.id} (tentativa ${tentativas}) — tento no próximo ciclo`);
        }
      }
    } catch (err) {
      resumo.falhas++;
      logger.warn({ err: String(err), slug, caixa, conversa: c.id }, `${ID_CAPI}: falhou numa conversa — sigo com as outras`);
    }
  }
  // a partida só vale se a 1ª varredura anotou TODAS as conversas: senão a que faltou seria vista como «nova» no ciclo seguinte
  if (primeiraVez && resumo.falhas === 0) {
    await armazem.registrar({ caixa, conversationId: idDaPartida(caixa), regra: REGRA_PARTIDA, chave: 'v1', modo, texto: '', criadoEm: agora });
  }
  logger.info({ slug, caixa, modo, ...resumo }, `${ID_CAPI}: ciclo`);
  return resumo;
}

// ── liga/desliga ───────────────────────────────────────────────────────────────────────────────────

export const estadoDoCapi = (slug: string): Estado => estadoDaAutomacao(slug, ID_CAPI, process.env.CHATWOOT_CAPI_SLUGS);

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;
/** uma só porta da Meta para o worker todo (guarda o dataset entre ciclos) */
let metaDoWorker: PortaDaMeta | null = null;

/**
 * Um ciclo por caixa oficial, no Chatwoot da CONTA da caixa e com a configuração da Meta da unidade dela. Caixa sem conta válida é pulada.
 * As portas (`armazem`, `meta`, tokens, `ciclo`) são injetáveis para o teste de identidade: com só Parauapebas, mesmas caixas, mesma ordem,
 * o MESMO contexto do Chatwoot.
 */
export async function varrerCapi(
  ctx: ContextoChatwoot,
  o: { armazem?: ArmazemCapi; meta?: PortaDaMeta; tokens?: ReadonlyMap<string, string | null>; ciclo?: typeof cicloDoCapi; e?: NodeJS.ProcessEnv; rastreio?: RastreioDoCapi | null } = {},
): Promise<void> {
  const e = o.e ?? process.env;
  const slugs = [...new Set(Object.values(CAIXAS_CAPI).map((c) => c.slug))];
  const tokens =
    o.tokens ??
    new Map((await prisma.unit.findMany({ where: { slug: { in: slugs } }, select: { slug: true, metaAccessToken: true } })).map((u) => [u.slug, u.metaAccessToken ?? null] as const));
  const base = {
    armazem: o.armazem ?? armazemDoBanco(),
    meta: o.meta ?? (metaDoWorker ??= metaDaGraph()),
    config: (slug: string) => configDaUnidade(slug, e, tokens.get(slug) ?? null),
    pausa: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    rastreio: o.rastreio === undefined ? rastreioDoAmbiente(e) : o.rastreio,
    diasDaTravaDoKommo: diasDaTravaDoKommo(e),
  };
  for (const [caixaTxt, { slug, waba }] of Object.entries(CAIXAS_CAPI)) {
    // DEMONSTRAÇÃO: dado inventado NUNCA vai à Meta (poluiria o dataset). A configuração já recusa caixa oficial numa unidade demo; esta é a segunda trava. O ciclo da vitrine é `chatwoot-capi-demo.ts`.
    if (ehUnidadeDemo(slug)) continue;
    const modo = estadoDoCapi(slug);
    if (modo === 'desligado') continue;
    const c = contextoDaCaixa(ctx, Number(caixaTxt), e);
    if (!c) {
      logger.warn({ slug, caixa: caixaTxt }, `${ID_CAPI}: a caixa ${caixaTxt} não tem conta do Chatwoot válida — pulo, sem chamar o Chatwoot`);
      continue;
    }
    try {
      await (o.ciclo ?? cicloDoCapi)({ ...base, chat: chatDoCapi(c) } as DepsDoCapi, Number(caixaTxt), slug, waba, modo, new Date());
    } catch (err) {
      logger.warn({ err: String(err), slug }, `${ID_CAPI}: ciclo falhou — tento no próximo`);
    }
  }
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerCapi(ctx);
  } finally {
    rodando = false;
  }
}

export function startChatwootCapiWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    logger.info(`${ID_CAPI}: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe`);
    return;
  }
  const ctx = criarContextoChatwoot(conta);
  primeira = setTimeout(() => void varrer(ctx), PRIMEIRA_VARREDURA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_CAPI}: worker iniciado`);
}

export function stopChatwootCapiWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
