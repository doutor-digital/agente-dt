import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { transcribeAudio } from './transcription.service.js';
import { FalhaDeTranscricao } from '../lib/falha-de-audio.js';
import { modelosDeReserva, motivoDeRejeicao, MOTIVO_ALFABETO, MOTIVO_ECO } from '../lib/transcricao-recuperacao.js';
import { INSTRUCAO_ANTIGA_DE_TRANSCRICAO } from '../lib/transcricao-modelo.js';

/** Rede e OpenAI de mentira: nenhum áudio, nenhuma chave e nenhum custo de verdade. */
const UNIT = { kommoAccessToken: null, openaiApiKey: 'sk-falso-de-teste-123' };
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(100)]);

type Resposta = { text: string } | { status: number; body?: unknown } | 'timeout';
let modelosChamados: string[];
let respostas: Record<string, Resposta>;

beforeEach(() => {
  modelosChamados = [];
  respostas = {};
  mock.method(axios, 'get', async () => ({ data: OGG }));
  mock.method(axios, 'post', async (_url: string, form: { _streams?: unknown[]; getBuffer?: () => Buffer }) => {
    const corpo = form.getBuffer ? form.getBuffer().toString('latin1') : '';
    const modelo = /name="model"\r\n\r\n([^\r]+)/.exec(corpo)?.[1] ?? '?';
    modelosChamados.push(modelo);
    const r = respostas[modelo];
    if (!r) throw Object.assign(new Error('sem resposta combinada'), { isAxiosError: true, response: { status: 500, data: {} } });
    if (r === 'timeout') throw Object.assign(new Error('timeout of 60000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' });
    if ('status' in r) throw Object.assign(new Error(`status ${r.status}`), { isAxiosError: true, response: { status: r.status, data: r.body ?? {} } });
    return { data: { text: r.text } };
  });
});
afterEach(() => mock.restoreAll());

const CIRILICO = 'Спасибо за просмотр';
const QUOTA = { status: 429, body: { error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota' } } };

test('modelo principal acerta: uma chamada só, sem retentativa', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: 'quero marcar uma consulta' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.text, 'quero marcar uma consulta');
  assert.equal(r.modelo, 'gpt-4o-mini-transcribe');
  assert.equal(r.recuperado, undefined);
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe']);
});

test('alfabeto não-latino no mini → tenta gpt-4o-transcribe, que acerta; o rastro diz quem salvou e por quê', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = { text: 'estou com dor na lombar' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.text, 'estou com dor na lombar');
  assert.equal(r.modelo, 'gpt-4o-transcribe');
  assert.equal(r.recuperado, 'recuperado por gpt-4o-transcribe (gpt-4o-mini-transcribe: alfabeto não-latino)');
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
});

test('eco da instrução no mini e alfabeto estranho no forte → whisper-1 é o último recurso', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: INSTRUCAO_ANTIGA_DE_TRANSCRICAO };
  respostas['gpt-4o-transcribe'] = { text: CIRILICO };
  respostas['whisper-1'] = { text: 'bom dia' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.modelo, 'whisper-1');
  assert.match(r.recuperado!, /^recuperado por whisper-1 \(gpt-4o-mini-transcribe: eco do texto de instrução; gpt-4o-transcribe: alfabeto não-latino\)$/);
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1']);
});

test('todos falham: erro igual ao de antes (mesma mensagem), mais o que foi tentado — o chamador continua tratando como inaudível', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = { text: CIRILICO };
  respostas['whisper-1'] = { text: CIRILICO };
  await assert.rejects(
    () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
    (e: Error) => /^Transcrição ininteligível \(alfabeto não-latino\) \(tentei também: gpt-4o-transcribe, whisper-1\)$/.test(e.message),
  );
  assert.equal(modelosChamados.length, 3);
});

test('SALDO esgotado NÃO é retentado: a mesma conta recusaria os outros modelos (foram 92 em 7 dias)', async () => {
  respostas['gpt-4o-mini-transcribe'] = QUOTA;
  respostas['gpt-4o-transcribe'] = { text: 'não deveria ser chamado' };
  await assert.rejects(
    () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
    (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural && e.saldo,
  );
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe']);
});

test('chave recusada (401) também não é retentada', async () => {
  respostas['gpt-4o-mini-transcribe'] = { status: 401, body: { error: { message: 'Incorrect API key' } } };
  await assert.rejects(() => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'), (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural);
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe']);
});

test('timeout / 5xx / limite por minuto no mini → o modelo forte tenta e salva', async () => {
  for (const falha of ['timeout', { status: 503 }, { status: 429, body: { error: { message: 'Rate limit reached for requests' } } }] as Resposta[]) {
    modelosChamados = [];
    respostas = { 'gpt-4o-mini-transcribe': falha, 'gpt-4o-transcribe': { text: 'oi, tudo bem' } };
    const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
    assert.equal(r.modelo, 'gpt-4o-transcribe', JSON.stringify(falha));
    assert.equal(modelosChamados.length, 2);
  }
});

test('saldo que aparece NO MEIO da cadeia encerra a cadeia (não tenta o último)', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = QUOTA;
  respostas['whisper-1'] = { text: 'não deveria ser chamado' };
  await assert.rejects(() => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'), /alfabeto não-latino/);
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
});

test('áudio sem fala (texto vazio) continua valendo como está: não gasta retentativa', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: '' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.text, '');
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe']);
});

test('reservas nunca repetem o primário; julgamento do texto', () => {
  assert.deepEqual(modelosDeReserva('gpt-4o-mini-transcribe'), ['gpt-4o-transcribe', 'whisper-1']);
  assert.deepEqual(modelosDeReserva('gpt-4o-transcribe'), ['whisper-1']);
  assert.deepEqual(modelosDeReserva('whisper-1'), ['gpt-4o-transcribe']);
  assert.equal(motivoDeRejeicao('dor na lombar'), null);
  assert.equal(motivoDeRejeicao(''), null);
  assert.equal(motivoDeRejeicao(CIRILICO), MOTIVO_ALFABETO);
  assert.equal(motivoDeRejeicao(INSTRUCAO_ANTIGA_DE_TRANSCRICAO), MOTIVO_ECO);
});
