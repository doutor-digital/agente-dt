/**
 * A rodada diária da lista de resgate: SECO não grava nada no RH, repetir o dia não duplica, slug do Caixa, janela das 07:00, reinício e falhas.
 * Armazém, RH e fontes de mentira; nomes e telefones FICTÍCIOS.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import { carregarFunis } from './franquia-sync-worker.js';
import type { FranquiaDaLista, KommoDaLista } from './resgate-lista-fontes.js';
import type { KommoLead } from '../services/kommo.service.js';
import { _limparMemoriaDaCarga, confFaltouNoRh, DIAS_COM_O_CORPO, ehDoutorHernia, chavesDasListas, estadoDaLista, limitesDaLista, podarCorposAntigos, rodarCarga, secoNoFormatoNovo, type ArmazemDoDia, type DepsDaCarga, type LinhaDoDia, type Modo, type Situacao } from './resgate-lista-worker.js';
import { GravacaoIncerta, type RhDaLista } from './resgate-lista-rh.js';
import { JANELA_SEM_REPETIR_DIAS, chaveDaJanela, mapaDeUnidades, type Candidato, type LinhaDoRh } from './resgate-lista.js';
import type { Coleta } from './resgate-lista-fontes.js';

// 02/12/2026 07:00 em Brasília
const AGORA = new Date('2026-12-02T10:00:00.000Z');
const unit = { id: 'u-porto', slug: 'doutor-hernia-porto', kommoSubdomain: 'teste', spineEnabled: false, spineToken: null } as unknown as Unit;
const CAIXA = mapaDeUnidades([{ slug: 'porto', crm_slug: 'doutor-hernia-porto', nome: 'Porto Nacional', ativo: true }]);

beforeEach(() => _limparMemoriaDaCarga());

interface LinhaGuardada extends LinhaDoDia { unitId: string; unidade: string; dia: string; modo: Modo; json?: unknown; contagens?: unknown; motivo?: string | null }

function armazemFalso() {
  const linhas: LinhaGuardada[] = [];
  let n = 0;
  const a: ArmazemDoDia & { linhas: LinhaGuardada[] } = {
    linhas,
    async achar(unitId, dia, modo) {
      return linhas.find((l) => l.unitId === unitId && l.dia === dia && l.modo === modo) ?? null;
    },
    async reivindicar(x) {
      if (linhas.some((l) => l.unitId === x.unitId && l.dia === x.dia && l.modo === x.modo)) return false;
      linhas.push({ id: `l${++n}`, situacao: 'gravando', atualizadoEm: new Date(AGORA), ...x });
      return true;
    },
    async temSecoPronto(unitId, antesDoDia) {
      return linhas.some((l) => l.unitId === unitId && l.modo === 'seco' && l.situacao === 'pronta' && l.dia < antesDoDia);
    },
    async jaListados(unitId, modo, desdeODia, antesDoDia) {
      const vale = modo === 'seco' ? ['pronta'] : ['gravado', 'ja_gravado'];
      return chavesDasListas(linhas.filter((l) => l.unitId === unitId && l.modo === modo && vale.includes(l.situacao) && l.dia >= desdeODia && l.dia < antesDoDia && l.json).map((l) => l.json));
    },
    async limparCorposAntes(dia) {
      let n = 0;
      for (const l of linhas) if (l.dia < dia && l.json) { l.json = undefined; n++; }
      return n;
    },
    async retomar(id, situacaoAtual, atualizadoEm) {
      const l = linhas.find((x) => x.id === id);
      if (!l || l.situacao !== situacaoAtual || l.atualizadoEm.getTime() !== atualizadoEm.getTime()) return false;
      l.situacao = 'gravando';
      l.atualizadoEm = new Date(l.atualizadoEm.getTime() + 1);
      return true;
    },
    async concluir(id, d) {
      const l = linhas.find((x) => x.id === id)!;
      l.situacao = d.situacao;
      if (d.json) l.json = d.json;
      if (d.contagens) l.contagens = d.contagens;
      l.motivo = d.motivo ?? null;
    },
  };
  return a;
}

/** Um RH de mentira: o que existe em `pac_contato` (chave unidade|ref) e todas as escritas pedidas. */
function rhFalso(o: { jaTem?: string[]; falha?: 'incerto' | 'recusa' } = {}) {
  const tabela = new Set<string>(o.jaTem ?? []);
  const escritas: LinhaDoRh[] = [];
  const rh: RhDaLista & { tabela: Set<string>; escritas: LinhaDoRh[]; conferencias: number } = {
    tabela, escritas, conferencias: 0,
    async unidadesDoCaixa() { return []; },
    async jaGravada(unidade, ref) { rh.conferencias++; return tabela.has(`${unidade}|${ref}`); },
    async gravar(linha) {
      if (tabela.has(`${linha.unidade}|${linha.ref}`)) return 'ja-gravado';
      if (o.falha === 'incerto') throw new GravacaoIncerta('sem resposta');
      if (o.falha === 'recusa') throw new Error('permission denied for table pac_contato');
      escritas.push(linha);
      tabela.add(`${linha.unidade}|${linha.ref}`);
      return 'gravado';
    },
  };
  return rh;
}

/** o intervalo entre tentativas: a rodada espera 30 min depois de uma falha */
const PASSO = 31 * 60_000;

const CANDIDATOS: Candidato[] = [
  { k: '1001', origem: 'lead-perdido', nome: 'Ana Teste', telefone: '63 99999-0001', dt: '2026-11-28' },
  { k: '1002', origem: 'lead-semana', nome: 'Bia Teste', telefone: null, dt: '2026-11-29' },
  { k: 'crm:9001', origem: 'fechou-nao-iniciou', nome: 'Cida Teste', telefone: '+5563999990003', dt: '2026-11-20' },
];

function coletaFalsa(candidatos: Candidato[] = CANDIDATOS) {
  const chamadas = { n: 0 };
  const coletar = async (): Promise<Coleta> => {
    chamadas.n++;
    return { candidatos, fora: { 'opt-out': 1 }, foraSemIdExato: { avaliacao: 3, exame: 1 }, avisos: [] };
  };
  return { coletar, chamadas };
}

/** `semSeco`: a unidade nunca teve lista em seco (por padrão, quem testa «ligado» já passou pelo seco ontem). */
function deps(o: Partial<DepsDaCarga> & { estado: NonNullable<DepsDaCarga['estado']>; semSeco?: boolean }) {
  const armazem = (o.armazem as ReturnType<typeof armazemFalso> | undefined) ?? armazemFalso();
  if (o.estado === 'ligado' && !o.semSeco && !armazem.linhas.some((l) => l.modo === 'seco' && l.dia < '2026-12-02')) {
    armazem.linhas.push({ id: 'seco-ontem', unitId: unit.id, unidade: 'porto', dia: '2026-12-01', modo: 'seco', situacao: 'pronta', atualizadoEm: new Date('2026-12-01T10:00:00Z') });
  }
  const c = coletaFalsa();
  const { semSeco: _semSeco, ...resto } = o;
  void _semSeco;
  const d: DepsDaCarga = { agora: AGORA, unidadesDoCaixa: CAIXA, armazem, rh: null, kommo: {} as DepsDaCarga['kommo'], funis: null, franquia: null, grupo: null, coletar: c.coletar as DepsDaCarga['coletar'], pausaMs: 0, ...resto };
  return { d, armazem, c };
}

test('SECO: monta a lista, guarda em resgate_lista_dia e NÃO escreve nada no RH (nem confere)', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'seco', rh });
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'pronta');
  assert.equal(rh.escritas.length, 0);
  assert.equal(rh.conferencias, 0);
  assert.equal(armazem.linhas.length, 1);
  const l = armazem.linhas[0]!;
  assert.deepEqual([l.modo, l.situacao, l.unidade, l.dia], ['seco', 'pronta', 'porto', '2026-12-02']); // a unidade guardada é a do CAIXA
  const json = l.json as { leads: Array<{ k: string; dt: string }> };
  assert.deepEqual(Object.keys(json), ['leads']); // formato novo: só `leads` (sem titulo nem meta_dia)
  assert.ok(json.leads.every((x) => x.dt === '2026-12-02')); // `dt` é o dia da lista
  assert.deepEqual(json.leads.map((x) => x.k), ['crm:9001', '1001', '1002']);
  const cont = l.contagens as { total: number; semTelefone: number; fora: Record<string, number>; foraSemIdExato: { avaliacao: number } };
  assert.equal(cont.total, 3);
  assert.equal(cont.semTelefone, 1);
  assert.equal(cont.fora['opt-out'], 1);
  assert.equal(cont.foraSemIdExato.avaliacao, 3);
});

test('SECO no formato novo: CONF e FALTOU saem com ag/df da franquia, só TOTAIS no armazém (zeros da auditoria) e NADA vai ao RH', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'seco', rh });
  const ag = (idSchedule: number, idStatus: number, dia: string, hora: string) => ({ idSchedule, idStatus, categoria: 'Avaliação', ag: `${dia}T${hora}` });
  const candidatos: Candidato[] = [
    { k: '2001', origem: 'confirmar', nome: 'Ana Teste', telefone: '63 99999-0001', dt: '2026-12-03', agenda: [ag(1, 37, '2026-12-03', '14:30')] },
    { k: '2002', origem: 'nao-compareceu', nome: 'Bia Teste', telefone: '63 99999-0002', dt: '2026-11-20', agenda: [ag(2, 40, '2026-11-20', '09:00')] },
    { k: '2003', origem: 'nao-compareceu', nome: 'Cida Teste', telefone: null, dt: '2026-11-20', agenda: [ag(3, 40, '2026-11-20', '09:00'), ag(4, 42, '2026-11-25', '10:00')] }, // compareceu depois: fora
    { k: '2004', origem: 'lead-semana', nome: 'Duda Teste', telefone: null, dt: '2026-11-30' },
  ];
  d.coletar = (async () => ({ candidatos, fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'pronta');
  assert.equal(rh.escritas.length, 0);
  assert.equal(rh.conferencias, 0);
  const l = armazem.linhas[0]!;
  const json = l.json as { leads: Array<{ k: string; g: string; ag?: string; df?: string; dt: string }> };
  assert.deepEqual(json.leads.map((x) => [x.k, x.g, x.ag, x.df, x.dt]), [
    ['2001', 'CONF', '2026-12-03T14:30', undefined, '2026-12-02'],
    ['2002', 'FALTOU', '2026-11-20T09:00', '2026-11-20', '2026-12-02'],
    ['2004', 'B', undefined, undefined, '2026-12-02'],
  ]);
  const cont = l.contagens as { total: number; bytes: number; descartes: { voltou: number }; auditoria: Record<string, number>; porGrupo: Record<string, number> };
  assert.deepEqual([cont.total, cont.porGrupo.CONF, cont.porGrupo.FALTOU, cont.descartes.voltou], [3, 1, 1, 1]);
  assert.deepEqual(Object.values(cont.auditoria), [0, 0, 0, 0, 0, 0, 0]);
  assert.ok(cont.bytes > 0);
});

test('SECO funciona até sem conta do RH (não precisa dela para guardar), mas nunca chama o RH', async () => {
  const { d, armazem } = deps({ estado: 'seco', rh: null });
  assert.equal((await rodarCarga(unit, d)).situacao, 'pronta');
  assert.equal(armazem.linhas.length, 1);
});

test('SECO repetido no mesmo dia não monta de novo nem duplica (uma linha por unidade e dia)', async () => {
  const { d, armazem, c } = deps({ estado: 'seco' });
  await rodarCarga(unit, d);
  const r2 = await rodarCarga(unit, d);
  const r3 = await rodarCarga(unit, { ...d, agora: new Date('2026-12-02T14:30:00Z') });
  assert.equal(r2.motivo, 'ja-fez-hoje');
  assert.equal(r3.motivo, 'ja-fez-hoje');
  assert.equal(armazem.linhas.length, 1);
  assert.equal(c.chamadas.n, 1); // nem leu as origens de novo
});

test('um dia novo é uma linha nova', async () => {
  const { d, armazem } = deps({ estado: 'seco' });
  await rodarCarga(unit, d);
  await rodarCarga(unit, { ...d, agora: new Date('2026-12-03T10:00:00Z') });
  assert.deepEqual(armazem.linhas.map((l) => l.dia).sort(), ['2026-12-02', '2026-12-03']);
});

test('LIGADO: grava UMA linha no RH com o slug do Caixa, ref carga:AAAA-MM-DD e o JSON do painel', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh });
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'gravado');
  assert.equal(rh.escritas.length, 1);
  const e = rh.escritas[0]!;
  assert.deepEqual([e.unidade, e.tipo, e.ref], ['porto', 'resgate_lista', 'carga:2026-12-02']); // «porto», nunca «portonacional» nem «doutor-hernia-porto»
  const corpo = JSON.parse(e.observacao) as { leads: Array<{ k: string; t?: string }> };
  assert.equal(e.paciente, 'Lista do dia');
  assert.equal(corpo.leads.length, 3);
  assert.equal(corpo.leads.find((l) => l.k === '1001')!.t, '5563999990001');
  assert.deepEqual(armazem.linhas.filter((l) => l.modo === 'ligado').map((l) => [l.modo, l.situacao]), [['ligado', 'gravado']]);
});

test('LIGADO repetido no mesmo dia (rodada seguinte, reinício) não duplica no RH', async () => {
  const rh = rhFalso();
  const { d } = deps({ estado: 'ligado', rh });
  await rodarCarga(unit, d);
  const r2 = await rodarCarga(unit, d);
  _limparMemoriaDaCarga(); // o servidor reiniciou: a memória some, o banco não
  const r3 = await rodarCarga(unit, { ...d, agora: new Date('2026-12-02T13:00:00Z') });
  assert.equal(r2.motivo, 'ja-fez-hoje');
  assert.equal(r3.motivo, 'ja-fez-hoje');
  assert.equal(rh.escritas.length, 1);
});

test('LIGADO com armazém novo (banco do agente zerado) mas a linha JÁ no RH: confere e marca ja_gravado, sem escrever', async () => {
  const rh = rhFalso({ jaTem: ['porto|carga:2026-12-02'] });
  const { d, armazem } = deps({ estado: 'ligado', rh });
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'ja_gravado');
  assert.equal(rh.escritas.length, 0);
  assert.equal(armazem.linhas.find((l) => l.modo === 'ligado')!.situacao, 'ja_gravado');
});

test('seco e ligado são linhas diferentes: o seco de HOJE não libera o RH hoje (ninguém o viu); no dia seguinte a unidade ligada grava', async () => {
  const rh = rhFalso();
  const armazem = armazemFalso();
  await rodarCarga(unit, deps({ estado: 'seco', rh, armazem }).d);
  assert.equal(rh.escritas.length, 0);
  // virou «ligado» no mesmo dia, depois do seco: sem seco de dia anterior, não escreve
  const hoje = await rodarCarga(unit, { ...deps({ estado: 'ligado', rh, armazem, semSeco: true }).d, agora: new Date(AGORA.getTime() + 31 * 60_000) });
  assert.equal(hoje.motivo, 'ja-fez-hoje');
  assert.equal(rh.escritas.length, 0);
  const amanha = await rodarCarga(unit, { ...deps({ estado: 'ligado', rh, armazem, semSeco: true }).d, agora: new Date('2026-12-03T10:00:00Z') });
  assert.equal(amanha.situacao, 'gravado');
  assert.equal(rh.escritas.length, 1);
  assert.deepEqual(armazem.linhas.map((l) => `${l.dia}:${l.modo}`).sort(), ['2026-12-02:seco', '2026-12-03:ligado']);
});

test('LIGADO sem conta do RH: não faz nada e não reivindica o dia', async () => {
  const { d, armazem } = deps({ estado: 'ligado', rh: null });
  const r = await rodarCarga(unit, d);
  assert.equal(r.motivo, 'sem-rh');
  assert.equal(armazem.linhas.filter((l) => l.dia === '2026-12-02').length, 0);
});

test('LIGADO sem NENHUM seco de dias anteriores (ex.: posto no .env no dia em que a rotina nasce): a 1ª lista sai em SECO, nada vai ao RH, e o RH só recebe a partir do dia seguinte', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh, semSeco: true });
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'pronta');
  assert.equal(r.motivo, 'primeira-lista-em-seco');
  assert.equal(rh.escritas.length, 0);
  assert.deepEqual(armazem.linhas.map((l) => [l.modo, l.situacao]), [['seco', 'pronta']]);
  // na rodada seguinte do MESMO dia o seco de hoje ainda não conta (ninguém o viu): continua sem escrever
  const r2 = await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + PASSO) });
  assert.equal(r2.motivo, 'ja-fez-hoje');
  assert.equal(rh.escritas.length, 0);
  // no dia seguinte, com o seco de ontem, grava
  const r3 = await rodarCarga(unit, { ...d, agora: new Date('2026-12-03T10:00:00Z') });
  assert.equal(r3.situacao, 'gravado');
  assert.equal(rh.escritas.length, 1);
  assert.equal(rh.escritas[0]!.ref, 'carga:2026-12-03');
});

test('depois de uma falha a unidade ESPERA 30 min para tentar de novo (a janela até as 12h vale de verdade)', async () => {
  const { d, c } = deps({ estado: 'seco' });
  let vez = 0;
  d.coletar = (async () => { c.chamadas.n++; if (++vez === 1) throw new Error('Kommo 500'); return { candidatos: CANDIDATOS, fora: {}, foraSemIdExato: null, avisos: [] } satisfies Coleta; }) as DepsDaCarga['coletar'];
  assert.equal((await rodarCarga(unit, d)).motivo, 'falhou');
  const cedo = await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + 10 * 60_000) });
  assert.equal(cedo.motivo, 'esperando-para-tentar-de-novo');
  assert.equal(c.chamadas.n, 1);
  assert.equal((await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + PASSO) })).situacao, 'pronta');
});

test('o corpo (nome e telefone) das listas com mais de 45 dias é zerado; a linha e as contagens ficam', async () => {
  const armazem = armazemFalso();
  armazem.linhas.push({ id: 'a', unitId: unit.id, unidade: 'porto', dia: '2026-10-01', modo: 'seco', situacao: 'pronta', atualizadoEm: AGORA, json: { leads: [{ n: 'Fulano' }] }, contagens: { total: 1 } });
  armazem.linhas.push({ id: 'b', unitId: unit.id, unidade: 'porto', dia: '2026-11-30', modo: 'seco', situacao: 'pronta', atualizadoEm: AGORA, json: { leads: [{ n: 'Beltrano' }] }, contagens: { total: 1 } });
  assert.equal(DIAS_COM_O_CORPO, 45);
  assert.equal(await podarCorposAntigos(AGORA, armazem), 1);
  assert.equal(armazem.linhas[0]!.json, undefined);
  assert.deepEqual(armazem.linhas[0]!.contagens, { total: 1 });
  assert.notEqual(armazem.linhas[1]!.json, undefined);
});

test('a franquia fora do ar derruba a rodada nas 2 primeiras tentativas do dia e só na 3ª aceita a lista sem o grupo dela — e o Kommo NÃO passa a ser tolerado', async () => {
  const tolerou: Array<[boolean, boolean]> = [];
  const { d, armazem } = deps({ estado: 'seco' });
  d.coletar = (async (e: { toleraFranquia?: boolean; toleraKommo?: boolean }) => {
    tolerou.push([e.toleraFranquia === true, e.toleraKommo === true]);
    if (!e.toleraFranquia) throw new Error('franquia: tratamentos-indisponiveis');
    return { candidatos: CANDIDATOS, fora: {}, foraSemIdExato: null, avisos: ['tratamentos-indisponiveis'] } satisfies Coleta;
  }) as unknown as DepsDaCarga['coletar'];
  const rs: Array<[string | undefined, string | undefined]> = [];
  for (let i = 0; i < 3; i++) {
    const r = await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + i * PASSO) });
    rs.push([r.motivo, r.situacao]);
  }
  assert.deepEqual(tolerou, [[false, false], [false, false], [true, false]]);
  assert.deepEqual(rs, [['falhou', undefined], ['falhou', undefined], [undefined, 'pronta']]);
  const l = armazem.linhas[0]!;
  assert.equal(l.situacao, 'pronta');
  assert.deepEqual((l.contagens as { avisos: string[] }).avisos, ['tratamentos-indisponiveis']); // quem confere o seco VÊ que veio sem o grupo da franquia
});

test('falha do KOMMO só tolera o Kommo (depois de 2), nunca a franquia', async () => {
  const tolerou: Array<[boolean, boolean]> = [];
  const { d } = deps({ estado: 'seco' });
  d.coletar = (async (e: { toleraFranquia?: boolean; toleraKommo?: boolean }) => {
    tolerou.push([e.toleraFranquia === true, e.toleraKommo === true]);
    throw new Error('kommo: sem o funil COMERCIAL');
  }) as unknown as DepsDaCarga['coletar'];
  for (let i = 0; i < 4; i++) await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + i * PASSO) });
  assert.deepEqual(tolerou, [[false, false], [false, false], [false, true], [false, true]]);
});

test('seco padrão só nas unidades Doutor Hérnia: crm_slug `default` (Instituto Trauma) fica desligado, a menos que alguém o ligue à mão (tela ou .env)', () => {
  _limparMemoriaDaCarga();
  _esquecerOBancoParaTeste();
  _semearParaTeste([]);
  assert.equal(estadoDaLista('doutor-hernia-porto', ''), 'seco');
  assert.equal(ehDoutorHernia('doutor-hernia-porto'), true);
  assert.equal(estadoDaLista('default', ''), 'desligado');
  assert.equal(estadoDaLista('laboratorio-kommo', ''), 'desligado');
  // ligado à mão pela tela: seco ou ligado valem
  _semearParaTeste([{ slug: 'default', automacao: 'resgate-lista', estado: 'seco' }]);
  assert.equal(estadoDaLista('default', ''), 'seco');
  _semearParaTeste([]);
  // ligado à mão pelo .env
  assert.equal(estadoDaLista('default', 'default'), 'ligado');
  // a tela pode desligar uma Doutor Hérnia
  _semearParaTeste([{ slug: 'doutor-hernia-porto', automacao: 'resgate-lista', estado: 'desligado' }]);
  assert.equal(estadoDaLista('doutor-hernia-porto', ''), 'desligado');
  _semearParaTeste([]);
});

test('CARGA INTERROMPIDA: a gravação que não chegou ao RH (resposta incerta, nada gravado) é completada na rodada seguinte — uma vez só, sem duplicar', async () => {
  const falho = rhFalso({ falha: 'incerto' }); // não grava nada
  const { d, armazem } = deps({ estado: 'ligado', rh: falho });
  assert.equal((await rodarCarga(unit, d)).situacao, 'incerto');
  assert.equal(falho.escritas.length, 0);
  const bom = rhFalso(); // o RH voltou: a linha NÃO existe, então grava
  const r2 = await rodarCarga(unit, { ...d, rh: bom, agora: new Date(AGORA.getTime() + PASSO) });
  assert.equal(r2.situacao, 'gravado');
  assert.equal(bom.escritas.length, 1);
  const r3 = await rodarCarga(unit, { ...d, rh: bom, agora: new Date(AGORA.getTime() + 2 * PASSO) });
  assert.equal(r3.motivo, 'ja-fez-hoje');
  assert.equal(bom.escritas.length, 1);
  assert.equal(armazem.linhas.filter((l) => l.modo === 'ligado').length, 1);
});

test('o motivo guardado não repete nome nem telefone (mensagem de banco com a linha que falhou)', async () => {
  const rh = rhFalso({ falha: 'recusa' });
  rh.gravar = async () => { throw new Error('null value in column "x"\nDETAIL: Failing row contains ({"n":"Ana Teste","t":"5563999990001"})'); };
  const { d, armazem } = deps({ estado: 'ligado', rh });
  await rodarCarga(unit, d);
  const motivo = String(armazem.linhas.find((l) => l.modo === 'ligado')!.motivo);
  assert.equal(motivo, 'null value in column "x"');
});

test('o banco do agente falhando DEPOIS de o RH gravar não vira «o RH recusou»: a linha local fica gravando e a retomada confere o RH', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh });
  const concluir = armazem.concluir.bind(armazem);
  let quebrou = false;
  armazem.concluir = async (id, x) => {
    if (!quebrou && x.situacao === 'gravado') { quebrou = true; throw new Error('timeout do banco do agente'); }
    return concluir(id, x);
  };
  const r1 = await rodarCarga(unit, d);
  assert.equal(r1.motivo, 'falhou');
  assert.equal(rh.escritas.length, 1);
  assert.equal(armazem.linhas.find((l) => l.modo === 'ligado')!.situacao, 'gravando');
  // 20 min depois a linha local está velha: retomada, o RH já tem a linha, nada é escrito de novo
  const r2 = await rodarCarga(unit, { ...d, agora: new Date('2026-12-02T10:20:00Z') });
  assert.equal(r2.situacao, 'ja_gravado');
  assert.equal(rh.escritas.length, 1);
});

test('resposta incerta do RH vira «incerto»; a rodada seguinte CONFERE antes e, se a linha apareceu, não grava de novo', async () => {
  const falho = rhFalso({ falha: 'incerto' });
  const { d, armazem } = deps({ estado: 'ligado', rh: falho });
  const r1 = await rodarCarga(unit, d);
  assert.equal(r1.situacao, 'incerto');
  assert.equal(armazem.linhas.find((l) => l.modo === 'ligado')!.situacao, 'incerto');
  // na verdade a gravação tinha passado: a linha existe no RH
  const bom = rhFalso({ jaTem: ['porto|carga:2026-12-02'] });
  const r2 = await rodarCarga(unit, { ...d, rh: bom, agora: new Date(AGORA.getTime() + PASSO) });
  assert.equal(r2.situacao, 'ja_gravado');
  assert.equal(bom.escritas.length, 0);
  assert.equal(armazem.linhas.filter((l) => l.modo === 'ligado').length, 1);
});

test('falha do RH (recusa) marca falhou, espera 30 min, tenta de novo e desiste depois de 4 no dia', async () => {
  const rh = rhFalso({ falha: 'recusa' });
  const { d, armazem } = deps({ estado: 'ligado', rh });
  const rs: Array<string | undefined> = [];
  for (let i = 0; i < 6; i++) rs.push((await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + i * PASSO) })).motivo);
  assert.deepEqual(rs, ['falhou', 'falhou', 'falhou', 'falhou', 'desistiu-por-hoje', 'desistiu-por-hoje']);
  const ligadas = armazem.linhas.filter((l) => l.modo === 'ligado');
  assert.equal(ligadas.length, 1);
  assert.equal(ligadas[0]!.situacao, 'falhou');
  assert.match(String(ligadas[0]!.motivo), /permission denied/);
});

test('coleta que falha no seco: nada é guardado como pronta; a rodada seguinte tenta de novo e funciona', async () => {
  let vez = 0;
  const { d, armazem } = deps({ estado: 'seco' });
  d.coletar = (async () => {
    if (++vez === 1) throw new Error('Kommo 500');
    return { candidatos: CANDIDATOS, fora: {}, foraSemIdExato: null, avisos: [] } satisfies Coleta;
  }) as DepsDaCarga['coletar'];
  const r1 = await rodarCarga(unit, d);
  assert.equal(r1.motivo, 'falhou');
  assert.equal(armazem.linhas[0]!.situacao, 'falhou');
  const r2 = await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + PASSO) });
  assert.equal(r2.situacao, 'pronta');
  assert.equal(armazem.linhas.length, 1);
});

test('duas rodadas ao mesmo tempo (dois processos): só uma segue — a outra vê «em-andamento»', async () => {
  const { d, c } = deps({ estado: 'seco' });
  const [a, b] = await Promise.all([rodarCarga(unit, d), rodarCarga(unit, d)]);
  assert.deepEqual([a.motivo, b.motivo].sort(), [undefined, 'em-andamento'].sort());
  assert.equal(c.chamadas.n, 1);
});

test('linha «gravando» velha (o processo caiu no meio) é retomada; a recente não', async () => {
  const armazem = armazemFalso();
  armazem.linhas.push({ id: 'velha', unitId: unit.id, unidade: 'porto', dia: '2026-12-02', modo: 'seco', situacao: 'gravando', atualizadoEm: new Date(AGORA.getTime() - 30 * 60_000) });
  const r1 = await rodarCarga(unit, deps({ estado: 'seco', armazem }).d);
  assert.equal(r1.situacao, 'pronta');
  const armazem2 = armazemFalso();
  armazem2.linhas.push({ id: 'fresca', unitId: unit.id, unidade: 'porto', dia: '2026-12-02', modo: 'seco', situacao: 'gravando', atualizadoEm: new Date(AGORA.getTime() - 60_000) });
  const r2 = await rodarCarga(unit, deps({ estado: 'seco', armazem: armazem2 }).d);
  assert.equal(r2.motivo, 'em-andamento');
});

test('quando NÃO roda: desligado, fora das 07h–12h, unidade fora do Caixa, Kommo dividido', async () => {
  const base = deps({ estado: 'seco' });
  assert.equal((await rodarCarga(unit, { ...base.d, estado: 'desligado' })).motivo, 'desligado');
  assert.equal((await rodarCarga(unit, { ...base.d, agora: new Date('2026-12-02T09:59:00Z') })).motivo, 'fora-do-horario'); // 06:59 em Brasília
  assert.equal((await rodarCarga(unit, { ...base.d, agora: new Date('2026-12-02T15:00:00Z') })).motivo, 'fora-do-horario'); // 12:00
  assert.equal((await rodarCarga(unit, { ...base.d, unidadesDoCaixa: mapaDeUnidades([{ slug: 'araguaina', crm_slug: 'doutor-hernia-araguaina', ativo: true }]) })).motivo, 'sem-caixa');
  assert.equal((await rodarCarga(unit, { ...base.d, unidadesDoCaixa: undefined })).motivo, 'sem-caixa'); // RH não respondeu: nunca se adivinha o slug
  assert.equal((await rodarCarga(unit, { ...base.d, grupo: { contaUnitId: 'outra' } })).motivo, 'kommo-dividido');
  assert.equal(base.armazem.linhas.length, 0);
  assert.equal(base.c.chamadas.n, 0);
});

test('o teto e a janela do CONF vêm do ambiente, com limites', async () => {
  assert.deepEqual(limitesDaLista({}), { maximo: 150, confDias: 2, dias: 90 });
  assert.deepEqual(limitesDaLista({ RESGATE_LISTA_MAX: '80', RESGATE_LISTA_CONF_DIAS: '6', RESGATE_LISTA_DIAS: '30' }), { maximo: 80, confDias: 6, dias: 30 });
  assert.deepEqual(limitesDaLista({ RESGATE_LISTA_MAX: '9999', RESGATE_LISTA_CONF_DIAS: '0', RESGATE_LISTA_DIAS: 'x' }), { maximo: 150, confDias: 2, dias: 90 });
  const { d, armazem } = deps({ estado: 'seco', env: { RESGATE_LISTA_MAX: '10' } });
  d.coletar = (async () => ({ candidatos: Array.from({ length: 30 }, (_, i) => ({ k: String(100 + i), origem: 'lead-semana', nome: 'Z', telefone: null, dt: '2026-11-30' })), fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  await rodarCarga(unit, d);
  const json = armazem.linhas[0]!.json as { leads: unknown[] };
  assert.equal(json.leads.length, 10);
  assert.equal((armazem.linhas[0]!.contagens as { cortados: number }).cortados, 20);
});

test('tipos: as situações guardadas são as do contrato', () => {
  const todas: Situacao[] = ['pronta', 'gravando', 'gravado', 'ja_gravado', 'falhou', 'incerto'];
  assert.equal(new Set(todas).size, 6);
});

test('«ligado» só conta o seco do FORMATO NOVO (o seco antigo, sem auditoria, não liberou CONF/FALTOU para o RH)', () => {
  assert.equal(secoNoFormatoNovo({ total: 3, porOrigem: {}, fora: {} }), false); // 01/12: formato antigo
  assert.equal(secoNoFormatoNovo(null), false);
  assert.equal(secoNoFormatoNovo([]), false);
  assert.equal(secoNoFormatoNovo({ total: 3, auditoria: { semAgDfDataValida: 0 } }), true);
});

const ag = (idSchedule: number, idStatus: number, dia: string, hora: string) => ({ idSchedule, idStatus, categoria: 'Avaliação', ag: `${dia}T${hora}` });
const COM_CONF_E_FALTOU: Candidato[] = [
  { k: '2001', origem: 'confirmar', nome: 'Ana Teste', telefone: '63 99999-0001', dt: '2026-12-03', agenda: [ag(1, 37, '2026-12-03', '14:30')] },
  { k: '2002', origem: 'nao-compareceu', nome: 'Bia Teste', telefone: '63 99999-0002', dt: '2026-11-20', agenda: [ag(2, 40, '2026-11-20', '09:00')] },
  { k: '2004', origem: 'lead-semana', nome: 'Duda Teste', telefone: '63 99999-0004', dt: '2026-11-30' },
];

test('TRAVA DA SUZANNE: unidade «ligada» SEM a chave RESGATE_LISTA_CONF_FALTOU grava no RH só o resto — CONF e FALTOU nunca vão; o seco guarda tudo', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh });
  d.coletar = (async () => ({ candidatos: COM_CONF_E_FALTOU, fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  const r = await rodarCarga(unit, d);
  assert.equal(r.situacao, 'gravado');
  const corpo = JSON.parse(rh.escritas[0]!.observacao) as { leads: Array<{ k: string; g: string }> };
  assert.deepEqual(corpo.leads.map((l) => [l.k, l.g]), [['2004', 'B']]);
  assert.equal((armazem.linhas.find((l) => l.modo === 'ligado')!.contagens as { confFaltouRetidos: number }).confFaltouRetidos, 2);
});

test('TRAVA DA SUZANNE: com a chave da unidade ligada, CONF e FALTOU vão ao RH; chave de outra unidade não vale', async () => {
  for (const [chave, vai] of [['doutor-hernia-porto', true], [" 'doutor-hernia-araguaina , DOUTOR-HERNIA-PORTO' ", true], ['doutor-hernia-araguaina', false], ['', false], ['todas', false], ['*', false]] as const) {
    const rh = rhFalso();
    const { d } = deps({ estado: 'ligado', rh, env: { RESGATE_LISTA_CONF_FALTOU: chave } });
    d.coletar = (async () => ({ candidatos: COM_CONF_E_FALTOU, fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
    await rodarCarga(unit, d);
    const gs = (JSON.parse(rh.escritas[0]!.observacao) as { leads: Array<{ g: string }> }).leads.map((l) => l.g);
    assert.deepEqual(gs, vai ? ['CONF', 'FALTOU', 'B'] : ['B'], chave);
  }
  assert.equal(confFaltouNoRh('doutor-hernia-porto', undefined), false); // desligada por padrão
});

test('SECO: as contagens levam as agendas lidas/falhas e o bloqueio REAL (códigos de fora), não só o zero da lista', async () => {
  const { d, armazem } = deps({ estado: 'seco' });
  d.coletar = (async () => ({ candidatos: COM_CONF_E_FALTOU, fora: { 'opt-out': 2, 'nao-contatar': 1 }, foraSemIdExato: null, avisos: [], agendas: { tentados: 7, falhas: 1 } })) as DepsDaCarga['coletar'];
  await rodarCarga(unit, d);
  const c = armazem.linhas[0]!.contagens as { agendas: { tentados: number; falhas: number }; bloqueadosRetirados: number };
  assert.deepEqual([c.agendas, c.bloqueadosRetirados], [{ tentados: 7, falhas: 1 }, 3]);
});

test('RESGATE_LISTA_DIAS acima de 120 vale 120 (com aviso no log), não volta calado ao padrão; lixo volta ao padrão', () => {
  assert.equal(limitesDaLista({ RESGATE_LISTA_DIAS: '180' }).dias, 120);
  assert.equal(limitesDaLista({ RESGATE_LISTA_DIAS: '120' }).dias, 120);
  assert.equal(limitesDaLista({ RESGATE_LISTA_DIAS: '45' }).dias, 45);
  assert.equal(limitesDaLista({ RESGATE_LISTA_DIAS: 'x' }).dias, 90);
});

test('TRAVA SEM COMER VAGA: unidade «ligada» sem a chave, 4 FALTOU + 10 B com teto 10 — o RH recebe os 10 B (o FALTOU retido não gasta o teto) e o log só conta o gravado', async () => {
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh, env: { RESGATE_LISTA_MAX: '10' } });
  const faltosos: Candidato[] = Array.from({ length: 4 }, (_, i) => ({ k: String(100 + i), origem: 'nao-compareceu', nome: `F${i} Teste`, telefone: null, dt: '2026-11-20', agenda: [ag(i + 1, 40, '2026-11-20', '09:00')] }));
  const bs: Candidato[] = Array.from({ length: 10 }, (_, i) => ({ k: String(300 + i), origem: 'avaliou-nao-fechou', nome: `B${i} Teste`, telefone: null, dt: '2026-11-25' }));
  d.coletar = (async () => ({ candidatos: [...faltosos, ...bs], fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  await rodarCarga(unit, d);
  const corpo = JSON.parse(rh.escritas[0]!.observacao) as { leads: Array<{ g: string }> };
  assert.deepEqual([corpo.leads.length, corpo.leads.every((l) => l.g === 'B')], [10, true]);
  assert.equal((armazem.linhas.find((l) => l.modo === 'ligado')!.contagens as { confFaltouRetidos: number }).confFaltouRetidos, 4);
  // com a chave, o teto vale para tudo junto, como sempre
  const rh2 = rhFalso();
  const c = deps({ estado: 'ligado', rh: rh2, env: { RESGATE_LISTA_MAX: '10', RESGATE_LISTA_CONF_FALTOU: 'doutor-hernia-porto' } });
  c.d.coletar = d.coletar;
  await rodarCarga(unit, c.d);
  assert.equal((JSON.parse(rh2.escritas[0]!.observacao) as { leads: unknown[] }).leads.length, 10);
});

// ── a 3ª revisão do #553: «ligado» sem a trava, com a COLETA REAL ───────────────────────────────

const ST = { INC: 10, QUALIF: 11, ESPERA: 12, AGENDADO: 13, NAO_COMP: 14, COMP: 15, NEGOC: 16, GANHO: 142, PERDIDO: 143 };
const PIPES = [{ id: 1, name: 'COMERCIAL', is_main: true, statuses: [
  { id: ST.INC, name: 'Etapa de leads de entrada' }, { id: ST.QUALIF, name: 'EM QUALIFICAÇÃO' }, { id: ST.ESPERA, name: 'EM ESPERA' }, { id: ST.AGENDADO, name: 'AGENDADO' },
  { id: ST.NAO_COMP, name: 'NÃO COMPARECEU' }, { id: ST.COMP, name: 'COMPARECEU' }, { id: ST.NEGOC, name: 'EM NEGOCIAÇÃO' }, { id: ST.GANHO, name: 'GANHO / CONCLUÍDO' }, { id: ST.PERDIDO, name: 'PERDIDO' } ] }];
const epDia = (iso: string) => Math.floor(Date.parse(`${iso}T15:00:00Z`) / 1000);
const cartao = (id: number, status: number, dia: string): KommoLead =>
  ({ id, name: `Lead ${id}`, status_id: status, pipeline_id: 1, created_at: epDia('2026-11-01'), custom_fields_values: [{ field_id: 7, field_name: '◷ Data da Consulta', values: [{ value: String(epDia(dia)) }] }], _embedded: { tags: [], contacts: [{ id: id + 5000, is_main: true }] } }) as KommoLead;

async function comColetaReal(candidatosNaEtapa: { faltosos: number; bs: number }, env: Partial<NodeJS.ProcessEnv>) {
  const funis = await carregarFunis({ listPipelines: async () => PIPES } as unknown as Parameters<typeof carregarFunis>[0]);
  const faltosos = Array.from({ length: candidatosNaEtapa.faltosos }, (_, i) => cartao(100 + i, ST.NAO_COMP, '2026-11-20'));
  const bs = Array.from({ length: candidatosNaEtapa.bs }, (_, i) => cartao(300 + i, ST.COMP, '2026-11-25'));
  const kommo = {
    async listLeadsNaJanela() { return { leads: [], truncado: false }; },
    async listLeadsPorEtapa(_p: number, statusId: number, _l: number, page: number) { return page !== 1 ? [] : statusId === ST.NAO_COMP ? faltosos : statusId === ST.COMP ? bs : []; },
    async listLossReasons() { return []; },
    async contatosBasicos(ids: number[]) { return new Map(ids.map((i) => [i, { nome: `P${i} Teste`, telefone: null }] as const)); },
    async listLeadsPorTelefone() { return []; },
    async leadsDoContato() { return []; },
    async listLeadsPorIds() { return []; },
  } as unknown as KommoDaLista;
  const franquia: FranquiaDaLista = {
    async tratamentos() { return { ok: true, tratamentos: [] }; },
    async cliente() { return { whatsapp: null, agendamentos: [{ idSchedule: 1, idStatus: 40, dateAttendanceUtc: null, categoryName: 'Avaliação', dayLocal: '2026-11-20', timeLocal: '09:00' }] }; },
    async agenda() { return { ok: true, agendamentos: [] }; },
  };
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh, env });
  d.coletar = undefined; // a coleta REAL, não a falsa
  Object.assign(d, { kommo, funis, franquia, idClientDoCartao: async (l: KommoLead) => l.id });
  const r = await rodarCarga(unit, d);
  return { r, rh, armazem };
}

test('R9: «ligado» SEM a trava, coleta REAL: 16 FALTOU de verdade + 10 B, teto 10 — o RH recebe os 10 B e as contagens da linha são as do que foi gravado', async () => {
  const { r, rh, armazem } = await comColetaReal({ faltosos: 16, bs: 10 }, { RESGATE_LISTA_MAX: '10' });
  assert.equal(r.situacao, 'gravado');
  const corpo = JSON.parse(rh.escritas[0]!.observacao) as { leads: Array<{ g: string }> };
  assert.deepEqual([corpo.leads.length, corpo.leads.every((l) => l.g === 'B')], [10, true]);
  const c = armazem.linhas.find((l) => l.modo === 'ligado')!.contagens as { total: number; porGrupo: { FALTOU: number; B: number }; confFaltouRetidos?: number };
  assert.deepEqual([c.total, c.porGrupo.FALTOU, c.porGrupo.B], [10, 0, 10]);
});

test('LISTA VAZIA NUNCA VAI AO RH (a linha única do dia seria perdida): estado «vazia» — sem aviso, não é falha, não gasta tentativa e não repete no dia', async () => {
  const { r, rh, armazem } = await comColetaReal({ faltosos: 5, bs: 0 }, { RESGATE_LISTA_MAX: '10' });
  assert.deepEqual([r.situacao, r.motivo, rh.escritas.length], ['vazia', 'vazia', 0]);
  const l = armazem.linhas.find((x) => x.modo === 'ligado')!;
  assert.deepEqual([l.situacao, l.motivo], ['vazia', 'sem-ninguem-para-o-rh']);
  assert.equal((l.contagens as { confFaltouRetidos: number }).confFaltouRetidos, 5); // contados ANTES do teto
});

test('«vazia» com a linha INCERTA retomada: confere o RH ANTES de dar o dia por vazio (a gravação incerta pode ter entrado)', async () => {
  const rh = rhFalso({ jaTem: ['porto|carga:2026-12-02'] });
  const { d, armazem } = deps({ estado: 'ligado', rh });
  armazem.linhas.push({ id: 'incerta', unitId: unit.id, unidade: 'porto', dia: '2026-12-02', modo: 'ligado', situacao: 'incerto', atualizadoEm: AGORA });
  d.coletar = (async () => ({ candidatos: [], fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  const r = await rodarCarga(unit, d);
  assert.deepEqual([r.situacao, rh.escritas.length], ['ja_gravado', 0]);
  assert.equal(rh.conferencias, 1);
  // e sem a linha no RH, aí sim «vazia»
  const rh2 = rhFalso();
  const c = deps({ estado: 'ligado', rh: rh2 });
  c.armazem.linhas.push({ id: 'incerta', unitId: unit.id, unidade: 'porto', dia: '2026-12-02', modo: 'ligado', situacao: 'incerto', atualizadoEm: AGORA });
  c.d.coletar = d.coletar;
  assert.equal((await rodarCarga(unit, c.d)).situacao, 'vazia');
});

test('R12: «ligado» sem a trava, coleta REAL: 70 FALTOU + 10 B, teto 10 — o RH recebe os 10 B (o freio da coleta não vai embora com o FALTOU)', async () => {
  const { r, rh } = await comColetaReal({ faltosos: 70, bs: 10 }, { RESGATE_LISTA_MAX: '10' });
  assert.equal(r.situacao, 'gravado');
  assert.equal((JSON.parse(rh.escritas[0]!.observacao) as { leads: unknown[] }).leads.length, 10);
});

test('R11: campo do idClient fora do ar — o resolvedor REAL do worker chama /leads/custom_fields UMA vez por rodada (não uma por cartão) e a rodada falha como falha do Kommo', async () => {
  const funis = await carregarFunis({ listPipelines: async () => PIPES } as unknown as Parameters<typeof carregarFunis>[0]);
  const faltosos = Array.from({ length: 300 }, (_, i) => cartao(100 + i, ST.NAO_COMP, '2026-11-20'));
  let camposChamados = 0;
  const kommo = {
    async listLeadsNaJanela() { return { leads: [], truncado: false }; },
    async listLeadsPorEtapa(_p: number, statusId: number, _l: number, page: number) { return page !== 1 ? [] : statusId === ST.NAO_COMP ? faltosos : []; },
    async listLossReasons() { return []; },
    async contatosBasicos(ids: number[]) { return new Map(ids.map((i) => [i, { nome: `P${i} Teste`, telefone: null }] as const)); },
    async listLeadsPorTelefone() { return []; },
    async leadsDoContato() { return []; },
    async listLeadsPorIds() { return []; },
    async listLeadCustomFields() { camposChamados++; throw new Error('Kommo 502'); },
  } as unknown as KommoDaLista;
  const franquia: FranquiaDaLista = { async tratamentos() { return { ok: true, tratamentos: [] }; }, async cliente() { return null; }, async agenda() { return { ok: true, agendamentos: [] }; } };
  const { d, armazem } = deps({ estado: 'seco' });
  d.coletar = undefined;
  Object.assign(d, { kommo, funis, franquia }); // sem idClientDoCartao: o resolvedor REAL do worker
  const r = await rodarCarga(unit, d);
  assert.equal(camposChamados, 1);
  assert.equal(r.motivo, 'falhou');
  assert.match(String(armazem.linhas[0]!.motivo), /kommo: não consegui ler o idClient de 5 de 5 cartões/);
});

test('R13: «vazia» NÃO esconde a queda: Kommo com o funil ilegível de manhã (tolerado na 3ª) dá lista vazia COM AVISO → «falhou», nunca «vazia»; quando o Kommo volta, o B vai ao RH', async () => {
  const funisOk = await carregarFunis({ listPipelines: async () => PIPES } as unknown as Parameters<typeof carregarFunis>[0]);
  const bs = Array.from({ length: 10 }, (_, i) => cartao(300 + i, ST.COMP, '2026-11-25'));
  const kommo = {
    async listLeadsNaJanela() { return { leads: [], truncado: false }; },
    async listLeadsPorEtapa(_p: number, statusId: number, _l: number, page: number) { return page !== 1 ? [] : statusId === ST.COMP ? bs : []; },
    async listLossReasons() { return []; },
    async contatosBasicos(ids: number[]) { return new Map(ids.map((i) => [i, { nome: `P${i} Teste`, telefone: null }] as const)); },
    async listLeadsPorTelefone() { return []; }, async leadsDoContato() { return []; }, async listLeadsPorIds() { return []; },
  } as unknown as KommoDaLista;
  const rh = rhFalso();
  const { d, armazem } = deps({ estado: 'ligado', rh });
  d.coletar = undefined;
  const passos: Array<string | undefined> = [];
  const horas = ['2026-12-02T10:00:00Z', '2026-12-02T10:31:00Z', '2026-12-02T11:02:00Z', '2026-12-02T11:33:00Z'];
  for (const [n, h] of horas.entries()) {
    const r = await rodarCarga(unit, { ...d, agora: new Date(h), kommo, funis: n < 3 ? null : funisOk, franquia: null, idClientDoCartao: async () => null });
    passos.push(r.situacao ?? r.motivo);
    assert.notEqual(armazem.linhas.find((l) => l.modo === 'ligado')!.situacao, 'vazia');
  }
  assert.deepEqual(passos, ['falhou', 'falhou', 'falhou', 'gravado']); // 07:00 e 07:30 caem; 08:00 tolera `sem-funil`, lista vazia com aviso: falhou; 08:30 o Kommo voltou
  assert.equal(rh.escritas.length, 1);
  assert.equal((JSON.parse(rh.escritas[0]!.observacao) as { leads: unknown[] }).leads.length, 10);
});

test('«vazia» só com a coleta LIMPA e sempre depois de conferir o RH (a linha do dia pode já estar lá)', async () => {
  const rh = rhFalso({ jaTem: ['porto|carga:2026-12-02'] });
  const { d } = deps({ estado: 'ligado', rh });
  d.coletar = (async () => ({ candidatos: [], fora: {}, foraSemIdExato: null, avisos: [] })) as DepsDaCarga['coletar'];
  const r = await rodarCarga(unit, d);
  assert.deepEqual([r.situacao, rh.conferencias, rh.escritas.length], ['ja_gravado', 1, 0]);
  const rh2 = rhFalso();
  const c = deps({ estado: 'ligado', rh: rh2 });
  c.d.coletar = (async () => ({ candidatos: [], fora: {}, foraSemIdExato: null, avisos: ['franquia-agenda-falhou'] })) as DepsDaCarga['coletar'];
  const r2 = await rodarCarga(unit, c.d);
  assert.deepEqual([r2.situacao, rh2.conferencias, rh2.escritas.length], ['falhou', 0, 0]);
  assert.match(String(c.armazem.linhas.find((l) => l.modo === 'ligado')!.motivo), /franquia-agenda-falhou/);
});

// ── o filtro «já esteve na lista» (10/12/2026) ──────────────────────────────────────────────────

const ks = (linha: LinhaDoRh | undefined): string[] => (JSON.parse(linha!.observacao) as { leads: Array<{ k: string }> }).leads.map((l) => l.k).sort();
/** `AGORA` + n dias (07:00 de Brasília; o Brasil não tem horário de verão) */
const emDias = (n: number) => new Date(AGORA.getTime() + n * 86_400_000);
const nova = (k: string): Candidato => ({ k, origem: 'lead-semana', nome: `Novo ${k}`, telefone: null, dt: '2026-12-01' });
const coletaCom = (candidatos: Candidato[]) => (async () => ({ candidatos, fora: {}, foraSemIdExato: null, avisos: [] })) as unknown as DepsDaCarga['coletar'];

test('FILTRO (ligado): quem esteve na lista de ontem fica de fora, gente nova entra, e quem passou da janela volta', async () => {
  const rh = rhFalso();
  const armazem = armazemFalso();
  const { d } = deps({ estado: 'ligado', rh, armazem });
  assert.equal(JANELA_SEM_REPETIR_DIAS, 30);
  // 02/12: as 3 pessoas de sempre
  await rodarCarga(unit, d);
  assert.deepEqual(ks(rh.escritas[0]), ['1001', '1002', 'crm:9001']);
  // 03/12: as mesmas 3 + 2 novas → só as 2 novas
  d.coletar = coletaCom([...CANDIDATOS, nova('2001'), nova('2002')]);
  const r2 = await rodarCarga(unit, { ...d, agora: emDias(1) });
  assert.equal(r2.situacao, 'gravado');
  assert.deepEqual(ks(rh.escritas[1]), ['2001', '2002']);
  const cont = armazem.linhas.find((l) => l.dia === '2026-12-03' && l.modo === 'ligado')!.contagens as { jaListados: number; total: number; auditoria: { jaListadosNaLista: number } };
  assert.deepEqual([cont.jaListados, cont.total, cont.auditoria.jaListadosNaLista], [3, 2, 0]);
  // 01/01/2027: a lista de 02/12 está a exatamente 30 dias, ainda dentro da janela → as 3 antigas e as 2 de 03/12 seguem de fora; só a 3001 entra
  d.coletar = coletaCom([...CANDIDATOS, nova('2001'), nova('2002'), nova('3001')]);
  await rodarCarga(unit, { ...d, agora: emDias(30) });
  assert.deepEqual(ks(rh.escritas[2]), ['3001']);
  // 02/01/2027: a de 02/12 saiu da janela (31 dias) e VOLTA; as de 03/12 e a 3001 seguem de fora
  await rodarCarga(unit, { ...d, agora: emDias(31) });
  assert.deepEqual(ks(rh.escritas[3]), ['1001', '1002', 'crm:9001']);
});

test('FILTRO: o seco não esconde gente do ligado (ninguém viu o seco) e o ligado não esconde gente do seco; falha e vazia não contam como «já esteve»', async () => {
  const rh = rhFalso();
  const armazem = armazemFalso();
  const { d } = deps({ estado: 'ligado', rh, armazem });
  // um seco de ontem com as 3 pessoas (já guardado, com corpo) e uma lista que falhou, com corpo, anteontem
  const corpo = { leads: CANDIDATOS.map((c) => ({ k: c.k, g: 'B' })) };
  armazem.linhas.push({ id: 'seco-d1', unitId: unit.id, unidade: 'porto', dia: '2026-12-01', modo: 'seco', situacao: 'pronta', atualizadoEm: new Date('2026-12-01T10:00:00Z'), json: corpo });
  armazem.linhas.push({ id: 'lig-falhou', unitId: unit.id, unidade: 'porto', dia: '2026-11-30', modo: 'ligado', situacao: 'falhou', atualizadoEm: new Date('2026-11-30T10:00:00Z'), json: corpo });
  await rodarCarga(unit, d);
  assert.deepEqual(ks(rh.escritas[0]), ['1001', '1002', 'crm:9001']); // o seco de ontem e a falha não escondem ninguém
  // no seco o filtro vale com o histórico do seco: 02/12 em seco (outra unidade do mesmo teste não existe; usa a mesma com outro estado)
  const seco = deps({ estado: 'seco', armazem: armazemFalso() });
  seco.armazem.linhas.push({ id: 'seco-d1', unitId: unit.id, unidade: 'porto', dia: '2026-12-01', modo: 'seco', situacao: 'pronta', atualizadoEm: new Date('2026-12-01T10:00:00Z'), json: { leads: [{ k: '1001', g: 'A' }] } });
  await rodarCarga(unit, seco.d);
  const json = seco.armazem.linhas.find((l) => l.dia === '2026-12-02')!.json as { leads: Array<{ k: string }> };
  assert.deepEqual(json.leads.map((l) => l.k).sort(), ['1002', 'crm:9001']);
});

test('FILTRO: se todo mundo já esteve na lista e a coleta correu limpa, o dia é «vazia» (nada vai ao RH); com aviso da coleta continua «falhou»', async () => {
  const rh = rhFalso();
  const armazem = armazemFalso();
  const { d } = deps({ estado: 'ligado', rh, armazem });
  await rodarCarga(unit, d);
  assert.equal(rh.escritas.length, 1);
  const r = await rodarCarga(unit, { ...d, agora: emDias(1) }); // as mesmas 3 pessoas
  assert.deepEqual([r.situacao, r.motivo], ['vazia', 'vazia']);
  assert.equal(rh.escritas.length, 1);
  d.coletar = (async () => ({ candidatos: CANDIDATOS, fora: {}, foraSemIdExato: null, avisos: ['franquia-agenda-falhou'] })) as unknown as DepsDaCarga['coletar'];
  assert.equal((await rodarCarga(unit, { ...d, agora: emDias(2) })).situacao, 'falhou');
  assert.equal(rh.escritas.length, 1);
});

test('FILTRO: sem conseguir ler as listas anteriores a rodada FALHA (não lista todo mundo de novo) e tenta outra vez depois', async () => {
  const rh = rhFalso();
  const armazem = armazemFalso();
  const { d } = deps({ estado: 'ligado', rh, armazem });
  const leitura = armazem.jaListados;
  armazem.jaListados = async () => { throw new Error('banco fora do ar'); };
  const r = await rodarCarga(unit, d);
  assert.equal(r.motivo, 'falhou');
  assert.equal(rh.escritas.length, 0);
  assert.equal(armazem.linhas.find((l) => l.modo === 'ligado')!.situacao, 'falhou');
  armazem.jaListados = leitura;
  const r2 = await rodarCarga(unit, { ...d, agora: new Date(AGORA.getTime() + PASSO) });
  assert.equal(r2.situacao, 'gravado');
  assert.equal(rh.escritas.length, 1);
});

test('FILTRO: a janela cabe nos dias em que o corpo da lista fica guardado, e `chavesDasListas` lê só o id e o tipo (corpo torto é ignorado)', () => {
  assert.ok(JANELA_SEM_REPETIR_DIAS <= DIAS_COM_O_CORPO);
  const chaves = chavesDasListas([{ leads: [{ k: '1', g: 'A', n: 'Ana Teste', t: '5563999990001' }, { k: 'crm:2', g: 'CONF', ag: '2026-12-03T14:30' }, { k: '5' }, { n: 'sem k' }, null, { k: 3 }] }, null, 'x', {}, { leads: 'não é lista' }]);
  assert.deepEqual([...chaves].sort(), ['CONF:crm:2:2026-12-03T14:30', 'R:1', 'R:5']);
  assert.notEqual(chaveDaJanela('7', 'CONF', '2026-12-03T14:30'), chaveDaJanela('7', 'CONF', '2026-12-10T09:00')); // outra consulta, outra chave
  assert.equal(chaveDaJanela('7', 'B'), chaveDaJanela('7', 'A')); // A, B e C são a mesma classe (resgate)
  assert.notEqual(chaveDaJanela('7', 'B'), chaveDaJanela('7', 'FALTOU'));
  assert.notEqual(chaveDaJanela('7', 'CONF'), chaveDaJanela('7', 'FALTOU'));
});
