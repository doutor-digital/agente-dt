// Lote 3 da aparência «WhatsApp Web»: funções puras (áudio, rascunho, arquivar), CSS escopado e o JS gerado sem as construções proibidas no modo.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_LOTE3, LOGICA_LOTE3_JS } = await import('./chatwoot-aparencia-lote3.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type L3 = { duracaoDe(t: string): string; textoDaTranscricao(t: string): string; rascunhosDe(j: string | null): Record<string, string>; rotuloArquivar(t: string): string };
const L = new Function(LOGICA_LOTE3_JS)() as L3;

test('LOTE 3 duração do áudio: parado mostra o total, tocando mostra o tempo que corre', () => {
  assert.equal(L.duracaoDe('0:00 / 0:07'), '0:07');
  assert.equal(L.duracaoDe('00:00 / 01:05'), '1:05');
  assert.equal(L.duracaoDe('0:03 / 0:07'), '0:03');
  assert.equal(L.duracaoDe('2:09 / 10:00'), '2:09');
  assert.equal(L.duracaoDe('sem tempo'), '');
  assert.equal(L.duracaoDe('0:00 / 0:00'), '', 'duração ainda desconhecida: nada a mostrar');
});

test('LOTE 3 transcrição: só o texto depois de «Transcrição do áudio:», sem aspas e sem a hora no fim', () => {
  assert.equal(L.textoDaTranscricao('🔒 🎙️ Transcrição do áudio:\n«Tá bom, fico no aguardo.»'), 'Tá bom, fico no aguardo.');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: «Bom dia» 13:44'), 'Bom dia');
  assert.equal(L.textoDaTranscricao('Transcrição do áudio: «Bom dia» Dec 8, 1:44 PM'), 'Bom dia');
  assert.equal(L.textoDaTranscricao('outra nota qualquer'), '');
  assert.equal(L.textoDaTranscricao(''), '');
});

test('LOTE 3 rascunho: só caixas «Responder» (draft-<id>-REPLY), texto limpo e curto; JSON ruim não quebra', () => {
  const j = JSON.stringify({ 'draft-12-REPLY': '  *oi*   tudo\nbem?  ', 'draft-13-NOTE': 'nota', 'draft-14-REPLY': '   ', 'x': 'y', 'draft-15-REPLY': 'a'.repeat(300) });
  const r = L.rascunhosDe(j);
  assert.deepEqual(Object.keys(r).sort(), ['12', '15']);
  assert.equal(r['12'], 'oi tudo bem?');
  assert.equal(r['15']!.length, 120);
  assert.deepEqual(L.rascunhosDe('{quebrado'), {});
  assert.deepEqual(L.rascunhosDe(null), {});
  assert.deepEqual(L.rascunhosDe('[1,2]'), {});
});

test('LOTE 3 arquivar: «Resolver…» vira arquivar, «Reabrir…» vira desarquivar, o resto fica', () => {
  assert.equal(L.rotuloArquivar('Resolver'), 'arq');
  assert.equal(L.rotuloArquivar('  Resolver conversa'), 'arq');
  assert.equal(L.rotuloArquivar('Reabrir'), 'des');
  assert.equal(L.rotuloArquivar('Pendente'), '');
  assert.equal(L.rotuloArquivar(''), '');
});

test('LOTE 3 CSS: tudo escopado na escolha «WhatsApp Web», sem barra invertida, só imagens data: e o estouro de 20 px do celular', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_LOTE3.includes('\\'), 'sem barra invertida (derruba a regra no template literal)');
  assert.ok(!/url\((?!"data:image\/svg\+xml,)/.test(CSS_LOTE3), 'só imagens data: embutidas');
  const linhas = CSS_LOTE3.split('\n').filter((l) => l && !l.startsWith('/*'));
  for (const l of linhas) {
    const corpoMedia = /^@media[^{]*\{ (.*) \}$/.exec(l);
    const regra = corpoMedia ? corpoMedia[1]! : l;
    for (const s of regra.slice(0, regra.indexOf('{')).split(',')) assert.ok(s.trim().startsWith(P), `fora do escopo: ${s.slice(0, 90)}`);
  }
  assert.ok(linhas.some((l) => l.includes('max-width:767px') && l.includes(`${P} .conversations-list-wrap{min-width:0!important;max-width:100vw!important}`)), 'a lista não estoura no celular');
  assert.ok(CSS_LOTE3.includes('content:"Rascunho: "'), 'o espaço inseparável vai literal');
  assert.ok(CSS_LOTE3.includes('content:"Arquivar"') && CSS_LOTE3.includes('content:"Desarquivar"'));
  assert.ok(CSS_LOTE3.includes('content:attr(data-wap-dur)'), 'duração embaixo do áudio');
  assert.ok(!CSS_LOTE3.includes('data-wap-escuro'), 'o tema escuro é do lote 4');
});

test('LOTE 3 JS gerado: entra no modo, só mexe com html[data-dd-wap], desfaz ao voltar a «Atual» e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(js.includes('function atualizarLote3()') && js.includes('function limparLote3()') && js.includes("hasAttribute('data-dd-wap')"));
  assert.ok(!js.includes('__LOTE3__'), 'o marcador foi substituído');
  const bloco = js.slice(js.indexOf('var L3 = (function(){'), js.indexOf('function atualizarLote3()') + 700);
  for (const proibido of ['MutationObserver', 'setTimeout', 'setInterval', 'innerHTML', 'eval(', 'document.addEventListener', '`']) assert.ok(!bloco.includes(proibido), `proibido: ${proibido}`);
  assert.ok(!/\.(post|put|patch|delete)\(/.test(bloco), 'nenhuma escrita no Chatwoot');
  assert.doesNotThrow(() => new Function(js.replace(/^\s*<script[^>]*>|<\/script>\s*$/g, '')), 'sintaxe do JS gerado');
});
