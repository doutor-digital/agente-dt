/**
 * A porta do Caixa da seção «Paciente»: o SQL só leva valores de formato conhecido, entra só pelo id do cadastro e a resposta vira o que a tela mostra. Dado INVENTADO; o RH é falso.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { sqlDaUnidadeDoCaixa, sqlDosPagamentos, sqlDosBoletosEmAberto, lancamentosDasLinhas, caixaDoRh } = await import('./chatwoot-secao-paciente-rh.js');

test('o SQL só aceita slug de formato conhecido e id inteiro positivo (a consulta do servidor é só texto)', () => {
  for (const ruim of ["x'; drop table caixa_lanc; --", 'A B', '', 'Maiuscula', 'a'.repeat(80)]) {
    assert.throws(() => sqlDaUnidadeDoCaixa(ruim), /formato/);
    assert.throws(() => sqlDosPagamentos(ruim, 5), /formato/);
    assert.throws(() => sqlDosBoletosEmAberto(ruim, 5), /formato/);
  }
  for (const id of [0, -1, 1.5, NaN, Infinity]) {
    assert.throws(() => sqlDosPagamentos('parauapebas', id), /formato/);
    assert.throws(() => sqlDosBoletosEmAberto('parauapebas', id), /formato/);
  }
});

test('os pagamentos: só entrada não cancelada, só deste id, no máximo 3, do mais novo ao mais velho; nada de nome nem telefone na pergunta', () => {
  const sql = sqlDosPagamentos('parauapebas', 501);
  assert.match(sql, /^select /);
  assert.match(sql, /unidade = 'parauapebas'/);
  assert.match(sql, /crm_id = '501'/);
  assert.match(sql, /tipo = 'entrada'/);
  assert.match(sql, /<> 'cancelado'/);
  assert.match(sql, /order by data desc, criado_em desc limit 3$/);
  assert.ok(!/paciente\s*(=|like)/i.test(sql), 'não liga por nome');
  assert.ok(!/;/.test(sql), 'um comando só');
});

test('os boletos em aberto: a vencer e vencidos, só os ligados a lançamentos deste id', () => {
  const sql = sqlDosBoletosEmAberto('parauapebas', 501);
  assert.match(sql, /tipo = 'boleto'/);
  assert.match(sql, /in \('PENDING', 'OVERDUE'\)/);
  assert.match(sql, /crm_id = '501'/);
  assert.ok(!/;/.test(sql));
});

test('as linhas do RH viram lançamentos (número que vem como texto, data inválida fora)', () => {
  assert.deepEqual(
    lancamentosDasLinhas([
      { data: '2026-11-20', valor: '150.5', forma: 'pix', categoria: 'consulta' },
      { data: 'ontem', valor: 1, forma: null, categoria: null },
      { data: '2026-11-21', valor: null, forma: ' ', categoria: 'x' },
    ]),
    [
      { data: '2026-11-20', valor: 150.5, forma: 'pix', categoria: 'consulta' },
      { data: '2026-11-21', valor: 0, forma: null, categoria: 'x' },
    ],
  );
});

test('a porta lê o slug do Caixa uma vez (guardado 10 min), depois pagamentos e boletos pelo id', async () => {
  const pedidos: string[] = [];
  let agora = 1_000;
  const porta = caixaDoRh(
    async (sql) => {
      pedidos.push(sql);
      if (/from caixa_unidades/.test(sql)) return [{ slug: 'parauapebas' }];
      if (/from caixa_asaas/.test(sql)) return [{ n: 2, vencidos: 1, valor: 800 }];
      return [{ data: '2026-11-20', valor: 150, forma: 'pix', categoria: 'consulta' }];
    },
    'doutor-hernia-parauapebas',
    () => agora,
  );
  const r = await porta.doPaciente(501);
  assert.deepEqual(r, { pagamentos: [{ data: '2026-11-20', valor: 150, forma: 'pix', categoria: 'consulta' }], abertos: { quantidade: 2, vencidos: 1, valor: 800 } });
  assert.equal(pedidos.filter((p) => /caixa_unidades/.test(p)).length, 1);
  await porta.doPaciente(502);
  assert.equal(pedidos.filter((p) => /caixa_unidades/.test(p)).length, 1, 'guardado');
  agora += 11 * 60_000;
  await porta.doPaciente(503);
  assert.equal(pedidos.filter((p) => /caixa_unidades/.test(p)).length, 2, 'vencido: lê de novo');
});

test('clínica que não está no Caixa: vazio, sem consultar lançamento de ninguém', async () => {
  const pedidos: string[] = [];
  const porta = caixaDoRh(async (sql) => { pedidos.push(sql); return []; }, 'clinica-sem-caixa');
  assert.deepEqual(await porta.doPaciente(501), { pagamentos: [], abertos: { quantidade: 0, vencidos: 0, valor: 0 } });
  assert.equal(pedidos.length, 1);
});

test('RH fora do ar: o erro sobe (a seção mostra «não consegui ler agora» só nos pagamentos)', async () => {
  const porta = caixaDoRh(async () => { throw new Error('RH fora do ar'); }, 'parauapebas');
  await assert.rejects(() => porta.doPaciente(501), /RH fora do ar/);
});
