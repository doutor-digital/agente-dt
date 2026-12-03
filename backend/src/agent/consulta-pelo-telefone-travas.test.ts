/**
 * Chave `consulta-pelo-telefone`: o bloco RENDERIZADO (não um texto escrito à mão) passando pelas travas de saída. Reprovação do sênior (#593, 2ª rodada):
 * `promptTemConsulta(bloco)` dava false e a trava apagava «a consulta está marcada para terça, 17/11» como promessa sem prova; `promptDizEmTratamento` idem.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { pacienteNaFranquiaPeloTelefone } from '../services/paciente-na-franquia.js';
import { renderPacienteNaFranquia } from './prompt-composer.js';
import { blocoDaConsulta, promptTemConsulta, reservaSemMarcar } from './reserva-sem-marcar.js';
import { promptDizEmTratamento } from './taxa-de-reserva.js';
import { validarResposta, type EntradaDaValidacao } from './validar-resposta.js';
import { SPINE_STATUS, type SpineSchedule } from '../services/spine.service.js';

const unit = (n: number): Unit => ({ id: `tt${n}`, slug: 'doutor-hernia-boa-vista', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'X', categoryName: 'AVALIACAO', physicalTherapist: 'Dr. Joab Lima', dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z');
const indice = async () => ({ entradas: [{ chave: '92232561', origem: 'paciente' as const, id: 378192, criado: null }], fresco: true, idadeHoras: 1 });

async function bloco(n: number, name: string | null, schedules: SpineSchedule[], treatments: Array<{ idTreatment: number; idStatus: number; statusName: null; typeName: null }> = []): Promise<string> {
  const p = await pacienteNaFranquiaPeloTelefone(unit(n), n, '+5521992232561', { indice, ficha: async () => ({ name, schedules, treatments }), agora: AGORA });
  return renderPacienteNaFranquia(p);
}

const entrada = (prompt: string, texto: string, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao => ({
  texto, fatos: null, resultadosDeFerramentas: [], falasDeFora: ['Sergio'], prompt,
  unidade: { clinicAddress: null, clinicMapUrl: null, sinal: null, conveniosAceitos: null },
  ...extra,
});

test('bloco do telefone COM nome e data: as travas o reconhecem como prova e a resposta certa NÃO é apagada', async () => {
  const b = await bloco(1, 'IA-SERGIO SOARES', [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)]);
  assert.match(b, /pelo TELEFONE deste WhatsApp/);
  assert.equal(promptTemConsulta(b), true, 'promptTemConsulta tem de reconhecer o bloco renderizado');
  const certa = 'Sergio, a sua consulta está marcada para terça, 17/11 às 11:30. A equipe confirma com você.';
  assert.equal(reservaSemMarcar(certa, { marcouAgora: false, consultasValidas: [blocoDaConsulta(`<consulta_do_paciente>${b}</consulta_do_paciente>`) || b] }), null);
  const motivos = validarResposta(entrada(b, certa)).map((a) => a.motivo);
  assert.ok(!motivos.includes('marcacao-sem-crm'), `não pode barrar: ${motivos.join(',')}`);
  // e uma data errada continua barrada (a prova é CONTRA o bloco)
  const errada = 'Sergio, a sua consulta está marcada para quarta, 18/11 às 15:00.';
  assert.ok(validarResposta(entrada(b, errada)).map((a) => a.motivo).includes('marcacao-sem-crm'));
});

test('bloco do telefone com tratamento: promptDizEmTratamento reconhece (a regra da taxa não pede Pix a quem já está em tratamento)', async () => {
  const b = await bloco(2, 'MARIA SILVA', [], [{ idTreatment: 1, idStatus: 45, statusName: null, typeName: null }]);
  assert.equal(promptDizEmTratamento(b), true);
  // e o bloco só com consulta marcada não diz «em tratamento»
  assert.equal(promptDizEmTratamento(await bloco(3, 'MARIA SILVA', [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)])), false);
});

test('bloco do telefone SEM nome (sem data no prompt): reconhecido como consulta, mas a Sofia não pode citar dia/hora nem afirmar «agendada» como prova', async () => {
  const b = await bloco(4, null, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)]);
  assert.equal(promptTemConsulta(b), true);
  assert.ok(!/17\/11|11:30|Joab/.test(b));
  // citar dia e hora que o bloco não tem continua barrado
  assert.ok(validarResposta(entrada(b, 'Sua consulta está marcada para terça, 17/11 às 11:30.')).map((a) => a.motivo).includes('marcacao-sem-crm'));
  // declaração «afirmaMarcacao» sem data no bloco não passa
  const msg = 'Sua consulta está agendada, tudo certo!';
  const m = validarResposta(entrada(b, msg, { resposta: { mensagem: msg, afirmaMarcacao: true, pacientePediuPessoa: false, passaAEquipe: false } })).map((a) => a.motivo);
  assert.ok(m.includes('marcacao-sem-crm'), `sem data no bloco não é prova: ${m.join(',')}`);
});

test('bloco do telefone só «já atendido»: «sua consulta está agendada» sem data NÃO passa como prova', async () => {
  const b = await bloco(5, 'MARIA SILVA', [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)]);
  const msg = 'Sua consulta está agendada, tudo certo!';
  const m = validarResposta(entrada(b, msg, { resposta: { mensagem: msg, afirmaMarcacao: true, pacientePediuPessoa: false, passaAEquipe: false } })).map((a) => a.motivo);
  assert.ok(m.includes('marcacao-sem-crm'), m.join(','));
});

test('o bloco que o resto do sistema escreve («Próximo agendamento», sem ser pelo telefone) segue sendo prova como sempre', () => {
  const b = '<consulta_do_paciente>\nConsulta CONFIRMADA agora no sistema da clínica: **terça, 17/11, às 11:30**\n</consulta_do_paciente>';
  const msg = 'Sua consulta está agendada, tudo certo!';
  const m = validarResposta(entrada(b, msg, { resposta: { mensagem: msg, afirmaMarcacao: true, pacientePediuPessoa: false, passaAEquipe: false } })).map((a) => a.motivo);
  assert.ok(!m.includes('marcacao-sem-crm'));
});
