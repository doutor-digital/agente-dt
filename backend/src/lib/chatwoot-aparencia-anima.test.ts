// Animações próprias da aparência «WhatsApp Web» (sem biblioteca): lógica pura, CSS escopado/reduzido, e o JS sem as construções proibidas.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_ANIMA, LOGICA_ANIMA_JS, GLUE_ANIMA_JS } = await import('./chatwoot-aparencia-anima.js');

type LN = { idDaConversa(c: unknown): number | null; entraConversa(p: unknown, d: unknown): boolean; ehNumero(t: unknown): boolean; sentidoDoNumero(a: unknown, b: unknown): string; quadrosDoNumero(s: string): Array<Record<string, unknown>>; ondaDe(c: { left: number; top: number; width: number; height: number }, x: number, y: number): { tamanho: number; left: number; top: number }; mudouEtapa(a: unknown, b: unknown, m: boolean): boolean };
const L = new Function(LOGICA_ANIMA_JS)() as LN;

test('ANIMA troca de conversa: anima só quando a rota de destino é OUTRA conversa', () => {
  assert.equal(L.idDaConversa('/app/accounts/1/conversations/37'), 37);
  assert.equal(L.idDaConversa('/app/accounts/1/dashboard'), null);
  assert.equal(L.entraConversa('/app/accounts/1/conversations/38', '/app/accounts/1/conversations/37'), true);
  assert.equal(L.entraConversa('/app/accounts/1/conversations/38', '/app/accounts/1/dashboard'), true, 'da lista para uma conversa');
  assert.equal(L.entraConversa('/app/accounts/1/conversations/37', '/app/accounts/1/conversations/37'), false, 'mesma conversa');
  assert.equal(L.entraConversa('/app/accounts/1/contacts', '/app/accounts/1/conversations/37'), false, 'destino que não é conversa');
  assert.equal(L.entraConversa(undefined, undefined), false);
});

test('ANIMA número que rola: só número curto; sobe entra por baixo, desce entra por cima; igual ou texto não anima', () => {
  assert.equal(L.ehNumero(' 12 '), true); assert.equal(L.ehNumero('12345'), false, 'passou de 4 dígitos'); assert.equal(L.ehNumero('10:32'), false, 'hora não rola'); assert.equal(L.ehNumero(''), false);
  assert.equal(L.sentidoDoNumero('3', '4'), 'sobe'); assert.equal(L.sentidoDoNumero('4', '3'), 'desce');
  assert.equal(L.sentidoDoNumero('3', '3'), ''); assert.equal(L.sentidoDoNumero('3', 'ab'), ''); assert.equal(L.sentidoDoNumero('', '3'), '');
  const q = L.quadrosDoNumero('sobe'); assert.equal(q.length, 2); assert.equal(q[0]!.transform, 'translateY(70%)'); assert.equal(q[1]!.transform, 'none');
  assert.equal(L.quadrosDoNumero('desce')[0]!.transform, 'translateY(-70%)');
});

test('ANIMA onda e etapa: a onda cobre o botão a partir do ponto do toque; o botão Etapa só pulsa quando o valor muda na MESMA conversa', () => {
  const o = L.ondaDe({ left: 100, top: 50, width: 64, height: 60 }, 120, 70);
  assert.deepEqual({ ...o }, { tamanho: 64, left: 120 - 100 - 32, top: 70 - 50 - 32 });
  assert.equal(L.mudouEtapa('Agendado', 'Compareceu', true), true);
  assert.equal(L.mudouEtapa('Agendado', 'Compareceu', false), false, 'trocou de conversa: não é mudança de etapa');
  assert.equal(L.mudouEtapa('', 'Compareceu', true), false, 'primeira leitura');
  assert.equal(L.mudouEtapa('Agendado', 'Agendado', true), false);
  assert.equal(L.mudouEtapa('Agendado', '', true), false);
});

test('ANIMA CSS: só opacidade e transform na entrada (nada de layout), lista com transição em top de .38 s desligada ao rolar, tudo no escopo, movimento reduzido respeitado', () => {
  assert.ok(!CSS_ANIMA.includes('\\') && !/url\(/.test(CSS_ANIMA));
  assert.ok(CSS_ANIMA.includes('transition:top .38s'));
  assert.ok(CSS_ANIMA.includes('[data-an-rolando] .conversations-list div[style*="contain: layout style"][style*="position: absolute"]{transition:none!important}'));
  assert.ok(CSS_ANIMA.includes('[data-an-entra] .conversation-panel{animation:ddAnEntra .26s'));
  assert.ok(CSS_ANIMA.includes('@keyframes ddAnEntra{from{opacity:.35;transform:translateY(6px)}}'), 'só opacidade e transform');
  assert.ok(!/view-transition|startViewTransition/.test(CSS_ANIMA + GLUE_ANIMA_JS + LOGICA_ANIMA_JS), 'sem View Transition (pausa a pintura)');
  const fora = CSS_ANIMA.split('\n').filter((l) => l.includes('{') && !l.startsWith('@') && !l.startsWith('html[data-dd-wap][data-dd-wa]'));
  assert.deepEqual(fora.filter((l) => !l.startsWith('[') ), [], 'toda regra no escopo');
  const reduz = CSS_ANIMA.slice(CSS_ANIMA.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(reduz.includes('transition:none') && reduz.includes('animation:none') && reduz.includes('.dd-an-onda{display:none}'));
});

test('ANIMA JS: sem biblioteca nem observador próprio; WAAPI e classes no <html>; 2 ouvintes do documento só enquanto ligada; sem confete; ponto de encaixe', () => {
  const j = LOGICA_ANIMA_JS + GLUE_ANIMA_JS;
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'eval(', 'fetch(', 'XMLHttpRequest', 'localStorage', 'confetti', 'autoAnimate', 'AutoAnimate', 'import(', '`', '${']) assert.ok(!j.includes(proibido), 'proibido: ' + proibido);
  assert.equal((j.match(/document\.addEventListener\(/g) ?? []).length, 2);
  assert.equal((j.match(/document\.removeEventListener\(/g) ?? []).length, 2);
  assert.ok(j.includes("document.addEventListener('scroll', anRolou, true)") && j.includes("document.addEventListener('pointerdown', anToque, true)"));
  assert.ok(j.includes('el.animate(LAN.quadrosDoNumero(s)'), 'WAAPI');
  assert.ok(j.includes('window.__ddAnimaEncaixe'), 'ponto de encaixe, sem a biblioteca');
  assert.ok(j.includes('anReduz()'), 'respeita movimento reduzido');
  assert.ok(j.includes('}, 400);'), 'a classe da troca sai em 400 ms');
});
