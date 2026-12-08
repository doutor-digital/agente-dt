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
 * Também nunca segura quando a própria Sofia pausou neste turno (o turno seguinte seria pulado: `segurarRespostaAtropelada`).
 */
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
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

  const atrasoMs = Math.max(0, (a.agora ?? Date.now()) - a.chegadaDaPendente);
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
  recorder: { step(p: { kind: 'THINKING'; title: string; payload?: unknown }): Promise<unknown> };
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
  const estado = c.estado ?? atropeladaNoEnvioEstado(c.unit.slug);
  if (estado === 'desligado') return false;
  const chegada = (c.chegadaDaPendente ?? chegadaDaPrimeiraPendente)(c.unit.slug, c.leadId);
  const d = decidirNoEnvio({
    estado,
    momento: c.momento,
    conta: c.unit,
    leadId: c.leadId,
    inicioDoTurno: c.inicioDoTurno,
    chegadaDaPendente: chegada,
    turnoComEscrita: c.turnoComEscrita,
    reply: c.reply,
    mensagemId: c.mensagemId,
    agora: c.agora,
  });
  if (d.acao === 'segurar') {
    marcarNaoEntregue(c.unit.id, c.leadId, c.reply, Date.now(), 'atropelada');
    guardarRespostaSegurada(c.unit.id, c.leadId, c.mensagemId);
  }
  if (d.passo) await c.recorder.step(d.passo).catch(() => undefined);
  return d.acao === 'segurar';
}
