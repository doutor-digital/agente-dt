/**
 * Regra da Suzanne (22/12/2026, 19:18): quando a IA não sabe algo, NUNCA «vou confirmar com a equipe (e te retorno)»: avisa que vai pedir pra equipe responder e passa a
 * conversa (pausar_ia), sem prometer retorno nem prazo. A saída de segurança (não inventar dado) continua: só mudou a frase e o destino.
 *
 * ESCOPO (decisão do João, 23/12): só as 9 unidades da Suzanne e as gêmeas `-resgate`. Salto e Tatuí (Dra. Luana) e as outras ficam com o texto de ANTES, idêntico.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { renderOfertaDaCampanha } from './oferta-da-campanha.js';
import { composeFollowUpSystemPrompt, composeSystemPrompt, renderConsultaMarcada, renderEtapaLead } from './prompt-composer.js';
import { aplicarGuardrail } from './guardrail.js';
import { DEFAULT_TOOL_DESCRIPTIONS, buildTools } from './tools.js';
import { DEFAULTS } from './config.js';
import { recadoSemAlvo } from './remarcacao.js';
import { textoDoAvisoDeLeitura } from '../lib/avisos-de-leitura.js';
import { AVISO_DA_FRANQUIA_NAO_CONFERIDA, avisoDaFranquiaNaoConferida, blocoDaFranquia } from '../lib/chatwoot-enxerga-paciente.js';
import { textoDoSinal } from './sinal-pix-tool.js';
import { passoDoComprovante } from './etapa-da-conversa.js';
import { renderPerguntaDoPaciente } from './pergunta-do-paciente.js';
import type { KommoClient } from '../services/kommo.service.js';
import type { TraceRecorder } from './trace-recorder.js';

const VELHA = /vou confirmar|confirmar com a equipe|confirma com a equipe|te retorno|retorna em instantes|já te retorno/i;
const DENTRO = 'doutor-hernia-balsas';
const DENTRO_GEMEA = 'parauapebas-resgate';
const FORA = ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-timbo'];

function unidade(slug: string): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: 'Clínica Teste',
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia ou R$ 250 antecipado no Pix. Atendimento particular.',
    personaEmojis: [],
    handoffKeywords: [],
  } as unknown as Unit;
}

const semProibicao = (s: string): string => s.replace(/NÃO diga "vou confirmar" nem "te retorno"/g, '').replace(/nunca diga «vou confirmar» nem «te retorno»/g, '');

test('DENTRO da regra: a anti-alucinação e a auto-checagem mandam pedir pra equipe responder e passar a conversa', () => {
  for (const slug of [DENTRO, DENTRO_GEMEA]) {
    const prompt = composeSystemPrompt({ unit: unidade(slug) });
    const regra = prompt.slice(prompt.indexOf('- ANTI-ALUCINAÇÃO'), prompt.indexOf('- CONFIRMAÇÃO:'));
    assert.match(regra, /vai\s+pedir pra equipe responder/, slug);
    assert.match(regra, /passe a conversa para a equipe/, slug);
    assert.match(regra, /NÃO diga "vou confirmar" nem "te retorno"/, slug);
    const auto = prompt.slice(prompt.indexOf('<auto_checagem>'), prompt.indexOf('</auto_checagem>'));
    assert.match(auto, /pedir pra equipe responder/, slug);
    assert.doesNotMatch(auto, /"vou confirmar" nunca perde/, slug);
  }
});

test('FORA da regra (Salto, Tatuí e as outras): o texto de antes, palavra por palavra', () => {
  for (const slug of FORA) {
    const prompt = composeSystemPrompt({ unit: unidade(slug) });
    assert.ok(prompt.includes('Se a informação não está em nenhum dos dois, responda: "Vou confirmar isso\n  com a equipe e te retorno, tá? 😊". Pequenas variações de tom OK; inventar fatos NÃO.'), slug);
    assert.ok(prompt.includes('diga que confirma com a equipe ou na consulta.'), slug);
    assert.ok(prompt.includes('Na dúvida, PREFIRA confirmar depois a inventar agora: um "vou confirmar" nunca perde o paciente; uma informação errada, sim.'), slug);
    assert.ok(!prompt.includes('passe a conversa para a equipe'), `${slug}: nada da regra nova vaza`);
  }
});

test('o prompt do follow-up (sem ferramenta) diz só «não invente, não prometa»: não manda passar a conversa', () => {
  const dentro = composeFollowUpSystemPrompt(unidade(DENTRO));
  assert.match(dentro, /NÃO invente e NÃO prometa retorno nem prazo/);
  assert.doesNotMatch(dentro, /passe a conversa/);
  assert.doesNotMatch(dentro, /"Vou confirmar isso/);
  const fora = composeFollowUpSystemPrompt(unidade('doutor-hernia-salto'));
  assert.match(fora, /"Vou confirmar isso\n  com a equipe e te retorno/);
});

test('consulta marcada que não deu para conferir e dia da consulta na etapa: pedem pra equipe responder (dentro) / texto de antes (fora)', () => {
  const nc = { quando: '2026-12-30T09:00', estado: 'nao_confirmada' } as never;
  const dentro = renderConsultaMarcada(nc, '2026-12-22T10:00', null, null, DENTRO);
  assert.match(dentro, /vai pedir pra equipe responder/);
  assert.match(dentro, /pausar_ia/);
  assert.doesNotMatch(dentro.replace(/NÃO afirme[^\n]*/g, ''), VELHA);
  for (const slug of [...FORA, undefined]) {
    assert.match(renderConsultaMarcada(nc, '2026-12-22T10:00', null, null, slug), /diga que vai confirmar com a equipe e retorna em instantes\./);
  }
  const etapa = { jaAgendadoOuPaciente: true, nome: 'Agendado' } as never;
  const e1 = renderEtapaLead(etapa, 'America/Sao_Paulo', '2026-12-22T10:00', DENTRO);
  assert.match(e1, /vai pedir pra equipe responder e passe a conversa/);
  assert.doesNotMatch(e1, VELHA);
  assert.match(renderEtapaLead(etapa, 'America/Sao_Paulo', '2026-12-22T10:00', 'doutor-hernia-salto'), /diga que vai conferir com a equipe e retorna — NÃO afirme/);
});

test('oferta da campanha: dentro manda pedir pra equipe responder; fora, o texto de antes', () => {
  const oferta = { campanha: 'Teste', oferta: 'Consulta por R$ 150 até sexta.', enviadoEm: new Date('2026-12-21T10:00:00Z'), textoEnviado: 'Oi!' };
  const agora = new Date('2026-12-22T10:00:00Z');
  const dentro = renderOfertaDaCampanha(oferta, agora, DENTRO);
  assert.match(dentro, /vai pedir pra equipe responder/);
  assert.match(dentro, /pausar_ia/);
  assert.doesNotMatch(dentro, VELHA);
  assert.match(renderOfertaDaCampanha(oferta, agora, 'doutor-hernia-tatui'), /diga que vai confirmar com a equipe\./);
  assert.match(renderOfertaDaCampanha(oferta, agora), /diga que vai confirmar com a equipe\./);
});

test('guardrail: a reserva de lacuna e a de preço dizem «vou pedir pra equipe te responder» dentro; fora, as de antes', () => {
  const lacuna = (slug: string) => aplicarGuardrail('Nosso endereço é [endereço da clínica].', unidade(slug), {}).text;
  const dentro = lacuna(DENTRO);
  assert.match(dentro, /^Esse dado eu prefiro não te passar sem ter certeza/);
  assert.match(dentro, /Vou pedir pra equipe te responder/);
  assert.doesNotMatch(dentro, /já te retorno|confirmar/i);
  for (const slug of FORA) assert.equal(lacuna(slug), 'Deixa eu confirmar esse dado com a equipe pra não te passar nada errado 🙏 Já te retorno por aqui, tá bem?', slug);
});

test('pausar_ia: o caso (e) «não sei» entra na hora de MONTAR a ferramenta, mesmo com a descrição gravada em agent_configs (a que vence o padrão)', () => {
  const recorder = { step: async () => undefined } as unknown as TraceRecorder;
  const kommo = {} as unknown as KommoClient;
  const descricao = (slug: string, override?: string): string => {
    const t = buildTools({ recorder, kommo, unit: unidade(slug), descriptionOverrides: override ? { pausar_ia: override } : {} }).find((x) => x.name === 'pausar_ia');
    assert.ok(t, 'pausar_ia existe');
    return t.description;
  };
  // a descrição de uma unidade que JÁ está no ar: o padrão antigo, copiado para agent_configs na 1ª rodada (sem o caso e)
  const gravada = DEFAULT_TOOL_DESCRIPTIONS.pausar_ia!;
  for (const slug of [DENTRO, DENTRO_GEMEA]) {
    const d = descricao(slug, gravada);
    assert.ok(d.startsWith(gravada), 'a descrição gravada segue inteira');
    assert.match(d, /caso \(e\): o paciente perguntar algo que NÃO está nas fontes e você não sabe/);
    assert.match(d, /vai pedir pra equipe responder por aqui, sem prometer retorno nem prazo/);
    assert.equal(descricao(slug), d, 'sem descrição gravada (padrão de tools.ts): o mesmo resultado');
    // descrição editada à mão no painel também ganha o caso, UMA vez só
    const editada = descricao(slug, 'Pause quando o paciente pedir humano.');
    assert.equal(editada.match(/caso \(e\)/g)?.length, 1);
    assert.equal(descricao(slug, d), d, 'já tem o caso: não duplica');
  }
  for (const slug of FORA) {
    assert.equal(descricao(slug, gravada), gravada, `${slug}: descrição intacta`);
    assert.equal(descricao(slug), DEFAULT_TOOL_DESCRIPTIONS.pausar_ia, slug);
  }
});

test('o padrão de tools.ts e o semeado em config.ts NÃO mudaram (a regra entra na montagem, não por UPDATE nem por padrão novo)', () => {
  assert.doesNotMatch(DEFAULT_TOOL_DESCRIPTIONS.pausar_ia!, /caso \(e\)|\(e\) o paciente/);
  const semeada = DEFAULTS.tools.find((t) => t.name === 'pausar_ia');
  assert.ok(semeada);
  assert.doesNotMatch(semeada.description ?? '', /caso \(e\)|\(e\) o paciente/);
});

test('remarcar/cancelar sem a consulta confirmada, pergunta «vocês atendem isso?», comprovante recusado e sinal sem aviso: dentro pedem pra equipe; fora, o de antes', () => {
  const varias = { tipo: 'varias', quantas: 2 } as const;
  const ANTES = 'NÃO cite dia nem hora. Diga que vai confirmar o agendamento com a equipe e retornar em instantes.';
  assert.match(recadoSemAlvo(varias), new RegExp(ANTES.replace(/[.]/g, '\\.')));
  assert.match(recadoSemAlvo(varias, 'doutor-hernia-salto'), new RegExp(ANTES.replace(/[.]/g, '\\.')));
  const d = recadoSemAlvo(varias, DENTRO);
  assert.match(d, /vai pedir pra equipe responder sobre o agendamento e passe a conversa para a equipe \(pausar_ia\)/);
  assert.doesNotMatch(d, VELHA);

  const falas = [{ papel: 'paciente', texto: 'Vocês atendem hérnia de disco?' }] as never;
  assert.match(renderPerguntaDoPaciente(falas, { clinica: true, slug: 'doutor-hernia-tatui' }), /\n {2}confirma com a equipe — sem inventar\./);
  assert.match(renderPerguntaDoPaciente(falas, { clinica: true }), /confirma com a equipe — sem inventar\./);
  const p = renderPerguntaDoPaciente(falas, { clinica: true, slug: DENTRO });
  assert.match(p, /vai pedir pra equipe responder e passe a conversa \(pausar_ia\), sem prometer retorno/);
  assert.doesNotMatch(p, VELHA);

  const recusado = { situacao: 'recusado', codigo: 'valor_menor', destino: 'equipe' } as const;
  assert.match(passoDoComprovante(recusado, 'doutor-hernia-salto'), /diga que a equipe confere e retorna\./);
  assert.match(passoDoComprovante(recusado), /diga que a equipe confere e retorna\./);
  const c = passoDoComprovante(recusado, DENTRO);
  assert.match(c, /a equipe vai conferir e responder por aqui, sem prometer retorno nem prazo/);
  assert.doesNotMatch(c, /retorna\b/);

  const falhou = { tipo: 'falhou', motivo: 'asaas', detalhe: 'x' } as never;
  const sinal = { sinal: 50, comSinal: 250, noDia: 350, restoNoDia: 200 } as never;
  assert.match(textoDoSinal(falhou, sinal, false, 'doutor-hernia-salto'), /Diga em UMA frase que vai verificar e já retorna\./);
  assert.match(textoDoSinal(falhou, sinal, false), /vai verificar e já retorna\./);
  const t = textoDoSinal(falhou, sinal, false, DENTRO);
  assert.match(t, /passe a conversa para a equipe \(pausar_ia\), com o motivo/);
  assert.doesNotMatch(t, /já retorna/);
});

test('o prompt com agenda: «agenda pausada» NÃO manda pausar a IA e diz que a equipe responde sobre o horário (dentro); fora, o de antes', () => {
  const comAgenda = (slug: string): Unit => ({ ...unidade(slug), spineEnabled: true, spineToken: 'tok', spineAiPaused: false } as unknown as Unit);
  const dentro = composeSystemPrompt({ unit: comAgenda(DENTRO) });
  const trecho = dentro.slice(dentro.indexOf('QUANDO A TOOL RECUSAR'), dentro.indexOf('QUANDO NÃO HÁ HORÁRIO QUE SIRVA'));
  assert.match(trecho, /a equipe\s+vai responder por aqui sobre o horário \(sem prometer prazo\)/);
  assert.match(trecho, /NÃO passe a conversa para a equipe por causa disso/);
  assert.doesNotMatch(trecho, /volta em instantes/);
  assert.match(dentro, /Vou pedir pra secretária ver o melhor encaixe pra você\. Pode/);
  const fora = composeSystemPrompt({ unit: comAgenda('doutor-hernia-salto') });
  assert.match(fora, /você volta em instantes com os horários\. NÃO ofereça nada nesse turno\./);
  assert.match(fora, /ver o melhor encaixe pra você e já te retorno\. Pode/);
});

test('leitura que FALHOU (Kommo e CRM): dentro da regra o fim é «pedir pra equipe responder»; fora, «diga que vai confirmar», palavra por palavra', () => {
  const todas = ['agenda', 'memoria', 'etapa', 'paciente_na_franquia'];
  const antes = textoDoAvisoDeLeitura(todas);
  assert.match(antes, /diga que vai confirmar\./);
  for (const slug of FORA) assert.equal(textoDoAvisoDeLeitura(todas, slug), antes, slug);
  const dentro = textoDoAvisoDeLeitura(todas, DENTRO);
  assert.doesNotMatch(dentro, /vai confirmar/);
  assert.equal(dentro.match(/vai pedir pra equipe responder e passe a conversa para a equipe \(pausar_ia\); sem prometer retorno nem prazo\./g)?.length, 3, 'as 3 linhas que falam de consulta');
  assert.ok(dentro.includes('releia a conversa'), 'a linha da memória segue igual');

  const falhou = { tipo: 'falhou', porque: 'erro' } as never;
  assert.equal(blocoDaFranquia(falhou), AVISO_DA_FRANQUIA_NAO_CONFERIDA);
  for (const slug of FORA) assert.equal(blocoDaFranquia(falhou, slug), AVISO_DA_FRANQUIA_NAO_CONFERIDA, slug);
  const crm = blocoDaFranquia(falhou, DENTRO);
  assert.equal(crm, avisoDaFranquiaNaoConferida(DENTRO));
  assert.doesNotMatch(crm, /diga que vai confirmar/);
  assert.match(crm, /diga que vai pedir pra equipe responder e passe a conversa para a equipe \(pausar_ia\)/);
  assert.match(crm, /O que ele disser vale como informação dele/, 'o resto do aviso segue');
});
