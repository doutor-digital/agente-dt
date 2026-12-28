/**
 * Sem prometer retorno (Suzanne, 22/12/2026) × a franquia recusou a marcação / a agenda está pausada pela recepção.
 *
 * 1. Franquia recusou `agendar_consulta` (quase sempre horário ocupado): DENTRO da regra a 1ª recusa manda consultar de novo e oferecer OUTRO horário (sem promessa, sem pausar);
 *    só a 2ª seguida passa a conversa — e então abre a tarefa para a equipe (como o ramo «agenda sem conferir»). Marcar zera a conta. FORA da regra: o texto de antes, sem tarefa.
 * 2. Agenda pausada pela recepção: NÃO pausa a IA (ninguém tira a pausa depois); diz que a equipe responde sobre o horário e o fluxo segue como antes.
 *
 * A franquia é falsa (mesmo molde de `agendar-cadastro-duplicado.test.ts`).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { SpineService } from '../services/spine.service.js';
import type { TraceRecorder } from './trace-recorder.js';
import type { KommoClient } from '../services/kommo.service.js';
import { buildAgendarConsulta, buildConsultarHorarios, esquecerRecusasDaFranquia, registrarRecusaDaFranquia } from './agenda-tools.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { feriadoNacional } from '../lib/feriados.js';
import { _depsDoCacheParaTeste, depositoNaMemoria } from '../lib/cache-agenda.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { _semearCrmParaTeste } from '../lib/crm-compartilhado.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const TZ = 'America/Sao_Paulo';
const ANA = 374228;
const FONE = '5547991234567';
const LEAD = 4984700;

const base = {
  spineEnabled: true,
  spineToken: 'tok',
  spineAiPaused: false,
  spineBookingRequiresPayment: false,
  spineTimezone: TZ,
  businessHoursTimezone: TZ,
  spineAgendaStart: '08:00',
  spineAgendaEnd: '18:00',
  spineLunchStart: '12:00',
  spineLunchEnd: '13:00',
  spineAgendaDays: [0, 1, 2, 3, 4, 5, 6],
  spineSlotMinutes: 60,
  spineDayHours: null,
  spineStaffPorTurno: null,
  acceptsAdvancePayment: false,
};
const dentro = { ...base, id: 'u-balsas', slug: 'doutor-hernia-balsas', name: 'Balsas' } as unknown as Unit;
const fora = { ...base, id: 'u-salto', slug: 'doutor-hernia-salto', name: 'Salto' } as unknown as Unit;
let atual: Unit = dentro;

function diaDeTeste(): string {
  let t = Date.now() + 5 * 86_400_000;
  while (feriadoNacional(agoraLocalISO(TZ, new Date(t)).slice(0, 10))) t += 86_400_000;
  return agoraLocalISO(TZ, new Date(t)).slice(0, 10);
}
const DIA = diaDeTeste();

Object.defineProperty(prisma, 'unit', { value: { findUnique: async () => atual }, configurable: true });
Object.defineProperty(prisma, 'spineLeadLink', { value: { findFirst: async () => null, findUnique: async () => ({ spineIdClient: ANA }), upsert: async () => ({}) }, configurable: true });
Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { updateMany: async () => ({ count: 1 }), findFirst: async () => null, findUnique: async () => null }, configurable: true });
Object.defineProperty(prisma, 'leadFieldRule', { value: { findMany: async () => [] }, configurable: true });
const alertas = new Map<string, Date>();
Object.defineProperty(prisma, 'cardAlert', {
  value: {
    findUnique: async (a: { where: { unitId_leadId_ruleKey: unknown } }) => (alertas.has(JSON.stringify(a.where.unitId_leadId_ruleKey)) ? { createdAt: alertas.get(JSON.stringify(a.where.unitId_leadId_ruleKey)) } : null),
    upsert: async (a: { where: { unitId_leadId_ruleKey: unknown } }) => {
      alertas.set(JSON.stringify(a.where.unitId_leadId_ruleKey), new Date());
      return {};
    },
  },
  configurable: true,
});

let franquiaRecusa = true;
let erroDaFranquia = '409: horário ocupado';
let foneDoCadastro = FONE;
let criadas = 0;
let tarefas: string[] = [];
const spine = SpineService as unknown as Record<string, unknown>;
spine.searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
spine.searchClients = async () => ({ ok: true, data: { clients: [{ idClient: ANA, name: 'Ana Christina Souza', whatsapp: foneDoCadastro }] } });
spine.getClient = async () => ({ ok: true, data: { client: { idClient: ANA, name: 'Ana Christina Souza', whatsapp: foneDoCadastro, schedules: [] } } });
spine.createSchedule = async () => {
  criadas++;
  return franquiaRecusa ? { ok: false, error: erroDaFranquia } : { ok: true, data: { idSchedule: 9000 } };
};
spine.cancelSchedule = async () => ({ ok: true });

const passos: Array<{ title: string }> = [];
const recorder = { traceId: 't-recusa', step: async (s: { title: string }) => void passos.push(s) } as unknown as TraceRecorder;
const kommo = new Proxy(
  {
    getLead: async () => ({ _embedded: { contacts: [{ id: 7 }] } }),
    getContactPhone: async () => `+${FONE}`,
    createTask: async (a: { text: string }) => {
      tarefas.push(a.text);
      return { id: tarefas.length };
    },
  } as Record<string, unknown>,
  { get: (t, k) => (k in t ? t[k as string] : async () => []) },
) as unknown as KommoClient;

beforeEach(() => {
  atual = dentro;
  franquiaRecusa = true;
  erroDaFranquia = '409: horário ocupado';
  foneDoCadastro = FONE;
  criadas = 0;
  tarefas = [];
  passos.length = 0;
  alertas.clear();
  esquecerRecusasDaFranquia('doutor-hernia-balsas', LEAD);
  esquecerRecusasDaFranquia('doutor-hernia-salto', LEAD);
  _depsDoCacheParaTeste({ deposito: depositoNaMemoria(), env: {}, registrar: () => undefined });
  _semearCrmParaTeste([]);
  _semearParaTeste([]);
});

type Func = { func: (a: unknown) => Promise<string> };
const pedir = (hora: string) =>
  (buildAgendarConsulta({ unit: atual, recorder, kommo }) as unknown as Func).func({ idClient: ANA, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica', leadId: LEAD });

const PROMESSA = /vou confirmar|te retorno|retorna em instantes|retornar em instantes|já retorna/i;

test('DENTRO: a 1ª recusa CERTA da franquia (409) manda consultar de novo e oferecer OUTRO horário — sem promessa, sem pausar, sem tarefa', async () => {
  const r = await pedir('10:00');
  assert.match(r, /^Não consegui marcar às 10:00 \(409: horário ocupado\)\./);
  assert.match(r, /Chame consultar_horarios/);
  assert.match(r, /ofereça OUTRO horário/);
  assert.match(r, /NÃO passe a conversa para a equipe por causa desta recusa/);
  assert.doesNotMatch(r, PROMESSA);
  assert.doesNotMatch(r, /pausar_ia\)/);
  assert.deepEqual(tarefas, [], 'a equipe só é avisada na 2ª');
});

test('DENTRO: 422 também é horário (a franquia responde 409/422): é a «1ª» e oferece outro horário', async () => {
  erroDaFranquia = '422: horário no passado';
  assert.match(await pedir('10:00'), /Chame consultar_horarios/);
});

test('DENTRO: a 2ª recusa certa seguida passa a conversa e abre a tarefa PRÓPRIA («marcação recusada»), com chave própria', async () => {
  // a tarefa «conferir horário» do MESMO horário já estava marcada (24 h): a de «marcação recusada» tem de sair assim mesmo (chave própria)
  alertas.set(JSON.stringify({ unitId: 'u-balsas', leadId: String(LEAD), ruleKey: `agenda_horario_sem_conferir:${DIA}T11:00` }), new Date());
  await pedir('10:00');
  const r = await pedir('11:00');
  assert.match(r, /A clínica recusou DE NOVO/);
  assert.match(r, /pausar_ia/);
  assert.match(r, /sem prometer retorno nem prazo/);
  assert.doesNotMatch(r, PROMESSA);
  assert.doesNotMatch(r, /Chame consultar_horarios/);
  assert.equal(tarefas.length, 1, 'a chave da tarefa «conferir horário» não calou a nova');
  assert.match(tarefas[0], /MARCAÇÃO RECUSADA/);
  assert.doesNotMatch(tarefas[0], /não marcou nem ofereceu outro horário|CONFERIR HORÁRIO/, 'o texto de «agenda sem conferir» era falso aqui');
  assert.match(tarefas[0], /DUAS VEZES seguidas/);
  assert.ok(tarefas[0].includes(`${DIA} 11:00`));
  assert.ok([...alertas.keys()].some((k) => k.includes('agenda_marcacao_recusada')), 'gravou a chave própria');
});

test('DENTRO: se o aviso à equipe não sai, a 2ª recusa NÃO promete retorno da equipe', async () => {
  await pedir('10:00');
  const r = await (buildAgendarConsulta({ unit: atual, recorder }) as unknown as Func).func({ idClient: ANA, data: DIA, hora: '11:00', diaConfirmado: true, formaPagamento: 'na_clinica', leadId: LEAD });
  assert.match(r, /O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe/);
  assert.doesNotMatch(r, PROMESSA);
});

test('DENTRO: marcar com sucesso zera a conta — a recusa seguinte volta a ser a «1ª»', async () => {
  await pedir('10:00');
  franquiaRecusa = false;
  assert.match(await pedir('14:00'), /Consulta marcada para/);
  franquiaRecusa = true;
  const r = await pedir('15:00');
  assert.match(r, /Chame consultar_horarios/);
  assert.deepEqual(tarefas, []);
});

for (const erro of ['?: timeout of 15000ms exceeded', '500: erro interno', '502: bad gateway', '408: timeout', '429: muitas chamadas', 'Error: socket hang up']) {
  test(`DENTRO: recusa INCERTA («${erro}»: rede ou servidor; a consulta pode ter sido criada) NÃO diz «ocupado», NÃO oferece outro horário, NÃO conta para a 2ª e passa a conversa com a tarefa`, async () => {
    erroDaFranquia = erro;
    const r = await pedir('10:00');
    assert.match(r, /^Não consegui confirmar se a consulta das 10:00 foi marcada/);
    assert.match(r, /a clínica não confirmou a marcação/);
    assert.match(r, /PODE ter sido criada/);
    assert.match(r, /NÃO diga que o horário foi ocupado/);
    assert.match(r, /NÃO ofereça outro horário/);
    assert.match(r, /pausar_ia/);
    assert.doesNotMatch(r, /Chame consultar_horarios|ocupado\.|acabou de ser ocupado/);
    assert.doesNotMatch(r, PROMESSA);
    assert.equal(tarefas.length, 1);
    assert.match(tarefas[0], /MARCAÇÃO RECUSADA/);
    assert.match(tarefas[0], /a clínica NÃO confirmou a marcação/);
    // e a incerta não entra na conta: a recusa certa que vem depois é a 1ª, não a 2ª
    erroDaFranquia = '409: horário ocupado';
    const depois = await pedir('11:00');
    assert.match(depois, /Chame consultar_horarios/);
    assert.doesNotMatch(depois, /DE NOVO/);
  });
}

for (const erro of ['400: dados inválidos', '401: token inválido, ausente ou expirado', '403: token sem permissão', '404: endpoint não encontrado']) {
  test(`DENTRO: recusa CERTA que NÃO é de horário («${erro}»: token, permissão, dado) NÃO diz «ocupado», NÃO oferece outro horário, NÃO conta para a 2ª, NÃO diz «pode ter sido criada» e passa a conversa com a tarefa`, async () => {
    erroDaFranquia = erro;
    const r = await pedir('10:00');
    assert.match(r, /a clínica recusou a marcação por um motivo que NÃO é o horário \(a consulta NÃO foi criada\)/);
    assert.match(r, /NÃO diga que o horário foi ocupado/);
    assert.match(r, /NÃO ofereça outro horário/);
    assert.match(r, /pausar_ia/);
    assert.doesNotMatch(r, /Chame consultar_horarios|PODE ter sido criada|acabou de ser ocupado/);
    assert.doesNotMatch(r, PROMESSA);
    assert.equal(tarefas.length, 1);
    assert.match(tarefas[0], /MARCAÇÃO RECUSADA/);
    assert.match(tarefas[0], /motivo que NÃO é o horário/);
    assert.match(tarefas[0], /a consulta NÃO foi criada/);
    erroDaFranquia = '409: horário ocupado';
    assert.doesNotMatch(await pedir('11:00'), /DE NOVO/, 'não entrou na conta da 2ª recusa');
  });
}

test('DENTRO: «400: Horário não disponível» (como a franquia de verdade responde, 79 vezes em 48 h) É horário ocupado: 1ª oferece outro horário, sem tarefa', async () => {
  erroDaFranquia = '400: Horário não disponível';
  const r = await pedir('10:00');
  assert.match(r, /Chame consultar_horarios/);
  assert.deepEqual(tarefas, []);
});

test('a conta é por cartão e vale 3 h: outro cartão não herda a recusa; passadas 3 h, a recusa volta a ser a 1ª', () => {
  const t0 = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', 1, t0), false);
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', 2, t0 + 1000), false, 'outro cartão');
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', 1, t0 + 60_000), true, 'mesmo cartão, dentro de 3 h');
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', 1, t0 + 60_000 + 3 * 3_600_000 + 1), false, 'passou das 3 h desde a última');
  esquecerRecusasDaFranquia('doutor-hernia-balsas', 1);
  esquecerRecusasDaFranquia('doutor-hernia-balsas', 2);
});

test('sem cartão (leadId ausente) a recusa NUNCA conta como a 2ª: a chave não é compartilhada entre pacientes da unidade (achado do Codex)', () => {
  const t0 = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', undefined, t0), false);
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', undefined, t0 + 1000), false);
  assert.equal(registrarRecusaDaFranquia('doutor-hernia-balsas', null, t0 + 2000), false);
});

test('FORA (Salto): o texto de antes em toda recusa (certa ou incerta), e NENHUMA tarefa nova', async () => {
  atual = fora;
  for (const erro of ['409: horário ocupado', '500: erro interno', '?: timeout of 15000ms exceeded']) {
    erroDaFranquia = erro;
    const ANTES = `Não consegui marcar às 10:00 (${erro}). PARE AQUI: não chame agendar_consulta de novo neste turno e não tente outro horário agora. Responda ao paciente pedindo desculpas em UMA frase, sem termo técnico, diga que vai confirmar a melhor opção e que retorna em instantes. No próximo turno você consulta de novo.`;
    assert.equal(await pedir('10:00'), ANTES, erro);
    assert.equal(await pedir('10:00'), ANTES, `${erro}: a 2ª igual — fora da regra não há 2ª etapa`);
  }
  assert.deepEqual(tarefas, []);
  assert.equal(criadas, 6);
});

test('sem cartão (CRM sem lead): conta por CONVERSA (o telefone dela) — a 2ª recusa passa a conversa; outra conversa não herda a conta', async () => {
  const semLead = (fone: string, hora: string) => {
    foneDoCadastro = fone.replace(/\D/g, ''); // o cadastro é da dona do telefone da conversa (senão a trava «cadastro de outra pessoa» recusa antes)
    return (buildAgendarConsulta({ unit: atual, recorder, kommo, telefoneDaConversa: fone }) as unknown as Func).func({ idClient: ANA, data: DIA, hora, diaConfirmado: true, formaPagamento: 'na_clinica' });
  };
  assert.match(await semLead('5594988880001', '10:00'), /Chame consultar_horarios/);
  assert.match(await semLead('5594977770002', '10:00'), /Chame consultar_horarios/, 'outra conversa: é a 1ª dela');
  // o MESMO telefone da 1ª conversa (mesmos 8 últimos dígitos, com o 9 ou sem): é a 2ª
  const r = await semLead('+55 94 98888-0001', '11:00');
  assert.match(r, /A clínica recusou DE NOVO/);
});

test('agenda pausada pela recepção (consultar_horarios), DENTRO: não cita a equipe, não promete retorno e não manda pausar a IA', async () => {
  atual = { ...dentro, spineAiPaused: true, spinePausedReason: 'obra na clínica' } as unknown as Unit;
  const r = await (buildConsultarHorarios({ unit: atual, recorder }) as unknown as Func).func({ data: DIA });
  assert.match(r, /^AGENDAMENTO PAUSADO pela recepção \(obra na clínica\)\. NÃO ofereça nenhum horário\./);
  assert.match(r, /por enquanto você não consegue ver horários/);
  assert.match(r, /NÃO use pausar_ia por causa disso/);
  assert.doesNotMatch(r.replace(/NÃO use pausar_ia[^;]*;/, '').replace('sem citar a equipe', ''), /equipe|em seguida|em instantes|passe a conversa/i);
  assert.doesNotMatch(r, PROMESSA);
});

test('agenda pausada pela recepção, FORA (Salto): o texto de antes, palavra por palavra', async () => {
  atual = { ...fora, spineAiPaused: true, spinePausedReason: null } as unknown as Unit;
  const r = await (buildConsultarHorarios({ unit: atual, recorder }) as unknown as Func).func({ data: DIA });
  assert.equal(r, 'AGENDAMENTO PAUSADO pela recepção. NÃO ofereça nenhum horário. Diga ao paciente que houve uma intercorrência na agenda e que você retorna em instantes com os horários — sem prometer dia nem hora.');
});
