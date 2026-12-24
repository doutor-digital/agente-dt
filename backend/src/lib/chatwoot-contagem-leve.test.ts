// Contagem leve (22/12/2026): as telas do menu.js que só leem `meta.all_count` pedem uma página que não existe, para o Chatwoot não montar as 25 conversas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { PAGINA_SO_PARA_CONTAR } = await import('./chatwoot-contagem-leve.js');
const { LOGICA_FILTROS_JS, GLUE_FILTROS_JS } = await import('./chatwoot-aparencia-filtros.js');
const { barraPorPapelJs } = await import('./chatwoot-barra-papel.js');
const fonte = (arq: string) => readFileSync(new URL(arq, import.meta.url), 'utf8');

const L = new Function(LOGICA_FILTROS_JS)() as { contagemSoMeta(d: unknown): number | null; contagemDe(d: unknown): number | null };

test('CONTAGEM LEVE: o valor é uma página que não existe (alta), um só nos três lugares', () => {
  assert.equal(PAGINA_SO_PARA_CONTAR, 1_000_000);
  const alvo = `conversations/filter?page=${PAGINA_SO_PARA_CONTAR}`;
  // chips e menu de filtros (o JavaScript que o navegador recebe)
  assert.ok(GLUE_FILTROS_JS.includes(alvo), 'chips: página da contagem');
  assert.ok(!/conversations\/filter\?page=1'/.test(GLUE_FILTROS_JS), 'chips: nenhuma contagem com a página 1');
  // contador da barra por papel (só existe com a chave ligada)
  const barra = barraPorPapelJs({ CHATWOOT_BARRA_POR_PAPEL: '1' } as NodeJS.ProcessEnv);
  assert.ok(barra.includes(alvo), 'barra por papel: página da contagem');
  // «Responder» (bloco do modo WhatsApp: texto grande, lido do arquivo)
  const modo = fonte('./chatwoot-modo-whatsapp.ts');
  assert.ok(modo.includes("cwApi('POST', '" + alvo + "', p.query)"), 'Responder: página da contagem');
  assert.ok(!modo.includes("conversations/filter?page=1', p.query"), 'Responder: nenhuma contagem com a página 1');
});

test('CONTAGEM LEVE: a leitura só vale com meta.all_count; sem ele é «não sei», nunca o tamanho da lista vazia', () => {
  assert.equal(L.contagemSoMeta({ meta: { all_count: 12 }, payload: [] }), 12);
  assert.equal(L.contagemSoMeta({ meta: { all_count: 0 }, payload: [] }), 0);
  assert.equal(L.contagemSoMeta({ payload: [] }), null, 'sem meta: a lista vazia NÃO vira zero');
  assert.equal(L.contagemSoMeta({ meta: {}, payload: [] }), null);
  assert.equal(L.contagemSoMeta({ meta: { all_count: '12' } }), null, 'texto não vale');
  assert.equal(L.contagemSoMeta({ meta: { all_count: -1 } }), null);
  assert.equal(L.contagemSoMeta({ meta: { all_count: NaN } }), null);
  assert.equal(L.contagemSoMeta(null), null);
  assert.equal(L.contagemSoMeta(undefined), null);
  // a leitura antiga (página cheia) segue como era para quem ainda lê a lista
  assert.equal(L.contagemDe({ payload: [1, 2, 3] }), 3);
});
