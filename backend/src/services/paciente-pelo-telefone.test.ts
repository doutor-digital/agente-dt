/**
 * Chave `consulta-pelo-telefone`. O caso Sérgio (Petrópolis, lead 5979131, 16/11/2026): WhatsApp da Natalia, cartão «Lead 25», consulta de 17/11 11:30 no
 * nome do Sérgio. O índice de telefones já tinha o cadastro; a Sofia não perguntou e disse «olhei aqui e não encontrei nenhuma consulta marcada».
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { estadoConsultaPeloTelefone, pacienteNaFranquiaPeloTelefone } from './paciente-na-franquia.js';
import { renderPacienteNaFranquia } from '../agent/prompt-composer.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';
import { SPINE_STATUS, type SpineSchedule } from './spine.service.js';

const unit = (n: number): Unit => ({ id: `u${n}`, slug: 'doutor-hernia-araguaina', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number, categoryName = 'AVALIACAO'): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'SERGIO SOARES RODRIGUES', categoryName, physicalTherapist: null, dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z'); // 18:28 em Brasília
const indiceCom = (origem: 'paciente' | 'lead', id: number | null) => async () => ({ entradas: [{ chave: '92232561', origem, id, criado: null }], fresco: false, idadeHoras: null });
const indiceVazio = async () => ({ entradas: [], fresco: false, idadeHoras: null });

test('o caso Sérgio: telefone com cadastro de paciente no índice → acha a consulta de amanhã, marcada «pelo telefone»', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(1), 5979131, '+5521992232561', {
    indice: indiceCom('paciente', 378192),
    ficha: async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }),
    agora: AGORA,
  });
  assert.equal(p?.idClient, 378192);
  assert.equal(p?.peloTelefone, true);
  assert.equal(p?.proximo?.quando, '2026-11-17T11:30');
});

test('o bloco do prompt conta o que viu e PERGUNTA de quem é; nunca afirma «você é paciente» nem deixa dizer «não encontrei consulta»', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(2), 1, '+5521992232561', {
    indice: indiceCom('paciente', 378192),
    ficha: async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /<consulta_do_paciente>/);
  assert.match(bloco, /pelo TELEFONE/);
  assert.match(bloco, /17\/11\/2026 às 11:30/);
  assert.match(bloco, /NUNCA diga que "não encontrou consulta"/);
  assert.match(bloco, /em nome de quem está/);
  assert.match(bloco, /NÃO é dele \(é de um familiar/);
  assert.match(bloco, /NÃO diga dia, hora nem o nome do fisioterapeuta antes de a pessoa confirmar/, 'duas pessoas podem dividir os 8 últimos dígitos: nada de dados do outro cadastro antes da confirmação');
  assert.doesNotMatch(bloco, /Ele já passou pela consulta/, 'o texto de quem é CERTAMENTE o paciente não vale aqui');
  assert.doesNotMatch(bloco, /ÚNICOS válidos/);
  assert.doesNotMatch(bloco, /avalia[çc][ãa]o/i, 'a palavra «avaliação» não chega ao modelo (decisão do João, 21/10)');
});

test('já atendido pelo telefone: avisa para perguntar se é sobre ele antes de oferecer consulta (mãe e filha no mesmo WhatsApp)', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(3), 2, '5521992232561', {
    indice: indiceCom('paciente', 9),
    ficha: async () => ({ schedules: [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], treatments: [] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /já atendido/);
  assert.match(bloco, /pergunte antes se é sobre ele mesmo/);
});

test('só tratamento (sem consulta marcada): a regra é perguntar e passar à equipe, sem prometer «acima há uma consulta» nem mandar perguntar de consulta', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(11), 4, '5521992232561', {
    indice: indiceCom('paciente', 9),
    ficha: async () => ({ schedules: [], treatments: [{ idTreatment: 1, idStatus: 45, statusName: null, typeName: null }] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /com tratamento na clínica/);
  assert.match(bloco, /resumir_lead_para_sdr e pausar_ia/);
  assert.doesNotMatch(bloco, /a consulta que vejo neste número/, 'não há consulta marcada para perguntar');
  assert.doesNotMatch(bloco, /acima há uma/);
});

test('sem achado: telefone fora do índice, só lead, sem 8 dígitos, franquia sem ficha, unidade sem franquia — tudo vira null e a Sofia fica como hoje', async () => {
  const ficha = async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] });
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(4), 1, '5521992232561', { indice: indiceVazio, ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(5), 1, '5521992232561', { indice: indiceCom('lead', 7), ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(6), 1, '1234', { indice: indiceCom('paciente', 7), ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(7), 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha: async () => null, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(8), 1, '5521992232561', { indice: async () => { throw new Error('banco'); }, ficha, agora: AGORA }), null);
  const semFranquia = { ...unit(9), spineToken: null } as unknown as Unit;
  assert.equal(await pacienteNaFranquiaPeloTelefone(semFranquia, 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha, agora: AGORA }), null);
});

test('cadastro de paciente sem consulta, sem tratamento e sem atendimento: nada a dizer (null no bloco)', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(10), 3, '5521992232561', { indice: indiceCom('paciente', 9), ficha: async () => ({ schedules: [], treatments: [] }), agora: AGORA });
  assert.equal(renderPacienteNaFranquia(p), '');
});

test('a chave nasce desligada; Caxias e Petrópolis valem desligado mesmo com `*` ou linha gravada; o catálogo segue sem problema', () => {
  _esquecerOBancoParaTeste();
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-araguaina', {} as NodeJS.ProcessEnv), 'desligado');
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-araguaina', { CONSULTA_PELO_TELEFONE_SLUGS: '*' } as NodeJS.ProcessEnv), 'ligado');
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    _semearParaTeste([{ slug, automacao: 'consulta-pelo-telefone', estado: 'ligado' }]);
    assert.equal(estadoConsultaPeloTelefone(slug, { CONSULTA_PELO_TELEFONE_SLUGS: '*' } as NodeJS.ProcessEnv), 'desligado', slug);
  }
  _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'consulta-pelo-telefone', estado: 'seco' }]);
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), 'seco');
  _esquecerOBancoParaTeste();
  const a = AUTOMACOES.find((x) => x.id === 'consulta-pelo-telefone');
  assert.ok(a);
  assert.equal(a.temSeco, true);
  assert.deepEqual(verificarCatalogo(), []);
});
