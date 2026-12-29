/**
 * O texto que o modelo escreve junto de uma ferramenta nunca chega ao paciente (`agent/fala-nao-enviada.ts`). Aqui a ligação no grafo REAL
 * (`buildAgentGraph`), nos dois pontos de `graph.ts`: o nó `agent` (o que vai ao modelo) e o nó `situar` (a conta da etapa da conversa).
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (ver `simulacao.e2e.test.ts`). Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';
const NAO_SAI = 'TEXTO-QUE-O-PACIENTE-NAO-RECEBE';

type Pedido = { model: string; stream?: boolean; tools?: unknown[]; messages: Array<{ role: string; content: unknown; tool_calls?: unknown }> };
type Passo = { content?: string; tool?: { name: string; args: Record<string, unknown> } };

const pedidos: Pedido[] = [];
const roteiro: Passo[] = [];

if (!LIGADO) {
  test('fala não enviada no grafo real (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;

  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        // só o agente leva ferramentas: chamadas de apoio (memória do lead etc.) não gastam o roteiro
        const doAgente = !!p.tools?.length;
        if (doAgente) pedidos.push(p);
        const passo: Passo = (doAgente ? roteiro.shift() : undefined) ?? { content: 'ok' };
        const tool_calls = passo.tool ? [{ id: `call_${pedidos.length}`, type: 'function', function: { name: passo.tool.name, arguments: JSON.stringify(passo.tool.args) } }] : undefined;
        const fim = tool_calls ? 'tool_calls' : 'stop';
        const base = { id: `chatcmpl-${pedidos.length}`, created: 1, model: p.model };
        const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
        if (p.stream) {
          const delta = { role: 'assistant', content: passo.content ?? '', ...(tool_calls ? { tool_calls: tool_calls.map((t, i) => ({ index: i, ...t })) } : {}) };
          const pedaco = (choices: unknown[], extra = {}) => `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices, ...extra })}\n\n`;
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(pedaco([{ index: 0, delta, finish_reason: null }]) + pedaco([{ index: 0, delta: {}, finish_reason: fim }]) + pedaco([], { usage }) + 'data: [DONE]\n\n');
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: passo.content ?? '', ...(tool_calls ? { tool_calls } : {}) }, finish_reason: fim }], usage }));
        }
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v1`;
    process.env.SIMULACAO_HOSTS_LIBERADOS = '127.0.0.1';
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    const { prisma } = await import('../lib/prisma.js');
    await prisma.$disconnect();
  });

  async function preparar() {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, semearUnidadeDeTeste, SLUG_DA_UNIDADE_DE_TESTE } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    await semearUnidadeDeTeste(prisma);
    await prisma.unit.update({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE }, data: { kommoSubdomain: 'conta-que-nao-existe-e2e', kommoAccessToken: 'token-falso' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });
    const { SpineService } = await import('../services/spine.service.js');
    (SpineService as unknown as Record<string, unknown>).searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
    const { buildAgentGraph } = await import('../agent/graph.js');
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
    instalarGuardaDeRede();
    return { unit, buildAgentGraph, rodarSimulacaoDaClinica, slug: SLUG_DA_UNIDADE_DE_TESTE };
  }

  test('nó agent: a 2ª chamada ao modelo leva a ferramenta e o resultado, sem o texto escrito na 1ª', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    const dia = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    pedidos.length = 0;
    roteiro.push({ content: NAO_SAI, tool: { name: 'consultar_horarios', args: { data: dia } } }, { content: 'Oi! Qual horário fica melhor para você?' });
    const r = await rodarSimulacaoDaClinica(unit, [{ role: 'user', content: 'Oi, queria marcar uma avaliação' }], {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(pedidos.length, 2, 'uma chamada antes da ferramenta e outra depois');
    const segunda = pedidos[1]!.messages;
    assert.ok(segunda.some((m) => m.role === 'assistant' && m.tool_calls), 'a chamada de ferramenta continua no histórico');
    assert.ok(segunda.some((m) => m.role === 'tool'), 'e o resultado dela também');
    assert.ok(!JSON.stringify(segunda).includes(NAO_SAI), 'o texto que o paciente não recebeu não volta ao modelo');
  });

  test('nó situar: uma «oferta» de horários que só existiu junto de uma ferramenta não conta como oferta feita', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica, slug } = await preparar();
    const { AIMessage, HumanMessage, ToolMessage } = await import('@langchain/core/messages');
    const chamada = (id: string, name: string) => [{ id, name, args: {} }];
    // o turno anterior, como fica hoje no checkpoint: agenda consultada, a oferta escrita junto de outra ferramenta e resposta final vazia
    const anterior = [
      new HumanMessage('quero marcar às 09:00'),
      new AIMessage({ content: '', tool_calls: chamada('t1', 'consultar_horarios') }),
      new ToolMessage({ content: 'Horários CONFIRMADOS com a clínica em quinta (2026-12-10): 09:00, 10:30, 14:00.', name: 'consultar_horarios', tool_call_id: 't1' }),
      new AIMessage({ content: 'Tenho 09:00 e 10:30. Qual prefere?', tool_calls: chamada('t2', 'aplicar_tag') }),
      new ToolMessage({ content: 'OK', name: 'aplicar_tag', tool_call_id: 't2' }),
      new AIMessage(''),
    ];
    const comHistorico = (...args: Parameters<typeof buildAgentGraph>) => {
      const real = buildAgentGraph(...args);
      return Promise.resolve({
        invoke: async (entrada: { messages: unknown[] }, cfg: unknown) =>
          (await real).invoke({ ...entrada, messages: [...entrada.messages.slice(0, -1), ...anterior, entrada.messages.at(-1)] } as never, cfg as never),
      });
    };
    const antes = process.env.ETAPA_NO_ESTADO_SLUGS;
    process.env.ETAPA_NO_ESTADO_SLUGS = slug;
    try {
      roteiro.push({ content: 'Posso confirmar às 09:00?' });
      const r = await rodarSimulacaoDaClinica(unit, [{ role: 'user', content: 'e aí?' }], {}, { construirGrafo: comHistorico as never, agora: () => Date.now() });
      assert.equal(r.ok, true, JSON.stringify(r));
      if (!r.ok) return;
      // contando o texto não enviado como oferta, o «quero marcar às 09:00» ficaria antes dela e a etapa seria «oferecer»
      assert.equal(r.simulacao.etapa?.etapa, 'confirmar', JSON.stringify(r.simulacao.etapa));
    } finally {
      if (antes === undefined) delete process.env.ETAPA_NO_ESTADO_SLUGS;
      else process.env.ETAPA_NO_ESTADO_SLUGS = antes;
    }
  });
}
