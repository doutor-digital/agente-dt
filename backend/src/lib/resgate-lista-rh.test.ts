/**
 * A gravação da lista no RH: conferir antes, 1 linha por unidade e dia, duplicata do índice único = «já gravado», resposta incerta = incerta.
 * Um servidor de mentira no lugar do `/admin/v1`. Tudo fictício.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GravacaoIncerta, PreviaSemCodigo, rhDoServidor } from './resgate-lista-rh.js';
import { ErroSistemas, type ConfigSistemas } from './integracoes/sistemas.js';
import { linhaDoRh, montarLista } from './resgate-lista.js';

const CFG: ConfigSistemas = { api: 'http://api-rh.teste:8080', chave: 'chave-de-teste-0123456789' };
const HOJE = '2026-12-02';

interface Pedido { caminho: string; corpo: Record<string, unknown> }

/** `existe`: o que o `select` de conferência devolve, na ordem das chamadas (o último vale daí em diante). */
function servidor(o: { existe?: boolean[]; preparar?: { status: number; corpo: unknown }; confirmar?: { status: number; corpo: unknown } | 'sem-resposta' } = {}) {
  const pedidos: Pedido[] = [];
  const existe = [...(o.existe ?? [false])];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const caminho = new URL(String(url)).pathname;
    const corpo = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    pedidos.push({ caminho, corpo });
    const json = (status: number, c: unknown) => new Response(JSON.stringify(c), { status });
    if (caminho === '/admin/v1/consulta') {
      if (/from caixa_unidades/.test(String(corpo.sql))) return json(200, { linhas: [{ slug: 'porto', crm_slug: 'doutor-hernia-porto', nome: 'Porto Nacional', ativo: true }] });
      const tem = existe.length > 1 ? existe.shift()! : existe[0]!;
      return json(200, { linhas: tem ? [{ ok: 1 }] : [] });
    }
    if (caminho === '/admin/v1/preparar') return o.preparar ? json(o.preparar.status, o.preparar.corpo) : json(200, { id: 'prep-1', resumo: 'inserir em pac_contato: 1 linha(s)' });
    if (caminho === '/admin/v1/confirmar') {
      if (o.confirmar === 'sem-resposta') throw new TypeError('fetch failed');
      return o.confirmar ? json(o.confirmar.status, o.confirmar.corpo) : json(200, { ok: true, afetadas: 1, conferido: true });
    }
    return json(404, { erro: 'rota?' });
  }) as typeof fetch;
  return { fetcher, pedidos, escritas: () => pedidos.filter((p) => p.caminho !== '/admin/v1/consulta') };
}

const linha = () => linhaDoRh('porto', HOJE, montarLista({ hoje: HOJE, agora: new Date('2026-12-02T10:00:00Z'), candidatos: [{ k: '1001', origem: 'lead-perdido', nome: 'Fulano', telefone: null, dt: '2026-11-30' }] }).corpo);

test('lê caixa_unidades do RH', async () => {
  const s = servidor();
  const u = await rhDoServidor(CFG, s.fetcher).unidadesDoCaixa();
  assert.deepEqual(u, [{ slug: 'porto', crm_slug: 'doutor-hernia-porto', nome: 'Porto Nacional', ativo: true }]);
});

test('caixa_unidades: «ativo» falso em qualquer formato (false, f, \"false\", 0) desativa a unidade', async () => {
  const fetcher = (async () => new Response(JSON.stringify({ linhas: [
    { slug: 'a', crm_slug: 'crm-a', nome: 'A', ativo: false }, { slug: 'b', crm_slug: 'crm-b', nome: 'B', ativo: 'f' }, { slug: 'c', crm_slug: 'crm-c', nome: 'C', ativo: 'false' },
    { slug: 'd', crm_slug: 'crm-d', nome: 'D', ativo: 0 }, { slug: 'e', crm_slug: 'crm-e', nome: 'E', ativo: true }, { slug: 'f', crm_slug: 'crm-f', nome: 'F', ativo: 't' },
  ] }), { status: 200 })) as typeof fetch;
  const u = await rhDoServidor(CFG, fetcher).unidadesDoCaixa();
  assert.deepEqual(u.map((x) => [x.slug, x.ativo]), [['a', false], ['b', false], ['c', false], ['d', false], ['e', true], ['f', true]]);
});

test('grava 1 linha: confere, prepara a inserção em pac_contato e confirma — com os campos do painel e sem telefone', async () => {
  const s = servidor();
  const r = await rhDoServidor(CFG, s.fetcher).gravar(linha());
  assert.equal(r, 'gravado');
  const e = s.escritas();
  assert.deepEqual(e.map((p) => p.caminho), ['/admin/v1/preparar', '/admin/v1/confirmar']);
  const dados = e[0]!.corpo.dados as Record<string, unknown>;
  assert.equal(e[0]!.corpo.op, 'inserir');
  assert.equal(e[0]!.corpo.tabela, 'pac_contato');
  assert.equal(dados.unidade, 'porto');
  assert.equal(dados.tipo, 'resgate_lista');
  assert.equal(dados.ref, 'carga:2026-12-02');
  assert.equal(typeof dados.observacao, 'string');
  assert.equal('telefone' in dados, false);
  assert.equal(e[1]!.corpo.id, 'prep-1');
  // a conferência foi ANTES da escrita
  assert.equal(s.pedidos[0]!.caminho, '/admin/v1/consulta');
  assert.match(String(s.pedidos[0]!.corpo.sql), /unidade = 'porto' and tipo = 'resgate_lista' and ref = 'carga:2026-12-02'/);
});

test('REPETIR O DIA: se a linha já existe no RH, não escreve nada (ja-gravado)', async () => {
  const s = servidor({ existe: [true] });
  const r = await rhDoServidor(CFG, s.fetcher).gravar(linha());
  assert.equal(r, 'ja-gravado');
  assert.equal(s.escritas().length, 0);
});

test('duas gravações seguidas da mesma lista: a 2ª só confere e não escreve', async () => {
  const s = servidor({ existe: [false, true] });
  const rh = rhDoServidor(CFG, s.fetcher);
  assert.equal(await rh.gravar(linha()), 'gravado');
  assert.equal(await rh.gravar(linha()), 'ja-gravado');
  assert.equal(s.escritas().length, 2); // preparar + confirmar, uma vez só
});

test('o índice único do RH recusa a duplicata (23505 / 409): vira «já carregada» porque a CONFERÊNCIA depois do erro acha a linha', async () => {
  for (const confirmar of [{ status: 400, corpo: { erro: 'duplicate key value violates unique constraint "pac_contato_resgate_carga_uq" (23505)' } }, { status: 409, corpo: { erro: 'conflito' } }]) {
    const s = servidor({ existe: [false, true], confirmar });
    assert.equal(await rhDoServidor(CFG, s.fetcher).gravar(linha()), 'ja-gravado', JSON.stringify(confirmar));
  }
  const s = servidor({ existe: [false, true], preparar: { status: 409, corpo: { erro: 'conflito' } } });
  assert.equal(await rhDoServidor(CFG, s.fetcher).gravar(linha()), 'ja-gravado');
});

test('«duplicate key» / 409 SEM a linha no RH NÃO é «já carregada» (outro índice único, prévia vencida, confirmação repetida): sobe como falha, nunca como já gravado', async () => {
  for (const confirmar of [
    { status: 400, corpo: { erro: 'duplicate key value violates unique constraint "pac_contato_unidade_paciente_tipo_key" (23505)' } },
    { status: 409, corpo: { erro: 'a prévia já foi usada' } },
  ]) {
    const s = servidor({ existe: [false, false], confirmar });
    await assert.rejects(
      () => rhDoServidor(CFG, s.fetcher).gravar(linha()),
      (e: unknown) => e instanceof ErroSistemas && !(e instanceof GravacaoIncerta),
      JSON.stringify(confirmar),
    );
  }
});

test('a confirmação sem resposta é INCERTA (nunca falha limpa) — e se a conferência depois acha a linha, é já gravado', async () => {
  const s = servidor({ existe: [false, false], confirmar: 'sem-resposta' });
  await assert.rejects(() => rhDoServidor(CFG, s.fetcher).gravar(linha()), GravacaoIncerta);
  const s2 = servidor({ existe: [false, true], confirmar: 'sem-resposta' });
  assert.equal(await rhDoServidor(CFG, s2.fetcher).gravar(linha()), 'ja-gravado');
});

test('recusa do servidor (403) com a linha ausente é falha de verdade, não incerteza', async () => {
  const s = servidor({ existe: [false], preparar: { status: 403, corpo: { erro: 'permission denied for table pac_contato' } } });
  await assert.rejects(
    () => rhDoServidor(CFG, s.fetcher).gravar(linha()),
    (e: unknown) => e instanceof ErroSistemas && e.status === 403 && !(e instanceof GravacaoIncerta),
  );
});

test('slug e ref são validados antes de entrar no SQL da conferência', async () => {
  const s = servidor();
  const rh = rhDoServidor(CFG, s.fetcher);
  await assert.rejects(() => rh.jaGravada("porto' or '1'='1", 'carga:2026-12-02'), /fora do formato/);
  await assert.rejects(() => rh.jaGravada('porto', "carga:2026-12-02' --"), /fora do formato/);
  assert.equal(s.pedidos.length, 0);
});

test('prévia sem código: nada foi preparado nem gravado — falha LIMPA (não incerta), sem confirmar', async () => {
  const s = servidor({ existe: [false], preparar: { status: 200, corpo: { resumo: 'sem id' } } });
  await assert.rejects(() => rhDoServidor(CFG, s.fetcher).gravar(linha()), (e: unknown) => e instanceof PreviaSemCodigo && !(e instanceof GravacaoIncerta));
  assert.deepEqual(s.escritas().map((p) => p.caminho), ['/admin/v1/preparar']);
});
