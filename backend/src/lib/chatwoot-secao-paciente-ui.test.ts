/**
 * A tela da seção «Paciente»: o JavaScript do menu.js parseia, só age na aparência «WhatsApp Web», só lê e escreve texto por `textContent`, e só entra com a chave ligada.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { secaoPacienteJs, secaoPacienteLigada, _secaoPacienteJsSemChave } = await import('./chatwoot-secao-paciente-ui.js');
const AGENTE = JSON.stringify('https://agente.exemplo.test');

test('sem a chave o bloco NÃO existe (o menu.js não muda um byte); com conta na chave, existe', () => {
  assert.equal(secaoPacienteJs(AGENTE, {} as NodeJS.ProcessEnv), '');
  assert.equal(secaoPacienteJs(AGENTE, { CHATWOOT_SECAO_PACIENTE_CONTAS: '' } as NodeJS.ProcessEnv), '');
  assert.equal(secaoPacienteJs(AGENTE, { CHATWOOT_SECAO_PACIENTE_CONTAS: 'abc, 0, -2' } as NodeJS.ProcessEnv), '');
  assert.ok(secaoPacienteJs(AGENTE, { CHATWOOT_SECAO_PACIENTE_CONTAS: '1' } as NodeJS.ProcessEnv).length > 1000);
  assert.equal(secaoPacienteLigada({ CHATWOOT_SECAO_PACIENTE_CONTAS: '1,7' } as NodeJS.ProcessEnv), true);
});

test('o JavaScript PARSEIA, e a origem do servidor entra já em JSON', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(js.includes('"https://agente.exemplo.test"'));
  assert.ok(!js.includes('__AGENTE__'));
});

test('só aparece na aparência «WhatsApp Web»: a CSS é toda sob html[data-dd-wap] e o script confere o atributo antes de pedir ou desenhar qualquer coisa', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  assert.match(js, /hasAttribute\('data-dd-wap'\)/);
  const css = js.slice(js.indexOf('function css()'), js.indexOf('function garantirEstilo'));
  assert.ok(css.includes("var R = 'html[data-dd-wap] ['"), 'prefixo único das regras');
  assert.ok(!/(^|[}'])\s*\[data-dd-paciente\]\s*\{/.test(css), 'nenhuma regra solta fora de html[data-dd-wap]');
  assert.match(js, /if \(!ligado\(\)\) \{ tirar\(\); return; \}/);
});

test('só lê e nunca monta HTML a partir de dado: nada de innerHTML, insertAdjacentHTML, document.write, eval, e só GET', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  for (const proibido of ['innerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', "method: 'POST'", "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'", 'outerHTML']) assert.ok(!js.includes(proibido), proibido);
  assert.match(js, /textContent/);
  assert.match(js, /\/api\/public\/paciente\/conversa\?conversa=/);
  assert.ok(!js.includes('`'), 'sem crase dentro do String.raw');
});

test('os estados têm texto de recepção: lendo, não é paciente, vários, indisponível com «Tentar de novo»', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  for (const t of ['Lendo o cadastro na clínica', 'Ainda não é paciente', 'mais de um cadastro', 'nenhum dado é mostrado', 'Não consegui ler agora', 'Tentar de novo', 'Pagamentos no Caixa', 'Cadastro na clínica: ']) assert.ok(js.includes(t), t);
});

test('sem telefone ou caixa sem clínica: o bloco sai (não aparece «Paciente» em Instagram)', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  assert.match(js, /e\.j\.estado === 'sem_telefone' \|\| e\.j\.estado === 'sem_franquia'/);
});

test('entra no menu.js só com a chave, como bloco independente (try/catch)', async () => {
  const { montarMenuJs } = await import('../controllers/funil.controller.js');
  const com = { ...process.env, CHATWOOT_SECAO_PACIENTE_CONTAS: '1' };
  const antes = process.env.CHATWOOT_SECAO_PACIENTE_CONTAS;
  try {
    delete process.env.CHATWOOT_SECAO_PACIENTE_CONTAS;
    const sem = montarMenuJs('https://agente.exemplo.test');
    assert.ok(!sem.includes('__secaoPacienteDD'));
    process.env.CHATWOOT_SECAO_PACIENTE_CONTAS = com.CHATWOOT_SECAO_PACIENTE_CONTAS;
    const ligado = montarMenuJs('https://agente.exemplo.test');
    assert.ok(ligado.includes('__secaoPacienteDD'));
    assert.doesNotThrow(() => new vm.Script(ligado));
    assert.ok(ligado.startsWith(sem.slice(0, 2000)), 'o resto do menu.js é o mesmo');
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_SECAO_PACIENTE_CONTAS;
    else process.env.CHATWOOT_SECAO_PACIENTE_CONTAS = antes;
  }
});

test('o navegador da clínica consegue chamar a rota (CORS só para a origem do CRM, só GET, só os cabeçalhos do login)', async () => {
  const { corsDoAssistente } = await import('../controllers/assistente.controller.js');
  const c = corsDoAssistente('/api/public/paciente/conversa', 'https://crm.exemplo.test', ['https://crm.exemplo.test']);
  assert.deepEqual(c?.methods, ['GET', 'OPTIONS']);
  assert.deepEqual(c?.allowedHeaders, ['X-CW-Token', 'X-CW-Client', 'X-CW-Uid']);
  assert.equal(c?.credentials, false);
  assert.equal(corsDoAssistente('/api/public/paciente/conversa', 'https://outro.exemplo.test', ['https://crm.exemplo.test']), null);
});
