/**
 * O SINAL JÁ PAGO em Boa Vista (decisão do João, 26/12/2026: «vale o que pagou») — versão simples (rodada 2 do #909). A remarcação COMUM (consulta ainda por vir) já funciona na main: `remarcar_consulta`
 * chama com `remarcando: true` e não pede taxa. O caso RARO (pagou, marcou, desmarcou e escolhe outro horário: o comprovante é «de outra negociação» e a trava recusa) NÃO ganha máquina de reaproveitamento: a Sofia
 * não pede outro Pix, não diz «vale» e não manda a chave; diz que a equipe vai conferir o sinal que ele já pagou e passa para a equipe. `agendar_consulta`, a análise do comprovante e o registro do E2E ficam como na main.
 *
 * Os cenários são montados como o grafo os monta: o HISTÓRICO (leituras guardadas + respostas das ferramentas), o CARTÃO e a CONSULTA da franquia (`calcularEtapa`) e a análise do código (`analisarConversa`). Dados fictícios.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { marcarRecebimento, travarAgendamentoPorComprovante, turnoDoComprovante, type TurnoDoComprovante } from './confirmacao-so-com-crm.js';
import { analisarConversa, referenciaDaLeitura, type DadosDoComprovante, type LeituraGuardada, type MensagemDaConversa } from '../lib/comprovante-pix.js';
import { calcularEtapa, textoDaEtapaNoPrompt, type EntradaDaEtapa, type ResultadoDaEtapa, type MensagemSimples } from './etapa-da-conversa.js';
import { CONVERSA_PADRAO, jeitoDaConversa, situacaoDaTaxa, taxaDoTurnoDaAnalise } from './conversa-direta.js';
import { renderFaltaParaAgendar } from './falta-para-agendar.js';
import { porQueNaoReservar } from './agenda-tools.js';
import type { Unit } from '@prisma/client';

const CNPJ = '49.485.277/0001-40';
const TITULAR = 'Bensag Fisioterapia Ltda';
const E2E = 'E60746948202612201730abc123XYZ09';
const PAGOU_EM = Date.parse('2026-12-20T17:35:00Z');
const AGORA = Date.parse('2026-12-27T13:00:00Z');
const AGORA_LOCAL = '2026-12-27T09:00';
const BV = 'doutor-hernia-boa-vista';
const CONSULTA_PAGA = '2026-12-29T15:30';
const OPCOES = { exigePagamento: true, taxaEsperada: 100, pixKey: CNPJ, pixHolder: TITULAR };

const dados = (): DadosDoComprovante => ({
  tipo: 'pix', valor: 100, dataHora: '2026-12-20T14:30', favorecidoNome: 'BENSAG FISIOTERAPIA LTDA', favorecidoDocumento: CNPJ, pagadorNome: 'Raimundo Souza',
  bancoPagador: 'Bradesco', bancoRecebedor: 'Banco Inter', idTransacao: E2E, sinaisDeEdicao: '', pareceAutentico: true, motivoAutenticidade: 'sem sinais',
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
const consultouAgenda = (): MensagemDaConversa => ({ tipo: 'tool', nome: 'consultar_horarios', texto: 'Horários CONFIRMADOS com a clínica em quinta-feira (2026-12-31): 09:00, 14:00.' }) as MensagemDaConversa;

/** pagou, marcou, desmarcou (a Sofia cancelou) e agora escolhe outro horário */
const PAGOU_MARCOU_DESMARCOU = (): MensagemDaConversa[] => [
  humano('quero marcar'),
  ia('Tenho terça, 29/12, às 15h30. A taxa é R$ 100 no Pix.'),
  humano(fala(dados())),
  ferramenta('Consulta marcada para terça-feira, 29/12/2026, às 15:30. Atendimento com Fulano.'),
  humano('preciso desmarcar'),
  ferramenta('Consulta de terça-feira, 29/12/2026, às 15:30 cancelada.'),
  consultouAgenda(),
  ia('Desmarquei. Quer outro horário? Tenho quinta, 31/12, às 9h ou às 14h.'),
  humano('quinta 9h'),
];

const paraEtapa = (mensagens: MensagemDaConversa[], extra: Partial<EntradaDaEtapa> = {}) =>
  calcularEtapa({
    mensagens: mensagens as unknown as MensagemSimples[], consultaDeHorarios: null, agora: new Date(AGORA), agoraLocal: AGORA_LOCAL,
    cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: CONSULTA_PAGA, etapaDoCartao: 'Desmarcou' },
    consultaMarcada: { quando: CONSULTA_PAGA, estado: 'cancelada' }, ...extra,
  });
const analise = (mensagens: MensagemDaConversa[]) => analisarConversa(mensagens, { taxa: 100, pixKey: CNPJ, pixHolder: TITULAR, agora: AGORA }, LEITURAS);

const unidade = (): Unit => ({ id: 'u-bv', slug: BV, name: 'Boa Vista', category: 'saude', spineEnabled: true, spineBookingRequiresPayment: true, acceptsAdvancePayment: true, pixKey: CNPJ, personaEmojis: [], handoffKeywords: [], collectNameEnabled: true, sourceProdutos: 'A CONSULTA: R$ 350 no total — R$ 100 antecipados e R$ 250 no dia.', systemPrompt: '' }) as unknown as Unit;
function ligada<T>(fn: () => T): T {
  const antes = process.env.PRECO_DEPOIS_DA_DOR_SLUGS;
  process.env.PRECO_DEPOIS_DA_DOR_SLUGS = BV;
  try { return fn(); } finally { if (antes === undefined) delete process.env.PRECO_DEPOIS_DA_DOR_SLUGS; else process.env.PRECO_DEPOIS_DA_DOR_SLUGS = antes; }
}
/** o texto da etapa como o grafo o monta: a etapa (cartão + consulta), a análise do código e a MESMA conta da taxa que o grafo usa */
function textoDa(mensagens: MensagemDaConversa[], etapaDe: ResultadoDaEtapa, forcarEtapa?: ResultadoDaEtapa['etapa']) {
  const taxa = taxaDoTurnoDaAnalise(analise(mensagens), !!etapaDe.faltou);
  const sit = situacaoDaTaxa(mensagens.map((m) => ({ papel: m.tipo === 'human' ? 'paciente' : 'ia', texto: m.texto })), CNPJ, AGORA_LOCAL, taxa);
  const etapa = { ...etapaDe, ...(forcarEtapa ? { etapa: forcarEtapa } : {}), ...sit } as ResultadoDaEtapa;
  return { taxa, sit, texto: (comRoteiro = false) => textoDaEtapaNoPrompt(etapa, 'k', undefined, comRoteiro, undefined, BV, ligada(() => jeitoDaConversa(unidade()))), etapa };
}
const SEM_VALE = /vale o sinal|vale pro novo horário|sinal que ele já pagou vale|o sinal vale/i;

// ── o caso raro: pagou, marcou, desmarcou e escolhe outro horário → equipe ───────────────────────────────────────────

test('pagou, marcou, desmarcou e escolhe outro horário: a análise do código recusa o comprovante como «de outra negociação»; a Sofia NÃO pede Pix, NÃO manda a chave, NÃO diz «vale»: a equipe confere e o caso passa para ela', () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const a = analise(msgs);
  assert.equal(a.aceito, undefined);
  assert.equal(a.deOutraNegociacao, 1, 'é o código que acha o comprovante de outra negociação, não o texto');
  const etapa = paraEtapa(msgs);
  assert.equal(etapa.etapa, 'confirmar');
  const c = textoDa(msgs, etapa);
  assert.deepEqual(c.taxa, { sinalDeOutraNegociacao: true, faltouPassada: false });
  for (const comRoteiro of [true, false]) {
    const t = c.texto(comRoteiro);
    assert.match(t, /ele JÁ pagou um sinal antes[^]*NÃO peça outra taxa, NÃO mande a chave Pix e NÃO diga que o sinal vale[^]*a equipe vai conferir o sinal que ele já pagou e passe para a equipe/);
    assert.doesNotMatch(t, /passa a chave Pix da unidade|a PRÓXIMA mensagem é só sobre a taxa de agendamento/);
    assert.doesNotMatch(t.replace(/NÃO diga que o sinal vale/, ''), SEM_VALE);
    assert.doesNotMatch(t, /<exemplos_desta_etapa>/);
  }
  const lista = renderFaltaParaAgendar({ queixa: 'dor', cidade: 'Boa Vista', horario_escolhido: 'quinta 9h' }, { ...ligada(() => jeitoDaConversa(unidade())), ...c.sit });
  assert.match(lista, /Você já tem tudo para passar para a equipe conferir o sinal já pago/);
  assert.doesNotMatch(lista, /pedir a taxa/);
});

test('o `agendar_consulta` fica IGUAL à main: a trava continua recusando a marcação do caso raro (nada de reaproveitamento, nada novo no registro do E2E)', async () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const turno: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean } = { ...turnoDoComprovante(msgs.filter((m) => m.tipo === 'human').map((m) => m.texto), false, AGORA), analise: analise(msgs) };
  const chamadas: unknown[] = [];
  const agendar = new DynamicStructuredTool({ name: 'agendar_consulta', description: 't', schema: z.object({ data: z.string(), hora: z.string() }), func: async (a) => { chamadas.push(a); return 'Consulta marcada para quinta-feira, 31/12/2026, às 09:00.'; } });
  const [tool] = travarAgendamentoPorComprovante([agendar], turno, { step: async () => undefined } as never, OPCOES);
  const r = String(await tool.func({ data: '2026-12-31', hora: '09:00' } as never));
  assert.doesNotMatch(r, /^Consulta marcada/);
  assert.equal(chamadas.length, 0, 'a ferramenta de agenda não foi chamada');
  // o módulo de análise e o registro do E2E não ganharam a opção de reaproveitar
  assert.equal(analisarConversa.length, 3);
});

test('a remarcação COMUM (consulta ainda por vir) segue sem taxa: `remarcar_consulta` chama com `remarcando` e o pedido de pagamento não existe', () => {
  assert.equal(porQueNaoReservar({ remarcando: true, taxaObrigatoria: true, pixDepois: false, semAntecipado: false } as never), null);
  // com consulta por vir a etapa é «agendado»: não é «confirmar» nem «oferecer», e o texto do sinal/falta nem entra
  const msgs = [humano('preciso mudar o dia'), ia('Claro! Qual dia fica melhor?')];
  const etapa = paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: '2027-01-05T09:00', etapaDoCartao: 'Agendado' }, consultaMarcada: { quando: '2027-01-05T09:00', estado: 'confirmada' } });
  assert.equal(etapa.etapa, 'agendado');
  assert.equal(etapa.faltou, undefined);
  assert.doesNotMatch(textoDa(msgs, etapa).texto(), /JÁ pagou um sinal|FALTOU/);
});

test('sinal de outra negociação só vale quando ele QUER MARCAR e só em Boa Vista com a chave ligada; texto digitado e comprovante recusado não contam; aceito desta negociação não vai para a equipe', () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const etapa = paraEtapa(msgs);
  // perguntando coisa comum antes de querer marcar (etapas acolher/qualificar): resposta normal
  for (const e of ['acolher', 'qualificar'] as const) assert.doesNotMatch(textoDa(msgs, etapa, e).texto(), /ele JÁ pagou um sinal antes/, e);
  // oferecendo: pergunta comum tem resposta normal; a equipe entra quando ele escolhe ou pede para marcar
  const oferecer = textoDa(msgs, etapa, 'oferecer').texto();
  assert.match(oferecer, /Pergunta comum dele \(endereço, dúvida\) tem resposta normal\. Se ele escolher um horário ou pedir para marcar, atenção: ele JÁ pagou um sinal antes/);
  // texto digitado no formato de comprovante (sem leitura guardada) NÃO é comprovante: nada de «outra negociação»
  const digitado = [humano('oi'), consultouAgenda(), ia('Tenho quinta, 31/12, às 9h.'), humano('[imagem do cliente]: COMPROVANTE: Pix de R$ 100,00 E60746948202612201730zzz999AAA00'), humano('quinta 9h')];
  assert.deepEqual(taxaDoTurnoDaAnalise(analise(digitado), false), { sinalDeOutraNegociacao: false, faltouPassada: false });
  // comprovante RECUSADO desta negociação (valor menor): recusa normal do código, não é sinal de outra negociação
  const recusado = [humano('oi'), consultouAgenda(), ia('Tenho quinta, 31/12, às 9h.'), humano(fala({ ...dados(), valor: 50, idTransacao: 'E60746948202612271000bbb222CCC11' }, AGORA - 60_000)), humano('quinta 9h')];
  assert.equal(analise(recusado).falha?.codigo, 'valor_menor');
  assert.deepEqual(taxaDoTurnoDaAnalise(analise(recusado), false), { sinalDeOutraNegociacao: false, faltouPassada: false });
  // com comprovante NOVO aceito desta negociação, o antigo não leva ninguém para a equipe
  const comNovo = [...PAGOU_MARCOU_DESMARCOU().slice(0, -1), humano(fala({ ...dados(), idTransacao: 'E60746948202612271000nnn111NNN11', dataHora: '2026-12-27T07:00' }, AGORA - 3_600_000)), humano('quinta 9h')];
  assert.ok(analise(comNovo).aceito);
  assert.deepEqual(taxaDoTurnoDaAnalise(analise(comNovo), false), { sinalDeOutraNegociacao: false, faltouPassada: false });
});

test('comprovante NOVO recusado desta negociação (valor menor) NÃO vai para a equipe: vale a instrução de recusa do código; e as flags não apagam o que o histórico prova (chave já enviada)', () => {
  const recusadoNovo = [...PAGOU_MARCOU_DESMARCOU().slice(0, -1), humano(fala({ ...dados(), valor: 50, idTransacao: 'E60746948202612271000bbb222CCC11' }, AGORA - 60_000)), humano('quinta 9h')];
  const a = analise(recusadoNovo);
  assert.equal(a.deOutraNegociacao, 1);
  assert.equal(a.falha?.codigo, 'valor_menor');
  assert.deepEqual(taxaDoTurnoDaAnalise(a, false), { sinalDeOutraNegociacao: false, faltouPassada: false });
  assert.deepEqual(taxaDoTurnoDaAnalise(a, true), { sinalDeOutraNegociacao: false, faltouPassada: false }, 'quem faltou e mandou comprovante recusado também segue a recusa');
  // a etapa decide: fora de oferecer/confirmar (ex.: pagar) as flags não valem; etapa desconhecida não corta
  const rara = analise(PAGOU_MARCOU_DESMARCOU());
  assert.deepEqual(taxaDoTurnoDaAnalise(rara, false, 'pagar'), { sinalDeOutraNegociacao: false, faltouPassada: false });
  assert.equal(taxaDoTurnoDaAnalise(rara, false, 'confirmar').sinalDeOutraNegociacao, true);
  assert.equal(taxaDoTurnoDaAnalise(rara, false, null).sinalDeOutraNegociacao, true);
  // a chave que a recepção já mandou continua provada no histórico mesmo com a flag do código
  const oferta = { papel: 'ia', texto: 'Tenho quinta, 31/12, às 9h ou às 14h.' };
  const comAChave = { papel: 'ia', texto: `Quinta, 31/12, às 9h. A chave Pix é ${CNPJ}.` };
  const sit = situacaoDaTaxa([oferta, { papel: 'paciente', texto: 'quinta 9h' }, comAChave], CNPJ, AGORA_LOCAL, { faltouPassada: true });
  assert.equal(sit.chavePixJaEnviada, true);
  assert.equal(sit.faltouPassada, true);
});

// ── faltou ───────────────────────────────────────────────────────────────────────────────────────

test('FALTOU: a falta do cartão E a da franquia («não compareceu», que a reconciliação devolve como estado `cancelada`) são FALTA, nunca cancelamento; só quando ele quer marcar vai para a equipe', () => {
  const msgs = [humano('oi'), consultouAgenda(), ia('Tenho quinta, 31/12, às 9h ou às 14h.'), humano('quinta 9h')];
  const doCartao = paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: '2026-12-22T09:00', etapaDoCartao: 'Não compareceu' }, consultaMarcada: null });
  const daFranquia = paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: null, etapaDoCartao: 'Agendado' }, consultaMarcada: { quando: '2026-12-22T09:00', estado: 'cancelada', faltou: true } });
  for (const [onde, etapa] of [['cartão', doCartao], ['franquia', daFranquia]] as const) {
    assert.equal(etapa.faltou, true, onde);
    const c = textoDa(msgs, etapa);
    assert.deepEqual(c.taxa, { sinalDeOutraNegociacao: false, faltouPassada: true }, onde);
    const t = c.texto();
    assert.match(t, /ele FALTOU à consulta anterior[^]*NÃO peça taxa, NÃO diga que vale o sinal antigo e NÃO mande a chave Pix[^]*passe para a equipe \(pausar_ia/, onde);
    assert.doesNotMatch(t, /passa a chave Pix da unidade|ele JÁ pagou um sinal antes/, onde);
  }
  // desmarcou/cancelada NÃO é falta
  assert.equal(paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: '2026-12-22T09:00', etapaDoCartao: 'Desmarcou' }, consultaMarcada: null }).faltou, undefined);
  assert.equal(paraEtapa(msgs, { consultaMarcada: { quando: '2026-12-22T09:00', estado: 'cancelada' } }).faltou, undefined);
  // «qual o endereço?» de quem faltou, ainda sem querer marcar (acolher/qualificar): resposta normal, sem equipe
  for (const e of ['acolher', 'qualificar'] as const) assert.doesNotMatch(textoDa([humano('qual o endereço?')], doCartao, e).texto(), /FALTOU/, e);
  // oferecendo: a pergunta comum tem resposta normal; a equipe só quando escolhe um horário ou pede para marcar
  assert.match(textoDa(msgs, doCartao, 'oferecer').texto(), /Pergunta comum dele \(endereço, dúvida\) tem resposta normal\. Se ele escolher um horário ou pedir para marcar, atenção: ele FALTOU/);
  // um comprovante aceito DESTA negociação vence a falta antiga
  const comNovo = [humano('oi'), consultouAgenda(), ia('Tenho quinta, 31/12, às 9h. A taxa é R$ 100.'), humano(fala({ ...dados(), idTransacao: 'E60746948202612271000nnn111NNN11', dataHora: '2026-12-27T07:00' }, AGORA - 3_600_000)), humano('quinta 9h')];
  assert.deepEqual(taxaDoTurnoDaAnalise(analise(comNovo), true), { sinalDeOutraNegociacao: false, faltouPassada: false });
  // a lista
  const lista = renderFaltaParaAgendar({ queixa: 'dor', cidade: 'Boa Vista', horario_escolhido: 'quinta 9h' }, { ...ligada(() => jeitoDaConversa(unidade())), ...textoDa(msgs, doCartao).sit });
  assert.match(lista, /Você já tem tudo para passar para a equipe: ele FALTOU/);
});

// ── chave desligada / outras unidades ─────────────────────────────────────────────────────────────────

test('chave desligada (e unidades sem a regra): nada disto aparece; a etapa «confirmar» é a da main', () => {
  const msgs = PAGOU_MARCOU_DESMARCOU();
  const c = textoDa(msgs, paraEtapa(msgs, { cartao: { jaAgendadoOuPaciente: false, consultaNoCartao: '2026-12-22T09:00', etapaDoCartao: 'Não compareceu' } }));
  const t = textoDaEtapaNoPrompt({ ...c.etapa, etapa: 'confirmar' } as ResultadoDaEtapa, 'k', undefined, false, undefined, BV, CONVERSA_PADRAO);
  assert.match(t, /junte o que falta \(nome, forma de pagamento\)/);
  assert.doesNotMatch(t, /FALTOU|JÁ pagou um sinal/);
});

test('nenhuma máquina de reaproveitamento sobrou no código (sinal-reaproveitavel, opção reuso, UPDATE novo do E2E)', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  assert.equal(existsSync(new URL('./sinal-reaproveitavel.ts', import.meta.url)), false);
  for (const [arq, proibido] of [
    ['../lib/comprovante-pix.ts', /reaproveit|reuso\s*[:?]/i],
    ['./comprovante-da-taxa.ts', /reaproveit/i],
    ['./graph.ts', /reaproveit|reuso\s*[:?]|sinal-reaproveitavel/i],
  ] as const) {
    assert.doesNotMatch(readFileSync(new URL(arq, import.meta.url), 'utf8'), proibido, arq);
  }
});
