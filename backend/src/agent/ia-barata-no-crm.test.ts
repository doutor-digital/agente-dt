/**
 * A frente «IA barata» NO CRM (Atende/Chatwoot): o laço do `rodarTesteDaSofia` (`rodarLacoDoModelo`) com a frente de `criarInvocadorDoCrm`.
 *
 * Duas camadas:
 *  1. modelos e ferramentas de mentira, só para o desenho: a ferramenta da frente que não vale NUNCA roda (no CRM elas agem de verdade), a resposta de texto sai,
 *     chave desligada = a chamada de sempre, o prazo do modelo da unidade desconta a frente;
 *  2. a «Anthropic» local de verdade (modelo do LangChain + `invokeChatModel` reais, só o servidor é falso): o que o servidor RECEBE. Prova que o raciocínio do
 *     Haiku não chega ao modelo da unidade (erro 400 na Anthropic) e que o Haiku recebe o dele de volta no laço de ferramentas.
 * Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import {
  ARGUMENTOS_PERMITIDOS_NO_CRM,
  ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM,
  MODELO_DA_FRENTE,
  NOME_DA_FERRAMENTA_PASSAR,
  PODE_SOZINHA,
  PODE_SOZINHA_NO_CRM,
  TIMEOUT_DA_FRENTE_MS,
  UNIDADES_DO_PILOTO_IA_BARATA,
  UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM,
  criarInvocadorDoCrm,
  decidirDaFrente,
  frenteLigadaNaUnidade,
  frenteLigadaNoCrm,
  iaBarataNaFrenteEstado,
  iaBarataNoCrmEstado,
  montarFrenteDoCrm,
  semTextoLivre,
  type ChamarModeloDoCrm,
  type FrenteDoCrm,
  type PassoDaFrente,
  UNIDADES_QUE_ENTRAM_NA_FRENTE,
} from './ia-barata-na-frente.js';
import { rodarLacoDoModelo } from './laco-do-modelo.js';
import { LLM_TIMEOUT_MS, PRAZO_TOTAL_DO_MODELO_MS, createChatModel, invokeChatModel } from '../services/openai.service.js';
import { ETAPAS_DA_SOFIA } from '../lib/chatwoot-sofia.js';
import { AUTOMACOES } from '../lib/automacoes.js';

const PARAUAPEBAS = 'doutor-hernia-parauapebas';
const ARAGUAINA = 'doutor-hernia-araguaina';
const UNIDADE = 'claude-sonnet-5';

/** Liga/desliga a chave pela variável de ambiente (a tela não existe aqui: sem banco, vale a variável). */
async function comChave<T>(valor: string | undefined, fn: () => Promise<T> | T): Promise<T> {
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  if (valor === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
  else process.env.IA_BARATA_NA_FRENTE_SLUGS = valor;
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
}

// ——— a chave e as listas ———

test('a chave no CRM: só Parauapebas; desligada por padrão; fora da lista é SEMPRE desligada, até com «*»', async () => {
  assert.deepEqual([...UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM], [PARAUAPEBAS]);
  assert.equal(iaBarataNoCrmEstado(PARAUAPEBAS, undefined), 'desligado');
  assert.equal(iaBarataNoCrmEstado(PARAUAPEBAS, ''), 'desligado');
  assert.equal(iaBarataNoCrmEstado(PARAUAPEBAS, PARAUAPEBAS), 'ligado');
  assert.equal(iaBarataNoCrmEstado(PARAUAPEBAS, '*'), 'ligado');
  for (const outra of [ARAGUAINA, 'doutor-hernia-imperatriz', 'doutor-hernia-salto', 'doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    assert.equal(iaBarataNoCrmEstado(outra, '*'), 'desligado', outra);
    assert.equal(iaBarataNoCrmEstado(outra, `${outra},${PARAUAPEBAS}`), 'desligado', outra);
  }
});

test('o Kommo ficou IGUAL: a lista de unidades e a lista de ferramentas do Kommo são as de antes, e Parauapebas continua DESLIGADA no caminho do Kommo mesmo com a chave ligada', async () => {
  // Imperatriz entrou no Kommo em 14/12 (teste de 2 semanas); Parauapebas segue FORA do Kommo
  // as 6 da Suzanne entraram no Kommo em 14/12 17:07 (teste até 01/01/2027)
  assert.deepEqual([...UNIDADES_DO_PILOTO_IA_BARATA], [
    ARAGUAINA,
    'doutor-hernia-imperatriz',
    'doutor-hernia-maraba',
    'doutor-hernia-acailandia',
    'doutor-hernia-rioverde',
    'doutor-hernia-balsas',
    'doutor-hernia-canaa',
    'doutor-hernia-porto',
  ]);
  assert.deepEqual(
    [...PODE_SOZINHA].sort(),
    ['aplicar_tag', 'atribuir_responsavel', 'atualizar_titulo_lead', 'consultar_modelos', 'criar_tarefa', 'definir_valor_lead', 'mover_etapa', 'registrar_campo', 'remover_tag', 'responder', 'resumir_lead_para_sdr'],
  );
  await comChave(`${PARAUAPEBAS},${ARAGUAINA}`, () => {
    assert.equal(iaBarataNaFrenteEstado(PARAUAPEBAS), 'desligado', 'Kommo de Parauapebas: desligado');
    assert.equal(frenteLigadaNaUnidade(PARAUAPEBAS, true, UNIDADE), false);
    assert.equal(iaBarataNaFrenteEstado(ARAGUAINA), 'ligado', 'Kommo de Araguaína: como sempre');
    assert.equal(frenteLigadaNaUnidade(ARAGUAINA, true, UNIDADE), true);
    // e no CRM, Araguaína fica de fora, com a chave ligada
    assert.equal(frenteLigadaNoCrm(ARAGUAINA, true, UNIDADE), false);
    assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, true, UNIDADE), true);
  });
});

test('frenteLigadaNoCrm: chave ligada E Anthropic E modelo da unidade que não pensa', async () => {
  await comChave(PARAUAPEBAS, () => {
    assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, true, UNIDADE), true);
    assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, false, UNIDADE), false, 'sem Anthropic, sem frente');
    assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, true, 'claude-sonnet-5-5'), false, 'modelo que pensa: os blocos dele não poderiam sair');
  });
  await comChave('', () => assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, true, UNIDADE), false, 'chave desligada'));
  await comChave(undefined, () => assert.equal(frenteLigadaNoCrm(PARAUAPEBAS, true, UNIDADE), false, 'sem chave nenhuma'));
});

test('catálogo da tela: a chave existe para as duas unidades (a trava de verdade é a do código, por caminho)', () => {
  const a = AUTOMACOES.find((x) => x.id === 'ia-barata-na-frente');
  assert.ok(a);
  assert.deepEqual(a.soNasUnidades, [
    ARAGUAINA,
    'doutor-hernia-imperatriz',
    PARAUAPEBAS,
    'doutor-hernia-maraba',
    'doutor-hernia-acailandia',
    'doutor-hernia-rioverde',
    'doutor-hernia-balsas',
    'doutor-hernia-canaa',
    'doutor-hernia-porto', ...UNIDADES_QUE_ENTRAM_NA_FRENTE]);
  assert.equal(a.temSeco, false);
  assert.equal(a.quandoVazio, 'desligado');
});

test('a lista do CRM: a do Kommo mais registrar_qualificacao e registrar_dados_do_paciente; nome, agenda, cadastro, Pix, pausar, cancelar e remarcar SOBEM', () => {
  assert.deepEqual([...PODE_SOZINHA_NO_CRM].sort(), [...PODE_SOZINHA, 'registrar_qualificacao', 'registrar_dados_do_paciente'].sort());
  for (const sobe of ['consultar_horarios', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'buscar_paciente', 'cadastrar_paciente', 'gerar_sinal_pix', 'pausar_ia', 'registrar_nome_do_paciente', NOME_DA_FERRAMENTA_PASSAR, 'ferramenta_nova_que_ninguem_listou']) {
    assert.equal(PODE_SOZINHA_NO_CRM.has(sobe), false, sobe);
  }
  assert.equal(PODE_SOZINHA.has('registrar_qualificacao'), false, 'a lista do Kommo NÃO ganhou nada');
});

test('decidirDaFrente: sem a lista do CRM (o Kommo) registrar_qualificacao SOBE; com ela, a frente fica com a qualificação', () => {
  const m = new AIMessage({ content: '', tool_calls: [{ id: 'q', name: 'registrar_qualificacao', args: { qualificacao: 'Quente' }, type: 'tool_call' }] });
  assert.equal(decidirDaFrente(m).tipo, 'sobe');
  assert.equal(decidirDaFrente(m, PODE_SOZINHA).tipo, 'sobe');
  assert.deepEqual(decidirDaFrente(m, PODE_SOZINHA_NO_CRM), { tipo: 'responde', ferramentas: ['registrar_qualificacao'] });
});

// ——— o laço do CRM com modelos e ferramentas de mentira ———

type Roteiro = { haiku: AIMessage[]; sonnet: AIMessage[] };
const pede = (name: string, args: Record<string, unknown> = {}, content: unknown = '') => new AIMessage({ content: content as never, tool_calls: [{ id: `t_${name}`, name, args, type: 'tool_call' }] });

function ferramentasDeMentira() {
  const rodou: string[] = [];
  const tool = (name: string, schema: z.ZodObject<z.ZodRawShape> = z.object({})) => new DynamicStructuredTool({ name, description: name, schema, func: async () => (rodou.push(name), `ok ${name}`) });
  return {
    rodou,
    tools: [
      tool('agendar_consulta', z.object({ data: z.string().optional(), hora: z.string().optional() })),
      tool('consultar_horarios'),
      tool('cadastrar_paciente'),
      tool('gerar_sinal_pix'),
      tool('pausar_ia', z.object({ motivo: z.string().optional() })),
      tool('aplicar_tag', z.object({ tag: z.string().optional() })),
      tool('mover_etapa', z.object({ etapa: z.string().optional() })),
      tool('registrar_qualificacao', z.object({ qualificacao: z.string().optional() })),
    ],
  };
}

/** Roda o laço do CRM com a frente (ou sem). Cada modelo responde na ordem do roteiro; `chamadas` guarda quem foi chamado, com o que, e o `signal`. */
async function rodar(roteiro: Roteiro, opcoes: { comFrente: boolean; haikuDemoraMs?: number } = { comFrente: true }) {
  const { rodou, tools } = ferramentasDeMentira();
  const chamadas: Array<{ modelName: string; mensagens: BaseMessage[]; signal?: AbortSignal; tools: string[] }> = [];
  const passos: PassoDaFrente[] = [];
  const haiku = { id: 'modelo-haiku' };
  const unidade = { id: 'modelo-da-unidade' };
  const filas = { haiku: [...roteiro.haiku], sonnet: [...roteiro.sonnet] };
  const chamar: ChamarModeloDoCrm = async (a) => {
    chamadas.push({ modelName: a.modelName, mensagens: [...a.messages], signal: a.signal, tools: a.tools.map((t) => t.name) });
    if (a.modelName === MODELO_DA_FRENTE) {
      assert.equal(a.model, haiku as unknown, 'a frente recebe o modelo dela, sem embrulho');
      if (opcoes.haikuDemoraMs) await new Promise((ok) => setTimeout(ok, opcoes.haikuDemoraMs));
      const r = filas.haiku.shift();
      if (!r) throw new Error('a frente foi chamada além do roteiro');
      return r;
    }
    assert.equal(a.modelName, UNIDADE);
    // o modelo da unidade vem embrulhado (o raciocínio da frente sai antes dele) quando há frente; sem frente é o próprio
    assert.equal(typeof (a.model as { invoke?: unknown }).invoke === 'function' || a.model === (unidade as unknown), true);
    const r = filas.sonnet.shift();
    if (!r) throw new Error('o modelo da unidade foi chamado além do roteiro');
    return r;
  };
  const frente: FrenteDoCrm | null = opcoes.comFrente ? { subiu: false, modelo: haiku as never, tools: [...tools, { name: NOME_DA_FERRAMENTA_PASSAR } as never] } : null;
  const invocar = criarInvocadorDoCrm({
    frente,
    modeloDaUnidade: unidade as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar,
    registrar: async (p) => void passos.push(p),
    prazoDoModeloMs: 60000,
  });
  const historico: BaseMessage[] = [new SystemMessage('PROMPT'), new HumanMessage('quero marcar a consulta')];
  const laco = await rodarLacoDoModelo({ historico, tools, maxVoltas: 8, invocar });
  return { laco, rodou, chamadas, passos, frente };
}

test('a frente pede AGENDAR → a ferramenta NÃO roda, o modelo da unidade atende, o rastro diz por quê', async () => {
  const r = await rodar({ haiku: [pede('agendar_consulta', { data: '2026-12-14', hora: '10:00' })], sonnet: [new AIMessage('Posso te mostrar os horários?')] });
  assert.deepEqual(r.rodou, [], 'NENHUMA ferramenta da frente rodou (no CRM elas agem de verdade)');
  assert.equal(r.laco.resposta, 'Posso te mostrar os horários?');
  assert.deepEqual(r.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE, UNIDADE]);
  assert.equal(r.frente!.subiu, true);
  assert.equal(r.passos.length, 1);
  assert.match(r.passos[0]!.title, /⬆️ IA da frente passou o turno ao modelo da unidade \(claude-sonnet-5\) — pediu agendar_consulta/);
});

for (const proibida of ['consultar_horarios', 'cadastrar_paciente', 'gerar_sinal_pix', 'pausar_ia', 'agendar_consulta', NOME_DA_FERRAMENTA_PASSAR]) {
  test(`a frente pede ${proibida} → nada roda, o modelo da unidade responde`, async () => {
    const r = await rodar({ haiku: [pede(proibida, { motivo: 'dúvida' })], sonnet: [new AIMessage('Resposta da principal.')] });
    assert.deepEqual(r.rodou, []);
    assert.equal(r.laco.resposta, 'Resposta da principal.');
    assert.equal(r.frente!.subiu, true);
  });
}

test('a frente mistura ferramenta da lista e de agenda na MESMA volta → nenhuma das duas roda (a volta inteira é descartada)', async () => {
  const mista = new AIMessage({
    content: '',
    tool_calls: [
      { id: 'a', name: 'aplicar_tag', args: { tag: 'quente' }, type: 'tool_call' },
      { id: 'b', name: 'agendar_consulta', args: {}, type: 'tool_call' },
    ],
  });
  const r = await rodar({ haiku: [mista], sonnet: [new AIMessage('Na principal.')] });
  assert.deepEqual(r.rodou, []);
  assert.equal(r.laco.resposta, 'Na principal.');
});

test('a frente responde SÓ TEXTO → sai a resposta dela, o modelo da unidade nem é chamado', async () => {
  const r = await rodar({ haiku: [new AIMessage('Oi! Me conta onde é a dor?')], sonnet: [] });
  assert.equal(r.laco.resposta, 'Oi! Me conta onde é a dor?');
  assert.deepEqual(r.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE]);
  assert.equal(r.frente!.subiu, false);
  assert.match(r.passos[0]!.title, /🪶 IA da frente \(claude-haiku-5-5\) respondeu/);
});

test('a frente registra a qualificação e aplica etiqueta sozinha (ferramentas da lista rodam), depois responde — e o modelo da unidade não é chamado', async () => {
  const r = await rodar({
    haiku: [
      new AIMessage({ content: '', tool_calls: [{ id: 'q', name: 'registrar_qualificacao', args: { qualificacao: 'Morno' }, type: 'tool_call' }, { id: 't', name: 'aplicar_tag', args: { tag: 'dor-lombar' }, type: 'tool_call' }] }),
      new AIMessage('Entendi! Há quanto tempo você sente isso?'),
    ],
    sonnet: [],
  });
  assert.deepEqual(r.rodou, ['registrar_qualificacao', 'aplicar_tag']);
  assert.equal(r.laco.resposta, 'Entendi! Há quanto tempo você sente isso?');
  assert.deepEqual(r.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE, MODELO_DA_FRENTE]);
});

test('«subiu, fica»: depois de uma ferramenta da lista a frente pede agenda → sobe; o que ela fez antes ficou, e as voltas seguintes são do modelo da unidade', async () => {
  const r = await rodar({
    haiku: [pede('aplicar_tag', { tag: 'quente' }), pede('consultar_horarios')],
    sonnet: [pede('consultar_horarios'), new AIMessage('Tenho segunda às 10h.')],
  });
  assert.deepEqual(r.rodou, ['aplicar_tag', 'consultar_horarios'], 'a etiqueta (da frente, na volta 1) e a consulta (do modelo da unidade, na volta 3); a da frente na volta 2 foi descartada');
  assert.equal(r.laco.resposta, 'Tenho segunda às 10h.');
  assert.deepEqual(r.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE, MODELO_DA_FRENTE, UNIDADE, UNIDADE]);
});

test('a trava do horário põe uma consulta de agenda no lugar da resposta da frente → a frente não é chamada de novo (o histórico não tem o raciocínio dela); o modelo da unidade segue', async () => {
  // a 1ª volta: a frente responde com um horário; o laço (via trava) troca a resposta por consultar_horarios; a 2ª volta já NÃO vai à frente
  const { rodou, tools } = ferramentasDeMentira();
  const chamadas: string[] = [];
  const passos: PassoDaFrente[] = [];
  const invocar = criarInvocadorDoCrm({
    frente: { subiu: false, modelo: 'h' as never, tools },
    modeloDaUnidade: 'u' as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar: async (a) => (chamadas.push(a.modelName), a.modelName === MODELO_DA_FRENTE ? new AIMessage('Tenho segunda às 10h.') : new AIMessage('Principal.')),
    registrar: async (p) => void passos.push(p),
    prazoDoModeloMs: 30000,
  });
  const historico: BaseMessage[] = [new SystemMessage('P'), new HumanMessage('quero marcar')];
  const daFrente = await invocar(historico);
  assert.equal(daFrente.content, 'Tenho segunda às 10h.');
  // o que `passoDaRespostaPronta` faz: tira a resposta reprovada e põe a consulta no lugar
  historico.push(pede('consultar_horarios'));
  const seguinte = await invocar(historico);
  assert.equal(seguinte.content, 'Principal.');
  assert.deepEqual(chamadas, [MODELO_DA_FRENTE, UNIDADE]);
  assert.match(passos.at(-1)!.title, /⬆️ .* o turno já tem consultar_horarios/);
  void rodou;
});


// ——— «Perdido» não é da frente (o CRM dispara a régua de resgate com 3 modelos pagos) ———

const moverEtapa = (etapa: unknown) => new AIMessage({ content: '', tool_calls: [{ id: 'm', name: 'mover_etapa', args: etapa === undefined ? {} : { etapa }, type: 'tool_call' }] });

test('mover_etapa no CRM: só «Sofia qualifica» fica com a frente', () => {
  assert.deepEqual(decidirDaFrente(moverEtapa('Sofia qualifica'), PODE_SOZINHA_NO_CRM, ARGUMENTOS_PERMITIDOS_NO_CRM), { tipo: 'responde', ferramentas: ['mover_etapa'] });
});

test('mover_etapa no CRM: «Frio» SOBE (tira a conversa do funil sem o modelo da unidade: a agenda deixa de sincronizá-la, sai da retomada/reativação e o gestor a conta como encerrada)', () => {
  const d = decidirDaFrente(moverEtapa('Frio'), PODE_SOZINHA_NO_CRM, ARGUMENTOS_PERMITIDOS_NO_CRM);
  assert.equal(d.tipo, 'sobe');
  assert.match(d.tipo === 'sobe' ? d.motivo : '', /mover_etapa com argumento que a frente não pode usar/);
  assert.equal(ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM.has('Frio'), false);
});

test('mover_etapa no CRM: «Perdido» SOBE, em qualquer grafia/caixa/espaço (o mover_etapa do CRM é um z.enum exato: a frente só fica com o que é exatamente uma etapa segura)', () => {
  for (const etapa of ['Perdido', 'frio', 'FRIO', 'Frio ', 'perdido', 'PERDIDO', ' Perdido', 'Perdido ', 'Pérdido', 'Perdido\n', 'Resgate', 'Agendado', '', 123, null, undefined]) {
    const d = decidirDaFrente(moverEtapa(etapa), PODE_SOZINHA_NO_CRM, ARGUMENTOS_PERMITIDOS_NO_CRM);
    assert.equal(d.tipo, 'sobe', JSON.stringify(etapa));
    assert.match(d.tipo === 'sobe' ? d.motivo : '', /mover_etapa com argumento que a frente não pode usar/);
  }
});

test('a lista de etapas seguras é só «Sofia qualifica», dentro das etapas do mover_etapa do CRM; «Frio» e «Perdido» ficam de fora (etapa nova no CRM sobe até alguém decidir)', () => {
  assert.deepEqual([...ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM], ['Sofia qualifica']);
  assert.deepEqual(ETAPAS_DA_SOFIA.filter((e) => !ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM.has(e)).sort(), ['Frio', 'Perdido']);
});

test('o Kommo não muda: sem as regras de argumento, mover_etapa continua na lista (a Haiku do Kommo nunca marcou perdido porque a própria ferramenta de lá recusa)', () => {
  assert.equal(decidirDaFrente(moverEtapa('Perdido')).tipo, 'responde');
  assert.equal(decidirDaFrente(moverEtapa('Perdido'), PODE_SOZINHA).tipo, 'responde');
});

test('no laço do CRM: a frente pede mover_etapa «Perdido» ou «Frio» → a ferramenta NÃO roda e o modelo da unidade decide; «Sofia qualifica» roda', async () => {
  const perdido = await rodar({ haiku: [moverEtapa('Perdido')], sonnet: [new AIMessage('Sem problema, fico à disposição.')] });
  assert.deepEqual(perdido.rodou, []);
  assert.equal(perdido.laco.resposta, 'Sem problema, fico à disposição.');
  assert.match(perdido.passos[0]!.title, /⬆️ .* pediu mover_etapa com argumento que a frente não pode usar/);
  const frio = await rodar({ haiku: [moverEtapa('Frio')], sonnet: [new AIMessage('Sigo por aqui.')] });
  assert.deepEqual(frio.rodou, [], '«Frio» não roda na frente');
  assert.equal(frio.laco.resposta, 'Sigo por aqui.');
  assert.deepEqual(frio.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE, UNIDADE]);
  const qualifica = await rodar({ haiku: [moverEtapa('Sofia qualifica'), new AIMessage('Combinado!')], sonnet: [] });
  assert.deepEqual(qualifica.rodou, ['mover_etapa']);
  assert.deepEqual(qualifica.chamadas.map((c) => c.modelName), [MODELO_DA_FRENTE, MODELO_DA_FRENTE]);
});

// ——— o prazo do modelo da unidade depois que a frente estourou ———

test('PRAZO: o prazo de hoje é cada tentativa × (1 + novas tentativas); o modelo da unidade que assume depois de a frente estourar 15 s ainda tem esse prazo MENOS os 15 s — mais que uma tentativa inteira', async (t) => {
  assert.equal(PRAZO_TOTAL_DO_MODELO_MS, LLM_TIMEOUT_MS * (1 + Number(process.env.OPENAI_MAX_RETRIES ?? 1)));
  assert.ok(PRAZO_TOTAL_DO_MODELO_MS > LLM_TIMEOUT_MS, 'há ao menos uma nova tentativa no prazo de hoje');
  const prazos: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (prazos.push(ms), original(ms)));
  // o relógio da frente: a chamada dela «demora» 15 s (estourou) e falha
  const relogio = [0, TIMEOUT_DA_FRENTE_MS];
  t.mock.method(performance, 'now', () => relogio.shift() ?? TIMEOUT_DA_FRENTE_MS);
  const { tools } = ferramentasDeMentira();
  const invocar = criarInvocadorDoCrm({
    frente: { subiu: false, modelo: 'h' as never, tools },
    modeloDaUnidade: 'u' as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar: async (a) => {
      if (a.modelName === MODELO_DA_FRENTE) throw new Error('LLM timeout');
      return new AIMessage('Principal.');
    },
    registrar: async () => undefined,
    prazoDoModeloMs: PRAZO_TOTAL_DO_MODELO_MS,
  });
  const r = await invocar([new SystemMessage('P'), new HumanMessage('oi')]);
  assert.equal(r.content, 'Principal.');
  const doModeloDaUnidade = prazos.at(-1)!;
  assert.ok(doModeloDaUnidade >= PRAZO_TOTAL_DO_MODELO_MS - TIMEOUT_DA_FRENTE_MS - 100, `prazo do modelo da unidade ${doModeloDaUnidade}`);
  assert.ok(doModeloDaUnidade > LLM_TIMEOUT_MS, 'sobra mais que uma tentativa inteira: a nova tentativa cabe');
});

test('PISO: com OPENAI_MAX_RETRIES=0 o prazo de hoje é uma tentativa só; depois de a frente gastar 15 s o modelo da unidade ainda tem UMA tentativa INTEIRA (LLM_TIMEOUT_MS), nunca ~15 s', async (t) => {
  const prazos: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (prazos.push(ms), original(ms)));
  const relogio = [0, TIMEOUT_DA_FRENTE_MS];
  t.mock.method(performance, 'now', () => relogio.shift() ?? TIMEOUT_DA_FRENTE_MS);
  const { tools } = ferramentasDeMentira();
  const invocar = criarInvocadorDoCrm({
    frente: { subiu: false, modelo: 'h' as never, tools },
    modeloDaUnidade: 'u' as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar: async (a) => {
      if (a.modelName === MODELO_DA_FRENTE) throw new Error('LLM timeout');
      return new AIMessage('Principal.');
    },
    registrar: async () => undefined,
    prazoDoModeloMs: LLM_TIMEOUT_MS * (1 + 0), // OPENAI_MAX_RETRIES = 0
  });
  const r = await invocar([new SystemMessage('P'), new HumanMessage('oi')]);
  assert.equal(r.content, 'Principal.');
  assert.equal(prazos.at(-1), LLM_TIMEOUT_MS, `o modelo da unidade ficou com ${prazos.at(-1)} ms`);
});

// ——— o rastro não leva texto livre ———

test('rastro e log do CRM: o motivo escrito pelo modelo em chamar_especialista e a mensagem de erro NÃO vão; ficam o nome da ferramenta e a categoria', async () => {
  const r = await rodar({ haiku: [pede(NOME_DA_FERRAMENTA_PASSAR, { motivo: 'Maria Souza, 63 99999-0000, dor nas costas' })], sonnet: [new AIMessage('Ok.')] });
  const visto = JSON.stringify(r.passos);
  assert.equal(/Maria|99999|dor nas costas/.test(visto), false, visto);
  assert.equal(r.passos[0]!.payload.ferramenta, NOME_DA_FERRAMENTA_PASSAR);
  assert.match(r.passos[0]!.title, /pediu a principal$/);
  const erro = semTextoLivre({ kind: 'ERROR', title: '⬆️ IA da frente falhou', payload: { erro: 'Maria 63 99999-0000 rejeitada', respondeu: false }, latencyMs: 1 });
  assert.equal(JSON.stringify(erro).includes('99999'), false);
  assert.equal(erro.payload.categoria, 'falhou');
});

test('a frente falha ou demora demais → o modelo da unidade assume e o rastro registra o erro', async () => {
  const { tools } = ferramentasDeMentira();
  const passos: PassoDaFrente[] = [];
  const invocar = criarInvocadorDoCrm({
    frente: { subiu: false, modelo: 'h' as never, tools },
    modeloDaUnidade: 'u' as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar: async (a) => {
      if (a.modelName === MODELO_DA_FRENTE) throw new Error('LLM timeout 15000ms');
      return new AIMessage('Principal.');
    },
    registrar: async (p) => void passos.push(p),
    prazoDoModeloMs: 30000,
  });
  const r = await invocar([new SystemMessage('P'), new HumanMessage('oi')]);
  assert.equal(r.content, 'Principal.');
  assert.equal(passos[0]!.kind, 'ERROR');
});

test('a frente que não responde dentro do prazo dela é cortada (o modelo da unidade assume) e a chamada leva o sinal de cancelamento desse prazo', async (t) => {
  const { tools } = ferramentasDeMentira();
  const prazos: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (prazos.push(ms), original(ms)));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const passos: PassoDaFrente[] = [];
  const invocar = criarInvocadorDoCrm({
    frente: { subiu: false, modelo: 'h' as never, tools },
    modeloDaUnidade: 'u' as never,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    chamar: async (a) => (a.modelName === MODELO_DA_FRENTE ? new Promise(() => undefined) : new AIMessage('Principal.')), // a frente nunca responde
    registrar: async (p) => void passos.push(p),
    prazoDoModeloMs: 30000,
  });
  const volta = invocar([new SystemMessage('P'), new HumanMessage('oi')]);
  await new Promise((ok) => setImmediate(ok));
  t.mock.timers.tick(TIMEOUT_DA_FRENTE_MS);
  const r = await volta;
  assert.equal(r.content, 'Principal.');
  assert.equal(passos[0]!.kind, 'ERROR');
  assert.equal(prazos[0], TIMEOUT_DA_FRENTE_MS, 'a frente leva o sinal do prazo dela');
});

test('SEM frente (chave desligada): UMA chamada ao modelo da unidade, com os mesmos argumentos de sempre — sem sinal, sem passo, sem a ferramenta da frente', async () => {
  const r = await rodar({ haiku: [], sonnet: [new AIMessage('Oi!')] }, { comFrente: false });
  assert.equal(r.laco.resposta, 'Oi!');
  assert.equal(r.chamadas.length, 1);
  assert.equal(r.chamadas[0]!.modelName, UNIDADE);
  assert.equal(r.chamadas[0]!.signal, undefined, 'sem sinal: a chamada é a de sempre');
  assert.ok(!r.chamadas[0]!.tools.includes(NOME_DA_FERRAMENTA_PASSAR));
  assert.deepEqual(r.passos, []);
  // o prompt vai ao modelo da unidade sem a nota da frente
  assert.equal(JSON.stringify(r.chamadas[0]!.mensagens.map((m) => m.content)).includes('Encaminhamento interno'), false);
});

test('COM frente: o prompt dela leva a nota no FIM e a ferramenta chamar_especialista; o do modelo da unidade continua sem a nota', async () => {
  const r = await rodar({ haiku: [pede('agendar_consulta')], sonnet: [new AIMessage('Ok.')] });
  const [daFrente, daUnidade] = r.chamadas;
  assert.ok(JSON.stringify(daFrente!.mensagens[0]!.content).includes('Encaminhamento interno'));
  assert.ok(daFrente!.tools.includes(NOME_DA_FERRAMENTA_PASSAR));
  assert.equal(JSON.stringify(daUnidade!.mensagens.map((m) => m.content)).includes('Encaminhamento interno'), false);
  assert.ok(!daUnidade!.tools.includes(NOME_DA_FERRAMENTA_PASSAR));
});

test('PRAZO: o modelo da unidade que assume recebe um sinal que vence no prazo dele MENOS o que a frente gastou; sem frente, nenhum sinal', async (t) => {
  const prazos: number[] = [];
  const original = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (prazos.push(ms), original(ms)));
  const r = await rodar({ haiku: [pede('agendar_consulta')], sonnet: [new AIMessage('Ok.')] }, { comFrente: true, haikuDemoraMs: 300 });
  const daUnidade = r.chamadas.find((c) => c.modelName === UNIDADE)!;
  assert.ok(daUnidade.signal, 'com a frente que subiu, o modelo da unidade ganha prazo');
  const [daFrente, restante] = prazos;
  assert.equal(daFrente, TIMEOUT_DA_FRENTE_MS);
  assert.ok(restante! <= 60000 - 290 && restante! >= 60000 - 1500, `o prazo do modelo da unidade desconta a frente (${restante})`);
});

// ——— a «Anthropic» local: o que o servidor recebe ———

type Pedido = { model: string; system?: unknown; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ name: string }>; thinking?: unknown };
const recebidos: Pedido[] = [];
let respostas: Record<string, unknown[][]> = {};
let servidor: Server;

before(async () => {
  servidor = createServer((req, res) => {
    let corpo = '';
    req.on('data', (d) => (corpo += d));
    req.on('end', () => {
      const p = JSON.parse(corpo || '{}') as Pedido;
      recebidos.push(p);
      const content = respostas[p.model]?.shift() ?? [{ type: 'text', text: `SEM ROTEIRO PARA ${p.model}` }];
      if (content.length === 1 && (content[0] as { erroHttp?: number }).erroHttp) {
        res.writeHead((content[0] as { erroHttp: number }).erroHttp, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'erro de mentira' } }));
        return;
      }
      const temFerramenta = content.some((b) => (b as { type?: string }).type === 'tool_use');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: `msg_${recebidos.length}`, type: 'message', role: 'assistant', model: p.model, content, stop_reason: temFerramenta ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 } }));
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((ok) => servidor.close(ok));
  // o registro de gasto (llm_calls) tenta o banco, que aqui não existe: fecha a conexão para o teste terminar
  const { prisma } = await import('../lib/prisma.js');
  await prisma.$disconnect().catch(() => undefined);
});

const pensamento = { type: 'thinking', thinking: 'o paciente quer marcar; preciso da agenda', signature: 'ASSINATURA-DO-HAIKU' };
const usa = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input });

test('com o modelo REAL do LangChain e um servidor local: o raciocínio da frente não chega ao modelo da unidade; o Haiku o recebe de volta; a agenda não roda', async () => {
  recebidos.length = 0;
  respostas = {
    'claude-haiku-5-5': [
      [pensamento, { type: 'text', text: 'Vou registrar.' }, usa('toolu_a', 'aplicar_tag', { tag: 'quente' })],
      [{ ...pensamento, signature: 'ASSINATURA-2' }, usa('toolu_b', 'agendar_consulta', { data: '2026-12-14', hora: '10:00' })],
    ],
    [UNIDADE]: [[{ type: 'text', text: 'Claro! Qual dia fica melhor para você?' }]],
  };
  const { rodou, tools } = ferramentasDeMentira();
  const unit = { llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-falsa-de-teste', anthropicModel: UNIDADE, openaiMaxTokens: 400 } as unknown as Unit;
  const base = createChatModel(unit, { model: UNIDADE, maxTokens: 400 });
  const model = (base as unknown as { bindTools: (t: unknown[]) => unknown }).bindTools(tools) as Parameters<typeof invokeChatModel>[0]['model'];
  const frente = montarFrenteDoCrm('sk-ant-falsa-de-teste', tools);
  const passos: PassoDaFrente[] = [];
  const invocar = criarInvocadorDoCrm({
    frente,
    modeloDaUnidade: model,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    prazoDoModeloMs: 30000,
    registrar: async (p) => void passos.push(p),
    chamar: (a) => invokeChatModel({ model: a.model, messages: a.messages, unitId: 'u-teste', traceId: null, modelName: a.modelName, tools: a.tools as typeof tools, ...(a.signal ? { signal: a.signal } : {}) }),
  });
  const historico: BaseMessage[] = [new SystemMessage('PROMPT DA SOFIA'), new HumanMessage('quero marcar a consulta para segunda')];
  const laco = await rodarLacoDoModelo({ historico, tools, maxVoltas: 8, invocar });

  assert.equal(laco.resposta, 'Claro! Qual dia fica melhor para você?');
  assert.deepEqual(rodou, ['aplicar_tag'], 'a etiqueta (da lista) rodou; a agenda que a frente pediu NÃO');
  assert.deepEqual(recebidos.map((p) => p.model), ['claude-haiku-5-5', 'claude-haiku-5-5', UNIDADE]);
  const [h1, h2, s1] = recebidos;
  assert.equal(JSON.stringify(h1).includes('ASSINATURA-DO-HAIKU'), false, 'a 1ª volta do Haiku ainda não tem raciocínio no histórico');
  assert.ok(JSON.stringify(h2!.messages).includes('ASSINATURA-DO-HAIKU'), 'o Haiku recebe o raciocínio dele de volta no laço de ferramentas');
  // o que o servidor do modelo da unidade viu: nenhum bloco de raciocínio, nenhuma assinatura do Haiku
  const doModeloDaUnidade = JSON.stringify(s1);
  assert.equal(doModeloDaUnidade.includes('ASSINATURA'), false, 'nenhuma assinatura de raciocínio chega ao modelo da unidade');
  assert.equal(/"type":"thinking"/.test(JSON.stringify(s1!.messages)), false, 'nenhum bloco thinking');
  assert.ok(s1!.thinking === undefined || (s1!.thinking as { type?: string }).type === 'disabled', 'o modelo da unidade segue sem raciocínio');
  // a ferramenta chamar_especialista só existe para a frente
  assert.ok(h1!.tools!.some((t) => t.name === NOME_DA_FERRAMENTA_PASSAR));
  assert.ok(!s1!.tools!.some((t) => t.name === NOME_DA_FERRAMENTA_PASSAR));
  // o Haiku foi montado com raciocínio adaptativo
  assert.deepEqual(h1!.thinking, { type: 'adaptive' });
  assert.equal(passos.length, 2);
  assert.match(passos[0]!.title, /🪶 IA da frente \(claude-haiku-5-5\) respondeu — aplicar_tag/);
  assert.match(passos[1]!.title, /⬆️ IA da frente passou o turno .* pediu agendar_consulta/);
});

test('com o modelo REAL e a chave desligada: só o modelo da unidade é chamado, sem raciocínio, sem chamar_especialista, sem sinal', async () => {
  recebidos.length = 0;
  respostas = { [UNIDADE]: [[{ type: 'text', text: 'Oi! Como posso ajudar?' }]] };
  const { tools } = ferramentasDeMentira();
  const unit = { llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-falsa-de-teste', anthropicModel: UNIDADE, openaiMaxTokens: 400 } as unknown as Unit;
  const base = createChatModel(unit, { model: UNIDADE, maxTokens: 400 });
  const model = (base as unknown as { bindTools: (t: unknown[]) => unknown }).bindTools(tools) as Parameters<typeof invokeChatModel>[0]['model'];
  const invocar = criarInvocadorDoCrm({
    frente: null,
    modeloDaUnidade: model,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    prazoDoModeloMs: 30000,
    registrar: async () => assert.fail('sem frente não há passo'),
    chamar: (a) => invokeChatModel({ model: a.model, messages: a.messages, unitId: 'u-teste', traceId: null, modelName: a.modelName, tools: a.tools as typeof tools, ...(a.signal ? { signal: a.signal } : {}) }),
  });
  const laco = await rodarLacoDoModelo({ historico: [new SystemMessage('PROMPT'), new HumanMessage('oi')], tools, maxVoltas: 8, invocar });
  assert.equal(laco.resposta, 'Oi! Como posso ajudar?');
  assert.deepEqual(recebidos.map((p) => p.model), [UNIDADE]);
  assert.ok(!recebidos[0]!.tools!.some((t) => t.name === NOME_DA_FERRAMENTA_PASSAR));
  assert.equal(JSON.stringify(recebidos[0]).includes('Encaminhamento interno'), false);
});

test('com o modelo REAL: a frente falha (500) e o modelo da unidade que assume tem a nova tentativa — o 1º erro 500 dele é refeito dentro do prazo e a resposta sai', async () => {
  recebidos.length = 0;
  respostas = {
    'claude-haiku-5-5': [[{ erroHttp: 500 }]],
    [UNIDADE]: [[{ erroHttp: 500 }], [{ type: 'text', text: 'Posso ajudar! Qual o seu nome?' }]],
  };
  const { tools } = ferramentasDeMentira();
  const unit = { llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-falsa-de-teste', anthropicModel: UNIDADE, openaiMaxTokens: 400 } as unknown as Unit;
  const base = createChatModel(unit, { model: UNIDADE, maxTokens: 400 });
  const model = (base as unknown as { bindTools: (t: unknown[]) => unknown }).bindTools(tools) as Parameters<typeof invokeChatModel>[0]['model'];
  const passos: PassoDaFrente[] = [];
  const invocar = criarInvocadorDoCrm({
    frente: montarFrenteDoCrm('sk-ant-falsa-de-teste', tools),
    modeloDaUnidade: model,
    nomeDoModeloDaUnidade: UNIDADE,
    tools,
    prazoDoModeloMs: PRAZO_TOTAL_DO_MODELO_MS,
    registrar: async (p) => void passos.push(p),
    chamar: (a) => invokeChatModel({ model: a.model, messages: a.messages, unitId: 'u-teste', traceId: null, modelName: a.modelName, tools: a.tools as typeof tools, ...(a.signal ? { signal: a.signal } : {}) }),
  });
  const laco = await rodarLacoDoModelo({ historico: [new SystemMessage('PROMPT'), new HumanMessage('oi')], tools, maxVoltas: 8, invocar });
  assert.equal(laco.resposta, 'Posso ajudar! Qual o seu nome?');
  assert.deepEqual(recebidos.map((p) => p.model), ['claude-haiku-5-5', UNIDADE, UNIDADE], 'a frente falhou uma vez; o modelo da unidade tentou, falhou e REFEZ');
  assert.equal(passos[0]!.kind, 'ERROR');
});
