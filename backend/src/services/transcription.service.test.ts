import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { transcribeAudio } from './transcription.service.js';
import { FalhaDeTranscricao } from '../lib/falha-de-audio.js';
import { modelosDeReserva, motivoDaReserva, motivoDeRejeicao, MOTIVO_ALFABETO, MOTIVO_ECO, ORCAMENTO_PARA_RETENTAR_MS, valeTentarOutroModelo } from '../lib/transcricao-recuperacao.js';
import { INSTRUCAO_ANTIGA_DE_TRANSCRICAO } from '../lib/transcricao-modelo.js';

/** Rede e OpenAI de mentira: nenhum áudio, nenhuma chave e nenhum custo de verdade. */
const UNIT = { kommoAccessToken: null, openaiApiKey: 'sk-falso-de-teste-123' };
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(100)]);

type Resposta = { text: string } | { status: number; body?: unknown } | 'timeout';
let modelosChamados: string[];
let corpos: string[];
let respostas: Record<string, Resposta>;

beforeEach(() => {
  modelosChamados = [];
  corpos = [];
  respostas = {};
  // o aviso de saldo (opsAlert) usa fetch: nada sai do teste
  mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 200 }));
  mock.method(axios, 'get', async () => ({ data: OGG }));
  mock.method(axios, 'post', async (_url: string, form: { _streams?: unknown[]; getBuffer?: () => Buffer }) => {
    const corpo = form.getBuffer ? form.getBuffer().toString('latin1') : '';
    corpos.push(corpo);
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

test('eco da instrução no mini → o forte acerta; o motivo do eco vai para o rastro', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: INSTRUCAO_ANTIGA_DE_TRANSCRICAO };
  respostas['gpt-4o-transcribe'] = { text: 'bom dia, quero marcar consulta' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.modelo, 'gpt-4o-transcribe');
  assert.equal(r.recuperado, 'recuperado por gpt-4o-transcribe (gpt-4o-mini-transcribe: eco do texto de instrução)');
});

test('a reserva devolve frase curta e latina («Obrigado.» = alucinação clássica): NÃO vale, o áudio segue «inaudível» como antes', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = { text: 'Obrigado.' };
  await assert.rejects(
    () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
    (e: Error) => /^Transcrição ininteligível \(alfabeto não-latino\) \(tentei também: gpt-4o-transcribe: texto curto demais/.test(e.message),
  );
  // o principal NÃO ganha essa trava: fala curta legítima («sim») continua passando como sempre passou
  modelosChamados = [];
  respostas = { 'gpt-4o-mini-transcribe': { text: 'sim' } };
  assert.equal((await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg')).text, 'sim');
});

test('os dois falham: erro igual ao de antes (mesma mensagem) + o que o forte respondeu; whisper-1 NUNCA é chamado (alucina em latim)', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = { text: CIRILICO };
  respostas['whisper-1'] = { text: 'Obrigado por assistir.' };
  await assert.rejects(
    () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
    (e: Error) => /^Transcrição ininteligível \(alfabeto não-latino\) \(tentei também: gpt-4o-transcribe: alfabeto não-latino\)$/.test(e.message),
  );
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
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

test('5xx / limite por minuto no mini (falha RÁPIDA) → o modelo forte tenta e salva', async () => {
  for (const falha of [{ status: 503 }, { status: 429, body: { error: { message: 'Rate limit reached for requests' } } }] as Resposta[]) {
    modelosChamados = [];
    respostas = { 'gpt-4o-mini-transcribe': falha, 'gpt-4o-transcribe': { text: 'oi, tudo bem com você' } };
    const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
    assert.equal(r.modelo, 'gpt-4o-transcribe', JSON.stringify(falha));
    assert.equal(modelosChamados.length, 2);
  }
});

test('saldo que aparece NA RETENTATIVA é o erro que sobe: falha nossa, o áudio vai para a equipe (não pede ao paciente para escrever)', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = QUOTA;
  await assert.rejects(
    () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
    (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural && e.saldo,
  );
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
});

test('a RESERVA recusada por acesso (403 «projeto sem acesso ao modelo») ou chave (401) NÃO é saldo: segue inaudível, com o rastro «tentei também»', async () => {
  for (const status of [403, 401]) {
    modelosChamados = [];
    respostas = {
      'gpt-4o-mini-transcribe': { text: CIRILICO },
      'gpt-4o-transcribe': { status, body: { error: { message: 'Project does not have access to model gpt-4o-transcribe', code: 'model_not_found' } } },
    };
    await assert.rejects(
      () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
      (e: unknown) => !(e instanceof FalhaDeTranscricao) && /^Transcrição ininteligível \(alfabeto não-latino\) \(tentei também: gpt-4o-transcribe: Transcrição recusada pela OpenAI \(\d{3} /.test((e as Error).message),
      String(status),
    );
    assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
  }
  // o 403 («sem acesso ao modelo») avisa o João (a trava de 30 min por modelo vive no módulo: no máximo um aviso, e aqui ele tem de ter saído)
  const avisos = (globalThis.fetch as unknown as { mock: { calls: Array<{ arguments: unknown[] }> } }).mock.calls.filter((c) => String(c.arguments[0]).endsWith('/notify'));
  assert.equal(avisos.length, 1);
  assert.match(String((avisos[0]!.arguments[1] as { body: string }).body), /Transcrição de reserva sem acesso/);
});

test('principal com 503 ou 429 (limite) e a RESERVA recusa a chave (401 «Incorrect API key») ou o acesso (403): é erro ESTRUTURAL — a equipe vê o áudio, o paciente NÃO é mandado reenviar', async () => {
  const principais: Resposta[] = [{ status: 503 }, { status: 429, body: { error: { message: 'Rate limit reached for requests' } } }];
  const reservas: Resposta[] = [
    { status: 401, body: { error: { message: 'Incorrect API key provided: sk-proj-****', code: 'invalid_api_key' } } },
    { status: 403, body: { error: { message: 'Project does not have access to model gpt-4o-transcribe', code: 'model_not_found' } } },
  ];
  for (const principal of principais) {
    for (const reserva of reservas) {
      modelosChamados = [];
      respostas = { 'gpt-4o-mini-transcribe': principal, 'gpt-4o-transcribe': reserva };
      await assert.rejects(
        () => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'),
        (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural && !e.saldo,
        `${JSON.stringify(principal)} + ${JSON.stringify(reserva)}`,
      );
      assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe']);
    }
  }
});

test('principal com 503 e a reserva sem saldo: continua subindo como saldo', async () => {
  respostas = { 'gpt-4o-mini-transcribe': { status: 503 }, 'gpt-4o-transcribe': QUOTA };
  await assert.rejects(() => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'), (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural && e.saldo);
});

test('principal com 503 e a reserva também 503: não estrutural (inaudível, o paciente pode reenviar)', async () => {
  respostas = { 'gpt-4o-mini-transcribe': { status: 503 }, 'gpt-4o-transcribe': { status: 503 } };
  await assert.rejects(() => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'), (e: unknown) => !(e instanceof FalhaDeTranscricao && e.estrutural));
});

test('a RESERVA sem cota (insufficient_quota) ou billing_hard_limit continua subindo como saldo', async () => {
  for (const corpo of [QUOTA, { status: 429, body: { error: { type: 'billing_hard_limit_reached', message: 'Billing hard limit has been reached' } } }]) {
    respostas = { 'gpt-4o-mini-transcribe': { text: CIRILICO }, 'gpt-4o-transcribe': corpo };
    await assert.rejects(() => transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg'), (e: unknown) => e instanceof FalhaDeTranscricao && e.estrutural && e.saldo);
  }
});

test('a retentativa pede temperatura 0; a chamada principal segue como sempre foi (sem temperatura)', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: CIRILICO };
  respostas['gpt-4o-transcribe'] = { text: 'oi, tudo bem com você' };
  await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(corpos.length, 2);
  assert.doesNotMatch(corpos[0], /name="temperature"/);
  assert.match(corpos[1], /name="temperature"\r\n\r\n0/);
});

test('OpenAI lenta (a 1ª tentativa já gastou o orçamento) não é retentada: segurar a resposta ao paciente seria pior', () => {
  const erro = new FalhaDeTranscricao('Transcrição recusada pela OpenAI (?)', false);
  assert.equal(valeTentarOutroModelo(erro, 1_000), true);
  assert.equal(valeTentarOutroModelo(erro, ORCAMENTO_PARA_RETENTAR_MS), false);
  assert.equal(valeTentarOutroModelo(new FalhaDeTranscricao('x', true), 0), false, 'estrutural nunca');
  assert.equal(valeTentarOutroModelo(new Error('rede'), 0), false);
});

test('áudio sem fala (texto vazio) continua valendo como está: não gasta retentativa', async () => {
  respostas['gpt-4o-mini-transcribe'] = { text: '' };
  const r = await transcribeAudio(UNIT, 'https://exemplo.invalid/a.ogg');
  assert.equal(r.text, '');
  assert.deepEqual(modelosChamados, ['gpt-4o-mini-transcribe']);
});

test('reservas nunca repetem o primário; julgamento do texto', () => {
  assert.deepEqual(modelosDeReserva('gpt-4o-mini-transcribe'), ['gpt-4o-transcribe']);
  assert.deepEqual(modelosDeReserva('gpt-4o-transcribe'), [], 'já é o mais forte: não há para onde subir');
  assert.deepEqual(modelosDeReserva('whisper-1'), ['gpt-4o-transcribe']);
  assert.equal(motivoDeRejeicao('dor na lombar'), null);
  assert.equal(motivoDeRejeicao(''), null);
  assert.equal(motivoDaReserva('dor na lombar'), null);
  assert.match(motivoDaReserva('Obrigado.') ?? '', /curto demais/);
  assert.equal(motivoDaReserva(''), null, 'sem fala continua sendo «sem fala», não rejeição');
  assert.equal(motivoDeRejeicao(CIRILICO), MOTIVO_ALFABETO);
  assert.equal(motivoDeRejeicao(INSTRUCAO_ANTIGA_DE_TRANSCRICAO), MOTIVO_ECO);
});
