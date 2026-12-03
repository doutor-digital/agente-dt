import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';

import { invocarComoAProducao, MAX_VOLTAS_COMPLETAS } from './volta-completa.js';

/**
 * O laço da produção inteiro (Promptfoo de 03/12/2026: 3 de 4 reprovações eram a régua olhando só a 1ª volta). O modelo é um dublê que segue um roteiro.
 */
const ia = (texto: string, tool_calls: Array<{ name: string; args?: Record<string, unknown> }> = []) =>
  new AIMessage({ content: texto, tool_calls: tool_calls.map((c, i) => ({ id: `c${i}`, name: c.name, args: c.args ?? {}, type: 'tool_call' as const })) });

function roteiro(respostas: AIMessage[]) {
  let i = 0;
  return async () => respostas[Math.min(i++, respostas.length - 1)]!;
}
const ctx = { nomesDeCampo: new Set<string>(), falasDoPaciente: ['sou a Marta'] };
const hoje = '2026-12-03';

test('sinal neurológico: resumir_lead_para_sdr na 1ª volta e pausar_ia na 2ª — as DUAS contam (regra: resumo SÓ DEPOIS pausar)', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'resumir_lead_para_sdr' }]), ia('Vou te colocar com a equipe agora.', [{ name: 'pausar_ia' }]), ia('Já chamei a equipe 🙏')]), [], ctx, { hoje });
  assert.deepEqual(r.chamadas.map((c) => c.name), ['resumir_lead_para_sdr', 'pausar_ia']);
  assert.equal(r.voltas, 2);
  assert.equal(String(r.resposta.content), 'Já chamei a equipe 🙏');
  assert.equal(r.pendente, false);
});

test('1ª volta com TEXTO e título: o consultar_horarios da 2ª volta conta, e as horas do emulador voltam em `resultados`', async () => {
  const r = await invocarComoAProducao(
    roteiro([ia('Vou confirmar os horários, Marta!', [{ name: 'atualizar_titulo_lead', args: { nome: 'Marta' } }]), ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-04' } }]), ia('Tenho 09:00 e 10:30. Qual prefere?')]),
    [],
    ctx,
    { hoje },
  );
  assert.deepEqual(r.chamadas.map((c) => c.name), ['atualizar_titulo_lead', 'consultar_horarios']);
  assert.match(r.resultados.join(' '), /09:00/);
});

test('sem ferramenta: uma chamada só, zero voltas', async () => {
  const r = await invocarComoAProducao(roteiro([ia('A consulta é R$ 350 no dia.')]), [], ctx, { hoje });
  assert.deepEqual([r.chamadas.length, r.voltas, r.pendente], [0, 0, false]);
});

test('o teto de voltas vale: o modelo que não para de chamar ferramenta fica com a chamada pendente (não executada)', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'aplicar_tag', args: { tag: 'Quente' } }])]), [], ctx, { hoje });
  assert.equal(r.voltas, MAX_VOLTAS_COMPLETAS);
  assert.equal(r.pendente, true);
  assert.equal(r.chamadas.length, MAX_VOLTAS_COMPLETAS + 1);
});

test('bastidor que a produção RECUSARIA (título que não é nome) PARA o laço: julga-se a chamada planejada', async () => {
  const r = await invocarComoAProducao(roteiro([ia('', [{ name: 'atualizar_titulo_lead', args: { nome: 'Aplicar Tag' } }]), ia('NÃO PODE CHEGAR AQUI')]), [], ctx, { hoje });
  assert.equal(r.voltas, 0);
  assert.equal(r.pendente, true);
  assert.deepEqual(r.chamadas.map((c) => c.name), ['atualizar_titulo_lead']);
});

test('os resultados vão de volta ao modelo (ToolMessage) para ele poder falar a partir deles', async () => {
  const vistos: number[] = [];
  const mensagens: unknown[] = [];
  let n = 0;
  await invocarComoAProducao(
    async (m) => {
      vistos.push(m.length);
      return n++ === 0 ? ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-04' } }]) : ia('Pronto.');
    },
    mensagens as never,
    ctx,
    { hoje },
  );
  assert.deepEqual(vistos, [0, 2], 'a 2ª chamada vê a resposta com a ferramenta e o resultado dela');
});
