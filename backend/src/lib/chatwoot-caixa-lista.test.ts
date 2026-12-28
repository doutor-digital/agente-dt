/** O histórico do WhatsApp copiado da Kapso na virada (milhares de conversas resolvidas) não pode entrar nas varreduras de fundo nem estourar o teto de páginas delas. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';

const ctx = () => criarContextoChatwoot({ url: 'https://chat.exemplo', conta: 9, token: 't' }, { fetch: (async () => new Response('{}')) as unknown as typeof fetch });
const viva = (id: number) => ({ id, status: 'open', labels: [], additional_attributes: {}, last_activity_at: 2_000_000_000 - id });
const historico = (id: number, o: Record<string, unknown> = {}) => ({ id, status: 'resolved', labels: ['historico'], additional_attributes: { meta_conversation_id: `kapso:5594${id}`, kapso_hist_ate: 1_000_000 - id }, last_activity_at: 1_000_000 - id, ...o });

/** Uma caixa em páginas de 25, na ordem em que o Chatwoot devolve. */
function caixa(conversas: unknown[]) {
  const pedidas: number[] = [];
  const lerPagina = async (p: number) => (pedidas.push(p), conversas.slice((p - 1) * 25, p * 25));
  return { pedidas, lerPagina };
}
const ler = (lerPagina: (p: number) => Promise<unknown[]>, maxPaginas = 60) => paginasDaCaixa(ctx(), 12, { maxPaginas, validadeMs: 0, origem: 'teste', lerPagina });
const ids = (paginas: unknown[][]) => paginas.flat().map((c) => (c as { id: number }).id);
const lote = <T,>(n: number, de: number, f: (id: number) => T) => Array.from({ length: n }, (_, i) => f(de + i));

test('lista da caixa: para na 1ª página só de histórico, sem «truncada», e nenhum histórico chega ao leitor', async () => {
  const { pedidas, lerPagina } = caixa([...lote(30, 1, viva), ...lote(3000, 100, (id) => historico(id))]);
  const r = await ler(lerPagina);
  assert.deepEqual(ids(r.paginas), lote(30, 1, (id) => id));
  assert.equal(r.truncada, false);
  assert.deepEqual(pedidas, [1, 2, 3]); // 1 (vivas), 2 (vivas e histórico), 3 (só histórico: parou)
});

test('lista da caixa: só o histórico AINDA arquivado e da Kapso sai; reaberto, sem etiqueta ou de outra importação fica como antes', async () => {
  const outros = [
    historico(1, { status: 'open', last_activity_at: 2_000_000_000 }), // reaberto e com mensagem nova: a regra de arquivo diz que está vivo
    historico(2, { labels: [] }),
    historico(3, { additional_attributes: { meta_conversation_id: 't_999' } }),
  ];
  const { lerPagina } = caixa([...outros, historico(4)]);
  assert.deepEqual(ids((await ler(lerPagina)).paginas), [1, 2, 3]);
});

test('lista da caixa: arquivo de outra origem não encerra a leitura', async () => {
  const antigos = lote(50, 1, (id) => historico(id, { additional_attributes: { meta_conversation_id: `t_${id}` } }));
  const { pedidas, lerPagina } = caixa([...antigos, viva(500)]);
  const r = await ler(lerPagina);
  assert.equal(ids(r.paginas).length, 51);
  assert.deepEqual(pedidas, [1, 2, 3, 4]);
});

test('lista da caixa: caixa só com histórico volta vazia, mas diz que há histórico (não é leitura que falhou)', async () => {
  const soHistorico = await ler(caixa(lote(80, 1, (id) => historico(id))).lerPagina);
  assert.deepEqual([soHistorico.paginas.length, soHistorico.historicoFora], [0, true]);
  const vazia = await ler(caixa([]).lerPagina);
  assert.ok(!vazia.historicoFora);
});

test('lista da caixa: histórico que ganhou atividade depois (etiqueta ou atribuição em massa) não encerra a leitura e não esconde as vivas', async () => {
  const mexidas = lote(30, 1, (id) => historico(id, { last_activity_at: 3_000_000_000 - id }));
  const { lerPagina } = caixa([...mexidas, viva(500), ...lote(60, 600, (id) => historico(id))]);
  assert.deepEqual(ids((await ler(lerPagina)).paginas), [500]);
});
