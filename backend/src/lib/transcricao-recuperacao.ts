/**
 * Recuperação da transcrição do áudio do paciente (02/12/2026) — decisões puras, sem rede.
 *
 * Por que existe: a transcrição usa `gpt-4o-mini-transcribe` e, quando ele devolve alfabeto estranho (cirílico, árabe, CJK — alucinação em áudio
 * curto/ruidoso) ou eco do texto de instrução, o áudio era dado como inaudível na PRIMEIRA falha e a Sofia pedia ao paciente para escrever.
 * Em 7 dias foram 29 áudios assim (de ~2.000 transcritos). Um modelo mais forte costuma acertar o mesmo arquivo: tenta-se mais uma vez antes de desistir.
 *
 * O que NÃO se tenta de novo: falha estrutural (saldo/chave — a mesma conta recusaria o outro modelo também; foram 92 em 7 dias, todas por
 * `insufficient_quota`, em duas janelas de falta de crédito) e falha de download (o arquivo, não o modelo).
 */
import { FalhaDeTranscricao } from './falha-de-audio.js';
import { ehEcoDeInstrucao, INSTRUCAO_ANTIGA_DE_TRANSCRICAO } from './transcricao-modelo.js';

export const MODELO_FORTE = 'gpt-4o-transcribe';
export const MODELO_ULTIMO = 'whisper-1';

/** Os modelos para tentar DEPOIS do primário, do mais forte para o último recurso. Nunca repete o que já falhou. */
export function modelosDeReserva(primario: string): string[] {
  return [MODELO_FORTE, MODELO_ULTIMO].filter((m) => m !== primario);
}

/** O texto parece português do Brasil? Alucinação costuma sair em outro alfabeto; paciente brasileiro escreve em alfabeto latino. */
export function pareceUmTextoEmPortugues(text: string): boolean {
  const letras = text.replace(/[^\p{L}]/gu, '');
  if (letras.length === 0) return false;
  const latinas = letras.replace(/[^\p{Script=Latin}]/gu, '').length;
  return latinas / letras.length >= 0.8;
}

export const MOTIVO_ALFABETO = 'alfabeto não-latino';
export const MOTIVO_ECO = 'eco do texto de instrução';

/** `null` = o texto serve. Senão, o motivo (o mesmo que vai para a mensagem de erro e para o rastro). Texto vazio serve: é áudio sem fala. */
export function motivoDeRejeicao(text: string): string | null {
  if (text && !pareceUmTextoEmPortugues(text)) return MOTIVO_ALFABETO;
  if (text && ehEcoDeInstrucao(text, INSTRUCAO_ANTIGA_DE_TRANSCRICAO)) return MOTIVO_ECO;
  return null;
}

/** Vale tentar outro modelo depois deste erro? Só quando o problema pode ser do modelo (instabilidade, limite de uso, resposta ruim). */
export function valeTentarOutroModelo(err: unknown): boolean {
  if (err instanceof FalhaDeTranscricao) return !err.estrutural;
  return false;
}

export interface TentativaDeTranscricao {
  modelo: string;
  /** `null` = deu certo */
  falha: string | null;
}

/** Texto do rastro quando outro modelo salvou o áudio. Sem o conteúdo da fala. */
export function resumoDaRecuperacao(modelo: string, antes: readonly TentativaDeTranscricao[]): string {
  const falhas = antes.filter((t) => t.falha).map((t) => `${t.modelo}: ${t.falha}`);
  return `recuperado por ${modelo} (${falhas.join('; ')})`;
}
