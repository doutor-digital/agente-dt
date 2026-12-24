/**
 * Relógio de presença no Chatwoot (pedido da Suzanne, 07/12/2026, opção B) — automação `chatwoot-presenca`, por unidade.
 *
 * A cada 2 min, DENTRO do horário de atendimento da unidade, lê a presença (`availability_status`) dos agentes humanos das caixas
 * configuradas (nunca os usuários de sistema 2, 3 e 7) e grava uma AMOSTRA por agente. Com isso:
 *  1. AVISO NA HORA: agente online há mais de 30 min sem responder com paciente esperando (conversa DELA, ou aberta e sem dona, com a
 *     última mensagem do paciente sem resposta) → 1 aviso por EPISÓDIO, só o primeiro nome, sem nome, telefone nem texto de paciente.
 *  2. RESUMO DAS 20h (hora da unidade), por pessoa: minutos online, minutos offline DENTRO do turno (a mesma fonte do rodízio:
 *     ponto ou escala), conversas atendidas, tempo médio da 1ª resposta e quantas vezes passou de 30 min online sem responder.
 *
 * DESTINO: só `CRM_PRESENCA_DESTINO`, um NÚMERO de WhatsApp (só dígitos) ou JSON {"<slug>": "<número>"}; nunca grupo (valor com «@», «-» ou
 * letra é recusado). Sem destino a automação só coleta (e diz isso no log). Quem envia é a Evolution de `EVOLUTION_ALERT_*`.
 * «Só no papel» coleta as amostras (tabela própria, sem tocar no Chatwoot) e só anota no log o que mandaria.
 *
 * DEFINIÇÕES (para ninguém ler o número errado):
 *  - «online» = `online` ou `busy` (ocupado ainda está no app); `offline` = o resto. Cada amostra vale 2 min.
 *  - «paciente esperando» = conversa aberta com `waiting_since` (a última fala é do paciente e ninguém respondeu — a Sofia, que sai pelo
 *    usuário 2, também zera isso), sem a etiqueta `sofia-atendendo`.
 *  - episódio = online sem parar E com paciente esperando; passa a contar quando (agora − max(início, espera mais antiga)) ≥ 30 min.
 *  - «conversa atendida» = conversa em que a pessoa mandou ao menos 1 mensagem pública no dia. «1ª resposta» = do 1º recado do paciente
 *    sem resposta até a 1ª resposta DELA na conversa (conversa em que outro respondeu primeiro não entra).
 * Tetos por ciclo: leituras de conversas (12 páginas por caixa) e, no resumo, 150 leituras de mensagens; no máximo 5 envios por ciclo.
 */
import { logger } from './logger.js';
import { semFalaDoPaciente } from './chatwoot-lembrete-marca.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contaChatwootDoAmbiente, contextoDaUnidade, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { emHorarioDeAtendimento, type HorarioDaUnidade } from './caixa-vigia.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { configDaUnidade } from './chatwoot-unidades.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { USUARIOS_DE_SISTEMA, lerConfigDoRodizio, lerPontoDeHoje, quemEstaNoTurno, type ConfigDoRodizio, type Relogio } from './chatwoot-rodizio.js';
import { ehDeSemente } from './modo-demonstracao.js';

export const ID_PRESENCA = 'chatwoot-presenca';
export const MINUTOS_POR_AMOSTRA = 2;
export const LIMITE_SEM_RESPONDER_MIN = 30;
export const HORA_DO_RESUMO = 20;
export const MAX_ENVIOS_POR_CICLO = 5;
export const MAX_LEITURAS_DE_MENSAGENS = 150;
/** episódio aberto há mais que isto é de outro dia/turno */
export const EPISODIO_VELHO_MS = 6 * 60 * 60_000;
const MAX_PAGINAS = 12;
const SWEEP_MS = 2 * 60_000;
const PRIMEIRA_MS = 270_000;

// ── puro ─────────────────────────────────────────────────────────────────────────────────────────

export interface Membro {
  id: number;
  nome: string;
  online: boolean;
}

/** Os agentes HUMANOS de uma lista de membros da caixa: sem os usuários de sistema, sem repetição. */
export function membrosHumanos(raw: unknown): Membro[] {
  const lista: any[] = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.payload) ? (raw as any).payload : [];
  const vistos = new Set<number>();
  const saida: Membro[] = [];
  for (const m of lista) {
    const id = Number(m?.id);
    if (!Number.isInteger(id) || id <= 0 || USUARIOS_DE_SISTEMA.includes(id) || vistos.has(id)) continue;
    vistos.add(id);
    const status = String(m?.availability_status ?? m?.availability ?? '').toLowerCase();
    saida.push({ id, nome: String(m?.name ?? m?.available_name ?? '').trim(), online: status === 'online' || status === 'busy' });
  }
  return saida;
}

/** «Maria Souza» → «Maria». Nunca o nome inteiro, e nunca vazio. */
export function primeiroNome(nome: string, id: number): string {
  const p = nome.trim().split(/\s+/)[0] ?? '';
  return p.replace(/[^\p{L}'-]/gu, '').slice(0, 20) || `agente ${id}`;
}

export interface ConversaEmEspera {
  id: number;
  donoId: number | null;
  etiquetas: string[];
  status: string;
  /** desde quando o paciente espera (ms); null = ninguém esperando */
  esperaDesde: number | null;
}

export function conversaEmEsperaDeRaw(raw: any): ConversaEmEspera | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const dono = Number(raw?.meta?.assignee?.id ?? raw?.assignee_id);
  const w = Number(raw?.waiting_since);
  return {
    id,
    donoId: Number.isInteger(dono) && dono > 0 ? dono : null,
    etiquetas: Array.isArray(raw?.labels) ? raw.labels.map(String) : [],
    status: String(raw?.status ?? ''),
    esperaDesde: !semFalaDoPaciente(raw?.labels) && Number.isFinite(w) && w > 0 ? (w < 1e12 ? w * 1000 : w) : null,
  };
}

/** O paciente mais antigo esperando a pessoa `agente`: conversa dela ou (só se `incluiSemDono`, i.e. ela está no turno) aberta e sem dona; null = ninguém. */
export function esperaMaisAntiga(conversas: readonly ConversaEmEspera[], agente: number, incluiSemDono = true): number | null {
  let menor: number | null = null;
  for (const c of conversas) {
    if (c.status !== 'open' || c.esperaDesde === null || c.etiquetas.includes(ETIQUETA_SOFIA_ATENDENDO)) continue;
    if (c.donoId !== null && c.donoId !== agente) continue;
    if (c.donoId === null && !incluiSemDono) continue;
    if (menor === null || c.esperaDesde < menor) menor = c.esperaDesde;
  }
  return menor;
}

export interface EpisodioAberto {
  id: number;
  inicio: number;
  passou30Em: number | null;
  avisadoEm: number | null;
}

export type DecisaoDoEpisodio =
  | { acao: 'nada' }
  | { acao: 'abrir' }
  | { acao: 'fechar' }
  | { acao: 'passou'; avisar: boolean };

/** online + paciente esperando abre o episódio; deixou de valer, fecha; passou de 30 min, marca (e pede o aviso se ainda não saiu). */
export function decidirEpisodio(a: { online: boolean; esperaDesde: number | null; aberto: EpisodioAberto | null; agora: number; limiteMin?: number }): DecisaoDoEpisodio {
  const limite = (a.limiteMin ?? LIMITE_SEM_RESPONDER_MIN) * 60_000;
  const vale = a.online && a.esperaDesde !== null;
  if (!vale) return a.aberto ? { acao: 'fechar' } : { acao: 'nada' };
  if (!a.aberto) return { acao: 'abrir' };
  const desde = Math.max(a.aberto.inicio, a.esperaDesde!);
  if (a.agora - desde < limite) return { acao: 'nada' };
  if (a.aberto.passou30Em === null) return { acao: 'passou', avisar: a.aberto.avisadoEm === null };
  return a.aberto.avisadoEm === null ? { acao: 'passou', avisar: true } : { acao: 'nada' };
}

/** Só NÚMERO com o 55 do Brasil (só dígitos, 12 ou 13): grupo, e-mail ou texto são recusados. Aceita um número único ou JSON {slug: número}. */
export function destinoDaPresenca(raw: string | undefined, slug: string): string | null {
  const t = (raw ?? '').trim();
  if (!t) return null;
  let v: string = t;
  if (t.startsWith('{')) {
    try {
      const o = JSON.parse(t) as Record<string, unknown>;
      v = typeof o[slug] === 'string' ? (o[slug] as string).trim() : '';
    } catch {
      return null;
    }
  }
  return /^55[0-9]{10,11}$/.test(v) ? v : null;
}

export interface MensagemDaConversa {
  /** 0 = do paciente, 1 = da equipe/robô */
  tipo: number;
  privada: boolean;
  em: number;
  /** quem mandou (usuário do Chatwoot); null = paciente ou sistema */
  remetente: number | null;
}

export function mensagemDeRaw(raw: any): MensagemDaConversa | null {
  const tipo = raw?.message_type;
  const t = tipo === 'incoming' || tipo === 0 ? 0 : tipo === 'outgoing' || tipo === 1 ? 1 : null;
  const em = Number(raw?.created_at);
  if (t === null || !Number.isFinite(em)) return null;
  const sender = raw?.sender;
  const id = Number(sender?.id);
  const ehUsuario = String(sender?.type ?? '').toLowerCase() === 'user';
  return { tipo: t, privada: raw?.private === true, em: em < 1e12 ? em * 1000 : em, remetente: ehUsuario && Number.isInteger(id) && id > 0 ? id : null };
}

/**
 * Da conversa, no intervalo [de, ate): a pessoa `agente` respondeu? (atendida) e quanto o paciente esperou pela 1ª resposta DELA
 * (do 1º recado sem resposta até a resposta; resposta de outro, ou da Sofia, zera a espera e a conversa não conta para a 1ª resposta).
 */
export function respostaDaConversa(mensagens: readonly MensagemDaConversa[], agente: number, de: number, ate: number): { atendida: boolean; primeiraRespostaMs: number | null } {
  const ordem = [...mensagens].sort((a, b) => a.em - b.em);
  let pendente: number | null = null;
  let atendida = false;
  let primeira: number | null = null;
  for (const m of ordem) {
    if (m.privada) continue;
    if (m.tipo === 0) {
      if (pendente === null) pendente = m.em;
      continue;
    }
    // resposta pública da equipe/robô
    const minha = m.remetente === agente && m.em >= de && m.em < ate;
    if (minha) {
      atendida = true;
      if (primeira === null && pendente !== null) primeira = m.em - pendente;
    }
    pendente = null;
  }
  return { atendida, primeiraRespostaMs: primeira };
}

export interface LinhaDoResumo {
  nome: string;
  minOnline: number;
  minOfflineNoTurno: number;
  atendidas: number;
  /** média em minutos; null = nenhuma medida */
  primeiraRespostaMin: number | null;
  vezesSemResponder: number;
}

const horaMin = (min: number): string => (min >= 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${min} min`);

export function textoDoResumo(unidade: string, dia: string, linhas: readonly LinhaDoResumo[], parcial = false): string {
  const [, m, d] = dia.split('-');
  const cab = `Presença no CRM, ${unidade}, ${d}/${m}:`;
  if (!linhas.length) return `${cab} sem amostras hoje.`;
  const corpo = linhas.map(
    (l) =>
      `• ${l.nome}: online ${horaMin(l.minOnline)}; offline no turno ${horaMin(l.minOfflineNoTurno)}; ${l.atendidas} conversa${l.atendidas === 1 ? '' : 's'}; ` +
      `1ª resposta ${l.primeiraRespostaMin === null ? 'sem medida' : `${Math.round(l.primeiraRespostaMin)} min`}; ` +
      `${l.vezesSemResponder === 0 ? 'nenhuma vez' : `${l.vezesSemResponder} vez${l.vezesSemResponder === 1 ? '' : 'es'}`} online mais de ${LIMITE_SEM_RESPONDER_MIN} min sem responder.`,
  );
  return [cab, ...corpo, ...(parcial ? ['(conversas lidas até o teto: a 1ª resposta e as atendidas podem estar incompletas)'] : [])].join('\n');
}

export const textoDoAviso = (unidade: string, nome: string): string =>
  `Presença no CRM, ${unidade}: ${nome} está online há mais de ${LIMITE_SEM_RESPONDER_MIN} min e tem paciente esperando resposta.`;

// ── o ciclo ──────────────────────────────────────────────────────────────────────────────────────

export interface AmostraNova {
  agenteId: number;
  status: 'online' | 'offline';
  noTurno: boolean;
  esperando: boolean;
}

export interface PortasDaPresenca {
  membros(caixas: readonly number[]): Promise<Membro[]>;
  conversasEmEspera(caixas: readonly number[]): Promise<ConversaEmEspera[]>;
  turno(): Promise<number[]>;
  gravarAmostras(linhas: readonly AmostraNova[]): Promise<void>;
  episodioAberto(agente: number): Promise<EpisodioAberto | null>;
  abrirEpisodio(agente: number): Promise<void>;
  atualizarEpisodio(id: number, c: { passou30Em?: number; avisadoEm?: number; fim?: number }): Promise<void>;
  /** manda ao destino; false = não saiu */
  enviar(texto: string): Promise<boolean>;
  emHorario(): Promise<boolean>;
  agora(): number;
}

export interface ResultadoDaPresenca {
  motivo: 'fora-do-horario' | 'sem-membros' | 'ok';
  amostras: number;
  abertos: number;
  passaram: number;
  avisos: number;
  falhas: number;
}

export async function cicloPresenca(p: PortasDaPresenca, cfg: ConfigDoRodizio, modo: 'seco' | 'ligado', unidade: string, temDestino: boolean): Promise<ResultadoDaPresenca> {
  const r: ResultadoDaPresenca = { motivo: 'ok', amostras: 0, abertos: 0, passaram: 0, avisos: 0, falhas: 0 };
  if (!(await p.emHorario())) return { ...r, motivo: 'fora-do-horario' };
  const doRodizio = new Set(cfg.agentes.map((a) => a.id));
  const membros = (await p.membros(cfg.caixas)).filter((m) => doRodizio.has(m.id)); // gerente e gestão que são membros da caixa não entram
  if (!membros.length) return { ...r, motivo: 'sem-membros' };
  const conversas = await p.conversasEmEspera(cfg.caixas);
  const noTurno = new Set(await p.turno());
  const agora = p.agora();
  const linhas: AmostraNova[] = [];
  let envios = 0;
  for (const m of membros) {
    const espera = esperaMaisAntiga(conversas, m.id, noTurno.has(m.id));
    linhas.push({ agenteId: m.id, status: m.online ? 'online' : 'offline', noTurno: noTurno.has(m.id), esperando: m.online && espera !== null });
    try {
      let aberto = await p.episodioAberto(m.id);
      if (aberto && agora - aberto.inicio > EPISODIO_VELHO_MS) {
        // atravessou a noite ou o dia seguinte (o ciclo não roda fora do horário): não é o mesmo episódio, fecha e recomeça
        await p.atualizarEpisodio(aberto.id, { fim: agora });
        aberto = null;
      }
      const d = decidirEpisodio({ online: m.online, esperaDesde: espera, aberto, agora });
      if (d.acao === 'abrir') {
        await p.abrirEpisodio(m.id);
        r.abertos++;
      } else if (d.acao === 'fechar' && aberto) {
        await p.atualizarEpisodio(aberto.id, { fim: agora });
      } else if (d.acao === 'passou' && aberto) {
        if (aberto.passou30Em === null) {
          await p.atualizarEpisodio(aberto.id, { passou30Em: agora });
          r.passaram++;
        }
        if (d.avisar) {
          const texto = textoDoAviso(unidade, primeiroNome(m.nome, m.id));
          if (modo === 'seco' || !temDestino) {
            logger.info({ slug: cfg.slug, agente: m.id, modo, temDestino }, `${ID_PRESENCA}: ${modo === 'seco' ? '[SECO] mandaria' : 'sem destino, não mando'}: ${texto}`);
            // no seco ou sem destino o episódio fica marcado como avisado: o log não repete a cada ciclo nem sai aviso velho quando o destino entrar
            await p.atualizarEpisodio(aberto.id, { avisadoEm: agora });
          } else if (envios < MAX_ENVIOS_POR_CICLO) {
            envios++;
            if (await p.enviar(texto)) {
              await p.atualizarEpisodio(aberto.id, { avisadoEm: agora });
              r.avisos++;
            }
          }
        }
      }
    } catch (err) {
      r.falhas++;
      logger.warn({ err: String(err), slug: cfg.slug, agente: m.id }, `${ID_PRESENCA}: falhou num agente — sigo`);
    }
  }
  await p.gravarAmostras(linhas);
  r.amostras = linhas.length;
  logger.info({ slug: cfg.slug, modo, ...r }, `${ID_PRESENCA}: ciclo`);
  return r;
}

// ── o resumo das 20h ─────────────────────────────────────────────────────────────────────────────

export interface TotaisDoAgente {
  agenteId: number;
  amostrasOnline: number;
  amostrasOfflineNoTurno: number;
  vezesSemResponder: number;
}

export interface PortasDoResumo {
  /** nomes dos agentes das caixas (para o primeiro nome) */
  membros(caixas: readonly number[]): Promise<Membro[]>;
  totaisDoDia(inicio: number, fim: number): Promise<TotaisDoAgente[]>;
  /** conversas com atividade no intervalo, com dono; `truncada` = bateu o teto de páginas */
  conversasDoDia(caixas: readonly number[], inicio: number): Promise<{ lista: Array<{ id: number; donoId: number | null }>; truncada: boolean }>;
  mensagens(conversa: number): Promise<MensagemDaConversa[]>;
}

export async function montarResumo(p: PortasDoResumo, cfg: ConfigDoRodizio, inicio: number, fim: number): Promise<{ linhas: LinhaDoResumo[]; parcial: boolean }> {
  const totais = await p.totaisDoDia(inicio, fim);
  const nomes = new Map((await p.membros(cfg.caixas)).map((m) => [m.id, m.nome]));
  const { lista, truncada } = await p.conversasDoDia(cfg.caixas, inicio);
  const atendidas = new Map<number, number>();
  const respostas = new Map<number, number[]>();
  const ids = new Set(totais.map((t) => t.agenteId));
  let leituras = 0;
  let parcial = truncada;
  for (const c of lista) {
    if (leituras >= MAX_LEITURAS_DE_MENSAGENS) {
      parcial = true;
      break;
    }
    leituras++;
    try {
      // quem respondeu vem das mensagens (não do dono de hoje): conversa respondida sem dona, ou reatribuída depois, conta para quem respondeu
      const msgs = await p.mensagens(c.id);
      for (const id of ids) {
        const x = respostaDaConversa(msgs, id, inicio, fim);
        if (x.atendida) atendidas.set(id, (atendidas.get(id) ?? 0) + 1);
        if (x.primeiraRespostaMs !== null) respostas.set(id, [...(respostas.get(id) ?? []), x.primeiraRespostaMs]);
      }
    } catch (err) {
      parcial = true;
      logger.warn({ err: String(err), conversa: c.id }, `${ID_PRESENCA}: não consegui ler as mensagens de uma conversa — fica fora da média`);
    }
  }
  const linhas = totais
    .map((t): LinhaDoResumo => {
      const rs = respostas.get(t.agenteId) ?? [];
      return {
        nome: primeiroNome(nomes.get(t.agenteId) ?? '', t.agenteId),
        minOnline: t.amostrasOnline * MINUTOS_POR_AMOSTRA,
        minOfflineNoTurno: t.amostrasOfflineNoTurno * MINUTOS_POR_AMOSTRA,
        atendidas: atendidas.get(t.agenteId) ?? 0,
        primeiraRespostaMin: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length / 60_000 : null,
        vezesSemResponder: t.vezesSemResponder,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { linhas, parcial };
}

// ── portas reais ─────────────────────────────────────────────────────────────────────────────────

const lista = (r: any): any[] => (Array.isArray(r?.data?.payload) ? r.data.payload : Array.isArray(r?.payload) ? r.payload : []);

async function paginasDeConversas(ctx: ContextoChatwoot, caixa: number, status: 'open' | 'all', parar?: (pagina: any[]) => boolean): Promise<{ itens: any[]; truncada: boolean }> {
  const itens: any[] = [];
  for (let pg = 1; pg <= MAX_PAGINAS; pg++) {
    const l = lista(await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status, assignee_type: 'all', page: String(pg) }, baixa: true, origem: 'presenca' }));
    if (!l.length) return { itens, truncada: false };
    itens.push(...l.filter((c) => !ehDeSemente(c))); // semente da demonstração fora, DEPOIS de ler a página (o fim se decide pela página crua)
    if (parar?.(l)) return { itens, truncada: false };
    if (pg === MAX_PAGINAS) return { itens, truncada: true };
  }
  return { itens, truncada: true };
}

export function portasDoChatwoot(ctx: ContextoChatwoot): Pick<PortasDaPresenca, 'membros' | 'conversasEmEspera'> & Pick<PortasDoResumo, 'conversasDoDia' | 'mensagens'> {
  return {
    async membros(caixas) {
      const m = new Map<number, Membro>();
      for (const cx of caixas) for (const x of membrosHumanos(await chamar(ctx, 'GET', `inbox_members/${cx}`, { baixa: true, origem: 'presenca' }))) m.set(x.id, x);
      return [...m.values()];
    },
    async conversasEmEspera(caixas) {
      const todas: ConversaEmEspera[] = [];
      for (const cx of caixas) {
        const r = await paginasDeConversas(ctx, cx, 'open');
        // fail safe: lista cortada esconderia justamente as mais antigas; sem ela o ciclo não grava amostra nem fecha episódio
        if (r.truncada) throw new Error(`a caixa ${cx} tem mais conversas abertas que o teto de leitura (${MAX_PAGINAS} páginas)`);
        for (const raw of r.itens) {
          const c = conversaEmEsperaDeRaw(raw);
          if (c) todas.push(c);
        }
      }
      return todas;
    },
    async conversasDoDia(caixas, inicio) {
      const saida: Array<{ id: number; donoId: number | null }> = [];
      let truncada = false;
      for (const cx of caixas) {
        const r = await paginasDeConversas(ctx, cx, 'all', (pg) => pg.every((c) => Number(c?.last_activity_at) * 1000 < inicio));
        truncada ||= r.truncada;
        for (const raw of r.itens) {
          if (Number(raw?.last_activity_at) * 1000 < inicio) continue;
          const c = conversaEmEsperaDeRaw(raw);
          if (c) saida.push({ id: c.id, donoId: c.donoId });
        }
      }
      return { lista: saida, truncada };
    },
    async mensagens(conversa) {
      const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`, { baixa: true, origem: 'presenca' })) as { payload?: unknown[] } | null;
      return (Array.isArray(r?.payload) ? r.payload : []).map(mensagemDeRaw).filter((m): m is MensagemDaConversa => !!m);
    },
  };
}

// ── estado e worker ──────────────────────────────────────────────────────────────────────────────

export const estadoDaPresenca = (slug: string, e: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_PRESENCA, e.CRM_PRESENCA_SLUGS);

const diaLocal = (d: Date, tz: string): string => {
  const p = partesNoFuso(d, tz);
  return `${p.ano}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`;
};

/** Meia-noite do dia local de `d`, como instante UTC. */
function inicioDoDia(d: Date, tz: string): number {
  const p = partesNoFuso(d, tz);
  const comoUtc = Date.UTC(p.ano, p.mes - 1, p.dia, 0, 0, 0);
  const offset = Math.round((Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.min, p.seg) - d.getTime()) / 60_000);
  return comoUtc - offset * 60_000;
}

async function enviarAoDestino(destino: string, texto: string, e: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!e.EVOLUTION_ALERT_URL || !e.EVOLUTION_ALERT_HEADER || !e.EVOLUTION_ALERT_VALUE) {
    logger.warn(`${ID_PRESENCA}: falta a Evolution de EVOLUTION_ALERT_* — o aviso não sai`);
    return false;
  }
  const r = await enviarPelaEvolutionComResultado({ url: e.EVOLUTION_ALERT_URL, header: e.EVOLUTION_ALERT_HEADER, valor: e.EVOLUTION_ALERT_VALUE, numero: destino, texto });
  return r === 'ok' || r === 'incerto'; // «incerto» pode ter saído: não repete
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;
const avisouSemDestino = new Set<string>();
/** tentativas do resumo no ligado por unidade e dia: se o envio falha, não relê 150 conversas a cada 2 min */
const tentativasDoResumo = new Map<string, number>();
const MAX_TENTATIVAS_DO_RESUMO = 3;

export async function varrerPresenca(ctx: ContextoChatwoot, e: NodeJS.ProcessEnv = process.env): Promise<void> {
  const { configs } = lerConfigDoRodizio(e.CHATWOOT_RODIZIO_CONFIG);
  for (const cfg of configs.values()) {
    const modo = estadoDaPresenca(cfg.slug, e);
    if (modo === 'desligado' || !configDaUnidade(cfg.slug)) continue;
    const c = contextoDaUnidade(ctx, cfg.slug, e);
    if (!c) continue;
    try {
      const u = await prisma.unit.findUnique({
        where: { slug: cfg.slug },
        select: { name: true, spineEnabled: true, spineAgendaDays: true, spineAgendaStart: true, spineAgendaEnd: true, spineLunchStart: true, spineLunchEnd: true, spineDayHours: true, businessHoursTimezone: true, spineTimezone: true },
      });
      if (!u) continue;
      const tz = fusoDaUnidade({ businessHoursTimezone: u.businessHoursTimezone ?? undefined, spineTimezone: u.spineTimezone ?? undefined });
      const destino = destinoDaPresenca(e.CRM_PRESENCA_DESTINO, cfg.slug);
      if (!destino && !avisouSemDestino.has(cfg.slug)) {
        avisouSemDestino.add(cfg.slug);
        logger.warn({ slug: cfg.slug }, `${ID_PRESENCA}: CRM_PRESENCA_DESTINO ausente ou inválido (só número com 55, nunca grupo) — só coleto`);
      }
      const cw = portasDoChatwoot(c);
      const relogio = (): Relogio => {
        const p = partesNoFuso(new Date(), tz);
        return { diaSemana: new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay(), agoraMin: p.hora * 60 + p.min };
      };
      const portas: PortasDaPresenca = {
        ...cw,
        turno: async () => {
          const ponto = cfg.contaPonto && cfg.agentes.some((a) => a.ponto) ? await lerPontoDeHoje(cfg.contaPonto, diaLocal(new Date(), tz)).catch(() => null) : null;
          return quemEstaNoTurno(cfg.agentes, ponto, relogio(), cfg.intervaloMin).map((t) => t.id);
        },
        gravarAmostras: async (linhas) => {
          if (!linhas.length) return;
          await prisma.chatwootPresencaAmostra.createMany({ data: linhas.map((l) => ({ slug: cfg.slug, agenteId: l.agenteId, status: l.status, noTurno: l.noTurno, esperando: l.esperando })) });
        },
        episodioAberto: async (agente) => {
          const x = await prisma.chatwootPresencaEpisodio.findFirst({ where: { slug: cfg.slug, agenteId: agente, fim: null }, orderBy: { inicio: 'desc' } });
          return x ? { id: x.id, inicio: x.inicio.getTime(), passou30Em: x.passou30Em?.getTime() ?? null, avisadoEm: x.avisadoEm?.getTime() ?? null } : null;
        },
        abrirEpisodio: async (agente) => void (await prisma.chatwootPresencaEpisodio.create({ data: { slug: cfg.slug, agenteId: agente } })),
        atualizarEpisodio: async (id, d) =>
          void (await prisma.chatwootPresencaEpisodio.update({
            where: { id },
            data: { ...(d.passou30Em ? { passou30Em: new Date(d.passou30Em) } : {}), ...(d.avisadoEm ? { avisadoEm: new Date(d.avisadoEm) } : {}), ...(d.fim ? { fim: new Date(d.fim) } : {}) },
          })),
        enviar: (texto) => enviarAoDestino(destino!, texto, e),
        emHorario: async () => emHorarioDeAtendimento(u as HorarioDaUnidade, Date.now()),
        agora: () => Date.now(),
      };
      await cicloPresenca(portas, cfg, modo, u.name, !!destino);
      await resumoDasVinte(cfg, modo, u.name, tz, destino, cw);
    } catch (err) {
      logger.warn({ err: String(err), slug: cfg.slug }, `${ID_PRESENCA}: ciclo falhou — tento no próximo`);
    }
  }
}

/** o seco não grava marca: lembra em memória o dia em que já anotou, para não reler 150 conversas a cada ciclo */
const secoJaAnotou = new Set<string>();

/** Depois das 20h (hora da unidade), uma vez por dia por unidade (a marca fica em `unit_change_log`, que sobrevive a deploy; até 3 tentativas por dia se o envio falhar). */
async function resumoDasVinte(cfg: ConfigDoRodizio, modo: Estado, nome: string, tz: string, destino: string | null, cw: ReturnType<typeof portasDoChatwoot>): Promise<void> {
  const agora = new Date();
  if (partesNoFuso(agora, tz).hora < HORA_DO_RESUMO) return;
  const dia = diaLocal(agora, tz);
  const marca = `Presença: resumo de ${dia} (${ID_PRESENCA})`;
  if (modo === 'seco' && secoJaAnotou.has(`${cfg.slug}|${dia}`)) return;
  const unit = await prisma.unit.findUnique({ where: { slug: cfg.slug }, select: { id: true } });
  if (!unit) return;
  const jaFoi = await prisma.unitChangeLog.findFirst({ where: { unitId: unit.id, summary: marca }, select: { id: true } });
  if (jaFoi) return;
  if (modo === 'ligado') {
    const k = `${cfg.slug}|${dia}`;
    const n = tentativasDoResumo.get(k) ?? 0;
    if (n >= MAX_TENTATIVAS_DO_RESUMO) return;
    tentativasDoResumo.set(k, n + 1);
  }
  const inicio = inicioDoDia(agora, tz);
  const fim = agora.getTime();
  const portas: PortasDoResumo = {
    membros: cw.membros,
    conversasDoDia: cw.conversasDoDia,
    mensagens: cw.mensagens,
    totaisDoDia: async (de, ate) => {
      const am = await prisma.chatwootPresencaAmostra.findMany({ where: { slug: cfg.slug, em: { gte: new Date(de), lt: new Date(ate) } }, select: { agenteId: true, status: true, noTurno: true } });
      const ep = await prisma.chatwootPresencaEpisodio.findMany({ where: { slug: cfg.slug, passou30Em: { gte: new Date(de), lt: new Date(ate) } }, select: { agenteId: true } });
      const m = new Map<number, TotaisDoAgente>();
      const t = (id: number) => m.get(id) ?? (m.set(id, { agenteId: id, amostrasOnline: 0, amostrasOfflineNoTurno: 0, vezesSemResponder: 0 }), m.get(id)!);
      for (const a of am) {
        if (a.status === 'online') t(a.agenteId).amostrasOnline++;
        else if (a.noTurno) t(a.agenteId).amostrasOfflineNoTurno++;
      }
      for (const x of ep) t(x.agenteId).vezesSemResponder++;
      return [...m.values()];
    },
  };
  const { linhas, parcial } = await montarResumo(portas, cfg, inicio, fim);
  const texto = textoDoResumo(nome, dia, linhas, parcial);
  if (modo === 'seco' || !destino) {
    logger.info({ slug: cfg.slug, modo, temDestino: !!destino }, `${ID_PRESENCA}: ${modo === 'seco' ? '[SECO] mandaria o resumo' : 'sem destino, não mando o resumo'}: ${texto.replace(/\n/g, ' | ')}`);
    if (modo === 'seco') {
      secoJaAnotou.add(`${cfg.slug}|${dia}`);
      return;
    }
  }
  const saiu = !!destino && modo === 'ligado' ? await enviarAoDestino(destino, texto) : false;
  if (saiu || (modo === 'ligado' && !destino)) {
    await prisma.unitChangeLog.create({ data: { unitId: unit.id, category: 'config', summary: marca, details: saiu ? 'enviado' : 'sem destino (CRM_PRESENCA_DESTINO): não enviado', author: `automação ${ID_PRESENCA}` } });
  }
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerPresenca(ctx);
  } finally {
    rodando = false;
  }
}

export function startChatwootPresencaWorker(): void {
  if (timer) return;
  if (!process.env.CHATWOOT_RODIZIO_CONFIG?.trim()) return; // a lista de agentes, caixas e turno é a mesma do rodízio
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  setTimeout(() => void varrer(ctx), PRIMEIRA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_PRESENCA}: worker iniciado`);
}

export function stopChatwootPresencaWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
