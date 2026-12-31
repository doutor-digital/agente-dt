/**
 * Troca de modelos de janeiro (João, 25/12/2026): frente Haiku + Sonnet 5.5 juntos, atrás da chave `ia-barata-frente-sonnet-55`, que nasce desligada.
 * O corpo das requisições é o do ChatAnthropic de verdade, com um fetch de mentira.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChatAnthropic } from '@langchain/anthropic';
import { HumanMessage, SystemMessage, ToolMessage, AIMessage, type BaseMessage } from '@langchain/core/messages';

process.env.DATABASE_URL ||= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ||= 'teste';
process.env.KOMMO_ACCESS_TOKEN ||= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ||= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ||= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const {
  ID_FRENTE_COM_SONNET_55,
  NOTA_DA_FRENTE,
  NOTA_DE_QUALIFICACAO,
  atenderPelaFrente,
  mensagensDaFrente,
  notaDaFrente,
  UNIDADES_DO_PILOTO_IA_BARATA,
  UNIDADES_QUE_ENTRAM_NA_FRENTE,
  frenteBloqueadaPeloModelo,
  frenteComSonnet55Ligada,
  frenteHaikuLigadaNaUnidade,
  frenteLigadaNaUnidade,
  frenteLigadaNoCrm,
  iaBarataNaFrenteEstado,
  limpezaDaFrente,
  limpezaDoHistorico,
  limparRaciocinioParaAUnidade,
  semRaciocinioDaFrente,
} = await import('./ia-barata-na-frente.js');
const { raciocinioSoDoModeloNoTurno } = await import('./raciocinio-plano-b.js');
const { calculateCost, configurarRaciocinioAnthropic } = await import('../services/openai.service.js');
const { AUTOMACOES } = await import('../lib/automacoes.js');

const ARAGUAINA = 'doutor-hernia-araguaina';
const TATUI = 'doutor-hernia-tatui';
const IMPERATRIZ = 'doutor-hernia-imperatriz';
const S5 = 'claude-sonnet-5';
const S55 = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';

function comChaves<T>(frente: string, sonnet55: string, f: () => T): T {
  const antes = [process.env.IA_BARATA_NA_FRENTE_SLUGS, process.env.IA_BARATA_FRENTE_SONNET55_SLUGS];
  process.env.IA_BARATA_NA_FRENTE_SLUGS = frente;
  process.env.IA_BARATA_FRENTE_SONNET55_SLUGS = sonnet55;
  try {
    return f();
  } finally {
    for (const [k, v] of [['IA_BARATA_NA_FRENTE_SLUGS', antes[0]], ['IA_BARATA_FRENTE_SONNET55_SLUGS', antes[1]]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('chave de janeiro desligada: 5.5 desliga a frente, unidade nova não tem frente, nada a limpar no 5.5 (tudo como antes)', () => {
  comChaves(`${ARAGUAINA},${TATUI},${IMPERATRIZ}`, '', () => {
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, S5), true);
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, S55), false);
    assert.equal(iaBarataNaFrenteEstado(TATUI), 'desligado');
    assert.equal(frenteLigadaNaUnidade(TATUI, true, S5), false);
    assert.equal(frenteLigadaNoCrm(IMPERATRIZ, true, S5), false);
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, true, S55, 'kommo'), true);
    assert.equal(frenteHaikuLigadaNaUnidade(ARAGUAINA, true, S55), false);
  });
});

test('chave de janeiro ligada: a frente convive com o Sonnet 5.5 (não com o Opus 5.5) e entra na unidade nova e no CRM', () => {
  comChaves(`${ARAGUAINA},${TATUI},${IMPERATRIZ}`, `${ARAGUAINA},${TATUI},${IMPERATRIZ}`, () => {
    for (const slug of [ARAGUAINA, TATUI]) {
      assert.equal(frenteLigadaNaUnidade(slug, true, S55), true, slug);
      assert.equal(frenteHaikuLigadaNaUnidade(slug, true, S55), true, `${slug}: o aquecedor aquece o Haiku`);
      assert.equal(limparRaciocinioParaAUnidade(slug, true, S55), true, slug);
      assert.equal(frenteBloqueadaPeloModelo(slug, true, S55, 'kommo'), false, slug);
      assert.equal(frenteLigadaNaUnidade(slug, true, 'claude-opus-5-5'), false, slug);
    }
    assert.equal(frenteLigadaNoCrm(IMPERATRIZ, true, S55), true);
  });
});

test('a chave de janeiro sozinha não liga frente nenhuma, e fora das listas ela nunca vale', () => {
  comChaves('', '*', () => {
    assert.equal(frenteLigadaNaUnidade(TATUI, true, S55), false);
    assert.equal(frenteComSonnet55Ligada('hm-tecnologia'), false);
    assert.equal(frenteComSonnet55Ligada('araguaina-resgate'), false);
  });
  const catalogo = AUTOMACOES.find((a) => a.id === ID_FRENTE_COM_SONNET_55)!;
  assert.equal(catalogo.quandoVazio, 'desligado');
  assert.equal(catalogo.chave, 'IA_BARATA_FRENTE_SONNET55_SLUGS');
  const todas = [...catalogo.soNasUnidades!].sort();
  assert.deepEqual(todas, [...UNIDADES_DO_PILOTO_IA_BARATA, 'doutor-hernia-parauapebas', ...UNIDADES_QUE_ENTRAM_NA_FRENTE].sort());
  assert.deepEqual([...AUTOMACOES.find((a) => a.id === 'ia-barata-na-frente')!.soNasUnidades!].sort(), todas);
});

/** Um ChatAnthropic de verdade, configurado como o grafo configura o modelo, que guarda o corpo do pedido e devolve `conteudo`. */
function modeloDeMentira(modelo: string, conteudo: unknown[]) {
  const corpos: Array<{ thinking?: unknown; messages: Array<{ role: string; content: unknown }> }> = [];
  const fetchFalso = (async (_u: unknown, init: { body?: string }) => {
    corpos.push(JSON.parse(init.body ?? '{}'));
    return new Response(
      JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: modelo, content: conteudo, stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const m = new ChatAnthropic({ apiKey: 'sk-ant-falso', model: modelo, maxTokens: 1024, maxRetries: 0, clientOptions: { fetch: fetchFalso }, ...configurarRaciocinioAnthropic(modelo, 'low') });
  return { modelo: m, corpos };
}

/** A resposta com raciocínio + ferramenta, exatamente como o LangChain a guarda no histórico. */
async function voltaComFerramenta(modelo: string, marca: string): Promise<BaseMessage[]> {
  const m = modeloDeMentira(modelo, [
    { type: 'thinking', thinking: marca, signature: `assinatura-${marca}` },
    { type: 'tool_use', id: `toolu_${marca}`, name: 'registrar_campo', input: { campo: 'cidade' } },
  ]);
  const ai = (await m.modelo.invoke([new HumanMessage('oi')])) as AIMessage;
  return [ai, new ToolMessage({ content: 'ok', tool_call_id: `toolu_${marca}`, name: 'registrar_campo' })];
}

async function historico(): Promise<BaseMessage[]> {
  return [
    new SystemMessage('PROMPT'),
    new HumanMessage('turno 1'),
    ...(await voltaComFerramenta(HAIKU, 'haiku-antigo')),
    ...(await voltaComFerramenta(S55, 'principal-antigo')),
    new HumanMessage('turno 2'),
    ...(await voltaComFerramenta(HAIKU, 'haiku-agora')),
    ...(await voltaComFerramenta(S55, 'principal-agora')),
  ];
}

process.env.IA_BARATA_FRENTE_SONNET55_SLUGS = 'doutor-hernia-araguaina';
const assinaturas = (corpo: unknown) => [...JSON.stringify(corpo).matchAll(/assinatura-([a-z-]+)/g)].map((x) => x[1]);
const blocos = (corpo: { messages: Array<{ content: unknown }> }, tipo: string) =>
  corpo.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => (b as { type: string }).type === tipo);

test('o que vai ao Sonnet 5.5: between_tools, só o raciocínio DELE no turno atual, e todas as chamadas de ferramenta', async () => {
  const h = await historico();
  const antes = JSON.stringify(h);
  const principal = modeloDeMentira(S55, [{ type: 'text', text: 'ok' }]);
  await semRaciocinioDaFrente(principal.modelo as never, limpezaDoHistorico(ARAGUAINA, S55)).invoke(h);
  const corpo = principal.corpos[0]!;
  assert.deepEqual(corpo.thinking, { type: 'between_tools' });
  assert.deepEqual(assinaturas(corpo), ['principal-agora']);
  assert.equal(blocos(corpo, 'tool_use').length, 4, 'as chamadas de ferramenta ficam');
  assert.equal(blocos(corpo, 'tool_result').length, 4);
  assert.equal(JSON.stringify(h), antes, 'o histórico guardado não muda');
});

test('o que vai à frente com o 5.5 na unidade: só o raciocínio dela no turno atual', async () => {
  const frente = modeloDeMentira(HAIKU, [{ type: 'text', text: 'ok' }]);
  await semRaciocinioDaFrente(frente.modelo as never, limpezaDaFrente(ARAGUAINA)).invoke(await historico());
  assert.deepEqual(assinaturas(frente.corpos[0]), ['haiku-agora']);
});

test('com o Sonnet 5 na unidade a limpeza é a de sempre: sai todo raciocínio', async () => {
  const limpo = limpezaDoHistorico(ARAGUAINA, S5)(await historico());
  assert.deepEqual(assinaturas(limpo.map((m) => m.content)), []);
});

test('o nome do modelo tem de ser o mesmo: claude-sonnet-5 não herda o bloco do 5.5; a data da versão vale', async () => {
  const h = [new HumanMessage('oi'), ...(await voltaComFerramenta(S55, 'x'))];
  assert.deepEqual(assinaturas(raciocinioSoDoModeloNoTurno(h, S5).map((m) => m.content)), []);
  const comData = [new HumanMessage('oi'), ...(await voltaComFerramenta(`${S55}-20261201`, 'x'))];
  assert.deepEqual(assinaturas(raciocinioSoDoModeloNoTurno(comData, S55).map((m) => m.content)), ['x']);
});

test('custo em llm_calls: cada modelo pelo seu preço (5.5 lê o cache a 0,05×; Haiku 5.5 a US$ 0,10/0,50)', () => {
  assert.equal(calculateCost(S55, 10_000, 1_000, 8_000), 0.0148);
  assert.equal(calculateCost(HAIKU, 10_000, 1_000, 8_000), 0.00078);
});

test('chave desligada no Salto (já no 5.5, sem frente): o histórico vai intacto, na mesma referência', async () => {
  const h = [new HumanMessage('turno 1'), ...(await voltaComFerramenta(S55, 'a')), new HumanMessage('turno 2')];
  comChaves('', '', () => assert.equal(limpezaDoHistorico('doutor-hernia-salto', S55)(h), h));
});

test('chave desligada DEPOIS de a conversa passar pela frente: o raciocínio do Haiku continua sem ir ao 5.5 nem o do 5.5 ao Haiku', async () => {
  const h = await historico();
  comChaves('', '', () => {
    for (const slug of [ARAGUAINA, TATUI]) {
      assert.equal(limparRaciocinioParaAUnidade(slug, true, S55), true, slug);
      assert.deepEqual(assinaturas(limpezaDoHistorico(slug, S55)(h).map((m) => m.content)), ['principal-agora'], slug);
      assert.deepEqual(assinaturas(limpezaDaFrente(slug)(h).map((m) => m.content)), ['haiku-agora'], `${slug}: inclusive depois de voltar ao Sonnet 5`);
    }
  });
});

test('a chave não liga a frente num canal que ninguém pediu', () => {
  comChaves('*', '*', () => {
    assert.equal(frenteLigadaNoCrm(ARAGUAINA, true, S55), false, 'Araguaína é só Kommo');
    assert.equal(frenteLigadaNaUnidade('doutor-hernia-parauapebas', true, S55), false, 'Parauapebas é só CRM');
    assert.equal(frenteLigadaNoCrm(TATUI, true, S55), false, 'Tatuí é só Kommo');
  });
});

test('qualificação na frente: com a chave de janeiro o fim do prompt pede registra_qualificacao; desligada, a nota é a de antes', () => {
  comChaves(ARAGUAINA, '', () => assert.equal(notaDaFrente(ARAGUAINA), NOTA_DA_FRENTE));
  comChaves(ARAGUAINA, ARAGUAINA, () => {
    const nota = notaDaFrente(ARAGUAINA);
    assert.ok(nota.startsWith(NOTA_DA_FRENTE) && nota.includes('registra_qualificacao'));
    const [sistema] = mensagensDaFrente([new SystemMessage('regras'), new HumanMessage('oi')], nota);
    assert.ok(String(sistema!.content).endsWith(NOTA_DE_QUALIFICACAO));
  });
});

test('qualificação na frente: a nota escolhida é a que chega ao Haiku', async () => {
  let visto = '';
  await atenderPelaFrente({
    frente: { subiu: false },
    mensagens: [new SystemMessage('regras'), new HumanMessage('oi')],
    nota: NOTA_DE_QUALIFICACAO,
    invocarFrente: async (m) => {
      visto = String(m[0]!.content);
      return new AIMessage('olá');
    },
    principal: async () => null,
    registrar: async () => undefined,
    modeloDaUnidade: S55,
  });
  assert.ok(visto.endsWith(NOTA_DE_QUALIFICACAO));
});
