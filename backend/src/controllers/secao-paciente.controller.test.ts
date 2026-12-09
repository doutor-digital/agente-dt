/**
 * `GET /api/public/paciente/conversa`: só quem é do CRM, de uma conta com a seção ligada, e vê a conversa recebe a seção; o telefone vem da conversa (nunca do pedido);
 * a clínica é a dona da caixa; nada vai ao Chatwoot além de leitura. Dado INVENTADO; o Chatwoot e a franquia são falsos.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const cw = { conversa: {} as Record<string, unknown>, metodos: [] as string[], conversaStatus: 200 };
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  cw.metodos.push(init?.method ?? 'GET');
  if (u.endsWith('/api/v1/profile')) {
    return headers['access-token'] === 'bom' ? new Response(JSON.stringify({ id: 7, name: 'Ana', email: 'ana@dd.com', accounts: [{ id: 1, role: 'agent' }] }), { status: 200 }) : new Response('{}', { status: 401 });
  }
  if (/\/conversations\/\d+(\?|$)/.test(u)) return new Response(JSON.stringify(cw.conversa), { status: cw.conversaStatus });
  return new Response(JSON.stringify({ payload: [] }), { status: 200 });
}) as typeof fetch;

const { secaoDaConversaHandler, portaDaSecao, _esquecerSecoes, contasDaSecaoPaciente } = await import('./secao-paciente.controller.js');
const { logger } = await import('../lib/logger.js');
const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');

const BOM = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.com' };
function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; }, type() { return r; }, set() { return r; }, send(c: unknown) { r.corpo = c; return r; } };
  return r;
}
const req = (query: Record<string, string>, login: Record<string, string> = BOM) => ({ body: {}, query, params: {}, ip: '1.1.1.1', get: (n: string) => login[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const conversa = (canal = 'Channel::Whatsapp', telefone: string | null = '+5591988880001', inbox = 3) => ({ id: 31, inbox_id: inbox, status: 'open', labels: [], custom_attributes: {}, meta: { channel: canal, sender: { name: 'Bia Cardoso', phone_number: telefone } } });

let leituras: Array<[string, string, string | null]> = [];
let resultado: unknown = { estado: 'achou', nome: 'Bia Cardoso', aviso: null, linhas: [], pagamentos: { estado: 'ok', linhas: [] } };
function preparar(c: Record<string, unknown> = conversa(), contas: string | null = '1') {
  _esquecerSessoesConferidas();
  _esquecerSecoes();
  if (contas === null) delete process.env.CHATWOOT_SECAO_PACIENTE_CONTAS;
  else process.env.CHATWOOT_SECAO_PACIENTE_CONTAS = contas;
  cw.conversa = c;
  cw.metodos = [];
  cw.conversaStatus = 200;
  leituras = [];
  resultado = { estado: 'achou', nome: 'Bia Cardoso', aviso: null, linhas: [], pagamentos: { estado: 'ok', linhas: [] } };
  portaDaSecao.unidadeDaCaixa = (caixa) => (caixa === 3 ? 'clinica-a' : undefined);
  portaDaSecao.ler = async (slug, telefone, nome) => {
    leituras.push([slug, telefone, nome]);
    if (resultado instanceof Error) throw resultado;
    return resultado as never;
  };
}

test('desligada por padrão: sem a chave (ou conta fora da lista) responde 404 «desligado» e a franquia nem é consultada', async () => {
  for (const contas of [null, '', '2,3']) {
    preparar(conversa(), contas);
    const r = resp();
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
    assert.equal(r.codigo, 404, String(contas));
    assert.deepEqual(r.corpo, { error: 'desligado' });
    assert.deepEqual(leituras, []);
  }
  assert.deepEqual(contasDaSecaoPaciente({ CHATWOOT_SECAO_PACIENTE_CONTAS: '1, 7,x,7,-3' } as NodeJS.ProcessEnv), [1, 7]);
});

test('sem o login do CRM: 401; login recusado: 401; conta de que a pessoa não é membro: nunca chega à franquia', async () => {
  preparar();
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }, {}), asRes(r));
  assert.equal(r.codigo, 401);
  const r2 = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }, { ...BOM, 'x-cw-token': 'ruim' }), asRes(r2));
  assert.equal(r2.codigo, 401);
  const r3 = resp();
  await secaoDaConversaHandler(req({ conversa: '31', conta: '2' }), asRes(r3));
  assert.ok([400, 403].includes(r3.codigo), String(r3.codigo));
  assert.deepEqual(leituras, []);
});

test('conversa que o Chatwoot não mostra para a pessoa: 404 e a franquia nem é consultada; id lixo: 400', async () => {
  preparar();
  cw.conversaStatus = 404;
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 404);
  const r2 = resp();
  await secaoDaConversaHandler(req({ conversa: 'abc' }), asRes(r2));
  assert.equal(r2.codigo, 400);
  assert.deepEqual(leituras, []);
});

test('o telefone e o nome vêm da CONVERSA e a clínica é a dona da caixa; telefone no pedido é ignorado', async () => {
  preparar();
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31', telefone: '5599888887777', slug: 'outra-clinica' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(leituras, [['clinica-a', '+5591988880001', 'Bia Cardoso']]);
  assert.equal(r.cab['Cache-Control'], 'private, no-store');
});

test('Instagram e contato sem telefone: «sem_telefone» sem consultar ninguém; caixa de nenhuma clínica: «sem_franquia»', async () => {
  preparar(conversa('Channel::Instagram'));
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.deepEqual(r.corpo, { estado: 'sem_telefone' });
  preparar(conversa('Channel::Whatsapp', null));
  const r2 = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r2));
  assert.deepEqual(r2.corpo, { estado: 'sem_telefone' });
  preparar(conversa('Channel::Whatsapp', '+5591988880001', 99));
  const r3 = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r3));
  assert.deepEqual(r3.corpo, { estado: 'sem_franquia' });
  assert.deepEqual(leituras, []);
});

test('clínica desativada ou inexistente: «sem_franquia»', async () => {
  preparar();
  portaDaSecao.ler = async () => null;
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.deepEqual(r.corpo, { estado: 'sem_franquia' });
});

test('a mesma conversa em até 60 s reaproveita a resposta; «indisponivel» e erro NUNCA ficam guardados', async () => {
  preparar();
  for (let i = 0; i < 3; i++) await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  assert.equal(leituras.length, 1);
  preparar();
  resultado = { estado: 'indisponivel' };
  for (let i = 0; i < 2; i++) await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  assert.equal(leituras.length, 2, 'não consegui ler: tenta de novo no próximo pedido');
  // «não deu para conferir» (cadastro sem DDD) também não vira certeza: a clínica pode corrigir o telefone a qualquer hora
  preparar();
  resultado = { estado: 'nao_conferido' };
  for (let i = 0; i < 2; i++) await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  assert.equal(leituras.length, 2, 'não deu para conferir: lê de novo no próximo pedido');
  // já «não é paciente» (com prova) continua guardado por 60 s
  preparar();
  resultado = { estado: 'nao_paciente' };
  for (let i = 0; i < 2; i++) await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  assert.equal(leituras.length, 1);
  preparar();
  resultado = new Error('estourou');
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo, { estado: 'indisponivel' });
});

test('só LEITURA: nenhuma escrita no Chatwoot (só GET)', async () => {
  preparar();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  assert.ok(cw.metodos.length > 0);
  assert.deepEqual([...new Set(cw.metodos)], ['GET']);
});

test('chave vazia: 404 «desligado» ANTES de conferir o login (nem chama o Chatwoot)', async () => {
  preparar(conversa(), '');
  const r = resp();
  await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
  assert.equal(r.codigo, 404);
  assert.deepEqual(r.corpo, { error: 'desligado' });
  assert.deepEqual(cw.metodos, [], 'nenhuma chamada ao Chatwoot sem a chave');
});

test('log: UMA linha por resposta com estado e motivo, e nunca telefone, nome nem id de paciente', async () => {
  const linhas: Array<[Record<string, unknown>, string]> = [];
  const espiao = mock.method(logger, 'info', (o: Record<string, unknown>, msg: string) => { linhas.push([o, msg]); });
  const avisos = mock.method(logger, 'warn', (o: Record<string, unknown>, msg: string) => { linhas.push([o, msg]); });
  try {
    preparar();
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp())); // leitura (a porta falsa não traz registro)
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp())); // cache
    preparar(conversa('Channel::Instagram'));
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
    preparar(conversa('Channel::Whatsapp', '+5591988880001', 99));
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
    preparar();
    portaDaSecao.ler = async () => null;
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
    preparar();
    resultado = new Error('GET /clients?name=Bia%20Cardoso&whatsapp=5591988880001 deu 500');
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
  } finally {
    espiao.mock.restore();
    avisos.mock.restore();
  }
  const secao = linhas.filter(([, m]) => m === 'secao paciente: resposta');
  assert.deepEqual(
    secao.map(([o]) => [o.estado, o.motivo, o.origem]),
    [
      ['achou', 'sem_registro', 'leitura'],
      ['achou', 'sem_registro', 'cache'],
      ['sem_telefone', 'canal_sem_telefone', 'leitura'],
      ['sem_franquia', 'caixa_sem_clinica', 'leitura'],
      ['sem_franquia', 'unidade_inativa_ou_inexistente', 'leitura'],
      ['indisponivel', 'erro_inesperado_erro', 'leitura'],
    ],
  );
  const tudo = JSON.stringify(linhas);
  assert.ok(!/8888|Bia|Cardoso|31"/.test(tudo.replace(/"conversa":31/g, '')), 'o log não leva telefone nem nome (nem a mensagem do erro)');
});

test('o motivo vem do módulo de regras (lerSecao → handler): unidade sem franquia conectada', async () => {
  const { lerSecao } = await import('./secao-paciente.controller.js');
  const unit = { id: 'u1', slug: 'clinica-a', spineEnabled: false, spineToken: null, timezone: 'America/Belem' } as never;
  const linhas: Array<Record<string, unknown>> = [];
  const espiao = mock.method(logger, 'info', (o: Record<string, unknown>) => { linhas.push(o); });
  try {
    preparar();
    portaDaSecao.ler = async (_slug, telefone, nome) => lerSecao(unit, telefone, nome);
    const r = resp();
    await secaoDaConversaHandler(req({ conversa: '31' }), asRes(r));
    assert.deepEqual(r.corpo, { estado: 'sem_franquia' });
  } finally {
    espiao.mock.restore();
  }
  assert.deepEqual(linhas, [{ unidade: 'clinica-a', estado: 'sem_franquia', motivo: 'unidade_sem_franquia', origem: 'leitura' }]);
});

test('dois pedidos juntos da mesma conversa: UMA leitura e duas linhas de log (a 2ª diz «junto»)', async () => {
  const linhas: Array<Record<string, unknown>> = [];
  const espiao = mock.method(logger, 'info', (o: Record<string, unknown>) => { linhas.push(o); });
  try {
    preparar();
    let solta!: () => void;
    const espera = new Promise<void>((ok) => { solta = ok; });
    portaDaSecao.ler = async (slug, telefone, nome) => {
      leituras.push([slug, telefone, nome]);
      await espera;
      return resultado as never;
    };
    const a = secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
    const b = secaoDaConversaHandler(req({ conversa: '31' }), asRes(resp()));
    await new Promise((ok) => setTimeout(ok, 50));
    solta();
    await Promise.all([a, b]);
  } finally {
    espiao.mock.restore();
  }
  assert.equal(leituras.length, 1);
  assert.deepEqual(linhas.map((l) => l.origem).sort(), ['junto', 'leitura']);
});
