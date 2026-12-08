/**
 * Conferência «chegou mensagem nova do paciente?» NO INSTANTE DO ENVIO.
 *
 * Medido em 08/12/2026 (30 dias): 794 respostas saíram depois de o paciente já ter escrito outra mensagem — em 100% dos casos a mensagem
 * nova chegou ANTES da entrega, e em 551 delas até 10 s antes. A causa: `temPendentes` é perguntado uma vez só, ANTES da espera de
 * digitação (`personaResponseDelaySec`, 3 s em 24 unidades) e do intervalo mínimo entre respostas (`enforceReplyGap`, 30 s em 24 unidades) e da
 * conferência de pausa (`conferirTrava`, que lê o Kommo). Quem escreve nessa janela recebia a resposta velha e, depois, a nova.
 *
 * CHAVE `resposta-atropelada-no-envio` (por unidade; env `RESPOSTA_ATROPELADA_ENVIO_SLUGS`, padrão DESLIGADA):
 *  - `desligado` → como sempre: nada é conferido, nenhum passo é gravado;
 *  - `seco`      → só registra «seguraria» (com quantos ms a mensagem nova chegou antes do envio); a resposta sai como sempre;
 *  - `ligado`    → segura a resposta pelo MESMO caminho da «⏭ Resposta segurada» de sempre (`marcarNaoEntregue` + `guardarRespostaSegurada` + o
 *                  passo com `reply`/`mensagemId`, que a recuperação do start sabe restaurar) e o turno seguinte, que já está na fila, responde as duas.
 *
 * NUNCA segura (nem em seco) o turno que MEXEU NA AGENDA ou gerou Pix: a confirmação da marcação, o cartão de chegada e o código do Pix saem na mesma etapa do
 * envio e são do TURNO (marcas por `traceId`, consumidas lá) — o turno seguinte não os refaz. Hoje, na «Resposta segurada» de antes da espera, eles se perdem
 * (relatado no PR); aqui não se piora: esse turno sai como hoje e o passo «🧷» deixa o registro.
 * Também nunca segura quando a própria Sofia pausou neste turno (o turno seguinte seria pulado: `segurarRespostaAtropelada`), nem quando uma nota de voz
 * foi ACEITA pelo Kommo e só faltou a confirmação (`audioIncerto`: o paciente pode ter ouvido; segurar o texto diria «ele não leu nada» sem ser verdade), nem
 * depois de `MAX_SEGURADAS_SEGUIDAS` respostas seguradas seguidas ao mesmo paciente (a janela agora vai além de 30 s: quem digita devagar não pode ficar sem resposta).
 */
export const MAX_SEGURADAS_SEGUIDAS = 2;
const JANELA_DAS_SEGUIDAS_MS = 10 * 60_000;
const seguidas = new Map<string, { n: number; em: number }>();
const chaveDoLead = (unitId: string, leadId: number): string => `${unitId}:${leadId}`;
function seguradasSeguidas(unitId: string, leadId: number, agora: number): number {
  const s = seguidas.get(chaveDoLead(unitId, leadId));
  return s && agora - s.em <= JANELA_DAS_SEGUIDAS_MS ? s.n : 0;
}
/** Só para teste. */
export function _limparSeguidas(): void {
  seguidas.clear();
}
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { logger } from './logger.js';
import { segurarRespostaAtropelada } from './pausa-propria.js';
import { chegadaDaPrimeiraPendente } from './agent-coalescer.js';
import { guardarRespostaSegurada, marcarNaoEntregue } from '../agent/entrega-falha.js';

export const ID_RESPOSTA_ATROPELADA_NO_ENVIO = 'resposta-atropelada-no-envio';

export function atropeladaNoEnvioEstado(slug: string, raw: string | undefined = process.env.RESPOSTA_ATROPELADA_ENVIO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_RESPOSTA_ATROPELADA_NO_ENVIO, raw);
}

/** Onde a conferência roda: logo antes do 1º envio, ou depois de a tentativa de áudio não ter saído (a espera do áudio também é janela). */
export type MomentoDoEnvio = 'antes_do_envio' | 'depois_do_audio';

/** O começo dos passos: o indicador «respostas atropeladas» e a recuperação do start casam por estes prefixos. */
export const TITULO_SEGURADA_NO_ENVIO = '⏭ Resposta segurada no envio';
export const TITULO_SECO_NO_ENVIO = '🧪 resposta-atropelada-no-envio (só no papel)';
export const TITULO_NAO_SEGURADA_COM_ESCRITA = '🧷 Resposta NÃO segurada no envio';

export interface PassoDoEnvio {
  kind: 'THINKING';
  title: string;
  payload: Record<string, unknown>;
}

export interface DecisaoNoEnvio {
  acao: 'enviar' | 'segurar';
  passo: PassoDoEnvio | null;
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
  /** O turno marcou/remarcou/cancelou consulta ou gerou Pix. */
  turnoComEscrita: boolean;
  /** O Kommo aceitou uma nota de voz e a entrega não foi confirmada: o paciente pode ter ouvido a resposta. */
  audioIncerto?: boolean;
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

  if (a.turnoComEscrita) {
    return {
      acao: 'enviar',
      passo: {
        kind: 'THINKING',
        title: `${TITULO_NAO_SEGURADA_COM_ESCRITA} — o turno mexeu na agenda ou gerou Pix: a confirmação sai agora, como sempre (chegou mensagem nova há ${Math.round(atrasoMs / 1000)} s)`,
        payload: { ...base, motivo: 'turno_com_escrita' },
      },
    };
  }
  if (a.audioIncerto) {
    return {
      acao: 'enviar',
      passo: {
        kind: 'THINKING',
        title: `${TITULO_NAO_SEGURADA_COM_ESCRITA} — o áudio foi aceito pelo Kommo e a entrega não foi confirmada (o paciente pode ter ouvido): o texto sai como sempre`,
        payload: { ...base, motivo: 'audio_incerto' },
      },
    };
  }
  if (a.estado === 'ligado' && (a.seguidasAntes ?? 0) >= MAX_SEGURADAS_SEGUIDAS) {
    return {
      acao: 'enviar',
      passo: {
        kind: 'THINKING',
        title: `${TITULO_NAO_SEGURADA_COM_ESCRITA} — já foram ${a.seguidasAntes} respostas seguradas seguidas a este paciente: esta sai agora`,
        payload: { ...base, motivo: 'teto_de_seguradas_seguidas' },
      },
    };
  }
  if (a.estado === 'seco') {
    return {
      acao: 'enviar',
      passo: {
        kind: 'THINKING',
        title: `${TITULO_SECO_NO_ENVIO}: seguraria — o paciente escreveu há ${Math.round(atrasoMs / 1000)} s e a resposta sai como sempre`,
        payload: { ...base, reply: a.reply },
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
  unit: { id: string; slug: string } & Parameters<typeof segurarRespostaAtropelada>[0];
  leadId: number;
  inicioDoTurno: number;
  momento: MomentoDoEnvio;
  reply: string;
  mensagemId: string | null;
  turnoComEscrita: boolean;
  audioIncerto?: boolean;
  recorder: { step(p: { kind: 'THINKING'; title: string; payload?: unknown }): Promise<unknown> };
  /** Um por turno, compartilhado entre as duas conferências: o passo de «seguraria»/«não segurada» é gravado uma vez só (a contagem do seco não infla). */
  registro?: { gravou: boolean };
  /** Trocáveis no teste. */
  estado?: Estado;
  chegadaDaPendente?: (unitSlug: string, leadId: number) => number | null;
  agora?: number;
}

/**
 * Roda a conferência e, se for segurar, faz o que o caminho de antes da espera faz (menos o `finishWidgetSilently`, que é do controller).
 * Devolve `true` = a resposta FOI segurada: quem chamou NÃO envia. Nunca lança por causa do passo (o rastro não segura o paciente).
 */
export async function conferirNoInstanteDoEnvio(c: ConferenciaNoEnvio): Promise<boolean> {
  let d: DecisaoNoEnvio;
  try {
    const estado = c.estado ?? atropeladaNoEnvioEstado(c.unit.slug);
    if (estado === 'desligado') return false;
    const chegada = (c.chegadaDaPendente ?? chegadaDaPrimeiraPendente)(c.unit.slug, c.leadId);
    const agora = c.agora ?? Date.now();
    d = decidirNoEnvio({
      estado,
      momento: c.momento,
      conta: c.unit,
      leadId: c.leadId,
      inicioDoTurno: c.inicioDoTurno,
      chegadaDaPendente: chegada,
      turnoComEscrita: c.turnoComEscrita,
      audioIncerto: c.audioIncerto,
      seguidasAntes: seguradasSeguidas(c.unit.id, c.leadId, agora),
      reply: c.reply,
      mensagemId: c.mensagemId,
      agora,
    });
    if (estado === 'ligado') {
      const k = chaveDoLead(c.unit.id, c.leadId);
      if (d.acao === 'segurar') seguidas.set(k, { n: seguradasSeguidas(c.unit.id, c.leadId, agora) + 1, em: agora });
      else seguidas.delete(k); // sai agora: a sequência de seguradas acaba
    }
  } catch (err) {
    // Chave nova de comportamento: qualquer falha aqui NUNCA pode custar a resposta ao paciente — segue enviando, como sem a chave.
    logger.warn({ err: String(err), leadId: c.leadId, unit: c.unit.slug }, 'resposta-atropelada-no-envio: a conferência falhou — a resposta segue para o envio');
    return false;
  }
  if (d.acao === 'segurar') {
    marcarNaoEntregue(c.unit.id, c.leadId, c.reply, Date.now(), 'atropelada');
    guardarRespostaSegurada(c.unit.id, c.leadId, c.mensagemId);
  }
  if (d.passo && !(c.registro?.gravou && d.acao === 'enviar')) {
    if (c.registro) c.registro.gravou = true;
    await c.recorder.step(d.passo).catch(() => undefined);
  }
  return d.acao === 'segurar';
}
