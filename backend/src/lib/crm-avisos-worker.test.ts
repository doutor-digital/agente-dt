/** A varredura do sino: páginas, parada, falha de página, retomar hoje, teto por rodada e a chave por conta. Portas falsas; nada de rede nem banco. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { varrerConta, MAX_PAGINAS } = await import('./crm-avisos-worker.js');
const { MAX_POR_RODADA } = await import('./crm-avisos-banco.js');
type Portas = Parameters<typeof varrerConta>[1];

const AGORA = Date.parse('2026-12-17T15:00:00Z');
const seg = (msAtras: number) => Math.round((AGORA - msAtras) / 1000);
const conv = (id: number, extra: Record<string, unknown> = {}) => ({ id, inbox_id: 10, status: 'open', created_at: seg(72 * 3_600_000), last_activity_at: seg(60_000), waiting_since: 0, labels: [], custom_attributes: {}, meta: { channel: 'Channel::Whatsapp', sender: { name: 'P' } }, ...extra });
const esperando = (id: number) => conv(id, { waiting_since: seg(20 * 60_000) });
const velha = (id: number) => conv(id, { last_activity_at: seg(30 * 3_600_000) });

function portas(paginas: unknown[][], extra: Partial<Portas> = {}) {
  const chamadas: number[] = [], gravados: Array<{ conta: number; chaves: string[] }> = [];
  const p: Portas = {
    async pagina(_c, n) { chamadas.push(n); const r = paginas[n - 1]; if (r instanceof Error) throw r; return r ?? []; },
    fuso: () => 'America/Sao_Paulo',
    async gravar(conta, avisos) { gravados.push({ conta, chaves: avisos.map((a) => a.chave) }); return avisos.length; },
    agora: () => AGORA,
    ...extra,
  };
  return { p, chamadas, gravados };
}

test('lê as páginas até acabar e grava só o que é aviso (a conta vai junto); conversa sem motivo não grava nada', async () => {
  const { p, chamadas, gravados } = portas([[esperando(1), conv(2)], [esperando(3)], []]);
  const r = await varrerConta(7, p);
  assert.deepEqual(r, { lidas: 3, novos: 2 });
  assert.deepEqual(chamadas, [1, 2, 3]);
  assert.equal(gravados.length, 1); assert.equal(gravados[0]!.conta, 7); assert.equal(gravados[0]!.chaves.length, 2);
  const nada = portas([[conv(1), conv(2)]]);
  assert.deepEqual(await varrerConta(7, nada.p), { lidas: 2, novos: 0 });
  assert.equal(nada.gravados.length, 0, 'nada a gravar: nem chama o banco');
});

test('PARA na primeira página inteira parada há mais de 24 h (nenhuma regra olha além); página mista continua', async () => {
  const { p, chamadas } = portas([[velha(1), velha(2)], [esperando(3)]]);
  await varrerConta(7, p);
  assert.deepEqual(chamadas, [1], 'a 2ª página nem é pedida');
  const mista = portas([[velha(1), esperando(2)], [velha(3)], [esperando(4)]]);
  await varrerConta(7, mista.p);
  assert.deepEqual(mista.chamadas, [1, 2], 'parou na 2ª (toda parada)');
});

test('teto de páginas por conta; falha na 1ª página sobe (a conta é pulada), falha depois só encerra a leitura e grava o que já tem', async () => {
  const cheias = Array.from({ length: MAX_PAGINAS + 5 }, (_, i) => [esperando(i + 1)]);
  const t = portas(cheias);
  await varrerConta(7, t.p);
  assert.equal(t.chamadas.length, MAX_PAGINAS);
  await assert.rejects(varrerConta(7, portas([new Error('fora do ar') as unknown as unknown[]]).p), /fora do ar/);
  const meio = portas([[esperando(1)], new Error('caiu') as unknown as unknown[]]);
  assert.deepEqual(await varrerConta(7, meio.p), { lidas: 1, novos: 1 });
});

test('«retomar hoje»: vem da busca pelo atributo (conversa parada não está nas primeiras páginas) e só ele entra dali; falha nessa busca não derruba o resto', async () => {
  const hoje = conv(50, { last_activity_at: seg(10 * 24 * 3_600_000), custom_attributes: { retomar_em: '2026-12-17' }, waiting_since: seg(20 * 60_000), labels: ['esperando-humano'] });
  const { p, gravados } = portas([[esperando(1)]], { retomarHoje: async () => [hoje] });
  const r = await varrerConta(7, p);
  assert.equal(r.novos, 2);
  assert.ok(gravados[0]!.chaves.some((k) => k.startsWith('retomar_hoje:50:')));
  assert.ok(!gravados[0]!.chaves.some((k) => k.startsWith('esperando:50')), 'da busca por atributo só o «retomar hoje»: o resto é das páginas');
  const quebra = portas([[esperando(1)]], { retomarHoje: async () => { throw new Error('filtro caiu'); } });
  assert.deepEqual(await varrerConta(7, quebra.p), { lidas: 1, novos: 1 });
});

test('payload estranho no meio da página é ignorado, não derruba a conta', async () => {
  const { p } = portas([[null, 'lixo', { id: 'x' }, esperando(9), 42]]);
  assert.deepEqual(await varrerConta(7, p), { lidas: 1, novos: 1 });
});

test('o banco: o teto por rodada vale para o que é NOVO (os já gravados não o consomem); mudou o dono ou a caixa, o aviso acompanha; nada novo = nenhuma gravação', async () => {
  assert.ok(MAX_POR_RODADA <= 200 && MAX_POR_RODADA > 0);
  const { crmAviso } = (await import('./prisma.js')).prisma as unknown as { crmAviso: Record<string, (a: any) => Promise<any>> };
  const orig = { createMany: crmAviso.createMany, findMany: crmAviso.findMany, update: crmAviso.update };
  const mk = (i: number, extra: Record<string, unknown> = {}) => ({ tipo: 'esperando', grupo: 'pacientes' as const, alcance: 'equipe' as const, urgente: true, titulo: 't', texto: 'x', contatoNome: null, caixaId: 1, conversaId: i, atribuidoId: null, chave: 'k' + i, ocorridoEm: new Date(), ...extra });
  let recebidos: string[] = []; const atualizados: any[] = [];
  crmAviso.createMany = async (a) => { recebidos = a.data.map((d: any) => d.chave); return { count: a.data.length }; };
  crmAviso.update = async (a) => { atualizados.push(a); return {}; };
  try {
    const { gravarAvisos } = await import('./crm-avisos-banco.js');
    // 250 já gravados + 300 novos: o teto corta SÓ os novos
    const antigos = Array.from({ length: 250 }, (_, i) => mk(i));
    const novos = Array.from({ length: 300 }, (_, i) => mk(1000 + i));
    crmAviso.findMany = async () => antigos.map((a) => ({ chave: a.chave, atribuidoId: null, caixaId: 1 }));
    assert.equal(await gravarAvisos(1, [...antigos, ...novos]), MAX_POR_RODADA);
    assert.equal(recebidos.length, MAX_POR_RODADA); assert.ok(recebidos.every((k) => Number(k.slice(1)) >= 1000), 'só os novos vão ao banco');
    assert.deepEqual(atualizados, [], 'ninguém mudou de dono');
    // a conversa mudou de dono e de caixa: o aviso acompanha
    recebidos = []; crmAviso.findMany = async () => [{ chave: 'k1', atribuidoId: null, caixaId: 1 }];
    assert.equal(await gravarAvisos(1, [mk(1, { atribuidoId: 7, caixaId: 2 })]), 0);
    assert.deepEqual(atualizados.map((a: any) => [a.where, a.data]), [[{ contaId_chave: { contaId: 1, chave: 'k1' } }, { atribuidoId: 7, caixaId: 2 }]]); assert.deepEqual(recebidos, []);
    assert.equal(await gravarAvisos(1, []), 0);
  } finally { Object.assign(crmAviso, orig); }
});

test('paginarFiltro: lê até a página vir incompleta, com teto; página vazia encerra', async () => {
  const { paginarFiltro } = await import('./crm-avisos-worker.js');
  const cheia = Array.from({ length: 25 }, (_, i) => i);
  const vistos: number[] = [];
  assert.equal((await paginarFiltro(async (n) => { vistos.push(n); return n < 3 ? cheia : [1, 2]; })).length, 52);
  assert.deepEqual(vistos, [1, 2, 3]);
  const v2: number[] = []; await paginarFiltro(async (n) => { v2.push(n); return cheia; }, 4); assert.deepEqual(v2, [1, 2, 3, 4], 'teto');
  assert.deepEqual(await paginarFiltro(async () => []), []);
});

test('chave por conta: sem CRM_AVISOS_CONTAS o worker não sobe', async () => {
  delete process.env.CRM_AVISOS_CONTAS;
  const { startCrmAvisosWorker, stopCrmAvisosWorker } = await import('./crm-avisos-worker.js');
  startCrmAvisosWorker(); // nada agendado: o processo do teste termina sem precisar de stop
  stopCrmAvisosWorker();
});

// ── PR C ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const comAgenda = (id: number, data: string, situacao: string, hora = '15:00') => conv(id, { last_activity_at: seg(30 * 3_600_000), custom_attributes: { data_consulta: data, hora_consulta: hora, situacao_consulta: situacao } });

test('AGENDA: busca hoje e amanhã (no fuso da unidade), grava desmarcou/faltou por pessoa e UM «sem confirmação» da conta a partir das 16h; conversa parada há dias entra (a agenda não depende de movimento)', async () => {
  const dias: string[] = [];
  const t16 = Date.parse('2026-12-17T19:30:00Z'); // 16h30 BRT
  const { p, gravados } = portas([[]], {
    agora: () => t16,
    agendaDoDia: async (_c, dia) => { dias.push(dia); return dia === '2026-12-17' ? [comAgenda(1, dia, 'Desmarcado'), comAgenda(2, dia, 'Não compareceu')] : [comAgenda(3, dia, 'Agendado'), comAgenda(4, dia, 'Agendado'), comAgenda(5, dia, 'Confirmado')]; },
  });
  const r = await varrerConta(7, p);
  assert.deepEqual(dias, ['2026-12-17', '2026-12-18']);
  assert.equal(r.novos, 3);
  assert.deepEqual(gravados[0]!.chaves.sort(), ['agenda_desmarcou:1:2026-12-17', 'agenda_faltou:2:2026-12-17', 'agenda_sem_confirmacao:2026-12-18']);
  const cedo = portas([[]], { agora: () => Date.parse('2026-12-17T17:00:00Z'), agendaDoDia: async (_c, dia) => (dia === '2026-12-18' ? [comAgenda(3, dia, 'Agendado')] : []) });
  assert.deepEqual(await varrerConta(7, cedo.p), { lidas: 0, novos: 0 }, '14h: o «sem confirmação» só nasce às 16h');
  const quebra = portas([[esperando(1)]], { agendaDoDia: async () => { throw new Error('filtro caiu'); } });
  assert.deepEqual(await varrerConta(7, quebra.p), { lidas: 1, novos: 1 }, 'sem a agenda o resto da rodada vale');
});

test('SISTEMA: a tela «Números» vira avisos (desconectado: gerência; parado: Doutor Digital); falha da tela não derruba nada; 5 falhas de envio na rodada = «falhas em massa»', async () => {
  const num = (caixa: number, estado: string) => ({ caixa, numero: '63 9999-000' + caixa, nomeDaCaixa: 'x', oficial: true, estado, detalhe: 'Kapso: DISCONNECTED', link: null });
  const { p, gravados } = portas([[]], { tela: async () => ({ lidoEm: '', unidades: [{ nome: 'Parauapebas', numeros: [num(5, 'desconectado'), num(6, 'online')] }] }) as never });
  assert.equal((await varrerConta(7, p)).novos, 1); assert.deepEqual(gravados[0]!.chaves, ['sistema_numero_caiu:5:2026-12-17']);
  const ruim = portas([[esperando(1)]], { tela: async () => { throw new Error('Evolution fora'); } });
  assert.deepEqual(await varrerConta(7, ruim.p), { lidas: 1, novos: 1 });
  const falha = (id: number, erro = '131031: x') => conv(id, { last_non_activity_message: { id: id * 10, message_type: 1, private: false, status: 'failed', created_at: seg(2 * 60_000), content_attributes: { external_error: erro } } });
  const quatro = portas([[1, 2, 3, 4].map((i) => falha(i))]); assert.equal((await varrerConta(7, quatro.p)).novos, 4);
  const cinco = portas([[1, 2, 3, 4, 5].map((i) => falha(i))]); assert.equal((await varrerConta(7, cinco.p)).novos, 6);
  assert.ok(cinco.gravados[0]!.chaves.includes('sistema_falhas_em_massa:2026-12-17T12'));
  const doPaciente = portas([[1, 2, 3, 4, 5, 6].map((i) => falha(i, '130472: x'))]); assert.equal((await varrerConta(7, doPaciente.p)).novos, 6, 'seis falhas de PACIENTE (grupo de teste da Meta) não são «a conta caiu»');
});

test('o mesmo fato visto 3 vezes na rodada (3 conversas com falha de pagamento da Meta) grava UM aviso de conta; a tela lenta não segura as outras fontes (teto de tempo)', async () => {
  const pg = (id: number) => conv(id, { last_non_activity_message: { id: id * 10, message_type: 1, private: false, status: 'failed', created_at: seg(2 * 60_000), content_attributes: { external_error: '(#131042) x' } } });
  const { p, gravados } = portas([[pg(1), pg(2), pg(3)]]);
  await varrerConta(7, p);
  assert.equal(gravados[0]!.chaves.filter((k) => k.startsWith('sistema_pagamento_meta')).length, 1);
  assert.equal(new Set(gravados[0]!.chaves).size, gravados[0]!.chaves.length, 'nenhuma chave repetida no lote');
  const presa = portas([[esperando(1)]], { tela: () => new Promise(() => {}) });
  const t0 = Date.now(); const r = await varrerConta(7, presa.p, 50);
  assert.deepEqual(r, { lidas: 1, novos: 1 }); assert.ok(Date.now() - t0 < 1500, 'seguiu sem esperar a tela para sempre');
});
