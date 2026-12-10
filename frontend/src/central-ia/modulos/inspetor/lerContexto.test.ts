// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/modulos/inspetor/lerContexto.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lerContexto, tamanhoDasPartes } from './lerContexto.ts';

test('forma completa do agente: separa sistema, mensagens e ferramentas', () => {
  const c = lerContexto({
    model: 'm1',
    toolNames: ['a', 'b'],
    messages: [
      { role: 'system', content: 'abcd'.repeat(10) },
      { role: 'human', content: 'oi' },
      { role: 'ai', content: 'olá' },
    ],
  });
  assert.equal(c.tipo, 'completo');
  if (c.tipo !== 'completo') return;
  assert.equal(c.modelo, 'm1');
  assert.deepEqual(c.ferramentas, ['a', 'b']);
  assert.equal(c.sistema.length, 1);
  assert.equal(c.sistema[0]!.caracteres, 40);
  assert.equal(c.sistema[0]!.tokensAprox, 10);
  assert.equal(c.mensagens.length, 2);
  const t = tamanhoDasPartes(c);
  assert.equal(t.find((f) => f.chave === 'ferramentas')!.caracteres, 'a, b'.length);
});

test('chamada que falhou (só modelo e ferramentas): diz o motivo, não quebra', () => {
  const c = lerContexto({ model: 'm1', toolNames: ['a'] });
  assert.equal(c.tipo, 'sem_mensagens');
});

test('juiz e revisora: formato próprio, sem contexto de conversa', () => {
  assert.equal(lerContexto({ judge: true, conversationId: 1 }).tipo, 'outro_formato');
  assert.equal(lerContexto({ revisora: true }).tipo, 'outro_formato');
});

test('lixo: null, texto que não é JSON, lista, conteúdo que não é texto', () => {
  assert.equal(lerContexto(null).tipo, 'vazio');
  assert.equal(lerContexto(undefined).tipo, 'vazio');
  assert.equal(lerContexto('isto não é json').tipo, 'outro_formato');
  assert.equal(lerContexto([1, 2]).tipo, 'outro_formato');
  const c = lerContexto({ messages: [{ role: 'human', content: { a: 1 } }, 5, { content: 'sem papel' }] });
  assert.equal(c.tipo, 'completo');
  if (c.tipo === 'completo') {
    assert.equal(c.mensagens.length, 2);
    assert.equal(c.mensagens[1]!.papel, 'desconhecido');
  }
});

test('corpo que chegou como texto JSON também é lido', () => {
  const c = lerContexto(JSON.stringify({ model: 'x', toolNames: [], messages: [{ role: 'system', content: 's' }] }));
  assert.equal(c.tipo, 'completo');
});

test('ferramentas: lista vazia gera 0 itens (é isto que faz a tela dizer «nenhuma ferramenta»)', () => {
  const r = lerContexto({ model: 'm', toolNames: [], messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 'oi' }] });
  assert.equal(r.tipo, 'completo');
  if (r.tipo === 'completo') {
    assert.equal(r.ferramentas.length, 0);
    assert.equal(r.sistema.length, 1);
  }
});
