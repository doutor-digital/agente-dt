/**
 * A trava única «quem já é paciente não recebe mensagem de lead» (chave `ja-e-paciente`).
 * Prova: a lista (cartão e franquia), a chave (nasce desligada, Caxias/Petrópolis fora, seco só anota), e os três robôs nossos
 * que falam por iniciativa própria — a cutucada (cartão e franquia), a escada do follow-up e a reabertura pós-handoff.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMACOES, verificarCatalogo } from './automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import { decisaoDaTrava, estadoDoJaEPaciente, pacienteNaFranquia, pacienteNoCartao } from './ja-e-paciente.js';
import { sinalDaFicha } from './paciente-em-tratamento.js';

const campo = (field_name: string, value: unknown) => ({ field_id: 1, field_name, values: [{ value }] });
const cartao = (...campos: Array<ReturnType<typeof campo>>) => ({ custom_fields_values: campos as never });

test('chave: nasce DESLIGADA; Caxias e Petrópolis valem desligado mesmo com `*` ou linha gravada; seco vem da tela', () => {
  _esquecerOBancoParaTeste();
  assert.equal(estadoDoJaEPaciente('doutor-hernia-araguaina', {} as NodeJS.ProcessEnv), 'desligado');
  assert.equal(estadoDoJaEPaciente('doutor-hernia-araguaina', { JA_E_PACIENTE_SLUGS: '*' } as NodeJS.ProcessEnv), 'ligado');
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    assert.equal(estadoDoJaEPaciente(slug, { JA_E_PACIENTE_SLUGS: '*' } as NodeJS.ProcessEnv), 'desligado', slug);
    _semearParaTeste([{ slug, automacao: 'ja-e-paciente', estado: 'ligado' }]);
    assert.equal(estadoDoJaEPaciente(slug, {} as NodeJS.ProcessEnv), 'desligado', `${slug} com linha gravada`);
  }
  _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'ja-e-paciente', estado: 'seco' }]);
  assert.equal(estadoDoJaEPaciente('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), 'seco');
  _esquecerOBancoParaTeste();
});

test('catálogo: a chave existe, tem seco, exige seco antes, recusa Caxias/Petrópolis e o catálogo segue sem problema', () => {
  const a = AUTOMACOES.find((x) => x.id === 'ja-e-paciente');
  assert.ok(a);
  assert.equal(a.chave, 'JA_E_PACIENTE_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});

test('cartão: Atendido, Compareceu marcado e tratamento fechado são paciente; falta, consulta futura e cartão vazio NÃO são', () => {
  assert.equal(pacienteNoCartao(cartao(campo('✓ Situação da consulta', 'Atendido')))?.codigo, 'atendido');
  assert.equal(pacienteNoCartao(cartao(campo('✓ Compareceu', true)))?.codigo, 'atendido');
  assert.equal(pacienteNoCartao(cartao(campo('✓ Compareceu', 'Sim')))?.codigo, 'atendido');
  assert.equal(pacienteNoCartao(cartao(campo('⚕ Tratamento fechado', 'Sim')))?.codigo, 'tratamento-fechado');
  assert.equal(pacienteNoCartao(cartao(campo('✓ Fechou tratamento', true)))?.codigo, 'tratamento-fechado');
  // a falta é alvo legítimo da régua de falta; consulta futura sozinha é quem acabou de marcar (escada do Pix)
  assert.equal(pacienteNoCartao(cartao(campo('✓ Situação da consulta', 'Não compareceu'))), null);
  assert.equal(pacienteNoCartao(cartao(campo('✓ Situação da consulta', 'Agendado'), campo('◷ Data da Consulta', 1_800_000_000))), null);
  assert.equal(pacienteNoCartao(cartao(campo('✓ Compareceu', false), campo('⚕ Tratamento fechado', ''))), null);
  assert.equal(pacienteNoCartao({ custom_fields_values: null }), null);
  assert.equal(pacienteNoCartao({}), null);
});

test('cartão: consulta atendida há MAIS de 60 dias não conta (volta com dor nova = lead); sem data, na dúvida conta; tratamento fechado vale 180 dias', () => {
  const agora = Math.floor(Date.parse('2026-12-03T16:00:00Z') / 1000);
  const dia = 86_400;
  const antiga = cartao(campo('✓ Situação da consulta', 'Atendido'), campo('◷ Data da Consulta', agora - 90 * dia));
  const recente = cartao(campo('✓ Situação da consulta', 'Atendido'), campo('◷ Data da Consulta', agora - 20 * dia));
  assert.equal(pacienteNoCartao(antiga, agora), null);
  assert.equal(pacienteNoCartao(recente, agora)?.codigo, 'atendido');
  assert.equal(pacienteNoCartao(antiga)?.codigo, 'atendido', 'sem o relógio (chamador antigo) não há janela');
  assert.equal(pacienteNoCartao(cartao(campo('✓ Situação da consulta', 'Atendido')), agora)?.codigo, 'atendido', 'sem a data no cartão, na dúvida é paciente');
  const fechado = (dias: number) => cartao(campo('✓ Situação da consulta', 'Atendido'), campo('◷ Data da Consulta', agora - dias * dia), campo('✓ Fechou tratamento', true));
  assert.equal(pacienteNoCartao(fechado(90), agora)?.codigo, 'tratamento-fechado', 'fechou há 90 dias: segue paciente');
  assert.equal(pacienteNoCartao(fechado(400), agora), null, 'fechou há mais de 180 dias: volta com dor nova é lead');
  assert.equal(pacienteNoCartao(cartao(campo('⚕ Tratamento fechado', 'Não fechou')), agora), null, 'opção negativa do select não é tratamento fechado');
});

test('franquia: tratamento ativo, sessão futura, avaliação recente e ALTA (46) são paciente; lead, nada e indisponível NÃO são', () => {
  const base = { tipo: 'paciente' as const, idClient: 7, tratamentoAtivo: false, sessaoFutura: false };
  assert.equal(pacienteNaFranquia({ ...base, tratamentoAtivo: true })?.codigo, 'tratamento-ativo');
  assert.equal(pacienteNaFranquia({ ...base, sessaoFutura: true })?.codigo, 'sessao-futura');
  assert.equal(pacienteNaFranquia({ ...base, avaliacaoRecente: true })?.codigo, 'avaliacao-recente');
  assert.equal(pacienteNaFranquia({ ...base, tratamentoFinalizado: true })?.codigo, 'alta');
  assert.equal(pacienteNaFranquia(base), null, 'paciente cadastrado sem consulta atendida, sem tratamento: continua lead');
  assert.equal(pacienteNaFranquia({ tipo: 'lead' }), null);
  assert.equal(pacienteNaFranquia({ tipo: 'nao_achou' }), null);
  assert.equal(pacienteNaFranquia({ tipo: 'indisponivel', motivo: 'timeout' }), null, 'na dúvida quem decide é o chamador (a cutucada já segura por conta própria)');
});

test('franquia: a ficha de quem teve alta (tratamento 46) e de quem só foi avaliado há 20 dias vira sinal', () => {
  const agora = new Date('2026-12-03T16:00:00Z');
  const sch = (categoryName: string, dia: string, idStatus: number) =>
    ({ idSchedule: 1, idTreatment: 1, idStatus, statusName: '', clientName: null, categoryName, physicalTherapist: null, dateAttendanceUtc: dia, dateAttendanceLocal: dia, dayLocal: null, timeLocal: null, isBusy: true, requiresManualValidation: false });
  const tratamentos = [{ idTreatment: 1, idStatus: 46, statusName: null, typeName: null }];
  const alta = sinalDaFicha(1, { schedules: [sch('Sessão', '2026-10-20T13:00:00Z', 42)], treatments: tratamentos }, agora);
  assert.equal(pacienteNaFranquia(alta)?.codigo, 'alta');
  const altaAntiga = sinalDaFicha(1, { schedules: [sch('Sessão', '2025-09-20T13:00:00Z', 42)], treatments: tratamentos }, agora);
  assert.equal(pacienteNaFranquia(altaAntiga), null, 'alta de mais de 180 dias: volta com dor nova é lead de novo');
  assert.equal(pacienteNaFranquia(sinalDaFicha(1, { schedules: [], treatments: tratamentos }, agora)), null, 'alta sem nenhuma sessão datada: sem data não afirma');
  const avaliou = sinalDaFicha(2, { schedules: [sch('Avaliação', '2026-11-13T13:00:00Z', 42)], treatments: [] }, agora);
  assert.equal(pacienteNaFranquia(avaliou)?.codigo, 'avaliacao-recente');
});

test('decisão: ligado bloqueia; seco só anota; desligado e «não é paciente» não fazem nada', () => {
  const m = pacienteNoCartao(cartao(campo('✓ Compareceu', true)));
  assert.ok(m);
  assert.deepEqual(decisaoDaTrava('ligado', m), { bloqueia: m, anota: null });
  assert.deepEqual(decisaoDaTrava('seco', m), { bloqueia: null, anota: m });
  assert.deepEqual(decisaoDaTrava('desligado', m), { bloqueia: null, anota: null });
  assert.deepEqual(decisaoDaTrava('ligado', null), { bloqueia: null, anota: null });
});
