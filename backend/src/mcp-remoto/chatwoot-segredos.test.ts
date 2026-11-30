/** A limpeza das respostas chatwoot_*. Todos os valores daqui são inventados. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MASCARA } from '../lib/log-sem-segredo.js';
import { chamar, criarContextoChatwoot, registrarFerramentasChatwoot } from './chatwoot.js';
import { ocultarSegredos } from './chatwoot-segredos.js';

/** Todo valor secreto começa assim: basta procurar este texto na saída. */
const F = 'FICTICIO-';
const CAIXA = {
  id: 7,
  name: 'WhatsApp Demonstração',
  channel_type: 'Channel::Whatsapp',
  phone_number: '+550000000000',
  inbox_identifier: 'caixa-demo',
  hmac_mandatory: true,
  hmac_token: `${F}hmac`,
  secret: `${F}secret`,
  imap_password: '',
  provider_config: { api_key: `${F}api`, webhook_verify_token: `${F}verify`, phone_number_id: '111', business_account_id: '222' },
};
const CAIXA_LIMPA = {
  ...CAIXA,
  hmac_token: MASCARA,
  secret: MASCARA,
  provider_config: { ...CAIXA.provider_config, api_key: MASCARA, webhook_verify_token: MASCARA },
};

function montar(resposta: unknown, status = 200) {
  const corpos: unknown[] = [];
  const f = (async (_url: string, init: RequestInit) => {
    corpos.push(init.body ? JSON.parse(String(init.body)) : undefined);
    return new Response(JSON.stringify(resposta), { status });
  }) as unknown as typeof fetch;
  const ctx = criarContextoChatwoot({ url: 'https://cw.teste', conta: 1, token: 'token-de-teste' }, { fetch: f });
  type Resposta = { isError?: boolean; content: Array<{ text: string }> };
  const ferramentas = new Map<string, (a: unknown) => Promise<Resposta>>();
  const server = { registerTool: (id: string, _d: unknown, cb: never) => void ferramentas.set(id, cb) } as unknown as McpServer;
  registrarFerramentasChatwoot(server, ctx, 'pessoa@example.com', () => undefined);
  const usar = async (id: string, a: unknown = {}) => {
    const r = await ferramentas.get(id)!(a);
    return { erro: r.isError === true, texto: r.content[0]!.text };
  };
  return { ctx, corpos, usar, ferramentas };
}

const ESCRITA = { metodo: 'PATCH', caminho: 'inboxes/7', corpo: { name: 'Novo nome' } };

test('toda ferramenta que fala com o Chatwoot esconde as credenciais e mantém ids, nomes e sinalizadores', async () => {
  const t = montar({ payload: [CAIXA] });
  const pedidos: Record<string, unknown> = {
    chatwoot_conta: {},
    chatwoot_conversas: {},
    chatwoot_mensagens: { conversaId: 5 },
    chatwoot_contatos: {},
    chatwoot_caixas: {},
    chatwoot_etiquetas: {},
    chatwoot_agentes: {},
    chatwoot_equipes: {},
    chatwoot_api: { metodo: 'GET', caminho: 'inboxes' },
  };
  // ferramenta nova tem de entrar nesta lista
  assert.deepEqual([...t.ferramentas.keys()].sort(), [...Object.keys(pedidos), 'chatwoot_preparar', 'chatwoot_confirmar'].sort());
  for (const [id, a] of Object.entries(pedidos)) {
    assert.deepEqual(JSON.parse((await t.usar(id, a)).texto), { payload: [CAIXA_LIMPA] }, id);
  }
  assert.deepEqual(JSON.parse((await t.usar('chatwoot_api', ESCRITA)).texto), { payload: [CAIXA_LIMPA] }, 'a resposta de uma escrita também');

  const { codigo } = JSON.parse((await t.usar('chatwoot_preparar', ESCRITA)).texto);
  assert.deepEqual(JSON.parse((await t.usar('chatwoot_confirmar', { codigo })).texto), { payload: [CAIXA_LIMPA] });
});

test('o servidor continua recebendo os dados inteiros, e a limpeza não muda o original', async () => {
  assert.deepEqual(await chamar(montar(CAIXA).ctx, 'GET', 'inboxes/7'), CAIXA);
  const original = structuredClone(CAIXA);
  assert.deepEqual(ocultarSegredos(original), CAIXA_LIMPA);
  assert.deepEqual(original, CAIXA);
});

test('outras rotas: campos de outros canais, objeto de credenciais e chave dentro da URL', async () => {
  const t = montar([
    { id: 1, name: 'Aviso', url: `https://exemplo.test/evento?conta=1&k=${F}k`, subscriptions: ['message_created'] },
    { id: 2, outgoing_url: `https://usuario:${F}senha@exemplo.test/robo`, access_token: `${F}a` },
    { id: 3, settings: { project_id: 'projeto-demo', credentials: { private_key: `${F}p`, outro: `${F}o` } } },
    { id: 4, auth_token: `${F}b`, smtpPassword: `${F}c`, line_channel_secret: `${F}d`, pubsub_token: `${F}e`, 'API-Key': `${F}f` },
    { id: 5, actions: [{ action_name: 'send_webhook_event', action_params: [`https://exemplo.test/x?token=${F}t`] }] },
  ]);
  const { texto } = await t.usar('chatwoot_api', { metodo: 'GET', caminho: 'webhooks' });
  assert.ok(!texto.includes(F), texto);
  const r = JSON.parse(texto);
  assert.equal(r[0].name, 'Aviso');
  assert.equal(r[0].url, `https://exemplo.test/evento?conta=1&k=${MASCARA}`);
  assert.deepEqual(r[0].subscriptions, ['message_created']);
  assert.equal(r[2].settings.project_id, 'projeto-demo');
  assert.equal(r[4].actions[0].action_name, 'send_webhook_event');
});

test('campo com nome parecido que não é credencial fica visível', () => {
  const util = { id: 1, inbox_id: 2, account_sid: 'conta-demo', website_url: 'https://exemplo.test', attribute_key: 'api_key', message_signature: 'Equipe', max_tokens: 500, hmac_verified: false, secret: null };
  assert.deepEqual(ocultarSegredos(util), util);
});

test('resposta de erro também sai sem a credencial', async () => {
  for (const corpo of [CAIXA, { errors: CAIXA }, { message: `falha em https://exemplo.test/?token=${F}t` }]) {
    const r = await montar(corpo, 422).usar('chatwoot_caixas');
    assert.equal(r.erro, true);
    assert.match(r.texto, /Chatwoot 422/);
    assert.ok(!r.texto.includes(F), r.texto);
  }
});

test('valor escondido não é gravado de volta: recusa no direto e no preparar, sem chamar o Chatwoot', async () => {
  const t = montar({ ok: true });
  const pedido = { metodo: 'PATCH', caminho: 'inboxes/7', corpo: { channel: { provider_config: CAIXA_LIMPA.provider_config } } };
  for (const id of ['chatwoot_api', 'chatwoot_preparar']) {
    const r = await t.usar(id, pedido);
    assert.equal(r.erro, true, id);
    assert.match(r.texto, /valor escondido/);
  }
  assert.equal(t.corpos.length, 0);
});

test('preparar: o resumo esconde o campo secreto, mostra o texto exato e a confirmação envia o valor verdadeiro', async () => {
  const t = montar({ ok: true });
  const corpo = { api_key: `${F}nova`, content: 'Acesse https://exemplo.test/?token=abc' };
  const p = JSON.parse((await t.usar('chatwoot_preparar', { metodo: 'PATCH', caminho: 'inboxes/7', corpo })).texto);
  assert.deepEqual(p.dados, { ...corpo, api_key: MASCARA });
  await t.usar('chatwoot_confirmar', { codigo: p.codigo });
  assert.deepEqual(t.corpos, [corpo]);
});
