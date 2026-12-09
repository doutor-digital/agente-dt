import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { decidirPorFalhaDoModelo } from './passa-a-equipe-por-falha.js';
import { textoDoTeto } from './llm-policy.js';
import { DEPS_ANTES_DE_ENVIAR_PADRAO, MOTIVO_HANDOFF_CALADO, NOTA_DA_FALHA_CALADA, travaAntesDeEnviar, type DepsAntesDeEnviar } from '../lib/pausa-equipe.js';
import { _limparPausasProprias, handoffDaSofiaDesde, pausaPorFalhaDaIaDesde, pausouSozinhaDesde, registrarFalhaDaIa, registrarPausaPropria } from '../lib/pausa-propria.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';

/**
 * O alerta ao grupo da recepção NO CAMINHO REAL da passagem calada por falha da IA: decisão (graph.ts) + trava de antes de enviar (webhook).
 * Nenhum envio de verdade: o aviso é um dublê. Unidade e lead inventados.
 */

const unit = { id: 'u-teste', slug: 'clinica-modelo', kommoSubdomain: 'clinicamodelo' } as unknown as Unit;
const LEAD = 4242;
const FRASE = textoDoTeto({ tipo: 'desconhecido' });
const SEMPRE = 'Opa, tive uma instabilidade rapidinha';

beforeEach(() => {
  _semearParaTeste([{ slug: unit.slug, automacao: 'pausa-equipe', estado: 'desligado' }]);
  _limparPausasProprias();
});

const pausarComoAFerramenta = (origem: 'handoff' | 'alerta' = 'handoff') => ({
  pausar: async () => (registrarPausaPropria(unit, LEAD, Date.now(), origem), `OK — IA pausada no lead ${LEAD}`),
});

type Ordem = string[];

function depsDaTrava(o: { calado: boolean; notaFalha?: boolean; aviso?: DepsAntesDeEnviar['avisarGrupoDaFalha']; ordem?: Ordem }) {
  const notas: string[] = [];
  const avisos: Array<{ unit: Unit; leadId: number }> = [];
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
      o.ordem?.push('nota');
      if (o.notaFalha) throw new Error('kommo fora');
      notas.push(t);
    },
    handoffCalado: () => o.calado,
    handoffDaSofia: handoffDaSofiaDesde,
    pausaPorFalhaDaIa: pausaPorFalhaDaIaDesde,
    avisarGrupoDaFalha:
      o.aviso ??
      (async (a) => {
        o.ordem?.push('aviso');
        avisos.push(a);
      }),
  };
  return { deps, notas, avisos };
}

async function turnoDaQueda(o: {
  erro: 'ligado' | 'seco' | 'desligado';
  calado: boolean;
  marcouConsulta?: boolean;
  mexeuNaAgenda?: boolean;
  notaFalha?: boolean;
  aviso?: DepsAntesDeEnviar['avisarGrupoDaFalha'];
  ordem?: Ordem;
}) {
  const inicio = Date.now() - 1;
  const decisao = await decidirPorFalhaDoModelo({
    estado: o.erro,
    origem: 'modelo-fora',
    causa: 'o modelo não respondeu',
    textoDeSempre: SEMPRE,
    textoDaPassagem: FRASE,
    pausar: pausarComoAFerramenta().pausar,
    handoffCalado: o.calado,
    registrarFalha: () => registrarFalhaDaIa(unit, LEAD),
  });
  const t = depsDaTrava({ calado: o.calado, notaFalha: o.notaFalha, aviso: o.aviso, ordem: o.ordem });
  const motivo = await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: inicio, resposta: decisao.texto, marcouConsulta: o.marcouConsulta, mexeuNaAgenda: o.mexeuNaAgenda }, t.deps);
  return { decisao, motivo, notas: t.notas, avisos: t.avisos };
}

test('IA falhou + passagem calada: a nota vai ao cartão e o grupo da recepção é chamado UMA vez, DEPOIS da nota, para o cartão certo', async () => {
  const ordem: Ordem = [];
  const r = await turnoDaQueda({ erro: 'ligado', calado: true, ordem });
  assert.equal(r.motivo, MOTIVO_HANDOFF_CALADO, 'a frase segue calada');
  assert.deepEqual(r.notas, [NOTA_DA_FALHA_CALADA], 'a nota de sempre continua sendo gravada');
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].leadId, LEAD);
  assert.equal(r.avisos[0].unit.slug, unit.slug);
  assert.deepEqual(ordem, ['nota', 'aviso'], 'o alerta vem depois da nota');
});

test('o alerta que LANÇA (síncrono ou assíncrono) NÃO quebra o turno nem desfaz a nota: o resultado é o mesmo de sem alerta', async () => {
  const semAlerta = await turnoDaQueda({ erro: 'ligado', calado: true, aviso: undefined });
  for (const aviso of [
    (() => {
      throw new Error('explodiu na hora');
    }) as DepsAntesDeEnviar['avisarGrupoDaFalha'],
    (async () => {
      throw new Error('explodiu depois');
    }) as DepsAntesDeEnviar['avisarGrupoDaFalha'],
  ]) {
    _limparPausasProprias();
    const r = await turnoDaQueda({ erro: 'ligado', calado: true, aviso });
    assert.equal(r.motivo, semAlerta.motivo);
    assert.deepEqual(r.notas, [NOTA_DA_FALHA_CALADA]);
  }
  await new Promise((r) => setImmediate(r)); // dá tempo de uma rejeição não tratada derrubar o teste, se houvesse
});

test('o alerta NÃO é esperado: um envio lento não atrasa o turno', async () => {
  let liberar!: () => void;
  const preso = new Promise<void>((r) => (liberar = r));
  const r = await turnoDaQueda({ erro: 'ligado', calado: true, aviso: () => preso });
  assert.equal(r.motivo, MOTIVO_HANDOFF_CALADO, 'a trava devolveu sem esperar o alerta');
  liberar();
});

test('a nota NÃO pôde ser gravada: a frase sai (como antes) e o alerta ao grupo é chamado mesmo assim — é o único toque que sobra', async () => {
  const r = await turnoDaQueda({ erro: 'ligado', calado: true, notaFalha: true });
  assert.equal(r.motivo, null, 'a frase de passagem sai');
  assert.equal(r.avisos.length, 1);
});

test('passagem só NO PAPEL: nada é pausado nem segurado — e o alerta não é chamado', async () => {
  const r = await turnoDaQueda({ erro: 'seco', calado: true });
  assert.equal(r.motivo, null);
  assert.deepEqual(r.notas, []);
  assert.equal(r.avisos.length, 0);
});

test('passagem DESLIGADA: o alerta não é chamado', async () => {
  const r = await turnoDaQueda({ erro: 'desligado', calado: true });
  assert.equal(r.avisos.length, 0);
});

test('SEM handoff calado a frase sai ao paciente e não há nota — o alerta não é chamado (não é o buraco que ele fecha)', async () => {
  const r = await turnoDaQueda({ erro: 'ligado', calado: false });
  assert.equal(r.motivo, null);
  assert.deepEqual(r.notas, []);
  assert.equal(r.avisos.length, 0);
});

test('turno que marcou/remarcou a consulta antes da queda: a exceção do handoff calado vale (a frase sai, sem nota) e o alerta não é chamado', async () => {
  for (const extra of [{ marcouConsulta: true }, { mexeuNaAgenda: true }]) {
    _limparPausasProprias();
    const r = await turnoDaQueda({ erro: 'ligado', calado: true, ...extra });
    assert.equal(r.motivo, null, JSON.stringify(extra));
    assert.equal(r.avisos.length, 0, JSON.stringify(extra));
  }
});

test('handoff calado COMUM (a Sofia decidiu passar, sem falha): a nota de sempre e NENHUM alerta — o alerta é só da queda da IA', async () => {
  registrarPausaPropria(unit, LEAD, Date.now(), 'handoff');
  const t = depsDaTrava({ calado: true });
  const motivo = await travaAntesDeEnviar({ unit, leadId: LEAD, inicioDoTurno: Date.now() - 1000, resposta: 'Vou chamar a equipe.' }, t.deps);
  assert.equal(motivo, MOTIVO_HANDOFF_CALADO);
  assert.equal(t.notas.length, 1);
  assert.equal(t.avisos.length, 0);
});

test('a trava de verdade (DEPS_ANTES_DE_ENVIAR_PADRAO) liga o alerta pela função da chave: sem essa ligação nada toca o grupo (chave desligada: devolve «desligado», sem rede)', async () => {
  assert.equal(typeof DEPS_ANTES_DE_ENVIAR_PADRAO.avisarGrupoDaFalha, 'function');
  assert.equal(await DEPS_ANTES_DE_ENVIAR_PADRAO.avisarGrupoDaFalha!({ unit, leadId: LEAD }), 'desligado');
});
