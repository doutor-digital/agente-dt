import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MOTIVO_PARADA_NAO_PACIENTE, OPCAO_NAO_PACIENTE, VALIDADE_DA_MARCA_DIAS, etapaDeReentrada, planoNaoPaciente, telefoneMarcadoNaoPaciente } from './nao-paciente-manual.js';

test('os textos copiados batem com os de nao-paciente.ts (a marca da Sofia e a da equipe são a mesma)', () => {
  // lido do arquivo (importar nao-paciente.ts puxa a validação do .env): a marca da Sofia e a da equipe precisam ser a MESMA
  const fonte = readFileSync(new URL('./nao-paciente.ts', import.meta.url), 'utf8');
  assert.ok(fonte.includes(`MOTIVO_DE_PARADA_DO_FOLLOW_UP = '${MOTIVO_PARADA_NAO_PACIENTE}'`));
  assert.ok(fonte.includes(`OPCAO_MOTIVO_CURRICULO = '${OPCAO_NAO_PACIENTE}'`));
});

test('prompt-composer: nao_paciente_reentrada_status_id é chave de configuração (senão a Sofia lia "mover_etapa(111915771)")', () => {
  const fonte = readFileSync(new URL('../agent/prompt-composer.ts', import.meta.url), 'utf8');
  const inicio = fonte.indexOf('PIPELINE_INTENT_CONFIG_KEYS = new Set([');
  assert.ok(inicio > 0, 'a lista de chaves de configuração do prompt sumiu');
  const bloco = fonte.slice(inicio, fonte.indexOf(']);', inicio));
  assert.ok(bloco.includes(`'nao_paciente_reentrada_status_id'`));
});

test('planoNaoPaciente: só o motivo "Não é paciente (currículo)"; com a etiqueta, só a conversa', () => {
  const naoContatar = 'NO_FOLLOW_UP';
  // o Heitor (Petrópolis, 17/11): PERDIDO "currículo" marcado à mão, sem a etiqueta
  assert.equal(planoNaoPaciente({ motivo: 'Não é paciente (currículo)', tags: ['PETRÓPOLIS'], naoContatar }), 'etiquetar');
  assert.equal(planoNaoPaciente({ motivo: 'não é paciente (curriculo)', tags: [], naoContatar }), 'etiquetar');
  assert.equal(planoNaoPaciente({ motivo: 'Não é paciente (currículo)', tags: ['no_follow_up'], naoContatar }), 'so_conversa');
  assert.equal(planoNaoPaciente({ motivo: 'Não deu continuidade ao atendimento', tags: [], naoContatar }), 'nada');
  assert.equal(planoNaoPaciente({ motivo: null, tags: [], naoContatar }), 'nada');
});

test('etapaDeReentrada: só inteiro positivo, nunca PERDIDO nem GANHO', () => {
  assert.equal(etapaDeReentrada({ nao_paciente_reentrada_status_id: 111915771 }), 111915771);
  assert.equal(etapaDeReentrada({ nao_paciente_reentrada_status_id: 143 }), null);
  assert.equal(etapaDeReentrada({ nao_paciente_reentrada_status_id: 142 }), null);
  assert.equal(etapaDeReentrada({ nao_paciente_reentrada_status_id: '111915771' }), null);
  assert.equal(etapaDeReentrada(null), null);
});

test('telefoneMarcadoNaoPaciente: com a chave desligada não consulta nada e não cala ninguém', async () => {
  const antes = process.env.NAO_PACIENTE_MANUAL_SLUGS;
  delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
  try {
    assert.equal(await telefoneMarcadoNaoPaciente({ id: 'u-nao-existe', slug: 'unidade-sem-chave' }, '+5524988646467'), false);
  } finally {
    if (antes !== undefined) process.env.NAO_PACIENTE_MANUAL_SLUGS = antes;
  }
});

test('telefoneMarcadoNaoPaciente: com `validadeDias` só vale a marca de conversa que esteve ativa dentro do prazo (ex-candidato que volta); sem prazo, para sempre', async () => {
  const { prisma } = await import('./prisma.js');
  const delegado = (prisma as any).conversation;
  const original = delegado.findFirst;
  const filtros: Array<Record<string, unknown>> = [];
  delegado.findFirst = async (a: { where: Record<string, unknown> }) => {
    filtros.push(a.where);
    return null;
  };
  const antes = process.env.NAO_PACIENTE_MANUAL_SLUGS;
  process.env.NAO_PACIENTE_MANUAL_SLUGS = 'unidade-x';
  try {
    const agora = new Date('2026-12-08T12:00:00Z');
    await telefoneMarcadoNaoPaciente({ id: 'u1', slug: 'unidade-x' }, '+55 11 90000-1111');
    assert.equal('lastMessageAt' in filtros[0]!, false, 'sem prazo = o comportamento de antes (cutucada, reabertura)');
    await telefoneMarcadoNaoPaciente({ id: 'u1', slug: 'unidade-x' }, '+55 11 90000-1111', { validadeDias: VALIDADE_DA_MARCA_DIAS, agora });
    const corte = (filtros[1]!.lastMessageAt as { gte: Date }).gte;
    assert.equal(corte.toISOString(), new Date(agora.getTime() - VALIDADE_DA_MARCA_DIAS * 86_400_000).toISOString());
  } finally {
    delegado.findFirst = original;
    if (antes === undefined) delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
    else process.env.NAO_PACIENTE_MANUAL_SLUGS = antes;
  }
});

test('telefoneMarcadoNaoPaciente: a chave dos tipos (fornecedor, equipe) também liga a memória do telefone — mas só nas unidades da lista fechada', async () => {
  const { prisma } = await import('./prisma.js');
  const delegado = (prisma as any).conversation;
  const original = delegado.findFirst;
  const consultas: Array<{ where: { unitId: string; followUpStoppedReason: { startsWith: string }; phone: { endsWith: string } } }> = [];
  delegado.findFirst = async (a: (typeof consultas)[number]) => {
    consultas.push(a);
    return { id: 'c1' };
  };
  const antesManual = process.env.NAO_PACIENTE_MANUAL_SLUGS;
  const antesTipos = process.env.NAO_PACIENTE_TIPOS_SLUGS;
  delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
  try {
    process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-taubate';
    assert.equal(await telefoneMarcadoNaoPaciente({ id: 'u1', slug: 'doutor-hernia-taubate' }, '+55 11 90000-1111'), true);
    assert.equal(consultas.length, 1);
    assert.equal(consultas[0]!.where.followUpStoppedReason.startsWith, 'não é paciente', 'cobre currículo, fornecedor e equipe');
    assert.equal(consultas[0]!.where.phone.endsWith, '00001111', 'os últimos 8 dígitos');
    assert.equal(await telefoneMarcadoNaoPaciente({ id: 'u2', slug: 'doutor-hernia-araguaina' }, '+55 11 90000-1111'), false, 'a chave só liga na unidade dela');
    process.env.NAO_PACIENTE_TIPOS_SLUGS = '*';
    assert.equal(await telefoneMarcadoNaoPaciente({ id: 'u3', slug: 'doutor-hernia-caxias' }, '+55 11 90000-1111'), false, 'Caxias nunca');
    assert.equal(consultas.length, 1, 'e nem consultou o banco');
  } finally {
    delegado.findFirst = original;
    if (antesManual !== undefined) process.env.NAO_PACIENTE_MANUAL_SLUGS = antesManual;
    if (antesTipos === undefined) delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    else process.env.NAO_PACIENTE_TIPOS_SLUGS = antesTipos;
  }
});

test('chave dos tipos DESLIGADA: só a marca de currículo (texto exato, como era) cala; com a chave LIGADA, qualquer «não é paciente (…)»', async () => {
  const { prisma } = await import('./prisma.js');
  const delegado = (prisma as any).conversation;
  const original = delegado.findFirst;
  const filtros: Array<Record<string, unknown>> = [];
  delegado.findFirst = async (a: { where: Record<string, unknown> }) => {
    filtros.push(a.where);
    return null;
  };
  const antesManual = process.env.NAO_PACIENTE_MANUAL_SLUGS;
  const antesTipos = process.env.NAO_PACIENTE_TIPOS_SLUGS;
  try {
    process.env.NAO_PACIENTE_MANUAL_SLUGS = 'doutor-hernia-taubate';
    delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    await telefoneMarcadoNaoPaciente({ id: 'u1', slug: 'doutor-hernia-taubate' }, '+55 11 90000-1111');
    assert.equal(filtros[0]!.followUpStoppedReason, MOTIVO_PARADA_NAO_PACIENTE, 'sem a chave: a marca exata de currículo, como antes');
    process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-taubate';
    await telefoneMarcadoNaoPaciente({ id: 'u1', slug: 'doutor-hernia-taubate' }, '+55 11 90000-1111');
    assert.deepEqual(filtros[1]!.followUpStoppedReason, { startsWith: 'não é paciente' }, 'com a chave: currículo, fornecedor e equipe');
  } finally {
    delegado.findFirst = original;
    if (antesManual === undefined) delete process.env.NAO_PACIENTE_MANUAL_SLUGS;
    else process.env.NAO_PACIENTE_MANUAL_SLUGS = antesManual;
    if (antesTipos === undefined) delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    else process.env.NAO_PACIENTE_TIPOS_SLUGS = antesTipos;
  }
});
