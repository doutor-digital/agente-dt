import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { KommoLead, KommoPipeline } from '../services/kommo.service.js';
import {
  agruparParaJuntar,
  cartoesParaMarcar,
  chaveDoTelefone,
  erroSemDados,
  pessoasNosNomes,
  montarRelatorio,
  qualidadeDosCartoes,
  motivoDoGrupo,
  roboPodeRodar,
  type CartaoParaAgrupar,
} from './cartoes-para-juntar.js';
import { lerGruposParaJuntar, type PortaDeLeitura } from './cartoes-para-juntar-leitura.js';
import { aplicarGrupos, deveRodarAgora, estadoJuntar, horaDaRodada, MAX_ETIQUETAS } from './cartoes-para-juntar-worker.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';

/**
 * «Cartões para juntar»: duplicado = cartões ABERTOS do mesmo telefone (com DDD) no MESMO funil. O Kommo aqui é falso: a porta guarda o
 * que foi pedido, para provar também o que NÃO foi escrito (seco) e o que NUNCA roda (Caxias, Petrópolis).
 */

const cartao = (leadId: number, extra: Partial<CartaoParaAgrupar> = {}): CartaoParaAgrupar => ({
  leadId, pipelineId: 1, statusId: 10, criadoEm: 1_000 + leadId, contatoIds: [leadId * 10], chaves: ['11987654321'.slice(0, 2) + '87654321'], ...extra,
});

test('chaveDoTelefone: DDD + 8 últimos; com e sem o nono dígito e com +55 dão a MESMA chave; outro DDD não', () => {
  assert.equal(chaveDoTelefone('+55 (92) 99135-7210'), '9291357210');
  assert.equal(chaveDoTelefone('+55 92 99135-7210'), chaveDoTelefone('92 9135-7210'));
  assert.equal(chaveDoTelefone('5592991357210'), chaveDoTelefone('(92) 991357210'));
  assert.notEqual(chaveDoTelefone('(92) 99135-7210'), chaveDoTelefone('(91) 99135-7210'), '8 dígitos iguais em DDDs diferentes NÃO são a mesma linha');
  assert.equal(chaveDoTelefone('99135-7210'), null, 'sem DDD e curto: não dá para comparar');
  assert.equal(chaveDoTelefone(''), null);
  assert.equal(chaveDoTelefone(undefined), null);
});

test('agrupar: mesmo telefone no mesmo funil = grupo; o sugerido é o MAIS ANTIGO; funil diferente não junta', () => {
  const g = agruparParaJuntar([cartao(5), cartao(2), cartao(9, { pipelineId: 2 })]);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0]!.cartoes.map((c) => c.leadId), [2, 5]);
  assert.equal(g[0]!.sugerido, 2);
  assert.deepEqual(cartoesParaMarcar(g[0]!).map((c) => c.leadId), [5], 'só o que NÃO é o sugerido ganha a etiqueta');
});

test('agrupar: etapas diferentes e contatos diferentes ficam sinalizados (juntar pede cuidado: um pode estar em AGENDADO)', () => {
  const [g] = agruparParaJuntar([cartao(1, { statusId: 50 }), cartao(2, { statusId: 10 })]);
  assert.equal(g!.etapasDiferentes, true);
  assert.equal(g!.contatosDiferentes, true);
  assert.match(motivoDoGrupo(g!), /mesmo telefone do cartão #1.*etapas diferentes.*contatos diferentes/);
  const [mesmo] = agruparParaJuntar([cartao(1, { contatoIds: [7] }), cartao(2, { contatoIds: [7] })]);
  assert.equal(mesmo!.contatosDiferentes, false);
  assert.equal(mesmo!.etapasDiferentes, false);
});

test('agrupar: cartão sem telefone nunca forma grupo; mesmo par por 2 telefones é UM grupo; 1 cartão só não é grupo', () => {
  assert.deepEqual(agruparParaJuntar([cartao(1, { chaves: [] }), cartao(2, { chaves: [] })]), []);
  assert.deepEqual(agruparParaJuntar([cartao(1)]), []);
  const dois = agruparParaJuntar([cartao(1, { chaves: ['A', 'B'] }), cartao(2, { chaves: ['A', 'B'] })]);
  assert.equal(dois.length, 1);
});

test('Caxias e Petrópolis: o robô NUNCA roda, em estado nenhum, nem com a variável de ambiente listando as duas', () => {
  const antes = process.env.CARTOES_PARA_JUNTAR_SLUGS;
  process.env.CARTOES_PARA_JUNTAR_SLUGS = 'doutor-hernia-caxias,doutor-hernia-petropolis,doutor-hernia-serra';
  try {
    assert.equal(roboPodeRodar('doutor-hernia-caxias'), false);
    assert.equal(roboPodeRodar('doutor-hernia-petropolis'), false);
    assert.equal(estadoJuntar('doutor-hernia-caxias'), 'desligado');
    assert.equal(estadoJuntar('doutor-hernia-petropolis'), 'desligado');
    assert.equal(estadoJuntar('doutor-hernia-serra'), 'ligado', 'as outras seguem a lista (a chave NASCE desligada: só liga quem está nela)');
    assert.equal(estadoJuntar('doutor-hernia-porto'), 'desligado');
  } finally {
    if (antes === undefined) delete process.env.CARTOES_PARA_JUNTAR_SLUGS;
    else process.env.CARTOES_PARA_JUNTAR_SLUGS = antes;
  }
});

test('catálogo: a chave existe, nasce DESLIGADA, tem seco e exige o seco antes; o catálogo continua sem problema', () => {
  const a = automacaoPorId('cartoes-para-juntar');
  assert.ok(a);
  assert.equal(a.chave, 'CARTOES_PARA_JUNTAR_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.deepEqual(verificarCatalogo(), []);
});

// ── o worker: o que escreve e o que NÃO escreve ───────────────────────────────────────────────

const grupo = (ids: number[]) => agruparParaJuntar(ids.map((id) => cartao(id)))[0]!;

function io() {
  const tags: Array<{ leadId: number; tag: string }> = [];
  const registrados: Array<{ leadId: number; acao: string; alvo: string; motivo: string }> = [];
  return {
    tags,
    registrados,
    porta: {
      escrita: { addTag: async (p: { leadId: number; tag: string }) => void tags.push(p) },
      registrar: (s: { leadId: number; acao: 'etiquetaria' | 'pularia'; alvo: string; motivo: string }) => void registrados.push(s),
      jaMarcados: new Set<number>(),
      pausa: async () => undefined,
    },
  };
}

test('desligado: não registra e não escreve nada', async () => {
  const x = io();
  const r = await aplicarGrupos([grupo([1, 2, 3])], 'desligado', x.porta);
  assert.deepEqual([x.tags.length, x.registrados.length, r.marcados], [0, 0, 0]);
});

test('SECO: registra o que faria («etiquetaria») e NÃO chama o Kommo', async () => {
  const x = io();
  const r = await aplicarGrupos([grupo([1, 2, 3])], 'seco', x.porta);
  assert.equal(x.tags.length, 0, 'seco NÃO escreve no Kommo');
  assert.deepEqual(x.registrados.map((s) => s.leadId), [2, 3]);
  assert.ok(x.registrados.every((s) => s.alvo === 'Juntar cartão' && /mesmo telefone do cartão #1/.test(s.motivo)));
  assert.equal(r.registradosNoPapel, 2);
  assert.equal(r.marcados, 0);
});

test('ligado: etiqueta só os que NÃO são o sugerido, UMA vez por cartão, com teto por rodada', async () => {
  const x = io();
  await aplicarGrupos([grupo([1, 2, 3])], 'ligado', x.porta);
  assert.deepEqual(x.tags.map((t) => t.leadId), [2, 3]);
  assert.ok(x.tags.every((t) => t.tag === '⚠ Juntar cartão'));
  await aplicarGrupos([grupo([1, 2, 3])], 'ligado', x.porta);
  assert.equal(x.tags.length, 2, 'a 2ª rodada não regrava (dois escritores/regravação eterna)');

  const y = io();
  const muitos = Array.from({ length: 12 }, (_, i) => grupo([100 + i * 3, 101 + i * 3, 102 + i * 3]));
  const r = await aplicarGrupos(muitos, 'ligado', y.porta);
  assert.equal(r.marcados, MAX_ETIQUETAS);
  assert.equal(r.truncado, true);
});

test('ligado: falha do Kommo conta e segue; cancelamento para sem escrever mais', async () => {
  const x = io();
  x.porta.escrita.addTag = async (p) => {
    if (p.leadId === 2) throw new Error('429');
    x.tags.push(p);
  };
  const r = await aplicarGrupos([grupo([1, 2, 3])], 'ligado', x.porta);
  assert.equal(r.falhas, 1);
  assert.deepEqual(x.tags.map((t) => t.leadId), [3]);
  const z = io();
  await aplicarGrupos([grupo([1, 2, 3])], 'ligado', { ...z.porta, cancelado: () => true });
  assert.equal(z.tags.length, 0);
});

// ── a leitura: só GET ─────────────────────────────────────────────────────────────────────────

const funis = [{ id: 1, name: 'F', is_archive: false, statuses: [{ id: 5, name: 'Entrada', type: 1, sort: 0 }, { id: 10, name: 'Em qualificação', sort: 1 }, { id: 50, name: 'Agendado', sort: 2 }, { id: 142, name: 'Ganho' }, { id: 143, name: 'Perdido' }] }] as unknown as KommoPipeline[];
const lead = (id: number, extra: Partial<KommoLead> = {}): KommoLead => ({ id, name: 'x', status_id: 10, pipeline_id: 1, created_at: 2_000_000 + id, _embedded: { contacts: [{ id: id * 10 }] }, ...extra });

function kommoFalso(cfg: { novos: KommoLead[]; telefones: Record<number, string>; nomes?: Record<number, string>; contatosPorBusca: Record<string, Array<{ id: number; telefones: string[]; leadIds: number[] }>>; velhos: KommoLead[] }) {
  const pedidos: string[] = [];
  const porta: PortaDeLeitura = {
    listPipelines: async () => (pedidos.push('pipelines'), funis),
    listLeadsNaJanela: async () => (pedidos.push('janela'), { leads: cfg.novos, truncado: false }),
    contatosBasicos: async (ids: number[]) => (pedidos.push('contatos'), new Map(ids.filter((i) => cfg.telefones[i] || cfg.nomes?.[i]).map((i) => [i, { nome: cfg.nomes?.[i] ?? null, telefone: cfg.telefones[i] ?? null }]))),
    buscarContatosPorTelefone: async (t: string) => (pedidos.push(`busca:${t}`), cfg.contatosPorBusca[t] ?? []),
    listLeadsPorIds: async (ids: number[]) => (pedidos.push('por-ids'), cfg.velhos.filter((l) => ids.includes(l.id))),
  } as unknown as PortaDeLeitura;
  return { porta, pedidos };
}

test('leitura: cartão NOVO × cartão ABERTO MAIS VELHO em outro contato (o caso do 9º dígito) vira um grupo; o velho é o sugerido', async () => {
  const novo = lead(900, { created_at: 9_000_000, status_id: 10 });
  const velho = lead(100, { created_at: 1_000_000, status_id: 50, _embedded: { contacts: [{ id: 1000 }] } });
  const k = kommoFalso({
    novos: [novo],
    telefones: { 9000: '+55 92 9135-7210' },
    contatosPorBusca: { '91357210': [{ id: 9000, telefones: ['+55 92 9135-7210'], leadIds: [900] }, { id: 1000, telefones: ['(92) 99135-7210'], leadIds: [100] }] },
    velhos: [velho],
  });
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 10, agora: 9_500_000, pausa: async () => undefined });
  assert.equal(l.grupos.length, 1);
  assert.equal(l.grupos[0]!.sugerido, 100);
  assert.equal(l.grupos[0]!.etapasDiferentes, true);
  assert.equal(l.grupos[0]!.contatosDiferentes, true);
  assert.ok(k.pedidos.every((p) => !/post|patch|tag/i.test(p)), 'a leitura só faz GET');
  const rel = montarRelatorio(l.grupos, { unidade: 'doutor-hernia-teste', dias: 30, lidos: l.lidos, truncado: l.truncado, subdominio: 'abc', desdeEpoch: l.desde });
  assert.equal(rel.gruposComCartaoVelho, 1, 'o duplicado é novo × velho');
  assert.equal(rel.grupos[0]!.cartoes[0]!.link, 'https://abc.kommo.com/leads/detail/100');
  const json = JSON.stringify(rel);
  assert.doesNotMatch(json, /9135|7210|"name"|"nome"/i, 'o relatório não leva telefone nem nome');
});

test('leitura: a busca é de TEXTO — número de OUTRO DDD com os mesmos 8 dígitos NÃO entra; cartão fechado não conta', async () => {
  const novo = lead(900, { created_at: 9_000_000 });
  const outroDdd = lead(100, { created_at: 1_000_000, _embedded: { contacts: [{ id: 1000 }] } });
  const fechado = lead(101, { created_at: 1_000_000, status_id: 143, _embedded: { contacts: [{ id: 1001 }] } });
  const k = kommoFalso({
    novos: [novo],
    telefones: { 9000: '(92) 99135-7210' },
    contatosPorBusca: { '91357210': [{ id: 1000, telefones: ['(91) 99135-7210'], leadIds: [100] }, { id: 1001, telefones: ['(92) 99135-7210'], leadIds: [101] }] },
    velhos: [outroDdd, fechado],
  });
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 10, agora: 9_500_000, pausa: async () => undefined });
  assert.deepEqual(l.grupos, []);
});

test('leitura: teto de buscas respeitado e dito (telefonesSemBusca)', async () => {
  const novos = [1, 2, 3].map((i) => lead(900 + i, { created_at: 9_000_000 + i }));
  const k = kommoFalso({ novos, telefones: { 9010: '(92) 99135-0001', 9020: '(92) 99135-0002', 9030: '(92) 99135-0003' }, contatosPorBusca: {}, velhos: [] });
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 2, agora: 9_500_000, pausa: async () => undefined });
  assert.equal(l.buscasFeitas, 2);
  assert.equal(l.telefonesSemBusca, 1);
});

test('leitura: dois cartões NOVOS do mesmo telefone também viram grupo, sem precisar de irmão velho', async () => {
  const a = lead(901, { created_at: 9_000_001 });
  const b = lead(902, { created_at: 9_000_002, _embedded: { contacts: [{ id: 9020 }] } });
  const k = kommoFalso({ novos: [a, b], telefones: { 9010: '(92) 99135-7210', 9020: '(92) 9135-7210' }, contatosPorBusca: {}, velhos: [] });
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 5, agora: 9_500_000, pausa: async () => undefined });
  assert.equal(l.grupos.length, 1);
  assert.equal(l.grupos[0]!.sugerido, 901);
});

test('qualidade: nome genérico há +3 dias e ⚑ Origem vazia — só ids e contagens; conta sem o campo devolve null (não zero)', () => {
  const agora = 10_000_000;
  const dia = 86400;
  const L = (id: number, name: string, idadeDias: number, origem?: string): KommoLead =>
    ({ id, name, status_id: 10, pipeline_id: 1, created_at: agora - idadeDias * dia, custom_fields_values: origem ? [{ field_id: 77, field_name: '⚑ Origem', values: [{ value: origem }] }] : [] }) as unknown as KommoLead;
  const abertos = [L(1, 'Lead #123', 5, 'Anúncio'), L(2, 'Lead 02/11/2026', 4), L(3, 'Lead 02/11/26', 9, 'IA SOFIA'), L(4, 'Lead #9', 1), L(5, 'Maria Souza 02/11/2026', 8)];
  const q = qualidadeDosCartoes(abertos, { idOrigem: 77, agora });
  assert.equal(q.abertos, 5);
  assert.deepEqual(q.semNomeRealHaMaisDe3Dias, { total: 3, ids: [1, 2, 3] }, 'o do dia (#4) ainda dá tempo; nome de verdade (#5) não conta');
  assert.deepEqual(q.semOrigem, { total: 3, ids: [2, 4, 5] });
  assert.equal(qualidadeDosCartoes(abertos, { idOrigem: null, agora }).semOrigem, null);
  assert.doesNotMatch(JSON.stringify(q), /Maria|Souza/, 'nenhum nome no relatório');
});

test('busca por telefone que FALHA (429) devolve o PARCIAL, para de buscar e não leva o número a lugar nenhum', async () => {
  const k = kommoFalso({ novos: [lead(901, { created_at: 9_000_001 }), lead(902, { created_at: 9_000_002, _embedded: { contacts: [{ id: 9020 }] } })], telefones: { 9010: '(92) 99135-7210', 9020: '(92) 9135-7210' }, contatosPorBusca: {}, velhos: [] });
  let buscas = 0;
  (k.porta as unknown as { buscarContatosPorTelefone: unknown }).buscarContatosPorTelefone = async (t: string) => {
    buscas++;
    const e = new Error(`buscarContatosPorTelefone(${t}): Request failed with status code 429`) as Error & { status: number };
    e.name = 'KommoApiError';
    e.status = 429;
    throw e;
  };
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 5, agora: 9_500_000, pausa: async () => undefined });
  assert.equal(l.buscaInterrompida, true);
  assert.equal(buscas, 1, '429: não insiste');
  assert.equal(l.avisoDaBusca, 'KommoApiError 429');
  assert.equal(l.grupos.length, 1, 'o que já se sabia (dois cartões NOVOS do mesmo telefone) sai mesmo assim: resultado parcial');
  assert.doesNotMatch(JSON.stringify(l.avisoDaBusca), /\d{6,}/);
  assert.equal(erroSemDados(Object.assign(new Error('x 99991234'), { name: 'KommoApiError', status: 403 })), 'KommoApiError 403');
  assert.doesNotMatch(erroSemDados(new Error('telefone 99991234')), /99991234/);
});

test('leitura: o ponto de partida das buscas GIRA (inicio) — o teto não olha sempre os mesmos telefones', async () => {
  const novos = [1, 2, 3].map((i) => lead(900 + i, { created_at: 9_000_000 + i }));
  const tels = { 9010: '(92) 99135-0001', 9020: '(92) 99135-0002', 9030: '(92) 99135-0003' };
  const a = kommoFalso({ novos, telefones: tels, contatosPorBusca: {}, velhos: [] });
  const b = kommoFalso({ novos, telefones: tels, contatosPorBusca: {}, velhos: [] });
  await lerGruposParaJuntar(a.porta, { dias: 30, maxBuscas: 1, agora: 9_500_000, inicio: 0, pausa: async () => undefined });
  await lerGruposParaJuntar(b.porta, { dias: 30, maxBuscas: 1, agora: 9_500_000, inicio: 1, pausa: async () => undefined });
  const buscaA = a.pedidos.find((p) => p.startsWith('busca:'));
  const buscaB = b.pedidos.find((p) => p.startsWith('busca:'));
  assert.ok(buscaA && buscaB && buscaA !== buscaB, `rodadas diferentes buscam telefones diferentes (${buscaA} × ${buscaB})`);
});

test('catálogo: Caxias e Petrópolis aparecem como «fora» na tela (foraDasUnidades) — a mesma lista do worker', () => {
  const a = automacaoPorId('cartoes-para-juntar')!;
  assert.deepEqual([...a.foraDasUnidades!].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
});

// ── a revisão do sênior (02/12): família, idempotência, carga ─────────────────────────────────────────────

test('FAMÍLIA no mesmo telefone (Salto 30/11: 4 pacientes e 1 número): nomes de pessoas diferentes NÃO etiquetam e o relatório só marca `nomesDiferentes`', async () => {
  const mae = lead(900, { created_at: 9_000_000 });
  const filha = lead(901, { created_at: 9_000_001, _embedded: { contacts: [{ id: 9010 }] } });
  const k = kommoFalso({ novos: [mae, filha], telefones: { 9000: '(92) 99135-7210', 9010: '(92) 99135-7210' }, nomes: { 9000: 'Maria Souza', 9010: 'Ana Souza' }, contatosPorBusca: {}, velhos: [] });
  const l = await lerGruposParaJuntar(k.porta, { dias: 30, maxBuscas: 5, agora: 9_500_000, pausa: async () => undefined });
  assert.equal(l.grupos.length, 1);
  assert.equal(l.grupos[0]!.nomesDiferentes, true, 'Maria Souza × Ana Souza: mãe e filha');
  const x = io();
  const r = await aplicarGrupos(l.grupos, 'ligado', x.porta);
  assert.equal(x.tags.length, 0, 'família: nenhuma etiqueta');
  assert.equal(r.familiaPulada, 1);
  const s2 = io();
  await aplicarGrupos(l.grupos, 'seco', s2.porta);
  assert.deepEqual(s2.registrados.map((s) => s.acao), ['pularia']);
  const rel = montarRelatorio(l.grupos, { unidade: 'doutor-hernia-teste', dias: 30, lidos: l.lidos, truncado: false, subdominio: 'abc', desdeEpoch: l.desde });
  assert.equal(rel.gruposComNomesDiferentes, 1);
  assert.equal(rel.grupos[0]!.nomesDiferentes, true);
  assert.doesNotMatch(JSON.stringify(rel), /Maria|Ana|Souza/, 'o relatório marca a diferença sem mostrar nome');
});

test('mesma pessoa com o nome escrito de outro jeito ou contato sem nome de gente NÃO vira «família»', () => {
  assert.equal(pessoasNosNomes(['Maria Souza', 'MARIA DA SILVA SOUZA']), 1);
  assert.equal(pessoasNosNomes(['Maria Souza', '🙂']), 1, 'nome que não é de gente não prova diferença');
  assert.equal(pessoasNosNomes(['Maria Souza']), 1);
  assert.equal(pessoasNosNomes([]), 0);
  assert.equal(pessoasNosNomes(['Maria Souza', 'Ana Souza']), 2);
});

test('IDEMPOTÊNCIA: cartão que já tem a etiqueta (ou já foi etiquetado antes e a SDR a tirou) NUNCA é etiquetado de novo', async () => {
  const [g] = agruparParaJuntar([cartao(1), cartao(2, { jaEtiquetado: true }), cartao(3)]);
  const x = io();
  await aplicarGrupos([g!], 'ligado', x.porta);
  assert.deepEqual(x.tags.map((t) => t.leadId), [3], 'o #2 já tinha a etiqueta');
  // depois de um «deploy»: memória nova, mas o BANCO diz quem já foi etiquetado
  const y = io();
  y.porta.jaMarcados.add(3);
  await aplicarGrupos([g!], 'ligado', y.porta);
  assert.equal(y.tags.length, 0, 'a SDR tirou a etiqueta do #3, e ela NÃO volta');
  // gravar no banco o que acabou de etiquetar
  const z = io();
  const gravados: number[] = [];
  await aplicarGrupos([agruparParaJuntar([cartao(10), cartao(11)])[0]!], 'ligado', { ...z.porta, gravarMarcado: async (id) => void gravados.push(id) });
  assert.deepEqual(gravados, [11]);
});

test('429 numa etiqueta INTERROMPE a conta (o resto fica para amanhã)', async () => {
  const x = io();
  x.porta.escrita.addTag = async (p) => {
    x.tags.push(p);
    throw Object.assign(new Error('x'), { name: 'KommoApiError', status: 429 });
  };
  const r = await aplicarGrupos([grupo([1, 2, 3, 4])], 'ligado', x.porta);
  assert.equal(r.interrompidoPor429, true);
  assert.equal(x.tags.length, 1, 'parou na primeira');
});

test('CARGA: roda UMA vez por dia, só na hora fixa de Brasília (03h); deploy fora da hora e 2ª checagem na mesma hora NÃO rodam', () => {
  const as3 = new Date('2026-12-03T06:10:00Z'); // 03:10 em Brasília
  const as4 = new Date('2026-12-03T07:10:00Z');
  const meioDia = new Date('2026-12-03T15:00:00Z');
  assert.deepEqual(deveRodarAgora(as3, null, 3), { rodar: true, dia: '2026-12-03' });
  assert.equal(deveRodarAgora(as3, '2026-12-03', 3).rodar, false, 'já rodou hoje');
  assert.equal(deveRodarAgora(as4, null, 3).rodar, false, 'fora da hora fixa');
  assert.equal(deveRodarAgora(meioDia, null, 3).rodar, false, 'um deploy às 12h não dispara rodada');
  assert.equal(deveRodarAgora(new Date('2026-12-04T06:05:00Z'), '2026-12-03', 3).rodar, true, 'no dia seguinte roda de novo');
  assert.equal(horaDaRodada({} as never), 3);
  assert.equal(horaDaRodada({ CARTOES_JUNTAR_HORA: '25' } as never), 3, 'hora inválida volta ao padrão');
  assert.equal(horaDaRodada({ CARTOES_JUNTAR_HORA: '2' } as never), 2);
});
