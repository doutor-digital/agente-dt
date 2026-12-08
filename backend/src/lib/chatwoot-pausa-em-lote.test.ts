/**
 * Pausa em lote SEM mensagem (o script do 0153 põe `ia-pausada` nas conversas com gente atendendo ANTES de ligar a Sofia). Nomes e ids inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATRIBUTO_PAUSADA_POR, despausarSemMensagem, emLote, ETIQUETA_PAUSA, pausar, pausarSemMensagem, type ConversaDaPausa, type PortaDaPausa } from './chatwoot-pausa.js';

const POR = 'ops sofia-0153-joao.sh';

/** Chatwoot de mentira: guarda as conversas e TUDO o que foi chamado (para provar que nenhuma mensagem sai). */
function mundo(conversas: Record<number, Partial<ConversaDaPausa>>) {
  const estado: Record<number, ConversaDaPausa> = {};
  for (const [id, c] of Object.entries(conversas)) estado[Number(id)] = { etiquetas: [], atendente: null, attrs: {}, status: 'open', ...c };
  const chamadas: string[] = [];
  const p: PortaDaPausa = {
    async conversa(id) {
      chamadas.push(`conversa ${id}`);
      if (!estado[id]) throw Object.assign(new Error('nao existe'), { status: 404 });
      return JSON.parse(JSON.stringify(estado[id]));
    },
    async etiquetas(id, lista) {
      chamadas.push(`etiquetas ${id}`);
      estado[id]!.etiquetas = [...lista];
    },
    async atribuir(id) {
      chamadas.push(`atribuir ${id}`);
    },
    async atributos(id, attrs) {
      chamadas.push(`atributos ${id}`);
      estado[id]!.attrs = { ...attrs };
    },
    async nota(id) {
      chamadas.push(`nota ${id}`);
    },
    agora: () => new Date('2026-12-08T20:00:00Z'),
  };
  return { p, estado, chamadas };
}

test('pausa em lote: etiqueta + atributos NO MESMO formato de `pausar`, sem nota, sem atribuição, sem mensagem', async () => {
  const a = mundo({ 1: { etiquetas: ['vip'], attrs: { kommo_etapa: 'AGENDADO' } } });
  assert.equal(await pausarSemMensagem(1, POR, a.p), 'pausou');
  assert.deepEqual(a.estado[1]!.etiquetas, ['vip', ETIQUETA_PAUSA], 'mantém as etiquetas que já havia');
  assert.deepEqual(a.estado[1]!.attrs, { kommo_etapa: 'AGENDADO', [ATRIBUTO_PAUSADA_POR]: POR, ia_pausada_em: '2026-12-08T20:00:00.000Z' }, 'mantém os atributos e põe os dois da pausa');
  assert.ok(!a.chamadas.some((c) => c.startsWith('nota') || c.startsWith('atribuir')), `nada de nota nem atribuição: ${a.chamadas.join(' | ')}`);
  // o formato é o mesmo que a pausa normal grava (só muda quem pausou e a nota)
  const b = mundo({ 2: { etiquetas: ['vip'], attrs: { kommo_etapa: 'AGENDADO' } } });
  await pausar(2, { tipo: 'celular' }, b.p);
  assert.deepEqual(Object.keys(a.estado[1]!.attrs).sort(), Object.keys(b.estado[2]!.attrs).sort());
  assert.deepEqual(a.estado[1]!.etiquetas, b.estado[2]!.etiquetas);
});

test('pausa em lote: só aberta/pendente/adiada (resolvida não); já pausada fica como está; simular só lê', async () => {
  const w = mundo({
    1: { status: 'open' },
    2: { status: 'pending' },
    3: { status: 'resolved' },
    4: { status: 'snoozed' },
    5: { etiquetas: [ETIQUETA_PAUSA], attrs: { [ATRIBUTO_PAUSADA_POR]: 'Ana' } },
  });
  const sim = await emLote([1, 2, 3, 4, 5], (id) => pausarSemMensagem(id, POR, w.p, { simular: true }));
  assert.deepEqual(sim.map((r) => r.resultado), ['pausou', 'pausou', 'ignorada', 'pausou', 'ja-pausada']);
  assert.ok(w.chamadas.every((c) => c.startsWith('conversa ')), 'simular: só leituras');
  const real = await emLote([1, 2, 3, 4, 5], (id) => pausarSemMensagem(id, POR, w.p));
  assert.deepEqual(real.map((r) => r.resultado), ['pausou', 'pausou', 'ignorada', 'pausou', 'ja-pausada']);
  // uma rodada que caiu no meio: a conversa que o script já pausou volta como «nossa» (para o estado), a de outra pessoa não
  const outra = await emLote([1, 5], (id) => pausarSemMensagem(id, POR, w.p));
  assert.deepEqual(outra.map((r) => r.resultado), ['ja-pausada-nossa', 'ja-pausada']);
  assert.equal(w.estado[5]!.attrs[ATRIBUTO_PAUSADA_POR], 'Ana', 'a pausa de outra pessoa não é tocada');
  assert.deepEqual(w.estado[3]!.etiquetas, [], 'a resolvida não é tocada');
  assert.deepEqual(w.estado[4]!.etiquetas, [ETIQUETA_PAUSA], 'a adiada volta sozinha para «aberta»: também pausa');
});

test('pausa em lote: a falha de uma conversa não impede as outras, e é devolvida', async () => {
  const w = mundo({ 1: {}, 3: {} });
  const r = await emLote([1, 2, 3], (id) => pausarSemMensagem(id, POR, w.p));
  assert.deepEqual(r.map((x) => x.resultado), ['pausou', 'falhou', 'pausou']);
  assert.match(r[1]!.erro ?? '', /nao existe/);
});

test('pausa em lote: a etiqueta que não ficou na conversa NÃO passa por feita', async () => {
  const w = mundo({ 1: {} });
  w.p.etiquetas = async () => undefined; // o Chatwoot disse ok e não gravou
  await assert.rejects(() => pausarSemMensagem(1, POR, w.p), /não ficou na conversa 1/);
});

test('desfazer: tira SÓ a pausa que o script pôs; a de outro motivo, a que já saiu e a de outra pessoa ficam', async () => {
  const w = mundo({ 1: {}, 2: {}, 3: { etiquetas: [ETIQUETA_PAUSA], attrs: { [ATRIBUTO_PAUSADA_POR]: 'Ana', ia_pausada_em: 'x' } }, 4: { attrs: { kommo_etapa: 'X' } } });
  await pausarSemMensagem(1, POR, w.p);
  await pausarSemMensagem(2, POR, w.p);
  w.chamadas.length = 0;
  const r = await emLote([1, 2, 3, 4], (id) => despausarSemMensagem(id, POR, w.p));
  assert.deepEqual(r.map((x) => x.resultado), ['reativou', 'reativou', 'nao-era-nossa', 'nao-estava-pausada']);
  assert.deepEqual(w.estado[1]!.etiquetas, []);
  assert.ok(!(ATRIBUTO_PAUSADA_POR in w.estado[1]!.attrs) && !('ia_pausada_em' in w.estado[1]!.attrs));
  assert.deepEqual(w.estado[3]!.etiquetas, [ETIQUETA_PAUSA], 'a pausa da Ana continua');
  assert.ok(!w.chamadas.some((c) => c.startsWith('nota')), 'sem nota');
});

test('pausa em lote: se os atributos não gravam, a etiqueta volta (nunca fica pausa sem a marca de quem pôs) e o erro é devolvido', async () => {
  const w = mundo({ 1: { etiquetas: ['vip'] } });
  w.p.atributos = async () => {
    throw new Error('Chatwoot 503');
  };
  const r = await emLote([1], (id) => pausarSemMensagem(id, POR, w.p));
  assert.equal(r[0]!.resultado, 'falhou');
  assert.deepEqual(w.estado[1]!.etiquetas, ['vip'], 'a etiqueta ia-pausada foi tirada de volta');
});

test('desfazer: os atributos saem ANTES da etiqueta (se cair no meio, a etiqueta segue com a marca e dá para tentar de novo)', async () => {
  const w = mundo({ 1: {} });
  await pausarSemMensagem(1, POR, w.p);
  const ordem: string[] = [];
  const etiquetas = w.p.etiquetas;
  const atributos = w.p.atributos;
  w.p.etiquetas = async (id, l) => (ordem.push('etiquetas'), etiquetas(id, l));
  w.p.atributos = async (id, a) => (ordem.push('atributos'), atributos(id, a));
  await despausarSemMensagem(1, POR, w.p);
  assert.deepEqual(ordem, ['atributos', 'etiquetas']);
});

test('desfazer: se a etiqueta não sai, a marca VOLTA (a etiqueta nunca fica sem dono) e o erro é devolvido; na segunda tentativa a conversa ainda é reconhecida como do script', async () => {
  const w = mundo({ 1: {} });
  await pausarSemMensagem(1, POR, w.p);
  const etiquetas = w.p.etiquetas;
  w.p.etiquetas = async () => {
    throw new Error('Chatwoot 429');
  };
  const r = await emLote([1], (id) => despausarSemMensagem(id, POR, w.p));
  assert.equal(r[0]!.resultado, 'falhou');
  assert.equal(w.estado[1]!.attrs[ATRIBUTO_PAUSADA_POR], POR, 'a marca voltou');
  assert.deepEqual(w.estado[1]!.etiquetas, [ETIQUETA_PAUSA]);
  w.p.etiquetas = etiquetas;
  assert.equal(await despausarSemMensagem(1, POR, w.p), 'reativou', 'a segunda tentativa a reconhece e solta');
  assert.deepEqual(w.estado[1]!.etiquetas, []);
});
