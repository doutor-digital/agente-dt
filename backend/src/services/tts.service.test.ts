import test, { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { corpoElevenLabs, ESTABILIDADE_MINIMA_V3, IDIOMA_DA_VOZ, sintetizarComElevenLabs } from './tts.service.js';

type Settings = { stability: number; similarity_boost: number; style: number; use_speaker_boost: boolean };
const settings = (c: Record<string, unknown>) => c.voice_settings as Settings;

test('v3: manda language_code pt (a ElevenLabs aceita no v3)', () => {
  const c = corpoElevenLabs('Oi! Posso te ajudar?', 'eleven_v3');
  assert.equal(c.language_code, IDIOMA_DA_VOZ);
  assert.equal(c.language_code, 'pt');
  assert.equal(c.model_id, 'eleven_v3');
  assert.equal(c.text, 'Oi! Posso te ajudar?');
});

test('v3: stability 0 («Creative») sobe para 0.5 («Natural»), mesmo com o env em 0', () => {
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v3', { stability: 0 })).stability, ESTABILIDADE_MINIMA_V3);
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v3', { stability: 0.35 })).stability, 0.5);
  assert.equal(ESTABILIDADE_MINIMA_V3, 0.5);
});

test('v3: stability acima do piso é respeitada', () => {
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v3', { stability: 0.5 })).stability, 0.5);
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v3', { stability: 1 })).stability, 1);
});

test('v4 e v4_turbo têm o mesmo piso de stability', () => {
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v4', { stability: 0 })).stability, 0.5);
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v4_turbo', { stability: 0 })).stability, 0.5);
});

test('o resto dos ajustes de voz segue o pedido (style, similaridade, speaker boost)', () => {
  const s = settings(corpoElevenLabs('x', 'eleven_v3', { stability: 0, style: 0.7 }));
  assert.equal(s.style, 0.7);
  assert.equal(s.similarity_boost, 0.8);
  assert.equal(s.use_speaker_boost, true);
});

test('flash/turbo v2.5: language_code pt, e a stability baixa NÃO é mexida (o piso é só do v3/v4)', () => {
  for (const m of ['eleven_flash_v2_5', 'eleven_turbo_v2_5']) {
    const c = corpoElevenLabs('x', m, { stability: 0.2 });
    assert.equal(c.language_code, 'pt', m);
    assert.equal(settings(c).stability, 0.2, m);
  }
});

test('multilingual_v2 NÃO recebe language_code (a doc diz que não suporta)', () => {
  const c = corpoElevenLabs('x', 'eleven_multilingual_v2', { stability: 0.4 });
  assert.equal('language_code' in c, false);
  assert.equal(settings(c).stability, 0.4);
});

test('modelos fora da lista (multilingual_v1, turbo_v2) seguem sem language_code', () => {
  for (const m of ['eleven_multilingual_v1', 'eleven_turbo_v2', 'eleven_monolingual_v1']) {
    assert.equal('language_code' in corpoElevenLabs('x', m), false, m);
  }
});

test('stability fica em [0, 1] em qualquer modelo', () => {
  assert.equal(settings(corpoElevenLabs('x', 'eleven_v3', { stability: 2 })).stability, 1);
  assert.equal(settings(corpoElevenLabs('x', 'eleven_flash_v2_5', { stability: -1 })).stability, 0);
});

afterEach(() => mock.restoreAll());

test('sintetizarComElevenLabs envia à ElevenLabs o corpo com idioma pt e stability >= 0.5 no v3', async () => {
  let url = '';
  let enviado: Record<string, unknown> = {};
  mock.method(axios, 'post', async (u: string, corpo: Record<string, unknown>) => {
    url = u;
    enviado = corpo;
    return { data: new Uint8Array([1, 2, 3]).buffer };
  });
  const r = await sintetizarComElevenLabs('  Combinado, Marina! Dia 10/12, às 14h.  ', { apiKey: 'xi-falsa', voiceId: 'vozFalsa123', modelId: 'eleven_v3' });
  assert.match(url, /\/v1\/text-to-speech\/vozFalsa123$/);
  assert.equal(enviado.text, 'Combinado, Marina! Dia 10/12, às 14h.');
  assert.equal(enviado.model_id, 'eleven_v3');
  assert.equal(enviado.language_code, 'pt');
  assert.ok(settings(enviado).stability >= 0.5);
  assert.equal(r.provedor, 'elevenlabs');
  assert.equal(r.audio.length, 3);
});
