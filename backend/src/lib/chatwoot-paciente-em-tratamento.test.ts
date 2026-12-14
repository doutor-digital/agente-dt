/** Incidente da conversa 2842 (13/12/2026): paciente em tratamento atendido pela Sofia do CRM como lead novo. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fichaEmTratamento, motivoDePaciente } from './chatwoot-paciente-em-tratamento.js';
import { conversaLidaDoChatwoot } from './chatwoot-porta.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { conversaDaPausaDeRaw, ETIQUETA_PAUSA, NOTA_SEGUE_PAUSADA, reativar, type ConversaDaPausa, type PortaDaPausa } from './chatwoot-pausa.js';
import { consultarFranquia, fichaDuplicada } from './paciente-em-tratamento.js';

/** a conversa 2842 como o Chatwoot a devolve: etapa «Fechou» na conversa, EM TRATAMENTO só na ficha do contato */
const raw = (conversa: Record<string, unknown>, contato: Record<string, unknown>, labels: string[] = []) => ({
  id: 2842,
  labels,
  status: 'resolved',
  custom_attributes: conversa,
  meta: { sender: { id: 3967, name: 'Moraes', phone_number: '+559491602390', custom_attributes: contato } },
});
const FICHA = { kommo_funil: 'TRATAMENTO', kommo_etapa: 'EM TRATAMENTO' };

test('ficha do contato: TRATAMENTO cala (com ou sem acento/caixa); ALTA, COMERCIAL e ficha sem os campos não', () => {
  assert.equal(fichaEmTratamento(FICHA), true);
  assert.equal(fichaEmTratamento({ kommo_funil: 'tratamento', kommo_etapa: 'Em tratamento' }), true);
  assert.equal(fichaEmTratamento({ kommo_funil: 'TRATAMENTO', kommo_etapa: 'ALTA' }), false);
  assert.equal(fichaEmTratamento({ kommo_funil: 'COMERCIAL', kommo_etapa: 'AGENDADO' }), false);
  assert.equal(fichaEmTratamento({}), false);
  assert.equal(fichaEmTratamento(null), false);
});

test('a trava da Sofia lê a FICHA do contato e as etapas Fechou/Compareceu da conversa (antes só funil/etapa_tratamento da conversa)', () => {
  const lida = (conversa: Record<string, unknown>, contato: Record<string, unknown> = {}) => conversaLidaDoChatwoot(raw(conversa, contato))!;
  // a 2842 de verdade: nada na conversa além da etapa, a ficha em tratamento
  assert.equal(motivoDeNaoResponder(lida({}, FICHA)), 'em-tratamento');
  assert.equal(motivoDeNaoResponder(lida({ etapa: 'Fechou' })), 'em-tratamento');
  assert.equal(motivoDeNaoResponder(lida({ etapa: 'Compareceu' })), 'ja-compareceu');
  // o de sempre continua
  assert.equal(motivoDeNaoResponder(lida({ funil: 'Tratamento' })), 'em-tratamento');
  // quem não é paciente segue com a Sofia; alta na ficha também (volta com dor nova = lead)
  assert.equal(motivoDeNaoResponder(lida({ etapa: 'Sofia qualifica' }, { kommo_funil: 'COMERCIAL', kommo_etapa: 'EM QUALIFICAÇÃO' })), null);
  assert.equal(motivoDeNaoResponder(lida({ etapa: 'Agendado' }, { kommo_funil: 'TRATAMENTO', kommo_etapa: 'ALTA' })), null);
  assert.equal(motivoDePaciente({ etapa: 'Pós-consulta' }, false), null);
});

function porta(c: ConversaDaPausa) {
  const notas: string[] = [];
  const atual = { ...c, etiquetas: [...c.etiquetas] };
  const p: PortaDaPausa = {
    conversa: async () => ({ ...atual, etiquetas: [...atual.etiquetas] }),
    etiquetas: async (_id, l) => { atual.etiquetas = l; },
    atribuir: async () => undefined,
    atributos: async (_id, a) => { atual.attrs = a; },
    nota: async (_id, t) => { notas.push(t); },
    agora: () => new Date('2026-12-12T16:00:41Z'),
  };
  return { p, notas, atual };
}

test('resolver a conversa de quem já é paciente NÃO devolve à Sofia: a pausa fica, uma nota só (os dois avisos do fim de conversa)', async () => {
  const c = conversaDaPausaDeRaw(raw({ etapa: 'Fechou' }, FICHA, [ETIQUETA_PAUSA]));
  assert.equal(c.emTratamento, true);
  const { p, notas, atual } = porta(c);
  assert.equal(await reativar(9001, null, p), 'segue-pausada');
  assert.equal(await reativar(9001, null, p), 'segue-pausada');
  assert.ok(atual.etiquetas.includes(ETIQUETA_PAUSA));
  assert.deepEqual(notas, [NOTA_SEGUE_PAUSADA]);
  // a pessoa que clica em «Devolver para a Sofia» tira a pausa mesmo assim
  assert.equal(await reativar(9001, 'Cleia', p), 'reativou');
  assert.ok(!atual.etiquetas.includes(ETIQUETA_PAUSA));
});

test('resolver a conversa de lead (sem ficha de tratamento) reativa como sempre', async () => {
  const c = conversaDaPausaDeRaw(raw({ etapa: 'Sofia qualifica' }, { kommo_funil: 'COMERCIAL', kommo_etapa: 'EM QUALIFICAÇÃO' }, [ETIQUETA_PAUSA]));
  assert.equal(c.emTratamento, undefined);
  const { p, atual } = porta(c);
  assert.equal(await reativar(9002, null, p), 'reativou');
  assert.ok(!atual.etiquetas.includes(ETIQUETA_PAUSA));
});

// ── franquia: a ficha DUPLICADA do mesmo telefone ─────────────────────────────────────────────────────────
const AGORA = new Date('2026-12-13T14:10:00Z');
const UNIDADE = { id: 'u1', slug: 'doutor-hernia-parauapebas', spineEnabled: true, spineToken: 't', spineBaseUrl: 'x' } as any;
const indice = async () => ({ entradas: [{ chave: '91602390', origem: 'paciente' as const, id: 386912, criado: new Date('2026-12-06T11:33:03Z') }], fresco: true, idadeHoras: 5 });
const VAZIA = { name: 'RAIMUNDO TEIXEIRA DE MORAES', schedules: [], treatments: [] };
const DE_VERDADE = {
  name: 'RAIMUNDO TEIXEIRA DE MORAES',
  schedules: [{ idSchedule: 3965097, idTreatment: 136646, idStatus: 37, statusName: 'AGENDADO', clientName: 'RAIMUNDO', categoryName: 'SESSÃO', physicalTherapist: null, dateAttendanceUtc: '2026-12-14T13:30:00.000Z', dateAttendanceLocal: '2026-12-14T10:30:00', dayLocal: '2026-12-14' }],
  treatments: [{ idTreatment: 136646, idStatus: 45, statusName: 'EM ANDAMENTO', typeName: null }],
} as any;
const fichas: Record<number, any> = { 386912: VAZIA, 386966: DE_VERDADE };
const porNome = async () => [
  { idClient: 386912, whatsapp: '+5594991602390' },
  { idClient: 386966, whatsapp: '+559491602390' },
  { idClient: 999, whatsapp: '+5594981112222' }, // homônimo com outro telefone: não conta
];

test('franquia: a ficha do índice vem vazia e a da recepção (mesmo telefone) tem o tratamento → é paciente (conversa 2842)', async () => {
  const s = await consultarFranquia(UNIDADE, '+559491602390', { indice, ficha: async (id) => fichas[id] ?? null, porNome, agora: () => AGORA });
  assert.equal(s.tipo, 'paciente');
  assert.equal(s.tipo === 'paciente' && s.idClient, 386966);
  assert.equal(s.tipo === 'paciente' && s.sessaoFutura, true);
});

test('franquia: ficha vazia sem duplicada, ou a procura falha → vale a ficha do índice (nunca «indisponivel»)', async () => {
  const so = await consultarFranquia(UNIDADE, '+559491602390', { indice, ficha: async (id) => (id === 386912 ? VAZIA : null), porNome: async () => [], agora: () => AGORA });
  assert.deepEqual(so, { tipo: 'paciente', idClient: 386912, tratamentoAtivo: false, sessaoFutura: false, avaliacaoRecente: false, tratamentoFinalizado: false });
  const falhou = await consultarFranquia(UNIDADE, '+559491602390', { indice, ficha: async (id) => fichas[id] ?? null, porNome: async () => { throw new Error('fora do ar'); }, agora: () => AGORA });
  assert.equal(falhou.tipo === 'paciente' && falhou.idClient, 386912);
  // ficha do índice COM agenda: nem procura a duplicada
  let procurou = 0;
  await consultarFranquia(UNIDADE, '+559491602390', { indice, ficha: async () => DE_VERDADE, porNome: async () => { procurou++; return []; }, agora: () => AGORA });
  assert.equal(procurou, 0);
});

test('fichaDuplicada: só outras fichas com o MESMO telefone, até 3 leituras', async () => {
  const lidas: number[] = [];
  const muitos = async () => [10, 11, 12, 13, 14].map((id) => ({ idClient: id, whatsapp: '(94) 9160-2390' }));
  const r = await fichaDuplicada({ idClient: 1, nome: 'X', chave: '91602390', agora: AGORA }, muitos, async (id) => { lidas.push(id); return VAZIA; });
  assert.equal(r, null);
  assert.deepEqual(lidas, [10, 11, 12]);
});
