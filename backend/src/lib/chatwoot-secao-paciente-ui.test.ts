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

const { secaoPacienteJs, secaoPacienteLigada, contasDaSecaoPaciente, _secaoPacienteJsSemChave } = await import('./chatwoot-secao-paciente-ui.js');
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
  assert.ok(!js.includes('__CONTAS__'));
});

test('as contas da chave vão DENTRO do script (o menu.js é de todas as contas): ids inteiros positivos, únicos; lixo é ignorado', () => {
  assert.deepEqual(contasDaSecaoPaciente({ CHATWOOT_SECAO_PACIENTE_CONTAS: '1, 7,x,7,-3' } as NodeJS.ProcessEnv), [1, 7]);
  const js = secaoPacienteJs(AGENTE, { CHATWOOT_SECAO_PACIENTE_CONTAS: '1, 7,x,7' } as NodeJS.ProcessEnv);
  assert.match(js, /CONTAS = \[1,7\]/);
  assert.match(js, /CONTAS\.indexOf\(Number\(c\)\) >= 0/);
  assert.ok(!js.includes('__CONTAS__'));
});

test('o bloco procura a lista dentro do painel do contato (section > div.max-w-sm.fixed), nunca um .list-group solto da tela', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  assert.ok(js.includes("document.querySelector('section > div.max-w-sm.fixed .list-group')"));
  assert.ok(!js.includes("querySelector('.list-group')"));
});

/** Roda o script num «navegador» de mentira, já na aparência «WhatsApp Web», na página `caminho`; devolve o que ele pediu e o que desenhou. */
function navegadorDeMentira(caminho: string, contas: number[], resposta?: unknown) {
  const pedidos: string[] = [];
  const agendados: Array<() => void> = [];
  const longos: Array<() => void> = []; // os tetos de tempo (≥ 10 s): só rodam quando o teste manda

  const el = (): any => {
    const e: any = { filhos: [] as any[], attrs: {} as Record<string, string>, className: '', textContent: '', scrollHeight: 0, clientHeight: 0, scrollTop: 0, parentElement: null };
    e.setAttribute = (k: string, v: string) => { e.attrs[k] = v; };
    e.getAttribute = (k: string) => (k in e.attrs ? e.attrs[k] : null);
    e.appendChild = (f: any) => { e.filhos.push(f); f.parentElement = e; return f; };
    e.addEventListener = () => {};
    e.remove = () => { if (e.parentElement) e.parentElement.filhos = e.parentElement.filhos.filter((x: any) => x !== e); e.parentElement = null; };
    e.querySelector = (sel: string) => (sel.startsWith(':scope > [data-dd-paciente]') ? (e.filhos.find((f: any) => f.attrs['data-dd-paciente'] !== undefined) ?? null) : null);
    e.insertBefore = (n: any) => { e.filhos.push(n); n.parentElement = e; };
    return e;
  };
  const pai = el();
  const lista = el();
  pai.appendChild(lista);
  const documento: any = {
    cookie: 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 't', client: 'c', uid: 'u' })),
    visibilityState: 'visible',
    body: el(),
    head: el(),
    documentElement: Object.assign(el(), { hasAttribute: (n: string) => n === 'data-dd-wap' }),
    createElement: () => el(),
    querySelector: (sel: string) => (sel === 'section > div.max-w-sm.fixed .list-group' ? lista : null),
    addEventListener: () => {},
  };
  const janela: any = {};
  janela.top = janela;
  const contexto: any = {
    window: janela,
    document: documento,
    location: { pathname: caminho },
    fetch: (url: string) => { pedidos.push(String(url)); return resposta === undefined ? new Promise(() => {}) : Promise.resolve({ ok: true, json: () => Promise.resolve(resposta) }); },
    MutationObserver: class { observe() {} },
    setTimeout: (f: () => void, ms?: number) => { (Number(ms) >= 10000 ? longos : agendados).push(f); return 1; },
    setInterval: () => 1,
    Date,
    Object,
    JSON,
    Number,
    decodeURIComponent,
    Error,
  };
  vm.runInNewContext(_secaoPacienteJsSemChave(AGENTE, contas), contexto);
  for (let i = 0; i < 5 && agendados.length; i++) agendados.splice(0).forEach((f) => f());
  /** o texto de tudo que foi desenhado no cartão (o que a atendente lê) */
  const textos = (): string[] => {
    const out: string[] = [];
    const ande = (n: any) => { if (n.textContent) out.push(n.textContent); (n.filhos ?? []).forEach(ande); };
    pai.filhos.filter((f: any) => f.attrs['data-dd-paciente'] !== undefined).forEach(ande);
    return out;
  };
  /** deixa a resposta do servidor de mentira chegar e roda de novo o que a tela agendou */
  const fluir = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((ok) => setImmediate(ok));
      agendados.splice(0).forEach((f) => f());
    }
  };
  const estourar = () => { longos.splice(0).forEach((f) => f()); agendados.splice(0).forEach((f) => f()); };
  return { estourar, pedidos, desenhou: () => pai.filhos.some((f: any) => f.attrs['data-dd-paciente'] !== undefined), textos, fluir };
}

test('conta FORA da lista: nenhum pedido ao servidor e nenhum cartão; conta da lista: pede UMA vez e desenha', () => {
  const fora = navegadorDeMentira('/app/accounts/2/conversations/31', [1]);
  assert.deepEqual(fora.pedidos, []);
  assert.equal(fora.desenhou(), false);
  const dentro = navegadorDeMentira('/app/accounts/1/conversations/31', [1]);
  assert.equal(dentro.pedidos.length, 1);
  assert.match(dentro.pedidos[0]!, /\/api\/public\/paciente\/conversa\?conversa=31&conta=1$/);
  assert.equal(dentro.desenhou(), true);
  const sem = navegadorDeMentira('/app/accounts/12/conversations/31', [1, 2]);
  assert.deepEqual(sem.pedidos, [], '12 não é 1 nem 2');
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

test('«nao_conferido» (cadastro sem DDD ou sem telefone): a tela NÃO afirma «é» nem «não é» paciente, pede para confirmar o nome e não mostra dado', async () => {
  const tela = navegadorDeMentira('/app/accounts/1/conversations/31', [1], { estado: 'nao_conferido' });
  await tela.fluir();
  const t = tela.textos().join(' | ');
  assert.match(t, /Não deu para conferir pelo telefone/);
  assert.match(t, /Confirme o nome com o paciente/);
  assert.match(t, /Tentar de novo/);
  assert.ok(!/Ainda não é paciente/.test(t), t);
  assert.ok(!/não tem cadastro de paciente/.test(t), t);
  assert.ok(!/Cadastro na clínica:/.test(t), t);
  assert.ok(!/Pagamentos no Caixa/.test(t), t);
  // o texto do script também: «Ainda não é paciente» continua só no ramo de «nao_paciente», que tem prova
  const js = _secaoPacienteJsSemChave(AGENTE);
  const ramoConferir = js.slice(js.indexOf("j.estado === 'nao_conferido'"), js.indexOf("if (j.estado !== 'achou'"));
  assert.ok(ramoConferir.length > 50 && !ramoConferir.includes('Ainda não é paciente'));
});

test('pedido sem resposta não fica em «Lendo…» para sempre: passou o teto, mostra «Não consegui ler agora» com «Tentar de novo»', () => {
  const tela = navegadorDeMentira('/app/accounts/1/conversations/31', [1]); // o servidor de mentira nunca responde
  assert.match(tela.textos().join(' | '), /Lendo o cadastro na clínica/);
  tela.estourar();
  const t = tela.textos().join(' | ');
  assert.doesNotMatch(t, /Lendo o cadastro/);
  assert.match(t, /Não consegui ler agora/);
  assert.match(t, /Tentar de novo/);
  assert.equal(tela.pedidos.length, 1, 'não pede de novo na hora');
});

test('«nao_paciente» (com prova) continua dizendo que não é paciente; estado que a tela não conhece NUNCA afirma nada nem desenha dado', async () => {
  const prova = navegadorDeMentira('/app/accounts/1/conversations/31', [1], { estado: 'nao_paciente' });
  await prova.fluir();
  assert.match(prova.textos().join(' | '), /Ainda não é paciente/);
  const novo = navegadorDeMentira('/app/accounts/1/conversations/31', [1], { estado: 'estado_do_futuro', nome: 'Fulana Teste', linhas: [{ rotulo: 'X', texto: 'Y' }] });
  await novo.fluir();
  const t = novo.textos().join(' | ');
  assert.match(t, /Não consegui ler agora/);
  assert.ok(!/Ainda não é paciente|Fulana|Cadastro na clínica/.test(t), t);
});

test('«nao_conferido» e «indisponivel» são lidos de novo em 2 min (não ficam como certeza por 5 min)', () => {
  const js = _secaoPacienteJsSemChave(AGENTE);
  assert.match(js, /if \(e\.j\.estado === 'indisponivel' \|\| e\.j\.estado === 'nao_conferido'\) e\.retry = Date\.now\(\) \+ RETRY_MS/);
  assert.match(js, /e\.estado === 'pronto' && \(e\.j\.estado === 'indisponivel' \|\| e\.j\.estado === 'nao_conferido'\)/);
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
