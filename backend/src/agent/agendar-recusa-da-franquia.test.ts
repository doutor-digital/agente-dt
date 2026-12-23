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
let criadas = 0;
let tarefas: string[] = [];
const spine = SpineService as unknown as Record<string, unknown>;
spine.searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
spine.searchClients = async () => ({ ok: true, data: { clients: [{ idClient: ANA, name: 'Ana Christina Souza', whatsapp: FONE }] } });
spine.getClient = async () => ({ ok: true, data: { client: { idClient: ANA, name: 'Ana Christina Souza', whatsapp: FONE, schedules: [] } } });
spine.createSchedule = async () => {
  criadas++;
  return franquiaRecusa ? { ok: false, error: 'horário ocupado' } : { ok: true, data: { idSchedule: 9000 } };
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

test('DENTRO: a 1ª recusa da franquia manda consultar de novo e oferecer OUTRO horário — sem promessa, sem pausar, sem tarefa', async () => {
  const r = await pedir('10:00');
  assert.match(r, /^Não consegui marcar às 10:00 \(horário ocupado\)\./);
  assert.match(r, /Chame consultar_horarios/);
  assert.match(r, /ofereça OUTRO horário/);
  assert.match(r, /NÃO passe a conversa para a equipe por causa desta recusa/);
  assert.doesNotMatch(r, PROMESSA);
  assert.doesNotMatch(r, /pausar_ia\)/);
  assert.deepEqual(tarefas, [], 'a equipe só é avisada na 2ª');
});

test('DENTRO: a 2ª recusa seguida passa a conversa e abre a tarefa para a equipe (como «agenda sem conferir»)', async () => {
  await pedir('10:00');
  const r = await pedir('11:00');
  assert.match(r, /A clínica recusou DE NOVO/);
  assert.match(r, /pausar_ia/);
  assert.match(r, /sem prometer retorno nem prazo/);
  assert.doesNotMatch(r, PROMESSA);
  assert.doesNotMatch(r, /Chame consultar_horarios/);
  assert.equal(tarefas.length, 1);
  assert.match(tarefas[0], /CONFERIR HORÁRIO/);
  assert.match(tarefas[0], /DUAS VEZES seguidas/);
  assert.ok(tarefas[0].includes(`${DIA} 11:00`));
});

test('DENTRO: se o aviso à equipe não sai, a 2ª recusa NÃO promete retorno da equipe', async () => {
  await pedir('10:00');
  const semKommo = (buildAgendarConsulta({ unit: atual, recorder }) as unknown as Func).func({ idClient: ANA, data: DIA, hora: '11:00', diaConfirmado: true, formaPagamento: 'na_clinica', leadId: LEAD });
  const r = await semKommo;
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

test('FORA (Salto): o texto de antes nas duas recusas, e NENHUMA tarefa nova', async () => {
  atual = fora;
  const ANTES = 'Não consegui marcar às 10:00 (horário ocupado). PARE AQUI: não chame agendar_consulta de novo neste turno e não tente outro horário agora. Responda ao paciente pedindo desculpas em UMA frase, sem termo técnico, diga que vai confirmar a melhor opção e que retorna em instantes. No próximo turno você consulta de novo.';
  assert.equal(await pedir('10:00'), ANTES);
  assert.equal(await pedir('10:00'), ANTES, 'a 2ª igual: fora da regra não há 2ª etapa');
  assert.deepEqual(tarefas, []);
  assert.equal(criadas, 2);
});

test('agenda pausada pela recepção, DENTRO: a equipe responde sobre o horário, NÃO manda pausar a IA e o resto segue', async () => {
  atual = { ...dentro, spineAiPaused: true, spinePausedReason: 'obra na clínica' } as unknown as Unit;
  const r = await (buildConsultarHorarios({ unit: atual, recorder }) as unknown as Func).func({ data: DIA });
  assert.match(r, /^AGENDAMENTO PAUSADO pela recepção \(obra na clínica\)\. NÃO ofereça nenhum horário\./);
  assert.match(r, /a equipe vai responder por aqui sobre o horário/);
  assert.match(r, /NÃO use pausar_ia por causa da agenda pausada/);
  assert.doesNotMatch(r, PROMESSA);
  assert.doesNotMatch(r, /passe a conversa/);
});

test('agenda pausada pela recepção, FORA (Salto): o texto de antes, palavra por palavra', async () => {
  atual = { ...fora, spineAiPaused: true, spinePausedReason: null } as unknown as Unit;
  const r = await (buildConsultarHorarios({ unit: atual, recorder }) as unknown as Func).func({ data: DIA });
  assert.equal(r, 'AGENDAMENTO PAUSADO pela recepção. NÃO ofereça nenhum horário. Diga ao paciente que houve uma intercorrência na agenda e que você retorna em instantes com os horários — sem prometer dia nem hora.');
});
