/**
 * Vigia dos canais de WhatsApp — a parte que toca no mundo: lê o banco (`execution_traces`, `units`), a Evolution e a Graph API da Meta,
 * guarda o estado em `vigia_alertas` (o MESMO do vigia da rede, chaves `canal:…`, `evolution:…`, `meta:…`) e avisa. As decisões estão em
 * `vigia-canais.ts`.
 *
 * Destino do aviso (decisão do João, 01/12/2026):
 *   - com `VIGIA_CANAIS_GRUPO` + `VIGIA_CANAIS_EVOLUTION_URL` + `VIGIA_CANAIS_EVOLUTION_APIKEY`: no grupo de WhatsApp da equipe, pela
 *     instância `VIGIA_CANAIS_INSTANCIA` (padrão "Suzanne - Relatorios");
 *   - sem essas variáveis, OU se o envio ao grupo falhar, OU se o problema for da própria instância que entrega o aviso: no Telegram
 *     do João (`enviarAvisoDoVigia`, o mesmo caminho do vigia da rede). A coluna `ultimo_aviso_via` guarda qual dos dois saiu.
 *   NADA vai para cliente: só o grupo da equipe e o João. O grupo NASCE DESLIGADO (sem env = só Telegram).
 *
 * Quem roda: só o líder (`worker-lease`), de 10 em 10 min (a Graph API, de 30 em 30). Desligar tudo: `VIGIA_CANAIS_DESLIGADO=1`;
 * ligar só algumas partes: `VIGIA_CANAIS_PARTES=silencio,evolution,sessao,meta` (padrão: as quatro).
 *
 * Datas: `execution_traces.created_at` é `timestamp` SEM fuso, gravado em UTC (Prisma), com o banco em America/Sao_Paulo — por isso as
 * janelas partem de um instante ISO com `Z` e as leituras convertem para UTC sem fuso, como em `vigia-rede-banco.ts`.
 */
import axios from 'axios';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { credenciaisDaUnidade } from './whatsapp-meta.js';
import { criarStoreDoBanco, enviarAvisoDoVigia } from './vigia-rede-banco.js';
import { DEPS_DO_FREIO } from './sessao-web-freio.js';
import { kommoCortado } from './kommo-cortado.js';
import type { EstadoStore } from './vigia-rede.js';
import {
  LIMIARES_CANAIS,
  ORIGINS_VIGIADAS,
  PREFIXO_DE_WEBHOOK,
  lembrarWebhooksLigados,
  problemaDeEvolution,
  problemaDeLeituraDeWebhooks,
  problemasDeWebhooks,
  problemaDeSessaoWeb,
  problemaDeSilencio,
  problemasDaMeta,
  rodarVigiaDeCanais,
  type InstanciaEvolution,
  type LeituraDaMeta,
  type LeituraDeWebhooks,
  type ProblemaDeCanal,
  type SerieDoCanal,
  type TetosVistos,
  type ViaDoAviso,
  type WebhookDoKommo,
  type WebhooksVistos,
} from './vigia-canais.js';

export const VIGIA_CANAIS_TICK_MS = Number(process.env.VIGIA_CANAIS_TICK_MS) || 10 * 60_000;
const PREFIXOS: Record<Parte, string> = { silencio: 'canal:', evolution: 'evolution:', sessao: 'sessaoweb:', meta: 'meta:', webhooks: PREFIXO_DE_WEBHOOK };

export type Parte = 'silencio' | 'evolution' | 'sessao' | 'meta' | 'webhooks';
const PARTES: readonly Parte[] = ['silencio', 'evolution', 'sessao', 'meta', 'webhooks'];

/** Quais partes estão ligadas (padrão: todas). `VIGIA_CANAIS_DESLIGADO=1` desliga tudo. */
export function partesLigadas(env: NodeJS.ProcessEnv = process.env): Set<Parte> {
  if (env.VIGIA_CANAIS_DESLIGADO === '1') return new Set();
  const todas: Parte[] = [...PARTES];
  const lista = String(env.VIGIA_CANAIS_PARTES ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  return new Set(lista.length ? todas.filter((p) => lista.includes(p)) : todas);
}

/** Nomes em VIGIA_CANAIS_PARTES que não existem (para o log dizer qual é, em vez de parecer que o vigia foi desligado). */
export function partesInvalidas(env: NodeJS.ProcessEnv = process.env): string[] {
  const validas: string[] = [...PARTES];
  return String(env.VIGIA_CANAIS_PARTES ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x && !validas.includes(x));
}

/** O aviso de qualidade diário antigo (`qualidade-numero-worker`) cala quando esta parte lê o mesmo número: um problema, um aviso. */
export const vigiaDaMetaLigado = (env: NodeJS.ProcessEnv = process.env): boolean => partesLigadas(env).has('meta');

/** A parte `sessao` avisa a sessão web do Kommo no Telegram: os avisos antigos («Áudio falhou», guardião da voz) calam para o João não receber a mesma causa duas vezes. */
export const vigiaDaSessaoLigado = (env: NodeJS.ProcessEnv = process.env): boolean => partesLigadas(env).has('sessao');

// ---------------------------------------------------------------------------------------------------------------
// Evolution (estado das instâncias e envio ao grupo)
// ---------------------------------------------------------------------------------------------------------------
export interface ConfigEvolution {
  /** https://… sem barra no fim */
  url: string;
  apikey: string;
  /** a instância pela qual o aviso sai no grupo (e que, se cair, avisa pelo Telegram) */
  instancia: string;
  /** JID do grupo (…@g.us); vazio = sem grupo, só Telegram */
  grupo: string | null;
  /** nome esperado do grupo (VIGIA_CANAIS_GRUPO_NOME); sem ele nada vai ao grupo */
  grupoNome: string | null;
  ignorar: Set<string>;
}

export function configEvolution(env: NodeJS.ProcessEnv = process.env): ConfigEvolution | null {
  const url = String(env.VIGIA_CANAIS_EVOLUTION_URL ?? '').trim().replace(/\/+$/, '');
  const apikey = String(env.VIGIA_CANAIS_EVOLUTION_APIKEY ?? '').trim();
  if (!/^https:\/\//i.test(url) || !apikey) return null;
  const grupo = String(env.VIGIA_CANAIS_GRUPO ?? '').trim();
  return {
    url,
    apikey,
    instancia: String(env.VIGIA_CANAIS_INSTANCIA ?? '').trim() || 'Suzanne - Relatorios',
    grupo: /@g\.us$/.test(grupo) ? grupo : null,
    grupoNome: String(env.VIGIA_CANAIS_GRUPO_NOME ?? '').trim() || null,
    ignorar: new Set(
      String(env.VIGIA_CANAIS_EVOLUTION_IGNORAR ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  };
}

const data = (v: unknown): Date | null => {
  const d = typeof v === 'string' ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** Resposta de `GET /instance/fetchInstances` → o que o vigia usa. Nunca guarda token/apikey da instância. */
export function instanciasDaResposta(corpo: unknown): InstanciaEvolution[] {
  if (!Array.isArray(corpo)) return [];
  const saida: InstanciaEvolution[] = [];
  for (const i of corpo as Array<Record<string, unknown>>) {
    const nome = typeof i?.name === 'string' ? i.name : '';
    if (!nome) continue;
    const codigo = i.disconnectionReasonCode === null || i.disconnectionReasonCode === undefined ? NaN : Number(i.disconnectionReasonCode);
    saida.push({
      nome,
      estado: typeof i.connectionStatus === 'string' ? i.connectionStatus : 'desconhecido',
      caiuEm: data(i.disconnectionAt),
      codigo: Number.isFinite(codigo) ? codigo : null,
      atualizadoEm: data(i.updatedAt),
    });
  }
  return saida;
}

export async function lerInstancias(cfg: ConfigEvolution): Promise<InstanciaEvolution[]> {
  const r = await axios.get(`${cfg.url}/instance/fetchInstances`, { headers: { apikey: cfg.apikey }, timeout: 20_000 });
  const todas = instanciasDaResposta(r.data);
  // Uma Evolution de verdade sempre lista alguma instância: lista vazia é leitura que falhou, não "tudo voltou" (não fecha nenhum alerta)
  if (!todas.length) throw new Error('fetchInstances devolveu lista vazia');
  return todas.filter((i) => !cfg.ignorar.has(i.nome));
}

export function enviarAoGrupo(
  texto: string,
  cfg: ConfigEvolution & { grupo: string },
  deps: Parameters<typeof enviarPelaEvolutionComResultado>[1] = {},
): Promise<'ok' | 'recusado' | 'incerto'> {
  return enviarPelaEvolutionComResultado(
    {
      url: `${cfg.url}/message/sendText/${encodeURIComponent(cfg.instancia)}`,
      header: 'apikey',
      valor: cfg.apikey,
      numero: cfg.grupo,
      texto,
    },
    deps,
  );
}

// ---- conferência do NOME do grupo: a Suzanne está em grupos de clínica, e um JID errado não pode vazar o aviso ----
const CACHE_NOME_OK_MS = 6 * 60 * 60_000;
const CACHE_NOME_DIVERGE_MS = 60 * 60_000;
let nomeDoGrupo: { jid: string; confere: boolean; ate: number } | null = null;

export const normalizarNome = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Lê o assunto (nome) do grupo pela Evolution. `null` = não leu. */
export async function lerNomeDoGrupo(cfg: ConfigEvolution & { grupo: string }): Promise<string | null> {
  try {
    const r = await axios.get(`${cfg.url}/group/findGroupInfos/${encodeURIComponent(cfg.instancia)}`, {
      params: { groupJid: cfg.grupo },
      headers: { apikey: cfg.apikey },
      timeout: 15_000,
    });
    const d = r.data as { id?: string; subject?: string } | null;
    return d && d.id === cfg.grupo && typeof d.subject === 'string' ? d.subject : null;
  } catch {
    return null;
  }
}

/**
 * O grupo só recebe se o NOME dele for o esperado (`VIGIA_CANAIS_GRUPO_NOME`). Sem o nome configurado, não leu ou não bate: não manda ao grupo
 * (vai só ao Telegram) e loga. Cache de 6 h quando bate; 1 h quando diverge; quando não leu, tenta de novo no próximo aviso.
 */
export async function grupoConfere(cfg: ConfigEvolution & { grupo: string }, leitor: typeof lerNomeDoGrupo = lerNomeDoGrupo, agora = Date.now()): Promise<boolean> {
  if (!cfg.grupoNome) {
    logger.warn('vigia-canais: VIGIA_CANAIS_GRUPO_NOME não configurado — nada vai ao grupo (só Telegram)');
    return false;
  }
  if (nomeDoGrupo && nomeDoGrupo.jid === cfg.grupo && nomeDoGrupo.ate > agora) return nomeDoGrupo.confere;
  const lido = await leitor(cfg);
  if (lido === null) {
    logger.warn('vigia-canais: não consegui ler o nome do grupo — este aviso vai só pelo Telegram');
    return false;
  }
  const confere = normalizarNome(lido) === normalizarNome(cfg.grupoNome);
  if (!confere) logger.warn({ esperado: cfg.grupoNome, lido }, 'vigia-canais: o nome do grupo NÃO bate com o esperado — nada vai ao grupo (só Telegram)');
  nomeDoGrupo = { jid: cfg.grupo, confere, ate: agora + (confere ? CACHE_NOME_OK_MS : CACHE_NOME_DIVERGE_MS) };
  return confere;
}

/** Só para teste. */
export function esquecerNomeDoGrupo(): void {
  nomeDoGrupo = null;
}

/**
 * Grupo primeiro; Telegram do João se o grupo não estiver configurado, se o envio falhar, ou se o problema é da própria instância que
 * entrega o aviso (ela não avisa que caiu). `null` = nenhum dos dois aceitou (nada é marcado; a próxima rodada tenta de novo).
 */
export async function enviarAvisoDeCanal(
  texto: string,
  opcoes: { daInstanciaDoAviso: boolean },
  deps: {
    cfg?: ConfigEvolution | null;
    grupo?: typeof enviarAoGrupo;
    telegram?: (t: string) => Promise<boolean>;
    nomeConfere?: (cfg: ConfigEvolution & { grupo: string }) => Promise<boolean>;
  } = {},
): Promise<ViaDoAviso | null> {
  const cfg = deps.cfg === undefined ? configEvolution() : deps.cfg;
  const telegram = deps.telegram ?? ((t: string) => enviarAvisoDoVigia(t));
  let grupoIncerto = false;
  if (cfg?.grupo && !opcoes.daInstanciaDoAviso) {
    const confere = await (deps.nomeConfere ?? grupoConfere)({ ...cfg, grupo: cfg.grupo });
    if (confere) {
      const r = await (deps.grupo ?? enviarAoGrupo)(texto, { ...cfg, grupo: cfg.grupo });
      if (r === 'ok') return 'grupo';
      grupoIncerto = r === 'incerto';
      logger.warn({ resultado: r }, 'vigia-canais: o grupo não aceitou o aviso — vai pelo Telegram do João');
    }
  }
  if (await telegram(texto)) return 'telegram';
  // Grupo "incerto" (conectou e não confirmou) pode ter entregue: com o Telegram também fora, marcar como saído pelo grupo — senão o
  // próximo tique reenvia ao grupo a cada 10 min enquanto o Telegram estiver fora.
  return grupoIncerto ? 'grupo' : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Silêncio por unidade × canal
// ---------------------------------------------------------------------------------------------------------------
const nomeCurto = (nome: string) => nome.replace(/^Doutor H[ée]rnia\s+/i, '').trim() || nome;

export async function lerSeries(agora: Date): Promise<SerieDoCanal[]> {
  const iso = agora.toISOString();
  const dias = LIMIARES_CANAIS.historicoDias;
  const origins = [...ORIGINS_VIGIADAS];
  // As duas leituras numa transação só, com teto de 20 s no banco (uma consulta presa não pode segurar a conexão do resto do backend).
  // SEM filtro de `is_active`: Mossoró está inativo no cadastro e tem tráfego real.
  const [horas, pontas] = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = 20000`;
      const h = await tx.$queryRaw<Array<{ unit_id: string; origin: string; hora: Date; n: number }>>`
        WITH t AS (SELECT (${iso}::timestamptz AT TIME ZONE 'UTC') AS agora)
        SELECT e.unit_id, e.input->'message'->'add'->0->>'origin' AS origin,
               date_trunc('hour', e.created_at) AS hora, count(DISTINCT e.lead_id)::int AS n
          FROM execution_traces e CROSS JOIN t
         WHERE e.channel = 'kommo_chat' AND e.unit_id IS NOT NULL
           AND e.input->'message'->'add'->0->>'type' = 'incoming'
           AND e.input->'message'->'add'->0->>'origin' = ANY(${origins}::text[])
           AND e.created_at >= t.agora - (${dias}::int * interval '1 day') AND e.created_at <= t.agora
         GROUP BY 1, 2, 3`;
      // Unidades "-resgate" (campanha de reativação) ficam de fora: o tráfego delas vem em onda e dava aviso falso (Resgate Marabá, 27/11)
      const p = await tx.$queryRaw<Array<{ unit_id: string; origin: string; primeira: Date; ultima: Date; slug: string; nome: string; fuso: string | null }>>`
        WITH t AS (SELECT (${iso}::timestamptz AT TIME ZONE 'UTC') AS agora)
        SELECT e.unit_id, e.input->'message'->'add'->0->>'origin' AS origin,
               min(e.created_at) AS primeira, max(e.created_at) AS ultima, u.slug, u.name AS nome, u.business_hours_timezone AS fuso
          FROM execution_traces e CROSS JOIN t JOIN units u ON u.id = e.unit_id
         WHERE e.channel = 'kommo_chat'
           AND u.slug NOT LIKE '%-resgate'
           AND e.input->'message'->'add'->0->>'type' = 'incoming'
           AND e.input->'message'->'add'->0->>'origin' = ANY(${origins}::text[])
           AND e.created_at >= t.agora - (${dias}::int * interval '1 day') AND e.created_at <= t.agora
         GROUP BY 1, 2, u.slug, u.name, u.business_hours_timezone`;
      return [h, p] as const;
    },
    { timeout: 45_000, maxWait: 10_000 },
  );
  const porGrupo = new Map<string, Map<number, number>>();
  for (const h of horas) {
    const k = `${h.unit_id}|${h.origin}`;
    let m = porGrupo.get(k);
    if (!m) porGrupo.set(k, (m = new Map()));
    // `hora` vem de timestamp sem fuso lido como UTC pelo Prisma: já é o instante UTC certo
    m.set(h.hora.getTime(), h.n);
  }
  return pontas.map((p) => ({
    unidade: p.slug,
    nome: nomeCurto(p.nome),
    origin: p.origin,
    fuso: p.fuso || 'America/Sao_Paulo',
    porHora: porGrupo.get(`${p.unit_id}|${p.origin}`) ?? new Map(),
    primeira: p.primeira,
    ultima: p.ultima,
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// API oficial com credencial nossa — Graph API
// ---------------------------------------------------------------------------------------------------------------
const GRAPH = process.env.META_GRAPH_URL || 'https://graph.facebook.com';
const VERSAO = process.env.META_GRAPH_VERSION || 'v23.0';

export async function lerMeta(): Promise<LeituraDaMeta[]> {
  const unidades = await prisma.unit.findMany({
    where: { isActive: true, metaPhoneNumberId: { not: null }, metaAccessToken: { not: null } },
    select: { slug: true, name: true, metaPhoneNumberId: true, metaAccessToken: true },
  });
  const saida: LeituraDaMeta[] = [];
  for (const u of unidades) {
    const cred = credenciaisDaUnidade(u);
    if (!cred) continue;
    const base = { unidade: u.slug, nome: nomeCurto(u.name) };
    try {
      const r = await axios.get(`${GRAPH}/${VERSAO}/${encodeURIComponent(cred.phoneNumberId)}`, {
        params: { fields: 'display_phone_number,status,quality_rating,messaging_limit_tier' },
        headers: { Authorization: `Bearer ${cred.token}` },
        timeout: 15_000,
        validateStatus: () => true,
      });
      const d = (r.data ?? {}) as { status?: string; quality_rating?: string; messaging_limit_tier?: string; error?: { code?: number } };
      saida.push({
        ...base,
        ok: r.status >= 200 && r.status < 300 && !d.error,
        http: r.status,
        codigoDoErro: typeof d.error?.code === 'number' ? d.error.code : null,
        status: d.status ?? null,
        qualidade: d.quality_rating ?? null,
        teto: d.messaging_limit_tier ?? null,
      });
    } catch (err) {
      // rede/timeout: a leitura não diz nada sobre o número. Nunca loga o erro inteiro (pode carregar o cabeçalho da chamada).
      logger.warn({ unit: u.slug, erro: (err as { code?: string })?.code ?? 'falha' }, 'vigia-canais: Graph API sem resposta');
      saida.push({ ...base, ok: false, http: 0, codigoDoErro: null, status: null, qualidade: null, teto: null });
    }
  }
  return saida;
}

// ---------------------------------------------------------------------------------------------------------------
// Webhooks do Kommo (`GET /api/v4/webhooks` de cada conta)
// ---------------------------------------------------------------------------------------------------------------
/** `VIGIA_WEBHOOKS_IGNORAR=doutor-hernia-petropolis:dashboard,marabadoutorhernia`: conta/unidade (ou `conta:família`) que de propósito não tem webhook ligado. */
export function webhooksIgnorados(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    String(env.VIGIA_WEBHOOKS_IGNORAR ?? '')
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Resposta de `GET /api/v4/webhooks` → o que o vigia usa. Nunca guarda segredo (o Kommo não devolve token aqui; só destino e eventos). */
export function webhooksDaResposta(corpo: unknown): WebhookDoKommo[] {
  const lista = (corpo as { _embedded?: { webhooks?: unknown } } | null)?._embedded?.webhooks;
  if (!Array.isArray(lista)) return [];
  const saida: WebhookDoKommo[] = [];
  for (const w of lista as Array<Record<string, unknown>>) {
    const destino = typeof w?.destination === 'string' ? w.destination : '';
    const id = Number(w?.id);
    if (!destino || !Number.isFinite(id)) continue;
    const ts = Number(w.updated_at);
    saida.push({
      id,
      destino,
      desligado: w.disabled === true,
      eventos: Array.isArray(w.settings) ? w.settings.filter((x): x is string => typeof x === 'string') : [],
      atualizadoEm: Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null,
    });
  }
  return saida;
}

/** Ordena as unidades que dividem a MESMA conta do Kommo (Imperatriz tem 4; cada «-resgate» repete a conta da clínica): a primeira dá o nome e o 1º token. */
export function unidadesDaConta<T extends { slug: string }>(unidades: readonly T[]): T[] {
  const ordem = (u: T) => (u.slug.startsWith('doutor-hernia-') ? 0 : /-(resgate|financeiro|tratamento)$/.test(u.slug) ? 2 : 1);
  return [...unidades].sort((a, b) => ordem(a) - ordem(b) || a.slug.localeCompare(b.slug));
}

const SIMULTANEAS = 4;

async function lerUmaConta(conta: string, doGrupo: Array<{ slug: string; name: string; kommoAccessToken: string | null }>): Promise<LeituraDeWebhooks | null> {
  const ordenadas = unidadesDaConta(doGrupo);
  let ultimoErro = 'falha';
  // Uma unidade com token vencido não pode cegar a conta inteira: tenta o token das outras unidades da mesma conta.
  for (const u of ordenadas) {
    if (!u.kommoAccessToken) continue;
    try {
      const webhooks: WebhookDoKommo[] = [];
      for (let pagina = 1; pagina <= 4; pagina++) {
        const r = await axios.get(`https://${conta}.kommo.com/api/v4/webhooks`, {
          params: { limit: 250, page: pagina },
          headers: { Authorization: `Bearer ${u.kommoAccessToken}` },
          timeout: 15_000,
          validateStatus: () => true,
        });
        if (r.status === 204) break; // conta sem webhook nenhum: lista vazia de verdade
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        const novos = webhooksDaResposta(r.data).filter((w) => !webhooks.some((x) => x.id === w.id));
        webhooks.push(...novos);
        // sem link para a próxima, ou página que não trouxe nada novo (o Kommo ignorou `page`): para
        if (!novos.length || !(r.data as { _links?: { next?: unknown } } | null)?._links?.next) break;
      }
      return { conta, slugs: ordenadas.map((x) => x.slug), nome: nomeCurto(ordenadas[0].name), webhooks };
    } catch (err) {
      // Nunca loga o erro inteiro: o axios carrega o cabeçalho da chamada (o token).
      ultimoErro = (err as { code?: string })?.code ?? String((err as { message?: string })?.message ?? 'falha').slice(0, 60);
    }
  }
  logger.warn({ conta, erro: ultimoErro }, 'vigia-canais: leitura dos webhooks do Kommo falhou');
  return null;
}

/** `falhas` = contas cuja leitura falhou (token recusado, rede): não dizem nada sobre os webhooks e não entram em `lidas`. */
/** Quem tem webhook a vigiar: com token de verdade (nem nulo nem vazio) e que não saiu da Kommo. */
export function unidadesDosWebhooks<T extends { slug: string; kommoAccessToken: string | null }>(todas: T[], cortadas?: string): T[] {
  return todas.filter((u) => !!u.kommoAccessToken?.trim() && !kommoCortado(u.slug, cortadas ?? process.env.CHATWOOT_KOMMO_CORTADO_SLUGS));
}

export async function lerWebhooksDoKommo(): Promise<{ lidas: LeituraDeWebhooks[]; falhas: Array<{ conta: string; nome: string; slugs: string[] }> }> {
  const todasAsUnidades = await prisma.unit.findMany({
    where: { isActive: true, kommoSubdomain: { not: null }, kommoAccessToken: { not: null } },
    select: { slug: true, name: true, kommoSubdomain: true, kommoAccessToken: true },
  });
  // Fora da Kommo (Timbó, `CHATWOOT_KOMMO_CORTADO_SLUGS`: o número foi para a Kapso e o token que ficou é só do importador) não há webhook a vigiar; token vazio
  // ('') é «sem token», como o nulo: sem este filtro a conta apareceria como «não consigo ler» para sempre.
  const unidades = unidadesDosWebhooks(todasAsUnidades);
  const porConta = new Map<string, typeof unidades>();
  for (const u of unidades) {
    const conta = String(u.kommoSubdomain ?? '').trim().toLowerCase();
    if (conta) porConta.set(conta, [...(porConta.get(conta) ?? []), u]);
  }
  const contas = [...porConta].sort(([a], [b]) => a.localeCompare(b));
  const lidas: LeituraDeWebhooks[] = [];
  const falhas: Array<{ conta: string; nome: string; slugs: string[] }> = [];
  // Poucas por vez: contas diferentes não dividem o teto do Kommo, e uma conta lenta não segura a varredura inteira (timeout de 15 s por chamada).
  for (let i = 0; i < contas.length; i += SIMULTANEAS) {
    const lote = contas.slice(i, i + SIMULTANEAS);
    const lidos = await Promise.all(lote.map(([conta, doGrupo]) => lerUmaConta(conta, doGrupo)));
    lidos.forEach((l, k) => {
      if (l) lidas.push(l);
      else {
        const ordenadas = unidadesDaConta(lote[k][1]);
        falhas.push({ conta: lote[k][0], nome: nomeCurto(ordenadas[0].name), slugs: ordenadas.map((x) => x.slug) });
      }
    });
  }
  return { lidas, falhas };
}

const webhooksVistos: WebhooksVistos = new Map();
/** conta → leituras seguidas que falharam (some quando uma dá certo) */
const falhasDeLeitura = new Map<string, number>();
/** conta → alvos que não apareceram na última leitura (a 2ª leitura seguida sem eles confirma o «sumiu») */
const webhooksSuspeitos = new Map<string, Set<string>>();

// ---------------------------------------------------------------------------------------------------------------
// Estado e varredura
// ---------------------------------------------------------------------------------------------------------------
export function criarStoreDosCanais(): EstadoStore & { avisouVia: (chave: string, via: ViaDoAviso) => Promise<void> } {
  return {
    ...criarStoreDoBanco(),
    async avisouVia(chave, via) {
      await prisma.vigiaAlerta.updateMany({ where: { chave }, data: { ultimoAvisoVia: via } });
    },
  };
}

const tetos: TetosVistos = new Map();
/** instância da Evolution → 1ª leitura em que o vigia a viu fora do "open" (some quando ela volta) */
const foraDesde = new Map<string, Date>();
/** instância → última leitura do vigia em que ela estava "open" (só vale o `disconnectionAt` da Evolution se for DEPOIS disto) */
const viuOpenEm = new Map<string, Date>();
let ultimaLeituraMeta = 0;
let rodando = false;

export async function varrerOsCanais(agora: Date = new Date()): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const partes = partesLigadas();
    if (!partes.size) return;
    const cfg = configEvolution();
    const problemas: ProblemaDeCanal[] = [];
    const ausentes: string[] = [];
    const prefixos: string[] = []; // só as partes que leram com sucesso: leitura que falhou não mexe no estado

    if (partes.has('silencio')) {
      try {
        for (const s of await lerSeries(agora)) {
          const p = problemaDeSilencio(s, agora);
          if (p) problemas.push(p);
        }
        prefixos.push(PREFIXOS.silencio);
      } catch (err) {
        logger.warn({ err: String(err) }, 'vigia-canais: leitura do silêncio falhou');
      }
    }

    if (partes.has('evolution')) {
      if (!cfg) {
        logger.debug('vigia-canais: Evolution sem VIGIA_CANAIS_EVOLUTION_URL/APIKEY — estado das instâncias não é vigiado');
      } else {
        try {
          const lidas = await lerInstancias(cfg);
          const nomes = new Set(lidas.map((i) => i.nome));
          for (const n of [...foraDesde.keys()]) if (!nomes.has(n)) foraDesde.delete(n);
          for (const i of lidas) {
            if (i.estado === 'open') {
              foraDesde.delete(i.nome);
              viuOpenEm.set(i.nome, agora);
            } else if (!foraDesde.has(i.nome)) foraDesde.set(i.nome, agora);
            problemas.push(problemaDeEvolution(i, agora, cfg.instancia, foraDesde.get(i.nome) ?? null, viuOpenEm.get(i.nome) ?? null));
          }
          prefixos.push(PREFIXOS.evolution);
          ausentes.push(PREFIXOS.evolution);
        } catch (err) {
          logger.warn({ err: String((err as { message?: string })?.message ?? err) }, 'vigia-canais: leitura da Evolution falhou');
        }
      }
    }

    if (partes.has('sessao')) {
      try {
        // Só entra conta que o guardião ainda re-testa (ativa, com token do Kommo) E que JÁ TEVE token de chat: conta que nunca teve (Salto, Olímpia,
        // Caxias, Tatuí, Petrópolis, hm-tecnologia: sem token desde 01/08, voz desligada) é «sem sessão», não «morta», e o lembrete nunca pararia.
        const todas = (await DEPS_DO_FREIO.listarMortas()).filter((m): m is typeof m & { mortaDesde: Date } => m.mortaDesde !== null);
        const ids = todas.map((m) => m.unitId);
        const [ativas, comToken] = await Promise.all([
          prisma.unit.findMany({ where: { id: { in: ids }, isActive: true, kommoAccessToken: { not: null } }, select: { id: true } }),
          prisma.kommoChatSession.findMany({ where: { unitId: { in: ids } }, select: { unitId: true } }),
        ]);
        const ativasIds = new Set(ativas.map((u) => u.id));
        const comTokenIds = new Set(comToken.map((u) => u.unitId));
        const mortas = todas.filter((m) => ativasIds.has(m.unitId) && comTokenIds.has(m.unitId)).map((m) => ({ slug: m.slug, mortaDesde: m.mortaDesde, erro: m.ultimoErro }));
        const voltas = await prisma.kommoSessaoWebConta.aggregate({ _max: { voltouEm: true } });
        // contas que saíram do escopo (desativada, sem token histórico) não seguram o aviso aberto: sem isso ele não fecharia se a única morta fosse desativada
        const escopoEsvaziado = todas.length > mortas.length;
        problemas.push(problemaDeSessaoWeb(mortas, voltas._max.voltouEm, agora, escopoEsvaziado));
        prefixos.push(PREFIXOS.sessao);
      } catch (err) {
        logger.warn({ err: String(err) }, 'vigia-canais: leitura da sessão web do Kommo falhou');
      }
    }

    if (partes.has('webhooks')) {
      try {
        const { lidas, falhas } = await lerWebhooksDoKommo();
        const ignorar = webhooksIgnorados();
        const abertos = (await criarStoreDosCanais().listar()).filter((e) => e.resolvidoEm === null && e.chave.startsWith(PREFIXO_DE_WEBHOOK));
        for (const l of lidas) {
          falhasDeLeitura.delete(l.conta);
          const proprios = `${PREFIXO_DE_WEBHOOK}${l.conta}:`;
          const alvosAbertos = new Map(abertos.filter((e) => e.chave.startsWith(proprios) && !e.chave.endsWith(':(leitura)')).map((e) => [e.chave.slice(proprios.length), e.abertoEm] as const));
          problemas.push(...problemasDeWebhooks(l, agora, webhooksVistos, alvosAbertos, ignorar, webhooksSuspeitos));
          problemas.push(problemaDeLeituraDeWebhooks(l.conta, l.nome, 0, agora));
          lembrarWebhooksLigados(l, webhooksVistos);
        }
        for (const f of falhas) {
          const n = (falhasDeLeitura.get(f.conta) ?? 0) + 1;
          falhasDeLeitura.set(f.conta, n);
          // conta ignorada (suspensa, cancelada) não avisa que está sem leitura
          if ([f.conta, ...f.slugs].some((k) => ignorar.has(k.toLowerCase()))) continue;
          problemas.push(problemaDeLeituraDeWebhooks(f.conta, f.nome, n, agora));
        }
        prefixos.push(PREFIXOS.webhooks);
        // Alerta de conta que saiu do escopo (unidade desativada) ou de webhook ignorado fecha em silêncio. Só nas contas que ESTA rodada leu: conta que
        // falhou também some da lista e não pode ter o alerta aberto fechado por isso.
        const falharam = new Set(falhas.map((f) => f.conta));
        const contasComAlerta = new Set(abertos.map((e) => e.chave.slice(PREFIXO_DE_WEBHOOK.length).split(':')[0]));
        for (const conta of contasComAlerta) if (!falharam.has(conta)) ausentes.push(`${PREFIXO_DE_WEBHOOK}${conta}:`);
      } catch (err) {
        logger.warn({ err: String(err) }, 'vigia-canais: leitura dos webhooks do Kommo falhou');
      }
    }

    if (partes.has('meta') && agora.getTime() - ultimaLeituraMeta >= LIMIARES_CANAIS.metaLeituraMs - 30_000) {
      try {
        for (const l of await lerMeta()) problemas.push(...problemasDaMeta(l, agora, tetos));
        prefixos.push(PREFIXOS.meta);
        ultimaLeituraMeta = agora.getTime();
      } catch (err) {
        logger.warn({ err: String(err) }, 'vigia-canais: leitura da Meta falhou');
      }
    }
    if (!prefixos.length) return;

    const avisos = await rodarVigiaDeCanais({
      problemas,
      prefixos,
      fecharAusentes: ausentes,
      store: criarStoreDosCanais(),
      enviar: (texto, op) => enviarAvisoDeCanal(texto, op, { cfg }),
      agora,
    });
    for (const a of avisos) (a.erro ? logger.warn : logger.info).call(logger, { chave: a.chave, acao: a.acao, via: a.via, erro: a.erro }, 'vigia-canais: aviso');
  } catch (err) {
    logger.warn({ err: String(err) }, 'vigia-canais: varredura falhou');
  } finally {
    rodando = false;
  }
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;

export function startVigiaCanaisWorker(): void {
  const partes = partesLigadas();
  const invalidas = partesInvalidas();
  if (invalidas.length) logger.warn({ invalidas, validas: PARTES }, 'vigia-canais: VIGIA_CANAIS_PARTES tem nome que não existe — ignorado');
  if (!partes.size) {
    if (process.env.VIGIA_CANAIS_DESLIGADO === '1') logger.info('vigia-canais: DESLIGADO por VIGIA_CANAIS_DESLIGADO=1');
    else logger.warn({ invalidas }, 'vigia-canais: NENHUMA parte ligada — VIGIA_CANAIS_PARTES só tem nomes que não existem (use silencio, evolution, sessao, meta, webhooks)');
    return;
  }
  if (timer) return;
  // Primeira passada em 60 s (depois do vigia da rede, que espera 30): o deploy acabou de subir.
  primeira = setTimeout(() => void varrerOsCanais(), 60_000);
  primeira.unref?.();
  timer = setInterval(() => void varrerOsCanais(), VIGIA_CANAIS_TICK_MS);
  timer.unref?.();
  logger.info({ tickMs: VIGIA_CANAIS_TICK_MS, partes: [...partes], grupo: Boolean(configEvolution()?.grupo && configEvolution()?.grupoNome) }, 'vigia-canais: ligado (aviso no Telegram do João; grupo só com VIGIA_CANAIS_GRUPO)');
}

export function stopVigiaCanaisWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
