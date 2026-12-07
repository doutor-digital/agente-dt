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
  escolheuODia,
  exemplosDaEtapa,
  horarioForaDaLista,
  horasNoTexto,
  mesclarConsultaDeHorarios,
  pedeAceite,
  podeAgendar,
  quandoDaMarcacao,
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
    nome: 'cartão no funil de tratamento ou ganho, sem data: paciente',
    e: entrada([H('oi'), A('Oi!'), H('tenho sessão hoje?')], { cartao: { jaAgendadoOuPaciente: true, ehPaciente: true } }),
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
  const base = { consultouAgenda: true, consultaVelha: false, ofertaFeita: true, falasDesdeAOferta: ['pode ser às 10h30'], respondeA: ['Posso reservar quinta às 10h30?'] };
  const p = { consultouNesteTurno: false, horariosOferecidos: OFERECIDOS };
  assert.deepEqual(podeAgendar({ etapa: 'confirmar', ...base }, p), { pode: true });
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', ...base }, p), { pode: true }, 'a hora oferecida na fala é aceite mesmo na etapa oferecer');
  const semAceite = podeAgendar({ etapa: 'oferecer', ...base, falasDesdeAOferta: ['e o valor?'] }, p);
  assert.equal(semAceite.pode, false);
  if (!semAceite.pode) {
    assert.match(semAceite.texto, /^Consulta NÃO marcada\./);
    assert.match(semAceite.texto, /NÃO aceitou/);
  }
  const semAgenda = podeAgendar({ etapa: 'qualificar', consultouAgenda: false, consultaVelha: false, ofertaFeita: false, falasDesdeAOferta: ['oi'], respondeA: [''] }, p);
  assert.equal(semAgenda.pode, false);
  if (!semAgenda.pode) assert.match(semAgenda.texto, /não consultou a agenda/);
  const vencida = podeAgendar({ etapa: 'oferecer', ...base, consultaVelha: true }, p);
  assert.equal(vencida.pode, false);
  if (!vencida.pode) assert.match(vencida.texto, /VENCIDA/);
  // depois de consultar de novo NESTE turno a lista é fresca e só falta o aceite
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', ...base, consultaVelha: true }, { ...p, consultouNesteTurno: true }), { pode: true });
  // quem já está marcado, é paciente ou já passou tem as próprias travas
  for (const etapa of ['agendado', 'paciente', 'pos_consulta'] as const) {
    assert.deepEqual(podeAgendar({ etapa, consultouAgenda: false, consultaVelha: false, ofertaFeita: false, falasDesdeAOferta: [], respondeA: [] }, p), { pode: true });
  }
});

test('code-review (2): «quero marcar uma consulta» NÃO é aceite de um horário que o paciente ainda nem viu', () => {
  // 1ª consulta à agenda neste mesmo turno: nenhuma oferta foi mostrada (ofertaFeita=false) — só a HORA da lista vale como escolha
  const semOferta = { etapa: 'qualificar' as const, consultouAgenda: false, consultaVelha: false, ofertaFeita: false };
  const p = { consultouNesteTurno: true, horariosOferecidos: OFERECIDOS };
  const quero = podeAgendar({ ...semOferta, falasDesdeAOferta: ['quero marcar uma consulta'], respondeA: [''] }, p);
  assert.equal(quero.pode, false);
  if (!quero.pode) assert.match(quero.motivo, /não aceitou/);
  assert.deepEqual(podeAgendar({ ...semOferta, falasDesdeAOferta: ['quero a de quinta às 10h30'], respondeA: [''] }, p), { pode: true }, 'ele já nomeou uma hora da lista');
  // depois de a Sofia ter MOSTRADO os horários (turno anterior), o «sim/pode/quero» responde à oferta
  assert.deepEqual(podeAgendar({ etapa: 'oferecer', consultouAgenda: true, consultaVelha: false, ofertaFeita: true, falasDesdeAOferta: ['pode marcar'], respondeA: ['Posso reservar quinta às 10h30?'] }, { ...p, consultouNesteTurno: false }), { pode: true });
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
  const doCartao = calcularEtapa(entrada([H('oi'), A('oi'), H('e aí')], { consultaDeHorarios: velhas, cartao: { jaAgendadoOuPaciente: true, ehPaciente: true } }));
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
  assert.deepEqual(podeAgendar(pagar, { consultouNesteTurno: false, horariosOferecidos: OFERECIDOS }), { pode: true });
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

// ══ #583 reprovado pelo sênior: os 6 achados, em teste ═══════════════════════════════════════════════════════════════════
// Cada teste abaixo FALHARIA no código de 4c60cbc5 (a medição em produção está no corpo do PR).

/** Roda a trava como o grafo: etapa do começo do turno + podeAgendar com a lista que o paciente viu. */
function trava(mensagens: MensagemSimples[], extra: Partial<EntradaDaEtapa> = {}, consultouNesteTurno = false, horarios = OFERECIDOS) {
  const r = calcularEtapa(entrada(mensagens, { consultaDeHorarios: consultadaHa(1, horarios), ...extra }));
  const etapaDoTurno = consultouNesteTurno ? { ...r, consultaVelha: false, consultouAgenda: true } : r;
  return { r, dec: podeAgendar(etapaDoTurno, { consultouNesteTurno, horariosOferecidos: horarios, agoraLocal: AGORA_LOCAL }) };
}
const OFERTA = [H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta, 10/12, às 09:00, 10:30 ou 14:00. Qual prefere?')];

test('achado 1: a escolha do horário vale mesmo quando a ÚLTIMA fala é nome, pagamento ou «isso» (o bloco confirmar pede os dois antes de marcar)', () => {
  for (const ultima of ['Maria da Silva', 'Na clínica', 'Pix', 'A primeira opção', 'isso', 'quinta', 'às 14', 'Siiim', 'Pago na Clínica']) {
    const ms = [...OFERTA, H('pode ser o de 14h'), A('Perfeito! Qual o seu nome completo e a forma de pagamento?'), H(ultima)];
    const { dec } = trava(ms);
    assert.deepEqual(dec, { pode: true }, `última fala «${ultima}» depois de ele escolher 14h`);
  }
  // a escolha pode vir só no fim e sem hora: «a primeira», «quinta», «às 14», «9 e meia»
  for (const escolha of ['a primeira', 'a primeira opção', 'quinta', 'às 14', 'quinta-feira', 'dia 10', '10/12']) {
    assert.deepEqual(trava([...OFERTA, H(escolha)]).dec, { pode: true }, `«${escolha}» responde à oferta`);
  }
  // palavra solta só aceita quando a Sofia fez UMA proposta de sim/não; «qual prefere?» pede escolha, e «sim» não escolhe nenhuma das três
  const UMA = [H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta, 10/12, às 14:00. Posso reservar nesse horário?')];
  for (const palavra of ['siiim', 'isso mesmo', 'esse mesmo', 'pode sim']) {
    assert.deepEqual(trava([...UMA, H(palavra)]).dec, { pode: true }, `«${palavra}» aceita a proposta única`);
    assert.deepEqual(trava([...OFERTA, H(palavra)]).dec.pode, false, `«${palavra}» NÃO escolhe entre três horários`);
  }
  assert.deepEqual(trava([...OFERTA, H('9 e meia um bom horário')], {}, false, ['2026-12-10 09:30', '2026-12-10 14:00']).dec, { pode: true }, '«9 e meia» é 09:30');
  // várias respostas da Sofia entre a escolha e a marcação (nome → pagamento → resumo)
  const longa = [...OFERTA, H('a de 14h'), A('Certo! Seu nome completo?'), H('Maria da Silva'), A('E o pagamento: Pix antecipado ou na clínica?'), H('Na clínica')];
  assert.deepEqual(trava(longa).dec, { pode: true });
  assert.equal(trava(longa).r.etapa, 'confirmar');
});

test('achado 1 (contra-prova): nome e pagamento SEM nenhuma escolha de horário, ou adiando, continuam recusados', () => {
  const semEscolha = trava([...OFERTA, H('e quanto custa?'), A('R$ 250 no dia.'), H('Maria da Silva')]);
  assert.equal(semEscolha.dec.pode, false);
  const adiou = trava([...OFERTA, H('pode ser 14h'), A('Qual o seu nome?'), H('Maria. Te confirmo na parte da tarde')]);
  assert.equal(adiou.dec.pode, false, 'escolheu e depois adiou: não marca');
  assert.equal(trava([...OFERTA, H('de segunda a sexta vocês atendem?')]).dec.pode, false, '«segunda a sexta» é funcionamento, não dia escolhido');
  assert.equal(escolheuODia('quinta', ['2026-12-11 10:00'], AGORA_LOCAL), false, 'quinta não é a data oferecida (sexta)');
  assert.equal(escolheuODia('amanhã', ['2026-12-04 10:00'], AGORA_LOCAL), true);
});

test('achado 1: a consulta feita NESTE turno para confirmar uma escolha de turno anterior não zera a oferta (r3: só a escolha explícita vale)', () => {
  // turno 1: Sofia mostrou a lista; turno 2 (este): o paciente diz o dia/hora e o modelo reconsulta antes de marcar → a oferta é a do turno 1
  const { r, dec } = trava([...OFERTA, H('pode ser quinta às 14h')], {}, true);
  assert.equal(r.ofertaFeita, true);
  assert.deepEqual(dec, { pode: true });
});

test('achado 1: dia e hora dos argumentos de agendar_consulta conferem com a lista fresca', () => {
  assert.equal(horarioForaDaLista({ data: '2026-12-10', hora: '14:00' }, OFERECIDOS), null);
  assert.equal(horarioForaDaLista({ data: '2026-12-10', hora: '14:00:00' }, OFERECIDOS), null, 'segundos não atrapalham');
  assert.equal(horarioForaDaLista({ data: '2026-12-10', hora: '9:00' }, OFERECIDOS), null, 'H:MM sem zero');
  assert.equal(horarioForaDaLista({ data: '2026-12-10', hora: '15:00' }, OFERECIDOS), '2026-12-10 15:00', 'hora que nenhuma consulta devolveu');
  assert.equal(horarioForaDaLista({ data: '2026-12-11', hora: '14:00' }, OFERECIDOS), '2026-12-11 14:00', 'dia errado');
  assert.equal(horarioForaDaLista({ data: '2026-12-11', hora: '14:00' }, null), null, 'sem lista no estado (thread antigo) não confere');
  assert.equal(horarioForaDaLista({ idClient: 1 }, OFERECIDOS), null, 'argumento ilegível: a ferramenta decide');
});

test('achado 1: a ferramenta recusa dia/hora que não saiu da lista e marca o que saiu', async () => {
  let marcou = 0;
  const tool = new DynamicStructuredTool({ name: 'agendar_consulta', description: 'x', schema: z.object({ data: z.string(), hora: z.string() }), func: async () => (marcou++, 'Consulta marcada para quinta 10/12 às 14:00.') });
  const passos: Array<{ title: string }> = [];
  const turno = { recusa: null, horariosValidos: OFERECIDOS };
  travarAgendamentoPelaEtapa([tool], turno, { step: async (p: { title: string }) => void passos.push(p) } as never);
  const fora = String(await tool.func({ data: '2026-12-10', hora: '15:00' }));
  assert.match(fora, /^Consulta NÃO marcada\. O horário 2026-12-10 15:00 NÃO saiu/);
  assert.equal(marcou, 0);
  assert.match(passos[0].title, /não saíram da consulta à agenda/);
  assert.match(String(await tool.func({ data: '2026-12-10', hora: '14:00' })), /^Consulta marcada/);
  assert.equal(marcou, 1);
});

test('achado 5: duas consultas no MESMO turno somam as listas (e uma de outro turno ainda válido também; a de mais de 12 h não)', () => {
  const dia10 = { em: '2026-12-03T14:00:00.000Z', horarios: ['2026-12-10 09:00', '2026-12-10 14:00'], traceId: 't1' };
  const dia11 = { em: '2026-12-03T14:00:05.000Z', horarios: ['2026-12-11 10:00'], traceId: 't1' };
  const junto = mesclarConsultaDeHorarios(dia10, dia11)!;
  assert.deepEqual(junto.horarios, ['2026-12-10 09:00', '2026-12-10 14:00', '2026-12-11 10:00']);
  assert.equal(junto.em, dia10.em, 'o carimbo é o da lista mais velha que ainda contribui');
  // o paciente escolhe um horário da 1ª lista: nada o recusa
  assert.equal(horarioForaDaLista({ data: '2026-12-10', hora: '14:00' }, junto.horarios), null);
  // mesmo dia consultado de novo em OUTRO turno: a lista nova substitui a velha daquele dia (a vaga que sumiu não vale mais)
  const outroTurno = mesclarConsultaDeHorarios(junto, { em: '2026-12-03T16:00:00.000Z', horarios: ['2026-12-10 14:00'], traceId: 't2' })!;
  assert.deepEqual(outroTurno.horarios, ['2026-12-10 14:00', '2026-12-11 10:00']);
  // passou de 12 h: só vale a consulta nova
  const depoisDe12h = mesclarConsultaDeHorarios(junto, { em: '2026-12-04T09:00:00.000Z', horarios: ['2026-12-12 08:00'], traceId: 't3' })!;
  assert.deepEqual(depoisDe12h.horarios, ['2026-12-12 08:00']);
  assert.equal(mesclarConsultaDeHorarios(null, dia10), dia10);
  assert.equal(mesclarConsultaDeHorarios(dia10, null), dia10);
});

test('achado 5: o reducer do estado do grafo soma as listas do mesmo turno', async () => {
  const { AgentState } = await import('./state.js');
  const reducer = (AgentState.spec.consultaDeHorarios as unknown as { operator: (a: unknown, b: unknown) => unknown }).operator;
  const a = { em: '2026-12-03T14:00:00.000Z', horarios: ['2026-12-10 09:00'], traceId: 't1' };
  const b = { em: '2026-12-03T14:00:02.000Z', horarios: ['2026-12-11 10:00'], traceId: 't1' };
  assert.deepEqual((reducer(a, b) as { horarios: string[] }).horarios, ['2026-12-10 09:00', '2026-12-11 10:00']);
});

const COMPROVANTE = '[imagem do cliente]: COMPROVANTE de Pix. Valor R$ 50,00. Favorecido: Doutor Hérnia. Data 03/12/2026.';

test('achado 2: comprovante lido conta como PAGAR (Boa Vista nunca chama gerar_sinal_pix) e agendar_consulta não é recusado', () => {
  const ms = [...OFERTA, H('pode ser 14h'), A('Perfeito! A taxa de reserva é R$ 50: a chave Pix é a do CNPJ da clínica.'), H(COMPROVANTE)];
  const { r, dec } = trava(ms);
  assert.equal(r.etapa, 'pagar');
  assert.match(r.motivo, /comprovante/);
  assert.equal(r.comprovanteDepoisDaOferta, true);
  assert.deepEqual(dec, { pode: true });
  // 12 h depois (comprovante no dia seguinte): a lista venceu, mas quem pagou não é mandado reconsultar nem recusado
  const dia = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(20) }));
  assert.equal(dia.etapa, 'pagar');
  assert.equal(dia.consultaVelha, false);
  assert.deepEqual(podeAgendar(dia, { consultouNesteTurno: false, horariosOferecidos: OFERECIDOS }), { pode: true });
  // comprovante de uma negociação ANTERIOR (antes da marcação) não vale para a nova
  const velho = calcularEtapa(entrada([H(COMPROVANTE), T('agendar_consulta', MARCADA), A('Marcado!'), T('cancelar_consulta', 'Consulta de quinta 10/12 cancelada.'), H('quero marcar de novo')]));
  assert.notEqual(velho.etapa, 'pagar');
  // o texto digitado «COMPROVANTE» sem a marca da visão não é comprovante
  assert.notEqual(calcularEtapa(entrada([...OFERTA, H('COMPROVANTE')])).etapa, 'pagar');
});

test('achado 3: cancelada (na franquia ou na conversa) ignora a data que ficou no cartão — não é agendado nem pós-consulta', () => {
  const futura = { jaAgendadoOuPaciente: true, consultaNoCartao: '2026-12-09T09:00' };
  const passada = { jaAgendadoOuPaciente: true, consultaNoCartao: '2026-11-20T09:00' };
  const canc = (cartao: EntradaDaEtapa['cartao']) => calcularEtapa(entrada([H('oi'), A('Oi!'), H('quero outro dia')], { cartao, consultaMarcada: { quando: '2026-12-09T09:00', estado: 'cancelada' } }));
  assert.equal(canc(futura).etapa, 'qualificar', 'desmarcada com data futura no cartão: NÃO é agendado («use remarcar_consulta» sem consulta)');
  assert.equal(canc(passada).etapa, 'qualificar', 'cancelada com data passada no cartão: NÃO é pós-consulta');
  assert.doesNotMatch(blocoDaEtapa(canc(futura)), /remarcar_consulta/);
  // o último evento da conversa é o cancelamento (a franquia ainda não refletiu): mesma coisa
  const naConversa = calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), T('agendar_consulta', MARCADA), T('cancelar_consulta', 'Consulta de quinta 10/12 cancelada.'), A('Cancelei.'), H('e agora?')], { cartao: futura }));
  assert.notEqual(naConversa.etapa, 'agendado');
  assert.notEqual(naConversa.etapa, 'pos_consulta');
  // marcou DEPOIS de cancelar: volta a ser agendado
  const remarcou = calcularEtapa(entrada([T('cancelar_consulta', 'Consulta de quinta 10/12 cancelada.'), T('agendar_consulta', MARCADA), A('Marcado!'), H('obrigado')], { cartao: futura }));
  assert.equal(remarcou.etapa, 'agendado');
  // sem cancelamento, a data do cartão continua valendo
  assert.equal(calcularEtapa(entrada([H('oi'), A('Oi!'), H('ok')], { cartao: futura })).etapa, 'agendado');
});

test('achado 4: «paciente» só no funil de tratamento ou ganho; «Agendado» e «Não compareceu» sem data seguem a conversa', () => {
  const naoCompareceu = { jaAgendadoOuPaciente: true, ehPaciente: false };
  const r = calcularEtapa(entrada([H('oi'), A('Oi!'), H('faltei, quero outro horário')], { cartao: naoCompareceu }));
  assert.notEqual(r.etapa, 'paciente');
  assert.doesNotMatch(blocoDaEtapa(r), /sem vender avaliação/);
  assert.equal(calcularEtapa(entrada([H('oi'), A('Oi!'), H('tenho sessão?')], { cartao: { jaAgendadoOuPaciente: true, ehPaciente: true } })).etapa, 'paciente');
  // r4: «Não compareceu» COM data passada no cartão NÃO é pós-consulta («pergunte como foi» a quem faltou): segue a conversa e a Sofia reoferece
  const faltouComData = calcularEtapa(entrada([H('oi'), A('Oi!'), H('faltei')], { cartao: { ...naoCompareceu, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-11-30T09:00' } }));
  assert.notEqual(faltouComData.etapa, 'pos_consulta');
  assert.notEqual(faltouComData.etapa, 'agendado');
  assert.doesNotMatch(blocoDaEtapa(faltouComData), /pergunte como foi/);
  // quem tem consulta passada em «Agendado»/«Atendido» continua pós-consulta, e o texto cobre os dois casos
  const foi = calcularEtapa(entrada([H('oi'), A('Oi!'), H('foi ótimo')], { cartao: { ...naoCompareceu, etapaDoCartao: 'Atendido', consultaNoCartao: '2026-11-30T09:00' } }));
  assert.equal(foi.etapa, 'pos_consulta');
  assert.match(blocoDaEtapa(foi), /se ele faltou, ofereça um novo horário/);
});

test('achado 6: os exemplos da conversa não ensinam a prometer sem chamar a ferramenta nem a desviar do preço', () => {
  const confirmar = (EXEMPLOS_DA_ETAPA.confirmar ?? []).map(([p, s]) => `${p} ${s}`).join('\n');
  assert.doesNotMatch(confirmar, /finalizando|agendamento agora/i, 'nada de «estou finalizando» sem chamar agendar_consulta');
  assert.match(confirmar, /chama agendar_consulta/, 'o exemplo de marcar mostra a ferramenta ANTES de dizer que marcou');
  assert.match(confirmar, /nome completo e forma de pagamento/, 'e pede o que falta antes de marcar');
  const qualificar = (EXEMPLOS_DA_ETAPA.qualificar ?? []).map(([p, s]) => `${p} ${s}`).join('\n');
  assert.doesNotMatch(qualificar, /Te passo certinho o valor|Antes, me conta/i, 'o exemplo de preço não adia a resposta');
  assert.match(qualificar, /responde o valor/, 'quem pergunta o preço recebe o preço');
  for (const etapa of ['confirmar', 'qualificar'] as const) {
    assert.ok(exemplosDaEtapa(etapa, 'lead-9').length > 0);
  }
});

// ── /code-review high do #583 (segunda rodada) ───────────────────────────────────────────────────────────────────────
test('review: a soma das listas envelhece com o horário MAIS VELHO (uma cadeia de consultas não mantém a vaga fresca)', () => {
  const a = { em: '2026-12-03T00:00:00.000Z', horarios: ['2026-12-04 09:00'], traceId: 't1' };
  const b = mesclarConsultaDeHorarios(a, { em: '2026-12-03T11:00:00.000Z', horarios: ['2026-12-05 09:00'], traceId: 't2' })!;
  assert.deepEqual(b.horarios, ['2026-12-04 09:00', '2026-12-05 09:00']);
  assert.equal(b.em, a.em, 'o carimbo é o da lista mais velha que ainda contribui');
  // 12 h depois da mais velha a soma inteira vence (calcularEtapa: consultaVelha) e a cadeia não a renova
  const vencida = calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), A('Tenho dia 4 e 5.'), H('ainda tem?')], { consultaDeHorarios: b, agora: new Date('2026-12-03T22:00:00Z') }));
  assert.equal(vencida.consultaVelha, true);
  // mesmo dia consultado de novo: nada da lista velha sobra e o carimbo é o da nova
  const c = mesclarConsultaDeHorarios(a, { em: '2026-12-03T05:00:00.000Z', horarios: ['2026-12-04 10:00'], traceId: 't3' })!;
  assert.deepEqual(c.horarios, ['2026-12-04 10:00']);
  assert.equal(c.em, '2026-12-03T05:00:00.000Z');
});

test('review: um adiamento de turnos atrás não bloqueia a escolha que veio DEPOIS; escolher e adiar depois continua bloqueado', () => {
  assert.equal(aceitouOHorario(['vou ver com meu marido e te aviso', 'quinta 14h, Maria da Silva, pix'], OFERECIDOS), true);
  assert.equal(aceitouOHorario(['pode ser às 14h', 'na verdade te confirmo mais tarde'], OFERECIDOS), false);
  assert.equal(aceitouOHorario(['te confirmo mais tarde', 'pode marcar'], OFERECIDOS), true);
  assert.equal(aceitouOHorario(['vou ver com meu marido e te aviso', 'Maria da Silva'], OFERECIDOS), false, 'sem escolha depois do adiamento');
});

test('review: citar o dia para RECUSÁ-LO, a data de outra coisa e a transcrição de anexo não escolhem horário', () => {
  const datas = ['2026-12-10 09:00', '2026-12-10 14:00']; // quinta
  assert.equal(escolheuODia('quinta eu não posso', datas, AGORA_LOCAL), false);
  assert.equal(escolheuODia('hoje não dá, tenho compromisso', ['2026-12-03 15:00'], AGORA_LOCAL), false);
  assert.equal(escolheuODia('estou com dor desde o dia 10', datas, AGORA_LOCAL), false);
  assert.equal(escolheuODia('quinta não, sexta sim', ['2026-12-11 10:00'], AGORA_LOCAL), true, 'cada oração é julgada sozinha');
  assert.equal(escolheuODia('na quinta', datas, AGORA_LOCAL), true);
  assert.equal(escolheuODia('dia 10 fica bom', datas, AGORA_LOCAL), true);
  // o texto lido de uma imagem/PDF nunca é fala do paciente
  assert.equal(aceitouOHorario([`[imagem do cliente]: COMPROVANTE de Pix de quinta, dia 10, ok. Data 10/12`], datas), false);
  assert.equal(calcularEtapa(entrada([...OFERTA, H('[imagem do cliente]: receita médica, retorno dia 10, quinta, ok')])).etapa, 'oferecer');
});

test('review: cartão em «Agendado» sem data continua sendo agendado (não vende de novo); «Não compareceu» não é', () => {
  const agendado = calcularEtapa(entrada([H('oi'), A('Oi!'), H('posso mudar o horário?')], { cartao: { jaAgendadoOuPaciente: true, etapaDoCartao: 'Agendado' } }));
  assert.equal(agendado.etapa, 'agendado');
  const faltou = calcularEtapa(entrada([H('oi'), A('Oi!'), H('faltei, quero outro horário')], { cartao: { jaAgendadoOuPaciente: true, etapaDoCartao: 'Não compareceu' } }));
  assert.notEqual(faltou.etapa, 'agendado');
  assert.notEqual(faltou.etapa, 'paciente');
  // cancelada: o «Agendado» que ficou no cartão não vale
  const cancelada = calcularEtapa(entrada([H('oi')], { cartao: { jaAgendadoOuPaciente: true, etapaDoCartao: 'Agendado' }, consultaMarcada: { quando: '2026-12-10T10:30', estado: 'cancelada' } }));
  assert.notEqual(cancelada.etapa, 'agendado');
});

test('review: comprovante só conta DEPOIS de uma oferta feita e com menos de 48 h (quando a leitura traz a hora)', () => {
  const antes = calcularEtapa(entrada([H(COMPROVANTE), A('Recebi!'), H('quero marcar uma consulta')]));
  assert.notEqual(antes.etapa, 'pagar', 'comprovante de uma conversa sem oferta (outro pagamento) não é sinal desta venda');
  const velho = `${COMPROVANTE} [recebido-em:2026-11-20T10:00:00.000Z]`;
  assert.notEqual(calcularEtapa(entrada([...OFERTA, H('pode ser 14h'), A('A taxa é R$ 50.'), H(velho)])).etapa, 'pagar', 'comprovante de 13 dias atrás');
  const fresco = `${COMPROVANTE} [recebido-em:2026-12-03T12:00:00.000Z]`;
  assert.equal(calcularEtapa(entrada([...OFERTA, H('pode ser 14h'), A('A taxa é R$ 50.'), H(fresco)])).etapa, 'pagar');
});

// ══ #583 r3: o sênior reprovou a r2 por FALSOS ACEITES (a trava deixava marcar quem recusou) ═══════════════════════════════════
const FRASES_DE_RECUSA = ['não quero', 'Esse horário não dá', 'ok, mas nenhum desses serve', 'às 14h não posso', 'Oq pode ser isso?', 'Sim minha mãe passa pomada nas costas'];

test('r3 (1): negação por oração — recusa, pergunta e resposta a outra coisa NÃO aceitam o horário', () => {
  for (const frase of FRASES_DE_RECUSA) {
    assert.equal(aceitouOHorario([frase], OFERECIDOS, { palavraDeAceite: true, agoraLocal: AGORA_LOCAL }), false, `«${frase}»`);
    assert.equal(trava([...OFERTA, H(frase)]).dec.pode, false, `trava: «${frase}»`);
  }
  // «às 14h não posso» também não vira `confirmar`
  assert.notEqual(trava([...OFERTA, H('às 14h não posso')]).r.etapa, 'confirmar');
  // as aceitações de verdade continuam passando (respostas curtas, com ou sem vírgula)
  for (const frase of ['sim', 'Sim pode ser', 'pode marcar', 'ok, pode marcar sim', 'isso mesmo', 'fechado 👍', 'o primeiro', 'sim, às 14h']) {
    assert.equal(aceitouOHorario([frase], OFERECIDOS, { palavraDeAceite: true, agoraLocal: AGORA_LOCAL }), true, `«${frase}»`);
  }
  // uma oração recusa e a outra escolhe: cada uma é julgada sozinha
  assert.equal(aceitouOHorario(['às 14h não posso, mas às 10h30 pode ser'], OFERECIDOS, { palavraDeAceite: false }), true);
});

test('r3 (2): desistência (lista dirigida) zera o aceite — «Sim pode ser» seguido de «Não vou mais»', () => {
  assert.equal(aceitouOHorario(['Sim pode ser', 'Não vou mais'], OFERECIDOS), false);
  assert.equal(trava([...OFERTA, H('Sim pode ser'), A('Qual o seu nome?'), H('Não vou mais')]).dec.pode, false);
  for (const d of ['desconsidere', 'deixa pra lá', 'desisti', 'não quero mais']) {
    assert.equal(aceitouOHorario(['pode marcar', d], OFERECIDOS), false, d);
  }
  // voltou a escolher depois de desistir: religa
  assert.equal(aceitouOHorario(['Não vou mais', 'Pensei melhor, pode ser às 14h'], OFERECIDOS), true);
  // o «não» GENÉRICO não desliga: nas marcações reais legítimas o paciente aceitou e disse «não tenho pix» / «não precisa pagar nada»
  assert.equal(aceitouOHorario(['pode marcar', 'não tenho pix', 'Não tem que pagar nada, né?'], OFERECIDOS), true);
  assert.equal(trava([...OFERTA, H('pode ser 14h'), A('Pix antecipado ou na clínica?'), H('nao tenho pix')]).dec.pode, true);
});

test('r3 (2): caso real de Salto (anonimizado) — «Não pago nada adiantado pode desconsiderar por gentileza Não vou mais» e a Sofia marca', () => {
  const ms = [...OFERTA, H('pode ser quinta 14h'), A('Perfeito! Você prefere pagar antecipado no Pix (R$ 200) ou na clínica (R$ 250)?'), H('Não pago nada adiantado pode desconsiderar por gentileza Não vou mais')];
  const { r, dec } = trava(ms);
  assert.equal(dec.pode, false, 'a trava NÃO deixa marcar quem desistiu');
  assert.notEqual(r.etapa, 'confirmar');
});

test('r3 (3): recusa do dia por plantão, trabalho, viagem ou consulta — não é escolha («Amanhã estou de plantão», «Amanhã tenho uma consulta»)', () => {
  const amanha = ['2026-12-04 10:00', '2026-12-04 15:00'];
  for (const frase of ['Amanhã estou de plantão', 'Amanhã tenho uma consulta', 'amanhã estou trabalhando', 'amanhã vou estar viajando', 'amanhã tenho exame']) {
    assert.equal(escolheuODia(frase, amanha, AGORA_LOCAL), false, frase);
    assert.notEqual(calcularEtapa(entrada([H('quero marcar'), T('consultar_horarios', 'Horários CONFIRMADOS com a clínica em sex (2026-12-04): 10:00, 15:00.'), A('Tenho amanhã às 10:00 ou 15:00.'), H(frase)], { consultaDeHorarios: consultadaHa(1, amanha) })).etapa, 'confirmar', frase);
  }
  assert.equal(escolheuODia('amanhã de manhã', amanha, AGORA_LOCAL), true);
});

test('r3 (4): horário que só saiu da consulta DESTE turno exige escolha explícita (dia/hora); «ainda quero marcar» depois de 3 dias não aceita lista nova', () => {
  // oferta há 3 dias; o paciente volta, a Sofia consulta de novo e marca no mesmo turno
  const velha = [H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00, 10:30 ou 14:00.'), H('vou ver e te falo'), A('Fico no aguardo!'), H('ainda quero marcar')];
  const r = calcularEtapa(entrada(velha, { consultaDeHorarios: consultadaHa(72) }));
  const turnoNovo = { ...r, consultaVelha: false, consultouAgenda: true };
  assert.deepEqual(podeAgendar(turnoNovo, { consultouNesteTurno: true, horariosOferecidos: OFERECIDOS, agoraLocal: AGORA_LOCAL }).pode, false, 'palavra solta não aceita lista que ele nunca viu');
  // com escolha explícita (hora ou dia) passa
  const r2 = calcularEtapa(entrada([...velha.slice(0, -1), H('quero marcar quinta às 14h')], { consultaDeHorarios: consultadaHa(72) }));
  assert.deepEqual(podeAgendar({ ...r2, consultaVelha: false, consultouAgenda: true }, { consultouNesteTurno: true, horariosOferecidos: OFERECIDOS, agoraLocal: AGORA_LOCAL }), { pode: true });
  // sem consulta neste turno e com oferta vista, a palavra continua valendo
  assert.deepEqual(trava([...OFERTA.slice(0, 2), A('Tenho quinta, 10/12, às 14:00. Posso reservar nesse horário?'), H('sim, pode marcar')]).dec, { pode: true });
});

test('r3 (5): `pagar` que veio do COMPROVANTE não diz «aguarde o comprovante» nem «o Pix do sinal já foi enviado» (bloco nem exemplo)', () => {
  const ms = [...OFERTA, H('pode ser 14h'), A('A taxa de reserva é R$ 50: chave Pix do CNPJ da clínica.'), H(COMPROVANTE)];
  const r = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(1) }));
  assert.equal(r.etapa, 'pagar');
  const texto = textoDaEtapaNoPrompt(r, 'lead-1', { situacao: 'aceito' });
  assert.doesNotMatch(texto, /aguarde o comprovante|Pix do sinal já foi enviado|link\/Pix|Vou conferir o comprovante/i);
  assert.match(texto, /já mandou o comprovante/);
  assert.match(texto, /agendar_consulta/);
  // `pagar` do sinal gerado (outras unidades) mantém o texto de sempre
  const sinal = calcularEtapa(entrada([H('x'), T('consultar_horarios', CONSULTA), H('10:30'), T('gerar_sinal_pix', SINAL), A('Mandei o Pix.'), H('feito')], { consultaDeHorarios: consultadaHa(1) }));
  assert.match(textoDaEtapaNoPrompt(sinal, 'lead-1'), /Aguarde o comprovante/);
  assert.doesNotMatch(exemplosDaEtapa('pagar', 'k', { situacao: 'aceito' }), /Vou conferir o comprovante/);
});

test('r3 (pequeno): «a segunda» é a SEGUNDA OPÇÃO, não segunda-feira; «segunda-feira» e «na segunda» continuam sendo o dia', () => {
  const segunda = ['2026-12-07 09:00', '2026-12-07 14:00']; // segunda-feira
  assert.equal(escolheuODia('a segunda', segunda, AGORA_LOCAL), false);
  assert.equal(escolheuODia('o segundo', segunda, AGORA_LOCAL), false);
  assert.equal(escolheuODia('na segunda', segunda, AGORA_LOCAL), true);
  assert.equal(escolheuODia('segunda', segunda, AGORA_LOCAL), true);
  assert.equal(escolheuODia('a segunda-feira', segunda, AGORA_LOCAL), true);
  // e a ordinal continua aceitando como palavra (lista que ele viu)
  assert.equal(aceitouOHorario(['a segunda'], OFERECIDOS, { palavraDeAceite: true }), true);
});

test('r3 (contexto): a palavra solta só aceita se a pergunta da Sofia PEDE o aceite do horário (não «não é?», «qual fica melhor?», «fico no aguardo, combinado?»)', () => {
  const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // pedem aceite
  assert.equal(pedeAceite(sem('Consigo te encaixar segunda-feira, 23/11, às 7h. Posso reservar nesse horário?')), true);
  assert.equal(pedeAceite(sem('Entendi, sem problema. Confirma segunda-feira, 23/11, às 14:30 para o senhor?')), true);
  assert.equal(pedeAceite(sem('Tenho quinta às 14h. Topa?')), true);
  // não pedem
  assert.equal(pedeAceite(sem('Temos quinta às 10h30 ou às 14h. Qual fica melhor pra você?')), false);
  assert.equal(pedeAceite(sem('Seu horário de terça, 15h, ainda não está reservado, qualquer coisa me chama 💜 Esse Pilates já te ajudou, não é?')), false);
  assert.equal(pedeAceite(sem('Você tem tranquilidade pra confirmar com seu marido e me responder até esse horário, combinado?')), false);
  assert.equal(pedeAceite(sem('Posso te mostrar os horários disponíveis?')), false);
  assert.equal(pedeAceite(sem('Tudo certo, terça às 17h! Me manda seu nome.')), false);
  // e a palavra respeita isso, mesmo com o horário oferecido na lista
  assert.equal(aceitouOHorario(['sim'], OFERECIDOS, { palavraDeAceite: true, respondeA: [sem('Esse Pilates já te ajudou, não é?')] }), false);
  assert.equal(aceitouOHorario(['sim'], OFERECIDOS, { palavraDeAceite: true, respondeA: [sem('Posso reservar quinta às 14h?')] }), true);
});

test('r3 (disponibilidade): «tem quinta?» / «costumo ir de segunda» perguntam ou contam hábito — não escolhem o dia; «10,30hs eu vou» continua escolhendo', () => {
  const quinta = ['2026-12-10 09:00', '2026-12-10 14:00']; // quinta-feira
  assert.equal(escolheuODia('tem quinta?', quinta, AGORA_LOCAL), false);
  assert.equal(escolheuODia('será que existe quinta de manhã', quinta, AGORA_LOCAL), false);
  assert.equal(escolheuODia('geralmente na quinta eu trabalho', quinta, AGORA_LOCAL), false);
  assert.equal(escolheuODia('quinta então', quinta, AGORA_LOCAL), true);
  assert.deepEqual([...horasNoTexto('10,30hs')], ['10:30']);
  assert.equal(aceitouOHorario(['10,30hs eu vou'], ['2026-12-10 10:30'], { agoraLocal: AGORA_LOCAL }), true);
});

test('r3 (revisão): «depois de amanhã», «a segunda feira», «não tem problema», «vou ver como chego» e aceite com nome na mesma mensagem continuam escolhendo', () => {
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const depois = ['2026-12-05 14:00']; // AGORA_LOCAL + 2 dias
  assert.equal(escolheuODia('pode ser depois de amanhã', depois, '2026-12-03T10:00'), true);
  assert.equal(escolheuODia('depois da sexta eu volto', ['2026-12-04 10:00'], '2026-12-03T10:00'), false, '«depois de <dia>» adia');
  assert.equal(escolheuODia('pode ser a segunda feira', ['2026-12-07 09:00'], AGORA_LOCAL), true);
  assert.equal(aceitouOHorario(['às 14h não tem problema pra mim'], OFERECIDOS, { agoraLocal: AGORA_LOCAL }), true);
  assert.equal(aceitouOHorario(['pode ser quinta às 14h, vou ver como chego aí'], OFERECIDOS, { agoraLocal: AGORA_LOCAL }), true);
  assert.equal(aceitouOHorario(['pode ser quinta às 14h, vou ver com meu marido'], OFERECIDOS, { agoraLocal: AGORA_LOCAL }), false, 'ressalva dirigida desliga');
  const pede = [sem('Posso reservar quinta às 14h? E qual é o seu nome?')];
  assert.equal(aceitouOHorario(['Pode ser, meu nome é Maria Souza e pago no Pix'], OFERECIDOS, { palavraDeAceite: true, respondeA: pede }), true);
  assert.equal(pedeAceite(sem('Posso reservar quinta às 14h e te mandar o Pix do sinal?')), true);
  assert.equal(pedeAceite(sem('Prefere quinta às 14h?')), true);
  assert.equal(pedeAceite(sem('Atendemos das 8h às 18h. Qual horário fica melhor?')), false);
});

test('r3 (revisão): o bloco do comprovante só vale quando o comprovante é o motivo do `pagar` — Pix de sinal gerado depois devolve o texto do sinal', () => {
  const ms = [...OFERTA, H('pode ser 14h'), H(COMPROVANTE), A('Gerei um novo Pix.'), T('gerar_sinal_pix', SINAL)];
  const r = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(1) }));
  assert.equal(r.etapa, 'pagar');
  assert.equal(r.comprovanteDepoisDaOferta, false);
  assert.doesNotMatch(textoDaEtapaNoPrompt(r, 'lead-1'), /já mandou o comprovante/);
});

test('r3 (revisão): «Sim. Porém preciso de mais informações antes» não aceita (ressalva), mas «sim» seguido de nome e pagamento aceita', () => {
  const pede = ['posso reservar quinta as 14h?'];
  assert.equal(aceitouOHorario(['Sim. Porém preciso de mais informações de vcs antes.'], OFERECIDOS, { palavraDeAceite: true, respondeA: pede }), false);
  assert.equal(aceitouOHorario(['Sim, meu nome é Maria Souza e pago no Pix'], OFERECIDOS, { palavraDeAceite: true, respondeA: pede }), true);
});

test('r4 (1): «Não compareceu» com data passada → reoferece (não pergunta «como foi»); quem faltou e a data futura seguem como antes', () => {
  const cartao = { jaAgendadoOuPaciente: true, ehPaciente: false, etapaDoCartao: 'Não compareceu' };
  const r = calcularEtapa(entrada([H('oi'), A('Oi!'), H('não consegui ir, queria outro horário')], { cartao: { ...cartao, consultaNoCartao: '2026-11-30T09:00' } }));
  assert.ok(['acolher', 'qualificar', 'oferecer'].includes(r.etapa), `etapa ${r.etapa}`);
  assert.doesNotMatch(textoDaEtapaNoPrompt(r, 'l'), /pergunte como foi/);
  // data futura no cartão: continua agendado
  assert.equal(calcularEtapa(entrada([H('oi'), A('Oi!'), H('oi')], { cartao: { ...cartao, consultaNoCartao: '2026-12-20T09:00' } })).etapa, 'agendado');
});

test('r4 (2): «não peça de novo» só quando o código ACEITOU o comprovante; recusado diz o que falta; desconhecido não afirma nada', () => {
  const ms = [...OFERTA, H('pode ser 14h'), A('A taxa de reserva é R$ 50: chave Pix do CNPJ da clínica.'), H(COMPROVANTE)];
  const r = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(1) }));
  assert.equal(r.etapa, 'pagar');
  const aceito = textoDaEtapaNoPrompt(r, 'l', { situacao: 'aceito' });
  assert.match(aceito, /não peça de novo/);
  const recusado = textoDaEtapaNoPrompt(r, 'l', { situacao: 'recusado', codigo: 'favorecido_diferente', destino: 'reenviar' });
  assert.doesNotMatch(recusado, /não peça de novo/);
  assert.match(recusado, /NÃO aceitou/);
  assert.match(recusado, /destinatário/);
  assert.match(recusado, /peça o comprovante certo/);
  assert.doesNotMatch(recusado, /Sua consulta está marcada/);
  assert.match(textoDaEtapaNoPrompt(r, 'l', { situacao: 'recusado', codigo: 'valor_menor', destino: 'reenviar' }), /valor/);
  assert.match(textoDaEtapaNoPrompt(r, 'l', { situacao: 'recusado', codigo: 'sem_data', destino: 'reenviar' }), /data/);
  // recusa que vai para a equipe: não pede de novo nem promete
  const equipe = textoDaEtapaNoPrompt(r, 'l', { situacao: 'recusado', codigo: 'e2e_ja_usado', destino: 'equipe' });
  assert.match(equipe, /equipe/);
  assert.doesNotMatch(equipe, /não peça de novo|Sua consulta está marcada/);
  // sem análise (nó situar roda antes dela): não afirma que foi aceito
  const nada = textoDaEtapaNoPrompt(r, 'l');
  assert.doesNotMatch(nada, /não peça de novo|ACEITOU/);
  assert.match(nada, /não sabe se o código o aceitou/);
  assert.doesNotMatch(exemplosDaEtapa('pagar', 'k', { situacao: 'desconhecida' }), /Sua consulta está marcada/);
  assert.match(exemplosDaEtapa('pagar', 'k', { situacao: 'recusado', codigo: 'valor_menor', destino: 'reenviar' }), /NÃO chama agendar_consulta/);
});

test('r4 (3): pergunta que oferece OUTRO dia/horário não pede aceite — «sim» a «Quer que eu veja outro dia?» não aceita a quinta', () => {
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const outro = sem('Tenho quinta, 10/12, às 14h. Quer que eu veja outro dia?');
  assert.equal(pedeAceite(outro), false);
  assert.equal(pedeAceite(sem('Tenho quinta às 14h. Prefere um horário mais cedo?')), false);
  assert.equal(pedeAceite(sem('Tenho quinta às 14h. Quer que eu veja outra opção de horário?')), false);
  assert.equal(aceitouOHorario(['sim'], OFERECIDOS, { palavraDeAceite: true, respondeA: [outro] }), false);
  assert.equal(pedeAceite(sem('Tenho quinta às 14h. Posso reservar?')), true);
});

test('r4 (4): condicional, dinheiro/espera e «quero saber mais» zeram o aceite (as 5 frases do ataque do sênior)', () => {
  const pede = [semAcentoDoTeste('Posso reservar quinta às 14h?')];
  const aceita = (f: string) => aceitouOHorario([f], OFERECIDOS, { palavraDeAceite: true, respondeA: pede, agoraLocal: AGORA_LOCAL });
  assert.equal(aceita('pode ser, mas só se for de manhã'), false, 'condicional');
  assert.equal(aceita('Sim, quero saber mais sobre o tratamento'), false, 'quero saber mais');
  assert.equal(aceita('sim, mas não tenho dinheiro agora'), false, 'sem dinheiro');
  assert.equal(aceita('tá caro, vou esperar'), false, 'caro/esperar');
  assert.equal(aceita('Sim, mas depende do meu trabalho'), false, 'depende');
  assert.equal(aceita('sim, mas tá puxado pra mim'), false, 'puxado');
  assert.equal(aceita('Sim, só mês que vem'), false, 'mês que vem');
  assert.equal(aceita('sim, estou sem condições agora'), false, 'sem condições');
  assert.equal(aceita('Sim, tenho uma dúvida'), false, 'dúvida');
  // e continuam aceitando o que não é ressalva
  assert.equal(aceita('Sim, sem dúvida!'), true);
  assert.equal(aceita('pode ser quinta às 14h'), true);
  assert.equal(aceita('Sim, pode marcar'), true);
});
function semAcentoDoTeste(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

test('r4 (revisão): faltou com data passada ignora a marcação que a própria Sofia fez antes (agendar_consulta no histórico) e a da franquia', () => {
  const MARCADA = 'Consulta marcada para 2026-11-30 às 09:00 (id 1)';
  const cartao = { jaAgendadoOuPaciente: true, ehPaciente: false, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-11-30T09:00' };
  const ms = [H('quero marcar'), T('consultar_horarios', CONSULTA), A('Tenho quinta às 09:00.'), H('pode ser'), T('agendar_consulta', MARCADA), A('Marcada!'), H('queria remarcar, faltei')];
  const r = calcularEtapa(entrada(ms, { cartao, consultaMarcada: { quando: '2026-11-30T09:00', estado: 'confirmada' } }));
  assert.ok(['qualificar', 'oferecer'].includes(r.etapa), `etapa ${r.etapa}`);
  // sem o «Não compareceu» a mesma conversa segue sendo pós-consulta/agendado
  const sem = calcularEtapa(entrada(ms, { cartao: { ...cartao, etapaDoCartao: 'Agendado' }, consultaMarcada: { quando: '2026-11-30T09:00', estado: 'confirmada' } }));
  assert.equal(sem.etapa, 'pos_consulta');
});

test('r4 (revisão): «cara» (gíria), «se for possível», «sem dúvida» e proposta com «ou procuro outro dia» NÃO zeram nem anulam o aceite', () => {
  const pede = [semAcentoDoTeste('Posso reservar quinta às 14h?')];
  const aceita = (f: string) => aceitouOHorario([f], OFERECIDOS, { palavraDeAceite: true, respondeA: pede, agoraLocal: AGORA_LOCAL });
  assert.equal(aceita('Sim, pode marcar, cara'), true);
  assert.equal(aceita('Fechado cara'), true);
  assert.equal(aceita('quinta às 14h, se for possível'), true);
  assert.equal(aceita('Sim, não tenho dúvida'), true);
  assert.equal(pedeAceite(semAcentoDoTeste('Posso reservar quinta às 14h ou procuro outro dia?')), true);
  assert.equal(pedeAceite(semAcentoDoTeste('Confirmo quinta às 14h ou prefere mais tarde?')), true);
});

test('r4 (revisão): unidade sem conferência por código mantém o texto de sempre; `data_incoerente` não vira «falta a data»', () => {
  const ms = [...OFERTA, H('pode ser 14h'), H(COMPROVANTE)];
  const r = calcularEtapa(entrada(ms, { consultaDeHorarios: consultadaHa(1) }));
  const t = textoDaEtapaNoPrompt(r, 'l', { situacao: 'sem_analise' });
  assert.match(t, /regras de pagamento da unidade/);
  assert.match(t, /agendar_consulta/);
  assert.match(exemplosDaEtapa('pagar', 'k', { situacao: 'sem_analise' }), /agendar_consulta/);
  const incoerente = textoDaEtapaNoPrompt(r, 'l', { situacao: 'recusado', codigo: 'data_incoerente', destino: 'reenviar' });
  assert.doesNotMatch(incoerente, /falta .*data/);
  assert.match(incoerente, /legível/);
});

// ── r5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('r5 (1): cartão «Não compareceu» com a data antiga, mas a franquia JÁ tem consulta futura → agendado (a consulta nova vence)', () => {
  const cartao = { jaAgendadoOuPaciente: true, ehPaciente: false, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-11-30T09:00' };
  const ms = [H('oi'), A('Oi!'), H('obrigada')];
  // a equipe remarcou na franquia: consulta futura, cartão ainda parado em «Não compareceu» com a data de antes
  for (const estado of ['confirmada', 'nao_confirmada'] as const) {
    const r = calcularEtapa(entrada(ms, { cartao, consultaMarcada: { quando: '2026-12-10T14:00', estado } }));
    assert.equal(r.etapa, 'agendado', `estado ${estado}: ${r.etapa} (${r.motivo})`);
    // e a trava não deixa marcar de novo por cima: quem está agendado tem a trava do remarcar
    assert.match(textoDaEtapaNoPrompt(r, 'l'), /Não ofereça outros horários nem marque de novo/);
  }
  // a consulta da franquia que é a MESMA que faltou (data passada) ou sem data continua ignorada: reoferece
  for (const quando of ['2026-11-30T09:00', null]) {
    const r = calcularEtapa(entrada(ms, { cartao, consultaMarcada: { quando, estado: 'confirmada' } }));
    assert.ok(['qualificar', 'oferecer'].includes(r.etapa), `quando ${quando}: ${r.etapa}`);
  }
  // consulta futura CANCELADA na franquia não conta
  const cancelada = calcularEtapa(entrada(ms, { cartao, consultaMarcada: { quando: '2026-12-10T14:00', estado: 'cancelada' } }));
  assert.ok(['qualificar', 'oferecer'].includes(cancelada.etapa), cancelada.etapa);
});

test('r5 (1): cartão «Não compareceu» com a data antiga e a Sofia REMARCOU neste atendimento (data futura) → agendado; marcação já passada segue ignorada', () => {
  const cartao = { jaAgendadoOuPaciente: true, ehPaciente: false, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-11-30T09:00' };
  const base = [H('faltei, quero outro horário'), T('consultar_horarios', CONSULTA), A('Tenho quinta, 10/12, às 09:00, 10:30 ou 14:00. Qual prefere?'), H('pode ser às 10h30')];
  const casos: Array<[string, string]> = [
    ['agendar_consulta', 'Consulta marcada para quinta-feira, 10/12/2026 às 10:30. Sinal Pix pendente.'],
    ['agendar_consulta', 'Consulta marcada para quinta 10/12 às 10:30. Sinal Pix pendente.'],
    ['agendar_consulta', 'Consulta marcada para 2026-12-10 às 10:30 (id 1)'],
    ['remarcar_consulta', 'Remarcada de segunda-feira, 30/11/2026 às 09:00 para quinta-feira, 10/12/2026 às 10:30. Sinal Pix pendente.'],
    ['remarcar_consulta', 'A CONSULTA NOVA ESTÁ MARCADA para quinta-feira, 10/12/2026 às 10:30 — pode confirmar isso ao paciente. MAS eu NÃO consegui cancelar a anterior, de segunda-feira, 30/11/2026 às 09:00.'],
  ];
  for (const [nome, texto] of casos) {
    const r = calcularEtapa(entrada([...base, T(nome, texto), A('Marcada!'), H('obrigada')], { cartao, consultaDeHorarios: consultadaHa(1) }));
    assert.equal(r.etapa, 'agendado', `${texto.slice(0, 40)} → ${r.etapa} (${r.motivo})`);
    assert.match(r.motivo, /marcou neste atendimento/);
  }
  // a marcação é a ANTIGA (já passou): não vale — reoferece (o teste de r4 já cobre com a franquia)
  const antiga = calcularEtapa(entrada([...base, T('agendar_consulta', 'Consulta marcada para segunda-feira, 30/11/2026 às 09:00.'), A('Marcada!'), H('faltei')], { cartao }));
  assert.ok(['qualificar', 'oferecer'].includes(antiga.etapa), antiga.etapa);
  // marcação sem data legível: não prova nada, segue ignorada
  const semData = calcularEtapa(entrada([...base, T('agendar_consulta', 'Consulta marcada para o dia combinado.'), A('Marcada!'), H('obrigada')], { cartao }));
  assert.ok(['qualificar', 'oferecer'].includes(semData.etapa), semData.etapa);
  // marcou a futura e DEPOIS cancelou: não é agendado
  const cancelou = calcularEtapa(entrada([...base, T('agendar_consulta', 'Consulta marcada para quinta 10/12 às 10:30.'), A('Marcada!'), H('cancela'), T('cancelar_consulta', 'Consulta de Rosa cancelada.'), A('Cancelei.')], { cartao }));
  assert.notEqual(cancelou.etapa, 'agendado');
  // sem o «Não compareceu» nada muda: marcação futura = agendado
  assert.equal(calcularEtapa(entrada([...base, T('agendar_consulta', 'Consulta marcada para quinta 10/12 às 10:30.'), A('Marcada!'), H('obrigada')])).etapa, 'agendado');
});

test('r5 (1): `agendar_consulta` não é recusado para quem a franquia já tem agendado depois de faltar; `quandoDaMarcacao` lê as três formas do texto', () => {
  const cartao = { jaAgendadoOuPaciente: true, ehPaciente: false, etapaDoCartao: 'Não compareceu', consultaNoCartao: '2026-11-30T09:00' };
  const r = calcularEtapa(entrada([H('oi'), A('Oi!'), H('oi')], { cartao, consultaMarcada: { quando: '2026-12-10T14:00', estado: 'confirmada' } }));
  assert.deepEqual(podeAgendar(r, { consultouNesteTurno: false, horariosOferecidos: [] }), { pode: true });
  const L = '2026-12-03T12:00';
  assert.equal(quandoDaMarcacao('Consulta marcada para terça-feira, 08/09/2026 às 10:30. Pix pendente 12/12/2026.', L), '2026-09-08T10:30');
  assert.equal(quandoDaMarcacao('Remarcada de segunda-feira, 07/12/2026 às 09:00 para quinta-feira, 10/12/2026 às 14:00. Sinal.', L), '2026-12-10T14:00');
  assert.equal(quandoDaMarcacao('Remarcada para quinta-feira, 10/12/2026 às 14:00.', L), '2026-12-10T14:00');
  assert.equal(quandoDaMarcacao('A CONSULTA NOVA ESTÁ MARCADA para quinta-feira, 10/12/2026 às 14:00 — ok. MAS a anterior, de 01/12/2026 às 09:00.', L), '2026-12-10T14:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para 2026-11-30 às 09:00 (id 1)', L), '2026-11-30T09:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para quinta 10/12 às 10:30.', L), '2026-12-10T10:30');
  // sem ano, mais de 6 meses para trás: é do ano seguinte («02/01» dito em dezembro)
  assert.equal(quandoDaMarcacao('Consulta marcada para sexta 02/01 às 08:00.', L), '2027-01-02T08:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para o dia combinado.', L), null);
  assert.equal(quandoDaMarcacao('Consulta de Rosa cancelada.', L), null);
});

test('r5 (2): frases de ataque — o «sim» que vem com ressalva NÃO aceita; o que só parece ressalva continua aceitando', () => {
  const pede = [semAcentoDoTeste('Posso reservar quinta às 14h?')];
  const aceita = (f: string) => aceitouOHorario([f], OFERECIDOS, { palavraDeAceite: true, respondeA: pede, agoraLocal: AGORA_LOCAL });
  // vazavam na r4
  assert.equal(aceita('Sim, mas tô sem grana'), false, 'grana');
  assert.equal(aceita('pode ser, só que não tenho grana agora'), false, 'não tenho grana');
  assert.equal(aceita('Sim, se der'), false, 'se der');
  assert.equal(aceita('pode ser, caso eu consiga'), false, 'caso eu consiga');
  assert.equal(aceita('Sim, se eu conseguir'), false, 'se eu conseguir');
  assert.equal(aceita('Sim. Deixa eu ver com meu marido'), false, 'deixa eu ver com');
  assert.equal(aceita('ok, preciso falar com minha esposa antes'), false, 'preciso falar com');
  assert.equal(aceita('Tenho que ver com meu marido'), false, 'tenho que ver com');
  assert.equal(aceita('Sim. Antes queria saber o valor'), false, 'antes queria saber o valor');
  assert.equal(aceita('Sim, antes de marcar preciso saber os valores'), false, 'antes de marcar preciso saber');
  assert.equal(aceita('pode ser, mas primeiro quero saber o preço'), false, 'primeiro quero saber');
  assert.equal(aceita('Sim, preciso de mais informações'), false, 'preciso de mais informações');
  assert.equal(aceita('Sim, mas só se for de manhã'), false, 'só se for');
  assert.equal(aceita('ok, vou esperar receber meu salário'), false, 'vou esperar receber');
  // ficavam recusadas à toa na r4
  assert.equal(aceita('Pode marcar. Me manda as informações do endereço'), true, 'informações do endereço');
  assert.equal(aceita('Pode marcar. Segue as informações: Maria Souza, CPF 000.000.000-00'), true, 'segue as informações');
  assert.equal(aceita('Fechado, vou esperar a sua confirmação'), true, 'vou esperar a sua confirmação');
  assert.equal(aceita('Fechado, vou esperar a confirmação'), false, 'r7: sem dizer de quem, zera');
  assert.equal(aceita('Sim, vou esperar o seu retorno'), true, 'vou esperar o retorno');
  assert.equal(aceita('Pode ser quinta, se for melhor pra vocês'), true, 'se for melhor pra vocês');
  assert.equal(aceita('Sim, se for mais fácil pra clínica'), true, 'se for mais fácil pra clínica');
  assert.equal(aceita('Pode marcar, deixa eu te passar meu nome: Maria'), true, 'deixa eu te passar');
  assert.equal(aceita('Sim, deixa eu falar uma coisa: pode marcar'), true, 'deixa eu falar uma coisa');
  assert.equal(aceita('Sim, se der certo vai ser ótimo'), true, 'se der certo');
  // o que a r4 já barrava continua barrado, e o que já passava continua passando
  assert.equal(aceita('Sim, tenho uma dúvida'), false);
  assert.equal(aceita('Sim, sem dúvida!'), true);
  assert.equal(aceita('quinta às 14h, se for possível'), true);
});

test('r5 (revisão): «sim, mas quinta não posso» / «ok, mas às 14h não dá» NÃO aceitam; «sim, não tenho Pix» segue como estava', () => {
  const pede = [semAcentoDoTeste('Posso reservar quinta às 14h?')];
  const aceita = (f: string) => aceitouOHorario([f], OFERECIDOS, { palavraDeAceite: true, respondeA: pede, agoraLocal: AGORA_LOCAL });
  assert.equal(aceita('sim, mas quinta não posso'), false);
  assert.equal(aceita('ok, mas às 14h não dá'), false);
  assert.equal(aceita('Sim, mas 14h não posso'), false);
  assert.equal(aceita('Sim, não tenho Pix'), true);
  assert.equal(aceita('Sim, não tem problema'), true);
  // o «não» de outra coisa na mesma frase do dia (caso real: «…no dia 1º na terça eu vou tá, só me fala o caminho que eu não não sei usar o Waze»)
  assert.equal(aceita('Sim, quinta eu vou estar lá, só que eu não sei usar o Waze'), true);
  assert.equal(aceita('Sim, não precisa pagar nada'), true);
  assert.equal(aceitouOHorario(['quinta não posso, mas às 10h30 pode'], OFERECIDOS, { palavraDeAceite: false, agoraLocal: AGORA_LOCAL }), true, 'recusa e depois escolhe outra hora oferecida');
});

// ── r6 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const DOIS_DIAS = ['2026-12-03 15:00', '2026-12-10 14:00', '2026-12-11 09:00', '2026-12-11 10:30'];
const aceitaR6 = (f: string, pergunta: string, ofer: readonly string[] = DOIS_DIAS) =>
  aceitouOHorario([f], ofer, { palavraDeAceite: true, respondeA: [semAcentoDoTeste(pergunta)], agoraLocal: AGORA_LOCAL });

test('r6 (1): escolher um horário e recusar OUTRO na mesma fala não derruba o aceite; recusar o escolhido derruba', () => {
  const sexta = 'Posso reservar sexta às 9h?';
  assert.equal(aceitaR6('sexta sim, quinta não posso', sexta), true);
  assert.equal(aceitaR6('às 9h pode, às 14h não dá', sexta), true);
  assert.equal(aceitaR6('Sim, mas quinta não posso', sexta), true, 'o «sim» é da sexta; a quinta é outra');
  assert.equal(aceitaR6('quinta não posso, mas sexta às 9h pode', sexta), true);
  // recusar o que ele escolheu / o que a Sofia propôs
  assert.equal(aceitaR6('Sim, mas sexta não posso', sexta), false);
  assert.equal(aceitaR6('Sim, mas às 9h não dá', sexta), false);
  assert.equal(aceitaR6('sexta sim, na verdade sexta não posso', sexta), false);
  assert.equal(aceitaR6('às 14h pode, às 14h não dá', 'Posso reservar quinta às 14h?'), false);
});

test('r6 (2): «infelizmente» e «impossível» soltos e «não posso pagar» NÃO derrubam o aceite', () => {
  const quinta = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim. Infelizmente só consigo quinta', quinta), true);
  assert.equal(aceitaR6('Sim. É impossível eu faltar', quinta), true);
  const hoje = 'Posso reservar hoje às 15h?';
  assert.equal(aceitaR6('Sim. Hoje não posso pagar, pago lá', hoje), true);
  assert.equal(aceitaR6('Sim, hoje não consigo pagar antes', hoje), true);
  // a recusa do dia com o dia colado continua derrubando
  assert.equal(aceitaR6('Sim, mas hoje não posso', hoje), false);
  assert.equal(aceitaR6('Sim, mas hoje não consigo ir', hoje), false);
});

test('r6 (3): «vou esperar a confirmação/retorno» só vale quando quem responde é a clínica', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, vou esperar a confirmação', q), false, 'r7: sem dizer de quem é a confirmação, zera');
  assert.equal(aceitaR6('Sim, vou esperar o retorno de vocês', q), true);
  assert.equal(aceitaR6('Sim, vou esperar a resposta da clínica', q), true);
  assert.equal(aceitaR6('Sim, vou esperar a resposta do meu marido', q), false);
  assert.equal(aceitaR6('Sim, vou esperar o retorno da minha filha', q), false);
  assert.equal(aceitaR6('Sim, vou esperar a minha filha chegar', q), false);
});

test('r6 (4): «preciso das informações antes» / «quero as informações antes» zeram; «as informações do endereço» não', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, mas preciso das informações antes', q), false);
  assert.equal(aceitaR6('Sim, quero as informações antes', q), false);
  assert.equal(aceitaR6('Sim, preciso de informações antes de pagar', q), false);
  assert.equal(aceitaR6('Pode marcar. Me manda as informações do endereço', q), true);
  assert.equal(aceitaR6('Sim, quero as informações do endereço', q), false, 'r7: quero as informações zera, com ou sem «antes»');
  assert.equal(aceitaR6('Sim, preciso das informações para a consulta', q), false, 'r7');
});

test('r6 (5): «quinta não tem como» e «quinta eu sempre trabalho, não posso» derrubam o aceite da quinta', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('sim, mas quinta não tem como', q), false);
  assert.equal(aceitaR6('Sim, quinta eu sempre trabalho, não posso', q), false);
  assert.equal(aceitaR6('Sim, quinta às 14h. Eu sempre trabalho de manhã', q), true);
  assert.equal(aceitaR6('Sim, quinta às 14h. Não posso pagar adiantado', q), true);
  // caso real (boa-vista 22549541): «amanhã à tarde» escolhido, e a recusa seguinte tem o PRÓPRIO dia («hj», que não reconheço) — não herda o de antes
  assert.equal(aceitaR6('Amanhã a tarde. Lembrei que não posso hj à tarde.', 'Tenho hoje às 14h ou amanhã às 15h30. Qual prefere?', ['2026-12-03 14:00', '2026-12-04 15:30']), true);
});

test('r6 (nits): «se der certo no meu trabalho» zera, «se der certo» sozinho não; data sem ano vai para o ano anterior; 31/02 não existe', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, se der certo no meu trabalho', q), false);
  assert.equal(aceitaR6('Sim, se der certo pra mim', q), false);
  assert.equal(aceitaR6('Sim, se der certo vai ser ótimo', q), true);
  assert.equal(quandoDaMarcacao('Consulta marcada para sexta 18/12 às 08:00.', '2027-01-05T10:00'), '2026-12-18T08:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para quarta 06/01 às 08:00.', '2026-12-20T10:00'), '2027-01-06T08:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para 31/02/2026 às 08:00.', '2026-12-03T12:00'), null);
  assert.equal(quandoDaMarcacao('Consulta marcada para 29/02/2027 às 08:00.', '2026-12-03T12:00'), null);
  assert.equal(quandoDaMarcacao('Consulta marcada para terça-feira, 29/02/2028 às 08:00.', '2028-01-03T12:00'), '2028-02-29T08:00');
  assert.equal(quandoDaMarcacao('Remarcada de segunda-feira, 07/12/2026 às 09:00 para quinta-feira, 10/12/2026 às 14:00. Sinal até 12/12/2026.', '2026-12-03T12:00'), '2026-12-10T14:00');
});

test('r6 (revisão): «não vai ser possível», «não pode», «não consigo chegar» recusam; dia e hora se cruzam pelas vagas; proposta fora das 2 últimas frases', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, mas quinta não vai ser possível', q), false);
  assert.equal(aceitaR6('Sim, mas quinta não pode', q), false);
  assert.equal(aceitaR6('Sim, mas às 14h não consigo chegar', q), false);
  assert.equal(aceitaR6('Sim, mas quinta não posso sair do trabalho', q), false);
  assert.equal(aceitaR6('Sim, mas quinta não posso pagar', q), true, 'não posso PAGAR não é recusa do dia');
  // dia escolhido, hora recusada (e o contrário)
  const umaQuinta = ['2026-12-10 14:00', '2026-12-11 09:00']; // sem «hoje»: a quinta de hoje seria uma 2ª quinta
  assert.equal(aceitaR6('quinta, mas às 14h não dá', 'Qual prefere?', umaQuinta), false);
  assert.equal(aceitaR6('às 14h, mas quinta não dá', 'Qual prefere?', umaQuinta), false);
  // a mesma hora em dois dias: recusar a quinta não derruba a escolha da sexta
  const duas = ['2026-12-10 09:00', '2026-12-11 09:00'];
  assert.equal(aceitaR6('sexta às 9h pode, quinta às 9h não posso', 'Qual prefere?', duas), true);
  assert.equal(aceitaR6('quinta às 9h pode, quinta às 9h não posso', 'Qual prefere?', duas), false);
  // o «sim» aceita uma proposta que NÃO está nas duas últimas frases / sem o que ele respondia: qualquer recusa direta de vaga oferecida desliga
  assert.equal(aceitaR6('Sim, mas quinta não posso', 'Tenho quinta às 14h. Posso reservar? Qual é o seu nome? Qual seu CPF?', ['2026-12-10 14:00']), false);
  assert.equal(aceitaouSemContexto('Sim, mas quinta não posso'), false);
  assert.equal(aceitaouSemContexto('Sim'), true);
});
function aceitaouSemContexto(f: string): boolean {
  return aceitouOHorario([f], OFERECIDOS, { palavraDeAceite: true, agoraLocal: AGORA_LOCAL });
}

test('r6 (revisão): «vou esperar» só cai quando a resposta é de pessoa da família; «se der certo na quinta» não é ressalva; 29/02 sem ano', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, vou esperar a confirmação do agendamento', q), false, 'r7');
  assert.equal(aceitaR6('Sim, vou esperar a ligação da Sofia', q), false, 'r7');
  assert.equal(aceitaR6('Sim, vou esperar o retorno da minha esposa', q), false);
  assert.equal(aceitaR6('Sim, vou esperar a resposta do meu chefe', q), false);
  assert.equal(aceitaR6('Sim, se der certo na quinta às 14h', q), true);
  assert.equal(aceitaR6('Sim, se der certo no meu trabalho', q), false);
  assert.equal(quandoDaMarcacao('Consulta marcada para terça 29/02 às 08:00.', '2027-12-20T10:00'), '2028-02-29T08:00');
  assert.equal(quandoDaMarcacao('Consulta marcada para quinta 10/12 às 08:00.', '2026-12-03T10:00'), '2026-12-10T08:00');
});

test('r6 (2ª revisão): «mas» sem oração vazia; trocar de vaga e recusar a antiga; ordinal; «não dá pra pagar»; «informações antes»', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, quinta às 14h. Mas não posso.', q), false);
  assert.equal(aceitaR6('Sim, quinta, mas não posso', q), false);
  assert.equal(aceitaR6('Sim, mas quinta não tenho como', q), false);
  assert.equal(aceitaR6('Sim, mas quinta não poderei', q), false);
  assert.equal(aceitaR6('Sim, hoje não posso pagar, pago lá', 'Posso reservar hoje às 15h?'), true);
  // NÃO coberto de propósito: «não dá pra pagar» já era DESISTENCIA na r4 (não dá pra…); alargar a regra para isso é o que o sênior mandou não fazer
  assert.equal(aceitaR6('Sim, hoje não dá pra pagar', 'Posso reservar hoje às 15h?'), false);
  // trocou a quinta pela sexta e recusou a quinta: a sexta continua aceita
  assert.equal(aceitouOHorario(['quinta às 14h', 'melhor sexta às 9h', 'quinta não posso'], DOIS_DIAS, { palavraDeAceite: false, agoraLocal: AGORA_LOCAL }), true);
  assert.equal(aceitouOHorario(['quinta às 14h', 'quinta não posso'], DOIS_DIAS, { palavraDeAceite: false, agoraLocal: AGORA_LOCAL }), false);
  // ordinal: «a segunda» escolhe uma das opções; recusar OUTRA não derruba
  assert.equal(aceitaR6('a segunda, mas quinta não posso', 'Tenho quinta às 14h, sexta às 9h ou sexta às 10:30. Qual prefere?'), true);
  assert.equal(aceitaR6('Sim, preciso da informação antes', q), false);
  assert.equal(aceitaR6('Sim, quero as informações do endereço antes de ir', q), false, 'r7');
  assert.equal(aceitaR6('Sim, vou esperar a confirmação do meu agendamento', q), false, 'r7');
  assert.equal(aceitaR6('Sim, vou esperar a confirmação da minha consulta', q), false, 'r7');
  assert.equal(aceitaR6('Sim, vou esperar a resposta da minha esposa', q), false);
});

test('r6 (3ª revisão): compromisso não é recusa; «sim» a duas propostas; recusa seca sem dia; escolha que não casa vaga', () => {
  const q = 'Posso reservar quinta às 14h?';
  assert.equal(aceitaR6('Sim, quinta às 14h. Não posso faltar', q), true);
  assert.equal(aceitaR6('Sim, quinta às 14h, não posso atrasar', q), true);
  assert.equal(aceitaR6('Sim, quinta às 14h, não posso esquecer', q), true);
  // a Sofia propôs duas vagas e o «sim» vem com recusa de uma delas: não dá para saber qual ele aceitou
  assert.equal(aceitaR6('Sim, mas quinta não posso', 'Posso reservar quinta às 14h? Ou prefere sexta às 9h?'), false);
  assert.equal(aceitaR6('Sim', 'Posso reservar quinta às 14h? Ou prefere sexta às 9h?'), true);
  // recusa seca de 4 palavras, e sem nenhum dia antes
  assert.equal(aceitaR6('Sim, quinta eu sempre trabalho, não vai ser possível', q), false);
  assert.equal(aceitaR6('Sim. Não posso', q), false);
  assert.equal(aceitaR6('Sim. Não posso pagar', q), true);
  // escolha que não casa nenhuma vaga («quinta às 9h», o 9h só existe na sexta) seguida de recusa
  assert.equal(aceitaR6('quinta às 9h. Mas quinta não posso', 'Qual prefere?'), false);
});

test('r7: «vou esperar…» zera salvo se nada vem depois ou se quem responde é a clínica; «informações» sem «antes»; «vou deixar por enquanto» / «volto a falar»', () => {
  const q = 'Posso reservar quinta às 14h?';
  for (const f of ['Sim, vou esperar a resposta dele', 'Sim, vou esperar a resposta do convênio', 'Sim, vou esperar a resposta da empresa', 'Sim, vou esperar a resposta do meu namorado', 'Sim, vou esperar a confirmação do meu trabalho', 'Sim, vou esperar a resposta da minha tia', 'Sim, vou esperar a resposta do meu marido'])
    assert.equal(aceitaR6(f, q), false, f);
  for (const f of ['Sim, vou esperar a confirmação de vocês', 'Fechado, vou esperar a sua confirmação', 'Sim, vou esperar o retorno de vocês', 'Sim, vou esperar a resposta da clínica', 'Sim, vou esperar', 'Sim, vou esperar então', 'Sim, vou esperar vocês'])
    assert.equal(aceitaR6(f, q), true, f);
  for (const f of ['Sim, preciso das informações', 'Sim, quero as informações primeiro', 'Sim, preciso das informações do valor antes'])
    assert.equal(aceitaR6(f, q), false, f);
  for (const f of ['Pode marcar. Me manda as informações do endereço', 'Pode marcar. Segue as informações: Maria Souza, CPF 000.000.000-00'])
    assert.equal(aceitaR6(f, q), true, f);
  assert.equal(aceitaR6('acho que vou deixar por enquanto… qq coisa volto a falar com você, obg pelas informações', q), false);
  for (const f of ['Sim, vou esperar 😊', 'Sim, vou esperar!', 'Sim, vou esperar então 🙏', 'Sim, vou esperar você', 'Sim, vou esperar vc']) assert.equal(aceitaR6(f, q), true, f);
  assert.equal(aceitaR6('Sim, vou deixar pra depois', q), false);
  assert.equal(aceitaR6('Sim, volto a falar com vocês', q), false);
  // quem deixa só o pagamento, ou fala do que já foi dito, segue aceitando
  assert.equal(aceitaR6('Sim, quinta às 14h. Obrigado pelas informações', q), true);
});

test('r8: «vou esperar…» só deixa de zerar quando NADA vem depois (e nada vem antes na oração, nem um «mas»)', () => {
  const q = 'Posso reservar quinta às 14h?';
  for (const f of ['Sim, vou esperar seu retorno sobre o valor', 'Sim, vou esperar vocês abrirem horário em janeiro', 'Sim, mas vou esperar', 'Sim, na verdade vou esperar', 'Na verdade vou esperar', 'Sim, vou esperar a sua confirmação sobre o valor', 'Sim, vou esperar a confirmação de vocês em janeiro', 'Sim, mas, vou esperar', 'Sim, porém vou esperar'])
    assert.equal(aceitaR6(f, q), false, f);
  for (const f of ['Sim, vou esperar', 'Sim, vou esperar então', 'Sim, vou esperar vocês', 'Fechado, vou esperar a sua confirmação', 'Sim, vou esperar a confirmação de vocês!', 'Sim, vou esperar o retorno da clínica 🙏'])
    assert.equal(aceitaR6(f, q), true, f);
});
