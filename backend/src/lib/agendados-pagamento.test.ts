import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const { agendadosPorPagamento, agendadosAgoraEPassou } = await import('./agendados-pagamento.js');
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

test('Agendados AGORA: quem está hoje em Agendado/Confirmado por pessoa; consulta que já passou vai à parte; sem data conta como agora', () => {
  const cs = [
    conv(1, '+5500000000001', { etapa: 'Agendado', data_consulta: '2026-12-20', pagamento_antecipado: true }, ['pagou-antecipado']),
    conv(2, '+5500000000002', { etapa: 'Confirmado', data_consulta: '2026-12-14' }), // hoje: ainda é agora
    conv(3, '+5500000000003', { etapa: 'Compareceu', data_consulta: '2026-12-20', pagamento_antecipado: true }), // outra etapa: fora
    conv(4, '+5500000000004', { etapa: 'Agendado', data_consulta: '2026-12-10', pagamento_antecipado: false }), // já passou
    conv(5, '+5500000000001', { etapa: 'Agendado', data_consulta: '2026-12-01' }, [], 77), // a mesma pessoa do 1, outra caixa, data velha: ela segue AGORA (uma consulta futura)
    conv(6, '+5500000000006', { etapa: 'Agendado' }), // sem data: agora
    conv(7, '+5500000000007', { etapa: 'Agendado', data_consulta: '2026-12-01' }), // já passou, sem informação
  ];
  const r = agendadosAgoraEPassou(cs, '2026-12-14', false)!;
  assert.deepEqual(r.agora, { total: 3, com: 1, sem: 0, semInformacao: 2, pagaram: 1 });
  assert.deepEqual(r.jaPassou, { total: 2, com: 0, sem: 1, semInformacao: 1, pagaram: 0 });
  assert.equal(agendadosAgoraEPassou(cs, '2026-12-14', true), null, 'conta sem antecipado: sem divisão');
});

test('Marketing: «agora» e «já passou» vêm das conversas de TODAS as caixas de paciente (inclui a de anúncios); o «no período» usa o que a régua viu; os outros números seguem das conversas da régua', () => {
  const periodo = { chave: 'mes', de: '2026-12-01', ate: '2026-12-14', inicioMs: 0, fimMs: Date.now(), rotulo: 'Mês', rotuloAnterior: 'mês passado', anterior: { inicioMs: 0, fimMs: 0, de: '', ate: '' } } as never;
  const regua = [conv(1, '+5500000000001', { etapa: 'Agendado', data_consulta: '2099-01-01' })];
  const anuncios = [conv(2, '+5500000000002', { etapa: 'Agendado', data_consulta: '2099-01-01', pagamento_antecipado: true })];
  const r = montarMarketing({ conversas: regua, conversasDePacientes: [...regua, ...anuncios], referrals: new Map(), periodo, agendaramNoPeriodo: new Set([1]), agendaramPacientes: new Set([1]) }, Date.now());
  assert.equal(r.agendadosAgora!.agora.total, 2, 'a caixa de anúncios entra em «agora»');
  assert.equal(r.agendadosPagamento!.total, 1, 'no período só o que a régua viu');
  assert.equal(r.cartoes.amanheceram, 0, 'os cartões do Marketing seguem lendo só as conversas da régua');
  assert.equal(montarMarketing({ conversas: regua, referrals: new Map(), periodo, agendaramNoPeriodo: new Set(), semAntecipado: true }, Date.now()).agendadosAgora, null);
});
