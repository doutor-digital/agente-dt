/**
 * Janela de envio da régua do CRM por unidade. A da rede da Suzanne é TODO DIA, 08–21 h, inclusive sábado, domingo e feriado (decisão do João, 26/12/2026). O mecanismo aceita
 * janela que fecha dias e feriado: os testes dele usam a `RESTRITA` (seg–sex 07–21 h, sem feriado, a da rede entre 24 e 26/12). Serviço (lembrete, confirmação, sinal, notas
 * internas) fica como sempre (seg–sáb, 08–20 h); as outras unidades seguem no padrão, no FUSO da unidade (Boa Vista é UTC−4).
 * Datas: 2026-11-16 é segunda; 2026-12-25 (Natal) é sexta; Belém/Brasília é UTC−3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { janelaDeSempre, janelaEstaAberta, janelasDaUnidade, lerJanelaConfigurada, proximaAberturaDa, REGRAS_DE_SERVICO, REGRAS_INTERNAS, tipoDaRegra, type JanelaDaRegua } from './chatwoot-regua-janela.js';
import { decidirRegua, janelaAberta, limiteDe, proximaAbertura, type AjustesDaRegua, type ConversaRegua, type DadosDaUnidade, type Visto } from './chatwoot-regua.js';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const { REGRAS_COM_DESCRICAO } = await import('./robos-catalogo.js');
const { aplicarConfigs, configDaLinha, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const { dadosDaUnidadeDaRegua } = await import('./chatwoot-regua-worker.js');

const SP = 'America/Sao_Paulo';
const BV = 'America/Boa_Vista';
const RESTRITA = { dias: [1, 2, 3, 4, 5], inicio: 7, fim: 21, feriados: true };
const Z = (s: string) => new Date(s);
const HORA = 3600_000;
const j = (fuso = SP, cfg: unknown = RESTRITA) => janelasDaUnidade(fuso, cfg);

test('lerJanelaConfigurada: aceita o formato certo; qualquer defeito vira «sem janela própria» (nunca uma janela absurda)', () => {
  assert.deepEqual(lerJanelaConfigurada(RESTRITA), { dias: [1, 2, 3, 4, 5], inicio: 7, fim: 21, feriados: true });
  assert.deepEqual(lerJanelaConfigurada({ dias: [5, 1, 1], inicio: 0, fim: 24 }), { dias: [1, 5], inicio: 0, fim: 24, feriados: false });
  for (const ruim of [null, undefined, 'seg-sex', [], {}, { dias: [], inicio: 7, fim: 21 }, { dias: [7], inicio: 7, fim: 21 }, { dias: [1.5], inicio: 7, fim: 21 }, { dias: [1], inicio: 21, fim: 7 }, { dias: [1], inicio: 7, fim: 7 }, { dias: [1], inicio: -1, fim: 21 }, { dias: [1], inicio: 7, fim: 25 }, { dias: [1], inicio: '7', fim: 21 }, { dias: [1], inicio: 7, fim: 21, feriados: 'sim' }]) {
    assert.equal(lerJanelaConfigurada(ruim), null, JSON.stringify(ruim));
  }
  assert.equal(j(SP, { dias: [], inicio: 7, fim: 21 }).propria, false, 'configuração inválida = a janela de sempre');
  assert.equal(j(SP, null).propria, false);
  assert.equal(j().propria, true);
});

test('janela restrita (seg–sex 07–21 h): abre às 07:00, fecha às 21:00; sábado e domingo fechados', () => {
  const f = j().followUp;
  assert.equal(janelaEstaAberta(Z('2026-11-23T09:59:00Z'), f), false, 'segunda 06:59');
  assert.equal(janelaEstaAberta(Z('2026-11-23T10:00:00Z'), f), true, 'segunda 07:00');
  assert.equal(janelaEstaAberta(Z('2026-11-27T23:59:00Z'), f), true, 'sexta 20:59');
  assert.equal(janelaEstaAberta(Z('2026-11-28T00:00:00Z'), f), false, 'sexta 21:00');
  for (const fimDeSemana of ['2026-11-28T13:00:00Z', '2026-11-28T20:00:00Z', '2026-11-29T13:00:00Z']) assert.equal(janelaEstaAberta(Z(fimDeSemana), f), false, fimDeSemana);
  assert.equal(janelaEstaAberta(Z('2026-11-20T14:00:00Z'), f), false, 'sexta 20/11 é feriado nacional (Consciência Negra)');
});

test('feriado NACIONAL fecha a janela restrita (Natal, sexta 25/12), mas não a de sempre', () => {
  assert.equal(janelaEstaAberta(Z('2026-12-25T14:00:00Z'), j().followUp), false);
  assert.equal(janelaEstaAberta(Z('2026-12-24T14:00:00Z'), j().followUp), true, 'véspera de Natal, quinta, é dia útil');
  assert.equal(janelaEstaAberta(Z('2026-12-25T14:00:00Z'), j().servico), true, 'o serviço (lembrete) não olha feriado: como sempre');
});

test('proximaAberturaDa: sexta à noite e sábado vão para segunda 07:00; antes das 07:00 abre às 07:00 do mesmo dia; aberta devolve o próprio instante', () => {
  const f = j().followUp;
  assert.equal(proximaAberturaDa(Z('2026-11-21T00:30:00Z'), f).toISOString(), '2026-11-23T10:00:00.000Z', 'sexta 21:30 → segunda 07:00');
  assert.equal(proximaAberturaDa(Z('2026-11-21T15:00:00Z'), f).toISOString(), '2026-11-23T10:00:00.000Z', 'sábado → segunda 07:00');
  assert.equal(proximaAberturaDa(Z('2026-11-22T20:00:00Z'), f).toISOString(), '2026-11-23T10:00:00.000Z', 'domingo → segunda 07:00');
  assert.equal(proximaAberturaDa(Z('2026-11-17T08:00:00Z'), f).toISOString(), '2026-11-17T10:00:00.000Z', 'terça 05:00 → terça 07:00');
  assert.equal(proximaAberturaDa(Z('2026-11-17T01:00:00Z'), f).toISOString(), '2026-11-17T10:00:00.000Z', 'segunda 22:00 → terça 07:00');
  const aberta = Z('2026-11-17T15:00:00Z');
  assert.equal(proximaAberturaDa(aberta, f), aberta);
  // véspera de Natal à noite: 25/12 é feriado, 26 e 27 são fim de semana → segunda 28/12 07:00
  assert.equal(proximaAberturaDa(Z('2026-12-25T00:30:00Z'), f).toISOString(), '2026-12-28T10:00:00.000Z');
});

test('a janela de sempre no fuso de São Paulo é IDÊNTICA à janela fixa de Belém que existia (semana inteira, de 15 em 15 min)', () => {
  const sempre = janelaDeSempre(SP);
  for (let t = Z('2026-11-15T00:00:00Z').getTime(); t < Z('2026-11-29T00:00:00Z').getTime(); t += 15 * 60_000) {
    assert.equal(janelaEstaAberta(new Date(t), sempre), janelaAberta(new Date(t)), new Date(t).toISOString());
    assert.equal(proximaAberturaDa(new Date(t), sempre).getTime(), proximaAbertura(new Date(t)).getTime(), new Date(t).toISOString());
  }
});

test('fuso da unidade: Boa Vista (UTC−4) abre 08:00 local = 12:00 UTC, uma hora depois das outras; fecha 20:00 local = 00:00 UTC', () => {
  const bv = janelaDeSempre(BV);
  assert.equal(janelaEstaAberta(Z('2026-11-16T11:30:00Z'), bv), false, 'segunda 07:30 em Boa Vista');
  assert.equal(janelaEstaAberta(Z('2026-11-16T12:00:00Z'), bv), true, 'segunda 08:00 em Boa Vista');
  assert.equal(janelaEstaAberta(Z('2026-11-17T00:00:00Z'), bv), false, 'segunda 20:00 em Boa Vista');
  assert.equal(janelaEstaAberta(Z('2026-11-16T11:30:00Z'), janelaDeSempre(SP)), true, 'o mesmo instante em São Paulo já é 08:30');
  assert.equal(proximaAberturaDa(Z('2026-11-22T15:00:00Z'), bv).toISOString(), '2026-11-23T12:00:00.000Z', 'domingo → segunda 08:00 em Boa Vista');
});

// ── serviço × follow-up ────────────────────────────────────────────────────────────────────────

test('TODA regra do catálogo é de serviço, interna ou follow-up (uma regra nova nasce follow-up: a mais restritiva); a lista de serviço é a decidida', () => {
  const servico = REGRAS_COM_DESCRICAO.filter((r) => tipoDaRegra(r) === 'servico').sort();
  const internas = REGRAS_COM_DESCRICAO.filter((r) => tipoDaRegra(r) === 'interna').sort();
  const followUp = REGRAS_COM_DESCRICAO.filter((r) => tipoDaRegra(r) === 'follow-up').sort();
  assert.equal(servico.length + internas.length + followUp.length, REGRAS_COM_DESCRICAO.length);
  assert.deepEqual(servico, ['cancelamento-retorno', 'consulta-dia', 'consulta-preparo', 'consulta-vespera', 'prepagamento', 'prepagamento-pendente', 'sdr-confirmar-retorno', 'sessao-dia']);
  assert.deepEqual(internas, ['alerta-agendamento-perdido', 'alerta-prometeu-sem-marcar', 'alerta-sem-resposta', 'lead-quente-parado', 'pendencia-fechou', 'sem-resposta-24h']);
  // as que a tabela de serviço cita existem de verdade no catálogo (nome errado não classifica nada)
  for (const r of [...REGRAS_DE_SERVICO, ...REGRAS_INTERNAS]) assert.ok(REGRAS_COM_DESCRICAO.includes(r), r);
  for (const r of ['followup-48h', 'followup-96h', 'followup-120h', 'falta-mesmo-dia', 'falta-48h', 'pos-atendimento', 'decisao-4d', 'decisao-7d', 'decisao-30d', 'espera-retomar', 'espera-retomada2', 'rotina-reativacao', 'exlead-60', 'exlead-90', 'esquecido-nc-1', 'esquecido-neg-3', 'aniversario', 'alta-nps', 'sessao-falta', 'sdr-retomada', 'sdr-reativacao']) assert.equal(tipoDaRegra(r), 'follow-up', r);
  assert.equal(tipoDaRegra('regra-que-ainda-nao-existe'), 'follow-up');
});

// ── a régua de verdade (decidirRegua) ──────────────────────────────────────────────────────────

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Imperatriz', pixKey: 'pix@itz.com', valorAntecipado: 250 };
function conv(attrs: Record<string, unknown>): ConversaRegua {
  return { id: 10, nome: 'maria da silva', etiquetas: [], attrs, criadaEm: Z('2026-10-01T12:00:00Z'), atendente: 'Ana', ultima: null };
}
const visto = (valor: string, desde: string): Visto => ({ valor, desde: Z(desde), inicial: false });
const BASE = { _visto: visto('1', '2026-11-01T12:00:00Z') };

/** varre de 10 em 10 min acumulando o «feitos» (como o worker): regra → quando saiu (a primeira vez) */
function varrer(c: ConversaRegua, vistos: Record<string, Visto>, de: string, dias: number, ajustes?: AjustesDaRegua): Map<string, Date> {
  const feitos = new Set<string>();
  const feitosEm = new Map<string, Date>();
  const m = new Map(Object.entries(vistos));
  const saiu = new Map<string, Date>();
  for (let t = Z(de).getTime(); t <= Z(de).getTime() + dias * 24 * HORA; t += 10 * 60_000) {
    for (const d of decidirRegua(c, { vistos: m, feitos, feitosEm, mandados: feitos }, new Date(t), U, ajustes).disparos) {
      feitos.add(`${d.regra}|${d.chave}`);
      feitosEm.set(`${d.regra}|${d.chave}`, new Date(t));
      if (!saiu.has(d.regra)) saiu.set(d.regra, new Date(t));
    }
  }
  return saiu;
}
const RES: AjustesDaRegua = { janelas: j() };
const PADRAO: AjustesDaRegua = { janelas: j(SP, null) };

test('Perdido na SEXTA 14h: o 48 h cairia no domingo → na restrita sai na SEGUNDA 07:00 (não 08:00); nenhum degrau sai no fim de semana', () => {
  const entrada = '2026-11-20T17:00:00Z'; // sexta 14:00
  const saiu = varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 8, RES);
  assert.equal(saiu.get('followup-48h')?.toISOString(), '2026-11-23T10:00:00.000Z', 'segunda 07:00');
  assert.equal(saiu.get('followup-96h')?.toISOString(), '2026-11-24T17:00:00.000Z');
  assert.equal(saiu.get('followup-120h')?.toISOString(), '2026-11-25T17:00:00.000Z');
  for (const [regra, t] of saiu) assert.ok(janelaEstaAberta(t, j().followUp), `${regra} saiu fora da janela: ${t.toISOString()}`);
});

test('a mesma conversa numa unidade SEM janela própria: o 48 h sai segunda 08:00, como sempre (e `janelas` ausente dá o mesmo)', () => {
  const entrada = '2026-11-20T17:00:00Z';
  for (const aj of [PADRAO, undefined]) {
    const saiu = varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 8, aj);
    assert.equal(saiu.get('followup-48h')?.toISOString(), '2026-11-23T11:00:00.000Z', 'segunda 08:00');
  }
});

test('a escada do Perdido, entrando em CADA hora da semana, nunca sai fora da janela restrita e nunca perde um degrau', () => {
  const segunda0h = Z('2026-11-16T03:00:00Z');
  const problemas: string[] = [];
  for (let h = 0; h < 168; h++) {
    const entrada = new Date(segunda0h.getTime() + h * HORA);
    const saiu = varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada.toISOString()) }, entrada.toISOString(), 9, RES);
    for (const r of ['followup-48h', 'followup-96h', 'followup-120h']) {
      const t = saiu.get(r);
      if (!t) problemas.push(`${entrada.toISOString()} perdeu ${r}`);
      else if (!janelaEstaAberta(t, j().followUp)) problemas.push(`${entrada.toISOString()} ${r} saiu fora da janela ${t.toISOString()}`);
    }
  }
  assert.deepEqual(problemas, []);
});

test('decisão 4 d (follow-up) que vence no SÁBADO espera a segunda 07:00 na restrita; na unidade padrão sai no sábado, como sempre', () => {
  const ATENDIDO = { etapa: 'Pós-consulta', situacao_consulta: 'Atendido', data_consulta: '2026-11-17', hora_consulta: '14:30' }; // 4 d depois = sábado 21/11 14:30
  const regras = (aj: AjustesDaRegua | undefined) => {
    const saiu = varrer(conv(ATENDIDO), { ...BASE }, '2026-11-18T12:00:00Z', 9, aj);
    return ['decisao-4d', 'decisao-7d'].map((r) => saiu.get(r)?.toISOString());
  };
  assert.deepEqual(regras(RES), ['2026-11-23T10:00:00.000Z', '2026-11-24T17:30:00.000Z'], 'restrita: segunda 07:00 e terça 14:30');
  assert.deepEqual(regras(PADRAO), ['2026-11-21T17:30:00.000Z', '2026-11-24T17:30:00.000Z'], 'padrão: sábado 14:30, como sempre');
});

test('falta no mesmo dia («a consulta de hoje») NÃO espera a segunda: vencendo com a régua fechada, perde-se, como antes (o texto ficaria falso)', () => {
  // consulta na sexta 20:30; marcada «Não compareceu» às 21:10 (janela restrita fechou 21:00): nada sai na segunda
  const attrs = { etapa: 'Agendado', situacao_consulta: 'Não compareceu', data_consulta: '2026-11-20', hora_consulta: '20:30' };
  const saiu = varrer(conv(attrs), { ...BASE, situacao_consulta: visto('Não compareceu', '2026-11-21T00:10:00Z') }, '2026-11-21T00:10:00Z', 4, RES);
  assert.equal(saiu.has('falta-mesmo-dia'), false);
});

test('SERVIÇO não muda na restrita: o lembrete da véspera que cai no SÁBADO de manhã sai (consulta no domingo, o caso extremo); o follow-up do mesmo instante, não', () => {
  const lembrete = decidirRegua(conv({ etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-22', hora_consulta: '14:30' }), { vistos: new Map(), feitos: new Set() }, Z('2026-11-21T17:30:00Z'), U, RES);
  assert.deepEqual(lembrete.disparos.map((d) => d.regra), ['consulta-vespera'], 'sábado 14:30: serviço sai');
  // o mesmo instante (sábado 14:30) para um follow-up vencido (decisão 4 d da consulta de terça) NÃO sai na restrita
  const followUp = decidirRegua(conv({ etapa: 'Pós-consulta', situacao_consulta: 'Atendido', data_consulta: '2026-11-17', hora_consulta: '14:30' }), { vistos: new Map(), feitos: new Set() }, Z('2026-11-21T17:30:00Z'), U, RES);
  assert.deepEqual(followUp.disparos.map((d) => d.regra), []);
});

test('SERVIÇO: o lembrete saindo às 07:30 (fora de 08–20 h) NÃO sai na restrita (a janela do serviço continua 08–20); follow-up às 07:30 sai', () => {
  const consultaAs7 = conv({ etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '10:30' }); // véspera = segunda 10:30 UTC-3; dia = terça 07:30
  const seteEMeia = Z('2026-11-17T10:30:00Z'); // terça 07:30
  const servico = decidirRegua(consultaAs7, { vistos: new Map(), feitos: new Set(['consulta-vespera|2026-11-17T10:30']) }, seteEMeia, U, RES);
  assert.deepEqual(servico.disparos.map((d) => d.regra), [], 'consulta-dia (serviço) às 07:30: janela do serviço é 08–20');
  // follow-up às 07:30 de terça: a decisão 4 d da consulta de sexta 13/11 às 07:30 vence nesse minuto. Na restrita (07–21 h) sai; na janela de sempre (08–20 h), não
  const quatroDias = { etapa: 'Pós-consulta', situacao_consulta: 'Atendido', data_consulta: '2026-11-13', hora_consulta: '07:30' };
  const f = (aj: AjustesDaRegua) => decidirRegua(conv(quatroDias), { vistos: new Map(), feitos: new Set() }, seteEMeia, U, aj).disparos.map((d) => d.regra);
  assert.deepEqual(f(RES), ['decisao-4d']);
  assert.deepEqual(f(PADRAO), []);
});

test('feriado: a decisão 7 d que vence no Natal (sexta 25/12) espera o próximo dia útil: segunda 28/12 07:00', () => {
  // decisão 7 d que vence na sexta 25/12 (Natal): consulta 18/12 14:30 → 7 d = 25/12 14:30 → sai segunda 28/12 07:00
  const attrs = { etapa: 'Pós-consulta', situacao_consulta: 'Atendido', data_consulta: '2026-12-18', hora_consulta: '14:30' };
  const saiu = varrer(conv(attrs), { ...BASE }, '2026-12-23T12:00:00Z', 6, RES);
  assert.equal(saiu.get('decisao-7d')?.toISOString(), '2026-12-28T10:00:00.000Z');
});

test('fuso da unidade na régua: Boa Vista (janela de sempre em UTC−4) manda o 48 h às 08:00 de Boa Vista, não às 07:00 dela', () => {
  const entrada = '2026-11-16T12:00:00Z';
  const saiu = varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 5, { janelas: j(BV, null) });
  assert.equal(saiu.get('followup-48h')?.toISOString(), '2026-11-18T12:00:00.000Z', 'quarta 08:00 em Boa Vista = 12:00 UTC');
  const emSp = varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 5, PADRAO);
  assert.equal(emSp.get('followup-48h')?.toISOString(), '2026-11-18T12:00:00.000Z');
  // sem a hora cheia: Perdido às 11:30 UTC (07:30 em Boa Vista, 08:30 em Brasília) → o 48 h vence às 11:30 UTC de quarta: Brasília manda, Boa Vista espera 12:00
  const cedo = '2026-11-16T11:30:00Z';
  assert.equal(varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', cedo) }, cedo, 5, { janelas: j(BV, null) }).get('followup-48h')?.toISOString(), '2026-11-18T12:00:00.000Z');
  assert.equal(varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', cedo) }, cedo, 5, PADRAO).get('followup-48h')?.toISOString(), '2026-11-18T11:30:00.000Z');
});

// ── configuração por dado ──────────────────────────────────────────────────────────────────────

const LINHA = {
  unitId: 'u1',
  prefixoModelos: 'imp_',
  usuarioCelularId: null,
  gerenteId: null,
  metaAgendamentosDia: null,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'ITZ',
  dadosModelos: { nome: 'Imperatriz', cidade: 'Imperatriz', endereco: 'x', mapa: 'y' },
  unit: { slug: 'doutor-hernia-imperatriz' },
  caixas: [],
};

test('configDaLinha: a janela só entra se for válida; sem ela a configuração é IDÊNTICA à de antes (nem a chave existe)', () => {
  assert.deepEqual(configDaLinha({ ...LINHA, reguaJanela: RESTRITA }).reguaJanela, { dias: [1, 2, 3, 4, 5], inicio: 7, fim: 21, feriados: true });
  assert.equal('reguaJanela' in configDaLinha({ ...LINHA }), false);
  assert.equal('reguaJanela' in configDaLinha({ ...LINHA, reguaJanela: null }), false);
  assert.equal('reguaJanela' in configDaLinha({ ...LINHA, reguaJanela: { dias: [9], inicio: 7, fim: 21 } }), false, 'inválida some');
});

test('dadosDaUnidadeDaRegua: leva o fuso da unidade e a janela do banco para a régua; sem janela no banco, só o fuso', () => {
  const unit = { name: 'Doutor Hérnia Parauapebas', pixKey: null, spineTimezone: BV } as unknown as Parameters<typeof dadosDaUnidadeDaRegua>[0];
  try {
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, reguaJanela: undefined }]);
    const sem = dadosDaUnidadeDaRegua(unit, 'doutor-hernia-parauapebas', null).janelas!;
    assert.equal(sem.propria, false);
    assert.equal(sem.followUp.fuso, BV);
    assert.deepEqual(sem.followUp.dias, [1, 2, 3, 4, 5, 6]);
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, reguaJanela: RESTRITA }]);
    const com = dadosDaUnidadeDaRegua({ ...unit, spineTimezone: SP, businessHoursTimezone: SP } as typeof unit, 'doutor-hernia-parauapebas', null).janelas!;
    assert.equal(com.propria, true);
    assert.deepEqual([com.followUp.dias, com.followUp.inicio, com.followUp.fim, com.followUp.feriados], [[1, 2, 3, 4, 5], 7, 21, true]);
    assert.deepEqual([com.servico.dias, com.servico.inicio, com.servico.fim], [[1, 2, 3, 4, 5, 6], 8, 20], 'o serviço segue na janela de sempre');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('o tipo JanelaDaRegua tem os 5 campos que o JSON e o fuso preenchem', () => {
  const x: JanelaDaRegua = { fuso: SP, dias: [1], inicio: 8, fim: 20, feriados: false };
  assert.deepEqual(Object.keys(x).sort(), ['dias', 'feriados', 'fim', 'fuso', 'inicio']);
});

// ── revisão do sênior (24/12, sobre o #895): prazo das regras com `limiteMs`, 2ª espera depois de feriado, Natal e Carnaval ──────────────

/** o instante, no relógio de Brasília, como texto curto («seg 28/12 07:00») */
const fmt = (d: Date | undefined) => (d ? new Intl.DateTimeFormat('pt-BR', { timeZone: SP, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d).replace('.,', '').replace(',', '') : 'não saiu');

test('R1 reativação 30/60/90 d: o degrau que vence na quinta 24/12 21:30 (janela fechada) sai na SEGUNDA 28/12 07:00 na restrita (antes se perdia: prazo de 3 d acabava no domingo)', () => {
  const vistos = { ...BASE, etapa: visto('Perdido', '2026-11-25T00:30:00Z') }; // Perdido em 24/11 21:30 BRT
  const attrs = { etapa: 'Perdido', motivo_nao_agendamento: 'Não interagiu' };
  const res = varrer(conv(attrs), vistos, '2026-12-24T12:00:00Z', 7, RES);
  assert.equal(fmt(res.get('rotina-reativacao')), 'seg 28/12 07:00');
  const padrao = varrer(conv(attrs), vistos, '2026-12-24T12:00:00Z', 7, PADRAO);
  assert.equal(fmt(padrao.get('rotina-reativacao')), 'sex 25/12 08:00', 'unidade padrão: como sempre (sexta 08:00)');
});

test('R2 Carnaval (seg 08 e ter 09/02/2027) colado no fim de semana: a escada 30/60/90 d inteira sobrevive (cada degrau exige o anterior)', () => {
  // Perdido em qui 07/01/2027 10:00 → o 30 d vence sábado 06/02 10:00; a janela só reabre na quarta 10/02 07:00 (3 dias e meio fechada)
  const entrada = '2027-01-07T13:00:00Z';
  const res = varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: 'Não interagiu' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 100, RES);
  assert.equal(fmt(res.get('rotina-reativacao')), 'qua 10/02 07:00');
  for (const r of ['rotina-reativacao', 'exlead-60', 'exlead-90']) {
    const t = res.get(r);
    assert.ok(t, `${r} perdido (a escada morreu)`);
    assert.ok(janelaEstaAberta(t!, j().followUp), `${r} saiu fora da janela: ${fmt(t)}`);
  }
});

test('R3 esquecidos 2/5/9 d e aniversário também esperam a abertura depois do Carnaval', () => {
  const entrou = '2027-02-04T13:00:00Z'; // qui 04/02 10:00: o 2º dia cai no sábado 06/02 10:00
  const neg = varrer(conv({ etapa: 'Pós-consulta' }), { ...BASE, etapa: visto('Pós-consulta', entrou) }, entrou, 12, RES);
  assert.equal(fmt(neg.get('esquecido-neg-1')), 'qua 10/02 07:00');
  // aniversário no sábado 06/02: o parabéns espera a quarta e sai na faixa 9–12 h dela
  const c = { ...conv({}), aniversarioEm: '2027-02-06' } as ConversaRegua;
  const dia = (agora: string, aj: AjustesDaRegua) => decidirRegua(c, { vistos: new Map(), feitos: new Set() }, Z(agora), U, aj).disparos.map((d) => d.regra);
  assert.deepEqual(dia('2027-02-10T12:30:00Z', RES), ['aniversario'], 'quarta 09:30');
  assert.deepEqual(dia('2027-02-10T10:30:00Z', RES), [], 'quarta 07:30: janela aberta, mas o parabéns só sai entre 9 e 12 h');
  assert.deepEqual(dia('2027-02-10T12:30:00Z', PADRAO), [], 'unidade padrão: passou dos 3 dias de atraso (como sempre)');
});

test('R4 «Retomar em» no Natal (sexta 25/12): a 1ª sai segunda 28/12 07:00 e a 2ª terça 29/12 07:00 (antes a 2ª NUNCA saía); unidade padrão como sempre', () => {
  const attrs = { etapa: 'Frio', motivo_nao_agendamento: 'Vai se organizar', retomar_em: '2026-12-25', motivo_espera: 'Exames' };
  const res = varrer(conv(attrs), BASE, '2026-12-24T12:00:00Z', 9, RES);
  assert.equal(fmt(res.get('espera-retomar')), 'seg 28/12 07:00');
  assert.equal(fmt(res.get('espera-retomada2')), 'ter 29/12 07:00');
  const padrao = varrer(conv(attrs), BASE, '2026-12-24T12:00:00Z', 9, PADRAO);
  assert.equal(fmt(padrao.get('espera-retomar')), 'sex 25/12 09:00');
  assert.equal(fmt(padrao.get('espera-retomada2')), 'seg 28/12 09:00', 'sem janela própria a 2ª continua nos 3 dias de sempre');
});

test('R5 «Retomar em» na segunda de Carnaval (08/02/2027): as duas mensagens saem', () => {
  const attrs = { etapa: 'Frio', motivo_nao_agendamento: 'Vai se organizar', retomar_em: '2027-02-08', motivo_espera: 'Exames' };
  const res = varrer(conv(attrs), BASE, '2027-02-05T12:00:00Z', 9, RES);
  assert.equal(fmt(res.get('espera-retomar')), 'qua 10/02 07:00');
  assert.ok(res.get('espera-retomada2'), 'a 2ª também sai');
  assert.ok(janelaEstaAberta(res.get('espera-retomada2')!, j().followUp));
});

test('R6 `limiteDe`: o prazo de regra com `limiteMs` vira «abertura + 12 h» quando é maior; falta do dia continua sem esperar; sem janela própria nada muda', () => {
  const k = (regra: string, extra: object = {}) => ({ regra, modelo: 'm', chave: 'c', kind: 'depois' as const, alvo: Z('2026-12-25T00:30:00Z'), ...extra }); // qui 21:30 BRT
  const seg0700 = Z('2026-12-28T10:00:00Z').getTime();
  assert.equal(limiteDe(k('rotina-reativacao', { limiteMs: 3 * 24 * HORA }), j()).getTime(), seg0700 + 12 * HORA);
  assert.equal(limiteDe(k('decisao-4d'), j()).getTime(), seg0700 + 12 * HORA);
  assert.equal(limiteDe(k('falta-mesmo-dia'), j()).getTime(), Z('2026-12-25T00:30:00Z').getTime() + 12 * HORA, 'o texto fala de «hoje»');
  assert.equal(limiteDe(k('consulta-dia', { kind: 'antes', teto: Z('2026-12-25T02:00:00Z') }), j()).getTime(), Z('2026-12-25T02:00:00Z').getTime() - 1, 'serviço: o de sempre');
  assert.equal(limiteDe(k('rotina-reativacao', { limiteMs: 3 * 24 * HORA }), j(SP, null)).getTime(), Z('2026-12-25T00:30:00Z').getTime() + 3 * 24 * HORA, 'sem janela própria');
  assert.equal(limiteDe(k('rotina-reativacao', { limiteMs: 3 * 24 * HORA })).getTime(), Z('2026-12-25T00:30:00Z').getTime() + 3 * 24 * HORA, 'sem janelas');
});

test('R7 a coluna da migration e o kit de unidade nova batem com a rede da Suzanne (sem lista de slugs solta)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { reguaJanelaDaUnidade } = await import('./kit-unidade/janela-da-rede.js');
  const { UNIDADES_DA_REGRA_DE_PRECO } = await import('./automacoes.js');
  const { JANELA_DA_REDE_SUZANNE } = await import('./chatwoot-regua-janela.js');
  const pasta = new URL('../../prisma/migrations/', import.meta.url);
  const dir = readdirSync(pasta).filter((d) => d.endsWith('_regua_janela_por_unidade'));
  assert.equal(dir.length, 1);
  assert.ok(dir[0]! > '20261224120000_checklist_clinica', 'o carimbo é posterior ao da checklist_clinica (já em produção)');
  const sql = readFileSync(new URL(`${dir[0]}/migration.sql`, pasta), 'utf8');
  assert.match(sql, /^-- rollback: UPDATE "unit_chatwoot" SET "regua_janela" = NULL/m, 'o guarda do CI lê «-- rollback:»');
  const naMigration = [...sql.slice(sql.indexOf('UPDATE "unit_chatwoot"\nSET')).matchAll(/'(doutor-hernia-[a-z]+)'/g)].map((m) => m[1]!).sort();
  const daRede = UNIDADES_DA_REGRA_DE_PRECO.filter((s) => s.startsWith('doutor-hernia-')).sort();
  assert.deepEqual(naMigration, daRede, 'as 9 unidades da migration são as da rede');
  assert.match(sql, /'\{"dias": \[1, 2, 3, 4, 5\], "inicio": 7, "fim": 21, "feriados": true\}'/);
  // a migration é histórica (grava a janela de 24/12); a de hoje foi escrita no banco em 26/12, sem migration nova
  // unidade nova da rede (Porto, que não tem linha) nasce com a janela; as outras, não
  for (const s of daRede) assert.deepEqual(reguaJanelaDaUnidade(s), JANELA_DA_REDE_SUZANNE, s);
  for (const s of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-boa-vista', 'instituto-trauma']) assert.equal(reguaJanelaDaUnidade(s), null, s);
});

test('R8 a semente de Parauapebas (banco fora do ar no boot) já traz a janela da rede', () => {
  assert.deepEqual(SEMENTE_PARAUAPEBAS.reguaJanela, { dias: [0, 1, 2, 3, 4, 5, 6], inicio: 8, fim: 21, feriados: false });
});

// ── a janela da rede desde 26/12/2026: todo dia 08–21 h, inclusive sábado, domingo e feriado ──

test('janela da rede: sábado, domingo e Natal 10:00 mandam; 07:59 e 21:00 não; 08:00 e 20:59 sim', async () => {
  const { JANELA_DA_REDE_SUZANNE } = await import('./chatwoot-regua-janela.js');
  const f = j(SP, JANELA_DA_REDE_SUZANNE).followUp;
  for (const t of ['2026-11-28T13:00:00Z', '2026-11-29T13:00:00Z', '2026-12-25T13:00:00Z', '2026-11-28T11:00:00Z', '2026-11-28T23:59:00Z']) assert.equal(janelaEstaAberta(Z(t), f), true, t);
  for (const t of ['2026-11-28T10:59:00Z', '2026-11-29T00:00:00Z', '2026-12-25T10:59:00Z', '2026-12-26T00:00:00Z']) assert.equal(janelaEstaAberta(Z(t), f), false, t);
});

test('na régua de verdade, com a janela da rede: o 48 h do Perdido sai no sábado, no domingo e no Natal às 10:00; vencendo às 21:00 espera as 08:00', async () => {
  const { JANELA_DA_REDE_SUZANNE } = await import('./chatwoot-regua-janela.js');
  const rede: AjustesDaRegua = { janelas: j(SP, JANELA_DA_REDE_SUZANNE) };
  const quando = (entrada: string) => varrer(conv({ etapa: 'Perdido' }), { ...BASE, etapa: visto('Perdido', entrada) }, entrada, 4, rede).get('followup-48h')?.toISOString();
  assert.equal(quando('2026-11-26T13:00:00Z'), '2026-11-28T13:00:00.000Z', 'sábado 10:00');
  assert.equal(quando('2026-11-27T13:00:00Z'), '2026-11-29T13:00:00.000Z', 'domingo 10:00');
  assert.equal(quando('2026-12-23T13:00:00Z'), '2026-12-25T13:00:00.000Z', 'Natal 10:00');
  assert.equal(quando('2026-11-27T00:00:00Z'), '2026-11-29T11:00:00.000Z', 'vence sábado 21:00 → domingo 08:00');
});
