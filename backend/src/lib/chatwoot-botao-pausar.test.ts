/**
 * Botão «Pausar a Sofia» na conversa (menu.js): ligado por padrão (só CHATWOOT_BOTAO_PAUSAR=0 desliga), textos para leigas, só usa os endpoints da pausa que já existem,
 * a CORS deixa o menu chamá-los, e o servidor diz se a Sofia do CRM está ligada para a unidade (senão o botão não aparece).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { botaoPausarJs, botaoPausarLigado } = await import('./chatwoot-botao-pausar.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { corsDoAssistente, sofiaDoCrmAtiva } = await import('../controllers/assistente.controller.js');
const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
const { DO_CATALOGO, FIXAS } = await import('./robos-automacoes.js');

const AGENTE = 'https://agente.exemplo.test';
const ORIGEM = JSON.stringify(AGENTE);

test('ligado por padrão: só CHATWOOT_BOTAO_PAUSAR=0 tira o bloco do menu.js; o menu inteiro continua parseando', () => {
  for (const v of [undefined, '', '1', 'true', 'sim']) assert.equal(botaoPausarLigado({ CHATWOOT_BOTAO_PAUSAR: v }), true, String(v));
  assert.equal(botaoPausarLigado({ CHATWOOT_BOTAO_PAUSAR: '0' }), false);
  assert.equal(botaoPausarLigado({ CHATWOOT_BOTAO_PAUSAR: ' 0 ' }), false);
  assert.equal(botaoPausarJs(ORIGEM, { CHATWOOT_BOTAO_PAUSAR: '0' }), '');
  const antes = process.env.CHATWOOT_BOTAO_PAUSAR;
  try {
    delete process.env.CHATWOOT_BOTAO_PAUSAR;
    const js = montarMenuJs(AGENTE);
    assert.ok(js.includes('__botaoPausarDD'), 'sem configuração nenhuma, o bloco entra no menu.js');
    assert.doesNotThrow(() => new Function(js), 'o menu.js inteiro continua parseando');
    assert.ok(js.includes(';try{\n(function(){\n  if (window.top !== window || window.__botaoPausarDD)'), 'bloco independente: dentro do próprio try');
    process.env.CHATWOOT_BOTAO_PAUSAR = '0';
    const sem = montarMenuJs(AGENTE);
    assert.ok(!sem.includes('__botaoPausarDD'), 'com =0 o menu volta a ser o de antes');
    assert.doesNotThrow(() => new Function(sem));
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_BOTAO_PAUSAR;
    else process.env.CHATWOOT_BOTAO_PAUSAR = antes;
  }
});

test('o bloco parseia, usa SÓ os endpoints da pausa que já existem, nunca innerHTML, e escreve só com o clique', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.length > 500);
  assert.doesNotThrow(() => new Function(js));
  assert.ok(js.includes('var AGENTE = ' + ORIGEM + ','), 'o endereço do servidor entra como JSON');
  const rotas = [...js.matchAll(/\/api\/public\/[a-z/-]+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(rotas)], ['/api/public/assistente/pausa']);
  assert.equal((js.match(/innerHTML/g) ?? []).length, 0);
  assert.equal((js.match(/method: 'POST'/g) ?? []).length, 1, 'um único POST, dentro do clique');
  const posPost = js.indexOf("method: 'POST'");
  assert.ok(js.lastIndexOf('function executar', posPost) > js.lastIndexOf('function ler', posPost), 'o POST está em executar()');
  assert.ok(js.includes("acao: queria"), 'o mesmo botão pausa e devolve');
  assert.ok(js.includes("executar(id, conta, 'pausar')") && js.includes("executar(id, conta, 'reativar')"));
  assert.ok(js.includes('j.sofia !== false'), 'unidade com a Sofia desligada: a faixa não aparece');
  assert.ok(js.includes('r.status === 422'), 'conversa de caixa sem Sofia: a faixa não aparece');
  assert.ok(!/r\.status === (401|403|404|400)/.test(js), 'login que girou ou erro passageiro NÃO some com a faixa para sempre: tenta de novo');
  assert.ok(js.includes('est.retry = Date.now() + 120000'), 'erro passageiro: nova tentativa em 2 min');
  assert.ok(js.includes('if (j.sofia === false) { est.aplicavel = false; return; }'), 'o POST também diz se a Sofia foi desligada');
  assert.ok(js.includes('> 90000'), 'só relê quando já passaram 90 s da última leitura');
  assert.ok(js.includes('wrap.insertBefore(b, cab.nextSibling);'), 'entra DEPOIS do cabeçalho de verdade (nunca como 1º filho)');
  assert.ok(!js.includes('wrap.firstChild'), 'nada de inserir como 1º filho: o modo WhatsApp dá estilo de cabeçalho ao 1º filho da conversa');
  assert.ok(!/[`]|\$\{/.test(js), 'sem crase nem interpolação dentro do String.raw');
});

test('pausar NUNCA grava no primeiro clique: o botão só abre a pergunta; o POST fica no «Sim, pausar»', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes("function(){ est.confirmando = true; est.aviso = ''; est.avisoAte = 0; agora(); }"), 'o botão «Pausar a Sofia» só abre a pergunta');
  assert.ok(!js.includes('window.confirm('), 'a pergunta é da própria faixa (os botões dizem «Sim, pausar» / «Não, deixar como está»), não o OK/Cancelar do navegador');
  const sim = js.indexOf("'Sim, pausar'");
  assert.ok(sim > 0 && js.indexOf("executar(id, conta, 'pausar')", sim) > sim);
  assert.equal((js.match(/executar\(id, conta, 'pausar'\)/g) ?? []).length, 1, 'só o «Sim» pausa');
  assert.ok(js.includes('A Sofia vai parar de responder este paciente e a conversa fica com você. Pausar?'));
  assert.ok(js.includes("'Não, deixar como está'"));
});

test('textos para leigas: português simples, quem pausou e desde quando, quando volta, resultado visível e erro sem jargão', () => {
  const js = botaoPausarJs(ORIGEM, {});
  for (const t of [
    '🤖 A Sofia está respondendo este paciente',
    "'Pausar a Sofia'",
    '✋ Você está atendendo — a Sofia não responde este paciente',
    "'Devolver para a Sofia'",
    'Ela volta sozinha quando você clicar em «Resolver» nesta conversa.',
    'Pausada porque a clínica respondeu pelo celular',
    "'Pausada por ' + por",
    '✓ Pronto! A Sofia parou de responder este paciente. A conversa está com você.',
    '✓ Pronto! A Sofia voltou a responder este paciente.',
    'Não consegui pausar agora. Tente de novo ou chame o suporte.',
    'Não consegui devolver agora. Tente de novo ou chame o suporte.',
    "'hoje às '",
    "'ontem às '",
  ]) assert.ok(js.includes(t), `falta o texto: ${t}`);
  // o que a pessoa lê não tem jargão (olha só os textos entre aspas simples, não o nome das variáveis nem os comentários)
  const textos = [...js.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]!).filter((x) => /[a-zà-ú]{4,}.* [a-zà-ú]{3,}/i.test(x) && !x.startsWith('[') && !x.includes('{'));
  const lido = textos.join(' | ');
  for (const proibida of [/\bIA\b/, /\bbot\b/i, /etiqueta/i, /webhook/i, /\b4\d\d\b/, /\b5\d\d\b/, /erro/i, /falhou/i, /ia-pausada/i, /\bAPI\b/]) {
    assert.ok(!proibida.test(lido.replace(/<[^>]*>/g, '')), `jargão na tela: ${proibida} em «${lido}»`);
  }
  // a mensagem de falha é sempre a mesma, sem repassar a mensagem técnica do servidor
  assert.ok(!js.includes('j.error'), 'o texto do servidor nunca vai para a tela');
  // o servidor releu a conversa: só diz «Pronto» se ela ficou como a pessoa pediu
  assert.ok(js.includes("!!j.pausada !== (queria === 'pausar')"));
});

test('leitura velha não desfaz o clique: cada clique troca a «geração» e a resposta de uma leitura que começou antes é descartada', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes('var g = est.geracao;'), 'a leitura anota a geração ao começar');
  assert.ok(js.includes('g !== est.geracao'), 'e descarta a resposta se um clique mexeu nela no meio');
  assert.equal((js.match(/est\.geracao\+\+/g) ?? []).length, 2, 'o clique troca a geração ao começar e ao terminar');
});

test('conversa já resolvida: a faixa não promete que a Sofia volta ao clicar em «Resolver» (não há o que clicar); o servidor diz o status', async () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes('est.resolvida ? ') && js.includes('Esta conversa já está resolvida: clique em «Devolver para a Sofia» quando quiser que ela volte.'));
  assert.ok(js.includes('est.resolvida = !!(j && j.resolvida)') && js.includes('est.resolvida = !!j.resolvida'), 'lê `resolvida` do GET e do POST');
  const { portaDaPausaDoChatwoot } = await import('./chatwoot-pausa.js');
  const { criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
  for (const [status, esperado] of [['resolved', 'resolved'], ['open', 'open'], [undefined, null]] as const) {
    const ctx = criarContextoChatwoot(
      { url: 'https://crm.exemplo.test', conta: 1, token: 'token-de-teste' },
      { fetch: (async () => new Response(JSON.stringify({ id: 7, labels: ['ia-pausada'], status, meta: { assignee: { id: 3 } }, custom_attributes: {} }), { status: 200 })) as typeof fetch },
    );
    const c = await portaDaPausaDoChatwoot(ctx, { token: 't', client: 'c', uid: 'u' }).conversa(7);
    assert.equal(c.status, esperado, String(status));
    assert.deepEqual(c.etiquetas, ['ia-pausada']);
  }
});

test('a faixa verde só vale quando a Sofia responderia de verdade: calada = faixa cinza com o motivo em português simples (e SEM «Pausar» quando o motivo é de regra viva)', () => {
  const js = botaoPausarJs(ORIGEM, {});
  for (const t of [
    'A Sofia não responde este paciente: ele já está em tratamento — a equipe atende.',
    'A Sofia não responde este paciente: a conversa foi passada para a equipe — a equipe atende.',
    "'A Sofia está pausada na clínica toda' + (c.ate ? (new Date(c.ate).getTime() - Date.now() > 400 * 86400000 ? ' por tempo indeterminado' : ' até ' + quando(c.ate)) : '') + ' — a equipe atende.'",
    'A Sofia está fora do horário dela agora — a equipe atende.',
    'A Sofia não responde este paciente: falta o telefone dele no cadastro — a equipe atende.',
    'A Sofia não está atendendo esta clínica agora — a equipe atende.',
    'A Sofia não responde este paciente agora — a equipe atende.',
    // o que só o Kommo e a franquia sabem (última decisão gravada)
    'A Sofia não responde este paciente: ele está sendo atendido pelo Kommo — a equipe precisa responder.',
    'A Sofia não respondeu este paciente porque não conseguiu conferir o cadastro dele no Kommo — a equipe precisa responder.',
    'A Sofia já respondeu o máximo de mensagens que ela pode por dia nesta clínica — a equipe precisa responder.',
    'A Sofia não respondeu este paciente porque o cadastro da clínica indica que ele já é paciente (ou não deu para conferir) — a equipe precisa responder.',
    "' por tempo indeterminado'",
    "'Última verificação da Sofia: '",
  ]) assert.ok(js.includes(t), `falta o texto: ${t}`);
  assert.ok(js.includes("est.calada ? 'calada'"), 'modo próprio (cinza)');
  assert.ok(js.includes('[data-dd-pausar="calada"]') || js.includes('\'="calada"]\''), 'a cor cinza existe');
  // grupo e contato interno: nenhuma faixa
  assert.ok(js.includes("est.calada.motivo === 'grupo' || est.calada.motivo === 'interno'") && js.includes('j.sofia !== false && !semFaixa'), 'grupo/interno: sem faixa');
  assert.ok(js.includes('if (semFaixa && j.pausada) { est.calada = null; semFaixa = false; }'), 'grupo/interno já pausado à mão: a faixa laranja fica (dá para devolver)');
  // «Pausar a Sofia» só na faixa verde e na cinza por DECISÃO GRAVADA (`desde`: Kommo, franquia, teto); a cinza por regra viva só pode ter «Devolver» (o comportamento está no teste de DOM abaixo)
  const iCalada = js.indexOf('} else if (est.calada) {');
  const iPausada = js.indexOf('} else if (est.pausada) {', iCalada);
  const blocoCalada = js.slice(iCalada, iPausada);
  assert.ok(blocoCalada.includes('} else if (est.calada.desde) {') && blocoCalada.includes("'Pausar a Sofia'"), 'cinza por decisão gravada oferece Pausar');
  assert.ok(blocoCalada.includes("'Devolver para a Sofia'"), 'pausada à mão E calada: dá para devolver');
  const iAtiva = js.indexOf("titulo = '🤖 A Sofia está respondendo este paciente';");
  assert.ok(iAtiva > iPausada, 'o texto verde só existe no último ramo (sem calada e sem pausa)');
  assert.ok(js.includes('est.calada = j && j.calada && typeof j.calada.motivo'), 'lê `calada` do GET');
  assert.ok(js.includes('if (est.pausada || (est.calada && !est.calada.desde)) est.confirmando = false;'), 'se a Sofia ficou calada por regra viva com a pergunta aberta, a pergunta some (a calada por decisão gravada ainda pode ser pausada)');
  // nenhum jargão nos textos novos
  const lido = [...js.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]!).filter((x) => /(a equipe atende|Sofia)/.test(x)).join(' | ');
  for (const proibida of [/\bIA\b/, /\bbot\b/i, /etiqueta/i, /webhook/i, /servidor/i, /\b[45]\d\d\b/, /ia-pausada/i, /\bAPI\b/]) assert.ok(!proibida.test(lido), `jargão na tela: ${proibida}`);
});

test('nits da rodada 3: a leitura de uma conversa que já saiu não adia a nova; 200 sem JSON vale «pode ter pausado»; pausa até 2099 não vira data', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes("if (est.chave === conta + '/' + id) est.retry = Date.now() + 120000;"), 'o erro da conversa anterior não adia a nova');
  assert.ok(js.includes("return { __semJson: true }") && js.includes("if (r.ok && (j == null || j.__semJson)) { var ei = new Error('sem json'); ei.talvez = true; throw ei; }"), '200 com JSON inválido: o servidor respondeu OK, então «pode ter pausado»');
  assert.ok(js.includes('> 400 * 86400000 ? \' por tempo indeterminado\''), 'pausa de anos: «por tempo indeterminado»');
});

test('um clique na faixa velha (até 400 ms depois de trocar de conversa) não vale: cada botão confere a conversa da URL', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes('function aindaAqui(id, conta){ return conversaDaUrl() === id && contaDaUrl() === conta; }'));
  assert.ok(js.includes('b.onclick = function(){ if (id != null && !aindaAqui(id, conta)) { agora(); return; } fn(); };'), 'o botão só age se a conversa é a da tela');
  assert.ok(js.includes('!aindaAqui(id, conta)) return;') && js.includes('function executar(id, conta, queria){'), 'e o POST confere de novo');
  // todos os botões da conversa passam id e conta (o atalho da clínica toda, que não grava, não precisa)
  const botoes = js.match(/botao\('dd-(laranja|verde|neutro)'[^\n]*/g) ?? [];
  assert.ok(botoes.length >= 4 && botoes.every((b) => b.includes(', id, conta)')), 'todo botão amarrado ao id da conversa');
});

test('releitura falhou depois de gravar: «Pode ter pausado — confira em alguns segundos.» (e confere de novo); falha de verdade segue «Não consegui…»', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes('Pode ter pausado — confira em alguns segundos.') && js.includes('Pode ter devolvido — confira em alguns segundos.'));
  assert.ok(js.includes('er.talvez = !!(j && j.feito)'), 'o servidor diz que gravou e só não conferiu');
  assert.ok(js.includes('if (est.talvez) setTimeout(function(){ est.ultima = 0; agendar(); }, 4000);'), 'confere de novo em poucos segundos');
  assert.ok(js.includes('Não consegui pausar agora. Tente de novo ou chame o suporte.'));
  assert.ok(js.includes('var ate = est.avisoAte = Date.now() + 9000; setTimeout(function(){ if (est.avisoAte === ate)'), 'o aviso velho não apaga o aviso novo');
});

test('cores: verde na ativa, laranja na pausada; botão grande; resposta imediata ao clique (sem o freio de 400 ms) e sem recarregar a página', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes('background:#e6f6ea') && js.includes('border-left:6px solid #1b7f45'), 'verde');
  assert.ok(js.includes('background:#fff1e0') && js.includes('border-left-color:#c2570a'), 'laranja');
  assert.ok(js.includes('min-height:40px'), 'botão grande para clicar');
  assert.ok(js.includes('function agora(){'), 'o clique redesenha na hora');
  assert.ok(!/location\.(reload|href\s*=)/.test(js), 'nunca recarrega a página');
  assert.ok(js.includes("'[' + BARRA + '=\"pausada\"]'"), 'o seletor do atributo está escrito certo');
});

test('CORS: o menu (origem do Chatwoot) pode LER e MUDAR a pausa; outra origem e outras rotas seguem fechadas', () => {
  const cw = 'https://crm.exemplo.test';
  const c = corsDoAssistente('/api/public/assistente/pausa', cw, [cw]);
  assert.ok(c);
  assert.deepEqual(c!.methods.sort(), ['GET', 'OPTIONS', 'POST']);
  assert.ok(c!.allowedHeaders.includes('Content-Type') && c!.allowedHeaders.includes('X-CW-Token'));
  assert.equal(c!.credentials, false);
  assert.equal(corsDoAssistente('/api/public/assistente/pausa', 'https://outro.test', [cw]), null, 'só a origem do Chatwoot');
  assert.equal(corsDoAssistente('/api/public/assistente/sugerir', cw, [cw]), null, 'as outras rotas do painel continuam sem CORS');
});

test('só onde há Sofia LIGADA: só no papel e desligada = não (o servidor manda sofia: false)', () => {
  const SLUG = 'doutor-hernia-parauapebas';
  try {
    _esquecerOBancoParaTeste();
    assert.equal(sofiaDoCrmAtiva(SLUG, {}), false, 'sem chave e sem linha: desligada');
    assert.equal(sofiaDoCrmAtiva(SLUG, { CHATWOOT_IA_SLUGS: SLUG }), true);
    assert.equal(sofiaDoCrmAtiva(SLUG, { CHATWOOT_IA_SLUGS: 'outra-unidade' }), false);
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-ia', estado: 'seco' }]);
    assert.equal(sofiaDoCrmAtiva(SLUG, {}), false, 'só no papel NÃO conta: ela não responde, pausar não faz sentido');
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-ia', estado: 'ligado' }]);
    assert.equal(sofiaDoCrmAtiva(SLUG, {}), true);
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-ia', estado: 'desligado' }]);
    assert.equal(sofiaDoCrmAtiva(SLUG, { CHATWOOT_IA_SLUGS: SLUG }), false, 'a tela vence o .env');
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('a tela de robôs conhece a chave e ela está no código', async () => {
  const f = FIXAS.find((x) => x.variavel === 'CHATWOOT_BOTAO_PAUSAR');
  assert.ok(f, 'fixa do botão');
  assert.ok(DO_CATALOGO && f!.id);
});

// ── um DOM mínimo para rodar a faixa de verdade (sem jsdom): só o que o bloco usa ─────────────────────────────────────────────────────────
const vm = await import('node:vm');

class No {
  filhos: No[] = [];
  pai: No | null = null;
  attrs = new Map<string, string>();
  className = '';
  textContent = '';
  nodeType = 1;
  [k: string]: unknown;
  constructor(public tag: string, classe = '') {
    this.className = classe;
  }
  get firstChild() { return this.filhos[0] ?? null; }
  get firstElementChild() { return this.filhos[0] ?? null; }
  get nextSibling(): No | null { return this.pai?.filhos[this.pai.filhos.indexOf(this) + 1] ?? null; }
  get nextElementSibling(): No | null { return this.nextSibling; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string) { return this.attrs.has(k); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(n: No) { return this.insertBefore(n, null); }
  insertBefore(n: No, ref: No | null) {
    n.remove();
    const i = ref ? this.filhos.indexOf(ref) : -1;
    if (i < 0) this.filhos.push(n); else this.filhos.splice(i, 0, n);
    n.pai = this;
    return n;
  }
  removeChild(n: No) { n.remove(); return n; }
  remove() { if (this.pai) this.pai.filhos.splice(this.pai.filhos.indexOf(this), 1); this.pai = null; }
  casa(sel: string): boolean {
    const m = sel.match(/^(\w+)?(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/);
    if (!m) return false;
    return (!m[1] || this.tag === m[1]) && (!m[2] || this.className.split(' ').includes(m[2])) && (!m[3] || this.attrs.has(m[3]));
  }
  querySelector(sel: string): No | null {
    const filho = sel.match(/^:scope > (.+)$/);
    if (filho) return this.filhos.find((f) => f.casa(filho[1]!)) ?? null;
    for (const f of this.filhos) {
      if (f.casa(sel)) return f;
      const d = f.querySelector(sel);
      if (d) return d;
    }
    return null;
  }
  todos(): No[] { return this.filhos.flatMap((f) => [f, ...f.todos()]); }
}

/** a conversa aberta no Chatwoot: coluna `.conversation-details-wrap` com o cabeçalho de verdade e o painel de mensagens */
function conversaAberta(antes: No[] = []) {
  const raiz = new No('html');
  const wrap = new No('div', 'conversation-details-wrap');
  const cabecalho = new No('div', 'cabecalho-de-verdade');
  cabecalho.appendChild(new No('div', 'actions--container')); // resolver, mais ações: o que o modo WhatsApp usa para reconhecer o cabeçalho
  const painel = new No('div', 'conversation-panel');
  for (const n of [...antes, cabecalho, painel]) wrap.appendChild(n);
  raiz.appendChild(wrap);
  return { raiz, wrap, cabecalho, painel };
}

/** roda o bloco da faixa contra essa tela e o estado que o servidor devolveria; devolve a faixa desenhada */
async function rodarFaixa(tela: ReturnType<typeof conversaAberta>, estado: Record<string, unknown>, aoClicar?: (faixa: No) => void): Promise<No | null> {
  const timers: Array<() => void> = [];
  const doc = {
    cookie: 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 'a', client: 'c', uid: 'u' })),
    visibilityState: 'visible',
    documentElement: tela.raiz,
    head: new No('head'),
    addEventListener() {},
    createElement: (t: string) => new No(t),
    querySelector: (sel: string) => (sel.startsWith('style[') ? doc.head.querySelector(sel) : tela.raiz.querySelector(sel)),
  };
  const ctx: Record<string, unknown> = {
    document: doc,
    location: { pathname: '/app/accounts/1/conversations/31' },
    fetch: async () => ({ ok: true, status: 200, json: async () => estado }),
    MutationObserver: class { observe() {} },
    setTimeout: (f: () => void) => timers.push(f),
    clearTimeout() {},
    setInterval() {},
    Date, JSON, Promise, Error, Number, String, Array, Object, Math,
  };
  ctx.window = ctx;
  ctx.top = ctx;
  vm.runInNewContext(botaoPausarJs(ORIGEM, {}), ctx);
  const passada = async () => {
    const f = timers.splice(0);
    for (const t of f) t();
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  await passada(); // lê o servidor
  await passada(); // desenha
  await passada();
  const faixa = tela.wrap.querySelector(':scope > [data-dd-pausar]');
  if (faixa && aoClicar) {
    aoClicar(faixa);
    await passada();
  }
  return tela.wrap.querySelector(':scope > [data-dd-pausar]');
}
// o «▾ ver detalhes» (dd-ver) não é um botão de ação: fica de fora desta lista
const botoesDa = (faixa: No) => faixa.todos().filter((n) => n.tag === 'button' && !n.className.split(' ').includes('dd-ver')).map((b) => b.textContent);

test('MODO WHATSAPP × faixa: com o modo ligado o seletor do cabeçalho NÃO casa com a faixa nem com o selo e casa com o cabeçalho de verdade', async () => {
  const antes = process.env.CHATWOOT_MODO_WHATSAPP_CONTAS;
  let menu: string;
  try {
    process.env.CHATWOOT_MODO_WHATSAPP_CONTAS = '1,2';
    menu = montarMenuJs(AGENTE);
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_MODO_WHATSAPP_CONTAS;
    else process.env.CHATWOOT_MODO_WHATSAPP_CONTAS = antes;
  }
  assert.ok(menu.includes('data-dd-wa'), 'o modo WhatsApp está no menu.js desta rodada');
  assert.ok(menu.includes(botaoPausarJs(ORIGEM, {})), 'o bloco da faixa que o teste roda é o mesmo que vai no menu.js');
  // o seletor de cabeçalho do modo, como está na main desde o #610: o filho direto da coluna que CONTÉM `.actions--container`, fora as barras do selo e da faixa. Se o modo mudar de novo, este teste avisa
  const SELETOR_DO_CABECALHO = '.conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])';
  assert.ok(menu.includes(SELETOR_DO_CABECALHO), 'o modo mira o cabeçalho pelo `.actions--container` (se isto falhar o modo mudou de forma: revise este teste)');
  const casaComOCabecalhoDoModo = (n: No) =>
    n.tag === 'div' && n.pai!.className.split(' ').includes('conversation-details-wrap') && !!n.querySelector('.actions--container') && !n.hasAttribute('data-dd-sofia-barra') && !n.hasAttribute('data-dd-pausar');
  // só com o selo da Sofia no topo também: o cabeçalho de verdade é o primeiro filho que não é uma barra nossa
  for (const barraDoSelo of [false, true]) {
    const selo = new No('div');
    selo.setAttribute('data-dd-sofia-barra', '1');
    const tela = conversaAberta(barraDoSelo ? [selo] : []);
    const faixa = await rodarFaixa(tela, { pausada: false, sofia: true, calada: null });
    assert.ok(faixa, 'a faixa foi desenhada');
    assert.equal(faixa!.getAttribute('data-dd-pausar'), 'ativa');
    const ordem = tela.wrap.filhos.map((f) => (f === faixa ? 'faixa' : f === tela.cabecalho ? 'cabecalho' : f === tela.painel ? 'painel' : 'selo'));
    assert.deepEqual(ordem, barraDoSelo ? ['selo', 'cabecalho', 'faixa', 'painel'] : ['cabecalho', 'faixa', 'painel']);
    if (!barraDoSelo) {
      assert.equal(tela.wrap.filhos[0], tela.cabecalho, 'o cabeçalho de verdade continua sendo o 1º filho da conversa');
      assert.equal(casaComOCabecalhoDoModo(faixa!), false, 'o seletor de cabeçalho do modo não casa com a faixa');
      assert.equal(casaComOCabecalhoDoModo(tela.cabecalho), true, 'e casa com o cabeçalho de verdade');
    } else {
      // com o selo da Sofia no topo a faixa também fica depois do cabeçalho e o seletor do modo não casa com ela; nem o selo casa (o #610 o exclui pelo atributo), e o cabeçalho segue casando
      assert.equal(casaComOCabecalhoDoModo(selo), false, 'o selo no topo também não é tratado como cabeçalho');
      assert.equal(casaComOCabecalhoDoModo(tela.cabecalho), true, 'o cabeçalho de verdade segue casando, mesmo com o selo antes dele');
      assert.notEqual(tela.wrap.filhos[0], faixa, 'com o selo no topo a faixa também não é o 1º filho');
      assert.equal(casaComOCabecalhoDoModo(faixa!), false, 'o seletor de cabeçalho do modo não casa com a faixa nem com o selo no topo');
    }
  }
  // a faixa espera quando o Chatwoot ainda não montou o cabeçalho e o painel (nunca entra como 1º filho)
  for (const so of [0, 1]) {
    const incompleta = conversaAberta();
    incompleta.wrap.filhos.splice(so).forEach((f) => (f.pai = null)); // 0: coluna vazia; 1: só uma ilustração/«carregando» (o painel ainda não veio)
    assert.equal(await rodarFaixa(incompleta, { pausada: false, sofia: true, calada: null }), null, `coluna com ${so} filho(s): a faixa espera em vez de entrar no lugar errado`);
    assert.equal(incompleta.wrap.filhos.length, so);
  }
});

test('faixa CINZA por decisão GRAVADA (Kommo, franquia, teto) oferece «Pausar a Sofia»; por regra viva (tratamento, equipe, clínica pausada) não; o clique só abre a pergunta', async () => {
  const desde = new Date(Date.now() - 3600_000).toISOString();
  for (const motivo of ['kommo', 'kommo-indisponivel', 'teto', 'franquia']) {
    const tela = conversaAberta();
    const faixa = await rodarFaixa(tela, { pausada: false, sofia: true, calada: { motivo, ate: null, desde } });
    assert.equal(faixa!.getAttribute('data-dd-pausar'), 'calada', motivo);
    assert.deepEqual(botoesDa(faixa!), ['Pausar a Sofia'], motivo);
  }
  for (const motivo of ['em-tratamento', 'esperando-humano', 'pausa-da-clinica', 'fora-do-horario', 'sem-telefone', 'sem-unidade']) {
    const tela = conversaAberta();
    const faixa = await rodarFaixa(tela, { pausada: false, sofia: true, calada: { motivo, ate: null } });
    assert.equal(faixa!.getAttribute('data-dd-pausar'), 'calada', motivo);
    assert.deepEqual(botoesDa(faixa!), [], `${motivo}: não há o que pausar`);
  }
  // caixa «só equipe»: faixa cinza com o texto próprio, sem botão nenhum — nem «Pausar» nem «Devolver», mesmo com uma etiqueta de pausa antiga na conversa
  for (const pausada of [false, true]) {
    const faixa = await rodarFaixa(conversaAberta(), { pausada, por: pausada ? 'Maria' : undefined, sofia: true, calada: { motivo: 'so-equipe', ate: null } });
    assert.equal(faixa!.getAttribute('data-dd-pausar'), 'calada', `pausada=${pausada}`);
    assert.equal(faixa!.todos().find((n) => n.className === 'dd-tit')!.textContent, 'Neste número a Sofia não responde: a equipe atende.');
    assert.deepEqual(botoesDa(faixa!), [], `pausada=${pausada}: neste número a Sofia nunca responde, não há o que pausar nem devolver`);
  }
  // o clique abre a pergunta (não grava) e a pergunta NÃO some por a faixa ser cinza
  const tela = conversaAberta();
  const depois = await rodarFaixa(tela, { pausada: false, sofia: true, calada: { motivo: 'kommo', ate: null, desde } }, (faixa) => {
    const b = faixa.todos().find((n) => n.tag === 'button' && n.textContent === 'Pausar a Sofia')!;
    (b.onclick as () => void)();
  });
  assert.equal(depois!.getAttribute('data-dd-pausar'), 'confirmar');
  assert.deepEqual(botoesDa(depois!), ['Sim, pausar', 'Não, deixar como está']);
  // já pausada à mão E calada por decisão gravada: «Devolver», não «Pausar»
  const pausada = await rodarFaixa(conversaAberta(), { pausada: true, por: 'Maria', sofia: true, calada: { motivo: 'kommo', ate: null, desde } });
  assert.deepEqual(botoesDa(pausada!), ['Devolver para a Sofia']);
});

// ── «▾ ver detalhes» ↔ «▴ fechar» (CRM enxuto, 07/12/2026) ────────────────────────────────────────────────────────────────────────────────
test('«ver detalhes» é um botão de verdade: aria-expanded, alterna data-dd-aberto na faixa e só existe quando há uma frase de ajuda a revelar', async () => {
  const faixa = await rodarFaixa(conversaAberta(), { pausada: false, sofia: true, calada: null });
  const ver = faixa!.todos().find((n) => n.tag === 'button' && n.className.split(' ').includes('dd-ver'))!;
  assert.ok(ver, 'a faixa verde tem a frase de ajuda e portanto o botão');
  assert.equal(ver.type, 'button');
  assert.equal(ver.textContent, '▾ ver detalhes');
  assert.equal(ver.getAttribute('aria-expanded'), 'false');
  assert.equal(faixa!.hasAttribute('data-dd-aberto'), false, 'começa fechada');
  // vem logo depois do título e antes da frase de ajuda, e a frase é a que o botão controla
  const txt = faixa!.todos().find((n) => n.className === 'dd-txt')!;
  assert.deepEqual(txt.filhos.map((n) => n.className), ['dd-tit', 'dd-ver', 'dd-sub']);
  assert.equal(ver.getAttribute('aria-controls'), txt.filhos[2]!.id);
  (ver.onclick as () => void)();
  assert.equal(faixa!.getAttribute('data-dd-aberto'), '1');
  assert.equal(ver.getAttribute('aria-expanded'), 'true');
  assert.equal(ver.textContent, '▴ fechar');
  (ver.onclick as () => void)();
  assert.equal(faixa!.hasAttribute('data-dd-aberto'), false);
  assert.equal(ver.getAttribute('aria-expanded'), 'false');
  assert.equal(ver.textContent, '▾ ver detalhes');
  // sem frase de ajuda (faixa cinza por regra viva, sem pausa à mão) não há o que revelar: sem botão
  const cinza = await rodarFaixa(conversaAberta(), { pausada: false, sofia: true, calada: { motivo: 'em-tratamento', ate: null } });
  assert.equal(cinza!.todos().some((n) => n.className.split(' ').includes('dd-ver')), false);
});

test('«ver detalhes» é só do modo WhatsApp: nas outras telas o botão fica escondido por CSS e a frase de ajuda aparece sempre', () => {
  const js = botaoPausarJs(ORIGEM, {});
  assert.ok(js.includes("button.dd-ver{display:none}"), 'escondido por padrão');
  assert.ok(!js.includes('data-dd-aberto{'), 'o CSS que esconde a frase de ajuda mora no modo WhatsApp (escopado em html[data-dd-wa]), não aqui');
  assert.ok(js.includes("ver.onclick") && !js.includes('addEventListener(\'click\'') , 'sem escuta global de clique: o botão tem o próprio onclick');
  assert.ok(!/[`]|\$\{/.test(js), 'sem crase nem interpolação dentro do String.raw');
});

test('o «próximo passo» do modo WhatsApp mora dentro da faixa e SOBREVIVE à reconstrução do miolo (a faixa não pisca vazia); o resto é refeito como sempre', async () => {
  const passo = new No('div'); passo.setAttribute('data-dd-passo', '1');
  const faixa = await rodarFaixa(conversaAberta(), { pausada: false, sofia: true, calada: null }, (f) => {
    f.insertBefore(passo, f.firstChild);
    const laranja = f.todos().find((n) => n.tag === 'button' && n.className.split(' ').includes('dd-laranja'))!;
    (laranja.onclick as () => void)(); // «Pausar a Sofia» só abre a pergunta e refaz o miolo
  });
  assert.equal(faixa!.getAttribute('data-dd-pausar'), 'confirmar');
  assert.equal(faixa!.firstChild, passo, 'continua sendo o 1º filho, o mesmo nó');
  assert.equal(faixa!.filhos.filter((f) => f.hasAttribute('data-dd-passo')).length, 1);
  assert.deepEqual(faixa!.filhos.slice(1).map((f) => f.className), ['dd-txt', 'dd-bts'], 'o miolo velho saiu e o novo entrou');
});
