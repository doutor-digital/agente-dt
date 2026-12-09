/**
 * Conferência «chegou mensagem nova do paciente?» NO INSTANTE DO ENVIO.
 *
 * Medido em 08/12/2026 (30 dias): 794 respostas saíram depois de o paciente já ter escrito outra mensagem — em 100% dos casos a mensagem
 * nova chegou ANTES da entrega, e em 551 delas até 10 s antes. A causa: `temPendentes` é perguntado uma vez só, ANTES da espera de
 * digitação (`personaResponseDelaySec`, 3 s em 24 unidades), do intervalo mínimo entre respostas (`enforceReplyGap`, 30 s em 24 unidades) e da
 * conferência de pausa (`conferirTrava`, que lê o Kommo). Quem escreve nessa janela recebia a resposta velha e, depois, a nova.
 *
 * CHAVE `resposta-atropelada-no-envio` (por unidade; env `RESPOSTA_ATROPELADA_ENVIO_SLUGS`, padrão DESLIGADA):
 *  - `desligado` → como sempre: nada é conferido, nenhum passo é gravado;
 *  - `seco`      → só registra «seguraria» (com quantos ms a mensagem nova chegou antes do envio); a resposta sai como sempre;
 *  - `ligado`    → segura a resposta pelo MESMO caminho da «⏭ Resposta segurada» de sempre (`marcarNaoEntregue` + `guardarRespostaSegurada` + o
 *                  passo com `reply`/`mensagemId`, que a recuperação do start sabe restaurar) e o turno seguinte, que já está na fila, responde as duas.
 *
 * QUANDO NÃO SEGURA (a resposta sai como hoje e o passo «🧷» deixa o motivo no rastro), mesmo com a chave ligada:
 *  - o turno chamou ferramenta que CONFIRMA algo ao paciente (marcar, remarcar, cancelar, confirmar presença, cadastrar, gerar Pix): a confirmação, o cartão de chegada
 *    e o código do Pix saem na mesma etapa do envio e são do TURNO (marcas por `traceId`); o turno seguinte não os refaz;
 *  - a própria Sofia pausou neste turno (o turno seguinte seria pulado: `segurarRespostaAtropelada`);
 *  - depois de uma TENTATIVA de nota de voz (`audioTentado`): «voz nula» não distingue «não saiu» de «o Kommo aceitou e não confirmou» (o paciente pode ter ouvido, e segurar
 *    o texto diria «ele não leu nada»). Por isso a conferência «depois do áudio» só REGISTRA, nunca segura;
 *  - o turno MUDA A ETAPA do cartão (handoff automático, `mover_etapa`, `mover_funil`, `fechar_lead`, `marcar_nao_paciente`): a etapa muda na hora, mesmo com a resposta presa, e o turno
 *    seguinte poderia ser pulado pela etapa nova (o paciente ficaria sem resposta);
 *  - a unidade não tem a rede de segurança ligada E acordada (`alerta-sem-resposta` ligado, dentro do horário de atendimento — `dentroDoHorario` agora e daqui a 6 min): a resposta segurada
 *    vive só na memória e depende de o turno seguinte enviar algo; se ele for pulado (pausa, fora do horário) ou falhar, só o alerta «paciente sem resposta» avisa a recepção — e ele só roda
 *    no horário de atendimento e só dispara 5 min depois da mensagem (varredura de 60 s: até 6 min) (medido: 29% das seguradas de 30 dias caíram fora desse horário; a folga é espera do alerta + varredura = 6 min);
 *  - já foram `MAX_SEGURADAS_SEGUIDAS` respostas seguradas seguidas a este paciente (a janela agora vai além de 30 s: quem digita devagar não fica sem resposta). Qualquer resposta que SAI zera a sequência.
 *
 * O SECO conta como a chave ligada contaria (mesma decisão, mesma contagem de seguidas, em contagem separada da ligada), sem segurar nada: «seguraria» = a chave ligada seguraria.
 */
import type { Unit } from '@prisma/client';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { logger } from './logger.js';
import { segurarRespostaAtropelada } from './pausa-propria.js';
import { chegadaDaPrimeiraPendente } from './agent-coalescer.js';
import { ferramentasChamadas } from './cadastro-na-franquia.js';
import { ESPERA_MS, estadoDoAlertaSemResposta, SWEEP_MS } from './sem-resposta-worker.js';
import { dentroDoHorario } from './sla-alert-worker.js';
import { guardarRespostaSegurada, marcarNaoEntregue } from '../agent/entrega-falha.js';

export const ID_RESPOSTA_ATROPELADA_NO_ENVIO = 'resposta-atropelada-no-envio';

export function atropeladaNoEnvioEstado(slug: string, raw: string | undefined = process.env.RESPOSTA_ATROPELADA_ENVIO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_RESPOSTA_ATROPELADA_NO_ENVIO, raw);
}

/** Onde a conferência roda: logo antes do 1º envio, ou depois de a tentativa de áudio não ter saído (a espera do áudio também é janela). */
export type MomentoDoEnvio = 'antes_do_envio' | 'depois_do_audio';

/** O caminho ANTIGO (a segurada de antes da espera, em `processarTurno`): a mesma regra «turno que confirmou algo não é segurado», conferida por `naoSegurarTurnoQueConfirmou`. */
export const MOMENTO_CAMINHO_ANTIGO = 'caminho_antigo';

/** O começo dos passos: o indicador «respostas atropeladas» e a recuperação do start casam por estes prefixos. */
export const TITULO_SEGURADA_NO_ENVIO = '⏭ Resposta segurada no envio';
export const TITULO_SECO_NO_ENVIO = '🧪 resposta-atropelada-no-envio (só no papel)';
export const TITULO_NAO_SEGURADA = '🧷 Resposta NÃO segurada no envio';

/** Teto de respostas seguradas seguidas por paciente (janela de 10 min). */
export const MAX_SEGURADAS_SEGUIDAS = 2;
const JANELA_DAS_SEGUIDAS_MS = 10 * 60_000;
const VARRER_ACIMA_DE = 2_000;
// Uma contagem por estado: o seco conta como a chave ligada contaria (para dizer se dá para ligar), mas nunca mistura com a contagem de quem está ligado.
const seguidas = new Map<string, { n: number; em: number }>();
const chaveDoLead = (estado: Estado, unitId: string, leadId: number): string => `${estado}:${unitId}:${leadId}`;
function seguradasSeguidas(estado: Estado, unitId: string, leadId: number, agora: number): number {
  const s = seguidas.get(chaveDoLead(estado, unitId, leadId));
  return s && agora - s.em <= JANELA_DAS_SEGUIDAS_MS ? s.n : 0;
}
function anotarSegurada(estado: Estado, unitId: string, leadId: number, agora: number): void {
  if (seguidas.size > VARRER_ACIMA_DE) {
    for (const [k, v] of seguidas) if (agora - v.em > JANELA_DAS_SEGUIDAS_MS) seguidas.delete(k);
  }
  seguidas.set(chaveDoLead(estado, unitId, leadId), { n: seguradasSeguidas(estado, unitId, leadId, agora) + 1, em: agora });
}
/** Só para teste. */
export function _limparSeguidas(): void {
  seguidas.clear();
}

/**
 * Ferramentas cuja resposta CONFIRMA algo ao paciente e cujo efeito (cartão de chegada, código do Pix, o que o paciente precisa saber) sai junto do envio.
 * Lista fechada de propósito: ferramenta nova que ninguém classificou NÃO entra (segurar continua valendo para ela).
 */
export const FERRAMENTAS_QUE_CONFIRMAM: ReadonlySet<string> = new Set([
  'agendar_consulta',
  'remarcar_consulta',
  'cancelar_consulta',
  'confirmar_presenca',
  'cadastrar_paciente',
  'gerar_sinal_pix',
]);

/**
 * Ferramentas que TIRAM o cartão da etapa em que a Sofia atende (a etapa liberada): mudar de etapa/funil, fechar (ganho/perdido) e marcar como não-paciente
 * (que move para PERDIDO). A etapa muda na hora; segurar a resposta deixaria o cartão fora da etapa e o paciente sem resposta — o turno seguinte
 * seria pulado pela etapa. Conferido em tools.ts (07/12/2026): `pausar_ia` não move etapa (a pausa já é coberta por `segurarRespostaAtropelada`);
 * `atribuir_responsavel`, tags, tarefa, título, valor e campos não mexem na etapa; as de agenda não movem etapa (o robô da marcação move depois, fora do turno).
 */
export const FERRAMENTAS_QUE_MUDAM_ETAPA: ReadonlySet<string> = new Set(['mover_etapa', 'mover_funil', 'fechar_lead', 'marcar_nao_paciente']);

/** As ferramentas chamadas NESTE turno: as mensagens do grafo guardam a conversa toda, então só vale o que vem depois da última fala do paciente. */
export function ferramentasDoTurno(mensagens: unknown): string[] {
  if (!Array.isArray(mensagens)) return [];
  let ini = 0;
  for (let i = mensagens.length - 1; i >= 0; i--) {
    const m = mensagens[i] as { getType?: () => string } | null;
    if (typeof m?.getType === 'function' && m.getType() === 'human') {
      ini = i + 1;
      break;
    }
  }
  return ferramentasChamadas(mensagens.slice(ini));
}

/** O turno chamou alguma ferramenta que confirma algo ao paciente? */
export function turnoConfirmouAlgo(mensagens: unknown): boolean {
  return ferramentasDoTurno(mensagens).some((n) => FERRAMENTAS_QUE_CONFIRMAM.has(n));
}

/** O turno chamou alguma ferramenta que muda a etapa do cartão? (O handoff automático do controller é outra via: vem em `turnoMudaEtapa` por conta própria.) */
export function turnoMudouEtapa(mensagens: unknown): boolean {
  return ferramentasDoTurno(mensagens).some((n) => FERRAMENTAS_QUE_MUDAM_ETAPA.has(n));
}

/**
 * Folga antes de o alerta «paciente sem resposta» fechar. Ele espera `ESPERA_MS` (5 min) da mensagem e só olha a cada `SWEEP_MS` (60 s), então pode disparar até 6 min depois:
 * uma resposta segurada às 19:54:50 só seria alertada em ~20:00:10, já fora do horário. (O pedido do sênior era 5 min; os 60 s da varredura entram porque o review achou o furo.)
 */
export const FOLGA_DO_HORARIO_MS = ESPERA_MS + SWEEP_MS;

/** O alerta «paciente sem resposta» ainda estaria acordado quando ele pudesse disparar? (agora E agora+folga dentro do horário de atendimento da unidade) */
export function alertaAcordadoNoEnvio(unit: Partial<Pick<Unit, 'spineTimezone' | 'spineAgendaDays' | 'spineAgendaStart' | 'spineAgendaEnd'>>, agora: number): boolean {
  // `dentroDoHorario` lê só estes quatro campos (ausentes valem o padrão 8h–20h, segunda a sexta).
  return dentroDoHorario(unit as Unit, new Date(agora)) && dentroDoHorario(unit as Unit, new Date(agora + FOLGA_DO_HORARIO_MS));
}

export interface PassoDoEnvio {
  kind: 'THINKING';
  title: string;
  payload: Record<string, unknown>;
}

export interface DecisaoNoEnvio {
  acao: 'enviar' | 'segurar';
  passo: PassoDoEnvio | null;
  /** O teto de seguradas seguidas liberou esta resposta: a conferência seguinte do MESMO turno não pode segurá-la de novo. */
  liberadaPeloTeto?: boolean;
  /** No seco: com a chave ligada esta resposta SERIA segurada (passou por todas as regras, inclusive o teto). */
  seguraria?: boolean;
}

export interface EntradaDaDecisao {
  estado: Estado;
  momento: MomentoDoEnvio;
  /** A conta/unidade (para a regra «a própria Sofia pausou neste turno»). */
  conta: Parameters<typeof segurarRespostaAtropelada>[0];
  leadId: number;
  /** `inicioDoTurno` do `processAgent`. */
  inicioDoTurno: number;
  /** Quando chegou a mensagem nova mais antiga na fila do coalescer (null = não há). */
  chegadaDaPendente: number | null;
  /** O turno chamou ferramenta que confirma algo (marcar, remarcar, cancelar, Pix…) ou deixou marca de agenda/Pix. */
  turnoComEscrita: boolean;
  /** O turno muda a etapa do cartão (ferramenta de etapa/funil/fechar/não-paciente, ou o handoff automático do controller). */
  turnoMudaEtapa?: boolean;
  /** Houve tentativa de nota de voz que não foi confirmada: não dá para saber se o paciente ouviu a resposta. */
  audioTentado?: boolean;
  /** A unidade tem o alerta de «paciente sem resposta» ligado (a rede de segurança da resposta segurada). */
  redeDeSeguranca?: boolean;
  /** O alerta só roda no horário de atendimento (8h–20h, dias de agenda, sem feriado) e não alerta mensagem com mais de 65 min: fora dele a rede não existe. Com folga de 5 min antes de fechar. */
  noHorarioDoAlerta?: boolean;
  /** Quantas respostas seguradas seguidas este paciente já tem (o teto é `MAX_SEGURADAS_SEGUIDAS`). */
  seguidasAntes?: number;
  reply: string;
  mensagemId: string | null;
  agora?: number;
}

/** A decisão pura (sem efeito nenhum): o que fazer e o passo a gravar. */
export function decidirNoEnvio(a: EntradaDaDecisao): DecisaoNoEnvio {
  if (a.estado === 'desligado') return { acao: 'enviar', passo: null };
  if (a.chegadaDaPendente === null) return { acao: 'enviar', passo: null };
  // Mesma regra do segura de antes da espera: se a própria Sofia pausou neste turno o seguinte é pulado e a resposta é o último aviso.
  if (!segurarRespostaAtropelada(a.conta, a.leadId, a.inicioDoTurno, true)) return { acao: 'enviar', passo: null };

  const agora = a.agora ?? Date.now();
  // Limitado ao tempo do turno: um pedido velho devolvido à fila pela recuperação do start tem `chegadaDaPendente` de minutos atrás e sujaria a medida.
  const atrasoMs = Math.max(0, Math.min(agora - a.chegadaDaPendente, agora - a.inicioDoTurno));
  const base = { leadId: a.leadId, momento: a.momento, atrasoMs, estado: a.estado };
  const seco = a.estado === 'seco' ? ' (só no papel)' : '';
  const naoSegura = (motivo: string, texto: string, extra: Record<string, unknown> = {}): DecisaoNoEnvio => ({
    acao: 'enviar',
    passo: { kind: 'THINKING', title: `${TITULO_NAO_SEGURADA}${seco} — ${texto}`, payload: { ...base, motivo, ...extra } },
  });

  if (a.turnoComEscrita) {
    return naoSegura('turno_com_escrita', `o turno confirmou algo ao paciente (agenda ou Pix): a resposta sai agora, como sempre (chegou mensagem nova há ${Math.round(atrasoMs / 1000)} s)`);
  }
  if (a.turnoMudaEtapa) {
    return naoSegura('turno_muda_etapa', 'o turno mudou a etapa do cartão (handoff, mover etapa/funil, fechar ou não-paciente): o turno seguinte poderia ser pulado pela etapa nova, a resposta sai agora');
  }
  if (a.audioTentado) {
    return naoSegura('audio_tentado', 'houve tentativa de áudio sem entrega confirmada (não dá para saber se o paciente ouviu): o texto sai como sempre');
  }
  if (!a.redeDeSeguranca) {
    return naoSegura('sem_rede_de_seguranca', 'a unidade não tem o alerta «paciente sem resposta» ligado: se o turno seguinte não enviar nada, ninguém seria avisado');
  }
  if (!a.noHorarioDoAlerta) {
    return naoSegura('fora_do_horario_do_alerta', 'fora do horário do alerta «paciente sem resposta» (ou a menos de 6 min de ele fechar): se o turno seguinte não enviar nada, ninguém seria avisado');
  }
  if ((a.seguidasAntes ?? 0) >= MAX_SEGURADAS_SEGUIDAS) {
    return {
      ...naoSegura('teto_de_seguradas_seguidas', `já foram ${a.seguidasAntes} respostas seguradas seguidas a este paciente: esta sai agora`, { seguidasAntes: a.seguidasAntes }),
      liberadaPeloTeto: true,
    };
  }
  if (a.estado === 'seco') {
    // Sem `reply`: o seco não precisa do texto do paciente/da Sofia para nada (a medição cruza por turno, não por texto).
    return {
      acao: 'enviar',
      seguraria: true,
      passo: {
        kind: 'THINKING',
        title: `${TITULO_SECO_NO_ENVIO}: seguraria — o paciente escreveu há ${Math.round(atrasoMs / 1000)} s e a resposta sai como sempre`,
        payload: { ...base, redeDeSeguranca: true, noHorarioDoAlerta: true, seguidasAntes: a.seguidasAntes ?? 0 },
      },
    };
  }
  return {
    acao: 'segurar',
    passo: {
      kind: 'THINKING',
      // O prefixo «⏭ Resposta segurada» é o que `seguradasPendentes` (recuperar-turnos.ts) lê para restaurar a resposta se o processo morrer.
      title: `${TITULO_SEGURADA_NO_ENVIO} — o paciente mandou outra mensagem enquanto eu esperava para enviar; o próximo turno responde as duas`,
      payload: { ...base, reply: a.reply, motivo: 'atropelada', mensagemId: a.mensagemId },
    },
  };
}

export interface ConferenciaNoEnvio {
  /** A unidade (o horário de atendimento sai dos campos `spine*`; ausentes valem o padrão 8h–20h de segunda a sexta). */
  unit: { id: string; slug: string } & Parameters<typeof segurarRespostaAtropelada>[0] & Partial<Pick<Unit, 'spineTimezone' | 'spineAgendaDays' | 'spineAgendaStart' | 'spineAgendaEnd'>>;
  leadId: number;
  inicioDoTurno: number;
  momento: MomentoDoEnvio;
  reply: string;
  /** Lidos só depois de a chave ser conferida (com a chave desligada não se toca em nada do turno). */
  mensagemId: () => string | null;
  turnoComEscrita: () => boolean;
  /** O turno muda a etapa do cartão: ferramenta de etapa (ver `turnoMudouEtapa`) OU o handoff automático do controller. */
  turnoMudaEtapa: () => boolean;
  audioTentado?: boolean;
  recorder: { step(p: { kind: 'THINKING'; title: string; payload?: unknown }): Promise<unknown> };
  /** Um por turno, compartilhado entre as duas conferências: o passo é gravado uma vez só (a contagem do seco não infla), a contagem de seguidas só mexe uma vez e o teto vale para o turno todo. */
  registro?: { gravou: boolean; liberadaPeloTeto?: boolean; contou?: boolean };
  /** Trocáveis no teste. */
  estado?: Estado;
  redeDeSeguranca?: boolean;
  noHorarioDoAlerta?: boolean;
  chegadaDaPendente?: (unitSlug: string, leadId: number) => number | null;
  agora?: number;
}

/**
 * Roda a conferência e, se for segurar, faz o que o caminho de antes da espera faz (menos o `finishWidgetSilently`, que é do controller).
 * Devolve `true` = a resposta FOI segurada: quem chamou NÃO envia. NUNCA lança: qualquer falha devolve `false` (a resposta segue para o envio).
 */
export async function conferirNoInstanteDoEnvio(c: ConferenciaNoEnvio): Promise<boolean> {
  let d: DecisaoNoEnvio;
  let mensagemId: string | null = null;
  try {
    const estado = c.estado ?? atropeladaNoEnvioEstado(c.unit.slug);
    if (estado === 'desligado') return false;
    // O teto já liberou esta resposta na primeira conferência do turno: a segunda não a segura de novo.
    if (c.registro?.liberadaPeloTeto) return false;
    const chegada = (c.chegadaDaPendente ?? chegadaDaPrimeiraPendente)(c.unit.slug, c.leadId);
    const agora = c.agora ?? Date.now();
    mensagemId = chegada === null ? null : c.mensagemId();
    d = decidirNoEnvio({
      estado,
      momento: c.momento,
      conta: c.unit,
      leadId: c.leadId,
      inicioDoTurno: c.inicioDoTurno,
      chegadaDaPendente: chegada,
      turnoComEscrita: chegada === null ? false : c.turnoComEscrita(),
      turnoMudaEtapa: chegada === null ? false : c.turnoMudaEtapa(),
      audioTentado: c.audioTentado,
      // Rede = o alerta ligado E acordado (horário de atendimento, com folga de 5 min antes de fechar). Só se lê com mensagem nova na fila.
      redeDeSeguranca: chegada === null ? false : c.redeDeSeguranca ?? estadoDoAlertaSemResposta(c.unit.slug) === 'ligado',
      noHorarioDoAlerta: chegada === null ? false : c.noHorarioDoAlerta ?? alertaAcordadoNoEnvio(c.unit, agora),
      seguidasAntes: seguradasSeguidas(estado, c.unit.id, c.leadId, agora),
      reply: c.reply,
      mensagemId,
      agora,
    });
    // A contagem de seguidas mexe uma vez por turno (na 1ª conferência do turno; sem `registro` cada chamada conta); vale para a chave ligada E para o seco (cada uma na sua conta).
    const contaDoTurno = !c.registro?.contou;
    if (c.registro) c.registro.contou = true;
    if (d.acao === 'segurar') {
      // O passo vem ANTES de a resposta ficar presa: é dele que a recuperação do start restaura a resposta se o processo morrer. Se ele não gravar, NÃO segura.
      await c.recorder.step(d.passo!);
      if (c.registro) c.registro.gravou = true;
      anotarSegurada(estado, c.unit.id, c.leadId, agora);
      marcarNaoEntregue(c.unit.id, c.leadId, c.reply, Date.now(), 'atropelada');
      guardarRespostaSegurada(c.unit.id, c.leadId, mensagemId);
      return true;
    }
    if (contaDoTurno) {
      if (d.seguraria) {
        anotarSegurada(estado, c.unit.id, c.leadId, agora); // seco: nada é segurado, mas conta como a chave ligada contaria
      } else {
        // A resposta sai (por qualquer motivo): a sequência de seguradas seguidas acaba — o teto vale para respostas seguidas SEM nenhuma saída no meio.
        seguidas.delete(chaveDoLead(estado, c.unit.id, c.leadId));
      }
    }
    if (d.liberadaPeloTeto && c.registro) c.registro.liberadaPeloTeto = true;
  } catch (err) {
    // Chave nova de comportamento: nenhuma falha aqui pode custar a resposta ao paciente — segue enviando, como sem a chave.
    logger.warn({ err: String(err), leadId: c.leadId, unit: c.unit.slug }, 'resposta-atropelada-no-envio: a conferência falhou — a resposta segue para o envio');
    return false;
  }
  if (d.passo && !c.registro?.gravou) {
    if (c.registro) c.registro.gravou = true;
    await c.recorder.step(d.passo).catch(() => undefined);
  }
  return false;
}

export interface ConferenciaDoCaminhoAntigo {
  unit: { id: string; slug: string };
  leadId: number;
  recorder: { step(p: { kind: 'THINKING'; title: string; payload?: unknown }): Promise<unknown> };
  /** O turno marcou, remarcou, cancelou, confirmou presença, cadastrou ou gerou Pix? Lido só com a chave ligada ou no papel. */
  turnoComEscrita: () => boolean;
  /** O mesmo objeto da conferência do instante do envio: o passo do turno é gravado uma vez só. */
  registro?: { gravou: boolean };
  /** Trocável no teste. */
  estado?: Estado;
}

/**
 * O caminho antigo da segurada (antes da espera) também segurava turno que MARCOU, REMARCOU, CANCELOU ou gerou Pix: o texto chegava pelo turno seguinte,
 * mas o cartão de chegada e o código do Pix do turno se perdiam (medido em 30 dias: 19 de 144 consultas marcadas foram seguradas). Com a chave
 * `resposta-atropelada-no-envio` ligada esse turno NÃO é segurado (mesma regra do instante do envio); em «só no papel» a resposta continua segurada e o passo
 * diz «não seguraria (caminho antigo)». Devolve `true` = NÃO segurar. Chave desligada: sai antes de ler qualquer coisa do turno. NUNCA lança.
 */
export async function naoSegurarTurnoQueConfirmou(c: ConferenciaDoCaminhoAntigo): Promise<boolean> {
  try {
    const estado = c.estado ?? atropeladaNoEnvioEstado(c.unit.slug);
    if (estado === 'desligado') return false;
    if (!c.turnoComEscrita()) return false;
    const seco = estado === 'seco';
    if (!c.registro?.gravou) {
      if (c.registro) c.registro.gravou = true;
      await c.recorder
        .step({
          kind: 'THINKING',
          title: seco
            ? `${TITULO_NAO_SEGURADA} (só no papel) — não seguraria (caminho antigo): o turno confirmou algo ao paciente (agenda ou Pix), e hoje a resposta é segurada`
            : `${TITULO_NAO_SEGURADA} — caminho antigo: o turno confirmou algo ao paciente (agenda ou Pix): a resposta sai agora, em vez de ser segurada`,
          payload: { leadId: c.leadId, momento: MOMENTO_CAMINHO_ANTIGO, motivo: 'turno_com_escrita', estado },
        })
        .catch(() => undefined);
    }
    return !seco;
  } catch (err) {
    logger.warn({ err: String(err), leadId: c.leadId, unit: c.unit.slug }, 'resposta-atropelada-no-envio: a conferência do caminho antigo falhou — a segurada segue como sempre');
    return false;
  }
}
