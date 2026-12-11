/**
 * Os ícones do campo de texto do CRM (WhatsApp Web) — pedido do João, 11/12/2026: o ⚡ das respostas rápidas (e o 📅 do «Cadastrar e agendar») ficam como os ícones nativos: Phosphor, 14 px, traço fino,
 * cor dos outros ícones, e uns 10 px de folga até o texto digitado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { CSS_APERFEICOAR } = await import('./chatwoot-aparencia-aperfeicoar.js');

test('o ⚡ do campo fica como o ícone nativo: 14 px e uns 10 px de folga até o texto (o 19 px antigo saiu)', () => {
  assert.match(CSS_APERFEICOAR, /\[data-ap-resp\]::before\{content:""!important;width:14px!important;height:14px!important/);
  assert.doesNotMatch(CSS_APERFEICOAR, /\[data-ap-resp\]::before\{[^}]*19px/);
  assert.match(CSS_APERFEICOAR, /\.reply-box__top \.ProseMirror\{padding-left:10px!important\}/);
  assert.match(CSS_APERFEICOAR, /--dd-ap-raio:url\("data:image\/svg\+xml,[^"]*viewBox%3D'0%200%20256%20256'/, 'o raio é o Phosphor (grade de 256)');
});
