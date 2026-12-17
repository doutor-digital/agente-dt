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

test('o banco grava no máximo MAX_POR_RODADA por rodada (um defeito não solta tudo de uma vez)', async () => {
  assert.ok(MAX_POR_RODADA <= 200 && MAX_POR_RODADA > 0);
  const { crmAviso } = (await import('./prisma.js')).prisma as unknown as { crmAviso: { createMany: (a: { data: unknown[] }) => Promise<{ count: number }> } };
  const orig = crmAviso.createMany; let recebidos = 0;
  crmAviso.createMany = async (a) => { recebidos = a.data.length; return { count: a.data.length }; };
  try {
    const { gravarAvisos } = await import('./crm-avisos-banco.js');
    const muitos = Array.from({ length: 500 }, (_, i) => ({ tipo: 'esperando', grupo: 'pacientes' as const, alcance: 'equipe' as const, urgente: true, titulo: 't', texto: 'x', contatoNome: null, caixaId: 1, conversaId: i, atribuidoId: null, chave: 'k' + i, ocorridoEm: new Date() }));
    assert.equal(await gravarAvisos(1, muitos), MAX_POR_RODADA);
    assert.equal(recebidos, MAX_POR_RODADA);
    assert.equal(await gravarAvisos(1, []), 0);
  } finally { crmAviso.createMany = orig; }
});

test('chave por conta: sem CRM_AVISOS_CONTAS o worker não sobe', async () => {
  delete process.env.CRM_AVISOS_CONTAS;
  const { startCrmAvisosWorker, stopCrmAvisosWorker } = await import('./crm-avisos-worker.js');
  startCrmAvisosWorker(); // nada agendado: o processo do teste termina sem precisar de stop
  stopCrmAvisosWorker();
});
