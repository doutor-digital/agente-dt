/**
 * O modelo do «Resgate de leads» do CRM: a leitura idêntica à da p35 do Painel CEO, a validação do que a tela manda e o formato das linhas gravadas
 * (tipo/ref/colunas iguais aos da p35). Tudo inventado (repositório público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ErroDeEntrada, TIPO_ACAO, TIPO_LEAD, TIPO_LISTA, autorDoCrm, hojeNoFuso, lerPedidoDeAcao, lerPedidoDeLead, linhaDaAcao, linhaDoLead, montarResgate, resumirAcoes,
  type AcaoDaTela, type LinhaPac,
} from './resgate-crm.js';

let n = 0;
const linha = (o: Partial<LinhaPac>): LinhaPac => ({
  id: `id-${++n}`, criado_em: `2026-12-0${(n % 9) + 1}T12:00:00.000Z`, unidade: 'unidade-x', paciente: 'Lista do dia', ref: null, tipo: TIPO_LISTA, resultado: null,
  observacao: null, retorno_em: null, proximo_contato: null, telefone: null, autor: 'Alguém', ...o,
});
const lista = (leads: unknown[], extra: Record<string, unknown> = {}) => linha({ tipo: TIPO_LISTA, observacao: JSON.stringify({ leads, ...extra }) });
const acao = (k: string, resultado: string, o: Partial<LinhaPac> = {}) => linha({ tipo: TIPO_ACAO, ref: `rl:${k}`, resultado, autor: 'Bia', ...o });
const ac = (resultado: string, o: Partial<AcaoDaTela> = {}): AcaoDaTela => ({ resultado, observacao: null, retorno_em: null, proximo_contato: null, autor: 'x', criado_em: '2026-12-10T10:00:00.000Z', ...o });

test('montarResgate: várias listas somam e a mais nova de cada lead vale; grupo e «como abordar» da lista valem para o lead que não os tem', () => {
  const m = montarResgate([
    lista([{ k: '1', g: 'B', n: 'Paciente Um', t: '94911110000', dt: '2026-12-01', q: 'antigo', d: 'a', a: 'ligar' }]),
    lista([{ k: '1', g: 'A', n: 'Paciente Um', t: '94911110000', dt: '2026-12-05', q: 'novo', d: 'b', a: 'ligar já' }, { k: '2', n: 'Paciente Dois', dt: '2026-12-05', q: '', d: '', a: '' }], { g: 'C', a: 'padrão da lista', meta_dia: 6, titulo: 'Lista inventada' }),
  ]);
  assert.equal(m.leads.length, 2);
  const um = m.leads.find((l) => l.k === '1')!;
  assert.equal(um.g, 'A', 'a lista mais nova vence');
  assert.equal(um.q, 'novo');
  const dois = m.leads.find((l) => l.k === '2')!;
  assert.equal(dois.g, 'C', 'herda o grupo da lista');
  assert.equal(dois.a, 'padrão da lista');
  assert.equal(m.meta.meta_dia, 6);
  assert.equal(m.meta.titulo, 'Lista inventada');
});

test('montarResgate: meta padrão 4; ordem FALTOU, CONF, A, NF, B, C; lead cadastrado à mão entra como «n:<id>» e novo; JSON ruim é ignorado sem derrubar', () => {
  const novo = linha({ id: 'abc', tipo: TIPO_LEAD, observacao: JSON.stringify({ g: 'A', n: 'Lead À Mão', t: '94922220000', dt: '2026-12-09', q: 'cadastro', d: 'dor', u: '', a: 'ligar' }) });
  const m = montarResgate([
    lista([{ k: 'c', g: 'C', n: 'Frio', dt: '2026-12-01' }, { k: 'f', g: 'FALTOU', n: 'Faltou', dt: '2026-12-01' }, { k: 'b', g: 'B', n: 'Morno', dt: '2026-12-01' }, { k: 'q', g: 'CONF', n: 'Conf', dt: '2026-12-01' }]),
    linha({ tipo: TIPO_LISTA, observacao: '{isso não é json' }),
    linha({ tipo: TIPO_LEAD, observacao: 'nem isto' }),
    novo,
  ]);
  assert.equal(m.meta.meta_dia, 4);
  assert.deepEqual(m.leads.map((l) => l.g), ['FALTOU', 'CONF', 'A', 'B', 'C']);
  const nv = m.leads.find((l) => l.k === 'n:abc')!;
  assert.equal(nv.novo, true);
  assert.equal(nv.n, 'Lead À Mão');
});

test('montarResgate: as ações de cada lead ficam na ordem gravada e o resumo bate (liguei, atendeu, agendou, confirmou)', () => {
  const m = montarResgate([
    lista([{ k: '7', g: 'A', n: 'P', dt: '2026-12-01' }]),
    acao('7', 'nao_atendeu'),
    acao('7', 'atendeu', { proximo_contato: '2026-12-20' }),
    acao('7', 'agendou', { retorno_em: '2026-12-22T13:00:00.000Z' }),
    acao('outro', 'msg'),
  ]);
  const l = m.leads[0]!;
  assert.equal(l.ac.length, 3, 'a ação de outro lead não entra');
  assert.equal(l.s.lig, 2);
  assert.equal(l.s.at, true);
  assert.equal(l.s.st, 'agendou');
  assert.equal(l.s.ret, null, 'agendar limpa o retorno');
});

test('resumirAcoes: confirmou vence; retornar marca a data; sem interesse encerra, mas depois de agendar não encerra; mensagem escrita é «tentando»', () => {
  assert.equal(resumirAcoes([]).st, 'pend');
  assert.equal(resumirAcoes([ac('msg')]).st, 'tent');
  assert.equal(resumirAcoes([ac('retornar', { proximo_contato: '2026-12-30' })]).st, 'ret');
  assert.equal(resumirAcoes([ac('retornar', { proximo_contato: '2026-12-30' })]).ret, '2026-12-30');
  assert.equal(resumirAcoes([ac('sem_interesse')]).st, 'fim');
  assert.equal(resumirAcoes([ac('agendou'), ac('sem_interesse')]).st, 'agendou');
  assert.equal(resumirAcoes([ac('agendou'), ac('confirmou')]).st, 'conf');
  assert.equal(resumirAcoes([ac('resultado_que_nao_existe')]).st, 'pend', 'resultado desconhecido não conta');
});

test('lerPedidoDeAcao: só resultados da lista; «agendou» exige dia e hora; «retornar» exige o dia; texto longo e dia inválido são recusados', () => {
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'apagar_tudo' }), ErroDeEntrada);
  assert.throws(() => lerPedidoDeAcao({ resultado: 'msg' }), ErroDeEntrada);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'agendou' }), /dia e a hora/);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'agendou', agendaEm: 'ontem' }), /dia e a hora/);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'retornar' }), /dia do retorno/);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'retornar', retornoEm: '2026-02-30' }), /inválido/);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'msg', observacao: 'x'.repeat(2001) }), /passou de/);
  assert.throws(() => lerPedidoDeAcao({ k: '1', resultado: 'msg', observacao: { a: 1 } }), ErroDeEntrada);
  const ok = lerPedidoDeAcao({ k: ' 55 ', resultado: 'agendou', agendaEm: '2026-12-22T13:00:00-03:00', observacao: '  vem quarta  ', retornoEm: '2026-12-30' });
  assert.equal(ok.k, '55');
  assert.equal(ok.agendaEm, '2026-12-22T16:00:00.000Z');
  assert.equal(ok.observacao, 'vem quarta');
  assert.equal(ok.retornoEm, null, 'em «agendou» o retorno não vale');
});

test('lerPedidoDeLead: nome obrigatório, telefone só com números e símbolos de telefone, temperatura A/B/C (padrão C)', () => {
  assert.throws(() => lerPedidoDeLead({ nome: '  ' }), /nome/);
  assert.throws(() => lerPedidoDeLead({ nome: 'Fulana', telefone: '<script>' }), /telefone/);
  assert.equal(lerPedidoDeLead({ nome: 'Fulana', g: 'Z' }).g, 'C');
  assert.equal(lerPedidoDeLead({ nome: 'Fulana', g: 'A', telefone: '(94) 99999-0000' }).g, 'A');
});

test('a linha de uma AÇÃO tem exatamente o formato da p35 (tipo resgate_acao, ref rl:<lead>, colunas); o nome e o telefone são os do lead gravado, não os do pedido', () => {
  const p = lerPedidoDeAcao({ k: '9', resultado: 'retornar', retornoEm: '2026-12-30', observacao: 'ligar depois do almoço' });
  const l = linhaDaAcao('parauapebas', { k: '9', n: 'Paciente Nove', t: '94933330000' }, p, 'Bia Atendente');
  assert.deepEqual(l, {
    unidade: 'parauapebas', paciente: 'Paciente Nove', ref: 'rl:9', tipo: 'resgate_acao', resultado: 'retornar', observacao: 'ligar depois do almoço',
    retorno_em: null, proximo_contato: '2026-12-30', telefone: '94933330000', autor: 'Bia Atendente',
  });
  const ag = linhaDaAcao('parauapebas', { k: '9', n: 'Paciente Nove', t: '' }, lerPedidoDeAcao({ k: '9', resultado: 'agendou', agendaEm: '2026-12-22T13:00:00Z' }), 'Bia');
  assert.equal(ag.retorno_em, '2026-12-22T13:00:00.000Z');
  assert.equal(ag.proximo_contato, null);
  assert.equal(ag.telefone, null);
  assert.equal(ag.observacao, null);
});

test('a linha de um LEAD NOVO tem o formato da p35: tipo resgate_lead, JSON {g,n,t,dt,q,d,u,a} em observacao, telefone cru na coluna', () => {
  const agora = new Date('2026-12-14T15:05:00Z'); // 12:05 em Brasília
  const l = linhaDoLead('parauapebas', lerPedidoDeLead({ nome: 'Lead Novo', telefone: '(94) 99999-0000', g: 'B', descricao: 'dor lombar' }), 'Bia', agora);
  assert.equal(l.tipo, TIPO_LEAD);
  assert.equal(l.paciente, 'Lead Novo');
  assert.equal(l.telefone, '(94) 99999-0000');
  assert.deepEqual(JSON.parse(l.observacao!), { g: 'B', n: 'Lead Novo', t: '94999990000', dt: '2026-12-14', q: 'Lead novo, cadastrado em 14/12 12:05 por Bia', d: 'dor lombar', u: '', a: 'Ligar na hora e oferecer 2 horários.' });
  assert.equal(JSON.parse(linhaDoLead('p', lerPedidoDeLead({ nome: 'X' }), 'Bia', agora).observacao!).d, '(sem descrição)');
  // o lead gravado volta na leitura como «novo»
  const lido = montarResgate([{ ...linha({ id: 'u1' }), tipo: TIPO_LEAD, observacao: l.observacao!, criado_em: agora.toISOString() }]);
  assert.equal(lido.leads[0]!.k, 'n:u1');
  assert.equal(lido.leads[0]!.dt, '2026-12-14');
});

test('o dia da clínica é o de Brasília (23h30 de Brasília ainda é «hoje», mesmo já sendo o dia seguinte em UTC); o autor vem limpo', () => {
  assert.equal(hojeNoFuso(new Date('2026-12-15T02:30:00Z')), '2026-12-14');
  assert.equal(hojeNoFuso(new Date('2026-12-14T02:30:00Z')), '2026-12-13');
  assert.equal(autorDoCrm('  Bia\n  Atendente\u0000 '), 'Bia Atendente');
  assert.equal(autorDoCrm(''), 'CRM');
  assert.equal(autorDoCrm('x'.repeat(200)).length, 80);
});

test('telefone do lead novo precisa de pelo menos 10 dígitos (só pontuação não passa)', () => {
  assert.throws(() => lerPedidoDeLead({ nome: 'Fulana', telefone: '--------' }), /telefone/);
  assert.throws(() => lerPedidoDeLead({ nome: 'Fulana', telefone: '(  )  -  12' }), /telefone/);
  assert.equal(lerPedidoDeLead({ nome: 'Fulana', telefone: '94 99999-0000' }).telefone, '94 99999-0000');
});
