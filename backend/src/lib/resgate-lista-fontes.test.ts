/**
 * De onde sai cada grupo da lista de resgate, com um Kommo e uma franquia de mentira (nomes e telefones FICTÍCIOS).
 * O que se prova: o critério de cada grupo, quem o cartão tira da lista («não quer contato»), identidade só por id (nunca por nome) e o que fica de fora.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarFunis } from './franquia-sync-worker.js';
import { coletar, cartaoFechouTratamento, diaDaConsultaNoCartao, type FranquiaDaLista, type KommoDaLista } from './resgate-lista-fontes.js';
import { montarLista } from './resgate-lista.js';
import { SPINE_STATUS, type SpineSchedule, type SpineTreatment } from '../services/spine.service.js';
import type { KommoLead } from '../services/kommo.service.js';

// 02/12/2026, 07:00 em Brasília
const AGORA = new Date('2026-12-02T10:00:00.000Z');
const ep = (iso: string) => Math.floor(Date.parse(`${iso}T15:00:00Z`) / 1000);

const ST = { INC: 10, QUALIF: 11, ESPERA: 12, AGENDADO: 13, NAO_COMP: 14, COMP: 15, NEGOC: 16, GANHO: 142, PERDIDO: 143 };
const PIPES = [{
  id: 1, name: 'COMERCIAL', is_main: true, statuses: [
    { id: ST.INC, name: 'Etapa de leads de entrada' }, { id: ST.QUALIF, name: 'EM QUALIFICAÇÃO' }, { id: ST.ESPERA, name: 'EM ESPERA' }, { id: ST.AGENDADO, name: 'AGENDADO' },
    { id: ST.NAO_COMP, name: 'NÃO COMPARECEU' }, { id: ST.COMP, name: 'COMPARECEU' }, { id: ST.NEGOC, name: 'EM NEGOCIAÇÃO' }, { id: ST.GANHO, name: 'GANHO / CONCLUÍDO' }, { id: ST.PERDIDO, name: 'PERDIDO' },
  ],
}];
const funis = await carregarFunis({ listPipelines: async () => PIPES } as unknown as Parameters<typeof carregarFunis>[0]);

const campo = (nome: string, valor: unknown) => ({ field_id: nome.length, field_name: nome, values: [{ value: valor }] });
const lead = (id: number, status: number, o: Partial<KommoLead> = {}): KommoLead =>
  ({ id, name: `Lead ${id}`, status_id: status, pipeline_id: 1, created_at: ep('2026-11-28'), custom_fields_values: [], _embedded: { tags: [], contacts: [{ id: id + 5000, is_main: true }] }, ...o }) as KommoLead;

interface Cenario {
  semana?: KommoLead[];
  etapas?: Record<number, KommoLead[]>;
  contatos?: Record<number, { nome: string | null; telefone: string | null }>;
  motivos?: Array<{ id: number; name: string }>;
  porTelefone?: Record<string, KommoLead[]>;
  /** contato → ids dos cartões dele (null = o Kommo não respondeu); sem entrada, o contato não tem outros cartões */
  cartoesDoContato?: Record<number, number[] | null>;
  /** os outros cartões, por id */
  outros?: KommoLead[];
  tratamentos?: SpineTreatment[];
  tratamentosOk?: boolean;
  clientes?: Record<number, { whatsapp: string | null } | null>;
  agenda?: SpineSchedule[];
  semFranquia?: boolean;
}

function montar(c: Cenario) {
  const chamadas = { janela: [] as Array<{ campo: string; de: number; ate: number }>, porTelefone: [] as string[], cliente: [] as number[] };
  const kommo: KommoDaLista = {
    async listLeadsNaJanela(campoDaJanela, de, ate) {
      chamadas.janela.push({ campo: campoDaJanela, de, ate });
      return { leads: c.semana ?? [], truncado: false };
    },
    async listLeadsPorEtapa(_pipe, statusId, _limite, page) {
      return page === 1 ? (c.etapas?.[statusId] ?? []) : [];
    },
    async listLossReasons() {
      return c.motivos ?? [{ id: 900, name: 'Sem interesse' }, { id: 901, name: 'Sem condições financeiras' }];
    },
    async contatosBasicos(ids) {
      return new Map(ids.filter((i) => c.contatos?.[i]).map((i) => [i, c.contatos![i]!] as const));
    },
    async listLeadsPorTelefone(tel) {
      chamadas.porTelefone.push(tel);
      return c.porTelefone?.[tel] ?? [];
    },
    async leadsDoContato(contato) {
      return c.cartoesDoContato && contato in c.cartoesDoContato ? c.cartoesDoContato[contato]! : [];
    },
    async listLeadsPorIds(ids) {
      return (c.outros ?? []).filter((l) => ids.includes(l.id));
    },
  };
  const franquia: FranquiaDaLista | null = c.semFranquia ? null : {
    async tratamentos() {
      return { ok: c.tratamentosOk !== false, tratamentos: c.tratamentos ?? [] };
    },
    async cliente(id) {
      chamadas.cliente.push(id);
      return c.clientes?.[id] ?? null;
    },
    async agenda() {
      return { ok: true, agendamentos: c.agenda ?? [] };
    },
  };
  return { kommo, franquia, chamadas };
}

const rodar = (c: Cenario, o: { maximo?: number } = {}) => {
  const m = montar(c);
  return coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: o.maximo ?? 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 }).then((coleta) => ({ coleta, ...m }));
};
const porK = (coleta: Awaited<ReturnType<typeof rodar>>['coleta']) => Object.fromEntries(coleta.candidatos.map((x) => [x.k, x]));

const trat = (idClient: number, nome: string, status: string, criado: string): SpineTreatment =>
  ({ idTreatment: idClient * 10, idClient, clientName: nome, category: null, local: null, degree: null, staffName: null, statusName: status, price: 1500, created: `${criado}T14:00:00Z` });

test('lead da semana: perdido e aberto sem consulta entram; a janela é de 7 dias até 24 h atrás (a Sofia ainda conversa com quem chegou hoje)', async () => {
  const { coleta, chamadas } = await rodar({
    semana: [lead(101, ST.PERDIDO), lead(102, ST.QUALIF), lead(103, ST.ESPERA), lead(104, ST.INC), lead(105, ST.AGENDADO), lead(106, ST.QUALIF, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-12-10')))] })],
    contatos: { 5101: { nome: 'Ana Teste', telefone: '63 99999-0101' }, 5102: { nome: 'Bia Teste', telefone: null } },
  });
  const k = porK(coleta);
  assert.equal(k['101']!.origem, 'lead-perdido');
  assert.equal(k['102']!.origem, 'lead-semana');
  assert.equal(k['103']!.origem, 'lead-semana');
  assert.equal(k['104']!.origem, 'lead-semana');
  assert.equal(k['105'], undefined); // AGENDADO: tem consulta marcada
  assert.equal(k['106'], undefined); // consulta no cartão
  assert.equal(k['101']!.nome, 'Ana Teste');
  assert.equal(k['101']!.telefone, '63 99999-0101');
  assert.equal(k['102']!.telefone, null); // contato sem telefone: a lista guarda sem t, não inventa
  assert.equal(k['101']!.dt, '2026-11-28');
  const j = chamadas.janela[0]!;
  assert.equal(j.campo, 'created_at');
  assert.equal(j.de, Math.floor(AGORA.getTime() / 1000) - 7 * 86_400);
  assert.equal(j.ate, Math.floor(AGORA.getTime() / 1000) - 86_400);
});

test('NÃO QUER CONTATO: etiqueta, opt-out, motivo de perda encerrado (campo e nativo) e retomar em ficam FORA — com a contagem do porquê', async () => {
  const { coleta } = await rodar({
    semana: [
      lead(201, ST.QUALIF, { _embedded: { tags: [{ id: 1, name: 'NO_FOLLOW_UP' }], contacts: [{ id: 6201, is_main: true }] } }),
      lead(202, ST.QUALIF, { custom_fields_values: [campo('✓ Opt-out WhatsApp', 'Sim')] }),
      lead(203, ST.PERDIDO, { custom_fields_values: [campo('⊘ Motivo do não agendamento', 'Sem interesse')] }),
      lead(204, ST.PERDIDO, { loss_reason_id: 900 }), // «Sem interesse» pelo diálogo nativo do Kommo
      lead(205, ST.ESPERA, { custom_fields_values: [campo('◷ Retomar em', String(ep('2026-12-20')))] }),
      lead(206, ST.PERDIDO, { loss_reason_id: 901 }), // «Sem condições financeiras» é trabalhável
      lead(207, ST.QUALIF),
    ],
  });
  assert.deepEqual(Object.keys(porK(coleta)).sort(), ['206', '207']);
  assert.equal(coleta.fora['nao-contatar'], 1);
  assert.equal(coleta.fora['opt-out'], 1);
  assert.equal(coleta.fora['motivo-morto'], 2);
  assert.equal(coleta.fora['retomar-em'], 1);
});

test('a lista de motivos do Kommo ilegível: a coleta FALHA (o grupo «perdido» sumiria); tolerando, cartão com motivo nativo fica fora e o aviso vai nas contagens', async () => {
  const m = montar({ semana: [lead(251, ST.PERDIDO, { loss_reason_id: 901 }), lead(252, ST.QUALIF)] });
  m.kommo.listLossReasons = async () => { throw new Error('Kommo fora'); };
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: null, pausaMs: 0 };
  await assert.rejects(() => coletar(base), /não li os motivos de perda/);
  const coleta = await coletar({ ...base, tolerarIncompleta: true });
  assert.deepEqual(Object.keys(porK(coleta)), ['252']);
  assert.equal(coleta.fora['motivo-nativo-desconhecido'], 1);
  assert.ok(coleta.avisos.includes('motivos-de-perda-ilegiveis'));
});

test('OUTROS CARTÕES DA MESMA PESSOA: quem já tem outro cartão aberto (agendado, em conversa) ou ganho fica fora; outro PERDIDO simples não impede', async () => {
  const { coleta } = await rodar({
    semana: [lead(1101, ST.PERDIDO), lead(1102, ST.PERDIDO), lead(1103, ST.PERDIDO), lead(1104, ST.PERDIDO)],
    cartoesDoContato: { 6101: [1101, 7001], 6102: [1102, 7002], 6103: [1103, 7003], 6104: [1104] },
    outros: [lead(7001, ST.AGENDADO), lead(7002, ST.PERDIDO), lead(7003, ST.GANHO)],
  });
  assert.deepEqual(Object.keys(porK(coleta)).sort(), ['1102', '1104']);
  assert.equal(coleta.fora['outro-cartao-aberto-ou-ganho'], 2);
});

test('outro cartão da pessoa com «não quer contato» (opt-out, motivo encerrado) tira a pessoa também', async () => {
  const { coleta } = await rodar({
    semana: [lead(1201, ST.PERDIDO), lead(1202, ST.PERDIDO)],
    cartoesDoContato: { 6201: [1201, 7101], 6202: [1202, 7102] },
    outros: [lead(7101, ST.PERDIDO, { custom_fields_values: [campo('✓ Opt-out WhatsApp', 'Sim')] }), lead(7102, ST.PERDIDO, { custom_fields_values: [campo('⊘ Motivo do não agendamento', 'Sem interesse')] })],
  });
  assert.deepEqual(coleta.candidatos, []);
  assert.equal(coleta.fora['outro-cartao-nao-quer'], 2);
});

test('outros cartões: um cartão do mesmo contato que é CANDIDATO nesta coleta não conta como «outro»; e não conseguir perguntar tira só aquela pessoa (ou falha a rodada se for metade)', async () => {
  const mesmo = { _embedded: { tags: [], contacts: [{ id: 6301, is_main: true }] } };
  const ok = await rodar({ semana: [lead(1301, ST.QUALIF, mesmo), lead(1302, ST.PERDIDO, mesmo)], cartoesDoContato: { 6301: [1301, 1302] } });
  assert.deepEqual(Object.keys(porK(ok.coleta)), ['1302']); // a mesma pessoa uma vez; o outro cartão dela era candidato, não impede

  const um = await rodar({ semana: [lead(1311, ST.QUALIF), lead(1312, ST.QUALIF), lead(1313, ST.QUALIF)], cartoesDoContato: { 6311: null } });
  assert.deepEqual(Object.keys(porK(um.coleta)).sort(), ['1312', '1313']);
  assert.equal(um.coleta.fora['nao-consegui-ver-outros-cartoes'], 1);

  await assert.rejects(() => rodar({ semana: [lead(1321, ST.QUALIF), lead(1322, ST.QUALIF)], cartoesDoContato: { 6321: null } }), /outros cartões de 1 de 2/);
});

test('faltou: cartão em NÃO COMPARECEU com a consulta dentro da janela; sem data ou fora da janela não entra', async () => {
  const { coleta } = await rodar({
    etapas: {
      [ST.NAO_COMP]: [
        lead(301, ST.NAO_COMP, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-11-20')))] }),
        lead(302, ST.NAO_COMP, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-06-01')))] }), // 6 meses
        lead(303, ST.NAO_COMP),
        lead(304, ST.NAO_COMP, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-12-02')))] }), // hoje: a consulta de hoje não é «faltou» ainda
      ],
    },
  });
  assert.deepEqual(Object.keys(porK(coleta)), ['301']);
  assert.equal(porK(coleta)['301']!.origem, 'nao-compareceu');
  assert.equal(porK(coleta)['301']!.dt, '2026-11-20');
  assert.equal(coleta.fora['consulta-fora-da-janela'], 2);
  assert.equal(coleta.fora['sem-data-da-consulta'], 1);
});

test('avaliou e não fechou: COMPARECEU e EM NEGOCIAÇÃO sem «Fechou tratamento» nem «Tratamento fechado»; quem fechou fica fora; consulta futura no cartão fica fora', async () => {
  const dia = campo('◷ Data da Consulta', String(ep('2026-11-25')));
  const { coleta } = await rodar({
    etapas: {
      [ST.COMP]: [
        lead(401, ST.COMP, { custom_fields_values: [dia] }),
        lead(402, ST.COMP, { custom_fields_values: [dia, campo('✓ Fechou tratamento', true)] }),
        lead(403, ST.COMP, { custom_fields_values: [dia, campo('⚕ Tratamento fechado', 'Coluna 3 meses')] }),
      ],
      [ST.NEGOC]: [
        lead(404, ST.NEGOC, { custom_fields_values: [dia] }),
        lead(405, ST.NEGOC, { custom_fields_values: [dia, campo('✓ Fechou tratamento', 'Sim')] }),
      ],
    },
  });
  assert.deepEqual(Object.keys(porK(coleta)).sort(), ['401', '404']);
  assert.equal(porK(coleta)['401']!.origem, 'avaliou-nao-fechou');
  assert.equal(coleta.fora['ja-fechou'], 3);
});

test('cartaoFechouTratamento e diaDaConsultaNoCartao', () => {
  assert.equal(cartaoFechouTratamento(lead(1, 1)), false);
  assert.equal(cartaoFechouTratamento(lead(1, 1, { custom_fields_values: [campo('✓ Fechou tratamento', 'Não')] })), false);
  assert.equal(cartaoFechouTratamento(lead(1, 1, { custom_fields_values: [campo('⚕ Tratamento fechado', '   ')] })), false);
  assert.equal(diaDaConsultaNoCartao(lead(1, 1), 'America/Sao_Paulo'), null);
  assert.equal(diaDaConsultaNoCartao(lead(1, 1, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-11-20')))] }), 'America/Sao_Paulo'), '2026-11-20');
});

test('a mesma pessoa em dois cartões (mesmo contato) entra uma vez, na origem de maior prioridade', async () => {
  const mesmoContato = { _embedded: { tags: [], contacts: [{ id: 7777, is_main: true }] } };
  const { coleta } = await rodar({
    semana: [lead(501, ST.QUALIF, mesmoContato), lead(502, ST.PERDIDO, mesmoContato)],
    contatos: { 7777: { nome: 'Cida Teste', telefone: '63 99999-0501' } },
  });
  assert.deepEqual(coleta.candidatos.map((c) => [c.k, c.origem]), [['502', 'lead-perdido']]);
  assert.equal(coleta.fora['mesma-pessoa'], 1);
});

test('fechou e não iniciou (franquia): identidade pelo idClient (crm:<id>), telefone do CADASTRO desse id, e só com status «não iniciado» entre 3 e 90 dias', async () => {
  const { coleta, chamadas } = await rodar({
    tratamentos: [
      trat(9001, 'Dora Teste', 'Não iniciado', '2026-11-20'),
      trat(9002, 'Eva Teste', 'Em andamento', '2026-11-20'),
      trat(9003, 'Fabi Teste', 'Não iniciado', '2026-12-01'), // criado há 1 dia: a clínica ainda vai marcar
      trat(9004, 'Gil Teste', 'Não iniciado', '2026-04-01'), // fora da janela
      trat(9005, 'Hugo Teste', 'Não iniciado', '2026-11-22'),
    ],
    clientes: { 9001: { whatsapp: '+5563999990901' }, 9005: { whatsapp: '1234567' } }, // 9005: telefone inválido
  });
  assert.deepEqual(coleta.candidatos.filter((c) => c.origem === 'fechou-nao-iniciou').map((c) => [c.k, c.telefone, c.nome]), [['crm:9001', '5563999990901', 'Dora Teste']]);
  assert.equal(coleta.fora['sem-whatsapp-valido-na-franquia'], 1); // sem telefone não dá para conferir o cartão: fora
  // o cadastro foi pedido pelo ID (número), nunca por nome; e o Kommo só pelo telefone do cadastro
  assert.deepEqual(chamadas.cliente.sort(), [9001, 9005]);
  assert.deepEqual(chamadas.porTelefone, ['5563999990901']);
});

test('fechou e não iniciou: se o telefone do cadastro acha um cartão que não quer contato, a pessoa fica FORA', async () => {
  const optOut = lead(8801, ST.PERDIDO, { custom_fields_values: [campo('✓ Opt-out WhatsApp', 'Sim')] });
  const { coleta } = await rodar({
    tratamentos: [trat(9101, 'Iara Teste', 'Não iniciado', '2026-11-20'), trat(9102, 'Joca Teste', 'Não iniciado', '2026-11-21')],
    clientes: { 9101: { whatsapp: '+5563999990911' }, 9102: { whatsapp: '+5563999990912' } },
    porTelefone: { '5563999990911': [optOut], '5563999990912': [lead(8802, ST.GANHO)] },
  });
  assert.deepEqual(coleta.candidatos.map((c) => c.k), ['crm:9102']);
  assert.equal(coleta.fora['cartao-nao-quer'], 1);
});

test('fechou e não iniciou: um cadastro que falha (menos da metade) deixa SÓ aquela pessoa de fora (na dúvida não entra) e não derruba a coleta', async () => {
  const m = montar({
    tratamentos: [trat(9201, 'Kiko Teste', 'Não iniciado', '2026-11-20'), trat(9202, 'Lara Teste', 'Não iniciado', '2026-11-21'), trat(9203, 'Meri Teste', 'Não iniciado', '2026-11-22')],
    clientes: { 9202: { whatsapp: '63 99999-0922' }, 9203: { whatsapp: '63 99999-0923' } },
  });
  const ok = m.franquia!.cliente;
  m.franquia!.cliente = async (id) => { if (id === 9201) throw new Error('franquia fora'); return ok(id); };
  const coleta = await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 });
  assert.deepEqual(coleta.candidatos.map((c) => c.k).sort(), ['crm:9202', 'crm:9203']);
  assert.equal(coleta.fora['nao-consegui-conferir'], 1);
});

test('franquia fora do ar (ou tratamentos incompletos): a coleta FALHA, para a rodada tentar de novo — só tolerando ela segue sem o grupo, com o aviso', async () => {
  const c = { semana: [lead(601, ST.QUALIF)], tratamentos: [trat(9301, 'Lia Teste', 'Não iniciado', '2026-11-20')], tratamentosOk: false };
  await assert.rejects(() => rodar(c), /tratamentos-indisponiveis/);
  const m = montar(c);
  const coleta = await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0, tolerarIncompleta: true });
  assert.deepEqual(coleta.candidatos.map((x) => x.k), ['601']);
  assert.ok(coleta.avisos.includes('tratamentos-indisponiveis'));
});

test('fechou e não iniciou: consulta futura (ou ◷ Retomar em) no cartão que o telefone achou tira a pessoa — as mesmas regras dos outros grupos', async () => {
  const comConsultaFutura = lead(8901, ST.AGENDADO, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-12-10'))), campo('✓ Situação da consulta', 'Agendado')] });
  const emEspera = lead(8902, ST.ESPERA, { custom_fields_values: [campo('◷ Retomar em', String(ep('2026-12-20')))] });
  const { coleta } = await rodar({
    tratamentos: [trat(9501, 'Mara Teste', 'Não iniciado', '2026-11-20'), trat(9502, 'Nuno Teste', 'Não iniciado', '2026-11-21')],
    clientes: { 9501: { whatsapp: '+5563999990951' }, 9502: { whatsapp: '+5563999990952' } },
    porTelefone: { '5563999990951': [comConsultaFutura], '5563999990952': [emEspera] },
  });
  assert.deepEqual(coleta.candidatos, []);
  assert.equal(coleta.fora['cartao-nao-quer'], 2);
});

test('SEM CASAR POR NOME: avaliação e exame desmarcados/faltosos que só existem na AGENDA não entram — são só contados', async () => {
  const ag = (id: number, nome: string, categoria: string, idStatus: number): SpineSchedule => ({
    idSchedule: id, idTreatment: null, idStatus, statusName: null, clientName: nome, categoryName: categoria, physicalTherapist: null,
    dateAttendanceUtc: '2026-11-25T14:00:00Z', dateAttendanceLocal: null, dayLocal: '2026-11-25', timeLocal: '11:00', isBusy: true, requiresManualValidation: false,
  });
  const { coleta } = await rodar({
    agenda: [
      ag(1, 'Maria Teste', 'AVALIAÇÃO', SPINE_STATUS.DESMARCADO), ag(2, 'Nara Teste', 'AVALIAÇÃO', SPINE_STATUS.NAO_COMPARECEU), ag(3, 'Olga Teste', 'EXAME', SPINE_STATUS.DESMARCADO),
      ag(4, 'Paula Teste', 'AVALIAÇÃO', SPINE_STATUS.ATENDIDO), ag(5, 'Rita Teste', 'SESSÃO', SPINE_STATUS.NAO_COMPARECEU),
    ],
  });
  assert.deepEqual(coleta.candidatos, []);
  assert.deepEqual(coleta.foraSemIdExato, { avaliacao: 2, exame: 1 });
});

test('unidade sem franquia: só o Kommo, e não quebra', async () => {
  const { coleta } = await rodar({ semana: [lead(701, ST.QUALIF)], semFranquia: true });
  assert.deepEqual(coleta.candidatos.map((c) => c.k), ['701']);
  assert.equal(coleta.foraSemIdExato, null);
});

test('conta sem funil COMERCIAL: a coleta FALHA (o Kommo inteiro sumiria da lista); tolerando, nada do Kommo entra e o aviso diz por quê', async () => {
  const m = montar({ semana: [lead(801, ST.QUALIF)] });
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis: null, kommo: m.kommo, franquia: null, pausaMs: 0 };
  await assert.rejects(() => coletar(base), /sem o funil COMERCIAL/);
  const coleta = await coletar({ ...base, tolerarIncompleta: true });
  assert.deepEqual(coleta.candidatos, []);
  assert.ok(coleta.avisos.includes('sem-funil'));
});

test('franquia respondeu a lista mas não os cadastros (metade ou mais sem conferir): FALHA a rodada; tolerando, segue com o aviso', async () => {
  const c: Cenario = { tratamentos: [trat(9601, 'Ada Teste', 'Não iniciado', '2026-11-20'), trat(9602, 'Bela Teste', 'Não iniciado', '2026-11-21')], clientes: {} };
  const m = montar(c);
  m.franquia!.cliente = async () => { throw new Error('franquia 503'); };
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 };
  await assert.rejects(() => coletar(base), /franquia: não consegui conferir 2 de 2/);
  const coleta = await coletar({ ...base, tolerarIncompleta: true });
  assert.deepEqual(coleta.candidatos, []);
  assert.ok(coleta.avisos.includes('franquia-conferencia-falhou'));
});

test('tratamento com data de criação ilegível não derruba a unidade; a mesma pessoa com dois «não iniciado» gasta uma vaga só', async () => {
  const { coleta, chamadas } = await rodar({
    tratamentos: [
      trat(9701, 'Cris Teste', 'Não iniciado', '2026-11-20'),
      { ...trat(9701, 'Cris Teste', 'Não iniciado', '2026-11-10'), idTreatment: 97010 },
      { ...trat(9702, 'Davi Teste', 'Não iniciado', '2026-11-21'), created: '0000-00-00' },
    ],
    clientes: { 9701: { whatsapp: '(63) 99999-0971' } },
  });
  assert.deepEqual(coleta.candidatos.map((x) => x.k), ['crm:9701']);
  assert.deepEqual(chamadas.cliente, [9701]);
});

test('o Kommo falhando derruba a coleta (lista pela metade parece lista completa)', async () => {
  const m = montar({});
  m.kommo.listLeadsNaJanela = async () => { throw new Error('Kommo 500'); };
  await assert.rejects(() => coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: null, pausaMs: 0 }), /Kommo 500/);
});

test('tudo o que a coleta entrega passa na montagem: toda chave é id de origem (nenhuma por nome) e a mesma pessoa não duplica por telefone', async () => {
  const { coleta } = await rodar({
    semana: [lead(901, ST.QUALIF), lead(902, ST.PERDIDO)],
    contatos: { 5901: { nome: 'Quita Teste', telefone: '63 99999-0001' }, 5902: { nome: 'Rui Teste', telefone: '63 99999-0002' } },
    tratamentos: [trat(9401, 'Quita Teste', 'Não iniciado', '2026-11-20')], // o MESMO telefone do cartão 901, mas outro id de origem
    clientes: { 9401: { whatsapp: '+5563999990001' } },
  });
  const { corpo, contagens } = montarLista({ nomeDaUnidade: 'X', hoje: '2026-12-02', candidatos: coleta.candidatos });
  assert.ok(corpo.leads.every((l) => /^(\d+|crm:\d+)$/.test(l.k)));
  assert.equal(corpo.leads.length, 2); // a Quita aparece uma vez (fechou-nao-iniciou tem prioridade sobre o lead da semana)
  assert.equal(contagens.repetidos, 1);
  assert.deepEqual(corpo.leads.map((l) => l.k).sort(), ['902', 'crm:9401']);
});
