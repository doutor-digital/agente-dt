/**
 * A franquia de mentira da clínica de demonstração: a Sofia agenda por `SpineService` (o MESMO código de sempre) e, na unidade `demo: true`, o fim da linha é a tabela de mentira.
 * Prova: horários plausíveis nos próximos dias úteis, agendar/cancelar/confirmar gravam só na memória da demonstração, conflito e passado recusam, e o isolamento (uma unidade de
 * verdade com token NUNCA cai na franquia de mentira; a de mentira NUNCA abre conexão de rede).
 */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { aplicarConfigs, ehUnidadeDemo, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { _usarRepositorioDemo, ID_BASE_DEMO, ocupadoInventado, PERCENTUAL_OCUPADO, type RegistroDemo, type RepositorioDemo, type TipoDeRegistro } from './agenda-demo.js';
import { SpineService } from '../services/spine.service.js';

const DEMO: ConfigChatwootUnidade = {
  slug: 'demo-hortolandia',
  contaId: 2,
  subdominio: 'demo',
  prefixoModelos: 'demo_',
  usuarioCelularId: 12,
  gerenteId: 9,
  metaAgendamentosDia: 5,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'DEMO',
  dadosModelos: { nome: 'Doutor Hérnia Hortolândia (demonstração)', cidade: 'Hortolândia', endereco: 'Centro, Hortolândia/SP', mapa: 'https://maps.example/demo', demo: true, demoProfissional: 'Dr. Rafael Moura' },
  caixas: [{ id: 6, tipo: 'evolution', instanciaEvolution: 'demo-hortolandia' }],
};

/** Memória no lugar da tabela. `unit_id` é respeitado como no banco. */
function memoria(): RepositorioDemo & { linhas: Array<RegistroDemo & { unitId: string }> } {
  const linhas: Array<RegistroDemo & { unitId: string }> = [];
  let n = 0;
  return {
    linhas,
    async listar(unitId, tipo) {
      return linhas.filter((l) => l.unitId === unitId && l.tipo === tipo);
    },
    async achar(unitId, tipo, id) {
      return linhas.find((l) => l.unitId === unitId && l.tipo === tipo && l.id === id) ?? null;
    },
    async criar(unitId, tipo: TipoDeRegistro, dados) {
      const l = { id: ++n, unitId, tipo, dados, criadoEm: new Date() };
      linhas.push(l);
      return l;
    },
    async atualizar(unitId, id, dados) {
      const l = linhas.find((x) => x.unitId === unitId && x.id === id);
      if (l) l.dados = dados;
    },
  };
}

const unitDemo = { slug: 'demo-hortolandia', spineBaseUrl: 'https://agenda-demonstracao.invalid', spineToken: 'demo-sem-franquia', spineTimezone: 'America/Sao_Paulo' };

let repo: ReturnType<typeof memoria>;
beforeEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS, DEMO]);
  repo = memoria();
  _usarRepositorioDemo(repo);
});
afterEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  _usarRepositorioDemo(undefined);
});

/** Próxima quarta-feira (dia útil) pelo menos 3 dias à frente. */
function diaUtilAdiante(): string {
  const d = new Date(Date.now() + 3 * 86_400_000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** um horário cheio de `LIVRES` sem «ocupado» inventado nele nem nas meias-horas vizinhas (o teste da corrida marca nele) */
const LIVRES = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00', '17:00'];
function livreSemVizinho(dia: string): string | undefined {
  return LIVRES.find((h) => !ocupadoInventado('demo-hortolandia', dia, h) && !ocupadoInventado('demo-hortolandia', dia, `${String(Number(h.slice(0, 2)) - 1).padStart(2, '0')}:30`) && !ocupadoInventado('demo-hortolandia', dia, `${h.slice(0, 2)}:30`));
}

/** o 1º dia útil a partir de `diaUtilAdiante()` em que algum horário de `horas` sai «ocupado» inventado E ainda sobra um livre sem vizinho ocupado (nem todo dia tem: 24/12/2026 não tinha ocupado e quebrou o deploy) */
function diaUtilComOcupado(horas: string[]): string {
  const d = new Date(`${diaUtilAdiante()}T12:00:00Z`);
  for (let i = 0; i < 60; i++) {
    const dia = d.toISOString().slice(0, 10);
    if (![0, 6].includes(d.getUTCDay()) && horas.some((h) => ocupadoInventado('demo-hortolandia', dia, h)) && livreSemVizinho(dia)) return dia;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  throw new Error('nenhum dia útil com horário ocupado em 60 dias');
}

test('a unidade só é demonstração com a chave explícita `demo: true` (texto «true» ou outra unidade não liga)', () => {
  assert.equal(ehUnidadeDemo('demo-hortolandia'), true);
  assert.equal(ehUnidadeDemo('doutor-hernia-parauapebas'), false);
  assert.equal(ehUnidadeDemo('nao-existe'), false);
  assert.equal(ehUnidadeDemo(undefined), false);
  aplicarConfigs([SEMENTE_PARAUAPEBAS, { ...DEMO, dadosModelos: { ...DEMO.dadosModelos, demo: 'true' as never } }]);
  assert.equal(ehUnidadeDemo('demo-hortolandia'), false);
});

test('buscar horários: dias úteis plausíveis (nem tudo livre, nem tudo ocupado), sempre o mesmo resultado para o mesmo dia', async () => {
  const dia = diaUtilAdiante();
  const a = await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia });
  const b = await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia });
  assert.equal(a.ok, true);
  assert.deepEqual(a.data?.schedules.map((s) => s.timeLocal), b.data?.schedules.map((s) => s.timeLocal), 'determinístico');
  const ocupados = a.data!.schedules.length;
  assert.ok(ocupados > 0 && ocupados < 24, `ocupados plausíveis (${ocupados} de 24 horários)`);
  assert.ok(a.data!.schedules.every((s) => s.dayLocal === dia && s.isBusy));
  // na faixa de dias úteis a proporção fica perto do percentual definido
  let total = 0;
  let busy = 0;
  for (let i = 0; i < 20; i++) {
    const d = new Date(Date.UTC(2027, 0, 4 + i)).toISOString().slice(0, 10);
    if ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) continue;
    for (let m = 7 * 60; m < 19 * 60; m += 30) {
      total++;
      if (ocupadoInventado('demo-hortolandia', d, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)) busy++;
    }
  }
  assert.ok(Math.abs((busy / total) * 100 - PERCENTUAL_OCUPADO) < 8, `proporção ocupada ${((busy / total) * 100).toFixed(1)}%`);
});

test('cadastrar paciente, agendar, ver na agenda, cancelar: tudo na memória da demonstração, com id de demonstração', async () => {
  const dia = diaUtilAdiante();
  const livre = ['09:00', '10:00', '14:00', '15:30', '16:00'].find((h) => !ocupadoInventado('demo-hortolandia', dia, h))!;
  const p = await SpineService.createClient(unitDemo, { name: 'Marcos Paulo Teste', whatsapp: '19999990001', idSource: 22, addressCity: 'Hortolândia', addressUf: 'SP' });
  assert.equal(p.ok, true);
  const idClient = p.data!.idClient!;
  assert.ok(idClient > ID_BASE_DEMO, 'id de demonstração');
  // buscar pelo nome e ficha completa
  const achado = await SpineService.searchClients(unitDemo, 'marcos');
  assert.equal(achado.data?.clients.length, 1);
  assert.equal(achado.data?.clients[0]?.idClient, idClient);
  const m = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 });
  assert.equal(m.ok, true, m.error);
  const idSchedule = m.data!.idSchedule!;
  // aparece na agenda do dia e na ficha do paciente
  const agenda = await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia });
  const naAgenda = agenda.data!.schedules.find((s) => s.idSchedule === idSchedule);
  assert.equal(naAgenda?.timeLocal, livre);
  assert.equal(naAgenda?.clientName, 'Marcos Paulo Teste');
  assert.equal(naAgenda?.statusName, 'Agendado');
  const ficha = await SpineService.getClient(unitDemo, idClient);
  assert.equal(ficha.data?.client?.schedules.length, 1);
  assert.equal(ficha.data?.client?.schedules[0]?.timeLocal, livre);
  // o mesmo horário não marca duas vezes
  const outra = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 });
  assert.equal(outra.ok, false);
  assert.match(String(outra.error), /^409/);
  // confirmar presença e depois cancelar: o horário volta a ficar livre
  assert.equal((await SpineService.confirmSchedule(unitDemo, idSchedule)).ok, true);
  assert.equal((await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia })).data!.schedules.find((s) => s.idSchedule === idSchedule)?.statusName, 'Confirmado');
  assert.equal((await SpineService.cancelSchedule(unitDemo, idSchedule)).ok, true);
  // como a franquia de verdade: o desmarcado CONTINUA na busca (status 57, «Desmarcado», não ocupa) e na ficha — é assim que o cartão deixa de ser «Agendado»
  const depois = (await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia })).data!.schedules.find((s) => s.idSchedule === idSchedule);
  assert.equal(depois?.idStatus, 57);
  assert.equal(depois?.statusName, 'Desmarcado');
  assert.equal(depois?.isBusy, false);
  assert.equal((await SpineService.getClient(unitDemo, idClient)).data?.client?.schedules.find((s) => s.idSchedule === idSchedule)?.idStatus, 57);
  assert.equal((await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 })).ok, true, 'o desmarcado libera o horário para uma consulta nova');
});

test('horário no passado, horário ocupado de mentira e agendamento que cruza outro são recusados como a franquia recusa', async () => {
  const dia = diaUtilAdiante();
  const idClient = (await SpineService.createClient(unitDemo, { name: 'Paciente do Conflito', whatsapp: '19999990009', idSource: 22 })).data!.idClient!;
  const passado = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: '2020-01-06T10:00:00', idCategory: 1 });
  assert.equal(passado.ok, false);
  assert.match(String(passado.error), /^422/);
  const ocupado = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '14:00', '14:30', '15:00'].find((h) => ocupadoInventado('demo-hortolandia', dia, h))!;
  const r = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${ocupado}:00`, idCategory: 1 });
  assert.equal(r.ok, false);
  assert.equal((await import('../services/spine.service.js')).recusaCertaDaFranquia(r.error), true, 'o 409 é recusa certa (a Sofia sabe que NÃO marcou)');
  const livre = ['09:00', '10:00', '11:00', '14:00', '16:00'].find((h) => !ocupadoInventado('demo-hortolandia', dia, h))!;
  const a = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 });
  assert.equal(a.ok, true);
  const cruza = `${String(Number(livre.slice(0, 2))).padStart(2, '0')}:15`;
  const c = await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${cruza}:00`, idCategory: 1 });
  assert.equal(c.ok, false, 'consulta de 30 min que cruza outra é recusada');
});

test('lead convertido em paciente, origens e tipos de consulta respondem no formato de sempre', async () => {
  const lead = await SpineService.createLead(unitDemo, { name: 'Lead Teste', whatsapp: '19999990002', description: 'demo', idSource: 22 });
  assert.equal(lead.ok, true);
  assert.ok(lead.data!.idLead! > ID_BASE_DEMO);
  const conv = await SpineService.convertLead(unitDemo, { idLead: lead.data!.idLead!, name: 'Lead Teste', idSource: 22, whatsapp: '19999990002' });
  assert.equal(conv.ok, true);
  assert.equal((await SpineService.listarOrigens(unitDemo)).data?.origens.some((o) => o.name === 'IA SOFIA'), true);
  assert.equal((await SpineService.listarCategoriasDeAgenda(unitDemo)).data?.categorias[0]?.name, 'Avaliação');
  assert.equal((await SpineService.ping(unitDemo)).ok, true);
  assert.equal((await SpineService.searchTreatments(unitDemo)).data?.treatments.length, 0);
});

test('a demonstração NUNCA abre conexão de rede: axios.create nem é chamado', async () => {
  const original = axios.create;
  let criou = 0;
  (axios as unknown as { create: unknown }).create = (...a: unknown[]) => {
    criou++;
    return (original as (...x: unknown[]) => unknown)(...a);
  };
  try {
    const dia = diaUtilAdiante();
    await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia });
    await SpineService.createClient(unitDemo, { name: 'Sem Rede', whatsapp: '19999990003', idSource: 22 });
    assert.equal(criou, 0);
  } finally {
    (axios as unknown as { create: unknown }).create = original;
  }
});

test('ISOLAMENTO: unidade de verdade com token não cai na franquia de mentira (e nada fica gravado na tabela da demonstração)', async () => {
  const real = { slug: 'doutor-hernia-parauapebas', spineBaseUrl: 'http://127.0.0.1:1', spineToken: 'token-de-verdade', spineTimezone: 'America/Sao_Paulo' };
  const dia = diaUtilAdiante();
  const r = await SpineService.searchSchedules(real, { initialDate: dia, endDate: dia });
  assert.equal(r.ok, false, 'foi à rede de verdade (e falhou: porta fechada), não à mentira');
  const c = await SpineService.createClient(real, { name: 'Paciente Real', whatsapp: '19999990004', idSource: 20 });
  assert.equal(c.ok, false);
  assert.equal(repo.linhas.length, 0, 'nada gravado na franquia de mentira');
  // a franquia de mentira que NÃO foi reconhecida (slug de outra unidade com a URL `.invalid`, configuração fora do ar): recusa na hora, sem DNS e sem rede
  const original = axios.create;
  let criou = 0;
  (axios as unknown as { create: unknown }).create = (...a: unknown[]) => {
    criou++;
    return (original as (...x: unknown[]) => unknown)(...a);
  };
  try {
    const naoReconhecida = { slug: 'demo-nao-configurada', spineBaseUrl: 'https://agenda-demonstracao.invalid', spineToken: 'demo-sem-franquia', spineTimezone: 'America/Sao_Paulo' };
    const x = await SpineService.searchSchedules(naoReconhecida, { initialDate: dia, endDate: dia });
    assert.equal(x.ok, false);
    assert.match(String(x.error), /sem token/);
    assert.equal(criou, 0, 'nem criou cliente HTTP');
  } finally {
    (axios as unknown as { create: unknown }).create = original;
  }
});

test('duas unidades de demonstração não enxergam os registros uma da outra', async () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS, DEMO, { ...DEMO, slug: 'demo-outra', caixas: [{ id: 7, tipo: 'evolution', instanciaEvolution: 'demo-outra' }], prefixoModelos: 'dem2_' }]);
  const outra = { ...unitDemo, slug: 'demo-outra' };
  await SpineService.createClient(unitDemo, { name: 'Paciente da Primeira', whatsapp: '19999990005', idSource: 22 });
  assert.equal((await SpineService.searchClients(outra, 'primeira')).data?.clients.length, 0);
  assert.equal((await SpineService.searchClients(unitDemo, 'primeira')).data?.clients.length, 1);
});

test('agendar paciente que não existe é recusado (422) e confirmação tardia de consulta cancelada não a ressuscita', async () => {
  const dia = diaUtilAdiante();
  const livre = ['09:00', '10:00', '11:00', '14:00', '16:00'].find((h) => !ocupadoInventado('demo-hortolandia', dia, h))!;
  const semPaciente = await SpineService.createSchedule(unitDemo, { idClient: ID_BASE_DEMO + 777, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 });
  assert.equal(semPaciente.ok, false);
  assert.match(String(semPaciente.error), /^422/);
  const idClient = (await SpineService.createClient(unitDemo, { name: 'Paciente Confirma', whatsapp: '19999990010', idSource: 22 })).data!.idClient!;
  const idSchedule = (await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 })).data!.idSchedule!;
  await SpineService.cancelSchedule(unitDemo, idSchedule);
  const tarde = await SpineService.confirmSchedule(unitDemo, idSchedule);
  assert.equal(tarde.ok, false);
  assert.match(String(tarde.error), /^409/);
});

test('horário fora da grade que encosta num «ocupado» inventado também é recusado; dois pedidos ao mesmo tempo marcam um só', async () => {
  const dia = diaUtilComOcupado(['09:00', '10:00', '11:00', '14:00', '15:00', '16:00']);
  const idClient = (await SpineService.createClient(unitDemo, { name: 'Paciente Corrida', whatsapp: '19999990011', idSource: 22 })).data!.idClient!;
  const ocupado = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'].find((h) => ocupadoInventado('demo-hortolandia', dia, h))!;
  const quinze = `${ocupado.slice(0, 2)}:15`;
  assert.equal((await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${quinze}:00`, idCategory: 1 })).ok, false, '09:15 cruza o 09:00 ocupado');
  const livre = livreSemVizinho(dia)!;
  const corrida = await Promise.all([1, 2, 3].map(() => SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 })));
  assert.equal(corrida.filter((r) => r.ok).length, 1, 'só um ganha o horário');
  assert.equal(repo.linhas.filter((l) => l.tipo === 'agendamento').length, 1);
});

test('CICLO: agendar → desmarcar → a busca devolve o 57 → o worker da agenda grava «Desmarcado» no cartão (e a consulta nova volta a valer)', async () => {
  const { casar } = await import('./chatwoot-agenda.js');
  const dia = diaUtilAdiante();
  const hoje = new Date().toISOString().slice(0, 10);
  const livre = ['09:00', '10:00', '11:00', '14:00', '16:00'].find((h) => !ocupadoInventado('demo-hortolandia', dia, h))!;
  const idClient = (await SpineService.createClient(unitDemo, { name: 'Suze da Demonstracao', whatsapp: '19999990020', idSource: 22 })).data!.idClient!;
  const idSchedule = (await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 })).data!.idSchedule!;
  const conversa = { id: 7, telefone: '+5519999990020', attrs: { etapa: 'Agendado', data_consulta: dia, hora_consulta: livre, situacao_consulta: 'Agendado', categoria_consulta: 'Avaliação', qualificacao: 'Quente' } as Record<string, unknown>, atividade: 1 };
  const agenda = async () => (await SpineService.searchSchedules(unitDemo, { initialDate: hoje, endDate: dia })).data!.schedules;
  const clientes = (await SpineService.searchClients(unitDemo, 'Suze')).data!.clients;
  const whats = (nome: string) => clientes.filter((c) => String(c.name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') === nome).map((c) => String(c.whatsapp).replace(/\D/g, ''));
  // de pé: o cartão já está certo, nada a mudar
  assert.deepEqual(casar(await agenda(), [conversa], whats, hoje).filter((x) => x.conversa.id === 7).map((x) => x.muda.situacao_consulta), []);
  await SpineService.cancelSchedule(unitDemo, idSchedule);
  const depois = casar(await agenda(), [conversa], whats, hoje).filter((x) => x.conversa.id === 7);
  assert.equal(depois.length, 1, 'o worker enxerga a consulta desmarcada');
  assert.equal(depois[0]!.muda.situacao_consulta, 'Desmarcado');
  assert.equal(depois[0]!.muda.etapa, undefined, 'a etapa não é mexida (só a situação)');
  // marcou de novo: a consulta de pé volta a valer
  const nova = (await SpineService.createSchedule(unitDemo, { idClient, dateAttendanceLocal: `${dia}T${livre}:00`, idCategory: 1 })).data!.idSchedule!;
  assert.notEqual(nova, idSchedule);
  const voltou = casar(await agenda(), [{ ...conversa, attrs: { ...conversa.attrs, situacao_consulta: 'Desmarcado' } }], whats, hoje).filter((x) => x.conversa.id === 7);
  assert.equal(voltou[0]?.muda.situacao_consulta, 'Agendado');
});

test('sábado e domingo não têm «ocupados» inventados; o id de um «ocupado» não muda com o período pedido; quem atende vem da configuração da unidade', async () => {
  assert.equal(ocupadoInventado('demo-hortolandia', '2027-01-09', '09:00'), false, 'sábado');
  assert.equal(ocupadoInventado('demo-hortolandia', '2027-01-10', '09:00'), false, 'domingo');
  const dia = diaUtilAdiante();
  const so = (await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia })).data!.schedules;
  const largo = (await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: new Date(Date.parse(`${dia}T00:00:00Z`) + 5 * 86_400_000).toISOString().slice(0, 10) })).data!.schedules;
  for (const x of so) assert.equal(largo.find((y) => y.timeLocal === x.timeLocal && y.dayLocal === x.dayLocal)?.idSchedule, x.idSchedule, 'mesmo id em qualquer período');
  assert.ok(so.every((x) => x.physicalTherapist === 'Dr. Rafael Moura'), 'o profissional é o da configuração da unidade');
  aplicarConfigs([SEMENTE_PARAUAPEBAS, { ...DEMO, dadosModelos: { ...DEMO.dadosModelos, demoProfissional: 'Dra. Outra Pessoa' } }]);
  assert.ok((await SpineService.searchSchedules(unitDemo, { initialDate: dia, endDate: dia })).data!.schedules.every((x) => x.physicalTherapist === 'Dra. Outra Pessoa'));
});
