/**
 * Chave `consulta-pelo-telefone`, 4ª rodada do sênior (#593): o bloco achado só pelo telefone pode ser de OUTRA pessoa da família. Desenho final: etiqueta
 * PRÓPRIA (`<cadastro_pelo_telefone>`), sem dia, hora, fisioterapeuta nem nome, e NENHUMA trava de saída muda de decisão com ou sem ele — o diff nas travas
 * é zero. Estes testes comparam as duas versões do MESMO prompt (com o bloco e sem ele), com a memória do lead escrevendo a etiqueta antiga como texto.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LeadMemory, Unit } from '@prisma/client';
import { pacienteNaFranquiaPeloTelefone } from '../services/paciente-na-franquia.js';
import { composeSystemPromptParts, renderCadastroPeloTelefone } from './prompt-composer.js';
import { blocoDaConsulta, promptTemConsulta, reservaSemMarcar } from './reserva-sem-marcar.js';
import { promptDizEmTratamento } from './taxa-de-reserva.js';
import { validarResposta, type EntradaDaValidacao } from './validar-resposta.js';
import { marcarRecebimento, respostaDoComprovante, turnoDoComprovante } from './confirmacao-so-com-crm.js';
import { statusDoPacienteDoPrompt } from '../lib/revisora-de-saida-contexto.js';
import { SPINE_STATUS, type SpineSchedule } from '../services/spine.service.js';
import type { EstadoEtapaLead } from '../services/lead-stage.service.js';

const unit = (n: number): Unit => ({ id: `tt${n}`, slug: 'doutor-hernia-boa-vista', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'X', categoryName: 'AVALIACAO', physicalTherapist: 'Dr. Joab Lima', dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z');
const indice = async () => ({ entradas: [{ chave: '92232561', origem: 'paciente' as const, id: 378192, criado: null }], fresco: true, idadeHoras: 1 });
const EM_TRATAMENTO = [{ idTreatment: 1, idStatus: 45, statusName: null as null, typeName: null as null }];

const achar = (n: number, schedules: SpineSchedule[], treatments = [] as typeof EM_TRATAMENTO) =>
  pacienteNaFranquiaPeloTelefone(unit(n), n, '+5521992232561', { indice, ficha: async () => ({ schedules, treatments }), agora: AGORA });

/** A memória do lead que escreve a etiqueta antiga COMO TEXTO (prompt-composer: «só afirme dia/hora que venham de <consulta_do_paciente>»). */
const MEMORIA = { summary: 'Quer saber da consulta.', facts: { queixa: 'dor na lombar' }, lastSummarizedAt: new Date('2026-11-10T12:00:00Z') } as unknown as LeadMemory;
const CARTAO_PASSADO: EstadoEtapaLead = { statusId: 143, nome: 'PERDIDO', jaAgendadoOuPaciente: true, consultaNoCartao: '2026-11-13T13:00' };
const unidade = (): Unit => ({
  id: 'u', slug: 'doutor-hernia-boa-vista', name: 'Doutor Hérnia Boa Vista', category: 'saude', systemPrompt: null, personaResponseLength: 'normal', personaLanguage: 'pt-BR',
  personaEmojis: [], handoffKeywords: [], pipelineIntents: null, spineEnabled: false, spineAgendaDays: [1, 2, 3, 4, 5], businessHoursTimezone: 'America/Sao_Paulo',
  spineTimezone: 'America/Sao_Paulo', sourceProdutos: null,
}) as unknown as Unit;

async function dois(n: number, schedules: SpineSchedule[], treatments = [] as typeof EM_TRATAMENTO, extra: object = {}) {
  const achado = await achar(n, schedules, treatments);
  assert.ok(achado, 'o cadastro tem de ser achado');
  // `agora` fixo: «consulta que já passou» é decidido pelo relógio do prompt; sem ele o teste vermelhava assim que o cartão (13/11) saía da janela recente.
  const base = { unit: unidade(), leadId: 1, leadMemory: MEMORIA, userMessage: 'quero confirmar minha consulta', agora: AGORA(), ...extra };
  const sem = composeSystemPromptParts(base);
  const com = composeSystemPromptParts({ ...base, cadastroPeloTelefone: achado });
  return { sem, com, achado };
}

test('o bloco renderizado não tem data, hora, nome nem fisioterapeuta; a etiqueta é própria e fica DEPOIS do ponto de cache', async () => {
  const { sem, com } = await dois(1, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)]);
  assert.match(com.dynamic, /<cadastro_pelo_telefone>/);
  assert.equal(com.cacheable, sem.cacheable, 'o trecho cacheado não muda');
  assert.ok(!com.cacheable.includes('cadastro_pelo_telefone'));
  const bloco = /<cadastro_pelo_telefone>[\s\S]*<\/cadastro_pelo_telefone>/.exec(com.dynamic)![0];
  assert.equal(bloco, renderCadastroPeloTelefone((await achar(1, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)]))));
  assert.doesNotMatch(bloco, /17\/11|11:30|Joab|Sergio|Soares|R\$|\d{1,2}:\d{2}|2026/);
  assert.doesNotMatch(bloco, /consulta_do_paciente/);
  // o resto do prompt é idêntico: só ganhou o bloco
  const limpa = (t: string) => t.replace(/\n{3,}/g, '\n\n').trim();
  assert.equal(limpa(com.dynamic.replace(bloco, '')), limpa(sem.dynamic));
});

test('o aviso «consulta que já passou» do cartão continua igual com o bloco do telefone (o bloco não conta como consulta do cartão)', async () => {
  const { sem, com } = await dois(2, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], [], { estadoEtapa: CARTAO_PASSADO });
  assert.match(sem.dynamic, /<consulta_que_ja_passou>/, 'controle: sem o bloco o aviso existe');
  assert.match(com.dynamic, /<consulta_que_ja_passou>/, 'com o bloco o aviso NÃO some');
  assert.match(com.dynamic, /<cadastro_pelo_telefone>/);
});

test('NENHUMA trava muda de decisão com ou sem o bloco (memória escrevendo «<consulta_do_paciente>» como texto, tratamento e consulta no cadastro)', async () => {
  for (const [n, schedules, treatments] of [
    [3, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], []],
    [4, [], EM_TRATAMENTO],
    [5, [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], []],
  ] as const) {
    const { sem, com } = await dois(n, [...schedules], [...treatments]);
    const a = `${sem.cacheable}\n${sem.dynamic}`;
    const b = `${com.cacheable}\n${com.dynamic}`;
    assert.match(b, /<cadastro_pelo_telefone>/);
    assert.ok(a.includes('<consulta_do_paciente>'), 'a memória escreve a etiqueta antiga como texto (a regex das travas já a via assim na main)');
    assert.equal(promptTemConsulta(b), promptTemConsulta(a));
    assert.equal(promptDizEmTratamento(b), promptDizEmTratamento(a));
    assert.equal(blocoDaConsulta(b), blocoDaConsulta(a));
    assert.deepEqual(statusDoPacienteDoPrompt(b), statusDoPacienteDoPrompt(a));
    // validar: as duas respostas do caso real e a afirmação de marcação, com e sem declaração
    const entrada = (prompt: string, texto: string, resposta?: EntradaDaValidacao['resposta']): EntradaDaValidacao => ({
      texto, fatos: null, resultadosDeFerramentas: [], falasDeFora: ['Oi'], prompt, resposta,
      unidade: { clinicAddress: null, clinicMapUrl: null, sinal: null, conveniosAceitos: null },
    });
    for (const texto of ['Prontinho, sua consulta está confirmada!', 'Sua consulta está agendada, tudo certo!', 'Deixei reservado pra você!', 'A consulta está marcada para terça, 17/11 às 11:30.']) {
      const decl = { mensagem: texto, afirmaMarcacao: true, pacientePediuPessoa: false, passaAEquipe: false };
      assert.deepEqual(validarResposta(entrada(b, texto)).map((x) => x.motivo), validarResposta(entrada(a, texto)).map((x) => x.motivo), texto);
      assert.deepEqual(validarResposta(entrada(b, texto, decl)).map((x) => x.motivo), validarResposta(entrada(a, texto, decl)).map((x) => x.motivo), `${texto} (declaração)`);
      // reserva-sem-marcar como o grafo a chama (graph.ts: consultasValidas = promptTemConsulta ? [bloco] : [])
      const validas = (p: string) => (promptTemConsulta(p) ? [blocoDaConsulta(p)] : []);
      assert.equal(!!reservaSemMarcar(texto, { marcouAgora: false, consultasValidas: validas(b) }), !!reservaSemMarcar(texto, { marcouAgora: false, consultasValidas: validas(a) }), `${texto} (reserva)`);
    }
    // comprovante: a trava age igual com e sem o bloco
    const comprovante = marcarRecebimento('[imagem do cliente]: COMPROVANTE: Valor: R$ 50,00. Data e hora: 16/11/2026 às 12:41:04. Nome do pagador: Joana.', new Date('2026-11-16T15:00:00Z'));
    const turnoA = turnoDoComprovante([comprovante], promptTemConsulta(a), Date.parse('2026-11-16T15:05:00Z'));
    const turnoB = turnoDoComprovante([comprovante], promptTemConsulta(b), Date.parse('2026-11-16T15:05:00Z'));
    assert.deepEqual(turnoB, turnoA);
    for (const texto of ['Prontinho, sua consulta está confirmada!', 'Pagamento confirmado! Qualquer dúvida me chama.']) {
      assert.equal(respostaDoComprovante(texto, turnoB, promptTemConsulta(b)), respostaDoComprovante(texto, turnoA, promptTemConsulta(a)), texto);
    }
  }
});

test('o bloco não manda pausar a IA nem negar o cadastro, e a etiqueta nova é tratada como vazamento se escapar na resposta', async () => {
  const { achado } = await dois(6, [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)]);
  const bloco = renderCadastroPeloTelefone(achado);
  assert.doesNotMatch(bloco, /(?<!NÃO )chame[^.\n]*pausar_ia/);
  const { detectarVazamento } = await import('../services/vazamento.js');
  const v = detectarVazamento('Oi! <cadastro_pelo_telefone> existe cadastro </cadastro_pelo_telefone>');
  assert.ok(v, 'a etiqueta nova nunca sai na resposta');
});
