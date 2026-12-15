import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { AUTOMACAO_EQUIPE_FICA, AUTOMACAO_EQUIPE_VOLTA_24H, JANELA_DA_EQUIPE_QUE_FICA_MS, VOLTA_24H_MIN, foraDaRegraDaEquipe, regraDaEquipe } from './equipe-entrou.js';
import { _semearParaTeste, panoramaDaUnidade } from './automacoes-estado.js';
import { AUTOMACOES, UNIDADES_FORA_DA_REGRA_DA_EQUIPE, automacaoPorId, verificarCatalogo } from './automacoes.js';
import {
  ESPERA_DO_CLIQUE_MS,
  _esquecerRastreioVivo,
  cliqueNovoDoRastreio,
  FOLGA_DO_ATRASO_DO_N8N_MS,
  corteDoCliqueNovo,
  unidadeTemRastreioNoN8n,
  cliquesDoCartao,
  liberarPorCliqueNovo,
  notaDoCliqueNovo,
  unidadeDoRastreio,
  type DepsDoPortao,
  type Marcacao,
} from './equipe-entrou-clique.js';
import { JANELA_DA_EQUIPE_MS, conferirEquipe, minutosDaVoltaDaClinica, portaDaEquipe, type DepsPausaEquipe } from './pausa-equipe.js';
import { readFileSync } from 'node:fs';
import { avaliarPausaAberta, _limparAdiadas, depsPadraoDaVolta, pausasParaVoltar, type DepsDaVolta } from './pausa-equipe-volta.js';
import { chaveDaUnidade } from '../mcp-remoto/meta-eventos.js';
import type { PausaAberta } from './pausa-equipe-registro.js';
import type { MensagemOficial } from '../services/kommo-talks.service.js';
import type { FonteDoRastreio } from './chatwoot-capi-rastreio.js';
import { createKommoClient } from '../services/kommo.service.js';

/**
 * 15/12/2026, decisão do João: «IA fala por cima da equipe ou volta quando a equipe já assumiu» passa a ser escolhida POR CLÍNICA; o padrão é a regra da Dra. Luana
 * (Salto+Tatuí, 10/12): equipe entrou → a Sofia fica desligada até alguém desmarcar; clique NOVO em anúncio → ela volta; sem anúncio → segue com a equipe.
 * Caso-guia: Tatuí, lead 5648807 (Maria José): passagem à equipe em 30/11, clicou no anúncio de novo em 09/12 21:29 e ficou sem saudação.
 */

const SLUG = 'doutor-hernia-tatui';
const LEAD = 5648807;
const unidade = { id: 'u-tat', slug: SLUG, kommoSubdomain: 'doutorherniatatui', kommoPausedFieldId: 510495, spineTimezone: 'America/Sao_Paulo', pausaDesde: null, pausaAte: null } as unknown as Unit;
const REGRA = { regraDaClinica: true };
const dia = (d: string) => new Date(`2026-12-${d}:00-03:00`);

beforeEach(() => {
  _semearParaTeste([]);
  _limparAdiadas();
});

// ── a regra da clínica ──────────────────────────────────────────────────────────────────────────

test('a regra: sem ninguém ter mexido, o PADRÃO é «a Sofia fica desligada» em todas as clínicas', () => {
  assert.equal(regraDaEquipe(SLUG, {}), 'fica');
  assert.equal(regraDaEquipe('doutor-hernia-salto', {}), 'fica');
  assert.equal(regraDaEquipe('doutor-hernia-parauapebas', {}), 'fica');
});

test('a regra: «como era antes» = as duas desligadas; 24 h = a de 24 h ligada; as duas ligadas valem 24 h', () => {
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  assert.equal(regraDaEquipe(SLUG, {}), 'hoje');
  _semearParaTeste([
    { slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' },
    { slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' },
  ]);
  assert.equal(regraDaEquipe(SLUG, {}), 'volta-24h');
  _semearParaTeste([
    { slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'ligado' },
    { slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' },
  ]);
  assert.equal(regraDaEquipe(SLUG, {}), 'volta-24h');
  // a escolha de uma clínica não mexe na outra
  assert.equal(regraDaEquipe('doutor-hernia-salto', {}), 'fica');
});

test('a regra: «seco» gravado não existe (a chave não tem modo seco): vale desligado, nunca liga sozinho', () => {
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'seco' }]);
  assert.equal(regraDaEquipe(SLUG, {}), 'fica');
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'seco' }]);
  assert.equal(regraDaEquipe(SLUG, {}), 'hoje');
});

test('VETO do João: Caxias e Petrópolis ficam SEMPRE em «como era antes», com `*` no ambiente e com linha ligada gravada na tela', () => {
  assert.deepEqual([...UNIDADES_FORA_DA_REGRA_DA_EQUIPE].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  for (const slug of UNIDADES_FORA_DA_REGRA_DA_EQUIPE) {
    assert.equal(regraDaEquipe(slug, {}), 'hoje', `${slug} sem nada gravado`);
    assert.equal(regraDaEquipe(slug, { EQUIPE_ENTROU_FICA_SLUGS: '*', EQUIPE_ENTROU_VOLTA_24H_SLUGS: '*' }), 'hoje', `${slug} com *`);
    _semearParaTeste([
      { slug, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'ligado' },
      { slug, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' },
    ]);
    assert.equal(regraDaEquipe(slug, {}), 'hoje', `${slug} com linha ligada na tela`);
    assert.equal(minutosDaVoltaDaClinica(slug, {}), 60, `${slug} segue com a volta de 1 h`);
    const linhas = panoramaDaUnidade(slug, {});
    for (const id of [AUTOMACAO_EQUIPE_FICA, AUTOMACAO_EQUIPE_VOLTA_24H]) {
      const l = linhas.find((x) => x.id === id)!;
      assert.equal(l.fora, true, `${slug}: a tela mostra «fora» (${id})`);
      assert.equal(l.estado, 'desligado');
    }
  }
});

test('o catálogo: as duas escolhas existem, a «fica» nasce ligada em todas e a de 24 h nasce desligada; o catálogo segue válido', () => {
  const fica = automacaoPorId(AUTOMACAO_EQUIPE_FICA)!;
  const v24 = automacaoPorId(AUTOMACAO_EQUIPE_VOLTA_24H)!;
  assert.equal(fica.quandoVazio, 'todas');
  assert.equal(v24.quandoVazio, 'desligado');
  assert.equal(fica.temSeco, false);
  assert.equal(v24.temSeco, false);
  assert.deepEqual(fica.foraDasUnidades, UNIDADES_FORA_DA_REGRA_DA_EQUIPE);
  assert.deepEqual(v24.foraDasUnidades, UNIDADES_FORA_DA_REGRA_DA_EQUIPE);
  assert.deepEqual(verificarCatalogo(), []);
  assert.ok(AUTOMACOES.some((a) => a.id === 'pausa-equipe'));
  const salto = panoramaDaUnidade('doutor-hernia-salto', {});
  assert.equal(salto.find((l) => l.id === AUTOMACAO_EQUIPE_FICA)!.estado, 'ligado');
  assert.equal(salto.find((l) => l.id === AUTOMACAO_EQUIPE_VOLTA_24H)!.estado, 'desligado');
});

test('minutos da volta por clínica: «fica» não volta por tempo (null); 24 h = 1440; «antes» = PAUSA_EQUIPE_VOLTA_MIN (60)', () => {
  assert.equal(minutosDaVoltaDaClinica(SLUG, {}), null);
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' }]);
  assert.equal(minutosDaVoltaDaClinica(SLUG, {}), VOLTA_24H_MIN);
  assert.equal(VOLTA_24H_MIN, 1440);
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  assert.equal(minutosDaVoltaDaClinica(SLUG, {}), 60);
  assert.equal(minutosDaVoltaDaClinica(SLUG, { PAUSA_EQUIPE_VOLTA_MIN: '90' }), 90);
});

// ── a volta de 1 h (worker do Kommo) ────────────────────────────────────────────────────────────

const linha = (): PausaAberta =>
  ({ id: 'p1', unitId: unidade.id, kommoLeadId: LEAD, pausadoEm: dia('09 16:02'), falaEm: dia('09 16:01'), falaAutor: 'Aline', encerradaEm: null, desfecho: null, criadoEm: dia('09 16:02'), unit: unidade }) as PausaAberta;

function voltaFalsa(agora: Date, msgs: MensagemOficial[] = []) {
  const chamadas: string[] = [];
  const desmarcados: number[] = [];
  const notas: string[] = [];
  const deps: DepsDaVolta = {
    ...depsPadraoDaVolta({ contas: new Map(), pausadas: null }),
    agora: () => agora,
    estado: () => 'ligado',
    mensagens: async () => (chamadas.push('mensagens'), msgs),
    pausaMarcadaAgora: async () => (chamadas.push('marcada'), true),
    pausaMexidaDesde: async () => (chamadas.push('mexida'), false),
    pausaComData: async () => (chamadas.push('data'), false),
    etapa: async () => (chamadas.push('etapa'), { atende: true, motivo: null, descricao: 'COMERCIAL / EM ATENDIMENTO' }),
    desmarcar: async (_u, l) => void desmarcados.push(l),
    anotar: async (_u, _l, t) => void notas.push(t),
    encerrar: async () => undefined,
    simular: () => undefined,
  };
  return { deps, chamadas, desmarcados, notas };
}

test('volta de 1 h, regra «fica» (o padrão): 3 dias depois a Sofia NÃO volta — e o worker nem fala com o Kommo (caso da candidata de Salto, 10/12)', async () => {
  const f = voltaFalsa(dia('12 10:00'));
  assert.equal(await avaliarPausaAberta(linha(), f.deps), 'fica_com_a_equipe');
  assert.deepEqual(f.chamadas, []);
  assert.deepEqual(f.desmarcados, []);
  assert.deepEqual(f.notas, []);
});

test('volta de 1 h, regra «como era antes»: continua voltando em 1 h, com a nota de sempre', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  const f = voltaFalsa(dia('09 18:00'), [{ id: '1', em: dia('09 16:01'), direcao: 'saida', autor: 'equipe', autorNome: 'Aline', texto: 'Oi, tudo bem?', anexo: null, status: null }]);
  assert.equal(await avaliarPausaAberta(linha(), f.deps), 'voltou');
  assert.deepEqual(f.desmarcados, [LEAD]);
  assert.match(f.notas[0]!, /1 h sem mensagem da equipe/);
});

test('volta, regra de 24 h: com 5 h sem a equipe ainda NÃO volta; com 25 h volta, e a nota diz 24 h', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' }]);
  const msgs: MensagemOficial[] = [{ id: '1', em: dia('09 16:01'), direcao: 'saida', autor: 'equipe', autorNome: 'Aline', texto: 'Oi, tudo bem?', anexo: null, status: null }];
  const cedo = voltaFalsa(dia('09 21:30'), msgs);
  assert.equal(await avaliarPausaAberta(linha(), cedo.deps), 'cedo');
  assert.deepEqual(cedo.desmarcados, []);
  const tarde = voltaFalsa(dia('10 17:00'), msgs);
  assert.equal(await avaliarPausaAberta(linha(), tarde.deps), 'voltou');
  assert.deepEqual(tarde.desmarcados, [LEAD]);
  assert.match(tarde.notas[0]!, /24 h sem mensagem da equipe/);
});

// ── a fala da equipe vale até alguém desmarcar (a porta) ────────────────────────────────────────

const falaDaEquipe = (quando: Date, nome = 'Aline'): MensagemOficial => ({ id: `e${quando.getTime()}`, em: quando, direcao: 'saida', autor: 'equipe', autorNome: nome, texto: 'Oi! Posso ajudar?', anexo: null, status: null });
const entrada = (quando: Date): MensagemOficial => ({ id: `p${quando.getTime()}`, em: quando, direcao: 'entrada', autor: 'paciente', autorNome: '', texto: 'oi', anexo: null, status: null });

function depsDaPorta(agora: Date, over: Partial<DepsPausaEquipe> = {}): DepsPausaEquipe {
  return {
    agora: () => agora,
    mensagens: async () => [],
    ultimaFalaDaIa: async () => null,
    pausaMexidaDesde: async () => false,
    pausaMarcadaAgora: async () => true,
    marcarPausa: async () => 'marcou',
    simular: () => undefined,
    ...over,
  };
}

test('porta, regra «fica»: a fala da equipe de 3 dias atrás AINDA vale (a candidata de Salto escapava por passar de 24 h); «como era antes» continua vencendo em 24 h', async () => {
  const msgs = [falaDaEquipe(dia('07 12:21')), entrada(dia('10 08:53'))];
  const agora = dia('10 08:53');
  const fica = await conferirEquipe(unidade, LEAD, depsDaPorta(agora, { mensagens: async () => msgs }), undefined, REGRA);
  assert.equal(fica.motivo, null);
  assert.ok(fica.fala, 'a equipe tem a palavra');
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  const antes = await conferirEquipe(unidade, LEAD, depsDaPorta(agora, { mensagens: async () => msgs }), undefined, REGRA);
  assert.equal(antes.fala, null);
  assert.equal(antes.motivo, 'antiga');
});

test('porta, regra «fica»: a janela é de 90 dias — depois disso é outra história', async () => {
  const msgs = [falaDaEquipe(dia('01 12:00'))];
  const noventaEUm = new Date(dia('01 12:00').getTime() + JANELA_DA_EQUIPE_QUE_FICA_MS + 3600_000);
  const r = await conferirEquipe(unidade, LEAD, depsDaPorta(noventaEUm, { mensagens: async () => msgs }), undefined, REGRA);
  assert.equal(r.motivo, 'antiga');
  assert.ok(JANELA_DA_EQUIPE_QUE_FICA_MS > JANELA_DA_EQUIPE_MS);
});

test('porta, regra «fica»: a fala do app WhatsApp Lite também vale por dias (a volta de 1 h, que era o motivo da janela curta, não existe mais)', async () => {
  const msgs = [falaDaEquipe(dia('09 10:00'), 'WhatsApp Lite')];
  const r = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 09:00'), { mensagens: async () => msgs }), undefined, REGRA);
  assert.ok(r.fala, 'vale');
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  const antes = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 09:00'), { mensagens: async () => msgs }), undefined, REGRA);
  assert.equal(antes.motivo, 'antiga', 'como era antes: o Lite só vale 1 h');
});

test('porta, regra de 24 h: o Lite passa a valer 24 h (a volta agora é de 24 h)', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' }]);
  const msgs = [falaDaEquipe(dia('09 10:00'), 'WhatsApp Lite')];
  const r = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 09:00'), { mensagens: async () => msgs }), undefined, REGRA);
  assert.ok(r.fala);
  const velha = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 11:00'), { mensagens: async () => msgs }), undefined, REGRA);
  assert.equal(velha.motivo, 'antiga');
});

test('porta, regra «fica»: CLIQUE NOVO depois da fala da equipe = a equipe NÃO tem a palavra (a Sofia atende); sem clique ou rastreio falhando = segue com a equipe', async () => {
  const msgs = [falaDaEquipe(dia('09 16:01')), entrada(dia('09 21:29'))];
  const agora = dia('09 21:29');
  const vistos: Array<[number, number]> = [];
  const comClique = await conferirEquipe(
    unidade,
    LEAD,
    depsDaPorta(agora, { mensagens: async () => msgs, cliqueNovoDepois: async (_u, l, desde) => (vistos.push([l, desde.getTime()]), true) }),
    undefined,
    REGRA,
  );
  assert.equal(comClique.fala, null);
  assert.equal(comClique.motivo, 'clique_novo');
  assert.deepEqual(vistos, [[LEAD, dia('09 16:01').getTime()]], 'o corte do clique é a FALA da equipe');
  const semClique = await conferirEquipe(unidade, LEAD, depsDaPorta(agora, { mensagens: async () => msgs, cliqueNovoDepois: async () => false }), undefined, REGRA);
  assert.ok(semClique.fala);
  const rastreioFora = await conferirEquipe(unidade, LEAD, depsDaPorta(agora, { mensagens: async () => msgs, cliqueNovoDepois: async () => Promise.reject(new Error('rastreio fora')) }), undefined, REGRA);
  assert.ok(rastreioFora.fala, 'rastreio fora do ar = lado seguro: a conversa fica com a equipe');
});

test('porta: fora da regra «fica» o clique novo nem é consultado (como era antes, 24 h e Caxias/Petrópolis)', async () => {
  const msgs = [falaDaEquipe(dia('09 16:01'))];
  let chamadas = 0;
  const deps = depsDaPorta(dia('09 17:00'), { mensagens: async () => msgs, cliqueNovoDepois: async () => (chamadas++, true) });
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  assert.ok((await conferirEquipe(unidade, LEAD, deps, undefined, REGRA)).fala);
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' }]);
  assert.ok((await conferirEquipe(unidade, LEAD, deps, undefined, REGRA)).fala);
  _semearParaTeste([]);
  const caxias = { ...unidade, slug: 'doutor-hernia-caxias' } as Unit;
  assert.ok((await conferirEquipe(caxias, LEAD, deps, undefined, REGRA)).fala);
  assert.equal(chamadas, 0);
});

test('quem só pergunta «a equipe está na conversa?» para OUTRA decisão (reabrir «Perdido», recuperar turnos) NÃO herda a regra: janela de 24 h e sem clique, mesmo no padrão «fica»', async () => {
  const msgs = [falaDaEquipe(dia('07 12:21'))];
  let chamadas = 0;
  const deps = depsDaPorta(dia('10 08:53'), { mensagens: async () => msgs, cliqueNovoDepois: async () => (chamadas++, true) });
  const r = await conferirEquipe(unidade, LEAD, deps);
  assert.equal(r.motivo, 'antiga', 'a fala de 3 dias atrás segue sem segurar o cartão perdido');
  const recente = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('07 13:00'), { mensagens: async () => msgs, cliqueNovoDepois: async () => (chamadas++, true) }));
  assert.ok(recente.fala, 'a de agora pouco segura, como sempre');
  assert.equal(chamadas, 0);
});

test('porta, regra «fica»: se a Sofia já falou depois da equipe (por clique novo, ou alguém devolveu), a conversa é dela — o clique não é nem consultado', async () => {
  const msgs = [falaDaEquipe(dia('09 16:01'))];
  let chamadas = 0;
  const r = await conferirEquipe(
    unidade,
    LEAD,
    depsDaPorta(dia('09 22:00'), { mensagens: async () => msgs, ultimaFalaDaIa: async () => dia('09 21:30'), cliqueNovoDepois: async () => (chamadas++, true) }),
    undefined,
    REGRA,
  );
  assert.equal(r.motivo, 'ia_falou_depois');
  assert.equal(chamadas, 0);
});

test('porta, regra «fica»: follow-up, lembrete e confirmação de véspera (robôs que falam sozinhos) NÃO devolvem a conversa à Sofia — só resposta de turno; «como era antes» segue contando tudo', async () => {
  const msgs = [falaDaEquipe(dia('09 16:01')), entrada(dia('10 10:00'))];
  const pedidos: Array<{ soRespostaDeTurno?: boolean } | undefined> = [];
  // a Sofia mandou a confirmação de véspera no dia 10 (não é resposta de turno); resposta de turno: nenhuma
  const ultimaFalaDaIa: DepsPausaEquipe['ultimaFalaDaIa'] = async (_u, _l, _d, o) => (pedidos.push(o), o?.soRespostaDeTurno ? null : dia('10 09:00'));
  const fica = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 10:00'), { mensagens: async () => msgs, ultimaFalaDaIa }), undefined, REGRA);
  assert.ok(fica.fala, 'a equipe segue com a palavra');
  assert.deepEqual(pedidos[0], { soRespostaDeTurno: true });
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  pedidos.length = 0;
  const antes = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 10:00'), { mensagens: async () => msgs, ultimaFalaDaIa }), undefined, REGRA);
  assert.equal(antes.motivo, 'ia_falou_depois');
  assert.equal(pedidos[0], undefined);
});

test('porta, regra «fica»: alguém DESMARCOU a caixinha depois da fala = devolvida à Sofia (o «até alguém desmarcar» da regra)', async () => {
  const msgs = [falaDaEquipe(dia('09 16:01'))];
  const r = await conferirEquipe(unidade, LEAD, depsDaPorta(dia('10 09:00'), { mensagens: async () => msgs, pausaMexidaDesde: async () => true, pausaMarcadaAgora: async () => false }), undefined, REGRA);
  assert.equal(r.motivo, 'devolvida');
});

// ── o rastreio ──────────────────────────────────────────────────────────────────────────────────

test('a chave do rastreio é a mesma do conector (`chaveDaUnidade`) para toda unidade com linha em ctwa_logs', () => {
  for (const slug of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-rioverde', 'doutor-hernia-boa-vista', 'doutor-hernia-parauapebas', 'doutor-hernia-acailandia', 'doutor-hernia-araguaina']) {
    assert.equal(unidadeDoRastreio(slug), chaveDaUnidade(slug), slug);
  }
  assert.equal(unidadeDoRastreio('doutor-hernia-rioverde'), 'rioverde');
  assert.equal(unidadeDoRastreio('doutor-hernia-boa-vista'), 'boavista');
});

function fonteFalsa(respostas: Array<Array<{ criado_em: Date }>>) {
  const consultas: Array<{ sql: string; params: unknown[] }> = [];
  let i = 0;
  const fonte: FonteDoRastreio = {
    async consultar<T>(sql: string, ...params: unknown[]): Promise<T[]> {
      consultas.push({ sql, params });
      return (respostas[Math.min(i++, respostas.length - 1)] ?? []) as unknown as T[];
    },
  };
  return { fonte, consultas };
}

test('cliquesDoCartao: só cliques de ANÚNCIO (pago) gravados com sucesso para esta unidade e este cartão — SELECT e parâmetros, nunca texto colado', async () => {
  const { fonte, consultas } = fonteFalsa([[{ criado_em: dia('09 21:29') }]]);
  const r = await cliquesDoCartao(fonte, 'doutor-hernia-salto', 6880379, dia('01 00:00'));
  assert.deepEqual(r.map((d) => d.getTime()), [dia('09 21:29').getTime()]);
  const { sql, params } = consultas[0]!;
  assert.match(sql, /^\s*select /i);
  assert.doesNotMatch(sql, /\b(insert|update|delete|drop|alter)\b/i);
  assert.match(sql, /ctwa_logs/);
  assert.match(sql, /etapa = 'kommo'/);
  assert.match(sql, /status = 'sucesso'/);
  assert.match(sql, /payload->>'pago' = 'true'/);
  assert.deepEqual(params.slice(0, 2), ['salto', 6880379]);
});

test('cliqueNovoDoRastreio: sem RASTREIO_DATABASE_URL = false; com `esperar` lê de novo depois do atraso do n8n; sem `esperar` lê uma vez só', async () => {
  const agora = dia('09 21:29');
  const semFonte = await cliqueNovoDoRastreio(unidade, LEAD, dia('09 16:00'), {}, { fonte: () => null, agora: () => agora, esperar: async () => undefined, unidadeTemRastreio: async () => true });
  assert.equal(semFonte, false);

  const esperas: number[] = [];
  const a = fonteFalsa([[], [{ criado_em: dia('09 21:29') }]]);
  const deps = { fonte: () => a.fonte, agora: () => agora, esperar: async (ms: number) => void esperas.push(ms), unidadeTemRastreio: async () => true };
  assert.equal(await cliqueNovoDoRastreio(unidade, LEAD, dia('09 16:00'), { esperar: true }, deps), true);
  assert.deepEqual(esperas, [ESPERA_DO_CLIQUE_MS]);
  assert.equal(a.consultas.length, 2);

  const b = fonteFalsa([[], [{ criado_em: dia('09 21:29') }]]);
  const sem = { fonte: () => b.fonte, agora: () => agora, esperar: async (ms: number) => void esperas.push(ms), unidadeTemRastreio: async () => true };
  assert.equal(await cliqueNovoDoRastreio(unidade, LEAD, dia('09 16:00'), {}, sem), false);
  assert.equal(b.consultas.length, 1);
});

test('cliqueNovoDoRastreio: o corte de busca nunca passa de 90 dias para trás', async () => {
  const a = fonteFalsa([[]]);
  const agora = dia('15 10:00');
  await cliqueNovoDoRastreio(unidade, LEAD, new Date('2026-01-01T00:00:00Z'), {}, { fonte: () => a.fonte, agora: () => agora, esperar: async () => undefined, unidadeTemRastreio: async () => true });
  const corte = a.consultas[0]!.params[2] as Date;
  assert.equal(corte.getTime(), agora.getTime() - 90 * 86_400_000);
});

// ── o portão da caixinha «Pausar IA» ────────────────────────────────────────────────────────────

/** Por padrão a caixinha foi marcada por uma PESSOA (`created_by` > 0) em 09/12 16:02; `sistema: true` = marcada pelo sistema (API/Salesbot, `created_by` 0). */
const PESSOA = 15352839;
/** Como o Kommo devolve o evento da caixinha: marcar traz `text: '1'`; desmarcar vem sem texto (conferido em Tatuí/Balsas/Canaã, 15/12). */
const MARCOU = [{ custom_field_value: { field_id: 510495, text: '1' } }];
const DESMARCOU = [{ custom_field_value: { field_id: 510495, text: null } }];
function portaoFalso(over: { sistema?: boolean; cartao?: string | null; equipeDepois?: boolean | 'lanca'; cliques?: Array<Array<{ criado_em: Date }>>; marcadaEm?: Date | null | 'lanca'; desmarcarFalha?: boolean; rastreio?: boolean; temRastreio?: boolean; registro?: { pausadoEm: Date; falaEm: Date } | null } = {}) {
  const fonte = fonteFalsa(over.cliques ?? [[{ criado_em: dia('09 21:29') }]]);
  const r = { desmarcados: [] as number[], notas: [] as string[], encerradas: 0, esperas: [] as number[], marcadaChamadas: 0, passos: [] as string[], equipeDesde: [] as Date[] };
  const deps: DepsDoPortao = {
    fonte: () => (over.rastreio === false ? null : fonte.fonte),
    agora: () => dia('09 21:29'),
    esperar: async (ms) => void r.esperas.push(ms),
    unidadeTemRastreio: async () => over.temRastreio !== false,
    equipeFalouDepois: async (_u, _l, desde) => (r.equipeDesde.push(desde), over.equipeDepois === 'lanca' ? Promise.reject(new Error('kommo fora')) : over.equipeDepois === true),
    pausaDaEquipeAberta: async () => over.registro ?? null,
    marcadaEm: async () => {
      r.marcadaChamadas++;
      if (over.marcadaEm === 'lanca') throw new Error('kommo fora');
      const em = over.marcadaEm === undefined ? dia('09 16:02') : over.marcadaEm;
      return em ? ({ em, porUsuario: over.sistema ? 0 : PESSOA } satisfies Marcacao) : null;
    },
    motivoParaNaoSoltar: async () => over.cartao ?? null,
    desmarcar: async (_u, l) => {
      if (over.desmarcarFalha) throw new Error('kommo recusou');
      r.desmarcados.push(l);
    },
    anotar: async (_u, _l, t) => void r.notas.push(t),
    encerrar: async () => void r.encerradas++,
  };
  const recorder = { step: async (a: { title: string }) => void r.passos.push(a.title) };
  return { deps, r, recorder, fonte };
}

test('PORTÃO: caixinha marcada por uma PESSOA em 09/12 16:02, clique novo às 21:29 → desmarca, deixa nota, fecha o registro e a Sofia segue o turno', async () => {
  const p = portaoFalso();
  const liberou = await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD, recorder: p.recorder }, p.deps);
  assert.equal(liberou, true);
  assert.deepEqual(p.r.desmarcados, [LEAD]);
  assert.equal(p.r.encerradas, 1);
  assert.match(p.r.notas[0]!, /anúncio novo/);
  assert.match(p.r.notas[0]!, /09\/12/);
  assert.equal(p.r.passos.length, 1);
  assert.deepEqual(p.r.esperas, [], 'achou de primeira: não esperou');
});

test('PORTÃO: o clique que CRIOU o cartão (anterior à marcação) NÃO conta — paciente que só escreve «oi» segue com a equipe (regra 3 da Dra. Luana)', async () => {
  const p = portaoFalso({ cliques: [[{ criado_em: dia('01 10:00') }]], marcadaEm: dia('09 16:02') });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), false);
  assert.deepEqual(p.r.desmarcados, []);
  assert.deepEqual(p.r.notas, []);
  assert.deepEqual(p.r.esperas, [ESPERA_DO_CLIQUE_MS], 'tentou de novo uma vez (o n8n atrasa), e não achou');
});

test('PORTÃO: pausa que é de «equipe entrou» mas sem nenhum clique no rastreio: a conversa fica com a equipe (espera uma vez, não solta nada)', async () => {
  const p = portaoFalso({ cliques: [[]] });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), false);
  assert.equal(p.r.marcadaChamadas, 1);
  assert.deepEqual(p.r.esperas, [ESPERA_DO_CLIQUE_MS]);
  assert.deepEqual(p.r.desmarcados, []);
});

test('PORTÃO: o clique que o n8n grava 10 s DEPOIS da mensagem é pego na segunda leitura; `esperar: false` (Salesbot) não espera', async () => {
  const atrasado = portaoFalso({ cliques: [[], [{ criado_em: dia('09 21:29') }]] });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, atrasado.deps), true);
  assert.deepEqual(atrasado.r.esperas, [ESPERA_DO_CLIQUE_MS]);
  const semEspera = portaoFalso({ cliques: [[], [{ criado_em: dia('09 21:29') }]] });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD, esperar: false }, semEspera.deps), false);
  assert.deepEqual(semEspera.r.esperas, []);
});

test('PORTÃO: unidade SEM rastreio no n8n (Tatuí, Boa Vista hoje): nem lê o cartão, nem pergunta ao Kommo, nem espera os 10 s — a conversa fica com a equipe', async () => {
  const p = portaoFalso({ temRastreio: false });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), false);
  assert.equal(p.fonte.consultas.length, 0);
  assert.equal(p.r.marcadaChamadas, 0);
  assert.deepEqual(p.r.esperas, []);
});

test('PORTÃO: se a pausa foi da automação da equipe, o corte do clique é a FALA (o clique que o n8n gravou 5 s antes de a Sofia conseguir marcar a caixinha conta)', async () => {
  // fala 16:01, marcou 16:02:10; o n8n gravou o clique às 16:02:05 (atrasado em relação à mensagem) — antes da marcação, depois da fala
  const p = portaoFalso({ cliques: [[{ criado_em: new Date(dia('09 16:02').getTime() + 5_000) }]], marcadaEm: new Date(dia('09 16:02').getTime() + 10_000), registro: { pausadoEm: new Date(dia('09 16:02').getTime() + 9_000), falaEm: dia('09 16:01') } });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), true);
  // sem o registro (pausa de gente ou da passagem), a mesma linha do tempo NÃO libera: o corte é a marcação
  const sem = portaoFalso({ cliques: [[{ criado_em: new Date(dia('09 16:02').getTime() + 5_000) }]], marcadaEm: new Date(dia('09 16:02').getTime() + 10_000), registro: null });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, sem.deps), false);
});

test('corteDoCliqueNovo (pura): só a pausa de «equipe entrou» solta — a da automação da equipe (corte = a fala) e a de uma PESSOA (corte = a marcação); a do sistema sem registro nunca', () => {
  const marcou = (porUsuario: number, em = dia('10 09:00')): Marcacao => ({ em, porUsuario });
  assert.equal(corteDoCliqueNovo(marcou(0), null), null, 'alerta, exame, tratamento, passagem da Sofia: marcadas pelo sistema, sem registro da equipe');
  assert.deepEqual(corteDoCliqueNovo(marcou(PESSOA), null), { corte: dia('10 09:00'), dona: 'pessoa' });
  const registro = { pausadoEm: new Date(dia('10 09:00').getTime() + 60_000), falaEm: dia('10 08:59') };
  assert.deepEqual(corteDoCliqueNovo(marcou(0), registro), { corte: dia('10 08:59'), dona: 'automacao-da-equipe' });
  // registro de OUTRO ciclo (hora da pausa que não bate com a marcação do Kommo) é ignorado
  assert.equal(corteDoCliqueNovo(marcou(0), { pausadoEm: dia('01 10:00'), falaEm: dia('01 09:59') }), null);
  assert.deepEqual(corteDoCliqueNovo(marcou(PESSOA), { pausadoEm: dia('01 10:00'), falaEm: dia('01 09:59') }), { corte: dia('10 09:00'), dona: 'pessoa' });
  // fala depois da marcação não existe: vale a marcação
  assert.deepEqual(corteDoCliqueNovo(marcou(0), { pausadoEm: dia('10 09:00'), falaEm: dia('10 09:30') }), { corte: dia('10 09:00'), dona: 'automacao-da-equipe' });
});

test('unidadeTemRastreioNoN8n: linha nos últimos 14 dias = tem; nenhuma = não tem; o resultado fica guardado por 1 h; rastreio fora lança e não guarda', async () => {
  _esquecerRastreioVivo();
  const agora = dia('15 10:00');
  const com = fonteFalsa([[{ criado_em: agora } as never]]);
  assert.equal(await unidadeTemRastreioNoN8n('doutor-hernia-salto', com.fonte, agora), true);
  assert.equal(await unidadeTemRastreioNoN8n('doutor-hernia-salto', com.fonte, new Date(agora.getTime() + 30 * 60_000)), true);
  assert.equal(com.consultas.length, 1, 'a 2ª pergunta saiu do guardado');
  assert.deepEqual(com.consultas[0]!.params[0], 'salto');
  const sem = fonteFalsa([[]]);
  assert.equal(await unidadeTemRastreioNoN8n('doutor-hernia-tatui', sem.fonte, agora), false);
  const quebrado: FonteDoRastreio = { consultar: async () => Promise.reject(new Error('sem conexão')) };
  await assert.rejects(unidadeTemRastreioNoN8n('doutor-hernia-boa-vista', quebrado, agora));
  const depois = fonteFalsa([[{ criado_em: agora } as never]]);
  assert.equal(await unidadeTemRastreioNoN8n('doutor-hernia-boa-vista', depois.fonte, agora), true, 'a falha não ficou guardada como «sem rastreio»');
  _esquecerRastreioVivo();
});

test('PORTÃO: fora da regra «fica» não lê nada nem escreve nada (como era antes, 24 h, Caxias, Petrópolis)', async () => {
  for (const [slug, gravado] of [
    [SLUG, [{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' as const }]],
    [SLUG, [{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' as const }]],
    ['doutor-hernia-caxias', []],
    ['doutor-hernia-petropolis', []],
  ] as const) {
    _semearParaTeste([...gravado]);
    const p = portaoFalso();
    const liberou = await liberarPorCliqueNovo({ unit: { ...unidade, slug } as Unit, leadId: LEAD }, p.deps);
    assert.equal(liberou, false, slug);
    assert.equal(p.fonte.consultas.length, 0, `${slug}: nem leu o rastreio`);
    assert.deepEqual(p.r.desmarcados, []);
  }
});

test('PORTÃO: pausa do SISTEMA sem registro da equipe (passagem da Sofia, alerta, exame, tratamento) NUNCA é solta por anúncio — nem lê o rastreio, nem espera os 10 s, nem escreve', async () => {
  const p = portaoFalso({ sistema: true });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), false);
  assert.equal(p.fonte.consultas.length, 0, 'o rastreio nem foi lido');
  assert.deepEqual(p.r.esperas, [], 'e não dormiu 10 s à toa');
  assert.deepEqual(p.r.desmarcados, []);
  assert.deepEqual(p.r.notas, []);
  assert.equal(p.r.encerradas, 0);
});

test('PORTÃO: pausa que a automação da equipe registrou (mesmo marcada pelo sistema) SOLTA, com o corte na fala', async () => {
  const p = portaoFalso({ sistema: true, registro: { pausadoEm: new Date(dia('09 16:02').getTime() + 20_000), falaEm: dia('09 16:01') } });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), true);
  assert.deepEqual(p.r.desmarcados, [LEAD]);
});

test('PORTÃO: o cartão é lido ANTES de soltar — 🔴 PRIORIDADE, etapa que a Sofia não atende, pausa com data ou paciente: não solta e não deixa nota «a Sofia responde» (Araguaína 30463676)', async () => {
  for (const motivo of ['cartão com 🔴 PRIORIDADE (sinal de alerta é da equipe)', 'a Sofia não atende nesta etapa (ALTA)', 'pausa com data em curso', 'o cartão já mostra paciente']) {
    const p = portaoFalso({ cartao: motivo });
    assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD, recorder: p.recorder }, p.deps), false, motivo);
    assert.deepEqual(p.r.desmarcados, [], motivo);
    assert.deepEqual(p.r.notas, [], motivo);
    assert.equal(p.r.encerradas, 0, motivo);
    assert.deepEqual(p.r.passos, [], motivo);
  }
});

test('PORTÃO, atraso do n8n: a Sofia passa à equipe na 1ª mensagem do anúncio (marca em t0+8 s) e o n8n grava a linha em t0+15 s — esse MESMO clique não conta como novo; um clique 31 s depois da marcação conta', async () => {
  const t0 = dia('09 16:00').getTime();
  const marcou = new Date(t0 + 8_000);
  const mesmoClique = portaoFalso({ cliques: [[{ criado_em: new Date(t0 + 15_000) }], [{ criado_em: new Date(t0 + 15_000) }]], marcadaEm: marcou });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, mesmoClique.deps), false);
  assert.deepEqual(mesmoClique.r.desmarcados, []);
  const limite = portaoFalso({ cliques: [[{ criado_em: new Date(marcou.getTime() + FOLGA_DO_ATRASO_DO_N8N_MS) }]], marcadaEm: marcou });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, limite.deps), false, 'exatamente 30 s depois ainda não conta');
  const novo = portaoFalso({ cliques: [[{ criado_em: new Date(marcou.getTime() + FOLGA_DO_ATRASO_DO_N8N_MS + 1_000) }]], marcadaEm: marcou });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, novo.deps), true);
});

test('PORTÃO: «a equipe falou depois do clique» conta desde 30 s ANTES da linha do n8n, e do clique novo MAIS ANTIGO (a resposta dada entre a mensagem e a gravação da linha também segura)', async () => {
  const marcou = dia('09 16:02');
  const c1 = new Date(marcou.getTime() + 120_000);
  const c2 = new Date(marcou.getTime() + 600_000);
  const p = portaoFalso({ cliques: [[{ criado_em: c2 }, { criado_em: c1 }]], marcadaEm: marcou });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), true);
  assert.deepEqual(p.r.equipeDesde.map((d) => d.getTime()), [c1.getTime() - FOLGA_DO_ATRASO_DO_N8N_MS]);
});

test('PORTÃO, atraso do n8n: a secretária responde em 20 s ao 1º clique e a linha chega aos 40 s — não conta como clique depois da fala; aos 51 s conta', async () => {
  const t0 = dia('09 16:00').getTime();
  const registro = { pausadoEm: new Date(t0 + 45_000), falaEm: new Date(t0 + 20_000) };
  const marcou = new Date(t0 + 46_000);
  const atrasado = portaoFalso({ sistema: true, cliques: [[{ criado_em: new Date(t0 + 40_000) }]], marcadaEm: marcou, registro });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, atrasado.deps), false);
  const novo = portaoFalso({ sistema: true, cliques: [[{ criado_em: new Date(t0 + 51_000) }]], marcadaEm: marcou, registro });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, novo.deps), true);
});

test('porta, atraso do n8n: o corte do clique é a fala da equipe + 30 s (a secretária que responde em 20 s não vê o clique da própria mensagem como novo)', async () => {
  const fala = dia('09 16:01');
  const a = fonteFalsa([[]]);
  await cliqueNovoDoRastreio(unidade, LEAD, fala, {}, { fonte: () => a.fonte, agora: () => dia('09 17:00'), esperar: async () => undefined, unidadeTemRastreio: async () => true });
  assert.equal((a.consultas[0]!.params[2] as Date).getTime(), fala.getTime() + FOLGA_DO_ATRASO_DO_N8N_MS);
});

test('PORTÃO: a equipe falou DEPOIS do clique (caixinha já marcada, nada registrado) = a conversa segue com a equipe; não conseguir ler a conversa também não libera', async () => {
  const falou = portaoFalso({ equipeDepois: true });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, falou.deps), false);
  assert.deepEqual(falou.r.desmarcados, []);
  assert.deepEqual(falou.r.notas, []);
  const semLer = portaoFalso({ equipeDepois: 'lanca' });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, semLer.deps), false);
  assert.deepEqual(semLer.r.desmarcados, []);
});

test('PORTÃO: sem a hora da marcação, Kommo fora, rastreio fora do ar ou falha ao desmarcar = NÃO libera (lado seguro) e nunca lança', async () => {
  const semHora = portaoFalso({ marcadaEm: null });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, semHora.deps), false);
  assert.deepEqual(semHora.r.desmarcados, []);

  const kommoFora = portaoFalso({ marcadaEm: 'lanca' });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, kommoFora.deps), false);

  const semRastreio = portaoFalso({ rastreio: false });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, semRastreio.deps), false);

  const rastreioQuebrado = portaoFalso();
  rastreioQuebrado.deps.fonte = () => ({ consultar: async () => Promise.reject(new Error('conexão recusada')) });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, rastreioQuebrado.deps), false);

  const naoDesmarcou = portaoFalso({ desmarcarFalha: true });
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, naoDesmarcou.deps), false);
  assert.deepEqual(naoDesmarcou.r.notas, [], 'se não desmarcou, não diz que a IA voltou');
  assert.equal(naoDesmarcou.r.encerradas, 0);

  const semCampo = portaoFalso();
  assert.equal(await liberarPorCliqueNovo({ unit: { ...unidade, kommoPausedFieldId: null } as unknown as Unit, leadId: LEAD }, semCampo.deps), false);
});

test('PORTÃO: depois de desmarcar, falha na nota ou no registro NÃO desfaz a volta', async () => {
  const p = portaoFalso();
  p.deps.anotar = async () => Promise.reject(new Error('nota recusada'));
  p.deps.encerrar = async () => Promise.reject(new Error('banco fora'));
  assert.equal(await liberarPorCliqueNovo({ unit: unidade, leadId: LEAD }, p.deps), true);
  assert.deepEqual(p.r.desmarcados, [LEAD]);
});

test('a nota da volta por anúncio diz o dia e a hora do clique no fuso da clínica', () => {
  assert.equal(notaDoCliqueNovo(new Date('2026-12-10T00:29:00Z'), 'America/Sao_Paulo'), 'IA voltou: o paciente chegou por um anúncio novo (clique em 09/12, 21:29). «Pausar IA» foi desmarcado e a Sofia responde a esta mensagem.');
});

test('Kommo: `ultimaMudancaDoCampo` devolve a MAIOR hora entre os eventos que MARCARAM a caixinha (ordem do Kommo não importa; desmarcar não conta), null sem evento e lança se o Kommo falhar', async () => {
  const kommo = createKommoClient({ ...unidade, kommoAccessToken: 'ficticio' } as Unit);
  const pedidos: Array<Record<string, unknown>> = [];
  const http = (resposta: () => unknown) => ({ get: async (_url: string, cfg: { params: Record<string, unknown> }) => (pedidos.push(cfg.params), { data: resposta() }) });
  (kommo as unknown as { http: unknown }).http = http(() => ({ _embedded: { events: [{ created_at: 1000, created_by: 0, value_after: MARCOU }, { created_at: 3000, value_after: MARCOU }, { created_at: 2000, created_by: 77, value_after: MARCOU }, { created_at: 4000, value_after: DESMARCOU }] } }));
  assert.deepEqual(await kommo.ultimaMudancaDoCampo(LEAD, 510495, 500), { em: 3000, porUsuario: 0 });
  assert.equal(pedidos[0]!['filter[type][]'], 'custom_field_510495_value_changed');
  assert.equal(pedidos[0]!['filter[entity_id][]'], LEAD);
  (kommo as unknown as { http: unknown }).http = http(() => '');
  assert.equal(await kommo.ultimaMudancaDoCampo(LEAD, 510495, 500), null);
  (kommo as unknown as { http: unknown }).http = http(() => ({ _embedded: { events: [{ created_at: 100, value_after: MARCOU }] } }));
  assert.equal(await kommo.ultimaMudancaDoCampo(LEAD, 510495, 500), null, 'evento anterior à janela não conta');
  (kommo as unknown as { http: unknown }).http = { get: async () => Promise.reject(new Error('timeout')) };
  await assert.rejects(kommo.ultimaMudancaDoCampo(LEAD, 510495, 500));
});

test('Kommo: `ultimaMudancaDoCampo` diz QUEM marcou a última vez (0 = sistema, > 0 = pessoa), mesmo que depois alguém tenha desmarcado', async () => {
  const kommo = createKommoClient({ ...unidade, kommoAccessToken: 'ficticio' } as Unit);
  (kommo as unknown as { http: unknown }).http = { get: async () => ({ data: { _embedded: { events: [{ created_at: 1000, created_by: 0, value_after: MARCOU }, { created_at: 2000, created_by: PESSOA, value_after: MARCOU }, { created_at: 2500, created_by: 0, value_after: DESMARCOU }] } } }) };
  assert.deepEqual(await kommo.ultimaMudancaDoCampo(LEAD, 510495, 500), { em: 2000, porUsuario: PESSOA });
});

// ── gêmeas, veto e a fila do worker de volta ────────────────────────────────────────────────────

test('as gêmeas da mesma conta gravam no n8n com a chave da clínica: `acailandia-resgate` → `acailandia`, `imperatriz-financeiro` → `imperatriz`', () => {
  assert.equal(unidadeDoRastreio('doutor-hernia-acailandia'), 'acailandia');
  for (const [gemea, chave] of [['acailandia-resgate', 'acailandia'], ['araguaina-resgate', 'araguaina'], ['imperatriz-financeiro', 'imperatriz'], ['imperatriz-tratamento', 'imperatriz'], ['parauapebas-resgate', 'parauapebas'], ['doutor-hernia-salto-resgate', 'salto']] as const) {
    assert.equal(unidadeDoRastreio(gemea), chave, gemea);
  }
});

test('o veto vale também para gêmeas de Caxias e Petrópolis (hoje não existe nenhuma no banco; conferido em 15/12)', () => {
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis', 'caxias-resgate', 'petropolis-resgate', 'doutor-hernia-caxias-financeiro', 'doutor-hernia-petropolis-tratamento']) {
    assert.equal(foraDaRegraDaEquipe(slug), true, slug);
    assert.equal(regraDaEquipe(slug, {}), 'hoje', slug);
  }
  for (const slug of ['doutor-hernia-salto', 'acailandia-resgate', 'caxiasdosul-resgate']) assert.equal(foraDaRegraDaEquipe(slug), false, slug);
});

test('worker de volta: as pausas das clínicas em «fica» saem da CONSULTA (não da fila depois), para as 2.000 mais velhas não serem só delas; trocar a regra devolve as linhas', async () => {
  _semearParaTeste([{ slug: 'doutor-hernia-bebedouro', automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  const pedidos: Array<{ limite: number; semUnidades: readonly string[] }> = [];
  const fontes = {
    unidades: async () => [
      { id: 'u-sal', slug: 'doutor-hernia-salto' },
      { id: 'u-beb', slug: 'doutor-hernia-bebedouro' },
      { id: 'u-cax', slug: 'doutor-hernia-caxias' },
      { id: 'u-24h', slug: 'doutor-hernia-canaa' },
    ],
    abertas: async (limite: number, opcoes: { semUnidades: readonly string[] }) => (pedidos.push({ limite, ...opcoes }), [] as PausaAberta[]),
  };
  _semearParaTeste([
    { slug: 'doutor-hernia-bebedouro', automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' },
    { slug: 'doutor-hernia-canaa', automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' },
  ]);
  await pausasParaVoltar(fontes);
  assert.deepEqual(pedidos, [{ limite: 2000, semUnidades: ['u-sal'] }], 'só Salto está em «fica»: Bebedouro (como era antes), Caxias (veto) e Canaã (24 h) continuam na fila');
});

test('Salesbot: a porta da equipe NÃO espera o rastreio (o HTTP do Kommo está aberto); o webhook espera (ele já respondeu 200)', async () => {
  _semearParaTeste([{ slug: SLUG, automacao: 'pausa-equipe', estado: 'ligado' }]);
  const msgs = [falaDaEquipe(dia('09 16:01')), entrada(dia('09 21:29'))];
  const opcoes: Array<{ esperar?: boolean } | undefined> = [];
  const deps = depsDaPorta(dia('09 21:29'), { mensagens: async () => msgs, cliqueNovoDepois: async (_u, _l, _d, o) => (opcoes.push(o), false) });
  await portaDaEquipe({ unit: unidade, leadId: LEAD, esperarClique: false }, deps);
  await portaDaEquipe({ unit: unidade, leadId: LEAD }, deps);
  assert.deepEqual(opcoes, [{ esperar: false }, { esperar: true }]);
  const fonte = readFileSync(new URL('../controllers/salesbot.controller.ts', import.meta.url), 'utf8');
  assert.match(fonte, /portaDaEquipe\(\{[^}]*esperarClique: false/);
  assert.match(fonte, /liberarPorCliqueNovo\(\{[^}]*esperar: false/);
});
