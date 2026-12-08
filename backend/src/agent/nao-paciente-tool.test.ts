/**
 * Candidato a vaga: a regra está no prompt de TODA unidade e a ferramenta está montada e faz o serviço (04/11/2026).
 * A decisão "é candidato ou paciente que fala do trabalho dele" é do modelo, e a prova dela só sai da rodada de eval
 * (banco: curriculo-sai-do-funil e paciente-que-trabalha-em-laboratorio-nao-e-candidato). Aqui se prende o que o código garante.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import type { KommoClient } from '../services/kommo.service.js';
import type { TraceRecorder } from './trace-recorder.js';
import { buildTools } from './tools.js';
import { composeFlattenedPrompt, composeSystemPrompt, composeSystemPromptParts, renderNaoPaciente } from './prompt-composer.js';
import { _limparPausasProprias, pausouSozinhaDesde } from '../lib/pausa-propria.js';

logger.warn = (() => undefined) as never;
logger.error = (() => undefined) as never;

Object.defineProperty(prisma, 'spineLeadLink', { value: { findUnique: async () => null }, configurable: true });
Object.defineProperty(prisma, 'conversation', {
  value: { updateMany: async () => ({ count: 1 }), findFirst: async () => null },
  configurable: true,
});

let escritas: string[] = [];
let movido: { statusId: number; pipelineId: number; campos?: unknown } | null = null;
beforeEach(() => {
  escritas = [];
  movido = null;
  _limparPausasProprias();
});

const kommo = {
  getLead: async (id: number) => ({ id, name: 'Joana', status_id: 1, pipeline_id: 100, _embedded: { tags: [] }, custom_fields_values: [] }),
  listPipelines: async () => [{ id: 100, name: 'COMERCIAL', is_main: true, statuses: [{ id: 143, name: 'PERDIDO' }] }],
  listLeadCustomFieldsTyped: async () => [
    { id: 7, name: '⊘ Motivo do não agendamento', type: 'select', code: null, enums: [{ id: 55, value: 'Não é paciente (currículo)' }] },
  ],
  listLeadTags: async () => [{ id: 1, name: 'NO_FOLLOW_UP' }],
  addTag: async () => {
    escritas.push('tag');
  },
  tagsDoLead: async () => ['CURRÍCULO', 'NO_FOLLOW_UP'],
  setLeadFieldFlag: async () => {
    escritas.push('pausa');
  },
  moverCartao: async (_id: number, p: { statusId: number; pipelineId: number; campos?: unknown }) => {
    escritas.push('mover');
    movido = p;
  },
  addLeadNote: async () => ({ id: 1 }),
  createTask: async () => ({ id: 1 }),
} as unknown as KommoClient;
const recorder = { step: async () => undefined } as unknown as TraceRecorder;

const unit = { id: 'u1', slug: 'doutor-hernia-teste', kommoSubdomain: 'teste', spineEnabled: false } as unknown as Unit;

test('a ferramenta existe, aceita só tipo "curriculo" e faz tudo; a resposta deste turno não é jogada fora (UMA frase)', async () => {
  const tools = buildTools({ recorder, kommo, pausedFieldId: 5, unit });
  const t = tools.find((x) => x.name === 'marcar_nao_paciente');
  assert.ok(t, 'marcar_nao_paciente não foi montada');
  const out = String(await (t as unknown as { invoke: (a: unknown) => Promise<unknown> }).invoke({ leadId: 42, tipo: 'curriculo' }));
  assert.match(out, /^OK/);
  assert.match(out, /UMA frase só/);
  assert.deepEqual(escritas, ['tag', 'pausa', 'mover']);
  assert.deepEqual(movido, { statusId: 143, pipelineId: 100, campos: [{ field_id: 7, values: [{ enum_id: 55 }] }] });
  assert.ok(pausouSozinhaDesde(unit, 42, Date.now() - 1000));
  await assert.rejects(() => (t as unknown as { invoke: (a: unknown) => Promise<unknown> }).invoke({ leadId: 42, tipo: 'fornecedor' }), 'só currículo entra nesta regra');
});

test('a regra está no prompt de TODA unidade: modo normal, modo cacheado e prompt inteiro da unidade', () => {
  const normal = unit;
  const unico = { ...unit, singlePromptMode: true, systemPrompt: 'Prompt inteiro escrito à mão.' } as unknown as Unit;
  for (const u of [normal, unico]) {
    assert.match(composeSystemPrompt({ unit: u }), /<nao_paciente>/);
    assert.match(composeSystemPromptParts({ unit: u }).cacheable, /<nao_paciente>/);
  }
  assert.match(composeFlattenedPrompt({ unit: normal }), /<nao_paciente>/);
});

test('o texto da regra: chama a ferramenta, UMA frase, exceção da pergunta final, e NÃO dispara para paciente que cita o trabalho', () => {
  const r = renderNaoPaciente();
  assert.match(r, /marcar_nao_paciente\(\{ tipo: "curriculo" \}\)/);
  assert.match(r, /UMA frase só/);
  assert.match(r, /exceção à regra da pergunta final/);
  assert.match(r, /recrutamento é tratado direto pela equipe da clínica/);
  assert.match(r, /trabalho em laboratório/);
  assert.match(r, /RECUSADO/);
  assert.match(r, /Exame, laudo, ressonância/, 'laudo e exame não são currículo');
  // fornecedor e propaganda ficam como estão
  assert.match(r, /Fornecedor, agência, propaganda e funcionário/);
});

test('juiz da pergunta final: candidato marcado neste turno não é reescrito em venda; RECUSADO e turno de paciente seguem a regra de sempre', async () => {
  const { HumanMessage, AIMessage, ToolMessage } = await import('@langchain/core/messages');
  const { marcouCandidatoNoTurno } = await import('./repeticao.js');
  const chamada = new AIMessage({ content: '', tool_calls: [{ id: 'c1', name: 'marcar_nao_paciente', args: { tipo: 'curriculo' } }] });
  const ok = new ToolMessage({ content: 'OK — candidato marcado: etiqueta, motivo e PERDIDO aplicados.', tool_call_id: 'c1', name: 'marcar_nao_paciente' });
  const recusado = new ToolMessage({ content: 'RECUSADO: este cartão está com «consulta futura no cartão».', tool_call_id: 'c1', name: 'marcar_nao_paciente' });
  const parcial = new ToolMessage({ content: 'PARCIAL — a equipe vai terminar a marcação à mão.', tool_call_id: 'c1', name: 'marcar_nao_paciente' });
  const velha = [new HumanMessage('mando o currículo'), chamada, ok, new AIMessage('Obrigada!'), new HumanMessage('e quanto custa a consulta?')];

  assert.equal(marcouCandidatoNoTurno([new HumanMessage('oi'), chamada, ok]), true);
  assert.equal(marcouCandidatoNoTurno([new HumanMessage('oi'), chamada, parcial]), true);
  const erro = new ToolMessage({ content: 'ERRO — não consegui conferir o cartão agora e NADA foi marcado.', tool_call_id: 'c1', name: 'marcar_nao_paciente' });
  assert.equal(marcouCandidatoNoTurno([new HumanMessage('oi'), chamada, erro]), false, 'ERRO: nada foi marcado, a pergunta final de sempre vale');
  assert.equal(marcouCandidatoNoTurno([new HumanMessage('oi'), chamada, recusado]), false);
  assert.equal(marcouCandidatoNoTurno(velha), false, 'a marcação de um turno anterior não vale para o turno de agora');
});

test('a ferramenta está no DEFAULT_TOOLS do console (liga/desliga por unidade) com a MESMA descrição de tools.ts', async () => {
  const { DEFAULTS } = await import('./config.js');
  const { DEFAULT_TOOL_DESCRIPTIONS } = await import('./tools.js');
  const t = DEFAULTS.tools.find((x) => x.name === 'marcar_nao_paciente');
  assert.ok(t, 'faltou no DEFAULT_TOOLS');
  assert.equal(t.enabled, true);
  assert.equal(t.description, DEFAULT_TOOL_DESCRIPTIONS.marcar_nao_paciente, 'cópia diferente sobrescreveria a de tools.ts e levaria as travas de "quando NÃO usar"');
  assert.match(t.description, /trabalho em laboratório/);
});

// ── fornecedor e equipe (08/12/2026): só onde a chave `nao-paciente-tipos` está ligada ──────────────────────────────────────────────────────────
const PILOTA = { ...unit, slug: 'doutor-hernia-taubate' } as unknown as Unit;
const CAXIAS = { ...unit, slug: 'doutor-hernia-caxias' } as unknown as Unit;
const invocar = (t: unknown, a: unknown) => (t as { invoke: (a: unknown) => Promise<unknown> }).invoke(a);

async function comChave<T>(valor: string | undefined, fn: () => Promise<T> | T): Promise<T> {
  const antes = process.env.NAO_PACIENTE_TIPOS_SLUGS;
  if (valor === undefined) delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
  else process.env.NAO_PACIENTE_TIPOS_SLUGS = valor;
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    else process.env.NAO_PACIENTE_TIPOS_SLUGS = antes;
  }
}

test('SEM a chave: o esquema e a descrição ficam como eram (só «curriculo»); fornecedor/equipe nem passam pelo esquema', async () => {
  await comChave(undefined, async () => {
    const t = buildTools({ recorder, kommo, pausedFieldId: 5, unit: PILOTA }).find((x) => x.name === 'marcar_nao_paciente')!;
    const { DEFAULT_TOOL_DESCRIPTIONS } = await import('./tools.js');
    assert.equal(t.description, DEFAULT_TOOL_DESCRIPTIONS.marcar_nao_paciente, 'a descrição de antes, byte a byte');
    await assert.rejects(() => invocar(t, { leadId: 42, tipo: 'fornecedor' }));
    await assert.rejects(() => invocar(t, { leadId: 42, tipo: 'equipe' }));
  });
});

test('COM a chave numa pilota: fornecedor marca com etiqueta FORNECEDOR e a ferramenta manda a frase fixa; equipe marca e manda NÃO responder', async () => {
  await comChave('doutor-hernia-taubate', async () => {
    const paradas: string[] = [];
    const etiquetasPostas: string[][] = [];
    const conv = (prisma as unknown as { conversation: { updateMany: (a: { data: { followUpStoppedReason: string } }) => Promise<{ count: number }> } }).conversation;
    const antes = conv.updateMany;
    conv.updateMany = async (a) => {
      paradas.push(a.data.followUpStoppedReason);
      return { count: 1 };
    };
    const k = { ...kommo, addTag: async (a: { tags: string[] }) => void etiquetasPostas.push(a.tags), tagsDoLead: async () => ['FORNECEDOR', 'EQUIPE', 'NO_FOLLOW_UP'] } as unknown as KommoClient;
    try {
      const t = buildTools({ recorder, kommo: k, pausedFieldId: 5, unit: PILOTA }).find((x) => x.name === 'marcar_nao_paciente')!;
      assert.match(t.description, /fornecedor/);
      assert.match(t.description, /trabalho em pé o dia todo e minha coluna dói/, 'o exemplo de PACIENTE está na descrição');
      movido = null;
      const f = String(await invocar(t, { leadId: 42, tipo: 'fornecedor' }));
      // a conta de mentira só tem a opção de motivo do currículo: o motivo NÃO é gravado em lugar nenhum (PARCIAL) — nunca o de currículo no lugar
      assert.match(f, /^(OK|PARCIAL) \[tipo:fornecedor\]/);
      assert.equal((movido as { campos?: unknown } | null)?.campos, undefined, 'não grava o motivo «currículo» no cartão de fornecedor');
      assert.ok(f.includes('Obrigada pelo contato! Vou passar para a gestão da clínica.'));
      assert.deepEqual(etiquetasPostas[0], ['FORNECEDOR', 'NO_FOLLOW_UP']);
      assert.deepEqual(paradas, ['não é paciente (fornecedor)']);
      const e = String(await invocar(t, { leadId: 43, tipo: 'equipe' }));
      assert.match(e, /^(OK|PARCIAL) \[tipo:equipe\]/);
      assert.match(e, /NÃO escreva/);
      assert.deepEqual(etiquetasPostas[1], ['EQUIPE', 'NO_FOLLOW_UP']);
      assert.deepEqual(paradas, ['não é paciente (fornecedor)', 'não é paciente (equipe)']);
    } finally {
      conv.updateMany = antes;
    }
  });
});

test('COM a chave, mas em Caxias (ou unidade fora da lista): a ferramenta só conhece «curriculo», nem com «*»', async () => {
  await comChave('*', async () => {
    const t = buildTools({ recorder, kommo, pausedFieldId: 5, unit: CAXIAS }).find((x) => x.name === 'marcar_nao_paciente')!;
    await assert.rejects(() => invocar(t, { leadId: 42, tipo: 'fornecedor' }));
    const ok = String(await invocar(t, { leadId: 42, tipo: 'curriculo' }));
    assert.match(ok, /^OK/);
    assert.ok(!renderNaoPaciente(CAXIAS).includes('FORNECEDOR, VENDEDOR'), 'o prompt de Caxias não ganha nada');
  });
});

test('o RECUSADO vale para os tipos novos: cartão com consulta futura não vira fornecedor nem equipe', async () => {
  await comChave('doutor-hernia-taubate', async () => {
    const futuro = { ...kommo, getLead: async (id: number) => ({ id, name: 'Joana', status_id: 1, pipeline_id: 100, _embedded: { tags: [{ name: 'Quente' }] }, custom_fields_values: [] }) } as unknown as KommoClient;
    escritas = [];
    const t = buildTools({ recorder, kommo: futuro, pausedFieldId: 5, unit: PILOTA }).find((x) => x.name === 'marcar_nao_paciente')!;
    for (const tipo of ['fornecedor', 'equipe']) {
      const r = String(await invocar(t, { leadId: 42, tipo }));
      assert.match(r, /^RECUSADO/, tipo);
    }
    assert.deepEqual(escritas, [], 'nada foi escrito');
  });
});

test('o prompt: sem a chave é byte a byte o de antes; com a chave ganha fornecedor/equipe E os exemplos que separam paciente de não-paciente', async () => {
  const antes = renderNaoPaciente();
  assert.equal(renderNaoPaciente(PILOTA), antes, 'sem a chave (env vazio) a pilota não muda um byte');
  await comChave('doutor-hernia-taubate', () => {
    const com = renderNaoPaciente(PILOTA);
    assert.notEqual(com, antes);
    assert.match(com, /marcar_nao_paciente\(\{ tipo: "fornecedor" \}\)/);
    assert.match(com, /marcar_nao_paciente\(\{ tipo: "equipe" \}\)/);
    assert.ok(com.includes('Obrigada pelo contato! Vou passar para a gestão da clínica.'), 'a frase exata que o João aprovou');
    // os exemplos: representante/vendedor = fornecedor; trabalho citado dentro de um pedido de atendimento = PACIENTE
    assert.match(com, /sou representante da empresa X/);
    assert.match(com, /O QUE É PACIENTE \(nunca chame a ferramenta\)/);
    assert.match(com, /trabalho em pé o dia todo e minha coluna dói/);
    assert.match(com, /sou vendedor e vivo dirigindo, tenho hérnia de disco/);
    // o candidato a vaga continua no começo, com a regra de sempre
    assert.match(com, /CANDIDATO A VAGA/);
    assert.match(com, /marcar_nao_paciente\(\{ tipo: "curriculo" \}\)/);
    assert.ok(!/Fornecedor, agência, propaganda e funcionário da clínica NÃO são tratados por esta regra/.test(com));
    // nos 3 modos de prompt a regra chega
    for (const u of [PILOTA, { ...PILOTA, singlePromptMode: true, systemPrompt: 'Prompt à mão.' } as unknown as Unit]) {
      assert.match(composeSystemPrompt({ unit: u }), /FORNECEDOR, VENDEDOR/);
      assert.match(composeSystemPromptParts({ unit: u }).cacheable, /FORNECEDOR, VENDEDOR/);
    }
    assert.match(composeFlattenedPrompt({ unit: PILOTA }), /FORNECEDOR, VENDEDOR/);
  });
});

test('o tipo marcado NO TURNO: fornecedor, equipe e candidato; RECUSADO, ERRO e turno velho não contam', async () => {
  const { HumanMessage, AIMessage, ToolMessage } = await import('@langchain/core/messages');
  const { naoPacienteMarcadoNoTurno } = await import('./repeticao.js');
  const tool = (content: string) => new ToolMessage({ content, tool_call_id: 'c1', name: 'marcar_nao_paciente' });
  const turno = (content: string) => [new HumanMessage('oi'), new AIMessage({ content: '', tool_calls: [{ id: 'c1', name: 'marcar_nao_paciente', args: {} }] }), tool(content)];
  assert.equal(naoPacienteMarcadoNoTurno(turno('OK [tipo:fornecedor] — conversa marcada')), 'fornecedor');
  assert.equal(naoPacienteMarcadoNoTurno(turno('PARCIAL [tipo:equipe] — a equipe termina à mão')), 'equipe');
  assert.equal(naoPacienteMarcadoNoTurno(turno('OK [tipo:curriculo] — candidato')), 'curriculo');
  assert.equal(naoPacienteMarcadoNoTurno(turno('OK — candidato marcado')), 'curriculo', 'o texto antigo, sem tipo, é currículo');
  assert.equal(naoPacienteMarcadoNoTurno(turno('RECUSADO: tem consulta')), null);
  assert.equal(naoPacienteMarcadoNoTurno(turno('ERRO — nada foi marcado')), null);
  assert.equal(naoPacienteMarcadoNoTurno([...turno('OK [tipo:equipe] — x'), new AIMessage('ok'), new HumanMessage('e a consulta?')]), null, 'turno anterior');
});
