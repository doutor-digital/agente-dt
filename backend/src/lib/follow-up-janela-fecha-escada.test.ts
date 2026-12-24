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
import { escadaFechadaPelaJanela, etapaComEscadaDePagamento, fecharEscadasInterrompidas, type DepsDaJanela } from './follow-up-worker.js';
import { MOTIVO_ESCADA_CONCLUIDA } from './follow-up-presets.js';
import { escadaEsgotada } from './parados.js';

const AGORA = new Date('2026-12-24T22:00:00Z');
const horasAtras = (h: number) => new Date(AGORA.getTime() - h * 3600_000);
const QUALIFICACAO = 108773004;
const AGENDADO = 108773008;
const QUALIF_STEPS = [{ aposMin: 5, intencao: 'a' }, { aposMin: 60, intencao: 'b' }, { aposMin: 180, intencao: 'c' }, { aposMin: 540, intencao: 'd' }];
const PIX_STEPS = [{ aposMin: 5, intencao: 'pix', pularSePagou: true, soPix: true }, { aposMin: 1440, intencao: 'pix 2', pularSePagou: true, soPix: true }];
const REGRAS = [{ statusId: QUALIFICACAO, steps: QUALIF_STEPS }, { statusId: AGENDADO, steps: PIX_STEPS }];
const CARTAO = { statusId: QUALIFICACAO, lossReasonId: null, pausada: false, naoContatar: false, paciente: null };
/** parou no degrau 2: sem motivo de parada; a última fala foi há 25 h (a janela de 23 h fechou há 2 h) */
const conv = (o = {}) => ({ id: 'c1', leadId: '555', followUpStep: 2, followUpStoppedReason: null as string | null, lastMessageAt: horasAtras(25), ...o });

function montar(convs = [conv()], over: Partial<DepsDaJanela> = {}) {
  const chamadas: string[] = [];
  const gravado: Array<{ id: string; followUpStoppedReason: string }> = [];
  const deps: DepsDaJanela = {
    conversas: async () => convs,
    temConsultaMarcada: async () => false,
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
  const n = await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, CARTAO]]));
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
  const n = await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, { ...CARTAO, statusId: AGENDADO }]]));
  assert.equal(n, 0);
  assert.deepEqual(chamadas, []);
});

test('o que NÃO fecha: janela ainda aberta, escada que nem começou, já parada, cartão pausado/opt-out/paciente/motivo intocável, etapa sem regra', () => {
  const ok = (c = conv(), e: Parameters<typeof escadaFechadaPelaJanela>[1] = CARTAO) => escadaFechadaPelaJanela(c, e, REGRAS, AGORA);
  assert.equal(ok(), true);
  assert.equal(ok(conv({ lastMessageAt: horasAtras(20) })), false, 'a janela ainda está aberta: a escada segue sozinha');
  assert.equal(ok(conv({ followUpStep: 0 })), false);
  assert.equal(ok(conv({ followUpStoppedReason: MOTIVO_ESCADA_CONCLUIDA })), false);
  assert.equal(ok(conv({ followUpStoppedReason: 'paciente pediu para sair (SAIR / não quero receber)' })), false);
  assert.equal(ok(conv(), { ...CARTAO, pausada: true }), false);
  assert.equal(ok(conv(), { ...CARTAO, naoContatar: true }), false);
  assert.equal(ok(conv(), { ...CARTAO, lossReasonId: 37797716 }), false, '«Sem interesse» é intocável');
  assert.equal(ok(conv(), { ...CARTAO, statusId: 999 }), false, 'etapa sem regra');
  assert.equal(escadaFechadaPelaJanela(conv(), undefined, REGRAS, AGORA), false, 'cartão fora da leitura dos últimos 3 dias');
});

test('consulta marcada: não carimba «Sem resposta» (quem marcou não sumiu)', async () => {
  const { deps, chamadas } = montar([conv()], { temConsultaMarcada: async () => true });
  assert.equal(await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, CARTAO]])), 0);
  assert.deepEqual(chamadas, []);
});

test('outro processo mexeu na conversa (a reserva atômica falhou): não carimba', async () => {
  const { deps, chamadas } = montar([conv()], { concluir: async () => false });
  assert.equal(await fecharEscadasInterrompidas(deps, REGRAS, new Map([[555, CARTAO]])), 0);
  assert.deepEqual(chamadas, []);
});

test('varrer chama o fechamento depois de cobrar as candidatas (fiação)', () => {
  const fonte = readFileSync(new URL('./follow-up-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /await fecharEscadasQueAJanelaEncerrou\(unit, regras, etapas\)/);
});
