/**
 * A consulta à Evolution do aviso de entrega: lê o telefone, o texto e a hora do envio do registro certo, sem inventar, e só fala com a instância DA unidade.
 * `buscar` é injetado: nada sai pela rede.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buscarOrigemNaEvolution, consultaDaOrigem, entregaOrigemDesligada, origemDoRegistro } from './chatwoot-entrega-origem.js';

const KID = '3EB0678CCF7AFCD7C35A0C';
const registro = (o: Record<string, unknown> = {}) => ({
  key: { id: KID, fromMe: true, remoteJid: '559499745062@s.whatsapp.net' },
  messageTimestamp: 1_797_510_625,
  messageType: 'conversation',
  message: { conversation: 'Oi, tudo bem?' },
  ...o,
});

test('registro: telefone do jid verdadeiro, texto e hora; o carimbo pode vir como {low}', () => {
  assert.deepEqual(origemDoRegistro(registro(), KID), { telefone: '559499745062', texto: 'Oi, tudo bem?', enviadaEm: 1_797_510_625 });
  assert.equal(origemDoRegistro(registro({ messageTimestamp: { low: 1_797_510_625, high: 0 } }), KID)?.enviadaEm, 1_797_510_625);
});

test('registro: texto de extendedTextMessage e legenda de mídia; mídia sem legenda fica sem texto', () => {
  assert.equal(origemDoRegistro(registro({ message: { extendedTextMessage: { text: 'com link' } } }), KID)?.texto, 'com link');
  assert.equal(origemDoRegistro(registro({ message: { imageMessage: { caption: 'foto' } } }), KID)?.texto, 'foto');
  assert.equal(origemDoRegistro(registro({ message: { audioMessage: {} } }), KID)?.texto, null);
});

test('registro: sufixo de aparelho no jid (`:12`) sai; tipo desconhecido sem texto (localização) não vira «sem texto»; mensagem temporária/«ver uma vez» é desembrulhada', () => {
  assert.equal(origemDoRegistro(registro({ key: { id: KID, fromMe: true, remoteJid: '559499745062:12@s.whatsapp.net' } }), KID)?.telefone, '559499745062');
  assert.equal(origemDoRegistro(registro({ message: { locationMessage: { degreesLatitude: 1 } } }), KID)?.enviadaEm, null);
  assert.equal(origemDoRegistro(registro({ message: { audioMessage: {} } }), KID)?.enviadaEm, 1_797_510_625, 'áudio sem legenda é mídia conhecida');
  assert.equal(origemDoRegistro(registro({ message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'temporária' } } } } }), KID)?.texto, 'temporária');
  assert.equal(origemDoRegistro(registro({ message: { documentWithCaptionMessage: { message: { documentMessage: { caption: 'laudo' } } } } }), KID)?.texto, 'laudo');
});

test('registro: @lid (a Evolution também só conhece o lid) = sem telefone; número curto = sem telefone; mensagem do paciente ou de outro id = null', () => {
  assert.equal(origemDoRegistro(registro({ key: { id: KID, fromMe: true, remoteJid: '1234567890123@lid' } }), KID)?.telefone, null);
  assert.equal(origemDoRegistro(registro({ key: { id: KID, fromMe: true, remoteJid: '12345@s.whatsapp.net' } }), KID)?.telefone, null);
  assert.equal(origemDoRegistro(registro({ key: { id: KID, fromMe: true, remoteJid: '1234567890123@lid', remoteJidAlt: '559499745062@s.whatsapp.net' } }), KID)?.telefone, '559499745062');
  assert.equal(origemDoRegistro(registro({ key: { id: KID, fromMe: false, remoteJid: '559499745062@s.whatsapp.net' } }), KID), null);
  assert.equal(origemDoRegistro(registro(), 'OUTROID123'), null);
  assert.equal(origemDoRegistro(null, KID), null);
});

const cfg = { url: 'https://evo.exemplo.test', instancia: 'parauapebas-unidade', chave: 'SEGREDO-DE-TESTE' };
const resposta = (corpo: unknown, status = 200) => (async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;

test('buscar: pede só pelo id da mensagem, com a chave no cabeçalho e nunca na URL; devolve a origem', async () => {
  const vistas: Array<{ url: string; init: RequestInit }> = [];
  const buscar = (async (url: string, init: RequestInit) => {
    vistas.push({ url, init });
    return new Response(JSON.stringify({ messages: { total: 1, records: [registro()] } }), { status: 200 });
  }) as unknown as typeof fetch;
  const o = await buscarOrigemNaEvolution(cfg, KID, buscar);
  assert.equal(o?.telefone, '559499745062');
  assert.equal(vistas[0]!.url, 'https://evo.exemplo.test/chat/findMessages/parauapebas-unidade');
  assert.equal((vistas[0]!.init.headers as Record<string, string>).apikey, 'SEGREDO-DE-TESTE');
  assert.equal(vistas[0]!.url.includes('SEGREDO'), false);
  assert.deepEqual(JSON.parse(String(vistas[0]!.init.body)).where, { key: { id: KID } });
});

test('buscar: nenhum registro = null; erro HTTP e rede LANÇAM sem a chave na mensagem', async () => {
  assert.equal(await buscarOrigemNaEvolution(cfg, KID, resposta({ messages: { total: 0, records: [] } })), null);
  await assert.rejects(() => buscarOrigemNaEvolution(cfg, KID, resposta({}, 500)), (e: Error) => /500/.test(e.message) && !e.message.includes('SEGREDO'));
  const cai = (async () => { throw new TypeError('fetch failed https://evo.exemplo.test SEGREDO-DE-TESTE'); }) as unknown as typeof fetch;
  await assert.rejects(() => buscarOrigemNaEvolution(cfg, KID, cai), (e: Error) => /sem resposta da Evolution/.test(e.message) && !e.message.includes('SEGREDO'));
});

const AMBIENTE_COM_CHAVE = { CHATWOOT_FOTOS_EVO_CHAVES: 'doutor-hernia-parauapebas=SEGREDO-DE-TESTE' } as NodeJS.ProcessEnv;

test('consulta da caixa: com unidade, chave e a instância da unidade devolve a função, que pergunta à instância certa', async () => {
  const vistas: string[] = [];
  const buscar = (async (url: string) => {
    vistas.push(url);
    return new Response(JSON.stringify({ messages: { total: 1, records: [registro()] } }), { status: 200 });
  }) as unknown as typeof fetch;
  const consulta = consultaDaOrigem(2, 'parauapebas-unidade', AMBIENTE_COM_CHAVE, buscar);
  assert.equal(typeof consulta, 'function');
  assert.equal((await consulta!(KID))?.telefone, '559499745062');
  assert.equal(vistas.length, 1);
  assert.match(vistas[0]!, /\/chat\/findMessages\/parauapebas-unidade$/);
});

test('consulta da caixa: caixa sem unidade = undefined', () => {
  assert.equal(consultaDaOrigem(999999, 'parauapebas-unidade', AMBIENTE_COM_CHAVE), undefined);
});

test('consulta da caixa: unidade sem chave da Evolution = undefined', () => {
  assert.equal(consultaDaOrigem(2, 'parauapebas-unidade', {} as NodeJS.ProcessEnv), undefined);
});

test('consulta da caixa: instância do aviso que não é a da unidade = undefined (nunca pergunta a outra instância)', () => {
  assert.equal(consultaDaOrigem(2, 'outra-instancia', AMBIENTE_COM_CHAVE), undefined);
});

test('chave de desligar: CHATWOOT_ENTREGA_ORIGEM_DESLIGADA=1/true/sim desliga só esta consulta; vazio ou outro valor deixa LIGADO (padrão); a chave da Evolution não precisa sair', () => {
  for (const v of ['1', 'true', 'TRUE', 'sim', 'yes', 'on', ' 1 ']) {
    assert.equal(entregaOrigemDesligada({ CHATWOOT_ENTREGA_ORIGEM_DESLIGADA: v } as NodeJS.ProcessEnv), true, v);
    assert.equal(consultaDaOrigem(2, 'parauapebas-unidade', { ...AMBIENTE_COM_CHAVE, CHATWOOT_ENTREGA_ORIGEM_DESLIGADA: v } as NodeJS.ProcessEnv), undefined, v);
  }
  for (const v of [undefined, '', '0', 'false', 'nao']) {
    const env = { ...AMBIENTE_COM_CHAVE, ...(v === undefined ? {} : { CHATWOOT_ENTREGA_ORIGEM_DESLIGADA: v }) } as NodeJS.ProcessEnv;
    assert.equal(entregaOrigemDesligada(env), false, String(v));
    assert.equal(typeof consultaDaOrigem(2, 'parauapebas-unidade', env), 'function', String(v));
  }
});
