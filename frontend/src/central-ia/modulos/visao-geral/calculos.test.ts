// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/modulos/visao-geral/calculos.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChamadaAoModeloResumo, ExecucaoResumo, RegistroDeContexto } from '../../contratos.ts';
import { percentil, razao } from '../../matematica.ts';
import { custoPorModelo, execucoesPorDia, fontesComProblema, indicadoresDaAmostra, indicadoresDaMontagem, indicadoresDoAcumulado } from './calculos.ts';

const exec = (id: string, status: ExecucaoResumo['status'], latencyMs: number | null, createdAt: string): ExecucaoResumo => ({
  id, threadId: 't', leadId: 'l', unitId: 'u', channel: 'kommo', status, latencyMs, createdAt, iaDecision: null,
});
const chamada = (model: string, status: ChamadaAoModeloResumo['status'], latencyMs: number, costUsd: number, tokens = 100): ChamadaAoModeloResumo => ({
  id: model + latencyMs, unitId: 'u', traceId: null, provider: 'x', model, endpoint: 'chat.completions', promptTokens: tokens, completionTokens: 0,
  totalTokens: tokens, costUsd, latencyMs, status, errorMessage: null, createdAt: '2026-01-01T00:00:00Z',
});

test('percentil: posto mais próximo, sem interpolar', () => {
  assert.equal(percentil([], 0.5), null);
  assert.equal(percentil([10], 0.95), 10);
  assert.equal(percentil([40, 10, 30, 20], 0.5), 20); // ⌈0,5 × 4⌉ = 2º valor
  assert.equal(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10); // ⌈9,5⌉ = 10º
  assert.equal(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
});

test('razao: denominador zero não inventa número', () => {
  assert.equal(razao(1, 0), null);
  assert.equal(razao(1, 4), 0.25);
});

test('acumulado: divisões protegidas contra zero', () => {
  const vazio = indicadoresDoAcumulado({ total: 0, success: 0, failed: 0, running: 0, successRate: 0, avgLatencyMs: 0, llm: { calls: 0, totalTokens: 0, costUsd: 0 } });
  assert.equal(vazio.taxaDeSucesso, null);
  assert.equal(vazio.tempoMedioMs, null);
  assert.equal(vazio.custoPorChamadaUsd, null);
  const r = indicadoresDoAcumulado({ total: 10, success: 8, failed: 2, running: 0, successRate: 0.8, avgLatencyMs: 3000, llm: { calls: 20, totalTokens: 50000, costUsd: 1 } });
  assert.equal(r.taxaDeSucesso, 0.8);
  assert.equal(r.custoPorChamadaUsd, 0.05);
  assert.equal(r.tokensPorChamada, 2500);
});

test('amostra: erro do modelo ignora cancelada; p95 só de chamadas ok; tempo só de sucesso com latência', () => {
  const r = indicadoresDaAmostra(
    [exec('a', 'SUCCESS', 1000, '2026-01-01T10:00:00Z'), exec('b', 'SUCCESS', 3000, '2026-01-01T11:00:00Z'), exec('c', 'FAILED', 9000, '2026-01-01T12:00:00Z'), exec('d', 'RUNNING', null, '2026-01-01T13:00:00Z')],
    [chamada('m', 'success', 100, 0.1), chamada('m', 'success', 300, 0.1), chamada('m', 'error', 5000, 0.1), chamada('m', 'cancelled', 9999, 0.1)],
  );
  assert.equal(r.taxaDeFalha, 0.25);
  assert.equal(r.tempoP50Ms, 1000);
  assert.equal(r.tempoP95Ms, 3000);
  assert.equal(r.taxaDeErroDoModelo, 1 / 3);
  assert.equal(r.latenciaDoModeloP95Ms, 300);
  // Mesma base no número e na porcentagem: «1 de 3 chamadas concluídas» = 33%, e a cancelada aparece à parte.
  assert.equal(r.chamadas, 4);
  assert.equal(r.chamadasConcluidas, 3);
  assert.equal(r.chamadasComErro, 1);
  assert.equal(r.chamadasCanceladas, 1);
  assert.equal(r.taxaDeErroDoModelo, r.chamadasComErro / r.chamadasConcluidas);
  // n dos percentis: 2 execuções SUCCESS com latência (a FAILED e a RUNNING ficam de fora); 2 chamadas success
  assert.equal(r.execucoesNoTempo, 2);
  assert.equal(r.execucoesComFalha, 1);
  assert.equal(r.chamadasNoTempo, 2);
  assert.ok(Math.abs(r.custoUsd - 0.4) < 1e-9);
});

test('execucoesPorDia: agrupa pelo dia de Brasília e preenche dia vazio com zero', () => {
  const r = execucoesPorDia([
    exec('a', 'SUCCESS', 1, '2026-01-10T12:00:00Z'),
    exec('b', 'FAILED', 1, '2026-01-10T13:00:00Z'),
    exec('c', 'SUCCESS', 1, '2026-01-12T12:00:00Z'),
    exec('d', 'SUCCESS', 1, '2026-01-11T02:30:00Z'), // 23:30 do dia 10 em Brasília
  ]);
  assert.deepEqual(r.map((d) => d.dia), ['2026-01-10', '2026-01-11', '2026-01-12']);
  assert.deepEqual(r[0], { dia: '2026-01-10', sucesso: 2, falhas: 1, emAndamento: 0 });
  assert.deepEqual(r[1], { dia: '2026-01-11', sucesso: 0, falhas: 0, emAndamento: 0 });
});

test('custoPorModelo: ordena pelo maior custo e conta erro', () => {
  const r = custoPorModelo([chamada('barato', 'success', 1, 0.01), chamada('caro', 'success', 1, 1), chamada('caro', 'error', 1, 0.5)]);
  assert.equal(r[0]!.modelo, 'caro');
  assert.equal(r[0]!.comErro, 1);
  assert.equal(r[0]!.chamadas, 2);
});

const registro = (montagemMs: number | null, total: number | null, situacoes: Array<[string, string]>, erros = 0): RegistroDeContexto =>
  ({
    id: String(Math.random()), unitId: 'u', canal: 'kommo', threadId: 't', contaChatwoot: null, caixaChatwoot: null, conversaChatwoot: null, traceId: null,
    montagemMs, passadas: 1, primeiroTurno: false, caracteresPrefixo: null, caracteresDinamico: null, caracteresTotal: total,
    fontes: situacoes.map(([fonte, situacao]) => ({ fonte, situacao, quantidade: null, total_disponivel: null, idade_do_dado_s: null, ms: null, detalhe: null })),
    faltas: [], errosDeLeitura: Array.from({ length: erros }, () => ({ fonte: 'memoria_do_lead', tipo: 'P2024' })), createdAt: '2026-12-10T12:00:00Z',
  }) as unknown as RegistroDeContexto;

test('montagem: taxas sobre os registros; n separado para o que pode vir nulo; nada inventado', () => {
  const r = indicadoresDaMontagem([
    registro(100, 1000, [['licoes', 'usada'], ['memoria_do_lead', 'falhou']], 1),
    registro(300, 3000, [['licoes', 'cortada']]),
    registro(null, null, [['licoes', 'usada']]),
    registro(200, 2000, [['licoes', 'desligada']]),
  ]);
  assert.equal(r.registros, 4);
  assert.equal(r.comTempo, 3); // um registro não gravou o tempo
  assert.equal(r.montagemP50Ms, 200);
  assert.equal(r.montagemP95Ms, 300);
  assert.equal(r.comTamanho, 3);
  assert.equal(r.tamanhoP50Caracteres, 2000);
  assert.equal(r.comFonteQueFalhou, 1);
  assert.equal(r.taxaComFonteQueFalhou, 0.25);
  assert.equal(r.taxaComFonteCortada, 0.25);
  assert.equal(r.comErroDeLeitura, 1);
  assert.equal(r.taxaComErroDeLeitura, 0.25);
});

test('montagem sem registro: nenhuma taxa é inventada', () => {
  const r = indicadoresDaMontagem([]);
  assert.equal(r.registros, 0);
  assert.equal(r.taxaComFonteQueFalhou, null);
  assert.equal(r.montagemP50Ms, null);
  assert.equal(r.tamanhoP50Caracteres, null);
});

test('fontes com problema: só as que falharam ou foram cortadas, da pior para a melhor, com a base', () => {
  const f = fontesComProblema([
    registro(1, 1, [['licoes', 'falhou'], ['memoria_do_lead', 'cortada'], ['etapa_do_cartao', 'usada']]),
    registro(1, 1, [['licoes', 'falhou'], ['memoria_do_lead', 'usada'], ['etapa_do_cartao', 'desligada']]),
    registro(1, 1, [['memoria_do_lead', 'cortada']]),
  ]);
  assert.deepEqual(f, [
    { fonte: 'licoes', falhou: 2, cortada: 0, registros: 2 },
    { fonte: 'memoria_do_lead', falhou: 0, cortada: 2, registros: 3 },
  ]);
});

test('fontes com problema: «inexistente_no_canal» não entra na base (a fonte não existe naquele canal)', () => {
  const f = fontesComProblema([
    registro(1, 1, [['paciente_na_franquia', 'falhou']]), // Kommo
    registro(1, 1, [['paciente_na_franquia', 'usada']]), // Kommo
    registro(1, 1, [['paciente_na_franquia', 'inexistente_no_canal']]), // Atende
    registro(1, 1, [['paciente_na_franquia', 'inexistente_no_canal']]), // Atende
  ]);
  assert.deepEqual(f, [{ fonte: 'paciente_na_franquia', falhou: 1, cortada: 0, registros: 2 }]);
});
