/**
 * O PORTÃO DAS ENTRADAS DE FORA: webhook do Kommo, Salesbot, widget (`widget_request`) e Meta.
 *
 * Por que existe (auditoria da IA de 08/12/2026, V01/V02): a unidade era resolvida SÓ pelo slug da URL e nada provava que
 * a chamada veio do Kommo/da Meta. Quem soubesse o slug acionava o agente (com ferramentas de escrita) sobre qualquer lead;
 * o widget seguia adiante com JWT ausente ou inválido; a Meta só conferia a assinatura se a unidade tivesse app secret.
 *
 * O QUE O KOMMO PERMITE (developers.kommo.com, medido em 08/12/2026): o webhook comum NÃO assina o corpo e NÃO aceita
 * cabeçalho próprio — só a URL é configurável. Logo a prova do webhook/Salesbot é um SEGREDO NA URL (`?k=`), por unidade,
 * comparado em tempo constante e nunca logado (o log HTTP já mascara `?k=` — `log-sem-segredo.ts`), somado à conferência de
 * que a conta do corpo (`account[subdomain]`) é a conta Kommo da unidade. O `widget_request` do Salesbot traz um JWT assinado
 * com a chave secreta da integração, com `subdomain`, `account_id`, `entity_id`: aí a prova é a assinatura + a conta + o lead.
 *
 * O SEGREDO NÃO É GUARDADO: é derivado (HMAC-SHA256) de `WEBHOOK_SEGREDO_MESTRE` + slug. Não há coluna nova, não há cifra nova,
 * e o segredo de uma unidade não revela o de outra nem o mestre. Girar = trocar o mestre (o anterior segue aceito em
 * `WEBHOOK_SEGREDO_MESTRE_ANTERIOR` enquanto as URLs são recadastradas no Kommo).
 *
 * AS CHAVES (catálogo `automacoes.ts`, por unidade, nascem DESLIGADAS): `webhook-exige-segredo` (Kommo, Salesbot e widget) e `webhook-meta-exige-assinatura` (Meta, à parte):
 *  - desligado = como sempre foi. Só anota no log (sem dado de paciente, no máximo uma linha por minuto por motivo) que a
 *    chamada chegou sem prova válida — é o que mede quanto do tráfego de hoje quebraria;
 *  - seco = anota «recusaria» com o motivo (uma linha por chamada) e deixa passar;
 *  - ligado = 401 (sem prova) ou 429 (passou do limite) e o agente NÃO roda.
 * O limite de taxa só conta/recusa em seco/ligado: com a chave desligada nada muda para ninguém.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { logger } from './logger.js';
import { algumaUnidadeForaDeDesligado, estadoDoAmbiente, estadoGravado, garantirLeituraDoBanco, type Estado } from './automacoes-estado.js';
import { prisma } from './prisma.js';
import { validateSignature } from '../services/meta.service.js';
import { criarLimitador, ipDoCliente, type Limitador } from './limite-taxa.js';

export const ID_DA_CHAVE = 'webhook-exige-segredo';
export const VARIAVEL_DA_CHAVE = 'WEBHOOK_EXIGE_SEGREDO_SLUGS';
/** A Meta tem chave PRÓPRIA: nem toda unidade tem app secret, então ligar o Kommo de uma unidade não pode cortar a Meta dela (e vice-versa). */
export const ID_DA_CHAVE_META = 'webhook-meta-exige-assinatura';
export const VARIAVEL_DA_CHAVE_META = 'WEBHOOK_META_EXIGE_ASSINATURA_SLUGS';

/** `instagram` e `facebook` são rotas da Meta: dividem a chave da Meta (mesmo estado por unidade), mas têm balde de limite e linha de log próprios, para o log dizer POR ROTA o que a chave ligada recusaria. */
export type Canal = 'kommo' | 'salesbot' | 'widget' | 'meta' | 'instagram' | 'facebook';

const ehCanalDaMeta = (canal: Canal): boolean => canal === 'meta' || canal === 'instagram' || canal === 'facebook';

export type Motivo =
  | 'servidor_sem_segredo_mestre'
  | 'sem_segredo'
  | 'segredo_invalido'
  | 'unidade_sem_conta_kommo'
  | 'conta_ausente'
  | 'conta_diferente'
  | 'entrada_manual_sem_credencial'
  | 'widget_unidade_sem_segredo'
  | 'widget_sem_token'
  | 'widget_token_invalido'
  | 'widget_conta_ausente'
  | 'widget_conta_diferente'
  | 'widget_lead_diferente'
  | 'meta_sem_app_secret'
  | 'meta_sem_corpo_cru'
  | 'meta_assinatura_invalida'
  | 'widget_token_sem_validade'
  | 'erro_ao_avaliar';

/** Quantas chamadas COM PROVA por minuto uma unidade aguenta por canal (o tráfego real é de poucas chamadas por minuto). Chamada sem prova nunca gasta este balde (senão quem não tem prova esvaziaria o balde do Kommo verdadeiro). */
export const LIMITE_POR_UNIDADE_POR_MIN = 600;
/** Quantas chamadas SEM PROVA por minuto um IP pode fazer. Chamada com prova válida não conta aqui: o IP do Kommo é o mesmo para todas as contas. */
export const LIMITE_SEM_PROVA_POR_IP_POR_MIN = 60;
const JANELA_MS = 60_000;

const MESTRE_MINIMO = 32;
/** JWT do widget sem `exp`: só vale se foi emitido há menos disto. */
const IDADE_MAXIMA_DO_JWT_S = 600;

type Ambiente = Readonly<Record<string, string | undefined>>;

// ───────────────────────── segredo ─────────────────────────

/** O segredo da unidade para a URL (`?k=`): 43 caracteres base64url (256 bits). `null` = o servidor não tem mestre (ou ele é curto demais). */
export function segredoDoWebhook(slug: string, mestre: string | undefined): string | null {
  const m = (mestre ?? '').trim();
  if (m.length < MESTRE_MINIMO || !slug) return null;
  return createHmac('sha256', m).update(`webhook-entrada-v1:${slug}`).digest('base64url');
}

/** Comparação em tempo constante que não vaza nem o tamanho (compara os dois SHA-256). */
export function iguaisEmTempoConstante(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** O segredo que veio na URL: só vale um `?k=` simples (lista/objeto vira «não veio»). */
function segredoDaRequisicao(req: Pick<Request, 'query'>): string | null {
  const k = (req.query as Record<string, unknown> | undefined)?.k;
  return typeof k === 'string' && k.length > 0 && k.length <= 200 ? k : null;
}

function credencialInternaConfere(req: Pick<Request, 'header'>, env: Ambiente): boolean {
  const esperada = (env.INTERNAL_API_KEY ?? '').trim();
  if (esperada.length < 16) return false;
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '').trim();
  const dada = req.header('x-internal-key') ?? bearer;
  return typeof dada === 'string' && dada.length > 0 && iguaisEmTempoConstante(dada, esperada);
}

// ───────────────────────── a prova de cada canal ─────────────────────────

/** `institutotraumakommon`, `https://x.kommo.com`, `x.kommo.com` → `x`. Minúsculo, sem espaço. */
export function normalizarSubdominio(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split('.')[0];
  return s || null;
}

/** `account.subdomain` do corpo do Kommo (form-urlencoded já aninhado pelo parser; aceita também a chave chapada `account[subdomain]`). */
function subdominioDoCorpo(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const conta = b.account;
  if (conta && typeof conta === 'object') return normalizarSubdominio((conta as Record<string, unknown>).subdomain);
  return normalizarSubdominio(b['account[subdomain]']);
}

/** O corpo traz `leadId` + `text` avulsos? É a «entrada manual de teste»: o Kommo nunca manda isso. */
export function ehEntradaManual(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  // o MESMO predicado do controlador (`!!parsed.leadId && !!parsed.text`, com `z.coerce.number()` = `Number(...)`): leadId negativo também conta
  return !!Number(b.leadId) && typeof b.text === 'string' && b.text.length > 0;
}

interface UnidadeParaProva {
  slug: string;
  kommoSubdomain?: string | null;
  kommoWidgetSecret?: string | null;
  metaAppSecret?: string | null;
}

/**
 * Webhook do Kommo e Salesbot. Em ordem: (só no webhook do Kommo) a entrada manual, que em produção exige a chave de serviço; segredo da URL; conta do corpo. `contaObrigatoria`: o webhook do Kommo sempre traz `account`; o corpo do Salesbot não é documentado,
 * então ali a conta só é conferida quando vem.
 */
function avaliarKommo(
  req: Pick<Request, 'query' | 'body' | 'header'>,
  unit: UnidadeParaProva,
  canal: 'kommo' | 'salesbot',
  env: Ambiente = process.env,
): Motivo | null {
  // Entrada manual (leadId + text avulsos): o Kommo nunca manda isso. Só a chave de serviço (credencial do servidor, mais forte que o segredo da URL) abre; ela dispensa segredo e conta.
  if (canal === 'kommo' && ehEntradaManual(req.body)) return credencialInternaConfere(req, env) ? null : 'entrada_manual_sem_credencial';

  const esperado = segredoDoWebhook(unit.slug, env.WEBHOOK_SEGREDO_MESTRE);
  const esperadoAnterior = segredoDoWebhook(unit.slug, env.WEBHOOK_SEGREDO_MESTRE_ANTERIOR);
  if (!esperado) return 'servidor_sem_segredo_mestre';
  const dado = segredoDaRequisicao(req);
  if (!dado) return 'sem_segredo';
  const confere = iguaisEmTempoConstante(dado, esperado) || (esperadoAnterior !== null && iguaisEmTempoConstante(dado, esperadoAnterior));
  if (!confere) return 'segredo_invalido';

  const daUnidade = normalizarSubdominio(unit.kommoSubdomain);
  if (!daUnidade) return 'unidade_sem_conta_kommo';
  const doCorpo = subdominioDoCorpo(req.body);
  if (!doCorpo) return canal === 'kommo' ? 'conta_ausente' : null;
  if (doCorpo !== daUnidade) return 'conta_diferente';
  return null;
}

export type StatusDoJwt = 'no_secret' | 'no_token' | 'invalid' | 'valid';

/**
 * `widget_request`: o JWT é a prova. `status` é o que `verifyWidgetToken` já calculou (assinatura HS256 com a chave da integração, `exp` incluído).
 * Com assinatura válida, ainda conferimos a conta (`subdomain`) e o lead (`entity_id`) — um JWT de OUTRA conta Kommo da rede não vale aqui.
 */
function avaliarWidget(unit: UnidadeParaProva, status: StatusDoJwt, token: string | undefined, data: Record<string, unknown> | undefined): Motivo | null {
  if (status === 'no_secret') return 'widget_unidade_sem_segredo';
  if (status === 'no_token') return 'widget_sem_token';
  if (status === 'invalid') return 'widget_token_invalido';
  const claims = token ? (jwt.decode(token) as Record<string, unknown> | null) : null;
  if (!claims || typeof claims !== 'object') return 'widget_token_invalido';
  const daUnidade = normalizarSubdominio(unit.kommoSubdomain);
  const doToken = normalizarSubdominio(claims.subdomain);
  if (!doToken) return 'widget_conta_ausente';
  if (!daUnidade || doToken !== daUnidade) return 'widget_conta_diferente';
  // JWT sem `exp` nunca vence: então exigimos `iat` recente (a documentação do Kommo para tokens de uso único lista `iat` e `exp`; o seco mostra se o do widget traz)
  if (typeof claims.exp !== 'number') {
    const agoraS = Math.floor(Date.now() / 1000);
    if (typeof claims.iat !== 'number' || claims.iat > agoraS + 60 || agoraS - claims.iat > IDADE_MAXIMA_DO_JWT_S) return 'widget_token_sem_validade';
  }
  const tipo = typeof claims.entity_type === 'string' ? claims.entity_type.toLowerCase() : 'lead';
  const lead = Number(data?.lead);
  if (tipo.startsWith('lead') && claims.entity_id !== undefined && lead > 0 && Number(claims.entity_id) !== lead) return 'widget_lead_diferente';
  return null;
}

/**
 * Meta (`/meta`, `/instagram`, `/facebook`): a prova é a assinatura `X-Hub-Signature-256` sobre o corpo cru, com o app secret da unidade (na Meta/WhatsApp o `metaAppSecret`; no Instagram/Facebook
 * o da própria rota, que cai no `metaAppSecret`). Sem app secret, sem corpo cru ou com assinatura que não confere, NÃO há prova. A assinatura é conferida AQUI, dentro do portão: se ficasse só no
 * controlador, uma chamada com assinatura lixo contaria como «com prova» e gastaria o balde da unidade (a Meta de verdade tomaria 429).
 */
function avaliarAssinaturaDaMeta(appSecret: string | null | undefined, rawBody: Buffer | undefined, assinatura?: string): Motivo | null {
  const segredo = appSecret?.trim(); // em branco = sem secret (como no controlador e no Instagram/Facebook)
  if (!segredo) return 'meta_sem_app_secret';
  if (!rawBody) return 'meta_sem_corpo_cru';
  if (!validateSignature(rawBody, assinatura, segredo)) return 'meta_assinatura_invalida';
  return null;
}

function avaliarMeta(unit: UnidadeParaProva, rawBody: Buffer | undefined, assinatura?: string): Motivo | null {
  return avaliarAssinaturaDaMeta(unit.metaAppSecret, rawBody, assinatura);
}

/**
 * As três funções acima são chamadas ANTES do portão, e com a chave desligada nada pode mudar para o paciente: se uma delas lançasse, derrubaria a entrada.
 * Por isso saem daqui protegidas — o defeito vira o motivo `erro_ao_avaliar` (anotado; recusado só quando a chave está ligada).
 */
function protegida<A extends unknown[]>(fn: (...a: A) => Motivo | null): (...a: A) => Motivo | null {
  return (...a: A) => {
    try {
      return fn(...a);
    } catch (err) {
      logger.error({ err: String(err) }, 'webhook-entrada: defeito ao avaliar a prova');
      return 'erro_ao_avaliar';
    }
  };
}
export const motivoDoKommo = protegida(avaliarKommo);
export const motivoDoWidget = protegida(avaliarWidget);
export const motivoDaMeta = protegida(avaliarMeta);
/** Instagram e Facebook: o app secret já resolvido pela rota (`platformConfig(unit, plataforma).appSecret`). */
export const motivoDaAssinaturaDaMeta = protegida(avaliarAssinaturaDaMeta);

// ───────────────────────── o portão ─────────────────────────

export interface Dependencias {
  estado(slug: string, canal: Canal): Estado;
  unidade: Limitador;
  semProvaPorIp: Limitador;
  agora(): number;
}

/**
 * O estado da chave do canal nesta unidade (a Meta tem a sua; Kommo, Salesbot e widget dividem a primeira). Nunca lança.
 * Um «ligado» já conhecido NÃO vira «desligado» por falha de leitura: o mapa carregado do banco continua valendo quando uma releitura falha (`recarregarAutomacoes`), e o portão espera a
 * primeira leitura antes de perguntar (`garantirLeituraDoBanco`). Com o banco de automações mudo desde o boot vale o `.env`, por isso o procedimento de virada manda ESPELHAR no
 * `.env` toda unidade ligada pela tela. (Falhar fechado para a rede inteira nesse instante recusaria também quem nunca ligou a chave — `estadoDoPortaoDeSeguranca` serve a portões
 * de unidades «protegidas» conhecidas, aqui não há essa lista.) Erro inesperado: vale «ligado» se o `.env` do canal tem alguma lista (alguém opera o portão), senão «desligado».
 */
export function estadoDoCanal(slug: string, canal: Canal, env: Ambiente = process.env): Estado {
  const id = ehCanalDaMeta(canal) ? ID_DA_CHAVE_META : ID_DA_CHAVE;
  const raw = env[ehCanalDaMeta(canal) ? VARIAVEL_DA_CHAVE_META : VARIAVEL_DA_CHAVE];
  try {
    return estadoGravado(slug, id) ?? estadoDoAmbiente(slug, raw, id);
  } catch (err) {
    logger.error({ err: String(err), unit: slug, canal }, 'webhook-entrada: não consegui ler o estado da chave');
    return (raw ?? '').trim() ? 'ligado' : 'desligado';
  }
}

/**
 * Alguma unidade da rede tem a chave do canal fora de «desligado» (pela tela ou pela lista do `.env`)? Se NENHUMA tem, as irmãs não importam e o caminho desligado não ganha
 * a consulta de unidades por conta. Síncrono, sobre o mapa já carregado.
 */
export function chaveEmUsoNaRede(canal: Canal, env: Ambiente = process.env): boolean {
  const id = ehCanalDaMeta(canal) ? ID_DA_CHAVE_META : ID_DA_CHAVE;
  const raw = env[ehCanalDaMeta(canal) ? VARIAVEL_DA_CHAVE_META : VARIAVEL_DA_CHAVE];
  return !!(raw ?? '').replace(/^['"]|['"]$/g, '').trim() || algumaUnidadeForaDeDesligado(id);
}

const FORCA: Record<Estado, number> = { desligado: 0, seco: 1, ligado: 2 };

/** O MAIS rígido entre o estado da unidade e o das outras unidades da mesma conta Kommo. */
function estadoEfetivo(deps: Dependencias, slug: string, canal: Canal, irmas: readonly string[]): Estado {
  let e = deps.estado(slug, canal);
  for (const s of irmas) {
    const o = deps.estado(s, canal);
    if (FORCA[o] > FORCA[e]) e = o;
  }
  return e;
}

/**
 * As OUTRAS unidades ativas da mesma conta Kommo. O webhook do Kommo troca a unidade pela etapa do cartão DEPOIS do portão (`resolveOwnerUnitByStage`), então o agente que roda pode
 * ser o de uma irmã: se o portão olhasse só a unidade da URL, quem entrasse pela irmã DESLIGADA acionaria o agente da LIGADA. Por isso a exigência vale se QUALQUER unidade da conta estiver ligada.
 * (Não reavaliamos com o segredo do dono: o segredo legítimo é o do slug cadastrado no Kommo, e o dono pela etapa pode ser outro.) Cache de 60 s; falha do banco = o último valor conhecido.
 */
const contasEmCache = new Map<string, { slugs: string[]; ate: number }>();
export async function slugsDaMesmaConta(unit: { slug: string; kommoSubdomain?: string | null }, agora: () => number = Date.now): Promise<string[]> {
  const sub = (unit.kommoSubdomain ?? '').trim();
  if (!sub) return [];
  const chave = `${sub}|${unit.slug}`;
  const c = contasEmCache.get(chave);
  if (c && c.ate > agora()) return c.slugs;
  try {
    const linhas = await prisma.unit.findMany({ where: { kommoSubdomain: sub, isActive: true }, select: { slug: true } });
    const slugs = linhas.map((l) => l.slug).filter((x) => x !== unit.slug);
    if (contasEmCache.size > 500) contasEmCache.clear();
    contasEmCache.set(chave, { slugs, ate: agora() + 60_000 });
    return slugs;
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, 'webhook-entrada: não consegui listar as unidades da conta — uso o último valor conhecido');
    return c?.slugs ?? [];
  }
}

function dependenciasPadrao(): Dependencias {
  return {
    estado: (slug, canal) => estadoDoCanal(slug, canal),
    unidade: criarLimitador({ max: LIMITE_POR_UNIDADE_POR_MIN, janelaMs: JANELA_MS }),
    semProvaPorIp: criarLimitador({ max: LIMITE_SEM_PROVA_POR_IP_POR_MIN, janelaMs: JANELA_MS }),
    agora: Date.now,
  };
}

/**
 * Cria um portão. `portao(...)` devolve `true` quando a chamada pode seguir; `false` quando JÁ RESPONDEU (401/429) — quem chamou só dá `return`.
 * `irmas`: as outras unidades da mesma conta Kommo (ver `slugsDaMesmaConta`); vale o estado mais rígido entre todas.
 * Nunca lança: com a chave desligada/seca um defeito deixa passar e registra; ligada, falha fechada (401).
 *
 * O LOG NÃO PODE ENCHER O BANCO: o logger grava aviso/erro em `system_logs`, e quem não tem prova pode mandar milhares de chamadas. Por isso TODA linha daqui
 * (desligado, seco e ligado) sai no máximo uma vez por minuto por (unidade, canal, estado, motivo), com a contagem do minuto anterior.
 */
export function criarPortao(deps: Dependencias = dependenciasPadrao()) {
  const ultimoAviso = new Map<string, { em: number; suprimidas: number }>();

  function registrar(nivel: 'info' | 'warn', chave: string, dados: Record<string, unknown>, mensagem: string): void {
    const t = deps.agora();
    const e = ultimoAviso.get(chave);
    if (e && t - e.em < JANELA_MS) {
      e.suprimidas += 1;
      return;
    }
    if (ultimoAviso.size > 2000) ultimoAviso.clear();
    ultimoAviso.set(chave, { em: t, suprimidas: 0 });
    logger[nivel]({ ...dados, repeticoesNoMinutoAnterior: e?.suprimidas ?? 0 }, mensagem);
  }

  return function portao(req: Request, res: Response, unit: { slug: string }, canal: Canal, motivo: Motivo | null, irmas: readonly string[] = []): boolean {
    let estado: Estado = 'desligado';
    try {
      const slug = unit.slug;
      estado = estadoEfetivo(deps, slug, canal, irmas);
      const ip = ipDoCliente(req);

      if (estado === 'desligado') {
        if (motivo) registrar('info', `${slug}|${canal}|desligado|${motivo}`, { unit: slug, canal, estado, motivo, ip }, 'webhook-entrada: chegou sem prova válida (chave desligada: segue como sempre)');
        return true;
      }

      // seco e ligado: o limite conta. Chamada SEM prova só conta contra o IP dela (e leva 401): nunca gasta o balde da unidade, senão quem não tem prova
      // esvaziaria o balde do Kommo de verdade. Chamada com prova só conta contra a unidade. No seco (nada é recusado) a unidade conta tudo, para medir o que o limite cortaria.
      const SEM_LIMITE = { ok: true, esperarSeg: 0 };
      const daUnidade = motivo && estado === 'ligado' ? SEM_LIMITE : deps.unidade.tentar(`${slug}:${canal}`);
      const doIp = motivo ? deps.semProvaPorIp.tentar(ip) : SEM_LIMITE;
      const limitado = !daUnidade.ok || !doIp.ok;
      const espera = Math.max(daUnidade.esperarSeg, doIp.esperarSeg);

      if (estado === 'seco') {
        if (motivo) registrar('warn', `${slug}|${canal}|seco|${motivo}`, { unit: slug, canal, estado, motivo, ip }, 'webhook-entrada: RECUSARIA (sem prova válida)');
        if (limitado) registrar('warn', `${slug}|${canal}|seco|limite`, { unit: slug, canal, estado, porUnidade: !daUnidade.ok, porIp: !doIp.ok, ip }, 'webhook-entrada: RECUSARIA (acima do limite de taxa)');
        return true;
      }

      // ligado
      if (limitado) {
        registrar('warn', `${slug}|${canal}|ligado|limite`, { unit: slug, canal, estado, motivo: motivo ?? 'limite', porUnidade: !daUnidade.ok, porIp: !doIp.ok, ip }, 'webhook-entrada: recusado (limite de taxa)');
        res.setHeader('Retry-After', String(espera));
        res.status(429).json({ ok: false, error: 'rate_limited' });
        return false;
      }
      if (motivo) {
        registrar('warn', `${slug}|${canal}|ligado|${motivo}`, { unit: slug, canal, estado, motivo, ip }, 'webhook-entrada: recusado (sem prova válida)');
        res.status(401).json({ ok: false, error: 'unauthorized' });
        return false;
      }
      return true;
    } catch (err) {
      // chave desligada/seca: um defeito aqui não pode derrubar a entrada do paciente. Ligada: falha FECHADA (é a razão da chave).
      logger.error({ err: String(err), canal, estado }, 'webhook-entrada: defeito no portão');
      if (estado !== 'ligado') return true;
      res.status(401).json({ ok: false, error: 'unauthorized' });
      return false;
    }
  };
}

const portaoSincrono = criarPortao();

/**
 * O portão de produção (um por processo: os limites e o resumo do log vivem aqui). Antes de decidir: espera a primeira leitura do banco (o estado «ligado» mora lá) e,
 * no webhook do Kommo, olha as unidades irmãs da mesma conta. Nunca lança.
 */
export async function portaoDeEntrada(req: Request, res: Response, unit: { slug: string; kommoSubdomain?: string | null }, canal: Canal, motivo: Motivo | null): Promise<boolean> {
  let irmas: string[] = [];
  try {
    await garantirLeituraDoBanco();
    // sem nenhuma unidade com a chave em uso, as irmãs não mudam nada: o caminho desligado não ganha ida ao banco
    if (canal === 'kommo' && chaveEmUsoNaRede(canal)) irmas = await slugsDaMesmaConta(unit);
  } catch (err) {
    logger.warn({ err: String(err), canal }, 'webhook-entrada: preparo do portão falhou — sigo com o que tenho');
  }
  return portaoSincrono(req, res, unit, canal, motivo, irmas);
}
