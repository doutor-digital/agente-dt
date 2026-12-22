import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClienteDeLote, ItemDoResultado, ResultadoDoItem } from './anthropic-lote.js';

// O logger grava no banco: um prisma falso evita tentar conexão (e o ruído de erro) nos avisos que a fila emite de propósito.
(globalThis as { __prisma__?: unknown }).__prisma__ = { systemLog: { create: async () => ({}) } };

const {
  ativarLoteNoProcessoSeConfigurado,
  criarFetchEmLote,
  desativarLoteNoProcesso,
  FilaDeLote,
  lerOpcoesDoLote,
  lerPedidoEmLote,
  loteAtivoAgora,
  prazoDoClienteEmLoteMs,
  prazosCurtosParaLote,
  prefixoDoCache,
} = await import('./anthropic-lote.js');
const { rodarNaSimulacao } = await import('../simulacao/contexto.js');

// ── um «servidor de lote» em memória: o mesmo contrato do SDK, sem rede ────────────────────────────

interface Comportamento {
  /** O que devolver para cada item. Padrão: sucesso que repete o texto do paciente (para provar o casamento pelo custom_id). */
  resultado?: (customId: string, params: Record<string, unknown>) => ResultadoDoItem;
  /** Quantas consultas até `ended`. */
  consultasAteTerminar?: number;
  nuncaTermina?: boolean;
  falharAoCriar?: boolean;
  falharResultados?: boolean;
  ordemInversa?: boolean;
  /** `consultar` só responde quando o portão abrir (simula um lote lento). */
  portao?: Promise<void>;
}

function textoDoPedido(params: Record<string, unknown>): string {
  const m = (params.messages as Array<{ content: string }>)[0]!;
  return m.content;
}

function sucesso(texto: string, uso: Record<string, unknown> = {}): ResultadoDoItem {
  return {
    type: 'succeeded',
    message: {
      id: 'msg_x',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-5',
      content: [{ type: 'text', text: texto }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 2, output_tokens: 5, ...uso },
    },
  };
}

function servidor(comp: Comportamento = {}) {
  const lotes: Array<{ id: string; itens: Array<{ custom_id: string; params: Record<string, unknown> }> }> = [];
  const cancelados: string[] = [];
  const consultas = new Map<string, number>();
  const fechados = new Set<string>();
  const cliente: ClienteDeLote = {
    criar: async (itens) => {
      if (comp.falharAoCriar) throw new Error('500 do servidor');
      const id = `lote_${lotes.length + 1}`;
      lotes.push({ id, itens });
      return { id };
    },
    consultar: async (id) => {
      await comp.portao;
      const n = (consultas.get(id) ?? 0) + 1;
      consultas.set(id, n);
      const pronto = !comp.nuncaTermina && n > (comp.consultasAteTerminar ?? 1);
      if (pronto) fechados.add(id);
      return { processing_status: pronto ? 'ended' : 'in_progress' };
    },
    resultados: async (id) => {
      if (comp.falharResultados || !fechados.has(id)) throw new Error('results_url indisponível (o lote não fechou)');
      const lote = lotes.find((l) => l.id === id)!;
      const itens: ItemDoResultado[] = lote.itens.map((i) => ({
        custom_id: i.custom_id,
        result: comp.resultado ? comp.resultado(i.custom_id, i.params) : sucesso(`resp:${textoDoPedido(i.params)}`),
      }));
      if (comp.ordemInversa) itens.reverse();
      return (async function* () {
        for (const i of itens) yield i;
      })();
    },
    cancelar: async (id) => {
      cancelados.push(id);
    },
  };
  return { cliente, lotes, cancelados };
}

function fila(srv: ReturnType<typeof servidor>, opcoes: Parameters<typeof lerOpcoesDoLote>[0] = {}, extra: Partial<ReturnType<typeof lerOpcoesDoLote>> = {}) {
  return new FilaDeLote({
    fabrica: () => srv.cliente,
    opcoes: { ...lerOpcoesDoLote(opcoes), janelaMs: 5, janelaMaxMs: 50, pollMs: 1, pollMaxMs: 2, ...extra },
    esperar: () => new Promise((ok) => setImmediate(ok)),
  });
}

const URL_MENSAGENS = 'https://api.anthropic.com/v1/messages';

function pedido(f: InstanceType<typeof FilaDeLote>, texto: string, o: { chave?: string; system?: unknown; extra?: Record<string, unknown>; headers?: Record<string, string>; signal?: AbortSignal; fetchReal?: typeof fetch } = {}) {
  const corpo = { model: 'claude-sonnet-5', max_tokens: 100, ...(o.system !== undefined ? { system: o.system } : {}), messages: [{ role: 'user', content: texto }], ...o.extra };
  const real = o.fetchReal ?? (async () => new Response(JSON.stringify({ tempoReal: true, texto }), { status: 200 }));
  return f.pedir(
    URL_MENSAGENS,
    { method: 'POST', headers: { authorization: `Bearer ${o.chave ?? 'sk-a'}`, 'content-type': 'application/json', ...o.headers }, body: JSON.stringify(corpo), ...(o.signal ? { signal: o.signal } : {}) },
    real,
  );
}

async function texto(r: Response): Promise<string> {
  const j = (await r.json()) as { content?: Array<{ text: string }>; tempoReal?: boolean; texto?: string };
  return j.tempoReal ? `TEMPO-REAL:${j.texto}` : j.content![0]!.text;
}

const SISTEMA_COM_CACHE = [{ type: 'text', text: 'Você é a Sofia', cache_control: { type: 'ephemeral', ttl: '1h' } }];

// ── casamento, marcador, janela ───────────────────────────────────────────────────────────────────

test('casa cada resposta pelo custom_id mesmo quando a API devolve em ordem trocada', async () => {
  const srv = servidor({ ordemInversa: true });
  const f = fila(srv);
  const rs = await Promise.all(['um', 'dois', 'tres'].map((t) => pedido(f, t)));
  assert.deepEqual(await Promise.all(rs.map(texto)), ['resp:um', 'resp:dois', 'resp:tres']);
  assert.equal(srv.lotes.length, 1, 'os três chegaram na mesma janela: UM lote');
  assert.deepEqual(srv.lotes[0]!.itens.map((i) => i.custom_id), ['r1', 'r2', 'r3']);
});

test('a resposta volta marcada como lote (usage.service_tier = batch) — é por aí que o custo sai pela metade', async () => {
  const srv = servidor({ resultado: () => sucesso('ok', { service_tier: 'standard', cache_read_input_tokens: 10 }) });
  const f = fila(srv);
  const r = await pedido(f, 'oi');
  assert.equal(r.status, 200);
  const j = (await r.json()) as { usage: Record<string, unknown> };
  assert.equal(j.usage.service_tier, 'batch');
  assert.equal(j.usage.cache_read_input_tokens, 10, 'o resto do uso passa intacto');
});

test('o corpo vai ao lote como está (sem `stream`) e a chave de API separa os lotes', async () => {
  const srv = servidor();
  const f = fila(srv);
  await Promise.all([pedido(f, 'a', { chave: 'sk-1', extra: { stream: false, temperature: 0 } }), pedido(f, 'b', { chave: 'sk-2' })]);
  assert.equal(srv.lotes.length, 2, 'cada chave é um lote');
  const p = srv.lotes.flatMap((l) => l.itens).find((i) => textoDoPedido(i.params) === 'a')!.params;
  assert.equal('stream' in p, false);
  assert.equal(p.temperature, 0);
  assert.equal(p.model, 'claude-sonnet-5');
});

test('a chave de API vem de authorization: Bearer ou de x-api-key; sem chave, sem lote', () => {
  const base = { method: 'POST', body: JSON.stringify({ model: 'm', max_tokens: 1, messages: [] }) };
  assert.equal(lerPedidoEmLote(URL_MENSAGENS, { ...base, headers: { authorization: 'Bearer sk-x' } })?.chaveDeApi, 'sk-x');
  assert.equal(lerPedidoEmLote(URL_MENSAGENS, { ...base, headers: { 'x-api-key': 'sk-y' } })?.chaveDeApi, 'sk-y');
  assert.equal(lerPedidoEmLote(URL_MENSAGENS, { ...base, headers: {} }), null);
});

// ── o que NÃO vai em lote ─────────────────────────────────────────────────────────────────────────

test('streaming, beta, speed, fallbacks, GET e outros caminhos seguem em tempo real, sem criar lote', async () => {
  const srv = servidor();
  const f = fila(srv);
  const casos: Array<Parameters<typeof pedido>[2]> = [{ extra: { stream: true } }, { headers: { 'anthropic-beta': 'x-2026' } }, { extra: { speed: 'fast' } }, { extra: { fallbacks: 'default' } }, { extra: { max_tokens: 0 } }];
  for (const c of casos) assert.equal(await texto(await pedido(f, 'oi', c)), 'TEMPO-REAL:oi');
  const real = async () => new Response('{"tempoReal":true,"texto":"x"}');
  await f.pedir('https://api.anthropic.com/v1/models', { method: 'GET' }, real);
  await f.pedir('https://api.anthropic.com/v1/messages/count_tokens', { method: 'POST', body: '{}', headers: { authorization: 'Bearer k' } }, real);
  assert.equal(srv.lotes.length, 0);
});

test('criarFetchEmLote: o fetch que o SDK usa leva /v1/messages para a fila e o resto para o fetch de verdade', async () => {
  const srv = servidor();
  const f = fila(srv);
  const chamadasReais: string[] = [];
  const fetchReal = (async (u: string) => {
    chamadasReais.push((u as unknown) instanceof Request ? (u as unknown as Request).url : String(u));
    return new Response('{}');
  }) as unknown as typeof fetch;
  const meuFetch = criarFetchEmLote(f, fetchReal);
  const r = await meuFetch(URL_MENSAGENS, { method: 'POST', headers: { authorization: 'Bearer k' }, body: JSON.stringify({ model: 'm', max_tokens: 5, messages: [{ role: 'user', content: 'oi' }] }) });
  assert.equal(await texto(r), 'resp:oi');
  await meuFetch('https://api.anthropic.com/v1/models');
  await meuFetch(new Request(URL_MENSAGENS, { method: 'POST', body: '{}' })); // um Request pronto não dá para ler sem consumir o corpo: tempo real
  assert.deepEqual(chamadasReais, ['https://api.anthropic.com/v1/models', URL_MENSAGENS]);
});

// ── cache: o primer ───────────────────────────────────────────────────────────────────────────────

test('prefixoDoCache: mesmo prefixo = mesma marca; chave, modelo ou system diferentes = outra; sem cache_control = null', () => {
  const p = { model: 'm', system: SISTEMA_COM_CACHE, tools: [{ name: 't' }] };
  assert.equal(prefixoDoCache('k', p), prefixoDoCache('k', { ...p, messages: [{ role: 'user', content: 'qualquer' }] }));
  assert.notEqual(prefixoDoCache('k', p), prefixoDoCache('outra', p));
  assert.notEqual(prefixoDoCache('k', p), prefixoDoCache('k', { ...p, model: 'n' }));
  assert.notEqual(prefixoDoCache('k', p), prefixoDoCache('k', { ...p, system: [{ type: 'text', text: 'outro', cache_control: { type: 'ephemeral' } }] }));
  assert.equal(prefixoDoCache('k', { model: 'm', system: 'sem cache' }), null);
});

test('prefixoDoCache: o bloco DINÂMICO depois da marca (data, status, horários) não entra no prefixo — senão cada turno viraria um primer', () => {
  const comDinamico = (texto: string) => ({ model: 'm', system: [...SISTEMA_COM_CACHE, { type: 'text', text: texto }] });
  assert.equal(prefixoDoCache('k', comDinamico('hoje é segunda, 22/12 09:00')), prefixoDoCache('k', comDinamico('hoje é terça, 23/12 10:30')));
  assert.notEqual(prefixoDoCache('k', comDinamico('x')), prefixoDoCache('k', { model: 'm', system: [{ ...SISTEMA_COM_CACHE[0]!, text: 'outro prompt fixo' }, { type: 'text', text: 'x' }] }));
  // marca só nas ferramentas: o system não faz parte do prefixo
  const f = (system: string) => ({ model: 'm', tools: [{ name: 't', cache_control: { type: 'ephemeral' } }], system });
  assert.equal(prefixoDoCache('k', f('a')), prefixoDoCache('k', f('b')));
});

test('exceção inesperada dentro da fila não deixa ninguém pendurado: o pedido segue em tempo real', async () => {
  const srv = servidor();
  const f = new FilaDeLote({
    fabrica: () => {
      throw new Error('fábrica quebrou');
    },
    opcoes: { ...lerOpcoesDoLote({}), janelaMs: 5, janelaMaxMs: 50, pollMs: 1, pollMaxMs: 2 },
    esperar: () => new Promise((ok) => setImmediate(ok)),
  });
  void srv;
  assert.equal(await texto(await pedido(f, 'a')), 'TEMPO-REAL:a');
});

test('primer abortado por quem pediu (antes de o lote voltar): o prefixo NÃO fica marcado como «falhou»; o lote que já saiu ainda o esquenta', async () => {
  let abrir: () => void = () => undefined;
  const srv = servidor({ portao: new Promise<void>((ok) => (abrir = ok)) });
  const f = fila(srv);
  const ac = new AbortController();
  const desistente = pedido(f, 'a', { system: SISTEMA_COM_CACHE, signal: ac.signal });
  await new Promise((r) => setTimeout(r, 40)); // o lote do primer já saiu e está parado no portão
  ac.abort();
  await assert.rejects(desistente, (e: Error) => e.name === 'AbortError');
  abrir();
  await f.drenar();
  const antes = srv.lotes.length;
  await Promise.all(['b', 'c'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  // o lote do primer terminou com sucesso (o aborto só soltou quem esperava): prefixo quente, b e c vão JUNTOS, sem outro primer
  assert.equal(srv.lotes.length - antes, 1);
});

test('PRIMER: o 1º pedido de um prefixo frio vai sozinho; os irmãos só saem depois, para LER o cache (senão cada um o regravaria)', async () => {
  const srv = servidor();
  const f = fila(srv);
  const rs = await Promise.all(['a', 'b', 'c', 'd'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  assert.deepEqual(await Promise.all(rs.map(texto)), ['resp:a', 'resp:b', 'resp:c', 'resp:d']);
  assert.equal(srv.lotes.length, 2);
  assert.deepEqual(srv.lotes[0]!.itens.map((i) => textoDoPedido(i.params)), ['a'], 'o primer vai só');
  assert.deepEqual(srv.lotes[1]!.itens.map((i) => textoDoPedido(i.params)), ['b', 'c', 'd']);
  // prefixo agora quente: o próximo pedido não espera primer
  await pedido(f, 'e', { system: SISTEMA_COM_CACHE });
  assert.equal(srv.lotes.length, 3);
});

test('o primer ainda está em andamento quando chega OUTRO pedido do mesmo prefixo (outra janela): ele espera o primer, não grava de novo', async () => {
  let abrir: () => void = () => undefined;
  const srv = servidor({ portao: new Promise<void>((ok) => (abrir = ok)) });
  const f = fila(srv);
  const primeiro = pedido(f, 'a', { system: SISTEMA_COM_CACHE });
  await new Promise((r) => setTimeout(r, 40)); // passou da janela: o lote do primer já foi criado e está «em andamento»
  assert.equal(srv.lotes.length, 1);
  const retardatario = pedido(f, 'b', { system: SISTEMA_COM_CACHE });
  await new Promise((r) => setTimeout(r, 40)); // o retardatário já passou pela própria janela e NÃO virou outro primer
  assert.equal(srv.lotes.length, 1, 'o retardatário não vai ao ar enquanto o primer não termina');
  abrir();
  assert.deepEqual(await Promise.all([primeiro, retardatario].map(async (p) => texto(await p))), ['resp:a', 'resp:b']);
  assert.equal(srv.lotes.length, 2);
  assert.deepEqual(srv.lotes[1]!.itens.map((i) => textoDoPedido(i.params)), ['b']);
});

test('prefixos diferentes têm um primer cada, no MESMO lote; pedido sem cache_control não espera ninguém', async () => {
  const srv = servidor();
  const f = fila(srv);
  const outro = [{ type: 'text', text: 'Você é a Sara', cache_control: { type: 'ephemeral', ttl: '1h' } }];
  await Promise.all([pedido(f, 'a1', { system: SISTEMA_COM_CACHE }), pedido(f, 'a2', { system: SISTEMA_COM_CACHE }), pedido(f, 'b1', { system: outro }), pedido(f, 'sem', { system: 'sem cache' })]);
  assert.deepEqual(srv.lotes[0]!.itens.map((i) => textoDoPedido(i.params)).sort(), ['a1', 'b1', 'sem']);
  assert.deepEqual(srv.lotes[1]!.itens.map((i) => textoDoPedido(i.params)), ['a2']);
});

test('se o primer falha, os irmãos saem JUNTOS (sem repetir um primer por rodada)', async () => {
  const srv = servidor({ resultado: (_id, p) => (textoDoPedido(p) === 'a' ? { type: 'errored', error: { error: { type: 'overloaded_error', message: 'cheio' } } } : sucesso(`resp:${textoDoPedido(p)}`)) });
  const f = fila(srv);
  const rs = await Promise.all(['a', 'b', 'c', 'd'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  assert.equal(rs[0]!.status, 529);
  assert.deepEqual(await Promise.all(rs.slice(1).map(texto)), ['resp:b', 'resp:c', 'resp:d']);
  assert.equal(srv.lotes.length, 2, 'primer + todos os irmãos de uma vez');
});

test('aquecer desligado (ANTHROPIC_LOTE_AQUECER=0): tudo sai no mesmo lote', async () => {
  const srv = servidor();
  const f = fila(srv, { ANTHROPIC_LOTE_AQUECER: '0' }, { aquecer: false });
  await Promise.all(['a', 'b', 'c'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  assert.equal(srv.lotes.length, 1);
});

// ── falhas: nada fica pendurado ───────────────────────────────────────────────────────────────────

test('item com erro volta como Response de erro com o status certo (o SDK lança o erro tipado e refaz se for 5xx)', async () => {
  const srv = servidor({ resultado: (_id, p) => (textoDoPedido(p) === 'ruim' ? { type: 'errored', error: { error: { type: 'invalid_request_error', message: 'max_tokens' } } } : sucesso('ok')) });
  const f = fila(srv);
  const [ruim, bom] = await Promise.all([pedido(f, 'ruim'), pedido(f, 'bom')]);
  assert.equal(ruim.status, 400);
  assert.deepEqual(await ruim.json(), { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens' } });
  assert.equal(bom.status, 200);
});

test('item expirado ou cancelado cai para tempo real; o resto do lote segue', async () => {
  const srv = servidor({ resultado: (_id, p) => (textoDoPedido(p) === 'x' ? { type: 'expired' } : textoDoPedido(p) === 'y' ? { type: 'canceled' } : sucesso('ok')) });
  const f = fila(srv);
  const rs = await Promise.all([pedido(f, 'x'), pedido(f, 'y'), pedido(f, 'z')]);
  assert.deepEqual(await Promise.all(rs.map(texto)), ['TEMPO-REAL:x', 'TEMPO-REAL:y', 'ok']);
});

test('não consegue criar o lote: tudo em tempo real, ninguém fica esperando', async () => {
  const srv = servidor({ falharAoCriar: true });
  const f = fila(srv);
  const rs = await Promise.all([pedido(f, 'a'), pedido(f, 'b')]);
  assert.deepEqual(await Promise.all(rs.map(texto)), ['TEMPO-REAL:a', 'TEMPO-REAL:b']);
});

test('estourou o prazo: cancela o lote e manda o que sobrou em tempo real (o teste não fica pendurado)', async () => {
  const srv = servidor({ nuncaTermina: true });
  let agora = 0;
  const f = new FilaDeLote({
    fabrica: () => srv.cliente,
    opcoes: { ...lerOpcoesDoLote({}), janelaMs: 1, janelaMaxMs: 5, pollMs: 1, pollMaxMs: 1, prazoMs: 100, esperaDoCancelamentoMs: 50 },
    agora: () => agora,
    esperar: async () => {
      agora += 40; // cada espera «passa» 40 ms: o prazo (100) estoura na 3ª consulta e a espera do cancelamento (50) na 5ª
    },
  });
  const rs = await Promise.all([pedido(f, 'a'), pedido(f, 'b')]);
  assert.deepEqual(await Promise.all(rs.map(texto)), ['TEMPO-REAL:a', 'TEMPO-REAL:b']);
  assert.deepEqual(srv.cancelados, ['lote_1']);
});

test('falha ao ler os resultados: o que não chegou segue em tempo real', async () => {
  const srv = servidor({ falharResultados: true });
  const f = fila(srv);
  assert.equal(await texto(await pedido(f, 'a')), 'TEMPO-REAL:a');
  assert.deepEqual(srv.cancelados, [], 'o lote já tinha fechado: nada a cancelar');
});

test('o primer que falhou não vale para sempre: depois da validade do cache o próximo pedido tenta esquentar de novo', async () => {
  const srv = servidor({ resultado: (_id, p) => (textoDoPedido(p) === 'a' ? { type: 'errored', error: { error: { type: 'overloaded_error' } } } : sucesso(`resp:${textoDoPedido(p)}`)) });
  let agora = 1_000;
  const f = new FilaDeLote({
    fabrica: () => srv.cliente,
    opcoes: { ...lerOpcoesDoLote({}), janelaMs: 5, janelaMaxMs: 50, pollMs: 1, pollMaxMs: 2, validadeDoCacheMs: 10_000 },
    agora: () => agora,
    esperar: () => new Promise((ok) => setImmediate(ok)),
  });
  await Promise.all(['a', 'b'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  await f.drenar(); // o relógio só anda depois de a fila anotar o que aprendeu
  const antes = srv.lotes.length;
  agora += 20_000; // passou a validade
  await Promise.all(['c', 'd'].map((t) => pedido(f, t, { system: SISTEMA_COM_CACHE })));
  assert.deepEqual(srv.lotes[antes]!.itens.map((i) => textoDoPedido(i.params)), ['c'], 'voltou a mandar um primer sozinho');
});

test('falha ao acompanhar (consultas caindo): cancela, ESPERA o lote fechar e colhe o que terminou ANTES de mandar o resto para tempo real', async () => {
  const srv = servidor({ resultado: (_id, p) => (textoDoPedido(p) === 'terminou' ? sucesso('do-lote') : { type: 'canceled' }) });
  let consultas = 0;
  const original = srv.cliente.consultar;
  srv.cliente.consultar = async (id) => {
    consultas += 1;
    if (consultas <= 5) throw new Error('rede caiu'); // 5 falhas seguidas derrubam o acompanhamento
    return original(id);
  };
  const f = fila(srv, {}, { esperaDoCancelamentoMs: 60_000 });
  const rs = await Promise.all([pedido(f, 'terminou'), pedido(f, 'nao-terminou')]);
  assert.deepEqual(await Promise.all(rs.map(texto)), ['do-lote', 'TEMPO-REAL:nao-terminou'], 'o que o lote já tinha entregue NÃO vai de novo em tempo real');
  assert.deepEqual(srv.cancelados, ['lote_1']);
});

test('quem desiste (sinal abortado) é solto na hora; os outros do lote seguem', async () => {
  const srv = servidor();
  const f = fila(srv);
  const ac = new AbortController();
  const desistente = pedido(f, 'a', { signal: ac.signal });
  const fica = pedido(f, 'b');
  ac.abort();
  await assert.rejects(desistente, (e: Error) => e.name === 'AbortError');
  assert.equal(await texto(await fica), 'resp:b');
  await assert.rejects(pedido(f, 'c', { signal: ac.signal }), (e: Error) => e.name === 'AbortError', 'sinal já abortado nem entra na fila');
});

test('drenar espera os lotes em andamento (fim de script)', async () => {
  const srv = servidor({ consultasAteTerminar: 3 });
  const f = fila(srv);
  const p = pedido(f, 'a');
  await f.drenar();
  assert.equal(await texto(await p), 'resp:a');
});

// ── quando liga ───────────────────────────────────────────────────────────────────────────────────

test('lote só liga dentro de simulação que pediu, ou em processo declarado de teste; variável sozinha não liga o atendimento', async () => {
  desativarLoteNoProcesso();
  assert.equal(loteAtivoAgora(), false);
  assert.equal(ativarLoteNoProcessoSeConfigurado({ ANTHROPIC_LOTE: 'true' }), false, 'só o valor «1»');
  assert.equal(loteAtivoAgora(), false);
  assert.equal(await rodarNaSimulacao('t', { leadId: 1, nome: 'x' }, async () => loteAtivoAgora()), false, 'simulação sem lote: tempo real');
  assert.equal(await rodarNaSimulacao('t', { leadId: 1, nome: 'x' }, async () => loteAtivoAgora(), { lote: true }), true);
  assert.equal(ativarLoteNoProcessoSeConfigurado({ ANTHROPIC_LOTE: '1' }), true);
  assert.equal(loteAtivoAgora(), true);
  desativarLoteNoProcesso();
  assert.equal(loteAtivoAgora(), false);
});

test('prazos do grafo curtos demais para esperar um lote são apontados pelo nome', () => {
  const minimo = prazoDoClienteEmLoteMs();
  assert.ok(minimo > 2 * 25 * 60_000, 'cobre o lote do primer E o do irmão');
  assert.deepEqual(prazosCurtosParaLote({ A: minimo, B: 35_000, C: minimo + 1, D: 0, E: Number.NaN }), ['B', 'D', 'E']);
});

test('lerOpcoesDoLote: padrões e variáveis (valor inválido volta ao padrão)', () => {
  assert.equal(lerOpcoesDoLote({}).aquecer, true);
  assert.equal(lerOpcoesDoLote({ ANTHROPIC_LOTE_AQUECER: '0' }).aquecer, false);
  assert.equal(lerOpcoesDoLote({ ANTHROPIC_LOTE_PRAZO_MS: '60000' }).prazoMs, 60_000);
  assert.equal(lerOpcoesDoLote({ ANTHROPIC_LOTE_PRAZO_MS: 'abc' }).prazoMs, 25 * 60_000);
});
