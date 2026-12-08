/** A tela do histórico antigo (bloco do menu.js): parseia, só LÊ, nunca monta HTML com texto de paciente, entra no menu.js e a rota tem CORS para o CRM. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { historicoAntigoJs, historicoAntigoJsLigado } = await import('./chatwoot-historico-antigo-ui.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { corsDoAssistente } = await import('../controllers/assistente.controller.js');

const ORIGEM = JSON.stringify('https://agente.exemplo.test');

test('DESLIGADO por padrão (a tabela nasce vazia); só CHATWOOT_HISTORICO_ANTIGO=1 põe o bloco; o JS parseia e o menu.js inteiro também', () => {
  for (const v of [undefined, '', '0', 'true', '2', ' ']) {
    assert.equal(historicoAntigoJsLigado({ CHATWOOT_HISTORICO_ANTIGO: v }), false, String(v));
    assert.equal(historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: v }), '');
  }
  assert.equal(historicoAntigoJsLigado({}), false);
  assert.equal(historicoAntigoJsLigado({ CHATWOOT_HISTORICO_ANTIGO: '1' }), true);
  const js = historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: '1' });
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('__AGENTE__'));
  const sem = process.env.CHATWOOT_HISTORICO_ANTIGO;
  delete process.env.CHATWOOT_HISTORICO_ANTIGO;
  assert.ok(!montarMenuJs('https://agente.exemplo.test').includes('__historicoAntigoDD'), 'sem a chave o menu.js não leva o bloco');
  process.env.CHATWOOT_HISTORICO_ANTIGO = '1';
  try {
    const m = montarMenuJs('https://agente.exemplo.test');
    assert.ok(m.includes('__historicoAntigoDD'));
    assert.doesNotThrow(() => new Function(m));
  } finally {
    if (sem === undefined) delete process.env.CHATWOOT_HISTORICO_ANTIGO;
    else process.env.CHATWOOT_HISTORICO_ANTIGO = sem;
  }
});

test('só lê: um único endereço do servidor, só GET, sem POST/PUT/DELETE; o login vai nos 3 cabeçalhos do CRM', () => {
  const js = historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: '1' });
  const enderecos = js.match(/\/api\/[a-z\/]+/g) ?? [];
  assert.deepEqual([...new Set(enderecos)], ['/api/public/historico/conversa']);
  assert.ok(!/method\s*:/.test(js), 'nenhum method: (fetch é GET)');
  for (const h of ['X-CW-Token', 'X-CW-Client', 'X-CW-Uid']) assert.ok(js.includes(h), h);
});

test('o texto do paciente entra por nó de texto: nada de innerHTML, insertAdjacentHTML nem eval', () => {
  const js = historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: '1' });
  for (const ruim of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'eval(', 'document.write', 'new Function']) assert.ok(!js.includes(ruim), ruim);
  assert.ok(js.includes('createTextNode') && js.includes('textContent'));
});

test('a tela: aviso e rótulos aprovados, pílula de data, não pula a lista, entra antes da 1ª mensagem e só com a 1ª já carregada', () => {
  const js = historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: '1' });
  assert.ok(js.includes('🕘 Mensagens de antes do Atende, do WhatsApp da clínica'));
  assert.ok(js.includes('🎤 Áudio') && js.includes('📎 Arquivo'));
  assert.ok(js.includes('#ffeecd') && js.includes('12.5px') && js.includes('7.5px') && js.includes('max-width:min(560px'));
  assert.ok(js.includes('scrollHeight') && js.includes('scrollTop'), 'compensa a rolagem');
  assert.ok(js.includes(".message-bubble-container") && js.includes("'message' + e.j.primeira"), 'espera a 1ª mensagem da conversa');
  assert.ok(js.includes('MutationObserver') && js.includes('400'), 'repõe depois do Vue, com freio');
  assert.ok(!/<h\d|data-dd-pausar/.test(js), 'nada no cabeçalho, nem na faixa da Sofia');
});

test('as duas aparências e o escuro têm cor própria (variáveis do modo WhatsApp e da aparência «WhatsApp Web»)', () => {
  const js = historicoAntigoJs(ORIGEM, { CHATWOOT_HISTORICO_ANTIGO: '1' });
  for (const v of ['--dd-wa-in', '--dd-wa-out', '--wa-in', '--wa-out', 'data-wap-escuro', 'html[data-dd-wap][data-dd-wa]']) assert.ok(js.includes(v), v);
});

test('CORS: o CRM pode chamar a rota (GET, com os 3 cabeçalhos do login), outra origem não', () => {
  const c = corsDoAssistente('/api/public/historico/conversa', 'https://crm.exemplo.test', ['https://crm.exemplo.test']);
  assert.ok(c);
  assert.deepEqual(c!.methods, ['GET', 'OPTIONS']);
  assert.ok(c!.allowedHeaders.includes('X-CW-Token'));
  assert.equal(corsDoAssistente('/api/public/historico/conversa', 'https://outro.exemplo.test', ['https://crm.exemplo.test']), null);
});
