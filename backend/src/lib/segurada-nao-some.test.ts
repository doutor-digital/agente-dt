import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  MAX_CHARS_POR_RESPOSTA,
  MAX_RESPOSTAS_NA_NOTA,
  MOTIVOS_SEM_DECISAO_HUMANA,
  REGRA_TAREFA_SEGURADA,
  TITULO_NADA_SEGURADA,
  TITULO_NOTA_SEGURADA,
  TITULO_SECO_SEGURADA,
  TITULO_TAREFA_SEGURADA,
  _limparSegurada,
  avisarSeguradaDoTurnoPulado,
  avisarSeguradaSemEntrega,
  comPrazo,
  montarNota,
  montarTarefa,
  motivoDoTurnoPulado,
  regraDaNota,
  seguradaNaoSomeEstado,
  trechoDaNota,
  type DepsDaSegurada,
  type MotivoDoSilencio,
  type SeguradaPendente,
} from './segurada-nao-some.js';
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
  notas: string[];
  tarefas: string[];
  marcas: string[];
  jaAvisadas: string[];
}

/** Dependências falsas: contam tudo o que tocam. `marcadas` = regras que o banco já tem (regra → quando). */
function falsas(
  o: {
    pendentes?: SeguradaPendente[];
    marcadas?: Record<string, number>;
    notaFalha?: boolean;
    notaLanca?: boolean;
    tarefaFalha?: boolean;
  } = {},
): { deps: DepsDaSegurada; c: Chamadas } {
  const c: Chamadas = { leituras: 0, notas: [], tarefas: [], marcas: [], jaAvisadas: [] };
  const marcadas = { ...(o.marcadas ?? {}) };
  const deps: DepsDaSegurada = {
    agora: () => AGORA,
    async seguradasPendentes() {
      c.leituras++;
      return o.pendentes ?? [];
    },
    async jaAvisada(_u, _l, regra, janela) {
      c.jaAvisadas.push(regra);
      const em = marcadas[regra];
      return em !== undefined && AGORA - em < janela;
    },
    async marcar(_u, _l, regra) {
      c.marcas.push(regra);
      marcadas[regra] = AGORA;
    },
    async marcadaEm(_u, _l, regra) {
      return marcadas[regra] !== undefined ? new Date(marcadas[regra]!) : null;
    },
    async criarNota(_u, _l, texto) {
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
  return { deps, c };
}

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
  assert.deepEqual([...MOTIVOS_SEM_DECISAO_HUMANA].sort(), ['erro_do_turno', 'falha_de_envio', 'resposta_bloqueada', 'sofia_calou']);
  for (const humano of ['ia_pausada', 'equipe_falou', 'etapa_nao_liberada', 'fora_do_horario', 'turno_pulado', 'trava_no_envio'] as MotivoDoSilencio[]) {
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
  const t = montarTarefa('doutor-hernia-teste', 'Fulana de Teste', 'sofia_calou');
  assert.match(t, /^VER CONVERSA · doutor-hernia-teste · Fulana de Teste/);
  assert.match(t, /a Sofia não escreveu resposta/);
  assert.ok(!t.includes(REPLY_OK));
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
  assert.deepEqual([c.notas, c.tarefas, c.marcas, c.jaAvisadas], [[], [], [], []]);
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
    assert.deepEqual([c.notas, c.tarefas, c.marcas], [[], [], []], 'seco não escreve nada no Kommo nem marca aviso');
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
  assert.deepEqual(c.marcas, [regraDaNota('s1')]);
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
  assert.ok(c.marcas.includes(REGRA_TAREFA_SEGURADA));
  assert.deepEqual(passos.map((p) => p.title), [TITULO_NOTA_SEGURADA, TITULO_TAREFA_SEGURADA]);
  // outra segurada logo depois: nota nova, tarefa NÃO (já há uma nas últimas 2 h)
  const outra = falsas({ pendentes: [seg('s2')], marcadas: { [REGRA_TAREFA_SEGURADA]: AGORA - 30 * 60_000 } });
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
  assert.deepEqual([c.notas, c.tarefas, c.marcas, passos], [[], [], [], []]);
});

test('o Kommo recusou a nota: o passo diz que o aviso NÃO saiu, nada é marcado (a próxima tenta de novo) e nada lança', async () => {
  for (const o of [{ notaFalha: true }, { notaLanca: true }]) {
    const { deps, c } = falsas({ pendentes: [seg('s1')], ...o });
    const passos: Passo[] = [];
    const r = await avisarSeguradaSemEntrega({ unit, leadId: 77, motivo: 'ia_pausada', recorder: recorder(passos), estado: 'ligado', deps });
    assert.equal(r?.nota, false);
    assert.deepEqual(c.marcas, []);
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
  const lenta = new Promise<string>((resolve) => setTimeout(() => resolve('tarde'), 200));
  assert.equal(await comPrazo(lenta, 20), null);
  assert.equal(await comPrazo(Promise.resolve('ok'), 20), 'ok');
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
  const fim = pos('avisarSeguradaSemEntrega({ unit, leadId, motivo, recorder })', pos('async function processarTurno'));
  const concluido = pos('Execução concluída em', fim);
  assert.ok(fim < concluido, 'o passo do aviso entra no trace ANTES de ele ser concluído');
  const bloco = controller.slice(fim - 400, fim);
  assert.match(bloco, /isChatMessage && !deliver && !segurada && !entregouAoPaciente/, 'só quando o turno não entregou nada nem segurou a própria resposta');
});

test('controller: a entrega marca `entregouAoPaciente` só quando a resposta CHEGOU (nota interna não conta)', () => {
  const naoChegou = pos("const naoChegou = sendResult.via === 'lead_note' || pulado;");
  assert.ok(controller.slice(naoChegou, naoChegou + 200).includes('entregouAoPaciente = !naoChegou;'));
});

test('controller: o caminho antigo confere o turno ANTES de segurar e divide o registro com a conferência do instante do envio', () => {
  const inicio = pos('let segurada =');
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
