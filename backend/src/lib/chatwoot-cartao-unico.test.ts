/**
 * Cartão único: a conta de três pontas (carimbo), o ponto fixo (2º ciclo = zero gravação), o «só no papel» que não grava, o teto, a conversa que mudou no caminho,
 * e o que NUNCA é tocado (pausa da IA, atributos de fora do cartão).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import {
  ATRIBUTO_CARIMBO, atributosDepois, camposDoCartao, carimbo, CAMPOS_DO_CARTAO, cicloCartaoUnico, MAX_GRAVACOES_POR_CICLO, planoDaPessoa,
  type ConversaCrua, type Membro, type PortasCartaoUnico,
} from './chatwoot-cartao-unico.js';

const m = (id: number, caixa: number, atividade: number, attrs: Record<string, unknown>): Membro => ({ id, caixa, atividade, attrs });

test('catálogo: a automação existe, nasce desligada, tem seco e NÃO exige o seco antes (decisão da Suzanne, 14/12)', () => {
  assert.deepEqual(verificarCatalogo(), []);
  const a = automacaoPorId('chatwoot-cartao-unico')!;
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.notEqual(a.exigeSecoAntes, true);
  assert.match(a.pegadinha, /Decisão da Suzanne \(14\/12\): pode ser ligada direto em Parauapebas, sem passar pelo Só no papel/);
});

test('o cartão não inclui a pausa da IA nem o carimbo; a pausa segue por conversa', () => {
  assert.ok(!CAMPOS_DO_CARTAO.includes('ia_pausada_por') && !CAMPOS_DO_CARTAO.includes('ia_pausada_em') && !CAMPOS_DO_CARTAO.includes(ATRIBUTO_CARIMBO));
  assert.deepEqual(camposDoCartao({ etapa: 'Agendado', ia_pausada_por: 'x', outra: 1, motivo_nao_agendamento: '' }), { etapa: 'Agendado' });
});

test('primeira junção (sem carimbo): união, a conversa mais recente ganha o conflito', () => {
  const p = planoDaPessoa([m(1, 2, 100, { etapa: 'Em qualificação', data_consulta: '2026-12-20' }), m(2, 10, 200, { etapa: 'Agendado' })])!;
  assert.equal(p.dona, 2);
  assert.equal(p.origem, 'uniao');
  assert.deepEqual(p.cartao, { etapa: 'Agendado', data_consulta: '2026-12-20' });
  assert.deepEqual(p.conflitos, ['etapa']);
  assert.equal(p.gravar.length, 2);
});

test('conversa NOVA com a etapa padrão não derruba o cartão adiantado de quem já foi junto', () => {
  const cartao = { etapa: 'Agendado', data_consulta: '2026-12-20' };
  const p = planoDaPessoa([m(1, 3, 100, { ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao) }), m(2, 10, 300, { etapa: 'Novo lead' })])!;
  assert.deepEqual(p.cartao, cartao);
  assert.deepEqual(p.gravar, [{ id: 2, motivo: 'cartao' }]);
});

test('conversa antiga resolvida na MESMA caixa não entra: só a mais recente de cada caixa conta', () => {
  const p = planoDaPessoa([m(1, 3, 10, { etapa: 'Perdido', retomar_em: '2026-01-01' }), m(2, 3, 500, { etapa: 'Agendado' }), m(3, 10, 400, {})])!;
  assert.deepEqual(p.cartao, { etapa: 'Agendado' });
  assert.ok(!p.gravar.some((g) => g.id === 1));
  assert.equal(planoDaPessoa([m(1, 3, 10, { etapa: 'Perdido' }), m(2, 3, 500, {})]), null);
});

test('conversa nova e vazia que chega: recebe o cartão da outra, sem tirar nada da que já tinha', () => {
  const cartao = { etapa: 'Agendado', data_consulta: '2026-12-20' };
  const p = planoDaPessoa([m(1, 2, 100, { ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao) }), m(2, 10, 300, {})])!;
  assert.deepEqual(p.cartao, cartao);
  assert.deepEqual(p.gravar, [{ id: 2, motivo: 'cartao' }]);
  assert.deepEqual(p.conflitos, []);
});

test('só uma mudou depois da junção: a cópia dela vale inteira, inclusive campo esvaziado, mesmo sendo a conversa mais ANTIGA', () => {
  const antes = { etapa: 'Agendado', data_consulta: '2026-12-20', situacao_consulta: 'Agendado' };
  const c = carimbo(antes);
  // a menina mexeu na conversa velha (id 1): trocou a etapa e limpou a data
  const p = planoDaPessoa([m(1, 2, 100, { etapa: 'Perdido', situacao_consulta: 'Agendado', [ATRIBUTO_CARIMBO]: c }), m(2, 10, 300, { ...antes, [ATRIBUTO_CARIMBO]: c })])!;
  assert.equal(p.origem, 'copia-da-que-mudou');
  assert.deepEqual(p.cartao, { etapa: 'Perdido', situacao_consulta: 'Agendado' });
  assert.deepEqual(p.gravar.map((g) => g.id).sort(), [1, 2]); // a 2 recebe o cartão; a 1 só o carimbo novo
  assert.equal(p.gravar.find((g) => g.id === 1)!.motivo, 'carimbo');
  assert.equal(p.gravar.find((g) => g.id === 2)!.motivo, 'cartao');
});

test('as duas mudaram: união, a mais recente ganha, e o conflito é contado', () => {
  const antes = { etapa: 'Em qualificação' };
  const c = carimbo(antes);
  const p = planoDaPessoa([m(1, 2, 100, { etapa: 'Agendado', [ATRIBUTO_CARIMBO]: c }), m(2, 10, 300, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', [ATRIBUTO_CARIMBO]: c })])!;
  assert.equal(p.origem, 'uniao');
  assert.deepEqual(p.cartao, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' });
  assert.deepEqual(p.conflitos, ['etapa']);
});

test('iguais e carimbadas: nada a fazer; iguais sem carimbo: só carimba', () => {
  const cartao = { etapa: 'Agendado' };
  assert.deepEqual(planoDaPessoa([m(1, 2, 1, { ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao) }), m(2, 10, 2, { ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao) })])!.gravar, []);
  const p = planoDaPessoa([m(1, 2, 1, cartao), m(2, 10, 2, cartao)])!;
  assert.equal(p.origem, 'so-carimbo');
  assert.ok(p.gravar.every((g) => g.motivo === 'carimbo'));
  assert.equal(planoDaPessoa([m(1, 2, 1, cartao)]), null);
});

test('atributosDepois: troca só o cartão e o carimbo; a pausa da IA e outras chaves ficam como estão; campo que sumiu do cartão sai', () => {
  const r = atributosDepois({ etapa: 'Velha', data_consulta: '2026-01-01', ia_pausada_por: 'equipe', resgate_da_sofia: 'sim' }, { etapa: 'Agendado' });
  assert.deepEqual(r, { ia_pausada_por: 'equipe', resgate_da_sofia: 'sim', etapa: 'Agendado', [ATRIBUTO_CARIMBO]: carimbo({ etapa: 'Agendado' }) });
});

// ── o ciclo, com um Chatwoot de mentira ──────────────────────────────────────────────────────────

function chatwootDeMentira(convs: ConversaCrua[]) {
  const gravacoes: Array<{ id: number; atributos: Record<string, unknown> }> = [];
  const mudarAntesDeGravar = new Set<number>();
  const p: PortasCartaoUnico = {
    listar: async () => convs.map((c) => ({ ...c, attrs: { ...c.attrs } })),
    daPessoa: async (contato) => convs.filter((c) => c.contato === contato).map((c) => ({ ...c, attrs: { ...c.attrs } })),
    viva: async (id) => {
      const c = convs.find((x) => x.id === id);
      if (!c) return null;
      if (mudarAntesDeGravar.has(id)) c.attrs = { ...c.attrs, etapa: 'Mudou no caminho' };
      return { ...c, attrs: { ...c.attrs } };
    },
    gravar: async (id, atributos) => {
      gravacoes.push({ id, atributos });
      convs.find((x) => x.id === id)!.attrs = atributos;
    },
  };
  return { p, gravacoes, mudarAntesDeGravar };
}
const conv = (id: number, contato: number, caixa: number, atividade: number, attrs: Record<string, unknown> = {}): ConversaCrua => ({ id, contato, caixa, atividade, attrs });

test('ciclo ligado: junta, e o 2º ciclo não grava NADA (ponto fixo: sem regravação eterna)', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado', ia_pausada_por: 'equipe' }), conv(2, 7, 10, 200), conv(3, 8, 2, 100, { etapa: 'Perdido' })];
  const { p, gravacoes } = chatwootDeMentira(convs);
  const r1 = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r1.pessoas, 1); // a pessoa 8 só tem 1 caixa
  assert.equal(r1.gravadas, 2);
  assert.equal(gravacoes.find((g) => g.id === 3), undefined);
  assert.equal(convs[1]!.attrs.etapa, 'Agendado');
  assert.equal(convs[0]!.attrs.ia_pausada_por, 'equipe'); // pausa intacta
  assert.equal(convs[1]!.attrs.ia_pausada_por, undefined); // e não foi copiada
  const r2 = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r2.gravadas, 0);
  assert.equal(r2.comTrabalho, 0);
  // a menina muda a etapa na conversa mais velha: vai para a outra, e de novo o 3º ciclo é zero
  convs[0]!.attrs = { ...convs[0]!.attrs, etapa: 'Compareceu' };
  const r3 = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r3.gravadas, 2);
  assert.equal(convs[1]!.attrs.etapa, 'Compareceu');
  assert.equal((await cicloCartaoUnico(p, [2, 10], 'ligado')).gravadas, 0);
});

test('a dona é gravada por ÚLTIMO, e se uma conversa mudou no caminho NINGUÉM do grupo é gravado', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200, { etapa: 'Perdido' })];
  const { p, gravacoes } = chatwootDeMentira(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(gravacoes[gravacoes.length - 1]!.id, 2);
  const c2 = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)];
  const b = chatwootDeMentira(c2);
  b.mudarAntesDeGravar.add(2);
  await cicloCartaoUnico(b.p, [2, 10], 'ligado');
  assert.equal(b.gravacoes.length, 0);
});

test('só no papel: decide e conta, mas NÃO grava', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)];
  const { p, gravacoes } = chatwootDeMentira(convs);
  const r = await cicloCartaoUnico(p, [2, 10], 'seco');
  assert.equal(r.comTrabalho, 1);
  assert.equal(r.copias, 1);
  assert.equal(r.gravadas, 0);
  assert.equal(gravacoes.length, 0);
});

test('conversa que mudou entre a leitura e a gravação é pulada (o próximo ciclo decide de novo)', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)];
  const { p, gravacoes, mudarAntesDeGravar } = chatwootDeMentira(convs);
  mudarAntesDeGravar.add(2);
  const r = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r.puladas >= 1, true);
  assert.equal(gravacoes.some((g) => g.id === 2), false);
});

test('teto de gravações por ciclo; o resto fica para o próximo', async () => {
  const convs: ConversaCrua[] = [];
  for (let i = 0; i < MAX_GRAVACOES_POR_CICLO + 5; i++) convs.push(conv(100 + i * 2, 1000 + i, 2, 10, { etapa: 'Agendado' }), conv(101 + i * 2, 1000 + i, 10, 20));
  const { p } = chatwootDeMentira(convs);
  const r = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r.gravadas, MAX_GRAVACOES_POR_CICLO); // 10 pessoas inteiras (2 gravações cada)
  assert.ok(r.puladas >= 30);
  const porPessoa = new Map<number, number>();
  for (const c of convs) if (c.attrs[ATRIBUTO_CARIMBO]) porPessoa.set(c.contato, (porPessoa.get(c.contato) ?? 0) + 1);
  assert.ok([...porPessoa.values()].every((n) => n === 2), 'o teto nunca corta uma pessoa no meio');
});

test('duas conversas na MESMA caixa não são o caso (uma caixa só = nada a fazer)', async () => {
  const { p, gravacoes } = chatwootDeMentira([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 2, 200)]);
  const r = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(r.pessoas, 0);
  assert.equal(gravacoes.length, 0);
});
