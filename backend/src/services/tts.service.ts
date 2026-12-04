import axios from 'axios';
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { audioProtegido, vozPropriaDaUnidade } from '../lib/audio-protegido-regras.js';
import { resolveOpenAIApiKey } from './openai.service.js';

/**
 * Voz da Sofia (texto → nota de voz).
 *
 * Dois provedores, escolhidos por env:
 *  - **ElevenLabs** (padrão quando `ELEVENLABS_API_KEY` existe): decisão do João em
 *    05/09/2026 depois de ouvir as vozes da OpenAI ("ainda muito robótica"). Voz em
 *    português do Brasil escolhida por ele (`ELEVENLABS_VOICE_ID`). Sai direto em
 *    Ogg/Opus (`opus_48000_64`), que é o único formato que o WhatsApp trata como
 *    MENSAGEM DE VOZ (onda + play); mp3 vira anexo para baixar.
 *  - **OpenAI** (`gpt-4o-mini-tts`): reserva. Se o ElevenLabs falhar (cota, 5xx) e
 *    houver chave OpenAI, a resposta ainda sai em voz por aqui — com direção de fala
 *    em português para não soar lida.
 *
 * Quem chama (`resposta-em-voz`) trata QUALQUER exceção como "responda em texto".
 */

export type ProvedorTts = 'elevenlabs' | 'openai';

const ELEVEN_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY?.trim() || '';
const ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID?.trim() || '';
/**
 * `eleven_v3` = o mais expressivo (foi o que o João achou menos "IA" em 05/09/2026) ·
 * `eleven_multilingual_v2` = estável · `eleven_flash_v2_5` = ~1 s e metade do custo.
 */
const ELEVEN_MODEL = process.env.ELEVENLABS_MODEL_ID || 'eleven_v3';
const ELEVEN_FORMAT = process.env.ELEVENLABS_OUTPUT_FORMAT || 'opus_48000_64';
/** Menos estabilidade = mais variação e emoção. No v3 o piso é 0.5 (ver `corpoElevenLabs`), seja qual for o env. */
const ELEVEN_STABILITY = numeroDoEnv(process.env.ELEVENLABS_STABILITY, 0.35);
const ELEVEN_STYLE = numeroDoEnv(process.env.ELEVENLABS_STYLE, 0.55);
/** Idioma de TODA fala da Sofia: o paciente é brasileiro e o texto já vem em português. */
export const IDIOMA_DA_VOZ = 'pt';
/** v3 e v4 têm o modo «Creative» em stability 0 (a doc da ElevenLabs): ele improvisa a fala, e voz clonada pode mudar de sotaque. */
export const ESTABILIDADE_MINIMA_V3 = 0.5;

/** Lista de INCLUSÃO: só os modelos que a ElevenLabs documenta com `language_code` (v3, v4 e a família v2.5 flash/turbo). Os demais (multilingual_v1/v2, turbo_v2...) ficam sem o campo, como antes. */
const MODELO_COM_IDIOMA = /^eleven_v[34]|v2_5/i;

function numeroDoEnv(valor: string | undefined, padrao: number): number {
  if (valor == null || valor.trim() === '') return padrao;
  const n = Number(valor);
  return Number.isFinite(n) ? n : padrao;
}

const OPENAI_URL = 'https://api.openai.com/v1/audio/speech';
const OPENAI_MODEL = process.env.TTS_MODEL || 'gpt-4o-mini-tts';
const OPENAI_VOICE = process.env.TTS_VOICE || 'marin';
const OPENAI_INSTRUCTIONS =
  process.env.TTS_INSTRUCTIONS ||
  'Você é a Sofia, uma atendente brasileira de uma clínica de coluna, falando pelo WhatsApp. ' +
    'Português do Brasil, sotaque neutro. Tom caloroso, simpático e natural de conversa: ritmo tranquilo, ' +
    'entonação viva, pequenas pausas naturais entre as frases, sorriso na voz. Nunca soe robótica, apressada ' +
    'ou como quem lê um texto.';
const OPENAI_FORMAT = 'opus';

/** Acima disso o áudio fica longo demais pra um retorno de WhatsApp. */
const MAX_CHARS = 900;

export interface SpeechResult {
  audio: Buffer;
  durationMs: number;
  chars: number;
  provedor: ProvedorTts;
  voz: string;
}

export function provedorTts(): ProvedorTts {
  const pedido = (process.env.TTS_PROVIDER || '').toLowerCase();
  if (pedido === 'openai') return 'openai';
  if (pedido === 'elevenlabs') return 'elevenlabs';
  return ELEVEN_KEY && ELEVEN_VOICE ? 'elevenlabs' : 'openai';
}

export interface OpcoesEleven {
  /** Troca a voz só nesta chamada (usado para gerar amostras de escolha). */
  voiceId?: string;
  modelId?: string;
  apiKey?: string;
}

/**
 * Corpo do POST na ElevenLabs. Duas travas contra a fala sair em outro idioma ou sotaque:
 *  - `language_code: 'pt'` nos modelos que o aceitam. A doc da ElevenLabs diz que o parâmetro "força o idioma do modelo e a
 *    normalização do texto" e que o `eleven_multilingual_v2` NÃO o suporta; o v3 o lista (e respondeu HTTP 200 num teste manual, 04/12/2026).
 *  - no v3/v4, `stability` nunca abaixo de 0.5 («Natural»): em 0 («Creative») o modelo improvisa, e a voz da rede é um clone
 *    profissional, que a própria doc diz não estar otimizado para o v3.
 */
export function corpoElevenLabs(
  text: string,
  modelId: string,
  ajustes: { stability?: number; style?: number } = {},
): Record<string, unknown> {
  const stabilityPedida = ajustes.stability ?? ELEVEN_STABILITY;
  const v3ou4 = /^eleven_v[34]/i.test(modelId);
  const stability = Math.min(1, Math.max(v3ou4 ? ESTABILIDADE_MINIMA_V3 : 0, stabilityPedida));
  const corpo: Record<string, unknown> = {
    text,
    model_id: modelId,
    voice_settings: { stability, similarity_boost: 0.8, style: ajustes.style ?? ELEVEN_STYLE, use_speaker_boost: true },
  };
  if (MODELO_COM_IDIOMA.test(modelId)) corpo.language_code = IDIOMA_DA_VOZ;
  return corpo;
}

/** ElevenLabs → Ogg/Opus. Lança em qualquer falha (quem chama decide o fallback). */
export async function sintetizarComElevenLabs(text: string, opts: OpcoesEleven = {}): Promise<SpeechResult> {
  const apiKey = opts.apiKey ?? ELEVEN_KEY;
  const voiceId = opts.voiceId ?? ELEVEN_VOICE;
  const modelId = opts.modelId ?? ELEVEN_MODEL;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY ausente');
  if (!voiceId) throw new Error('ELEVENLABS_VOICE_ID ausente — escolha a voz da Sofia');
  const clean = text.trim().slice(0, MAX_CHARS);
  if (!clean) throw new Error('texto vazio — nada pra sintetizar');

  const t0 = performance.now();
  const corpo = corpoElevenLabs(clean, modelId);

  try {
    const r = await axios.post<ArrayBuffer>(`${ELEVEN_URL}/${voiceId}`, corpo, {
      params: { output_format: ELEVEN_FORMAT },
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/ogg' },
      responseType: 'arraybuffer',
      timeout: 45_000,
    });
    const audio = Buffer.from(r.data);
    const durationMs = Math.round(performance.now() - t0);
    logger.info({ provedor: 'elevenlabs', voz: voiceId, modelo: modelId, chars: clean.length, bytes: audio.length, durationMs }, 'tts: áudio gerado');
    return { audio, durationMs, chars: clean.length, provedor: 'elevenlabs', voz: voiceId };
  } catch (err) {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    const detalhe = axios.isAxiosError(err) && err.response?.data ? Buffer.from(err.response.data as ArrayBuffer).toString().slice(0, 200) : '';
    logger.warn({ status, detalhe, voz: voiceId, chars: clean.length }, 'tts: ElevenLabs falhou');
    throw new Error(`ElevenLabs HTTP ${status ?? '?'} ${detalhe}`.trim());
  }
}

/** OpenAI gpt-4o-mini-tts → Ogg/Opus, com direção de fala em português. */
export async function sintetizarComOpenAI(unit: Pick<Unit, 'openaiApiKey'>, text: string): Promise<SpeechResult> {
  const apiKey = resolveOpenAIApiKey(unit);
  if (!apiKey) throw new Error('Nenhuma chave OpenAI disponível — não dá pra gerar áudio');
  const clean = text.trim().slice(0, MAX_CHARS);
  if (!clean) throw new Error('texto vazio — nada pra sintetizar');

  const t0 = performance.now();
  try {
    const r = await axios.post<ArrayBuffer>(
      OPENAI_URL,
      { model: OPENAI_MODEL, voice: OPENAI_VOICE, input: clean, instructions: OPENAI_INSTRUCTIONS, response_format: OPENAI_FORMAT },
      { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, responseType: 'arraybuffer', timeout: 45_000 },
    );
    const audio = Buffer.from(r.data);
    const durationMs = Math.round(performance.now() - t0);
    logger.info({ provedor: 'openai', voz: OPENAI_VOICE, chars: clean.length, bytes: audio.length, durationMs }, 'tts: áudio gerado');
    return { audio, durationMs, chars: clean.length, provedor: 'openai', voz: OPENAI_VOICE };
  } catch (err) {
    const status = axios.isAxiosError(err) ? err.response?.status : undefined;
    logger.warn({ err: String(err), status, chars: clean.length }, 'tts: OpenAI falhou');
    throw err;
  }
}

/**
 * Voz da Sofia com o provedor configurado. ElevenLabs primeiro; se ele falhar e a
 * unidade tiver chave OpenAI, cai para a OpenAI (melhor voz sintética que silêncio).
 *
 * Unidade PROTEGIDA (lib/audio-protegido-regras.ts): só a voz própria dela. Sem essa voz, ou se ela falhar, lança e a resposta
 * segue em texto. Nunca usa a voz da rede nem a reserva da OpenAI, que se apresenta como atendente de clínica.
 */
export async function sintetizarFala(unit: Pick<Unit, 'openaiApiKey' | 'slug'>, text: string): Promise<SpeechResult> {
  if (audioProtegido(unit.slug)) {
    const voiceId = vozPropriaDaUnidade(unit.slug);
    if (!voiceId) throw new Error('unidade protegida sem voz própria — não gera áudio');
    return sintetizarComElevenLabs(text, { voiceId });
  }
  if (provedorTts() === 'elevenlabs') {
    try {
      return await sintetizarComElevenLabs(text);
    } catch (err) {
      if (!resolveOpenAIApiKey(unit)) throw err;
      logger.warn({ err: String(err) }, 'tts: ElevenLabs falhou — usando OpenAI como reserva');
    }
  }
  return sintetizarComOpenAI(unit, text);
}
