/**
 * «Resultados do mês» de ponta a ponta: Kommo falso + franquia falsa (HTTP local), com os valores de prova de Boituva/nov
 * (Wilian 17 = 10/3/4 e 3 protocolos = 30%; Rithielli 16 = 15/1 e 4 = 26,7%), mais o cache e as recusas.
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { criarContexto } from '../franquia-mcp/contexto.js';
import { type FranquiaFalsa, subirFranquiaFalsa } from '../franquia-mcp/franquia-falsa.js';
import { ErroDeEntrada } from '../franquia-mcp/travas.js';
import type { Unidade } from '../franquia-mcp/unidade.js';
import { criarContextoKommo } from './kommo.js';
import { fonteFalsa, leadFalso, unidadeKommo } from './kommo-falso.js';
import type { DepsRelatorio } from './relatorio.js';
import { atribuirFisioPelaAvaliacao, calcularResultados, ErroIndisponivel, LeitorDeResultados, MSG_CARREGANDO, MSG_SEM_UNIDADE, type ResultadosDoMes } from './resultados.js';
import { relatorioFunil } from './relatorio.js';
import type { FonteKommo } from './kommo.js';

const TOKEN = 'token-franquia-boituva-0123456789abcdef';
const AGORA = new Date('2026-11-30T15:00:00Z');
let falsa: FranquiaFalsa;
let deps: DepsRelatorio;

let idSchedule = 1000;
function avaliacoes(fisio: string, status: string, idStatus: number, n: number, categoria = 'AVALIAÇÃO', idCategory = 1) {
  return Array.from({ length: n }, (_, i) => ({
    idSchedule: ++idSchedule,
    clientName: `Paciente ${idSchedule}`,
    dateAttendance: `2026-11-${String(2 + (i % 20)).padStart(2, '0')}T13:00:00Z`,
    idCategory,
    categoryName: categoria,
    physicalTherapist: fisio,
    idStatus,
    statusName: status,
  }));
}
let idTratamento = 500;
const protocolos = (staffName: string, n: number) =>
  Array.from({ length: n }, () => ({ idTreatment: ++idTratamento, idClient: 9000 + idTratamento, clientName: `Outra ${idTratamento}`, created: '2026-11-12T15:00:00Z', staffName, price: '3500.00', statusName: 'EM ANDAMENTO' }));

before(async () => {
  falsa = await subirFranquiaFalsa({
    [TOKEN]: {
      pacientes: [
        { idClient: 10, name: 'Ana Souza', whatsapp: '5515999998888', created: '2026-11-02T12:00:00Z' },
        { idClient: 20, name: 'Bruno Lima', whatsapp: '5515977776666', created: '2026-11-03T12:00:00Z' },
        { idClient: 30, name: 'Carla Dias', whatsapp: '5515955554444', created: '2026-11-04T12:00:00Z' },
      ],
      agendamentos: [
        ...avaliacoes('DR. WILIAN DIAS LEÃO', 'ATENDIDO', 42, 10),
        ...avaliacoes('DR. WILIAN DIAS LEÃO', 'NÃO COMPARECEU', 40, 3),
        ...avaliacoes('DR. WILIAN DIAS LEÃO', 'DESMARCADO', 57, 4),
        ...avaliacoes('DRA. RITHIELLI VITORIA SILVA LEITE', 'ATENDIDO', 42, 15),
        ...avaliacoes('DRA. RITHIELLI VITORIA SILVA LEITE', 'NÃO COMPARECEU', 40, 1),
        ...avaliacoes('DR. WILIAN DIAS LEÃO', 'NÃO COMPARECEU', 40, 4, 'REAVALIAÇÃO', 7),
        ...avaliacoes('DR. WILIAN DIAS LEÃO', 'ATENDIDO', 42, 30, 'SESSÃO', 2),
        // os três leads do Kommo: a Ana veio, o Bruno faltou, a Carla tem consulta marcada para hoje (ainda sem desfecho)
        { idSchedule: 1, clientName: 'ANA SOUZA', dateAttendance: '2026-11-05T13:00:00Z', idCategory: 1, categoryName: 'AVALIAÇÃO', physicalTherapist: 'DR. WILIAN DIAS LEÃO', idStatus: 42, statusName: 'ATENDIDO' },
        { idSchedule: 2, clientName: 'Bruno Lima', dateAttendance: '2026-11-06T13:00:00Z', idCategory: 1, categoryName: 'AVALIAÇÃO', physicalTherapist: 'DR. WILIAN DIAS LEÃO', idStatus: 40, statusName: 'NÃO COMPARECEU' },
        { idSchedule: 3, clientName: 'Carla Dias', dateAttendance: '2026-11-30T13:00:00Z', idCategory: 1, categoryName: 'AVALIAÇÃO', physicalTherapist: 'DRA. RITHIELLI VITORIA SILVA LEITE', idStatus: 37, statusName: 'AGENDADO' },
      ],
      tratamentos: [
        ...protocolos('WILIAN LEÃO', 2),
        ...protocolos('RITHIELLI LEITE', 4),
        // o protocolo da Ana: ela é lead, então conta no funil do CRM; e é da Wilian na tabela por fisioterapeuta
        { idTreatment: 1, idClient: 10, clientName: 'Ana Souza', created: '2026-11-07T15:00:00Z', staffName: 'WILIAN LEÃO', price: '3500.00', statusName: 'EM ANDAMENTO' },
      ],
    },
  });
  const franquia = criarContexto(
    new Map<string, Unidade>([['doutor-hernia-boituva', { slug: 'doutor-hernia-boituva', nome: 'Boituva', token: TOKEN, fuso: 'America/Sao_Paulo', baseUrl: falsa.url }]]),
    { intervaloMs: 0, cliente: { log: () => {} } },
  );
  const leads = [
    leadFalso(1, '2026-11-02T12:00:00Z'),
    leadFalso(2, '2026-11-03T12:00:00Z'),
    leadFalso(3, '2026-11-04T12:00:00Z'),
    leadFalso(4, '2026-11-05T12:00:00Z'), // sem telefone nem vínculo: não casa
    leadFalso(5, '2026-10-30T12:00:00Z'), // outubro: fora do mês
  ];
  const kommo = criarContextoKommo(
    new Map([
      ['doutor-hernia-boituva', { ...unidadeKommo('doutor-hernia-boituva', fonteFalsa(leads)), slugsDaFranquia: ['doutor-hernia-boituva', 'boituva-resgate'] }],
      ['doutor-hernia-capivari', unidadeKommo('doutor-hernia-capivari', fonteFalsa(leads))], // tem Kommo, não tem franquia
    ]),
  );
  deps = {
    franquia,
    kommo,
    telefonesDosLeads: async () => new Map([[1, '15999998888'], [2, '+55 15 97777-6666'], [3, '15955554444']]),
    vinculosDosLeads: async () => new Map(),
    agora: () => AGORA,
  };
});
after(() => falsa.fechar());

test('Boituva/nov: por fisioterapeuta (17 = 10/3/4 → 30%; 16 = 15/1 → 26,7%) e o funil do mês', async () => {
  const r = await calcularResultados(deps, 'doutor-hernia-boituva', '2026-11', AGORA);
  assert.equal(r.mes, '2026-11');
  const w = r.fisios.linhas.find((l) => l.nome === 'Wilian Dias Leão')!;
  const ri = r.fisios.linhas.find((l) => l.nome === 'Rithielli Vitoria Silva Leite')!;
  // a Ana (atendida) e o Bruno (faltou) são avaliações a mais da Wilian na agenda; a Carla (agendada para hoje) é a 17ª da Rithielli e aparece em «a vir»
  assert.deepEqual(w.avaliacoes, { total: 19, atendidas: 11, naoCompareceu: 4, desmarcado: 4, outras: 0 });
  assert.equal(w.protocolos, 3);
  assert.equal(w.fechamentoPct, 27.3);
  assert.deepEqual(ri.avaliacoes, { total: 17, atendidas: 15, naoCompareceu: 1, desmarcado: 0, outras: 1 });
  assert.equal(ri.protocolos, 4);
  assert.equal(ri.fechamentoPct, 26.7, 'a % é sobre as ATENDIDAS: a consulta a vir não entra na divisão');
  assert.equal(r.fisios.linhas.length, 2, 'WILIAN LEÃO e DR. WILIAN DIAS LEÃO são a mesma pessoa');
  assert.ok(!r.avisos.some((a) => /REAVALIA/.test(a)), 'REAVALIAÇÃO fica de fora de propósito e não vira aviso');

  // funil do CRM: 4 leads de novembro (o de outubro fica de fora); Ana veio e fechou, Bruno faltou, Carla vai vir hoje, o 4º não casou
  assert.deepEqual(r.funilKommo, { leads: 4, agendaram: 3, compareceram: 1, naoCompareceram: 1, semDesfecho: 1, fecharamTratamento: 1, semCasamento: 1 });
});

test('o slug de resgate/financeiro da mesma franquia chega na mesma unidade', async () => {
  const direto = await calcularResultados(deps, 'doutor-hernia-boituva', '2026-11', AGORA);
  const pelaIrma = await calcularResultados(deps, 'boituva-resgate', '2026-11', AGORA);
  assert.deepEqual(pelaIrma.fisios, direto.fisios);
});

test('a tela recebe só o que usa: nada de valor dos protocolos, categorias contadas, período ou ids', async () => {
  const r = await calcularResultados(deps, 'doutor-hernia-boituva', '2026-11', AGORA);
  assert.deepEqual(Object.keys(r).sort(), ['avisos', 'funilKommo', 'fisios', 'geradoEm', 'mes'].sort());
  assert.deepEqual(Object.keys(r.fisios).sort(), ['linhas', 'total']);
  assert.ok(!JSON.stringify(r).includes('valorDosProtocolos') && !JSON.stringify(r).includes('casadosComPaciente'));
  assert.deepEqual(Object.keys(r.fisios.linhas[0]!).filter((k) => !['semNome', 'soProtocolo'].includes(k)).sort(), ['avaliacoes', 'fechamentoPct', 'nome', 'protocolos']);
});

test('«Lido às» é a hora em que a leitura TERMINOU, não a do pedido', async () => {
  const antes = Date.now();
  const r = await calcularResultados(deps, 'doutor-hernia-boituva', '2026-11', AGORA); // AGORA é 30/11 15:00Z: o pedido «chegou» há muito tempo
  const t = Date.parse(r.geradoEm);
  assert.ok(t >= antes && t <= Date.now(), `geradoEm ${r.geradoEm} não é de agora`);
});

test('mês fora da lista (futuro, antigo demais, inventado) é recusado ANTES de ler a franquia', async () => {
  const antes = falsa.pedidos.length;
  for (const mes of ['2026-12', '2026-06', '2025-11', '2026-13', 'novembro', '', '2026-11-01']) {
    await assert.rejects(calcularResultados(deps, 'doutor-hernia-boituva', mes, AGORA), (e: unknown) => e instanceof ErroDeEntrada, mes);
  }
  assert.equal(falsa.pedidos.length, antes);
});

test('unidade sem franquia ligada ou fora do leitor: indisponível, sem inventar número', async () => {
  await assert.rejects(calcularResultados(deps, 'doutor-hernia-capivari', '2026-11', AGORA), (e: unknown) => e instanceof ErroIndisponivel && /franquia/.test((e as Error).message));
  await assert.rejects(calcularResultados(deps, 'nao-existe', '2026-11', AGORA), (e: unknown) => e instanceof ErroIndisponivel);
});

// ── o cache ──

const dadosFalsos = (mes: string): ResultadosDoMes => ({
  mes,
  geradoEm: '2026-11-30T15:00:00Z',
  fisios: { linhas: [], total: { nome: 'Total', avaliacoes: { total: 0, atendidas: 0, naoCompareceu: 0, desmarcado: 0, outras: 0 }, protocolos: 0, fechamentoPct: null } },
  funilKommo: { leads: 0, agendaram: 0, compareceram: 0, naoCompareceram: 0, semDesfecho: 0, fecharamTratamento: 0, semCasamento: 0 },
  avisos: [],
});
const depsDoCache = (): DepsRelatorio => ({ ...deps, agora: () => AGORA });
const leitorCom = (calcular: (d: DepsRelatorio, s: string, m: string) => Promise<ResultadosDoMes>, relogio: { t: number }, op: Record<string, number> = {}) =>
  new LeitorDeResultados({ agora: () => relogio.t, calcular: calcular as never, ...op });

test('cache: a mesma pergunta dentro de 5 min não volta à franquia; passado o prazo serve o antigo e renova por trás', async () => {
  const relogio = { t: AGORA.getTime() };
  let leituras = 0;
  const leitor = leitorCom(async (_d, _s, mes) => { leituras++; return { ...dadosFalsos(mes), avisos: [`leitura ${leituras}`] }; }, relogio);
  const a = await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000);
  assert.deepEqual([a.estado, leituras], ['pronto', 1]);
  relogio.t += 4 * 60_000;
  await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000);
  assert.equal(leituras, 1, 'aos 4 min ainda vale');
  relogio.t += 2 * 60_000;
  const velha = await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000);
  assert.equal(velha.estado, 'pronto');
  assert.ok(velha.estado === 'pronto' && velha.desatualizado && velha.atualizando && velha.dados.avisos[0] === 'leitura 1', 'serve o antigo, dizendo que está atualizando');
  await new Promise((r) => setTimeout(r, 10));
  const nova = await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000);
  assert.ok(nova.estado === 'pronto' && !nova.desatualizado && nova.dados.avisos[0] === 'leitura 2');
  assert.equal(leituras, 2);
});

test('cache: dois pedidos juntos leem uma vez só; mês fechado guarda 30 min', async () => {
  const relogio = { t: AGORA.getTime() };
  let leituras = 0;
  const leitor = leitorCom(async (_d, _s, mes) => { leituras++; await new Promise((r) => setTimeout(r, 20)); return dadosFalsos(mes); }, relogio);
  await Promise.all([leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-10', 1000), leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-10', 1000)]);
  assert.equal(leituras, 1);
  relogio.t += 25 * 60_000;
  await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-10', 1000);
  assert.equal(leituras, 1, 'outubro aos 25 min ainda vale');
});

test('cache: a franquia lenta devolve «carregando», a leitura segue por trás e a pergunta seguinte já encontra pronto', async () => {
  const relogio = { t: AGORA.getTime() };
  let soltar: (() => void) | undefined;
  const leitor = leitorCom(async (_d, _s, mes) => { await new Promise<void>((ok) => { soltar = ok; }); return dadosFalsos(mes); }, relogio);
  const a = await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 15);
  assert.equal(a.estado, 'carregando');
  soltar?.();
  await new Promise((r) => setTimeout(r, 10));
  const b = await leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 15);
  assert.equal(b.estado, 'pronto');
});

test('cache: a falha fica lembrada por 1 min (a tela repergunta de 6 em 6 s e não pode martelar a franquia) e depois tenta de novo', async () => {
  const relogio = { t: AGORA.getTime() };
  let leituras = 0;
  const leitor = leitorCom(async () => { leituras++; throw new Error('franquia fora do ar'); }, relogio);
  await assert.rejects(leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000), /fora do ar/);
  relogio.t += 6_000;
  await assert.rejects(leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000), /fora do ar/);
  assert.equal(leituras, 1, 'a 2ª pergunta nem chegou à franquia');
  relogio.t += 61_000;
  await assert.rejects(leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '2026-11', 1000), /fora do ar/);
  assert.equal(leituras, 2);
});

test('cache: mês inventado não abre chave nova (recusa antes de guardar qualquer coisa)', async () => {
  const leitor = leitorCom(async (_d, _s, mes) => dadosFalsos(mes), { t: AGORA.getTime() });
  await assert.rejects(leitor.obter(depsDoCache(), 'doutor-hernia-boituva', '1999-01', 1000), (e: unknown) => e instanceof ErroDeEntrada);
});

// ── categorias de fora, leitura de tela, mensagens ──

test('avaliação com outro nome («AVALIAÇÃO INICIAL») não some em silêncio: fica de fora da conta E aparece na tela, com a quantidade; REAVALIAÇÃO não é avisada', async () => {
  const T = 'token-franquia-categorias-0123456789abc';
  const f = await subirFranquiaFalsa({
    [T]: {
      pacientes: [],
      agendamentos: [
        ...avaliacoes('DRA. LAURA VIEIRA', 'ATENDIDO', 42, 3),
        ...avaliacoes('DRA. LAURA VIEIRA', 'ATENDIDO', 42, 2, 'AVALIAÇÃO INICIAL', 9),
        ...avaliacoes('DRA. LAURA VIEIRA', 'NÃO COMPARECEU', 40, 1, 'Avaliacao Complementar', 10),
        ...avaliacoes('DRA. LAURA VIEIRA', 'ATENDIDO', 42, 4, 'REAVALIAÇÃO', 7),
        ...avaliacoes('DRA. LAURA VIEIRA', 'ATENDIDO', 42, 2, 'REAVALIAÇÃO FISIO', 11),
        ...avaliacoes('DRA. LAURA VIEIRA', 'ATENDIDO', 42, 1, 'Reavaliações', 12),
      ],
      tratamentos: [],
    },
  });
  try {
    const d: DepsRelatorio = {
      franquia: criarContexto(new Map<string, Unidade>([['doutor-hernia-cerquilho', { slug: 'doutor-hernia-cerquilho', nome: 'Cerquilho', token: T, fuso: 'America/Sao_Paulo', baseUrl: f.url }]]), { intervaloMs: 0, cliente: { log: () => {} } }),
      kommo: criarContextoKommo(new Map([['doutor-hernia-cerquilho', unidadeKommo('doutor-hernia-cerquilho', fonteFalsa([]))]])),
      telefonesDosLeads: async () => new Map(),
      vinculosDosLeads: async () => new Map(),
    };
    const r = await calcularResultados(d, 'doutor-hernia-cerquilho', '2026-11', AGORA);
    assert.equal(r.fisios.total.avaliacoes.total, 3, 'só a categoria «AVALIAÇÃO» conta');
    const aviso = r.avisos.find((a) => /NÃO entraram na conta/.test(a));
    assert.ok(aviso, `faltou o aviso: ${JSON.stringify(r.avisos)}`);
    assert.match(aviso, /AVALIAÇÃO INICIAL \(2\)/);
    assert.match(aviso, /Avaliacao Complementar \(1\)/);
    assert.ok(!/REAVALIA/.test(aviso), 'REAVALIAÇÃO é de propósito: não vira aviso');
  } finally {
    await f.fechar();
  }
});

test('a aba lê o Kommo pela fonte SEM freio global (`fonteDePainel`) e o conector segue na comum', async () => {
  const quebra: FonteKommo = new Proxy({} as FonteKommo, { get: () => () => Promise.reject(new Error('a fonte COMUM não podia ser usada pela aba')) });
  const leads = [leadFalso(1, '2026-11-02T12:00:00Z'), leadFalso(2, '2026-11-03T12:00:00Z')];
  const d: DepsRelatorio = {
    ...deps,
    kommo: criarContextoKommo(new Map([['doutor-hernia-boituva', { ...unidadeKommo('doutor-hernia-boituva', quebra), fonteDePainel: fonteFalsa(leads) }]])),
  };
  const r = await calcularResultados(d, 'doutor-hernia-boituva', '2026-11', AGORA);
  assert.equal(r.funilKommo.leads, 2, 'leu os leads pela fonte de painel');
  // o relatorio_funil do conector (a Sofia usa o mesmo cliente) NÃO muda de fonte
  const doConector = (await relatorioFunil(d, { unidade: 'boituva', inicio: '2026-11-01', fim: '2026-11-29' })) as Record<string, any>;
  assert.equal(doConector.porUnidade['doutor-hernia-boituva'].ok, false, 'o conector continua na fonte comum');
  assert.match(String(doConector.porUnidade['doutor-hernia-boituva'].erro), /fonte COMUM/);
});

test('503 logo depois do deploy diz «carregando, tente em 1 minuto»; unidade que realmente não está ligada diz isso', async () => {
  const vazio: DepsRelatorio = { ...deps, kommo: criarContextoKommo(new Map()) };
  await assert.rejects(calcularResultados(vazio, 'doutor-hernia-boituva', '2026-11', AGORA), (e: unknown) => e instanceof ErroIndisponivel && (e as Error).message === MSG_CARREGANDO);
  assert.match(MSG_CARREGANDO, /tente de novo em 1 minuto/);
  assert.doesNotMatch(MSG_CARREGANDO, /Doutor Digital/);
  await assert.rejects(calcularResultados(deps, 'nao-existe', '2026-11', AGORA), (e: unknown) => e instanceof ErroIndisponivel && (e as Error).message === MSG_SEM_UNIDADE);
});

// ───────────── Capivari/dez (10/12/2026): o protocolo conta para quem AVALIOU ─────────────

const T_CAPIVARI = 'token-franquia-capivari-0123456789abcd';
const sch = (idSchedule: number, category: string, dateAttendance: string, physicalTherapist: string, idStatus = 42, statusName = 'ATENDIDO') => ({ idSchedule, category, dateAttendance, physicalTherapist, idStatus, statusName });
const na = (idSchedule: number, categoryName: string, dateAttendance: string, physicalTherapist: string, clientName: string) => ({ idSchedule, clientName, dateAttendance, idCategory: 1, categoryName, physicalTherapist, idStatus: 42, statusName: 'ATENDIDO' });

async function capivari(opc: { pacientes: Array<Record<string, unknown>>; tratamentos: Array<Record<string, unknown>> }) {
  const f = await subirFranquiaFalsa({
    [T_CAPIVARI]: {
      pacientes: opc.pacientes,
      agendamentos: [
        // a agenda de dezembro: a Maria Aparecida avaliou com a Isabele em 01/12; a Isabele e a Julia têm outras avaliações no mês
        na(1, 'AVALIAÇÃO', '2026-12-01T13:00:00Z', 'ISABELE SANCHES', 'MARIA APARECIDA VIEIRA TAVARES'),
        na(2, 'AVALIAÇÃO', '2026-12-02T13:00:00Z', 'JULIA CARAVITA', 'Outra Paciente'),
        na(3, 'SESSÃO', '2026-12-08T13:00:00Z', 'ISABELE SANCHES', 'CARLOS ANGELO DO CARMO LONGHI'),
      ],
      tratamentos: opc.tratamentos,
    },
  });
  try {
    const d: DepsRelatorio = {
      franquia: criarContexto(new Map<string, Unidade>([['doutor-hernia-capivari', { slug: 'doutor-hernia-capivari', nome: 'Capivari', token: T_CAPIVARI, fuso: 'America/Sao_Paulo', baseUrl: f.url }]]), { intervaloMs: 0, cliente: { log: () => {} } }),
      kommo: criarContextoKommo(new Map([['doutor-hernia-capivari', unidadeKommo('doutor-hernia-capivari', fonteFalsa([]))]])),
      telefonesDosLeads: async () => new Map(),
      vinculosDosLeads: async () => new Map(),
      agora: () => new Date('2026-12-10T15:00:00Z'),
    };
    return await calcularResultados(d, 'doutor-hernia-capivari', '2026-12', new Date('2026-12-10T15:00:00Z'));
  } finally {
    await f.fechar();
  }
}

const CAPIVARI = {
  // 325872 Marlene: avaliação 09/10 com a Isabele; 378495 Maria Aparecida: avaliação 01/12 com a Isabele; 373852 Carlos: avaliação 29/10 com a Julia e 1ª sessão 08/12 com a Isabele
  pacientes: [
    { idClient: 325872, name: 'MARLENE FERREIRA DA SILVA PORTUGAL', created: '2026-10-01T12:00:00Z', schedules: [sch(11, 'AVALIAÇÃO', '2026-10-09T13:00:00Z', 'ISABELE SANCHES')] },
    { idClient: 378495, name: 'MARIA APARECIDA VIEIRA TAVARES', created: '2026-12-01T12:00:00Z', schedules: [sch(12, 'AVALIAÇÃO', '2026-12-01T13:00:00Z', 'ISABELE SANCHES')] },
    { idClient: 373852, name: 'CARLOS ANGELO DO CARMO LONGHI', created: '2026-10-20T12:00:00Z', schedules: [sch(13, 'AVALIAÇÃO', '2026-10-29T13:00:00Z', 'JULIA CARAVITA'), sch(14, 'SESSÃO', '2026-12-08T13:00:00Z', 'ISABELE SANCHES')] },
  ],
  tratamentos: [
    { idTreatment: 136613, idClient: 325872, clientName: 'MARLENE FERREIRA DA SILVA PORTUGAL', created: '2026-12-07T15:00:00Z', staffName: 'JULIA CARAVITA', price: '3500.00', statusName: 'EM ANDAMENTO' },
    { idTreatment: 136235, idClient: 378495, clientName: 'MARIA APARECIDA VIEIRA TAVARES', created: '2026-12-02T15:00:00Z', staffName: 'ISABELE SANCHES', price: '3500.00', statusName: 'EM ANDAMENTO' },
    { idTreatment: 136340, idClient: 373852, clientName: 'CARLOS ANGELO DO CARMO LONGHI', created: '2026-12-03T15:00:00Z', staffName: 'JULIA CARAVITA', price: '3500.00', statusName: 'EM ANDAMENTO' },
  ],
};

test('Capivari/dez: o protocolo conta para quem AVALIOU (Marlene → Isabele, não Julia): Isabele 2, Julia 1', async () => {
  const r = await capivari(CAPIVARI);
  const linha = (nome: string) => r.fisios.linhas.find((l) => l.nome === nome)!;
  assert.equal(linha('Isabele Sanches').protocolos, 2, 'Marlene (avaliada pela Isabele em outubro) + Maria Aparecida');
  assert.equal(linha('Julia Caravita').protocolos, 1, 'Carlos: a avaliação foi da Julia; a 1ª sessão com a Isabele não é avaliação');
  assert.equal(r.fisios.total.protocolos, 3);
  assert.ok(!r.avisos.some((a) => /ficha/.test(a)), 'nenhuma ficha falhou');
});

test('Capivari/dez: ficha que não vem (paciente sem cadastro, ou a franquia fora do ar) NÃO derruba o painel: vale o cadastro do tratamento e a tela avisa', async () => {
  // o 325872 (Marlene) some da franquia: a ficha dá «não encontrado» → o protocolo fica com a Julia, como no cadastro
  const r = await capivari({ ...CAPIVARI, pacientes: CAPIVARI.pacientes.filter((p) => p.idClient !== 325872) });
  assert.equal(r.fisios.linhas.find((l) => l.nome === 'Isabele Sanches')?.protocolos, 1);
  assert.equal(r.fisios.linhas.find((l) => l.nome === 'Julia Caravita')?.protocolos, 2);
  assert.equal(r.fisios.total.protocolos, 3);
  assert.ok(r.avisos.some((a) => /ficha de 1 paciente/.test(a)), `faltou o aviso: ${JSON.stringify(r.avisos)}`);
});

test('atribuirFisioPelaAvaliacao: exceção ao ler, ficha vazia ou sem idClient → cadastro; cada paciente é lido uma vez só; a leitura respeita o limite de paralelismo', async () => {
  const lidas: number[] = [];
  let simultaneas = 0;
  let maximo = 0;
  const trat = (idClient: number | null, fisio: string, criado = '2026-12-07') => ({ idClient, fisio, criado });
  const r = await atribuirFisioPelaAvaliacao(
    [trat(1, 'JULIA CARAVITA'), trat(1, 'JULIA CARAVITA', '2026-12-09'), trat(2, 'JULIA CARAVITA'), trat(3, 'JULIA CARAVITA'), trat(null, 'JULIA CARAVITA'), trat(4, 'JULIA CARAVITA'), trat(5, 'JULIA CARAVITA')],
    async (id) => {
      lidas.push(id);
      simultaneas++;
      maximo = Math.max(maximo, simultaneas);
      await new Promise((ok) => setTimeout(ok, 5));
      simultaneas--;
      if (id === 2) throw new Error('franquia caiu');
      if (id === 3) return { schedules: [] };
      return { schedules: [sch(1, 'AVALIAÇÃO', '2026-10-09T13:00:00Z', 'ISABELE SANCHES')] };
    },
    'America/Sao_Paulo',
    2,
  );
  assert.deepEqual([...lidas].sort(), [1, 2, 3, 4, 5], 'o paciente 1 tem 2 protocolos e foi lido uma vez');
  assert.ok(maximo <= 2, `no máximo 2 ao mesmo tempo, foram ${maximo}`);
  assert.deepEqual(r.tratamentos.map((t) => [t.fisio, t.origem]), [['ISABELE SANCHES', 'avaliacao'], ['ISABELE SANCHES', 'avaliacao'], ['JULIA CARAVITA', 'cadastro'], ['JULIA CARAVITA', 'cadastro'], ['JULIA CARAVITA', 'cadastro'], ['ISABELE SANCHES', 'avaliacao'], ['ISABELE SANCHES', 'avaliacao']]);
  assert.equal(r.tratamentos[0]?.fisioDoCadastro, 'JULIA CARAVITA');
  assert.equal(r.fichasComFalha, 1, 'só a exceção conta como falha; ficha vazia é «sem avaliação»');
});
