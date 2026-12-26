/**
 * `enviarDegrau` e `runAgentFollowUp` de VERDADE (banco e modelo falsos): o teto do texto barrado na escada.
 * Sem ele o degrau barrado voltava a cada varredura (60 s), com 1 ou 2 chamadas de IA por volta.
 * E as regras do degrau pulado, que valem para a trava e para o portão `follow-up-um-cerebro`.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { prisma } from './prisma.js';
import { runAgentFollowUp } from '../agent/follow-up.js';
import { addMessage } from '../services/conversations.service.js';
import { enviarDegrau, motivoQueBarraAReativacao } from './follow-up-worker.js';
import { esquecerRecusasDaConversa, esquecerTodasAsRecusas } from './follow-up-um-cerebro-recusas.js';
import { MOTIVO_OPT_OUT_NO_CARTAO } from './follow-up-trava-final.js';

const unit = { id: 'u1', slug: 'doutor-hernia-teste', name: 'Teste', llmProvider: 'openai', llmModel: 'gpt-4o-mini', openaiApiKey: null, spineTimezone: 'America/Sao_Paulo', kommoSubdomain: 'teste', kommoAccessToken: 'token-falso-de-teste', followUpEnabled: true, kommoPausedFieldId: 99 };
const falso = (nome: string, valor: unknown) => Object.defineProperty(prisma, nome, { value: valor, configurable: true });

let contactName = 'Maria';
/** A conversa como o banco a guarda. */
const banco = { followUpStep: 0, followUpLastAt: null as Date | null, followUpStoppedReason: null as string | null };
falso('unit', { findUnique: async () => unit, findMany: async () => [] });
falso('message', { create: async () => ({}), findMany: async () => [{ role: 'user', content: 'Quero marcar a consulta', createdAt: new Date() }], findFirst: async () => ({ role: 'assistant', createdAt: new Date(0) }) });
falso('conversation', {
  findUnique: async () => ({ contactName, ...banco }),
  update: async ({ data }: { data: Partial<typeof banco> }) => Object.assign(banco, data),
  updateMany: async ({ where, data }: { where: Partial<typeof banco>; data: Partial<typeof banco> }) => {
    const bate = (['followUpStep', 'followUpStoppedReason'] as const).every((k) => where[k] === undefined || where[k] === banco[k]);
    if (bate) Object.assign(banco, data);
    return { count: bate ? 1 : 0 };
  },
});
let carimbos = 0;
falso('leadMemory', { findUnique: async () => null, upsert: async () => void carimbos++ });
falso('spineLeadLink', { findFirst: async () => null, findUnique: async () => null, findMany: async () => [] });

/** O cartão como o Kommo (falso) o devolve; null = Kommo fora do ar. */
let cartao: { id: number; custom_fields_values: unknown[]; _embedded: { tags: Array<{ id: number; name: string }> } } | null;
let aoLerCartao: () => void = () => {};
const cartaoLimpo = () => ({ id: 555, custom_fields_values: [], _embedded: { tags: [] } });
// o cliente do Kommo usa axios (não o `fetch`): sem isto o teste bateria no Kommo de verdade
axios.defaults.adapter = async (config) => {
  aoLerCartao();
  if (!cartao) throw new Error('Kommo fora do ar (teste)');
  return { data: cartao, status: 200, statusText: 'OK', headers: {}, config };
};

let chamadasDeIa = 0;
let pedidos: string[] = [];
let respostaDaIa: () => Response;
const fetchDeVerdade = globalThis.fetch;
globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
  if (!String(url instanceof Request ? url.url : url).includes('/chat/completions')) throw new Error('Kommo fora do ar (teste)');
  chamadasDeIa++;
  pedidos.push(String(init?.body ?? ''));
  return respostaDaIa();
}) as typeof fetch;
after(() => void (globalThis.fetch = fetchDeVerdade));

const completa = (content: string) => () =>
  new Response(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4o-mini', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }), {
    headers: { 'content-type': 'application/json' },
  });
const BARRADO = completa('Oi! '.repeat(200)); // longo demais: a trava da régua barra
const BOM = completa('Oi Maria, posso te ajudar?');
const VAZIO = completa('');
const FORA_DO_AR = () => new Response(JSON.stringify({ error: { message: 'fora do ar' } }), { status: 400, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  Object.assign(banco, { followUpStep: 0, followUpLastAt: null, followUpStoppedReason: null });
  chamadasDeIa = 0;
  carimbos = 0;
  pedidos = [];
  cartao = cartaoLimpo();
  aoLerCartao = () => {};
  delete process.env.FOLLOW_UP_UM_CEREBRO_SLUGS;
  esquecerTodasAsRecusas();
});

/** Passa pelas travas da régua e o portão `follow-up-um-cerebro` recusa (link de fora). */
const LINK = completa('Oi Maria, veja os detalhes em https://exemplo.com/agenda');
const ligarPortao = () => void (process.env.FOLLOW_UP_UM_CEREBRO_SLUGS = unit.slug);
const PULADO_SEM_ENVIO = 'degrau pulado sem envio anterior';
const escada = () => [banco.followUpStep, banco.followUpStoppedReason, banco.followUpLastAt];
const tique = () => new Promise((r) => setImmediate(r));

/** Uma volta da varredura no degrau `indice`: só enquanto ele não foi queimado, reserva o passo e envia (como o `varrer`). */
async function varredura(resposta: () => Response, totalDegraus = 3, indice = 0): Promise<void> {
  if (banco.followUpStep !== indice || banco.followUpStoppedReason) return;
  respostaDaIa = resposta;
  const lido = { id: 'c1', leadId: '555', followUpStep: banco.followUpStep, followUpLastAt: banco.followUpLastAt };
  const reservadoEm = new Date();
  Object.assign(banco, { followUpStep: indice + 1, followUpLastAt: reservadoEm });
  await enviarDegrau(unit, lido, { aposMin: 5, intencao: 'Reabra o contato.' }, indice, totalDegraus, 'Maria', 1, reservadoEm, 0);
  await tique();
}

test('5 textos barrados seguidos: o degrau é pulado, com 5 chamadas de IA no máximo, e a escada segue', async () => {
  for (let i = 1; i < 5; i++) {
    await varredura(BARRADO);
    assert.equal(banco.followUpStep, 0, `na ${i}ª o degrau volta`);
  }
  for (let i = 0; i < 4; i++) await varredura(BARRADO);
  assert.deepEqual([...escada(), chamadasDeIa], [1, null, null, 5]);
});

test('a nova tentativa leva ao modelo o motivo da barrada', async () => {
  await varredura(BARRADO);
  await varredura(BARRADO);
  assert.doesNotMatch(pedidos[0]!, /tentativa anterior foi descartada/);
  assert.match(pedidos[1]!, /tentativa anterior foi descartada porque vinha vazia ou longa demais/);
});

test('horário sem consultar a agenda: o motivo que vai ao modelo é o do horário', async () => {
  const comHorario = completa('Maria, tenho horário amanhã às 14h, posso marcar para você?');
  await varredura(comHorario);
  await varredura(comHorario);
  assert.match(pedidos[1]!, /descartada porque afirmava um horário/);
});

const ENVIO_ANTERIOR = new Date('2026-12-26T12:00:00Z');

test('no ÚLTIMO degrau, com cobrança já enviada antes: a 5ª barrada encerra a escada com o carimbo', async () => {
  banco.followUpLastAt = ENVIO_ANTERIOR;
  for (let i = 0; i < 8; i++) await varredura(BARRADO, 1);
  assert.deepEqual([...escada(), chamadasDeIa], [1, 'escada concluída', ENVIO_ANTERIOR, 5]);
  assert.equal(carimbos, 1);
});

test('nunca saiu nada: o último degrau pulado para com motivo próprio, sem «escada concluída» nem carimbo', async () => {
  for (let i = 0; i < 8; i++) await varredura(BARRADO, 1);
  assert.deepEqual([...escada(), chamadasDeIa], [1, PULADO_SEM_ENVIO, null, 5]);
  assert.equal(carimbos, 0);
  assert.equal(motivoQueBarraAReativacao(PULADO_SEM_ENVIO), null, 'é estado da escada: não barra a reativação');
});

test('parado sem envio anterior: quando o paciente volta a escrever, a escada recomeça; os outros motivos ficam', async () => {
  for (const [motivo, depois] of [[PULADO_SEM_ENVIO, null], ['escada concluída', 'escada concluída']] as const) {
    Object.assign(banco, { followUpStep: 1, followUpStoppedReason: motivo });
    await addMessage({ conversationId: 'c1', role: 'user', content: 'Oi, ainda tem vaga?' });
    assert.deepEqual(escada(), [0, depois, null]);
  }
});

test('o portão pula o degrau 1 e a trava barra o último: não vai a PERDIDO', async () => {
  ligarPortao();
  await varredura(LINK, 2);
  await varredura(LINK, 2);
  assert.deepEqual(escada(), [1, null, null], 'o degrau pulado pelo portão não conta como envio');
  for (let i = 0; i < 6; i++) await varredura(BARRADO, 2, 1);
  assert.deepEqual(escada(), [2, PULADO_SEM_ENVIO, null]);
  assert.equal(carimbos, 0);
});

test('o portão pula o último degrau sem nenhum envio anterior: motivo próprio, sem carimbo', async () => {
  ligarPortao();
  await varredura(LINK, 1);
  await varredura(LINK, 1);
  assert.deepEqual(escada(), [1, PULADO_SEM_ENVIO, null]);
  assert.equal(carimbos, 0);
});

test('o portão pula o último degrau de quem já foi cobrado: escada concluída com o carimbo, como antes', async () => {
  ligarPortao();
  banco.followUpLastAt = ENVIO_ANTERIOR;
  await varredura(LINK, 1);
  await varredura(LINK, 1);
  assert.deepEqual(escada(), [1, 'escada concluída', ENVIO_ANTERIOR]);
  assert.equal(carimbos, 1);
});

/** Já houve um envio e o último degrau vai ser pulado; `antesDoPulo` mexe no mundo entre a reserva e o pulo (dentro da última chamada de IA). */
async function pularOUltimo(portao: boolean, antesDoPulo: () => void): Promise<void> {
  banco.followUpLastAt = ENVIO_ANTERIOR;
  if (portao) ligarPortao();
  const resposta = portao ? LINK : BARRADO;
  for (let i = 1; i < (portao ? 2 : 5); i++) await varredura(resposta, 1);
  await varredura(() => {
    antesDoPulo();
    return resposta();
  }, 1);
}

for (const [quem, portao] of [['a trava', false], ['o portão', true]] as const) {
  test(`${quem} pula o último degrau com a IA pausada no meio: não carimba, o degrau volta`, async () => {
    await pularOUltimo(portao, () => void (cartao!.custom_fields_values = [{ field_id: 99, values: [{ value: true }] }]));
    assert.deepEqual(escada(), [0, null, ENVIO_ANTERIOR]);
    assert.equal(carimbos, 0);
  });

  test(`${quem} pula o último degrau de quem ganhou opt-out no meio: para com o motivo do opt-out`, async () => {
    await pularOUltimo(portao, () => void (cartao!._embedded.tags = [{ id: 1, name: 'NAO_PERTURBAR' }]));
    assert.deepEqual(escada(), [1, MOTIVO_OPT_OUT_NO_CARTAO, ENVIO_ANTERIOR]);
    assert.equal(carimbos, 0);
  });

  test(`${quem} pula o último degrau e a releitura do cartão falha: não fecha agora`, async () => {
    await pularOUltimo(portao, () => void (cartao = null));
    assert.deepEqual(escada(), [0, null, ENVIO_ANTERIOR]);
    assert.equal(carimbos, 0);
  });
}

test('paciente escreveu enquanto o cartão era relido: o degrau não volta por cima da escada que recomeçou', async () => {
  await pularOUltimo(false, () => {
    cartao = null;
    aoLerCartao = () => void Object.assign(banco, { followUpStep: 0, followUpLastAt: null });
  });
  assert.deepEqual(escada(), [0, null, null]);
});

test('degrau que não pôde fechar não ganha mais 5 chamadas de IA: na releitura boa, uma barrada basta', async () => {
  await pularOUltimo(false, () => void (cartao = null));
  cartao = cartaoLimpo();
  await varredura(BARRADO, 1);
  assert.deepEqual([...escada(), chamadasDeIa], [1, 'escada concluída', ENVIO_ANTERIOR, 6]);
  assert.equal(carimbos, 1);
});

test('outra trava parou a escada enquanto a IA escrevia: o motivo dela não é sobrescrito', async () => {
  banco.followUpLastAt = ENVIO_ANTERIOR;
  for (let i = 0; i < 4; i++) await varredura(BARRADO, 1);
  await varredura(() => {
    banco.followUpStoppedReason = 'não é paciente';
    return BARRADO();
  }, 1);
  assert.equal(banco.followUpStoppedReason, 'não é paciente');
  assert.equal(carimbos, 0);
});

test('resposta vazia conta como barrada', async () => {
  for (let i = 0; i < 5; i++) await varredura(VAZIO);
  assert.deepEqual([banco.followUpStep, chamadasDeIa], [1, 5]);
});

test('modelo fora do ar 5 vezes: nada é pulado', async () => {
  for (let i = 0; i < 5; i++) await varredura(FORA_DO_AR);
  assert.equal(banco.followUpStep, 0);
  assert.ok(chamadasDeIa >= 5);
});

test('modelo fora do ar no meio não soma nem zera', async () => {
  for (const r of [BARRADO, BARRADO, BARRADO, BARRADO, FORA_DO_AR]) await varredura(r);
  assert.equal(banco.followUpStep, 0);
  await varredura(BARRADO);
  assert.equal(banco.followUpStep, 1);
});

test('texto barrado e depois texto bom (segurado no último portão): a conta zera', async () => {
  // Kommo fora do ar: o texto bom é escrito, mas o último portão manda esperar e devolve o degrau
  cartao = null;
  for (const r of [BARRADO, BARRADO, BARRADO, BARRADO, BOM, BARRADO, BARRADO, BARRADO, BARRADO, BOM]) await varredura(r);
  assert.equal(banco.followUpStep, 0);
  assert.equal(chamadasDeIa, 10);
});

test('paciente escreveu (a escada recomeça): a conta antiga não vale', async () => {
  for (let i = 0; i < 4; i++) await varredura(BARRADO);
  esquecerRecusasDaConversa('c1');
  for (let i = 0; i < 4; i++) await varredura(BARRADO);
  assert.equal(banco.followUpStep, 0);
});

test('texto que as travas esvaziam (sobra só o nome de perfil) é null E aoBarrar — vale para a reativação e a escada', async () => {
  contactName = 'Tricolor'; // nome de perfil que não é nome: `semNomeDoPerfil` tira, e não sobra nada
  try {
    respostaDaIa = completa(', Tricolor');
    let barrados = 0;
    const texto = await runAgentFollowUp({ unitId: 'u1', leadId: 555, conversationId: 'c1', intencao: 'Reabra o contato.', ultimoDegrau: false, tituloDoCartao: 'Maria', aoBarrar: () => void barrados++ });
    assert.deepEqual([texto, barrados], [null, 1]);
  } finally {
    contactName = 'Maria';
  }
});
