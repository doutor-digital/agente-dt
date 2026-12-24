/**
 * Rodízio pelo turno no Chatwoot (pedido da Suzanne, 07/12/2026) — automação `chatwoot-rodizio`, por unidade.
 *
 * O problema medido em 07/12 (Parauapebas, caixa oficial): a distribuição automática NATIVA do Chatwoot só atribui a agente ONLINE.
 * Quem fecha o app cai para offline (auto_offline); só uma das meninas ficava online e levou 27 de 35 conversas. Com todas offline,
 * a conversa nova fica em «Não atribuídas» sem aviso.
 *
 * O que esta rede de segurança faz, a cada 2 min, DENTRO do horário de atendimento da unidade:
 *  - conversa ABERTA na caixa oficial, sem dono há mais de 5 min → atribui a quem está NO TURNO, o de MENOR carga (conversas abertas
 *    com dono; empate: quem recebeu há mais tempo, depois o id) + nota privada «Atribuída pelo rodízio do turno». Online ou offline no app não importa.
 *  - NÃO mexe: em conversa que já tem dona (humana ou não), em conversa com a IA pausada (etiqueta `ia-pausada`: alguém assumiu ou
 *    respondeu pelo celular) nem em conversa com a Sofia atendendo (`sofia-atendendo`); em conversa que não está «Aberta» (pendente,
 *    resolvida, adiada). Conversa que já tem dona NUNCA é redistribuída: o rodízio só decide a atribuição NOVA.
 *  - Ninguém no turno → não atribui (fica para a Sofia / «Pausadas», como hoje) e o ciclo diz isso no log.
 *
 * Atribuir NÃO muda a pausa da Sofia: a pausa é a etiqueta `ia-pausada` + o atributo `ia_pausada_por` (chatwoot-pausa.ts) e o
 * chatwoot-ia.ts não lê o dono da conversa para decidir se responde. O único efeito sobre a Sofia é a passagem à equipe, que
 * entrega à dona atual (`destinoDaPassagem`, chatwoot-porta.ts) — com dona do rodízio, a passagem vai para ela em vez de ir à gerente.
 * Por isso conversa com a Sofia atendendo fica de fora: ainda não é caso da equipe.
 *
 * QUEM ESTÁ NO TURNO (por agente, configurado em `CHATWOOT_RODIZIO_CONFIG`, nada pessoal no repositório):
 *  1. PONTO (Tiquetaque, já integrado): o agente tem um `ponto` (o id do colaborador no Tiquetaque, que não é nome nem documento).
 *     Número ÍMPAR de batidas hoje = entrou e ainda não saiu = no turno. Exatamente 2 batidas = no intervalo do almoço: segue no turno só
 *     se a última batida foi há menos de `intervaloMin` (90) min. 4 ou mais batidas pares = já saiu do dia. Sem batida = fora. Se a leitura do ponto FALHAR, cai para a escala.
 *  2. ESCALA fixa (`escala`: dias da semana 0–6 + início/fim «HH:MM» no fuso da unidade): vale para o agente SEM `ponto` ou quando o ponto não respondeu.
 *  Os usuários de sistema (o robô, o celular da unidade, o painel) NUNCA entram, mesmo que estejam na configuração.
 *
 * SECO («só no papel»): decide e anota (log + uma linha em `unit_change_log` por conversa), sem atribuir nem escrever nota. Teto por ciclo
 * (`MAX_ATRIBUICOES_POR_CICLO`) e idempotente: releitura da conversa logo antes de atribuir + memória das já tratadas.
 *
 * Exemplo de configuração (ids FICTÍCIOS):
 *   {"doutor-hernia-exemplo":{"caixas":[10],"contaPonto":"doutor-digital","agentes":[
 *     {"id":11,"ponto":"<id do colaborador no Tiquetaque>"},
 *     {"id":12,"escala":{"dias":[1,2,3,4,5],"inicio":"08:00","fim":"18:00"}}]}}
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contaChatwootDoAmbiente, contextoDaUnidade, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { espelhoNormalizado } from '../mcp-remoto/tiquetaque.js';
import { contasComChave } from './integracoes/chaves.js';
import { tiquetaqueGet } from './integracoes/tiquetaque.js';
import { emHorarioDeAtendimento, type HorarioDaUnidade } from './caixa-vigia.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { configDaUnidade } from './chatwoot-unidades.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { ehDeSemente } from './modo-demonstracao.js';

export const ID_RODIZIO = 'chatwoot-rodizio';
export const MAX_ATRIBUICOES_POR_CICLO = 10;
export const ESPERA_PADRAO_MIN = 5;
export const INTERVALO_PADRAO_MIN = 90;
export const IDADE_MAXIMA_PADRAO_H = 48;
/** o robô (Sofia e régua), o celular da unidade e o painel da Lia: usuários de sistema, nunca recebem conversa */
export const USUARIOS_DE_SISTEMA: readonly number[] = [2, 3, 7];
export const NOTA_RODIZIO = 'Atribuída pelo rodízio do turno';
const MAX_PAGINAS = 12;
const SWEEP_MS = 2 * 60_000;
const PRIMEIRA_MS = 240_000;
const VALIDADE_PONTO_MS = 90_000;
const LEMBRA_MS = 30 * 60_000;
/** no seco a conversa não muda de dono, então ela voltaria a cada ciclo: a anotação vale por mais tempo (uma linha no histórico por conversa) */
const LEMBRA_SECO_MS = 12 * 60 * 60_000;

// ── configuração (pura) ──────────────────────────────────────────────────────────────────────────

export interface Escala {
  dias: number[];
  inicio: string;
  fim: string;
}

export interface AgenteDoRodizio {
  id: number;
  /** id do colaborador no Tiquetaque */
  ponto?: string;
  escala?: Escala;
}

export interface ConfigDoRodizio {
  slug: string;
  caixas: number[];
  /** slug da unidade do painel de integrações que guarda o token do Tiquetaque */
  contaPonto?: string;
  agentes: AgenteDoRodizio[];
  esperaMin: number;
  intervaloMin: number;
  /** só entram conversas criadas há menos que isto: o estoque antigo sem dona NÃO é despejado de uma vez nas meninas do turno */
  idadeMaxHoras: number;
}

const minutos = (hhmm: unknown): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h > 23 || mi > 59 ? null : h * 60 + mi;
};

const inteiroPositivo = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/** `CHATWOOT_RODIZIO_CONFIG` (JSON por slug). Entrada inválida é descartada com o motivo; nunca lança. */
export function lerConfigDoRodizio(raw: string | undefined): { configs: Map<string, ConfigDoRodizio>; avisos: string[] } {
  const configs = new Map<string, ConfigDoRodizio>();
  const avisos: string[] = [];
  if (!raw?.trim()) return { configs, avisos };
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return { configs, avisos: ['CHATWOOT_RODIZIO_CONFIG não é JSON válido'] };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { configs, avisos: ['CHATWOOT_RODIZIO_CONFIG precisa ser um objeto {slug: {...}}'] };
  for (const [slug, v] of Object.entries(obj as Record<string, any>)) {
    const caixas = (Array.isArray(v?.caixas) ? v.caixas : []).map(inteiroPositivo).filter((n: number | null): n is number => n !== null);
    if (!caixas.length) {
      avisos.push(`${slug}: sem caixas`);
      continue;
    }
    const agentes: AgenteDoRodizio[] = [];
    for (const a of Array.isArray(v?.agentes) ? v.agentes : []) {
      const id = inteiroPositivo(a?.id);
      if (!id) {
        avisos.push(`${slug}: agente sem id válido`);
        continue;
      }
      if (USUARIOS_DE_SISTEMA.includes(id)) {
        avisos.push(`${slug}: o usuário ${id} é de sistema e foi ignorado`);
        continue;
      }
      if (agentes.some((x) => x.id === id)) continue;
      const ponto = typeof a?.ponto === 'string' && a.ponto.trim() ? a.ponto.trim() : undefined;
      let escala: Escala | undefined;
      if (a?.escala) {
        const dias = (Array.isArray(a.escala.dias) ? a.escala.dias : []).filter((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6) as number[];
        const i = minutos(a.escala.inicio);
        const f = minutos(a.escala.fim);
        if (dias.length && i !== null && f !== null && f > i) escala = { dias, inicio: String(a.escala.inicio), fim: String(a.escala.fim) };
        else avisos.push(`${slug}: escala do agente ${id} inválida`);
      }
      if (!ponto && !escala) {
        avisos.push(`${slug}: o agente ${id} não tem nem ponto nem escala válidos`);
        continue;
      }
      agentes.push({ id, ponto, escala });
    }
    if (!agentes.length) {
      avisos.push(`${slug}: sem agentes`);
      continue;
    }
    const espera = Number(v?.esperaMin);
    const intervalo = Number(v?.intervaloMin);
    const idade = Number(v?.idadeMaxHoras);
    configs.set(slug, {
      slug,
      caixas: [...new Set<number>(caixas)],
      contaPonto: typeof v?.contaPonto === 'string' && v.contaPonto.trim() ? v.contaPonto.trim() : undefined,
      agentes,
      esperaMin: Number.isFinite(espera) && espera >= 1 && espera <= 120 ? espera : ESPERA_PADRAO_MIN,
      intervaloMin: Number.isFinite(intervalo) && intervalo >= 0 && intervalo <= 240 ? intervalo : INTERVALO_PADRAO_MIN,
      idadeMaxHoras: Number.isFinite(idade) && idade >= 1 && idade <= 720 ? idade : IDADE_MAXIMA_PADRAO_H,
    });
  }
  return { configs, avisos };
}

// ── quem está no turno (puro) ────────────────────────────────────────────────────────────────────

/**
 * Ponto: ímpar = entrou e não saiu; EXATAMENTE 2 batidas (entrada + saída para o almoço) = intervalo, ainda no turno se a última foi há menos de `intervaloMin`;
 * 4 ou mais batidas pares = já bateu a saída do dia (fora); sem batida = fora.
 */
export function noTurnoPeloPonto(batidas: readonly string[], agoraMin: number, intervaloMin: number): boolean {
  const validas = batidas.map(minutos).filter((m): m is number => m !== null);
  if (!validas.length) return false;
  if (validas.length % 2 === 1) return true;
  if (validas.length !== 2) return false;
  return agoraMin - validas[validas.length - 1]! < intervaloMin;
}

export function noTurnoPelaEscala(e: Escala, diaSemana: number, agoraMin: number): boolean {
  const i = minutos(e.inicio);
  const f = minutos(e.fim);
  if (i === null || f === null || !e.dias.includes(diaSemana)) return false;
  return agoraMin >= i && agoraMin < f;
}

export interface Relogio {
  diaSemana: number;
  agoraMin: number;
}

/** `pontoHoje` = batidas de hoje por colaborador do Tiquetaque; null = o ponto não respondeu (cai para a escala). */
export function quemEstaNoTurno(
  agentes: readonly AgenteDoRodizio[],
  pontoHoje: ReadonlyMap<string, readonly string[]> | null,
  r: Relogio,
  intervaloMin = INTERVALO_PADRAO_MIN,
): Array<{ id: number; fonte: 'ponto' | 'escala' }> {
  const saida: Array<{ id: number; fonte: 'ponto' | 'escala' }> = [];
  for (const a of agentes) {
    if (USUARIOS_DE_SISTEMA.includes(a.id)) continue;
    if (a.ponto && pontoHoje) {
      if (noTurnoPeloPonto(pontoHoje.get(a.ponto) ?? [], r.agoraMin, intervaloMin)) saida.push({ id: a.id, fonte: 'ponto' });
      continue;
    }
    if (a.escala && noTurnoPelaEscala(a.escala, r.diaSemana, r.agoraMin)) saida.push({ id: a.id, fonte: 'escala' });
  }
  return saida;
}

/** Menor carga; empate: quem recebeu há mais tempo (menor `ultima`); depois o id. */
export function escolherAgente(noTurno: readonly number[], carga: ReadonlyMap<number, number>, ultima: ReadonlyMap<number, number>): number | null {
  if (!noTurno.length) return null;
  return [...noTurno].sort((a, b) => (carga.get(a) ?? 0) - (carga.get(b) ?? 0) || (ultima.get(a) ?? 0) - (ultima.get(b) ?? 0) || a - b)[0]!;
}

// ── a conversa ───────────────────────────────────────────────────────────────────────────────────

export interface ConversaDoRodizio {
  id: number;
  status: string;
  donoId: number | null;
  etiquetas: string[];
  /** instante de criação, em ms */
  criadaEm: number;
}

export function conversaDoRodizioDeRaw(raw: any): ConversaDoRodizio | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const dono = Number(raw?.meta?.assignee?.id ?? raw?.assignee_id);
  const criada = Number(raw?.created_at);
  return {
    id,
    status: String(raw?.status ?? ''),
    donoId: Number.isInteger(dono) && dono > 0 ? dono : null,
    etiquetas: Array.isArray(raw?.labels) ? raw.labels.map(String) : [],
    criadaEm: Number.isFinite(criada) ? (criada < 1e12 ? criada * 1000 : criada) : 0,
  };
}

/** Pode receber dono do rodízio agora? Aberta, sem dono, sem pausa, sem a Sofia atendendo, esperando há mais de `esperaMin` min e criada há no máximo `idadeMaxHoras` h. */
export function elegivel(c: ConversaDoRodizio, agora: number, esperaMin: number, idadeMaxHoras = IDADE_MAXIMA_PADRAO_H): boolean {
  if (c.status !== 'open' || c.donoId !== null) return false;
  if (c.etiquetas.includes(ETIQUETA_PAUSA) || c.etiquetas.includes(ETIQUETA_SOFIA_ATENDENDO)) return false;
  if (!c.criadaEm) return false;
  const idade = agora - c.criadaEm;
  return idade > esperaMin * 60_000 && idade <= idadeMaxHoras * 3_600_000;
}

// ── o ciclo ──────────────────────────────────────────────────────────────────────────────────────

export interface PortasDoRodizio {
  /** conversas ABERTAS e sem dono da caixa */
  semDono(caixa: number): Promise<ConversaDoRodizio[]>;
  /** conversas abertas COM dono, por agente (todas as caixas pedidas somadas) */
  carga(caixas: readonly number[]): Promise<Map<number, number>>;
  /** a conversa como está AGORA (releitura antes de gravar) */
  conversa(id: number): Promise<ConversaDoRodizio | null>;
  atribuir(id: number, agente: number): Promise<void>;
  nota(id: number, texto: string): Promise<void>;
  /** batidas de hoje por colaborador do ponto; null = indisponível */
  pontoHoje(conta: string): Promise<Map<string, string[]> | null>;
  relogio(): Relogio;
  /** a unidade está dentro do horário de atendimento? */
  emHorario(): Promise<boolean>;
  /** uma linha no histórico da unidade (`unit_change_log`) */
  registrar(resumo: string): Promise<void>;
  agora(): number;
}

export interface EstadoDoRodizio {
  /** conversa → até quando vale ter sido tratada (atribuída ou anotada no seco): idempotência entre ciclos */
  tratadas: Map<number, number>;
  /** agente → quando recebeu a última; desempate do round robin */
  ultima: Map<number, number>;
}
export const novoEstadoDoRodizio = (): EstadoDoRodizio => ({ tratadas: new Map(), ultima: new Map() });

export interface ResultadoDoRodizio {
  motivo: 'fora-do-horario' | 'sem-conversa' | 'ninguem-no-turno' | 'ok';
  candidatas: number;
  atribuidas: number;
  anotadasNoSeco: number;
  falhas: number;
  noTurno: number;
}

export async function cicloRodizio(p: PortasDoRodizio, cfg: ConfigDoRodizio, modo: 'seco' | 'ligado', est: EstadoDoRodizio): Promise<ResultadoDoRodizio> {
  const r: ResultadoDoRodizio = { motivo: 'ok', candidatas: 0, atribuidas: 0, anotadasNoSeco: 0, falhas: 0, noTurno: 0 };
  if (!(await p.emHorario())) return { ...r, motivo: 'fora-do-horario' };
  const agora = p.agora();
  for (const [id, ate] of est.tratadas) if (agora > ate) est.tratadas.delete(id);
  const lembrar = () => p.agora() + (modo === 'seco' ? LEMBRA_SECO_MS : LEMBRA_MS);

  const candidatas: ConversaDoRodizio[] = [];
  for (const caixa of cfg.caixas) {
    for (const c of await p.semDono(caixa)) {
      if (elegivel(c, agora, cfg.esperaMin, cfg.idadeMaxHoras) && !est.tratadas.has(c.id) && !candidatas.some((x) => x.id === c.id)) candidatas.push(c);
    }
  }
  r.candidatas = candidatas.length;
  if (!candidatas.length) return { ...r, motivo: 'sem-conversa' };
  candidatas.sort((a, b) => a.criadaEm - b.criadaEm);

  const ponto = cfg.contaPonto && cfg.agentes.some((a) => a.ponto) ? await p.pontoHoje(cfg.contaPonto).catch(() => null) : null;
  const turno = quemEstaNoTurno(cfg.agentes, ponto, p.relogio(), cfg.intervaloMin);
  r.noTurno = turno.length;
  if (!turno.length) {
    logger.info({ slug: cfg.slug, candidatas: r.candidatas }, `${ID_RODIZIO}: ninguém no turno — não atribuo (fica para a Sofia / Pausadas)`);
    return { ...r, motivo: 'ninguem-no-turno' };
  }
  const fonteDe = new Map(turno.map((t) => [t.id, t.fonte]));
  const carga = await p.carga(cfg.caixas);
  const recusaram = new Set<number>();

  for (const c of candidatas) {
    if (r.atribuidas + r.anotadasNoSeco >= MAX_ATRIBUICOES_POR_CICLO) break;
    let feito = false;
    while (!feito) {
      const agente = escolherAgente(turno.map((t) => t.id).filter((id) => !recusaram.has(id)), carga, est.ultima);
      if (agente === null) break;
      try {
        if (modo === 'seco') {
          logger.info({ slug: cfg.slug, conversa: c.id, agente, fonte: fonteDe.get(agente), modo }, `${ID_RODIZIO}: [SECO] atribuiria`);
          await p.registrar(`[SECO] Rodízio atribuiria a conversa #${c.id} ao agente ${agente} (turno pelo ${fonteDe.get(agente)}; ${carga.get(agente) ?? 0} abertas)`).catch(() => undefined);
          r.anotadasNoSeco++;
        } else {
          let viva: ConversaDoRodizio | null;
          try {
            viva = await p.conversa(c.id); // idempotência: alguém pode ter assumido nesse meio tempo
          } catch (err) {
            r.falhas++; // falha de leitura/rede: pula a conversa, não penaliza agente
            logger.warn({ err: String(err), slug: cfg.slug, conversa: c.id }, `${ID_RODIZIO}: não consegui reler a conversa — pulo`);
            break;
          }
          if (!viva || !elegivel(viva, p.agora(), cfg.esperaMin, cfg.idadeMaxHoras)) {
            est.tratadas.set(c.id, lembrar());
            feito = true;
            continue;
          }
          try {
            await p.atribuir(c.id, agente);
          } catch (err) {
            recusaram.add(agente); // o Chatwoot recusou este agente (ex.: não é membro da caixa): tenta o próximo, só neste ciclo
            throw err;
          }
          r.atribuidas++;
          await p.nota(c.id, NOTA_RODIZIO).catch((err) => logger.warn({ err: String(err), conversa: c.id }, `${ID_RODIZIO}: atribuí mas a nota falhou`));
          await p.registrar(`Rodízio atribuiu a conversa #${c.id} ao agente ${agente} (turno pelo ${fonteDe.get(agente)})`).catch(() => undefined);
        }
        carga.set(agente, (carga.get(agente) ?? 0) + 1);
        est.ultima.set(agente, p.agora());
        est.tratadas.set(c.id, lembrar());
        feito = true;
      } catch (err) {
        r.falhas++;
        logger.warn({ err: String(err), slug: cfg.slug, conversa: c.id, agente }, `${ID_RODIZIO}: falhou — tento outro agente`);
      }
    }
  }
  logger.info({ slug: cfg.slug, modo, ...r }, `${ID_RODIZIO}: ciclo`);
  return r;
}

// ── portas reais ─────────────────────────────────────────────────────────────────────────────────

const lista = (r: any): any[] => (Array.isArray(r?.data?.payload) ? r.data.payload : Array.isArray(r?.payload) ? r.payload : []);

export function portasDoChatwoot(ctx: ContextoChatwoot, extra: Pick<PortasDoRodizio, 'pontoHoje' | 'relogio' | 'emHorario' | 'registrar'>): PortasDoRodizio {
  const paginas = async (caixa: number, assignee_type: 'unassigned' | 'assigned'): Promise<any[]> => {
    const todas: any[] = [];
    for (let pg = 1; pg <= MAX_PAGINAS; pg++) {
      const r = await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status: 'open', assignee_type, page: String(pg) }, baixa: true, origem: 'rodizio' });
      const l = lista(r);
      if (!l.length) break;
      todas.push(...l.filter((c) => !ehDeSemente(c))); // semente da demonstração fora, DEPOIS de ler a página (o fim se decide pela página crua)
      if (pg === MAX_PAGINAS) logger.warn({ caixa, assignee_type }, `${ID_RODIZIO}: a caixa tem mais conversas que o teto de leitura (${MAX_PAGINAS} páginas) — a carga pode estar subestimada`);
    }
    return todas;
  };
  return {
    ...extra,
    async semDono(caixa) {
      return (await paginas(caixa, 'unassigned')).map(conversaDoRodizioDeRaw).filter((c): c is ConversaDoRodizio => !!c);
    },
    async carga(caixas) {
      const m = new Map<number, number>();
      for (const cx of caixas) {
        for (const raw of await paginas(cx, 'assigned')) {
          const c = conversaDoRodizioDeRaw(raw);
          if (c?.donoId) m.set(c.donoId, (m.get(c.donoId) ?? 0) + 1);
        }
      }
      return m;
    },
    async conversa(id) {
      return conversaDoRodizioDeRaw(await chamar(ctx, 'GET', `conversations/${id}`));
    },
    async atribuir(id, agente) {
      await chamar(ctx, 'POST', `conversations/${id}/assignments`, { corpo: { assignee_id: agente } });
    },
    async nota(id, texto) {
      await chamar(ctx, 'POST', `conversations/${id}/messages`, { corpo: { content: texto, message_type: 'outgoing', private: true } });
    },
    agora: () => Date.now(),
  };
}

/** Batidas de hoje por colaborador, lidas do espelho do Tiquetaque (só GET). Cache curto; null = não deu para ler. */
let cachePonto: { conta: string; dia: string; em: number; v: Map<string, string[]> } | null = null;
export async function lerPontoDeHoje(conta: string, hoje: string, agora = Date.now()): Promise<Map<string, string[]> | null> {
  if (cachePonto && cachePonto.conta === conta && cachePonto.dia === hoje && agora - cachePonto.em < VALIDADE_PONTO_MS) return cachePonto.v;
  try {
    const c = (await contasComChave('tiquetaque')).find((x) => x.slug === conta);
    if (!c) return null;
    const v = new Map<string, string[]>();
    for (let pg = 1; pg <= 20; pg++) {
      const r = (await tiquetaqueGet<{ _items?: any[] | null; _meta?: { total?: number; max_results?: number } | null }>(c.unitId, c.chave, '/timesheets', { start_date: hoje, end_date: hoje, max_results: 100, page: pg })) ?? {};
      const itens = Array.isArray(r._items) ? r._items : [];
      for (const it of itens) {
        const e = espelhoNormalizado(it);
        if (e) v.set(e.id, e.dias.find((d) => d.data === hoje)?.batidas ?? []);
      }
      const total = r._meta?.total == null ? NaN : Number(r._meta.total);
      const tam = Number(r._meta?.max_results) || 100;
      if (!itens.length || (Number.isFinite(total) ? pg * tam >= total : itens.length < tam)) break;
    }
    cachePonto = { conta, dia: hoje, em: agora, v };
    return v;
  } catch (err) {
    logger.warn({ err: String(err) }, `${ID_RODIZIO}: não consegui ler o ponto — uso a escala`);
    return null;
  }
}

// ── estado e worker ──────────────────────────────────────────────────────────────────────────────

export const estadoDoRodizio = (slug: string, e: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_RODIZIO, e.CHATWOOT_RODIZIO_SLUGS);

let timer: NodeJS.Timeout | null = null;
let rodando = false;
const estados = new Map<string, EstadoDoRodizio>();

export async function varrerRodizio(ctx: ContextoChatwoot, e: NodeJS.ProcessEnv = process.env): Promise<void> {
  const { configs, avisos } = lerConfigDoRodizio(e.CHATWOOT_RODIZIO_CONFIG);
  for (const a of avisos) logger.warn(`${ID_RODIZIO}: configuração — ${a}`);
  for (const cfg of configs.values()) {
    const modo = estadoDoRodizio(cfg.slug, e);
    if (modo === 'desligado' || !configDaUnidade(cfg.slug)) continue;
    const c = contextoDaUnidade(ctx, cfg.slug, e);
    if (!c) {
      logger.warn({ slug: cfg.slug }, `${ID_RODIZIO}: sem token/URL do Chatwoot — pulo`);
      continue;
    }
    try {
      const u = await prisma.unit.findUnique({
        where: { slug: cfg.slug },
        select: { id: true, spineEnabled: true, spineAgendaDays: true, spineAgendaStart: true, spineAgendaEnd: true, spineLunchStart: true, spineLunchEnd: true, spineDayHours: true, businessHoursTimezone: true, spineTimezone: true },
      });
      if (!u) continue;
      const tz = fusoDaUnidade({ businessHoursTimezone: u.businessHoursTimezone ?? undefined, spineTimezone: u.spineTimezone ?? undefined });
      const relogio = (): Relogio => {
        const p = partesNoFuso(new Date(), tz);
        return { diaSemana: new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay(), agoraMin: p.hora * 60 + p.min };
      };
      const hojeLocal = () => {
        const p = partesNoFuso(new Date(), tz);
        return `${p.ano}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`;
      };
      const portas = portasDoChatwoot(c, {
        pontoHoje: (conta) => lerPontoDeHoje(conta, hojeLocal()),
        relogio,
        emHorario: async () => emHorarioDeAtendimento(u as HorarioDaUnidade, Date.now()),
        registrar: async (resumo) => {
          await prisma.unitChangeLog.create({ data: { unitId: u.id, category: 'config', summary: resumo.slice(0, 300), author: `automação ${ID_RODIZIO}` } });
        },
      });
      let est = estados.get(cfg.slug);
      if (!est) estados.set(cfg.slug, (est = novoEstadoDoRodizio()));
      await cicloRodizio(portas, cfg, modo, est);
    } catch (err) {
      logger.warn({ err: String(err), slug: cfg.slug }, `${ID_RODIZIO}: ciclo falhou — tento no próximo`);
    }
  }
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerRodizio(ctx);
  } finally {
    rodando = false;
  }
}

export function startChatwootRodizioWorker(): void {
  if (timer) return;
  if (!process.env.CHATWOOT_RODIZIO_CONFIG?.trim()) return; // sem configuração não há o que rodar
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  setTimeout(() => void varrer(ctx), PRIMEIRA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_RODIZIO}: worker iniciado`);
}

export function stopChatwootRodizioWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
