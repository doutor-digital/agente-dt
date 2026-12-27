/**
 * REMARCAÇÃO em Boa Vista (decisão do João, 26/12/2026): «na remarcação vale o sinal que o paciente já pagou; a Sofia NÃO pede outro Pix». Sinal pago e ainda não gasto = comprovante lido e ACEITO pelo código +
 * a consulta que ele pagou foi desmarcada/cancelada (não realizada). Gasto (atendido) = a consulta nova pede a taxa. Faltou = equipe.
 *
 * Todos os cenários são montados como o grafo os monta: o HISTÓRICO (leituras guardadas + respostas das ferramentas), o CARTÃO e a CONSULTA (`calcularEtapa`) e o BANCO do E2E (de mentira); nada de `sinalAceito: true`
 * escrito à mão. A ferramenta `agendar_consulta` é a de verdade (a trava + os ganchos + o registro do E2E): prova que ela ACEITA a marcação quando o texto diz «vale». Dados fictícios.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { criarGanchosDaTaxa, criarRegistroNoBanco, type BancoDeComprovantes } from './comprovante-da-taxa.js';
import { marcarRecebimento, travarAgendamentoPorComprovante, turnoDoComprovante, type TurnoDoComprovante } from './confirmacao-so-com-crm.js';
import { analisarConversa, referenciaDaLeitura, type DadosDoComprovante, type LeituraGuardada, type MensagemDaConversa } from '../lib/comprovante-pix.js';
import { calcularEtapa, textoDaEtapaNoPrompt, type EntradaDaEtapa, type MensagemSimples } from './etapa-da-conversa.js';
import { jeitoDaConversa, situacaoDaTaxa } from './conversa-direta.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { provaDoSinalDaConversa, sinalReaproveitavel, type LinhaDoE2E } from './sinal-reaproveitavel.js';
import type { Unit } from '@prisma/client';

const CNPJ = '49.485.277/0001-40';
const TITULAR = 'Bensag Fisioterapia Ltda';
const E2E = 'E60746948202612201730abc123XYZ09';
const PAGOU_EM = Date.parse('2026-12-20T17:35:00Z');
const AGORA = Date.parse('2026-12-27T13:00:00Z'); // 7 dias depois: o comprovante passou das 48 h
const AGORA_LOCAL = '2026-12-27T09:00';
const UNIT = { id: 'u-bv', slug: 'doutor-hernia-boa-vista' };
const LEAD = 28_900_100;
const BV = 'doutor-hernia-boa-vista';
const CONSULTA_PAGA = '2026-12-29T15:30'; // a consulta que o sinal pagou (e que foi desmarcada)
const OPCOES = { exigePagamento: true, taxaEsperada: 100, pixKey: CNPJ, pixHolder: TITULAR };

const dados = (extra: Partial<DadosDoComprovante> = {}): DadosDoComprovante => ({
  tipo: 'pix', valor: 100, dataHora: '2026-12-20T14:30', favorecidoNome: 'BENSAG FISIOTERAPIA LTDA', favorecidoDocumento: CNPJ, pagadorNome: 'Raimundo Souza',
  bancoPagador: 'Bradesco', bancoRecebedor: 'Banco Inter', idTransacao: E2E, sinaisDeEdicao: '', pareceAutentico: true, motivoAutenticidade: 'sem sinais', ...extra,
});
const LEITURAS = new Map<string, LeituraGuardada>();
const fala = (d: DadosDoComprovante | null, em = PAGOU_EM) => {
  const id = randomUUID();
  LEITURAS.set(id, { dados: d, recebidoEm: em });
  return marcarRecebimento(`[imagem do cliente]: COMPROVANTE: Pix de R$ 100,00 ${referenciaDaLeitura(id)}`, new Date(em));
};
const humano = (texto: string): MensagemDaConversa => ({ tipo: 'human', texto });
const ia = (texto: string): MensagemDaConversa => ({ tipo: 'ai', texto });
const ferramenta = (texto: string): MensagemDaConversa => ({ tipo: 'tool', texto });

/** pagou, marcou, desmarcou (a Sofia cancelou) e agora escolhe outro horário */
const PAGOU_MARCOU_DESMARCOU = (): MensagemDaConversa[] => [
  humano('quero marcar'),
  ia('Tenho terça, 29/12, às 15h30. A taxa é R$ 100 no Pix.'),
  humano(fala(dados())),
  ferramenta('Consulta marcada para terça-feira, 29/12/2026, às 15:30. Atendimento com Fulano.'),
  humano('preciso desmarcar'),
  ferramenta('Consulta de terça-feira, 29/12/2026, às 15:30 cancelada.'),
  ia('Desmarquei. Quer outro horário? Tenho quinta, 31/12, às 9h ou às 14h.'),
  humano('quinta 9h'),
];

const paraEtapa = (mensagens: MensagemDaConversa[], extra: Partial<EntradaDaEtapa> = {}) =>
  calcularEtapa({
    mensagens: mensagens as unknown as MensagemSimples[],
    consultaDeHorarios: null,
    agora: new Date(AGORA),
    agoraLocal: AGORA_LOCAL,
    cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: CONSULTA_PAGA, etapaDoCartao: 'Desmarcou' },
    consultaMarcada: { quando: CONSULTA_PAGA, estado: 'cancelada' },
    ...extra,
  });

function bancoDeMentira(linhasIniciais: Array<Record<string, unknown>> = []): { db: BancoDeComprovantes; linhas: Array<Record<string, unknown>> } {
  const linhas: Array<Record<string, unknown>> = [...linhasIniciais];
  const db = {
    comprovantePixUsado: {
      findMany: async ({ where }: { where: { e2e: { startsWith: string }; valorCentavos: number } }) => linhas.filter((l) => String(l.e2e).startsWith(where.e2e.startsWith) && l.valorCentavos === where.valorCentavos),
      findUnique: async ({ where }: { where: { e2e: string } }) => linhas.find((l) => l.e2e === where.e2e) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (linhas.some((l) => l.e2e === data.e2e)) throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'teste' });
        linhas.push({ idSchedule: null, consultaEm: null, ...data });
        return data;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const alvo = linhas.filter((x) => Object.entries(where).every(([k, v]) => x[k] === v));
        for (const l of alvo) Object.assign(l, data);
        return { count: alvo.length };
      },
    },
  } as unknown as BancoDeComprovantes;
  return { db, linhas };
}
const LINHA_DO_SINAL = (extra: Record<string, unknown> = {}) => ({ e2e: E2E.toUpperCase(), unitId: UNIT.id, kommoLeadId: LEAD, valorCentavos: 10000, favorecido: TITULAR, idSchedule: 777, consultaEm: CONSULTA_PAGA, ...extra });

/** O turno como o GRAFO o monta: etapa (cartão + consulta) → prova do sinal (histórico + banco) → análise do comprovante. */
async function turnoDoGrafo(mensagens: MensagemDaConversa[], banco: ReturnType<typeof bancoDeMentira>, etapaExtra: Partial<EntradaDaEtapa> = {}) {
  const etapa = paraEtapa(mensagens, etapaExtra);
  const registro = criarRegistroNoBanco(banco.db);
  const reuso = await provaDoSinalDaConversa({
    ativa: true,
    mensagens,
    leituras: LEITURAS,
    contexto: etapa.contextoDoSinal,
    linhaDoE2E: async (e2e) => (await registro.linhaDoE2E!(e2e)) as LinhaDoE2E | null,
    unitId: UNIT.id,
    leadId: LEAD,
  });
  const turno: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean } = {
    ...turnoDoComprovante(mensagens.filter((m) => m.tipo === 'human').map((m) => m.texto), false, AGORA),
    analise: analisarConversa(mensagens, { taxa: 100, pixKey: CNPJ, pixHolder: TITULAR, agora: AGORA }, LEITURAS, reuso ? { e2e: reuso.e2e } : undefined),
    reuso: reuso ?? undefined,
  };
  return { etapa, reuso, turno, registro };
}

function ferramentaDeMarcar(mensagens: MensagemDaConversa[], banco: ReturnType<typeof bancoDeMentira>, turno: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean }) {
  const chamadas: Array<Record<string, unknown>> = [];
  const passos: Array<{ title: string }> = [];
  const recorder = { step: async (p: never) => void passos.push(p) } as never;
  const kommo = { getLead: async () => ({ name: 'Raimundo (cartão)', responsible_user_id: 7 }), createTask: async () => ({ id: 1 }) };
  const dedupe = { avisoRecente: async () => false, marcarAviso: async () => undefined } as never;
  const ganchos = criarGanchosDaTaxa({
    unit: UNIT, leadId: LEAD, kommo: kommo as never, recorder, turno, registro: criarRegistroNoBanco(banco.db), lerIdDaConsulta: async () => 888, alertar: async () => undefined,
    abrirTarefa: (a) => import('./confirmacao-so-com-crm.js').then((m) => m.abrirTarefaParaEquipe({ ...a, dedupe })),
  });
  const agendar = new DynamicStructuredTool({
    name: 'agendar_consulta', description: 'teste', schema: z.object({ data: z.string(), hora: z.string() }),
    func: async (args) => {
      chamadas.push(args as Record<string, unknown>);
      return 'Consulta marcada para quinta-feira, 31/12/2026, às 09:00. Atendimento com Fulano.';
    },
  });
  const [tool] = travarAgendamentoPorComprovante([agendar], turno, recorder, { ...OPCOES, ganchos });
  void mensagens;
  return { tool, chamadas, passos, chamar: async () => String(await tool.func({ data: '2026-12-31', hora: '09:00' } as never)) };
}

const unidade = (): Unit => ({ id: UNIT.id, slug: BV, name: 'Boa Vista', category: 'saude', spineEnabled: true, spineBookingRequiresPayment: true, acceptsAdvancePayment: true, pixKey: CNPJ, personaEmojis: [], handoffKeywords: [], collectNameEnabled: true, sourceProdutos: 'A CONSULTA: R$ 350 no total — R$ 100 antecipados e R$ 250 no dia.', systemPrompt: '' }) as unknown as Unit;
function ligada<T>(fn: () => T): T {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = BV;
  try { return fn(); } finally { if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS; else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes; }
}
/** O que o prompt recebe do grafo: o aceite do código e a falta do cartão (com «o aceito desta negociação vence a falta antiga»). */
const paraOPrompt = (etapa: ReturnType<typeof paraEtapa>, turno: TurnoDoComprovante) => ({
  sinalAceito: !!turno.analise?.aceito,
  faltouPassada: !!etapa.contextoDoSinal?.faltou && !(turno.analise?.aceito && !turno.analise.aceito.reaproveitado),
});
const etapaConfirmar = (etapa: ReturnType<typeof paraEtapa>, taxa: ReturnType<typeof paraOPrompt>, mensagens: MensagemDaConversa[], comRoteiro = false) => {
  const sit = situacaoDaTaxa(mensagens.map((m) => ({ papel: m.tipo === 'human' ? 'paciente' : 'ia', texto: m.texto })), CNPJ, AGORA_LOCAL, taxa);
  return textoDaEtapaNoPrompt({ ...etapa, etapa: 'confirmar', ...sit } as never, 'k', undefined, comRoteiro, undefined, BV, ligada(() => jeitoDaConversa(unidade())));
};

// ── o caso que TEM que funcionar: pagou, marcou, desmarcou e escolhe outro horário ──────────────────────

test('pagou, marcou, desmarcou e escolhe outro horário: o sinal VALE (a prova vem do histórico, do cartão, da consulta e do banco), o texto diz «vale» e agendar_consulta MARCA sem novo Pix', async () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const banco = bancoDeMentira([LINHA_DO_SINAL()]);
  const { etapa, reuso, turno } = await turnoDoGrafo(msgs, banco);
  assert.deepEqual(etapa.contextoDoSinal, { faltou: false, consultaCanceladaEm: CONSULTA_PAGA, ehPaciente: false, consultaPorVir: false });
  assert.deepEqual(reuso, { e2e: E2E.toUpperCase(), consultaEm: CONSULTA_PAGA });
  assert.equal(turno.analise?.aceito?.reaproveitado, true, 'o comprovante é de ANTES do cancelamento e tem mais de 48 h: só o reaproveitamento provado o aceita');
  // o texto: nenhuma taxa, nenhuma chave
  const taxa = paraOPrompt(etapa, turno);
  assert.deepEqual(taxa, { sinalAceito: true, faltouPassada: false });
  for (const comRoteiro of [true, false]) {
    const t = etapaConfirmar(etapa, taxa, msgs, comRoteiro);
    assert.match(t, /o sinal JÁ está pago[^]*NÃO peça outra taxa e NÃO mande a chave Pix/);
    assert.doesNotMatch(t, /passa a chave Pix da unidade|a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
    assert.doesNotMatch(t, /<exemplos_desta_etapa>/);
  }
  const lista = renderFaltaParaAgendar({ queixa: 'dor', cidade: 'Boa Vista', horario_escolhido: 'quinta 9h' }, { ...ligada(() => jeitoDaConversa(unidade())), ...situacaoDaTaxa([], CNPJ, AGORA_LOCAL, taxa) });
  assert.match(lista, /Você já tem tudo para marcar com o sinal já pago/);
  assert.doesNotMatch(lista, /pedir a taxa/);
  // a FERRAMENTA aceita o que o texto diz: marca, sem pedir pagamento, e a linha do E2E passa para a consulta nova
  const f = ferramentaDeMarcar(msgs, banco, turno);
  const r = await f.chamar();
  assert.match(r, /^Consulta marcada para/);
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0].pagoPorComprovante, true);
  assert.equal(banco.linhas.length, 1);
  assert.equal(banco.linhas[0].consultaEm, '2026-12-31T09:00', 'o E2E agora paga a consulta nova');
  // e o MESMO sinal não marca uma 2ª consulta enquanto a nova existe (a linha já não tem a data cancelada)
  const outra = await turnoDoGrafo(msgs, banco);
  assert.equal(outra.reuso, null);
});

test('a ferramenta RECUSA a nova consulta quando o sinal NÃO vale: consulta antiga atendida (gasta), sem desmarcar, comprovante de outro paciente ou linha de outra data', async () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  // (a) a consulta que o sinal pagou foi ATENDIDA: a franquia não diz «cancelada» e o cartão está em «Atendido»/paciente; a consulta cancelada que existe é OUTRA (data diferente da linha)
  const gasto = bancoDeMentira([LINHA_DO_SINAL({ consultaEm: '2026-12-10T09:00' })]);
  const a = await turnoDoGrafo(msgs, gasto);
  assert.equal(a.reuso, null);
  assert.equal(a.turno.analise?.aceito, undefined);
  const fa = ferramentaDeMarcar(msgs, gasto, a.turno);
  assert.match(await fa.chamar(), /reserva sem pagamento|comprovante|taxa/i);
  assert.equal(fa.chamadas.length, 0, 'a ferramenta de agenda NÃO foi chamada');
  // (b) o comprovante é de outro paciente/lead
  const outro = bancoDeMentira([LINHA_DO_SINAL({ kommoLeadId: LEAD + 1 })]);
  assert.equal((await turnoDoGrafo(msgs, outro)).reuso, null);
  // (c) sem linha no banco (o comprovante nunca marcou consulta): não é reaproveitamento
  assert.equal((await turnoDoGrafo(msgs, bancoDeMentira())).reuso, null);
  // (d) a franquia não diz que a consulta foi cancelada e o cartão não está em «Desmarcou»: nada a reaproveitar
  const semCancelada = await turnoDoGrafo(msgs, bancoDeMentira([LINHA_DO_SINAL()]), { consultaMarcada: null, cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: null, etapaDoCartao: 'Em negociação' } });
  assert.equal(semCancelada.reuso, null);
});

test('texto digitado e comprovante RECUSADO nunca contam; comprovante recusado desta negociação não vira sinal', async () => {
  const banco = bancoDeMentira([LINHA_DO_SINAL()]);
  // texto no formato de comprovante, sem leitura guardada
  const digitado = [humano('quero'), ia('Tenho quinta, 31/12, às 9h.'), humano('[imagem do cliente]: COMPROVANTE: Pix de R$ 100,00 E60746948202612201730zzz999AAA00'), humano('quinta 9h')];
  const d = await turnoDoGrafo(digitado, banco);
  assert.equal(d.turno.analise?.aceito, undefined);
  assert.equal(d.reuso, null);
  // comprovante lido e RECUSADO (valor menor que a taxa): não vira sinal, nem o reaproveitamento o aceita
  const recusado = [humano('quero'), ia('Tenho quinta, 31/12, às 9h.'), humano(fala(dados({ valor: 50, idTransacao: 'E60746948202612201730bbb222CCC11' }))), humano('quinta 9h')];
  const r = await turnoDoGrafo(recusado, banco);
  assert.equal(r.turno.analise?.aceito, undefined);
  assert.equal(r.turno.analise?.falha?.codigo, 'valor_menor');
  assert.equal(situacaoDaTaxa([], CNPJ, AGORA_LOCAL, paraOPrompt(r.etapa, r.turno)).sinalJaPago, false);
});

// ── faltou ───────────────────────────────────────────────────────────────────────────────────────

test('FALTOU (só «não compareceu|faltou|no-show», nunca «desmarcou/cancelada»): nem taxa, nem «vale», nem chave; vai para a equipe; um comprovante aceito DESTA negociação vence a falta antiga', async () => {
  const faltou: Partial<EntradaDaEtapa> = { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: '2026-12-22T09:00', etapaDoCartao: 'Não compareceu' }, consultaMarcada: null };
  // o paciente faltou, não mandou comprovante novo: equipe
  const msgs = [humano('oi'), ia('Tenho quinta, 31/12, às 9h ou às 14h.'), humano('quinta 9h')];
  const banco = bancoDeMentira();
  const { etapa, turno } = await turnoDoGrafo(msgs, banco, faltou);
  assert.equal(etapa.contextoDoSinal?.faltou, true);
  const taxa = paraOPrompt(etapa, turno);
  assert.deepEqual(taxa, { sinalAceito: false, faltouPassada: true });
  const t = etapaConfirmar(etapa, taxa, msgs);
  assert.match(t, /ele FALTOU à consulta anterior[^]*NÃO peça taxa, NÃO diga que vale o sinal antigo e NÃO mande a chave Pix[^]*passe para a equipe \(pausar_ia/);
  assert.doesNotMatch(t, /passa a chave Pix da unidade|sinal JÁ está pago/);
  const lista = renderFaltaParaAgendar({ queixa: 'dor', cidade: 'Boa Vista', horario_escolhido: 'quinta 9h' }, { ...ligada(() => jeitoDaConversa(unidade())), ...situacaoDaTaxa([], CNPJ, AGORA_LOCAL, taxa) });
  assert.match(lista, /Você já tem tudo para passar para a equipe/);
  // «desmarcou» NÃO é falta: o cartão em «Desmarcou» nunca marca `faltou`
  assert.equal(paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: '2026-12-22T09:00', etapaDoCartao: 'Desmarcou' }, consultaMarcada: null }).contextoDoSinal?.faltou, false);
  // faltou, mas MANDOU comprovante novo e o código o aceitou (desta negociação): o aceito vence a falta antiga
  const novoE2E = 'E60746948202612271000nnn111NNN11';
  const comNovo = [humano('oi'), ia('Tenho quinta, 31/12, às 9h ou às 14h. A taxa é R$ 100 no Pix.'), humano(fala(dados({ idTransacao: novoE2E, dataHora: '2026-12-27T07:00' }), AGORA - 3_600_000)), humano('quinta 9h')];
  const v = await turnoDoGrafo(comNovo, bancoDeMentira(), faltou);
  assert.ok(v.turno.analise?.aceito && !v.turno.analise.aceito.reaproveitado);
  assert.deepEqual(paraOPrompt(v.etapa, v.turno), { sinalAceito: true, faltouPassada: false });
});

// ── gasto, paciente, consulta por vir ───────────────────────────────────────────────────────────────

test('GASTO: a consulta paga foi atendida (nada cancelado) → a consulta nova pede a taxa; paciente em tratamento e quem já tem consulta por vir também não reaproveitam', async () => {
  const banco = bancoDeMentira([LINHA_DO_SINAL()]);
  const msgs = PAGOU_MARCOU_DESMARCOU();
  // atendida: a consulta marcada ficou no passado e a franquia a mostra normal (não cancelada); o cartão está em «Atendido»
  const atendida = await turnoDoGrafo(msgs, banco, { consultaMarcada: { quando: CONSULTA_PAGA, estado: 'confirmada' }, cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: CONSULTA_PAGA, etapaDoCartao: 'Atendido', ehPaciente: true } });
  assert.equal(atendida.reuso, null);
  const t = etapaConfirmar(atendida.etapa, paraOPrompt(atendida.etapa, atendida.turno), msgs);
  assert.match(t, /a PRÓXIMA mensagem é só sobre a taxa de agendamento|NÃO chame agendar_consulta antes do comprovante/);
  assert.doesNotMatch(t, /sinal JÁ está pago/);
  // paciente em tratamento (funil de tratamento/ganho) com consulta cancelada na linha: sem reaproveitamento
  assert.equal((await turnoDoGrafo(msgs, banco, { cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: CONSULTA_PAGA, etapaDoCartao: 'Desmarcou', ehPaciente: true } })).reuso, null);
});

test('sinalReaproveitavel: cada elo da cadeia é necessário (candidato, linha, data igual, mesmo paciente, sem falta, sem consulta por vir)', () => {
  const base = { e2eCandidato: E2E, linha: { unitId: UNIT.id, kommoLeadId: LEAD, consultaEm: CONSULTA_PAGA } as LinhaDoE2E, consultaCanceladaEm: CONSULTA_PAGA, faltouPassada: false, ehPaciente: false, temConsultaPorVir: false, unitId: UNIT.id, leadId: LEAD };
  assert.deepEqual(sinalReaproveitavel(base), { e2e: E2E, consultaEm: CONSULTA_PAGA });
  assert.ok(sinalReaproveitavel({ ...base, consultaCanceladaEm: '2026-12-29T15:30:00' }), 'segundos e fuso não contam, só a data e a hora');
  for (const quebra of [{ e2eCandidato: null }, { linha: null }, { consultaCanceladaEm: null }, { consultaCanceladaEm: '2026-12-30T15:30' }, { faltouPassada: true }, { ehPaciente: true }, { temConsultaPorVir: true }, { leadId: LEAD + 1 }, { unitId: 'u-outra' }]) {
    assert.equal(sinalReaproveitavel({ ...base, ...quebra } as never), null, JSON.stringify(quebra));
  }
});

// ── a trava do agendar_consulta para consulta NOVA não afrouxou ──────────────────────────────────

test('a trava para consulta NOVA continua igual: comprovante de antes de uma marcação, sem a prova do cancelamento, segue «de outra negociação» e a ferramenta recusa', async () => {
  // pagou, MARCOU (a consulta existe e vai acontecer) e agora quer OUTRA consulta: o comprovante é de outra negociação
  const msgs = [humano('quero'), ia('Tenho terça, 29/12, às 15h30.'), humano(fala(dados())), ferramenta('Consulta marcada para terça-feira, 29/12/2026, às 15:30. Atendimento com Fulano.'), humano('quero marcar outra pessoa também, quinta 9h')];
  const banco = bancoDeMentira([LINHA_DO_SINAL()]);
  const { turno, reuso } = await turnoDoGrafo(msgs, banco, { consultaMarcada: { quando: CONSULTA_PAGA, estado: 'confirmada' }, cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: CONSULTA_PAGA, etapaDoCartao: 'Agendado' } });
  assert.equal(reuso, null);
  assert.equal(turno.analise?.aceito, undefined);
  assert.equal(turno.analise?.deOutraNegociacao, 1);
  const f = ferramentaDeMarcar(msgs, banco, turno);
  await f.chamar();
  assert.equal(f.chamadas.length, 0);
  assert.equal(banco.linhas[0].consultaEm, CONSULTA_PAGA, 'a linha do E2E não mudou');
});

test('com a chave do valor DESLIGADA (ou fora de Boa Vista) nada é reaproveitado: a análise e o agendar_consulta ficam como eram', async () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const banco = bancoDeMentira([LINHA_DO_SINAL()]);
  const etapa = paraEtapa(msgs);
  const registro = criarRegistroNoBanco(banco.db);
  const prova = (ativa: boolean) => provaDoSinalDaConversa({ ativa, mensagens: msgs, leituras: LEITURAS, contexto: etapa.contextoDoSinal, linhaDoE2E: async (e2e) => (await registro.linhaDoE2E!(e2e)) as LinhaDoE2E | null, unitId: UNIT.id, leadId: LEAD });
  assert.ok(await prova(true));
  assert.equal(await prova(false), null);
  // sem a prova, a análise é a de sempre: o comprovante é «de outra negociação» e a trava recusa
  const analise = analisarConversa(msgs, { taxa: 100, pixKey: CNPJ, pixHolder: TITULAR, agora: AGORA }, LEITURAS);
  assert.equal(analise.aceito, undefined);
  assert.equal(analise.deOutraNegociacao, 1);
});
