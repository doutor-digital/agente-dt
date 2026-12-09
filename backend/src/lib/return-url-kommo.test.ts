import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AxiosInstance } from 'axios';
import { returnUrlDoKommoConfere } from './return-url-kommo.js';
import { KommoClient } from '../services/kommo.service.js';

const OK = 'https://taubate.kommo.com/api/v4/salesbot/321/continue/123';

test('return_url: o host do Kommo da própria unidade passa', () => {
  assert.equal(returnUrlDoKommoConfere(OK, 'taubate'), true);
  assert.equal(returnUrlDoKommoConfere('https://TAUBATE.kommo.com/api/v4/salesbot/1/continue/9', 'Taubate'), true);
});

test('return_url: outro host, IP, parecido, outra conta, esquema e credenciais são recusados', () => {
  const recusadas = [
    'https://evil.example/api/v4/salesbot/321/continue/123',
    'https://taubate.kommo.com.evil.tld/api/v4/salesbot/321/continue/123',
    'https://evil-taubate.kommo.com/api/v4/salesbot/321/continue/123',
    'https://taubate.kommo.com.evil.tld@evil.tld/api/v4/x',
    'https://taubate.kommo.com@evil.tld/api/v4/x',
    'https://user:pass@taubate.kommo.com/api/v4/x',
    'https://balsas.kommo.com/api/v4/salesbot/321/continue/123',
    'https://kommo.com/api/v4/salesbot/321/continue/123',
    'https://169.254.169.254/api/v4/salesbot/1/continue/1',
    'https://127.0.0.1/api/v4/x',
    'http://taubate.kommo.com/api/v4/salesbot/321/continue/123',
    'https://taubate.kommo.com:8443/api/v4/salesbot/321/continue/123',
    'https://taubate.kommo.com/outro/caminho',
    'https://taubate.kommo.com/api/v4/../../x',
    'ftp://taubate.kommo.com/api/v4/x',
    '//taubate.kommo.com/api/v4/x',
    'lixo',
    '',
  ];
  for (const u of recusadas) assert.equal(returnUrlDoKommoConfere(u, 'taubate'), false, u);
  assert.equal(returnUrlDoKommoConfere(undefined, 'taubate'), false);
  assert.equal(returnUrlDoKommoConfere(OK, null), false, 'unidade sem subdomínio não prova nada');
  assert.equal(returnUrlDoKommoConfere(OK, 'a.evil'), false);
});

test('o cliente do Kommo não faz NENHUMA chamada HTTP (nem manda o token) para return_url recusado', async () => {
  const chamadas: string[] = [];
  const http = { post: async (url: string) => (chamadas.push(url), { data: {} }) } as unknown as AxiosInstance;
  const cliente = new KommoClient({ subdomain: 'taubate', accessToken: 'token-secreto' } as never, http);
  assert.equal(await cliente.finalizarSalesbotWidget('https://evil.example/x'), false);
  await assert.rejects(() => cliente.continueSalesbotWidget('https://evil.example/x', { text: 'oi' }), /return_url/);
  await assert.rejects(() => cliente.continueSalesbotWidget('https://taubate.kommo.com.evil.tld/api/v4/x', { text: 'oi' }), /return_url/);
  assert.deepEqual(chamadas, []);
  // e o legítimo continua saindo
  assert.equal(await cliente.finalizarSalesbotWidget(OK), true);
  assert.deepEqual(chamadas, [OK]);
});
