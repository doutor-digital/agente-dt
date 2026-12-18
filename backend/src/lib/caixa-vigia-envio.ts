/**
 * Vigia de ENVIO PARADO (extensão do `caixa-vigia.ts`, 07/12/2026). O vigia de caixa olha o que ENTRA; este olha o que SAI.
 *
 * Por que existe: desde 24/11/2026 as mensagens de template (régua, lembretes) da caixa oficial (WhatsApp Cloud via Kapso) ficaram paradas em «enviada»
 * (nunca «entregue») porque o saldo do Kapso acabou — e ninguém foi avisado por 2 semanas. Para o CRM a mensagem foi «enviada»; só o Kapso/Meta sabem que ela não saiu.
 *
 * O QUE CONTA (por caixa de WhatsApp OFICIAL — `CAIXAS_CLOUD` — de unidade com `chatwoot-aviso-envio-parado` em seco ou ligado):
 *  - a ÚLTIMA mensagem de cada conversa ativa nas últimas 48 h (a listagem do CRM traz `last_non_activity_message`; sem o status nela, lê a conversa), quando é NOSSA
 *    (saída, pública, não é o eco do celular) e ficou «enviada» há mais de 60 min sem virar «entregue»/«lida», ou ficou «falhou» (com o erro que o CRM guardou);
 *  - só vale o que veio DEPOIS da última mensagem entregue/lida da caixa (se algo foi entregue depois, o canal está saindo);
 *  - dispara com 3 ou mais mensagens assim (paciente com o celular desligado dá 1 ou 2 por dia, nunca uma fila), ou com 1 que falhou com erro de saldo/pagamento.
 *
 * O AVISO vai SÓ ao WhatsApp do João (`avisarJoao`, o canal técnico) — nunca ao grupo da clínica. Repete no máximo a cada 6 h enquanto durar e avisa UMA vez quando voltar.
 *
 * TRAVAS: «uma vez por episódio» = linha em `chatwoot_regua_disparo` (UNIQUE caixa+conversa+regra+chave, conversa 0) GRAVADA ANTES de mandar; desfeita se o envio falhou (tenta no
 * ciclo seguinte). SECO decide tudo, só anota «mandaria…» no banco (regra com sufixo `~seco`) e no log: nada vai ao João nem a ninguém. Só LÊ o CRM (GET).
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { avisarJoao } from './alerta-whatsapp.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { CAIXAS_CLOUD, CAIXAS_REGUA } from './chatwoot-unidades.js';
import { mensagemLida, type MensagemLida } from './disparo/chatwoot/mensagens.js';
import { chamar, contextoDaCaixa, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { ehDeSemente } from './modo-demonstracao.js';

export const ID_ENVIO_PARADO = 'chatwoot-aviso-envio-parado';
export const REGRA_PARADO = 'envio-parado';
export const REGRA_VOLTOU = 'envio-parado-voltou';
export const SUFIXO_SECO = '~seco';

const MIN = 60_000;
const HORA = 3_600_000;
/** Enviada há mais que isto sem ser entregue = parada (entrega normal leva segundos). */
export const GRACA_MS = 60 * MIN;
/** Só as conversas e mensagens dos últimos 2 dias entram. */
export const JANELA_MS = 48 * HORA;
/** Mensagens paradas (depois da última entregue) para valer o aviso. */
export const MINIMO_PARADAS = 3;
/** Repete o aviso no máximo a cada 6 h enquanto durar. */
export const REPETE_A_CADA_MS = 6 * HORA;
const PAGINAS_MAX = 12;
/** Quantas conversas podem ser lidas por inteiro (quando a listagem não traz o status) numa varredura. */
const LEITURAS_MAX = 40;

export const estadoDoEnvioParado = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_ENVIO_PARADO, env.CHATWOOT_AVISO_ENVIO_PARADO_SLUGS);

// ── puro: a mensagem de saída e o veredito ───────────────────────────────────────────────────────────────────────────

export interface SaidaLida {
  conversaId: number;
  em: number;
  /** 'sent' | 'delivered' | 'read' | 'failed' */
  status: string;
  erro: string | null;
  modelo: boolean;
  /**
   * `true` = o CRM guardou a mensagem SEM o id do WhatsApp (`source_id`): o provedor nunca a aceitou. Numa caixa oficial que funciona, TODA saída tem id (mesmo a que o
   * celular do paciente não recebe); saída sem id em fila é o canal quebrado (número que saiu do Kapso, webhook da Meta). Ausente = não deu para saber (vale como «tem id»).
   */
  semId?: boolean;
}

/** O erro devolvido fala de saldo, crédito ou pagamento (Kapso/Meta: 131042 = problema de pagamento da conta). */
export const ERRO_DE_SALDO = /(saldo|balance|insufficient|funds|payment|pagamento|billing|cr[eé]dito|credit|131042|cobran[cç]a)/i;

/** Erro do DESTINATÁRIO ou do modelo (número sem WhatsApp, limite de marketing por pessoa, reengajamento, modelo): não é pane do canal e não conta como mensagem parada. */
export const ERRO_DE_DESTINATARIO = /(131026|131047|131049|131051|132[0-9]{3}|undeliverable|not a whatsapp|re-?engagement|template|modelo|sem whatsapp)/i;

const limpaErro = (e: string): string => e.replace(/https?:\/\/\S+/g, '').replace(/\d{7,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 100);

/** Uma mensagem crua (da listagem ou da conversa) → saída NOSSA pública do paciente; null = não conta (entrada, nota, atividade, eco do celular). */
export function saidaDeMensagem(m: any, conversaId: number): SaidaLida | null {
  const l: MensagemLida | null = mensagemLida(m);
  if (!l || l.privada || (l.tipo !== 1 && l.tipo !== 3)) return null;
  const eco = m?.content_attributes?.external_echo;
  if (eco === true || eco === 'true') return null; // eco do celular da equipe: já saiu pelo aparelho
  if (!l.status || !Number.isFinite(l.criadaEm.getTime()) || l.criadaEm.getTime() <= 0) return null;
  const modelo = l.tipo === 3 || !!m?.additional_attributes?.template_params || !!m?.content_attributes?.template_params;
  const idDoZap = m?.source_id;
  const semId = idDoZap === undefined ? undefined : idDoZap === null || String(idDoZap).trim() === '';
  return { conversaId, em: l.criadaEm.getTime(), status: l.status, erro: l.erro, modelo, ...(semId !== undefined ? { semId } : {}) };
}

export interface Veredito {
  parado: boolean;
  /** quantas mensagens nossas estão paradas depois da última entregue */
  n: number;
  /** a mais antiga delas (ms) */
  desde: number | null;
  /** 'saldo' | texto do erro (curto) | null = o CRM/Kapso não disse */
  motivo: 'saldo' | string | null;
  /** todas as paradas são modelo (lembrete/régua) */
  soModelos: boolean;
  /** a última mensagem entregue/lida (ms); null = nenhuma na janela */
  ultimaEntregue: number | null;
}

export function avaliarEnvio(saidas: readonly SaidaLida[], agora: number, o: { graca?: number; minimo?: number } = {}): Veredito {
  const graca = o.graca ?? GRACA_MS;
  const minimo = o.minimo ?? MINIMO_PARADAS;
  const entregues = saidas.filter((s) => s.status === 'delivered' || s.status === 'read');
  const ultimaEntregue = entregues.length ? Math.max(...entregues.map((s) => s.em)) : null;
  // «falhou» já é erro (vale na hora); «enviada» só depois da graça
  const doDestinatario = (s: SaidaLida): boolean => !!s.erro && ERRO_DE_DESTINATARIO.test(s.erro) && !ERRO_DE_SALDO.test(s.erro);
  const paradas = saidas.filter((s) => (s.status === 'failed' ? !doDestinatario(s) : s.status === 'sent' && s.em <= agora - graca) && (ultimaEntregue === null || s.em > ultimaEntregue));
  const comSaldo = paradas.find((s) => s.status === 'failed' && s.erro && ERRO_DE_SALDO.test(s.erro));
  const comErro = paradas.find((s) => s.status === 'failed' && s.erro);
  const parado = paradas.length >= minimo || !!comSaldo;
  const todasSemId = paradas.length > 0 && paradas.every((s) => s.semId === true);
  const motivo = comSaldo ? 'saldo' : comErro?.erro ? limpaErro(comErro.erro) || null : todasSemId ? 'o WhatsApp não devolveu o id de nenhuma mensagem (o canal não está aceitando)' : null;
  return {
    parado,
    n: paradas.length,
    desde: paradas.length ? Math.min(...paradas.map((s) => s.em)) : null,
    motivo,
    soModelos: paradas.length > 0 && paradas.every((s) => s.modelo),
    ultimaEntregue,
  };
}

// ── textos ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** «Doutor Hérnia Parauapebas» → «Parauapebas» (o aviso ao João usa a cidade). */
export const cidadeDoNome = (nome: string): string => nome.replace(/^doutor\s+h[eé]rnia\s+/i, '').trim() || nome;

/** «hoje 14h», «ontem 14h», «23/11 14h30». */
export function quandoCurto(ms: number, agora: number, fuso: string): string {
  const p = partesNoFuso(new Date(ms), fuso);
  const q = partesNoFuso(new Date(agora), fuso);
  const dia = (x: { ano: number; mes: number; dia: number }) => Date.UTC(x.ano, x.mes - 1, x.dia);
  const dif = Math.round((dia(q) - dia(p)) / 86_400_000);
  const z = (n: number) => String(n).padStart(2, '0');
  const hora = `${p.hora}h${p.min ? z(p.min) : ''}`;
  if (dif === 0) return `hoje ${hora}`;
  if (dif === 1) return `ontem ${hora}`;
  return `${z(p.dia)}/${z(p.mes)} ${hora}`;
}

export function textoEnvioParado(a: { nome: string; v: Veredito; desde: number; agora: number; fuso: string }): string {
  const substantivo = a.v.soModelos ? (a.v.n === 1 ? 'lembrete parado' : 'lembretes parados') : a.v.n === 1 ? 'mensagem parada' : 'mensagens paradas';
  const saldo = a.v.motivo === 'saldo';
  const motivo = saldo ? 'saldo do WhatsApp oficial acabou' : a.v.motivo ? a.v.motivo : 'desconhecido — confira o Kapso';
  return `Doutor Digital · ${cidadeDoNome(a.nome)}\n🚫 Mensagens automáticas NÃO estão saindo\n${a.v.n} ${substantivo} desde ${quandoCurto(a.desde, a.agora, a.fuso)}\nMotivo: ${motivo}\n→ ${saldo ? 'Recarregar' : 'Conferir'} no Kapso`;
}

export const textoVoltou = (nome: string): string => `Doutor Digital · ${cidadeDoNome(nome)}\n✅ Mensagens voltaram a sair`;

// ── o ciclo de uma caixa ──────────────────────────────────────────────────────────────────────────────────────────────

export interface UnidadeDoEnvio {
  slug: string;
  nome: string;
  fuso: string;
}

export interface DepsDoEnvio {
  estado(slug: string): Estado;
  unidade(slug: string): Promise<UnidadeDoEnvio | null>;
  /** as saídas nossas da caixa nos últimos 2 dias; lança se o CRM não respondeu */
  saidas(caixa: number, desdeMs: number): Promise<SaidaLida[]>;
  /** a linha mais nova da regra nesta caixa (conversa 0); null = nunca */
  ultimo(caixa: number, regra: string): Promise<{ chave: string; criadoEm: number } | null>;
  /** false = já existia (outra cópia ou ciclo anterior) */
  registrar(l: { caixa: number; regra: string; chave: string; modo: string; texto: string }): Promise<boolean>;
  desfazer(l: { caixa: number; regra: string; chave: string }): Promise<void>;
  /** manda ao João; true = saiu */
  avisar(texto: string, chave: string): Promise<boolean>;
  agora(): number;
}

export type ResultadoDoEnvio = 'desligado' | 'sem-unidade' | 'sem-leitura' | 'ok' | 'aguarda' | 'seco' | 'avisou' | 'voltou' | 'nao-saiu' | 'ja-registrado';

const PREFIXO_EP = /^ep(\d+)(?:-b(\d+))?$/;

export async function cicloDoEnvio(d: DepsDoEnvio, caixa: number, slug: string): Promise<ResultadoDoEnvio> {
  const modo = d.estado(slug);
  if (modo === 'desligado') return 'desligado';
  const unit = await d.unidade(slug);
  if (!unit) return 'sem-unidade';
  const agora = d.agora();
  let saidas: SaidaLida[];
  try {
    saidas = await d.saidas(caixa, agora - JANELA_MS);
  } catch (err) {
    logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ENVIO_PARADO}: não consegui ler as mensagens da caixa — sem veredito`);
    return 'sem-leitura';
  }
  const v = avaliarEnvio(saidas, agora);
  const suf = modo === 'seco' ? SUFIXO_SECO : '';
  const regraParado = `${REGRA_PARADO}${suf}`;
  const regraVoltou = `${REGRA_VOLTOU}${suf}`;
  const [pai, voltou] = await Promise.all([d.ultimo(caixa, regraParado), d.ultimo(caixa, regraVoltou)]);
  // episódio aberto = o último aviso é mais novo que o «voltou» E ainda é recente: enquanto dura, o aviso se repete a cada 6 h, então um último aviso com mais de 2 dias é um
  // episódio que acabou sem a prova da entrega (a recarga veio sem tráfego, as paradas saíram da janela): não herda o «desde» velho nem espera um «voltou» que não virá
  const emEpisodio = !!pai && (!voltou || voltou.criadoEm < pai.criadoEm) && agora - pai.criadoEm <= JANELA_MS;
  const ep = pai ? PREFIXO_EP.exec(pai.chave) : null;

  if (v.parado && v.desde !== null) {
    let chave: string;
    if (!emEpisodio || !ep) chave = `ep${Math.floor(v.desde / 1000)}-b0`;
    else if (agora - pai!.criadoEm >= REPETE_A_CADA_MS) chave = `ep${ep[1]}-b${Number(ep[2] ?? 0) + 1}`;
    else return 'aguarda';
    // a mensagem diz «desde» o início do episódio (a mais antiga que o 1º aviso viu), não o da mais antiga que ainda está na janela
    const desde = emEpisodio && ep ? Number(ep[1]) * 1000 : v.desde;
    const texto = textoEnvioParado({ nome: unit.nome, v, desde, agora, fuso: unit.fuso });
    if (!(await d.registrar({ caixa, regra: regraParado, chave, modo, texto: modo === 'seco' ? `mandaria ao João: ${texto}` : texto }))) return 'ja-registrado';
    if (modo === 'seco') {
      logger.info({ slug, caixa, n: v.n, motivo: v.motivo }, `${ID_ENVIO_PARADO}: [SECO] mandaria ao João: ${texto.replace(/\n/g, ' | ')}`);
      return 'seco';
    }
    if (!(await d.avisar(texto, `${ID_ENVIO_PARADO}:${caixa}:${chave}`))) {
      await d.desfazer({ caixa, regra: regraParado, chave }).catch(() => undefined);
      logger.warn({ slug, caixa }, `${ID_ENVIO_PARADO}: o aviso ao João NÃO saiu — tento no próximo ciclo`);
      return 'nao-saiu';
    }
    logger.info({ slug, caixa, n: v.n }, `${ID_ENVIO_PARADO}: aviso enviado ao João`);
    return 'avisou';
  }

  // voltou: houve aviso, e uma mensagem NOSSA criada depois do começo do episódio foi entregue/lida
  if (emEpisodio && ep && v.ultimaEntregue !== null && v.ultimaEntregue >= Number(ep[1]) * 1000) {
    const chave = `ep${ep[1]}`;
    const texto = textoVoltou(unit.nome);
    if (!(await d.registrar({ caixa, regra: regraVoltou, chave, modo, texto: modo === 'seco' ? `mandaria ao João: ${texto}` : texto }))) return 'ja-registrado';
    if (modo === 'seco') {
      logger.info({ slug, caixa }, `${ID_ENVIO_PARADO}: [SECO] mandaria ao João: ${texto.replace(/\n/g, ' | ')}`);
      return 'seco';
    }
    if (!(await d.avisar(texto, `${ID_ENVIO_PARADO}:${caixa}:${chave}:voltou`))) {
      await d.desfazer({ caixa, regra: regraVoltou, chave }).catch(() => undefined);
      return 'nao-saiu';
    }
    return 'voltou';
  }
  return 'ok';
}

// ── o que toca o banco e o CRM ────────────────────────────────────────────────────────────────────────────────────────

/** As saídas nossas da caixa: a última mensagem de cada conversa ativa na janela; quando a listagem não traz o status, lê a conversa (no máximo 40 por varredura). */
export async function saidasDaCaixa(ctx: ContextoChatwoot, caixa: number, desdeMs: number): Promise<SaidaLida[]> {
  const desdeSeg = Math.floor(desdeMs / 1000);
  const saidas: SaidaLida[] = [];
  let leituras = 0;
  const vistas = new Set<number>();
  for (let p = 1; p <= PAGINAS_MAX; p++) {
    const r = (await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: String(p) }, baixa: true, origem: 'envio-parado' })) as
      | { data?: { payload?: unknown[] }; payload?: unknown[] }
      | null;
    const pagina = (r?.data?.payload ?? r?.payload ?? []) as any[];
    if (!Array.isArray(pagina) || pagina.length === 0) break;
    for (const c of pagina) {
      if (ehDeSemente(c)) continue; // paciente inventado da demonstração: suas mensagens de saída nunca saíram de verdade e não são «envio parado»
      const id = Number(c?.id);
      if (!Number.isInteger(id) || id <= 0 || vistas.has(id) || !(Number(c?.last_activity_at) >= desdeSeg)) continue;
      vistas.add(id);
      const ultima = c?.last_non_activity_message;
      if (!ultima) continue;
      let s = saidaDeMensagem(ultima, id);
      if (!s) {
        const tipo = Number(ultima?.message_type);
        const nossaSemStatus = (tipo === 1 || tipo === 3) && ultima?.private !== true && ultima?.status === undefined && ultima?.content_attributes?.external_echo !== true && leituras < LEITURAS_MAX;
        if (nossaSemStatus) {
          leituras++;
          const m = (await chamar(ctx, 'GET', `conversations/${id}/messages`, { baixa: true, origem: 'envio-parado' })) as { payload?: any[] } | null;
          const crua = (m?.payload ?? []).find((x) => Number(x?.id) === Number(ultima?.id));
          s = crua ? saidaDeMensagem(crua, id) : null;
        }
      }
      if (s && s.em >= desdeMs) saidas.push(s);
    }
    // da mais nova para a mais velha: a página inteira antes do corte = acabou
    if (pagina.every((c) => Number(c?.last_activity_at) < desdeSeg)) break;
    if (p === PAGINAS_MAX) logger.warn({ caixa }, `${ID_ENVIO_PARADO}: a caixa tem mais conversas ativas do que ${PAGINAS_MAX} páginas — as mais antigas da janela não foram lidas`);
  }
  return saidas;
}

export function depsReais(ctx: ContextoChatwoot, env: NodeJS.ProcessEnv = process.env): DepsDoEnvio {
  return {
    estado: (slug) => estadoDoEnvioParado(slug, env),
    unidade: async (slug) => {
      const u = await prisma.unit.findUnique({ where: { slug } });
      return u ? { slug, nome: u.name, fuso: fusoDaUnidade(u) } : null;
    },
    saidas: async (caixa, desdeMs) => {
      const c = contextoDaCaixa(ctx, caixa);
      if (!c) throw new Error('a caixa não tem conta do Chatwoot válida');
      return saidasDaCaixa(c, caixa, desdeMs);
    },
    ultimo: async (caixa, regra) => {
      const l = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: 0, regra }, orderBy: { criadoEm: 'desc' }, select: { chave: true, criadoEm: true } });
      return l ? { chave: l.chave, criadoEm: l.criadoEm.getTime() } : null;
    },
    registrar: async (l) => {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { ...l, conversationId: 0, texto: l.texto.slice(0, 1000) } });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    desfazer: async (l) => {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa: l.caixa, conversationId: 0, regra: l.regra, chave: l.chave } });
    },
    // intervalo 0: a trava de repetição é a linha do banco (6 h), não a janela de silêncio em memória do avisarJoao
    avisar: (texto, chave) => avisarJoao(texto, chave, 0),
    agora: () => Date.now(),
  };
}

let rodando = false;

/** Uma varredura: cada caixa de WhatsApp OFICIAL de unidade com a automação em seco ou ligada. Nunca lança. */
export async function varrerEnvioParado(
  ctx: ContextoChatwoot,
  env: NodeJS.ProcessEnv = process.env,
  deps: DepsDoEnvio = depsReais(ctx, env),
  /** caixas e unidades que o vigia de caixa ignora de propósito (unidade cancelada, caixa aposentada): aqui também */
  ignoradas: { caixas: ReadonlySet<number>; unidades: ReadonlySet<string> } = { caixas: new Set(), unidades: new Set() },
): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    for (const [caixaTxt, slug] of Object.entries(CAIXAS_REGUA)) {
      const caixa = Number(caixaTxt);
      if (!CAIXAS_CLOUD.has(caixa) || ignoradas.caixas.has(caixa) || ignoradas.unidades.has(slug) || deps.estado(slug) === 'desligado') continue;
      try {
        const r = await cicloDoEnvio(deps, caixa, slug);
        if (r !== 'desligado' && r !== 'ok' && r !== 'aguarda') logger.info({ slug, caixa, resultado: r }, `${ID_ENVIO_PARADO}: ciclo`);
      } catch (err) {
        logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ENVIO_PARADO}: ciclo falhou — tento no próximo`);
      }
    }
  } catch (err) {
    logger.warn({ err: String(err).slice(0, 200) }, `${ID_ENVIO_PARADO}: varredura falhou`);
  } finally {
    rodando = false;
  }
}
