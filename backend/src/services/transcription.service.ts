import axios from 'axios';
import FormData from 'form-data';
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { env } from '../lib/env.js';
import { resolveOpenAIApiKey } from './openai.service.js';
import { classificarErroDaOpenAI, FalhaDeTranscricao } from '../lib/falha-de-audio.js';
import { opsAlert } from '../lib/ops-alert.js';
import { mediaLogprob, modeloDeTranscricao } from '../lib/transcricao-modelo.js';
import { modelosDeReserva, motivoDaReserva, motivoDeRejeicao, resumoDaRecuperacao, TIMEOUT_DA_RESERVA_MS, valeTentarOutroModelo, type TentativaDeTranscricao } from '../lib/transcricao-recuperacao.js';

const TRANSCRIBE_URL = 'https://api.openai.com/v1/audio/transcriptions';

const TRANSCRIBE_MODEL = process.env.TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export interface TranscriptionResult {
  text: string;
  durationMs: number;
  /** modelo que entregou o texto */
  modelo: string;
  /** só quando o modelo principal falhou e outro salvou o áudio: o que foi tentado, para o rastro (sem o conteúdo da fala) */
  recuperado?: string;
}

/** O que cada tentativa devolve: o texto, ou o erro que o chamador veria se esta fosse a única tentativa. */
type Tentativa = { ok: true; text: string } | { ok: false; erro: Error; falha: string; retentavel: boolean; rejeitado?: boolean };

async function tentarModelo(audio: Buffer, ext: string, apiKey: string, modelo: string, language: string, timeoutMs: number, reserva = false): Promise<Tentativa> {
  let text: string;
  const t0 = performance.now();
  try {
    text = await pedirTranscricao(audio, ext, apiKey, modelo, language, timeoutMs, reserva);
  } catch (err) {
    const erro = err instanceof Error ? err : new Error(String(err));
    return { ok: false, erro, falha: erro.message.slice(0, 120), retentavel: valeTentarOutroModelo(err, performance.now() - t0) };
  }
  const motivo = reserva ? motivoDaReserva(text) : motivoDeRejeicao(text);
  // `rejeitado`: a OpenAI RESPONDEU (200) e o texto é que não presta — a chave e a conta estão boas, só a transcrição desse áudio saiu ruim
  if (motivo) return { ok: false, erro: new Error(`Transcrição ininteligível (${motivo})`), falha: motivo, retentavel: true, rejeitado: true };
  return { ok: true, text };
}

export async function transcribeAudio(
  unit: Pick<Unit, 'kommoAccessToken' | 'openaiApiKey'>,
  audioUrl: string,
  language: string = 'pt',
): Promise<TranscriptionResult> {
  const apiKey = env.OPENAI_TRANSCRIPTION_API_KEY || resolveOpenAIApiKey(unit);
  if (!apiKey) {
    throw new FalhaDeTranscricao('Nenhuma chave OpenAI disponível — não dá pra transcrever', true);
  }

  const t0 = performance.now();

  let audioBuf: Buffer;
  try {
    const r = await axios.get<ArrayBuffer>(audioUrl, {
      responseType: 'arraybuffer',
      timeout: 30_000,
      maxContentLength: MAX_AUDIO_BYTES,
    });
    audioBuf = Buffer.from(r.data);
  } catch (err) {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    if ((status === 401 || status === 403) && unit.kommoAccessToken) {
      logger.debug({ audioUrl, status }, 'audio download sem auth falhou, tentando com token Kommo');
      const r2 = await axios.get<ArrayBuffer>(audioUrl, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        maxContentLength: MAX_AUDIO_BYTES,
        headers: { Authorization: `Bearer ${unit.kommoAccessToken}` },
      });
      audioBuf = Buffer.from(r2.data);
    } else {
      throw new Error(`Falha ao baixar áudio (${status ?? '?'}): ${(err as Error).message}`);
    }
  }

  if (audioBuf.byteLength === 0) {
    throw new Error('Áudio vazio (0 bytes)');
  }

  const ext = detectAudioExt(audioBuf);

  // Sem `prompt`: em áudio mudo/curto o modelo devolve o PRÓPRIO texto de instrução como se fosse fala (Lia, 04/11; Caxias,
  // lead 2823748, 13/11 — a Sofia respondeu "a transcrição veio genérica"). O alfabeto estranho que o prompt evitava é pego abaixo.
  const tentativas: TentativaDeTranscricao[] = [];
  const primeira = await tentarModelo(audioBuf, ext, apiKey, TRANSCRIBE_MODEL, language, 60_000);
  let modelo = TRANSCRIBE_MODEL;
  let text: string | null = null;
  let recuperado: string | undefined;

  if (primeira.ok) {
    text = primeira.text;
  } else {
    tentativas.push({ modelo: TRANSCRIBE_MODEL, falha: primeira.falha });
    // Falha de saldo/chave não melhora com outro modelo da mesma conta: desiste na hora, como sempre fez.
    if (primeira.retentavel) {
      for (const outro of modelosDeReserva(TRANSCRIBE_MODEL)) {
        const t = await tentarModelo(audioBuf, ext, apiKey, outro, language, TIMEOUT_DA_RESERVA_MS, true);
        if (t.ok) {
          text = t.text;
          modelo = outro;
          recuperado = resumoDaRecuperacao(outro, tentativas);
          break;
        }
        tentativas.push({ modelo: outro, falha: t.falha });
        // SALDO/cota que aparecer no meio do caminho é o erro que vale: o chamador manda o áudio para a equipe (falha nossa), não pede ao paciente que escreva.
        if (t.erro instanceof FalhaDeTranscricao && t.erro.saldo) throw t.erro;
        // 401/403 da RESERVA: depende de por que a principal falhou.
        //  - principal com TEXTO REJEITADO (a OpenAI respondeu e o texto não presta): a chave funciona, então o 401/403 da reserva costuma ser «projeto sem
        //    acesso a este modelo». O áudio segue como inaudível, com o rastro «tentei também» (mandá-lo à equipe como «saldo/chave» seria alarme falso)
        //    e o João é avisado de que a reserva está sem acesso;
        //  - principal com 503/429 (ou qualquer outra falha): NÃO sabemos se a chave presta. Um 401 «Incorrect API key» na reserva é a chave quebrada,
        //    erro estrutural: sobe como sempre subiu (a equipe vê o áudio) em vez de mandar o paciente reenviar um áudio que nunca vai ser ouvido.
        if (t.erro instanceof FalhaDeTranscricao && t.erro.estrutural) {
          // 403 da reserva = o projeto não tem acesso ao modelo: problema de configuração que não passa sozinho. Avisa o João sempre (trava de 30 min por
          // modelo), inclusive quando a principal falhou por outro motivo e o erro sobe abaixo.
          if (t.erro.status === 403) {
            void opsAlert({
              chave: `transcricao:reserva-sem-acesso:${outro}`,
              title: 'Transcrição de reserva sem acesso ao modelo',
              message: `O modelo de reserva ${outro} recusou o áudio com 403 (projeto sem acesso). Enquanto isso o áudio que o modelo principal não entende (ou em que ele falha) não tem segunda chance. Libere o ${outro} no projeto da OpenAI. Erro: ${t.erro.message.slice(0, 160)}`,
            });
          }
          if (!primeira.rejeitado) {
            logger.warn({ bytes: audioBuf.byteLength, ext, tentativas, reserva: outro }, 'reserva recusada (401/403) com a principal falha por outro motivo — erro estrutural sobe');
            throw t.erro;
          }
        }
        if (!t.retentavel) break;
      }
    }
    if (text === null) {
      logger.warn({ bytes: audioBuf.byteLength, ext, tentativas }, 'transcrição falhou em todos os modelos tentados — tratando como áudio inaudível');
      if (tentativas.length > 1) primeira.erro.message += ` (tentei também: ${tentativas.slice(1).map((t) => `${t.modelo}: ${t.falha}`).join('; ')})`;
      throw primeira.erro;
    }
    logger.info({ bytes: audioBuf.byteLength, ext, modelo, tentativas }, 'transcrição recuperada por outro modelo');
  }

  logger.info(
    { chars: text.length, bytes: audioBuf.byteLength, ext, modelo, ms: Math.round(performance.now() - t0) },
    'áudio transcrito',
  );
  return { text, durationMs: Math.round(performance.now() - t0), modelo, ...(recuperado ? { recuperado } : {}) };
}

/** Uma chamada ao endpoint de transcrição com o modelo dado. Lança `FalhaDeTranscricao` quando a OpenAI recusa. */
async function pedirTranscricao(audio: Buffer, ext: string, apiKey: string, modelo: string, language: string, timeoutMs: number, reserva: boolean): Promise<string> {
  const form = new FormData();
  form.append('file', audio, { filename: `audio.${ext}`, contentType: `audio/${ext}` });
  form.append('model', modelo);
  form.append('language', language);
  // Na reserva a resposta tem que ser a mais previsível possível: é o áudio que o modelo principal já alucinou.
  if (reserva) form.append('temperature', '0');
  form.append('response_format', 'json');
  try {
    const res = await axios.post<{ text: string }>(TRANSCRIBE_URL, form, {
      headers: { ...form.getHeaders(), Authorization: `Bearer ${apiKey}` },
      timeout: timeoutMs,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    return (res.data?.text ?? '').trim();
  } catch (err) {
    return falhaDaOpenAI(err);
  }
}

/**
 * Erro do POST na OpenAI → FalhaDeTranscricao (e alerta de saldo). O axios diz só "status code 429"; o motivo (saldo × limite por
 * minuto) está no corpo. Serve a transcrição do áudio do paciente e à do conector (`transcreverComSegmentos`).
 */
function falhaDaOpenAI(err: unknown): never {
  if (!axios.isAxiosError(err)) throw err;
  const c = classificarErroDaOpenAI(err.response?.status, err.response?.data);
  if (c.saldo) {
    void opsAlert({
      chave: 'saldo:openai-transcricao',
      title: 'Áudios sem transcrição — OpenAI sem saldo',
      message:
        'A transcrição de áudio está sendo recusada por falta de saldo na OpenAI. Enquanto não recarregar, ' +
        `nenhum áudio de paciente vira texto e as conversas com áudio vão para a equipe. Erro: ${c.resumo}`,
    });
  }
  throw new FalhaDeTranscricao(`Transcrição recusada pela OpenAI (${c.resumo})`, c.estrutural, c.saldo, err.response?.status);
}

/** Um segmento do `verbose_json` do whisper-1 (só o que o conector usa). */
export interface SegmentoWhisper {
  start: number;
  end: number;
  text: string;
  avg_logprob: number;
  no_speech_prob: number;
  compression_ratio: number;
}

export interface TranscricaoComSegmentos {
  text: string;
  duration?: number;
  segments: SegmentoWhisper[];
}

/** O limite da OpenAI por arquivo de áudio. */
export const LIMITE_ARQUIVO_OPENAI_BYTES = MAX_AUDIO_BYTES;

/**
 * Transcreve um áudio JÁ em memória pedindo os SEGMENTOS (tempos, confiança): whisper-1, `verbose_json`, temperatura 0, idioma fixo.
 * O gpt-4o-mini-transcribe não devolve segmentos. Mesma chave e mesmo tratamento de erro da transcrição de paciente.
 */
export async function transcreverComSegmentos(
  audio: Buffer,
  o: { ext: string; prompt?: string; language?: string; apiKey?: string; timeoutMs?: number; duracaoSeg?: number; modelo?: string },
): Promise<TranscricaoComSegmentos> {
  const apiKey = o.apiKey || env.OPENAI_TRANSCRIPTION_API_KEY || env.OPENAI_API_KEY;
  if (!apiKey) throw new FalhaDeTranscricao('Nenhuma chave OpenAI disponível — não dá pra transcrever', true);
  if (audio.byteLength === 0) throw new Error('Áudio vazio (0 bytes)');
  if (audio.byteLength > MAX_AUDIO_BYTES) throw new Error('Áudio acima do limite de 25 MB da OpenAI (corte em pedaços antes)');
  const modelo = o.modelo ?? modeloDeTranscricao();
  if (modelo !== 'whisper-1') return transcreverGpt4o(audio, apiKey, modelo, o);
  const form = new FormData();
  form.append('file', audio, { filename: `audio.${o.ext}`, contentType: `audio/${o.ext}` });
  form.append('model', 'whisper-1');
  form.append('language', o.language ?? 'pt');
  form.append('temperature', '0');
  // sem texto de instrução: em trecho mudo o modelo devolvia o próprio prompt como se fosse fala (relato da Lia, 04/11)
  if (o.prompt?.trim()) form.append('prompt', o.prompt);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  try {
    const res = await axios.post<{ text?: string; duration?: number; segments?: SegmentoWhisper[] }>(TRANSCRIBE_URL, form, {
      headers: { ...form.getHeaders(), Authorization: `Bearer ${apiKey}` },
      timeout: o.timeoutMs ?? 180_000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    return { text: (res.data?.text ?? '').trim(), duration: res.data?.duration, segments: res.data?.segments ?? [] };
  } catch (err) {
    return falhaDaOpenAI(err);
  }
}

/** gpt-4o(-mini)-transcribe: um pedaço curto vira UM segmento (0 → duracaoSeg), com a confiança da média dos logprobs. Sem prompt. */
async function transcreverGpt4o(
  audio: Buffer,
  apiKey: string,
  modelo: string,
  o: { ext: string; language?: string; timeoutMs?: number; duracaoSeg?: number },
): Promise<TranscricaoComSegmentos> {
  const form = new FormData();
  form.append('file', audio, { filename: `audio.${o.ext}`, contentType: `audio/${o.ext}` });
  form.append('model', modelo);
  form.append('language', o.language ?? 'pt');
  form.append('temperature', '0');
  form.append('response_format', 'json');
  form.append('include[]', 'logprobs');
  try {
    const res = await axios.post<{ text?: string; logprobs?: Array<{ logprob?: number }> }>(TRANSCRIBE_URL, form, {
      headers: { ...form.getHeaders(), Authorization: `Bearer ${apiKey}` },
      timeout: o.timeoutMs ?? 180_000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    const text = (res.data?.text ?? '').trim();
    const fim = o.duracaoSeg && o.duracaoSeg > 0 ? o.duracaoSeg : 0;
    const segments: SegmentoWhisper[] = text
      ? [{ start: 0, end: fim, text, avg_logprob: mediaLogprob(res.data?.logprobs), no_speech_prob: 0, compression_ratio: 1 }]
      : [];
    return { text, duration: fim || undefined, segments };
  } catch (err) {
    return falhaDaOpenAI(err);
  }
}

function detectAudioExt(buf: Buffer): string {
  if (buf.length < 4) return 'ogg';
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return 'ogg';
  if ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || buf[0] === 0xff) return 'mp3';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'wav';
  if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return 'm4a';
  return 'ogg';
}
