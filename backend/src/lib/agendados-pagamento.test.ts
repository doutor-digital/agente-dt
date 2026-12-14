import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const { agendadosPorPagamento, idsAgendadosAgora } = await import('./agendados-pagamento.js');
const { montarMarketing } = await import('./chatwoot-gestor.js');

// dados FICTÍCIOS (telefone de exemplo, sem relação com paciente real)
const conv = (id: number, tel: string | null, attrs: Record<string, unknown>, labels: string[] = [], sender = id * 10) => ({
  id, labels, custom_attributes: attrs, meta: { sender: { id: sender, phone_number: tel } },
});

test('agendados: com, sem e sem informação; vazio conta como «sem» e aparece em «sem informação»', () => {
  const cs = [
    conv(1, '+5500000000001', { pagamento_antecipado: 'Sim' }),
    conv(2, '+5500000000002', { pagamento_antecipado: 'sim' }, ['pagou-antecipado']),
    conv(3, '+5500000000003', { pagamento_antecipado: 'Não' }),
    conv(4, '+5500000000004', {}),
    conv(5, '+5500000000005', { pagamento_antecipado: '' }),
    conv(6, '+5500000000006', { pagamento_antecipado: 'Sim' }), // não agendado neste conjunto
  ];
  const r = agendadosPorPagamento(cs, new Set([1, 2, 3, 4, 5]), false)!;
  assert.deepEqual(r, { total: 5, com: 2, sem: 1, semInformacao: 2, pagaram: 1 });
});

test('agendados: quem já tem a etiqueta pagou-antecipado é «com» e «já pagou», mesmo com o atributo vazio (quem pagou, combinou)', () => {
  const r = agendadosPorPagamento([conv(1, '+5500000000001', {}, ['pagou-antecipado'])], new Set([1]), false)!;
  assert.deepEqual(r, { total: 1, com: 1, sem: 0, semInformacao: 0, pagaram: 1 });
});

test('agendados: o atributo costuma ser BOOLEANO — false é «Não» preenchido (sem, mas COM informação) e true é «com»', () => {
  const r = agendadosPorPagamento([conv(1, '+5500000000001', { pagamento_antecipado: false }), conv(2, '+5500000000002', { pagamento_antecipado: true }), conv(3, '+5500000000003', {})], new Set([1, 2, 3]), false)!;
  assert.deepEqual(r, { total: 3, com: 1, sem: 1, semInformacao: 1, pagaram: 0 });
});

test('agendados: mesmos 8 últimos dígitos com DDD diferente são pessoas DIFERENTES; com e sem o 9 é a mesma', () => {
  const cs = [conv(1, '+55 11 98765-4321', {}), conv(2, '+55 21 98765-4321', {}), conv(3, '+55 11 8765-4321', {}, [], 99)];
  assert.equal(agendadosPorPagamento(cs, new Set([1, 2, 3]), false)!.total, 2);
});

test('agendados: conta por PESSOA — a mesma pessoa em 2 caixas (mesmo telefone) entra uma vez; vale o «sim» de qualquer uma', () => {
  const cs = [
    conv(1, '+55 00 00000-0001', { pagamento_antecipado: 'Não' }, [], 11),
    conv(2, '+5500000000001', { pagamento_antecipado: 'Sim' }, ['pagou-antecipado'], 22),
    conv(3, null, {}, [], 33),
  ];
  const r = agendadosPorPagamento(cs, new Set([1, 2, 3]), false)!;
  assert.deepEqual(r, { total: 2, com: 1, sem: 0, semInformacao: 1, pagaram: 1 });
});

test('agendados: conta SEM pagamento antecipado não mostra a divisão (null)', () => {
  assert.equal(agendadosPorPagamento([conv(1, '+5500000000001', {})], new Set([1]), true), null);
});

test('agendados: ninguém agendado = tudo zero (a tela diz «ninguém agendou»)', () => {
  assert.deepEqual(agendadosPorPagamento([], new Set(), false), { total: 0, com: 0, sem: 0, semInformacao: 0, pagaram: 0 });
});

test('Marketing: o relatório traz a divisão dos agendados do período e some com semAntecipado', () => {
  const periodo = { chave: 'mes', de: '2026-12-01', ate: '2026-12-14', inicioMs: 0, fimMs: Date.now(), rotulo: 'Mês', rotuloAnterior: 'mês passado', anterior: { inicioMs: 0, fimMs: 0, de: '', ate: '' } } as never;
  const base = { conversas: [conv(1, '+5500000000001', { pagamento_antecipado: 'sim' }, ['pagou-antecipado']), conv(2, '+5500000000002', {})], referrals: new Map(), periodo, agendaramNoPeriodo: new Set([1, 2]) };
  const r = montarMarketing(base, Date.now());
  assert.deepEqual(r.agendadosPagamento, { total: 2, com: 1, sem: 0, semInformacao: 1, pagaram: 1 });
  assert.equal(montarMarketing({ ...base, semAntecipado: true }, Date.now()).agendadosPagamento, null);
});

test('«sem a informação» fica em linha própria: só `false`/«não» preenchido é «sem»; ausente e vazio NÃO viram «sem»', () => {
  const cs = [conv(1, '+5500000000001', { pagamento_antecipado: 'Não' }), conv(2, '+5500000000002', {}), conv(3, '+5500000000003', { pagamento_antecipado: '' })];
  assert.deepEqual(agendadosPorPagamento(cs, new Set([1, 2, 3]), false), { total: 3, com: 0, sem: 1, semInformacao: 2, pagaram: 0 });
});

test('Agendados AGORA: quem está hoje em Agendado ou Confirmado (não só quem entrou no período), com a mesma regra de contagem', () => {
  const cs = [
    conv(1, '+5500000000001', { etapa: 'Agendado', pagamento_antecipado: true }, ['pagou-antecipado']),
    conv(2, '+5500000000002', { etapa: 'Confirmado' }),
    conv(3, '+5500000000003', { etapa: 'Compareceu', pagamento_antecipado: true }),
    conv(4, '+5500000000004', { etapa: 'Agendado', pagamento_antecipado: false }),
    conv(5, '+5500000000001', { etapa: 'Agendado' }, [], 77), // a mesma pessoa do 1 em outra caixa: uma vez só
  ];
  assert.deepEqual([...idsAgendadosAgora(cs)].sort(), [1, 2, 4, 5]);
  assert.deepEqual(agendadosPorPagamento(cs, idsAgendadosAgora(cs), false), { total: 3, com: 1, sem: 1, semInformacao: 1, pagaram: 1 });
  const periodo = { chave: 'mes', de: '2026-12-01', ate: '2026-12-14', inicioMs: 0, fimMs: Date.now(), rotulo: 'Mês', rotuloAnterior: 'mês passado', anterior: { inicioMs: 0, fimMs: 0, de: '', ate: '' } } as never;
  const r = montarMarketing({ conversas: cs, referrals: new Map(), periodo, agendaramNoPeriodo: new Set([2]) }, Date.now());
  assert.equal(r.agendadosPagamento!.total, 1, 'o período mostra só quem entrou nele');
  assert.equal(r.agendadosAgora!.total, 3, 'agora mostra todos os que estão em Agendado/Confirmado');
  assert.equal(montarMarketing({ conversas: cs, referrals: new Map(), periodo, agendaramNoPeriodo: new Set(), semAntecipado: true }, Date.now()).agendadosAgora, null);
});
