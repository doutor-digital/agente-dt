/**
 * A porta do RH do «Resgate» do CRM, com um servidor de administração FALSO em memória (consulta / preparar / confirmar): lê só a unidade pedida, lê tudo (paginado), nunca
 * mostra lista cortada, e NÃO grava duas vezes (duplo clique, nova tentativa, resposta perdida). Nenhum SQL leva texto de paciente. Tudo inventado (repositório público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehAMesma, GravacaoIncerta, LeituraIncompleta, rhDoServidor } from './resgate-crm-rh.js';
import type { LinhaParaGravar } from './resgate-crm.js';

const CFG = { api: 'http://api-falsa:8080', chave: 'chave-falsa-de-teste-123456' };

interface Opcoes {
  /** falha a confirmação (a linha pode ou não ter sido gravada) */
  confirmarFalha?: 'rede' | '500' | '400';
  /** a linha é gravada mesmo com a falha (a resposta se perdeu) */
  gravaMesmoFalhando?: boolean;
  /** a consulta de leitura diz que cortou */
  cortar?: boolean;
  semCaixa?: boolean;
}

function servidorFalso(inicial: Array<Record<string, unknown>> = [], o: Opcoes = {}) {
  const tabela: Array<Record<string, unknown>> = [...inicial];
  const sqls: string[] = [];
  const previas = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const chamadas = { preparar: 0, confirmar: 0 };
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const corpo = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (u.endsWith('/admin/v1/consulta')) {
      const sql = String(corpo.sql);
      sqls.push(sql);
      if (/from caixa_unidades/.test(sql)) {
        const m = sql.match(/crm_slug = '([^']+)'/);
        return json({ linhas: o.semCaixa || m?.[1] !== 'unidade-crm' ? [] : [{ slug: 'unidade', ativo: true }], cortado: false });
      }
      const un = sql.match(/unidade = '([^']+)'/)?.[1];
      const recente = /interval/.test(sql);
      const tipos = [...sql.matchAll(/'(resgate_[a-z]+)'/g)].map((x) => x[1]);
      let linhas = tabela.filter((l) => l.unidade === un && tipos.includes(String(l.tipo)));
      if (recente) linhas = linhas.filter((l) => Date.now() - Number(new Date(String(l.criado_em))) < 20_000);
      const lim = Number(sql.match(/limit (\d+)/)?.[1] ?? 1000);
      const off = Number(sql.match(/offset (\d+)/)?.[1] ?? 0);
      return json({ linhas: linhas.slice(off, off + lim), cortado: o.cortar === true });
    }
    if (u.endsWith('/admin/v1/preparar')) {
      chamadas.preparar++;
      const id = `previa-${++seq}`;
      previas.set(id, corpo.dados as Record<string, unknown>);
      return json({ id });
    }
    if (u.endsWith('/admin/v1/confirmar')) {
      chamadas.confirmar++;
      const dados = previas.get(String(corpo.id));
      if (o.gravaMesmoFalhando && dados) tabela.push({ id: `l${tabela.length}`, criado_em: new Date().toISOString(), ...dados });
      if (o.confirmarFalha === 'rede') throw new Error('rede caiu');
      if (o.confirmarFalha === '500') return json({ erro: 'quebrou' }, 500);
      if (o.confirmarFalha === '400') return json({ erro: 'dado recusado pelo banco' }, 400);
      if (dados) tabela.push({ id: `l${tabela.length}`, criado_em: new Date().toISOString(), ...dados });
      return json({ ok: true });
    }
    return json({ erro: 'rota' }, 404);
  }) as typeof fetch;
  return { fetcher, tabela, sqls, chamadas };
}

const acao = (o: Partial<LinhaParaGravar> = {}): LinhaParaGravar => ({
  unidade: 'unidade', paciente: 'Paciente Um', ref: 'rl:1', tipo: 'resgate_acao', resultado: 'nao_atendeu', observacao: 'caixa postal', retorno_em: null, proximo_contato: null, telefone: '94911110000', autor: 'Bia', ...o,
});

test('unidadeDoCaixa: acha pela unidade do CRM e recusa a que o Caixa não conhece ou tem duas vezes (nunca chuta)', async () => {
  const rh = rhDoServidor(CFG, servidorFalso().fetcher);
  assert.equal(await rh.unidadeDoCaixa('unidade-crm'), 'unidade');
  assert.equal(await rh.unidadeDoCaixa('outra-unidade'), null);
  assert.equal(await rh.unidadeDoCaixa("x'; drop table pac_contato; --"), null, 'o slug com aspas nem vai ao SQL');
});

test('ler: só as linhas da unidade pedida e só dos 3 tipos do resgate; lê tudo em páginas', async () => {
  const outras = Array.from({ length: 650 }, (_, i) => ({ id: `a${i}`, criado_em: '2026-12-01T00:00:00Z', unidade: 'unidade', tipo: 'resgate_acao', paciente: 'P', ref: `rl:${i}`, resultado: 'msg' }));
  const f = servidorFalso([...outras, { id: 'z', criado_em: '2026-12-01T00:00:00Z', unidade: 'OUTRA', tipo: 'resgate_acao', paciente: 'Não é da unidade', ref: 'rl:1' }, { id: 'y', criado_em: '2026-12-01T00:00:00Z', unidade: 'unidade', tipo: 'cobranca', paciente: 'Outro tipo' }]);
  const rh = rhDoServidor(CFG, f.fetcher);
  const l = await rh.ler('unidade');
  assert.equal(l.length, 650, 'páginas de 300: 3 leituras somam as 650');
  assert.ok(l.every((x) => x.unidade === 'unidade' && x.tipo === 'resgate_acao'));
  assert.ok(f.sqls.filter((s) => /from pac_contato/.test(s)).length >= 3);
  await assert.rejects(() => rh.ler("unidade'; select 1"), /fora do formato/);
});

test('leitura cortada pelo servidor NUNCA vira lista pela metade', async () => {
  const rh = rhDoServidor(CFG, servidorFalso([{ id: 'a', criado_em: '2026-12-01T00:00:00Z', unidade: 'unidade', tipo: 'resgate_lista' }], { cortar: true }).fetcher);
  await assert.rejects(() => rh.ler('unidade'), LeituraIncompleta);
});

test('gravar: prepara e confirma (a mesma porta da lista diária); a linha entra com as colunas do formato da p35; nada de texto livre no SQL', async () => {
  const f = servidorFalso();
  const rh = rhDoServidor(CFG, f.fetcher);
  assert.equal(await rh.gravar(acao({ observacao: "dona do 'caso'; drop table x" })), 'gravado');
  assert.equal(f.tabela.length, 1);
  assert.equal(f.tabela[0]!.tipo, 'resgate_acao');
  assert.equal(f.tabela[0]!.ref, 'rl:1');
  assert.equal(f.tabela[0]!.observacao, "dona do 'caso'; drop table x");
  assert.ok(!f.sqls.some((s) => s.includes('drop table')), 'o texto da atendente nunca vai no SQL');
  assert.ok(!f.sqls.some((s) => s.includes('Paciente Um')), 'nem o nome do paciente');
});

test('DUPLO CLIQUE: duas gravações iguais ao mesmo tempo gravam UMA linha', async () => {
  const f = servidorFalso();
  const rh = rhDoServidor(CFG, f.fetcher);
  const [a, b] = await Promise.all([rh.gravar(acao()), rh.gravar(acao())]);
  assert.equal(f.tabela.length, 1);
  assert.deepEqual([a, b].sort(), ['gravado', 'ja-gravado']);
});

test('NOVA TENTATIVA logo depois: a mesma ação nos últimos 20 segundos vale como já gravada e não escreve; ação diferente grava', async () => {
  const f = servidorFalso();
  const rh = rhDoServidor(CFG, f.fetcher);
  await rh.gravar(acao());
  assert.equal(await rh.gravar(acao()), 'ja-gravado');
  assert.equal(f.tabela.length, 1);
  assert.equal(f.chamadas.preparar, 1, 'a segunda nem chegou a preparar');
  assert.equal(await rh.gravar(acao({ resultado: 'agendou', retorno_em: '2026-12-22T13:00:00.000Z' })), 'gravado');
  assert.equal(await rh.gravar(acao({ ref: 'rl:2' })), 'gravado', 'outro lead');
  assert.equal(await rh.gravar(acao({ autor: 'Carla' })), 'gravado', 'outra pessoa');
  assert.equal(f.tabela.length, 4);
});

test('RESPOSTA PERDIDA (gravou mas a confirmação falhou): conferir acha a linha e devolve «já gravado»; não grava de novo', async () => {
  const f = servidorFalso([], { confirmarFalha: '500', gravaMesmoFalhando: true });
  const rh = rhDoServidor(CFG, f.fetcher);
  assert.equal(await rh.gravar(acao()), 'ja-gravado');
  assert.equal(f.tabela.length, 1);
});

test('erro do servidor SEM a linha gravada = «incerto» (a tela manda conferir); erro de dado (400) sobe como erro, nunca como «gravado»', async () => {
  const rede = servidorFalso([], { confirmarFalha: 'rede' });
  await assert.rejects(() => rhDoServidor(CFG, rede.fetcher).gravar(acao()), GravacaoIncerta);
  assert.equal(rede.tabela.length, 0);
  const ruim = servidorFalso([], { confirmarFalha: '400' });
  await assert.rejects(() => rhDoServidor(CFG, ruim.fetcher).gravar(acao()), (e: unknown) => !(e instanceof GravacaoIncerta) && /recusado/.test(String((e as Error).message)));
  assert.equal(ruim.tabela.length, 0);
});

test('só grava os 2 tipos do resgate (a lista diária não passa por aqui) e unidade só com o formato do Caixa', async () => {
  const rh = rhDoServidor(CFG, servidorFalso().fetcher);
  await assert.rejects(() => rh.gravar({ ...acao(), tipo: 'resgate_lista' as never }), /tipo de linha não permitido/);
  await assert.rejects(() => rh.gravar(acao({ unidade: "x'; --" })), /fora do formato/);
});

test('lead novo: a mesma pessoa, telefone e descrição no mesmo minuto não grava duas vezes (mesmo com a hora do texto diferente)', async () => {
  const f = servidorFalso();
  const rh = rhDoServidor(CFG, f.fetcher);
  const lead = (hora: string): LinhaParaGravar => ({ unidade: 'unidade', paciente: 'Lead Novo', tipo: 'resgate_lead', telefone: '(94) 99999-0000', autor: 'Bia', observacao: JSON.stringify({ g: 'B', n: 'Lead Novo', t: '94999990000', dt: '2026-12-14', q: `Lead novo, cadastrado em ${hora} por Bia`, d: 'dor', u: '', a: 'x' }) });
  assert.equal(await rh.gravar(lead('14/12 12:05')), 'gravado');
  assert.equal(await rh.gravar(lead('14/12 12:06')), 'ja-gravado');
  assert.equal(f.tabela.length, 1);
});

test('ehAMesma: compara só o que identifica a ação (data da consulta em instante, retorno em dia)', () => {
  const nova = acao({ resultado: 'agendou', retorno_em: '2026-12-22T13:00:00.000Z', proximo_contato: null });
  assert.equal(ehAMesma(nova, { ...nova, retorno_em: '2026-12-22T10:00:00-03:00', proximo_contato: null }), true);
  assert.equal(ehAMesma(nova, { ...nova, retorno_em: '2026-12-22T14:00:00.000Z' }), false);
  assert.equal(ehAMesma(acao({ proximo_contato: '2026-12-30' }), { ...acao(), proximo_contato: '2026-12-30' }), true);
  assert.equal(ehAMesma(acao({ proximo_contato: '2026-12-30' }), { ...acao(), proximo_contato: '2026-12-31' }), false);
});

test('DUPLO CLIQUE com a 1ª gravação FALHANDO: a 2ª não diz «já gravado» (esperava a 1ª e falha junto); nada é gravado', async () => {
  const f = servidorFalso([], { confirmarFalha: '400' });
  const rh = rhDoServidor(CFG, f.fetcher);
  const r = await Promise.allSettled([rh.gravar(acao()), rh.gravar(acao())]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 0, 'nenhuma das duas pode devolver sucesso');
  assert.equal(f.tabela.length, 0);
});
