/**
 * Escada interrompida pela janela de 24 h fecha como concluída e marca «Sem resposta» (24/12/2026, decisão do João).
 *
 * Com os degraus em ordem (PR «não pular degrau»), quem fica parado a noite toda recebe os degraus 1 e 2 de manhã e a janela de 23 h fecha antes do 3 e do 4. Só o último
 * degrau gravava `escada concluída` + «Sem resposta», e o `parados-worker` só leva ao PERDIDO quem tem `escada concluída` (`escadaEsgotada`). Aqui a escada fecha SEM mandar
 * nada (a despedida fora de hora só poderia ir por modelo da Meta) e só quando não é escada de pagamento (a do Pix tem degrau de 24 h que nunca cabe na janela).
 * No código anterior `fecharEscadasInterrompidas` não existe: este arquivo nem importa.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escadaFechadaPelaJanela, etapaComEscadaDePagamento, faixaDaJanelaFechada, fecharEscadasInterrompidas, MARGEM_DA_JANELA_MIN, type DepsDaJanela } from './follow-up-worker.js';
import { MOTIVO_ESCADA_CONCLUIDA } from './follow-up-presets.js';
import { escadaEsgotada } from './parados.js';

const AGORA = new Date('2026-12-24T22:00:00Z');
const horasAtras = (h: number) => new Date(AGORA.getTime() - h * 3600_000);
const QUALIFICACAO = 108773004;
const AGENDADO = 108773008;
const QUALIF_STEPS = [{ aposMin: 5, intencao: 'a' }, { aposMin: 60, intencao: 'b' }, { aposMin: 180, intencao: 'c' }, { aposMin: 540, intencao: 'd' }];
const PIX_STEPS = [{ aposMin: 5, intencao: 'pix', pularSePagou: true, soPix: true }, { aposMin: 1440, intencao: 'pix 2', pularSePagou: true, soPix: true }];
const REGRAS = [{ statusId: QUALIFICACAO, lossReasonId: null, steps: QUALIF_STEPS }, { statusId: AGENDADO, lossReasonId: null, steps: PIX_STEPS }];
const COMERCIAL = 13795955;
const TRATAMENTO = 14304439;
const CARTAO = { pipelineId: COMERCIAL as number | null, statusId: QUALIFICACAO, lossReasonId: null as number | null, pausada: false, naoContatar: false, paciente: null };
/** parou no degrau 2: sem motivo de parada; a última fala foi há 25 h (a janela de 23 h fechou há 2 h) */
const conv = (o = {}) => ({ id: 'c1', leadId: '555', followUpStep: 2, followUpLastAt: horasAtras(26) as Date | null, followUpStoppedReason: null as string | null, lastMessageAt: horasAtras(25), ...o });

function montar(convs = [conv()], over: Partial<DepsDaJanela> = {}) {
  const chamadas: string[] = [];
  const gravado: Array<{ id: string; followUpStoppedReason: string }> = [];
  const deps: DepsDaJanela = {
    conversas: async () => convs,
    barrar: async () => null,
    pararPor: async (c, motivo) => {
      chamadas.push(`parar:${c.id}:${motivo}`);
    },
    concluir: async (c) => {
      chamadas.push(`concluir:${c.id}`);
      gravado.push({ id: c.id, followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA });
      return true;
    },
    carimbarSemResposta: async (leadId) => {
      chamadas.push(`sem-resposta:${leadId}`);
    },
    agora: () => AGORA,
    ...over,
  };
  return { deps, chamadas, gravado };
}

test('escada parada no degrau 2 porque a janela fechou: conclui e carimba «Sem resposta»; o parados a enxerga como esgotada', async () => {
  const { deps, chamadas, gravado } = montar();
  const n = await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, CARTAO]]), COMERCIAL);
  assert.equal(n, 1);
  // nada é enviado (as deps nem têm envio) e a ordem é a do último degrau: concluir (reserva) e só então carimbar
  assert.deepEqual(chamadas, ['concluir:c1', 'sem-resposta:555']);
  assert.deepEqual(gravado, [{ id: 'c1', followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA }]);
  // a condição que o `parados-worker` lê (filtroDaReguaEsgotada, em memória): degrau >= 1, `escada concluída`, último toque > 24 h
  const depois = { followUpStep: 2, followUpStoppedReason: gravado[0].followUpStoppedReason, followUpLastAt: horasAtras(26) };
  assert.equal(escadaEsgotada(depois, Math.floor(AGORA.getTime() / 1000)), true);
});

test('escada com PAGAMENTO pendente: não carimba, não conclui', async () => {
  assert.equal(etapaComEscadaDePagamento(REGRAS, AGENDADO), true);
  assert.equal(etapaComEscadaDePagamento(REGRAS, QUALIFICACAO), false);
  const { deps, chamadas } = montar();
  const n = await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, { ...CARTAO, statusId: AGENDADO }]]), COMERCIAL);
  assert.equal(n, 0);
  assert.deepEqual(chamadas, []);
});

test('o que NÃO fecha: janela ainda aberta, escada que nem começou, já parada, cartão pausado/opt-out/paciente/motivo intocável, etapa sem regra', () => {
  const ok = (c = conv(), e: Parameters<typeof escadaFechadaPelaJanela>[1] = CARTAO) => escadaFechadaPelaJanela(c, e, REGRAS, AGORA, COMERCIAL);
  assert.equal(ok(), true);
  assert.equal(ok(conv({ lastMessageAt: horasAtras(20) })), false, 'a janela ainda está aberta: a escada segue sozinha');
  assert.equal(ok(conv({ followUpStep: 0 })), false);
  assert.equal(ok(conv({ followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA })), false);
  assert.equal(ok(conv({ followUpStoppedReason: 'paciente pediu para sair (SAIR / não quero receber)' })), false);
  assert.equal(ok(conv(), { ...CARTAO, pausada: true }), false);
  assert.equal(ok(conv(), { ...CARTAO, naoContatar: true }), false);
  assert.equal(ok(conv(), { ...CARTAO, lossReasonId: 37797716 }), false, '«Sem interesse» é intocável');
  assert.equal(ok(conv(), { ...CARTAO, statusId: 999 }), false, 'etapa sem regra');
  assert.equal(escadaFechadaPelaJanela(conv(), undefined, REGRAS, AGORA, COMERCIAL), false, 'cartão fora da leitura dos últimos 3 dias');
});

test('trava que precisa do banco/Kommo (consulta marcada, SAIR, equipe falou): não carimba e grava o motivo; pausa temporária só pula', async () => {
  const consulta = montar([conv()], { barrar: async () => ({ motivo: 'consulta marcada' }) });
  assert.equal(await fecharEscadasInterrompidas(consulta.deps, REGRAS, new Map([[555, CARTAO]]), COMERCIAL), 0);
  assert.deepEqual(consulta.chamadas, ['parar:c1:consulta marcada']);
  const pausa = montar([conv()], { barrar: async () => ({ motivo: null }) });
  assert.equal(await fecharEscadasInterrompidas(pausa.deps, REGRAS, new Map([[555, CARTAO]]), COMERCIAL), 0);
  assert.deepEqual(pausa.chamadas, []);
});

test('uma conversa que falha não derruba o resto do lote; e há teto por volta', async () => {
  const tres = [conv({ id: 'a', leadId: '1' }), conv({ id: 'b', leadId: '2' }), conv({ id: 'c', leadId: '3' })];
  const estados = new Map([[1, CARTAO], [2, CARTAO], [3, CARTAO]]);
  const { deps, chamadas } = montar(tres, {
    barrar: async (c) => {
      if (c.id === 'a') throw new Error('Kommo fora');
      return null;
    },
  });
  assert.equal(await fecharEscadasInterrompidas(deps, REGRAS, estados, COMERCIAL), 2);
  assert.deepEqual(chamadas, ['concluir:b', 'sem-resposta:2', 'concluir:c', 'sem-resposta:3']);
  const teto = montar(tres);
  assert.equal(await fecharEscadasInterrompidas(teto.deps, REGRAS, estados, COMERCIAL, 1), 1);
});

test('só fecha quem teve degrau DE FATO enviado, e só se falta degrau para a escada daquela etapa e motivo', () => {
  const ok = (c = conv(), e = CARTAO, regras: Parameters<typeof escadaFechadaPelaJanela>[2] = REGRAS) => escadaFechadaPelaJanela(c, e, regras, AGORA, COMERCIAL);
  assert.equal(ok(conv({ followUpLastAt: null })), false, 'passo avançado por pular degrau de Pix, sem enviar nada');
  assert.equal(ok(conv({ followUpStep: 4 })), false, 'a escada tem 4 degraus: já deu tudo');
  assert.equal(ok(conv(), CARTAO, [{ statusId: QUALIFICACAO, lossReasonId: 111, steps: QUALIF_STEPS }]), false, 'só há regra de OUTRO motivo de perda');
  assert.equal(ok(conv(), CARTAO, [{ statusId: QUALIFICACAO, lossReasonId: null, steps: [] }]), false, 'regra sem degraus não é escada');
  assert.equal(ok(conv(), { ...CARTAO, lossReasonId: 111 }, [{ statusId: QUALIFICACAO, lossReasonId: 111, steps: QUALIF_STEPS }]), true, 'regra do motivo vale');
});

test('142/143 do TRATAMENTO (TRATAMENTO CANCELADO) NÃO ganha o fechamento da escada do PERDIDO comercial; o PERDIDO comercial ganha', async () => {
  const regras143 = [{ statusId: 143, lossReasonId: 38402051 as number | null, steps: QUALIF_STEPS }];
  const cancelado = { ...CARTAO, pipelineId: TRATAMENTO, statusId: 143, lossReasonId: 38402051 };
  const perdido = { ...CARTAO, pipelineId: COMERCIAL, statusId: 143, lossReasonId: 38402051 };
  assert.equal(escadaFechadaPelaJanela(conv(), cancelado, regras143, AGORA, COMERCIAL), false);
  assert.equal(escadaFechadaPelaJanela(conv(), perdido, regras143, AGORA, COMERCIAL), true);
  assert.equal(escadaFechadaPelaJanela(conv(), perdido, regras143, AGORA, null), false, 'sem saber o funil comercial, 142/143 não fecham');
  // pela passada inteira: nada é concluído nem carimbado para o cartão do TRATAMENTO
  const { deps, chamadas } = montar();
  assert.equal(await fecharEscadasInterrompidas(deps, regras143, new Map([[555, cancelado]]), COMERCIAL), 0);
  assert.deepEqual(chamadas, []);
});

test('a faixa de busca cobre sexta -> segunda (e feriado): a unidade não varre no fim de semana', () => {
  assert.equal(MARGEM_DA_JANELA_MIN, 72 * 60);
  // sexta 10h BRT a última fala; a janela de 23 h fecha sábado 09h; segunda 08h BRT é a primeira varredura
  const ultimaFala = new Date('2026-12-18T13:00:00Z');
  const segunda8h = new Date('2026-12-21T11:00:00Z');
  const { depoisDe, ate } = faixaDaJanelaFechada(segunda8h);
  assert.ok(ultimaFala > depoisDe && ultimaFala <= ate, 'a conversa de sexta ainda está na faixa na segunda de manhã');
  // 47 h (a margem anterior) NÃO bastava: 70 h depois
  assert.ok(segunda8h.getTime() - ultimaFala.getTime() > 47 * 3600_000);
});

test('outro processo mexeu na conversa (a reserva atômica falhou): não carimba', async () => {
  const { deps, chamadas } = montar([conv()], { concluir: async () => false });
  assert.equal(await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, CARTAO]]), COMERCIAL), 0);
  assert.deepEqual(chamadas, []);
});

test('varrer chama o fechamento depois de cobrar as candidatas (fiação)', () => {
  const fonte = readFileSync(new URL('./follow-up-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /await fecharEscadasQueAJanelaEncerrou\(unit, regras, etapas, funilComercialId\)/);
});
