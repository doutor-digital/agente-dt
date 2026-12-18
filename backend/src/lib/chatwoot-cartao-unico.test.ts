/**
 * Cartão único: a conta de três pontas (carimbo), o ponto fixo (2º ciclo = zero gravação), o «só no papel» que não grava, o teto, a conversa que mudou no caminho,
 * e o que NUNCA é tocado (pausa da IA, atributos de fora do cartão).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';
import { criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import {
  caixasDoCartaoUnico, hojeEmBelem, ATRIBUTO_CARIMBO, ATRIBUTO_COPIOU, ATRIBUTO_DE, camposDeCopia, datasDaCopia, lerCopiados, origensDaCopia, atributosDepois, bloqueioDoCartaoUnico, portasDoChatwoot, varrerCartaoUnico, camposDoCartao, carimbo, CAMPOS_DO_CARTAO, cicloCartaoUnico, MAX_GRAVACOES_POR_CICLO, planoDaPessoa,
  type ConversaCrua, type Membro, type PortasCartaoUnico,
} from './chatwoot-cartao-unico.js';

const m = (id: number, caixa: number, atividade: number, attrs: Record<string, unknown>): Membro => ({ id, caixa, atividade, attrs });

test('catálogo: a automação existe, nasce desligada, tem seco e NÃO exige o seco antes (decisão da Suzanne, 14/12)', () => {
  assert.deepEqual(verificarCatalogo(), []);
  const a = automacaoPorId('chatwoot-cartao-unico')!;
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.notEqual(a.exigeSecoAntes, true);
  assert.match(a.pegadinha ?? "", /Decisão da Suzanne \(14\/12\): pode ser ligada direto em Parauapebas, sem passar pelo Só no papel/);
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

test('quem só leva o carimbo é gravado por ÚLTIMO, e se uma conversa mudou no caminho NINGUÉM do grupo é gravado', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200, { etapa: 'Perdido' })];
  const { p, gravacoes } = chatwootDeMentira(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(gravacoes.map((g) => g.id), [2, 1], 'a 2 recebe o Agendado (o vivo ganha do Perdido) e a 1 só leva o carimbo, por último');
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
  assert.equal(r.copiasPlanejadas, 1);
  assert.equal(r.copias, 0);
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

// ── senior 14/12: travas em código, conversa resolvida, releitura por conversa, ordem, conversa nova, contagem depois de gravar ──

test('conversa REABERTA ou nova (sem carimbo) só PREENCHE: o «Agendado 16/12» vivo NÃO vira o «Perdido 03/11» da reaberta, e o desencontro vai no log como CONFLITO', () => {
  const vivo = { etapa: 'Agendado', data_consulta: '2026-12-16', hora_consulta: '09:00', situacao_consulta: 'Agendado' };
  const p = planoDaPessoa([m(10, 3, 100, { ...vivo, [ATRIBUTO_CARIMBO]: carimbo(vivo) }), m(2, 10, 300, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', data_consulta: '2026-11-03' })])!;
  assert.deepEqual(p.cartao, vivo, 'o cartão vivo ganha, inteiro: nenhum campo da reaberta (nem a data velha) entra no bloco');
  assert.deepEqual(p.conflitos.sort(), ['data_consulta', 'etapa']);
  assert.deepEqual(p.gravar, [{ id: 2, motivo: 'cartao' }]);
  // só PREENCHE o que falta (bloco inteiro que o cartão vivo não tem)
  const p2 = planoDaPessoa([m(10, 3, 100, { etapa: 'Agendado', [ATRIBUTO_CARIMBO]: carimbo({ etapa: 'Agendado' }) }), m(2, 10, 300, { qualificacao: 'Quente' })])!;
  assert.deepEqual(p2.cartao, { etapa: 'Agendado', qualificacao: 'Quente' });
  assert.deepEqual(p2.conflitos, []);
  // a etapa de partida da conversa nova também não derruba nada
  const p3 = planoDaPessoa([m(1, 3, 100, { ...vivo, [ATRIBUTO_CARIMBO]: carimbo(vivo) }), m(2, 10, 300, { etapa: 'Novo lead' })])!;
  assert.deepEqual(p3.cartao, vivo);
});

test('BLOCOS: data+hora+situação+categoria andam juntas da MESMA conversa — nunca «16/12 às 15:00, Atendido» (data de uma, hora e situação de outra)', () => {
  const nova = { data_consulta: '2026-12-16', hora_consulta: '09:00', situacao_consulta: 'Agendado', categoria_consulta: 'Consulta' };
  const velha = { data_consulta: '2026-11-10', hora_consulta: '15:00', situacao_consulta: 'Atendido', categoria_consulta: 'Sessão' };
  const p = planoDaPessoa([m(1, 3, 300, nova), m(2, 10, 200, velha)])!;
  assert.deepEqual(p.cartao, nova, 'o bloco da conversa que ganha, inteiro');
  // a vencedora só tem a data: a hora e a situação da outra NÃO entram
  const p2 = planoDaPessoa([m(1, 3, 300, { data_consulta: '2026-12-16' }), m(2, 10, 200, velha)])!;
  assert.deepEqual(p2.cartao, { data_consulta: '2026-12-16' });
  assert.equal(p2.origens.data_consulta, 1);
  // próxima sessão + hora; etapa + motivo
  const p3 = planoDaPessoa([m(1, 3, 300, { proxima_sessao: '2026-12-20' }), m(2, 10, 200, { proxima_sessao: '2026-12-01', hora_sessao: '10:00' })])!;
  assert.deepEqual(p3.cartao, { proxima_sessao: '2026-12-20' });
  const p4 = planoDaPessoa([m(1, 3, 300, { etapa: 'Agendado' }), m(2, 10, 200, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' })])!;
  assert.deepEqual(p4.cartao, { etapa: 'Agendado' }, 'o motivo de perda da outra não gruda na etapa Agendado');
  // campos de blocos DIFERENTES e fora de bloco vêm de quem os tem
  const p5 = planoDaPessoa([m(1, 3, 300, { etapa: 'Agendado' }), m(2, 10, 200, { data_consulta: '2026-12-16', hora_consulta: '09:00', qualificacao: 'Quente' })])!;
  assert.deepEqual(p5.cartao, { etapa: 'Agendado', data_consulta: '2026-12-16', hora_consulta: '09:00', qualificacao: 'Quente' });
});

function chatDoLote(convs: ConversaCrua[], aoGravar?: (id: number) => void) {
  const chamadas: string[] = [];
  const p: PortasCartaoUnico = {
    listar: async () => convs.map((c) => ({ ...c, attrs: { ...c.attrs } })),
    daPessoa: async () => [],
    viva: async (id) => { chamadas.push('viva:' + id); const c = convs.find((x) => x.id === id)!; return { ...c, attrs: { ...c.attrs } }; },
    gravar: async (id, atributos) => { chamadas.push('grava:' + id); convs.find((x) => x.id === id)!.attrs = atributos; aoGravar?.(id); },
  };
  return { p, chamadas, convs };
}

test('RELÊ cada conversa logo antes da gravação DELA e mescla sobre essa leitura: a pausa que a equipe pôs no intervalo não é apagada', async () => {
  const convs = [conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)];
  const { p, chamadas } = chatDoLote(convs);
  // a equipe pausa a IA na conversa 2 DEPOIS da leitura do ciclo e ANTES da gravação dela
  const gravaOriginal = p.gravar;
  p.viva = async (id) => { chamadas.push('viva:' + id); const c = convs.find((x) => x.id === id)!; if (id === 2) c.attrs = { ...c.attrs, ia_pausada_por: 'equipe' }; return { ...c, attrs: { ...c.attrs } }; };
  void gravaOriginal;
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(convs[1]!.attrs.ia_pausada_por, 'equipe');
  assert.equal(convs[1]!.attrs.etapa, 'Agendado');
  // cada gravação é precedida da leitura DESSA conversa
  for (const id of [1, 2]) assert.ok(chamadas.indexOf('viva:' + id) < chamadas.indexOf('grava:' + id));
  assert.ok(chamadas.indexOf('grava:2') > chamadas.indexOf('viva:2'));
});

test('ordem: as conversas que RECEBEM o cartão são gravadas primeiro, as que só levam o carimbo por último', async () => {
  const cartao = { etapa: 'Agendado' };
  const convs = [conv(1, 7, 2, 300, { ...cartao, [ATRIBUTO_CARIMBO]: 'velho0000000' }), conv(2, 7, 10, 200)];
  const { p, chamadas } = chatDoLote(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  const g = chamadas.filter((c) => c.startsWith('grava:'));
  assert.deepEqual(g, ['grava:2', 'grava:1'], 'a 2 recebe o cartão; a 1 (a dona) só leva o carimbo, por último');
});

test('log: cópias, carimbos e conflitos só contam DEPOIS de gravar; no papel vão para os campos «planejados»', async () => {
  const a = chatDoLote([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200, { etapa: 'Perdido' })]);
  const seco = await cicloCartaoUnico(a.p, [2, 10], 'seco');
  assert.deepEqual([seco.copias, seco.carimbos, seco.conflitos, seco.gravadas], [0, 0, 0, 0]);
  assert.deepEqual([seco.copiasPlanejadas, seco.carimbosPlanejados, seco.conflitosPlanejados], [1, 1, 1]);
  const b = chatDoLote([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200, { etapa: 'Perdido' })]);
  const lig = await cicloCartaoUnico(b.p, [2, 10], 'ligado');
  assert.deepEqual([lig.copias, lig.carimbos, lig.conflitos, lig.gravadas], [1, 1, 1, 2]);
  // a conversa mudou no meio: nada foi gravado, nada é contado
  const c = chatDoLote([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)]);
  const viva = c.p.viva;
  c.p.viva = async (id) => { const r = await viva(id); if (r) r.attrs = { ...r.attrs, etapa: 'Mudou' }; return r; };
  const pulou = await cicloCartaoUnico(c.p, [2, 10], 'ligado');
  assert.deepEqual([pulou.copias, pulou.carimbos, pulou.conflitos, pulou.gravadas], [0, 0, 0, 0]);
});

function ctxDeMentira(lista: unknown[]) {
  const pedidos: string[] = [];
  const ctx = criarContextoChatwoot({ url: 'https://chat.exemplo', conta: 1, token: 't' }, {
    fetch: (async (url: string) => {
      pedidos.push(String(url));
      const pagina = Number(new URL(String(url)).searchParams.get('page') ?? '1');
      return new Response(JSON.stringify({ data: { payload: pagina === 1 ? lista : [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch,
  });
  return { ctx, pedidos };
}
const bruta = (id: number, caixa: number, status: string, attrs: Record<string, unknown>) => ({ id, inbox_id: caixa, status, last_activity_at: 1_800_000_000 + id, custom_attributes: attrs, meta: { sender: { id: 7, name: 'x', identifier: '', phone_number: '+5594999990000' } }, labels: [] });

test('conversa RESOLVIDA (a listagem é status=all) não entra na junção', async () => {
  const { ctx } = ctxDeMentira([bruta(1, 2, 'open', { etapa: 'Agendado' }), bruta(2, 10, 'resolved', { etapa: 'Perdido' }), bruta(3, 10, 'open', {})]);
  const lidas = await portasDoChatwoot(ctx).listar([2]);
  assert.deepEqual(lidas.map((c) => c.id).sort(), [1, 3]);
});

test('TRAVA DO CAPI em código: CAPI ligado na unidade com caixa do grupo no CAPI = bloqueado; liberado só com a variável (depois do PR #783 no ar)', () => {
  const SLUG = 'doutor-hernia-parauapebas';
  const comCaixa10 = { ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud' as const, wabaId: '7770001112223334' }] };
  aplicarConfigs([comCaixa10]);
  try {
    assert.equal(bloqueioDoCartaoUnico(SLUG, [3, 10], { CHATWOOT_CAPI_SLUGS: SLUG } as NodeJS.ProcessEnv), 'capi-ligado');
    assert.equal(bloqueioDoCartaoUnico(SLUG, [3, 10], { CHATWOOT_CAPI_SLUGS: SLUG, CHATWOOT_CARTAO_UNICO_COM_CAPI: '1', CHATWOOT_REGUA_SLUGS: '' } as NodeJS.ProcessEnv), null);
    assert.equal(bloqueioDoCartaoUnico(SLUG, [3, 10], {} as NodeJS.ProcessEnv), null, 'CAPI desligado: sem trava');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('TRAVA DA RÉGUA: caixa 2 com régua e caixa 10 com lista = bloqueado (a etapa copiada dispararia a régua da 2)', () => {
  const SLUG = 'doutor-hernia-parauapebas';
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [{ id: 2, tipo: 'cloud' }, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-ia', 'chatwoot-cartao-unico'] }] }]);
  try {
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], { CHATWOOT_REGUA_SLUGS: SLUG } as NodeJS.ProcessEnv), 'regua-ligada');
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], { CHATWOOT_REGUA_SLUGS: SLUG, CHATWOOT_CARTAO_UNICO_COM_REGUA: '1' } as NodeJS.ProcessEnv), null);
    assert.equal(bloqueioDoCartaoUnico(SLUG, [10], { CHATWOOT_REGUA_SLUGS: SLUG } as NodeJS.ProcessEnv), null, 'só a caixa da lista (fora do mapa da régua): nada a travar');
    assert.equal(bloqueioDoCartaoUnico(SLUG, [2, 10], {} as NodeJS.ProcessEnv), null, 'régua desligada: sem trava');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('varredura LIGADA com CAPI/régua ligados roda em «só no papel»: decide, mas NÃO grava', async () => {
  const SLUG = 'doutor-hernia-parauapebas';
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [{ id: 2, tipo: 'cloud' }, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-ia', 'chatwoot-cartao-unico'] }] }]);
  try {
    const lote = chatDoLote([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)]);
    const ctx = criarContextoChatwoot({ url: 'https://chat.exemplo', conta: 1, token: 't' }, { fetch: (async () => new Response('{}')) as unknown as typeof fetch });
    const e = { CHATWOOT_CARTAO_UNICO_SLUGS: SLUG, CHATWOOT_CARTAO_UNICO_CAIXAS: `${SLUG}:2+10`, CHATWOOT_REGUA_SLUGS: SLUG, CHATWOOT_API_TOKEN: 't', CHATWOOT_CONTA_ID: '1' } as unknown as NodeJS.ProcessEnv;
    await varrerCartaoUnico(ctx, e, () => lote.p);
    assert.ok(!lote.chamadas.some((c) => c.startsWith('grava:')), 'travado: nenhuma gravação');
    // régua liberada pela variável: grava
    const lote2 = chatDoLote([conv(1, 7, 2, 100, { etapa: 'Agendado' }), conv(2, 7, 10, 200)]);
    await varrerCartaoUnico(ctx, { ...e, CHATWOOT_CARTAO_UNICO_COM_REGUA: '1' } as NodeJS.ProcessEnv, () => lote2.p);
    assert.ok(lote2.chamadas.some((c) => c.startsWith('grava:')));
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('Sofia: juntarCartao é chamado UMA vez por turno, ANTES da 1ª leitura (fora do conversa() genérico)', async () => {
  const fonte = (await import('node:fs')).readFileSync(new URL('./chatwoot-ia.ts', import.meta.url), 'utf8');
  assert.match(fonte, /conversa: \(id\) => chat\.conversa\(id\),\s*\r?\n\s*\/\/ cartão único[^\n]*\r?\n\s*juntarCartao: \(conversa\) => juntarCartaoAntesDeLer\(ctx, conversa\)/);
  assert.equal(fonte.split('p.juntarCartao?.(m.conversa)').length - 1, 1, 'uma chamada só, em rodarSofia');
  assert.ok(fonte.indexOf('p.juntarCartao?.(m.conversa)') < fonte.indexOf('const lida = await p.conversa(m.conversa);'));
});

// ── a marca de quais campos vieram por cópia (contrato com o CAPI, #783) ─────────────────────────────

test('copiou: só quem RECEBE leva a marca, só com os campos que a cópia MUDOU; quem só leva o carimbo não leva', async () => {
  const convs = [conv(1, 7, 2, 300, { etapa: 'Agendado', data_consulta: '2026-12-20', qualificacao: 'Quente', [ATRIBUTO_CARIMBO]: 'velho0000000' }), conv(2, 7, 10, 200, { qualificacao: 'Quente' })];
  const { p } = chatDoLote(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(lerCopiados(convs[1]!.attrs), { etapa: 'Agendado', data_consulta: '2026-12-20' }, 'a qualificação já era dela: não é cópia');
  assert.equal(convs[0]!.attrs[ATRIBUTO_COPIOU], undefined, 'a de origem não leva');
  assert.deepEqual(camposDeCopia(convs[1]!.attrs).sort(), ['data_consulta', 'etapa']);
});

test('copiou: o que a menina mudou DEPOIS deixa de valer como cópia (volta a ser de origem); os outros seguem cópia', () => {
  const attrs = { etapa: 'Agendado', data_consulta: '2026-12-20', [ATRIBUTO_COPIOU]: JSON.stringify({ etapa: 'Agendado', data_consulta: '2026-12-20' }) };
  assert.deepEqual(camposDeCopia(attrs).sort(), ['data_consulta', 'etapa']);
  assert.deepEqual(camposDeCopia({ ...attrs, etapa: 'Compareceu' }), ['data_consulta']);
  assert.deepEqual(camposDeCopia({ ...attrs, etapa: '' }), ['data_consulta']);
  assert.deepEqual(camposDeCopia({ [ATRIBUTO_COPIOU]: 'não é json' }), []);
  assert.deepEqual(camposDeCopia({ [ATRIBUTO_COPIOU]: '[1,2]' }), []);
  assert.deepEqual(camposDeCopia({ etapa: 'Agendado', [ATRIBUTO_COPIOU]: JSON.stringify({ campo_inventado: 'x' }) }), [], 'só campo do cartão');
});

test('copiou: uma 2ª cópia soma ao que já era cópia (e não apaga a marca do que não mudou)', () => {
  const antes = { etapa: 'Agendado', [ATRIBUTO_COPIOU]: JSON.stringify({ etapa: 'Agendado' }) };
  const depois = atributosDepois(antes, { etapa: 'Agendado', fechou_tratamento: 'sim' }, true);
  assert.deepEqual(lerCopiados(depois), { etapa: 'Agendado', fechou_tratamento: 'sim' });
  const semMarca = atributosDepois({ etapa: 'Agendado' }, { etapa: 'Agendado' }, true);
  assert.equal(semMarca[ATRIBUTO_COPIOU], undefined, 'nada mudou por cópia: nenhuma marca');
});

test('de: a marca diz de QUAL conversa veio cada campo copiado (só em quem recebe); campo mudado depois perde a origem', async () => {
  const convs = [conv(1, 7, 2, 300, { etapa: 'Agendado', fechou_tratamento: 'sim', [ATRIBUTO_CARIMBO]: 'velho0000000' }), conv(2, 7, 10, 200)];
  const { p } = chatDoLote(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(origensDaCopia(convs[1]!.attrs), { etapa: 1, fechou_tratamento: 1 });
  assert.equal(convs[0]!.attrs[ATRIBUTO_DE], undefined, 'a origem não leva');
  assert.deepEqual(origensDaCopia({ ...convs[1]!.attrs, etapa: 'Perdido' }), { fechou_tratamento: 1 });
  assert.deepEqual(origensDaCopia({ [ATRIBUTO_DE]: 'lixo' }), {});
});

test('de: na união cada campo leva a conversa que o tinha (a 2 mudou e tem a data; a 1 tem a etapa)', () => {
  const p = planoDaPessoa([m(1, 2, 100, { etapa: 'Agendado' }), m(2, 10, 200, { data_consulta: '2026-12-20' })])!;
  assert.deepEqual(p.origens, { data_consulta: 2, etapa: 1 });
});

// ── senior 14/12 (CAPI): a PRIMEIRA junção é estado antigo (sem data); as seguintes levam a data; Agendado ≡ Confirmado ───────────────────────

test('em: na PRIMEIRA junção da pessoa o que se copia é estado ANTIGO (sem data); nas junções seguintes o campo leva a data da mudança na origem', async () => {
  const convs = [conv(1, 7, 2, 300, { etapa: 'Agendado', fechou_tratamento: 'sim' }), conv(2, 7, 10, 200)];
  const { p } = chatDoLote(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(lerCopiados(convs[1]!.attrs), { etapa: 'Agendado', fechou_tratamento: 'sim' });
  assert.deepEqual(datasDaCopia(convs[1]!.attrs), {}, 'primeira junção: nenhum campo leva data (nunca gera evento)');
  assert.deepEqual(origensDaCopia(convs[1]!.attrs), { etapa: 1, fechou_tratamento: 1 });
  // agora a conversa de origem muda (já é um grupo JUNTO): a cópia leva a data
  const antes = Date.now();
  convs[0]!.attrs = { ...convs[0]!.attrs, etapa: 'Compareceu' };
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  const datas = datasDaCopia(convs[1]!.attrs);
  assert.deepEqual(Object.keys(datas), ['etapa'], 'só o campo que mudou leva data; o antigo segue sem data');
  assert.ok(Date.parse(datas.etapa!) >= antes - 1000 && Date.parse(datas.etapa!) <= Date.now() + 1000);
  assert.deepEqual(origensDaCopia(convs[1]!.attrs), { etapa: 1, fechou_tratamento: 1 });
});

test('Agendado e Confirmado são a MESMA consulta: o campo segue como cópia; outra etapa deixa de ser cópia', () => {
  const marca = { [ATRIBUTO_COPIOU]: JSON.stringify({ etapa: 'Agendado' }) };
  assert.deepEqual(camposDeCopia({ etapa: 'Agendado', ...marca }), ['etapa']);
  assert.deepEqual(camposDeCopia({ etapa: 'Confirmado', ...marca }), ['etapa']);
  assert.deepEqual(camposDeCopia({ etapa: 'confirmado ', ...marca }), ['etapa']);
  assert.deepEqual(camposDeCopia({ etapa: 'Compareceu', ...marca }), []);
  assert.deepEqual(camposDeCopia({ etapa: 'Perdido', ...marca }), []);
});

// ── 1ª JUNÇÃO (decisão de 14/12): regra única e simples ─────────────────────────────────────────────────────────

const HOJE = '2026-12-14';
const VIVO = { etapa: 'Agendado', data_consulta: '2026-12-16', hora_consulta: '09:00', situacao_consulta: 'Agendado' };

test('1ª junção, as duas SEM carimbo: a consulta de hoje em diante ganha do Perdido velho (o caso comum), qualquer que seja a mais recente', () => {
  const reaberta = { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', data_consulta: '2026-11-03' };
  for (const [a, b] of [[300, 100], [100, 300]] as const) {
    const p = planoDaPessoa([m(10, 3, a, VIVO), m(2, 10, b, reaberta)], HOJE)!;
    assert.deepEqual(p.cartao, VIVO, 'o Agendado 16/12 vive; o Perdido 03/11 não apaga');
    assert.ok(p.conflitos.includes('etapa'), 'o desencontro vai no log');
    assert.deepEqual(p.gravar.map((g) => g.id).sort((x, y) => x - y), [2, 10]);
  }
});

test('1ª junção: consulta futura ganha de consulta PASSADA e de vazio; encerrada (Perdido/Frio) só PREENCHE o que falta', () => {
  const passada = { etapa: 'Pós-consulta', data_consulta: '2026-11-20', hora_consulta: '15:00', situacao_consulta: 'Atendido' };
  const p = planoDaPessoa([m(1, 3, 300, passada), m(2, 10, 100, { data_consulta: '2026-12-18', hora_consulta: '10:00' })], HOJE)!;
  assert.equal(p.cartao.data_consulta, '2026-12-18');
  assert.equal(p.cartao.hora_consulta, '10:00');
  assert.ok(!('situacao_consulta' in p.cartao), 'a situação «Atendido» da consulta passada não gruda na consulta nova (bloco inteiro de uma só)');
  // a encerrada só preenche: o que o vivo não tem (a qualificação) vem dela
  const q = planoDaPessoa([m(1, 3, 100, { etapa: 'Agendado' }), m(2, 10, 300, { etapa: 'Perdido', qualificacao: 'Morno' })], HOJE)!;
  assert.deepEqual(q.cartao, { etapa: 'Agendado', qualificacao: 'Morno' });
});

test('1ª junção: conversa NOVA da caixa 2 marcada «Agendado» antes da 1ª passada NÃO perde (nem para o Perdido velho, nem para consulta passada)', () => {
  const nova = { etapa: 'Agendado' };
  assert.deepEqual(planoDaPessoa([m(1, 2, 500, nova), m(2, 10, 100, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' })], HOJE)!.cartao, nova);
  assert.deepEqual(planoDaPessoa([m(2, 10, 100, { etapa: 'Perdido' }), m(1, 2, 500, nova)], HOJE)!.cartao, nova);
  const passada = { etapa: 'Pós-consulta', data_consulta: '2026-10-01', situacao_consulta: 'Atendido' };
  assert.equal(planoDaPessoa([m(1, 2, 500, nova), m(2, 10, 900, passada)], HOJE)!.cartao.etapa, 'Agendado');
});

test('1ª junção: DUAS consultas futuras diferentes = conflito real: NÃO copia nada, deixa como está nas duas e conta o conflito no log', async () => {
  // datas longe no futuro: o ciclo lê o relógio de verdade, e uma data fixa «de amanhã» vence (16/12/2026 venceu e quebrou a suíte)
  const a = { etapa: 'Agendado', data_consulta: '2099-01-16', hora_consulta: '09:00' };
  const b = { etapa: 'Agendado', data_consulta: '2099-01-18', hora_consulta: '14:00' };
  const p = planoDaPessoa([m(1, 3, 100, a), m(2, 10, 200, b)], HOJE)!;
  assert.equal(p.origem, 'conflito');
  assert.deepEqual(p.gravar, []);
  assert.ok(p.conflitos.length > 0);
  // a mesma data com hora diferente também é conflito; a MESMA consulta nas duas não é
  assert.equal(planoDaPessoa([m(1, 3, 100, a), m(2, 10, 200, { ...a, hora_consulta: '10:00' })], HOJE)!.origem, 'conflito');
  assert.notEqual(planoDaPessoa([m(1, 3, 100, a), m(2, 10, 200, { ...a })], HOJE)!.origem, 'conflito');
  // no ciclo: nada é gravado e o resumo conta
  const convs = [conv(1, 7, 2, 100, a), conv(2, 7, 10, 200, b)];
  const { p: portas, gravacoes } = chatwootDeMentira(convs);
  const r = await cicloCartaoUnico(portas, [2, 10], 'ligado');
  assert.equal(gravacoes.length, 0);
  assert.equal(r.conflitosReais, 1);
  assert.deepEqual(convs.map((c) => c.attrs.data_consulta), ['2099-01-16', '2099-01-18'], 'cada uma como estava');
});

test('hojeEmBelem: UTC−3', () => {
  assert.equal(hojeEmBelem(new Date('2026-12-15T02:30:00Z')), '2026-12-14');
  assert.equal(hojeEmBelem(new Date('2026-12-15T03:30:00Z')), '2026-12-15');
});

test('as caixas do cartão único vêm de LISTA EXPLÍCITA por unidade: a caixa 3 fica de fora; sem a lista não junta nada', () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [{ id: 2, tipo: 'cloud' }, { id: 3, tipo: 'cloud' }, { id: 4, tipo: 'historico' }, { id: 10, tipo: 'cloud' }] }]);
  try {
    const e = (v: string | undefined) => ({ CHATWOOT_CARTAO_UNICO_CAIXAS: v }) as unknown as NodeJS.ProcessEnv;
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e('doutor-hernia-parauapebas:2+10')), [2, 10]);
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e(undefined)), [], 'sem lista: nada');
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e('outra:2+10')), [], 'lista de outra unidade');
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e('doutor-hernia-parauapebas:2')), [], 'menos de 2 caixas: nada');
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e('doutor-hernia-parauapebas:2+4+10')), [2, 10], 'histórico nunca entra');
    assert.deepEqual(caixasDoCartaoUnico('doutor-hernia-parauapebas', e('doutor-hernia-parauapebas:2+99')), [2], 'caixa que não é da unidade não conta (e com menos de 2 o ciclo não roda)');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('conversa NOVA/REABERTA que recebe a cópia SEM carimbo próprio nunca leva data: o «Fechou» antigo da caixa 2 não vira Purchase de hoje, nem o «Agendado» um AddToCart (pessoa já junta, anúncio 60 dias depois)', async () => {
  for (const antigo of [{ etapa: 'Pós-consulta', fechou_tratamento: 'sim' }, { etapa: 'Agendado' }]) {
    const carimbada = { ...antigo, [ATRIBUTO_CARIMBO]: carimbo(antigo) }; // a conversa da caixa 2 já foi junta há tempos
    const convs = [conv(1, 7, 2, 100, carimbada), conv(2, 7, 10, 900)]; // a conversa NOVA da caixa 10 (sem carimbo) acabou de abrir
    const { p } = chatDoLote(convs);
    await cicloCartaoUnico(p, [2, 10], 'ligado');
    assert.deepEqual(lerCopiados(convs[1]!.attrs), antigo, 'recebeu o cartão por cópia');
    assert.deepEqual(datasDaCopia(convs[1]!.attrs), {}, '…mas SEM data: nunca gera evento');
    assert.ok(typeof convs[1]!.attrs[ATRIBUTO_CARIMBO] === 'string', 'agora tem carimbo');
    // depois (já com carimbo), a mudança REAL na origem leva a data
    convs[0]!.attrs = { ...convs[0]!.attrs, etapa: 'Compareceu' };
    await cicloCartaoUnico(p, [2, 10], 'ligado');
    assert.deepEqual(Object.keys(datasDaCopia(convs[1]!.attrs)), ['etapa']);
  }
});

// ── senior 14/12 (2): «Perdido» não entra quando há consulta futura; sem data quando a ORIGEM não tem carimbo ────────────────────────────────

const SESSAO = { data_consulta: '2026-12-16', hora_consulta: '09:00', situacao_consulta: 'Agendado', categoria_consulta: 'Sessão' }; // consulta futura SEM etapa (as 17 de hoje são todas Sessão)

test('1ª junção: conversa viva com Sessão 16/12 SEM etapa + reaberta «Perdido»: o Perdido NÃO entra, a véspera da sessão não cai, e o desencontro conta como conflito', () => {
  const reaberta = { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' };
  for (const [a, b] of [[300, 100], [100, 300]] as const) {
    const p = planoDaPessoa([m(10, 3, a, SESSAO), m(2, 10, b, reaberta)], HOJE)!;
    assert.deepEqual(p.cartao, SESSAO, 'sem etapa e sem motivo de perda: o Perdido da reaberta não entra');
    assert.deepEqual(p.conflitos, ['etapa']);
  }
  // sem consulta futura em lugar nenhum, o Perdido segue valendo (a regra é só contra o Perdido que apaga uma consulta viva)
  assert.equal(planoDaPessoa([m(10, 3, 300, { qualificacao: 'Quente' }), m(2, 10, 100, reaberta)], HOJE)!.cartao.etapa, 'Perdido');
});

test('grupo JÁ junto: viva carimbada com Sessão 16/12 sem etapa + reaberta «Perdido» sem carimbo: o Perdido NÃO entra e vai como conflito', () => {
  const p = planoDaPessoa([m(10, 3, 100, { ...SESSAO, [ATRIBUTO_CARIMBO]: carimbo(SESSAO) }), m(2, 10, 300, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' })], HOJE)!;
  assert.deepEqual(p.cartao, SESSAO);
  assert.deepEqual(p.conflitos, ['etapa']);
  assert.deepEqual(p.gravar, [{ id: 2, motivo: 'cartao' }]);
});

test('sem data também quando a ORIGEM do campo não tem carimbo (o «Fechou» antigo de uma conversa nova/reaberta não vira Purchase de hoje)', async () => {
  const joint = { etapa: 'Agendado' };
  // R (caixa 2) já é junta; N (caixa 10) é nova, SEM carimbo, com um fechamento antigo que R não tem: R PREENCHE com ele, e o campo não leva data
  const convs = [conv(1, 7, 2, 100, { ...joint, [ATRIBUTO_CARIMBO]: carimbo(joint) }), conv(2, 7, 10, 900, { fechou_tratamento: 'sim' })];
  const { p } = chatDoLote(convs);
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.equal(convs[0]!.attrs.fechou_tratamento, 'sim', 'a junta preencheu o que faltava');
  assert.deepEqual(lerCopiados(convs[0]!.attrs), { fechou_tratamento: 'sim' });
  assert.deepEqual(datasDaCopia(convs[0]!.attrs), {}, 'origem sem carimbo: estado antigo, sem data');
  // controle: origem COM carimbo que muda depois leva a data
  convs[1]!.attrs = { ...convs[1]!.attrs, etapa: 'Compareceu' };
  await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.deepEqual(Object.keys(datasDaCopia(convs[0]!.attrs)), ['etapa']);
});

// ── senior 14/12 (3): Perdido de conversa CARIMBADA vale; consulta desmarcada não é «de pé»; tudo quieto = 0 gravações ─────────────────────────

test('pessoa JÁ junta: a equipe marca Perdido + Desmarcado (data futura fica no cartão): Perdido e motivo ficam nas duas e os ciclos 2 e 3 gravam 0', async () => {
  const junto = { etapa: 'Agendado', data_consulta: '2099-01-10', hora_consulta: '09:00', situacao_consulta: 'Agendado' };
  const convs = [conv(1, 7, 2, 100, { ...junto, [ATRIBUTO_CARIMBO]: carimbo(junto) }), conv(2, 7, 10, 200, { ...junto, [ATRIBUTO_CARIMBO]: carimbo(junto) })];
  const { p } = chatDoLote(convs);
  convs[0]!.attrs = { ...convs[0]!.attrs, etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', situacao_consulta: 'Desmarcado' };
  const c1 = await cicloCartaoUnico(p, [2, 10], 'ligado');
  assert.ok(c1.gravadas > 0, 'o ciclo 1 copia o Perdido');
  for (let ciclo = 2; ciclo <= 3; ciclo++) {
    const r = await cicloCartaoUnico(p, [2, 10], 'ligado');
    assert.equal(r.gravadas, 0, `ciclo ${ciclo}: 0 gravações`);
  }
  for (const c of convs) {
    assert.equal(c.attrs.etapa, 'Perdido');
    assert.equal(c.attrs.motivo_nao_agendamento, 'Sem interesse');
    assert.equal(c.attrs.situacao_consulta, 'Desmarcado');
  }
});

test('Perdido de conversa CARIMBADA vale mesmo com consulta futura de pé na outra (só o de conversa sem carimbo é barrado)', () => {
  const agendado = { etapa: 'Agendado', data_consulta: '2099-01-10', situacao_consulta: 'Agendado' };
  const perdido = { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' };
  const p = planoDaPessoa([m(1, 2, 100, { ...agendado, [ATRIBUTO_CARIMBO]: carimbo(agendado) }), m(2, 10, 300, { ...perdido, [ATRIBUTO_CARIMBO]: carimbo(perdido) })], HOJE)!;
  assert.equal(p.cartao.etapa, 'Perdido');
});

test('consulta Desmarcada não é «de pé»: não barra o Perdido da conversa sem carimbo', () => {
  const desm = { data_consulta: '2099-01-10', situacao_consulta: 'Desmarcado' };
  const p = planoDaPessoa([m(1, 2, 300, { ...desm, [ATRIBUTO_CARIMBO]: carimbo(desm) }), m(2, 10, 100, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' })], HOJE)!;
  assert.equal(p.cartao.etapa, 'Perdido');
});
