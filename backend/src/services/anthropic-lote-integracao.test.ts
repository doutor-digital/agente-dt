process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

// Prova de ponta a ponta com o SDK OFICIAL da Anthropic (batches.create → retrieve → results em JSONL) contra um servidor HTTP falso:
// o que o SDK manda e lê é o contrato real; o que o servidor decide (latência, cache) é o que NÃO se prova aqui.
const llmCallGravadas: Array<Record<string, unknown>> = [];
(globalThis as { __prisma__?: unknown }).__prisma__ = {
  llmCall: {
    create: async (a: { data: Record<string, unknown> }) => {
      llmCallGravadas.push(a.data);
      return {};
    },
  },
  systemLog: { create: async () => ({}) },
};

const { calculateCost, createChatModel, invokeChatModel, recordLlmCall, servicoDaUso } = await import('./openai.service.js');
const { FilaDeLote, fabricaPadrao, lerOpcoesDoLote, trocarFilaDoProcesso } = await import('../lib/anthropic-lote.js');
const { rodarNaSimulacao } = await import('../simulacao/contexto.js');

// ── o servidor falso da Anthropic (só os 4 caminhos do lote) ─────────────────────────────────────

const USO = {
  input_tokens: 2,
  output_tokens: 100,
  cache_read_input_tokens: 60_000,
  cache_creation_input_tokens: 0,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 },
  service_tier: 'standard',
};

interface Estado {
  lotes: Array<{ id: string; itens: Array<{ custom_id: string; params: { messages: Array<{ content: unknown }> } }>; consultas: number }>;
  cabecalhos: Array<Record<string, string | string[] | undefined>>;
}
const estado: Estado = { lotes: [], cabecalhos: [] };

const servidor = http.createServer((req, res) => {
  const partes: Buffer[] = [];
  req.on('data', (c: Buffer) => partes.push(c));
  req.on('end', () => {
    estado.cabecalhos.push(req.headers);
    const url = new URL(req.url ?? '/', 'http://x');
    const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const json = (o: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (req.method === 'POST' && url.pathname === '/v1/messages/batches') {
      const corpo = JSON.parse(Buffer.concat(partes).toString()) as { requests: Estado['lotes'][number]['itens'] };
      const id = `msgbatch_${estado.lotes.length + 1}`;
      estado.lotes.push({ id, itens: corpo.requests, consultas: 0 });
      return json({ id, type: 'message_batch', processing_status: 'in_progress', results_url: null, request_counts: { processing: corpo.requests.length } });
    }
    const m = /^\/v1\/messages\/batches\/([^/]+)(\/results)?$/.exec(url.pathname);
    const lote = m ? estado.lotes.find((l) => l.id === m[1]) : undefined;
    if (!m || !lote) return json({ type: 'error', error: { type: 'not_found_error', message: url.pathname } }, 404);
    if (!m[2]) {
      lote.consultas += 1;
      const pronto = lote.consultas >= 2;
      return json({ id: lote.id, type: 'message_batch', processing_status: pronto ? 'ended' : 'in_progress', results_url: pronto ? `${base}/v1/messages/batches/${lote.id}/results` : null });
    }
    // resultados em JSONL, em ordem INVERSA de propósito
    const linhas = [...lote.itens].reverse().map((i) =>
      JSON.stringify({
        custom_id: i.custom_id,
        result: { type: 'succeeded', message: { id: `msg_${i.custom_id}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5', content: [{ type: 'text', text: `eco:${JSON.stringify(i.params.messages).length}` }], stop_reason: 'end_turn', stop_sequence: null, usage: USO } },
      }),
    );
    res.writeHead(200, { 'content-type': 'application/x-jsonl' });
    res.end(linhas.join('\n') + '\n');
  });
});
await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
after(() => servidor.close());
const BASE = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;

const unidade = { id: 'u1', slug: 'doutor-hernia-teste', llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-teste', anthropicModel: 'claude-sonnet-5', anthropicEffort: null, openaiMaxTokens: 256 } as unknown as Unit;

function novaFila() {
  return new FilaDeLote({
    fabrica: fabricaPadrao({ baseURL: BASE }),
    opcoes: { ...lerOpcoesDoLote({}), janelaMs: 5, janelaMaxMs: 50, pollMs: 5, pollMaxMs: 10 },
  });
}

test('SDK de verdade: createChatModel em simulação com lote cria o lote, lê o JSONL e devolve a resposta certa para cada pedido', async () => {
  const fila = novaFila();
  trocarFilaDoProcesso(fila);
  const falas = ['curta', 'uma fala bem maior que a primeira', 'média'];
  const respostas = await rodarNaSimulacao(
    'teste-lote',
    { leadId: 1, nome: 'x' },
    async () => Promise.all(falas.map((f) => createChatModel(unidade).invoke([new SystemMessage('Você é a Sofia'), new HumanMessage(f)]))),
    { lote: true },
  );
  trocarFilaDoProcesso(null);

  assert.equal(estado.lotes.length, 1, 'três chamadas na mesma janela = UM lote');
  assert.equal(estado.lotes[0]!.itens.length, 3);
  // o eco é o tamanho do que o pedido mandou: cada chamada recebeu o resultado do SEU custom_id, apesar da ordem inversa do JSONL
  const esperado = (f: string) => `eco:${JSON.stringify([{ role: 'user', content: f }]).length}`;
  for (const [i, f] of falas.entries()) assert.equal(respostas[i]!.content, esperado(f));
  assert.equal((respostas[0]!.response_metadata as { usage: { service_tier: string } }).usage.service_tier, 'batch');
  assert.equal(servicoDaUso((respostas[0]!.response_metadata as { usage: { service_tier?: string } }).usage), 'lote');
  assert.ok(estado.cabecalhos.every((h) => h.host?.toString().startsWith('127.0.0.1')), 'nada saiu para a internet: só o servidor falso');
});

test('fora de simulação/lote o createChatModel NÃO usa a fila (o atendimento segue em tempo real)', async () => {
  const antes = estado.lotes.length;
  const fila = novaFila();
  trocarFilaDoProcesso(fila);
  const modelo = createChatModel(unidade) as unknown as { clientOptions: { fetch?: unknown; timeout?: number } };
  trocarFilaDoProcesso(null);
  assert.equal(modelo.clientOptions.fetch, undefined);
  assert.equal(modelo.clientOptions.timeout, 30_000);
  assert.equal(estado.lotes.length, antes);
});

test('em lote o timeout do cliente é o do lote (minutos), não os 30 s do tempo real', async () => {
  const modelo = await rodarNaSimulacao('t', { leadId: 1, nome: 'x' }, async () => createChatModel(unidade), { lote: true });
  const c = modelo as unknown as { clientOptions: { timeout: number; fetch: unknown } };
  assert.ok(c.clientOptions.timeout > 25 * 60_000);
  assert.equal(typeof c.clientOptions.fetch, 'function');
});

test('em lote o cliente NÃO repete depois de TIMEOUT (cobraria o item duas vezes), mas repete o item que o lote devolveu com erro (529/500: não é cobrado); fora do lote, como sempre', async () => {
  const emLote = await rodarNaSimulacao('t', { leadId: 1, nome: 'x' }, async () => createChatModel(unidade), { lote: true });
  const foraDoLote = createChatModel(unidade);
  type Chamador = { caller: { maxRetries: number; call: <T>(f: () => Promise<T>) => Promise<T> } };
  const tentativas = (m: unknown) => (m as Chamador).caller.maxRetries;
  assert.equal(tentativas(emLote), Number(process.env.OPENAI_MAX_RETRIES ?? 1), 'as novas tentativas de sempre seguem valendo');
  assert.equal(tentativas(foraDoLote), Number(process.env.OPENAI_MAX_RETRIES ?? 1));

  // quantas vezes o pedido sai quando ele falha com `erro` em toda tentativa (erros montados à mão, com o NOME que o SDK dá)
  const saidas = async (modelo: unknown, nome: string, status?: number): Promise<number> => {
    let n = 0;
    await (modelo as Chamador).caller
      .call(async () => {
        n += 1;
        throw Object.assign(new Error(nome), { name: nome, ...(status ? { status } : {}) });
      })
      .catch(() => undefined);
    return n;
  };
  const comRepeticao = Number(process.env.OPENAI_MAX_RETRIES ?? 1) + 1; // o pedido + as novas tentativas configuradas
  assert.equal(await saidas(emLote, 'InternalServerError', 529), comRepeticao, 'item do lote com erro 529: o cliente refaz uma vez, como antes do lote');
  assert.equal(await saidas(emLote, 'APIConnectionTimeoutError'), 1, 'timeout em lote: NÃO refaz (o item pode estar rodando no lote e seria cobrado de novo)');
  assert.equal(await saidas(emLote, 'APIUserAbortError'), 1);
  assert.equal(await saidas(emLote, 'APIConnectionError'), comRepeticao, 'queda de conexão em lote repete de propósito (decisão registrada em `ERROS_QUE_NAO_REPETEM_EM_LOTE`)');
  assert.equal(await saidas(foraDoLote, 'APIConnectionTimeoutError'), comRepeticao, 'fora do lote o timeout repete como sempre');
  assert.equal(await saidas(foraDoLote, 'InternalServerError', 529), comRepeticao);
});

test('em lote, com o ChatAnthropic de verdade (a cópia do SDK dele): timeout NÃO manda o pedido de novo; item com erro 529 manda uma vez mais', async () => {
  const { pararDepoisDeTimeoutEmLote } = await import('./openai.service.js');
  const { ChatAnthropic } = await import('@langchain/anthropic');
  const chamadas = async (travar: boolean): Promise<number> => {
    let n = 0;
    const modelo = new ChatAnthropic({
      apiKey: 'sk-ant-teste',
      model: 'claude-sonnet-5',
      maxRetries: 1,
      onFailedAttempt: pararDepoisDeTimeoutEmLote,
      clientOptions: {
        timeout: 40,
        fetch: (async (_url: unknown, init?: RequestInit) => {
          n += 1;
          if (!travar) return new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'cheio' } }), { status: 529, headers: { 'content-type': 'application/json' } });
          return new Promise<Response>((_ok, no) => init?.signal?.addEventListener('abort', () => no(new DOMException('abortado', 'AbortError')), { once: true }));
        }) as typeof fetch,
      },
    });
    await modelo.invoke([new HumanMessage('oi')]).catch(() => undefined);
    return n;
  };
  assert.equal(await chamadas(true), 1, 'estourou o prazo do cliente: o pedido sai UMA vez');
  assert.equal(await chamadas(false), 2, 'o lote devolveu 529 (item sem cobrança): uma nova tentativa, como antes');
});

// ── o custo ──────────────────────────────────────────────────────────────────────────────────────

test('calculateCost: lote custa EXATAMENTE metade (entrada, saída, leitura e gravação de cache); tempo real não muda', () => {
  const args = ['claude-sonnet-5', 66_000, 300, 60_000, 1_000, 5_000] as const;
  const cheio = calculateCost(...args);
  assert.ok(cheio > 0);
  assert.equal(calculateCost(...args, 'lote'), Math.round((cheio / 2) * 1e6) / 1e6);
  assert.equal(calculateCost(...args, 'padrao'), cheio);
  assert.equal(calculateCost('claude-sonnet-5', 1_000_000, 0, 0, 0, 0, 'lote'), 1, 'US$ 2/MTok de entrada vira US$ 1 em lote');
});

test('invokeChatModel + recordLlmCall: a chamada de lote grava metade do custo e o provedor «simulador:anthropic:lote»', async () => {
  llmCallGravadas.length = 0;
  const fila = novaFila();
  trocarFilaDoProcesso(fila);
  await rodarNaSimulacao(
    'teste-lote',
    { leadId: 1, nome: 'x' },
    async () => {
      const modelo = createChatModel(unidade);
      await invokeChatModel({ model: modelo as never, messages: [new HumanMessage('oi')], unitId: 'u1', traceId: null, modelName: 'claude-sonnet-5', provider: 'anthropic' });
    },
    { lote: true },
  );
  trocarFilaDoProcesso(null);
  await new Promise((r) => setImmediate(r));

  assert.equal(llmCallGravadas.length, 1);
  const g = llmCallGravadas[0]!;
  assert.equal(g.provider, 'simulador:anthropic:lote');
  assert.ok(String(g.provider).startsWith('simulador:'), 'os filtros `NOT LIKE simulador:%` (saúde, taxa de erro, vigia) continuam excluindo o lote');
  // 2 tokens de entrada + 60 000 lidos do cache + 100 de saída, a US$ 2/10 por MTok, com leitura a 0,1×, pela metade
  const cheio = calculateCost('claude-sonnet-5', 60_002, 100, 60_000, 0, 0);
  assert.equal(Number(g.costUsd), Math.round((cheio / 2) * 1e6) / 1e6);
});

test('chamada em tempo real dentro da simulação continua «simulador:anthropic» a preço cheio (só o que passou pela fila é metade)', async () => {
  llmCallGravadas.length = 0;
  await rodarNaSimulacao('t', { leadId: 1, nome: 'x' }, async () => {
    await recordLlmCall({ unitId: 'u1', traceId: null, provider: 'anthropic', model: 'claude-sonnet-5', promptTokens: 1_000_000, completionTokens: 0, latencyMs: 1 });
  });
  assert.equal(llmCallGravadas[0]!.provider, 'simulador:anthropic');
  assert.equal(Number(llmCallGravadas[0]!.costUsd), 2);
  llmCallGravadas.length = 0;
  await recordLlmCall({ unitId: 'u1', traceId: 't', provider: 'anthropic', model: 'claude-sonnet-5', promptTokens: 1_000_000, completionTokens: 0, latencyMs: 1, servico: 'lote' });
  assert.equal(llmCallGravadas[0]!.provider, 'anthropic:lote');
  assert.equal(Number(llmCallGravadas[0]!.costUsd), 1);
});
