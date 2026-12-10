// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/registros.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FonteDoRegistro } from './contratos.ts';
import {
  FILTROS_DE_MONTAGEM_PADRAO,
  alertasDoRegistro,
  chaveDaLista,
  contagemPorSituacao,
  descricaoDaConversa,
  estadoDaLista,
  formatarIdade,
  ordenarFontesPorGravidade,
  pedidoDeRegistros,
  quantidadeDaFonte,
  rotuloDaFonte,
  rotuloDaSituacaoDaFonte,
  rotuloDoDetalhe,
  tamanhoDoRegistro,
  temAlerta,
  textoDaLigacao,
  tomDaSituacao,
} from './registros.ts';

const fonte = (nome: string, situacao: string, extra: Partial<FonteDoRegistro> = {}): FonteDoRegistro =>
  ({ fonte: nome, situacao, quantidade: null, total_disponivel: null, idade_do_dado_s: null, ms: null, detalhe: null, ...extra }) as FonteDoRegistro;

test('rótulos em português para situação, fonte e detalhe', () => {
  assert.equal(rotuloDaSituacaoDaFonte('cortada'), 'Cortada');
  assert.equal(rotuloDaSituacaoDaFonte('inexistente_no_canal'), 'Não existe neste canal');
  assert.equal(rotuloDaFonte('historico_do_checkpoint'), 'Histórico da conversa (checkpoint)');
  assert.equal(rotuloDoDetalhe('poda_do_historico'), 'histórico podado');
  assert.equal(rotuloDoDetalhe(null), null);
});

test('valor que a tela não conhece aparece CRU, sem quebrar (inclusive nomes do protótipo de Object)', () => {
  assert.equal(rotuloDaFonte('fonte_nova_do_backend'), 'fonte_nova_do_backend');
  assert.equal(rotuloDaSituacaoDaFonte('em_cache'), 'em_cache');
  assert.equal(rotuloDoDetalhe('motivo_novo'), 'motivo_novo');
  assert.equal(rotuloDaFonte('toString'), 'toString');
  assert.equal(tomDaSituacao('em_cache'), 'info');
});

test('falhou e cortada saltam aos olhos; desligada e inexistente_no_canal NÃO são erro', () => {
  assert.equal(tomDaSituacao('falhou'), 'critico');
  assert.equal(tomDaSituacao('cortada'), 'atencao');
  assert.equal(tomDaSituacao('desligada'), 'neutro');
  assert.equal(tomDaSituacao('inexistente_no_canal'), 'neutro');
  assert.equal(tomDaSituacao('usada'), 'bom');
  const fontes = [fonte('a', 'usada'), fonte('b', 'desligada'), fonte('c', 'cortada'), fonte('d', 'situacao_nova'), fonte('e', 'falhou'), fonte('f', 'vazia')];
  assert.deepEqual(ordenarFontesPorGravidade(fontes).map((f) => f.fonte), ['e', 'c', 'd', 'f', 'a', 'b']);
  const a = alertasDoRegistro({ fontes, errosDeLeitura: [{ fonte: 'memoria_do_lead', tipo: 'P2024' }] });
  assert.deepEqual(a, { falhou: 1, cortada: 1, errosDeLeitura: 1 });
  assert.equal(temAlerta(a), true);
  assert.equal(temAlerta(alertasDoRegistro({ fontes: [fonte('a', 'desligada'), fonte('b', 'inexistente_no_canal')], errosDeLeitura: [] })), false);
  assert.deepEqual(contagemPorSituacao(fontes).map((c) => c.situacao), ['falhou', 'cortada', 'situacao_nova', 'vazia', 'usada', 'desligada']);
});

test('quantidade, idade e conversa', () => {
  assert.equal(quantidadeDaFonte({ quantidade: 50, total_disponivel: 70 }), '50 de 70');
  assert.equal(quantidadeDaFonte({ quantidade: 3, total_disponivel: null }), '3');
  assert.equal(quantidadeDaFonte({ quantidade: null, total_disponivel: null }), '—');
  assert.equal(formatarIdade(null), '—');
  assert.equal(formatarIdade(45), '45 s');
  assert.equal(formatarIdade(300), '5 min');
  assert.equal(formatarIdade(7200), '2 h');
  assert.equal(formatarIdade(3 * 86_400), '3 d');
  assert.equal(descricaoDaConversa({ canal: 'kommo', threadId: 'unit-x-lead-1', contaChatwoot: null, conversaChatwoot: null }), 'unit-x-lead-1');
  assert.equal(descricaoDaConversa({ canal: 'chatwoot', threadId: null, contaChatwoot: 4, conversaChatwoot: 2854 }), 'conta 4 · conversa 2854');
  assert.equal(descricaoDaConversa({ canal: 'chatwoot', threadId: null, contaChatwoot: null, conversaChatwoot: 9 }), 'conta do ambiente · conversa 9');
});

test('tamanho: prefixo e dinâmico nulos (string única) mostram só o total; total nulo = nada registrado; soma que não bate é sinalizada', () => {
  assert.deepEqual(tamanhoDoRegistro({ caracteresPrefixo: 18200, caracteresDinamico: 3150, caracteresTotal: 21350 }), { tipo: 'dividido', prefixo: 18200, dinamico: 3150, total: 21350, confere: true });
  assert.deepEqual(tamanhoDoRegistro({ caracteresPrefixo: null, caracteresDinamico: null, caracteresTotal: 9000 }), { tipo: 'so_total', total: 9000 });
  assert.deepEqual(tamanhoDoRegistro({ caracteresPrefixo: null, caracteresDinamico: null, caracteresTotal: null }), { tipo: 'sem_registro' });
  assert.equal((tamanhoDoRegistro({ caracteresPrefixo: 10, caracteresDinamico: 5, caracteresTotal: 99 }) as { confere: boolean }).confere, false);
});

test('ligação indisponivel_sem_trace_id NUNCA vira «sem chamadas»', () => {
  const t = textoDaLigacao('indisponivel_sem_trace_id', 0);
  assert.equal(t.tipo, 'nao_ligado');
  assert.match(t.titulo, /Não foi possível ligar este registro às chamadas ao modelo/);
  assert.doesNotMatch(t.titulo, /Nenhuma chamada/);
  assert.match(t.texto, /NÃO quer dizer que não houve chamada/);
  // ligado de verdade e sem chamadas: aí sim é «nenhuma»
  assert.match(textoDaLigacao('trace_id', 0).titulo, /Nenhuma chamada ao modelo ligada/);
  assert.match(textoDaLigacao('contexto_registro_id', 2).titulo, /2 chamadas/);
  assert.match(textoDaLigacao('ligacao_nova', 1).texto, /ligacao_nova/);
});

test('SEM CLÍNICA: não há pedido (a tela pede a clínica, não chama a API sem unitId)', () => {
  assert.equal(pedidoDeRegistros(null, FILTROS_DE_MONTAGEM_PADRAO), null);
  assert.equal(pedidoDeRegistros('', FILTROS_DE_MONTAGEM_PADRAO), null);
  assert.equal(estadoDaLista(null, 'ok', 10), 'pedir_clinica');
  assert.equal(estadoDaLista(null, 'carregando', 0), 'pedir_clinica');
});

test('pedido: clínica vira unitId, canal passa, período vira «de» (e «tudo» não manda «de»); nada vazio vai na URL', () => {
  const agora = Date.parse('2026-12-10T12:00:00Z');
  assert.deepEqual(pedidoDeRegistros('u1', FILTROS_DE_MONTAGEM_PADRAO, { agora }), { unitId: 'u1', limite: 50 });
  assert.deepEqual(pedidoDeRegistros('u1', { canal: 'chatwoot', periodo: '24h' }, { agora }), { unitId: 'u1', limite: 50, canal: 'chatwoot', de: '2026-12-09T12:00:00.000Z' });
  assert.deepEqual(pedidoDeRegistros('u1', { canal: 'kommo', periodo: '1h' }, { agora, antes: '2026-12-10T11:00:00.000Z|abc', limite: 200 }), {
    unitId: 'u1',
    limite: 200,
    canal: 'kommo',
    de: '2026-12-10T11:00:00.000Z',
    antes: '2026-12-10T11:00:00.000Z|abc',
  });
});

test('a chave da lista muda com clínica, canal e período, e SÓ com eles (não com o relógio)', () => {
  const k = chaveDaLista('u1', FILTROS_DE_MONTAGEM_PADRAO);
  assert.equal(k, chaveDaLista('u1', { ...FILTROS_DE_MONTAGEM_PADRAO }));
  assert.notEqual(k, chaveDaLista('u2', FILTROS_DE_MONTAGEM_PADRAO));
  assert.notEqual(k, chaveDaLista('u1', { canal: 'kommo', periodo: 'tudo' }));
  assert.notEqual(k, chaveDaLista('u1', { canal: '', periodo: '7d' }));
});

test('estados da lista: carregando, erro, vazio e lista', () => {
  assert.equal(estadoDaLista('u1', 'carregando', 0), 'carregando');
  assert.equal(estadoDaLista('u1', 'erro', 0), 'erro');
  assert.equal(estadoDaLista('u1', 'ok', 0), 'vazio');
  assert.equal(estadoDaLista('u1', 'ok', 3), 'lista');
});
