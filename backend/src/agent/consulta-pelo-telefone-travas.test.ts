/**
 * Chave `consulta-pelo-telefone`: o bloco RENDERIZADO passando pelas travas de saída. O bloco achado só pelo telefone pode ser de OUTRA pessoa da família:
 * só com o nome conferido EM CÓDIGO (marca `[nome_conferido=sim]`, que vem com dia e hora) ele vale como «a consulta/o tratamento de quem está falando».
 * Sem a marca, TODAS as travas leem o prompt como se o bloco não existisse (3ª rodada do sênior, #593).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { nomeConferido, pacienteNaFranquiaPeloTelefone } from '../services/paciente-na-franquia.js';
import { renderPacienteNaFranquia } from './prompt-composer.js';
import { blocoDaConsulta, promptTemConsulta, reservaSemMarcar } from './reserva-sem-marcar.js';
import { promptDizEmTratamento } from './taxa-de-reserva.js';
import { validarResposta, type EntradaDaValidacao } from './validar-resposta.js';
import { marcarRecebimento, respostaDoComprovante, turnoDoComprovante, RECADO_COMPROVANTE } from './confirmacao-so-com-crm.js';
import { MARCA_NOME_CONFERIDO, blocoDoTelefoneConferido, semBlocoDoTelefoneNaoConferido } from '../lib/bloco-do-telefone.js';
import { statusDoPacienteDoPrompt } from '../lib/revisora-de-saida-contexto.js';
import { SPINE_STATUS, type SpineSchedule } from '../services/spine.service.js';

const unit = (n: number): Unit => ({ id: `tt${n}`, slug: 'doutor-hernia-boa-vista', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'X', categoryName: 'AVALIACAO', physicalTherapist: 'Dr. Joab Lima', dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z');
const indice = async () => ({ entradas: [{ chave: '92232561', origem: 'paciente' as const, id: 378192, criado: null }], fresco: true, idadeHoras: 1 });

/** O bloco como o compositor o entrega: `nomeConferido` decidido em código a partir das falas do paciente. */
async function bloco(n: number, name: string | null, schedules: SpineSchedule[], falas: string[], treatments: Array<{ idTreatment: number; idStatus: number; statusName: null; typeName: null }> = []): Promise<string> {
  const p = await pacienteNaFranquiaPeloTelefone(unit(n), n, '+5521992232561', { indice, ficha: async () => ({ name, schedules, treatments }), agora: AGORA });
  return renderPacienteNaFranquia(p ? { ...p, nomeConferido: nomeConferido(p.primeiroNome, falas) } : p);
}
const AGENDADO = [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)];
const EM_TRATAMENTO = [{ idTreatment: 1, idStatus: 45, statusName: null as null, typeName: null as null }];
/** Um prompt de turno com o bloco dentro, como o grafo o vê antes de `semBlocoDoTelefoneNaoConferido`. */
const prompt = (b: string) => `Você é a Sofia.\n${b}\n<regras>…</regras>`;

const entrada = (p: string, texto: string, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao => ({
  texto, fatos: null, resultadosDeFerramentas: [], falasDeFora: ['Maria'], prompt: p,
  unidade: { clinicAddress: null, clinicMapUrl: null, sinal: null, conveniosAceitos: null },
  ...extra,
});
const declara = (mensagem: string) => ({ mensagem, afirmaMarcacao: true, pacientePediuPessoa: false, passaAEquipe: false });

test('FAMILIAR (nome NÃO conferido): o bloco vai sem data e sem marca; as travas leem como se não existisse (consulta e tratamento)', async () => {
  const comConsulta = prompt(await bloco(1, 'IA-SERGIO SOARES', AGENDADO, ['Oi, sou a Natalia, vou pagar a taxa']));
  const comTratamento = prompt(await bloco(2, 'SERGIO SOARES', [], ['Oi, sou a Natalia'], EM_TRATAMENTO));
  for (const p of [comConsulta, comTratamento]) {
    assert.ok(p.includes('pelo TELEFONE deste WhatsApp'));
    assert.ok(!p.includes(MARCA_NOME_CONFERIDO));
    assert.doesNotMatch(p, /17\/11|11:30|Joab|Sergio/);
    assert.equal(promptTemConsulta(p), false, 'bloco sem marca não é «consulta de pé» de quem fala');
    assert.equal(promptDizEmTratamento(p), false, 'bloco sem marca não é «em tratamento»: a trava da taxa segue ativa');
    assert.equal(blocoDoTelefoneConferido(p), '');
    // o ponto único do grafo: o prompt das travas nem tem o bloco
    const dasTravas = semBlocoDoTelefoneNaoConferido(p);
    assert.ok(!dasTravas.includes('consulta_do_paciente'));
    assert.equal(blocoDaConsulta(dasTravas), '');
    assert.equal(promptTemConsulta(dasTravas), false);
    assert.equal(promptDizEmTratamento(dasTravas), false);
    // revisora: o familiar não vira «em tratamento»
    assert.deepEqual(statusDoPacienteDoPrompt(dasTravas), { emTratamento: false, jaAtendido: false, consultaMarcada: null });
  }
});

test('FAMILIAR + COMPROVANTE: a trava age como se não houvesse bloco (a equipe confere o pagamento), nas duas frases do caso real', async () => {
  const p = prompt(await bloco(3, 'MARIA SILVA', AGENDADO, ['Oi, sou a Joana, vou pagar a taxa']));
  const comprovante = marcarRecebimento('[imagem do cliente]: COMPROVANTE: Valor: R$ 50,00. Data e hora: 16/11/2026 às 12:41:04. Nome do pagador: Joana.', new Date('2026-11-16T15:00:00Z'));
  const turno = turnoDoComprovante([comprovante], promptTemConsulta(p), Date.parse('2026-11-16T15:05:00Z'));
  assert.equal(turno.pendente, true, 'sem consulta no CRM o comprovante está na espera (como sem bloco)');
  for (const texto of ['Prontinho, sua consulta está confirmada!', 'Pagamento confirmado! Qualquer dúvida me chama.']) {
    const comBloco = respostaDoComprovante(texto, turno, promptTemConsulta(p));
    const semBloco = respostaDoComprovante(texto, turno, promptTemConsulta(''));
    assert.equal(comBloco, semBloco, `com o bloco do familiar a trava tem de agir IGUAL a sem bloco: «${texto}»`);
  }
  assert.equal(respostaDoComprovante('Prontinho, sua consulta está confirmada!', turno, promptTemConsulta(p)), RECADO_COMPROVANTE, 'vira «a equipe confere o pagamento»');
  assert.notEqual(respostaDoComprovante('Prontinho, sua consulta está confirmada!', turno, true), RECADO_COMPROVANTE, 'controle: se o bloco valesse como consulta de pé, a trava deixaria passar (o defeito da 2ª rodada)');
});

test('FAMILIAR: «deixei reservado» sem data continua barrado, e «sua consulta está agendada» sem data (tratamento/atendido/consulta sem marca) também', async () => {
  const p = prompt(await bloco(4, 'MARIA SILVA', AGENDADO, ['Oi']));
  assert.ok(reservaSemMarcar('Deixei reservado pra você!', { marcouAgora: false, consultasValidas: promptTemConsulta(p) ? [blocoDaConsulta(p)] : [] }), 'com bloco sem marca não há prova: barra');
  for (const [i, b] of [
    await bloco(5, 'MARIA SILVA', [], ['Oi'], EM_TRATAMENTO),
    await bloco(6, 'MARIA SILVA', [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], ['Oi']),
    await bloco(7, 'MARIA SILVA', AGENDADO, ['Oi']),
  ].entries()) {
    const msg = 'Sua consulta está agendada, tudo certo!';
    const m = validarResposta(entrada(prompt(b), msg, { resposta: declara(msg) })).map((a) => a.motivo);
    assert.ok(m.includes('marcacao-sem-crm'), `caso ${i}: sem marca não é prova (${m.join(',')})`);
    assert.ok(validarResposta(entrada(prompt(b), msg)).map((a) => a.motivo).includes('marcacao-sem-crm'), `caso ${i}: checarMarcacao também (texto sem declaração)`);
  }
});

test('NOME CONFERIDO: bloco marcado com data certa; as travas o reconhecem; data certa passa e data errada é barrada', async () => {
  const b = await bloco(8, 'IA-SERGIO SOARES', AGENDADO, ['Oi', 'É do Sérgio, meu pai']);
  const p = prompt(b);
  assert.ok(b.includes(MARCA_NOME_CONFERIDO));
  assert.match(b, /17\/11\/2026 às 11:30/);
  assert.equal(promptTemConsulta(p), true);
  const certa = 'A consulta do Sérgio está marcada para terça, 17/11 às 11:30. A equipe confirma com você.';
  assert.equal(reservaSemMarcar(certa, { marcouAgora: false, consultasValidas: [blocoDaConsulta(p)] }), null);
  const mCerta = validarResposta(entrada(p, certa)).map((a) => a.motivo);
  assert.ok(!mCerta.includes('marcacao-sem-crm'), mCerta.join(','));
  const errada = 'A consulta está marcada para quarta, 18/11 às 15:00.';
  assert.ok(validarResposta(entrada(p, errada)).map((a) => a.motivo).includes('marcacao-sem-crm'));
  // sem data na fala, a declaração de consulta marcada passa (o bloco marcado a comprova)
  const msg = 'Sua consulta está agendada, tudo certo!';
  assert.ok(!validarResposta(entrada(p, msg, { resposta: declara(msg) })).map((a) => a.motivo).includes('marcacao-sem-crm'));
  // revisora e taxa enxergam o que o prompt marcado diz
  assert.equal(promptDizEmTratamento(prompt(await bloco(9, 'SERGIO', [], ['Sou o Sergio'], EM_TRATAMENTO))), true);
  assert.equal(statusDoPacienteDoPrompt(semBlocoDoTelefoneNaoConferido(p)).consultaMarcada !== null, true);
});

test('nome só no perfil/cartão ou «Anabela» não confere (a conferência é só das falas do PACIENTE, palavra inteira)', async () => {
  // o nome do cadastro é «Ana»: falas que mencionam Anabela, banana ou nada não conferem
  for (const falas of [['Oi, sou a Anabela'], ['banana'], []]) {
    const b = await bloco(10, 'ANA LIMA', AGENDADO, falas);
    assert.ok(!b.includes(MARCA_NOME_CONFERIDO), JSON.stringify(falas));
    assert.doesNotMatch(b, /17\/11|11:30/);
  }
  assert.ok((await bloco(10, 'ANA LIMA', AGENDADO, ['Sou a Ana'])).includes(MARCA_NOME_CONFERIDO));
});

test('o bloco «comum» (não pelo telefone) segue valendo como prova, sem marca nenhuma', () => {
  const b = '<consulta_do_paciente>\nConsulta CONFIRMADA agora no sistema da clínica: **terça, 17/11, às 11:30**\n</consulta_do_paciente>';
  assert.equal(semBlocoDoTelefoneNaoConferido(b), b);
  assert.equal(promptTemConsulta(b), true);
  const msg = 'Sua consulta está agendada, tudo certo!';
  assert.ok(!validarResposta(entrada(b, msg, { resposta: declara(msg) })).map((a) => a.motivo).includes('marcacao-sem-crm'));
});
