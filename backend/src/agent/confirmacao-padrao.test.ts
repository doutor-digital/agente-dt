/**
 * Modelo fixo da mensagem de confirmação, por unidade (`units.confirmation_template`) — pedido da Dra. Luana (Salto e Tatuí, 07/12/2026):
 * «quando agendar, a mensagem é padronizada alterando somente dia, mês, hora e valor combinado».
 *
 * Prova, por ordem: (1) a montagem pura, com a mensagem EXATA de Tatuí e de Salto; (2) a ferramenta `agendar_consulta` grava o que o grafo usa
 * e devolve ao modelo um retorno sem resumo/Pix; (3) o valor nunca é inventado; (4) o prompt; (5) o cartão de chegada não sai;
 * (6) REGRESSÃO: unidade sem modelo (ou com modelo inutilizável) fica exatamente como antes.
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { SpineService } from '../services/spine.service.js';
import type { TraceRecorder } from './trace-recorder.js';
import { AgendaReconcileService } from '../services/agenda-reconcile.service.js';
import { reservaSemMarcar } from './reserva-sem-marcar.js';
import { validarResposta } from './validar-resposta.js';
import { detectarPromessa } from '../lib/prometeu-sem-marcar.js';
import { avisoDaConfirmacaoPadrao, buildAgendarConsulta, buildCancelarConsulta, buildConsultarHorarios } from './agenda-tools.js';
import { PRECOS_TATUI } from './fixtures/precos-salto-tatui.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { feriadoNacional } from '../lib/feriados.js';
import { _depsDoCacheParaTeste, depositoNaMemoria } from '../lib/cache-agenda.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { _semearCrmParaTeste } from '../lib/crm-compartilhado.js';
import { legendaDoCartao } from '../lib/cartao-de-chegada.js';
import { composeSystemPrompt } from './prompt-composer.js';
import {
  aplicarConfirmacaoNaSaida,
  confirmacaoAplicadaNoTurno,
  diaEMesDaConfirmacao,
  esquecerConfirmacaoDoTurno,
  horaDaConfirmacaoPadrao,
  marcarConfirmacaoAplicada,
  mensagemPadronizadaDoTurno,
  modeloDaConfirmacao,
  montarConfirmacao,
  registrarConfirmacaoDoTurno,
  valorDoModelo,
} from './confirmacao-padrao.js';

const TZ = 'America/Sao_Paulo';

/** O modelo que a Dra. Luana pediu, palavra por palavra (Tatuí). Salto troca só a linha do endereço. */
const MODELO_TATUI = `Agendado ✔
Avaliação: *{data} às {hora}*
Valor: {valor}$
Endereço: Rua Capitão Lisboa, 475 - Centro - Tatuí

Enviaremos uma mensagem de confirmação do seu horário, obrigada!`;
const MODELO_SALTO = MODELO_TATUI.replace('Rua Capitão Lisboa, 475 - Centro - Tatuí', 'Rua Barão do Rio Branco, 425 - Centro de Salto-SP');

// ── (1) a montagem pura ─────────────────────────────────────────────────────────────────────────────────────────

test('Tatuí: a mensagem sai EXATAMENTE no padrão pedido (17 de novembro às 15h, 250$)', () => {
  assert.equal(
    montarConfirmacao(MODELO_TATUI, { data: '2026-11-17', hora: '15:00', valorReais: 250 }),
    'Agendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 250$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!',
  );
});

test('Salto: igual, só o endereço muda — e hora com minutos sai «15h30», dia com zero sai sem zero', () => {
  assert.equal(
    montarConfirmacao(MODELO_SALTO, { data: '2026-12-05', hora: '09:30', valorReais: 250 }),
    'Agendado ✔\nAvaliação: *5 de dezembro às 9h30*\nValor: 250$\nEndereço: Rua Barão do Rio Branco, 425 - Centro de Salto-SP\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!',
  );
});

test('formatos: data, hora e valor', () => {
  assert.equal(diaEMesDaConfirmacao('2026-03-01'), '1 de março');
  assert.equal(diaEMesDaConfirmacao('2026-13-01'), null);
  assert.equal(diaEMesDaConfirmacao('17/11/2026'), null);
  assert.equal(horaDaConfirmacaoPadrao('15:00'), '15h');
  assert.equal(horaDaConfirmacaoPadrao('15:30'), '15h30');
  assert.equal(horaDaConfirmacaoPadrao('08:05'), '8h05');
  assert.equal(horaDaConfirmacaoPadrao('25:00'), null);
  assert.equal(valorDoModelo(250), '250');
  assert.equal(valorDoModelo(250.5), '250,50');
  assert.equal(valorDoModelo(0), null);
  assert.equal(valorDoModelo(Number.NaN), null);
});

test('sem valor confiável a LINHA do valor sai (nunca um número inventado); data inválida não monta nada', () => {
  const msg = montarConfirmacao(MODELO_TATUI, { data: '2026-11-17', hora: '15:00', valorReais: null });
  assert.ok(msg && !msg.includes('Valor') && !msg.includes('{') && !msg.includes('$'), String(msg));
  assert.match(msg!, /^Agendado ✔\nAvaliação: \*17 de novembro às 15h\*\nEndereço: /);
  assert.equal(montarConfirmacao(MODELO_TATUI, { data: 'amanhã', hora: '15:00', valorReais: 250 }), null);
});

test('modelo inutilizável é ignorado: sem {data}/{hora}, marcador desconhecido, vazio, sinal por Pix, taxa de reserva', () => {
  assert.equal(modeloDaConfirmacao({ confirmationTemplate: MODELO_TATUI }), MODELO_TATUI);
  assert.equal(modeloDaConfirmacao({ confirmationTemplate: `\r\n${MODELO_TATUI.replace(/\n/g, '\r\n')}\r\n` }), MODELO_TATUI, 'CRLF e bordas normalizados');
  for (const t of [null, undefined, '', '   ', 'Agendado ✔ {data}', 'Às {hora}', 'Agendado {data} {hora} com {profissional}', '{data} {hora} {}', 'Avaliação: {data} às {hora} — {valor}$']) {
    assert.equal(modeloDaConfirmacao({ confirmationTemplate: t }), null, String(t));
  }
  assert.equal(modeloDaConfirmacao(null), null);
  // o Pix do sinal / da taxa precisa ir na mensagem: o modelo «sem Pix» nunca vale nessas unidades
  assert.equal(modeloDaConfirmacao({ confirmationTemplate: MODELO_TATUI, sinalPixCentavos: 5000 }), null);
  assert.equal(modeloDaConfirmacao({ confirmationTemplate: MODELO_TATUI, spineBookingRequiresPayment: true }), null);
});

// ── (2) a ferramenta ───────────────────────────────────────────────────────────────────────────────────────────

function unidade(over: Record<string, unknown> = {}): Unit {
  return {
    id: 'u-tatui',
    slug: 'doutor-hernia-tatui',
    name: 'Doutor Hérnia Tatuí',
    category: 'saude',
    spineEnabled: true,
    spineToken: 'tok',
    spineAiPaused: false,
    spineBookingRequiresPayment: false,
    acceptsAdvancePayment: true,
    spineTimezone: TZ,
    businessHoursTimezone: TZ,
    spineAgendaStart: '08:00',
    spineAgendaEnd: '18:00',
    spineLunchStart: '12:00',
    spineLunchEnd: '13:00',
    spineAgendaDays: [0, 1, 2, 3, 4, 5, 6],
    spineSlotMinutes: 60,
    spineDayHours: null,
    spineStaffPorTurno: null,
    pixKey: '12.345.678/0001-90',
    pixHolder: 'Clinica Tatui LTDA',
    clinicAddress: 'Rua Capitão Lisboa, 475 - Centro - Tatuí',
    // o texto de preços REAL de Tatuí (fixtures/precos-salto-tatui.ts): 250 no dia, 200 antecipado
    sourceProdutos: PRECOS_TATUI,
    sinalPixCentavos: null,
    professionalTitle: null,
    confirmationTemplate: MODELO_TATUI,
    ...over,
  } as unknown as Unit;
}

function diaDeTeste(): string {
  let t = Date.now() + 5 * 86_400_000;
  while (feriadoNacional(agoraLocalISO(TZ, new Date(t)).slice(0, 10))) t += 86_400_000;
  return agoraLocalISO(TZ, new Date(t)).slice(0, 10);
}
const DIA = diaDeTeste();

let atual: Unit = unidade();
Object.defineProperty(prisma, 'unit', { value: { findUnique: async () => atual }, configurable: true });
Object.defineProperty(prisma, 'spineLeadLink', {
  value: { findFirst: async () => ({ spineIdClient: 999 }), findUnique: async () => null, upsert: async () => ({}), updateMany: async () => ({ count: 1 }) },
  configurable: true,
});
Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { updateMany: async () => ({ count: 1 }), findFirst: async () => null }, configurable: true });

let seq = 100;
const spine = SpineService as unknown as Record<string, unknown>;
spine.searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
let cancelaDa = true;
spine.cancelSchedule = async () => (cancelaDa ? { ok: true } : { ok: false, error: 'franquia recusou' });
let criaDa = true;
spine.createSchedule = async () => (criaDa ? { ok: true, data: { idSchedule: ++seq } } : { ok: false, error: 'horário ocupado' });
let temConsulta = false; // só o teste de cancelar tem consulta no cartão; nos de marcar o paciente não tem (senão a ferramenta recusa a 2ª)
(AgendaReconcileService as unknown as Record<string, unknown>).consultaDoLead = async () => (temConsulta ? { idSchedule: 55, quando: `${DIA}T09:00`, estado: 'confirmada' } : null);
spine.getClient = async () => ({ ok: true, data: { client: { idClient: 9, name: 'Maria Teste', whatsapp: null, schedules: [] } } });

let traceN = 0;
let traceId = 'trace-0';
const passos: Array<{ title: string; payload?: unknown }> = [];
const recorder = {
  get traceId() {
    return traceId;
  },
  step: async (s: { title: string; payload?: unknown }) => {
    passos.push(s);
  },
} as unknown as TraceRecorder;

beforeEach(() => {
  traceId = `trace-${++traceN}`;
  cancelaDa = true;
  criaDa = true;
  temConsulta = false;
  passos.length = 0;
  _depsDoCacheParaTeste({ deposito: depositoNaMemoria(), env: {}, registrar: () => undefined });
  _semearCrmParaTeste([]);
  _semearParaTeste([]);
});
after(() => {
  _depsDoCacheParaTeste();
  _semearParaTeste([]);
});

type Func = { func: (a: unknown) => Promise<string>; description: string; schema: { shape: Record<string, unknown> } };
const agendar = (u: Unit) => buildAgendarConsulta({ unit: u, recorder }) as unknown as Func;

async function primeiroHorario(u: Unit): Promise<string> {
  const consultar = buildConsultarHorarios({ unit: u, recorder, estado: { consultou: false } }) as unknown as Func;
  const texto = await consultar.func({ data: DIA, leadId: 1 });
  const h = /\(\d{4}-\d{2}-\d{2}\): ([\d:, ]+)\./.exec(texto)?.[1].split(', ')[0];
  assert.ok(h, `a grade devolveu horários: ${texto}`);
  return h;
}


const msgDe = (valor: string | null, dia = DIA, hora = '08:00') =>
  `Agendado ✔\nAvaliação: *${diaEMesDaConfirmacao(dia)} às ${horaDaConfirmacaoPadrao(hora)}*\n${valor ? `Valor: ${valor}$\n` : ''}Endereço: Rua Capitão Lisboa, 475 - Centro - Tatuí\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!`;

test('FERRAMENTA: marcou → devolve a mensagem JÁ MONTADA e manda copiar exatamente (sem Pix, sem profissional) — e a registra para o grafo', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  const r = await agendar(atual).func({ idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 });
  const esperada = msgDe('250', DIA, hora);
  assert.match(r, /^Consulta marcada para /, 'o início segue o que os vigias leem (RESPOSTA_QUE_MARCA)');
  assert.ok(r.includes(avisoDaConfirmacaoPadrao(esperada)), r);
  assert.ok(r.includes(`---\n${esperada}\n---`), 'a mensagem inteira vai no retorno, para o modelo copiar');
  assert.doesNotMatch(r, /Atendimento com|Confirme ao paciente com EXATAMENTE|12\.345\.678/i, 'nada do texto de sempre');
  assert.equal(mensagemPadronizadaDoTurno(traceId), esperada);
});

test('FERRAMENTA, texto de preços REAL de Tatuí: o valor segue a forma — Pix antecipado = 200, na clínica = 250, na clínica com 200 informado = linha do valor SAI', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  await agendar(atual).func({ idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'pix_antecipado', leadId: 1 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe('200', DIA, hora), 'antecipado sem valor informado: 200 (o #643 mandava 250)');

  traceId = `trace-${++traceN}`;
  const hora2 = await primeiroHorario(atual);
  await agendar(atual).func({ idClient: 9, data: DIA, hora: hora2, diaConfirmado: true, formaPagamento: 'na_clinica', valorCombinado: 200, leadId: 1 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe(null, DIA, hora2), 'na clínica com 200 informado: o paciente paga 250 — nunca «200$»');

  traceId = `trace-${++traceN}`;
  const hora3 = await primeiroHorario(atual);
  await agendar(atual).func({ idClient: 9, data: DIA, hora: hora3, diaConfirmado: true, formaPagamento: 'pix_antecipado', valorCombinado: 200, leadId: 1 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe('200', DIA, hora3));
});

test('CACHE DE 30 s: quem decide é a ferramenta (banco fresco), não a unidade em cache — modelo gravado há pouco, grafo ainda sem ele', async () => {
  atual = unidade(); // o banco JÁ tem o modelo
  const emCache = unidade({ confirmationTemplate: null }); // o contexto (cache) ainda não
  const hora = await primeiroHorario(atual);
  const r = await buildAgendarConsulta({ unit: emCache, recorder }).func(
    { idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 },
  ) as unknown as string;
  assert.ok(r.includes(`---\n${msgDe('250', DIA, hora)}\n---`), 'a ferramenta montou e mandou copiar');
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe('250', DIA, hora), 'o grafo troca/aplica pela mensagem registrada, sem olhar a unidade em cache');

  // o contrário: o banco já tirou o modelo, o cache ainda tem → nada é registrado, a confirmação é a de sempre
  traceId = `trace-${++traceN}`;
  atual = unidade({ confirmationTemplate: null });
  const hora2 = await primeiroHorario(atual);
  const r2 = await buildAgendarConsulta({ unit: unidade(), recorder }).func(
    { idClient: 9, data: DIA, hora: hora2, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 },
  ) as unknown as string;
  assert.equal(mensagemPadronizadaDoTurno(traceId), null);
  assert.match(r2, /Confirme ao paciente com EXATAMENTE este dia da semana e data\./);
});

test('remarcar e sessão NÃO usam o modelo; remarcar COM SUCESSO apaga a marcação anterior do turno, remarcar que FALHA não apaga', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  const base = { idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 };
  const sessao = await agendar(atual).func({ ...base, idCategory: 2 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), null, 'sessão (idCategory ≠ 1) não registra');
  assert.match(sessao, /Confirme ao paciente com EXATAMENTE este dia da semana e data\./);

  registrarConfirmacaoDoTurno(traceId, 'velha');
  criaDa = false;
  await agendar(atual).func({ ...base, remarcando: true });
  assert.equal(mensagemPadronizadaDoTurno(traceId), 'velha', 'a nova marcação FALHOU: a anterior segue valendo (a antiga continua na agenda)');
  criaDa = true;
  await agendar(atual).func({ ...base, remarcando: true });
  assert.equal(mensagemPadronizadaDoTurno(traceId), null, 'a nova marcação deu certo: o dia velho não pode sair');
});

test('SESSÃO marcada DEPOIS da avaliação no mesmo turno apaga a mensagem da avaliação (a resposta fala também da sessão)', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  const base = { idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 };
  await agendar(atual).func(base);
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe('250', DIA, hora), 'a avaliação registrou');
  criaDa = false;
  await agendar(atual).func({ ...base, idCategory: 2 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), msgDe('250', DIA, hora), 'a sessão FALHOU: a avaliação segue valendo');
  criaDa = true;
  await agendar(atual).func({ ...base, idCategory: 2 });
  assert.equal(mensagemPadronizadaDoTurno(traceId), null, 'a sessão deu certo: a resposta não pode virar só a mensagem da avaliação');
});

test('cancelar: só a pergunta, ou a franquia recusando, NÃO apaga a marcação do turno; cancelamento CONFIRMADO apaga', async () => {
  atual = unidade();
  temConsulta = true;
  const cancelar = () => buildCancelarConsulta({ unit: atual, recorder }) as unknown as Func;
  registrarConfirmacaoDoTurno(traceId, 'marcada neste turno');
  assert.match(await cancelar().func({ leadId: 1 }), /AINDA NÃO CANCELEI/);
  assert.equal(mensagemPadronizadaDoTurno(traceId), 'marcada neste turno', 'só perguntou');
  cancelaDa = false;
  assert.match(await cancelar().func({ leadId: 1, confirmado: true }), /Não consegui cancelar/);
  assert.equal(mensagemPadronizadaDoTurno(traceId), 'marcada neste turno', 'a franquia recusou: a consulta segue marcada');
  cancelaDa = true;
  assert.match(await cancelar().func({ leadId: 1, confirmado: true }), /cancelada/);
  assert.equal(mensagemPadronizadaDoTurno(traceId), null, 'cancelou de verdade: o dia velho não pode sair');
});

test('o parâmetro valorCombinado só existe na ferramenta de unidade com modelo', () => {
  assert.equal('valorCombinado' in agendar(unidade()).schema.shape, true);
  assert.equal('valorCombinado' in agendar(unidade({ confirmationTemplate: null })).schema.shape, false);
  assert.equal('valorCombinado' in agendar(unidade({ confirmationTemplate: MODELO_TATUI, sinalPixCentavos: 5000 })).schema.shape, false);
});

// ── (3) a rede de segurança do grafo e o cartão de chegada ─────────────────────────────────────────────────────

test('REDE DE SEGURANÇA: modelo copiou → fica; não copiou → troca; AVISO URGENTE → o aviso fica e a mensagem vai DEPOIS (data, hora e endereço chegam)', () => {
  const m = msgDe('250', '2026-11-17', '15:00');
  assert.deepEqual(aplicarConfirmacaoNaSaida(m, m, false), { texto: m, aplicada: true, como: 'ja-estava' });
  assert.deepEqual(aplicarConfirmacaoNaSaida(`Show!\n${m}`, m, true), { texto: `Show!\n\n${m}`, aplicada: true, como: 'anexada' }, 'urgente + já copiou: a mensagem aparece UMA vez');
  // Cópia com sobra em volta (resumo, profissional, chave Pix) ou com o cercado «---» não passa: a resposta vira só a mensagem.
  const comSobra = aplicarConfirmacaoNaSaida(`Perfeito! Seu profissional será X.\n${m}\nA chave Pix é 123.`, m, false);
  assert.deepEqual(comSobra, { texto: m, aplicada: true, como: 'trocada' });
  assert.deepEqual(aplicarConfirmacaoNaSaida(`---\n${m}\n---`, m, false), { texto: m, aplicada: true, como: 'trocada' }, 'o cercado «---» não chega ao paciente');
  const urgCerca = aplicarConfirmacaoNaSaida(`Procure o pronto-socorro.\n---\n${m}\n---`, m, true);
  assert.equal(urgCerca.texto, `Procure o pronto-socorro.\n\n${m}`);
  assert.equal(urgCerca.texto.split(m).length - 1, 1);
  assert.deepEqual(aplicarConfirmacaoNaSaida('Agendado ✔', m, false), { texto: m, aplicada: true, como: 'trocada' }, 'o caso do sênior: só «Agendado ✔»');
  const aviso = 'Pelo que você descreveu, procure um pronto-socorro agora.';
  const urgente = aplicarConfirmacaoNaSaida(aviso, m, true);
  assert.equal(urgente.como, 'anexada');
  assert.equal(urgente.texto, `${aviso}\n\n${m}`);
  assert.ok(urgente.texto.startsWith(aviso) && urgente.texto.includes('Endereço: Rua Capitão Lisboa'), 'aviso de segurança primeiro, e a confirmação completa depois');
});

test('TURNO URGENTE: a versão do próprio modelo para a confirmação não sai em dobro nem com valor conflitante', () => {
  const m = msgDe('250', '2026-11-17', '15:00');
  const aviso = 'Pelo que você descreveu, procure um pronto-socorro agora.';
  const conta = (t: string, trecho: string) => t.split(trecho).length - 1;
  // aviso + «Agendado ✔ … Valor: 200$» escrito pelo modelo (valor errado): sai o aviso e a mensagem CERTA, uma vez só
  const comValorErrado = `${aviso}\n\nAgendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 200$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí`;
  const a = aplicarConfirmacaoNaSaida(comValorErrado, m, true);
  assert.equal(a.como, 'anexada');
  assert.equal(a.texto, `${aviso}\n\n${m}`);
  assert.equal(conta(a.texto, 'Agendado ✔'), 1);
  assert.doesNotMatch(a.texto, /200\$/);
  // «Agendado ✔» sozinho depois do aviso
  assert.equal(aplicarConfirmacaoNaSaida(`${aviso}\nAgendado ✔`, m, true).texto, `${aviso}\n\n${m}`);
  // sem a linha do molde, mas com linhas de confirmação/valor/Pix soltas: saem
  const solto = aplicarConfirmacaoNaSaida(`${aviso}\nAvaliação: 17/11 às 15h\nValor: 200$\nA chave Pix é 123.`, m, true);
  assert.equal(solto.texto, `${aviso}\n\n${m}`);
  // o aviso escrito DEPOIS da confirmação do modelo (ou com «Pix» no meio da frase) não se perde
  const aposta = aplicarConfirmacaoNaSaida(`Agendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 200$\n\n${aviso}`, m, true);
  assert.equal(aposta.texto, `${aviso}\n\n${m}`);
  const comPix = 'Se a dor piorar, vá ao pronto-socorro — não precisa pagar nada agora, a chave Pix só vale depois.';
  assert.equal(aplicarConfirmacaoNaSaida(`${comPix}\nAgendado ✔`, m, true).texto, `${comPix}\n\n${m}`);
  assert.equal(aplicarConfirmacaoNaSaida(comPix, m, true).texto, `${comPix}\n\n${m}`, 'sem a linha do molde, uma frase de aviso que cita Pix no meio fica');
  // molde que começa vazio não corta o aviso na primeira linha em branco
  assert.equal(aplicarConfirmacaoNaSaida(`${aviso}\n\nOutra frase do aviso.`, `\nAgendado ✔`, true).texto, `${aviso}\n\nOutra frase do aviso.\n\n\nAgendado ✔`);
  // só a confirmação do modelo, sem aviso nenhum: vira só a mensagem certa
  assert.deepEqual(aplicarConfirmacaoNaSaida(comValorErrado.replace(`${aviso}\n\n`, ''), m, true), { texto: m, aplicada: true, como: 'trocada' });
});

test('PROMESSA: «Agendado ✔» escrito pelo modelo SEM marcar nada é promessa nas três travas (reservaSemMarcar do grafo, validarResposta, detectarPromessa)', () => {
  const sem = `Agendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 250$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!`;
  // 1) a função pura que o worker e a régua usam
  assert.equal(detectarPromessa(sem)?.forma, 'confirmacao-padronizada');
  assert.equal(detectarPromessa(`${sem}`.replace('Agendado ✔', 'Agendado ✔️'))?.forma, 'confirmacao-padronizada', 'com o seletor de emoji');
  assert.equal(detectarPromessa('Posso agendar para você. Qual horário prefere?'), null, 'conversa normal não é promessa');
  // 2) a trava do grafo
  assert.ok(reservaSemMarcar(sem, { marcouAgora: false, consultasValidas: [] }), 'sem marcação nenhuma: barra');
  assert.equal(reservaSemMarcar(sem, { marcouAgora: true, consultasValidas: [] }), null, 'agendar_consulta marcou neste turno: é verdade');
  assert.ok(reservaSemMarcar(sem, { marcouAgora: false, consultasValidas: ['2026-11-18T09:00'] }), 'há consulta, mas de OUTRO dia/hora: barra');
  assert.equal(reservaSemMarcar(sem, { marcouAgora: false, consultasValidas: ['2026-11-17T15:00'] }), null, 'a consulta que existe é exatamente esta');
  // o molde da unidade com outra primeira linha também vale
  assert.ok(reservaSemMarcar('Reservado!\nTudo certo com o seu horário.', { marcouAgora: false, primeiraLinhaDoModelo: 'Reservado!' }));
  assert.equal(reservaSemMarcar('Reservado!\nTudo certo com o seu horário.', { marcouAgora: false }), null, 'sem o molde da unidade, só «Agendado ✔» (e a linha «Avaliação: dia às hora») vale');
  // 3) a validação antes de enviar (Tatuí a tem ligada)
  const achados = validarResposta({
    texto: sem,
    fatos: null,
    resultadosDeFerramentas: [],
    falasDeFora: ['quero marcar'],
    prompt: '',
    unidade: { clinicAddress: 'Rua Capitão Lisboa, 475 - Centro - Tatuí' },
  });
  assert.ok(achados.some((x) => x.motivo === 'marcacao-sem-crm' && x.barra), JSON.stringify(achados.map((x) => x.motivo)));
});

test('CARTÃO DE CHEGADA: só some se a mensagem padronizada de fato foi ao paciente (rede de segurança aplicada)', () => {
  const u = { clinicAddress: 'Rua X, 10', clinicMapUrl: 'https://maps.app.goo.gl/abc' };
  assert.ok(legendaDoCartao(u, 'turno-sem-nada'), 'sem marcação padronizada: cartão como sempre');
  assert.ok(legendaDoCartao(u), 'sem traceId: como sempre');
  registrarConfirmacaoDoTurno('turno-cartao', msgDe('250'));
  assert.equal(confirmacaoAplicadaNoTurno('turno-cartao'), false);
  assert.ok(legendaDoCartao(u, 'turno-cartao'), 'registrada mas a troca NÃO aconteceu (aviso urgente sem copiar, recado fixo, passagem à equipe): o cartão SAI');
  marcarConfirmacaoAplicada('turno-cartao');
  assert.equal(legendaDoCartao(u, 'turno-cartao'), null, 'a mensagem foi ao paciente: sem cartão (seria «algo além disto»)');
  esquecerConfirmacaoDoTurno('turno-cartao');
  assert.ok(legendaDoCartao(u, 'turno-cartao'), 'cancelou/remarcou depois: cartão de sempre');
});

// ── (4) o prompt e a regressão ─────────────────────────────────────────────────────────────────────────────────

test('prompt: com modelo, a confirmação é SÓ o modelo; o formato de sempre fica só para remarcação e sessão', () => {
  const p = composeSystemPrompt({ unit: unidade() });
  assert.match(p, /QUANDO A AVALIAÇÃO FOR MARCADA COM SUCESSO, a confirmação tem UM modelo fixo/);
  assert.ok(p.includes('Agendado ✔\nAvaliação: *{dia e mês por extenso — ex.: 17 de novembro} às {hora — ex.: 15h ou 15h30}*\nValor: {valor combinado com o paciente — ex.: 250}$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí'));
  assert.match(p, /QUANDO UMA REMARCAÇÃO OU SESSÃO FOR MARCADA COM SUCESSO \(nunca a avaliação nova/);
  assert.doesNotMatch(p, /QUANDO A CONSULTA FOR MARCADA COM SUCESSO, mande EXATAMENTE/);
  assert.match(p, /passe-o em valorCombinado ao chamar agendar_consulta \(só um valor que está escrito nas\s+fontes da unidade\)/);
});

test('REGRESSÃO — sem modelo (ou modelo inutilizável): o prompt é o de sempre', () => {
  const sempre = composeSystemPrompt({ unit: unidade({ confirmationTemplate: null }) });
  assert.match(sempre, /QUANDO A CONSULTA FOR MARCADA COM SUCESSO, mande EXATAMENTE este formato/);
  assert.match(sempre, /✅ Agendamento confirmado, \{primeiro nome\}!/);
  assert.doesNotMatch(sempre, /UM modelo fixo/);
  for (const t of ['', '   ', 'Agendado {data}', 'Agendado {data} {hora} {medico}']) {
    assert.equal(composeSystemPrompt({ unit: unidade({ confirmationTemplate: t }) }), sempre, `modelo inutilizável «${t}» não muda nada`);
  }
  assert.equal(composeSystemPrompt({ unit: unidade({ confirmationTemplate: undefined }) }), sempre);
  const comSinal = (t: string | null) => composeSystemPrompt({ unit: unidade({ confirmationTemplate: t, sinalPixCentavos: 5000 }) });
  assert.equal(comSinal(MODELO_TATUI), comSinal(null), 'sinal por Pix: o modelo nem vale');
});

test('ligação no código: o grafo (Kommo) e a Sofia do Chatwoot usam a mensagem registrada; passagem à equipe e recado fixo não são trocados', () => {
  const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(graph, /const mensagemPadrao = mensagemPadronizadaDoTurno\(recorder\.traceId\);/);
  assert.match(graph, /if \(mensagemPadrao && !respostaFixa && !candidatoNoTurno && response\.content !== FALLBACK_LOOP_GUARDRAIL\)/);
  assert.match(graph, /aplicarConfirmacaoNaSaida\(guard\.text, mensagemPadrao, passouPorSinal\)/);
  assert.match(graph, /guard\.text = saida\.texto;/);
  // a trava de «prometeu sem marcar» do grafo e a validação antes de enviar recebem a 1ª linha do modelo da unidade
  assert.equal((graph.match(/primeiraLinhaDoModelo/g) ?? []).length >= 4, true, 'nas 3 chamadas de reservaSemMarcar e na entrada de validarResposta');
  const chatwoot = readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8');
  assert.match(chatwoot, /estado\.passouParaEquipe \? null : mensagemPadronizadaDoTurno\(recorder\.traceId\)/);
  assert.match(chatwoot, /legendaDoCartao\(p\.unit, recorder\.traceId\)/);
});

test('o script SQL (ops/sql) grava os modelos que o teste prova: a mensagem final de Salto e de Tatuí sai no padrão da Dra. Luana', () => {
  const sql = readFileSync(new URL('../../../ops/sql/2026-12-08-modelo-confirmacao-salto-tatui.sql', import.meta.url), 'utf8');
  const modelos = [...sql.matchAll(/\$modelo\$([\s\S]*?)\$modelo\$\s*where slug = '([^']+)'/g)].map((m) => ({ slug: m[2], modelo: m[1] }));
  assert.deepEqual(modelos.map((m) => m.slug).sort(), ['doutor-hernia-salto', 'doutor-hernia-tatui']);
  for (const { slug, modelo } of modelos) {
    assert.equal(modeloDaConfirmacao({ confirmationTemplate: modelo }), modelo, `${slug}: o modelo gravado vale`);
    const msg = montarConfirmacao(modelo, { data: '2026-11-17', hora: '15:00', valorReais: 250 });
    const endereco = slug === 'doutor-hernia-tatui' ? 'Rua Capitão Lisboa, 475 - Centro - Tatuí' : 'Rua Barão do Rio Branco, 425 - Centro de Salto-SP';
    assert.equal(
      msg,
      `Agendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 250$\nEndereço: ${endereco}\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!`,
    );
  }
});
