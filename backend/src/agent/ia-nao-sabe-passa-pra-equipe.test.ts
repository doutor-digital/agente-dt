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
import { exemplosDaEtapa } from './etapa-da-conversa.js';
import { recusaCertaDaFranquia, recusaDeHorarioOcupado } from '../services/spine.service.js';
import { orientacaoPixDepoisSemSinal } from './pix-depois-de-marcar.js';
import { PRESETS, passosDoPresetParaUnidade } from '../lib/follow-up-presets.js';
import { intencaoSemPromessa } from './sem-promessa-de-retorno.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';
import { readFileSync } from 'node:fs';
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

test('guardrail: a reserva de lacuna dentro NÃO promete resposta da equipe (nada pausa no Kommo); fora, a de antes', () => {
  const lacuna = (slug: string) => aplicarGuardrail('Nosso endereço é [endereço da clínica].', unidade(slug), {}).text;
  const dentro = lacuna(DENTRO);
  assert.match(dentro, /^Esse dado eu prefiro não te passar sem ter certeza/);
  assert.match(dentro, /Em que mais posso te ajudar\?$/);
  assert.doesNotMatch(dentro, /equipe|já te retorno|confirmar/i);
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
  // com a tarefa aberta a equipe cuida do Pix: a IA também passa a conversa (achado do Codex) e não promete prazo
  const comTarefa = textoDoSinal(falhou, sinal, true, DENTRO);
  assert.match(comTarefa, /a equipe vai enviar o Pix do sinal por aqui, sem prometer prazo, e passe a conversa para a equipe \(pausar_ia\)/);
  assert.doesNotMatch(comTarefa, /em instantes/);
  assert.match(textoDoSinal(falhou, sinal, true, 'doutor-hernia-salto'), /a equipe envia o Pix do sinal por aqui em instantes/);
});

test('o prompt com agenda: «agenda pausada» NÃO manda pausar a IA e diz que a equipe responde sobre o horário (dentro); fora, o de antes', () => {
  const comAgenda = (slug: string): Unit => ({ ...unidade(slug), spineEnabled: true, spineToken: 'tok', spineAiPaused: false } as unknown as Unit);
  const dentro = composeSystemPrompt({ unit: comAgenda(DENTRO) });
  const trecho = dentro.slice(dentro.indexOf('QUANDO A TOOL RECUSAR'), dentro.indexOf('QUANDO NÃO HÁ HORÁRIO QUE SIRVA'));
  assert.match(trecho, /por enquanto você não consegue ver\s+horários/);
  assert.match(trecho, /NÃO passe a conversa por causa disso/);
  assert.doesNotMatch(trecho.replace(/\(não cite a equipe[^)]*\)/, ''), /equipe|volta em instantes/);
  assert.match(dentro, /Vou pedir pra secretária ver o melhor encaixe pra você\. Pode/);
  const fora = composeSystemPrompt({ unit: comAgenda('doutor-hernia-salto') });
  assert.match(fora, /você volta em instantes com os horários\. NÃO ofereça nada nesse turno\./);
  assert.match(fora, /ver o melhor encaixe pra você e já te retorno\. Pode/);
});

test('leitura que FALHOU (Kommo e CRM): dentro da regra NÃO manda pausar sem condição (só se ele perguntar de consulta/horário); fora, «diga que vai confirmar», palavra por palavra', () => {
  const todas = ['agenda', 'memoria', 'etapa', 'paciente_na_franquia'];
  const antes = textoDoAvisoDeLeitura(todas);
  assert.match(antes, /diga que vai confirmar\./);
  for (const slug of FORA) assert.equal(textoDoAvisoDeLeitura(todas, slug), antes, slug);
  const dentro = textoDoAvisoDeLeitura(todas, DENTRO);
  assert.doesNotMatch(dentro, /vai confirmar/);
  const CONDICIONAL = /se ele perguntar da consulta, do horário ou do tratamento, diga que vai pedir pra equipe responder e passe a conversa para a equipe \(pausar_ia\), sem prometer retorno nem prazo; se não perguntou, siga o atendimento sem tocar nesse assunto e sem chamar pausar_ia\./g;
  assert.equal(dentro.match(CONDICIONAL)?.length, 3, 'as 3 linhas que falam de consulta, todas CONDICIONAIS ao paciente ter perguntado');
  assert.doesNotMatch(dentro, /(?<!se ele perguntar[^;]*)\(pausar_ia\); sem prometer/, 'nenhuma ordem de pausar sem a condição');
  assert.ok(dentro.includes('releia a conversa'), 'a linha da memória segue igual');

  const falhou = { tipo: 'falhou', porque: 'erro' } as never;
  assert.equal(blocoDaFranquia(falhou), AVISO_DA_FRANQUIA_NAO_CONFERIDA);
  for (const slug of FORA) assert.equal(blocoDaFranquia(falhou, slug), AVISO_DA_FRANQUIA_NAO_CONFERIDA, slug);
  const crm = blocoDaFranquia(falhou, DENTRO);
  assert.equal(crm, avisoDaFranquiaNaoConferida(DENTRO));
  assert.doesNotMatch(crm, /diga que vai confirmar/);
  assert.match(crm, /se ele perguntar da consulta, do horário ou do tratamento, diga que vai pedir pra equipe responder e passe a conversa para a equipe \(pausar_ia\)/);
  assert.match(crm, /se não perguntou, siga o atendimento sem tocar nesse assunto e sem chamar pausar_ia/, 'falha técnica (timeout, índice desatualizado) não pausa a conversa');
  assert.match(crm, /O que ele disser vale como informação dele/, 'o resto do aviso segue');
});

test('as frases que a revisão do sênior achou (#884): exemplo da etapa «pagar», «posso pagar antes?», confirmar presença, o fim da escada de follow-up', () => {
  // exemplo da etapa «pagar» (etapa-da-conversa.ts): «já te confirmo» sai dentro da regra; fora, o de sempre
  const exemplo = (slug?: string) => exemplosDaEtapa('pagar', 'k', null, false, slug);
  assert.match(exemplo('doutor-hernia-salto'), /Vou conferir o comprovante e já te confirmo por aqui/);
  assert.match(exemplo(), /Vou conferir o comprovante e já te confirmo por aqui/);
  assert.doesNotMatch(exemplo(DENTRO), /já te confirmo|Vou conferir/);
  assert.match(exemplo(DENTRO), /Paciente: já fiz o pix\nSofia: Obrigada por avisar! 😊/);
  assert.doesNotMatch(exemplo(DENTRO), /Recebi|comprovante/, 'o paciente só avisou: nada de «recebi o comprovante» (não chegou nenhum)');

  // «posso pagar antes?» sem a forma perguntada (pix-depois-de-marcar.ts e o <confirmacao> do composer)
  assert.match(orientacaoPixDepoisSemSinal('doutor-hernia-tatui'), /diga que vai verificar com a equipe, chame resumir_lead_para_sdr dizendo que ele quer pagar antes pelo Pix \(para a promessa ficar registrada\)/);
  assert.match(orientacaoPixDepoisSemSinal(), /diga que vai verificar com a equipe, chame resumir_lead_para_sdr/);
  const pix = orientacaoPixDepoisSemSinal(DENTRO);
  assert.match(pix, /diga que vai pedir pra equipe responder \(sem prometer retorno nem prazo\), chame resumir_lead_para_sdr dizendo que ele quer pagar antes pelo Pix/);
  assert.doesNotMatch(pix, /vai verificar/);
  const composer = readFileSync(new URL('./prompt-composer.ts', import.meta.url), 'utf8');
  assert.match(composer, /\$\{fraseDaUnidade\(unit\.slug, 'pagar-antes-sem-oferta'\)\}/, 'o <confirmacao> lê a frase da unidade');

  // <confirmacao>: sem endereço cadastrado e sem chave Pix nas fontes, a IA não diz que «a equipe confirma o endereço» nem que «a equipe envia a chave»
  assert.match(fraseDaUnidade('doutor-hernia-salto', 'endereco-faltando'), /diga que a equipe confirma o endereço/);
  assert.match(fraseDaUnidade('doutor-hernia-salto', 'chave-pix-faltando'), /^A equipe envia a chave do PIX para garantir a vaga\.$/);
  assert.doesNotMatch(fraseDaUnidade(DENTRO, 'chave-pix-faltando'), /A equipe envia/);
  assert.match(composer, /fraseDaUnidade\(unit\.slug, 'endereco-faltando'\)/);
  assert.match(composer, /fraseDaUnidade\(unit\.slug, 'chave-pix-faltando'\)/);

  // confirmar_presenca sem a consulta confirmada: falha técnica não pausa (só se ele perguntar do dia/horário)
  const presenca = fraseDaUnidade(DENTRO, 'presenca-nao-confirmada');
  assert.match(presenca, /NÃO use pausar_ia por causa disso/);
  assert.doesNotMatch(presenca, /em seguida|confirma em/);
  assert.equal(fraseDaUnidade('doutor-hernia-salto', 'presenca-nao-confirmada'), 'Agradeça e diga que a equipe confirma em seguida.');

  // a escada de follow-up: o modelo é COPIADO para o banco quando a unidade aplica; dentro da regra a cópia nova sai sem «a equipe manda a chave em seguida»
  const preset = PRESETS.find((p) => p.steps.some((d) => d.intencao.includes('a equipe manda a chave em seguida')));
  assert.ok(preset, 'o modelo do Pix antecipado ainda tem a frase de antes (é o que sai para as unidades de fora)');
  assert.equal(passosDoPresetParaUnidade(preset.steps, 'doutor-hernia-salto'), preset.steps, 'fora da regra: a MESMA lista, sem copiar');
  assert.equal(passosDoPresetParaUnidade(preset.steps, undefined), preset.steps);
  assert.match(preset.steps[0]!.intencao, /Oficiais, NÃO escreva colchete nem lacuna: diga que a equipe manda a chave em seguida\. Diga que depois desse prazo vale o valor na clínica no dia/);
  const dentroPasso = passosDoPresetParaUnidade(preset.steps, DENTRO);
  assert.notEqual(dentroPasso, preset.steps);
  const textoDentro = JSON.stringify(dentroPasso);
  assert.doesNotMatch(textoDentro, /diga que a equipe manda a chave em seguida/);
  assert.match(textoDentro, /não diga que a equipe manda a chave nem prometa retorno ou prazo; deixe a chave desta mensagem de fora\. Diga que depois desse prazo/);
  assert.match(JSON.stringify(preset.steps), /a equipe manda a chave em seguida/, 'o modelo original NÃO foi mudado (nem o que a tela mostra fora da regra)');
  // texto JÁ gravado no banco (cópia antiga do modelo): trocado na hora de montar a mensagem, só nas unidades da regra — sem tocar no banco
  const gravado = preset.steps[0]!.intencao;
  assert.equal(intencaoSemPromessa(gravado, 'doutor-hernia-salto'), gravado);
  assert.equal(intencaoSemPromessa(gravado, undefined), gravado);
  assert.doesNotMatch(intencaoSemPromessa(gravado, DENTRO), /diga que a equipe manda a chave em seguida/);
  assert.equal(intencaoSemPromessa('texto sem a frase', DENTRO), 'texto sem a frase');
  assert.match(readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8'), /intencaoDoDegrau: intencaoSemPromessa\(intencaoDoDegrauParaAUnidade\(.*\), unit\.slug\)/, 'o follow-up troca o texto gravado ao montar a mensagem');
  const controller = readFileSync(new URL('../controllers/follow-up.controller.ts', import.meta.url), 'utf8');
  assert.equal((controller.match(/passosDoPresetParaUnidade\(/g) ?? []).length, 4, 'a tela (regra salva, modelo e a comparação do «editada») e a criação da regra passam pela unidade');

  // CRM: a pausar_ia que falhou não manda dizer «vai verificar»
  assert.match(fraseDaUnidade('doutor-hernia-salto', 'pausar-falhou'), /diga que vai verificar\./);
  assert.doesNotMatch(fraseDaUnidade(DENTRO, 'pausar-falhou'), /vai verificar|vai responder\.|retorno;/);
  assert.match(readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8'), /fraseDaUnidade\(unit\.slug, 'pausar-falhou'\)/);
  // «horário ocupado que talvez seja do paciente» sem o aviso à equipe: não promete «vai verificar»
  assert.doesNotMatch(fraseDaUnidade(DENTRO, 'agenda-sem-conferir-sem-aviso'), /vai verificar|atendente humano/);
  assert.match(fraseDaUnidade(DENTRO, 'agenda-sem-conferir-sem-aviso'), /passe a conversa para a equipe \(pausar_ia\)/);
});

test('«horário ocupado» é só o conflito de horário da franquia (409/422): 400/401/403, rede e 5xx não são «ocupado»', () => {
  for (const e of ['409: Horário indisponível', '422: data no passado', '400: Horário não disponível', '400: horário já ocupado']) assert.equal(recusaDeHorarioOcupado(e) && recusaCertaDaFranquia(e), true, e);
  for (const e of ['400: x', '400: dados inválidos', '400: Agendamento não pode ser cancelado', '401: token inválido', '403: sem permissão', '404: não encontrado', '408: x', '429: x', '500: x', '502: x', '?: timeout of 15000ms exceeded', '', 'socket hang up']) assert.equal(recusaDeHorarioOcupado(e), false, e);
  assert.equal(recusaDeHorarioOcupado(null), false);
  assert.equal(recusaDeHorarioOcupado(undefined), false);
});

test('rede: a tarefa «confirmar e responder» não faz a IA prometer à paciente (dentro); fora, «a equipe confirma» como sempre', () => {
  assert.equal(fraseDaUnidade('doutor-hernia-salto', 'rede-tarefa'), 'a rede é maior que esta lista, e a equipe confirma.');
  assert.match(fraseDaUnidade(DENTRO, 'rede-tarefa'), /a equipe vai responder à pergunta dele \(sem prometer retorno nem prazo a ele\)/);
});
