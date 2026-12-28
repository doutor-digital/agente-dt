import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';

import {
  ID_IA_BARATA_NA_FRENTE,
  MAX_TOKENS_DA_FRENTE,
  MAX_TOKENS_DO_AQUECIMENTO,
  MODELO_DA_FRENTE,
  NOME_DA_FERRAMENTA_PASSAR,
  NOTA_DA_FRENTE,
  PODE_SOZINHA,
  atenderPelaFrente,
  criarModeloDaFrente,
  decidirDaFrente,
  ferramentaPassarTurno,
  frenteBloqueadaPeloModelo,
  frenteHaikuLigadaNaUnidade,
  frenteLigadaNaUnidade,
  frenteLigadaNoCrm,
  iaBarataNaFrenteEstado,
  limparRaciocinioParaAUnidade,
  limpezaDoHistorico,
  mensagensDaFrente,
  modeloNaoPensa,
  semRaciocinioDaFrente,
  type FrenteDoTurno,
  type PassoDaFrente,
  UNIDADES_QUE_ENTRAM_NA_FRENTE,
} from './ia-barata-na-frente.js';
import { AUTOMACOES } from '../lib/automacoes.js';

const ARAGUAINA = 'doutor-hernia-araguaina';

const historico = (): BaseMessage[] => [
  new SystemMessage({ content: [{ type: 'text', text: 'PROMPT FIXO', cache_control: { type: 'ephemeral', ttl: '1h' } }, { type: 'text', text: 'PROMPT DO TURNO' }] } as never),
  new HumanMessage('oi, quanto custa a consulta?'),
];

const comFerramenta = (name: string, args: Record<string, unknown> = {}) =>
  new AIMessage({ content: '', tool_calls: [{ id: `t_${name}`, name, args, type: 'tool_call' }] });

/** Roda uma volta e devolve o que aconteceu: quem respondeu, quantas vezes cada modelo foi chamado, o que a frente recebeu e os passos do rastro. */
async function volta(frente: FrenteDoTurno | null, respostaDaFrente: AIMessage | Error) {
  const r = { chamadasFrente: 0, chamadasPrincipal: 0, gastoMs: -1, recebidoPelaFrente: null as BaseMessage[] | null, passos: [] as PassoDaFrente[] };
  const daPrincipal = new AIMessage('resposta do modelo da unidade');
  const saiu = await atenderPelaFrente({
    frente,
    mensagens: historico(),
    modeloDaUnidade: 'claude-sonnet-5',
    registrar: async (p) => void r.passos.push(p),
    invocarFrente: async (m) => {
      r.chamadasFrente++;
      r.recebidoPelaFrente = m;
      if (respostaDaFrente instanceof Error) throw respostaDaFrente;
      return respostaDaFrente;
    },
    principal: async (gastoMs) => {
      r.chamadasPrincipal++;
      r.gastoMs = gastoMs;
      return daPrincipal;
    },
  });
  return { ...r, saiu, daPrincipal };
}

// ——— a chave ———

test('chave: nasce DESLIGADA em Araguaína (sem linha na tela e sem variável)', () => {
  assert.equal(iaBarataNaFrenteEstado(ARAGUAINA, undefined), 'desligado');
  assert.equal(iaBarataNaFrenteEstado(ARAGUAINA, ''), 'desligado');
});

test('chave: ligada em Araguaína (e Imperatriz, teste de 2 semanas) pela variável; qualquer outra unidade é SEMPRE desligada, até com «*»', () => {
  assert.equal(iaBarataNaFrenteEstado(ARAGUAINA, ARAGUAINA), 'ligado');
  assert.equal(iaBarataNaFrenteEstado(ARAGUAINA, '*'), 'ligado');
  assert.equal(iaBarataNaFrenteEstado('doutor-hernia-imperatriz', 'doutor-hernia-imperatriz'), 'ligado');
  assert.equal(iaBarataNaFrenteEstado('doutor-hernia-imperatriz', ARAGUAINA), 'desligado');
  for (const outra of ['doutor-hernia-salto', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-parauapebas']) {
    assert.equal(iaBarataNaFrenteEstado(outra, '*'), 'desligado', outra);
    assert.equal(iaBarataNaFrenteEstado(outra, `${outra},${ARAGUAINA}`), 'desligado', outra);
  }
});

test('chave: está no catálogo da tela (Araguaína no Kommo, Parauapebas no CRM; a trava de verdade é a do código, por caminho), sem «só no papel» e nascendo desligada', () => {
  const a = AUTOMACOES.find((x) => x.id === ID_IA_BARATA_NA_FRENTE);
  assert.ok(a);
  assert.deepEqual(a.soNasUnidades, [
    ARAGUAINA,
    'doutor-hernia-imperatriz',
    'doutor-hernia-parauapebas',
    // as 6 da Suzanne (14/12 17:07, teste até 01/01/2027)
    'doutor-hernia-maraba',
    'doutor-hernia-acailandia',
    'doutor-hernia-rioverde',
    'doutor-hernia-balsas',
    'doutor-hernia-canaa',
    'doutor-hernia-porto', ...UNIDADES_QUE_ENTRAM_NA_FRENTE]);
  assert.equal(a.temSeco, false);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.chave, 'IA_BARATA_NA_FRENTE_SLUGS');
});

// ——— CHAVE DESLIGADA = IGUAL A HOJE ———

test('DESLIGADA (sem frente): só o modelo da unidade é chamado, uma vez, com nada registrado — o caminho de hoje', async () => {
  const r = await volta(null, new AIMessage('não devia ser chamada'));
  assert.equal(r.chamadasFrente, 0);
  assert.equal(r.chamadasPrincipal, 1);
  assert.equal(r.saiu, r.daPrincipal);
  assert.deepEqual(r.passos, []);
});

// ——— CHAVE LIGADA = BARATA + DESVIO ———

test('LIGADA: conversa simples — a frente responde, o modelo da unidade NÃO é chamado, o rastro diz qual modelo respondeu', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const daFrente = new AIMessage('Oi! A consulta é R$ 350 no dia. Onde é a sua dor?');
  const r = await volta(frente, daFrente);
  assert.equal(r.saiu, daFrente);
  assert.equal(r.chamadasFrente, 1);
  assert.equal(r.chamadasPrincipal, 0);
  assert.equal(frente.subiu, false);
  assert.equal(r.passos.length, 1);
  assert.match(r.passos[0]!.title, /IA da frente \(claude-haiku-5-5\) respondeu/);
  assert.equal(r.passos[0]!.payload.modelo, MODELO_DA_FRENTE);
  assert.equal(r.passos[0]!.payload.respondeu, true);
});

test('LIGADA: a frente registra campo e título sozinha (fica com ela)', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const daFrente = new AIMessage({
    content: '',
    tool_calls: [
      { id: 'a', name: 'registrar_campo', args: { campo: 'registra_queixa', valor: 'lombar' }, type: 'tool_call' },
      { id: 'b', name: 'atualizar_titulo_lead', args: { nome: 'Lucas' }, type: 'tool_call' },
    ],
  });
  const r = await volta(frente, daFrente);
  assert.equal(r.saiu, daFrente);
  assert.equal(r.chamadasPrincipal, 0);
  assert.deepEqual(r.passos[0]!.payload.ferramentas, ['registrar_campo', 'atualizar_titulo_lead']);
});

for (const ferramenta of ['consultar_horarios', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'buscar_paciente', 'cadastrar_paciente', 'pausar_ia', 'fechar_lead', 'mover_funil', 'marcar_nao_paciente', 'ferramenta_nova_que_ninguem_listou']) {
  test(`LIGADA: a frente pede ${ferramenta} → a resposta dela é descartada e o modelo da unidade assume`, async () => {
    const frente: FrenteDoTurno = { subiu: false };
    const r = await volta(frente, comFerramenta(ferramenta));
    assert.equal(r.saiu, r.daPrincipal, 'o que segue no grafo é a resposta do modelo da unidade');
    assert.equal(r.chamadasPrincipal, 1);
    assert.equal(frente.subiu, true);
    assert.equal(r.passos.length, 1);
    assert.match(r.passos[0]!.title, new RegExp(`passou o turno ao modelo da unidade \\(claude-sonnet-5\\) — pediu ${ferramenta}`));
    assert.equal(r.passos[0]!.payload.ferramenta, ferramenta);
    assert.equal(r.passos[0]!.payload.subiuPara, 'claude-sonnet-5');
  });
}

test('LIGADA: a frente pede ajuda (chamar_especialista) → sobe, com o motivo dela no rastro', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const r = await volta(frente, comFerramenta(NOME_DA_FERRAMENTA_PASSAR, { motivo: 'paciente mandou comprovante' }));
  assert.equal(r.saiu, r.daPrincipal);
  assert.equal(frente.subiu, true);
  assert.match(r.passos[0]!.title, /pediu a principal: paciente mandou comprovante/);
});

test('LIGADA: ferramenta permitida + ferramenta de agenda na mesma resposta → sobe (nada da frente é executado)', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const daFrente = new AIMessage({
    content: '',
    tool_calls: [
      { id: 'a', name: 'registrar_campo', args: {}, type: 'tool_call' },
      { id: 'b', name: 'consultar_horarios', args: {}, type: 'tool_call' },
    ],
  });
  const r = await volta(frente, daFrente);
  assert.equal(r.saiu, r.daPrincipal);
  assert.equal(frente.subiu, true);
});

test('LIGADA: a frente responde vazio (só raciocínio, sem texto e sem ferramenta) → sobe', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const r = await volta(frente, new AIMessage({ content: [{ type: 'thinking', thinking: 'hmm', signature: 'x' }] as never }));
  assert.equal(r.saiu, r.daPrincipal);
  assert.equal(frente.subiu, true);
  assert.match(r.passos[0]!.title, /respondeu vazio/);
});

test('LIGADA: a frente falha (erro, tempo, sem saldo) → o modelo da unidade assume e o rastro registra o erro', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const r = await volta(frente, new Error('LLM timeout 15000ms'));
  assert.equal(r.saiu, r.daPrincipal);
  assert.equal(r.chamadasPrincipal, 1);
  assert.equal(frente.subiu, true);
  assert.equal(r.passos[0]!.kind, 'ERROR');
  assert.match(String(r.passos[0]!.payload.erro), /timeout/);
});

test('LIGADA: depois que subiu, as próximas voltas do MESMO turno vão direto ao modelo da unidade (a frente não é chamada de novo)', async () => {
  const frente: FrenteDoTurno = { subiu: true };
  const r = await volta(frente, new AIMessage('não devia ser chamada'));
  assert.equal(r.chamadasFrente, 0);
  assert.equal(r.chamadasPrincipal, 1);
  assert.deepEqual(r.passos, []);
});

test('LIGADA: a frente recebe o prompt de sempre com a nota de encaminhamento no FIM (o prefixo em cache não muda) e o resto da conversa igual', async () => {
  const r = await volta({ subiu: false }, new AIMessage('oi'));
  const m = r.recebidoPelaFrente!;
  assert.equal(m.length, 2);
  const blocos = m[0]!.content as Array<{ type: string; text: string; cache_control?: unknown }>;
  assert.equal(blocos.length, 3);
  assert.deepEqual(blocos[0], { type: 'text', text: 'PROMPT FIXO', cache_control: { type: 'ephemeral', ttl: '1h' } });
  assert.equal(blocos[1]!.text, 'PROMPT DO TURNO');
  assert.equal(blocos[2]!.text, NOTA_DA_FRENTE);
  assert.equal(m[1]!.content, 'oi, quanto custa a consulta?');
});

test('mensagensDaFrente: não altera as mensagens recebidas (o modelo da unidade continua recebendo o prompt sem a nota)', () => {
  const h = historico();
  const antes = JSON.stringify(h.map((x) => x.content));
  mensagensDaFrente(h);
  assert.equal(JSON.stringify(h.map((x) => x.content)), antes);
});

test('erro do modelo da unidade depois que a frente subiu PROPAGA (a chave reserva e o plano B do grafo seguem valendo)', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  await assert.rejects(
    atenderPelaFrente({
      frente,
      mensagens: historico(),
      modeloDaUnidade: 'claude-sonnet-5',
      registrar: async () => undefined,
      invocarFrente: async () => comFerramenta('consultar_horarios'),
      principal: async () => {
        throw new Error('401 chave recusada');
      },
    }),
    /401 chave recusada/,
  );
});

// ——— peças ———

test('decidirDaFrente: só texto vale; lista do que pode sozinha não tem agenda, cadastro nem pausa', () => {
  assert.deepEqual(decidirDaFrente(new AIMessage('Oi!')), { tipo: 'responde', ferramentas: [] });
  for (const proibida of ['consultar_horarios', 'agendar_consulta', 'cadastrar_paciente', 'buscar_paciente', 'pausar_ia', 'marcar_nao_paciente', 'fechar_lead', NOME_DA_FERRAMENTA_PASSAR]) {
    assert.equal(PODE_SOZINHA.has(proibida), false, proibida);
  }
  assert.ok(PODE_SOZINHA.has('responder'));
  assert.ok(PODE_SOZINHA.has('registrar_campo'));
});

test('modelo da frente: Haiku 5.5 com raciocínio adaptativo (esforço médio), teto de tokens que cabe o raciocínio, sem nova tentativa', () => {
  const m = criarModeloDaFrente('sk-ant-teste') as unknown as { model: string; maxTokens: number; maxRetries?: number; thinking: unknown; outputConfig?: unknown };
  assert.equal(m.model, MODELO_DA_FRENTE);
  assert.equal(m.maxTokens, MAX_TOKENS_DA_FRENTE);
  assert.deepEqual(m.thinking, { type: 'adaptive' });
});

test('modelo da frente no AQUECEDOR do cache: só o teto de tokens muda (0); modelo, raciocínio e esforço iguais aos da resposta', () => {
  type Campos = { model: string; maxTokens: number; maxRetries?: number; thinking: unknown; outputConfig?: unknown; apiKey?: string };
  const resposta = criarModeloDaFrente('sk-ant-teste') as unknown as Campos;
  const aquecimento = criarModeloDaFrente('sk-ant-teste', MAX_TOKENS_DO_AQUECIMENTO) as unknown as Campos;
  assert.equal(MAX_TOKENS_DO_AQUECIMENTO, 0, 'pré-aquecimento da Anthropic: lê o prefixo e não escreve nada');
  assert.equal(aquecimento.maxTokens, 0, 'o 0 tem de chegar ao pedido (não pode cair no padrão do modelo)');
  assert.equal(aquecimento.model, resposta.model);
  // raciocínio e esforço entram no prefixo em cache: diferentes = o aquecimento gravaria uma entrada que a resposta nunca lê
  assert.deepEqual(aquecimento.thinking, resposta.thinking);
  assert.deepEqual(aquecimento.outputConfig, resposta.outputConfig);
  assert.equal(aquecimento.maxRetries, resposta.maxRetries);
});

test('frenteLigadaNaUnidade: chave ligada E unidade do piloto E modelo da unidade que não pensa', () => {
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  try {
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, 'claude-sonnet-5'), true);
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, false, 'claude-sonnet-5'), false, 'sem Anthropic, sem frente');
    assert.equal(frenteLigadaNaUnidade('doutor-hernia-salto', true, 'claude-sonnet-5'), false, 'fora do piloto');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, 'claude-sonnet-5'), false, 'chave desligada');
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
});

test('unidade do piloto com o Sonnet 5.5: o 5.5 gera blocos próprios (between_tools), então a frente fica DESLIGADA e o modelo da unidade responde tudo — nunca tira o raciocínio dele', () => {
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  try {
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, 'claude-sonnet-5'), true, 'o Sonnet 5 de hoje segue com a frente');
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, 'claude-sonnet-5-5'), false);
    const so55 = [new HumanMessage('oi'), new AIMessage({ content: [{ type: 'thinking', thinking: 't', signature: 's' }] as never, response_metadata: { model: 'claude-sonnet-5-5' } }), new HumanMessage('e aí')];
    assert.equal(limpezaDoHistorico(ARAGUAINA, 'claude-sonnet-5-5')(so55), so55, 'sem frente na conversa, os blocos do 5.5 não são tirados (tirar = editar o histórico)');
    assert.equal(frenteHaikuLigadaNaUnidade(ARAGUAINA, true, 'claude-sonnet-5-5'), false, 'o aquecedor também não aquece a frente');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = 'doutor-hernia-parauapebas';
    assert.equal(frenteLigadaNoCrm('doutor-hernia-parauapebas', true, 'claude-sonnet-5'), true);
    assert.equal(frenteLigadaNoCrm('doutor-hernia-parauapebas', true, 'claude-sonnet-5-5'), false, 'no CRM vale o mesmo');
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
});

test('frenteBloqueadaPeloModelo: só quando a chave DO CANAL está ligada e o modelo da unidade pensa (para avisar)', () => {
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  try {
    process.env.IA_BARATA_NA_FRENTE_SLUGS = `${ARAGUAINA},doutor-hernia-parauapebas`;
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, true, 'claude-sonnet-5-5', 'kommo'), true);
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, true, 'claude-sonnet-5-5', 'crm'), false, 'Araguaína não tem frente no CRM: nada a avisar lá');
    assert.equal(frenteBloqueadaPeloModelo('doutor-hernia-parauapebas', true, 'claude-sonnet-5-5', 'crm'), true, 'Parauapebas: a frente é só no CRM');
    assert.equal(frenteBloqueadaPeloModelo('doutor-hernia-parauapebas', true, 'claude-sonnet-5-5', 'kommo'), false);
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, true, 'claude-sonnet-5', 'kommo'), false, 'o Sonnet 5 segue com a frente: nada a avisar');
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, false, 'claude-sonnet-5-5', 'kommo'), false, 'sem Anthropic não há frente');
    assert.equal(frenteBloqueadaPeloModelo('doutor-hernia-salto', true, 'claude-sonnet-5-5', 'kommo'), false, 'fora do piloto a chave nunca vale');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    assert.equal(frenteBloqueadaPeloModelo(ARAGUAINA, true, 'claude-sonnet-5-5', 'kommo'), false, 'chave desligada: nada foi perdido');
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
});

test('ferramenta de passar o turno: nome e motivo', () => {
  const t = ferramentaPassarTurno();
  assert.equal(t.name, NOME_DA_FERRAMENTA_PASSAR);
});

test('modelo da unidade no piloto: o raciocínio da frente sai do histórico antes de chegar a ele; as mensagens originais ficam intactas', async () => {
  let recebidas: BaseMessage[] = [];
  const base = { invoke: async (m: BaseMessage[]) => ((recebidas = m), new AIMessage('ok')) };
  const embrulhado = semRaciocinioDaFrente(base);
  const daFrente = new AIMessage({
    content: [
      { type: 'thinking', thinking: 'raciocínio do haiku', signature: 'assinatura-do-haiku' },
      { type: 'text', text: 'vou registrar' },
      { type: 'tool_use', id: 'toolu_1', name: 'registrar_campo', input: {} },
    ] as never,
    tool_calls: [{ id: 'toolu_1', name: 'registrar_campo', args: {}, type: 'tool_call' }],
  });
  const msgs: BaseMessage[] = [...historico(), daFrente, new ToolMessage({ tool_call_id: 'toolu_1', content: 'OK' })];
  await embrulhado.invoke(msgs);
  assert.ok(!JSON.stringify(recebidas.map((m) => m.content)).includes('thinking'));
  assert.ok(!JSON.stringify(recebidas.map((m) => m.content)).includes('assinatura-do-haiku'));
  assert.deepEqual((recebidas[2] as AIMessage).tool_calls?.map((c) => c.name), ['registrar_campo']);
  // o original continua com o raciocínio (o próprio Haiku precisa dele de volta no laço de ferramentas)
  assert.ok(JSON.stringify(daFrente.content).includes('assinatura-do-haiku'));
});

test('DESLIGADA: o modelo da unidade recebe o prazo inteiro (gasto da frente = 0)', async () => {
  const r = await volta(null, new AIMessage('x'));
  assert.equal(r.gastoMs, 0);
});

test('LIGADA e subiu: o modelo da unidade recebe o tempo que a frente gastou, para descontar do prazo', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const saiu = await atenderPelaFrente({
    frente,
    mensagens: historico(),
    modeloDaUnidade: 'claude-sonnet-5',
    registrar: async () => undefined,
    invocarFrente: async () => {
      await new Promise((ok) => setTimeout(ok, 30));
      return comFerramenta('consultar_horarios');
    },
    principal: async (gastoMs) => gastoMs,
  });
  assert.ok((saiu as number) >= 25, `gasto ${String(saiu)}`);
});

test('LIGADA: chamada de ferramenta malformada → sobe', () => {
  const m = new AIMessage({ content: 'Oi!', invalid_tool_calls: [{ id: 'x', name: 'agendar_consulta', args: '{quebrado', error: 'json', type: 'invalid_tool_call' }] });
  assert.equal(decidirDaFrente(m).tipo, 'sobe');
});

test('LIGADA: resposta longa demais (o teto de tokens da frente é maior que o da unidade) → sobe', () => {
  assert.equal(decidirDaFrente(new AIMessage('a'.repeat(1501))).tipo, 'sobe');
  assert.equal(decidirDaFrente(new AIMessage('a'.repeat(1500))).tipo, 'responde');
});

test('LIGADA: o teto de caracteres vale também para a mensagem dentro de `responder` (resposta estruturada)', () => {
  const via = (mensagem: string) => new AIMessage({ content: '', tool_calls: [{ id: 't1', name: 'responder', args: { mensagem }, type: 'tool_call' }] });
  const longa = decidirDaFrente(via('a'.repeat(2500)));
  assert.equal(longa.tipo, 'sobe');
  assert.match(longa.tipo === 'sobe' ? longa.motivo : '', /longa demais \(2500/);
  assert.equal(decidirDaFrente(via('a'.repeat(1500))).tipo, 'responde');
});

test('LIGADA: resposta que parou no limite de tokens (cortada no meio) → sobe, mesmo curta', () => {
  const cortada = new AIMessage({ content: 'Oi! A consulta custa', response_metadata: { stop_reason: 'max_tokens' } });
  const d = decidirDaFrente(cortada);
  assert.equal(d.tipo, 'sobe');
  assert.match(d.tipo === 'sobe' ? d.motivo : '', /cortada no limite de tokens/);
  assert.equal(decidirDaFrente(new AIMessage({ content: 'Oi! Onde é a sua dor?', response_metadata: { stop_reason: 'end_turn' } })).tipo, 'responde');
});

test('LIGADA: falha ao gravar o rastro NÃO joga fora a resposta boa da frente', async () => {
  const frente: FrenteDoTurno = { subiu: false };
  const daFrente = new AIMessage('Oi! Onde é a sua dor?');
  let principal = 0;
  const saiu = await atenderPelaFrente({
    frente,
    mensagens: historico(),
    modeloDaUnidade: 'claude-sonnet-5',
    registrar: async () => {
      throw new Error('banco do rastro fora');
    },
    invocarFrente: async () => daFrente,
    principal: async () => ++principal,
  });
  assert.equal(saiu, daFrente);
  assert.equal(principal, 0);
  assert.equal(frente.subiu, false);
});

test('raciocínio: tirado do que vai ao modelo da unidade em Araguaína com a chave ligada OU desligada; nunca em outra unidade nem com modelo que pensa', () => {
  assert.equal(modeloNaoPensa('claude-sonnet-5'), true);
  assert.equal(modeloNaoPensa('claude-sonnet-5-5'), false);
  assert.equal(modeloNaoPensa('claude-opus-5-5'), false);
  assert.equal(limparRaciocinioParaAUnidade(ARAGUAINA, true, 'claude-sonnet-5'), true);
  assert.equal(limparRaciocinioParaAUnidade(ARAGUAINA, true, 'claude-sonnet-5-5'), true, 'a conversa pode ter passado pela frente antes da troca');
  assert.equal(limparRaciocinioParaAUnidade(ARAGUAINA, true, 'claude-opus-5-5'), false);
  assert.equal(limparRaciocinioParaAUnidade(ARAGUAINA, false, 'gpt-4o'), false);
  assert.equal(limparRaciocinioParaAUnidade('hm-tecnologia', true, 'claude-sonnet-5'), false);
});
