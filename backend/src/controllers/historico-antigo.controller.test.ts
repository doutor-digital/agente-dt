/**
 * `GET /api/public/historico/conversa`: só quem é do CRM e vê a conversa recebe o histórico; o telefone vem da conversa (nunca do pedido); o corte é a 1ª mensagem do Atende;
 * nada vai ao Chatwoot (só leitura). Dado INVENTADO; o Chatwoot e o banco são falsos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_HISTORICO_ANTIGO = '1'; // nasce desligado em produção; os testes ligam
process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const cw = { conversa: {} as Record<string, unknown>, mensagens: [] as unknown[], conversasDoContato: [] as unknown[], mensagensPorConversa: {} as Record<number, unknown[]>, statusPorConversa: {} as Record<number, number>, consultasDoContato: 0, metodos: [] as string[], consultasDeMensagens: 0, conversaStatus: 200, mensagensStatus: 200 };
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  cw.metodos.push(init?.method ?? 'GET');
  if (u.endsWith('/api/v1/profile')) {
    return headers['access-token'] === 'bom' ? new Response(JSON.stringify({ id: 7, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 1, role: 'agent' }] }), { status: 200 }) : new Response('{}', { status: 401 });
  }
  if (/\/contacts\/\d+\/conversations/.test(u)) {
    cw.consultasDoContato++;
    return new Response(JSON.stringify({ payload: cw.conversasDoContato }), { status: 200 });
  }
  const conv = u.match(/\/conversations\/(\d+)(\/[a-z_]+)?(\?|$)/);
  if (conv) {
    if (conv[2] === '/messages') {
      cw.consultasDeMensagens++;
      assert.match(u, /after=0/, 'o corte pede as mais antigas');
      return new Response(JSON.stringify({ payload: cw.mensagensPorConversa[Number(conv[1])] ?? cw.mensagens }), { status: cw.statusPorConversa[Number(conv[1])] ?? cw.mensagensStatus });
    }
    return new Response(JSON.stringify(cw.conversa), { status: cw.conversaStatus });
  }
  return new Response(JSON.stringify({ payload: [] }), { status: 200 });
}) as typeof fetch;

const { historicoConversaHandler, portaDoHistorico, primeiraMensagem, _esquecerCortes, historicoAntigoLigado } = await import('./historico-antigo.controller.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');

const BOM = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };
function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; }, type() { return r; }, set() { return r; }, send(c: unknown) { r.corpo = c; return r; } };
  return r;
}
const req = (query: Record<string, string>, login: Record<string, string> = BOM) => ({ body: {}, query, params: {}, ip: '1.1.1.1', get: (n: string) => login[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const conversa = (canal = 'Channel::Whatsapp', telefone: string | null = '+5511999990001') => ({ id: 31, inbox_id: 3, status: 'open', labels: [], custom_attributes: {}, additional_attributes: {}, meta: { channel: canal, sender: { id: 77, name: 'Maria', phone_number: telefone } } });
const nativa = (id: number, quando: number, tipo = 0) => ({ id, created_at: quando, message_type: tipo });

const linha = (id: string, horas: number, extra: object = {}) => ({ fonte: 'kapso' as const, idExterno: id, foneChave: '5511999990001', enviadaEm: new Date(Date.UTC(2026, 10, 1) + horas * 3600_000), autor: 'paciente' as const, tipo: 'texto' as const, texto: `t-${id}`, detalhe: null, ...extra });
const CORTE = Math.floor((Date.UTC(2026, 10, 1) + 10 * 3600_000) / 1000); // 10 h depois da base
let consultas: Array<[number, string]> = [];
function preparar(c: Record<string, unknown> = conversa(), linhas = [linha('a', 1), linha('b', 2, { autor: 'equipe' }), linha('c', 12)]) {
  _esquecerSessoesConferidas();
  _esquecerCortes();
  cw.conversa = c;
  cw.mensagens = [nativa(900, CORTE + 60), nativa(901, CORTE), nativa(902, CORTE - 1, 2)];
  cw.metodos = [];
  cw.conversasDoContato = [];
  cw.mensagensPorConversa = {};
  cw.statusPorConversa = {};
  cw.consultasDoContato = 0;
  cw.consultasDeMensagens = 0;
  cw.conversaStatus = 200;
  cw.mensagensStatus = 200;
  consultas = [];
  portaDoHistorico.unidadeDaCaixa = (caixa) => (caixa === 3 ? 'clinica-a' : undefined);
  portaDoHistorico.caixasDaUnidade = () => [3, 10];
  portaDoHistorico.linhas = async (conta, unidade, chave) => {
    consultas.push([conta, `${unidade}/${chave}`]);
    return linhas;
  };
}

test('sem o login do CRM: 401, e nada é consultado no banco', async () => {
  preparar();
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }, {}), asRes(r));
  assert.equal(r.codigo, 401);
  assert.deepEqual(consultas, []);
});

test('login que o Chatwoot recusa: 401; conta de que a pessoa não é membro: 403', async () => {
  preparar();
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }, { ...BOM, 'x-cw-token': 'ruim' }), asRes(r));
  assert.equal(r.codigo, 401);
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31', conta: '2' }), asRes(r2));
  assert.ok([400, 403].includes(r2.codigo), String(r2.codigo));
  assert.deepEqual(consultas, []);
});

test('conversa que o Chatwoot não mostra para a pessoa: 404, e o banco nem é consultado', async () => {
  preparar();
  cw.conversaStatus = 404;
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 404);
  assert.deepEqual(consultas, []);
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: 'abc' }), asRes(r2));
  assert.equal(r2.codigo, 400);
});

test('o telefone vem da CONVERSA (chave da conta + telefone), e um telefone no pedido é ignorado', async () => {
  preparar();
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31', telefone: '5599888887777', fone: '5599888887777' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(consultas, [[1, 'clinica-a/5511999990001']]);
});

test('devolve só o que veio ANTES da 1ª mensagem do Atende, sem telefone nem id, sem cache e só leitura (nenhuma escrita no Chatwoot)', async () => {
  preparar();
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.mensagens.map((m: { texto: string }) => m.texto), ['t-a', 't-b'], 'a «c» (12 h) é depois do corte de 10 h');
  assert.equal(r.corpo.primeira, 901, 'a 1ª mensagem de conversa (a de atividade, tipo 2, não conta)');
  assert.equal(r.corpo.corte, CORTE);
  assert.match(r.cab['Cache-Control'] ?? '', /no-store/);
  assert.ok(!JSON.stringify(r.corpo).includes('5511'), 'sem telefone na resposta');
  assert.ok(cw.metodos.every((m) => m === 'GET'), 'só GET no Chatwoot');
  // a 2ª abertura da mesma conversa não pergunta de novo as mensagens
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.equal(cw.consultasDeMensagens, 1);
});

test('Instagram, Messenger e contato sem telefone: vazio (e o banco não é consultado)', async () => {
  for (const c of [conversa('Channel::Instagram'), conversa('Channel::FacebookPage'), conversa('Channel::Whatsapp', null), conversa('Channel::Whatsapp', 'abc')]) {
    preparar(c);
    const r = resp();
    await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
    assert.equal(r.codigo, 200);
    assert.deepEqual(r.corpo.mensagens, []);
    assert.deepEqual(consultas, []);
  }
});

test('sem histórico na tabela: vazio, sem gastar a consulta das mensagens do Chatwoot', async () => {
  preparar(conversa(), []);
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.deepEqual(r.corpo.mensagens, []);
  assert.equal(cw.consultasDeMensagens, 0);
});

test('conversa sem nenhuma mensagem de conversa ainda: sem corte, entra tudo; 100 só de atividade: vazio (não dá para saber o começo)', async () => {
  preparar();
  cw.mensagens = [];
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.corpo.mensagens.length, 3);
  assert.equal(r.corpo.primeira, null);
  preparar();
  cw.mensagens = Array.from({ length: 100 }, (_, i) => nativa(i + 1, CORTE + i, 2));
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.deepEqual(r2.corpo.mensagens, []);
});

test('falha ao ler o banco ou as mensagens do Chatwoot: 502 (melhor sem histórico que com repetido), nunca um corte inventado', async () => {
  preparar();
  portaDoHistorico.linhas = async () => {
    throw new Error('tabela não existe');
  };
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 502);
  preparar();
  cw.mensagensStatus = 500;
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.equal(r2.codigo, 502);
});

test('DESLIGADO por padrão: 404 e nada consultado; só CHATWOOT_HISTORICO_ANTIGO=1 liga', async () => {
  assert.equal(historicoAntigoLigado({}), false);
  assert.equal(historicoAntigoLigado({ CHATWOOT_HISTORICO_ANTIGO: '0' }), false);
  assert.equal(historicoAntigoLigado({ CHATWOOT_HISTORICO_ANTIGO: '1' }), true);
  delete process.env.CHATWOOT_HISTORICO_ANTIGO;
  try {
    preparar();
    const r = resp();
    await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
    assert.equal(r.codigo, 404);
    assert.deepEqual(consultas, []);
    assert.equal(cw.metodos.length, 0, 'nem o Chatwoot é consultado');
  } finally {
    process.env.CHATWOOT_HISTORICO_ANTIGO = '1';
  }
});

test('primeiraMensagem: ignora atividade e lixo; desempata pelo menor id', () => {
  assert.equal(primeiraMensagem(undefined), null);
  assert.equal(primeiraMensagem([nativa(1, 100, 2)]), null);
  assert.deepEqual(primeiraMensagem([nativa(5, 200), nativa(3, 100), nativa(2, 100, 3), nativa(1, 50, 2), { id: 'x' }]), { corte: 100, primeira: 2 });
});

test('caixa de nenhuma unidade (ex.: treinamento): vazio, e o banco nem é consultado (o histórico é da clínica que o importou, não da conta toda)', async () => {
  preparar({ ...conversa(), inbox_id: 99 });
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.mensagens, []);
  assert.deepEqual(consultas, []);
});

test('conversa ainda sem mensagem: o «sem corte» não fica guardado (a 1ª mensagem chega logo)', async () => {
  preparar();
  cw.mensagens = [];
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  cw.mensagens = [nativa(900, CORTE + 60), nativa(901, CORTE)];
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.equal(r2.corpo.corte, CORTE, 'a 2ª leitura refaz o corte em vez de repetir o vazio guardado');
  assert.equal(cw.consultasDeMensagens, 2);
});

test('CORTE POR CONTATO: o paciente com 2 conversas não recebe como «antigo» o que está nativo na anterior', async () => {
  // a conversa aberta (31) é a 2ª: começou 10 h depois da base; a anterior (20, na mesma caixa) começou 5 h depois da base
  const CORTE_ANTERIOR = Math.floor((Date.UTC(2026, 10, 1) + 5 * 3600_000) / 1000);
  preparar();
  cw.conversasDoContato = [
    { id: 31, inbox_id: 3 },
    { id: 20, inbox_id: 3 },
    { id: 21, inbox_id: 99 }, // de outra caixa: não conta
  ];
  cw.mensagensPorConversa = { 20: [nativa(500, CORTE_ANTERIOR + 60), nativa(501, CORTE_ANTERIOR)], 21: [nativa(600, 1)] };
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.mensagens.map((m: { texto: string }) => m.texto), ['t-a', 't-b'], 'só o de ANTES da conversa anterior (a 1h e a 2h); a das 12h não volta');
  assert.equal(r.corpo.corte, CORTE_ANTERIOR);
  assert.equal(r.corpo.primeira, 901, 'a âncora continua sendo a 1ª mensagem da conversa ABERTA');
  assert.equal(cw.consultasDoContato, 1);
});

test('conversa ANTERIOR «incerta» (100 mensagens, nenhuma de conversa): vazio — o corte ficaria tarde demais e repetiria mensagem', async () => {
  preparar();
  cw.conversasDoContato = [{ id: 31, inbox_id: 3 }, { id: 20, inbox_id: 3 }];
  cw.mensagensPorConversa = { 20: Array.from({ length: 100 }, (_, i) => nativa(i + 1, CORTE - 5000 + i, 2)) }; // só atividade: não dá para saber onde a conversa 20 começa
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.mensagens, [], 'sem histórico, não com um corte tardio que repete');
  assert.equal(r.corpo.corte, null);
  // com duas anteriores, uma boa e uma incerta, também vazio (a incerta pode ser a mais antiga)
  preparar();
  cw.conversasDoContato = [{ id: 31, inbox_id: 3 }, { id: 20, inbox_id: 3 }, { id: 21, inbox_id: 3 }];
  cw.mensagensPorConversa = { 20: [nativa(500, CORTE - 3600), nativa(501, CORTE - 3601)], 21: Array.from({ length: 100 }, (_, i) => nativa(i + 1000, CORTE - 9000 + i, 2)) };
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.deepEqual(r2.corpo.mensagens, []);
});

test('contato com 1 conversa só: o corte é o da própria conversa (igual a antes)', async () => {
  preparar();
  cw.conversasDoContato = [{ id: 31, inbox_id: 3 }];
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.corpo.corte, CORTE);
  assert.deepEqual(r.corpo.mensagens.map((m: { texto: string }) => m.texto), ['t-a', 't-b']);
});

test('a conversa anterior falha de verdade (500): 502, nunca um corte inventado; se o Chatwoot não a mostra a esta pessoa (404), ela não entra na conta e o histórico continua', async () => {
  preparar();
  cw.conversasDoContato = [{ id: 20, inbox_id: 3 }];
  cw.statusPorConversa = { 20: 500 };
  const r = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 502);
  preparar();
  cw.conversasDoContato = [{ id: 20, inbox_id: 3 }];
  cw.statusPorConversa = { 20: 404 };
  const r2 = resp();
  await historicoConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.equal(r2.codigo, 200);
  assert.equal(r2.corpo.corte, CORTE);
  assert.deepEqual(r2.corpo.mensagens.map((m: { texto: string }) => m.texto), ['t-a', 't-b']);
});
