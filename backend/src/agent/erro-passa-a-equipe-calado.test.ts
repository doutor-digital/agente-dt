import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { TITULO_DA_PASSAGEM_POR_FALHA, decidirPorFalhaDoModelo, textoQuandoAIANaoRespondeu } from './passa-a-equipe-por-falha.js';
import { textoDoTeto } from './llm-policy.js';
import { DEPS_ANTES_DE_ENVIAR_PADRAO, MOTIVO_HANDOFF_CALADO, NOTA_DA_FALHA_CALADA, travaAntesDeEnviar, type DepsAntesDeEnviar } from '../lib/pausa-equipe.js';
import { _limparPausasProprias, handoffDaSofiaDesde, pausaPorFalhaDaIaDesde, pausouSozinhaDesde, registrarFalhaDaIa, registrarPausaPropria } from '../lib/pausa-propria.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';

/**
 * `erro-passa-a-equipe` × `handoff-calado` (Salto, decisão de 09/12/2026: «passar calado»). Antes, a unidade com as duas chaves
 * já tinha a frase de passagem segura pela trava de antes de enviar, mas a nota dizia só «a Sofia passou o atendimento» — não que a IA
 * caiu e que o paciente ficou sem resposta. Unidade e lead inventados.
 */

const unit = { id: 'u-teste', slug: 'clinica-modelo', kommoSubdomain: 'clinicamodelo' } as unknown as Unit;
const LEAD = 4242;
const FRASE = textoDoTeto({ tipo: 'desconhecido' });
const SEMPRE = 'Opa, tive uma instabilidade rapidinha';

beforeEach(() => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'pausa-equipe', estado: 'desligado' }]);
  _limparPausasProprias();
});

/** O `pausar_ia` de verdade grava a marca de handoff comum (tools.ts) antes de pausar: aqui a mesma gravação. */
const pausarComoAFerramenta = (origem: 'handoff' | 'alerta' = 'handoff') => {
  const chamadas = { n: 0 };
  return { chamadas, pausar: async () => (chamadas.n++, registrarPausaPropria(unit, LEAD, Date.now(), origem), `OK — IA pausada no lead ${LEAD}`) };
};

function depsDaTrava(calado: boolean) {
  const notas: string[] = [];
  const deps: DepsAntesDeEnviar = {
    agora: () => new Date(),
    mensagens: async () => [],
    ultimaFalaDaIa: async () => null,
    pausaMexidaDesde: async () => false,
    pausaMarcadaAgora: async () => false,
    marcarPausa: async () => 'marcou',
    simular: () => undefined,
    unidadeEmPausa: async () => false,
    pausaComData: async () => false,
    caixinhaMarcada: async () => false,
    pausouSozinha: pausouSozinhaDesde,
    anotar: async (_u, _l, t) => {
      notas.push(t);
    },
    handoffCalado: () => calado,
    handoffDaSofia: handoffDaSofiaDesde,
    pausaPorFalhaDaIa: pausaPorFalhaDaIaDesde,
  };
  return { deps, notas };
}

/** O turno inteiro da queda: a decisão (graph.ts) e a trava de antes de enviar (webhook), com a mesma marca em memória. */
async function turnoDaQueda(o: { erro: 'ligado' | 'seco' | 'desligado'; calado: boolean; pausar?: () => Promise<string>; marcouConsulta?: boolean; mexeuNaAgenda?: boolean }) {
  const inicio = Date.now() - 1;
  const pausa = pausarComoAFerramenta();
  const marcas = { falha: 0 };
  const decisao = await decidirPorFalhaDoModelo({
    estado: o.erro,
    origem: 'modelo-fora',
    causa: 'o modelo não respondeu',
    textoDeSempre: SEMPRE,
    textoDaPassagem: FRASE,
    pausar: o.pausar ?? pausa.pausar,
    handoffCalado: o.calado,
    registrarFalha: () => (marcas.falha++, registrarFalhaDaIa(unit, LEAD)),
  });
  const { deps, notas } = depsDaTrava(o.calado);
  const motivo = await travaAntesDeEnviar(
    { unit, leadId: LEAD, inicioDoTurno: inicio, resposta: decisao.texto, marcouConsulta: o.marcouConsulta, mexeuNaAgenda: o.mexeuNaAgenda },
    deps,
  );
  return { decisao, motivo, notas, pausas: pausa.chamadas.n, marcas };
}

test('as DUAS ligadas: pausa feita, a frase NÃO vai ao paciente e a equipe recebe a nota dizendo que a IA caiu', async () => {
  const r = await turnoDaQueda({ erro: 'ligado', calado: true });
  assert.equal(r.pausas, 1, 'a IA foi pausada pelo pausar_ia');
  assert.equal(r.decisao.passouAEquipe, true);
  assert.equal(r.decisao.texto, FRASE, 'a decisão segue entregando a frase ao envio...');
  assert.equal(r.motivo, MOTIVO_HANDOFF_CALADO, '...e a trava a segura (o webhook reconhece este motivo)');
  assert.deepEqual(r.notas, [NOTA_DA_FALHA_CALADA]);
  assert.match(r.notas[0], /IA não conseguiu responder/);
  assert.match(r.notas[0], /SEM resposta/);
  assert.doesNotMatch(r.notas[0], /O que ela ia dizer/, 'não deixa a frase de passagem no cartão como se fosse resposta pronta');
  assert.equal(r.decisao.passo!.title.startsWith(TITULO_DA_PASSAGEM_POR_FALHA), true, 'o vigia da rede continua contando pelo começo do título');
  assert.match(r.decisao.passo!.title, /handoff calado/);
});

test('as DUAS ligadas, turno que marcou/mexeu na agenda antes da queda: a exceção de sempre do handoff calado vale — a frase sai e não há nota', async () => {
  for (const extra of [{ marcouConsulta: true }, { mexeuNaAgenda: true }]) {
    _limparPausasProprias();
    const r = await turnoDaQueda({ erro: 'ligado', calado: true, ...extra });
    assert.equal(r.motivo, null, JSON.stringify(extra));
    assert.deepEqual(r.notas, [], JSON.stringify(extra));
  }
});

test('as DUAS ligadas e a nota NÃO pôde ser gravada: a frase de passagem sai (a nota é o único aviso à equipe)', async () => {
  const pausa = pausarComoAFerramenta();
  const inicio = Date.now() - 1;
  const d = await decidirPorFalhaDoModelo({
    estado: 'ligado', origem: 'modelo-fora', causa: 'x', textoDeSempre: SEMPRE, textoDaPassagem: FRASE, pausar: pausa.pausar, handoffCalado: true,
    registrarFalha: () => registrarFalhaDaIa(unit, LEAD),
  });
  const { deps } = depsDaTrava(true);
  const passos: string[] = [];
  const motivo = await travaAntesDeEnviar(
    { unit, leadId: LEAD, inicioDoTurno: inicio, resposta: d.texto, recorder: { step: async (a) => void passos.push(a.title) } },
    { ...deps, anotar: async () => { throw new Error('kommo fora'); } },
  );
  assert.equal(motivo, null);
  assert.ok(passos.some((t) => /nota à equipe não foi gravada/.test(t)));
  // handoff calado COMUM (decisão da Sofia): continua calado mesmo se a nota falhar, como sempre
  _limparPausasProprias();
  registrarPausaPropria(unit, LEAD, Date.now(), 'handoff');
  const comum = await travaAntesDeEnviar(
    { unit, leadId: LEAD, inicioDoTurno: Date.now() - 1000, resposta: 'Vou chamar a equipe.' },
    { ...deps, anotar: async () => { throw new Error('kommo fora'); } },
  );
  assert.equal(comum, MOTIVO_HANDOFF_CALADO);
});

test('a trava de verdade (DEPS_ANTES_DE_ENVIAR_PADRAO) lê a marca da falha: sem essa ligação a nota volta a ser a genérica', () => {
  assert.equal(DEPS_ANTES_DE_ENVIAR_PADRAO.pausaPorFalhaDaIa, pausaPorFalhaDaIaDesde);
  assert.equal(DEPS_ANTES_DE_ENVIAR_PADRAO.handoffDaSofia, handoffDaSofiaDesde);
});

test('só `erro-passa-a-equipe` ligada (handoff-calado desligado): igual a antes — a frase sai, nenhuma nota, título puro', async () => {
  const r = await turnoDaQueda({ erro: 'ligado', calado: false });
  assert.equal(r.pausas, 1);
  assert.equal(r.decisao.texto, FRASE);
  assert.equal(r.decisao.passo!.title, TITULO_DA_PASSAGEM_POR_FALHA);
  assert.equal(r.marcas.falha, 0, 'sem handoff calado não grava a marca da falha');
  assert.equal(r.motivo, null, 'a trava deixa a frase sair');
  assert.deepEqual(r.notas, []);
});

test('«só no papel»: o paciente recebe o texto de sempre, nada é pausado, nada é marcado, a trava não segura', async () => {
  const r = await turnoDaQueda({ erro: 'seco', calado: true });
  assert.equal(r.pausas, 0);
  assert.equal(r.decisao.texto, SEMPRE);
  assert.equal(r.decisao.passouAEquipe, false);
  assert.match(r.decisao.passo!.title, /só no papel/);
  assert.equal(r.marcas.falha, 0);
  assert.equal(r.motivo, null);
  assert.deepEqual(r.notas, []);
});

test('desligada (com handoff-calado ligado): como sempre — texto de instabilidade, nada pausado, nenhuma nota', async () => {
  const r = await turnoDaQueda({ erro: 'desligado', calado: true });
  assert.equal(r.pausas, 0);
  assert.equal(r.decisao.texto, SEMPRE);
  assert.equal(r.motivo, null);
  assert.deepEqual(r.notas, []);
});

test('a pausa não pegou (ligadas as duas): sai o texto de sempre, sem marca e sem nota de passagem — nunca calar sem ter passado', async () => {
  const r = await turnoDaQueda({ erro: 'ligado', calado: true, pausar: async () => 'ERRO: Unit não tem kommoPausedFieldId' });
  assert.equal(r.decisao.passouAEquipe, false);
  assert.equal(r.decisao.texto, SEMPRE);
  assert.equal(r.marcas.falha, 0);
  assert.equal(r.motivo, null);
  assert.deepEqual(r.notas, []);
});

test('sinal de alerta: o passe vale, a passagem por falha nem é consultada, e o handoff calado NUNCA cala a frase do alerta', async () => {
  const inicio = Date.now() - 1;
  let decidiu = 0;
  const FRASE_DO_ALERTA = 'Sinto muito que você esteja passando por isso. A situação segue com a nossa equipe.';
  const texto = await textoQuandoAIANaoRespondeu({
    textoDeSempre: SEMPRE,
    modeloJaPausou: false,
    passe: async () => {
      registrarPausaPropria(unit, LEAD, Date.now(), 'alerta'); // o pausar_ia do passe grava a origem de alerta
      return { texto: FRASE_DO_ALERTA, avisou: true };
    },
    decidir: async () => (decidiu++, { texto: FRASE, passouAEquipe: true, passo: null }),
  });
  assert.equal(texto, FRASE_DO_ALERTA);
  assert.equal(decidiu, 0);
  const { deps, notas } = depsDaTrava(true);
  assert.equal(await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: inicio, resposta: texto }, deps), null, 'a frase do alerta sai mesmo com o handoff calado');
  assert.deepEqual(notas, []);
});

test('a marca da falha é do turno: de um turno anterior, ou sem a pausa de handoff, ela não vale (a nota de sempre do handoff calado)', async () => {
  const antes = Date.now() - 60_000;
  registrarPausaPropria(unit, LEAD, antes, 'handoff');
  registrarFalhaDaIa(unit, LEAD, antes);
  assert.equal(pausaPorFalhaDaIaDesde(unit, LEAD, Date.now() - 1), false, 'turno de antes');
  // a falha de um turno anterior e, DEPOIS, um handoff comum por decisão da própria Sofia: a nota não pode dizer que a IA caiu
  registrarPausaPropria(unit, LEAD, Date.now(), 'handoff');
  assert.equal(handoffDaSofiaDesde(unit, LEAD, Date.now() - 1000), true);
  assert.equal(pausaPorFalhaDaIaDesde(unit, LEAD, Date.now() - 1000), false, 'marca de falha velha + handoff novo');
  _limparPausasProprias();
  registrarFalhaDaIa(unit, LEAD); // falha marcada mas a pausa de handoff não existe (ex.: virou alerta/outra)
  assert.equal(pausaPorFalhaDaIaDesde(unit, LEAD, Date.now() - 1000), false);
  // handoff comum de uma decisão da própria Sofia (sem a marca da falha): nota de sempre, com «o que ela ia dizer»
  _limparPausasProprias();
  registrarPausaPropria(unit, LEAD, Date.now(), 'handoff');
  const { deps, notas } = depsDaTrava(true);
  const motivo = await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: Date.now() - 1000, resposta: 'Vou chamar a equipe para te ajudar com isso.' }, deps);
  assert.equal(motivo, MOTIVO_HANDOFF_CALADO);
  assert.match(notas[0], /A Sofia tinha uma resposta pronta e NÃO enviou/);
  assert.match(notas[0], /O que ela ia dizer/);
});

test('handoff comum calado com consulta marcada no turno: NÃO cala (a confirmação sai) — a exceção vale também para a queda da IA (ver o teste de cima)', async () => {
  registrarPausaPropria(unit, LEAD, Date.now(), 'handoff');
  const { deps, notas } = depsDaTrava(true);
  const motivo = await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: Date.now() - 1000, resposta: 'Consulta marcada!', marcouConsulta: true }, deps);
  assert.equal(motivo, null);
  assert.deepEqual(notas, []);
});

test('a marca falhando não derruba a passagem: a decisão segue e a trava deixa a nota de sempre do handoff calado', async () => {
  const pausa = pausarComoAFerramenta();
  const inicio = Date.now() - 1;
  const d = await decidirPorFalhaDoModelo({
    estado: 'ligado', origem: 'modelo-fora', causa: 'x', textoDeSempre: SEMPRE, textoDaPassagem: FRASE, pausar: pausa.pausar, handoffCalado: true,
    registrarFalha: () => { throw new Error('memória cheia'); },
  });
  assert.equal(d.passouAEquipe, true);
  const { deps, notas } = depsDaTrava(true);
  assert.equal(await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: inicio, resposta: d.texto }, deps), MOTIVO_HANDOFF_CALADO);
  assert.match(notas[0], /A Sofia tinha uma resposta pronta e NÃO enviou/);
});

test('outro motivo na trava (pausa com data no meio do turno) + marca da falha: a nota é a desse motivo, não a da queda, e nota que falha não solta a frase', async () => {
  const inicio = Date.now() - 1;
  const pausa = pausarComoAFerramenta();
  await decidirPorFalhaDoModelo({
    estado: 'ligado', origem: 'modelo-fora', causa: 'x', textoDeSempre: SEMPRE, textoDaPassagem: FRASE, pausar: pausa.pausar, handoffCalado: true,
    registrarFalha: () => registrarFalhaDaIa(unit, LEAD),
  });
  assert.equal(pausaPorFalhaDaIaDesde(unit, LEAD, inicio), true);
  const { deps, notas } = depsDaTrava(true);
  const comPausaComData = { ...deps, pausaComData: async () => true };
  const motivo = await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: inicio, resposta: FRASE }, comPausaComData);
  assert.match(motivo ?? '', /pausa com data/);
  assert.equal(notas.length, 1);
  assert.doesNotMatch(notas[0], /IA não conseguiu responder/, 'a nota da queda só aparece quando o motivo é o handoff calado');
  // e a nota falhando NÃO solta a frase quando o motivo é outro (a regra «frase sai sem nota» é só da passagem calada por falha)
  const semNota = await travaAntesDeEnviar(
    { unit, leadId: LEAD, inicioDoTurno: inicio, resposta: FRASE },
    { ...comPausaComData, anotar: async () => { throw new Error('kommo fora'); } },
  );
  assert.match(semNota ?? '', /pausa com data/);
});
