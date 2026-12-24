/**
 * Trava de SAÍDA da régua da Sofia no Kommo (fase 2a do follow-up, 14/12/2026).
 *
 * Dois buracos medidos em produção (followup-auditoria-1412/DIAGNOSTICO.md, R1 e R3):
 *  - R1: 12 pacientes de Salto disseram «Não quero receber» e ainda tomaram 21 degraus (19/11–03/12). A régua só calava na irritação
 *    (`pediu-para-parar.ts`); o pedido de descadastro (`pediuParaSair`, o MESMO reconhecedor do disparo) e o opt-out do cartão não eram lidos.
 *  - R3: 20 degraus em 30 dias saíram 0–8 s depois de o paciente escrever: tudo era conferido na varredura e a IA escreve (segundos) antes do envio,
 *    sem ninguém reler a conversa.
 *
 * Aqui não há reconhecedor novo de frase: só `pediuParaSair` (campanha/metricas.ts), a recusa curta da fala MAIS NOVA (`recusaCurta`, pediu-para-parar.ts; F4 21/12/2026)
 * e o `optOut` do cartão (etiquetas-auto.ts).
 */
import { pediuParaSair } from './campanha/metricas.js';
import { recusaCurta } from './pediu-para-parar.js';

/** Motivo gravado em `conversations.follow_up_stopped_reason`: para a régua desta conversa de vez (nada re-arma; quem reabre é uma pessoa). */
export const MOTIVO_PEDIU_PARA_SAIR = 'paciente pediu para sair (SAIR / não quero receber)';
/** Motivo quando o cartão do Kommo diz «não contatar» (etiqueta NAO_PERTURBAR e afins ou «✓ Opt-out WhatsApp»). */
export const MOTIVO_OPT_OUT_NO_CARTAO = 'opt-out no cartão do Kommo';

/**
 * Alguma fala do PACIENTE nesta conversa é pedido de saída (o «SAIR» do rodapé da onda conta igual), ou a fala MAIS NOVA é recusa curta («não quero mais», «desisti»).
 * A lista vem da mais nova para a mais velha (`textosDoPaciente`, follow-up-worker.ts). A recusa curta só vale na última fala: quem disse «não quero mais» e depois voltou
 * a conversar («pode ser sexta?») mudou de ideia.
 */
export function conversaPediuParaSair(textosDoPaciente: ReadonlyArray<string | null | undefined>): boolean {
  return textosDoPaciente.some((t) => pediuParaSair(t)) || recusaCurta(textosDoPaciente[0]);
}

export interface EstadoNaHoraDoEnvio {
  /** a conversa relida do banco agora; null = sumiu */
  conversa: { followUpStoppedReason: string | null; followUpStep: number } | null;
  /** o passo que ESTE envio reservou (`followUpStep` gravado na reserva) */
  passoReservado: number;
  /** a última mensagem da conversa, relida agora */
  ultima: { role: string; createdAt: Date } | null;
  /** quando a reserva foi feita: mensagem mais nova que isto chegou durante a escrita do degrau */
  reservadoEm: Date;
  /** as falas do paciente desta conversa, relidas agora */
  textosDoPaciente: ReadonlyArray<string | null | undefined>;
  /** a unidade relida agora: régua ligada e fora de pausa */
  unidade: { followUpEnabled: boolean; emPausa: boolean };
  /** o cartão relido agora no Kommo (null = não deu para ler: NÃO manda) */
  cartao: { pausada: boolean; naoContatar: boolean } | null;
  /**
   * É a REATIVAÇÃO pós-handoff (`reactivation-worker.ts`), não um degrau da escada. Muda só o que não se aplica a ela: o handoff costuma deixar a última fala como
   * do PACIENTE (29 de 49 envios em 30 dias), e a escada da régua não é dela — um motivo de parada da escada («escada concluída», «equipe assumiu…») não a barra
   * por si só (a reativação tem as travas dela). SAIR, opt-out, mensagem nova durante a escrita e passo mudado valem igual.
   */
  reativacao?: boolean;
}

export type VereditoDoEnvio =
  | { tipo: 'mandar' }
  /** para a escada desta conversa de vez (grava o motivo) */
  | { tipo: 'parar'; motivo: string }
  /** não manda agora; a escada continua (pausa, chave, paciente respondeu — a resposta já zerou a escada) */
  | { tipo: 'esperar'; motivo: string; devolverPasso: boolean };

/**
 * O último portão antes do `sendChatReply`: relê tudo o que pode ter mudado enquanto a IA escrevia.
 * Ordem: o que é PARA SEMPRE (saída, opt-out) vem antes do que é temporário.
 */
export function vereditoNaHoraDoEnvio(e: EstadoNaHoraDoEnvio): VereditoDoEnvio {
  if (conversaPediuParaSair(e.textosDoPaciente)) return { tipo: 'parar', motivo: MOTIVO_PEDIU_PARA_SAIR };
  if (e.cartao?.naoContatar) return { tipo: 'parar', motivo: MOTIVO_OPT_OUT_NO_CARTAO };
  if (!e.conversa) return { tipo: 'esperar', motivo: 'conversa sumiu', devolverPasso: false };
  // outra trava parou a escada enquanto a IA escrevia (consulta marcada, irritação, outro processo)
  if (e.conversa.followUpStoppedReason && !e.reativacao) return { tipo: 'esperar', motivo: `escada parada: ${e.conversa.followUpStoppedReason}`, devolverPasso: false };
  // a resposta do paciente zera a escada (`addMessage`): o passo não é mais o reservado — não se devolve nada, a escada já recomeçou
  if (e.conversa.followUpStep !== e.passoReservado) return { tipo: 'esperar', motivo: 'a escada mudou enquanto a IA escrevia (paciente respondeu?)', devolverPasso: false };
  if (!e.ultima || (e.ultima.role !== 'assistant' && !e.reativacao) || e.ultima.createdAt > e.reservadoEm) {
    return { tipo: 'esperar', motivo: 'chegou mensagem nova enquanto a IA escrevia', devolverPasso: true };
  }
  if (!e.unidade.followUpEnabled || e.unidade.emPausa) return { tipo: 'esperar', motivo: 'régua da unidade desligada ou em pausa', devolverPasso: true };
  if (!e.cartao) return { tipo: 'esperar', motivo: 'não consegui reler o cartão no Kommo', devolverPasso: true };
  if (e.cartao.pausada) return { tipo: 'esperar', motivo: 'IA pausada no cartão (a equipe assumiu)', devolverPasso: true };
  return { tipo: 'mandar' };
}
