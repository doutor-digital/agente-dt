/**
 * «Cadastrar e agendar» — o adaptador da franquia: as listas de origem e de tipo vêm da API da franquia (nunca fixas), ficam 24 h em cache por unidade, as 6 pílulas são as mais usadas (BI)
 * ou as padrão quando o BI não responde (403), lista que falha NUNCA é guardada, e os dias oferecidos respeitam os dias de atendimento e os feriados nacionais.
 */
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { SpineService } = await import('../services/spine.service.js');
const { diasAbertos, listasDaFranquia, _esquecerListasDaFranquia, franquiaParaAgendar } = await import('./chatwoot-cadastrar-agendar-franquia.js');

const unit = { id: 'u-teste', slug: 'doutor-hernia-parauapebas', spineEnabled: true, spineToken: 'tok', spineTimezone: 'America/Sao_Paulo', spineAgendaDays: [1, 2, 3, 4, 5], clinicAddress: 'Rua Sem Nome, 1 (teste)', clinicMapUrl: 'https://maps.example/cadastro', professionalTitle: null } as unknown as Unit;

const ORIGENS = [{ idSource: 1, name: 'FACEBOOK' }, { idSource: 2, name: 'INSTAGRAM' }, { idSource: 3, name: 'WHATSAPP' }, { idSource: 4, name: 'GOOGLE' }, { idSource: 5, name: 'INDICAÇÃO' }, { idSource: 6, name: 'IA SOFIA' }, { idSource: 7, name: 'PANFLETO' }];
const CATEGORIAS = [{ idCategory: 1, name: 'Avaliação' }, { idCategory: 2, name: 'Reavaliação' }, { idCategory: 3, name: 'Retorno' }, { idCategory: 4, name: 'Retorno com exames' }, { idCategory: 5, name: 'Sessão' }];

afterEach(() => {
  mock.restoreAll();
  _esquecerListasDaFranquia();
});

function simular(o: { origens?: boolean; categorias?: boolean; bi?: 'ok' | '403' } = {}) {
  const n = { origens: 0, categorias: 0, bi: 0 };
  mock.method(SpineService, 'listarOrigens', async () => (n.origens++, o.origens === false ? { ok: false as const, error: 'fora' } : { ok: true as const, data: { origens: ORIGENS } }));
  mock.method(SpineService, 'listarCategoriasDeAgenda', async () => (n.categorias++, o.categorias === false ? { ok: false as const, error: 'fora' } : { ok: true as const, data: { categorias: CATEGORIAS } }));
  mock.method(SpineService, 'biLeadsSources', async () => (n.bi++, o.bi === '403' ? { ok: false as const, error: 'HTTP 403' } : { ok: true as const, data: { sources: [{ sourceName: 'PANFLETO', total: 50 }, { sourceName: 'FACEBOOK', total: 400 }], total: 450 } }));
  return n;
}

test('as listas vêm da franquia e as pílulas são as mais usadas do BI (completadas pelas padrão)', async () => {
  simular();
  const l = await listasDaFranquia(unit);
  assert.deepEqual(l.categorias.map((c) => c.name), ['Avaliação', 'Reavaliação', 'Retorno', 'Retorno com exames', 'Sessão']);
  assert.equal(l.pilulas.length, 6);
  assert.deepEqual(l.pilulas.slice(0, 2), ['FACEBOOK', 'PANFLETO'], 'BI primeiro, do mais para o menos usado');
});

test('sem permissão no BI (403): as pílulas caem na ordem padrão, a tela segue funcionando', async () => {
  simular({ bi: '403' });
  const l = await listasDaFranquia(unit);
  assert.deepEqual(l.pilulas, ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'GOOGLE', 'INDICAÇÃO', 'IA SOFIA']);
});

test('cache de 24 h por unidade: a segunda abertura não vai à franquia; passadas as 24 h, vai de novo', async () => {
  const n = simular();
  let agora = 1_000_000;
  await listasDaFranquia(unit, () => agora);
  await listasDaFranquia(unit, () => agora + 3600_000);
  assert.deepEqual(n, { origens: 1, categorias: 1, bi: 1 });
  await listasDaFranquia(unit, () => agora + 24 * 3600_000 + 1);
  assert.equal(n.origens, 2);
  // outra unidade tem a sua própria lista
  await listasDaFranquia({ ...unit, id: 'outra' } as Unit, () => agora);
  assert.equal(n.origens, 3);
  agora = 0;
});

test('lista que falha NÃO é guardada (nem vira «lista vazia»): a próxima abertura tenta de novo', async () => {
  let n = simular({ origens: false });
  await assert.rejects(() => listasDaFranquia(unit), /origens/);
  mock.restoreAll();
  n = simular();
  const l = await listasDaFranquia(unit);
  assert.equal(l.origens.length, 7);
  assert.equal(n.origens, 1);
  // lista vazia da franquia também é falha
  _esquecerListasDaFranquia();
  mock.restoreAll();
  mock.method(SpineService, 'listarOrigens', async () => ({ ok: true as const, data: { origens: [] } }));
  mock.method(SpineService, 'listarCategoriasDeAgenda', async () => ({ ok: true as const, data: { categorias: CATEGORIAS } }));
  mock.method(SpineService, 'biLeadsSources', async () => ({ ok: false as const, error: 'x' }));
  await assert.rejects(() => listasDaFranquia(unit), /lista vazia/);
});

test('abrir o cartão em dois lugares ao mesmo tempo faz UMA ida à franquia', async () => {
  const n = simular();
  await Promise.all([listasDaFranquia(unit), listasDaFranquia(unit), listasDaFranquia(unit)]);
  assert.equal(n.origens, 1);
});

test('dias oferecidos: só os dias em que a clínica atende e sem feriado nacional', () => {
  // segunda 14/12/2026 em diante; a clínica atende de seg a sex
  const dias = diasAbertos(unit, '2026-12-14', 6);
  assert.deepEqual(dias, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21']);
  // 25/12 é feriado nacional: não é oferecido
  const natal = diasAbertos(unit, '2026-12-23', 4);
  assert.ok(!natal.includes('2026-12-25'));
  assert.ok(natal.every((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())));
});

test('endereço e link do mapa: a configuração da unidade no CRM; sem ela, o cadastro da unidade; nunca um texto fixo', () => {
  // a unidade de Parauapebas tem configuração no CRM: vale a dela
  const doCrm = franquiaParaAgendar(unit).unidade();
  assert.match(doCrm.endereco ?? '', /Parauapebas/);
  assert.match(doCrm.mapa ?? '', /^https:\/\//);
  // uma unidade que o CRM não conhece: vale o cadastro dela
  const fora = { ...unit, slug: 'unidade-fora-do-crm' } as Unit;
  const u = franquiaParaAgendar(fora).unidade();
  assert.equal(u.endereco, 'Rua Sem Nome, 1 (teste)');
  assert.equal(u.mapa, 'https://maps.example/cadastro');
  const semNada = franquiaParaAgendar({ ...fora, clinicAddress: null, clinicMapUrl: null } as Unit).unidade();
  assert.equal(semNada.endereco, null);
  assert.equal(semNada.mapa, null);
});

test('marcar: manda o telefone da conversa e o tipo pelo id da franquia; a recusa certa (409) é distinguida da queda', async () => {
  const chamadas: unknown[] = [];
  mock.method(SpineService, 'createSchedule', async (_u: unknown, corpo: unknown) => (chamadas.push(corpo), { ok: false as const, error: '409: horário indisponível', status: 409 }));
  const f = franquiaParaAgendar(unit);
  const r = await f.marcar({ idClient: 55, dia: '2026-12-15', hora: '09:00', idCategory: 1 });
  assert.deepEqual(chamadas, [{ idClient: 55, dateAttendanceLocal: '2026-12-15T09:00:00', idCategory: 1 }]);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.certa, true);
});
