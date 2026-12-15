/**
 * «digitando…» e «online» do paciente no CRM Atende (15/12/2026), SÓ nas conversas do número NÃO oficial (a caixa que a Evolution alimenta).
 *
 * Como chega: a Evolution manda `PRESENCE_UPDATE` no MESMO webhook que já nos avisa de leitura (`/api/public/evolution/lida`, ver `chatwoot-lida.ts`) quando o evento
 * entra na lista de eventos da instância (configuração da Evolution, feita à mão: o código nunca mexe nela). Aqui o aviso vira o estado da CONVERSA (digitando,
 * gravando áudio, online), guardado só em memória e com validade curta; a tela (`chatwoot-wa-presenca-ui.ts`) pergunta a `GET /api/public/wa/presenca` e desenha.
 * O Chatwoot nunca é escrito: só LÊ (achar a conversa pelo telefone, o mesmo caminho do «lida»).
 *
 * Cuidados (cada um tem teste):
 *  - NASCE DESLIGADO: só vale nas contas de `CHATWOOT_WA_PRESENCA_CONTAS` (ids separados por vírgula). Fora delas o aviso é ignorado sem tocar no Chatwoot.
 *  - Só a instância de uma caixa conhecida; a conta e a conversa saem da CAIXA (nunca de outra unidade). Grupo e `@lid` (sem telefone) ficam de fora, só contados.
 *  - O estado tem VALIDADE (digitando/gravando 12 s, online 90 s) e expira sozinho: um aviso perdido nunca deixa «digitando…» preso. `offline` apaga na hora.
 *  - Achar a conversa gasta 3 leituras no Chatwoot: o resultado fica guardado (3 min, renovado enquanto o paciente dá sinal e até 10 min; «sem conversa» 15 s, dobrando até 2 min) e há um teto de buscas novas por minuto POR CONTA. Só «digitando» e «gravando» abrem busca nova; online/paused/offline só usam o que já está guardado.
 *  - Só contagem no log (nunca telefone, nome nem texto): `evolution-presenca: resumo` a cada 5 min com atividade — é com ele que se prova se a Evolution entrega o «digitando» sem pedido de inscrição.
 */
import { logger } from './logger.js';
import { INSTANCIA_CAIXA, contaDaCaixa } from './chatwoot-unidades.js';
import { chaveDoTelefone, portaDaLidaDaCaixa, type Alvo } from './chatwoot-lida.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';

export type EstadoDePresenca = 'digitando' | 'gravando' | 'online' | 'offline';

/** As contas do Chatwoot com a presença ligada. Vazio/ausente (padrão) = desligada em todas. A MESMA lista vale para o webhook, a rota e a tela. */
export function contasDaPresencaWa(env: NodeJS.ProcessEnv = process.env): number[] {
  return [...new Set(String(env.CHATWOOT_WA_PRESENCA_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

export const VALIDADE_MS: Readonly<Record<Exclude<EstadoDePresenca, 'offline'>, number>> = { digitando: 12_000, gravando: 12_000, online: 90_000 };
// curtos de propósito: o paciente que volta abre OUTRA conversa na mesma caixa, e o alvo guardado seria o da velha (a busca nova custa 3 leituras, e há teto por minuto)
const ALVO_VALE_MS = 3 * 60_000;
// o «sem conversa» é CURTO: o lead novo que acabou de escrever pode ainda não ter conversa na 1ª tentativa, e o 1º «digitando» dele não pode ficar 2 min escondido
const SEM_CONVERSA_VALE_MS = 15_000;
const SEM_CONVERSA_TETO_MS = 2 * 60_000;
const RENOVA_ATE_MS = 10 * 60_000;
/** o teto de conversas guardadas no mapa de estados (o vencido sai primeiro; passando disso sai o mais antigo) */
export const MAX_CONVERSAS_NO_MAPA = 2000;
const BUSCAS_NOVAS_POR_MINUTO = 8;

// ── o aviso da Evolution (puro) ───────────────────────────────────────────────────────────────

export interface AvisoDePresenca {
  instancia: string;
  /** só dígitos, com o 55 */
  telefone: string;
  estado: EstadoDePresenca;
}

export interface LeituraDoAviso {
  avisos: AvisoDePresenca[];
  descartes: { grupo: number; soLid: number; semEstado: number };
}

const ESTADO_DA_EVOLUTION: Readonly<Record<string, EstadoDePresenca>> = {
  composing: 'digitando',
  recording: 'gravando',
  available: 'online',
  paused: 'online', // parou de digitar: continua com a conversa aberta
  unavailable: 'offline',
};

/** O corpo do webhook (`PRESENCE_UPDATE`) → os avisos de conversa individual. Qualquer outro evento devolve vazio. Aceita `data` objeto ou lista. */
export function avisosDePresenca(corpo: any): LeituraDoAviso {
  const saida: LeituraDoAviso = { avisos: [], descartes: { grupo: 0, soLid: 0, semEstado: 0 } };
  const evento = String(corpo?.event ?? '').toLowerCase().replace(/_/g, '.');
  const instancia = String(corpo?.instance ?? '').trim();
  if (evento !== 'presence.update' || !instancia) return saida;
  const itens: any[] = Array.isArray(corpo?.data) ? corpo.data : [corpo?.data];
  for (const d of itens) {
    const presencas = d?.presences && typeof d.presences === 'object' ? (d.presences as Record<string, any>) : {};
    for (const [jid, p] of Object.entries(presencas)) {
      const estado = ESTADO_DA_EVOLUTION[String(p?.lastKnownPresence ?? '').toLowerCase()];
      if (!estado) {
        saida.descartes.semEstado++;
        continue;
      }
      if (/@(?:g\.us|broadcast)$/.test(jid) || /@(?:g\.us|broadcast)$/.test(String(d?.id ?? ''))) {
        saida.descartes.grupo++;
        continue;
      }
      if (!/@s\.whatsapp\.net$/.test(jid)) {
        saida.descartes.soLid++;
        continue;
      }
      const telefone = jid.split('@')[0]!.replace(/\D/g, '');
      if (telefone.length < 10) {
        saida.descartes.soLid++;
        continue;
      }
      saida.avisos.push({ instancia, telefone, estado });
    }
  }
  return saida;
}

// ── o estado por conversa (memória) ───────────────────────────────────────────────────────────

export type EstadoVivo = Exclude<EstadoDePresenca, 'offline'>;

export class PresencaPorConversa {
  private readonly m = new Map<string, { estado: EstadoVivo; ate: number }>();

  registrar(conta: number, conversa: number, estado: EstadoDePresenca, agora: number): void {
    const k = `${conta}:${conversa}`;
    if (estado === 'offline') {
      this.m.delete(k);
      return;
    }
    this.m.delete(k); // reinserir leva a chave ao fim: o mais antigo é o MENOS recentemente atualizado
    if (this.m.size >= MAX_CONVERSAS_NO_MAPA) {
      for (const [kk, v] of this.m) if (v.ate <= agora) this.m.delete(kk);
      while (this.m.size >= MAX_CONVERSAS_NO_MAPA) this.m.delete(this.m.keys().next().value as string); // ainda cheio: sai o mais antigo
    }
    this.m.set(k, { estado, ate: agora + VALIDADE_MS[estado] });
  }

  /** conversa → estado, só o que ainda vale; o vencido sai da memória. */
  vivas(conta: number, agora: number): Record<string, EstadoVivo> {
    const r: Record<string, EstadoVivo> = {};
    for (const [k, v] of this.m) {
      if (v.ate <= agora) {
        this.m.delete(k);
        continue;
      }
      const [c, conversa] = k.split(':');
      if (Number(c) === conta) r[conversa!] = v.estado;
    }
    return r;
  }

  limpar(): void {
    this.m.clear();
  }
}

export const presencas = new PresencaPorConversa();

// ── achar a conversa (com guarda) ─────────────────────────────────────────────────────────────

export interface PortaDaPresenca {
  /** a conversa (e o contato) do telefone na caixa, ou null */
  alvo(caixa: number, telefone: string): Promise<Alvo | null>;
}

interface Guardado {
  alvo: Alvo | null;
  ate: number;
  /** quando a conversa foi ACHADA (o cache renovado pelo uso nunca passa de 10 min dela: o paciente pode ter aberto outra conversa) */
  achadoEm: number;
  /** buscas seguidas sem conversa (o «sem conversa» dobra: 15 s, 30 s, 60 s, até 2 min) */
  negativas: number;
}

export interface MemoriaDaPresenca {
  alvos: Map<string, Guardado>;
  emVoo: Map<string, Promise<Alvo | null>>;
  /** as buscas novas do último minuto, POR CONTA (a conta que mais fala não gasta a vez das outras) */
  buscas: Map<number, number[]>;
}
export const novaMemoriaDaPresenca = (): MemoriaDaPresenca => ({ alvos: new Map(), emVoo: new Map(), buscas: new Map() });

/**
 * `'limite'` = o teto de buscas novas por minuto DESTA CONTA acabou (o aviso é descartado; o próximo, do mesmo telefone, tenta de novo).
 * `'sem-cache'` = `soCache` e a conversa não está guardada (não abre busca nova).
 */
export async function acharConversa(porta: PortaDaPresenca, mem: MemoriaDaPresenca, caixa: number, telefone: string, agora: number, o: { conta?: number; soCache?: boolean; relogio?: () => number } = {}): Promise<Alvo | null | 'limite' | 'sem-cache'> {
  const chave = `${caixa}:${chaveDoTelefone(telefone) ?? telefone}`;
  const g = mem.alvos.get(chave);
  if (g && g.ate > agora) return g.alvo;
  const andando = mem.emVoo.get(chave);
  if (andando) return andando;
  if (o.soCache) return 'sem-cache';
  const conta = o.conta ?? 0;
  const recentes = (mem.buscas.get(conta) ?? []).filter((t) => agora - t < 60_000);
  if (recentes.length >= BUSCAS_NOVAS_POR_MINUTO) {
    mem.buscas.set(conta, recentes);
    return 'limite';
  }
  mem.buscas.set(conta, [...recentes, agora]);
  if (mem.alvos.size > 500) mem.alvos.clear();
  const p = porta
    .alvo(caixa, telefone)
    .then((alvo) => {
      // a validade conta do relógio de DEPOIS da busca (ela pode ter levado segundos)
      const t = o.relogio ? o.relogio() : agora;
      const negativas = alvo ? 0 : (g?.negativas ?? 0) + 1;
      const vale = alvo ? ALVO_VALE_MS : Math.min(SEM_CONVERSA_TETO_MS, SEM_CONVERSA_VALE_MS * 2 ** (negativas - 1));
      mem.alvos.set(chave, { alvo, ate: t + vale, achadoEm: t, negativas });
      return alvo;
    })
    .finally(() => mem.emVoo.delete(chave));
  mem.emVoo.set(chave, p);
  return p; // falha do Chatwoot não fica guardada: quem chamou trata, o próximo aviso tenta de novo
}

/** Há sinal vivo deste paciente: segura a conversa achada no cache (até 10 min depois de achada) para o «offline» e o «online» seguintes não perderem o alvo. */
export function renovarAlvo(mem: MemoriaDaPresenca, caixa: number, telefone: string, agora: number, ateMs: number): void {
  const g = mem.alvos.get(`${caixa}:${chaveDoTelefone(telefone) ?? telefone}`);
  if (g?.alvo && agora - g.achadoEm < RENOVA_ATE_MS && g.ate < ateMs) g.ate = ateMs;
}

// ── contadores para o log (só números) ────────────────────────────────────────────────────────

const zerar = () => ({ digitando: 0, gravando: 0, online: 0, offline: 0, grupo: 0, soLid: 0, semEstado: 0, semConversa: 0, limite: 0, semCache: 0, atrasado: 0, guardados: 0, foraDaLista: 0 });
let contadores = zerar();
let ultimoResumo = 0;
const RESUMO_A_CADA_MS = 5 * 60_000;

function resumir(agora: number): void {
  if (!ultimoResumo) ultimoResumo = agora;
  if (agora - ultimoResumo < RESUMO_A_CADA_MS) return;
  const c = contadores;
  contadores = zerar();
  ultimoResumo = agora;
  if (Object.values(c).some((n) => n > 0)) logger.info(c, 'evolution-presenca: resumo');
}

/** Só para teste. */
export function _esquecerAPresenca(): void {
  presencas.limpar();
  contadores = zerar();
  ultimoResumo = 0;
}
export const _contadoresDaPresenca = (): ReturnType<typeof zerar> => ({ ...contadores });

// ── o webhook ─────────────────────────────────────────────────────────────────────────────────

export interface DepsDaPresenca {
  env: NodeJS.ProcessEnv;
  agora(): number;
  porta(caixa: number): PortaDaPresenca | null;
  mem: MemoriaDaPresenca;
  loja: PresencaPorConversa;
}

const memoriaPadrao = novaMemoriaDaPresenca();
export const depsPadrao = (): DepsDaPresenca => ({ env: process.env, agora: Date.now, // só `origem` (a conta no log do Chatwoot); NÃO vai pelo freio de fundo: a fila dele é a da régua/CAPI/agenda, e o «digitando» dura 12 s
  porta: (caixa) => portaDaLidaDaCaixa(caixa, process.env, { origem: 'wa-presenca' }), mem: memoriaPadrao, loja: presencas });

/** A conta do Chatwoot da caixa: número, a do ambiente (`null` na unidade sem conta própria) ou `undefined` (caixa sem unidade válida: recusa). */
function contaDaCaixaDaPresenca(caixa: number, env: NodeJS.ProcessEnv): number | undefined {
  const c = contaDaCaixa(caixa);
  if (typeof c === 'number') return c;
  if (c === null) return contaChatwootDoAmbiente(env)?.conta;
  return undefined;
}

/**
 * Trata o corpo de um webhook da Evolution. Nunca lança. Devolve quantos estados guardou (para o teste).
 * Chamado DEPOIS de a chave do webhook já ter sido conferida (`lidaEvolutionHandler`); responde nada: o Evolution já recebeu o 200.
 */
export async function registrarPresencaDoWebhook(corpo: unknown, deps?: DepsDaPresenca): Promise<number> {
  try {
    const d = deps ?? depsPadrao();
    if (!contasDaPresencaWa(d.env).length) return 0; // desligado (padrão): nem lê o corpo
    const leitura = avisosDePresenca(corpo);
    const { avisos, descartes } = leitura;
    if (!avisos.length && !descartes.grupo && !descartes.soLid && !descartes.semEstado) return 0;
    const agora = d.agora();
    contadores.grupo += descartes.grupo;
    contadores.soLid += descartes.soLid;
    contadores.semEstado += descartes.semEstado;
    let guardados = 0;
    for (const a of avisos) {
      const caixa = INSTANCIA_CAIXA[a.instancia];
      if (!caixa) continue;
      const conta = contaDaCaixaDaPresenca(caixa, d.env);
      if (conta === undefined || !contasDaPresencaWa(d.env).includes(conta)) {
        contadores.foraDaLista++;
        continue;
      }
      contadores[a.estado]++;
      const porta = d.porta(caixa);
      if (!porta) continue;
      try {
        // só «digitando»/«gravando» abrem busca nova no Chatwoot (3 leituras); online, paused e offline só usam a conversa já guardada
        const alvo = await acharConversa(porta, d.mem, caixa, a.telefone, agora, { conta, relogio: d.agora, soCache: a.estado !== 'digitando' && a.estado !== 'gravando' });
        if (alvo === 'limite') contadores.limite++;
        else if (alvo === 'sem-cache') contadores.semCache++;
        else if (!alvo) contadores.semConversa++;
        else {
          const depois = d.agora();
          // a busca demorou tanto que o «digitando» já passou (a validade dele é de 12 s): não se mostra um estado velho
          if ((a.estado === 'digitando' || a.estado === 'gravando') && depois - agora > VALIDADE_MS.digitando / 2) contadores.atrasado++;
          else {
            d.loja.registrar(conta, alvo.conversa, a.estado, depois);
            renovarAlvo(d.mem, caixa, a.telefone, depois, depois + VALIDADE_MS.online + 10_000);
            contadores.guardados++;
            guardados++;
          }
        }
      } catch (err) {
        logger.warn({ status: (err as { status?: number })?.status ?? null, erro: (err as Error)?.name ?? 'Error' }, 'evolution-presenca: não achei a conversa (ignorado)');
      }
    }
    resumir(agora);
    return guardados;
  } catch (err) {
    logger.warn({ erro: (err as Error)?.name ?? 'Error' }, 'evolution-presenca: aviso ignorado');
    return 0;
  }
}
