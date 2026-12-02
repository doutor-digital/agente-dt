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

/**
 * O modelo para tentar DEPOIS do primário. Só um: o `whisper-1` NÃO entra de propósito — em áudio mudo, curto ou ruidoso ele inventa frases em
 * alfabeto latino («Obrigado por assistir.») que passariam pelas travas e virariam fala do paciente; hoje esse áudio cai em «inaudível», que é o certo.
 * Nunca repete o que já falhou.
 */
export function modelosDeReserva(primario: string): string[] {
  return [MODELO_FORTE].filter((m) => m !== primario);
}

/**
 * Se a primeira tentativa já gastou isto, a OpenAI está lenta: tentar de novo só seguraria a resposta ao paciente. Por isso o TIMEOUT de 60 s do
 * primário NÃO é retentado (a decisão é de propósito): a retentativa é para falha rápida (5xx, 429 por minuto) e para texto ruim.
 */
export const ORCAMENTO_PARA_RETENTAR_MS = 20_000;
/** Teto da tentativa de reserva (o primário tem 60 s): no pior caso a transcrição passa de 60 s para 80 s, nunca mais. */
export const TIMEOUT_DA_RESERVA_MS = 30_000;

/** Quantas palavras o texto da reserva precisa ter para valer (o motivo está em `motivoDaReserva`). */
export const PALAVRAS_MINIMAS_DA_RESERVA = 3;

const contarPalavras = (t: string): number => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).length;

/**
 * Texto que veio da RESERVA: além das travas de sempre, tem que ter corpo. O áudio que chega aqui já fez o modelo principal alucinar (mudo, curto
 * ou ruidoso), e um modelo mais forte ainda pode devolver uma frase latina inventada de uma palavra («Obrigado.»), que passaria pelas travas e
 * viraria fala do paciente. Texto curto demais continua como estava antes deste PR: «inaudível». Conservador de propósito: sem dado para calibrar.
 */
export function motivoDaReserva(text: string): string | null {
  const m = motivoDeRejeicao(text);
  if (m) return m;
  if (text && contarPalavras(text) < PALAVRAS_MINIMAS_DA_RESERVA) return `texto curto demais para confiar (menos de ${PALAVRAS_MINIMAS_DA_RESERVA} palavras)`;
  return null;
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

/** Vale tentar outro modelo depois deste erro? Só quando o problema pode ser do modelo (instabilidade, limite de uso) e a OpenAI não está lenta. */
export function valeTentarOutroModelo(err: unknown, gastoMs = 0): boolean {
  if (gastoMs >= ORCAMENTO_PARA_RETENTAR_MS) return false;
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
