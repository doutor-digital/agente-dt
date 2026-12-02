/**
 * `/api/v1/funil` — as contas puras (`metricas-v1-funil.ts`): o período da API é a MESMA janela da tela Gestor, o comparecimento sai da etapa do CRM, as taxas entre etapas e o custo por
 * etapa saem dos contadores (divisor zero = null) e o comparecimento por campanha cai na MESMA linha que a tela Gestor usa.
 */
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { resolverPeriodo, linhasPorCampanha, leadDaConversa, chaveDaCampanhaDoLead } = await import('./chatwoot-gestor.js');
const { resolverPeriodoV1 } = await import('./metricas-v1.js');
const F = await import('./metricas-v1-funil.js');

// quarta 18/11/2026, 11:00 em Belém
const AGORA = Date.parse('2026-11-18T14:00:00Z');

test('o período da API é EXATAMENTE a janela da tela Gestor: hoje↔fimdia, 7d↔semana, 15d↔quinzena, mes↔mes', () => {
  for (const [v1, gestor] of [['hoje', 'fimdia'], ['7d', 'semana'], ['15d', 'quinzena'], ['mes', 'mes']] as const) {
    const p = resolverPeriodoV1({ periodo: v1 }, AGORA);
    assert.ok(!('erro' in p));
    const api = F.periodoParaOGestor(p as never, AGORA);
    const tela = resolverPeriodo(gestor, AGORA);
    assert.deepEqual([api.inicioMs, api.fimMs, api.de, api.ate], [tela.inicioMs, tela.fimMs, tela.de, tela.ate], v1);
  }
  // um mês fechado vai até o último instante do último dia (Belém), não até agora
  const mes = resolverPeriodoV1({ periodo: 'mes_anterior' }, AGORA) as never;
  const ant = F.periodoParaOGestor(mes, AGORA);
  assert.equal(ant.de, '2026-10-01');
  assert.equal(ant.ate, '2026-10-31');
  assert.equal(ant.fimMs, Date.parse('2026-11-01T03:00:00Z') - 1);
});

const conv = (id: number, attrs: Record<string, unknown>, sender: Record<string, unknown> = {}) => ({ id, created_at: Math.floor(AGORA / 1000) - 3600, custom_attributes: attrs, meta: { sender: { custom_attributes: sender } } });

test('comparecimento: só quem agendou E chegou a Compareceu / Pós-consulta / Fechou (ou fechou o tratamento); agendado, perdido e sem etapa não', () => {
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Compareceu' })), true);
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Pós-consulta' })), true);
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Fechou' })), true);
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Agendado' })), false);
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Confirmado' })), false);
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Perdido' })), false);
  assert.equal(F.compareceuDe(conv(1, {})), false);
  // fechou o tratamento por atributo mas com a etapa ainda em «Agendado»: compareceu (não fecha tratamento quem não foi)
  assert.equal(F.compareceuDe(conv(1, { etapa: 'Agendado', fechou_tratamento: 'sim' })), true);
  // fechou_tratamento sem consulta nenhuma registrada: não conta como comparecimento (o funil não inventa a consulta)
  assert.equal(F.compareceuDe(conv(1, { fechou_tratamento: 'sim' })), false);
});

test('etapas: taxas entre as etapas e custo por etapa saem dos contadores; divisor zero = null; sem Meta o custo vai null mas as contagens ficam', () => {
  const e = F.montarEtapas({ investido: 1000, moeda: 'BRL', contatos: 100, agendamentos: 40, comparecimentos: 20, vendas: 5 });
  const por = Object.fromEntries(e.map((x) => [x.etapa, x]));
  assert.deepEqual(por.investimento!.valor, { valor: 1000, moeda: 'BRL' });
  assert.equal(por.contato!.taxaDosContatos, 100);
  assert.equal(por.agendamento!.taxaDaAnterior, 40);
  assert.equal(por.comparecimento!.taxaDaAnterior, 50);
  assert.equal(por.comparecimento!.taxaDosContatos, 20);
  assert.equal(por.venda!.taxaDaAnterior, 25);
  assert.equal(por.venda!.taxaDosContatos, 5);
  assert.deepEqual(por.contato!.custoPorUnidade, { valor: 10, moeda: 'BRL' });
  assert.deepEqual(por.agendamento!.custoPorUnidade, { valor: 25, moeda: 'BRL' });
  assert.deepEqual(por.venda!.custoPorUnidade, { valor: 200, moeda: 'BRL' });
  // ninguém na etapa: sem custo (não divide por zero) e sem taxa sobre zero
  const vazio = Object.fromEntries(F.montarEtapas({ investido: 500, moeda: 'BRL', contatos: 10, agendamentos: 0, comparecimentos: 0, vendas: 0 }).map((x) => [x.etapa, x]));
  assert.equal(vazio.agendamento!.custoPorUnidade, null);
  assert.equal(vazio.agendamento!.taxaDaAnterior, 0);
  assert.equal(vazio.comparecimento!.taxaDaAnterior, null, 'sobre zero agendamentos não há taxa');
  assert.equal(vazio.venda!.taxaDaAnterior, null);
  // sem Meta
  const sem = Object.fromEntries(F.montarEtapas({ investido: null, moeda: null, contatos: 10, agendamentos: 4, comparecimentos: 2, vendas: 1 }).map((x) => [x.etapa, x]));
  assert.equal(sem.investimento!.valor, null);
  assert.equal(sem.contato!.custoPorUnidade, null);
  assert.equal(sem.venda!.quantidade, 1);
  assert.equal(sem.venda!.taxaDosContatos, 10);
  // nenhum contato: nada de taxa (nunca 0 nem NaN)
  const nenhum = Object.fromEntries(F.montarEtapas({ investido: 100, moeda: 'BRL', contatos: 0, agendamentos: 0, comparecimentos: 0, vendas: 0 }).map((x) => [x.etapa, x]));
  assert.equal(nenhum.contato!.taxaDosContatos, null);
  assert.equal(nenhum.agendamento!.taxaDosContatos, null);
  // sem o comparecimento a venda é medida contra o agendamento
  assert.equal(F.montarEtapas({ investido: null, moeda: null, contatos: 10, agendamentos: 4, comparecimentos: null, vendas: 2 })[4]!.taxaDaAnterior, 50);
});

test('o comparecimento por campanha cai na MESMA linha da tela Gestor (a regra de chave é a de linhasPorCampanha)', () => {
  const gastos = [{ anuncioId: '111', anuncioNome: 'A', campanhaId: '9001', campanhaNome: 'Camp X', gasto: 300 }];
  const refAd = { anuncioId: '111', tipo: null, url: null, titulo: null };
  const refOutro = { anuncioId: '222', tipo: null, url: null, titulo: 'Outro' };
  const conversas = [
    conv(1, { etapa: 'Compareceu' }), // anúncio da campanha 9001
    conv(2, { etapa: 'Fechou', fechou_tratamento: 'sim' }), // anúncio da campanha 9001
    conv(3, { etapa: 'Agendado' }), // 9001, não compareceu
    conv(4, { etapa: 'Compareceu' }), // anúncio que não está na lista do gasto
    conv(5, { etapa: 'Compareceu' }, { campanha_codigo: 'CODX' }), // só código
    conv(6, { etapa: 'Compareceu' }), // sem campanha nenhuma
  ];
  const referrals = new Map<number, { anuncioId: string; tipo: null; url: null; titulo: string | null } | null>([[1, refAd], [2, refAd], [3, refAd], [4, refOutro]]);
  const leads = conversas.map((c) => leadDaConversa(c, referrals.get(c.id) ?? null));
  const tela = linhasPorCampanha(leads, gastos);
  const { total, porLinha } = F.compareceramDoPeriodo(conversas, referrals, gastos);
  assert.equal(total, 5);
  assert.deepEqual(Object.fromEntries(porLinha), { 'camp:9001': 2, 'ad:222': 1, 'cod:CODX': 1, sem: 1 });
  // cada chave de compareceu existe como linha da tela (ou é «sem campanha»)
  const chavesDaTela = new Set([...tela.linhas.map((l) => l.chave), tela.semCampanha.chave]);
  for (const k of porLinha.keys()) assert.ok(chavesDaTela.has(k), k);
  // a chave é a mesma função
  assert.equal(chaveDaCampanhaDoLead(leads[0]!, new Map(gastos.map((g) => [g.anuncioId, g]))), 'camp:9001');
  // sem a Meta lida (gastos nulo) o anúncio vira «ad:<id>»: a mesma regra da tela
  assert.equal(F.compareceramDoPeriodo(conversas, referrals, null).porLinha.get('ad:111'), 2);
});

test('linhas do funil: as contas da linha da tela (leads, agendou, fechou, investido, CAC) + comparecimento e custo por etapa; a linha «sem campanha» entra se tem contato', () => {
  const gastos = [{ anuncioId: '111', anuncioNome: 'A', campanhaId: '9001', campanhaNome: 'Camp X', gasto: 300, conversas: 12, leadsMeta: 2 }];
  const ref = { anuncioId: '111', tipo: null, url: null, titulo: null };
  const conversas = [conv(1, { etapa: 'Compareceu', data_consulta: '2026-11-17' }), conv(2, { etapa: 'Fechou', fechou_tratamento: 'sim', valor_fechado: '1000' }), conv(3, {})];
  const referrals = new Map([[1, ref], [2, ref]]);
  const leads = conversas.map((c) => leadDaConversa(c, referrals.get(c.id) ?? null));
  const tela = linhasPorCampanha(leads, gastos);
  const { porLinha } = F.compareceramDoPeriodo(conversas, referrals, gastos);
  const meta = F.agregarMeta(gastos);
  const linhas = F.linhasDoFunil(tela.linhas, tela.semCampanha, { compareceramPorLinha: porLinha, meta, moeda: 'BRL' });
  const x = linhas.find((l) => l.chave === 'camp:9001')!;
  assert.equal(x.nome, 'Camp X');
  assert.deepEqual(x.investido, { valor: 300, moeda: 'BRL' });
  const q = Object.fromEntries(x.etapas.map((e) => [e.etapa, e.quantidade]));
  assert.deepEqual([q.contato, q.agendamento, q.comparecimento, q.venda], [2, 2, 2, 1]);
  assert.deepEqual(x.etapas.find((e) => e.etapa === 'venda')!.custoPorUnidade, { valor: 300, moeda: 'BRL' }, 'o CAC é o custo por unidade da etapa venda (um só)');
  assert.ok(!('cac' in x));
  assert.deepEqual(x.faturado, { valor: 1000, moeda: 'BRL' });
  assert.deepEqual(x.meta, { conversasIniciadas: 12, leadsMeta: 2 }, 'a Meta fica ao lado, sem virar contato');
  const sem = linhas.find((l) => l.chave === 'sem')!;
  assert.equal(sem.etapas.find((e) => e.etapa === 'contato')!.quantidade, 1);
  assert.equal(sem.investido, null);
  assert.equal(sem.meta, null);
  // sem a Meta lida nada de dinheiro, mas as contagens ficam
  const semMeta = F.linhasDoFunil(tela.linhas, tela.semCampanha, { compareceramPorLinha: porLinha, meta: null, moeda: null });
  assert.equal(semMeta[0]!.investido, null);
  assert.deepEqual(semMeta[0]!.faturado, { valor: 1000, moeda: 'BRL' }, 'o faturado é do CRM, em real: aparece mesmo sem a Meta');
  assert.equal(semMeta[0]!.etapas.find((e) => e.etapa === 'contato')!.quantidade, linhas[0]!.etapas.find((e) => e.etapa === 'contato')!.quantidade);
});

test('parâmetros: só o modo coorte existe (evento = erro que explica) e por é total|campanha; valor ruim é recusado com o campo', () => {
  assert.equal(F.resolverModo(undefined), 'coorte');
  assert.equal(F.resolverModo('coorte'), 'coorte');
  const ev = F.resolverModo('evento') as { erro: { campo: string; motivo: string } };
  assert.equal(ev.erro.campo, 'modo');
  assert.match(ev.erro.motivo, /histórico das mudanças de etapa/);
  assert.deepEqual(F.resolverModo('x'), { erro: { campo: 'modo', motivo: 'use coorte' } });
  assert.equal(F.resolverAgrupamento(undefined), 'total');
  assert.equal(F.resolverAgrupamento('campanha'), 'campanha');
  assert.deepEqual(F.resolverAgrupamento(['total']), { erro: { campo: 'por', motivo: 'use total ou campanha' } });
});
