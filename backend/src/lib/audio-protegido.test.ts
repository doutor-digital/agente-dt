import test from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { defeitoDaNotaDeVoz, MAX_BYTES_NOTA_DE_VOZ, podeVirarAudioProtegido, textoParaFala, vozPropriaDaUnidade } from './audio-protegido-regras.js';
import {
  depsDaTravaDepoisDoAudio,
  enviarVozPreparada,
  estadoDoAudioProtegido,
  listaDeTesteDoAudio,
  prepararVozProtegida,
  TETO_DA_LEITURA_MS,
  textoFoiPulado,
  type DepsAudioProtegido,
  type VozPreparada,
} from './audio-protegido.js';
import { tentarNotaDeVoz, type TentativaDeVoz } from './resposta-em-voz.js';
import { automacaoPorId } from './automacoes.js';
import { _semearParaTeste } from './automacoes-estado.js';
import { sintetizarFala } from '../services/tts.service.js';
import { createKommoClient } from '../services/kommo.service.js';
import { mensagensOficiaisDaUnidade } from '../services/kommo-talks.service.js';
import { prisma } from './prisma.js';
import { separarSessaoDaEquipe, type MensagemOficial } from '../services/kommo-talks-normalizar.js';
import { DEPS_ANTES_DE_ENVIAR_PADRAO, portaDaEquipe, travaAntesDeEnviar, type DepsAntesDeEnviar } from './pausa-equipe.js';
import { _limparPausasProprias, registrarPausaPropria } from './pausa-propria.js';
import { drenarCoalescer, estaDesligando, flushAll, scheduleAgentRun, _sairDoDesligamento } from './agent-coalescer.js';
import { registrarTentativaDeAudio, semNotasDasTentativas, tentativasDeAudio, TITULO_TENTATIVA_DE_AUDIO } from './audio-tentativa.js';
import { equipeRespondeuDepois, recuperarTurnosPerdidos, type DepsRecuperacao } from './recuperar-turnos.js';
import { separarFalhas } from './voz-sessao-worker.js';

const SLUG = 'magalhaes-advocacia';
const CLINICA = 'doutor-hernia-serra';
const TESTE = '5511900000001';
const FALA = 'Sinto muito por isso. Você pode me contar um pouco mais sobre o que aconteceu?';

function ogg(canais = 1, tamanho = 200): Buffer {
  const b = Buffer.alloc(tamanho);
  b.write('OggS', 0, 'latin1');
  b.write('OpusHead', 28, 'latin1');
  b[36] = 1;
  b[37] = canais;
  return b;
}

type Arg = Parameters<typeof prepararVozProtegida>[0];
function tentativa(extra: Partial<Arg> = {}, unidade: Partial<Unit> = {}): { a: Arg; passos: string[] } {
  const passos: string[] = [];
  const a = {
    unit: { id: 'u1', slug: SLUG, kommoSubdomain: 'teste', voiceReplyEnabled: true, ...unidade } as Unit,
    leadId: 1, reply: FALA, audioUrl: 'https://exemplo.invalid/a.ogg', chatId: 'c', talkId: '2', contactId: '3', authorId: 'p', accountId: 4,
    modoWidget: false,
    recorder: { traceId: 't', step: async (s: { title: string }) => void passos.push(s.title) },
    ...extra,
  } as Arg;
  return { a, passos };
}

function deps(extra: Partial<DepsAudioProtegido> = {}): { d: DepsAudioProtegido; chamou: string[]; avisos: Array<{ texto: string; chave: string }> } {
  const chamou: string[] = [];
  const avisos: Array<{ texto: string; chave: string }> = [];
  const d: DepsAudioProtegido = {
    estado: () => 'ligado',
    lista: () => new Set([TESTE]),
    voz: () => 'VozDoEscritorio1',
    telefone: async () => (chamou.push('telefone'), TESTE),
    sintetizar: async (_u, texto) => (chamou.push(`voz:${texto}`), { audio: ogg(), durationMs: 1, chars: texto.length, provedor: 'elevenlabs' as const, voz: 'x' }),
    subir: async () => (chamou.push('subir'), { uuid: 'u', versionUuid: 'v' }),
    registrar: async () => void chamou.push('registrar'),
    enviar: async () => (chamou.push('enviar'), { messageId: 'm', deliveryStatus: 1 }),
    verificar: async () => (chamou.push('verificar'), { encontrada: true, deliveryStatus: 2, erro: null }),
    semSessao: async () => false,
    garantirToken: async () => (chamou.push('token'), undefined),
    avisar: async (texto, chave) => (avisos.push({ texto, chave }), true),
    esperar: async () => undefined,
    desligando: () => false,
    ...extra,
  };
  return { d, chamou, avisos };
}
const PRONTA: VozPreparada = { arquivo: { uuid: 'u', versionUuid: 'v', nome: 'n.ogg' }, chars: 10, bytes: 200 };

// ── filtro ──────────────────────────────────────────────────────────────────

test('acolhimento e pergunta simples viram áudio, com ou sem emoji', () => {
  for (const t of [
    FALA,
    'Olá, boa tarde!',
    'Entendi. Obrigada pelo áudio 😊',
    'Como posso te ajudar hoje?',
    'Olá, tudo bem?',
    'Prefere continuar por texto ou por áudio?',
    'Imagino que não seja fácil. Fique à vontade para contar.',
  ]) assert.deepEqual(podeVirarAudioProtegido(t), { ok: true }, t);
  assert.equal(textoParaFala('Entendi 👍🏽 ☺️ ❤️ 👨‍👩‍👧'), 'Entendi');
  assert.deepEqual(podeVirarAudioProtegido('Olá, tudo bem?'.normalize('NFD')), { ok: true }, 'acento decomposto é a mesma palavra');
});

test('valor, prazo, endereço, documento, dado pessoal e orientação ficam em texto — inclusive por extenso', () => {
  for (const t of [
    'A consulta custa R$ 300.', 'São trezentos reais.', 'O prazo é de dez dias.', 'Você tem até amanhã.', 'Te esperamos na sexta-feira.',
    'Ficamos na Rua das Flores, no centro.', 'Veja em exemplo.com.br', 'Pode me mandar o seu RG?', 'Você tem a carteira de trabalho?',
    'Olá, Maria!', 'Entendi, Maria. Como posso ajudar?', 'Você tem direito ao benefício.', 'Você vai ganhar o processo.',
    'Posso entrar com a ação?', 'Você foi demitido?', 'Você sabia que pode pedir indenização?', 'Não assine nada.', 'Pode ficar tranquilo.',
    'Sua doença começou quando?', 'Entendi. O seu caso é bom.', 'Sinto muito. Você tem direito?', 'Vou passar para o advogado.',
    // combinações que passavam quando a pergunta era uma lista de palavras soltas
    'Você pode receber algo pelo que aconteceu?', 'Você poderia receber muito mais?', 'Você quer receber mais por isso?',
    'Quem contou já pode receber?', 'Você pode contar com a nossa equipe para receber tudo?', 'Pode me mandar tudo até hoje?',
    'Pode contar tudo para a equipe até hoje?', 'Você pode falar até hoje?', 'Pode receber mais de um?', 'Qual é o seu contato?',
    'Qual é o seu nome?', 'Sei que é fácil.', 'Sei que isso é fácil.', 'Imagino que seja fácil.',
    'Como posso ajudar? Seu prazo acaba hoje.', 'Como posso ajudar? 1', 'Entendi\nProcesso 10', '- Entendi', '😊', '', 'Entendi: pode assinar',
  ]) assert.equal(podeVirarAudioProtegido(t).ok, false, t);
  assert.equal(podeVirarAudioProtegido('Entendi. '.repeat(60)).ok, false, 'texto longo');
});

test('o motivo da recusa não repete a resposta (ele vai para o registro)', () => {
  assert.doesNotMatch(podeVirarAudioProtegido('Olá, Fulana de Tal').motivo ?? '', /fulana/i);
});

test('arquivo: só Ogg/Opus mono e dentro do limite do play', () => {
  assert.equal(defeitoDaNotaDeVoz(ogg()), null);
  assert.match(defeitoDaNotaDeVoz(ogg(2)) ?? '', /mono/);
  assert.match(defeitoDaNotaDeVoz(Buffer.from('ID3mp3')) ?? '', /Ogg/);
  assert.match(defeitoDaNotaDeVoz(Buffer.from('OggS sem cabecalho')) ?? '', /Opus/);
  assert.match(defeitoDaNotaDeVoz(ogg(1, MAX_BYTES_NOTA_DE_VOZ + 1)) ?? '', /grande/);
});

// ── configuração ────────────────────────────────────────────────────────────

test('voz própria: só a da unidade; vazia, estranha ou igual à da rede não vale', () => {
  const env = (AUDIO_VOZ_POR_UNIDADE: string, ELEVENLABS_VOICE_ID = 'VozDaRede') => ({ AUDIO_VOZ_POR_UNIDADE, ELEVENLABS_VOICE_ID }) as NodeJS.ProcessEnv;
  assert.equal(vozPropriaDaUnidade(SLUG, env(`outra=Aaa/${SLUG}=VozDoEscritorio1`)), 'VozDoEscritorio1');
  assert.equal(vozPropriaDaUnidade(SLUG, env(`${SLUG}=VozDaRede`)), null);
  for (const v of ['', 'outra=Aaa', `${SLUG}=`, `${SLUG}=a b`, `${SLUG}=../x`]) assert.equal(vozPropriaDaUnidade(SLUG, env(v)), null, v);
});

test('sem voz própria a fala nem é gerada: não cai na voz da rede nem na reserva da OpenAI', async () => {
  const antes = process.env.AUDIO_VOZ_POR_UNIDADE;
  delete process.env.AUDIO_VOZ_POR_UNIDADE;
  try {
    await assert.rejects(sintetizarFala({ slug: SLUG, openaiApiKey: 'ficticia' }, FALA), /sem voz própria/);
  } finally {
    if (antes !== undefined) process.env.AUDIO_VOZ_POR_UNIDADE = antes;
  }
});

test('lista de teste própria: sem entrada ou com `*` é ninguém, e a do disparo não conta', () => {
  const env = (AUDIO_NUMEROS_DE_TESTE?: string) => ({ AUDIO_NUMEROS_DE_TESTE, DISPARO_LISTA_DE_TESTE: `${SLUG}=*`, IA_NUMEROS_DE_TESTE: `${SLUG}=${TESTE}` }) as NodeJS.ProcessEnv;
  assert.equal(listaDeTesteDoAudio(SLUG, env()).size, 0);
  assert.equal(listaDeTesteDoAudio(SLUG, env('*')).size, 0);
  assert.equal(listaDeTesteDoAudio(SLUG, env(`${CLINICA}=*`)).size, 0);
  assert.equal(listaDeTesteDoAudio(SLUG, env(`${SLUG}=*`)).size, 0);
  assert.deepEqual([...listaDeTesteDoAudio(SLUG, env(`${SLUG}=${TESTE}`))], [TESTE]);
});

test('chave: nasce desligada, exige passar pelo seco e não faz nada fora da unidade protegida', () => {
  _semearParaTeste([]);
  const c = automacaoPorId('audio-protegido');
  assert.deepEqual([c?.temSeco, c?.exigeSecoAntes, c?.quandoVazio], [true, true, 'desligado']);
  assert.equal(estadoDoAudioProtegido(SLUG, undefined), 'desligado');
  assert.equal(estadoDoAudioProtegido(CLINICA, '*'), 'desligado');
  _semearParaTeste([{ slug: SLUG, automacao: 'audio-protegido', estado: 'seco' }]);
  assert.equal(estadoDoAudioProtegido(SLUG, undefined), 'seco');
  _semearParaTeste([]);
});

test('o caminho antigo da voz nunca atende a unidade protegida, mesmo com a caixinha marcada', async () => {
  const { a, passos } = tentativa();
  assert.equal(await tentarNotaDeVoz(a as unknown as TentativaDeVoz), null);
  assert.deepEqual(passos, []);
});

// ── preparar ────────────────────────────────────────────────────────────────

test('clínica, modo widget, sem áudio do cliente e chave desligada: nada acontece', async () => {
  for (const [t, d] of [
    [tentativa({}, { slug: CLINICA }), deps()],
    [tentativa({ modoWidget: true }), deps()],
    [tentativa({ audioUrl: null }), deps()],
    [tentativa(), deps({ estado: () => 'desligado' })],
  ] as const) {
    assert.equal(await prepararVozProtegida(t.a, d.d), null);
    assert.deepEqual([t.passos, d.chamou], [[], []]);
  }
});

test('seco: registra e não lê telefone, não gera voz e não sobe arquivo', async () => {
  const { a, passos } = tentativa({}, { voiceReplyEnabled: false });
  const { d, chamou } = deps({ estado: () => 'seco' });
  assert.equal(await prepararVozProtegida(a, d), null);
  assert.deepEqual(chamou, []);
  assert.match(passos.join(), /Só no papel: esta resposta viraria áudio/);
});

test('ligado e tudo certo: prepara, sem enviar; a fala vai sem emoji', async () => {
  const { a } = tentativa({ reply: 'Entendi 😊' });
  const { d, chamou } = deps();
  assert.deepEqual((await prepararVozProtegida(a, d))?.arquivo.versionUuid, 'v');
  assert.deepEqual(chamou, ['telefone', 'token', 'voz:Entendi', 'subir'], 'o token de chat vem ANTES da voz e do Drive');
});

test('ligado mas falta alguma condição: texto, sem gerar voz', async () => {
  const casos: Array<[ReturnType<typeof tentativa>, Partial<DepsAudioProtegido>]> = [
    [tentativa({ reply: 'São trezentos reais.' }), {}],
    [tentativa({}, { voiceReplyEnabled: false }), {}],
    [tentativa({ chatId: null }), {}],
    [tentativa({ authorId: null }), {}],
    [tentativa(), { voz: () => null }],
    [tentativa(), { desligando: () => true }],
    [tentativa(), { lista: () => new Set() }],
    [tentativa(), { telefone: async () => '5511900000002' }],
    [tentativa(), { telefone: async () => null }],
    [tentativa(), { telefone: async () => Promise.reject(new Error('429')) }],
  ];
  for (const [t, extra] of casos) {
    const { d, chamou } = deps(extra);
    assert.equal(await prepararVozProtegida(t.a, d), null);
    assert.equal(chamou.some((c) => c.startsWith('voz:')), false);
    assert.match(t.passos.join(), /Resposta fica em texto/);
  }
});

test('voz, arquivo ou upload com defeito: texto, e o alerta não leva o erro cru', async () => {
  for (const extra of [
    { sintetizar: async () => Promise.reject(new Error('ElevenLabs HTTP 429 trecho-do-cliente')) },
    { sintetizar: async () => ({ audio: ogg(2), durationMs: 1, chars: 1, provedor: 'elevenlabs' as const, voz: 'x' }) },
    { subir: async () => ({ uuid: 'u', versionUuid: null }) },
  ] satisfies Array<Partial<DepsAudioProtegido>>) {
    const { a, passos } = tentativa();
    const { d, avisos } = deps(extra);
    assert.equal(await prepararVozProtegida(a, d), null);
    assert.match(passos.join(), /Áudio falhou/);
    assert.equal(avisos[0].chave, `voz-falha:${SLUG}`);
    assert.doesNotMatch(avisos[0].texto, /trecho-do-cliente/);
  }
});

// ── enviar e conferir ───────────────────────────────────────────────────────

test('sessão recusada no envio: devolve null (texto) e o alerta é só desta unidade', async () => {
  const antes = process.env.VIGIA_CANAIS_PARTES;
  process.env.VIGIA_CANAIS_PARTES = 'silencio'; // a parte `sessao` do vigia desligada: o aviso por unidade continua valendo
  try {
    const { a } = tentativa();
    const { d, avisos } = deps({ enviar: async () => Promise.reject(new Error('sessão web recusada em teste (HTTP 401)')) });
    assert.equal(await enviarVozPreparada(a, PRONTA, d), null);
    assert.equal(avisos[0].chave, `voz-sessao:${SLUG}`);
  } finally {
    if (antes === undefined) delete process.env.VIGIA_CANAIS_PARTES;
    else process.env.VIGIA_CANAIS_PARTES = antes;
  }
});

test('com a parte `sessao` do vigia ligada, a sessão recusada NÃO gera o aviso antigo por unidade (o João receberia 2 avisos da mesma causa)', async () => {
  const { a } = tentativa();
  const { d, avisos } = deps({ enviar: async () => Promise.reject(new Error('sessão web recusada em teste (HTTP 401)')) });
  assert.equal(await enviarVozPreparada(a, PRONTA, d), null);
  assert.deepEqual(avisos, []);
});

test('token de chat recusado ANTES da voz: texto, e nenhuma voz gerada nem arquivo subido (a recusa não custa mais TTS + Drive)', async () => {
  const { a, passos } = tentativa();
  const { d, chamou } = deps({ garantirToken: async () => Promise.reject(new Error('sessão web recusada em teste (HTTP 401)')) });
  assert.equal(await prepararVozProtegida(a, d), null);
  assert.deepEqual(chamou, ['telefone'], 'sem voz e sem subir');
  assert.ok(passos.some((p) => /^🔊 Áudio falhou/.test(p)));
});

test('chave desligada, ou serviço saindo, enquanto a voz era gerada: não envia o áudio', async () => {
  for (const extra of [{ estado: () => 'desligado' as const }, { desligando: () => true }]) {
    const { d, chamou } = deps(extra);
    assert.equal(await enviarVozPreparada(tentativa().a, PRONTA, d), null);
    assert.deepEqual(chamou, []);
  }
});

test('a tentativa é gravada ANTES do envio; se não gravar, o áudio não sai', async () => {
  const certo = deps();
  await enviarVozPreparada(tentativa().a, PRONTA, certo.d);
  assert.deepEqual(certo.chamou.slice(0, 2), ['registrar', 'enviar']);
  const falho = deps({ registrar: async () => Promise.reject(new Error('banco fora')) });
  assert.equal(await enviarVozPreparada(tentativa().a, PRONTA, falho.d), null);
  assert.equal(falho.chamou.includes('enviar'), false);

  // o gravador de passos engole a falha do banco: a gravação é conferida
  const passos: unknown[] = [];
  const gravador = { traceId: 't1', step: async (p: unknown) => void passos.push(p) };
  const banco = (achou: boolean) => ({ executionStep: { findFirst: async () => (achou ? { id: 'p' } : null) } }) as never;
  await registrarTentativaDeAudio(gravador, 123, banco(true));
  assert.deepEqual(passos, [{ kind: 'THINKING', title: TITULO_TENTATIVA_DE_AUDIO, payload: { envioEm: 123 } }]);
  await assert.rejects(registrarTentativaDeAudio(gravador, 123, banco(false)), /não registrei/);
});

test('só devolve "enviado" depois de confirmar a entrega, e só aí registra', async () => {
  const { a, passos } = tentativa();
  let n = 0;
  const { d } = deps({ verificar: async () => ({ encontrada: true, deliveryStatus: ++n, erro: null }) });
  assert.equal((await enviarVozPreparada(a, PRONTA, d))?.via, 'voz_amojo');
  assert.equal(n, 2, 'status 1 não basta');
  assert.match(passos[0], /aguardando a confirmação/);
  assert.match(passos[1], /^🔊 Resposta enviada em áudio .*confirmada/);
});

test('erro do Kommo, áudio sumido, só "enviado", status vazio ou releitura que falha: null (texto), sem registrar envio', async () => {
  for (const verificar of [
    async () => ({ encontrada: true, deliveryStatus: 2, erro: '131: falhou' }),
    async () => ({ encontrada: false, deliveryStatus: null, erro: null }),
    async () => ({ encontrada: true, deliveryStatus: 1, erro: null }),
    async () => ({ encontrada: true, deliveryStatus: null, erro: null }),
    async () => Promise.reject(new Error('rede')),
  ] satisfies Array<DepsAudioProtegido['verificar']>) {
    const { a, passos } = tentativa();
    const { d, avisos } = deps({ verificar });
    assert.equal(await enviarVozPreparada(a, PRONTA, d), null);
    assert.match(passos.join(), /Áudio falhou/);
    assert.doesNotMatch(passos.join(), /Resposta enviada em áudio/);
    assert.equal(avisos[0].chave, `voz-falha:${SLUG}`);
  }
});

test('a espera é curta e limitada, e acaba na hora se o serviço começar a sair', async () => {
  const nunca = { encontrada: false, deliveryStatus: null, erro: null };
  let total = 0;
  let leituras = 0;
  await enviarVozPreparada(tentativa().a, PRONTA, deps({ esperar: async (ms) => void (total += ms), verificar: async () => (leituras++, nunca) }).d);
  assert.ok(total + leituras * TETO_DA_LEITURA_MS <= 20_000, `pior caso ${total + leituras * TETO_DA_LEITURA_MS}`);

  let saindo = false;
  let lidas = 0;
  const { d } = deps({ desligando: () => saindo, verificar: async () => ((saindo = true), lidas++, nunca) });
  assert.equal(await enviarVozPreparada(tentativa().a, PRONTA, d), null);
  assert.equal(lidas, 1);
});

test('releitura pendurada não prende o turno', { timeout: 15_000 }, async () => {
  let saindo = false;
  const { d } = deps({ desligando: () => saindo, verificar: () => ((saindo = true), new Promise(() => undefined)) });
  const t0 = Date.now();
  assert.equal(await enviarVozPreparada(tentativa().a, PRONTA, d), null);
  assert.ok(Date.now() - t0 < TETO_DA_LEITURA_MS + 1_500);
});

test('desligamento de verdade: a fila do lead espera a confirmação e o texto de reserva, e a mensagem nova vem depois', async () => {
  const ordem: string[] = [];
  let enviou: () => void = () => undefined;
  const audioNoAr = new Promise<void>((r) => (enviou = r));
  const { d } = deps({
    desligando: estaDesligando,
    esperar: (ms) => new Promise((r) => setTimeout(r, ms / 100)),
    enviar: async () => (enviou(), { messageId: 'm', deliveryStatus: 1 }),
    verificar: async () => ({ encontrada: false, deliveryStatus: null, erro: null }),
  });
  const base = { unitSlug: 'fila-de-teste', leadId: 77, audioUrl: null, imageUrl: null };
  scheduleAgentRun({
    ...base,
    traceId: 'A',
    humanMessage: 'a',
    run: async () => {
      const voz = await enviarVozPreparada(tentativa().a, PRONTA, d);
      await new Promise((r) => setTimeout(r, 20));
      ordem.push(voz ? 'A:voz' : 'A:texto');
    },
  });
  flushAll(); // o turno A começa com o serviço normal, e o desligamento chega com o áudio já no ar
  await audioNoAr;
  scheduleAgentRun({ ...base, traceId: 'B', humanMessage: 'b', run: async () => void ordem.push('B') });
  assert.equal((await drenarCoalescer(5_000)).restantes, 0);
  assert.deepEqual(ordem, ['A:texto', 'B']);
  _sairDoDesligamento();
});

// ── pausa e texto de reserva, com o código real de cada trava ────────────────

const ENVIO = Date.parse('2026-01-05T12:00:30Z');
const nota = (em: number, extra: Partial<MensagemOficial> = {}): MensagemOficial => ({
  id: String(em), em: new Date(em), direcao: 'saida', autor: 'sofia', autorNome: 'Doutor Digital', texto: '',
  anexo: { tipo: 'voice', link: null }, status: null, pelaSessao: true, ...extra,
});
function baseDaTrava(msgs: MensagemOficial[], extra: Partial<DepsAntesDeEnviar> = {}) {
  const feito: string[] = [];
  const base: DepsAntesDeEnviar = {
    ...DEPS_ANTES_DE_ENVIAR_PADRAO,
    agora: () => new Date(ENVIO + 10_000),
    mensagens: async () => separarSessaoDaEquipe(msgs, []), // nenhum envio registrado ainda: é o caso do áudio sem confirmação
    ultimaFalaDaIa: async () => null,
    ultimaCutucada: async () => null,
    pausaMexidaDesde: async () => false,
    pausaMarcadaAgora: async () => false,
    marcarPausa: async () => (feito.push('pausou'), 'marcou'),
    simular: () => undefined,
    unidadeEmPausa: async () => false,
    pausaComData: async () => false,
    caixinhaMarcada: async () => false,
    anotar: async (_u, _l, texto) => void feito.push(texto),
    handoffCalado: () => false,
    handoffDaSofia: () => false,
    ...extra,
  };
  return { base, feito };
}
const UNIDADE = { id: 'u1', slug: SLUG, kommoSubdomain: 'teste' } as Unit;
const ARGS = { unit: UNIDADE, leadId: 9, inicioDoTurno: ENVIO - 60_000, resposta: FALA };

/** A leitura como `mensagensOficiaisDaUnidade` a monta: separa a sessão e tira as notas das tentativas. */
const lida = (msgs: MensagemOficial[], tentativas: number[], envios: Date[] = []) => semNotasDasTentativas(separarSessaoDaEquipe(msgs, envios), tentativas);
const GENTE: Array<[string, MensagemOficial]> = [
  ['texto pela mesma sessão', nota(ENVIO + 1_000, { texto: 'Oi, sou da equipe', anexo: null })],
  ['áudio de outro usuário', nota(ENVIO + 1_000, { autor: 'equipe', autorNome: 'Atendente', pelaSessao: undefined })],
  ['áudio pela mesma sessão, bem antes', nota(ENVIO - 20_000)],
  ['imagem pela mesma sessão', nota(ENVIO + 1_000, { anexo: { tipo: 'picture', link: null } })],
  ['segundo áudio pela mesma sessão, na janela', nota(ENVIO + 8_000)],
];

test('cada tentativa tira no máximo UMA nota, só na janela, e nunca a que já é da IA', () => {
  assert.equal(lida([nota(ENVIO)], []).length, 1, 'sem tentativa, nada muda');
  assert.equal(lida([nota(ENVIO)], [ENVIO]).length, 0);
  assert.equal(lida([nota(ENVIO + 150_000)], [ENVIO]).length, 0, 'envio lento');
  assert.equal(lida([nota(ENVIO + 200_000)], [ENVIO]).length, 1, 'fora da janela');
  assert.equal(lida([nota(ENVIO), nota(ENVIO + 5_000)], [ENVIO]).length, 1, 'a outra nota fica');
  assert.equal(lida([nota(ENVIO), nota(ENVIO + 30_000)], [ENVIO, ENVIO + 30_000]).length, 0, 'duas tentativas, duas notas');
  const confirmada = lida([nota(ENVIO)], [ENVIO], [new Date(ENVIO + 9_000)]);
  assert.deepEqual(confirmada.map((m) => m.autor), ['sofia']);
});

test('as tentativas vêm do banco pela conta do Kommo e pelo lead; payload estranho é ignorado', async () => {
  let filtro: unknown;
  const banco = {
    unit: { findMany: async () => [{ id: 'u1' }, { id: 'u2' }] },
    executionStep: {
      findMany: async (q: { where: unknown }) => ((filtro = q.where), [{ payload: { envioEm: 20 } }, { payload: null }, { payload: { envioEm: 'x' } }, { payload: { envioEm: 10 } }]),
    },
  } as never;
  const desde = new Date(5);
  assert.deepEqual(await tentativasDeAudio(UNIDADE, 9, desde, banco), [10, 20]);
  assert.deepEqual(filtro, { title: TITULO_TENTATIVA_DE_AUDIO, createdAt: { gte: desde }, trace: { leadId: '9', unitId: { in: ['u1', 'u2'] } } });
});

test('a leitura REAL da conversa usa as tentativas na unidade protegida, e a clínica nem as consulta', async () => {
  const kommo = {
    listTalks: async () => [{ talk_id: 1, created_at: ENVIO / 1000 - 60, updated_at: ENVIO / 1000 }],
    listTalkMessages: async () => [
      { id: 'n', type: 'outgoing', text: '', created_at: ENVIO / 1000, author: { type: 'internal', name: 'Doutor Digital' }, attachment: { type: 'voice' } },
    ],
  } as unknown as Parameters<typeof mensagensOficiaisDaUnidade>[1];
  let consultas = 0;
  const falso: Record<string, unknown> = {
    unit: { findMany: async () => [{ id: 'u1' }] },
    conversation: { findMany: async () => [] },
    executionStep: { findMany: async () => (consultas++, [{ payload: { envioEm: ENVIO } }]) },
  };
  for (const [k, v] of Object.entries(falso)) Object.defineProperty(prisma, k, { value: v, configurable: true });
  try {
    assert.deepEqual(await mensagensOficiaisDaUnidade(UNIDADE, kommo, 9), []);
    assert.equal(consultas, 1);
    const clinica = await mensagensOficiaisDaUnidade({ ...UNIDADE, slug: CLINICA } as Unit, kommo, 9);
    assert.deepEqual(clinica.map((x) => x.autor), ['equipe']);
    assert.equal(consultas, 1, 'a clínica não consulta as tentativas');
  } finally {
    for (const k of Object.keys(falso)) delete (prisma as unknown as Record<string, unknown>)[k];
  }
});

test('no mesmo turno e no turno seguinte, o próprio áudio não passa por fala da equipe; a fala de gente continua valendo', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: 'pausa-equipe', estado: 'ligado' }]);
  try {
    const sem = baseDaTrava(lida([nota(ENVIO)], []));
    assert.match((await travaAntesDeEnviar(ARGS, sem.base)) ?? '', /equipe falou/, 'sem a marca, pausava o cartão');
    const com = baseDaTrava(lida([nota(ENVIO)], [ENVIO]));
    assert.equal(await travaAntesDeEnviar(ARGS, depsDaTravaDepoisDoAudio(ENVIO, FALA, com.base)), null);
    assert.equal((await portaDaEquipe({ unit: UNIDADE, leadId: 9 }, com.base)).pausou, false, 'turno seguinte');
    assert.deepEqual(com.feito, []);

    for (const [caso, gente] of GENTE) {
      const { base, feito } = baseDaTrava(lida([nota(ENVIO), gente], [ENVIO]));
      assert.match((await travaAntesDeEnviar(ARGS, depsDaTravaDepoisDoAudio(ENVIO, FALA, base))) ?? '', /equipe falou/, caso);
      assert.equal(feito[0], 'pausou');
      assert.match(feito[1], /pode ter chegado/);
      assert.doesNotMatch(feito[1], /NÃO enviou/);
      assert.equal((await portaDaEquipe({ unit: UNIDADE, leadId: 9 }, base)).pausou, true, caso);
    }
  } finally {
    _semearParaTeste([]);
  }
});

test('processo morto no meio do áudio: a recuperação REAL abre 1 tarefa; resposta de gente ou entrega registrada fecha sem tarefa', async () => {
  const pedidoEm = new Date(ENVIO - 30_000);
  async function recuperar(msgs: MensagemOficial[], envios: Date[] = []) {
    const tarefas: unknown[] = [];
    const deps = {
        agora: () => ENVIO + 120_000,
        idsEmVoo: () => [],
        buscarPerdidos: async () => [{ traceId: 't', unitId: 'u1', leadId: '9', criadoEm: pedidoEm, input: {} }],
        unidadeDona: async () => UNIDADE,
        enviosDaIa: async () => envios,
        lerConversa: async () => ({ msgs, equipeComAPalavra: false, naoConferi: false }),
        iaPausada: async () => false,
        passosDoBurst: async () => [{ kind: 'THINKING', title: TITULO_TENTATIVA_DE_AUDIO }],
        foraDoHorario: () => false,
        criarTarefa: async (...x: unknown[]) => (tarefas.push(x), 'criada'),
        encerrar: async () => undefined,
    } as unknown as DepsRecuperacao;
    const resumo = await recuperarTurnosPerdidos(deps, new Date(ENVIO + 10_000));
    return { tarefas: tarefas.length, resumo };
  }
  assert.equal(equipeRespondeuDepois(lida([nota(ENVIO)], []), pedidoEm), true, 'sem a marca, fechava como respondido');
  // a chave `audio-protegido` está desligada aqui: a marca vale assim mesmo
  assert.equal(estadoDoAudioProtegido(SLUG, undefined), 'desligado');
  assert.equal((await recuperar(lida([nota(ENVIO)], [ENVIO]))).tarefas, 1, 'áudio visível sem confirmação');
  assert.equal((await recuperar(lida([nota(ENVIO + 100_000)], [ENVIO]))).tarefas, 1, 'morreu durante o envio, e a nota apareceu depois');
  assert.equal((await recuperar(lida([], [ENVIO]))).tarefas, 1, 'a nota nem apareceu');
  const gente = await recuperar(lida([nota(ENVIO), nota(ENVIO + 20_000, { autor: 'equipe', autorNome: 'Atendente', pelaSessao: undefined })], [ENVIO]));
  assert.deepEqual([gente.tarefas, gente.resumo.descartados.ja_respondida], [0, 1]);
  const entregue = await recuperar(lida([nota(ENVIO)], [ENVIO], [new Date(ENVIO + 9_000)]), [new Date(ENVIO + 9_000)]);
  assert.deepEqual([entregue.tarefas, entregue.resumo.descartados.ja_respondida], [0, 1]);
});

test('pausa da própria IA antes do áudio deixa o aviso sair; pausa marcada depois segura o texto', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: 'pausa-equipe', estado: 'desligado' }]);
  try {
    for (const pausada of [{ caixinhaMarcada: async () => true }, { unidadeEmPausa: async () => true }]) {
      for (const [quando, segura] of [[ENVIO - 1_000, false], [ENVIO + 1_000, true]] as const) {
        _limparPausasProprias();
        registrarPausaPropria(UNIDADE, 9, quando);
        const motivo = await travaAntesDeEnviar(ARGS, depsDaTravaDepoisDoAudio(ENVIO, FALA, baseDaTrava([], pausada).base));
        assert.equal(motivo !== null, segura, `pausa em ${quando - ENVIO}`);
      }
    }
  } finally {
    _limparPausasProprias();
    _semearParaTeste([]);
  }
});

test('texto repetido em 10 min é pulado pelo envio real (que diz "salesbot"), e isso é reconhecido como não enviado', async () => {
  const kommo = createKommoClient({ ...UNIDADE, kommoAccessToken: 'ficticio', kommoSalesbotId: 1, kommoReplyFieldId: 2 } as Unit);
  let gravou = 0;
  (kommo as unknown as { http: unknown }).http = {
    patch: async () => (gravou++, { data: {} }),
    post: async () => ({ data: {} }),
    get: async () => ({ data: {} }),
  };
  const mandar = () => kommo.sendChatReply({ leadId: 987_654, text: 'Entendi. Como posso ajudar?', chatId: null, talkId: null, contactId: null });
  const primeiro = await mandar();
  const segundo = await mandar();
  assert.deepEqual([primeiro.via, segundo.via, gravou], ['salesbot', 'salesbot', 1]);
  assert.equal(textoFoiPulado(primeiro), false);
  assert.equal(textoFoiPulado(segundo), true);
  assert.equal(textoFoiPulado({ via: 'lead_note' }), false);
});

test('guardião: a falha da unidade protegida sai do aviso da rede (o erro cru e o silêncio dela)', () => {
  const falhas = [{ slug: SLUG, erro: 'cru' }, { slug: CLINICA, erro: 'x' }];
  assert.deepEqual(separarFalhas(falhas), { protegidas: [falhas[0]], rede: [falhas[1]] });
  assert.deepEqual(separarFalhas([falhas[0]]).rede, []);
});
