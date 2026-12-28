/**
 * `agendar_consulta` com a agenda PAUSADA pela recepção, nos três lugares que respondem isso: o Kommo (`agenda-tools.ts`), o seco do CRM (`chatwoot-sofia.ts`, ver o teste em
 * `chatwoot-sofia.test.ts`) e o simulador (`simulacao/ferramentas-simuladas.ts`). Revisão do sênior no #884: UM caminho só — sem citar a equipe (a trava da promessa do CRM mandaria
 * `pausar_ia`), sem promessa de retorno e sem pausar a IA —, igual nos três; fora das 17 unidades da regra, o texto de antes, palavra por palavra.
 *
 * Mutação que estes testes têm de pegar: voltar qualquer dos três à frase antiga («a equipe confirma o horário em seguida»), citar a equipe, ou ler a unidade errada.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import type { TraceRecorder } from './trace-recorder.js';
import { buildAgendarConsulta, buildAgendaTools } from './agenda-tools.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import { feriadoNacional } from '../lib/feriados.js';
import { _depsDoCacheParaTeste, depositoNaMemoria } from '../lib/cache-agenda.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { _semearCrmParaTeste } from '../lib/crm-compartilhado.js';
import { ID_CLIENT_DA_SIMULACAO, novoEstadoDoMundo, simularFerramentas } from '../simulacao/ferramentas-simuladas.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const TZ = 'America/Sao_Paulo';
const base = {
  spineEnabled: true,
  spineToken: 'tok',
  spineAiPaused: true,
  spinePausedReason: null,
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
Object.defineProperty(prisma, 'leadFieldRule', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { updateMany: async () => ({ count: 1 }), findFirst: async () => null, findUnique: async () => null }, configurable: true });

const recorder = { traceId: 't-pausada', step: async () => undefined } as unknown as TraceRecorder;
type Func = { func: (a: unknown) => Promise<string> };

beforeEach(() => {
  atual = dentro;
  _depsDoCacheParaTeste({ deposito: depositoNaMemoria(), env: {}, registrar: () => undefined });
  _semearCrmParaTeste([]);
  _semearParaTeste([]);
});

const ANTES =
  'AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que houve uma intercorrência na agenda e que a equipe confirma o horário em seguida. NÃO diga que está agendado.';
const PEDIDO = { idClient: ID_CLIENT_DA_SIMULACAO, data: DIA, hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica', leadId: 4984700 };

const noKommo = (): Promise<string> => (buildAgendarConsulta({ unit: atual, recorder }) as unknown as Func).func(PEDIDO);

async function noSimulador(unit: Unit): Promise<string> {
  const estado = novoEstadoDoMundo();
  estado.idClient = ID_CLIENT_DA_SIMULACAO;
  estado.horariosOferecidos.add(`${DIA} 09:00`);
  const tools = simularFerramentas({ tools: buildAgendaTools({ unit, recorder, estado: { consultou: false }, semSondagem: true, semGravar: true }), unit, recorder, estado, chamadas: [] });
  const agendar = tools.find((t) => t.name === 'agendar_consulta') as unknown as Func;
  return agendar.func(PEDIDO);
}

const esperada = (slug: string): string => `AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que ${fraseDaUnidade(slug, 'agendar-agenda-pausada')}NÃO diga que está agendado.`;

test('Kommo, DENTRO da regra: não cita a equipe, não promete retorno e não manda pausar a IA (a trava da promessa do CRM nem dispararia)', async () => {
  const r = await noKommo();
  assert.equal(r, esperada('doutor-hernia-balsas'));
  assert.match(r, /por enquanto você não consegue marcar/);
  assert.match(r, /NÃO use pausar_ia por causa disso/);
  // as ordens ao modelo («sem citar a equipe», «NÃO use pausar_ia») podem nomear o que proíbem; o resto do texto, não
  assert.doesNotMatch(r.replace(/NÃO use pausar_ia[^.]*\./, '').replace('sem citar a equipe', ''), /equipe|em seguida|em instantes|passe a conversa/i);
});

test('simulador, DENTRO da regra: o MESMO texto da produção (o simulador ensaia o que o paciente receberia)', async () => {
  assert.equal(await noSimulador(dentro), await noKommo());
});

test('FORA da regra (Salto): o texto de antes, palavra por palavra, no Kommo e no simulador', async () => {
  atual = fora;
  assert.equal(await noKommo(), ANTES);
  assert.equal(await noSimulador(fora), ANTES);
});
