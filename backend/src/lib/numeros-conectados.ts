/**
 * Tela «Números» do CRM (Doutor Digital Atende) — a conta do que a tela mostra. SÓ LEITURA: nada é gravado nem enviado.
 *
 * Para cada caixa de WhatsApp da conta (cloud = API oficial, pelo Kapso; evolution = não oficial, pela Evolution; histórico fica de fora):
 *  - o NÚMERO e o nome da caixa: do Chatwoot (`inboxes`); na falta, o número que o Kapso/Evolution informa;
 *  - CONECTADO? Kapso: `status === CONNECTED` (e recebimento ligado) em `GET /platform/v1/whatsapp/phone_numbers` (o leitor do vigia de caixa);
 *    Evolution: `connectionStatus === open` em `GET /instance/fetchInstances` (a mesma leitura do vigia de canais, que também traz o id da instância para o link);
 *  - ÚLTIMA MENSAGEM DE PACIENTE: a série horária do relatório do Chatwoot (`serieDaCaixa`, o mesmo dado do vigia). Granularidade = a HORA: o texto diz «há 2 h» e «15h», nunca minuto.
 *
 * Os quatro estados (nunca se chuta «online»):
 *  - online:       conectado + mensagem de paciente nas últimas 24 h;
 *  - parado:       conectado, sem paciente há mais de 24 h;
 *  - desconectado: Kapso ≠ CONNECTED (ou recebimento desligado) / Evolution ≠ open;
 *  - sem leitura:  a API não respondeu, falta a chave, o número não está na lista da API, ou conectado mas sem conseguir ler as mensagens.
 *
 * Os links (o clique da linha) saem de variável de ambiente ou da leitura da API; nada de id, projeto ou endereço fixo no código (repositório público):
 *  - Kapso: `https://app.kapso.ai/projects/<KAPSO_PROJECT_ID>/phone_numbers` (não existe página por número); sem a variável, a página inicial do Kapso;
 *  - Evolution: `<url pública>/manager/instance/<id da instância>/dashboard`, o id vindo do `fetchInstances`.
 */
import { HORA_MS, serieDaCaixa, type NumeroDoKapso } from './caixa-vigia.js';
import { FUSO_PADRAO, fusoDaUnidade, partesNoFuso } from './fuso.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

export type EstadoDoNumero = 'online' | 'parado' | 'desconectado' | 'sem-leitura';

export const JANELA_ONLINE_MS = 24 * HORA_MS;
/** Quantos dias de série horária se lê para achar a última mensagem; passou disto, o texto diz «mais de N dias». */
export const DIAS_DA_SERIE = 30;

export interface LinhaDoNumero {
  caixa: number;
  /** «DD NNNN-NNNN»; null = ninguém informou o número */
  numero: string | null;
  /** o nome da caixa no CRM («WhatsApp anúncios») */
  nomeDaCaixa: string;
  oficial: boolean;
  estado: EstadoDoNumero;
  /** a linha pequena à direita: «última mensagem há 2 h», «desde 07/12, 15h», ou o motivo */
  detalhe: string;
  /** onde ele está conectado (Kapso/Evolution); null = sem endereço para abrir */
  link: string | null;
}

export interface UnidadeDaTela {
  nome: string;
  numeros: LinhaDoNumero[];
}

export interface RespostaDaTela {
  lidoEm: string;
  unidades: UnidadeDaTela[];
}

export interface CaixaDaTela {
  caixa: number;
  slug: string;
  tipo: 'cloud' | 'evolution';
  instancia: string | null;
  /** o phone_number_id do Kapso DESTA caixa (só cloud) */
  numeroKapso: string | null;
}

export interface InstanciaLida {
  estado: string;
  id: string | null;
  telefone: string | null;
}

export interface InboxDoCrm {
  nome: string;
  telefone: string | null;
}

/** As portas (o mundo de fora). Cada uma devolve `null` quando NÃO deu para ler — e isso nunca vira «conectado». */
export interface PortasDaTela {
  agora(): number;
  caixas(): CaixaDaTela[];
  inboxes(): Promise<Map<number, InboxDoCrm> | null>;
  kapso(): Promise<Map<string, NumeroDoKapso> | null>;
  evolution(): Promise<Map<string, InstanciaLida> | null>;
  /** a série horária de mensagens de paciente da caixa; null = não leu */
  serie(caixa: number, slug: string, agora: number, tz: string): Promise<Map<number, number> | null>;
  unidade(slug: string): Promise<{ nome: string; tz: string }>;
  linkDoKapso: string;
  /** a base pública da Evolution (https), ou null */
  evolutionPublica: string | null;
}

// ── puros ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** «+55DDNNNNNNNN» → «DD NNNN-NNNN»; número que não é brasileiro fica como veio (só com os sinais úteis). */
export function formatarTelefone(bruto: unknown): string | null {
  const s = String(bruto ?? '').trim();
  const d = s.replace(/\D/g, '');
  if (d.length < 8) return null;
  // «+1 …» (ou outro país) nunca é lido como DDD brasileiro; sem o «+», 10 ou 11 dígitos são DDD + número
  const estrangeiro = s.startsWith('+') && !d.startsWith('55');
  const local = estrangeiro ? null : d.startsWith('55') && (d.length === 12 || d.length === 13) ? d.slice(2) : d.length === 10 || d.length === 11 ? d : null;
  if (!local) return s.length <= 24 ? s : null;
  const ddd = local.slice(0, 2);
  const resto = local.slice(2);
  return `${ddd} ${resto.slice(0, resto.length - 4)}-${resto.slice(-4)}`;
}

/** O início da última HORA (UTC, ms) com mensagem de paciente na série; null = nenhuma na série inteira. */
export function ultimaHoraComMensagem(serie: ReadonlyMap<number, number>): number | null {
  let ultima: number | null = null;
  for (const [hora, n] of serie) if (n > 0 && (ultima === null || hora > ultima)) ultima = hora;
  return ultima;
}

/** «há menos de 1 h», «há 3 h», «há 2 dias»: a idade de uma mensagem que está em algum ponto da hora que começou em `horaMs`. */
export function haQuanto(horaMs: number, agora: number): string {
  const idade = Math.max(0, agora - horaMs);
  if (idade < HORA_MS) return 'há menos de 1 h';
  if (idade < 24 * HORA_MS) return `há ${Math.floor(idade / HORA_MS)} h`;
  const dias = Math.floor(idade / (24 * HORA_MS));
  return dias === 1 ? 'há 1 dia' : `há ${dias} dias`;
}

const dois = (n: number) => String(n).padStart(2, '0');

/** «07/12, 15h» no fuso da unidade (a mensagem está dentro dessa hora). */
export function diaEHora(horaMs: number, tz: string): string {
  const p = partesNoFuso(new Date(horaMs), tz);
  return `${dois(p.dia)}/${dois(p.mes)}, ${dois(p.hora)}h`;
}

export interface Decisao {
  estado: EstadoDoNumero;
  detalhe: string;
}

/**
 * O estado e a linha pequena de UM número. `conexao`: `null` = não deu para ler (sem chave, API fora, número fora da lista); `ok:false` traz o porquê.
 * `serie`: `null` = não leu as mensagens (só importa se estiver conectado).
 */
export function decidirNumero(a: {
  conexao: { ok: true } | { ok: false; porque: string } | { ok: null; porque: string };
  serie: ReadonlyMap<number, number> | null;
  agora: number;
  tz: string;
}): Decisao {
  if (a.conexao.ok === null) return { estado: 'sem-leitura', detalhe: a.conexao.porque };
  if (a.conexao.ok === false) return { estado: 'desconectado', detalhe: a.conexao.porque };
  if (!a.serie) return { estado: 'sem-leitura', detalhe: 'conectado, mas não consegui ler as mensagens' };
  const hora = ultimaHoraComMensagem(a.serie);
  if (hora === null) return { estado: 'parado', detalhe: `sem mensagem há mais de ${DIAS_DA_SERIE} dias` };
  // a mensagem está em algum ponto da hora `hora` (a série é horária): conta-se pelo meio dela
  if (a.agora - (hora + HORA_MS / 2) < JANELA_ONLINE_MS) {
    return { estado: 'online', detalhe: `última mensagem ${haQuanto(hora, a.agora)}` };
  }
  return { estado: 'parado', detalhe: `desde ${diaEHora(hora, a.tz)}` };
}

/** `connectionStatus` da Evolution → conectado? Só `open` conta; qualquer outra coisa diz qual foi (texto curto, sem acento perigoso). */
export function conexaoDaEvolution(i: InstanciaLida | undefined | null): { ok: true } | { ok: false; porque: string } | { ok: null; porque: string } {
  if (!i) return { ok: null, porque: 'a Evolution não listou esta instância' };
  if (i.estado === 'open') return { ok: true };
  const e = /^[A-Za-z_-]{1,20}$/.test(i.estado) ? i.estado : 'desconhecido';
  return { ok: false, porque: `Evolution: ${e}` };
}

export function conexaoDoKapso(n: NumeroDoKapso | undefined | null): { ok: true } | { ok: false; porque: string } | { ok: null; porque: string } {
  if (!n) return { ok: null, porque: 'o Kapso não listou este número' };
  if (n.status !== 'CONNECTED') {
    const s = n.status && /^[A-Za-z_]{1,30}$/.test(n.status) ? n.status : 'sem status';
    return { ok: false, porque: `Kapso: ${s}` };
  }
  if (n.recebimentoLigado === false) return { ok: false, porque: 'Kapso: recebimento desligado' };
  return { ok: true };
}

const PESO: Record<EstadoDoNumero, number> = { desconectado: 0, 'sem-leitura': 1, online: 2, parado: 3 };

/** O link do Kapso: a página «phone_numbers» do projeto. `projeto` vem do ambiente; formato estranho = a página inicial (nunca um endereço montado com lixo). */
export function linkDoKapso(projeto: string | undefined | null): string {
  const p = String(projeto ?? '').trim();
  return /^[A-Za-z0-9_-]{6,80}$/.test(p) ? `https://app.kapso.ai/projects/${p}/phone_numbers` : 'https://app.kapso.ai/';
}

/** O link da Evolution: `<base>/manager/instance/<id>/dashboard`; sem id, o painel geral; sem base https, nada. */
export function linkDaEvolution(base: string | null, id: string | null): string | null {
  if (!base || !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(base)) return null;
  const b = base.replace(/\/+$/, '');
  return id && /^[A-Za-z0-9_-]{6,80}$/.test(id) ? `${b}/manager/instance/${id}/dashboard` : `${b}/manager`;
}

// ── a montagem ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Cada leitura tem teto próprio (a tela desiste aos 30 s): passou dele, ou falhou, vale «não deu para ler» (null) — nunca um chute. */
export const TETO_DA_LEITURA_MS = 12_000;
const comTeto = <T>(p: Promise<T>, ms = TETO_DA_LEITURA_MS): Promise<T | null> => {
  let relogio: NodeJS.Timeout | undefined;
  const corte = new Promise<null>((ok) => {
    relogio = setTimeout(() => ok(null), ms);
  });
  return Promise.race([p.catch(() => null), corte]).finally(() => clearTimeout(relogio));
};

export async function montarTela(p: PortasDaTela, tetoMs = TETO_DA_LEITURA_MS): Promise<RespostaDaTela> {
  const agora = p.agora();
  const caixas = p.caixas();
  const precisaKapso = caixas.some((c) => c.tipo === 'cloud');
  const precisaEvolution = caixas.some((c) => c.tipo === 'evolution');
  const [inboxes, kapso, evolution] = await Promise.all([
    comTeto(p.inboxes(), tetoMs),
    precisaKapso ? comTeto(p.kapso(), tetoMs) : Promise.resolve(null),
    precisaEvolution ? comTeto(p.evolution(), tetoMs) : Promise.resolve(null),
  ]);
  const unidades = new Map<string, { nome: string; tz: string }>();
  await Promise.all([...new Set(caixas.map((c) => c.slug))].map(async (slug) => void unidades.set(slug, await p.unidade(slug))));

  const linhas = await Promise.all(
    caixas.map(async (c): Promise<{ slug: string; linha: LinhaDoNumero }> => {
      const u = unidades.get(c.slug)!;
      const oficial = c.tipo === 'cloud';
      let conexao: Parameters<typeof decidirNumero>[0]['conexao'];
      let telefone: string | null = null;
      let link: string | null;
      if (oficial) {
        const n = c.numeroKapso ? kapso?.get(c.numeroKapso) : undefined;
        if (!c.numeroKapso) conexao = { ok: null, porque: 'a caixa não tem número do Kapso cadastrado' };
        else if (kapso === null) conexao = { ok: null, porque: 'não consegui falar com o Kapso' };
        else conexao = conexaoDoKapso(n);
        telefone = n?.telefone ?? null;
        link = p.linkDoKapso;
      } else {
        const i = c.instancia && evolution ? evolution.get(c.instancia) : undefined;
        if (!c.instancia) conexao = { ok: null, porque: 'a caixa não tem instância da Evolution cadastrada' };
        else if (evolution === null) conexao = { ok: null, porque: 'sem chave ou sem resposta da Evolution' };
        else conexao = conexaoDaEvolution(i);
        telefone = i?.telefone ?? null;
        link = linkDaEvolution(p.evolutionPublica, i?.id ?? null);
      }
      // só lê as mensagens de quem está conectado (as outras já têm o estado decidido)
      const serie = conexao.ok === true ? await comTeto(p.serie(c.caixa, c.slug, agora, u.tz), tetoMs) : null;
      const d = decidirNumero({ conexao, serie, agora, tz: u.tz });
      const inbox = inboxes?.get(c.caixa);
      return {
        slug: c.slug,
        linha: {
          caixa: c.caixa,
          numero: formatarTelefone(inbox?.telefone) ?? formatarTelefone(telefone),
          nomeDaCaixa: inbox?.nome || `Caixa ${c.caixa}`,
          oficial,
          estado: d.estado,
          detalhe: d.detalhe,
          link,
        },
      };
    }),
  );

  const porUnidade = new Map<string, LinhaDoNumero[]>();
  for (const { slug, linha } of linhas) porUnidade.set(slug, [...(porUnidade.get(slug) ?? []), linha]);
  const saida: UnidadeDaTela[] = [...porUnidade].map(([slug, numeros]) => ({
    nome: unidades.get(slug)!.nome,
    numeros: numeros.sort((a, b) => PESO[a.estado] - PESO[b.estado] || b.caixa - a.caixa),
  }));
  saida.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { lidoEm: new Date(agora).toISOString(), unidades: saida };
}

// ── o que toca o mundo (ambiente, Chatwoot, Evolution) ─────────────────────────────────────────────────────────────

/** A leitura da Evolution: a base (a que o agente alcança), a chave (global: lê todas as instâncias) e a base PÚBLICA dos links. Só os NOMES das variáveis estão aqui. */
export function configDaEvolution(env: NodeJS.ProcessEnv = process.env): { base: string; chave: string; publica: string | null } | null {
  let base = String(env.VIGIA_CANAIS_EVOLUTION_URL ?? '').trim();
  let chave = String(env.VIGIA_CANAIS_EVOLUTION_APIKEY ?? '').trim();
  if (!base || !chave) {
    // o aviso ao João usa a chave global da Evolution (cabeçalho `apikey`) e uma URL `…/message/sendText/<instância>`: a base é o que vem antes de «/message/»
    const url = String(env.EVOLUTION_ALERT_URL ?? '').trim();
    const cab = String(env.EVOLUTION_ALERT_HEADER ?? '').trim().toLowerCase();
    const valor = String(env.EVOLUTION_ALERT_VALUE ?? '').trim();
    const i = url.indexOf('/message/');
    if (i > 0 && cab === 'apikey' && valor) {
      base = url.slice(0, i);
      chave = valor;
    }
  }
  base = base.replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/.test(base) || !chave) return null;
  const publica = [env.NUMEROS_EVOLUTION_URL_PUBLICA, env.MCP_EVOLUTION_URL, env.VIGIA_CANAIS_EVOLUTION_URL]
    .map((x) => String(x ?? '').trim().replace(/\/+$/, ''))
    .find((x) => /^https:\/\/[^\s/]+$/.test(x));
  return { base, chave, publica: publica ?? null };
}

/** `GET /instance/fetchInstances` → nome → estado, id e telefone. Nunca guarda token/apikey das instâncias. */
export function instanciasDaEvolution(corpo: unknown): Map<string, InstanciaLida> {
  const m = new Map<string, InstanciaLida>();
  if (!Array.isArray(corpo)) return m;
  for (const i of corpo as Array<Record<string, unknown>>) {
    const nome = typeof i?.name === 'string' ? i.name : '';
    if (!nome) continue;
    const dono = typeof i.ownerJid === 'string' ? i.ownerJid.split('@')[0]! : typeof i.number === 'string' ? i.number : '';
    m.set(nome, {
      estado: typeof i.connectionStatus === 'string' ? i.connectionStatus : 'desconhecido',
      id: typeof i.id === 'string' ? i.id : null,
      telefone: dono || null,
    });
  }
  return m;
}

export async function lerEvolution(cfg: { base: string; chave: string }, buscar: typeof fetch = fetch): Promise<Map<string, InstanciaLida> | null> {
  try {
    const r = await buscar(`${cfg.base}/instance/fetchInstances`, { headers: { apikey: cfg.chave, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return null;
    const m = instanciasDaEvolution(await r.json());
    return m.size ? m : null; // uma Evolution de verdade sempre lista alguma instância: lista vazia é leitura que falhou
  } catch {
    return null;
  }
}

/** Chatwoot `GET inboxes` → caixa → nome e telefone. */
export function inboxesDaResposta(corpo: unknown): Map<number, InboxDoCrm> {
  const m = new Map<number, InboxDoCrm>();
  const lista = (corpo as { payload?: unknown } | null)?.payload;
  for (const i of Array.isArray(lista) ? (lista as Array<Record<string, unknown>>) : []) {
    const id = Number(i?.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    m.set(id, { nome: String(i.name ?? '').trim().slice(0, 80), telefone: typeof i.phone_number === 'string' ? i.phone_number : null });
  }
  return m;
}

export const fusoDoCadastro = (u: { businessHoursTimezone?: string | null; spineTimezone?: string | null } | null | undefined): string =>
  fusoDaUnidade({ businessHoursTimezone: u?.businessHoursTimezone ?? undefined, spineTimezone: u?.spineTimezone ?? undefined }) || FUSO_PADRAO;

export const serieDaTela = (ctx: ContextoChatwoot, caixa: number, agora: number, tz: string): Promise<Map<number, number>> => serieDaCaixa(ctx, caixa, agora, tz, DIAS_DA_SERIE);
