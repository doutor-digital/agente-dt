/**
 * «A resposta segurada não pode sumir sem a equipe saber.»
 *
 * Quando o paciente escreve de novo enquanto a Sofia responde, a resposta velha é SEGURADA e o turno seguinte responde as duas mensagens.
 * Medido em 08/12/2026 (30 dias): 2.119 seguradas; 65 (3,1%) ficaram sem nenhuma entrega em 60 min. O turno seguinte nunca demora (terminou em até
 * 1,4 min nos 65 casos; p99 de entrega 1,8 min), então o que falta NÃO é «entregar depois de N minutos»: em 48 dos 65 (74%) o turno seguinte já tinha
 * rodado e uma pessoa ou uma regra o parou de propósito (IA pausada 21, trava no envio 14, equipe falou 7, etapa que a Sofia não atende 6). Só 17
 * (0,8%) são perda possível (a Sofia calou 6, falha de envio 4, cadeia 4, reinício 3). Reenviar a resposta velha contrariaria uma decisão humana, e 1 em 6
 * seguradas cita dia ou hora que pode já ter passado. Por isso esta chave NUNCA entrega nada ao paciente: ela deixa a equipe SABER.
 *
 * CHAVE `resposta-segurada-nao-some` (por unidade; env `RESPOSTA_SEGURADA_NAO_SOME_SLUGS`, padrão DESLIGADA):
 *  - `desligado` → como sempre: nada é lido, nenhum passo é gravado, o Kommo não é tocado;
 *  - `seco`      → só registra `🧪 … avisaria (nota | nota + tarefa) — motivo`; o Kommo não é tocado;
 *  - `ligado`    → quando o turno termina sem entregar nada ao paciente e havia uma resposta segurada sem entrega, deixa uma NOTA INTERNA no cartão com o
 *                  que a Sofia tinha pronto e por que não saiu; abre uma TAREFA para a recepção só quando NÃO foi uma pessoa ou regra que parou
 *                  (a Sofia calou, o envio falhou, erro no turno).
 *
 * Onde a resposta segurada mora: no passo `⏭ Resposta segurada…` de `execution_steps` (payload `reply`, `mensagemId`), gravado no instante da segurada. É o mesmo
 * lugar de onde a recuperação do start já a restaura; sem tabela nova. A memória do processo (`entrega-falha.ts`) continua só para o prompt do turno seguinte.
 *
 * O texto que entra na nota passa por `verificarSaida` (a segurada do caminho antigo acontece ANTES da barreira de entrega): se a verificação
 * acusar, a nota sai SEM o texto. A nota é INTERNA (só a equipe lê, o paciente não vê) e nunca leva texto do paciente. Este arquivo não envia mensagem ao paciente.
 */
import type { Unit } from '@prisma/client';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { marcadoEm } from './aviso-dedupe.js';
import { liberarClaim, reivindicarComCerteza } from './dedup-cache.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { REGRA_SEM_RESPOSTA_TAREFA, REGRA_TAREFA_TURNO_PERDIDO } from './sem-resposta-worker.js';
import { verificarSaida } from './verificar-saida.js';
import { VALIDADE_MS } from '../agent/entrega-falha.js';
import { emSimulacao } from '../simulacao/contexto.js';
import { createKommoClient } from '../services/kommo.service.js';
import { TraceRecorder, syncRecorderSequence } from '../agent/trace-recorder.js';

export const ID_SEGURADA_NAO_SOME = 'resposta-segurada-nao-some';

export function seguradaNaoSomeEstado(slug: string, raw: string | undefined = process.env.RESPOSTA_SEGURADA_NAO_SOME_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_SEGURADA_NAO_SOME, raw);
}

/** O começo dos passos: o indicador (`scripts/medicao-segurada-sem-entrega.sql`) casa por estes prefixos. */
export const TITULO_SECO_SEGURADA = '🧪 resposta-segurada-nao-some (só no papel)';
export const TITULO_NOTA_SEGURADA = '📝 Resposta segurada sem entrega — nota deixada no cartão';
export const TITULO_TAREFA_SEGURADA = '📌 Resposta segurada sem entrega — tarefa aberta para a recepção';
export const TITULO_NADA_SEGURADA = '📝 Resposta segurada sem entrega — o aviso à equipe NÃO saiu';

/** Prefixo dos passos de segurada (os dois caminhos): `⏭ Resposta segurada` e `⏭ Resposta segurada no envio`. */
export const PREFIXO_DA_SEGURADA = '⏭ Resposta segurada';

/** Por que o turno seguinte terminou sem entregar nada ao paciente. */
export type MotivoDoSilencio =
  // uma pessoa ou uma regra parou de propósito: só NOTA
  | 'ia_pausada'
  | 'equipe_falou'
  | 'etapa_nao_liberada'
  | 'fora_do_horario'
  | 'turno_pulado'
  | 'trava_no_envio'
  | 'passagem_calada'
  | 'sofia_passou_para_equipe'
  // ninguém decidiu parar: NOTA e TAREFA
  | 'sofia_calou'
  | 'resposta_bloqueada'
  | 'resposta_sem_texto'
  | 'falha_de_envio'
  | 'erro_do_turno';

/** Motivos em que NINGUÉM decidiu parar: a recepção também recebe uma tarefa. */
export const MOTIVOS_SEM_DECISAO_HUMANA: ReadonlySet<MotivoDoSilencio> = new Set(['sofia_calou', 'resposta_bloqueada', 'resposta_sem_texto', 'falha_de_envio', 'erro_do_turno']);

const PORQUE: Record<MotivoDoSilencio, string> = {
  ia_pausada: 'a IA está pausada neste cartão',
  equipe_falou: 'a equipe já estava falando com o paciente',
  etapa_nao_liberada: 'o cartão está numa etapa em que a Sofia não atende',
  fora_do_horario: 'a mensagem nova chegou fora do horário de atendimento',
  turno_pulado: 'a Sofia não atende este cartão agora',
  trava_no_envio: 'a equipe pausou o cartão ou falou com o paciente enquanto a Sofia respondia',
  passagem_calada: 'a Sofia passou o atendimento para a equipe e esta unidade pede que o paciente não seja avisado',
  sofia_passou_para_equipe: 'a Sofia passou o atendimento para a equipe neste turno',
  sofia_calou: 'a Sofia não escreveu resposta à mensagem seguinte do paciente',
  resposta_bloqueada: 'a resposta seguinte foi barrada pela verificação de segurança',
  resposta_sem_texto: 'a resposta seguinte não tinha texto (só emoji ou símbolos) e não foi enviada',
  falha_de_envio: 'o envio da resposta seguinte falhou',
  erro_do_turno: 'houve um erro ao preparar a resposta seguinte',
};

/** A marca que a Sofia grava ao PULAR um turno (`ia_decision`) → o motivo. Marca que não conhecemos vale `turno_pulado` (regra: só nota). */
export function motivoDoTurnoPulado(iaDecision: unknown): MotivoDoSilencio {
  const d = typeof iaDecision === 'string' ? iaDecision : '';
  if (d === '__paused__' || d === '__paused_by_unit__' || d === '__paused_by_stage__') return 'ia_pausada';
  if (d === '__paused_by_team__') return 'equipe_falou';
  if (d === '__stage_not_allowed__') return 'etapa_nao_liberada';
  if (d === '__out_of_hours__') return 'fora_do_horario';
  return 'turno_pulado';
}

export interface SeguradaPendente {
  /** O id do passo `⏭ Resposta segurada…`: a marca de «já avisei» é por ele. */
  stepId: string;
  /** Quando foi segurada. */
  em: Date;
  /** O que a Sofia tinha pronto (escrito por ela; texto do paciente nunca entra aqui). */
  reply: string;
}

/** Teto do texto de cada resposta na nota e de respostas por nota (uma rajada longa não vira um muro de texto). */
export const MAX_CHARS_POR_RESPOSTA = 400;
export const MAX_RESPOSTAS_NA_NOTA = 3;

const TEXTO_RETIDO = 'a Sofia tinha uma resposta pronta que não saiu; o texto foi retido pela verificação interna';

/** O trecho que vai à nota: verificado por `verificarSaida` e cortado. `null` = a verificação acusou (a nota sai sem o texto). */
export function trechoDaNota(reply: string): string | null {
  const texto = (reply ?? '').replace(/\s+/g, ' ').trim();
  if (!texto) return null;
  if (!verificarSaida(texto).ok) return null;
  return texto.length > MAX_CHARS_POR_RESPOSTA ? `${texto.slice(0, MAX_CHARS_POR_RESPOSTA).trimEnd()}…` : texto;
}

/** A nota interna do cartão. Pura. `retidas` = quantas respostas a verificação reteve (o passo grava o número). */
export function montarNota(motivo: MotivoDoSilencio, respostas: readonly string[]): { texto: string; retidas: number } {
  const ultimas = respostas.slice(-MAX_RESPOSTAS_NA_NOTA);
  let retidas = 0;
  const linhas: string[] = [];
  for (const r of ultimas) {
    const t = trechoDaNota(r);
    if (t === null) {
      retidas++;
      linhas.push(`• (${TEXTO_RETIDO})`);
    } else {
      linhas.push(`• "${t}"`);
    }
  }
  const plural = ultimas.length > 1;
  const texto =
    `🤖 ${plural ? 'RESPOSTAS DA SOFIA QUE NÃO CHEGARAM' : 'RESPOSTA DA SOFIA QUE NÃO CHEGOU'} AO PACIENTE — ${PORQUE[motivo]}. ` +
    `O paciente escreveu de novo enquanto ${plural ? 'elas eram preparadas' : 'ela era preparada'}, e ${plural ? 'elas ficaram' : 'ela ficou'} sem sair. ` +
    `Veja a conversa e confira se ele já foi atendido.\n${linhas.join('\n')}`;
  return { texto, retidas };
}

/** `notaOk`: a nota com o texto foi gravada no cartão? A tarefa só diz «o texto está na nota» quando isso é verdade. */
export function montarTarefa(slug: string, nome: string | null, motivo: MotivoDoSilencio, notaOk: boolean): string {
  const quem = nome ? ` · ${nome}` : '';
  const onde = notaOk ? 'O texto que ela tinha pronto está na nota do cartão.' : 'A nota com o texto NÃO pôde ser gravada no cartão: veja a conversa.';
  return `VER CONVERSA · ${slug}${quem} · o paciente escreveu de novo e a resposta que a Sofia tinha pronta não chegou a ele (${PORQUE[motivo]}). Abrir a conversa e responder. ${onde}`;
}

/**
 * O motivo de um turno que NÃO foi pulado e terminou sem entregar nada ao paciente. Pura.
 *  - trava no envio: a pausa/equipe falou enquanto a Sofia respondia; o «handoff calado» (unidade pede passagem sem aviso ao paciente) tem texto próprio;
 *  - sem resposta: a própria Sofia pausou neste turno (passou para a equipe: decisão dela, só nota) ou ela calou (sem decisão: tarefa);
 *  - resposta barrada: a verificação de saída acusou (`vazou`) ou a resposta não tinha palavra nenhuma (só emoji: `semPalavra`);
 *  - o resto: o envio falhou.
 */
export function motivoDoFimDoTurno(a: { travaDoEnvio: string | null | undefined; passagemCalada: boolean; temResposta: boolean; vazou: boolean; semPalavra: boolean; pausouSozinha: boolean }): MotivoDoSilencio {
  if (a.travaDoEnvio) return a.passagemCalada ? 'passagem_calada' : 'trava_no_envio';
  if (!a.temResposta) return a.pausouSozinha ? 'sofia_passou_para_equipe' : 'sofia_calou';
  if (a.vazou) return 'resposta_bloqueada';
  if (a.semPalavra) return 'resposta_sem_texto';
  return 'falha_de_envio';
}
// ── dependências (trocáveis no teste; a suíte roda sem banco e sem Kommo) ────────────────────────────────────────────────────────────────

export interface DepsDaSegurada {
  agora: () => number;
  /** Ids de TODAS as unidades da mesma conta do Kommo (comercial e resgate dividem o cartão); só a própria quando não há conta. */
  unidadesDaConta: (unit: Unit) => Promise<string[]>;
  /** As respostas seguradas deste paciente que nenhuma resposta entregue cobriu, mais antigas primeiro. */
  seguradasPendentes: (unit: Unit, leadId: number, agora: number, unitIds: string[]) => Promise<SeguradaPendente[]>;
  /** Reivindicação ATÔMICA no banco (INSERT … ON CONFLICT): dois turnos quase simultâneos não ganham os dois. `incerto` = o banco não respondeu. */
  reivindicar: (escopo: string, id: string, ttlMs: number) => Promise<'ganhou' | 'perdeu' | 'incerto'>;
  liberar: (escopo: string, id: string) => Promise<void>;
  /** Quando a regra foi marcada em QUALQUER das unidades (a marca da recuperação de turnos e a do «sem resposta» são por unidade). */
  marcadaEm: (unitIds: string[], leadId: number, regra: string) => Promise<Date | null>;
  /** Devolve `false` se o Kommo não confirmou. */
  criarNota: (unit: Unit, leadId: number, texto: string) => Promise<boolean>;
  /** `montar(nome)`: o texto da tarefa (o nome vem do cartão no Kommo; null se não deu para ler). Devolve `false` se o Kommo não confirmou. */
  criarTarefa: (unit: Unit, leadId: number, montar: (nome: string | null) => string) => Promise<boolean>;
}

const HORA = 60 * 60_000;

/** Quantas respostas a conferência de uma unidade pode ler/avisar de uma vez. */
const MAX_PENDENTES_LIDAS = 10;

export const DEPS_DA_SEGURADA_PADRAO: DepsDaSegurada = {
  agora: () => Date.now(),
  async unidadesDaConta(unit) {
    if (!unit.kommoSubdomain) return [unit.id];
    const ids = (await prisma.unit.findMany({ where: { kommoSubdomain: unit.kommoSubdomain }, select: { id: true } })).map((u) => u.id);
    return ids.length ? ids : [unit.id];
  },
  async seguradasPendentes(unit, leadId, agora, unitIds) {
    // A última resposta que CHEGOU ao paciente (nota interna não conta): o que foi segurado antes dela já foi coberto por ela.
    const ultimas = await prisma.message.findMany({
      where: { role: 'assistant', traceId: { not: null }, conversation: { unitId: { in: unitIds }, leadId: String(leadId) } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { createdAt: true, meta: true },
    });
    const entregue = ultimas.find((m) => ((m.meta ?? {}) as Record<string, unknown>).via !== 'lead_note');
    const piso = new Date(agora - VALIDADE_MS);
    const desde = entregue && entregue.createdAt > piso ? entregue.createdAt : piso;
    const passos = await prisma.executionStep.findMany({
      where: {
        kind: 'THINKING',
        title: { startsWith: PREFIXO_DA_SEGURADA },
        createdAt: { gt: desde },
        trace: { unitId: { in: unitIds }, leadId: String(leadId) },
      },
      orderBy: { createdAt: 'asc' },
      take: MAX_PENDENTES_LIDAS,
      select: { id: true, createdAt: true, payload: true },
    });
    const r: SeguradaPendente[] = [];
    for (const p of passos) {
      const reply = ((p.payload ?? {}) as { reply?: unknown }).reply;
      if (typeof reply === 'string' && reply.trim()) r.push({ stepId: p.id, em: p.createdAt, reply });
    }
    return r;
  },
  reivindicar: (escopo, id, ttlMs) => reivindicarComCerteza(escopo, id, ttlMs),
  liberar: (escopo, id) => liberarClaim(escopo, id),
  async marcadaEm(unitIds, leadId, regra) {
    const datas = await Promise.all(unitIds.map((u) => marcadoEm(u, leadId, regra)));
    const validas = datas.filter((d): d is Date => d !== null);
    return validas.length ? new Date(Math.max(...validas.map((d) => d.getTime()))) : null;
  },
  async criarNota(unit, leadId, texto) {
    const criada = await createKommoClient(unit).addLeadNote(leadId, texto);
    return !!criada;
  },
  async criarTarefa(unit, leadId, montar) {
    const kommo = createKommoClient(unit);
    let nome: string | null = null;
    let responsavel: number | undefined;
    try {
      const lead = await kommo.getLead(leadId);
      nome = lead?.name?.trim() || null;
      responsavel = lead?.responsible_user_id || undefined;
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'segurada-nao-some: sem o cartão para achar nome e responsável — a tarefa vai pelo padrão da unidade');
    }
    const criada = await kommo.createTask({ leadId, text: montar(nome), completeAt: Math.floor(Date.now() / 1000) + HORA / 1000, responsibleUserId: responsavel });
    return !!criada;
  },
};

// ── a regra ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** No seco, a mesma segurada não vira dois «avisaria»: lembra por 2 h quais já registrou (a contagem do indicador não infla). Em memória: um deploy zera. */
const secoJaRegistrou = new Map<string, number>();
const VALIDADE_DO_SECO_MS = 2 * HORA;
const VARRER_ACIMA_DE = 2_000;
/** Só para teste. */
export function _limparSegurada(): void {
  secoJaRegistrou.clear();
}

/**
 * As reivindicações são ATÔMICAS no banco (tabela `message_claims`, INSERT … ON CONFLICT) e valem pela CONTA do Kommo, não pela unidade: unidades irmãs
 * (comercial e resgate) dividem o cartão, e dois turnos quase simultâneos do mesmo cartão não podem gerar duas notas nem duas tarefas.
 *  - nota: uma por segurada (o id do passo é único na rede), por 24 h;
 *  - tarefa: uma por cartão a cada 2 h.
 */
export const ESCOPO_NOTA_SEGURADA = 'segurada-nota';
export const ESCOPO_TAREFA_SEGURADA = 'segurada-tarefa';
export const chaveDaTarefa = (unit: Pick<Unit, 'id' | 'kommoSubdomain'>, leadId: number): string => `${unit.kommoSubdomain || unit.id}:${leadId}`;

export interface AvisoDaSegurada {
  estado: Estado;
  motivo: MotivoDoSilencio;
  /** quantas respostas seguradas sem entrega havia */
  pendentes: number;
  nota: boolean;
  tarefa: boolean;
}

/** O fim do prazo: quando `expirou`, o aviso não escreve mais nada (nem passo no trace, que a esta altura já pode estar fechado, nem nota). */
export interface SinalDePrazo {
  expirou: boolean;
}

export interface EntradaDoAviso {
  unit: Unit;
  leadId: number;
  motivo: MotivoDoSilencio;
  recorder: { step(p: { kind: 'THINKING' | 'ERROR'; title: string; payload?: unknown }): Promise<unknown> };
  /** Trocáveis no teste. */
  estado?: Estado;
  deps?: DepsDaSegurada;
  prazo?: SinalDePrazo;
}

/**
 * O turno terminou SEM entregar nada ao paciente: havia resposta segurada que ninguém entregou? Então a equipe fica sabendo.
 * Chave desligada: sai antes de qualquer leitura. NUNCA lança e nunca envia nada ao paciente.
 */
export async function avisarSeguradaSemEntrega(a: EntradaDoAviso): Promise<AvisoDaSegurada | null> {
  const estado = a.estado ?? seguradaNaoSomeEstado(a.unit.slug);
  if (estado === 'desligado') return null;
  // Simulador da clínica: o cartão da simulação não existe no Kommo e nada pode tocá-lo.
  if (emSimulacao()) return null;
  const deps = a.deps ?? DEPS_DA_SEGURADA_PADRAO;
  const { unit, leadId, motivo } = a;
  if (!(leadId > 0)) return null;
  const acabou = (): boolean => a.prazo?.expirou === true;
  const registrar = async (p: { kind: 'THINKING' | 'ERROR'; title: string; payload?: unknown }): Promise<void> => {
    if (acabou()) return; // o prazo estourou: o trace pode já estar fechado
    await a.recorder.step(p).catch(() => undefined);
  };
  try {
    const agora = deps.agora();
    const unitIds = await deps.unidadesDaConta(unit);
    const todas = await deps.seguradasPendentes(unit, leadId, agora, unitIds);
    if (todas.length === 0 || acabou()) return null;
    const querTarefa = MOTIVOS_SEM_DECISAO_HUMANA.has(motivo);

    if (estado === 'seco') {
      if (secoJaRegistrou.size > VARRER_ACIMA_DE) for (const [k, v] of secoJaRegistrou) if (agora - v > VALIDADE_DO_SECO_MS) secoJaRegistrou.delete(k);
      const novas = todas.filter((s) => !secoJaRegistrou.has(s.stepId) || agora - (secoJaRegistrou.get(s.stepId) ?? 0) > VALIDADE_DO_SECO_MS);
      if (novas.length === 0) return null;
      for (const s of novas) secoJaRegistrou.set(s.stepId, agora);
      const { retidas } = montarNota(motivo, novas.map((s) => s.reply));
      await registrar({
        kind: 'THINKING',
        title: `${TITULO_SECO_SEGURADA}: avisaria (${querTarefa ? 'nota + tarefa' : 'nota'}) — ${PORQUE[motivo]}`,
        payload: { leadId, estado, motivo, acao: querTarefa ? 'nota+tarefa' : 'nota', pendentes: novas.length, retidasPelaVerificacao: retidas },
      });
      return { estado, motivo, pendentes: novas.length, nota: true, tarefa: querTarefa };
    }

    // ligado: só as que ainda não geraram nota. A reivindicação é ATÔMICA: se outro turno (ou a unidade irmã) já pegou, esta não repete.
    const novas: SeguradaPendente[] = [];
    for (const s of todas) {
      const r = await deps.reivindicar(ESCOPO_NOTA_SEGURADA, s.stepId, 24 * HORA);
      if (r === 'ganhou') novas.push(s);
      else if (r === 'incerto') logger.warn({ unit: unit.slug, leadId, stepId: s.stepId }, 'segurada-nao-some: o banco não confirmou a reivindicação — sem aviso desta vez (evita nota em dobro)');
    }
    if (novas.length === 0) return null;
    const soltarNotas = (): Promise<unknown> => Promise.all(novas.map((s) => deps.liberar(ESCOPO_NOTA_SEGURADA, s.stepId).catch(() => undefined)));
    if (acabou()) {
      await soltarNotas();
      return null;
    }

    const { texto, retidas } = montarNota(motivo, novas.map((s) => s.reply));
    let nota = false;
    try {
      nota = await deps.criarNota(unit, leadId, texto);
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'segurada-nao-some: a nota no cartão falhou (a segurada fica sem aviso)');
    }
    // o Kommo não aceitou: devolve a reivindicação, o próximo turno sem entrega tenta de novo
    if (!nota) await soltarNotas();

    let tarefa = false;
    if (querTarefa && !acabou()) tarefa = await abrirTarefa(a, deps, unitIds, novas, agora, nota);

    await registrar({
      kind: nota ? 'THINKING' : 'ERROR',
      title: nota ? TITULO_NOTA_SEGURADA : TITULO_NADA_SEGURADA,
      payload: { leadId, estado, motivo, pendentes: novas.length, nota, tarefa, retidasPelaVerificacao: retidas },
    });
    if (tarefa) await registrar({ kind: 'THINKING', title: TITULO_TAREFA_SEGURADA, payload: { leadId, motivo } });
    return { estado, motivo, pendentes: novas.length, nota, tarefa };
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId, motivo }, 'segurada-nao-some: falhou — o turno segue como sempre');
    return null;
  }
}

/** A tarefa da recepção, sem duplicar o que já cobre o paciente: a da recuperação de turnos, a do «sem resposta» e a de entrega falha (de QUALQUER unidade da conta) valem. */
async function abrirTarefa(a: EntradaDoAviso, deps: DepsDaSegurada, unitIds: string[], novas: SeguradaPendente[], agora: number, notaOk: boolean): Promise<boolean> {
  const { unit, leadId, motivo } = a;
  const chave = chaveDaTarefa(unit, leadId);
  try {
    const primeira = novas[0]!.em.getTime();
    const regras: Array<[string, number | null]> = [
      [REGRA_TAREFA_TURNO_PERDIDO, primeira],
      [REGRA_SEM_RESPOSTA_TAREFA, primeira],
      // aviso de entrega falha: vale por si só nas últimas 2 h (a falha acabou de acontecer neste turno)
      ...(motivo === 'falha_de_envio' ? ([['entrega_falhou', null]] as Array<[string, number | null]>) : []),
    ];
    for (const [regra, aPartirDe] of regras) {
      const em = await deps.marcadaEm(unitIds, leadId, regra);
      // uma tarefa criada DEPOIS da primeira segurada e ainda dentro de 2 h já cobre o paciente
      if (em && agora - em.getTime() < 2 * HORA && (aPartirDe === null || em.getTime() >= aPartirDe)) return false;
    }
    // por último, a reivindicação atômica: uma tarefa por cartão a cada 2 h, também entre unidades irmãs
    if ((await deps.reivindicar(ESCOPO_TAREFA_SEGURADA, chave, 2 * HORA)) !== 'ganhou') return false;
    let criada = false;
    try {
      criada = await deps.criarTarefa(unit, leadId, (nome) => montarTarefa(unit.slug, nome, motivo, notaOk));
    } finally {
      if (!criada) await deps.liberar(ESCOPO_TAREFA_SEGURADA, chave).catch(() => undefined);
    }
    return criada;
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'segurada-nao-some: a tarefa para a recepção falhou');
    return false;
  }
}

/**
 * Dá um prazo à chamada: o aviso nunca atrasa o fim do turno por mais que isto. Estourou o prazo, o `sinal` é marcado e o aviso para de escrever
 * (passo no trace, nota, tarefa): a promessa continua rodando, mas sem tocar em nada. Devolve `null` se estourou.
 */
export async function comPrazo<T>(fazer: (sinal: SinalDePrazo) => Promise<T>, ms = 8_000): Promise<T | null> {
  const sinal: SinalDePrazo = { expirou: false };
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fazer(sinal),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          sinal.expirou = true;
          resolve(null);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * O turno foi PULADO (pausa, equipe falou, etapa, fora do horário…) ou QUEBROU: quem chama é `processAgent` / o `catch` do turno, depois que o trace fechou.
 * Lê a marca que o turno gravou (`ia_decision`) para dizer o motivo e grava o passo no próprio trace do turno. Chave desligada: sai antes de ler o banco. NUNCA lança.
 */
export async function avisarSeguradaDoTurnoPulado(a: {
  unit: Unit;
  leadId: number;
  traceId: string;
  isChatMessage?: boolean;
  estado?: Estado;
  deps?: DepsDaSegurada;
  lerDecisao?: (traceId: string) => Promise<unknown>;
  recorder?: EntradaDoAviso['recorder'];
  /** Quando o motivo já é conhecido (o turno quebrou: `erro_do_turno`), não lê a marca do trace. */
  motivo?: MotivoDoSilencio;
  prazo?: SinalDePrazo;
}): Promise<AvisoDaSegurada | null> {
  try {
    if (a.isChatMessage === false) return null;
    const estado = a.estado ?? seguradaNaoSomeEstado(a.unit.slug);
    if (estado === 'desligado') return null;
    if (emSimulacao()) return null;
    const lerDecisao =
      a.lerDecisao ?? (async (id: string) => (await prisma.executionTrace.findUnique({ where: { id }, select: { iaDecision: true } }))?.iaDecision ?? null);
    const motivo = a.motivo ?? motivoDoTurnoPulado(await lerDecisao(a.traceId));
    let recorder = a.recorder;
    if (!recorder) {
      const r = new TraceRecorder(a.traceId, a.unit.id);
      await syncRecorderSequence(r, a.traceId);
      recorder = r;
    }
    return await avisarSeguradaSemEntrega({ unit: a.unit, leadId: a.leadId, motivo, recorder, estado, deps: a.deps, prazo: a.prazo });
  } catch (err) {
    logger.warn({ err: String(err), unit: a.unit.slug, leadId: a.leadId }, 'segurada-nao-some: o aviso do turno pulado falhou — segue');
    return null;
  }
}

/**
 * O turno QUEBROU dentro do `try` do `processarTurno` (modelo, grafo, Kommo): ele captura o erro sozinho e retorna normal, então `processAgent` não vê.
 * Chamado do `catch` do turno, SEM `await`. Só vale se este turno não entregou nada nem segurou a própria resposta (nesse caso o turno seguinte responde).
 */
export function avisarErroDoTurno(a: { unit: Unit; leadId: number; traceId: string; isChatMessage?: boolean; deliver: unknown; entregou: boolean; segurou: boolean; deps?: DepsDaSegurada; estado?: Estado; lerDecisao?: (traceId: string) => Promise<unknown>; recorder?: EntradaDoAviso['recorder'] }): Promise<AvisoDaSegurada | null> {
  if (!a.isChatMessage || a.deliver || a.entregou || a.segurou) return Promise.resolve(null);
  return avisarSeguradaDoTurnoPulado({ unit: a.unit, leadId: a.leadId, traceId: a.traceId, isChatMessage: a.isChatMessage, motivo: 'erro_do_turno', deps: a.deps, estado: a.estado, lerDecisao: a.lerDecisao, recorder: a.recorder });
}
