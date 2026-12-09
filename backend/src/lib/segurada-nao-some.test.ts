import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  MAX_CHARS_POR_RESPOSTA,
  MAX_RESPOSTAS_NA_NOTA,
  ESCOPO_NOTA_SEGURADA,
  ESCOPO_TAREFA_SEGURADA,
  MOTIVOS_SEM_DECISAO_HUMANA,
  TITULO_NADA_SEGURADA,
  TITULO_NOTA_SEGURADA,
  TITULO_SECO_SEGURADA,
  TITULO_TAREFA_SEGURADA,
  _limparSegurada,
  avisarErroDoTurno,
  avisarSeguradaDoTurnoPulado,
  avisarSeguradaSemEntrega,
  chaveDaTarefa,
  comPrazo,
  montarNota,
  montarTarefa,
  motivoDoFimDoTurno,
  motivoDoTurnoPulado,
  seguradaNaoSomeEstado,
  trechoDaNota,
  type DepsDaSegurada,
  type MotivoDoSilencio,
  type SeguradaPendente,
  type SinalDePrazo,
} from './segurada-nao-some.js';
import { rodarNaSimulacao } from '../simulacao/contexto.js';
import { MOTIVO_HANDOFF_CALADO } from './pausa-equipe.js';
import { MOMENTO_CAMINHO_ANTIGO, naoSegurarTurnoQueConfirmou } from './atropelada-no-envio.js';
import { consultaMarcadaNoTurno, consultaMarcadaSemConsumir, marcarConsultaNoTurno } from './cartao-de-chegada.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { SO_NO_KOMMO } from './robos-automacoes.js';
import { REGRA_SEM_RESPOSTA_TAREFA, REGRA_TAREFA_TURNO_PERDIDO } from './sem-resposta-worker.js';

// Dados SÓ inventados: nenhum texto de paciente real.
const unit = { id: 'u1', slug: 'doutor-hernia-teste', kommoSubdomain: 'testedoutorhernia' } as never;
const AGORA = 1_700_000_000_000;
const REPLY_OK = 'Oi! Tenho horário na terça às 10h. Fica bom para você?';
const REPLY_VAZADA = '<function_calls><invoke name="consultar_horarios"></invoke></function_calls>';

type Passo = { kind: 'THINKING' | 'ERROR'; title: string; payload?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

function recorder(passos: Passo[]) {
  return { step: async (p: Passo) => void passos.push(p) };
}

interface Chamadas {
  leituras: number;
  /** quantas vezes perguntou quais unidades dividem a conta */
  contas: number;
  /** os ids de unidade que a leitura das seguradas recebeu */
  idsLidos: string[][];
  notas: string[];
  tarefas: string[];
  /** reivindicações pedidas, na ordem: `escopo:id` */
  claims: string[];
  liberadas: string[];
  /** as unidades em que a marca de uma regra foi consultada */
  marcadaEmIds: string[][];
}

/**
 * Dependências falsas: contam tudo o que tocam. `marcadas` = regras que o banco já tem (regra → quando).
 * `claims` = a tabela de reivindicações, que pode ser COMPARTILHADA entre duas chamadas (o banco é um só): `escopo|id` → quando.
 */
function falsas(
  o: {
    pendentes?: SeguradaPendente[];
    marcadas?: Record<string, number>;
    claims?: Map<string, number>;
    unidadesDaConta?: string[];
    bancoIncerto?: boolean;
    notaFalha?: boolean;
    notaLanca?: boolean;
    tarefaFalha?: boolean;
    atrasoDaLeitura?: number;
    atrasoDaNota?: number;
  } = {},
): { deps: DepsDaSegurada; c: Chamadas; claims: Map<string, number> } {
  const c: Chamadas = { leituras: 0, contas: 0, idsLidos: [], notas: [], tarefas: [], claims: [], liberadas: [], marcadaEmIds: [] };
  const marcadas = { ...(o.marcadas ?? {}) };
  const claims = o.claims ?? new Map<string, number>();
  const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const deps: DepsDaSegurada = {
    agora: () => AGORA,
    async unidadesDaConta(u) {
      c.contas++;
      return o.unidadesDaConta ?? [u.id];
    },
    async seguradasPendentes(_u, _l, _a, ids) {
      c.leituras++;
      c.idsLidos.push(ids);
      if (o.atrasoDaLeitura) await dormir(o.atrasoDaLeitura);
      return o.pendentes ?? [];
    },
    // atômica como o banco: conferir e gravar num passo só (nada entre as duas coisas)
    async reivindicar(escopo, id, ttl) {
      c.claims.push(`${escopo}:${id}`);
      await Promise.resolve();
      if (o.bancoIncerto) return 'incerto';
      const k = `${escopo}|${id}`;
      const em = claims.get(k);
      if (em !== undefined && AGORA - em < ttl) return 'perdeu';
      claims.set(k, AGORA);
      return 'ganhou';
    },
    async liberar(escopo, id) {
      c.liberadas.push(`${escopo}:${id}`);
      claims.delete(`${escopo}|${id}`);
    },
    async marcadaEm(ids, _l, regra) {
      c.marcadaEmIds.push(ids);
      return marcadas[regra] !== undefined ? new Date(marcadas[regra]!) : null;
    },
    async criarNota(_u, _l, texto) {
      if (o.atrasoDaNota) await dormir(o.atrasoDaNota);
      if (o.notaLanca) throw new Error('kommo fora');
      if (o.notaFalha) return false;
      c.notas.push(texto);
      return true;
    },
    async criarTarefa(_u, _l, montar) {
      if (o.tarefaFalha) return false;
      c.tarefas.push(montar('Fulana de Teste'));
      return true;
    },
  };
  return { deps, c, claims };
}

const chaveClaim = (escopo: string, id: string): string => `${escopo}|${id}`;

const seg = (id: string, reply = REPLY_OK, minAtras = 1): SeguradaPendente => ({ stepId: id, em: new Date(AGORA - minAtras * 60_000), reply });

beforeEach(() => _limparSegurada());

// ── catálogo e chave ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('a chave nasce DESLIGADA em toda unidade, tem seco e exige seco antes, e só vale no caminho do Kommo', () => {
  assert.equal(seguradaNaoSomeEstado('doutor-hernia-salto', undefined), 'desligado');
  assert.equal(seguradaNaoSomeEstado('doutor-hernia-salto', ''), 'desligado');
  assert.equal(seguradaNaoSomeEstado('doutor-hernia-salto', 'doutor-hernia-canaa'), 'desligado');
  assert.equal(seguradaNaoSomeEstado('doutor-hernia-canaa', 'doutor-hernia-canaa'), 'ligado');
  const a = automacaoPorId('resposta-segurada-nao-some');
  assert.ok(a);
  assert.equal(a!.chave, 'RESPOSTA_SEGURADA_NAO_SOME_SLUGS');
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.exigeSecoAntes, true);
  assert.equal(a!.arquivo, 'src/lib/segurada-nao-some.ts');
  assert.deepEqual(verificarCatalogo(), []);
  assert.ok(SO_NO_KOMMO.includes('resposta-segurada-nao-some'));
});

// ── o motivo ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a marca do turno pulado vira o motivo; o que não conhecemos é regra (só nota)', () => {
  assert.equal(motivoDoTurnoPulado('__paused__'), 'ia_pausada');
  assert.equal(motivoDoTurnoPulado('__paused_by_unit__'), 'ia_pausada');
  assert.equal(motivoDoTurnoPulado('__paused_by_stage__'), 'ia_pausada');
  assert.equal(motivoDoTurnoPulado('__paused_by_team__'), 'equipe_falou');
  assert.equal(motivoDoTurnoPulado('__stage_not_allowed__'), 'etapa_nao_liberada');
  assert.equal(motivoDoTurnoPulado('__out_of_hours__'), 'fora_do_horario');
  for (const x of ['__qualquer_outra__', null, undefined, 42, '']) assert.equal(motivoDoTurnoPulado(x), 'turno_pulado');
  assert.equal(MOTIVOS_SEM_DECISAO_HUMANA.has(motivoDoTurnoPulado('__qualquer_outra__')), false);
});

test('tarefa SÓ onde ninguém decidiu parar: a Sofia calou, resposta barrada, falha de envio e erro no turno', () => {
  assert.deepEqual([...MOTIVOS_SEM_DECISAO_HUMANA].sort(), ['erro_do_turno', 'falha_de_envio', 'resposta_bloqueada', 'resposta_sem_texto', 'sofia_calou']);
  for (const humano of ['ia_pausada', 'equipe_falou', 'etapa_nao_liberada', 'fora_do_horario', 'turno_pulado', 'trava_no_envio', 'passagem_calada', 'sofia_passou_para_equipe'] as MotivoDoSilencio[]) {
    assert.equal(MOTIVOS_SEM_DECISAO_HUMANA.has(humano), false, humano);
  }
});

// ── o texto da nota ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a nota leva o texto que a Sofia tinha pronto, em português simples, sem jargão técnico', () => {
  const { texto, retidas } = montarNota('ia_pausada', [REPLY_OK]);
  assert.equal(retidas, 0);
  assert.match(texto, /RESPOSTA DA SOFIA QUE NÃO CHEGOU AO PACIENTE/);
  assert.match(texto, /a IA está pausada neste cartão/);
  assert.ok(texto.includes(REPLY_OK));
  assert.doesNotMatch(texto, /trace|webhook|coalescer|ia_decision|__/i);
});

test('AJUSTE 1: texto que a verificação de saída acusa NÃO entra na nota (nem o mínimo dele)', () => {
  assert.equal(trechoDaNota(REPLY_VAZADA), null);
  const { texto, retidas } = montarNota('sofia_calou', [REPLY_VAZADA]);
  assert.equal(retidas, 1);
  assert.doesNotMatch(texto, /function_calls|invoke|consultar_horarios/);
  assert.match(texto, /o texto foi retido pela verificação interna/);
  assert.match(texto, /a Sofia tinha uma resposta pronta que não saiu/);
});

test('nota com uma resposta boa e uma acusada: só a acusada some; o tamanho é limitado', () => {
  const longa = 'Posso te explicar melhor. '.repeat(100);
  const { texto, retidas } = montarNota('equipe_falou', [REPLY_VAZADA, REPLY_OK, longa]);
  assert.equal(retidas, 1);
  assert.ok(texto.includes(REPLY_OK));
  assert.match(texto, /RESPOSTAS DA SOFIA QUE NÃO CHEGARAM/);
  assert.ok(texto.length < 3 * (MAX_CHARS_POR_RESPOSTA + 100) + 600, `nota longa demais: ${texto.length}`);
  const maisQueOTeto = Array.from({ length: 8 }, (_, i) => `Resposta número ${i + 1} da Sofia.`);
  const { texto: t2 } = montarNota('ia_pausada', maisQueOTeto);
  assert.equal((t2.match(/Resposta número/g) ?? []).length, MAX_RESPOSTAS_NA_NOTA);
  assert.ok(t2.includes('Resposta número 8'), 'ficam as mais recentes');
  assert.ok(!t2.includes('Resposta número 1 '), 'as mais antigas saem');
});

test('a tarefa nomeia o motivo e manda olhar a nota; não carrega texto da conversa', () => {
  const t = montarTarefa('doutor-hernia-teste', 'Fulana de Teste', 'sofia_calou', true);
  assert.match(t, /^VER CONVERSA · doutor-hernia-teste · Fulana de Teste/);
  assert.match(t, /a Sofia não escreveu resposta/);
  assert.match(t, /está na nota do cartão/);
  assert.ok(!t.includes(REPLY_OK));
});

test('SUGESTÃO: a tarefa NÃO diz «o texto está na nota» quando a nota não foi gravada', async () => {
  const falhou = montarTarefa('doutor-hernia-teste', null, 'sofia_calou', false);
  assert.doesNotMatch(falhou, /está na nota/);
  assert.match(falhou, /NÃO pôde ser gravada/);
  // de ponta a ponta: o Kommo recusa a nota, a tarefa sai mesmo assim (ninguém decidiu parar) e diz a verdade
  const { deps, c } = falsas({ pendentes: [seg('s1')], notaFalha: true });
  const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps });
  assert.deepEqual([r?.nota, r?.tarefa], [false, true]);
  assert.equal(c.tarefas.length, 1);
  assert.doesNotMatch(c.tarefas[0], /está na nota/);
  assert.match(c.tarefas[0], /NÃO pôde ser gravada/);
  // e com a nota gravada ela continua mandando olhar a nota
  const ok = falsas({ pendentes: [seg('s2')] });
  await avisarSeguradaSemEntrega({ unit, leadId: 78, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: ok.deps });
  assert.match(ok.c.tarefas[0], /está na nota do cartão/);
});

// ── chave DESLIGADA: zero de tudo ──────────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: zero leitura de banco, zero chamada ao Kommo, zero passo, mesmo com resposta segurada esperando', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  for (const motivo of ['ia_pausada', 'sofia_calou', 'falha_de_envio'] as MotivoDoSilencio[]) {
    const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo, recorder: recorder(passos), estado: 'desligado', deps });
    assert.equal(r, null);
  }
  assert.equal(c.leituras, 0);
  assert.equal(c.contas, 0);
  assert.deepEqual([c.notas, c.tarefas, c.claims, c.liberadas], [[], [], [], []]);
  assert.deepEqual(passos, []);
});

test('chave DESLIGADA pelo ambiente de verdade (sem `estado` injetado): também não toca em nada', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  const antes = process.env.RESPOSTA_SEGURADA_NAO_SOME_SLUGS;
  delete process.env.RESPOSTA_SEGURADA_NAO_SOME_SLUGS;
  try {
    assert.equal(await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), deps }), null);
  } finally {
    if (antes !== undefined) process.env.RESPOSTA_SEGURADA_NAO_SOME_SLUGS = antes;
  }
  assert.equal(c.leituras, 0);
  assert.deepEqual(passos, []);
});

test('turno pulado com a chave DESLIGADA: nem lê a marca do trace no banco', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  let leituraDoTrace = 0;
  const r = await avisarSeguradaDoTurnoPulado({
    unit,
    leadId: 77,
    traceId: 't1',
    estado: 'desligado',
    deps,
    lerDecisao: async () => {
      leituraDoTrace++;
      return '__paused__';
    },
    recorder: recorder([]),
  });
  assert.equal(r, null);
  assert.equal(leituraDoTrace, 0);
  assert.equal(c.leituras, 0);
});

// ── SECO ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: grava «avisaria (nota)» para parada humana e «avisaria (nota + tarefa)» quando ninguém decidiu; o Kommo não é tocado', async () => {
  for (const [motivo, esperado] of [
    ['ia_pausada', 'avisaria (nota)'],
    ['equipe_falou', 'avisaria (nota)'],
    ['etapa_nao_liberada', 'avisaria (nota)'],
    ['sofia_calou', 'avisaria (nota + tarefa)'],
    ['falha_de_envio', 'avisaria (nota + tarefa)'],
  ] as Array<[MotivoDoSilencio, string]>) {
    _limparSegurada();
    const { deps, c } = falsas({ pendentes: [seg('s1')] });
    const passos: Passo[] = [];
    const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo, recorder: recorder(passos), estado: 'seco', deps });
    assert.equal(passos.length, 1, motivo);
    assert.ok(passos[0].title.startsWith(TITULO_SECO_SEGURADA), passos[0].title);
    assert.ok(passos[0].title.includes(`: ${esperado} — `), `${motivo}: ${passos[0].title}`);
    assert.equal(passos[0].payload?.motivo, motivo);
    assert.equal(r?.tarefa, MOTIVOS_SEM_DECISAO_HUMANA.has(motivo));
    assert.deepEqual([c.notas, c.tarefas, c.claims], [[], [], []], 'seco não escreve nada no Kommo nem reivindica aviso');
  }
});

test('SECO: a mesma segurada não vira dois «avisaria» (a contagem do indicador não infla)', async () => {
  const { deps } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  for (let i = 0; i < 3; i++) await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder(passos), estado: 'seco', deps });
  assert.equal(passos.length, 1);
});

test('SECO: o passo conta quantas respostas a verificação reteria; sem texto nenhum no payload', async () => {
  const { deps } = falsas({ pendentes: [seg('s1', REPLY_VAZADA), seg('s2')] });
  const passos: Passo[] = [];
  await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'equipe_falou', recorder: recorder(passos), estado: 'seco', deps });
  assert.equal(passos[0].payload?.pendentes, 2);
  assert.equal(passos[0].payload?.retidasPelaVerificacao, 1);
  assert.doesNotMatch(JSON.stringify(passos[0]), /Tenho horário|function_calls/);
});

// ── LIGADO ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('LIGADO, parada humana: deixa a NOTA no cartão, marca por segurada, NÃO abre tarefa; a mesma segurada não gera outra nota', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder(passos), estado: 'ligado', deps });
  assert.deepEqual([r?.nota, r?.tarefa], [true, false]);
  assert.equal(c.notas.length, 1);
  assert.ok(c.notas[0].includes(REPLY_OK));
  assert.equal(c.tarefas.length, 0);
  assert.deepEqual(c.claims, [`${ESCOPO_NOTA_SEGURADA}:s1`]);
  assert.equal(passos[0].title, TITULO_NOTA_SEGURADA);
  // o turno seguinte também é pulado: a segurada já avisada não gera outra nota
  const de_novo = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder(passos), estado: 'ligado', deps });
  assert.equal(de_novo, null);
  assert.equal(c.notas.length, 1);
});

test('LIGADO, a Sofia calou: NOTA e TAREFA para a recepção (uma por cartão a cada 2 h)', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), estado: 'ligado', deps });
  assert.deepEqual([r?.nota, r?.tarefa], [true, true]);
  assert.equal(c.tarefas.length, 1);
  assert.match(c.tarefas[0], /^VER CONVERSA · doutor-hernia-teste · Fulana de Teste/);
  assert.ok(c.claims.includes(`${ESCOPO_TAREFA_SEGURADA}:${chaveDaTarefa(unit, 77)}`));
  assert.deepEqual(passos.map((p) => p.title), [TITULO_NOTA_SEGURADA, TITULO_TAREFA_SEGURADA]);
  // outra segurada logo depois: nota nova, tarefa NÃO (já há uma nas últimas 2 h)
  const outra = falsas({ pendentes: [seg('s2')], claims: new Map([[chaveClaim(ESCOPO_TAREFA_SEGURADA, chaveDaTarefa(unit, 77)), AGORA - 30 * 60_000]]) });
  const r2 = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: outra.deps });
  assert.deepEqual([r2?.nota, r2?.tarefa], [true, false]);
  assert.equal(outra.c.tarefas.length, 0);
});

test('a tarefa não duplica a da recuperação de turnos, a do alerta «sem resposta» nem a do aviso de entrega falha', async () => {
  const recente = AGORA - 10 * 60_000; // depois da segurada (1 min atrás? não: a segurada é de 30 min atrás)
  for (const [regra, motivo] of [
    [REGRA_TAREFA_TURNO_PERDIDO, 'sofia_calou'],
    [REGRA_SEM_RESPOSTA_TAREFA, 'sofia_calou'],
    ['entrega_falhou', 'falha_de_envio'],
  ] as Array<[string, MotivoDoSilencio]>) {
    const { deps, c } = falsas({ pendentes: [seg('s1', REPLY_OK, 30)], marcadas: { [regra]: recente } });
    const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo, recorder: recorder([]), estado: 'ligado', deps });
    assert.equal(r?.nota, true, regra);
    assert.equal(r?.tarefa, false, regra);
    assert.equal(c.tarefas.length, 0, regra);
  }
  // uma tarefa ANTERIOR à segurada não cobre o paciente
  const velha = falsas({ pendentes: [seg('s1', REPLY_OK, 5)], marcadas: { [REGRA_SEM_RESPOSTA_TAREFA]: AGORA - 20 * 60_000 } });
  const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: velha.deps });
  assert.equal(r?.tarefa, true);
});

test('LIGADO com texto acusado pela verificação: a nota sai SEM o texto e o passo registra quantas foram retidas', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1', REPLY_VAZADA)] });
  const passos: Passo[] = [];
  await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'equipe_falou', recorder: recorder(passos), estado: 'ligado', deps });
  assert.equal(c.notas.length, 1);
  assert.doesNotMatch(c.notas[0], /function_calls|invoke|consultar_horarios/);
  assert.match(c.notas[0], /o texto foi retido pela verificação interna/);
  assert.equal(passos[0].payload?.retidasPelaVerificacao, 1);
});

test('sem resposta segurada pendente não há aviso nenhum', async () => {
  const { deps, c } = falsas({ pendentes: [] });
  const passos: Passo[] = [];
  assert.equal(await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), estado: 'ligado', deps }), null);
  assert.deepEqual([c.notas, c.tarefas, c.claims, passos], [[], [], [], []]);
});

test('o Kommo recusou a nota: o passo diz que o aviso NÃO saiu, a reivindicação é devolvida (a próxima tenta de novo) e nada lança', async () => {
  for (const o of [{ notaFalha: true }, { notaLanca: true }]) {
    const { deps, c, claims } = falsas({ pendentes: [seg('s1')], ...o });
    const passos: Passo[] = [];
    const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder(passos), estado: 'ligado', deps });
    assert.equal(r?.nota, false);
    assert.deepEqual(c.liberadas, [`${ESCOPO_NOTA_SEGURADA}:s1`]);
    assert.equal(claims.size, 0, 'nada fica reivindicado: o próximo turno sem entrega tenta de novo');
    assert.equal(passos[0].title, TITULO_NADA_SEGURADA);
    assert.equal(passos[0].kind, 'ERROR');
  }
});

test('falha ao ler as seguradas ou ao gravar o passo nunca lança (o turno segue como sempre)', async () => {
  const { deps } = falsas({ pendentes: [seg('s1')] });
  deps.seguradasPendentes = async () => {
    throw new Error('banco fora');
  };
  assert.equal(await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder([]), estado: 'ligado', deps }), null);
  const quebrado = { step: async () => Promise.reject(new Error('sem banco')) };
  const ok = falsas({ pendentes: [seg('s1')] });
  await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: quebrado, estado: 'seco', deps: ok.deps });
  await avisarSeguradaSemEntrega({ unit, leadId: 78, motivo: 'ia_pausada', recorder: quebrado, estado: 'ligado', deps: ok.deps });
});

test('turno pulado LIGADO: lê a marca do trace, traduz o motivo e grava no trace do turno', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  const r = await avisarSeguradaDoTurnoPulado({
    unit,
    leadId: 77,
    traceId: 't1',
    estado: 'ligado',
    deps,
    lerDecisao: async (id) => (id === 't1' ? '__paused_by_team__' : null),
    recorder: recorder(passos),
  });
  assert.equal(r?.motivo, 'equipe_falou');
  assert.equal(r?.tarefa, false);
  assert.match(c.notas[0], /a equipe já estava falando com o paciente/);
  // o turno quebrou: o motivo é conhecido, a marca do trace nem é lida
  let leu = 0;
  const outro = falsas({ pendentes: [seg('s9')] });
  const q = await avisarSeguradaDoTurnoPulado({ unit, leadId: 78, traceId: 't2', estado: 'ligado', motivo: 'erro_do_turno', deps: outro.deps, lerDecisao: async () => (leu++, null), recorder: recorder([]) });
  assert.equal(q?.motivo, 'erro_do_turno');
  assert.equal(q?.tarefa, true);
  assert.equal(leu, 0);
  // webhook que não é mensagem de chat (campo/etapa) não conta
  assert.equal(await avisarSeguradaDoTurnoPulado({ unit, leadId: 79, traceId: 't3', isChatMessage: false, estado: 'ligado', deps, lerDecisao: async () => '__paused__', recorder: recorder([]) }), null);
});

test('o prazo do aviso: nunca segura o fim do turno além do limite', async () => {
  assert.equal(await comPrazo(() => new Promise<string>((resolve) => setTimeout(() => resolve('tarde'), 200)), 20), null);
  assert.equal(await comPrazo(async () => 'ok', 20), 'ok');
});

const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test('SUGESTÃO: estourado o prazo, o aviso NÃO grava mais passo no trace (que já pode estar fechado) nem abre tarefa', async () => {
  // a nota demora mais que o prazo: ela ainda pode sair (o Kommo já recebeu), mas nada é registrado depois e a tarefa não é aberta
  const { deps, c } = falsas({ pendentes: [seg('s1')], atrasoDaNota: 80 });
  const passos: Passo[] = [];
  const r = await comPrazo((prazo) => avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), estado: 'ligado', deps, prazo }), 20);
  assert.equal(r, null);
  await dormir(150);
  assert.deepEqual(passos, [], 'nenhum passo depois do prazo');
  assert.deepEqual(c.tarefas, [], 'nenhuma tarefa depois do prazo');
  // a leitura demora mais que o prazo: nada é reivindicado nem escrito
  const lenta = falsas({ pendentes: [seg('s2')], atrasoDaLeitura: 80 });
  const passos2: Passo[] = [];
  await comPrazo((prazo) => avisarSeguradaSemEntrega({ unit, leadId: 78, motivo: 'sofia_calou', recorder: recorder(passos2), estado: 'ligado', deps: lenta.deps, prazo }), 20);
  await dormir(150);
  assert.deepEqual([passos2, lenta.c.claims, lenta.c.notas, lenta.c.tarefas], [[], [], [], []]);
  // no seco também: nada de passo «avisaria» depois do prazo
  const seco = falsas({ pendentes: [seg('s3')], atrasoDaLeitura: 80 });
  const passos3: Passo[] = [];
  await comPrazo((prazo) => avisarSeguradaSemEntrega({ unit, leadId: 79, motivo: 'ia_pausada', recorder: recorder(passos3), estado: 'seco', deps: seco.deps, prazo }), 20);
  await dormir(150);
  assert.deepEqual(passos3, []);
});

test('o sinal do prazo: `expirou` só vira verdade no estouro', async () => {
  let visto: SinalDePrazo | undefined;
  await comPrazo(async (sinal) => ((visto = sinal), 'ok'), 50);
  assert.equal(visto?.expirou, false);
  await comPrazo(async (sinal) => ((visto = sinal), dormir(100)), 10);
  assert.equal(visto?.expirou, true);
});

// ── este arquivo NUNCA fala com o paciente ────────────────────────────────────────────────────────────────────────────────

test('o arquivo novo escreve só nota interna e tarefa: nenhuma função de envio ao paciente', () => {
  const fonte = readFileSync(fileURLToPath(new URL('./segurada-nao-some.ts', import.meta.url)), 'utf8');
  const semComentarios = fonte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const proibida of ['sendChatReply', 'runSalesbot', 'enviarMensagemDeChat', 'enviarNotaDeVoz', 'deliver(', 'MetaService', 'sendText', 'continueSalesbotWidget', 'triggerSalesbot', 'enviarPixDoSinal']) {
    assert.ok(!semComentarios.includes(proibida), `não pode usar ${proibida}`);
  }
  assert.ok(semComentarios.includes('addLeadNote') && semComentarios.includes('createTask'));
  assert.ok(semComentarios.includes('verificarSaida('), 'o texto da nota passa pela porta de saída');
});

// ── fiação no controller ─────────────────────────────────────────────────────────────────────────────────────────────────

const controller = readFileSync(fileURLToPath(new URL('../controllers/webhook.controller.ts', import.meta.url)), 'utf8');
const pos = (s: string, de = 0): number => {
  const k = controller.indexOf(s, de);
  assert.ok(k >= 0, `não achei: ${s}`);
  return k;
};

test('controller: o aviso do turno pulado e o do erro saem de processAgent; o do fim de turno vem antes de concluir o trace', () => {
  const inicio = pos('export async function processAgent');
  const pulado = pos('avisarSeguradaDoTurnoPulado({ unit: args.unit, leadId: args.leadId, traceId: args.traceId, isChatMessage: args.isChatMessage })', inicio);
  const cadastro = pos('void cadastrarQuandoIaPulada(args)', inicio);
  assert.ok(pulado < cadastro);
  const quebrou = pos("if (turnoQuebrou && args.isChatMessage && !args.deliver) void avisarSeguradaDoTurnoPulado(", inicio);
  assert.ok(controller.slice(quebrou, quebrou + 300).includes("motivo: 'erro_do_turno'"));
  assert.ok(pos('turnoQuebrou = false;', inicio) < pulado, 'só um turno que terminou sem lançar deixa de contar como quebrado');
  const fim = pos('avisarSeguradaSemEntrega({ unit, leadId, motivo, recorder, prazo })', pos('async function processarTurno'));
  const concluido = pos('Execução concluída em', fim);
  assert.ok(fim < concluido, 'o passo do aviso entra no trace ANTES de ele ser concluído');
  const bloco = controller.slice(fim - 1000, fim);
  assert.match(bloco, /isChatMessage && !deliver && !segurada && !entregouAoPaciente/, 'só quando o turno não entregou nada nem segurou a própria resposta');
});

test('controller: a entrega marca `entregouAoPaciente` só quando a resposta CHEGOU (nota interna não conta)', () => {
  const naoChegou = pos("const naoChegou = sendResult.via === 'lead_note' || pulado;");
  assert.ok(controller.slice(naoChegou, naoChegou + 200).includes('entregouAoPaciente = !naoChegou;'));
});

test('controller: o caminho antigo confere o turno ANTES de segurar e divide o registro com a conferência do instante do envio', () => {
  const inicio = pos('segurada =\n      isChatMessage && !!reply');
  const confere = pos('naoSegurarTurnoQueConfirmou({', inicio);
  const segura = pos('if (segurada) {', confere);
  assert.ok(confere < segura, 'a conferência vem antes de a resposta ser presa');
  const registro = pos('const registroAtropelada = { gravou: false };');
  assert.ok(registro < confere, 'o mesmo registro serve às duas conferências (o passo do turno é gravado uma vez só)');
  assert.equal(controller.split('const registroAtropelada').length - 1, 1);
  assert.ok(controller.slice(confere, segura).includes('registro: registroAtropelada'));
  assert.ok(controller.slice(confere, segura).includes('consultaMarcadaSemConsumir(traceId)'), 'olha a marca de consulta SEM consumi-la (o cartão de chegada continua saindo)');
});

// ── item 3: caminho antigo atrás da chave do #675 ─────────────────────────────────────────────────────────────────────────

function conferenciaAntiga(estado: 'ligado' | 'seco' | 'desligado', turnoComEscrita: () => boolean, passos: Passo[], registro?: { gravou: boolean }) {
  return naoSegurarTurnoQueConfirmou({
    unit: { id: 'u1', slug: 'doutor-hernia-teste' },
    leadId: 77,
    recorder: recorder(passos),
    turnoComEscrita,
    registro,
    estado,
  });
}

test('item 3, chave do #675 DESLIGADA: não lê o turno, não grava passo, segura como sempre', async () => {
  const passos: Passo[] = [];
  let leu = 0;
  assert.equal(await conferenciaAntiga('desligado', () => (leu++, true), passos), false);
  assert.equal(leu, 0);
  assert.deepEqual(passos, []);
});

test('item 3, LIGADA: turno que confirmou algo NÃO é segurado e o passo diz «caminho antigo»', async () => {
  const passos: Passo[] = [];
  assert.equal(await conferenciaAntiga('ligado', () => true, passos), true);
  assert.equal(passos.length, 1);
  assert.match(passos[0].title, /^🧷 Resposta NÃO segurada no envio — caminho antigo:/);
  assert.doesNotMatch(passos[0].title, /só no papel/);
  assert.equal(passos[0].payload?.momento, MOMENTO_CAMINHO_ANTIGO);
  assert.equal(passos[0].payload?.motivo, 'turno_com_escrita');
  assert.equal(passos[0].payload?.estado, 'ligado');
});

test('item 3, SECO: só registra «não seguraria (caminho antigo)»; a resposta continua segurada como hoje', async () => {
  const passos: Passo[] = [];
  assert.equal(await conferenciaAntiga('seco', () => true, passos), false);
  assert.equal(passos.length, 1);
  assert.match(passos[0].title, /^🧷 Resposta NÃO segurada no envio \(só no papel\) — não seguraria \(caminho antigo\)/);
  assert.equal(passos[0].payload?.estado, 'seco');
});

test('item 3: turno sem nada confirmado segue segurado (nada muda) e o passo é gravado uma vez só por turno', async () => {
  for (const estado of ['ligado', 'seco'] as const) {
    const passos: Passo[] = [];
    assert.equal(await conferenciaAntiga(estado, () => false, passos), false);
    assert.deepEqual(passos, []);
  }
  const registro = { gravou: false };
  const passos: Passo[] = [];
  await conferenciaAntiga('ligado', () => true, passos, registro);
  await conferenciaAntiga('ligado', () => true, passos, registro);
  assert.equal(passos.length, 1);
});

test('item 3: falha ao ler o turno nunca lança e devolve «segura como sempre»', async () => {
  const passos: Passo[] = [];
  assert.equal(await conferenciaAntiga('ligado', () => { throw new Error('quebrou'); }, passos), false);
});

test('a marca de consulta marcada pode ser lida SEM consumir (o cartão de chegada continua saindo)', () => {
  marcarConsultaNoTurno('trace-peek');
  assert.equal(consultaMarcadaSemConsumir('trace-peek'), true);
  assert.equal(consultaMarcadaSemConsumir('trace-peek'), true);
  assert.equal(consultaMarcadaNoTurno('trace-peek'), true, 'a marca ainda estava lá para o envio consumir');
  assert.equal(consultaMarcadaSemConsumir('trace-peek'), false);
  assert.equal(consultaMarcadaSemConsumir('nunca-marcado'), false);
});

// ── BLOQUEIO 1: o turno que QUEBRA dentro do próprio try do processarTurno ───────────────────────────────────────────────────

test('BLOQUEIO 1: o catch do processarTurno chama o aviso do erro, SEM await, depois de fechar o trace e de logar a falha', () => {
  const turno = pos('async function processarTurno');
  const invoca = pos('graph.invoke(', turno);
  const log = pos("'agente falhou'", invoca);
  const aviso = pos('avisarErroDoTurno({', log);
  assert.ok(invoca < log && log < aviso, 'o aviso mora no catch que vem DEPOIS do grafo');
  assert.equal(controller.slice(aviso - 5, aviso), 'void ', 'sem await: não segura a fila do coalescer');
  const chamada = controller.slice(aviso, controller.indexOf(');', aviso));
  assert.match(chamada, /entregou: entregouAoPaciente/);
  assert.match(chamada, /segurou: segurada/);
  assert.match(chamada, /deliver/, 'widget (deliver) nunca recebe o aviso');
  // entre o catch e o aviso só há o tratamento da falha: nenhum `return` que pule o aviso
  const catchDoTurno = controller.lastIndexOf('} catch (err) {', log);
  assert.ok(catchDoTurno > invoca);
  assert.doesNotMatch(controller.slice(catchDoTurno, aviso), /\breturn\b/);
  // as variáveis que o catch lê nascem FORA do try
  const tentativa = pos('  try {\n    const threadId = buildThreadId', turno);
  assert.ok(pos('let entregouAoPaciente = false;', turno) < tentativa);
  assert.ok(pos('let segurada = false;', turno) < tentativa);
});

test('BLOQUEIO 1: o grafo de mentira quebra, o turno retorna normal e o aviso do erro sai (nota + tarefa)', async () => {
  // o que o catch faz: um turno que quebrou sem entregar nem segurar nada
  const { deps, c } = falsas({ pendentes: [seg('s1')] });
  const passos: Passo[] = [];
  const r = await avisarErroDoTurno({ unit, leadId: 77, traceId: 't1', isChatMessage: true, deliver: undefined, entregou: false, segurou: false, estado: 'ligado', deps, recorder: recorder(passos), lerDecisao: async () => assert.fail('o motivo já é conhecido: não lê o trace') });
  assert.equal(r?.motivo, 'erro_do_turno');
  assert.deepEqual([r?.nota, r?.tarefa], [true, true]);
  assert.equal(c.notas.length, 1);
  assert.equal(c.tarefas.length, 1);
  assert.match(c.notas[0], /houve um erro ao preparar a resposta seguinte/);
  // nos casos em que o aviso NÃO cabe: o turno já entregou, ele mesmo segurou a resposta, é widget ou não é conversa
  for (const nao of [{ entregou: true }, { segurou: true }, { deliver: () => undefined }, { isChatMessage: false }]) {
    const f = falsas({ pendentes: [seg('s1')] });
    const out = await avisarErroDoTurno({ unit, leadId: 77, traceId: 't1', isChatMessage: true, deliver: undefined, entregou: false, segurou: false, estado: 'ligado', deps: f.deps, recorder: recorder([]), ...nao });
    assert.equal(out, null);
    assert.equal(f.c.leituras, 0);
  }
  // chave desligada: nada
  const off = falsas({ pendentes: [seg('s1')] });
  assert.equal(await avisarErroDoTurno({ unit, leadId: 77, traceId: 't1', isChatMessage: true, deliver: undefined, entregou: false, segurou: false, estado: 'desligado', deps: off.deps, recorder: recorder([]) }), null);
  assert.equal(off.c.leituras, 0);
});

// ── BLOQUEIO 2: a marca vale pela CONTA do Kommo, e a reivindicação é atômica ─────────────────────────────────────────────────────

const unidadeA = { id: 'ua', slug: 'conta-a', kommoSubdomain: 'contaunica' } as never;
const unidadeB = { id: 'ub', slug: 'conta-b-resgate', kommoSubdomain: 'contaunica' } as never;
const outraConta = { id: 'uc', slug: 'conta-c', kommoSubdomain: 'outraconta' } as never;

test('BLOQUEIO 2: duas unidades da MESMA conta do Kommo dão UMA nota e UMA tarefa por segurada/cartão', async () => {
  const claims = new Map<string, number>();
  const a = falsas({ pendentes: [seg('s1')], claims, unidadesDaConta: ['ua', 'ub'] });
  const b = falsas({ pendentes: [seg('s1')], claims, unidadesDaConta: ['ua', 'ub'] });
  const ra = await avisarSeguradaSemEntrega({ unit: unidadeA, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: a.deps });
  const rb = await avisarSeguradaSemEntrega({ unit: unidadeB, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: b.deps });
  assert.deepEqual([ra?.nota, ra?.tarefa], [true, true]);
  assert.equal(rb, null, 'a unidade irmã vê a mesma segurada já avisada');
  assert.equal(a.c.notas.length + b.c.notas.length, 1);
  assert.equal(a.c.tarefas.length + b.c.tarefas.length, 1);
  // a leitura e a consulta de marcas olham TODAS as unidades da conta
  assert.deepEqual(a.c.idsLidos[0], ['ua', 'ub']);
  // uma segurada NOVA do mesmo cartão, na unidade irmã: nota nova, mas a tarefa (uma por cartão a cada 2 h) não se repete
  const b2 = falsas({ pendentes: [seg('s2')], claims, unidadesDaConta: ['ua', 'ub'] });
  const r2 = await avisarSeguradaSemEntrega({ unit: unidadeB, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: b2.deps });
  assert.deepEqual([r2?.nota, r2?.tarefa], [true, false]);
  // outro cartão da mesma conta ou o mesmo número de cartão em OUTRA conta: tarefa própria
  const b3 = falsas({ pendentes: [seg('s3')], claims, unidadesDaConta: ['ua', 'ub'] });
  assert.equal((await avisarSeguradaSemEntrega({ unit: unidadeB, leadId: 78, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: b3.deps }))?.tarefa, true);
  const b4 = falsas({ pendentes: [seg('s4')], claims, unidadesDaConta: ['uc'] });
  assert.equal((await avisarSeguradaSemEntrega({ unit: outraConta, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: b4.deps }))?.tarefa, true);
});

test('BLOQUEIO 2: a chave da tarefa é a CONTA do Kommo (unidades irmãs batem; contas diferentes não)', () => {
  assert.equal(chaveDaTarefa(unidadeA, 77), chaveDaTarefa(unidadeB, 77));
  assert.notEqual(chaveDaTarefa(unidadeA, 77), chaveDaTarefa(outraConta, 77));
  assert.notEqual(chaveDaTarefa(unidadeA, 77), chaveDaTarefa(unidadeA, 78));
  assert.equal(chaveDaTarefa({ id: 'x', kommoSubdomain: null } as never, 5), 'x:5', 'sem conta do Kommo, vale a unidade');
});

test('BLOQUEIO 2: a marca de recuperação/«sem resposta»/entrega falha de uma unidade IRMÃ também cobre a tarefa', async () => {
  const { deps, c } = falsas({ pendentes: [seg('s1', REPLY_OK, 30)], unidadesDaConta: ['ua', 'ub'], marcadas: { [REGRA_SEM_RESPOSTA_TAREFA]: AGORA - 10 * 60_000 } });
  const r = await avisarSeguradaSemEntrega({ unit: unidadeA, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps });
  assert.deepEqual([r?.nota, r?.tarefa], [true, false]);
  assert.ok(c.marcadaEmIds.every((ids) => ids.join() === 'ua,ub'), 'a marca é procurada em todas as unidades da conta');
});

test('BLOQUEIO 2: a CORRIDA — dois turnos simultâneos do mesmo cartão geram UMA nota e UMA tarefa', async () => {
  const claims = new Map<string, number>();
  const f1 = falsas({ pendentes: [seg('s1')], claims });
  const f2 = falsas({ pendentes: [seg('s1')], claims });
  const [r1, r2] = await Promise.all([
    avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: f1.deps }),
    avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: f2.deps }),
  ]);
  assert.equal(f1.c.notas.length + f2.c.notas.length, 1);
  assert.equal(f1.c.tarefas.length + f2.c.tarefas.length, 1);
  assert.equal([r1, r2].filter((r) => r !== null).length, 1);
  // e cinco de uma vez
  const compartilhada = new Map<string, number>();
  const cinco = Array.from({ length: 5 }, () => falsas({ pendentes: [seg('s9')], claims: compartilhada }));
  await Promise.all(cinco.map((f) => avisarSeguradaSemEntrega({ unit, leadId: 80, motivo: 'ia_pausada', recorder: recorder([]), estado: 'ligado', deps: f.deps })));
  assert.equal(cinco.reduce((n, f) => n + f.c.notas.length, 0), 1);
});

test('BLOQUEIO 2: banco sem resposta («incerto») = nenhum aviso desta vez, nunca nota em dobro; tarefa que o Kommo recusa devolve a reivindicação', async () => {
  const incerto = falsas({ pendentes: [seg('s1')], bancoIncerto: true });
  assert.equal(await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: incerto.deps }), null);
  assert.deepEqual([incerto.c.notas, incerto.c.tarefas], [[], []]);
  const recusa = falsas({ pendentes: [seg('s1')], tarefaFalha: true });
  const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder([]), estado: 'ligado', deps: recusa.deps });
  assert.deepEqual([r?.nota, r?.tarefa], [true, false]);
  assert.deepEqual(recusa.c.liberadas, [`${ESCOPO_TAREFA_SEGURADA}:${chaveDaTarefa(unit, 77)}`], 'a próxima tarefa pode tentar de novo');
});

// ── BLOQUEIO 3: as duas mutações do sênior ────────────────────────────────────────────────────────────────────────────────

test('BLOQUEIO 3a: no SIMULADOR da clínica o aviso não toca em nada (mutação: apagar o `emSimulacao()`)', async () => {
  for (const estado of ['ligado', 'seco'] as const) {
    _limparSegurada();
    const { deps, c } = falsas({ pendentes: [seg('s1')] });
    const passos: Passo[] = [];
    let leuTrace = 0;
    const dentro = await rodarNaSimulacao('teste-simulacao', { leadId: 77, nome: 'Cartão de Mentira' }, async () => [
      await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), estado, deps }),
      await avisarSeguradaDoTurnoPulado({ unit, leadId: 77, traceId: 't1', estado, deps, recorder: recorder(passos), lerDecisao: async () => (leuTrace++, '__paused__') }),
      await avisarErroDoTurno({ unit, leadId: 77, traceId: 't1', isChatMessage: true, deliver: undefined, entregou: false, segurou: false, estado, deps, recorder: recorder(passos) }),
    ]);
    assert.deepEqual(dentro, [null, null, null], estado);
    assert.equal(c.leituras, 0, `${estado}: nem lê as seguradas`);
    assert.equal(c.contas, 0);
    assert.equal(leuTrace, 0, `${estado}: nem lê o trace`);
    assert.deepEqual([c.notas, c.tarefas, c.claims, c.liberadas, passos], [[], [], [], [], []], estado);
    // a prova de que o teste enxerga a diferença: FORA da simulação, a mesma chamada age
    const fora = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'sofia_calou', recorder: recorder(passos), estado, deps });
    assert.notEqual(fora, null, `${estado}: fora da simulação o aviso acontece`);
    assert.ok(c.leituras > 0);
  }
});

test('BLOQUEIO 3b: o aviso do turno pulado e o do erro NUNCA são esperados em processAgent (mutação: `void` → `await`)', () => {
  const inicio = pos('export async function processAgent');
  const fim = pos('async function processarTurno', inicio);
  const processAgent = controller.slice(inicio, fim);
  // não existe `await` nenhum diante dos avisos, em lugar nenhum do controller
  assert.doesNotMatch(controller, /await\s+avisarSeguradaDoTurnoPulado/);
  assert.doesNotMatch(controller, /await\s+avisarErroDoTurno/);
  // todo uso, em todo o controller, vem com `void` colado
  for (const nome of ['avisarSeguradaDoTurnoPulado', 'avisarErroDoTurno']) {
    const usos = [...controller.matchAll(new RegExp(`${nome}\\(`, 'g'))].map((m) => m.index!);
    assert.ok(usos.length > 0, nome);
    for (const u of usos) assert.equal(controller.slice(u - 5, u), 'void ', `${nome} sem void em ${controller.slice(u - 40, u + 20)}`);
  }
  // os dois usos de processAgent: o do turno pulado e o do erro que escapa do processarTurno
  assert.equal(processAgent.split('void avisarSeguradaDoTurnoPulado(').length - 1, 2);
  // e o único aviso que se espera é o do fim do turno, sob prazo
  assert.equal(controller.split('await comPrazo(').length - 1, 1);
});

// ── SUGESTÕES: o motivo certo de cada fim de turno ───────────────────────────────────────────────────────────────────────────

test('SUGESTÃO: o motivo do fim do turno distingue emoji sozinho, passagem calada, a Sofia que pausou e a resposta barrada', () => {
  const base = { travaDoEnvio: null, passagemCalada: false, temResposta: true, vazou: false, semPalavra: false, pausouSozinha: false };
  assert.equal(motivoDoFimDoTurno({ ...base, vazou: true }), 'resposta_bloqueada');
  assert.equal(motivoDoFimDoTurno({ ...base, semPalavra: true }), 'resposta_sem_texto', 'só emoji NÃO é «barrada pela verificação de segurança»');
  assert.equal(motivoDoFimDoTurno({ ...base }), 'falha_de_envio');
  assert.equal(motivoDoFimDoTurno({ ...base, travaDoEnvio: 'a equipe pausou' }), 'trava_no_envio');
  assert.equal(motivoDoFimDoTurno({ ...base, travaDoEnvio: MOTIVO_HANDOFF_CALADO, passagemCalada: true }), 'passagem_calada', 'handoff calado NÃO é «a equipe pausou»');
  assert.equal(motivoDoFimDoTurno({ ...base, temResposta: false }), 'sofia_calou');
  assert.equal(motivoDoFimDoTurno({ ...base, temResposta: false, pausouSozinha: true }), 'sofia_passou_para_equipe', 'a própria Sofia pausou: decisão dela, só nota');
  assert.equal(MOTIVOS_SEM_DECISAO_HUMANA.has('sofia_passou_para_equipe'), false);
  assert.equal(MOTIVOS_SEM_DECISAO_HUMANA.has('passagem_calada'), false);
  assert.equal(MOTIVOS_SEM_DECISAO_HUMANA.has('resposta_sem_texto'), true);
  // o texto da nota de cada um não repete o de outro
  const porque = new Set(['resposta_bloqueada', 'resposta_sem_texto', 'trava_no_envio', 'passagem_calada', 'sofia_calou', 'sofia_passou_para_equipe'].map((m) => montarNota(m as MotivoDoSilencio, [REPLY_OK]).texto));
  assert.equal(porque.size, 6);
});

test('controller: o fim do turno escolhe o motivo por `motivoDoFimDoTurno` (handoff calado, emoji sozinho e pausa da própria Sofia)', () => {
  const fim = pos('motivoDoFimDoTurno({', pos('async function processarTurno'));
  const bloco = controller.slice(fim, fim + 700);
  assert.match(bloco, /passagemCalada: travaDoEnvio === MOTIVO_HANDOFF_CALADO/);
  assert.match(bloco, /semPalavra: respostaSemPalavra/);
  assert.match(bloco, /vazou: !!vazamento/);
  assert.match(bloco, /pausouSozinha: pausouSozinhaDesde\(unit, leadId, inicioDoTurno\)/);
});
