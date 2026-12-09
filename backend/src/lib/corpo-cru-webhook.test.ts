import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardarCorpoCruSeForRota, rotaPrecisaDoCorpoCru, type ComCorpoCru } from './corpo-cru-webhook.js';

test('o corpo cru é guardado nas três rotas da Meta, com ou sem query string, barra final ou caixa diferente', () => {
  for (const rota of ['meta', 'instagram', 'facebook']) {
    for (const sufixo of ['', '?x=1', '?hub.mode=subscribe&a=b', '/', '/?x=1']) {
      assert.equal(rotaPrecisaDoCorpoCru(`/api/webhooks/ua/${rota}${sufixo}`), true, `${rota}${sufixo}`);
    }
    assert.equal(rotaPrecisaDoCorpoCru(`/api/webhooks/ua/${rota.toUpperCase()}?x=1`), true, `${rota} em caixa alta (o Express casa a rota igual)`);
  }
});

test('o corpo cru NÃO é guardado nas outras rotas (nem quando o texto «/meta» aparece só na query)', () => {
  for (const url of [
    '/api/webhooks/ua/kommo',
    '/api/webhooks/ua/salesbot',
    '/api/webhooks/ua/widget?next=/meta',
    '/api/webhooks/ua/kommo?r=/api/webhooks/ub/meta',
    '/api/units/ua/meta',
    '/api/webhooks/ua/metadata',
    '/api/webhooks/ua/x/meta',
    '/meta',
  ]) assert.equal(rotaPrecisaDoCorpoCru(url), false, url);
});

test('a rota de ligações do WhatsApp segue exatamente como era', () => {
  assert.equal(rotaPrecisaDoCorpoCru('/api/webhooks/ua/whatsapp/ligacoes'), true);
  assert.equal(rotaPrecisaDoCorpoCru('/api/webhooks/ua/whatsapp/ligacoes?x=1'), true);
  assert.equal(rotaPrecisaDoCorpoCru('/api/outra/whatsapp/ligacoes'), false);
});

test('guardarCorpoCruSeForRota guarda uma CÓPIA do corpo, só nas rotas certas', () => {
  const buf = Buffer.from('{"a":1}');
  const meta: { url: string } & ComCorpoCru = { url: '/api/webhooks/ua/instagram?x=1' };
  guardarCorpoCruSeForRota(meta, buf);
  assert.equal(meta.rawBody?.toString(), '{"a":1}');
  assert.notEqual(meta.rawBody, buf, 'cópia, não o mesmo buffer');
  const kommo: { url: string } & ComCorpoCru = { url: '/api/webhooks/ua/kommo' };
  guardarCorpoCruSeForRota(kommo, buf);
  assert.equal(kommo.rawBody, undefined);
  const semUrl: ComCorpoCru = {};
  guardarCorpoCruSeForRota(semUrl, buf);
  assert.equal(semUrl.rawBody, undefined);
});
