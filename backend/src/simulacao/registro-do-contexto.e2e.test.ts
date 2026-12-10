/**
 * O registro da montagem de contexto no grafo REAL do Kommo (`buildAgentGraph` + `agentNode` de verdade), dentro do simulador: banco descartável + um «OpenAI»
 * local que responde com roteiro. Prova o que o teste com peças soltas não prova: a ligação em `graph.ts` (o coletor chega ao compositor e à poda do histórico) e
 * que, com o coletor, o prompt que o MODELO recebe é o mesmo de sem ele.
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (ver `simulacao.e2e.test.ts`). Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';

type Pedido = { model: string; stream?: boolean; messages: Array<{ role: string; content: unknown }> };
const pedidos: Pedido[] = [];

function corpoDaResposta(p: Pedido, texto: string) {
  return { id: `chatcmpl-${pedidos.length}`, object: 'chat.completion', created: 1, model: p.model, choices: [{ index: 0, message: { role: 'assistant', content: texto }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } };
}

if (!LIGADO) {
  test('registro do contexto no grafo real (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;
  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        pedidos.push(p);
        const r = corpoDaResposta(p, 'Oi! Vamos ver o melhor horário para você?');
        if (p.stream) {
          const c = r.choices[0]!;
          const pedaco = (d: unknown, fim: string | null) => `data: ${JSON.stringify({ id: r.id, object: 'chat.completion.chunk', created: 1, model: r.model, choices: [{ index: 0, delta: d, finish_reason: fim }] })}\n\n`;
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(pedaco({ role: 'assistant', content: c.message.content }, null) + pedaco({}, 'stop') + `data: ${JSON.stringify({ id: r.id, object: 'chat.completion.chunk', created: 1, model: r.model, choices: [], usage: r.usage })}\n\ndata: [DONE]\n\n`);
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(r));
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

  test('70 mensagens no histórico: o grafo real registra total 70, enviadas = a janela da poda, cortada; e o prompt do modelo é o mesmo de sem coletor', async () => {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, semearUnidadeDeTeste, SLUG_DA_UNIDADE_DE_TESTE } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    await semearUnidadeDeTeste(prisma);
    await prisma.unit.update({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE }, data: { kommoSubdomain: 'conta-que-nao-existe-e2e', kommoAccessToken: 'token-falso' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });

    const { buildAgentGraph } = await import('../agent/graph.js');
    const { podarHistorico } = await import('../agent/history-window.js');
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
    const { ColetorDoContexto } = await import('../lib/registro-do-contexto.js');
    const { AIMessage, HumanMessage } = await import('@langchain/core/messages');
    instalarGuardaDeRede();

    // 69 falas anteriores + a fala nova do paciente = 70 mensagens no estado do grafo; termina no paciente (a posição 69 é do paciente)
    const historico = Array.from({ length: 70 }, (_, i) => ({ role: (i % 2 === 1 ? 'user' : 'assistant') as 'user' | 'assistant', content: `fala inventada ${i}` }));
    const esperadaNaJanela = podarHistorico(historico.map((m) => (m.role === 'user' ? new HumanMessage(m.content) : new AIMessage(m.content)))).length;
    assert.ok(esperadaNaJanela > 0);

    const gravadas: Array<Record<string, any>> = [];
    const coletor = new ColetorDoContexto({ unitId: unit.id, slug: unit.slug, canal: 'kommo', threadId: 'unit-ci-simulacao-lead-1', traceId: 'trace-e2e' }, { banco: { contextoRegistro: { create: async ({ data }) => void gravadas.push(data) } } });

    // 1) COM o coletor
    const comColetor = await rodarSimulacaoDaClinica(unit, historico, {}, { construirGrafo: (r, u, l, o) => buildAgentGraph(r, u, l, o, coletor), agora: () => Date.now() });
    assert.equal(comColetor.ok, true, JSON.stringify(comColetor));
    await coletor.gravar();
    // 2) SEM o coletor (a main)
    const pedidosAntes = pedidos.length;
    const sem = await rodarSimulacaoDaClinica(unit, historico, {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(sem.ok, true, JSON.stringify(sem));

    const linha = gravadas[0]!;
    const h = (linha.fontes as any[]).find((f) => f.fonte === 'historico_do_checkpoint');
    assert.equal(h.total_disponivel, 70, 'o checkpoint tinha 70 mensagens');
    assert.equal(h.situacao, 'cortada');
    assert.equal(h.detalhe, 'poda_do_historico');
    assert.ok(h.quantidade < 70 && h.quantidade >= 40, `enviadas ${h.quantidade}`);
    assert.equal(h.quantidade, esperadaNaJanela, 'o mesmo número que a poda de produção devolve');
    assert.ok(linha.caracteresTotal > 0, 'o tamanho do prompt foi registrado (unidade de teste não é Anthropic: uma string só)');
    assert.ok(linha.passadas >= 1);
    assert.equal(linha.primeiroTurno, false);
    assert.ok((linha.fontes as any[]).some((f) => f.fonte === 'memoria_do_lead'), 'as fontes do compositor foram anotadas');
    assert.ok(linha.faltas.includes('historico_do_checkpoint'));

    // o que o MODELO recebeu é o mesmo, com e sem coletor (a mesma quantidade de mensagens e o mesmo prompt de sistema, tirando a hora)
    const doComColetor = pedidos[pedidosAntes - 1]!;
    const doSem = pedidos[pedidos.length - 1]!;
    assert.equal(doComColetor.messages.length, doSem.messages.length, 'mesma quantidade de mensagens ao modelo');
    assert.equal(JSON.stringify(doComColetor.messages), JSON.stringify(doSem.messages), 'mesmo conteúdo ao modelo');
  });
}
