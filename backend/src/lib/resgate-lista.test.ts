/**
 * A parte pura da lista de resgate: montagem, mapa de unidades (slug do Caixa), linha do RH e o relógio das 07:00.
 * Tudo com dados FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HORA_DA_CARGA, MAXIMO_PADRAO, META_DIA_PADRAO, ORIGENS, TAMANHO_MAXIMO_DO_CORPO, diaEHoraDeBrasilia, horaDaCarga, linhaDoRh, mapaDeUnidades, montarLista, motivoSeguro, nomeParaExibir, refDaCarga, telefoneDaLista,
  type Candidato, type Origem,
} from './resgate-lista.js';

const HOJE = '2026-12-02';
const cand = (k: string, origem: Origem, o: Partial<Candidato> = {}): Candidato => ({ k, origem, nome: `Fulano ${k}`, telefone: null, dt: '2026-11-20', ...o });

test('o formato é o que o painel lê: titulo, meta_dia e leads com k, g, n, q, dt, t, a — e nada além disso', () => {
  const { corpo } = montarLista({ nomeDaUnidade: 'Doutor Hérnia Porto Nacional', hoje: HOJE, candidatos: [cand('1001', 'lead-semana', { telefone: '(63) 99999-0001', dt: '2026-12-01' })] });
  assert.deepEqual(Object.keys(corpo).sort(), ['leads', 'meta_dia', 'titulo']);
  assert.equal(corpo.titulo, 'Resgate Doutor Hérnia Porto Nacional – 02/12');
  assert.equal(corpo.meta_dia, META_DIA_PADRAO);
  assert.deepEqual(Object.keys(corpo.leads[0]).sort(), ['a', 'dt', 'g', 'k', 'n', 'q', 't']);
  assert.equal(corpo.leads[0].t, '5563999990001');
  assert.equal(corpo.leads[0].q, 'Lead da semana sem agendamento');
  assert.equal(corpo.leads[0].g, 'B');
});

test('sem telefone o campo t nem existe (a origem não tinha); com telefone vai só dígitos com 55', () => {
  const { corpo, contagens } = montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos: [cand('1', 'lead-semana'), cand('2', 'lead-semana', { telefone: '63 98888-7777' })] });
  assert.equal(corpo.leads.find((l) => l.k === '1')!.t, undefined);
  assert.equal(corpo.leads.find((l) => l.k === '2')!.t, '5563988887777');
  assert.equal(contagens.comTelefone, 1);
  assert.equal(contagens.semTelefone, 1);
});

test('telefoneDaLista: 10/11 dígitos ganham 55; 12/13 com 55 ficam; o resto não é telefone BR', () => {
  assert.equal(telefoneDaLista('99999-0001'), null); // 9 dígitos
  assert.equal(telefoneDaLista('(63) 99999-0001'), '5563999990001');
  assert.equal(telefoneDaLista('+55 63 3333-4444'), '556333334444');
  assert.equal(telefoneDaLista('+1 415 555 0100'), null);
  assert.equal(telefoneDaLista(null), null);
  assert.equal(telefoneDaLista('(011) 99999-0001'), '5511999990001'); // zero de tronco
  assert.equal(telefoneDaLista('+55 (063) 99999-0001'), '5563999990001');
  assert.equal(telefoneDaLista('sem'), null);
});

test('ordem: fechou-nao-iniciou, perdido, faltou, avaliou, semana; dentro da origem o fato mais recente primeiro', () => {
  const { corpo } = montarLista({
    nomeDaUnidade: 'X', hoje: HOJE,
    candidatos: [
      cand('5', 'lead-semana'), cand('4', 'avaliou-nao-fechou'), cand('3', 'nao-compareceu', { dt: '2026-11-10' }), cand('6', 'nao-compareceu', { dt: '2026-11-28' }),
      cand('2', 'lead-perdido'), cand('crm:9', 'fechou-nao-iniciou'),
    ],
  });
  assert.deepEqual(corpo.leads.map((l) => l.k), ['crm:9', '2', '6', '3', '4', '5']);
  assert.deepEqual(corpo.leads.map((l) => l.g), ['A', 'A', 'FALTOU', 'FALTOU', 'B', 'B']);
});

test('a mesma pessoa (mesmo id, ou mesmo telefone) entra uma vez, na origem de maior prioridade', () => {
  const { corpo, contagens } = montarLista({
    nomeDaUnidade: 'X', hoje: HOJE,
    candidatos: [
      cand('10', 'lead-semana', { telefone: '63 99999-0001' }),
      cand('crm:77', 'fechou-nao-iniciou', { telefone: '(63) 9 9999-0001' }), // outro id, MESMO telefone: é a mesma pessoa
      cand('10', 'nao-compareceu', { telefone: '63 99999-0001' }), // o mesmo id em outra origem
      cand('11', 'lead-semana', { telefone: '63 98888-0002' }),
    ],
  });
  assert.deepEqual(corpo.leads.map((l) => l.k), ['crm:77', '11']);
  assert.equal(contagens.repetidos, 2);
});

test('mesmo telefone com NOME DIFERENTE é outra pessoa (mãe e filho no mesmo número): as duas ficam, e a lista conta o compartilhamento', () => {
  const { corpo, contagens } = montarLista({
    nomeDaUnidade: 'X', hoje: HOJE,
    candidatos: [
      cand('21', 'lead-perdido', { nome: 'Marta Teste', telefone: '63 99999-0021' }),
      cand('22', 'nao-compareceu', { nome: 'Pedro Teste', telefone: '(63) 99999-0021' }),
      cand('crm:23', 'fechou-nao-iniciou', { nome: 'IA-Marta Teste', telefone: '+5563999990021' }), // a Marta de novo, vinda da franquia (prefixo IA-)
    ],
  });
  assert.deepEqual(corpo.leads.map((l) => l.k), ['crm:23', '22']); // a Marta uma vez (a da franquia, de maior prioridade) e o Pedro
  assert.equal(contagens.repetidos, 1);
  assert.equal(contagens.telefoneCompartilhado, 1);
});

test('telefones parecidos só nos 8 últimos dígitos mas com DDD diferente são pessoas diferentes', () => {
  const { corpo } = montarLista({
    nomeDaUnidade: 'X', hoje: HOJE,
    candidatos: [cand('31', 'lead-semana', { nome: 'Ana Teste', telefone: '63 99999-0031' }), cand('32', 'lead-semana', { nome: 'Ana Teste', telefone: '94 99999-0031' })],
  });
  assert.equal(corpo.leads.length, 2);
});

test('o teto corta o fim (menor prioridade) e conta quantos ficaram de fora', () => {
  const candidatos = Array.from({ length: 12 }, (_, i) => cand(String(2000 + i), i < 3 ? 'lead-perdido' : 'lead-semana'));
  const { corpo, contagens } = montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos, maximo: 5 });
  assert.equal(corpo.leads.length, 5);
  assert.equal(contagens.cortados, 7);
  assert.equal(contagens.porOrigem['lead-perdido'], 3);
  assert.equal(contagens.porOrigem['lead-semana'], 2);
  assert.equal(MAXIMO_PADRAO, 150);
});

test('um corpo grande demais é cortado pelo fim, nunca enviado inteiro', () => {
  const nomeGrande = 'N'.repeat(900);
  const candidatos = Array.from({ length: 200 }, (_, i) => cand(String(3000 + i), 'lead-semana', { nome: nomeGrande }));
  const { corpo, contagens } = montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos, maximo: 300 });
  assert.ok(JSON.stringify(corpo).length <= TAMANHO_MAXIMO_DO_CORPO);
  assert.ok(contagens.cortados > 0);
  assert.equal(contagens.total, corpo.leads.length);
});

test('SEM CASAR POR NOME: chave de origem que não é id do Kommo nem crm:<id> derruba a montagem', () => {
  for (const ruim of ['Maria Silva', 'C1070', 'T1069', 'L12', 'crm:', 'crm:abc', '', '12 34']) {
    assert.throws(() => montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos: [cand(ruim, 'lead-semana')] }), /chave de origem inválida/, `k=${JSON.stringify(ruim)}`);
  }
});

test('data inválida no candidato derruba a montagem', () => {
  assert.throws(() => montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos: [cand('1', 'lead-semana', { dt: '20/11/2026' })] }), /data inválida/);
});

test('lista vazia ainda gera o corpo (a rotina rodou, não há ninguém)', () => {
  const { corpo, contagens } = montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos: [] });
  assert.deepEqual(corpo.leads, []);
  assert.equal(contagens.total, 0);
});

test('cada origem tem grupo e texto de ação', () => {
  for (const [o, v] of Object.entries(ORIGENS)) assert.ok(v.acao.length > 10 && ['A', 'B', 'FALTOU'].includes(v.g), o);
});

// ── slug do Caixa ─────────────────────────────────────────────────────────────────────────────

test('mapaDeUnidades: o slug gravado é o do CAIXA (porto), pela chave do CRM (doutor-hernia-porto)', () => {
  const m = mapaDeUnidades([
    { slug: 'porto', crm_slug: 'doutor-hernia-porto', nome: 'Porto Nacional', ativo: true },
    { slug: 'araguaina', crm_slug: 'doutor-hernia-araguaina', nome: 'Araguaína', ativo: true },
    { slug: 'rioverde', crm_slug: 'doutor-hernia-rioverde', nome: 'Rio Verde', ativo: true },
  ]);
  assert.deepEqual(m.get('doutor-hernia-porto'), { slug: 'porto', nome: 'Porto Nacional' });
  assert.equal(m.get('doutor-hernia-araguaina')!.slug, 'araguaina');
  assert.equal(m.get('porto'), undefined); // o slug do Caixa não é chave do CRM
  assert.equal([...m.values()].some((v) => v.slug === 'portonacional'), false); // o slug que a lista de 26/11 usou e o login de Porto não via
});

test('mapaDeUnidades: três linhas do Caixa para o mesmo CRM continuam ambíguas (a 3ª não ressuscita a unidade)', () => {
  const m = mapaDeUnidades([
    { slug: 'x1', crm_slug: 'doutor-hernia-x', ativo: true }, { slug: 'x2', crm_slug: 'doutor-hernia-x', ativo: true }, { slug: 'x3', crm_slug: 'doutor-hernia-x', ativo: true },
    { slug: 'porto', crm_slug: 'doutor-hernia-porto', ativo: true },
  ]);
  assert.deepEqual([...m.keys()], ['doutor-hernia-porto']);
});

test('mapaDeUnidades: inativa, sem crm_slug e slug fora do formato não entram; dois Caixas para o mesmo CRM não entram (ambíguo)', () => {
  const m = mapaDeUnidades([
    { slug: 'recife', crm_slug: '', ativo: false },
    { slug: 'magalhaes', crm_slug: null, ativo: false },
    { slug: 'balsas', crm_slug: 'doutor-hernia-balsas', ativo: false },
    { slug: "x'; drop table pac_contato; --", crm_slug: 'doutor-hernia-x', ativo: true },
    { slug: 'canaa', crm_slug: 'doutor-hernia-canaa', ativo: true },
    { slug: 'canaa2', crm_slug: 'doutor-hernia-canaa', ativo: true },
    { slug: 'taubate', crm_slug: 'doutor-hernia-taubate', nome: null, ativo: true },
  ]);
  assert.deepEqual([...m.keys()], ['doutor-hernia-taubate']);
  assert.equal(m.get('doutor-hernia-taubate')!.nome, 'taubate'); // sem nome, o slug
});

// ── a linha do RH ─────────────────────────────────────────────────────────────────────────────

test('linhaDoRh: unidade do Caixa, tipo resgate_lista, ref carga:AAAA-MM-DD, observacao é o JSON do painel', () => {
  const { corpo } = montarLista({ nomeDaUnidade: 'Porto Nacional', hoje: HOJE, candidatos: [cand('1', 'lead-perdido')] });
  const l = linhaDoRh('porto', HOJE, corpo);
  assert.equal(l.unidade, 'porto');
  assert.equal(l.tipo, 'resgate_lista');
  assert.equal(l.ref, 'carga:2026-12-02');
  assert.equal(l.paciente, 'LISTA RESGATE 02/12/2026 (1/1)');
  assert.deepEqual(JSON.parse(l.observacao), corpo);
  assert.ok(l.autor.length > 0);
  assert.equal('telefone' in l, false); // telefone da linha fica nulo, como nas listas da Lia
});

test('linhaDoRh recusa slug e dia fora do formato', () => {
  const corpo = { titulo: 't', meta_dia: 4, leads: [] };
  assert.throws(() => linhaDoRh("porto' or '1'='1", HOJE, corpo));
  assert.throws(() => linhaDoRh('Porto', HOJE, corpo));
  assert.throws(() => refDaCarga('02/12/2026'));
});

// ── 07:00 de Brasília ─────────────────────────────────────────────────────────────────────────

test('o relógio é o de Brasília: 07:00 BRT = 10:00 UTC; antes das 07h e depois das 12h não roda', () => {
  assert.equal(HORA_DA_CARGA, 7);
  assert.equal(horaDaCarga(new Date('2026-12-02T09:59:00Z')), false); // 06:59
  assert.equal(horaDaCarga(new Date('2026-12-02T10:00:00Z')), true); // 07:00
  assert.equal(horaDaCarga(new Date('2026-12-02T14:59:00Z')), true); // 11:59
  assert.equal(horaDaCarga(new Date('2026-12-02T15:00:00Z')), false); // 12:00
  // a virada do dia: 02:30 UTC de 03/12 ainda é 23:30 de 02/12 em Brasília
  assert.deepEqual(diaEHoraDeBrasilia(new Date('2026-12-03T02:30:00Z')), { dia: '2026-12-02', hora: 23 });
  assert.deepEqual(diaEHoraDeBrasilia(new Date('2026-12-02T10:00:00Z')), { dia: '2026-12-02', hora: 7 });
});

test('motivoSeguro: a mensagem de banco que repete a LINHA (nome e telefone do paciente) não vai para o banco do agente nem para o log', () => {
  const m = motivoSeguro(new Error('null value in column "paciente" violates not-null constraint\nDETAIL: Failing row contains (a1b2, 2026-12-02, porto, LISTA, {"leads":[{"n":"Fulano","t":"5563999990001"}]})'));
  assert.equal(m, 'null value in column "paciente" violates not-null constraint');
  assert.equal(/Fulano|5563999990001/.test(m), false);
  assert.equal(motivoSeguro(new Error('falhou para 5563999990001 agora')), 'falhou para … agora');
  assert.equal(motivoSeguro(new Error('x'.repeat(500))).length, 200);
  assert.equal(motivoSeguro(undefined), 'falhou');
});

test('o nome na lista é o que a recepção chama: sem o «IA-» / «N-» da franquia; sem nome vira «Paciente (sem nome)»', () => {
  assert.equal(nomeParaExibir('IA-Maria Teste'), 'Maria Teste');
  assert.equal(nomeParaExibir('N - João Teste'), 'João Teste');
  assert.equal(nomeParaExibir('Ivone Teste'), 'Ivone Teste'); // «Iv…» não é o prefixo
  assert.equal(nomeParaExibir('  '), 'Paciente (sem nome)');
  assert.equal(nomeParaExibir(null), 'Paciente (sem nome)');
  const { corpo } = montarLista({ nomeDaUnidade: 'X', hoje: HOJE, candidatos: [cand('1', 'lead-semana', { nome: 'IA-Maria Teste' })] });
  assert.equal(corpo.leads[0]!.n, 'Maria Teste');
});
