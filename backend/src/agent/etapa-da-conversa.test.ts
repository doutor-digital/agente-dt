/**
 * Etapa da conversa no estado (PR 4): o nó `situar` em tabela (histórico → etapa), o horário vencido, a trava de `agendar_consulta`,
 * os exemplos por chave determinística, o desenho do grafo (desligada = START → agent, sem superstep a mais) e a regra do `validar`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

import {
  ETAPAS,
  EXEMPLOS_DA_ETAPA,
  HORAS_ATE_VENCER,
  aceitouOHorario,
  blocoDaEtapa,
  calcularEtapa,
  exemplosDaEtapa,
  horasNoTexto,
  podeAgendar,
  textoDaEtapaNoPrompt,
  travarAgendamentoPelaEtapa,
  type EntradaDaEtapa,
  type MensagemSimples,
} from './etapa-da-conversa.js';
import { limiteDeRecursao } from './validar-antes-de-enviar.js';
import { validarResposta, type EntradaDaValidacao } from './validar-resposta.js';

const AGORA = new Date('2026-12-03T15:00:00Z');
const AGORA_LOCAL = '2026-12-03T12:00';
const H = (texto: string): MensagemSimples => ({ tipo: 'human', texto });
const A = (texto: string): MensagemSimples => ({ tipo: 'ai', texto });
const T = (nome: string, texto: string): MensagemSimples => ({ tipo: 'tool', nome, texto });
const CONSULTA = 'Horários CONFIRMADOS com a clínica em quinta (2026-12-10): 09:00, 10:30, 14:00.';
const MARCADA = 'Consulta marcada para quinta 10/12 às 10:30. Sinal Pix pendente.';
const SINAL = 'Pix do sinal de R$ 50,00 gerado. Copia e cola: 000201...';

function entrada(mensagens: MensagemSimples[], extra: Partial<EntradaDaEtapa> = {}): EntradaDaEtapa {
  return { mensagens, consultaDeHorarios: null, agora: AGORA, agoraLocal: AGORA_LOCAL, cartao: null, consultaMarcada: null, ...extra };
}
const consultadaHa = (horas: number, horarios = ['2026-12-10 09:00', '2026-12-10 10:30', '2026-12-10 14:00']) => ({
  em: new Date(AGORA.getTime() - horas * 3_600_000).toISOString(),
  horarios,
});

// ── situar: histórico → etapa ───────────────────────────────────────────────────────────────────────────────────────
const TABELA: Array<{ nome: string; e: EntradaDaEtapa; etapa: (typeof ETAPAS)[number]; velha?: boolean }> = [
  { nome: 'primeira mensagem, nada antes', e: entrada([H('oi, quero marcar')]), etapa: 'acolher' },
  { nome: 'já houve resposta da Sofia, agenda nunca consultada', e: entrada([H('oi'), A('Oi! Como posso te chamar?'), H('Rosa, dor no pescoço')]), etapa: 'qualificar' },
  {
    nome: 'agenda consultada há 1 h, paciente só pergunta o valor: oferecer',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00, 10:30 ou 14:00.'), H('e quanto custa?')], { consultaDeHorarios: consultadaHa(1) }),
    etapa: 'oferecer',
  },
  {
    nome: 'agenda fresca e o paciente cita uma hora oferecida: confirmar',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00, 10:30 ou 14:00.'), H('pode ser às 10h30')], { consultaDeHorarios: consultadaHa(1) }),
    etapa: 'confirmar',
  },
  {
    nome: 'hora que NÃO foi oferecida não confirma',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00, 10:30 ou 14:00.'), H('tem às 18h?')], { consultaDeHorarios: consultadaHa(1) }),
    etapa: 'oferecer',
  },
  {
    nome: 'agenda de 2 dias atrás e o paciente pergunta pelo horário: oferecer, VELHA',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00, 10:30 ou 14:00.'), H('Ainda tem aquele horário?')], { consultaDeHorarios: consultadaHa(48) }),
    etapa: 'oferecer',
    velha: true,
  },
  {
    nome: 'velha mesmo que ele cite a hora oferecida (ainda precisa reconsultar)',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho às 10:30.'), H('pode ser às 10:30')], { consultaDeHorarios: consultadaHa(30) }),
    etapa: 'oferecer',
    velha: true,
  },
  {
    nome: 'sem carimbo (thread de antes do PR): a idade é desconhecida, nada vence',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho às 10:30.'), H('Ainda tem?')]),
    etapa: 'oferecer',
    velha: false,
  },
  {
    nome: 'sinal gerado e nada marcado depois: pagar',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), H('10:30'), T('gerar_sinal_pix', SINAL), A('Mandei o Pix.'), H('feito')], { consultaDeHorarios: consultadaHa(1) }),
    etapa: 'pagar',
  },
  {
    nome: 'marcou neste atendimento: agendado',
    e: entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), T('agendar_consulta', MARCADA), A('Marcado!'), H('obrigado')], { consultaDeHorarios: consultadaHa(1) }),
    etapa: 'agendado',
  },
  {
    nome: 'marcou e depois cancelou: volta a oferecer',
    e: entrada(
      [H('quero marcar'), T('consultar_horarios', CONSULTA), T('agendar_consulta', MARCADA), T('cancelar_consulta', 'Consulta de quinta 10/12 cancelada.'), A('Cancelada.'), H('quero outro dia')],
      { consultaDeHorarios: consultadaHa(1) },
    ),
    etapa: 'oferecer',
  },
  {
    nome: 'consulta da franquia ainda por vir: agendado',
    e: entrada([H('oi'), A('Oi!'), H('que horas é minha consulta?')], { consultaMarcada: { quando: '2026-12-10T10:30', estado: 'confirmada' } }),
    etapa: 'agendado',
  },
  {
    nome: 'consulta da franquia já passou (mais de 4 h): pós-consulta',
    e: entrada([H('oi'), A('Oi!'), H('fui ontem')], { consultaMarcada: { quando: '2026-12-02T10:30', estado: 'confirmada' } }),
    etapa: 'pos_consulta',
  },
  {
    nome: 'consulta cancelada na franquia não conta',
    e: entrada([H('oi')], { consultaMarcada: { quando: '2026-12-10T10:30', estado: 'cancelada' } }),
    etapa: 'acolher',
  },
  {
    nome: 'cartão com consulta que passou: pós-consulta',
    e: entrada([H('oi'), A('Oi!'), H('voltei')], { cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: '2026-11-20T09:00' } }),
    etapa: 'pos_consulta',
  },
  {
    nome: 'cartão com consulta futura: agendado',
    e: entrada([H('oi'), A('Oi!'), H('ok')], { cartao: { jaAgendadoOuPaciente: true, consultaNoCartao: '2026-12-09T09:00' } }),
    etapa: 'agendado',
  },
  {
    nome: 'cartão diz paciente, sem data: paciente',
    e: entrada([H('oi'), A('Oi!'), H('tenho sessão hoje?')], { cartao: { jaAgendadoOuPaciente: true } }),
    etapa: 'paciente',
  },
];

for (const c of TABELA) {
  test(`situar: ${c.nome} → ${c.etapa}`, () => {
    const r = calcularEtapa(c.e);
    assert.equal(r.etapa, c.etapa, r.motivo);
    if (c.velha !== undefined) assert.equal(r.consultaVelha, c.velha);
    assert.ok(r.motivo.length > 0 && r.motivo.length < 120, 'o motivo vai para o rastro: curto');
    assert.doesNotMatch(r.motivo, /\d{4,}/, 'sem número longo (telefone, id) no motivo');
  });
}

test('situar: o limite da consulta é de 12 h, e o que vence são as horas dela (não as de outro dia)', () => {
  const ms = [H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho às 09:00, 10:30 ou 14:00.'), H('ainda tem?')];
  assert.equal(HORAS_ATE_VENCER, 12);
  assert.equal(calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(11.9) })).consultaVelha, false);
  const velha = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(12) }));
  assert.equal(velha.consultaVelha, true);
  assert.deepEqual(velha.horariosVencidos, ['09:00', '10:30', '14:00']);
  assert.equal(velha.idadeDaConsultaHoras, 12);
  assert.deepEqual(calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(1) })).horariosVencidos, []);
});

test('situar: consulta que NÃO devolveu horário («sem vaga») não conta como agenda consultada', () => {
  const r = calcularEtapa(entrada([H('quero marcar'), T('consultar_horarios', 'Sem horários livres nos próximos dias.'), A('Vou ver com a equipe'), H('ok')]));
  assert.equal(r.consultouAgenda, false);
  assert.equal(r.etapa, 'qualificar');
});

test('horasNoTexto: lê 10h30, 10:30, às 15h e 15 horas; não confunde data nem valor', () => {
  assert.deepEqual([...horasNoTexto('pode ser 10h30 ou às 15h?')].sort(), ['10:30', '15:00']);
  assert.deepEqual([...horasNoTexto('às 9:00 e 15 horas')].sort(), ['09:00', '15:00']);
  assert.equal(horasNoTexto('dia 03/12, custa R$ 350, 12345').size, 0);
});

// ── o que o modelo lê ───────────────────────────────────────────────────────────────────────────────────────────────
test('bloco da etapa: curto, no formato XML do prompt, e a agenda vencida manda reconsultar', () => {
  const velha = calcularEtapa(entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('às 10:30?'), H('ainda tem?')], { consultaDeHorarios: consultadaHa(48) }));
  const b = blocoDaEtapa(velha);
  assert.match(b, /^<etapa_da_conversa>/);
  assert.match(b, /<\/etapa_da_conversa>$/);
  assert.match(b, /Etapa: oferecer/);
  assert.match(b, /VENCIDA/);
  assert.match(b, /consultar_horarios de novo/);
  assert.ok(b.length < 900, `bloco curto (${b.length} caracteres)`);
  const semConsulta = blocoDaEtapa(calcularEtapa(entrada([H('oi'), A('oi!'), H('dor nas costas')])));
  assert.match(semConsulta, /AINDA NÃO consultou a agenda/);
  const fresca = blocoDaEtapa(calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), A('às 10:30?'), H('e o valor?')], { consultaDeHorarios: consultadaHa(1) })));
  assert.doesNotMatch(fresca, /VENCIDA|AINDA NÃO/);
  const marcado = blocoDaEtapa(calcularEtapa(entrada([H('x'), A('y'), H('z')], { consultaMarcada: { quando: '2026-12-10T10:30', estado: 'confirmada' } })));
  assert.doesNotMatch(marcado, /consultou a agenda/, 'quem já marcou não é lembrado de consultar a agenda');
});

test('exemplos: a mesma chave dá os mesmos exemplos (sem sorteio), chaves diferentes variam, e nenhum carrega dado', () => {
  for (const etapa of ['acolher', 'qualificar', 'oferecer', 'confirmar', 'pagar'] as const) {
    const a = exemplosDaEtapa(etapa, 'lead-1');
    assert.equal(a, exemplosDaEtapa(etapa, 'lead-1'));
    assert.match(a, /^<exemplos_desta_etapa>/);
    const trocas = a.match(/^Paciente:/gm) ?? [];
    assert.ok(trocas.length >= 1 && trocas.length <= 2, `${etapa}: 1 a 2 trocas`);
  }
  const variantes = new Set(Array.from({ length: 40 }, (_, i) => exemplosDaEtapa('acolher', `lead-${i}`)));
  assert.ok(variantes.size > 1, 'a escolha depende da chave');
  for (const [etapa, pool] of Object.entries(EXEMPLOS_DA_ETAPA)) {
    for (const [p, s] of pool ?? []) {
      assert.doesNotMatch(`${p} ${s}`, /R\$|\d{1,2}[:h]\d{2}|\b\d{4,}\b|rua |avenida /i, `${etapa}: exemplo sem valor, hora, número nem endereço`);
    }
  }
  for (const etapa of ['agendado', 'paciente', 'pos_consulta'] as const) assert.equal(exemplosDaEtapa(etapa, 'x'), '', 'sem exemplo para quem já marcou/é paciente');
});

test('texto da etapa no prompt = bloco + exemplos', () => {
  const r = calcularEtapa(entrada([H('oi')]));
  const t = textoDaEtapaNoPrompt(r, '123');
  assert.match(t, /<etapa_da_conversa>[\s\S]*<\/etapa_da_conversa>\n\n<exemplos_desta_etapa>/);
});

// ── trava de agendar_consulta ───────────────────────────────────────────────────────────────────────────────────────
const OFERECIDOS = ['2026-12-10 09:00', '2026-12-10 10:30', '2026-12-10 14:00'];

test('aceitouOHorario: a hora oferecida ou um «sim»; adiar ou perguntar não é aceite', () => {
  assert.equal(aceitouOHorario('pode ser às 10h30', OFERECIDOS), true);
  assert.equal(aceitouOHorario('sim, pode marcar', OFERECIDOS), true);
  assert.equal(aceitouOHorario('fechado 👍', OFERECIDOS), true);
  assert.equal(aceitouOHorario('o primeiro', OFERECIDOS), true);
  assert.equal(aceitouOHorario('e quanto custa?', OFERECIDOS), false);
  assert.equal(aceitouOHorario('essa dor é grave?', OFERECIDOS), false);
  assert.equal(aceitouOHorario('a agenda de vocês é de segunda a sexta?', OFERECIDOS), false);
  assert.equal(aceitouOHorario('te confirmo mais tarde', OFERECIDOS), false, 'adiar a confirmação não é aceite');
  assert.equal(aceitouOHorario('', OFERECIDOS), false);
});

test('podeAgendar: agenda fresca + aceite pode; sem agenda, vencida ou sem aceite recusa com a orientação certa', () => {
  const base = { consultouAgenda: true, consultaVelha: false, ofertaFeita: true };
  const p = { consultouNesteTurno: false, falaDoPaciente: 'pode ser às 10h30', horariosOferecidos: OFERECIDOS };
  assert.deepEqual(podeAgendar({ etapa: 'confirmar', ...base }, p), { pode: true });
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', ...base }, p), { pode: true }, 'a hora oferecida na fala é aceite mesmo na etapa oferecer');
  const semAceite = podeAgendar({ etapa: 'oferecer', ...base }, { ...p, falaDoPaciente: 'e o valor?' });
  assert.equal(semAceite.pode, false);
  if (!semAceite.pode) {
    assert.match(semAceite.texto, /^Consulta NÃO marcada\./);
    assert.match(semAceite.texto, /NÃO aceitou/);
  }
  const semAgenda = podeAgendar({ etapa: 'qualificar', consultouAgenda: false, consultaVelha: false, ofertaFeita: false }, p);
  assert.equal(semAgenda.pode, false);
  if (!semAgenda.pode) assert.match(semAgenda.texto, /não consultou a agenda/);
  const vencida = podeAgendar({ etapa: 'oferecer', consultouAgenda: true, consultaVelha: true, ofertaFeita: true }, p);
  assert.equal(vencida.pode, false);
  if (!vencida.pode) assert.match(vencida.texto, /VENCIDA/);
  // depois de consultar de novo NESTE turno a lista é fresca e só falta o aceite
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', consultouAgenda: true, consultaVelha: true, ofertaFeita: true }, { ...p, consultouNesteTurno: true }), { pode: true });
  // quem já está marcado, é paciente ou já passou tem as próprias travas
  for (const etapa of ['agendado', 'paciente', 'pos_consulta'] as const) {
    assert.deepEqual(podeAgendar({ etapa, consultouAgenda: false, consultaVelha: false, ofertaFeita: false }, { ...p, falaDoPaciente: '' }), { pode: true });
  }
});

test('code-review (2): «quero marcar uma consulta» NÃO é aceite de um horário que o paciente ainda nem viu', () => {
  // 1ª consulta à agenda neste mesmo turno: nenhuma oferta foi mostrada (ofertaFeita=false) — só a HORA da lista vale como escolha
  const semOferta = { etapa: 'qualificar' as const, consultouAgenda: false, consultaVelha: false, ofertaFeita: false };
  const p = { consultouNesteTurno: true, horariosOferecidos: OFERECIDOS };
  const quero = podeAgendar(semOferta, { ...p, falaDoPaciente: 'quero marcar uma consulta' });
  assert.equal(quero.pode, false);
  if (!quero.pode) assert.match(quero.motivo, /não aceitou/);
  assert.deepEqual(podeAgendar(semOferta, { ...p, falaDoPaciente: 'quero a de quinta às 10h30' }), { pode: true }, 'ele já nomeou uma hora da lista');
  // depois de a Sofia ter MOSTRADO os horários (turno anterior), o «sim/pode/quero» responde à oferta
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', consultouAgenda: true, consultaVelha: false, ofertaFeita: true }, { ...p, consultouNesteTurno: false, falaDoPaciente: 'pode marcar' }), { pode: true });
  // e o cálculo: oferta só existe se houve resposta da Sofia DEPOIS da consulta
  assert.equal(calcularEtapa(entrada([H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho às 10:30.'), H('pode')], { consultaDeHorarios: consultadaHa(1) })).ofertaFeita, true);
  assert.equal(calcularEtapa(entrada([H('quero marcar'), T('consultar_horarios', CONSULTA)], { consultaDeHorarios: consultadaHa(0) })).ofertaFeita, false);
  assert.equal(calcularEtapa(entrada([H('oi')])).ofertaFeita, false);
});

test('code-review (1)(3): a validade da consulta só vale enquanto a venda não andou — agendado, paciente, pós-consulta e PAGAR não são mandados reconsultar', () => {
  const velhas = consultadaHa(48);
  const marcou = calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), T('agendar_consulta', MARCADA), A('Marcado!'), H('que horas é minha consulta?')], { consultaDeHorarios: velhas }));
  assert.equal(marcou.etapa, 'agendado');
  assert.equal(marcou.consultaVelha, false);
  assert.deepEqual(marcou.horariosVencidos, []);
  assert.doesNotMatch(blocoDaEtapa(marcou), /VENCIDA|consultar_horarios/);
  const doCartao = calcularEtapa(entrada([H('oi'), A('oi'), H('e aí')], { consultaDeHorarios: velhas, cartao: { jaAgendadoOuPaciente: true } }));
  assert.equal(doCartao.etapa, 'paciente');
  assert.equal(doCartao.consultaVelha, false);
  const passou = calcularEtapa(entrada([H('oi'), A('oi'), H('e aí')], { consultaDeHorarios: velhas, consultaMarcada: { quando: '2026-12-01T10:00', estado: 'confirmada' } }));
  assert.equal(passou.etapa, 'pos_consulta');
  assert.deepEqual(passou.horariosVencidos, []);
  // pagou o sinal à noite, comprovante na manhã seguinte: ainda é `pagar`, nada vence, e agendar_consulta NÃO recusa
  const pagar = calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), H('10:30'), T('gerar_sinal_pix', SINAL), A('Mandei o Pix.'), H('paguei, segue o comprovante')], { consultaDeHorarios: consultadaHa(13) }));
  assert.equal(pagar.etapa, 'pagar');
  assert.equal(pagar.consultaVelha, false);
  assert.deepEqual(pagar.horariosVencidos, []);
  assert.deepEqual(podeAgendar(pagar, { consultouNesteTurno: false, falaDoPaciente: 'paguei', horariosOferecidos: OFERECIDOS }), { pode: true });
  // o `validar` não barra a confirmação do horário pago: sem horariosVencidos a regra nem roda
  assert.equal(validarResposta(entradaValidar('Pronto! Recebi o comprovante, sua consulta de quinta às 10:30 está confirmada.', { horariosVencidos: pagar.horariosVencidos })).some((x) => x.motivo === 'horario-vencido'), false);
});

test('code-review (nit): o «h» só é hora quando não abre uma palavra («2 hérnias», «dia 12 hoje»)', () => {
  assert.equal(horasNoTexto('tenho 2 hérnias').size, 0);
  assert.equal(horasNoTexto('dia 12 hoje à tarde').size, 0);
  assert.equal(horasNoTexto('tem 30 horários?').size, 0, '«horários» não é «horas»');
  assert.deepEqual([...horasNoTexto('às 15h, ou 10h30, ou 9 horas.')].sort(), ['09:00', '10:30', '15:00']);
});

test('travarAgendamentoPelaEtapa: recusa sem marcar quando o turno tem recusa; sem recusa deixa passar', async () => {
  let marcou = 0;
  const tool = new DynamicStructuredTool({
    name: 'agendar_consulta',
    description: 'x',
    schema: z.object({}),
    func: async () => {
      marcou++;
      return 'Consulta marcada para quinta 10/12 às 10:30.';
    },
  });
  const outra = new DynamicStructuredTool({ name: 'consultar_horarios', description: 'x', schema: z.object({}), func: async () => 'ok' });
  const passos: Array<{ title: string }> = [];
  const turno: { recusa: { motivo: string; texto: string } | null } = { recusa: { motivo: 'a agenda consultada está vencida', texto: 'Consulta NÃO marcada. VENCIDA' } };
  travarAgendamentoPelaEtapa([tool, outra], turno, { step: async (p: { title: string }) => void passos.push(p) } as never);
  assert.equal(await tool.func({}), 'Consulta NÃO marcada. VENCIDA');
  assert.equal(marcou, 0, 'a marcação NÃO rodou');
  assert.match(passos[0].title, /agendar_consulta recusado pela etapa — a agenda consultada está vencida/);
  assert.equal(await outra.func({}), 'ok', 'as outras ferramentas não são tocadas');
  turno.recusa = null;
  assert.match(String(await tool.func({})), /^Consulta marcada/);
  assert.equal(marcou, 1);
});

// ── validar: horário que só existe numa consulta vencida ────────────────────────────────────────────────────────────
function entradaValidar(texto: string, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao {
  return {
    texto,
    fatos: null,
    resultadosDeFerramentas: [CONSULTA],
    falasDeFora: ['Ainda tem aquele horário?'],
    prompt: 'Você é a Sofia.',
    unidade: { clinicAddress: 'Rua das Flores, 100' },
    ...extra,
  };
}

test('validar: horário só da consulta vencida é barrado (mesmo estando no histórico); regra desligada sem a lista', () => {
  const vencidos = ['09:00', '10:30', '14:00'];
  const velho = validarResposta(entradaValidar('Sim, a quinta às 10:30 continua disponível! Posso marcar?', { horariosVencidos: vencidos }));
  const a = velho.find((x) => x.motivo === 'horario-vencido');
  assert.ok(a, JSON.stringify(velho));
  assert.equal(a!.barra, true);
  assert.match(a!.instrucao, /consultar_horarios/);
  // sem a chave (lista ausente) nada muda: o histórico continua sendo origem válida, como na main
  assert.equal(validarResposta(entradaValidar('Sim, a quinta às 10:30 continua disponível! Posso marcar?')).some((x) => x.motivo === 'horario-vencido'), false);
  // depois de consultar de novo NESTE turno, o horário que a consulta nova devolveu pode ser citado
  const fresco = validarResposta(
    entradaValidar('Consegui ver de novo: quinta às 10:30 ainda está livre. Posso marcar?', {
      horariosVencidos: vencidos,
      fatos: { traceId: 't', horariosOferecidos: ['2026-12-10 10:30', '2026-12-11 15:00'] },
    }),
  );
  assert.equal(fresco.some((x) => x.motivo === 'horario-vencido'), false);
  // o horário que a consulta nova NÃO devolveu continua barrado
  const tomado = validarResposta(
    entradaValidar('Tenho quinta às 09:00 ou às 10:30.', { horariosVencidos: vencidos, fatos: { traceId: 't', horariosOferecidos: ['2026-12-10 10:30'] } }),
  );
  assert.equal(tomado.find((x) => x.motivo === 'horario-vencido')?.detalhe.includes('9:00'), true);
  // resposta sem horário, ou horário de funcionamento («das 8h às 18h»), não é oferta
  assert.equal(validarResposta(entradaValidar('A clínica atende de segunda a sexta, das 9h às 18h.', { horariosVencidos: vencidos })).some((x) => x.motivo === 'horario-vencido'), false);
  assert.equal(validarResposta(entradaValidar('Vou consultar a agenda de novo para você.', { horariosVencidos: vencidos })).some((x) => x.motivo === 'horario-vencido'), false);
});

// ── o desenho do grafo ──────────────────────────────────────────────────────────────────────────────────────────────
const Estado = Annotation.Root({
  etapa: Annotation<string | null>({ reducer: (_a, b) => b, default: () => null }),
  passos: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
});

function grafoComoNoGraphTs(ligada: boolean) {
  // o mesmo desenho de buildAgentGraph: START → (situar | agent) → agent
  return new StateGraph(Estado)
    .addNode('agent', async () => ({ passos: ['agent'] }))
    .addNode('situar', async () => ({ etapa: 'oferecer', passos: ['situar'] }))
    .addConditionalEdges(START, () => (ligada ? 'situar' : 'agent'), { situar: 'situar', agent: 'agent' })
    .addEdge('situar', 'agent')
    .addEdge('agent', END)
    .compile();
}

test('grafo: desligada = START → agent (nenhum superstep a mais); ligada = situar antes do agente', async () => {
  const passosDe = async (ligada: boolean) => {
    const nos: string[] = [];
    for await (const ev of await grafoComoNoGraphTs(ligada).stream({ passos: [] }, { streamMode: 'updates' })) nos.push(...Object.keys(ev));
    return nos;
  };
  assert.deepEqual(await passosDe(false), ['agent'], 'desligada: o grafo é o de sempre');
  assert.deepEqual(await passosDe(true), ['situar', 'agent']);
  assert.equal((await grafoComoNoGraphTs(true).invoke({ passos: [] })).etapa, 'oferecer');
  assert.equal((await grafoComoNoGraphTs(false).invoke({ passos: [] })).etapa, null, 'desligada: o canal fica no default');
});

test('limite de recursão: o nó situar gasta um superstep (só com a chave ligada)', () => {
  const antes = process.env.ETAPA_NO_ESTADO_SLUGS;
  const antesV = process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS;
  try {
    delete process.env.ETAPA_NO_ESTADO_SLUGS;
    delete process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS;
    assert.equal(limiteDeRecursao('doutor-hernia-teste-etapa'), 24, 'nada ligado: o de sempre');
    process.env.ETAPA_NO_ESTADO_SLUGS = 'doutor-hernia-teste-etapa';
    assert.equal(limiteDeRecursao('doutor-hernia-teste-etapa'), 25);
    process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS = 'doutor-hernia-teste-etapa';
    assert.equal(limiteDeRecursao('doutor-hernia-teste-etapa'), 27);
  } finally {
    if (antes === undefined) delete process.env.ETAPA_NO_ESTADO_SLUGS;
    else process.env.ETAPA_NO_ESTADO_SLUGS = antes;
    if (antesV === undefined) delete process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS;
    else process.env.VALIDAR_ANTES_DE_ENVIAR_SLUGS = antesV;
  }
});

// ── a fiação no graph.ts ────────────────────────────────────────────────────────────────────────────────────────────
const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');

test('fiação: START só passa por situar com a chave ligada; a trava e o bloco só existem com a chave; o prefixo cacheado não muda', () => {
  assert.match(graph, /addConditionalEdges\(START, \(\) => \(etapaLigada \? 'situar' : 'agent'\)/);
  assert.match(graph, /if \(etapaLigada\) travarAgendamentoPelaEtapa\(tools, paraEtapa, recorder\)/);
  assert.match(graph, /validarEstado !== 'desligado' \|\| etapaLigada\) gravarFatosDasFerramentas/);
  // o bloco entra no FIM (junto das outras instruções do fim), nunca no `cacheable`
  assert.match(graph, /const instrucoesDoFim = \[respostaEstruturadaLigada \? INSTRUCAO_RESPONDER : null, textoDaEtapa \|\| null, paraValidar\.instrucaoPendente\]/);
  assert.equal((graph.match(/textoDaEtapaNoPrompt\(/g) ?? []).length, 1, 'um só ponto monta o texto da etapa');
  // nenhuma ferramenta nova: o conjunto de tools é o mesmo com ou sem a chave
  assert.doesNotMatch(graph, /tools\.push\([^)]*[Ee]tapa/);
  // o validar recebe os horários vencidos só com a chave ligada
  assert.match(graph, /horariosVencidos: etapaLigada && paraEtapa\.atual\?\.consultaVelha/);
});

test('situar nunca derruba o turno: erro vira «sem etapa» e o agente segue', () => {
  assert.match(graph, /situar falhou — o agente segue sem etapa neste turno/);
});
