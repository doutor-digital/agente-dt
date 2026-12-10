/**
 * Chave `modelos-inteligentes` (entrega A): desligada = igual à main, seco = só registra, ligado = ferramenta + linha curta no prompt. Portas falsas: nada toca banco nem rede.
 * Fixtures INVENTADAS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';
import type { ModeloDaUnidade } from '../lib/modelos-catalogo.js';
import { composeSystemPrompt } from './prompt-composer.js';
import {
  LINHA_DO_PROMPT,
  NOME_DA_FERRAMENTA_MODELOS,
  ferramentasDosModelos,
  limparSituacao,
  modelosInteligentesEstado,
  modelosInteligentesOferece,
  modelosInteligentesRegistra,
  registrarTurno,
  turnoDosModelosVazio,
  turnoRegistravel,
  type DecisaoGravada,
  type Portas,
} from './modelos-inteligentes.js';

const SLUG = 'doutor-hernia-teste';
const UNIT = { id: 'u1', slug: SLUG, metaWabaId: null, metaAccessToken: null };

function comChave<T>(valor: string | undefined, fn: () => T): T {
  const antes = process.env.MODELOS_INTELIGENTES_SLUGS;
  if (valor === undefined) delete process.env.MODELOS_INTELIGENTES_SLUGS;
  else process.env.MODELOS_INTELIGENTES_SLUGS = valor;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.MODELOS_INTELIGENTES_SLUGS;
    else process.env.MODELOS_INTELIGENTES_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

async function comChaveAsync<T>(fn: () => Promise<T>): Promise<T> {
  const antes = process.env.MODELOS_INTELIGENTES_SLUGS;
  _esquecerOBancoParaTeste();
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.MODELOS_INTELIGENTES_SLUGS;
    else process.env.MODELOS_INTELIGENTES_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

const CURA: ModeloDaUnidade = {
  id: 'c1',
  name: 'Tem cura',
  triggerKeywords: ['tem cura'],
  response: 'Quem vai poder te dizer isso com segurança é o fisioterapeuta, na avaliação, pela conversa e pelos exames.',
};

interface Espia {
  portas: Portas;
  leituras: string[];
  gravadas: DecisaoGravada[];
}
function portas(over: { modelos?: ModeloDaUnidade[]; canal?: string | null; falhaAoGravar?: boolean } = {}): Espia {
  const leituras: string[] = [];
  const gravadas: DecisaoGravada[] = [];
  const p: Portas = {
    modelosDaUnidade: async () => {
      leituras.push('modelos');
      return over.modelos ?? [CURA];
    },
    canalDaConversa: async () => {
      leituras.push('canal');
      return over.canal === undefined ? 'kommo' : over.canal;
    },
    statusNaMeta: async () => {
      leituras.push('meta');
      return undefined;
    },
    regua: () => undefined,
    gravar: async (d) => {
      if (over.falhaAoGravar) throw new Error('banco fora');
      gravadas.push(d);
    },
    agora: () => Date.parse('2026-12-10T15:00:00Z'),
  };
  return { portas: p, leituras, gravadas };
}

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a chave existe no catálogo, com modo seco, e nasce DESLIGADA em toda unidade', () => {
  const a = AUTOMACOES.find((x) => x.id === 'modelos-inteligentes');
  assert.ok(a);
  assert.equal(a.chave, 'MODELOS_INTELIGENTES_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
  comChave(undefined, () => {
    assert.equal(modelosInteligentesEstado(SLUG), 'desligado');
    assert.equal(modelosInteligentesRegistra(SLUG), false);
    assert.equal(modelosInteligentesOferece(SLUG), false);
  });
  assert.equal(modelosInteligentesEstado(null), 'desligado');
});

test('«só no papel» registra e NÃO oferece; «ligado» registra e oferece', () => {
  comChave(undefined, () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'seco' }]);
    assert.equal(modelosInteligentesRegistra(SLUG), true);
    assert.equal(modelosInteligentesOferece(SLUG), false);
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'ligado' }]);
    assert.equal(modelosInteligentesRegistra(SLUG), true);
    assert.equal(modelosInteligentesOferece(SLUG), true);
  });
});

// ── desligada: igual à main ──────────────────────────────────────────────────────────────────────────────────────────

test('DESLIGADA: nenhuma ferramenta e ZERO leitura (a conta do grafo não toca o banco por causa da chave)', async () => {
  const e = portas();
  await comChaveAsync(async () => {
    assert.deepEqual(await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), e.portas), []);
  });
  assert.deepEqual(e.leituras, []);
  assert.deepEqual(e.gravadas, []);
});

test('SECO: a ferramenta NÃO é oferecida e também não lê o banco para decidir isso', async () => {
  const e = portas();
  await comChaveAsync(async () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'seco' }]);
    assert.deepEqual(await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), e.portas), []);
  });
  assert.deepEqual(e.leituras, []);
});

function unidadeDoPrompt(): Unit {
  return {
    id: 'u1', slug: SLUG, name: 'Clínica de Teste', category: 'saude', personaCompanyName: 'Clínica de Teste', systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR',
    personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5], businessHoursTimezone: 'America/Sao_Paulo',
    spineTimezone: 'America/Sao_Paulo', llmProvider: 'anthropic', anthropicApiKey: 'chave-de-teste', personaTone: 'formal', collectNameEnabled: true,
  } as unknown as Unit;
}
const MODELOS_DO_PROMPT = [
  { id: 'c1', unitId: 'u1', name: 'Tem cura', triggerKeywords: ['tem cura', 'isso cura'], response: CURA.response, createdAt: new Date(), updatedAt: new Date() },
  { id: 'c2', unitId: 'u1', name: 'São médicos', triggerKeywords: [], response: 'Nossa equipe é de fisioterapeutas especializados em coluna.', createdAt: new Date(), updatedAt: new Date() },
] as never;
const BLOCO_ANTIGO =
  `1. Tem cura [gatilhos: tem cura, isso cura]\n   "${CURA.response}"\n\n2. São médicos [sem gatilho fixo]\n   "Nossa equipe é de fisioterapeutas especializados em coluna."`;

test('prompt DESLIGADO ou SECO: a lista de respostas prontas é a de sempre, byte a byte', () => {
  for (const estado of [undefined, 'seco'] as const) {
    comChave(undefined, () => {
      if (estado) _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado }]);
      // o grafo só pede a linha curta quando a ferramenta veio: desligada/seco ela não vem, então o pedido é falso/ausente
      const prompt = composeSystemPrompt({ unit: unidadeDoPrompt(), agentConfigPrompt: 'Manual.', templates: MODELOS_DO_PROMPT, isFirstTurn: false, telefone: null });
      assert.ok(prompt.includes(BLOCO_ANTIGO), `estado ${estado ?? 'desligado'}`);
      assert.ok(!prompt.includes(LINHA_DO_PROMPT));
    });
  }
});

test('prompt com a ferramenta oferecida: a lista vira uma linha curta (e some o texto dos modelos); unidade sem modelo não ganha linha', () => {
  const unit = unidadeDoPrompt();
  const prompt = composeSystemPrompt({ unit, agentConfigPrompt: 'Manual.', templates: MODELOS_DO_PROMPT, isFirstTurn: false, telefone: null, modelosPorFerramenta: true });
  assert.ok(prompt.includes(LINHA_DO_PROMPT));
  assert.ok(!prompt.includes('[gatilhos:'));
  assert.ok(!prompt.includes(CURA.response));
  assert.match(LINHA_DO_PROMPT, /consultar_modelos/);
  const semModelo = composeSystemPrompt({ unit, agentConfigPrompt: 'Manual.', templates: [], isFirstTurn: false, telefone: null, modelosPorFerramenta: true });
  assert.ok(!semModelo.includes(LINHA_DO_PROMPT));
});

test('chave ligada mas a ferramenta NÃO veio (leitura falhou, prévia do console, eval): o prompt mantém a lista e a IA nunca fica sem modelo nem sem ferramenta', async () => {
  const falha = portas();
  falha.portas.modelosDaUnidade = async () => {
    throw new Error('banco fora');
  };
  await comChaveAsync(async () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'ligado' }]);
    const ferramentas = await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), falha.portas);
    const porFerramenta = ferramentas.some((t) => t.name === NOME_DA_FERRAMENTA_MODELOS); // é exatamente a conta que o grafo faz
    assert.equal(porFerramenta, false);
    const prompt = composeSystemPrompt({ unit: unidadeDoPrompt(), agentConfigPrompt: 'Manual.', templates: MODELOS_DO_PROMPT, isFirstTurn: false, telefone: null, modelosPorFerramenta: porFerramenta });
    assert.ok(prompt.includes(BLOCO_ANTIGO));
  });
});

// ── ligado: a ferramenta ─────────────────────────────────────────────────────────────────────────────────────────────

test('LIGADO: a ferramenta é oferecida só se a unidade tem modelo; devolve os da unidade com finalidade e guarda o que a IA consultou', async () => {
  const e = portas();
  await comChaveAsync(async () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'ligado' }]);
    const vazia = portas({ modelos: [] });
    assert.deepEqual(await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), vazia.portas), []);
    const turno = turnoDosModelosVazio();
    const [t] = await ferramentasDosModelos(UNIT, 10, turno, e.portas);
    assert.equal(t!.name, 'consultar_modelos');
    const saida = (await t!.invoke({ situacao: 'responder se tem cura, ligar para 63 99999-1234' })) as string;
    assert.match(saida, /\[unidade:c1\] Tem cura — Responder, sem prometer cura/);
    assert.match(saida, /NÃO decidem sozinhas/);
    assert.equal(turno.consultou, true);
    assert.equal(turno.situacao, 'responder se tem cura, ligar para [número]');
  });
});

test('a ferramenta não oferece modelo da Meta à Sofia nesta entrega, e uma falha vira «escreva normalmente»', async () => {
  const falha = portas();
  falha.portas.modelosDaUnidade = async () => {
    throw new Error('banco fora');
  };
  await comChaveAsync(async () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'modelos-inteligentes', estado: 'ligado' }]);
    // a contagem de oferta falha: não oferece
    assert.deepEqual(await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), falha.portas), []);
    // a consulta em si falha depois de oferecida
    const ok = portas();
    const [t] = await ferramentasDosModelos(UNIT, 10, turnoDosModelosVazio(), ok.portas);
    ok.portas.modelosDaUnidade = falha.portas.modelosDaUnidade;
    assert.match((await t!.invoke({ situacao: 'valor da avaliação' })) as string, /Escreva a mensagem normalmente/);
  });
});

test('limparSituacao apaga número, e-mail e link e limita o tamanho', () => {
  assert.equal(limparSituacao('mandar para a@b.com e https://x.y/z o 123456'), 'mandar para [e-mail] e [link] o [número]');
  assert.equal(limparSituacao('x'.repeat(500)).length, 200);
});

// ── o registro ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('registro: usou o modelo', async () => {
  const e = portas();
  const v = await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't1', fala: 'isso tem cura?', resposta: `Maria, ${CURA.response}`, turno: turnoDosModelosVazio(), estado: 'seco', portas: e.portas });
  assert.equal(v?.decisao, 'usou-modelo');
  assert.equal(e.gravadas.length, 1);
  assert.deepEqual(e.gravadas[0], {
    unitId: 'u1', traceId: 't1', leadId: '10', canal: 'nao-oficial', decisao: 'usou-modelo', modeloId: 'unidade:c1', disponiveis: ['unidade:c1'], candidatos: [], consultou: false,
    situacao: null, semelhanca: 1, estado: 'seco',
  });
});

test('registro: ignorou o modelo (escreveu livre com o gatilho na fala); o canal oficial vem da conversa `meta`', async () => {
  const e = portas({ canal: 'meta' });
  const v = await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't2', fala: 'Isso tem cura?', resposta: 'Só o fisioterapeuta pode dizer, vamos agendar?', turno: turnoDosModelosVazio(), estado: 'ligado', portas: e.portas });
  assert.equal(v?.decisao, 'livre-com-modelo-disponivel');
  assert.deepEqual(e.gravadas[0]!.candidatos, ['unidade:c1']);
  assert.equal(e.gravadas[0]!.canal, 'oficial');
});

test('registro: consultou e nenhum serviu guarda a situação que a IA escreveu; com o gatilho na fala os candidatos ficam gravados, mas a decisão continua dela', async () => {
  const e = portas();
  const turno = { ...turnoDosModelosVazio(), consultou: true, situacao: 'combinar o dia da consulta' };
  const v = await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't3', fala: 'sexta pode?', resposta: 'Pode sim, sexta às 10h?', turno, estado: 'ligado', portas: e.portas });
  assert.equal(v?.decisao, 'nenhum-serve');
  assert.equal(e.gravadas[0]!.situacao, 'combinar o dia da consulta');
  assert.equal(e.gravadas[0]!.consultou, true);
  const e2 = portas();
  const v2 = await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't3b', fala: 'tem cura e quanto custa o tratamento?', resposta: 'Depende da avaliação.', turno, estado: 'ligado', portas: e2.portas });
  assert.equal(v2?.decisao, 'nenhum-serve');
  assert.deepEqual(e2.gravadas[0]!.candidatos, ['unidade:c1']);
});

test('registro: modelo da Meta aprovado sem nenhum modelo da unidade NÃO gera linha (a Sofia não o vê nesta entrega)', async () => {
  const e = portas({ modelos: [] });
  e.portas.regua = () => ({ textos: { parau_alta_conclusao: 'Olá, {{contact.name}}. Parabéns pela conclusão do seu tratamento.' }, prefixo: 'parau_' });
  e.portas.statusNaMeta = async () => new Map([['parau_alta_conclusao', { status: 'APPROVED' }]]);
  const turno = { ...turnoDosModelosVazio(), contexto: { canal: 'oficial' as const, janelaAteMs: Number.MAX_SAFE_INTEGER, agoraMs: 1 } };
  assert.equal(await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't7', fala: 'oi', resposta: 'Olá!', turno, estado: 'seco', portas: e.portas }), null);
  assert.deepEqual(e.gravadas, []);
  assert.ok(!e.leituras.includes('meta'), 'e nenhuma ida à Meta nesta entrega');
});

test('registro: não havia modelo disponível e a IA não consultou = nada gravado (sem linha por turno de clínica sem modelo)', async () => {
  const e = portas({ modelos: [] });
  assert.equal(await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't4', fala: 'oi', resposta: 'Olá!', turno: turnoDosModelosVazio(), estado: 'seco', portas: e.portas }), null);
  assert.deepEqual(e.gravadas, []);
});

test('registro: modelo da unidade no canal oficial com a janela fechada não conta como disponível', async () => {
  const e = portas({ canal: 'meta' });
  // contexto do turno vindo da ferramenta, com a janela vencida
  const turno = { ...turnoDosModelosVazio(), itens: null, contexto: { canal: 'oficial' as const, janelaAteMs: 1, agoraMs: 2 } };
  assert.equal(await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't5', fala: 'tem cura?', resposta: 'Vamos agendar?', turno, estado: 'seco', portas: e.portas }), null);
});

test('registro: o banco fora NUNCA vira falha da resposta', async () => {
  const e = portas({ falhaAoGravar: true });
  assert.equal(await registrarTurno({ unit: UNIT, leadId: 10, traceId: 't6', fala: 'tem cura?', resposta: 'Vamos agendar?', turno: turnoDosModelosVazio(), estado: 'seco', portas: e.portas }), null);
});

// O que a revisão achou: o turno em que o código trocou a resposta (guardrail, confirmação padronizada) era gravado como «a Sofia escreveu livre». A linha é só da decisão dela.
const TURNO_DA_SOFIA = { simulacao: false, trava: false, passouPorSinal: false, candidatoNoTurno: false, respostaFixa: false, midiaFixa: false, textoDoCodigo: false, guardrailEmLaco: false, frasesRepetidas: 0 };

test('registro: turno em que a Sofia escreveu a resposta que saiu é registrável', () => {
  assert.equal(turnoRegistravel(TURNO_DA_SOFIA), true);
});

test('registro: texto do código no lugar do da Sofia NÃO vira linha (guardrail que reescreveu, confirmação padronizada, guardrail em laço)', () => {
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, textoDoCodigo: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, guardrailEmLaco: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, textoDoCodigo: true, guardrailEmLaco: true }), false);
});

test('registro: os portões que já existiam continuam fechando, um a um', () => {
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, simulacao: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, trava: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, passouPorSinal: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, candidatoNoTurno: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, respostaFixa: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, midiaFixa: true }), false);
  assert.equal(turnoRegistravel({ ...TURNO_DA_SOFIA, frasesRepetidas: 1 }), false);
});
