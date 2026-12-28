import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deveAquecer, horaLocal, OCIOSO_MIN, OCIOSO_MAX, HORA_INICIO, HORA_FIM } from './cache-keepalive-worker.js';

test('keepalive: só aquece na faixa em que o cache de 1 h está prestes a vencer', () => {
  assert.equal(deveAquecer(OCIOSO_MIN - 1, 12), false, 'antes da faixa a conversa ainda pode voltar sozinha');
  assert.equal(deveAquecer(OCIOSO_MIN, 12), true);
  assert.equal(deveAquecer(OCIOSO_MAX, 12), true);
  assert.equal(deveAquecer(OCIOSO_MAX + 1, 12), false, 'depois de 1 h o cache já venceu: regravar aqui seria gastar à toa');
  assert.equal(deveAquecer(0, 12), false);
});

test('keepalive: fora da janela do dia deixa o cache vencer', () => {
  assert.equal(deveAquecer(50, HORA_INICIO - 1), false);
  assert.equal(deveAquecer(50, HORA_INICIO), true);
  assert.equal(deveAquecer(50, HORA_FIM - 1), true);
  assert.equal(deveAquecer(50, HORA_FIM), false);
});

test('keepalive: hora local respeita o fuso da unidade', () => {
  const meioDiaUtc = Date.UTC(2026, 8, 9, 12, 0, 0);
  assert.equal(horaLocal(meioDiaUtc, 'America/Sao_Paulo'), 9);
  assert.equal(horaLocal(meioDiaUtc, 'America/Manaus'), 8);
  assert.equal(horaLocal(meioDiaUtc, 'America/Boa_Vista'), 8);
  assert.equal(horaLocal(Date.UTC(2026, 8, 9, 2, 30, 0), 'America/Sao_Paulo'), 23);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Piloto `ia-barata-na-frente` (Araguaína, 11/12/2026): com a chave LIGADA o aquecedor aquece também a frente (Haiku), medindo o ócio POR MODELO.
// Sem a chave: só o modelo da unidade, com o ócio de qualquer chamada — como antes.
// ---------------------------------------------------------------------------------------------------------------------------------------------
import { SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { aquecerUnidade, type DepsDoAquecimento, type PrefixoAnthropic } from './cache-keepalive-worker.js';
import { MODELO_DA_FRENTE, NOTA_DA_FRENTE } from '../agent/ia-barata-na-frente.js';

const ARAGUAINA = 'doutor-hernia-araguaina';
const SONNET = 'claude-sonnet-5';
/** 15:00 UTC = 12:00 em São Paulo: dentro da janela do dia. */
const MEIO_DIA = Date.UTC(2026, 11, 11, 15, 0, 0);
const haMin = (min: number) => new Date(MEIO_DIA - min * 60_000);

function unidade(slug = ARAGUAINA): Unit {
  return { id: `id-${slug}`, slug, llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-teste', anthropicModel: SONNET, pausaAte: null, pausaDesde: null } as unknown as Unit;
}

function prefixoFalso(comFrente: boolean): PrefixoAnthropic {
  return {
    model: { quem: 'unidade' },
    systemMessage: new SystemMessage({ content: [{ type: 'text', text: 'PROMPT FIXO', cache_control: { type: 'ephemeral', ttl: '1h' } }] } as never),
    modelName: SONNET,
    tools: [{ name: 'responder' }],
    frente: comFrente ? { model: { quem: 'frente' }, modelName: MODELO_DA_FRENTE, tools: [{ name: 'responder' }, { name: 'chamar_especialista' }] } : null,
  } as unknown as PrefixoAnthropic;
}

type Chamada = { modelName: string; model: unknown; tools: unknown; messages: BaseMessage[]; traceId: unknown; corteEsperado?: boolean };

function depsFalsas(ultima: (modelo: string | null) => Date | null, opcoes: { falhaEm?: string } = {}) {
  const perguntas: (string | null)[] = [];
  const chamadas: Chamada[] = [];
  let montou = 0;
  const deps: DepsDoAquecimento = {
    ultimaChamada: async (_id, modelo) => {
      perguntas.push(modelo);
      return ultima(modelo);
    },
    cortarSeEstourou: async () => false,
    montarPrefixo: async () => {
      montou += 1;
      return prefixoFalso(true);
    },
    invocar: (async (args: Chamada) => {
      if (args.modelName === opcoes.falhaEm) throw new Error('falha de teste');
      chamadas.push(args);
      return { usage_metadata: { input_token_details: { cache_read: 70_000, cache_creation: 0 } } };
    }) as unknown as DepsDoAquecimento['invocar'],
    agora: () => MEIO_DIA,
  };
  return { deps, perguntas, chamadas, montou: () => montou };
}

async function comChave<T>(valor: string, fn: () => Promise<T>): Promise<T> {
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  process.env.IA_BARATA_NA_FRENTE_SLUGS = valor;
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
}

test('keepalive SEM a chave da frente: só o modelo da unidade, ócio de qualquer modelo — como antes', async () => {
  const f = depsFalsas(() => haMin(50));
  const aquecidos = await comChave('', () => aquecerUnidade(unidade(), f.deps));
  assert.deepEqual(aquecidos, [SONNET]);
  assert.deepEqual(f.perguntas, [null], 'o ócio continua sendo o de qualquer chamada anthropic da unidade');
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0].modelName, SONNET);
  assert.deepEqual(f.chamadas[0].model, { quem: 'unidade' });
  assert.equal(f.chamadas[0].messages.length, 2);
  assert.ok(!JSON.stringify(f.chamadas[0].messages[0].content).includes('Encaminhamento interno'), 'sem a nota da frente');
  assert.equal(f.chamadas[0].traceId, null);
  assert.equal(f.chamadas[0].corteEsperado, true);
});

test('keepalive com o Sonnet 5.5 na unidade: aquece o modelo da unidade (ócio de qualquer chamada) e NUNCA a frente, mesmo com a chave do piloto ligada', async () => {
  const f = depsFalsas(() => haMin(50));
  const u = { ...unidade(), anthropicModel: 'claude-sonnet-5-5' } as Unit;
  const aquecidos = await comChave(ARAGUAINA, () => aquecerUnidade(u, f.deps));
  assert.equal(aquecidos.length, 1);
  assert.deepEqual(f.perguntas, [null], 'sem frente o ócio é o de qualquer chamada anthropic da unidade, como antes');
  assert.deepEqual(f.chamadas[0].model, { quem: 'unidade' });
  assert.equal(f.chamadas[0].corteEsperado, true);
  assert.ok(!JSON.stringify(f.chamadas[0].messages[0].content).includes('Encaminhamento interno'), 'sem a nota da frente');
});

test('keepalive com a chave LIGADA mas fora das unidades do piloto: igual a sem a chave', async () => {
  const f = depsFalsas(() => haMin(50));
  const aquecidos = await comChave('*', () => aquecerUnidade(unidade('doutor-hernia-salto'), f.deps));
  assert.deepEqual(aquecidos, [SONNET]);
  assert.deepEqual(f.perguntas, [null]);
});

test('keepalive COM a chave da frente: aquece os 2 modelos, cada um com o seu prefixo, e mede o ócio por modelo', async () => {
  const f = depsFalsas(() => haMin(50));
  const aquecidos = await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), f.deps));
  assert.deepEqual(aquecidos, [SONNET, MODELO_DA_FRENTE]);
  assert.deepEqual(f.perguntas, [SONNET, MODELO_DA_FRENTE], 'o ócio é perguntado POR MODELO');
  assert.equal(f.montou(), 1, 'o prefixo é montado uma vez só para os dois');
  const [unid, frente] = f.chamadas;
  assert.deepEqual(unid.model, { quem: 'unidade' });
  assert.deepEqual(frente.model, { quem: 'frente' }, 'a frente usa o modelo montado para ela (Haiku + raciocínio da resposta)');
  assert.deepEqual(frente.tools, [{ name: 'responder' }, { name: 'chamar_especialista' }]);
  // o prompt fixo (com o cache de 1 h) vem PRIMEIRO e igual; a nota da frente vai depois dele, como na resposta
  const blocos = frente.messages[0].content as Array<{ text: string; cache_control?: unknown }>;
  assert.equal(blocos[0].text, 'PROMPT FIXO');
  assert.deepEqual(blocos[0].cache_control, { type: 'ephemeral', ttl: '1h' });
  assert.equal(blocos.at(-1)?.text, NOTA_DA_FRENTE);
});

test('keepalive com a chave: o modelo da unidade quente NÃO esconde a frente fria (e vice-versa)', async () => {
  const haikuVencendo = depsFalsas((m) => (m === MODELO_DA_FRENTE ? haMin(50) : haMin(10)));
  assert.deepEqual(await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), haikuVencendo.deps)), [MODELO_DA_FRENTE]);
  const sonnetVencendo = depsFalsas((m) => (m === SONNET ? haMin(52) : haMin(5)));
  assert.deepEqual(await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), sonnetVencendo.deps)), [SONNET]);
  const nenhum = depsFalsas((m) => (m === SONNET ? haMin(5) : null));
  assert.deepEqual(await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), nenhum.deps)), [], 'frente que nunca respondeu não é aquecida');
  assert.equal(nenhum.montou(), 0, 'ninguém vencendo: nem monta o prefixo');
});

test('keepalive com a chave: a falha de um modelo não impede o outro; fora da janela do dia nada é aquecido', async () => {
  const falha = depsFalsas(() => haMin(50), { falhaEm: SONNET });
  assert.deepEqual(await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), falha.deps)), [MODELO_DA_FRENTE]);
  const noite = depsFalsas(() => new Date(Date.UTC(2026, 11, 12, 2, 0, 0) - 50 * 60_000));
  noite.deps.agora = () => Date.UTC(2026, 11, 12, 2, 0, 0); // 23:00 em São Paulo
  assert.deepEqual(await comChave(ARAGUAINA, () => aquecerUnidade(unidade(), noite.deps)), []);
  assert.equal(noite.montou(), 0);
});
