/**
 * O «Doutor Digital Atende» instalável (PWA): o manifesto, os ícones e a regra da origem. A prova no Chrome (Page.getInstallabilityErrors vazio) está no PR.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { ICONES_APP, manifestoApp, origemDoApp, manifestoAppHandler, iconeAppHandler, corsDoApp } = await import('./chatwoot-app-instalavel.js');

const PROD = 'https://atendimento.doutordigitalconsultoria.com';
// uma resposta de mentira (só o que o handler usa)
function resposta() {
  const r = { status: 200, headers: {} as Record<string, string>, tipo: '', corpo: undefined as unknown };
  const res = {
    set(h: Record<string, string>) { Object.assign(r.headers, h); return res; },
    status(c: number) { r.status = c; return res; },
    type(t: string) { r.tipo = t; return res; },
    send(b: unknown) { r.corpo = b; return res; },
  };
  return { r, res: res as never };
}
const larguraPng = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test('o manifesto: nome «Doutor Digital Atende», curto «DD Atende», tela cheia, endereço de partida e id ABSOLUTOS do Chatwoot de quem pediu, escopo na raiz, tema branco, ícones 192, 512 e maskable', () => {
  const m = manifestoApp(PROD) as Record<string, unknown> & { icons: Array<Record<string, string>> };
  assert.equal(m.name, 'Doutor Digital Atende'); assert.equal(m.short_name, 'DD Atende');
  assert.equal(m.display, 'standalone'); assert.equal(m.lang, 'pt-BR');
  assert.equal(m.start_url, `${PROD}/app/`); assert.equal(m.id, `${PROD}/app/`); assert.equal(m.scope, `${PROD}/`);
  assert.equal(m.theme_color, '#ffffff'); assert.equal(m.background_color, '#ffffff');
  assert.deepEqual(m.icons.map((i) => [i.sizes, i.purpose, i.type]), [['192x192', 'any', 'image/png'], ['512x512', 'any', 'image/png'], ['512x512', 'maskable', 'image/png']]);
  for (const i of m.icons) assert.ok(Object.prototype.hasOwnProperty.call(ICONES_APP, i.src.replace('app-icone/', '')), `o ícone ${i.src} existe`);
  const outra = manifestoApp('https://clinica.exemplo.test') as { start_url: string };
  assert.equal(outra.start_url, 'https://clinica.exemplo.test/app/', 'cada Chatwoot parte do próprio endereço (o Chrome ignora start_url de outra origem)');
});

test('a origem do pedido: vale a de produção e as que o servidor conhece; qualquer outra (ou lixo, ou nada) volta para a de produção — o manifesto nunca aponta para endereço de estranho', () => {
  const conhecidas = ['https://clinica.exemplo.test'];
  assert.equal(origemDoApp(PROD, conhecidas), PROD);
  assert.equal(origemDoApp('https://clinica.exemplo.test', conhecidas), 'https://clinica.exemplo.test');
  for (const ruim of ['https://evil.example', 'http://atendimento.doutordigitalconsultoria.com', `${PROD}/`, `${PROD}/app/`, '', undefined, null, 5, ['a'], { o: 1 }]) assert.equal(origemDoApp(ruim, conhecidas), PROD, `${JSON.stringify(ruim)} cai na de produção`);
});

test('o handler do manifesto: JSON do tipo certo, sem «*» (o CORS vem do cors() só para as origens do Chatwoot), cache de 1 h; o ícone: PNG de verdade com a largura do nome, só os 4 nomes', () => {
  const a = resposta();
  manifestoAppHandler({ query: { o: PROD } } as never, a.res);
  assert.equal(a.r.status, 200); assert.equal(a.r.tipo, 'application/manifest+json');
  assert.equal(a.r.headers['Access-Control-Allow-Origin'], undefined); assert.match(a.r.headers['Cache-Control']!, /max-age=3600/);
  assert.equal((JSON.parse(String(a.r.corpo)) as { start_url: string }).start_url, `${PROD}/app/`);
  const b = resposta(); manifestoAppHandler({ query: { o: 'https://evil.example' } } as never, b.res);
  assert.equal((JSON.parse(String(b.r.corpo)) as { start_url: string }).start_url, `${PROD}/app/`);
  assert.deepEqual(Object.keys(ICONES_APP).sort(), ['180.png', '192.png', '512.png', 'mask-512.png']);
  for (const [nome, lado] of [['180.png', 180], ['192.png', 192], ['512.png', 512], ['mask-512.png', 512]] as const) {
    const c = resposta(); iconeAppHandler({ params: { nome } } as never, c.res);
    const png = c.r.corpo as Buffer;
    assert.equal(c.r.status, 200); assert.equal(c.r.tipo, 'image/png'); assert.equal(c.r.headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(png.subarray(1, 4).toString(), 'PNG', nome); assert.deepEqual(larguraPng(png), [lado, lado], nome);
  }
  for (const nome of ['x.png', '', '../server.ts', '__proto__', 'constructor', 'toString', '192.png/..']) { const d = resposta(); iconeAppHandler({ params: { nome } } as never, d.res); assert.equal(d.r.status, 404, `«${nome}» não é ícone`); }
});

test('CORS do app instalável: só as origens do Chatwoot, só no manifesto e nos ícones, sem cookie; origem estranha ou outro caminho não recebe nada daqui', () => {
  const chatwoot = [PROD, 'https://clinica.exemplo.test'];
  for (const path of ['/funil/app.webmanifest', '/funil/app-icone/192.png', '/funil/app-icone/mask-512.png']) {
    assert.deepEqual(corsDoApp(path, PROD, chatwoot), { origin: true, credentials: false, methods: ['GET', 'HEAD', 'OPTIONS'] }, path);
    assert.ok(corsDoApp(path, 'https://clinica.exemplo.test', chatwoot), path);
    assert.equal(corsDoApp(path, 'https://evil.example', chatwoot), null, 'origem estranha');
    assert.equal(corsDoApp(path, 'http://atendimento.doutordigitalconsultoria.com', chatwoot), null, 'http não é https');
    assert.equal(corsDoApp(path, PROD, undefined), null, 'sem a lista nada passa');
    assert.equal(corsDoApp(path, PROD, 'não é url'), null);
  }
  for (const path of ['/funil/menu.js', '/api/leads', '/funil/app.webmanifest/x', '/funil/app-icones/x']) assert.equal(corsDoApp(path, PROD, chatwoot), null, path);
});
