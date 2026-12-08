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
import { AVISO_DA_CONFIRMACAO_PADRAO, buildAgendarConsulta, buildConsultarHorarios, valorDaMarcacao } from './agenda-tools.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { feriadoNacional } from '../lib/feriados.js';
import { _depsDoCacheParaTeste, depositoNaMemoria } from '../lib/cache-agenda.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { _semearCrmParaTeste } from '../lib/crm-compartilhado.js';
import { legendaDoCartao } from '../lib/cartao-de-chegada.js';
import { composeSystemPrompt } from './prompt-composer.js';
import {
  confirmacaoDoTurno,
  confirmacaoPadraoDoTurno,
  diaEMesDaConfirmacao,
  esquecerConfirmacaoDoTurno,
  horaDaConfirmacaoPadrao,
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
    sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.',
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
  value: { findFirst: async () => ({ spineIdClient: 999 }), findUnique: async () => null, upsert: async () => ({}) },
  configurable: true,
});
Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { updateMany: async () => ({ count: 1 }), findFirst: async () => null }, configurable: true });

let seq = 100;
const spine = SpineService as unknown as Record<string, unknown>;
spine.searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
spine.createSchedule = async () => ({ ok: true, data: { idSchedule: ++seq } });
spine.cancelSchedule = async () => ({ ok: true });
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

test('unidade COM modelo: marcou → a ferramenta grava dia/hora/valor e o retorno manda responder só «Agendado ✔» (sem Pix, sem profissional)', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  const r = await agendar(atual).func({ idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 1 });
  assert.match(r, /^Consulta marcada para /, 'o início segue o que os vigias leem (RESPOSTA_QUE_MARCA)');
  assert.ok(r.includes(AVISO_DA_CONFIRMACAO_PADRAO), r);
  assert.doesNotMatch(r.replace(AVISO_DA_CONFIRMACAO_PADRAO, ''), /Atendimento com|Confirme ao paciente com EXATAMENTE|12\.345\.678|chave|antecipad|Pix/i, 'nada do texto de sempre (o aviso só PROÍBE essas coisas)');
  assert.deepEqual(confirmacaoDoTurno(traceId), { data: DIA, hora, valorReais: 350 }, 'na clínica = o valor do dia, lido das fontes');
  const final = confirmacaoPadraoDoTurno(atual, traceId);
  assert.equal(
    final,
    `Agendado ✔\nAvaliação: *${diaEMesDaConfirmacao(DIA)} às ${horaDaConfirmacaoPadrao(hora)}*\nValor: 350$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!`,
  );
});

test('o valor COMBINADO (antecipado, escrito nas fontes) vai na mensagem; um valor que ninguém escreveu nas fontes é ignorado', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  await agendar(atual).func({ idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'pix_antecipado', valorCombinado: 250, leadId: 1 });
  assert.equal(confirmacaoDoTurno(traceId)?.valorReais, 250);
  assert.match(confirmacaoPadraoDoTurno(atual, traceId) ?? '', /\nValor: 250\$\n/);

  traceId = `trace-${++traceN}`;
  const hora2 = await primeiroHorario(atual);
  await agendar(atual).func({ idClient: 9, data: DIA, hora: hora2, diaConfirmado: true, formaPagamento: 'na_clinica', valorCombinado: 99999, leadId: 1 });
  assert.equal(confirmacaoDoTurno(traceId)?.valorReais, null, 'valor que ninguém escreveu nas fontes não vale — e o do dia NÃO entra no lugar dele: a linha sai');
  assert.ok(!/Valor/.test(confirmacaoPadraoDoTurno(atual, traceId) ?? 'Valor'), 'sem a linha do valor');
});

test('valorDaMarcacao: nunca inventa — informado só se escrito nas fontes; senão a forma; senão o valor do dia; senão null', () => {
  const u = unidade();
  assert.equal(valorDaMarcacao(u, 'na_clinica', undefined), 350);
  assert.equal(valorDaMarcacao(u, 'pix_antecipado', undefined), 250);
  assert.equal(valorDaMarcacao(u, undefined, undefined), 350, 'forma não dita = valor do dia');
  assert.equal(valorDaMarcacao(u, 'na_clinica', 250), 250, 'combinado e escrito nas fontes');
  assert.equal(valorDaMarcacao(u, 'na_clinica', 180), null, '180 não está em lugar nenhum das fontes: nada de pôr o valor do dia no lugar');
  assert.equal(valorDaMarcacao(unidade({ sourceProdutos: 'Avaliação: R$\u00a0200 hoje.' }), undefined, 200), 200, 'espaço não separável depois do R$');
  const soDia = unidade({ acceptsAdvancePayment: false, sourceProdutos: 'Consulta: R$ 1.250,50 no dia.' });
  assert.equal(valorDaMarcacao(soDia, undefined, 1250.5), 1250.5);
  assert.equal(valorDaMarcacao(soDia, undefined, undefined), 1250.5);
  assert.equal(valorDaMarcacao(unidade({ sourceProdutos: 'Sem preço aqui.', systemPrompt: 'Nada.' }), 'na_clinica', 250), null);
});

test('remarcar e sessão NÃO usam o modelo (a avaliação é o que o modelo diz); a ferramenta segue como sempre', async () => {
  atual = unidade();
  const hora = await primeiroHorario(atual);
  const sessao = await agendar(atual).func({ idClient: 9, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', idCategory: 2, leadId: 1 });
  assert.equal(confirmacaoDoTurno(traceId), null, 'sessão (idCategory ≠ 1) não registra');
  assert.ok(legendaDoCartao({ clinicAddress: 'Rua X, 10', clinicMapUrl: 'https://maps.app.goo.gl/abc', confirmationTemplate: MODELO_TATUI }, traceId), 'e o cartão de chegada continua saindo');
  assert.match(sessao, /Confirme ao paciente com EXATAMENTE este dia da semana e data\./);
  assert.ok(!sessao.includes(AVISO_DA_CONFIRMACAO_PADRAO));
});

test('o parâmetro valorCombinado só existe na ferramenta de unidade com modelo', () => {
  assert.equal('valorCombinado' in agendar(unidade()).schema.shape, true);
  assert.equal('valorCombinado' in agendar(unidade({ confirmationTemplate: null })).schema.shape, false);
  assert.equal('valorCombinado' in agendar(unidade({ confirmationTemplate: MODELO_TATUI, sinalPixCentavos: 5000 })).schema.shape, false);
});

test('o grafo só troca a resposta quando houve marcação NESTE turno (traceId), e relê sem consumir', () => {
  const u = unidade();
  assert.equal(confirmacaoPadraoDoTurno(u, 'turno-sem-marcacao'), null);
  registrarConfirmacaoDoTurno('turno-x', { data: '2026-11-17', hora: '15:00', valorReais: 250 });
  assert.ok(confirmacaoPadraoDoTurno(u, 'turno-x'));
  assert.equal(confirmacaoPadraoDoTurno(u, 'turno-x'), confirmacaoPadraoDoTurno(u, 'turno-x'), 'idempotente: o nó pode rodar de novo no mesmo turno');
  assert.equal(confirmacaoPadraoDoTurno(unidade({ confirmationTemplate: null }), 'turno-x'), null, 'outra unidade (sem modelo) nunca recebe');
});

// ── (3) o prompt, o cartão de chegada e a ligação no grafo ──────────────────────────────────────────────────────

test('prompt: com modelo, a confirmação é SÓ o modelo; o formato de sempre sai', () => {
  const p = composeSystemPrompt({ unit: unidade() });
  assert.match(p, /QUANDO A AVALIAÇÃO FOR MARCADA COM SUCESSO, a confirmação tem UM modelo fixo/);
  assert.ok(p.includes('Agendado ✔\nAvaliação: *{dia e mês por extenso — ex.: 17 de novembro} às {hora — ex.: 15h ou 15h30}*\nValor: {valor combinado com o paciente — ex.: 250}$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí'));
  // o formato de sempre fica SÓ para remarcação e sessão (o código só troca a marcação nova da avaliação)
  assert.match(p, /QUANDO UMA REMARCAÇÃO OU SESSÃO FOR MARCADA COM SUCESSO \(nunca a avaliação nova/);
  assert.doesNotMatch(p, /QUANDO A CONSULTA FOR MARCADA COM SUCESSO, mande EXATAMENTE/);
});

test('REGRESSÃO — sem modelo (ou modelo inutilizável): o prompt é o de sempre, e o cartão de chegada continua saindo', () => {
  const sempre = composeSystemPrompt({ unit: unidade({ confirmationTemplate: null }) });
  assert.match(sempre, /QUANDO A CONSULTA FOR MARCADA COM SUCESSO, mande EXATAMENTE este formato/);
  assert.match(sempre, /✅ Agendamento confirmado, \{primeiro nome\}!/);
  assert.doesNotMatch(sempre, /UM modelo fixo/);
  for (const t of ['', '   ', 'Agendado {data}', 'Agendado {data} {hora} {medico}']) {
    assert.equal(composeSystemPrompt({ unit: unidade({ confirmationTemplate: t }) }), sempre, `modelo inutilizável «${t}» não muda nada`);
  }
  assert.equal(composeSystemPrompt({ unit: unidade({ confirmationTemplate: undefined }) }), sempre);
  // sinal por Pix e taxa de reserva: o modelo nem vale
  const comSinal = (t: string | null) => composeSystemPrompt({ unit: unidade({ confirmationTemplate: t, sinalPixCentavos: 5000 }) });
  assert.equal(comSinal(MODELO_TATUI), comSinal(null));

  const endereco = { clinicAddress: 'Rua X, 10', clinicMapUrl: 'https://maps.app.goo.gl/abc' };
  assert.ok(legendaDoCartao({ ...endereco, confirmationTemplate: null }), 'sem modelo: cartão como sempre');
  assert.equal(legendaDoCartao({ ...endereco }), legendaDoCartao({ ...endereco, confirmationTemplate: null }));
});

test('com modelo USADO neste turno o cartão de chegada (foto + endereço + «chega 15 minutos antes») NÃO sai: seria «algo além disto»', () => {
  const u = { clinicAddress: 'Rua X, 10', clinicMapUrl: 'https://maps.app.goo.gl/abc', confirmationTemplate: MODELO_TATUI };
  assert.ok(legendaDoCartao(u, 'turno-sem-modelo'), 'turno em que o modelo não foi usado (remarcação, sessão): o cartão de sempre');
  registrarConfirmacaoDoTurno('turno-do-cartao', { data: '2026-11-17', hora: '15:00', valorReais: 250 });
  assert.equal(legendaDoCartao(u, 'turno-do-cartao'), null);
  esquecerConfirmacaoDoTurno('turno-do-cartao');
  assert.ok(legendaDoCartao(u, 'turno-do-cartao'), 'cancelou/remarcou depois: a marcação do turno foi esquecida');
});

test('ligação no código: o grafo (Kommo) e a Sofia do Chatwoot trocam a resposta pelo modelo', () => {
  const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(graph, /const confirmacaoFixa = confirmacaoPadraoDoTurno\(unit, recorder\.traceId\);/);
  assert.match(graph, /response\.content = confirmacaoFixa;\s+guard\.text = confirmacaoFixa;/);
  assert.match(graph, /!passouPorSinal && !respostaFixa && !candidatoNoTurno/, 'aviso urgente e recados fixos do código não são trocados');
  const chatwoot = readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8');
  assert.match(chatwoot, /confirmacaoPadraoDoTurno\(p\.unit, recorder\.traceId\) \?\?/);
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
    console.log(`\n--- ${slug} ---\n${msg}\n`);
  }
});
