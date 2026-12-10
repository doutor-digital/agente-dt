// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/filtros.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChamadaAoModeloResumo, ExecucaoResumo } from './contratos.ts';
import { FILTROS_PADRAO, coberturaDasChamadas, execucaoPertenceAClinica, resumirConferencia, rotuloDaSituacao, textoDaCobertura, filtrarExecucoes, filtrosAlterados, limparFiltros, rotuloDaClinicaAtiva, clinicaEfetiva, centralTemSeletorProprio, type Filtros } from './filtros.ts';

const AGORA = Date.parse('2026-01-10T12:00:00Z');
const exec = (id: string, status: ExecucaoResumo['status'], createdAt: string, channel = 'kommo'): ExecucaoResumo => ({
  id, threadId: 't', leadId: 'l', unitId: 'u', channel, status, latencyMs: 1, createdAt, iaDecision: null,
});
const chamada = (id: string, traceId: string | null, status: ChamadaAoModeloResumo['status'], createdAt: string): ChamadaAoModeloResumo => ({
  id, unitId: 'u', traceId, provider: 'x', model: 'm', endpoint: 'e', promptTokens: 1, completionTokens: 1, totalTokens: 2, costUsd: 0, latencyMs: 1, status, errorMessage: null, createdAt,
});
const com = (tipoDeErro: Filtros['tipoDeErro']): Filtros => ({ ...FILTROS_PADRAO, tipoDeErro });
const ids = (l: ExecucaoResumo[]) => l.map((e) => e.id).sort();

// Cenário: o limite é 3. As 3 chamadas mais recentes vão de 10:00 para cá; a execução «antiga» é de 08:00, então a chamada
// dela com erro (se houve) ficou fora das 3.
const execs = [
  exec('recente_ok', 'SUCCESS', '2026-01-10T11:00:00Z'),
  exec('recente_erro_modelo', 'SUCCESS', '2026-01-10T10:30:00Z'),
  exec('antiga', 'SUCCESS', '2026-01-10T08:00:00Z'),
  exec('falhou', 'FAILED', '2026-01-10T07:00:00Z'),
  exec('andando', 'RUNNING', '2026-01-10T11:50:00Z'),
];
const chamadas = [
  chamada('c3', 'recente_ok', 'success', '2026-01-10T11:01:00Z'),
  chamada('c2', 'recente_erro_modelo', 'error', '2026-01-10T10:31:00Z'),
  chamada('c1', null, 'success', '2026-01-10T10:00:00Z'), // a mais antiga carregada: cobertura desde 10:00
];

test('«Sem erro» só afirma o que conferiu: execução anterior à cobertura NÃO entra', () => {
  const r = filtrarExecucoes(execs, chamadas, com('sem_erro'), AGORA, 3);
  assert.deepEqual(ids(r), ['recente_ok']);
});

test('«Chamadas não conferidas» mostra as que o filtro anterior escondeu (e a que está em andamento)', () => {
  const r = filtrarExecucoes(execs, chamadas, com('nao_conferido'), AGORA, 3);
  assert.deepEqual(ids(r), ['andando', 'antiga']);
});

test('erro conhecido vale sempre, mesmo fora da cobertura; falha da execução também', () => {
  assert.deepEqual(ids(filtrarExecucoes(execs, chamadas, com('modelo_com_erro'), AGORA, 3)), ['recente_erro_modelo']);
  assert.deepEqual(ids(filtrarExecucoes(execs, chamadas, com('execucao_falhou'), AGORA, 3)), ['falhou']);
});

test('lista que veio MENOR que o limite é o histórico inteiro: então «sem erro» vale para todas (menos a em andamento)', () => {
  const r = filtrarExecucoes(execs, chamadas, com('sem_erro'), AGORA, 500);
  assert.deepEqual(ids(r), ['antiga', 'recente_ok']);
  assert.equal(coberturaDasChamadas(chamadas, 500).completa, true);
  assert.equal(coberturaDasChamadas(chamadas, 3).completa, false);
});

test('chamadas que não carregaram: nada é «sem erro»; tudo cai em «não conferido»', () => {
  assert.deepEqual(filtrarExecucoes(execs, null, com('sem_erro'), AGORA).map((e) => e.id), []);
  assert.equal(filtrarExecucoes(execs, null, com('nao_conferido'), AGORA).length, 4); // as 4 que não falharam
});

test('canal e período continuam valendo junto', () => {
  const r = filtrarExecucoes([...execs, exec('outro_canal', 'SUCCESS', '2026-01-10T11:30:00Z', 'meta')], chamadas, { canal: 'meta', periodo: '1h', tipoDeErro: 'todos' }, AGORA, 3);
  assert.deepEqual(ids(r), ['outro_canal']);
});

test('limpar filtros não tem clínica: só devolve o padrão (o seletor do topo é o único dono da clínica)', () => {
  assert.deepEqual(Object.keys(FILTROS_PADRAO).sort(), ['canal', 'periodo', 'tipoDeErro']);
  const f = limparFiltros();
  assert.equal(filtrosAlterados(f), false);
  assert.equal(filtrosAlterados({ ...f, canal: 'meta' }), true);
});

test('clínica ativa = a do seletor do topo; sem seleção é «Todos os agentes»', () => {
  const clinicas = [{ id: 'a', name: 'Clínica A' }];
  assert.equal(rotuloDaClinicaAtiva(null, clinicas), 'Todos os agentes');
  assert.equal(rotuloDaClinicaAtiva('a', clinicas), 'Clínica A');
  assert.equal(rotuloDaClinicaAtiva('x', clinicas), 'Clínica selecionada');
});

test('UM seletor só: dentro do console vale o do topo e a Central não desenha outro; na prévia isolada vale o próprio', () => {
  // console: «Todos os agentes» (null) ou uma clínica — a escolha própria é ignorada, os dois nunca divergem
  assert.equal(clinicaEfetiva(null, 'b'), null);
  assert.equal(clinicaEfetiva('a', 'b'), 'a');
  assert.equal(centralTemSeletorProprio(null), false);
  assert.equal(centralTemSeletorProprio('a'), false);
  // prévia isolada: sem seletor de topo
  assert.equal(clinicaEfetiva(undefined, 'b'), 'b');
  assert.equal(centralTemSeletorProprio(undefined), true);
});

test('conferência: os grupos não se sobrepõem e somam o total (em andamento NÃO conta como conferida)', () => {
  const r = resumirConferencia(execs, chamadas, 3);
  assert.deepEqual(r, { total: 5, comErroConhecido: 2, conferidas: 1, naoConferidas: 1, emAndamento: 1 });
  assert.equal(r.comErroConhecido + r.conferidas + r.naoConferidas + r.emAndamento, r.total);
  // coerente com os filtros da lista
  assert.equal(filtrarExecucoes(execs, chamadas, com('sem_erro'), AGORA, 3).length, r.conferidas);
  assert.equal(filtrarExecucoes(execs, chamadas, com('nao_conferido'), AGORA, 3).length, r.naoConferidas + r.emAndamento);
});

test('texto da cobertura: carregando não diz «não carregaram»; o erro diz; o ok separa os quatro grupos', () => {
  const cob = coberturaDasChamadas(chamadas, 3);
  const r = resumirConferencia(execs, chamadas, 3);
  assert.equal(textoDaCobertura('carregando', cob, r, null, 3), 'Conferindo os erros das chamadas ao modelo…');
  assert.match(textoDaCobertura('erro', cob, r, null, 3), /não carregaram/);
  const ok = textoDaCobertura('ok', cob, r, '10/01 10:00', 3);
  assert.match(ok, /1 conferidas sem erro · 1 não conferidas · 1 em andamento \(ainda podem falhar\) · 2 com erro/);
  assert.match(ok, /a partir de 10\/01 10:00/);
  assert.doesNotMatch(ok, /não carregaram/);
  // cobertura completa: sem ressalva de período
  const completa = textoDaCobertura('ok', coberturaDasChamadas(chamadas, 500), resumirConferencia(execs, chamadas, 500), null, 500);
  assert.match(completa, /Vieram todas as 3 chamadas/);
});

test('rótulo da situação é o do selo: ordenar por ele ordena o que a pessoa lê', () => {
  assert.deepEqual(
    (['SUCCESS', 'FAILED', 'RUNNING'] as const).map(rotuloDaSituacao).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    ['Em andamento', 'Falhou', 'Sucesso'],
  );
});

test('trocar a clínica do topo: a execução aberta só continua se for da clínica nova (ou se for «Todos os agentes»)', () => {
  assert.equal(execucaoPertenceAClinica('a', null), true);
  assert.equal(execucaoPertenceAClinica('a', 'a'), true);
  assert.equal(execucaoPertenceAClinica('a', 'b'), false);
  assert.equal(execucaoPertenceAClinica(undefined, 'b'), false);
});
