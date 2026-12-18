/**
 * Demonstração: o horário DESMARCADO volta a ser oferecido (marcar, desmarcar e pedir de novo não pode virar «não tenho horário»).
 * A franquia devolve o desmarcado (57) e a grade o marca «incerto»; nas clínicas de verdade só a sondagem o libera. Na demonstração a sondagem é desligada
 * (a franquia de mentira já recusa horário ocupado ao agendar), então `consultar_horarios` oferece o «incerto» direto. Aqui: ferramenta real + franquia de mentira real (memória no lugar da tabela).
 */
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const { prisma } = await import('../lib/prisma.js');
const { SpineService } = await import('../services/spine.service.js');
const { buildConsultarHorarios } = await import('./agenda-tools.js');
const { agoraLocalISO } = await import('./consulta-que-passou.js');
const { feriadoNacional } = await import('../lib/feriados.js');
const { _depsDoCacheParaTeste, depositoNaMemoria } = await import('../lib/cache-agenda.js');
const { _semearCrmParaTeste } = await import('../lib/crm-compartilhado.js');
const { _usarRepositorioDemo, ocupadoInventado } = await import('../lib/agenda-demo.js');
const U = await import('../lib/chatwoot-unidades.js');

const SLUG = 'demo-hortolandia';
const TZ = 'America/Sao_Paulo';

const unidade = {
  id: 'u-demo',
  slug: SLUG,
  name: 'Doutor Hérnia Hortolândia (demonstração)',
  spineEnabled: true,
  spineToken: 'demo-sem-franquia',
  spineBaseUrl: 'https://agenda-demonstracao.invalid',
  spineAiPaused: false,
  spineBookingRequiresPayment: false,
  spineTimezone: TZ,
  businessHoursTimezone: TZ,
  spineAgendaStart: '08:00',
  spineAgendaEnd: '18:00',
  spineLunchStart: '12:00',
  spineLunchEnd: '13:00',
  spineAgendaDays: [0, 1, 2, 3, 4, 5, 6],
  spineSlotMinutes: 30,
  spineDayHours: null,
  spineStaffPorTurno: null,
} as never;

const DEMO = {
  slug: SLUG,
  contaId: 2,
  subdominio: 'demo',
  prefixoModelos: 'demo_',
  usuarioCelularId: 12,
  gerenteId: 9,
  metaAgendamentosDia: 5,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'DEMO',
  dadosModelos: { nome: 'Doutor Hérnia Hortolândia', cidade: 'Hortolândia', endereco: 'Centro, Hortolândia/SP', mapa: 'https://maps.example/demo', demo: true as const },
  caixas: [{ id: 6, tipo: 'evolution' as const, instanciaEvolution: 'demo-hortolandia' }],
};

Object.defineProperty(prisma, 'unit', { value: { findUnique: async () => unidade }, configurable: true });
Object.defineProperty(prisma, 'spineLeadLink', { value: { findFirst: async () => null, findUnique: async () => null, upsert: async () => ({}) }, configurable: true });
Object.defineProperty(prisma, 'agendaBlock', { value: { findMany: async () => [] }, configurable: true });
Object.defineProperty(prisma, 'conversation', { value: { updateMany: async () => ({ count: 0 }) }, configurable: true });

function memoria() {
  const linhas: Array<{ id: number; unitId: string; tipo: string; dados: Record<string, unknown>; criadoEm: Date }> = [];
  let n = 0;
  return {
    async listar(unitId: string, tipo: string) {
      return linhas.filter((l) => l.unitId === unitId && l.tipo === tipo) as never;
    },
    async achar(unitId: string, tipo: string, id: number) {
      return (linhas.find((l) => l.unitId === unitId && l.tipo === tipo && l.id === id) ?? null) as never;
    },
    async criar(unitId: string, tipo: string, dados: Record<string, unknown>) {
      const l = { id: ++n, unitId, tipo, dados, criadoEm: new Date() };
      linhas.push(l);
      return l as never;
    },
    async atualizar(unitId: string, id: number, dados: Record<string, unknown>) {
      const l = linhas.find((x) => x.unitId === unitId && x.id === id);
      if (l) l.dados = dados;
    },
  };
}

function diaDeTeste(): string {
  let t = Date.now() + 5 * 86_400_000;
  while (feriadoNacional(agoraLocalISO(TZ, new Date(t)).slice(0, 10))) t += 86_400_000;
  return agoraLocalISO(TZ, new Date(t)).slice(0, 10);
}
const DIA = diaDeTeste();

const recorder = { traceId: 'trace-demo', step: async () => undefined } as never;
const consultar = async (data = DIA): Promise<string[]> => {
  const texto = await (buildConsultarHorarios({ unit: unidade, recorder, estado: { consultou: false } }) as unknown as { func: (a: unknown) => Promise<string> }).func({ data, leadId: 1 });
  return /\(\d{4}-\d{2}-\d{2}\): ([\d:, ]+)\./.exec(texto)?.[1].split(', ') ?? [];
};

beforeEach(() => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, DEMO as never]);
  _usarRepositorioDemo(memoria() as never);
  _depsDoCacheParaTeste({ deposito: depositoNaMemoria(), env: {}, registrar: () => undefined });
  _semearCrmParaTeste([]);
});
after(() => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  _usarRepositorioDemo(undefined);
  _depsDoCacheParaTeste();
});

test('DEMONSTRAÇÃO: marcar → desmarcar → pedir de novo: o MESMO horário é oferecido outra vez (a sondagem desligada não pode esconder o desmarcado)', async () => {
  const unit = { slug: SLUG, spineTimezone: TZ };
  const antes = await consultar();
  assert.ok(antes.length > 0, 'a agenda de mentira tem horário livre');
  const hora = antes[0]!;
  const idClient = (await SpineService.createClient(unit as never, { name: 'Suze da Demonstracao', whatsapp: '19999990030', idSource: 22 })).data!.idClient!;
  const marcado = await SpineService.createSchedule(unit as never, { idClient, dateAttendanceLocal: `${DIA}T${hora}:00`, idCategory: 1 });
  assert.equal(marcado.ok, true, marcado.error);
  const durante = await consultar();
  assert.ok(!durante.includes(hora), `${hora} marcado não é oferecido (${durante.join(',')})`);
  assert.equal((await SpineService.cancelSchedule(unit as never, marcado.data!.idSchedule!)).ok, true);
  const depois = await consultar();
  assert.ok(depois.includes(hora), `${hora} desmarcado volta a ser oferecido (${depois.join(',')})`);
});

test('o desmarcado em turno SEM outro atendimento também volta (a regra «turno com atendimento» é da sondagem, que a demonstração não usa)', async () => {
  const unit = { slug: SLUG, spineTimezone: TZ };
  // um dia sem nenhum «ocupado» inventado na tarde: procura-se um dia assim para o teste ser determinístico
  let dia = DIA;
  for (let i = 0; i < 40; i++) {
    const tardeVazia = Array.from({ length: 10 }, (_, k) => `${String(13 + Math.floor(k / 2)).padStart(2, '0')}:${k % 2 ? '30' : '00'}`).every((h) => !ocupadoInventado(SLUG, dia, h));
    if (tardeVazia && !feriadoNacional(dia)) break;
    dia = agoraLocalISO(TZ, new Date(Date.parse(`${dia}T12:00:00Z`) + 86_400_000)).slice(0, 10);
  }
  const antes = await consultar(dia);
  const tarde = antes.find((h) => h >= '14:00');
  if (!tarde) return; // sem dia assim no período: o primeiro teste já cobre o caso comum
  const idClient = (await SpineService.createClient(unit as never, { name: 'Outra Pessoa Demo', whatsapp: '19999990031', idSource: 22 })).data!.idClient!;
  const m = await SpineService.createSchedule(unit as never, { idClient, dateAttendanceLocal: `${dia}T${tarde}:00`, idCategory: 1 });
  assert.equal(m.ok, true, m.error);
  await SpineService.cancelSchedule(unit as never, m.data!.idSchedule!);
  assert.ok((await consultar(dia)).includes(tarde));
});
