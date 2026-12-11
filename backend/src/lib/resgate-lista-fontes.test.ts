/**
 * De onde sai cada grupo da lista de resgate, com um Kommo e uma franquia de mentira (nomes e telefones FICTÍCIOS).
 * O que se prova: o critério de cada grupo, quem o cartão tira da lista («não quer contato»), identidade só por id (nunca por nome) e o que fica de fora.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarFunis } from './franquia-sync-worker.js';
import { coletar, cartaoFechouTratamento, diaDaConsultaNoCartao, RITMO_KOMMO_MS, _zerarRitmo, type ClienteDaFranquia, type FranquiaDaLista, type KommoDaLista } from './resgate-lista-fontes.js';
import { chaveDaJanela, montarLista, variantesDoTelefone } from './resgate-lista.js';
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
  clientes?: Record<number, ClienteDaFranquia | null>;
  agenda?: SpineSchedule[];
  semFranquia?: boolean;
  /** cartão → o `idClient` da franquia que ele já sabe (sem entrada = não sabe) */
  idClients?: Record<number, number | null | 'discordam'>;
  /** a franquia que NUNCA responde ao cadastro destes idClients (trava) */
  clienteLento?: number[];
  /** a franquia que erra ao ler o cadastro de um idClient */
  clienteFalha?: number[];
  /** o resolvedor do idClient do cartão que erra (Kommo/banco fora) */
  idClientFalha?: boolean;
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
      if (c.clienteFalha?.includes(id)) throw new Error('franquia fora');
      if (c.clienteLento?.includes(id)) return new Promise<never>(() => undefined);
      return c.clientes?.[id] ?? null;
    },
    async agenda() {
      return { ok: true, agendamentos: c.agenda ?? [] };
    },
  };
  return { kommo, franquia, chamadas };
}

const rodar = (c: Cenario, o: { maximo?: number; confDias?: number; toleraFranquia?: boolean; toleraKommo?: boolean; timeoutFranquiaMs?: number; orcamentoFranquiaMs?: number; ritmoMs?: number; jaListados?: ReadonlySet<string> } = {}) => {
  const m = montar(c);
  const idClientChamadas = { n: 0 };
  return coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: o.maximo ?? 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0, confDias: o.confDias, toleraFranquia: o.toleraFranquia, toleraKommo: o.toleraKommo, timeoutFranquiaMs: o.timeoutFranquiaMs, ritmoMs: o.ritmoMs, orcamentoFranquiaMs: o.orcamentoFranquiaMs, jaListados: o.jaListados, idClientDoCartao: async (l) => { idClientChamadas.n++; if (c.idClientFalha) throw new Error('banco fora'); return c.idClients?.[l.id] ?? null; } }).then((coleta) => ({ coleta, idClientChamadas, ...m }));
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
  const coleta = await coletar({ ...base, toleraKommo: true });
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

/** o cadastro da franquia de quem faltou em 20/11 às 09:00 (hora local da unidade) */
const clienteQueFaltou = (whatsapp: string | null = '63 99999-0301'): ClienteDaFranquia => ({
  whatsapp,
  agendamentos: [{ idStatus: SPINE_STATUS.NAO_COMPARECEU, dateAttendanceUtc: '2026-11-20T12:00:00Z', idSchedule: 1, categoryName: 'Avaliação', dayLocal: '2026-11-20', timeLocal: '09:00' }],
});

test('faltou: cartão em NÃO COMPARECEU com a consulta dentro da janela; sem data ou fora da janela não entra', async () => {
  const { coleta } = await rodar({
    contatos: { 5301: { nome: 'Fulana Teste', telefone: '63 99999-0301' } },
    idClients: { 301: 7301 },
    clientes: { 7301: clienteQueFaltou() },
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
  assert.deepEqual(porK(coleta)['301']!.agenda, [{ idSchedule: 1, idStatus: SPINE_STATUS.NAO_COMPARECEU, categoria: 'Avaliação', ag: '2026-11-20T09:00' }]); // a hora vem da FRANQUIA
  assert.equal(coleta.fora['consulta-fora-da-janela'], 2);
  assert.equal(coleta.fora['sem-data-da-consulta'], 1);
});

const cartaoQueFaltou = (id: number) => lead(id, ST.NAO_COMP, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-11-20')))] });

test('FALTOU só com a agenda da franquia pelo idClient EXATO: cartão sem idClient, franquia desligada ou cadastro de OUTRO telefone ficam de fora (com o porquê)', async () => {
  const cenario = {
    contatos: { 5311: { nome: 'A Teste', telefone: '63 99999-0311' }, 5312: { nome: 'B Teste', telefone: '63 99999-0312' }, 5313: { nome: 'C Teste', telefone: '63 99999-0313' } },
    etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(311), cartaoQueFaltou(312), cartaoQueFaltou(313)] },
    idClients: { 311: 7311, 313: 7313 } as Record<number, number | null>, // o 312 não tem idClient: NÃO se busca por nome
    clientes: { 7311: clienteQueFaltou('63 99999-0311'), 7313: clienteQueFaltou('63 98888-7777') }, // o do 313 tem OUTRO telefone: ⚙ idClient gravado errado
  };
  const { coleta, chamadas } = await rodar(cenario);
  assert.deepEqual(Object.keys(porK(coleta)), ['311']);
  assert.equal(coleta.fora['cartao-sem-idclient'], 1);
  assert.equal(coleta.fora['idclient-de-outro-telefone'], 1);
  assert.deepEqual(chamadas.cliente.sort(), [7311, 7313]); // nenhuma busca por nome
  const sem = await rodar({ ...cenario, semFranquia: true });
  assert.equal(Object.keys(porK(sem.coleta)).length, 0);
  assert.equal(sem.coleta.fora['sem-franquia-para-agenda'], 3);
});

test('FALTOU: a franquia que cai ao ler as agendas derruba a rodada (franquia:), e só passa com a tolerância ligada', async () => {
  const cenario = {
    contatos: { 5321: { nome: 'A Teste', telefone: '63 99999-0321' }, 5322: { nome: 'B Teste', telefone: '63 99999-0322' } },
    etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(321), cartaoQueFaltou(322)] },
    idClients: { 321: 7321, 322: 7322 }, clienteFalha: [7321, 7322],
  };
  await assert.rejects(rodar(cenario), /^Error: franquia: não consegui ler a agenda de 2 de 2/);
  const { coleta } = await rodar(cenario, { toleraFranquia: true });
  assert.ok(coleta.avisos.includes('franquia-agenda-falhou'));
  assert.equal(coleta.candidatos.length, 0);
});

const agendado = (id: number, dia: string, o: Partial<KommoLead> = {}) => lead(id, ST.AGENDADO, { custom_fields_values: [campo('◷ Data da Consulta', String(ep(dia)))], ...o });
const clienteAgendado = (whatsapp: string, dia: string, hora: string): ClienteDaFranquia => ({
  whatsapp, agendamentos: [{ idStatus: SPINE_STATUS.AGENDADO, dateAttendanceUtc: `${dia}T15:00:00Z`, idSchedule: 5, categoryName: 'Avaliação', dayLocal: dia, timeLocal: hora }],
});

test('CONF: cartão AGENDADO com consulta de hoje até hoje + janela entra (a consulta futura é o motivo, não a exclusão); fora da janela e quem não quer contato não', async () => {
  const { coleta } = await rodar({
    contatos: { 5401: { nome: 'A Teste', telefone: '63 99999-0401' }, 5402: { nome: 'B Teste', telefone: '63 99999-0402' } },
    idClients: { 401: 7401, 402: 7402 },
    clientes: { 7401: clienteAgendado('63 99999-0401', '2026-12-03', '14:30'), 7402: clienteAgendado('63 99999-0402', '2026-12-03', '09:00') },
    etapas: {
      [ST.AGENDADO]: [
        agendado(401, '2026-12-03'), // amanhã: entra
        agendado(402, '2026-12-03', { _embedded: { tags: [{ id: 1, name: 'NO_FOLLOW_UP' }], contacts: [{ id: 5402, is_main: true }] } }), // pediu para não ser chamado
        agendado(403, '2026-12-20'), // longe
        agendado(404, '2026-12-01'), // ontem
        lead(405, ST.AGENDADO), // sem data
      ],
    },
  });
  assert.deepEqual(Object.keys(porK(coleta)), ['401']);
  assert.equal(porK(coleta)['401']!.origem, 'confirmar');
  assert.equal(porK(coleta)['401']!.agenda![0]!.ag, '2026-12-03T14:30');
  assert.equal(coleta.fora['nao-contatar'], 1);
  assert.equal(coleta.fora['consulta-fora-da-janela'], 2);
  assert.equal(coleta.fora['sem-data-da-consulta'], 1);
  // com a janela maior, a de 20/12 entra na pré-seleção (a franquia ainda decide)
  const larga = await rodar({ contatos: { 5403: { nome: 'C Teste', telefone: '63 99999-0403' } }, idClients: { 403: 7403 }, clientes: { 7403: clienteAgendado('63 99999-0403', '2026-12-20', '10:00') }, etapas: { [ST.AGENDADO]: [agendado(403, '2026-12-20')] } }, { confDias: 30 });
  assert.deepEqual(Object.keys(porK(larga.coleta)), ['403']);
});

test('ponta a ponta: o que a coleta entrega vira CONF e FALTOU na lista, com ag e df da franquia', async () => {
  const { coleta } = await rodar({
    contatos: { 5501: { nome: 'A Teste', telefone: '63 99999-0501' }, 5502: { nome: 'B Teste', telefone: '63 99999-0502' } },
    idClients: { 501: 7501, 502: 7502 },
    clientes: { 7501: clienteAgendado('63 99999-0501', '2026-12-03', '14:30'), 7502: clienteQueFaltou('63 99999-0502') },
    etapas: { [ST.AGENDADO]: [agendado(501, '2026-12-03')], [ST.NAO_COMP]: [cartaoQueFaltou(502)] },
  });
  const { corpo } = montarLista({ hoje: '2026-12-02', agora: AGORA, candidatos: coleta.candidatos });
  assert.deepEqual(corpo.leads.map((l) => [l.k, l.g, l.ag, l.df]), [['501', 'CONF', '2026-12-03T14:30', undefined], ['502', 'FALTOU', '2026-11-20T09:00', '2026-11-20']]);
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
  assert.deepEqual(chamadas.porTelefone.sort(), ['556399990901', '5563999990901']); // as duas formas (com e sem o 9)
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
  const coleta = await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0, toleraFranquia: true });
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
  const coleta = await coletar({ ...base, toleraKommo: true });
  assert.deepEqual(coleta.candidatos, []);
  assert.ok(coleta.avisos.includes('sem-funil'));
});

test('franquia respondeu a lista mas não os cadastros (metade ou mais sem conferir): FALHA a rodada; tolerando, segue com o aviso', async () => {
  const c: Cenario = { tratamentos: [trat(9601, 'Ada Teste', 'Não iniciado', '2026-11-20'), trat(9602, 'Bela Teste', 'Não iniciado', '2026-11-21')], clientes: {} };
  const m = montar(c);
  m.franquia!.cliente = async () => { throw new Error('franquia 503'); };
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 };
  await assert.rejects(() => coletar(base), /franquia: não consegui conferir 2 de 2/);
  const coleta = await coletar({ ...base, toleraFranquia: true });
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
  const { corpo, contagens } = montarLista({ hoje: '2026-12-02', agora: new Date('2026-12-02T10:00:00Z'), candidatos: coleta.candidatos });
  assert.ok(corpo.leads.every((l) => /^(\d+|crm:\d+)$/.test(l.k)));
  assert.equal(corpo.leads.length, 2); // a Quita aparece uma vez (fechou-nao-iniciou tem prioridade sobre o lead da semana)
  assert.equal(contagens.repetidos, 1);
  assert.deepEqual(corpo.leads.map((l) => l.k).sort(), ['902', 'crm:9401']);
});

test('TELEFONE COM E SEM O 9: o Kommo guarda o celular sem o 9 (87%) e a franquia com ele — a busca vai pelas DUAS formas, e o opt-out do cartão sem 9 tira a pessoa', async () => {
  assert.deepEqual(variantesDoTelefone('5563999990001'), ['5563999990001', '556399990001']);
  assert.deepEqual(variantesDoTelefone('556399990001'), ['556399990001', '5563999990001']);
  assert.deepEqual(variantesDoTelefone('556333334444'), ['556333334444']); // fixo: uma forma só
  const optOutSem9 = lead(8801, ST.PERDIDO, { custom_fields_values: [campo('✓ Opt-out WhatsApp', 'Sim')] });
  const { coleta, chamadas } = await rodar({
    tratamentos: [trat(9801, 'Nina Teste', 'Não iniciado', '2026-11-20'), trat(9802, 'Otto Teste', 'Não iniciado', '2026-11-21')],
    clientes: { 9801: { whatsapp: '+5563999990981' }, 9802: { whatsapp: '+5563999990982' } },
    // o cartão da Nina está cadastrado SEM o 9; o do Otto, com
    porTelefone: { '556399990981': [optOutSem9], '5563999990982': [lead(8802, ST.GANHO)] },
  });
  assert.deepEqual(coleta.candidatos.map((c) => c.k), ['crm:9802']);
  assert.equal(coleta.fora['cartao-nao-quer'], 1);
  assert.deepEqual(chamadas.porTelefone.sort(), ['556399990981', '556399990982', '5563999990981', '5563999990982'].sort());
});

test('franquia sem cartão achado no Kommo (nem com 9 nem sem) entra, e a contagem diz quantos', async () => {
  const { coleta } = await rodar({
    tratamentos: [trat(9811, 'Paulo Teste', 'Não iniciado', '2026-11-20'), trat(9812, 'Quiti Teste', 'Não iniciado', '2026-11-21')],
    clientes: { 9811: { whatsapp: '63 99999-0811' }, 9812: { whatsapp: '63 99999-0812' } },
    porTelefone: { '556399990812': [lead(8812, ST.GANHO)] },
  });
  assert.deepEqual(coleta.candidatos.map((c) => c.k).sort(), ['crm:9811', 'crm:9812']);
  assert.equal(coleta.franquiaSemCartao, 1);
});

test('fechou e não iniciou: quem já tem sessão/consulta FUTURA marcada ou outro tratamento EM ANDAMENTO fica fora (e é contado); sessão passada ou desmarcada não segura', async () => {
  const futuro = new Date(AGORA.getTime() + 3 * 86_400_000).toISOString();
  const passado = new Date(AGORA.getTime() - 3 * 86_400_000).toISOString();
  const { coleta, chamadas } = await rodar({
    tratamentos: [9821, 9822, 9823, 9824, 9825].map((id, i) => trat(id, `Pessoa ${id}`, 'Não iniciado', `2026-11-${20 + i}`)),
    clientes: {
      9821: { whatsapp: '63 99999-0821', agendamentos: [{ idStatus: SPINE_STATUS.AGENDADO, dateAttendanceUtc: futuro }] }, // sessão futura
      9822: { whatsapp: '63 99999-0822', tratamentos: [{ idTreatment: 5, statusName: 'Em andamento' }] }, // outro tratamento em andamento
      9823: { whatsapp: '63 99999-0823', agendamentos: [{ idStatus: SPINE_STATUS.DESMARCADO, dateAttendanceUtc: futuro }, { idStatus: SPINE_STATUS.ATENDIDO, dateAttendanceUtc: passado }] }, // nada de pé
      9824: { whatsapp: '63 99999-0824', tratamentos: [{ idTreatment: 98240, statusName: 'Não iniciado' }, { idTreatment: 1, statusName: 'Finalizado' }] }, // o próprio e um antigo
      9825: { whatsapp: '63 99999-0825', agendamentos: [{ idStatus: SPINE_STATUS.CONFIRMADO, dateAttendanceUtc: futuro }] }, // consulta confirmada
    },
  });
  assert.deepEqual(coleta.candidatos.map((c) => c.k).sort(), ['crm:9823', 'crm:9824']);
  assert.equal(coleta.fora['franquia-sessao-futura'], 2);
  assert.equal(coleta.fora['franquia-outro-tratamento-em-andamento'], 1);
  // quem saiu pela franquia nem gasta busca no Kommo
  assert.equal(chamadas.porTelefone.length, 2 * 2);
});

test('falha do KOMMO dentro do grupo da franquia conta como falha do Kommo (não da franquia): mensagem «kommo:», e só toleraKommo deixa seguir', async () => {
  const m = montar({ tratamentos: [trat(9831, 'Rita Teste', 'Não iniciado', '2026-11-20'), trat(9832, 'Sara Teste', 'Não iniciado', '2026-11-21')], clientes: { 9831: { whatsapp: '63 99999-0831' }, 9832: { whatsapp: '63 99999-0832' } } });
  m.kommo.listLeadsPorTelefone = async () => { throw new Error('Kommo 429'); };
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 };
  await assert.rejects(() => coletar(base), /^Error: kommo: a busca por telefone falhou em 2 de 2/);
  await assert.rejects(() => coletar({ ...base, toleraFranquia: true }), /^Error: kommo:/); // a franquia tolerada NÃO tolera o Kommo
  const coleta = await coletar({ ...base, toleraKommo: true });
  assert.deepEqual(coleta.candidatos, []);
  assert.ok(coleta.avisos.includes('kommo-busca-por-telefone-falhou'));
});

test('a tolerância é por fonte: toleraFranquia não perdoa o Kommo (sem funil) e toleraKommo não perdoa a franquia (tratamentos fora)', async () => {
  const m = montar({ semana: [lead(1401, ST.QUALIF)], tratamentos: [], tratamentosOk: false });
  const base = { agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, kommo: m.kommo, franquia: m.franquia, pausaMs: 0 };
  await assert.rejects(() => coletar({ ...base, funis: null, toleraFranquia: true }), /kommo: sem o funil/);
  await assert.rejects(() => coletar({ ...base, funis, toleraKommo: true }), /franquia: tratamentos-indisponiveis/);
});

test('O CORTE DO TETO VEM DEPOIS DAS EXCLUSÕES: quem cai pelo outro cartão não ocupa vaga; a conferência para em lotes quando já há vagas e o resto vira alem-do-teto', async () => {
  // 100 pessoas; as 10 primeiras (maior prioridade) têm outro cartão aberto. maximo 20 → 27 vagas, conferência em lotes de 20
  const semana = Array.from({ length: 100 }, (_, i) => lead(2000 + i, i < 10 ? ST.PERDIDO : ST.QUALIF));
  const cartoesDoContato: Record<number, number[]> = {};
  for (let i = 0; i < 10; i++) cartoesDoContato[7000 + i] = [2000 + i, 9000 + i];
  const { coleta } = await rodar({ semana, cartoesDoContato, outros: Array.from({ length: 10 }, (_, i) => lead(9000 + i, ST.AGENDADO)) }, { maximo: 20 });
  assert.equal(coleta.fora['outro-cartao-aberto-ou-ganho'], 10);
  assert.equal(coleta.candidatos.length, 27); // as 10 excluídas NÃO gastaram vaga; as 27 vagas do resgate se enchem e nenhuma a mais fica
  assert.equal(coleta.fora['alem-do-teto'], 63); // as 63 que passaram das vagas (nem precisaram de conferência)
});

test('o ritmo próprio da rotina no Kommo: sem ritmo (teste) nada espera; com ritmo, cada chamada espera o intervalo', async () => {
  assert.equal(RITMO_KOMMO_MS, 500);
  _zerarRitmo();
  const m = montar({ semana: [lead(1501, ST.QUALIF)] });
  const marcas: number[] = [];
  const original = m.kommo.listLossReasons;
  m.kommo.listLossReasons = async () => { marcas.push(Date.now()); return original(); };
  const orig2 = m.kommo.listLeadsNaJanela;
  m.kommo.listLeadsNaJanela = async (...a) => { marcas.push(Date.now()); return orig2(...a); };
  await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: null, ritmoMs: 120 });
  assert.ok(marcas.length >= 2);
  assert.ok(marcas[1]! - marcas[0]! >= 100, `intervalo ${marcas[1]! - marcas[0]!} ms`);
  _zerarRitmo();
});

test('cartão sem idClient NÃO gasta vaga: 30 NÃO COMPARECEU sem agenda não empurram o «avaliou e não fechou» para fora do teto', async () => {
  const faltosos = Array.from({ length: 30 }, (_, i) => cartaoQueFaltou(600 + i));
  const avaliaram = Array.from({ length: 5 }, (_, i) => lead(700 + i, ST.COMP, { custom_fields_values: [campo('◷ Data da Consulta', String(ep('2026-11-25')))] }));
  const { coleta } = await rodar({ etapas: { [ST.NAO_COMP]: faltosos, [ST.COMP]: avaliaram } }, { maximo: 10 });
  assert.deepEqual(Object.keys(porK(coleta)).sort(), ['700', '701', '702', '703', '704']);
  assert.equal(coleta.fora['cartao-sem-idclient'], 30);
});

test('o resolvedor do idClient que cai (Kommo ou banco fora) NÃO alimenta o disjuntor da franquia, mas a rodada não sai «pronta» sem CONF e FALTOU em silêncio (falha DO KOMMO)', async () => {
  const cenario = { etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(801), cartaoQueFaltou(802)] }, idClientFalha: true };
  await assert.rejects(rodar(cenario), /^Error: kommo: não consegui ler o idClient de 2 de 2 cartões/);
  const { coleta } = await rodar(cenario, { toleraKommo: true });
  assert.ok(coleta.avisos.includes('idclient-ilegivel'));
  assert.deepEqual(coleta.agendas, { tentados: 0, falhas: 0 }); // nenhuma leitura da franquia falhou
});

// ── a revisão do #553: a COLETA (vagas, junção por pessoa, disjuntor) ───────────────────────────

const sem = (id: number, status: number, dia: string, contato?: number) => lead(id, status, { custom_fields_values: [campo('◷ Data da Consulta', String(ep(dia)))], ...(contato ? { _embedded: { tags: [], contacts: [{ id: contato, is_main: true }] } } : {}) });
const faltouEVoltou: ClienteDaFranquia = {
  whatsapp: null,
  agendamentos: [
    { idStatus: SPINE_STATUS.NAO_COMPARECEU, dateAttendanceUtc: null, idSchedule: 1, categoryName: 'Avaliação', dayLocal: '2026-11-20', timeLocal: '09:00' },
    { idStatus: SPINE_STATUS.ATENDIDO, dateAttendanceUtc: null, idSchedule: 2, categoryName: 'Avaliação', dayLocal: '2026-11-25', timeLocal: '09:00' },
  ],
};
const lista = (coleta: Awaited<ReturnType<typeof rodar>>['coleta'], maximo: number) => montarLista({ hoje: '2026-12-02', agora: AGORA, candidatos: coleta.candidatos, maximo, maximoConf: maximo });

test('VAGAS SEPARADAS: 16 CONF + 10 «avaliou e não fechou», teto 10 — o CONF não come a vaga do resgate (B sai 10, não 4)', async () => {
  const ids = Array.from({ length: 16 }, (_, i) => 100 + i);
  const { coleta } = await rodar({
    etapas: { [ST.AGENDADO]: ids.map((id) => sem(id, ST.AGENDADO, '2026-12-03')), [ST.COMP]: Array.from({ length: 10 }, (_, i) => sem(300 + i, ST.COMP, '2026-11-25')) },
    idClients: Object.fromEntries(ids.map((id) => [id, id])),
    clientes: Object.fromEntries(ids.map((id) => [id, clienteAgendado('', '2026-12-03', '10:00')])),
  }, { maximo: 10 });
  const l = lista(coleta, 10);
  assert.deepEqual([l.contagens.porGrupo.B, l.contagens.porGrupo.CONF], [10, 10]);
});

test('A REGRA ANTES DA VAGA: 20 NÃO COMPARECEU que já voltaram + 10 B, teto 10 — quem a regra descarta não ocupa vaga (a lista não sai com 0)', async () => {
  const ids = Array.from({ length: 20 }, (_, i) => 100 + i);
  const { coleta } = await rodar({
    etapas: { [ST.NAO_COMP]: ids.map((id) => sem(id, ST.NAO_COMP, '2026-11-20')), [ST.COMP]: Array.from({ length: 10 }, (_, i) => sem(300 + i, ST.COMP, '2026-11-25')) },
    idClients: Object.fromEntries(ids.map((id) => [id, id])),
    clientes: Object.fromEntries(ids.map((id) => [id, faltouEVoltou])),
  }, { maximo: 10 });
  assert.equal(coleta.fora['franquia-voltou'], 20);
  assert.equal(lista(coleta, 10).contagens.porGrupo.B, 10);
});

for (const comIdClient of [true, false]) {
  test(`JUNÇÃO POR PESSOA DEPOIS DA ELEGIBILIDADE (${comIdClient ? 'com' : 'sem'} idClient): cartão NÃO COMPARECEU que a regra descarta + cartão COMPARECEU do MESMO contato — a pessoa vai como B`, async () => {
    const { coleta } = await rodar({
      etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000)], [ST.COMP]: [sem(200, ST.COMP, '2026-11-25', 9000)] },
      cartoesDoContato: { 9000: [100, 200] },
      idClients: comIdClient ? { 100: 555 } : {},
      clientes: { 555: faltouEVoltou },
    });
    assert.deepEqual(lista(coleta, 150).corpo.leads.map((l) => [l.k, l.g]), [['200', 'B']]);
  });
}

test('a pessoa com FALTOU que vale NÃO vira também B pelo outro cartão (uma pessoa, a maior prioridade)', async () => {
  const { coleta } = await rodar({
    contatos: { 9000: { nome: 'Ana Teste', telefone: '63 99999-0900' } },
    etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000)], [ST.COMP]: [sem(200, ST.COMP, '2026-11-25', 9000)] },
    cartoesDoContato: { 9000: [100, 200] }, idClients: { 100: 555 }, clientes: { 555: clienteQueFaltou('63 99999-0900') },
  });
  assert.deepEqual(lista(coleta, 150).corpo.leads.map((l) => [l.k, l.g]), [['100', 'FALTOU']]);
  assert.equal(coleta.fora['mesma-pessoa'], 1);
});

test('TELEFONE DO CADASTRO ≠ CARTÃO é conferido ANTES de gastar vaga: 30 cadastros de outro telefone não empurram os 5 «avaliou» para fora', async () => {
  const ids = Array.from({ length: 30 }, (_, i) => 100 + i);
  const { coleta } = await rodar({
    contatos: Object.fromEntries(ids.map((id) => [id + 5000, { nome: 'X Teste', telefone: '63 99999-0001' }])),
    etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)), [ST.COMP]: Array.from({ length: 5 }, (_, i) => sem(300 + i, ST.COMP, '2026-11-25')) },
    idClients: Object.fromEntries(ids.map((id) => [id, id])),
    clientes: Object.fromEntries(ids.map((id) => [id, clienteQueFaltou('94 98888-7777')])),
  }, { maximo: 10 });
  assert.equal(coleta.fora['idclient-de-outro-telefone'], 30);
  assert.equal(lista(coleta, 10).contagens.porGrupo.B, 5);
});

test('DISJUNTOR: depois de 5 falhas SEGUIDAS a unidade para de ler agendas (não são 750 leituras) e a rodada falha com o motivo; tolerada, segue sem CONF/FALTOU e avisa', async () => {
  const ids = Array.from({ length: 40 }, (_, i) => 100 + i);
  const cenario = { etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)) }, idClients: Object.fromEntries(ids.map((id) => [id, id])), clienteFalha: ids };
  await assert.rejects(rodar(cenario), /^Error: franquia: parei de ler as agendas \(franquia-falhas-seguidas: 5 falhas em 5 leituras\)/);
  const { coleta, chamadas } = await rodar(cenario, { toleraFranquia: true });
  assert.equal(chamadas.cliente.length, 5);
  assert.ok(coleta.avisos.includes('franquia-falhas-seguidas'));
  assert.equal(coleta.fora['franquia-parou-de-ler'], 35);
  assert.deepEqual(coleta.agendas, { tentados: 5, falhas: 5 });
});

test('DISJUNTOR: franquia que não responde (timeout) conta como falha e não trava a unidade; uma leitura boa zera a contagem de seguidas', async () => {
  const lentos = [100, 101, 102, 103, 104];
  const ids = [...lentos, 105];
  const { coleta } = await rodar({
    contatos: { 5105: { nome: 'A Teste', telefone: '63 99999-0105' } },
    etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)) }, idClients: Object.fromEntries(ids.map((id) => [id, id])),
    clientes: { 105: clienteQueFaltou('63 99999-0105') }, clienteLento: lentos,
  }, { timeoutFranquiaMs: 20, toleraFranquia: true });
  assert.equal(coleta.fora['nao-consegui-conferir'], 5);
  assert.ok(coleta.avisos.includes('franquia-falhas-seguidas'));
  assert.deepEqual(coleta.candidatos.map((x) => x.k), []); // parou antes da 6ª
  // com a boa no meio, a conta de seguidas recomeça e a unidade termina de ler
  const ok = await rodar({
    contatos: { 5104: { nome: 'A Teste', telefone: '63 99999-0104' } },
    etapas: { [ST.NAO_COMP]: [100, 101, 102, 103, 104, 105].map((id) => cartaoQueFaltou(id)) }, idClients: Object.fromEntries([100, 101, 102, 103, 104, 105].map((id) => [id, id])),
    clientes: { 104: clienteQueFaltou('63 99999-0104') }, clienteFalha: [100, 101, 102, 103, 105],
  }, { toleraFranquia: true });
  assert.ok(!ok.coleta.avisos.includes('franquia-falhas-seguidas'));
  assert.deepEqual(ok.coleta.candidatos.map((x) => x.k), ['104']);
});

test('DISJUNTOR: o orçamento de tempo da unidade estourado para a leitura e registra o motivo', async () => {
  const { coleta, chamadas } = await rodar({
    etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(100), cartaoQueFaltou(101)] }, idClients: { 100: 100, 101: 101 }, clientes: { 100: clienteQueFaltou(), 101: clienteQueFaltou() },
  }, { orcamentoFranquiaMs: -1, toleraFranquia: true });
  assert.equal(chamadas.cliente.length, 0);
  assert.ok(coleta.avisos.includes('franquia-orcamento-de-tempo'));
});

test('⚙ idClient do cartão e vínculo da Sofia que DISCORDAM têm código próprio (não é «cartão sem idClient»)', async () => {
  const { coleta } = await rodar({ etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(100)] }, idClients: { 100: 'discordam' } });
  assert.equal(coleta.fora['idclient-do-cartao-e-do-vinculo-discordam'], 1);
  assert.equal(coleta.fora['cartao-sem-idclient'], undefined);
});

test('a coleta devolve quantas agendas leu e quantas falharam (vão para o seco)', async () => {
  const { coleta } = await rodar({
    contatos: { 5100: { nome: 'A Teste', telefone: '63 99999-0100' } },
    etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(100), cartaoQueFaltou(101), cartaoQueFaltou(102)] }, idClients: { 100: 100, 101: 101 },
    clientes: { 100: clienteQueFaltou('63 99999-0100') }, clienteFalha: [101],
  }, { toleraFranquia: true });
  assert.deepEqual(coleta.agendas, { tentados: 2, falhas: 1 });
});

// ── a 2ª revisão do #553: consulta marcada não é resgate; orçamento só da franquia; trava sem comer vaga ──

const doContato = (id: number, contato: number, o: Partial<KommoLead> = {}) => lead(id, ST.PERDIDO, { _embedded: { tags: [], contacts: [{ id: contato, is_main: true }] }, ...o });

test('QUEM TEM CONSULTA MARCADA NÃO É RESGATE: cartão AGENDADO de amanhã SEM idClient (recusado pela porta) + cartão PERDIDO da semana do mesmo contato — a pessoa não sai como A', async () => {
  const { coleta } = await rodar({
    semana: [doContato(200, 9000)], etapas: { [ST.AGENDADO]: [sem(100, ST.AGENDADO, '2026-12-03', 9000)] }, cartoesDoContato: { 9000: [100, 200] },
  });
  assert.deepEqual(lista(coleta, 150).corpo.leads, []);
  assert.equal(coleta.fora['cartao-sem-idclient'], 1);
  assert.equal(coleta.fora['consulta-marcada-em-outro-cartao'], 1);
});

test('QUEM TEM CONSULTA MARCADA NÃO É RESGATE: FALTOU que REMARCOU para 05/12 (de pé) + cartão COMPARECEU do mesmo contato — não sai como B; sem nada marcado (só atendido) sai B', async () => {
  const remarcou: ClienteDaFranquia = { whatsapp: null, agendamentos: [...faltouEVoltou.agendamentos!, { idStatus: SPINE_STATUS.AGENDADO, dateAttendanceUtc: null, idSchedule: 3, categoryName: 'Avaliação', dayLocal: '2026-12-05', timeLocal: '10:00' }] };
  const base = { etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000)], [ST.COMP]: [sem(200, ST.COMP, '2026-11-25', 9000)] }, cartoesDoContato: { 9000: [100, 200] }, idClients: { 100: 555 } };
  const com = await rodar({ ...base, clientes: { 555: remarcou } });
  assert.deepEqual(lista(com.coleta, 150).corpo.leads, []);
  assert.equal(com.coleta.fora['consulta-marcada-em-outro-cartao'], 1);
  const so = await rodar({ ...base, clientes: { 555: faltouEVoltou } }); // atendido e nada marcado: B
  assert.deepEqual(lista(so.coleta, 150).corpo.leads.map((l) => [l.k, l.g]), [['200', 'B']]);
});

test('o cartão de CONF não é tirado por um FALTOU antigo da mesma pessoa (a consulta marcada é o CONF)', async () => {
  const { coleta } = await rodar({
    contatos: { 9000: { nome: 'Ana Teste', telefone: '63 99999-0900' } },
    etapas: { [ST.AGENDADO]: [sem(100, ST.AGENDADO, '2026-12-03', 9000)], [ST.NAO_COMP]: [sem(200, ST.NAO_COMP, '2026-11-20', 9000)] },
    cartoesDoContato: { 9000: [100, 200] }, idClients: { 100: 555, 200: 555 },
    clientes: { 555: { whatsapp: '63 99999-0900', agendamentos: [...faltouEVoltou.agendamentos!.slice(0, 1), { idStatus: SPINE_STATUS.AGENDADO, dateAttendanceUtc: null, idSchedule: 3, categoryName: 'Avaliação', dayLocal: '2026-12-03', timeLocal: '10:00' }] } },
  });
  assert.deepEqual(lista(coleta, 150).corpo.leads.map((l) => [l.k, l.g]), [['100', 'CONF']]);
});

test('ORÇAMENTO SÓ DA FRANQUIA: Kommo lento (ritmo) e franquia saudável não derrubam a rodada', async () => {
  const perdidos = Array.from({ length: 20 }, (_, i) => lead(200 + i, ST.PERDIDO));
  const faltosos = Array.from({ length: 5 }, (_, i) => cartaoQueFaltou(400 + i));
  const { coleta, chamadas } = await rodar({
    semana: perdidos, etapas: { [ST.NAO_COMP]: faltosos }, idClients: Object.fromEntries(faltosos.map((l) => [l.id, l.id])), clientes: Object.fromEntries(faltosos.map((l) => [l.id, clienteQueFaltou(null)])),
  }, { ritmoMs: 20, orcamentoFranquiaMs: 300 });
  assert.equal(chamadas.cliente.length, 5);
  assert.deepEqual(coleta.agendas, { tentados: 5, falhas: 0 });
  assert.equal(coleta.avisos.includes('franquia-orcamento-de-tempo'), false);
});

test('orçamento ou limite de leituras estourado PARA de ler com aviso e a rodada SEGUE (só falhas seguidas derrubam)', async () => {
  const { coleta, chamadas } = await rodar({
    etapas: { [ST.NAO_COMP]: [cartaoQueFaltou(100), cartaoQueFaltou(101)] }, idClients: { 100: 100, 101: 101 }, clientes: { 100: clienteQueFaltou(), 101: clienteQueFaltou() },
  }, { orcamentoFranquiaMs: -1 }); // sem toleraFranquia: não pode lançar
  assert.equal(chamadas.cliente.length, 0);
  assert.ok(coleta.avisos.includes('franquia-orcamento-de-tempo'));
  assert.equal(coleta.fora['franquia-parou-de-ler'], 2);
});

test('disjuntor com a franquia NÃO tolerada lança NA HORA, antes de gastar conferência no Kommo com os cartões que sobram', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
  const m = montar({ etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)) }, idClients: Object.fromEntries(ids.map((id) => [id, id])), clienteFalha: ids });
  let confs = 0;
  const kommo = { ...m.kommo, async leadsDoContato() { confs++; return []; } } as KommoDaLista;
  await assert.rejects(coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo, franquia: m.franquia, pausaMs: 0, idClientDoCartao: async (l) => l.id }), /^Error: franquia: parei de ler as agendas \(franquia-falhas-seguidas: 5 falhas em 5 leituras\)/);
  assert.equal(confs, 0);
  assert.equal(m.chamadas.cliente.length, 5);
});

test('a mesma pessoa no MESMO lote não lê a franquia duas vezes', async () => {
  const { chamadas } = await rodar({
    contatos: { 9000: { nome: 'Ana Teste', telefone: '63 99999-0900' } },
    etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000), sem(101, ST.NAO_COMP, '2026-11-19', 9000)] },
    idClients: { 100: 555, 101: 555 }, clientes: { 555: clienteQueFaltou('63 99999-0900') },
  });
  assert.deepEqual(chamadas.cliente, [555]);
});

// ── a 3ª revisão do #553 ────────────────────────────────────────────────────────────────────────

test('R8: CONF admitido e CORTADO pelo teto continua sendo consulta marcada — o PERDIDO da mesma pessoa não entra como A (20 AGENDADO amanhã + 20 PERDIDO, teto 10)', async () => {
  const n = 20;
  const ag = Array.from({ length: n }, (_, i) => 100 + i);
  const { coleta } = await rodar({
    semana: Array.from({ length: n }, (_, i) => doContato(300 + i, 9000 + i)),
    etapas: { [ST.AGENDADO]: ag.map((id, i) => sem(id, ST.AGENDADO, '2026-12-03', 9000 + i)) },
    cartoesDoContato: Object.fromEntries(ag.map((id, i) => [9000 + i, [id, 300 + i]])),
    idClients: Object.fromEntries(ag.map((id) => [id, id])), clientes: Object.fromEntries(ag.map((id) => [id, clienteAgendado('', '2026-12-03', '10:00')])),
  }, { maximo: 10 });
  assert.deepEqual(coleta.candidatos.filter((c) => c.origem === 'lead-perdido').map((c) => c.k), []);
  assert.equal(coleta.candidatos.filter((c) => c.origem === 'confirmar').length, 16); // as vagas do CONF
  assert.deepEqual([coleta.fora['consulta-marcada-em-outro-cartao'], coleta.fora['mesma-pessoa']], [4, 16]); // as 4 que o teto cortou bloqueiam o PERDIDO; as 16 que ficaram, a junção por pessoa
});

test('R7: FALTOU recusado com SESSÃO marcada (paciente em tratamento) bloqueia a pessoa — qualquer horário futuro de pé, de qualquer categoria', async () => {
  const emTratamento: ClienteDaFranquia = { whatsapp: null, agendamentos: [...faltouEVoltou.agendamentos!, { idStatus: SPINE_STATUS.AGENDADO, dateAttendanceUtc: null, idSchedule: 3, categoryName: 'Sessão', dayLocal: '2026-12-05', timeLocal: '10:00' }] };
  const { coleta } = await rodar({
    etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000)], [ST.COMP]: [sem(200, ST.COMP, '2026-11-25', 9000)] },
    cartoesDoContato: { 9000: [100, 200] }, idClients: { 100: 555 }, clientes: { 555: emTratamento },
  });
  assert.deepEqual(lista(coleta, 150).corpo.leads, []);
  assert.equal(coleta.fora['consulta-marcada-em-outro-cartao'], 1);
});

test('FALTOU recusado SEM agenda lida (sem idClient) não bloqueia: o cartão COMPARECEU da pessoa segue como B (o que o código garante)', async () => {
  const { coleta } = await rodar({
    etapas: { [ST.NAO_COMP]: [sem(100, ST.NAO_COMP, '2026-11-20', 9000)], [ST.COMP]: [sem(200, ST.COMP, '2026-11-25', 9000)] }, cartoesDoContato: { 9000: [100, 200] },
  });
  assert.deepEqual(lista(coleta, 150).corpo.leads.map((l) => [l.k, l.g]), [['200', 'B']]);
});

test('um cartão não é contado duas vezes em `fora` (motivo da porta + além do teto)', async () => {
  const ids = Array.from({ length: 30 }, (_, i) => 100 + i);
  const { coleta } = await rodar({ etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)) } }, { maximo: 10 });
  const total = Object.values(coleta.fora).reduce((a, b) => a + b, 0);
  assert.equal(total, 30); // 30 cartões, 30 motivos (todos «cartao-sem-idclient»)
});

test('«confFaltouContaVaga: false» (ligado sem a trava): FALTOU lido não gasta o teto e o B continua sendo buscado', async () => {
  const faltosos = Array.from({ length: 16 }, (_, i) => 100 + i);
  const cenario = {
    contatos: Object.fromEntries(faltosos.map((id) => [id + 5000, { nome: `F${id} Teste`, telefone: null }])),
    etapas: { [ST.NAO_COMP]: faltosos.map((id) => cartaoQueFaltou(id)), [ST.COMP]: Array.from({ length: 10 }, (_, i) => sem(300 + i, ST.COMP, '2026-11-25')) },
    idClients: Object.fromEntries(faltosos.map((id) => [id, id])), clientes: Object.fromEntries(faltosos.map((id) => [id, clienteQueFaltou(null)])),
  };
  const m = montar(cenario);
  const coleta = await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 10, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0, confFaltouContaVaga: false, idClientDoCartao: async (l) => cenario.idClients[l.id] ?? null });
  assert.equal(coleta.candidatos.filter((c) => c.origem === 'avaliou-nao-fechou').length, 10);
});

// ── a 4ª revisão do #553 ────────────────────────────────────────────────────────────────────────

test('DISJUNTOR PRÓPRIO DO idClient: 5 falhas seguidas e a coleta para de lê-lo (CONF bloqueia, FALTOU fica solto); no fim lança o erro DO KOMMO se não tolerado', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
  const cenario = {
    contatos: {}, idClientFalha: true,
    etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)), [ST.COMP]: [sem(300, ST.COMP, '2026-11-25', 9000)] },
  };
  await assert.rejects(rodar(cenario), /^Error: kommo: não consegui ler o idClient de 5 de 5 cartões/);
  const { coleta, idClientChamadas } = await rodar(cenario, { toleraKommo: true });
  assert.equal(idClientChamadas.n, 5); // não são 12 (nem 300)
  assert.ok(coleta.avisos.includes('idclient-falhas-seguidas'));
  assert.equal(coleta.fora['idclient-parou-de-ler'], 7);
  assert.deepEqual(coleta.candidatos.map((c) => c.k), ['300']); // o B segue: o FALTOU recusado sem agenda lida não prende a pessoa
});

test('R12: «ligado» sem a trava — CONF/FALTOU que não ocupam vaga não gastam o FREIO do Kommo (70 FALTOU + 10 B, teto 10 → os 10 B saem)', async () => {
  const faltosos = Array.from({ length: 70 }, (_, i) => 100 + i);
  const cenario = {
    etapas: { [ST.NAO_COMP]: faltosos.map((id) => cartaoQueFaltou(id)), [ST.COMP]: Array.from({ length: 10 }, (_, i) => sem(900 + i, ST.COMP, '2026-11-25')) },
    idClients: Object.fromEntries(faltosos.map((id) => [id, id])), clientes: Object.fromEntries(faltosos.map((id) => [id, clienteQueFaltou(null)])),
  };
  const m = montar(cenario);
  let conferencias = 0;
  const kommo = { ...m.kommo, async leadsDoContato() { conferencias++; return []; } } as KommoDaLista;
  const coleta = await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 10, funis, kommo, franquia: m.franquia, pausaMs: 0, confFaltouContaVaga: false, idClientDoCartao: async (l) => cenario.idClients[l.id] ?? null });
  assert.equal(coleta.candidatos.filter((c) => c.origem === 'avaliou-nao-fechou').length, 10);
  assert.equal(conferencias, 10); // só os B conferiram os outros cartões
});

test('disjuntor do idClient com o Kommo NÃO tolerado lança NA HORA (sem gastar conferência nos cartões que sobram)', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => 100 + i);
  const m = montar({ etapas: { [ST.NAO_COMP]: ids.map((id) => cartaoQueFaltou(id)) } });
  let confs = 0;
  const kommo = { ...m.kommo, async leadsDoContato() { confs++; return []; } } as KommoDaLista;
  let chamadas = 0;
  await assert.rejects(coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo, franquia: m.franquia, pausaMs: 0, idClientDoCartao: async () => { chamadas++; throw new Error('banco fora'); } }), /^Error: kommo: não consegui ler o idClient de 5 de 5 cartões/);
  assert.deepEqual([chamadas, confs], [5, 0]);
});

test('FILTRO ANTES DO TETO: com mais candidatos que as vagas, quem já esteve na lista NÃO gasta vaga e a gente nova entra (sem o filtro as vagas iam para os velhos)', async () => {
  // 100 leads da semana; maximo 20 → 27 vagas. Os 30 de maior prioridade (dt mais recente, id menor) já estiveram na lista: 27 vagas ficam para os 70 novos
  const semana = Array.from({ length: 100 }, (_, i) => lead(2000 + i, ST.QUALIF));
  const velhos = new Set(semana.slice(0, 30).map((l) => chaveDaJanela(String(l.id), 'B')));
  const sem = await rodar({ semana }, { maximo: 20 });
  const ks = (c: typeof sem) => c.coleta.candidatos.map((x) => Number(x.k));
  assert.ok(ks(sem).includes(2000) && ks(sem).length === 27); // sem o filtro, os velhos ocupam a frente
  const com = await rodar({ semana }, { maximo: 20, jaListados: velhos });
  assert.equal(com.coleta.candidatos.length, 27);
  assert.ok(com.coleta.candidatos.every((x) => !velhos.has(chaveDaJanela(x.k, 'B')))); // nenhum velho gastou vaga
  assert.equal(com.coleta.fora['ja-esteve-na-lista'], 30);
  assert.equal(com.coleta.fora['alem-do-teto'], 43); // 70 novos − 27 vagas
});

test('FILTRO ANTES DO TETO: quem já esteve na lista não gasta a leitura dos outros cartões no Kommo, e o outro cartão da MESMA pessoa não entra no lugar', async () => {
  const semana = [doContato(300, 9300), doContato(301, 9301)];
  const velhos = new Set([chaveDaJanela('300', 'A')]);
  const cartoesDoContato = { 9300: [300], 9301: [301] };
  // 302 é o OUTRO cartão (aberto agora) do contato 9300, que já esteve na lista como 300: a pessoa não volta pelo cartão novo
  const comOutro = await rodar({ semana: [...semana, doContato(302, 9300)], cartoesDoContato }, { jaListados: velhos });
  assert.deepEqual(comOutro.coleta.candidatos.map((c) => c.k), ['301']);
  const leituras: number[] = [];
  const m = montar({ semana, cartoesDoContato });
  const original = m.kommo.leadsDoContato;
  m.kommo.leadsDoContato = async (c) => { leituras.push(c); return original(c); };
  await coletar({ agora: AGORA, tz: 'America/Sao_Paulo', dias: 90, maximo: 150, funis, kommo: m.kommo, franquia: m.franquia, pausaMs: 0, jaListados: velhos });
  assert.deepEqual(leituras, [9301]); // o 9300 nem foi consultado
});

test('FILTRO ANTES DO TETO: «fechou e não iniciou» que já esteve na lista não gasta conferência (cadastro, Kommo) nem vaga', async () => {
  const { coleta, chamadas } = await rodar({
    tratamentos: [trat(9001, 'Dora Teste', 'Não iniciado', '2026-11-20'), trat(9005, 'Hugo Teste', 'Não iniciado', '2026-11-22')],
    clientes: { 9001: { whatsapp: '+5563999990901' }, 9005: { whatsapp: '+5563999990905' } },
  }, { jaListados: new Set([chaveDaJanela('crm:9001', 'A')]) });
  assert.deepEqual(coleta.candidatos.map((c) => c.k), ['crm:9005']);
  assert.deepEqual(chamadas.cliente, [9005]);
  assert.equal(coleta.fora['ja-esteve-na-lista'], 1);
});

test('FILTRO ANTES DO TETO: CONF e FALTOU da MESMA consulta já listada não gastam vaga; consulta outra (ag diferente) entra', async () => {
  const cenario = {
    contatos: { 5501: { nome: 'A Teste', telefone: '63 99999-0501' } },
    idClients: { 501: 7501 },
    clientes: { 7501: clienteAgendado('63 99999-0501', '2026-12-03', '14:30') },
    etapas: { [ST.AGENDADO]: [agendado(501, '2026-12-03')] },
  };
  const mesma = await rodar(cenario, { jaListados: new Set([chaveDaJanela('501', 'CONF', '2026-12-03T14:30')]) });
  assert.deepEqual(mesma.coleta.candidatos, []);
  assert.equal(mesma.coleta.fora['ja-esteve-na-lista'], 1);
  const outra = await rodar(cenario, { jaListados: new Set([chaveDaJanela('501', 'CONF', '2026-12-02T09:00')]) });
  assert.deepEqual(outra.coleta.candidatos.map((c) => c.k), ['501']);
});
